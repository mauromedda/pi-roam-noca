"""Offline checks for the installed skill protocol: no provider or port required."""

import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills" / "noca-model"))
import smoke


class Protocol(unittest.TestCase):
    def test_chat_and_responses(self):
        def post(path, body):
            self.assertEqual(body["tool_choice"], "required")
            fn = {"name": "report_color", "arguments": '{"color":"blue"}'}
            if path == "/v1/chat/completions":
                self.assertEqual(body["messages"][0]["content"][1]["image_url"]["url"], smoke.image("blue"))
                call = {"id": "f", "type": "function", "function": fn}
                return json.dumps({"choices": [{"message": {"tool_calls": [call]}}]})
            self.assertEqual(path, "/v1/responses")
            self.assertEqual(body["model"], "noca/general")
            self.assertTrue(body["stream"])
            self.assertEqual(body["input"][0]["content"][1]["image_url"], smoke.image("blue"))
            item = {"type": "function_call", "call_id": "f", **fn}
            return b"data: " + json.dumps({"type": "response.completed", "response": {"output": [item]}}).encode()

        with patch.object(smoke, "post", post), patch.object(smoke.random, "sample", return_value=["blue", "blue"]), \
                patch.object(sys, "stdout", io.StringIO()):
            for args in ([], ["--responses"]):
                with patch.object(sys, "argv", ["smoke.py", "--run", *args]):
                    self.assertEqual(smoke.main(), 0)

    def test_incomplete_stream_and_wrong_answer_fail(self):
        with patch.object(smoke, "post", return_value=b"data: [DONE]\n"):
            with self.assertRaises(smoke.ProbeError):
                smoke.responses("noca/general", "red", True)
        with patch.object(smoke, "chat", return_value={"name": "report_color", "arguments": '{"color":"purple"}'}), \
                patch.object(sys, "argv", ["smoke.py", "--run", "--text-only"]), patch.object(sys, "stderr", io.StringIO()):
            self.assertNotEqual(smoke.main(), 0)


if __name__ == "__main__":
    unittest.main()
