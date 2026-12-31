import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installFakeDom} from './fakedom.mjs';
import {internals,calls,sent,emit} from './tauri.mjs';
installFakeDom();
const {State,DEFAULT_SETTINGS}=await import('../src/core/state.ts');
const {Sound}=await import('../src/core/sound.ts');
const {buildPrompt}=await import('../src/views/chat.ts');
const {novoChatSection}=await import('../src/settings/novo-chat.ts');
const {registerVoiceWake,NOVO_WAKE_EVENT,NOVO_STOP_EVENT}=await import('../src/island/voice-wake.ts');
const {Dialogue}=await import('../src/core/dialogue.ts');
const flush=(ms=15)=>new Promise(resolve=>setTimeout(resolve,ms));
const original=internals.invoke;
const last=cmd=>sent(cmd).at(-1)?.requestId;
function setup(t,settings={}){
  const previous={settings:State.settings,view:State.view,mode:State.mode,paused:State.paused};
  t.mock.method(Sound,'play',()=>{});
  calls.length=0;
  Object.assign(State,{settings:{...DEFAULT_SETTINGS,voiceInputMode:'local',voiceWakeEnabled:true,voiceConversationEnabled:true,...settings},view:'prompt',mode:'expanded',paused:false,voiceSession:false,voiceSpeaking:false,voiceCaptureActive:false,voiceDraftBlocked:false,desktopChoiceOpen:false,stateOverride:null});
  const waits=[];
  internals.invoke=async(cmd,args)=>{
    const r=await original(cmd,args);
    if(cmd==='voice_wake_wait')return new Promise(resolve=>waits.push({resolve,args}));
    if(cmd==='voice_wake_cancel'){waits.find(w=>w.args.requestId===args.requestId)?.resolve(false);return;}
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'test'},capabilities:{aiChat:true,desktopControl:true,desktopRead:true}}};
    if(['novo_chat_models','novo_conversations','novo_assistant_actions','companion_context_folders_list','project_work_runtimes'].includes(cmd))return [];
    if(cmd==='desktop_app_catalog')return [{id:'editor',name:'Editor',available:true,canOpen:true,canControl:true}];
    if(cmd==='desktop_app_open')return {kind:'opened'};
    if(cmd==='voice_check')return {microphone:true,resources:true,memory:true,model:'base',precision:false,activation:'phrase'};
    if(cmd==='voice_choices')return [{id:'es',spanish:true,name:'Helena'}];
    if(cmd==='codex_chat_send')return {text:'Respuesta de Codex'};
    return r;
  };
  t.after(()=>{window.dispatchEvent(new Event('beforeunload'));waits.forEach(w=>w.resolve(false));internals.invoke=original;Object.assign(State,previous);});
  return waits;
}
test('combined wake passes one opaque reference into the native capture and reuses the verified executor',async t=>{
  const waits=setup(t);
  const view=buildPrompt(()=>{});t.after(()=>view.dispose());view.el.querySelector('.chat-input').value='';
  await flush();
  registerVoiceWake(()=>assert.fail('chat already open'));
  await flush();assert.equal(waits[0].args.stopOnly,false);
  waits[0].resolve('phrase');await flush();
  const request=sent('voice_input_start').at(-1);
  assert.equal(request.wakeId,waits[0].args.requestId);
  assert.equal(request.handsFree,true);
  emit('novo-voice-input',{requestId:request.requestId,state:'processing'});
  const final={requestId:request.requestId,state:'finished',text:'¿Me abres Editor?'};
  emit('novo-voice-input',final);emit('novo-voice-input',final);await flush();
  assert.equal(sent('desktop_app_open').length,1);
  assert.equal(sent('novo_chat_start').length,0);
  assert.match(sent('voice_speak').at(-1).text,/Editor/);
  await flush(480);
  assert.equal(waits.at(-1).args.stopOnly,true);
  waits.at(-1).resolve(true);await flush();
  assert.equal(State.voiceSession,false);
  assert.equal(sent('voice_input_start').length,1);
});
test('uncertainty asks once and opens a new microphone turn, never resubmits a guess',async t=>{
  setup(t);const view=buildPrompt(()=>{});t.after(()=>view.dispose());
  view.el.querySelector('.chat-input').value='';await flush();
  window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush();
  emit('novo-voice-input',{requestId:last('voice_input_start'),state:'error',code:'speech_uncertain'});
  await flush();assert.match(sent('voice_speak').at(-1).text,/repetirla/);
  emit('novo-speech-state',{requestId:last('voice_speak'),state:'finished'});await flush(420);
  assert.equal(sent('voice_input_start').length,2);
  emit('novo-voice-input',{requestId:last('voice_input_start'),state:'error',code:'speech_uncertain'});await flush();
  assert.equal(State.voiceSession,false);
  assert.equal(sent('desktop_app_open').length+sent('novo_chat_start').length,0);
});
test('settings check reports actual capabilities, and test transcripts stay out of both chats and desktop',async t=>{
  setup(t,{voiceWakeEnabled:false,voiceConversationEnabled:false});
  const section=novoChatSection(State.settings,async()=>{});t.after(()=>section.dispose());
  const get=name=>section.el.querySelector('.novo-check-'+name);
  const toggle=section.el.find('INPUT').find(el=>el.getAttribute('aria-label')==='Conversación continua');
  toggle.checked=true;toggle.fire('change');await flush();
  assert.equal(State.settings.voiceWakeEnabled,true);
  get('voice').fire('click');await flush();
  assert.match(get('report').textContent,/Whisper y Silero verificados/);
  get('mic').fire('click');await flush();
  emit('novo-voice-input',{requestId:last('voice_input_start'),state:'finished',text:'Abre Editor',signal:'quiet'});
  assert.match(get('feedback').textContent,/Abre Editor/);
  assert.match(get('feedback').textContent,/señal es baja/);
  assert.equal(sent('desktop_app_open').length+sent('novo_chat_start').length+sent('codex_chat_send').length,0);
  get('speaker').fire('click');await flush();
  assert.equal(sent('voice_speak').length,1);
  emit('novo-speech-state',{requestId:last('voice_speak'),state:'finished'});
  assert.match(get('feedback').textContent,/Terminó/);
});
test('Codex requires distinct consent, reads the answer, listens again and never forwards a Windows request',async t=>{
  setup(t,{chatProvider:'codex'});
  const view=buildPrompt(()=>{});t.after(()=>view.dispose());view.el.querySelector('.chat-input').value='';
  await flush();window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush();assert.equal(sent('voice_input_start').length,0);
  State.settings.voiceCodexEnabled=true;
  window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush();
  emit('novo-voice-input',{requestId:last('voice_input_start'),state:'finished',text:'Explícame una función pura'});await flush();
  assert.equal(sent('codex_chat_send').length,1);assert.equal(sent('voice_speak').at(-1).text,'Respuesta de Codex');
  emit('novo-speech-state',{requestId:last('voice_speak'),state:'finished'});await flush(420);
  assert.equal(sent('voice_input_start').length,2);
  emit('novo-voice-input',{requestId:last('voice_input_start'),state:'finished',text:'Abre Editor',signal:'quiet'});await flush();
  assert.equal(sent('codex_chat_send').length,1);assert.equal(sent('desktop_app_open').length,0);assert.equal(State.voiceSession,false);
});
test('natural control, plan consent and exact payloads remain separate',()=>{
  const d=new Dialogue();
  assert.equal(d.interpret('¿Puedes hacer clic en Atrás en Editor?').command.target.label,'Atrás');
  assert.equal(d.interpret('¿Puedes escribir "Hola, Luis" en Mensaje de Editor?').command.target.value,'Hola, Luis');
  assert.ok(d.interpret('¿Puedes escribir "Hola" en Editor?').clarify);
  assert.ok(d.interpret('¿Podrías preparar mi escritorio para estudiar?').planGoal);
  assert.equal(d.interpret('Planifica: abre Editor y luego abre Calculadora').sequence,undefined);
  assert.equal(d.interpret('Pon la música').quick.action,'play');
  assert.equal(d.interpret('No pongas la música').quick,undefined);
});

test('wake recovers after a transient microphone error and accepts consecutive calls without duplicates',async t=>{
  const waits=setup(t);
  const invoke=internals.invoke;
  let failed=false;
  internals.invoke=async(cmd,args)=>{
    if(cmd==='voice_wake_wait'&&!failed){failed=true;throw new Error('wake_busy');}
    return invoke(cmd,args);
  };
  let events=0;
  const onWake=()=>{events++;};
  window.addEventListener(NOVO_WAKE_EVENT,onWake);
  t.after(()=>window.removeEventListener(NOVO_WAKE_EVENT,onWake));
  registerVoiceWake(()=>assert.fail('chat already open'));
  await flush(480);
  assert.equal(waits.length,1);
  for(let i=0;i<3;i++){
    waits[i].resolve(true);
    await flush(510);
    assert.equal(events,i+1);
    assert.equal(waits.length,i+2);
  }
  assert.equal(new Set(waits.map(w=>w.args.requestId)).size,4);
});

test('Whisper Small is an explicit local download, separate from dictation and chat',async t=>{
  setup(t,{voiceWakeEnabled:false});
  const old=internals.invoke;
  internals.invoke=async(cmd,args)=>{
    if(cmd==='voice_precision'){await old(cmd,args).catch(()=>{});return;}
    return old(cmd,args);
  };
  const section=novoChatSection(State.settings,async()=>{});t.after(()=>section.dispose());
  const get=name=>section.el.querySelector('.novo-check-'+name);
  get('voice').fire('click');await flush();
  assert.match(get('report').textContent,/Whisper Base/);
  assert.equal(sent('voice_precision').length,0);
  get('precision').fire('click');get('precision').fire('click');await flush();
  assert.deepEqual(sent('voice_precision'),[{enabled:true}]);
  assert.match(get('feedback').textContent,/Small verificado/);
  get('precision').fire('click');await flush();
  assert.equal(sent('voice_precision').at(-1).enabled,false);
  assert.equal(sent('voice_input_start').length+sent('novo_chat_start').length,0);
});

test('hands-free corrections stay local without an app launch or a chat request',async t=>{
  setup(t);
  const view=buildPrompt(()=>{});t.after(()=>view.dispose());
  view.el.querySelector('.chat-input').value='';
  await flush();window.dispatchEvent(new Event(NOVO_WAKE_EVENT));await flush();
  const id=last('voice_input_start');
  assert.ok(id);
  emit('novo-voice-input',{requestId:id,state:'finished',text:'Abre Editor, no, espera'});
  await flush();
  assert.equal(sent('desktop_app_open').length+sent('novo_chat_start').length+sent('codex_chat_send').length,0);
  assert.match(sent('voice_speak').at(-1).text,/No hice cambios/);
});

test('hands-free re-arms across complete reply, silence and new wake while preserving mic drafts',async t=>{
  const waits=setup(t);
  const view=buildPrompt(()=>{});t.after(()=>view.dispose());
  const input=view.el.querySelector('.chat-input');input.value='';
  await flush();
  registerVoiceWake(()=>assert.fail('chat already open'));
  await flush();
  for(let round=0;round<2;round++){
    const wake=waits.at(-1);
    assert.equal(wake.args.stopOnly,false);
    wake.resolve('phrase');await flush();
    const first=last('voice_input_start');
    emit('novo-voice-input',{requestId:first,state:'listening'});
    emit('novo-voice-input',{requestId:first,state:'finished',text:'Abra Editor'});
    await flush();
    assert.equal(sent('desktop_app_open').length,round+1);
    emit('novo-voice-input',{requestId:first,state:'finished',text:'Abre Editor'});
    emit('novo-speech-state',{requestId:last('voice_speak'),state:'finished'});
    await flush(420);
    const follow=last('voice_input_start');
    assert.notEqual(follow,first);
    assert.equal(sent('voice_input_start').at(-1).wakeId,undefined);
    emit('novo-voice-input',{requestId:follow,state:'error',code:'no_speech'});
    await flush(520);
    assert.equal(State.voiceSession,false);
    assert.equal(State.voiceDraftBlocked,false);
    assert.notEqual(waits.at(-1).args.requestId,wake.args.requestId);
  }
  view.el.querySelector('.novo-voice-button').fire('click');await flush();
  emit('novo-voice-input',{requestId:last('voice_input_start'),state:'finished',text:'Abre Editor'});
  await flush();
  assert.equal(input.value,'Abre Editor');
  assert.equal(sent('desktop_app_open').length,2);
  assert.equal(sent('novo_chat_start').length,0);
})

test('an unrouteable hands-free utterance with no chat model does not permanently block wake',async t=>{
  const waits=setup(t);
  const view=buildPrompt(()=>{});t.after(()=>view.dispose());
  const input=view.el.querySelector('.chat-input');input.value='';
  await flush();
  registerVoiceWake(()=>assert.fail('chat already open'));await flush();
  waits.at(-1).resolve(true);await flush();
  emit('novo-voice-input',{requestId:last('voice_input_start'),state:'finished',text:'Una pregunta que requiere un modelo'});
  await flush();
  assert.equal(input.value,'');
  assert.equal(State.voiceDraftBlocked,false);
  assert.equal(sent('novo_chat_start').length,0);
  assert.match(sent('voice_speak').at(-1).text,/No pude procesar/);
})
