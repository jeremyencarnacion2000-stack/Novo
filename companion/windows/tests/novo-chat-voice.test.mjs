import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "./fakedom.mjs";
import { calls, emit, internals } from "./tauri.mjs";

installFakeDom();
const { buildPrompt } = await import("../src/views/chat.ts");
const { State, DEFAULT_SETTINGS } = await import("../src/core/state.ts");
const { Sound } = await import("../src/core/sound.ts");
const { NOVO_WAKE_EVENT, registerVoiceWake } = await import("../src/island/voice-wake.ts");

test('saying Novo opens the draft without sounding ready before native capture starts', async (testContext) => {
  const original = internals.invoke;
  const previous = { settings: State.settings, mode: State.mode, view: State.view };
  const chime = testContext.mock.method(Sound, 'play', () => {});
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  calls.length = 0;
  State.settings = { ...DEFAULT_SETTINGS, voiceWakeEnabled: true, voiceInputMode: 'local' };
  State.mode = 'compact';
  State.view = 'overview';
  internals.invoke = async (cmd, args) => {
    const result = await original(cmd, args);
    return cmd === 'voice_wake_wait' ? true : result;
  };
  const view = buildPrompt(() => {});
  const input = view.el.querySelector('.chat-input');
  input.value = '';
  try {
    registerVoiceWake(() => {
      State.mode = 'expanded';
      State.view = 'prompt';
      State.notify();
    });
    await flush();
    assert.equal(State.view, 'prompt');
    assert.equal(chime.mock.callCount(), 0, 'ready cue must wait for the capture event');
    const request = calls.find(([name]) => name === 'voice_input_start');
    assert.ok(request, 'start preparing capture without a fixed delay');
    const requestId = request[1].requestId;
    for (let i = 0; i < 2; i++) emit('novo-voice-input', { requestId, state: 'listening' });
    assert.deepEqual(chime.mock.calls.map(call => call.arguments), [['voice-ready']]);
    State.mode = 'compact';
    State.notify();
    await flush();
    assert.equal(calls.filter(([name]) => name === 'voice_wake_wait').length, 1, 'folding must not open the wake detector during dictation');
    State.mode = 'expanded';
    emit('novo-voice-input', { requestId, state: 'finished', text: 'Abre Codex' });
    assert.equal(input.value, 'Abre Codex');
    assert.equal(calls.some(([name]) => name === 'novo_chat_start' || name === 'desktop_app_open'), false);
  } finally {
    window.dispatchEvent(new Event('beforeunload'));
    view.dispose();
    internals.invoke = original;
    Object.assign(State, previous);
  }
});

test('Novo uses native local dictation without granting cloud consent', async () => {
  calls.length=0;State.settings.voiceInputMode='local';State.settings.voiceCloudConsent=false;
  const view=buildPrompt(()=>{});
  await new Promise(resolve=>setTimeout(resolve,0));
  try {
    const input=view.el.querySelector('.chat-input');input.value='Revisar';
    view.el.querySelector('.novo-voice-button').fire('click');
    await new Promise(resolve=>setTimeout(resolve,0));
    const call=calls.find(([name])=>name==='voice_input_start');assert.ok(call);
    emit('novo-voice-input',{requestId:call[1].requestId,state:'processing'});
    assert.match(view.el.querySelector('.novo-voice-status').textContent,/Transcribing/);
    emit('novo-voice-input',{requestId:call[1].requestId,state:'finished',text:'los proyectos'});
    assert.equal(input.value,'Revisar los proyectos');
    assert.equal(calls.some(([name])=>name==='novo_chat_start'),false);
  } finally {view.dispose();State.settings.voiceInputMode='cloud';}
});

test('looped dictation leaves the draft intact while normal negation and full phrases are kept', async () => {
  const originalSettings = State.settings;
  const originalView = State.view;
  State.settings = { ...DEFAULT_SETTINGS, voiceWakeEnabled: true, voiceInputMode: 'local' };
  State.view = 'prompt';
  calls.length = 0;
  const view = buildPrompt(() => {});
  const input = view.el.querySelector('.chat-input');
  input.value = 'Borrador';
  const finishDictation = async (text, source) => {
    if (source === 'wake') window.dispatchEvent(new Event(NOVO_WAKE_EVENT));
    else view.el.querySelector('.novo-voice-button').fire('click');
    await new Promise(resolve => setTimeout(resolve, 0));
    const requestId = calls.findLast(([name]) => name === 'voice_input_start')?.[1].requestId;
    assert.ok(requestId);
    emit('novo-voice-input', { requestId, state: 'listening' });
    emit('novo-voice-input', { requestId, state: 'finished', text });
  };
  try {
    await finishDictation('No, no, no, no.', 'wake');
    assert.equal(input.value, 'Borrador');
    assert.match(view.el.querySelector('.novo-voice-status').textContent, /transcription was not clear enough/i);
    await finishDictation('¡Nobo! ¡Nobo!', 'wake');
    assert.equal(input.value, 'Borrador');
    await finishDictation('No, no quiero borrarlo.', 'wake');
    assert.equal(input.value, 'Borrador No, no quiero borrarlo.');
    input.value = 'Borrador original';
    await finishDictation('No, no, no, no, no, no, no, no, no, no, no.', 'manual');
    assert.equal(input.value, 'Borrador original');
    assert.match(view.el.querySelector('.novo-voice-status').textContent, /transcription was not clear enough/i);
    await finishDictation('Abre Codex', 'manual');
    assert.equal(input.value, 'Borrador original Abre Codex');
    input.value = '';
    await finishDictation('No, no.', 'manual');
    assert.equal(input.value, 'No, no.');
  } finally {
    view.dispose();
    State.settings = originalSettings;
    State.view = originalView;
  }
});

class FakeRecognition {
  static latest;
  constructor() {
    FakeRecognition.latest = this;
    this.lang = "";
    this.continuous = true;
    this.interimResults = false;
    this.maxAlternatives = 0;
    this.onstart = null;
    this.onresult = null;
    this.onerror = null;
    this.onend = null;
    this.stopped = 0;
  }
  start() {}
  stop() { this.stopped++; this.onend?.(); }
  abort() { this.onend?.(); }
  result(...transcripts) {
    this.onresult?.({ results: transcripts.map((transcript) => ({ 0: { transcript } })) });
  }
}

test("Novo chat dictation fills the active draft and waits for the user to send", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "SpeechRecognition");
  globalThis.SpeechRecognition = FakeRecognition;
  FakeRecognition.latest = undefined;
  calls.length = 0;
  State.settings.voiceCloudConsent = true;
  const view = buildPrompt(() => {});
  const input = view.el.querySelector(".chat-input");
  const mic = view.el.querySelector(".novo-voice-button");
  try {
    input.value = "Ayúdame con este proyecto";
    mic.fire("click");
    assert.equal(FakeRecognition.latest.lang, "es-BO");
    assert.equal(State.stateOverride, "listening");
    assert.equal(mic.classList.contains("listening"), true);
    assert.equal(view.el.querySelector(".novo-chat-body").classList.contains("voice-listening"), true);
    FakeRecognition.latest.result(" y actualiza el Twin");
    assert.equal(input.value, "Ayúdame con este proyecto y actualiza el Twin");
    assert.deepEqual(calls.filter((call) => call.cmd === "novo_chat_start"), []);

    mic.fire("click");
    assert.equal(FakeRecognition.latest.stopped, 1);
    assert.equal(State.stateOverride, null);
    assert.equal(mic.classList.contains("listening"), false);
    assert.equal(view.el.querySelector(".novo-chat-body").classList.contains("voice-listening"), false);
    assert.equal(view.el.querySelector(".novo-voice-status").textContent, "");
  } finally {
    view.dispose();
    if (descriptor) Object.defineProperty(globalThis, "SpeechRecognition", descriptor);
    else delete globalThis.SpeechRecognition;
  }
});

test("voice dictation stays off until the user grants cloud speech consent", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "SpeechRecognition");
  globalThis.SpeechRecognition = FakeRecognition;
  FakeRecognition.latest = undefined;
  calls.length = 0;
  State.settings.voiceCloudConsent = false;
  const view = buildPrompt(() => {});
  try {
    view.el.querySelector(".novo-voice-button").fire("click");
    assert.equal(FakeRecognition.latest, undefined);
    assert.match(view.el.querySelector(".novo-voice-status").textContent, /Voice dictation is off/);
    assert.equal(calls.some(call => call.cmd === "novo_chat_start"), false);
  } finally {
    view.dispose();
    if (descriptor) Object.defineProperty(globalThis, "SpeechRecognition", descriptor);
    else delete globalThis.SpeechRecognition;
  }
});

test("revoking speech consent stops an active Novo dictation", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "SpeechRecognition");
  globalThis.SpeechRecognition = FakeRecognition;
  State.settings.voiceCloudConsent = true;
  const view = buildPrompt(() => {});
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    view.el.querySelector(".novo-voice-button").fire("click");
    const recognition = FakeRecognition.latest;
    assert.equal(State.stateOverride, "listening");
    emit("settings-changed", { voiceCloudConsent: false });
    assert.equal(recognition.stopped, 0);
    assert.equal(State.stateOverride, null);
    assert.equal(view.el.querySelector(".novo-chat-body").classList.contains("voice-listening"), false);
  } finally {
    view.dispose();
    if (descriptor) Object.defineProperty(globalThis, "SpeechRecognition", descriptor);
    else delete globalThis.SpeechRecognition;
  }
});

test("unsupported speech recognition explains why dictation cannot start", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "SpeechRecognition");
  delete globalThis.SpeechRecognition;
  State.settings.voiceCloudConsent = true;
  const view = buildPrompt(() => {});
  try {
    view.el.querySelector(".novo-voice-button").fire("click");
    const status = view.el.querySelector(".novo-voice-status");
    assert.equal(status.textContent, "Speech recognition is not available on this device.");
    assert.equal(view.el.querySelector(".novo-chat-body").classList.contains("voice-listening"), false);
  } finally {
    view.dispose();
    if (descriptor) Object.defineProperty(globalThis, "SpeechRecognition", descriptor);
  }
});

test("pausing wake invalidates a late positive result before a resumed detector starts", async () => {
  const originalInvoke = internals.invoke;
  const originalSettings = State.settings;
  const originalPaused = State.paused;
  const originalMode = State.mode;
  const originalPendingApproval = State.pendingApproval;
  const originalStateOverride = State.stateOverride;
  const waits = new Map();
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  let opened = 0;
  calls.length = 0;
  State.settings = { ...DEFAULT_SETTINGS, voiceWakeEnabled: true, voiceInputMode: 'local', chatProvider: 'anthropic' };
  State.paused = false;
  State.mode = 'compact';
  State.pendingApproval = null;
  State.stateOverride = null;
  internals.invoke = (command, args) => {
    if (command === 'voice_wake_wait') {
      calls.push([command, args]);
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      waits.set(args.requestId, { resolve });
      return promise;
    }
    return originalInvoke(command, args);
  };
  try {
    registerVoiceWake(() => { opened++; });
    await flush();
    const firstId = calls.find(([name]) => name === 'voice_wake_wait')?.[1].requestId;
    assert.ok(firstId, 'the enabled detector starts a native wait');

    State.paused = true;
    State.notify();
    State.notify();
    await flush();
    assert.deepEqual(calls.filter(([name]) => name === 'voice_wake_cancel').map(([, args]) => args.requestId), [firstId], 'pausing requests native cancellation exactly once');

    State.paused = false;
    State.notify();
    await flush();
    assert.equal(calls.filter(([name]) => name === 'voice_wake_wait').length, 1, 'resuming waits for the cancelled native capture to finish');

    waits.get(firstId).resolve(true);
    await flush();
    assert.equal(opened, 0, 'the late positive result from before the pause is ignored');
    assert.equal(calls.some(([name]) => name === 'voice_input_start'), false, 'a stale wake never starts dictation');

    const ids = calls.filter(([name]) => name === 'voice_wake_wait').map(([, args]) => args.requestId);
    assert.equal(ids.length, 2, 'a fresh native wait starts after the cancelled one has settled');
    assert.notEqual(ids[1], firstId);

    waits.get(ids[1]).resolve(false);
    await flush();
    window.dispatchEvent(new Event('beforeunload'));
  } finally {
    window.dispatchEvent(new Event('beforeunload'));
    internals.invoke = originalInvoke;
    State.settings = originalSettings;
    State.paused = originalPaused;
    State.mode = originalMode;
    State.pendingApproval = originalPendingApproval;
    State.stateOverride = originalStateOverride;
  }
});

test('Novo rearms in open chat after uncertainty, defers to speech, and protects a successful draft', async t=>{
  const original=internals.invoke;
  const previous={settings:State.settings,view:State.view,mode:State.mode,paused:State.paused};
  t.mock.method(Sound,'play',()=>{});
  const flush=()=>new Promise(resolve=>setTimeout(resolve,5));
  const waits=[];
  calls.length=0;
  State.settings={...DEFAULT_SETTINGS,voiceWakeEnabled:true,voiceInputMode:'local'};
  State.mode='expanded';State.view='prompt';State.paused=false;
  internals.invoke=async(cmd,args)=>{
    if(cmd==='voice_wake_wait')return new Promise(resolve=>waits.push(resolve));
    return original(cmd,args);
  };
  const view=buildPrompt(()=>{});
  let openings=0;
  view.el.querySelector('.chat-input').value='';
  try {
    await flush();
    registerVoiceWake(()=>{openings++;});
    assert.equal(waits.length,1);
    waits[0](true);await flush();
    const id=()=>calls.findLast(([cmd])=>cmd==='voice_input_start')[1].requestId;
    const requestId=id();
    emit('novo-voice-input',{requestId,state:'listening'});
    emit('novo-voice-input',{requestId,state:'processing'});
    State.notify();await flush();assert.equal(waits.length,1);
    emit('novo-voice-input',{requestId,state:'error',code:'speech_uncertain'});
    await flush();assert.equal(waits.length,2);
    assert.equal(view.el.querySelector('.novo-voice-retry').hidden,false);
    waits[1](true);await flush();assert.notEqual(id(),requestId);
    emit('novo-voice-input',{requestId:id(),state:'finished',text:'Abre el editor'});
    await flush();assert.equal(waits.length,2);
    assert.equal(openings,0);
    assert.equal(view.el.querySelector('.chat-input').value,'Abre el editor');
    State.voiceSpeaking=true;State.notify();
    const input=view.el.querySelector('.chat-input');input.value='';input.fire('input');
    await flush();assert.equal(waits.length,2);
    State.voiceSpeaking=false;State.notify();await flush();assert.equal(waits.length,3);
  }finally{
    window.dispatchEvent(new Event('beforeunload'));waits.at(-1)?.(false);
    view.dispose();internals.invoke=original;Object.assign(State,previous);State.voiceSpeaking=false;
  }
});

test('connected wake sends one final utterance and reads its reply, while a mic press only dictates', async t=>{
  const original=internals.invoke
  const previous={settings:State.settings,mode:State.mode,view:State.view,paused:State.paused}
  t.mock.method(Sound,'play',()=>{})
  const flush=()=>new Promise(resolve=>setTimeout(resolve,10))
  calls.length=0
  State.settings={...DEFAULT_SETTINGS,voiceWakeEnabled:true,voiceInputMode:'local',voiceSpokenReplies:false}
  State.mode='expanded';State.view='prompt';State.paused=false
  internals.invoke=async(cmd,args)=>{
    const result=await original(cmd,args)
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'test'},capabilities:{aiChat:true}}}
    if(cmd==='novo_chat_models')return [{id:'auto',allowsTwinMode:false}]
    if(cmd==='novo_conversations')return []
    if(cmd==='novo_chat_start'){
      const data={requestId:args.input.requestId,conversationId:'thread',revision:1}
      emit('novo-chat-event',{...data,type:'metadata',userMessageId:'u'})
      emit('novo-chat-event',{...data,type:'complete',assistantMessageId:'a',modelId:'auto'})
    }
    if(cmd==='novo_conversation_get')return {id:'thread',title:'Chat',revision:1,messages:[{id:'a',role:'assistant',content:'Tienes tiempo para leer.'}]}
    return result
  }
  const view=buildPrompt(()=>{})
  const input=view.el.querySelector('.chat-input')
  const sent=name=>calls.filter(([id])=>name===id).map(([,args])=>args)
  try{
    input.value=''
    await flush()
    window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush()
    const requestId=sent('voice_input_start').at(-1).requestId
    emit('novo-voice-input',{requestId,state:'listening'})
    emit('novo-voice-input',{requestId,state:'processing'})
    assert.equal(sent('novo_chat_start').length,0)
    for(let i=0;i<2;i++)emit('novo-voice-input',{requestId,state:'finished',text:'¿Tengo tiempo para leer?'})
    await flush()
    assert.deepEqual(sent('novo_chat_start').map(v=>v.input.message),['¿Tengo tiempo para leer?'])
    assert.equal(input.value,'')
    assert.deepEqual(sent('voice_speak').map(v=>v.text),['Tienes tiempo para leer.'])
    view.el.querySelector('.novo-voice-button').fire('click');await flush()
    emit('novo-voice-input',{requestId:sent('voice_input_start').at(-1).requestId,state:'finished',text:'Revisar mañana'})
    await flush()
    assert.equal(input.value,'Revisar mañana')
    assert.equal(sent('novo_chat_start').length,1)
  } finally {view.dispose();internals.invoke=original;Object.assign(State,previous)}
})

test('the active focus clock and media use the local voice path without a chat, context scan or duplicate transport', async t=>{
  const {buildFocus}=await import('../src/views/focus.ts')
  const original=internals.invoke
  const previous={settings:State.settings,mode:State.mode,view:State.view,paused:State.paused,focusCountdown:State.focusCountdown}
  t.mock.method(Sound,'play',()=>{})
  const flush=()=>new Promise(resolve=>setTimeout(resolve,7))
  calls.length=0
  State.settings={...DEFAULT_SETTINGS,voiceWakeEnabled:true,voiceInputMode:'local'}
  State.mode='expanded';State.view='prompt';State.paused=false
  internals.invoke=async(cmd,args)=>{
    const result=await original(cmd,args)
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'test'},capabilities:{aiChat:true,taskRead:true}}}
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return []
    if(cmd==='novo_agenda')return {owner:'test',tasks:[{id:'a',status:'in-progress',title:'Repasar SQL'}],activity:[]}
    if(cmd==='island_status')return {battery:64,media:{source:'player',playing:true,toggle:true}}
    if(cmd==='media_control')return true
    return result
  }
  const desk=buildFocus({})
  const view=buildPrompt(()=>{},desk.quick)
  const sent=name=>calls.filter(([id])=>name===id).map(([,args])=>args)
  try{
    view.el.querySelector('.chat-input').value=''
    await flush()
    window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush()
    const requestId=sent('voice_input_start').at(-1).requestId
    emit('novo-voice-input',{requestId,state:'listening'})
    emit('novo-voice-input',{requestId,state:'finished',text:'Inicia el foco de 15 minutos'})
    await flush()
    assert.match(State.focusCountdown,/Foco 1[45]:/)
    assert.match(sent('voice_speak')[0].text,/15 minutos/)
    assert.deepEqual(sent('novo_chat_start'),[])
    assert.deepEqual(sent('context_search'),[])
    assert.match(await desk.quick({kind:'pause'},'test',()=>true),/en pausa/)
    assert.match(await desk.quick({kind:'brief'},'test',()=>true),/Repasar SQL/)
    assert.match(await desk.quick({kind:'battery'},'test',()=>true),/64/)
    await desk.quick({kind:'media',action:'pause'},'test',()=>false)
    await desk.quick({kind:'media',action:'pause'},'test',()=>true)
    assert.deepEqual(sent('media_control'),[{source:'player',action:'pause'}])
  } finally {view.dispose();desk.focus.dispose();internals.invoke=original;Object.assign(State,previous)}
})

test('conversation reopens capture only after speech finishes and stops at follow-up silence',async t=>{
  const original=internals.invoke;
  const previous={settings:State.settings,view:State.view,mode:State.mode,paused:State.paused,voiceSession:State.voiceSession};
  t.mock.method(Sound,'play',()=>{});
  const flush=(ms=10)=>new Promise(resolve=>setTimeout(resolve,ms));
  calls.length=0;
  State.settings={...DEFAULT_SETTINGS,voiceWakeEnabled:true,voiceInputMode:'local',voiceConversationEnabled:true};
  State.mode='expanded';State.view='prompt';State.paused=false;State.voiceSession=false;
  internals.invoke=async(cmd,args)=>{
    const result=await original(cmd,args);
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'test'},capabilities:{aiChat:true}}};
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return [];
    return result;
  };
  const seen=[];
  const view=buildPrompt(()=>{},async cmd=>{seen.push(cmd);return 'Aquí tienes la agenda.';});
  const sent=name=>calls.filter(([id])=>name===id).map(([,args])=>args);
  const input=()=>sent('voice_input_start').at(-1).requestId;
  view.el.querySelector('.chat-input').value='';
  try{
    await flush();
    window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush();
    assert.equal(State.voiceSession,true);
    const first=input();
    emit('novo-voice-input',{requestId:first,state:'listening'});
    emit('novo-voice-input',{requestId:first,state:'finished',text:'Qué tengo pendiente hoy'});
    await flush();
    assert.equal(seen[0]?.kind,'brief',JSON.stringify({draft:view.el.querySelector('.chat-input').value,session:State.voiceSession,blocked:State.voiceDraftBlocked,speaking:State.voiceSpeaking,last:calls.slice(-5).map(c=>c[0])}));
    const speech=sent('voice_speak').at(-1);
    assert.equal(speech.text,'Aquí tienes la agenda.');
    await flush(400);
    assert.equal(sent('voice_input_start').length,1);
    emit('novo-speech-state',{requestId:speech.requestId,state:'finished'});
    await flush(420);
    assert.notEqual(input(),first);
    assert.equal(sent('voice_input_start').length,2);
    emit('novo-voice-input',{requestId:input(),state:'finished',text:'Y mañana'});
    await flush();
    assert.equal(seen[1].kind,'tomorrow');
    emit('novo-speech-state',{requestId:sent('voice_speak').at(-1).requestId,state:'finished'});
    await flush(420);
    emit('novo-voice-input',{requestId:input(),state:'error',code:'no_speech'});
    await flush();
    assert.equal(State.voiceSession,false);
    assert.equal(sent('voice_input_start').length,3);
    assert.equal(view.el.querySelector('.chat-input').value,'');
  }finally{view.dispose();internals.invoke=original;Object.assign(State,previous);}
});

test('hands-free window follow-ups use a verified app identity; stop cancels the remaining native sequence',async t=>{
  const {NOVO_STOP_EVENT}=await import('../src/island/voice-wake.ts');
  const original=internals.invoke;
  const previous={settings:State.settings,view:State.view,mode:State.mode,paused:State.paused,voiceSession:State.voiceSession};
  t.mock.method(Sound,'play',()=>{});
  const flush=(ms=10)=>new Promise(resolve=>setTimeout(resolve,ms));
  calls.length=0;
  State.settings={...DEFAULT_SETTINGS,voiceWakeEnabled:true,voiceInputMode:'local',voiceConversationEnabled:true};
  State.mode='expanded';State.view='prompt';State.paused=false;State.voiceSession=false;
  let delayed,hold=false;
  const app={id:'installed-editor-1',name:'Editor',available:true,canOpen:true,canControl:true};
  internals.invoke=async(cmd,args)=>{
    const result=await original(cmd,args);
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'test'},capabilities:{aiChat:true,desktopControl:true}}};
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return [];
    if(cmd==='desktop_app_catalog')return [app,{id:'calc',name:'Calculadora',available:true,canOpen:true,canControl:true}];
    if(cmd==='desktop_app_open')return hold?new Promise(resolve=>{delayed=resolve;}):{kind:'opened'};
    if(cmd==='desktop_app_windows')return [{appId:app.id,id:'window',title:'Editor',maximized:false,minimized:false}];
    return result;
  };
  const view=buildPrompt(()=>{});
  const sent=name=>calls.filter(([id])=>name===id).map(([,args])=>args);
  const say=text=>emit('novo-voice-input',{requestId:sent('voice_input_start').at(-1).requestId,state:'finished',text});
  const follow=async()=>{emit('novo-speech-state',{requestId:sent('voice_speak').at(-1).requestId,state:'finished'});await flush(420);};
  view.el.querySelector('.chat-input').value='';
  try{
    await flush();window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush();
    say('¿Puedes abrir Editor?');await flush();
    assert.equal(sent('desktop_app_open').length,1);
    await follow();say('Ahora maximízalo');await flush();
    assert.equal(sent('desktop_window_action').length,1);
    assert.equal(sent('desktop_app_windows').at(-1).appId,app.id);
    await follow();hold=true;say('Abre Editor y abre Calculadora');await flush();
    assert.equal(sent('desktop_app_open').length,2);
    assert.ok(delayed);
    window.dispatchEvent(new Event(NOVO_STOP_EVENT));await flush();
    assert.equal(State.voiceSession,false);
    assert.equal(sent('desktop_action_cancel').length,1);
    delayed({kind:'opened'});await flush();
    assert.equal(sent('desktop_app_open').length,2);
  }finally{delayed?.({kind:'opened'});view.dispose();internals.invoke=original;Object.assign(State,previous);}
});
