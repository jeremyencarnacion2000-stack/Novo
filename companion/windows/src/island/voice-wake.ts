import { Bridge } from '../core/bridge'
import { State } from '../core/state'

export const NOVO_WAKE_EVENT = 'novo-start-wake-dictation'

export const NOVO_STOP_EVENT = 'novo-stop-dialogue'

export function registerVoiceWake(openChat: () => void) {
  let pending: string | null = null
  let pendingDone: Promise<void> | null = null
  let cancelling: Promise<void> | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let stopOnly = false
  let combined = false
  let provider = ''
  let failures = 0

  const available = () => !stopped && State.settings.voiceWakeEnabled
    && State.settings.voiceInputMode === 'local' && (State.settings.chatProvider !== 'codex'||State.settings.voiceCodexEnabled)
    && !State.paused && !State.editingAgenda && (State.mode !== 'expanded' || ['prompt','empty','overview','glance','focus','timer'].includes(State.view)) && !State.pendingApproval
    && !State.voiceCaptureActive && !State.desktopChoiceOpen
  const interruptible = () => (State.voiceSession || State.desktopRunning) && State.mode==='expanded' && State.view==='prompt'
    && (State.voiceSpeaking || State.stateOverride==='working' || State.stateOverride==='thinking')
  const enabled = () => available() && (interruptible() || (!State.voiceSession && !State.voiceSpeaking && !State.voiceDraftBlocked
    && State.stateOverride !== 'working'
    && State.stateOverride !== 'listening' && State.stateOverride !== 'thinking'))
  function sync() {
    if (!enabled() || (pending && (provider!==State.settings.chatProvider || stopOnly!==interruptible() || combined!==!!State.settings.voiceConversationEnabled))) {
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
    const interrupt = interruptible()
    provider=State.settings.chatProvider
    stopOnly = interrupt
    combined = !!State.settings.voiceConversationEnabled
    const completion = Bridge.voiceWakeWait(id,interrupt).then(detected => {
      if (pending === id) failures = 0
      if (State.settings.chatProvider!==provider || (detected!==true && detected!=='phrase') || !enabled() || pending !== id || interrupt!==interruptible()) return
      // The positive wait has already released the native microphone.
      pending = null
      pendingDone = null
      retry = setTimeout(() => { retry = undefined; sync() }, 450)
      if(interrupt){
        window.dispatchEvent(new Event(NOVO_STOP_EVENT))
        return
      }
      if (State.mode !== 'expanded' || State.view !== 'prompt') openChat()
      if (enabled() && State.mode === 'expanded' && State.view === 'prompt'
        && State.settings.voiceWakeEnabled && State.settings.voiceInputMode === 'local') {
        if(detected==='phrase'&&!combined)return
        window.dispatchEvent(new CustomEvent(NOVO_WAKE_EVENT,{detail:detected==='phrase'?id:null}))
      }
    }).catch(() => {
      if (pending === id && enabled()) {
        // A busy microphone after dictation is transient. Back off only
        // when the native recognizer repeatedly fails to initialize.
        const delay = Math.min(8000, 350 * 2 ** Math.min(5, failures++))
        retry = setTimeout(() => { retry = undefined; sync() }, delay)
      }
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
