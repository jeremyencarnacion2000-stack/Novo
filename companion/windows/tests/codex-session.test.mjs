import { test } from "node:test";
import assert from "node:assert/strict";

const { codexSessionId, confirmedCodexSessionId } = await import("../src/core/codex-session.ts");

const SESSION_ID = "019a1234-5678-7abc-8def-0123456789ab";

test("only an exact Codex hook UUID can be offered for resume", () => {
  assert.equal(codexSessionId(null), null);
  assert.equal(codexSessionId({ id: "agent_claude", sessionId: SESSION_ID }), null);
  assert.equal(codexSessionId({ id: "agent_codex", sessionId: "ClickHome" }), null);
  assert.equal(codexSessionId({ id: "agent_codex", sessionId: SESSION_ID }), SESSION_ID);
});

test("resuming requires confirmation of the exact recorded ID", () => {
  let confirmed = null;
  const task = { id: "agent_codex", sessionId: SESSION_ID };
  assert.equal(confirmedCodexSessionId(task, (id) => { confirmed = id; return false; }), null);
  assert.equal(confirmed, SESSION_ID);
  assert.equal(confirmedCodexSessionId(task, (id) => id === SESSION_ID), SESSION_ID);

  let called = false;
  assert.equal(confirmedCodexSessionId({ id: "agent_codex", sessionId: null }, () => { called = true; return true; }), null);
  assert.equal(called, false, "missing identity never opens a confirmation prompt");
});
