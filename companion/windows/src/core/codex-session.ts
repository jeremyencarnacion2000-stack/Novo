import type { AgentTask } from "./state";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only a Codex hook's exact UUID can identify a resumable CLI session. */
export function codexSessionId(task: Pick<AgentTask, "id" | "sessionId"> | null): string | null {
  const id = task?.sessionId?.trim() ?? "";
  return task?.id === "agent_codex" && SESSION_ID.test(id) ? id : null;
}

/** Require a user confirmation against the exact ID before requesting resume. */
export function confirmedCodexSessionId(
  task: Pick<AgentTask, "id" | "sessionId"> | null,
  confirm: (sessionId: string) => boolean,
): string | null {
  const id = codexSessionId(task);
  return id && confirm(id) ? id : null;
}
