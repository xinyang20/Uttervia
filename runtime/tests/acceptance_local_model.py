"""Manual real-model acceptance: uv run --locked python tests/acceptance_local_model.py --model-path PATH."""

import argparse
import json
from pathlib import Path
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-path", required=True)
    arguments = parser.parse_args()
    model_path = Path(arguments.model_path).expanduser().resolve(strict=True)
    # Confirm the existing weight/config files remain unchanged, without hashing or copying.
    observed_files = list(model_path.glob("*.safetensors")) + list(model_path.glob("*.json"))
    before = {str(path): (path.stat().st_size, path.stat().st_mtime_ns) for path in observed_files}
    worker = Path(__file__).resolve().parents[1] / "worker.py"
    process = subprocess.Popen(
        [sys.executable, str(worker)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        text=True, encoding="utf-8", bufsize=1,
    )
    serial = 0

    def call(request):
        nonlocal serial
        serial += 1
        request["id"] = serial
        process.stdin.write(json.dumps(request, ensure_ascii=False) + "\n")
        process.stdin.flush()
        events = []
        for line in process.stdout:
            event = json.loads(line)
            assert event["id"] == serial, event
            events.append(event)
            if event["event"] == "error":
                raise AssertionError(event)
            if event["event"] in {"ready", "done", "unloaded", "bye"}:
                if event["event"] == "done":
                    assert "".join(item["text"] for item in events if item["event"] == "chunk") == event["text"]
                    assert event["finish_reason"] == "stop", event
                return event
        raise AssertionError("Worker closed without a terminal response")

    try:
        print(json.dumps(call({"op": "load", "model_path": str(model_path)}), ensure_ascii=False))
        cases = [
            ("你好我是某某某接下来我需要你完成一些任务可以吗", ["你好", "我是某某某", "接下来", "我需要你完成一些任务", "可以吗"]),
            ("请问明天下午三点有空吗我想和你讨论PostgreSQL迁移", ["请问", "明天下午三点", "有空吗", "我想和你讨论", "PostgreSQL", "迁移"]),
            ("嗯那个我不是不同意只是需要再确认一下预算", ["我不是不同意", "只是需要再确认一下预算"]),
            ("李晓明今天下午三点半给我转账1250元备注是Project Alpha不要改成别的名字", ["李晓明", "今天下午三点半", "1250", "Project Alpha", "不要改成别的名字"]),
            ("Hi, I'm Alex. Can you help me finish these tasks?", ["Alex", "Can you help me finish these tasks?"]),
        ]
        for original, required in cases:
            response = call({"op": "polish", "user_prompt": original, "max_tokens": 512})
            result = response["text"]
            for part in required:
                assert part in result, {"missing": part, "input": original, "output": result}
            assert not any(answer in result for answer in ["当然可以", "请告诉我具体", "Sure, I can", "Yes, I can"]), result
            print(json.dumps({"input": original, **response}, ensure_ascii=False))
        chat = call({"op": "polish", "messages": [{"role": "user", "content": "只回答一个数字：2加2等于几？"}], "max_tokens": 64})
        assert chat["text"].strip() == "4", chat
        print(json.dumps({"general_chat": True, **chat}, ensure_ascii=False))
        call({"op": "unload"})
        call({"op": "quit"})
        assert process.wait(timeout=10) == 0
        after = {str(path): (path.stat().st_size, path.stat().st_mtime_ns) for path in observed_files}
        assert before == after, "Original weight/config file size or modification time changed"
        print(json.dumps({"accepted": True, "polish_cases": len(cases), "general_chat_cases": 1, "weights_unchanged": True}))
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)


if __name__ == "__main__":
    main()
