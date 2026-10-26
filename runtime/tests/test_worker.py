import io
import json
import os
from pathlib import Path
import tempfile
import unittest
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import worker


class FakeRuntime:
    def load(self, path):
        print("library loading log belongs on stderr")
        return {"event": "ready", "model_path": path}

    def polish(self, request):
        yield {"event": "chunk", "text": "你好"}
        yield {"event": "chunk", "text": "，可以吗？"}
        yield {"event": "done", "text": "你好，可以吗？", "finish_reason": "stop"}

    def unload(self):
        pass


class WorkerProtocolTests(unittest.TestCase):
    def test_json_lines_preserve_ids_unicode_chunks_and_error_recovery(self):
        requests = "\n".join([
            '{"op":"load","id":1,"model_path":"/some/local/model"}',
            '{"op":"polish","id":"question","user_prompt":"你好可以吗"}',
            'not json',
            '{"op":"unload","id":3}',
            '{"op":"quit","id":4}',
        ])
        output = io.StringIO()
        with self.assertLogs(worker.LOG, level="ERROR"):
            worker.serve(io.StringIO(requests), output, FakeRuntime())
        events = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([event["event"] for event in events], ["ready", "chunk", "chunk", "done", "error", "unloaded", "bye"])
        self.assertEqual(events[3]["text"], "你好，可以吗？")
        self.assertEqual(events[3]["id"], "question")

    def test_general_chat_messages_are_not_forced_into_polishing(self):
        messages = [{"role": "system", "content": "You are a helpful assistant."}, {"role": "user", "content": "What is 2+2?"}]
        self.assertEqual(worker.messages_for_request({"messages": messages}), messages)
        default = worker.messages_for_request({"user_prompt": "你好可以吗"})
        self.assertIn("绝对不要回答", default[0]["content"])
        self.assertEqual(default[1]["content"], "你好可以吗")

    def test_nonexistent_model_path_fails_without_importing_or_downloading(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(FileNotFoundError):
                worker.MlxRuntime().load(str(Path(directory) / "missing"))
        self.assertEqual(os.environ["HF_HUB_OFFLINE"], "1")
        self.assertEqual(os.environ["TRANSFORMERS_OFFLINE"], "1")


if __name__ == "__main__":
    unittest.main()
