import { createAvatar } from '@bible-strong/avatar-web';
import type { BotStateName } from '../core/layout';
import { twinStates } from '../mochi/twin-avatar-states';
import character from '../../design/novo-twin.avatar.json';

const stage = document.querySelector<HTMLElement>('#stage')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-state]')];
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const avatar = createAvatar(stage, {
  character, state: 'idle', size: '100%', followPointer: false,
  settleAfterMs: 0, ariaLabel: 'Novo Twin',
  paused: motion.matches,
});
function choose(button: HTMLButtonElement) {
  const state = button.dataset.state as BotStateName;
  if (!Object.hasOwn(twinStates, state)) return;
  if (avatar.setState(twinStates[state])) {
    for (const item of buttons) item.setAttribute('aria-pressed', String(item === button));
    status.value = button.textContent ?? '';
  }
}
for (const button of buttons) button.addEventListener('click', () => choose(button));
function syncMotion() {
  if (motion.matches || document.hidden) avatar.pause();
  else avatar.resume();
}
motion.addEventListener('change', syncMotion);
document.addEventListener('visibilitychange', syncMotion);
window.addEventListener('pagehide', () => {
  motion.removeEventListener('change', syncMotion);
  document.removeEventListener('visibilitychange', syncMotion);
  avatar.destroy();
}, {once:true});
