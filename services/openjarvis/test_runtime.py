"""Contract tests with the pinned OpenJarvis, real MCP, and a fake HTTP model."""
import json
import unittest
from unittest.mock import patch

import httpx
import runtime

TOOL = "novo_project_snapshot"
PAYLOAD = {"system": "Only use evidence.", "message": "Continuemos con ClickHome.",
           "evidence": json.dumps({"title": "PRIVATE_TEST_TASK"})}


def call(name=TOOL, args="{}"):
    return {"id": "c1", "type": "function", "function": {"name": name, "arguments": args}}


class ProjectAgent(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime.load_upstream()

    def run_case(self, turns):
        requests = []
        def serve(_client, request):
            self.assertEqual(str(request.url), "http://127.0.0.1:11434/v1/chat/completions")
            body = json.loads(request.content)
            self.assertEqual([t["function"]["name"] for t in body["tools"]], [TOOL])
            requests.append(body)
            calls = turns[len(requests) - 1]
            if len(requests) == 1:
                self.assertNotIn("PRIVATE_TEST_TASK", str(body))
            elif len(requests) == 2 and turns[0] == [call()]:
                last = body["messages"][-1]
                self.assertEqual(last["role"], "tool")
                self.assertEqual(json.loads(last["content"]), json.loads(PAYLOAD["evidence"]))
                self.assertNotIn("PRIVATE_TEST_TASK", body["messages"][0]["content"])
            return httpx.Response(200, request=request, json={
                "choices": [{"message": {"content": "" if calls else "Listo", "tool_calls": calls},
                             "finish_reason": "tool_calls" if calls else "stop"}],
                "usage": {"prompt_tokens": 2, "completion_tokens": 3}})
        with patch.dict("os.environ", {}, clear=True), patch.object(httpx.HTTPTransport, "handle_request", serve):
            return runtime.answer(PAYLOAD, "fixture", "ollama", None)

    def test_two_turn_read_only(self):
        answer = self.run_case([[call()], []])
        self.assertEqual(answer["content"], "Listo")
        self.assertEqual((answer["inputTokens"], answer["outputTokens"]), (4, 6))

    def test_invalid_sequences_do_not_produce_answers(self):
        for turns in [[[]], [[call(), call()]], [[call()], [call()]],
                      [[call("shell")], []], [[call(args='{"path":"other"}')], []]]:
            with self.subTest(turns=turns), self.assertRaises(ValueError):
                self.run_case(turns)
