import { Dialogue } from '../core/dialogue';
import { type QuickHandler } from '../core/quick-command';
import { stepTrack,signalBars } from './activity';
// Chat view — DOM port of PromptView / ChatBubble / TypingDotsView /
// ModelPickerView from IslandViewContent.swift.
//
// Answers are rendered as Markdown (markdown.ts). A local model streams its
// answer: Rust sends `chat-delta` events with the text visible so far. The
// model name above the text field opens the picker: provider chips, then the
// models of the chosen provider, asked for only once it is picked.

import { h, svg, clear } from "./dom";
import { ICONS } from "./icons";
import { renderMarkdown } from "./markdown";
import { Bridge, onEvent, type ChatContext, type ModelInfo, type DesktopWindowChoice, type DesktopElementChoice, type DesktopElementSnapshot, type DesktopWindowImage } from "../core/bridge";
import {
  activeModel, pickModel, providerDef, visibleProviders, withModel, type ProviderDef,
} from "../core/providers";
import { Sound } from "../core/sound";
import { State, type ChatMessage, type Settings } from "../core/state";
import type { ViewHost } from "./views";
import { N_, t, tl } from "../i18n/i18n";
import { NovoChatController } from '../core/novo-chat';
import { CompanionDictation, dictationMessage } from "../core/companion-dictation";
import {scrollWindow,isRoutineControl,resolveControl,localControlIntent,parseDesktopCommand,executeDesktopCommand,inspectDesktopWindow,captureDesktopWindow,canUseNovoProject,parseDesktopPlan,desktopPlanningGoal,validDesktopProposal,snapshotPixel,describeDesktopStep,executeDesktopPlan,type DesktopCommand,type DesktopWindowAction,type DesktopStep} from '../core/desktop-command';
import {NOVO_WAKE_EVENT,NOVO_STOP_EVENT} from '../island/voice-wake';
import { buildCodexPrompt } from './codex-chat';
import { buildReplySpeech } from './reply-speech';

const STRINGS = {
  placeholderFirst: N_("Ask me anything…"),
  placeholderNext: N_("Continue…"),
  send: N_("Send"),
  switchModel: N_("Switch provider or model"),
  noModel: N_("Choose a model"),
  loading: N_("Loading models…"),
  noKey: N_("No API key — add it in Settings."),
  openSettings: N_("Open Settings"),
};
const VOICE_LABELS = { start: N_("Start dictation"), stop: N_("Stop dictation") };

let nextId = 1;

function bubble(message: ChatMessage): HTMLElement {
  if (message.role === "user") {
    return h(
      "div",
      { class: "chat-row user" },
      h("div", { class: "bubble", text: message.content }),
    );
  }
  const reply = h("div", { class: "reply" });
  renderMarkdown(reply, message.content);
  return h("div", { class: "chat-row" }, reply);
}

function typingDots(): HTMLElement {
  return h(
    "div",
    { class: "chat-row" },
    h("div", { class: "typing" }, h("i"), h("i"), h("i")),
  );
}

/** The coloured chip showing what the question is about (a dropped file). */
function contextChip(label: string): HTMLElement {
  const chip = h("div", { class: "chip" }, h("i", { class: "chip-dot" }), h("span", { text: label }));
  requestAnimationFrame(() => chip.classList.add("settled"));
  return chip;
}

function saveSettings() {
  void Bridge.saveSettings(State.settings);
}

// ── Model picker ──────────────────────────────────────────────────────────────

interface Picker {
  el: HTMLElement;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
}

interface ChoiceOption { value: string; label: string }
interface ChoiceMenu {
  el: HTMLElement;
  setOptions(options: ChoiceOption[], value: string, disabled: boolean): void;
  getValue(): string;
  close(): void;
  dispose(): void;
}

/** A compact Coucou-style menu instead of the platform's large native select popup. */
function buildChoiceMenu(className: string, label: string, onChange: (value: string) => void, onOpenChange: (open:boolean)=>void = ()=>{}): ChoiceMenu {
  const caption = h("span", { class: "novo-choice-caption" });
  const trigger = h("button", {
    type: "button", class: "novo-choice-trigger", "aria-haspopup": "listbox", "aria-expanded": "false", title: label,
  }, caption, svg(ICONS.chevronUpDown, 10, { stroke: 2 }));
  const list = h("div", { class: "novo-choice-list", role: "listbox", "aria-label": label });
  const el = h("div", { class: `novo-choice ${className}` }, trigger, list);
  let options: ChoiceOption[] = [];
  let value = "";
  let isOpen = false;

  function close() {
    isOpen = false;
    el.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");
    onOpenChange(false);
  }
  function open() {
    if (trigger.disabled) return;
    isOpen = true;
    el.classList.add("open");
    trigger.setAttribute("aria-expanded", "true");
    onOpenChange(true);
    list.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }
  function renderOptions() {
    clear(list);
    for (const option of options) {
      const row = h("button", { type: "button", class: "novo-choice-option", role: "option", "aria-selected": option.value === value ? "true" : "false" },
        h("span", { text: option.label }), option.value === value ? svg(ICONS.check, 11, { stroke: 2.2 }) : null);
      row.addEventListener("click", () => {
        value = option.value;
        caption.textContent = option.label;
        for (const item of list.querySelectorAll("[role='option']")) item.setAttribute("aria-selected", "false");
        row.setAttribute("aria-selected", "true");
        close();
        onChange(value);
        trigger.focus();
      });
      list.append(row);
    }
  }
  const outside = (event: PointerEvent) => { if (isOpen && !el.contains(event.target as Node)) close(); };
  document.addEventListener("pointerdown", outside);
  trigger.addEventListener("click", () => isOpen ? close() : open());
  trigger.addEventListener("keydown", event => {
    if ((event as KeyboardEvent).key === "ArrowDown" || (event as KeyboardEvent).key === "Enter" || (event as KeyboardEvent).key === " ") {
      event.preventDefault(); open(); list.querySelector<HTMLElement>("[role='option']")?.focus();
    }
  });
  list.addEventListener("keydown", event => {
    const keyboard = event as KeyboardEvent;
    const rows = [...list.querySelectorAll<HTMLElement>("[role='option']")];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (keyboard.key === "Escape") { keyboard.preventDefault(); close(); trigger.focus(); }
    if (keyboard.key === "ArrowDown") { keyboard.preventDefault(); rows[Math.min(rows.length - 1, index + 1)]?.focus(); }
    if (keyboard.key === "ArrowUp") { keyboard.preventDefault(); rows[Math.max(0, index - 1)]?.focus(); }
  });

  return {
    el,
    setOptions(next, selected, disabled) {
      const changed = JSON.stringify(next) !== JSON.stringify(options);
      options = next;
      value = next.some(option => option.value === selected) ? selected : (next[0]?.value ?? "");
      if (changed) renderOptions();
      caption.textContent = next.find(option => option.value === value)?.label ?? label;
      trigger.disabled = disabled || next.length === 0;
      if (trigger.disabled) close();
    },
    getValue: () => value,
    close,
    dispose: () => { close(); document.removeEventListener("pointerdown", outside); },
  };
}

/** Provider chips, then the chosen provider's models — ModelPickerView. */
function buildPicker(onChange: () => void): Picker {
  const chips = h("div", { class: "picker-chips" });
  const list = h("div", { class: "picker-list" });
  const el = h("div", { class: "picker" }, chips, h("div", { class: "picker-rule" }), list);

  /** Models already asked for, by provider; a model server is asked again each time. */
  const cache = new Map<string, ModelInfo[]>();
  let isOpen = false;
  let request = 0;

  function drawChips() {
    clear(chips);
    for (const p of visibleProviders(State.settings)) {
      const on = p.id === State.settings.chatProvider;
      const chip = h(
        "button",
        { class: on ? "picker-chip on" : "picker-chip", style: `--accent:${p.accent}` },
        h("i", { class: "picker-dot" }),
        h("span", { text: t(p.name) }),
      );
      chip.addEventListener("click", () => {
        if (p.id === State.settings.chatProvider) return;
        State.settings = { ...State.settings, chatProvider: p.id };
        saveSettings();
        Sound.play("pop");
        drawChips();
        void loadModels();
        onChange();
      });
      chips.append(chip);
    }
  }

  function status(text: string, withSettings = false) {
    clear(list);
    const line = h("div", { class: "picker-status", text });
    if (withSettings) {
      line.append(
        h("button", {
          class: "picker-link",
          text: tl(STRINGS.openSettings),
          onclick: () => void Bridge.openSettingsWindow(),
        }),
      );
    }
    list.append(line);
  }

  function drawModels(p: ProviderDef, models: ModelInfo[]) {
    clear(list);
    const current = activeModel(State.settings);
    for (const m of models) {
      const on = m.id === current;
      const row = h(
        "button",
        { class: on ? "picker-model on" : "picker-model", style: `--accent:${p.accent}`, title: m.id },
        h("span", { class: "picker-model-name", text: m.label }),
        on ? svg(ICONS.check, 11, { stroke: 2.2 }) : null,
      );
      row.addEventListener("click", () => {
        State.settings = withModel(State.settings, p.id, m.id);
        saveSettings();
        Sound.play("blip");
        close();
      });
      list.append(row);
    }
    list.querySelector(".picker-model.on")?.scrollIntoView({ block: "nearest" });
  }

  async function loadModels() {
    const p = providerDef(State.settings.chatProvider);
    const ticket = ++request;
    const cached = p.urlField ? undefined : cache.get(p.id);
    if (cached) {
      drawModels(p, cached);
      return;
    }
    // Nothing is asked of a provider that has no key yet.
    if (p.key && !(await Bridge.secretPresent(p.key))) {
      if (ticket === request) status(t(STRINGS.noKey), true);
      return;
    }
    if (ticket !== request) return;
    status(t(STRINGS.loading));
    try {
      const models = await Bridge.chatModels(p.id);
      if (ticket !== request) return;
      if (!p.urlField) cache.set(p.id, models);
      const keep = pickModel(p, models.map((m) => m.id), activeModel(State.settings));
      if (keep && keep !== activeModel(State.settings)) {
        State.settings = withModel(State.settings, p.id, keep);
        saveSettings();
        onChange();
      }
      drawModels(p, models);
    } catch (err) {
      if (ticket === request) status(String(err).replace(/^Error:\s*/, ""), Boolean(p.key));
    }
  }

  function open() {
    isOpen = true;
    el.classList.add("on");
    drawChips();
    onChange();
    void loadModels();
  }

  function close() {
    isOpen = false;
    request++;
    el.classList.remove("on");
    onChange();
  }

  return {
    el,
    open,
    close,
    get isOpen() {
      return isOpen;
    },
  };
}

// ── View ──────────────────────────────────────────────────────────────────────

export function buildPrompt(onHeightChange: () => void, quick?:QuickHandler): ViewHost {
  const el = h('div', { class: 'view' });
  let child: ViewHost | null = null;
  let backend = '';
  let disposed = false;
  function sync() {
    if (disposed) return;
    const wanted = State.settings.chatProvider === 'codex' ? 'codex' : 'novo';
    if (wanted !== backend) {
      backend = wanted;
      const previous = child;
      child = null;
      previous?.dispose?.();
      State.chatHistory = [];
      child = wanted === 'codex' ? buildCodexPrompt(onHeightChange) : buildAccountPrompt(onHeightChange,quick);
      child.el.classList.remove('view');
      child.el.style.height = '100%';
      clear(el);
      el.append(child.el);
      el.dataset.backend = wanted;
    }
    child?.sync();
  }
  sync();
  return { el, sync, focus: () => child?.focus?.(), dispose() {
    if (disposed) return;
    disposed = true;
    child?.dispose?.();
    child = null;
  } };
}

/** The signed-in Novo account and server history remain independent of local plan chat. */
function buildAccountPrompt(onHeightChange: () => void, quick?:QuickHandler): ViewHost {
  let dictation: CompanionDictation | null = null;
  const dialogue=new Dialogue();
  let following=false;
  let followTimer:ReturnType<typeof setTimeout>|undefined;
  let watchdog:ReturnType<typeof setTimeout>|undefined;
  const playback=buildReplySpeech(()=>dictation?.cancel(),afterSpeech);
  const conversations=buildChoiceMenu('novo-conversations',t('Conversación de Novo'),value=>{++speechTurn;playback.stop();voiceDraft=false;speakLocalResult=false;localExchange=null;localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;void controller.selectConversation(value);},open=>{body.classList.toggle('history-open',open);});
  const settingsButton=h('button',{type:'button',class:'novo-chat-settings','aria-label':tl('Configuración del chat'),title:tl('Configuración del chat'),onclick:()=>void Bridge.openSettingsWindow('assistant')},svg(ICONS.gear,12));
  const connect=h('button',{type:'button',class:'novo-chat-link',text:tl('Conectar'),onclick:()=>void Bridge.openNovo()});
  const voiceBadge=h('button',{class:'novo-mode',type:'button',onclick:()=>toggleSession()},signalBars(),h('span',{class:'novo-mode-label'}));
  const header=h('div',{class:'novo-chat-heading'},conversations.el,connect,voiceBadge,playback.el,settingsButton);
  const chip=h('div',{class:'novo-unshared-file'});
  const log=h('div',{class:'chat-log','aria-label':tl('Mensajes de la cuenta')});
  let followLatest=true;
  log.addEventListener('scroll',()=>{followLatest=log.scrollHeight-log.scrollTop-log.clientHeight<24;});
  const actionPanel=h('div',{class:'novo-action-list','aria-live':'polite'});
  const error=h('div',{class:'novo-chat-error',role:'status','aria-live':'polite'});
  const voiceStatus=h('div',{class:'novo-voice-status',role:'status','aria-live':'polite',hidden:true});
  const retryVoice=h('button',{type:'button',class:'novo-voice-retry',text:'Volver a escuchar',hidden:true});
  retryVoice.addEventListener('click',()=>startVoiceDraft());
  const input=h('input',{class:'chat-input',type:'text',maxlength:12000,'aria-label':tl('Mensaje para Novo'),placeholder:tl('Habla con Novo…')});
  const send=h('button',{class:'send-btn','aria-label':tl('Enviar mensaje')},svg(ICONS.arrowUp,11));
  const voiceButton=h("button",{type:"button",class:"novo-voice-button","aria-label":tl(VOICE_LABELS.start),title:tl(VOICE_LABELS.start)},svg(ICONS.mic,14,{stroke:1.8}));
  const cancel=h('button',{class:'novo-chat-link',text:tl('Cancelar respuesta'),onclick:()=>{endSession();if(localBusy&&!localRequestId){++speechTurn;localExchange=null;}cancelDesktop();void controller.cancel();}});
  const bar=h('div',{class:'chat-bar'},input,cancel,voiceButton,send);
  const welcome=h('div',{class:'novo-welcome',hidden:true});
  const shortcuts=h('div',{class:'novo-starters',hidden:true});
  const examples=[
    ['Abrir y ampliar', 'Abre Codex y maximízalo'],
    ['Retomar proyecto', 'Abre VS Code y retoma '],
    ['Controles', 'Inspecciona '],
    ['Mouse', 'Captura '],
  ];
  for(const [label,draft] of examples){
    const icon=[ICONS.arrowUpRight,ICONS.stack,ICONS.eye,'M5 3l13 10-6 1 3 6-3 1-3-6-4 4z'][shortcuts.children.length];
    const button=h('button',{type:'button',class:'novo-starter',title:draft},svg(icon,13),h('span',{text:label}));
    button.addEventListener('click',()=>{
      if(input.value||localBusy||input.disabled)return;
      input.value=draft; voiceDraft=false; syncSend(); input.focus();
    });
    shortcuts.append(button);
  }
  const body=h('div',{class:'chat-body novo-chat-body'},header,chip,log,welcome,shortcuts,actionPanel,error,voiceStatus,retryVoice,playback.status,bar);
  const el=h('div',{class:'view'},h('div',{class:'card wash chat-card'},body));
  (el.querySelector('.card') as HTMLElement).style.setProperty('--wash','rgba(99,102,241,0.5)');
  let renderedConversation:unknown=null;let renderedPending='';let renderedActive:string|null=null;
  type Exchange={request:string;response:string;continuing?:boolean;step?:DesktopStep;progress?:{labels:string[];index:number}};
  let localExchange:Exchange|null=null;
  let localWindows:DesktopWindowChoice[]=[];
  let localElements:DesktopElementChoice[]=[];
  type Change='point'|'toggle'|'select'|'invoke'|'set-text';
  type Review={item:DesktopElementChoice;action:Change;value?:string};
  let review:Review|null=null;
  let target:DesktopCommand['target'];
  let windowName='';
  let currentApp='';
  let pendingScroll:DesktopCommand['scroll'];
  let handsFree=false;let voiceDraft=false;let speakLocalResult=false;
  function showControls(snapshot?:DesktopElementSnapshot){
    localElements=snapshot?.controls??[];
    review=null;
    if(!target||!snapshot||!localExchange)return;
    const item=resolveControl(snapshot,target);
    if(item){
      review={item,action:target.kind,value:target.kind==='set-text'?target.value:undefined};
    }else{
      localExchange.response=target.kind==='toggle'?'No cambié nada. Verifica que el interruptor sea único, esté visible y necesite el cambio.':'No encontré una coincidencia única y habilitada. Revisa los controles o cancela.';
    }
    target=undefined;
  }
  function dismissChoice(){
    cancelDesktop();
    localExchange=null;
    void Bridge.desktopCaptureDiscard().catch(()=>{});
    draw();
  }
  let localImage:DesktopWindowImage|null=null;
  let localPixel:{id:string;x:number;y:number}|null=null;
  let localPlan:DesktopCommand[]|null=null;
  let planningGoal:string|null=null;
  let localWindowAction:DesktopWindowAction|'inspect'|'capture'='focus';
  let localBusy=false;let localRequestId:string|null=null;
  function cancelDesktop(){
    review=null;target=undefined;windowName='';currentApp='';pendingScroll=undefined;
    if(!localRequestId){localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;return;}
    ++speechTurn;
    if(localExchange)localExchange={request:localExchange.request,response:'Detuve la secuencia. Revisa la ventana si la acción ya había empezado.'};
    localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;
    void Bridge.desktopActionCancel(localRequestId).catch(()=>{});
  }
  let reprompted=false;
  function enableSession(){
    if(disposed||!speechAccount||controller.state.account?.revocationPending||State.paused||State.pendingApproval||State.desktopChoiceOpen||
      State.mode!=='expanded'||State.view!=='prompt'||State.settings.voiceInputMode!=='local')return false;
    State.voiceSession=true;
    clearTimeout(watchdog);
    watchdog=setTimeout(()=>{if(State.voiceSession)interrupt();},150000);
    State.notify();
    return true;
  }
  function endSession(){
    clearTimeout(followTimer);clearTimeout(watchdog);following=false;reprompted=false;
    if(State.voiceSession){State.voiceSession=false;dialogue.clear();State.notify();}
  }
  function interrupt(){
    if(disposed)return;
    endSession();handsFree=false;++speechTurn;
    playback.stop();dictation?.cancel();
    if(localBusy)cancelDesktop();
    if(controller.state.activeRequestId)void controller.cancel();
    voiceStatus.hidden=true;retryVoice.hidden=true;syncSend();
  }
  function toggleSession(){
    if(State.voiceSession){interrupt();return;}
    if(State.settings.voiceInputMode!=='local'){void Bridge.openSettingsWindow('assistant');return;}
    if(!input.value&&!State.voiceDraftBlocked&&!dictation?.isListening&&enableSession())startVoiceDraft('wake');
  }
  function afterSpeech(finished:boolean){
    if(!State.voiceSession||disposed)return;
    if(!finished){endSession();return;}
    const turn=speechTurn;
    clearTimeout(followTimer);
    // Let the output buffer finish before opening the local input device.
    followTimer=setTimeout(()=>{
      if(disposed||!State.voiceSession||turn!==speechTurn)return;
      if(input.value||State.voiceDraftBlocked||State.voiceSpeaking||localBusy||dictation?.isListening||
        controller.state.activeRequestId||controller.state.account?.revocationPending||!enableSession()){
        endSession();return;
      }
      following=true;
      startVoiceDraft('wake');
    },350);
  }
  function canSubmit(automatic=false){
    const text=input.value||'';
    const intent=automatic?dialogue.interpretHandsFree(text):dialogue.interpret(text);
    const local=!State.paused&&controller.state.phase==='idle'&&!controller.state.account?.revocationPending&&
      controller.state.account?.state==='connected'&&((quick&&intent.quick)||intent.clarify||intent.close||intent.listen);
    return !!local || controller.canSend || (controller.canControlDesktop && !!(intent.command||intent.sequence||intent.planGoal||parseDesktopPlan(text)||desktopPlanningGoal(text)));
  }
  function syncBadge(){
    const mode=State.paused?'Pausado':State.voiceSpeaking?'Hablando':State.voiceCaptureActive?
      State.stateOverride==='thinking'?'Procesando':'Escuchando':localBusy?'En curso':State.desktopChoiceOpen?'En revisión':
      State.settings.voiceInputMode==='local'?'Voz local':State.settings.voiceInputMode==='cloud'?'Voz en línea':'Solo texto';
    voiceBadge.setAttribute('aria-pressed',String(State.voiceSession));
    const title=State.voiceSession?'Finalizar conversación':State.settings.voiceInputMode==='local'?'Conversar por voz':'Configurar voz';
    voiceBadge.setAttribute('aria-label',title);voiceBadge.setAttribute('title',title);
    voiceBadge.disabled=!State.voiceSession&&!!(input.value||localBusy||State.voiceDraftBlocked||State.pendingApproval||State.desktopChoiceOpen||dictation?.isListening);
    const label=voiceBadge.querySelector('.novo-mode-label');
    const badge=State.voiceSession?mode+' · Finalizar':mode==='Voz local'&&speechAccount?'Conversar':mode;
    if(label&&label.textContent!==badge)label.textContent=badge;
    voiceBadge.dataset.active=String(State.voiceCaptureActive||State.voiceSpeaking||localBusy);
  }
  function syncSend(){
    syncBadge();
    const blocked=Boolean(input.value)||localBusy||!!controller.state.activeRequestId||
      controller.state.assistantActions.some(action=>action.status==='proposed');
    if(!disposed&&State.voiceDraftBlocked!==blocked){State.voiceDraftBlocked=blocked;State.notify();}
    send.disabled=!canSubmit()||Boolean(dictation?.isListening)||localBusy;
    welcome.hidden=!!input.value||!!localExchange||!!dictation?.isListening||!voiceStatus.hidden||!error.hidden||
      !!controller.state.conversation||!!controller.state.assistantActions.length||!!controller.state.pendingMessage;
    welcome.textContent='¿Qué hacemos hoy?';
    shortcuts.hidden=!controller.canControlDesktop||!!input.value||!!localExchange||!!dictation?.isListening||!voiceStatus.hidden||
      !!controller.state.conversation||!!controller.state.assistantActions.length||!!controller.state.pendingMessage;
  }
  let live:HTMLElement|null=null;let disposed=false;
  let speechTurn=0;let speechAccount='';
  const currentSpeechTurn=(turn:number)=>!disposed&&turn===speechTurn&&State.view==='prompt';
  let stopSettings:(()=>void)|null=null;
  dictation=new CompanionDictation({
    transcript(text,recognized,source){
      const auto=handsFree && source==='wake' && recognized && !input.value && !disposed
        && State.mode==='expanded' && State.view==='prompt' && !State.paused && !State.pendingApproval
        && !State.desktopChoiceOpen && !State.voiceSpeaking && !localBusy && !State.voiceDraftBlocked
        && (State.settings.voiceWakeEnabled||State.voiceSession) && State.settings.voiceInputMode==='local';
      handsFree=false;reprompted=false;
      input.value=text;voiceDraft=Boolean(recognized&&text.trim());syncSend();
      // Use the same command parser, permissions and review UI as an explicit Send.
      if(auto && canSubmit(true)) void submit(true);
      else if(auto && State.voiceSession && speechAccount && !controller.state.account?.revocationPending){
        // A conversation has no Send button in its turn-taking contract.
        // Keep the transcript visible in the exchange, without blocking
        // the next wake or silently forwarding a command.
        input.value='';voiceDraft=false;
        localExchange={request:text,response:'No pude procesar esa petición. ¿Puedes decirla de otra forma?'};
        draw();playback.readReply(true);
      }
      else if(State.voiceSession)endSession();
    },
    preparing(){
      State.voiceCaptureActive=true;welcome.hidden=true;shortcuts.hidden=true;
      voiceStatus.textContent=t('Preparando el micrófono…');voiceStatus.hidden=false;delete voiceStatus.dataset.error;
      voiceButton.setAttribute('aria-label',t(VOICE_LABELS.stop));voiceButton.replaceChildren(svg(ICONS.stop,11,{stroke:1.8}));
      send.disabled=true;input.disabled=true;State.stateOverride='thinking';State.notify();onHeightChange();
    },
    listening(active,source){
      if(active)State.voiceCaptureActive=true;
      // Let the terminal event publish a draft or error before rearming.
      else queueMicrotask(()=>{
        if(!disposed&&!dictation?.isListening){State.voiceCaptureActive=false;State.notify();}
      });
      body.classList.toggle('voice-listening',active);
      voiceButton.classList.toggle('listening',active);
      voiceButton.setAttribute("aria-label",t(active?VOICE_LABELS.stop:VOICE_LABELS.start));
      voiceButton.replaceChildren(svg(active?ICONS.stop:ICONS.mic,active?11:14,{stroke:1.8}));
      voiceStatus.textContent=active&&following?'Te escucho · Sigue hablando sin decir «Novo»':active&&handsFree?'Te escucho · Se enviará al terminar de hablar':active?t("Listening… press the microphone button again to stop"):"";
      voiceStatus.hidden=!active&&!voiceStatus.dataset.error;
      if(active)delete voiceStatus.dataset.error;
      if(active)welcome.hidden=true;
      State.stateOverride=active?"listening":null;
      State.notify();
      syncSend();if(active)send.disabled=true;
      input.disabled=active||localBusy||Boolean(controller.state.activeRequestId);
      onHeightChange();
      if(active&&source==='wake'&&!following)Sound.play('voice-ready');
    },
    processing(){voiceStatus.textContent=t("Transcribing on this PC…");voiceStatus.hidden=false;State.stateOverride='thinking';State.notify();onHeightChange();},
    stopped(){handsFree=false;endSession();},
    error(kind){
      if(kind==='uncertain'&&handsFree&&State.voiceSession&&!reprompted&&!State.paused&&!State.pendingApproval&&!input.value){
        reprompted=true;handsFree=false;voiceStatus.hidden=true;retryVoice.hidden=true;
        // One clarification, never replay an action or lower the acceptance threshold.
        playback.say('No distinguí la frase. ¿Puedes repetirla?');return;
      }
      if(following&&kind==='no-speech'){
        handsFree=false;endSession();retryVoice.hidden=true;voiceStatus.hidden=true;syncSend();return;
      }
      endSession();
      if(handsFree && speechAccount && !State.paused && ['uncertain','no-speech'].includes(kind))
        playback.repeatPrompt();
      handsFree=false;
      retryVoice.hidden=!['uncertain','no-speech','failed','busy'].includes(kind);
      voiceStatus.textContent=dictationMessage(kind);voiceStatus.hidden=false;welcome.hidden=true;shortcuts.hidden=true;voiceStatus.dataset.error='true';onHeightChange();
    },
  });
  const controller=new NovoChatController({...Bridge,contextSearch:async query=>{
    const context=await Bridge.contextSearch(query);
    if(State.settings.novoLocalConnections){
      const agents=State.tasks.filter(task=>task.id==='integration_codex'&&task.sessionCwd).slice(0,8).map(task=>({
        agent:'Codex',folder:task.sessionCwd!.split(/[\\/]/).filter(Boolean).pop()?.slice(0,120),state:task.state,
      }));
      if(agents.length)context.connections={...context.connections,codex:JSON.stringify({observedAt:new Date().toISOString(),sessions:agents,note:'Estado observado por hooks; no incluye el historial de conversaciones de Codex.'})};
    }
    return context;
  }},onEvent,draw);
  void onEvent<Settings>('settings-changed',settings=>{
    endSession();dialogue.clear();
    cancelDesktop();localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;State.settings={...State.settings,...settings};draw();
    playback.settingsChanged();
    dictation?.cancel();
  }).then(stop=>{if(disposed)stop();else stopSettings=stop;});

  function draw() {
    if(disposed)return;
    const state=controller.state;const busy=state.activeRequestId!==null;
    const accountKey=state.account?.state==='connected'?state.account.authorization?.user.id??'':'';
    if(accountKey!==speechAccount){endSession();dialogue.clear();cancelDesktop();speechAccount=accountKey;++speechTurn;playback.stop();dictation?.cancel();voiceDraft=false;speakLocalResult=false;localExchange=null;localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;}
    const replies=(state.conversation?.messages??[]).filter(m=>m.role==='assistant');
    playback.update(state.account?.state==='connected'?`${state.account.authorization?.user.id}/${state.conversation?.id??''}`:'',(!localExchange?.continuing?localExchange?.response:undefined)??replies[replies.length-1]?.content??'');
    connect.hidden=state.account?.state==='connected'||state.phase==='loading';
    conversations.setOptions([{value:'',label:t('Nueva conversación')},...state.conversations.map(c=>({value:c.id,label:c.title}))],state.conversation?.id??'',busy||localBusy||state.phase==='loading');
    syncSend();input.disabled=busy||localBusy||Boolean(dictation?.isListening);cancel.hidden=!busy&&!localBusy;voiceButton.disabled=busy||localBusy;
    error.textContent=state.error?.message??(state.phase==='loading'?'Verificando cuenta…':'');
    error.hidden=!error.textContent;syncSend();
    if(renderedConversation!==state.conversation||renderedPending!==state.pendingMessage||renderedActive!==state.activeRequestId){
      if((renderedConversation as {id?:string}|null)?.id!==state.conversation?.id)followLatest=true;
      renderedConversation=state.conversation;renderedPending=state.pendingMessage;renderedActive=state.activeRequestId;
      clear(log);live=null;
      for(const message of state.conversation?.messages??[])if(message.role!=='system')log.append(bubble({id:0,role:message.role,content:message.content}));
      if(state.pendingMessage)log.append(bubble({id:0,role:'user',content:state.pendingMessage}));
      if(busy)log.append(typingDots());
      // Presentation mirror consumed only by the unchanged island height policy.
      // It is never used as request history; UUID/revision remain in the controller.
      State.chatHistory=(state.conversation?.messages??[]).filter(m=>m.role!=='system').map((m,index)=>({id:index,role:m.role as 'user'|'assistant',content:m.content}));
      if(state.pendingMessage)State.chatHistory.push({id:-1,role:'user',content:state.pendingMessage});
      onHeightChange();
    }
    if(state.liveText){if(!live){log.querySelector('.typing')?.parentElement?.remove();live=h('div',{class:'reply'});log.append(h('div',{class:'chat-row'},live));}renderMarkdown(live,state.liveText);}
    clear(actionPanel);
    for(const action of state.assistantActions){
      const card=h('section',{class:`novo-action-card ${action.status}`,'aria-label':`Acción de Novo: ${action.title}`});
      card.append(h('div',{class:'novo-action-title',text:action.title}),h('div',{class:'novo-action-description',text:action.status==='proposed'?'Novo propone crear esta tarea.':action.status==='succeeded'?'Tarea creada en Novo.':action.status==='rejected'?'No se creó la tarea.':'La propuesta venció sin cambios.'}));
      if(action.dueDate)card.append(h('div',{class:'novo-action-description',text:'Fecha: '+action.dueDate}));
      if(action.status==='proposed'){
        const controls=h('div',{class:'novo-action-controls'});
        for(const [decision,label] of [['confirm','Aprobar'],['deny','Ahora no']] as const){
          const button=h('button',{type:'button',class:decision==='confirm'?'novo-action-approve':'novo-action-deny',text:label,'aria-label':`${label}: ${action.title}`});
          button.disabled=state.actionBusyId===action.id||Boolean(state.actionBusyId);
          button.addEventListener('click',()=>void controller.decideAssistantAction(action.id,action.revision,decision));
          controls.append(button);
        }
        card.append(controls);
      }
      actionPanel.append(card);
    }
    if(state.actionError)actionPanel.append(h('p',{class:'novo-action-error',role:'status',text:state.actionError}));
    if(!controller.canControlDesktop){localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;}
    if(controller.state.account?.authorization?.capabilities.desktopRead!==true){localElements=[];localImage=null;localPixel=null;}
    if(localExchange){
      const list=h('section',{class:'novo-action-card novo-local-receipt','aria-label':t('Resultado local de Novo')},h('div',{class:'novo-action-title',text:localExchange.request}),h('div',{class:'novo-action-description',text:localExchange.response}));
      list.dataset.step=(localWindows.length||localElements.length||localPlan||planningGoal||localImage)?'choose':localBusy?(localExchange.step??'apply'):'done';
      if(localBusy&&localExchange.progress){
        const {labels,index}=localExchange.progress;
        list.replaceChildren(h('div',{class:'novo-action-title',text:localExchange.request}),stepTrack(labels,index));
      }
      if(planningGoal){
        const approve=h('button',{type:'button',class:'novo-action-approve',text:'Novo web'});
        const jarvis=h('button',{type:'button',class:'novo-action-deny novo-jarvis',text:'OpenJarvis',title:'Requiere el servicio local de OpenJarvis y Ollama'});
        jarvis.disabled=localBusy;jarvis.addEventListener('click',()=>{if(planningGoal&&!localBusy)void requestDesktopPlan(planningGoal,'openjarvis');});
        const ultron=h('button',{type:'button',class:'novo-action-deny novo-ultron',text:'OpenUltron',title:'Requiere el servicio local de OpenUltron y Ollama'});
        ultron.disabled=localBusy;ultron.addEventListener('click',()=>{if(planningGoal&&!localBusy)void requestDesktopPlan(planningGoal,'openultron');});
        approve.disabled=localBusy||!controller.canSend;approve.addEventListener('click',()=>{if(planningGoal&&!localBusy)void requestDesktopPlan(planningGoal);});
        const reject=h('button',{type:'button',class:'novo-action-deny',text:'Cancelar'});
        reject.addEventListener('click',()=>{planningGoal=null;localExchange={request:localExchange?.request??'',response:'Consulta descartada.'};draw();});
        list.append(h('div',{class:'novo-planners'},approve,jarvis,ultron,reject));
      }
      if(localPlan){
        const steps=h('ol',{class:'novo-desktop-plan'});
        for(const command of localPlan)steps.append(h('li',{text:describeDesktopStep(command)}));
        const approve=h('button',{type:'button',class:'novo-action-approve',text:'Ejecutar secuencia'});
        approve.disabled=localBusy;approve.addEventListener('click',()=>{if(!localPlan||localBusy||State.paused||State.pendingApproval||!controller.canControlDesktop)return;const commands=localPlan;localPlan=null;planningGoal=null;void runDesktopCommand(localExchange?.request??'',commands.at(-1)!,++speechTurn,false,commands);});
        const reject=h('button',{type:'button',class:'novo-action-deny',text:'Cancelar'});
        reject.addEventListener('click',()=>{localPlan=null;planningGoal=null;localExchange={request:localExchange?.request??'',response:'Secuencia descartada.'};draw();});
        list.append(steps,approve,reject);
      }
      if(localImage){
        const image=h('img',{class:'novo-window-preview',src:localImage.dataUrl,alt:'Captura de la ventana seleccionada'});
        const close=h('button',{type:'button',class:'novo-action-deny novo-close',text:'Cerrar captura'});
        close.addEventListener('click',()=>{localImage=null;localPixel=null;void Bridge.desktopCaptureDiscard().catch(()=>{});draw();});const frame=h('div',{class:'novo-capture-frame'},image);
        frame.style.setProperty('--ratio',String(localImage.width/localImage.height));
        const tools=h('div',{class:'novo-capture-actions'});
        list.classList.add('novo-capture');
        list.replaceChildren(frame,tools);
        tools.append(h('div',{class:'novo-action-title',text:localBusy?'Verificando…':localPixel?'Cursor de Novo':'Selecciona un punto'}));
        if(localImage.id&&localImage.canClick){
          const captureId=localImage.id;
          const snapshot=localImage;
          image.style.cursor='crosshair';
          image.addEventListener('click',event=>{
            if(localBusy||localImage!==snapshot)return;
            const point=snapshotPixel({x:event.clientX,y:event.clientY},image.getBoundingClientRect(),snapshot);
            if(point){localPixel={id:captureId,...point};draw();}
          });
          if(localPixel?.id===captureId){
            const selected=localPixel;
            const marker=h('span',{class:'novo-target','aria-hidden':'true'});
            marker.style.left=((selected.x+0.5)/snapshot.width*100)+'%';
            marker.style.top=((selected.y+0.5)/snapshot.height*100)+'%';
            frame.append(marker);
            const buttons=h('div',{class:'novo-pointer-tools'});
            for(const [operation,label] of [['move','Señalar'],['scroll-up','Subir'],['scroll-down','Bajar'],['click','Confirmar clic']] as const){
              const approve=h('button',{type:'button',class:operation==='click'?'novo-action-approve novo-confirm':'novo-action-deny',text:label,title:label+' ('+selected.x+', '+selected.y+')'});
              approve.disabled=localBusy;
              approve.addEventListener('click',()=>void clickCapture(selected,operation));
              buttons.append(approve);
            }
            tools.append(buttons);
          }else tools.append(h('small',{text:'Señala, desplázate o haz clic en la ventana sin mover tu mouse.'}));
        }
        if(localImage.id&&controller.canSend){
          const captureId=localImage.id;
          const analyze=h('button',{type:'button',class:'novo-action-approve',text:'Compartir con IA…'});
          analyze.disabled=localBusy;
          analyze.addEventListener('click',()=>{
            if(localBusy||localImage?.id!==captureId)return;
            const confirm=h('button',{type:'button',class:'novo-action-approve',text:'Enviar captura a IA y analizar'});
            confirm.addEventListener('click',()=>void analyzeCapture(captureId));
            tools.replaceChildren(h('small',{text:'Novo web y Gemini recibirán esta imagen. Evita compartir contenido privado.'}),confirm,close);
          });
          tools.append(analyze);
        }
        close.disabled=localBusy;
        tools.append(close);
      }
      if(localWindows.length)list.append(h('div',{class:'novo-action-description',text:t('Elige una ventana')}));
      for(const item of localWindows){
        const row=h('div',{class:'row'},h('span',{text:item.title||t('Ventana sin título')}),h('span',{class:'spacer'}));
        const button=h('button',{type:'button',class:'novo-action-approve',text:t('Aplicar')});
        button.disabled=localBusy;button.addEventListener('click',()=>void applyWindowAction(item));row.append(button);list.append(row);
      }
      if(localElements.length&&review&&localElements.includes(review.item)){
        const pending=review;
        const verb={point:'Señalar',toggle:pending.item.toggleState==='on'?'Desactivar':'Activar',select:'Seleccionar',invoke:'Pulsar','set-text':'Reemplazar texto en'}[pending.action];
        const confirm=h('button',{type:'button',class:'novo-action-approve novo-confirm',text:'Confirmar una vez'});
        const reject=h('button',{type:'button',class:'novo-action-deny novo-reject',text:'Cancelar'});
        confirm.disabled=localBusy;
        confirm.addEventListener('click',()=>{
          if(review!==pending||localBusy||State.paused||!canApply())return;
          review=null;
          void applyElement(pending.item,pending.action,pending.value);
        });
        reject.addEventListener('click',()=>{if(review===pending)dismissChoice();});
        list.classList.add('novo-review');
        list.replaceChildren(h('div',{class:'novo-review-heading',text:'Necesito tu confirmación'}),
          h('div',{class:'novo-review-operation',text:verb+' «'+pending.item.label+'» en '+windowName}),
          ...(pending.value!==undefined?[h('div',{class:'novo-review-value',text:pending.value})]:[]),
          h('div',{class:'novo-action-controls'},reject,confirm));
      }else if(localElements.length){
        const controls=h('div',{class:'novo-ui-controls','aria-label':'Controles accesibles de la ventana'});
        for(const item of localElements){
          const label=h('div',{class:'novo-ui-label'},h('span',{text:item.label}),h('small',{text:({button:'Botón',checkbox:'Casilla',combobox:'Lista',field:'Campo',link:'Enlace',menuitem:'Menú',radio:'Opción',slider:'Deslizador',tab:'Pestaña'} as Record<string,string>)[item.role]??'Control'}));
          const row=h('div',{class:'novo-ui-control'},label);
          if(item.enabled){
            const point=h('button',{type:'button',class:'novo-action-deny',title:'Señalar sin hacer clic','aria-label':'Señalar '+item.label},svg(ICONS.eye,14,{stroke:1.8}));
            point.disabled=localBusy;point.addEventListener('click',()=>void applyElement(item,'point'));row.append(point);
          }
          if(item.enabled&&item.canFocus){
            const button=h('button',{type:'button',class:'novo-action-deny',text:'Enfocar','aria-label':'Enfocar '+item.label});
            button.disabled=localBusy;button.addEventListener('click',()=>void applyElement(item,'focus'));row.append(button);
          }
          if(item.enabled&&item.selected===false){
            const button=h('button',{type:'button',class:'novo-action-approve',text:'Seleccionar','aria-label':'Seleccionar '+item.label});
            button.disabled=localBusy;button.addEventListener('click',()=>proposeChange(item,'select'));row.append(button);
          }
          if(item.enabled&&item.toggleState){
            const text=item.toggleState==='on'?'Desactivar':'Activar';
            const button=h('button',{type:'button',class:'novo-action-approve',text,'aria-label':text+' '+item.label});
            button.disabled=localBusy;button.addEventListener('click',()=>proposeChange(item,'toggle'));row.append(button);
          }
          if(item.enabled&&item.canInvoke&&!item.toggleState){
            const button=h('button',{type:'button',class:'novo-action-approve',text:'Accionar','aria-label':'Ejecutar '+item.label});
            button.disabled=localBusy;button.addEventListener('click',()=>proposeChange(item,'invoke'));row.append(button);
          }
          if(item.enabled&&item.canSetText){
            const field=h('input',{type:'text',maxlength:512,placeholder:'Nuevo texto',autocomplete:'off','aria-label':'Texto a introducir'});
            const button=h('button',{type:'button',class:'novo-action-approve',text:'Reemplazar texto'});
            button.disabled=true;field.addEventListener('input',()=>{button.disabled=!field.value.trim()||localBusy;});
            button.addEventListener('click',()=>proposeChange(item,'set-text',field.value));row.append(field,button);
          }
          controls.append(row);
        }
        const close=h('button',{type:'button',class:'novo-action-deny',text:'Cancelar inspección'});
        close.addEventListener('click',dismissChoice);
        list.append(close,controls);
      }
      actionPanel.append(list);
    }
    if(!localElements.length)review=null;
    const choosing=localWindows.length>0||localElements.length>0||!!localImage||!!localPlan||!!planningGoal;
    actionPanel.classList.toggle('desktop-choice',choosing);
    if(choosing||state.assistantActions.some(a=>a.status==='proposed'))endSession();
    if(State.desktopChoiceOpen!==choosing){State.desktopChoiceOpen=choosing;onHeightChange();}
    actionPanel.hidden=state.assistantActions.length===0&&!state.actionError&&!localExchange;
    if(choosing&&(review||localImage)&&!actionPanel.matches?.(':focus-within'))actionPanel.scrollTop=0;
    if(followLatest)log.scrollTop=log.scrollHeight;
    State.desktopRunning=!!localRequestId&&localBusy;
    cancel.classList.toggle('novo-stop-desktop',State.desktopRunning);
    cancel.textContent=State.desktopRunning?'Detener':t('Cancelar respuesta');
    State.stateOverride=dictation?.isListening?'listening':busy?'thinking':localBusy?'working':(localWindows.length||localElements.length||localPlan||planningGoal)?'question':null;State.notify();
    syncFile();
  }
  function syncFile(){const name=State.droppedFile?.name??'';chip.textContent=name?`${name} · archivo local, no compartido`:'';chip.hidden=!name;}
  async function clickCapture(point:{id:string;x:number;y:number},operation:'move'|'click'|'scroll-up'|'scroll-down'){
    if(localBusy||State.paused||!canApply()||!controller.canControlDesktop||localImage?.id!==point.id||localPixel!==point)return;
    const turn=++speechTurn;localBusy=true;localRequestId=crypto.randomUUID();
    if(operation!=='move'){localImage=null;localPixel=null;}
    localExchange={request:localExchange?.request??'Clic',response:'Verificando que la captura siga vigente…'};draw();
    try{
      await Bridge.desktopClickCapture(point.id,localRequestId,point.x,point.y,operation);
      if(currentSpeechTurn(turn))localExchange={request:localExchange.request,response:operation==='move'?'Señalé el destino con el cursor de Novo. Tu mouse sigue libre.':operation==='click'?'Windows aceptó el clic. Comprueba el resultado en la ventana.':'Windows aceptó el desplazamiento. Comprueba la ventana.'};
    }catch{if(currentSpeechTurn(turn)){localImage=null;localPixel=null;localExchange={request:localExchange.request,response:'No pude confirmar la acción del mouse. La ventana pudo cambiar, estar cubierta o no ser compatible. Captura de nuevo.'};}}
    finally{localBusy=false;localRequestId=null;if(!disposed)draw();}
  }
  async function analyzeCapture(id:string){
    if(localBusy||State.paused||!canApply()||!controller.canSend||!controller.canControlDesktop||localImage?.id!==id)return;
    const turn=++speechTurn;localBusy=true;localRequestId=crypto.randomUUID();
    localImage=null;localPixel=null;
    localExchange={request:localExchange?.request??'Captura',response:'Analizando la captura autorizada…'};draw();
    try{
      const answer=await Bridge.desktopAnalyzeCapture(id,localRequestId);
      if(currentSpeechTurn(turn))localExchange={request:localExchange.request,response:answer};
    }catch{if(currentSpeechTurn(turn))localExchange={request:localExchange.request,response:'No pude analizar esta captura: puede haber caducado o el modelo visual no estar disponible. Captura de nuevo si quieres reintentar.'};}
    finally{localBusy=false;localRequestId=null;if(!disposed)draw();}
  }
  async function requestDesktopPlan(goal:string,planner:'novo'|'openjarvis'|'openultron'='novo'){
    const local=planner!=='novo';
    const name={novo:'Novo web',openjarvis:'OpenJarvis',openultron:'OpenUltron'}[planner];
    if(localBusy||State.paused||State.pendingApproval||!controller.canControlDesktop||!controller.state.account?.authorization?.capabilities.aiChat||(!local&&!controller.canSend))return;
    const turn=++speechTurn;
    planningGoal=null;localBusy=true;localRequestId=crypto.randomUUID();
    localExchange={request:localExchange?.request??goal,response:name+' está preparando una propuesta. Todavía no ejecuta acciones.'};draw();
    try{
      const result=await Bridge.desktopPlan(goal,localRequestId,planner);
      if(!currentSpeechTurn(turn))return;
      if(!validDesktopProposal(result))throw new Error('invalid_plan');
      localPlan=result.steps.length?result.steps:null;
      localExchange={request:localExchange.request,response:localPlan?'Revisa los pasos que propuso '+name+' antes de ejecutarlos.':result.clarification??'No hay una secuencia segura para esa solicitud.'};
    }catch{if(currentSpeechTurn(turn)&&local){
      planningGoal=goal;
      localExchange={request:goal,response:name+' local no devolvió un plan válido. Revisa el servicio y Ollama. No envié el objetivo a Novo web. Puedes volver a elegir.'};
    }else if(currentSpeechTurn(turn))localExchange={request:goal,response:'No pude generar un plan con la IA. Puedes usar una secuencia explícita: Planifica: abre Bloc de notas; abre Calculadora.'};}
    finally{localBusy=false;localRequestId=null;if(!disposed)draw();}
  }
  async function runDesktopCommand(text:string,command:NonNullable<ReturnType<typeof parseDesktopCommand>>,turn:number,speakReply:boolean,plan?:DesktopCommand[]){
    if(localBusy)return;review=null;target=command.target;pendingScroll=command.scroll;currentApp='';windowName=command.appName??command.appId;const exchange:Exchange={request:text,response:t('Comprobando la autorización y la app en este PC…')};localBusy=true;localRequestId=crypto.randomUUID();localExchange=exchange;localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;draw();
    try{
      const phases:Record<DesktopStep,string>={
        catalog:exchange.response, launch:'Abriendo la aplicación…', windows:'Buscando la ventana en este PC…',
        apply:'Esperando la confirmación de Windows…', project:'Comprobando las fuentes del proyecto…',
      };
      let resolvedApp:string|undefined;
      const canAct=()=>currentSpeechTurn(turn)&&!State.paused&&!State.pendingApproval&&controller.canControlDesktop;
      const options=(cmd:DesktopCommand)=>({
        resolvedApp(id:string,name:string){resolvedApp=id;windowName=name;},
        readAccess:controller.state.account?.authorization?.capabilities.desktopRead===true,
        projectAccess:controller.canSend&&canUseNovoProject(controller.state.account?.authorization,cmd),
        progress(step:DesktopStep){if(currentSpeechTurn(turn)){exchange.step=step;exchange.response=phases[step];
          if(!plan){
            const stages:DesktopStep[]=cmd.action==='open'?['catalog','launch']:['catalog','windows','apply'];
            if(cmd.afterOpen)stages.push('windows','apply');
            if(cmd.projectName)stages.push('project');
            const index=stages.indexOf(step);
            if(index>=0)exchange.progress={labels:stages.map(key=>phases[key]),index};
          }
          draw();}},
      });
      const result=plan?await executeDesktopPlan(Bridge,plan,canAct,()=>{
        localRequestId=crypto.randomUUID();return localRequestId;
      },options,(index,total)=>{if(currentSpeechTurn(turn)){exchange.response='Paso '+index+' de '+total;
          exchange.progress={labels:plan.map(describeDesktopStep),index:index-1};draw();}})
        :await executeDesktopCommand(Bridge,command,canAct,localRequestId??undefined,options(command));
      if(!currentSpeechTurn(turn))return;
      if(result.confirmed&&resolvedApp&&!result.windows?.length&&!result.image&&!result.elements)
        dialogue.remember({kind:'app',id:resolvedApp});
      else dialogue.clear();
      currentApp=resolvedApp??'';exchange.response=result.response;localWindows=result.windows??[];showControls(result.elements);localImage=result.image??null;
      if(command.action!=='open')localWindowAction=command.action;
      else if(command.afterOpen)localWindowAction=command.afterOpen;
      if(result.continuation){
        const model=controller.state.models.find(m=>m.id===State.settings.novoChatModel)??controller.state.models[0];
        if(!model||!controller.canSend){
          exchange.response+=' El chat de Novo no está disponible para consultar el proyecto.';
        }else{
          const previousReplies=new Set(controller.state.conversation?.messages.filter(message=>message.role==='assistant').map(message=>message.id));
          localExchange={...exchange,continuing:true};
          await controller.send(result.continuation.message,model.id,Boolean(State.settings.novoTwinMode&&model.allowsTwinMode&&controller.state.account?.authorization?.capabilities.twinRead),result.continuation.context);
          if(!currentSpeechTurn(turn))return;
          const reply=controller.state.conversation?.messages.filter(message=>message.role==='assistant').at(-1);
          if(controller.state.error||!reply?.content.trim()||previousReplies.has(reply.id)){
            exchange.response+=` ${t('No pude continuar la consulta del proyecto. La apertura de la app sí fue confirmada.')}`;
            localExchange=exchange;
          }
        }
      }
    }catch{exchange.response=t('No pude confirmar el resultado en Windows. Revisa los permisos y la ventana; no repetí la acción.');if(currentSpeechTurn(turn)){localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;}}
    finally{localBusy=false;localRequestId=null;if(!disposed&&!applyRoutineMatch(turn)){draw();if(currentSpeechTurn(turn)){if(review&&speakReply)playback.say('Revisa la acción en la isla antes de confirmarla.');else if(!review)playback.readReply(speakReply);}onHeightChange();}}
  }
  function canApply(){return !disposed && State.view==='prompt' && (controller.canControlDesktop||controller.canSend);}
  function applyRoutineMatch(turn:number){
    if(!review||!currentSpeechTurn(turn)||State.paused||State.pendingApproval||
      !isRoutineControl(review.item,review.action,windowName))return false;
    const pending=review;
    review=null;
    void applyElement(pending.item,pending.action);
    return true;
  }
  function proposeChange(item:DesktopElementChoice,action:Change,value?:string){
    if(localBusy||review||!canApply()||!localElements.includes(item))return;
    if(isRoutineControl(item,action,windowName)){void applyElement(item,action);return;}
    review={item,action,value};
    draw();actionPanel.scrollTop=0;
  }
  async function applyElement(element:DesktopElementChoice,action:'point'|'focus'|'toggle'|'select'|'invoke'|'set-text',value?:string){
    if(localBusy||State.paused||State.pendingApproval||!canApply()||!localElements.includes(element)||!controller.canControlDesktop||controller.state.account?.authorization?.capabilities.desktopRead!==true)return;
    const turn=++speechTurn;localBusy=true;localRequestId=crypto.randomUUID();localElements=[];draw();
    try{
      await Bridge.desktopElementAction(element.id,action,localRequestId,value);
      if(currentSpeechTurn(turn)&&currentApp)dialogue.remember({kind:'app',id:currentApp});
      if(currentSpeechTurn(turn))localExchange={request:localExchange?.request??'',response:action==='point'?'Te lo señalé con el cursor de Novo. No hice clic.':action==='invoke'?'Windows aceptó la activación del control. Comprueba el resultado en la app.':action==='set-text'?'Windows confirmó el texto en el campo. No se envió una orden de envío.':action==='focus'?'Windows confirmó el foco del control.':action==='select'?'Windows confirmó la selección del control.':'Windows confirmó el nuevo estado de la casilla.'};
    }catch{
      if(currentSpeechTurn(turn))localExchange={request:localExchange?.request??'',response:'No pude verificar el control o su estado cambió. Inspecciona de nuevo; no repetí la acción.'};
    }finally{localBusy=false;localRequestId=null;if(!disposed){draw();onHeightChange();if(currentSpeechTurn(turn)&&speakLocalResult)playback.readReply(true);}}
  }
  async function applyWindowAction(window:DesktopWindowChoice){
    if(localBusy||State.paused||State.pendingApproval||!localWindows.includes(window)||!controller.canControlDesktop||!canApply())return;const turn=++speechTurn;localBusy=true;localRequestId=crypto.randomUUID();draw();
    try{
      if(localWindowAction==='inspect'||localWindowAction==='capture'){
        if(controller.state.account?.authorization?.capabilities.desktopRead!==true)throw new Error('permission_required');
        const result=localWindowAction==='capture'&&pendingScroll?
          await scrollWindow(Bridge,window,pendingScroll,localRequestId,()=>currentSpeechTurn(turn)&&!State.paused&&!State.pendingApproval):
          await (localWindowAction==='capture'?captureDesktopWindow:inspectDesktopWindow)(Bridge,window,localRequestId,()=>currentSpeechTurn(turn));
        if(currentSpeechTurn(turn)){if(result.confirmed&&pendingScroll&&currentApp)dialogue.remember({kind:'app',id:currentApp});localExchange={request:localExchange?.request??'',response:result.response};localWindows=[];windowName=window.title?windowName+' · '+window.title:windowName;showControls(result.elements);localImage=result.image??null;}
        return;
      }
      await Bridge.desktopWindowAction(window.id,localWindowAction,localRequestId??undefined);if(currentSpeechTurn(turn)){localExchange={request:localExchange?.request??'',response:t('Listo. Windows confirmó el cambio de ventana.')};localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;}}
    catch{if(currentSpeechTurn(turn)){localExchange={request:localExchange?.request??'',response:t('Windows no permitió cambiar esta ventana. No se aplicaron más acciones.')};localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;}}
    finally{localBusy=false;localRequestId=null;if(!disposed&&!applyRoutineMatch(turn)){draw();if(currentSpeechTurn(turn)&&!review)playback.readReply(speakLocalResult);onHeightChange();}}
  }
  async function submit(automatic=false){if(dictation?.isListening){dictation.stop();return;}if(!input.value.trim()||!canSubmit(automatic)||localBusy)return;const text=input.value;
    const turn=++speechTurn;playback.stop();followLatest=true;
    review=null;target=undefined;retryVoice.hidden=true;voiceStatus.hidden=true;
    const intent=automatic?dialogue.interpretHandsFree(text):dialogue.interpret(text);
    if(intent.close){
      voiceDraft=false;input.value='';endSession();dialogue.clear();
      localExchange={request:text,response:'De acuerdo. Conversación finalizada.'};draw();return;
    }
    if(intent.listen&&voiceDraft)enableSession();
    if(intent.clarify||intent.listen&&!intent.prompt&&!intent.quick&&!intent.command&&!intent.sequence){
      const speak=voiceDraft;voiceDraft=false;input.value='';
      localExchange={request:text,response:intent.clarify??'Te escucho. ¿Qué hacemos?'};
      draw();playback.readReply(speak);return;
    }
    const instant=intent.quick;
    if(quick && instant){
      if(State.paused || !speechAccount || controller.state.account?.revocationPending || controller.state.activeRequestId || State.pendingApproval)return;
      const speak=voiceDraft;voiceDraft=false;input.value='';
      localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;
      localExchange={request:text,response:'Consultando…'};localBusy=true;draw();
      const valid=()=>currentSpeechTurn(turn)&&State.mode==='expanded'&&!State.paused&&!State.pendingApproval;
      try{
        const response=await quick(instant,speechAccount,valid);
        if(valid()){dialogue.rememberQuick(instant);localExchange={request:text,response};}
      }catch{if(valid())localExchange={request:text,response:'No pude comprobar el resultado. Revisa la isla.'};}
      finally{localBusy=false;if(!disposed){draw();if(valid())playback.readReply(speak);onHeightChange();}}
      return;
    }
    if(intent.sequence){
      const speak=voiceDraft;voiceDraft=false;input.value='';
      if(!controller.canControlDesktop||State.paused){
        endSession();localExchange={request:text,response:'Necesito permiso de control de escritorio.'};draw();playback.readReply(speak);return;
      }
      speakLocalResult=speak;
      await runDesktopCommand(text,intent.sequence[intent.sequence.length-1],turn,speak,intent.sequence);
      return;
    }
    const plan=parseDesktopPlan(text);
    if(plan&&controller.canControlDesktop){
      localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=plan;voiceDraft=false;input.value='';
      localExchange={request:text,response:'Revisa y autoriza los pasos. Novo se detendrá si la ventana o el resultado no se pueden confirmar.'};draw();return;
    }
    if((!plan||!controller.canControlDesktop)&&!intent.command&&localControlIntent(text)){
      endSession();
      cancelDesktop();
      localExchange={request:'Control local',response:'Indica el control y la app, por ejemplo «Pulsa Guardar en Editor». La solicitud se quedó en este PC.'};
      draw();return;
    }
    const goal=intent.planGoal??desktopPlanningGoal(text);
    if(goal&&!controller.canControlDesktop){
      const speak=voiceDraft;voiceDraft=false;input.value='';endSession();
      localExchange={request:text,response:'Necesito permiso de escritorio para preparar las ventanas.'};draw();playback.readReply(speak);return;
    }
    if(goal&&controller.canControlDesktop){
      if(!controller.state.account?.authorization?.capabilities.aiChat){const speak=voiceDraft;voiceDraft=false;input.value='';endSession();localExchange={request:text,response:'La IA de planificación requiere una cuenta conectada y permiso de chat.'};draw();playback.readReply(speak);return;}
      localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=goal;
      const speak=voiceDraft;voiceDraft=false;input.value='';
      localExchange={request:text,response:'Elige quién recibe tu pedido y los nombres y permisos de hasta 128 apps. OpenJarvis y OpenUltron usan Ollama en este PC. Revisarás el plan antes de ejecutarlo.'};draw();if(speak)playback.say('Revisa en la isla qué datos usaré para proponer el plan.');return;
    }
    const desktopCommand=intent.command;
    if(desktopCommand&&(!controller.canControlDesktop||State.paused)){
      const speak=voiceDraft;voiceDraft=false;input.value='';endSession();dialogue.clear();
      localExchange={request:text,response:'No ejecuté esa acción. Revisa el permiso de escritorio y que Novo esté activo.'};
      draw();playback.readReply(speak);return;
    }
    if(desktopCommand){const speakReply=voiceDraft;voiceDraft=false;speakLocalResult=speakReply;input.value='';void runDesktopCommand(text,desktopCommand,turn,speakReply);return;}
    localExchange=null;localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;
    const model=controller.state.models.find(m=>m.id===State.settings.novoChatModel)??controller.state.models.find(m=>m.id==='auto')??controller.state.models[0];
    if(!model){endSession();return;}
    dialogue.clear();
    const twinMode=Boolean(State.settings.novoTwinMode&&model.allowsTwinMode&&controller.state.account?.authorization?.capabilities.twinRead);
    const speakReply=voiceDraft;voiceDraft=false;
    const sending=controller.send(intent.prompt??text,model.id,twinMode);input.value='';Sound.play('send');await sending;
    if(currentSpeechTurn(turn)){if(controller.state.error){endSession();Sound.play('error');}else{if(!State.voiceSession)Sound.play('finish');playback.readReply(speakReply);}if(!speakReply)input.focus();}}
  send.addEventListener('click',()=>void submit());
  function startVoiceDraft(source:'manual'|'wake'='manual',wakeId?:string){
    if(source==='manual')endSession();
    retryVoice.hidden=true;playback.stop();
    if(dictation?.isListening){dictation.stop();return;}
    if(State.settings.voiceInputMode==='cloud'&&!State.settings.voiceCloudConsent){
      voiceStatus.textContent=t('Voice dictation is off. Enable it in Novo Settings → Assistant to allow the speech service to process audio.');
      voiceStatus.hidden=false;voiceStatus.dataset.error='true';
      void Bridge.openSettingsWindow('assistant');
      return;
    }
    voiceStatus.hidden=true;delete voiceStatus.dataset.error;
    handsFree=source==='wake' && !input.value;
    if(!dictation?.start(input.value,source,wakeId)){handsFree=false;endSession();}
  }
  voiceButton.addEventListener('click', () => { handsFree=false; startVoiceDraft(); });
  const onWake = (event:Event) => {
    if (!disposed && State.view === 'prompt' && !State.pendingApproval && !State.paused && !State.voiceSpeaking && !State.desktopChoiceOpen && !controller.state.activeRequestId && !localBusy && !dictation?.isListening) {
      const wakeId=(event as CustomEvent<unknown>).detail;
      if(wakeId&&(!State.settings.voiceWakeEnabled||!State.settings.voiceConversationEnabled||input.value||typeof wakeId!=='string'))return;
      if(State.settings.voiceConversationEnabled&&!input.value)enableSession();
      startVoiceDraft('wake',typeof wakeId==='string'?wakeId:undefined);
    }
  };
  function stopByVoice(){if(State.voiceSession||State.desktopRunning)interrupt();}
  const stopSessionWatch=State.subscribe(()=>{
    if(disposed)return;
    if(!State.voiceSession){
      if(State.desktopRunning&&localBusy&&localRequestId&&(State.paused||State.pendingApproval||State.view!=='prompt')){
        State.desktopRunning=false;cancelDesktop();
      }
      return;
    }
    if(State.paused||State.mode!=='expanded'||State.view!=='prompt'||State.pendingApproval||
        State.settings.voiceInputMode!=='local'||State.settings.chatProvider==='codex')interrupt();
  });
  window.addEventListener(NOVO_STOP_EVENT,stopByVoice);
  window.addEventListener(NOVO_WAKE_EVENT,onWake);
  conversations.el.addEventListener('click',()=>{endSession();dialogue.clear();playback.stop();dictation?.cancel();});
  input.addEventListener('input',()=>{if(State.voiceSession){endSession();playback.stop();}handsFree=false;if(!dictation?.isListening){voiceStatus.hidden=true;retryVoice.hidden=true;}syncSend();});
  input.addEventListener('keydown',event=>{const key=(event as KeyboardEvent).key;if(key==='Escape'&&dictation?.isListening){event.preventDefault();dictation.cancel();voiceStatus.hidden=true;delete voiceStatus.dataset.error;}else if(key==='Enter'){event.preventDefault();void submit();}event.stopPropagation();});
  function onEscape(event:KeyboardEvent){
    if(event.key==='Escape'&&State.voiceSession&&!disposed){
      event.preventDefault();event.stopPropagation();interrupt();return;
    }
    if(event.key==='Escape'&&!localBusy&&State.desktopChoiceOpen&&!disposed&&State.view==='prompt'){
      event.preventDefault();event.stopPropagation();dismissChoice();return;
    }
    if(event.key!=='Escape'||!localBusy||disposed||State.view!=='prompt')return;
    event.preventDefault();event.stopPropagation();cancelDesktop();void controller.cancel();
  }
  window.addEventListener('keydown',onEscape,true);
  const stop=()=>{if(disposed)return;stopSessionWatch();endSession();window.removeEventListener(NOVO_STOP_EVENT,stopByVoice);State.desktopChoiceOpen=false;State.desktopRunning=false;window.removeEventListener('keydown',onEscape,true);cancelDesktop();disposed=true;State.voiceCaptureActive=false;State.voiceDraftBlocked=false;stopSettings?.();dictation?.dispose();playback.dispose();State.stateOverride=null;State.notify();controller.dispose();conversations.dispose();window.removeEventListener('beforeunload',stop);window.removeEventListener(NOVO_WAKE_EVENT,onWake);};
  window.addEventListener('beforeunload',stop);
  void controller.loadAccount();
  return {el,sync(){syncFile();syncBadge();if(State.view!=='prompt'){endSession();dialogue.clear();State.desktopChoiceOpen=false;cancelDesktop();localWindows=[];localElements=[];localImage=null;localPixel=null;localPlan=null;planningGoal=null;++speechTurn;playback.stop();dictation?.cancel();localExchange=null;draw();}},focus:()=>input.focus(),dispose:stop};
}

// Explicit legacy fixture/advanced adapter; never a fallback for Novo account errors.
export function buildLegacyPrompt(onHeightChange: () => void): ViewHost {
  const chipRow = h("div", { class: "chip-row" });
  const log = h("div", { class: "chat-log" });
  const input = h("input", {
    type: "text",
    class: "chat-input",
    placeholder: t(STRINGS.placeholderFirst),
    spellcheck: "false",
  }) as HTMLInputElement;
  const send = h("button", { class: "send-btn", title: tl(STRINGS.send) }, svg(ICONS.arrowUp, 11));
  const bar = h("div", { class: "chat-bar" }, input, send);

  const modelDot = h("i", { class: "model-dot" });
  const modelName = h("span", { class: "model-name" });
  const modelBtn = h(
    "button",
    { class: "model-btn", title: tl(STRINGS.switchModel) },
    modelDot,
    modelName,
    svg(ICONS.chevronUpDown, 9, { stroke: 2 }),
  );
  const modelRow = h("div", { class: "model-row" }, modelBtn);

  const body = h("div", { class: "chat-body" });
  const picker = buildPicker(() => {
    body.classList.toggle("picking", picker.isOpen);
    drawModelButton();
  });
  body.append(chipRow, log, picker.el, modelRow, bar);

  const el = h("div", { class: "view" }, h("div", { class: "card wash chat-card" }, body));
  (el.querySelector(".card") as HTMLElement).style.setProperty("--wash", "rgba(99,102,241,0.5)");

  let sending = false;
  let renderedCount = -1;
  // A local model answers token by token: where its text so far is shown.
  let live: HTMLElement | null = null;

  function drawModelButton() {
    const p = providerDef(State.settings.chatProvider);
    modelDot.style.background = p.accent;
    modelName.textContent = activeModel(State.settings) || t(STRINGS.noModel);
    modelBtn.classList.toggle("open", picker.isOpen);
    modelBtn.disabled = sending;
  }

  modelBtn.addEventListener("click", () => {
    if (sending) return;
    if (picker.isOpen) picker.close();
    else picker.open();
  });

  void onEvent<string>("chat-delta", (text) => {
    if (!sending || !text) return; // nothing visible yet: the dots stay
    if (!live) {
      live = h("div", { class: "reply" });
      log.querySelector(".typing")?.parentElement?.remove();
      log.append(h("div", { class: "chat-row" }, live));
    }
    renderMarkdown(live, text);
    log.scrollTop = log.scrollHeight;
  });

  async function submit() {
    const query = input.value.trim();
    if (!query || sending) return;
    if (picker.isOpen) picker.close();
    input.value = "";
    sending = true;
    drawModelButton();
    Sound.play("send");

    State.chatHistory.push({ id: nextId++, role: "user", content: query });
    State.stateOverride = "thinking";
    State.notify();
    onHeightChange();

    const file = State.droppedFile;
    const context: ChatContext | null =
      State.chatHistory.length === 1 && file ? { kind: "file", name: file.name, path: file.path } : null;

    try {
      const reply = await Bridge.chatSend(query, context);
      State.chatHistory.push({ id: nextId++, role: "assistant", content: reply.text });
      State.stateOverride = null;
      Sound.play("finish");
    } catch (err) {
      State.stateOverride = null;
      State.noteMessage = String(err).replace(/^Error:\s*/, "");
      State.view = "note";
      Sound.play("error");
    } finally {
      sending = false;
      live = null;
      renderedCount = -1; // the finished answer replaces the streamed one
      drawModelButton();
      State.notify();
      onHeightChange();
      input.focus();
    }
  }

  send.addEventListener("click", () => void submit());
  input.addEventListener("keydown", (e) => {
    const key = (e as KeyboardEvent).key;
    if (key === "Enter") {
      e.preventDefault();
      void submit();
    } else if (key === "Escape" && picker.isOpen) {
      e.preventDefault();
      picker.close();
    }
    e.stopPropagation(); // Escape closes the island, not the chat
  });

  return {
    el,
    sync() {
      const file = State.droppedFile;
      const wantChip = file?.name ?? "";
      if (chipRow.dataset.label !== wantChip) {
        chipRow.dataset.label = wantChip;
        clear(chipRow);
        if (wantChip) chipRow.append(contextChip(wantChip));
      }

      const thinking = State.stateOverride === "thinking";
      const count = State.chatHistory.length + (thinking ? 0.5 : 0);
      if (count !== renderedCount && !live) {
        renderedCount = count;
        clear(log);
        for (const m of State.chatHistory) log.append(bubble(m));
        if (thinking) log.append(typingDots());
        log.scrollTop = log.scrollHeight;
      }

      // Leaving the chat folds the picker away.
      if (State.view !== "prompt" && picker.isOpen) picker.close();
      drawModelButton();

      input.placeholder = t(State.chatHistory.length === 0 ? STRINGS.placeholderFirst : STRINGS.placeholderNext);
      input.disabled = sending;
    },
    focus() {
      input.focus();
      input.select();
    },
  };
}
