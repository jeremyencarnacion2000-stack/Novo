import type { BotStateName } from '../core/layout';

// Preview only. Translate Novo's actual state vocabulary into the Lab catalogue.
// The renderer does not decide whether a task is executing or complete.
export const twinStates = {
  idle: 'idle',
  listening: 'listening',
  thinking: 'thinking',
  working: 'controlling',
  searching: 'searching',
  approval: 'waiting',
  question: 'curious',
  error: 'failed',
  finished: 'finished',
  ratelimit: 'blocked',
  sleeping: 'sleeping',
  dizzy: 'confused',
} as const satisfies Record<BotStateName, string>;
