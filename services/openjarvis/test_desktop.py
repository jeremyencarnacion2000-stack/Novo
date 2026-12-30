"""Exercise the actual orchestrators and MCP tool. Stub only the model HTTP response."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
import runtime

DATA = {"goal": "Abre mi editor", "apps": [
    {"name": "PRIVATE_EDITOR", "open": True, "control": True, "read": False}]}
PLAN = {"steps": [{"action": "open", "app": 0}]}


class DesktopPlan(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime.load_upstream()

    def run_plan(self, ultron=False):
        requests = []
        def handle(_client, request):
            self.assertEqual(str(request.url), "http://127.0.0.1:11434/v1/chat/completions")
            data = json.loads(request.content)
            requests.append(data)
            self.assertEqual([t["function"]["name"] for t in data["tools"]], ["novo_desktop_catalog"])
            if len(requests) == 1:
                self.assertNotIn("PRIVATE_EDITOR", str(data))
                calls = [{"id": "s1", "type": "function", "function": {
                    "name": "novo_desktop_catalog", "arguments": "{}"}}]
            else:
                self.assertEqual(data["messages"][-1]["role"], "tool")
                self.assertIn("PRIVATE_EDITOR", data["messages"][-1]["content"])
                calls = []
            return httpx.Response(200, request=request, json={"choices": [{
                "message": {"content": "" if calls else json.dumps(PLAN), "tool_calls": calls},
                "finish_reason": "tool_calls" if calls else "stop"}]})
        payload = dict(runtime.desktop_payload(DATA), ultron=ultron)
        self.assertEqual(runtime.backend(payload), "ultron" if ultron else "openjarvis")
        proxies = {"all_proxy": "socks5://127.0.0.1:1", "no_proxy": "example.org"}
        with patch.dict("os.environ", proxies, clear=True), patch.object(httpx.HTTPTransport, "handle_request", handle):
            result = runtime.answer(payload, "fixture", "ollama", None)
            self.assertEqual(dict(os.environ), proxies)
        self.assertEqual(runtime.desktop_result(result), PLAN)
        self.assertEqual(len(requests), 2)

    def test_jarvis(self):
        self.run_plan()

    def test_ultron(self):
        if not os.environ.get("NOVO_OPENULTRON_CHECKOUT") and not __import__("importlib.util").util.find_spec("ultron"):
            self.skipTest("optional OpenUltron checkout not available")
        self.run_plan(True)

    def test_closed_protocol(self):
        with self.assertRaises(ValueError):
            runtime.answer(runtime.desktop_payload(DATA), "fixture", "groq", "ignored")
        for data in (dict(DATA, screen="image"), dict(DATA, apps=[]),
                     dict(DATA, apps=[dict(DATA["apps"][0], path="private")])):
            with self.assertRaises(ValueError):
                runtime.desktop_payload(data)
        for bad in ({"steps": [{"app": 0, "action": "shell"}]},
                    {"steps": [{"app": 0, "action": "open", "cmd": "anything"}]},
                    {"steps": PLAN["steps"] * 7}, {"steps": []}):
            with self.assertRaises(ValueError):
                runtime.desktop_result({"content": json.dumps(bad)})
