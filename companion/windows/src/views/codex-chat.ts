import { Bridge, onEvent } from '../core/bridge';
import { State, type ChatMessage, type Settings } from '../core/state';
import { CompanionDictation, dictationMessage } from '../core/companion-dictation';
import { Sound } from '../core/sound';
import { N_, t } from '../i18n/i18n';
import { h, svg, clear } from './dom';
import { ICONS } from './icons';
import { renderMarkdown } from './markdown';
import type { ViewHost } from './views';
import { NOVO_STOP_EVENT, NOVO_WAKE_EVENT } from '../island/voice-wake';
import { Dialogue } from '../core/dialogue';
import { localControlIntent, desktopPlanningGoal } from '../core/desktop-command';
import { buildReplySpeech } from './reply-speech';

// Finish a disposed view's reset before a replacement session can send.
let resetQueue: Promise<void> = Promise.resolve();
function resetSession() {
  resetQueue = resetQueue.catch(() => {}).then(() => Bridge.codexChatReset());
  return resetQueue;
}

export function buildCodexPrompt(onHeightChange: () => void): ViewHost {
  const messages: ChatMessage[] = [];
  let disposed = false;
  let generation = 0;
  let busy = false;
  let ready = false;
  const dialogue=new Dialogue();
  let automatic=false,follow:ReturnType<typeof setTimeout>|undefined;
  const playback=buildReplySpeech(()=>dictation.cancel(),finished=>{
    if(!State.voiceSession||disposed)return;
    if(!finished){finishVoice();return;}
    clearTimeout(follow);
    follow=setTimeout(()=>{
      if(!State.voiceSession||!enabled()||busy||!ready||input.value||dictation.isListening){finishVoice();return;}
      startVoice();
    },350);
  });
  const status = h('div', { class: 'novo-chat-error', role: 'status', 'aria-live': 'polite' });
  const log = h('div', { class: 'chat-log' });
  const file = h('div', { class: 'novo-unshared-file' });
  const input = h('input', { type: 'text', class: 'chat-input', maxlength: 12000, 'aria-label': t("Ask me anything…"), placeholder: t("Ask me anything…") });
  const send = h('button', { class: 'send-btn', 'aria-label': t("Send") }, svg(ICONS.arrowUp, 11));
  const mic = h('button', { type: 'button', class: 'novo-voice-button', 'aria-label': t("Start dictation"), title: t("The speech service may process audio outside Novo. Novo receives only the text you send.") }, svg(ICONS.mic, 14));
  const fresh = h('button', { class: 'novo-chat-link', text: t("Start a new chat"), onclick: () => void reset() });
  const settings = h('button', { type: 'button', class: 'novo-chat-settings', 'aria-label': t("Settings"), onclick: () => void Bridge.openSettingsWindow('assistant') }, svg(ICONS.gear, 12));
  const stopVoice=h('button',{type:'button',class:'novo-chat-link',text:'Finalizar voz',hidden:true,onclick:()=>finishVoice()});
  const header = h('div', { class: 'novo-chat-heading' }, h('span', { text: 'ChatGPT Codex' }), fresh, stopVoice, playback.el, settings);
  const body = h('div', { class: 'chat-body novo-chat-body' }, header, file, log, status, playback.status, h('div', { class: 'chat-bar' }, input, mic, send));
  const el = h('div', { class: 'view' }, h('div', { class: 'card wash chat-card' }, body));
  function enabled(){
    return !disposed&&State.settings.chatProvider==='codex'&&State.settings.voiceCodexEnabled&&
      State.settings.voiceWakeEnabled&&State.settings.voiceInputMode==='local'&&!State.paused&&
      State.mode==='expanded'&&State.view==='prompt'&&!State.pendingApproval&&!State.desktopChoiceOpen;
  }
  function finishVoice(){
    clearTimeout(follow);automatic=false;
    State.voiceSession=false;stopVoice.hidden=true;
    playback.stop();dictation.cancel();controls();State.notify();
  }
  function startVoice(wakeId?:string){
    if(!enabled()||busy||!ready||input.value||dictation.isListening||State.voiceSpeaking)return;
    automatic=true;
    State.voiceSession=!!State.settings.voiceConversationEnabled;
    stopVoice.hidden=!State.voiceSession;
    if(!dictation.start('','wake',wakeId))finishVoice();
  }
  const onWake=(event:Event)=>{
    const id=(event as CustomEvent<unknown>).detail;
    if(id&&(!State.settings.voiceConversationEnabled||typeof id!=='string'))return;
    startVoice(typeof id==='string'?id:undefined);
  };
  function onStop(){if(State.voiceSession)finishVoice();}
  function onEscape(event:KeyboardEvent){if(event.key==='Escape'&&State.voiceSession){event.preventDefault();event.stopImmediatePropagation();finishVoice();}}
  const dictation = new CompanionDictation({
    transcript(text,recognized,source) {
      const auto=source==='wake'&&automatic&&recognized&&enabled()&&!input.value&&!busy&&ready;
      automatic=false;
      if(auto){
        const intent=dialogue.interpretHandsFree(text);
        if(intent.close){finishVoice();status.textContent='Conversación finalizada.';return;}
        if(intent.command||intent.sequence||intent.planGoal||intent.clarify||localControlIntent(text)||desktopPlanningGoal(text)){
          finishVoice();status.textContent='Para controlar Windows, elige Cuenta Novo. No envié esta orden a Codex.';return;
        }
        input.value=text;void submit(true);
      }else{input.value=text;controls();}
    },
    preparing(){
      State.voiceCaptureActive=true;status.textContent=t('Preparando el micrófono…');mic.setAttribute('aria-label',t('Stop dictation'));mic.replaceChildren(svg(ICONS.stop,14));
      State.stateOverride='thinking';State.notify();controls();
    },
    listening(active) {
      State.voiceCaptureActive=active;
      status.textContent=active?(automatic?'Te escucho · Se enviará a Codex':t('Listening… press the microphone button again to stop')):'';
      body.classList.toggle('voice-listening', active);
      mic.classList.toggle('listening', active);
      mic.setAttribute('aria-label', active ? t("Stop dictation") : t("Start dictation"));
      mic.replaceChildren(svg(active ? ICONS.stop : ICONS.mic, 14));
      State.stateOverride = active ? 'listening' : busy ? 'thinking' : null;
      State.notify();
      controls();
    },
    processing(){status.textContent=t("Transcribing on this PC…");State.stateOverride='thinking';State.notify();},
    stopped(){finishVoice();},
    error(kind) {const quiet=State.voiceSession&&kind==='no-speech';finishVoice();status.textContent=quiet?'':dictationMessage(kind);},
  });
  window.addEventListener(NOVO_WAKE_EVENT,onWake);
  window.addEventListener(NOVO_STOP_EVENT,onStop);
  window.addEventListener('keydown',onEscape,true);
  input.addEventListener('input',()=>{if(State.voiceSession)finishVoice();controls();});
  const unsubscribe=State.subscribe(()=>{if((State.voiceSession||automatic)&&!enabled())finishVoice();});
  let stopSettings:(()=>void)|null=null;
  void onEvent<Settings>('settings-changed',settings=>{
    State.settings={...State.settings,...settings};
    finishVoice();playback.settingsChanged();
    dictation.cancel();
  }).then(stop=>{if(disposed)stop();else stopSettings=stop;});

  function controls() {
    if(disposed)return;
    const blocked=!!input.value||busy||!ready;
    if(State.voiceDraftBlocked!==blocked){State.voiceDraftBlocked=blocked;State.notify();}
    send.disabled = !ready || busy || dictation.isListening;
    input.disabled = busy || !ready || dictation.isListening;
    mic.disabled = busy || !ready;
  }
  function draw() {
    if (disposed) return;
    const replies=messages.filter(m=>m.role==='assistant');
    playback.update('codex:'+generation,replies[replies.length-1]?.content??'');
    clear(log);
    for (const message of messages) {
      const content = h('div', { class: message.role === 'user' ? 'bubble' : 'reply' });
      if (message.role === 'user') content.textContent = message.content;
      else renderMarkdown(content, message.content);
      log.append(h('div', { class: message.role === 'user' ? 'chat-row user' : 'chat-row' }, content));
    }
    if (busy) log.append(h('div', { class: 'chat-row' }, h('div', { class: 'typing' }, h('i'), h('i'), h('i'))));
    State.chatHistory = messages.map(message => ({ ...message }));
    State.stateOverride = busy ? 'thinking' : null;
    controls();
    log.scrollTop = log.scrollHeight;
    State.notify();
    onHeightChange();
  }
  async function reset() {
    finishVoice();
    const attempt = ++generation;
    ready = false;
    busy = false;
    dictation.cancel();
    messages.length = 0;
    status.textContent = t("ChatGPT Codex uses your local Codex login. This session stays separate from your Novo history.");
    draw();
    try { await resetSession(); if (!disposed && attempt === generation) ready = true; }
    catch { if (!disposed && attempt === generation) status.textContent = t("Codex could not finish this response. Try again."); }
    finally { if (!disposed && attempt === generation) controls(); }
  }
  async function submit(spoken=false) {
    if (dictation.isListening) { dictation.stop(); return; }
    const query = input.value.trim();
    if (!query || !ready || busy || disposed) return;
    playback.stop();
    const attempt = generation;
    messages.push({ id: messages.length, role: 'user', content: query });
    input.value = '';
    status.textContent = '';
    busy = true;
    Sound.play('send');
    draw();
    try {
      const reply = await Bridge.codexChatSend(query);
      if (disposed || attempt !== generation) return;
      messages.push({ id: messages.length, role: 'assistant', content: reply.text });
      playback.update('codex:'+generation,reply.text);
      if(!spoken||(enabled()&&(State.voiceSession||!State.settings.voiceConversationEnabled)))playback.readReply(spoken);
      Sound.play('finish');
    } catch (error) {
      if (disposed || attempt !== generation) return;
      finishVoice();messages.pop();
      input.value = query;
      const code = String(error).replace(/^Error:\s*/, '');
      status.textContent = code === 'runtime_unavailable' ? t("Open Codex and sign in with ChatGPT to use your plan here.") : code === t("Message too long for Codex chat.") ? code : t("Codex could not finish this response. Try again.");
      Sound.play('error');
    } finally {
      if (!disposed && attempt === generation) { busy = false; draw(); input.focus(); }
    }
  }
  send.addEventListener('click', () => void submit());
  mic.addEventListener('click', () => {
    if(State.voiceSession||automatic){finishVoice();return;}
    playback.stop();
    if (dictation.isListening) { dictation.stop(); return; }
    if (State.settings.voiceInputMode==='cloud'&&!State.settings.voiceCloudConsent) {
      status.textContent = t(N_("Voice dictation is off. Enable it in Novo Settings → Assistant to allow the speech service to process audio."));
      void Bridge.openSettingsWindow('assistant');
      return;
    }
    status.textContent = '';
    dictation.start(input.value);
  });
  input.addEventListener('keydown', event => {
    const key = (event as KeyboardEvent).key;
    if (key === 'Enter') { event.preventDefault(); void submit(); }
    else if (key === 'Escape' && dictation.isListening) { event.preventDefault(); dictation.cancel(); }
    event.stopPropagation();
  });
  const stop = () => {
    if (disposed) return;
    unsubscribe();finishVoice();disposed = true;
    window.removeEventListener(NOVO_WAKE_EVENT,onWake);
    window.removeEventListener(NOVO_STOP_EVENT,onStop);
    window.removeEventListener('keydown',onEscape,true);
    State.voiceCaptureActive=false;State.voiceDraftBlocked=false;
    ++generation;
    stopSettings?.();
    dictation.dispose();
    playback.dispose();
    State.stateOverride = null;
    void resetSession().catch(() => {});
    window.removeEventListener('beforeunload', stop);
  };
  window.addEventListener('beforeunload', stop);
  void reset();
  return { el, sync() {
    if(State.view!=='prompt'&&(automatic||State.voiceSession||dictation.isListening||State.voiceSpeaking))finishVoice();
    const name = State.droppedFile?.name ?? '';
    file.textContent = name ? `${name} · archivo local, no compartido` : '';
    file.hidden = !name;
  }, focus: () => input.focus(), dispose: stop };
}
