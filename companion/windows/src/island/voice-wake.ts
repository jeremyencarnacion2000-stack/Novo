import { Bridge } from '../core/bridge'
import { State } from '../core/state'

export const NOVO_WAKE_EVENT = 'novo-start-wake-dictation'

export function registerVoiceWake(openChat: () => void) {
  let pending: string | null = null
  let pendingDone: Promise<void> | null = null
  let cancelling: Promise<void> | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const enabled = () => !stopped && State.settings.voiceWakeEnabled
    && State.settings.voiceInputMode === 'local' && State.settings.chatProvider !== 'codex'
    && !State.paused && State.mode !== 'expanded' && !State.pendingApproval
    && State.stateOverride !== 'listening' && State.stateOverride !== 'thinking'
  function sync() {
    if (!enabled()) {
      clearTimeout(retry)
      retry = undefined
      const cancelled = pending
      pending = null
      if (cancelled) {
        const completed = pendingDone ?? Promise.resolve()
        pendingDone = null
        const cancellation = Promise.all([
          Bridge.voiceWakeCancel(cancelled).catch(() => {}),
          completed,
        ]).then(() => undefined)
        cancelling = cancellation
        void cancellation.then(() => {
          if (cancelling !== cancellation) return
          cancelling = null
          if (enabled()) sync()
        })
      }
      return
    }
    if (pending || retry || cancelling) return
    const id = crypto.randomUUID()
    pending = id
    const completion = Bridge.voiceWakeWait(id).then(detected => {
      if (!detected || !enabled() || pending !== id) return
      openChat()
      if (!stopped && !State.paused && State.mode === 'expanded' && State.view === 'prompt'
        && State.settings.voiceWakeEnabled && State.settings.voiceInputMode === 'local') {
        window.dispatchEvent(new Event(NOVO_WAKE_EVENT))
      }
    }).catch(() => {
      if (pending === id && enabled()) retry = setTimeout(() => { retry = undefined; sync() }, 8_000)
    }).finally(() => {
      if (pending !== id) return
      pending = null
      pendingDone = null
      if (enabled() && !retry) retry = setTimeout(() => { retry = undefined; sync() }, 250)
    })
    pendingDone = completion.then(() => undefined)
  }
  const unsubscribe = State.subscribe(sync)
  window.addEventListener('beforeunload', () => { stopped = true; unsubscribe(); sync() }, { once: true })
  sync()
}
