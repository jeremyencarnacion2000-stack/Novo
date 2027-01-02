# Personal Companion: proactive daily brief

Evaluation branch only; not an installer or a production readiness claim.

## Reuse, not a second task system
- The authenticated, read-only /api/companion/life-brief route reads the existing
  canonical tasks, unlinked school checklist items, native calendar (including
  recurrences), school evaluation dates already projected onto the web calendar,
  active goals and recent saved Twin recommendations. It never reads grades or
  scores, raw Twin constraints, external calendar APIs or files. Every query
  is owner constrained. The device and its grant are checked before and after
  the read; optional sections use calendar:read, goals:read and
  recommendations:read. Older grants can still read tasks; missing sections
  are explicitly marked, not invented.
- The expanded island's Resumen tab and instant spoken queries use this same
  bounded payload; the existing Today, Focus, timer, history and chat flows
  remain. Selected day calculations use the PC's local date; all-day evaluation
  entries are not timed alarms. This is a local calendar view, not proof of all
  events from Google or other calendars.
- Quiet compact hints are opt-in per account on each device and respect
  notification/Twin preferences. The app polls no more than every four
  minutes while enabled (or while the Resumen tab is explicitly open), with
  no automatic LLM call. It can show a generic upcoming event within 15 min,
  today's evaluations or due/overdue task count. No title is exposed in the
  compact hint. During focus, conversation, desktop execution, review and
  pause, hints are suppressed. Nothing is sent, created or executed by the
  polling path. The opt-in owner is saved locally, not the brief; stale,
  unverified and cross-account data are discarded. Native checks stop reads
  while paused/locked. There is no reminder delivery when the app is closed.
- "Recuérdame entregar la práctica mañana" or "Crea tarea: estudiar para
  2027-01-03" returns an existing task-creation proposal, including its exact
  day before visual approval. Native sends the PC's local date (bounded
  against UTC on the server); if missing or implausible, relative dates are
  not resolved. The existing owner/device/revision/expiration/idempotency/audit
  boundary commits the task only after approval. No timed alarm is inferred
  from ambiguous speech and no other operation is executed.

## Validation and gates
Local tests use synthetic fixtures; Windows validation uses synthetic speech
only. The previous real four-command voice replay matched 4/4 using Faster
Whisper Small with name hints, but transferred poorly to other voices and the
independent local wake was not validated. None of the experimental recognition
engines or remote audio destinations has been promoted. This feature is
also usable with text. The remaining gates are live voice, real microphone and
repeated activation evaluation, server/deployment integration with a real
authorized device, and physical Windows rendering/notification behavior.
