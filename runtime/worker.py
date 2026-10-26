"""Offline MLX worker. Model weights are read from the caller's existing directory."""

from __future__ import annotations

import contextlib
import gc
import json
import logging
import os
from pathlib import Path
import sys
import time
from typing import Any, Iterator, TextIO

# Set these before importing Hugging Face/Transformers through mlx-lm. A missing
# local file must be an error, never an implicit model download.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

LOG = logging.getLogger("speakmore.runtime")

CONSERVATIVE_SYSTEM_PROMPT = Path(__file__).with_name("polish_prompt.txt").read_text(encoding="utf-8").strip()


def messages_for_request(request: dict[str, Any]) -> list[dict[str, str]]:
    """Explicit messages preserve general chat semantics for the shared API."""
    if "messages" in request:
        messages = request["messages"]
        if not isinstance(messages, list) or not messages:
            raise ValueError("messages must be a non-empty array")
        result = []
        for message in messages:
            if not isinstance(message, dict):
                raise ValueError("Each message must be an object")
            role, content = message.get("role"), message.get("content")
            if role not in {"system", "developer", "user", "assistant"} or not isinstance(content, str):
                raise ValueError("Each message requires a supported role and string content")
            result.append({"role": role, "content": content})
        return result
    user_prompt = request.get("user_prompt")
    if not isinstance(user_prompt, str) or not user_prompt.strip():
        raise ValueError("user_prompt must be a non-empty string")
    system_prompt = request.get("system_prompt") or CONSERVATIVE_SYSTEM_PROMPT
    if not isinstance(system_prompt, str):
        raise ValueError("system_prompt must be a string")
    return [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_prompt}]


class MlxRuntime:
    def __init__(self) -> None:
        self.model: Any = None
        self.tokenizer: Any = None
        self.model_path: Path | None = None
        self.mx: Any = None

    def load(self, model_path: str) -> dict[str, Any]:
        if not isinstance(model_path, str) or not model_path.strip():
            raise ValueError("load requires model_path pointing to an existing local directory")
        path = Path(model_path).expanduser().resolve(strict=True)
        if not path.is_dir() or not (path / "config.json").is_file():
            raise ValueError("model_path must contain config.json")
        # Do not accept a remote repository ID, nor create/convert files in this directory.
        started = time.perf_counter()
        from importlib.metadata import version
        import mlx.core as mx
        from mlx_lm import load

        self.unload()
        model, tokenizer = load(
            str(path),
            tokenizer_config={"local_files_only": True, "trust_remote_code": False},
            trust_remote_code=False,
        )
        self.model, self.tokenizer, self.model_path, self.mx = model, tokenizer, path, mx
        LOG.info("Loaded local MLX text model in %.2fs", time.perf_counter() - started)
        return {
            "event": "ready", "engine": "mlx-lm", "engine_version": version("mlx-lm"),
            "model_path": str(path), "elapsed_ms": round((time.perf_counter() - started) * 1000),
        }

    def polish(self, request: dict[str, Any]) -> Iterator[dict[str, Any]]:
        if self.model is None:
            raise ValueError("Load a model before generation")
        from mlx_lm import stream_generate
        from mlx_lm.sample_utils import make_sampler

        messages = messages_for_request(request)
        max_tokens = request.get("max_tokens", 2048)
        if not isinstance(max_tokens, int) or isinstance(max_tokens, bool) or not 1 <= max_tokens <= 32768:
            raise ValueError("max_tokens must be an integer between 1 and 32768")
        temperature = request.get("temperature", 0.0)
        if not isinstance(temperature, (int, float)) or not 0 <= temperature <= 2:
            raise ValueError("temperature must be between 0 and 2")
        prompt = self.tokenizer.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True, enable_thinking=False,
        )
        started = time.perf_counter()
        first_token_ms = None
        text_parts = []
        last_response = None
        for response in stream_generate(
            self.model, self.tokenizer, prompt=prompt, max_tokens=max_tokens,
            sampler=make_sampler(temp=float(temperature)),
        ):
            last_response = response
            if response.text:
                if first_token_ms is None:
                    first_token_ms = round((time.perf_counter() - started) * 1000)
                text_parts.append(response.text)
                yield {"event": "chunk", "text": response.text}
        yield {
            "event": "done", "text": "".join(text_parts),
            "finish_reason": getattr(last_response, "finish_reason", None) or "stop",
            "prompt_tokens": getattr(last_response, "prompt_tokens", 0),
            "generation_tokens": getattr(last_response, "generation_tokens", 0),
            "first_token_ms": first_token_ms,
            "elapsed_ms": round((time.perf_counter() - started) * 1000),
        }

    def unload(self) -> None:
        self.model = self.tokenizer = self.model_path = None
        gc.collect()
        if self.mx is not None:
            self.mx.clear_cache()


def serve(input_stream: TextIO, output_stream: TextIO, runtime: MlxRuntime | None = None) -> None:
    runtime = runtime or MlxRuntime()

    def emit(event: dict[str, Any], request_id: Any = None) -> None:
        if request_id is not None:
            event["id"] = request_id
        output_stream.write(json.dumps(event, ensure_ascii=False, allow_nan=False) + "\n")
        output_stream.flush()

    try:
        for line in input_stream:
            if not line.strip():
                continue
            request_id = None
            try:
                request = json.loads(line)
                if not isinstance(request, dict):
                    raise ValueError("Each request must be a JSON object")
                request_id = request.get("id")
                op = request.get("op")
                # Third-party Python libraries may print warnings; stdout is protocol-only.
                with contextlib.redirect_stdout(sys.stderr):
                    if op == "load":
                        emit(runtime.load(request.get("model_path")), request_id)
                    elif op == "polish":
                        for event in runtime.polish(request):
                            emit(event, request_id)
                    elif op == "unload":
                        runtime.unload()
                        emit({"event": "unloaded"}, request_id)
                    elif op == "quit":
                        emit({"event": "bye"}, request_id)
                        break
                    else:
                        raise ValueError(f"Unknown operation: {op!r}")
            except Exception as error:
                LOG.exception("Worker request failed")
                emit({"event": "error", "message": str(error)}, request_id)
    finally:
        with contextlib.redirect_stdout(sys.stderr):
            runtime.unload()


def main() -> None:
    logging.basicConfig(level=logging.INFO, stream=sys.stderr, format="%(levelname)s %(message)s")
    serve(sys.stdin, sys.stdout)


if __name__ == "__main__":
    main()
