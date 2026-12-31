import test from 'node:test';
import assert from 'node:assert/strict';
import { isRoutineControl,resolveControl,parseDesktopPlan,parseDesktopCommand as parse, executeDesktopCommand as execute, inspectDesktopWindow } from '../src/core/desktop-command.ts';
import { installFakeDom } from './fakedom.mjs';
import { internals } from './tauri.mjs';
import {chatPromptHeight,islandSize} from '../src/core/layout.ts';

const app={id:'editor',name:'Editor',available:true,canOpen:true,canRead:true,canControl:true};
const win={id:'window-token',appId:'editor',title:'Editor window',minimized:false,maximized:false};
const toggle={id:'control-token',label:'Wrap text',role:'checkbox',enabled:true,canFocus:true,toggleState:'off',selected:null};
const snapshot={controls:[toggle],truncated:false};
test('inspection needs both permissions, never opens or changes a window, and rejects unsupported chains',async()=>{
  // Spanish and English names, and complete commands only.
  assert.deepEqual(parse('Inspecciona Editor'),{appId:'Editor',action:'inspect'});
  assert.deepEqual(parse('Novo, inspecciona los controles de Editor'),{appId:'Editor',action:'inspect'});
  assert.deepEqual(parse('Inspect Editor'),{appId:'Editor',action:'inspect'});
  assert.equal(parse('Inspecciona Editor y maximízalo'),null);
  const calls=[];
  const api={desktopAppCatalog:async()=>[app],desktopAppWindows:async()=>[win],desktopElements:async(id,r)=>{calls.push([id,r]);return snapshot;},desktopAppOpen:async()=>{throw Error('must not open');},desktopWindowAction:async()=>{throw Error('must not act');}};
  const request=parse('Inspecciona Editor');
  assert.match((await execute(api,request,()=>true,'r')).response,/habilita la lectura/);
  assert.equal(calls.length,0);
  api.desktopAppCatalog=async()=>[{...app,canRead:false}];
  assert.match((await execute(api,request,()=>true,'r',{readAccess:true})).response,/habilita la lectura/);
  assert.equal(calls.length,0);
  api.desktopAppCatalog=async()=>[app];
  const outcome=await execute(api,request,()=>true,'r',{readAccess:true});
  assert.deepEqual(outcome.elements,snapshot);
  assert.deepEqual(calls,[['window-token','r']]);
  assert.equal(outcome.continuation,undefined);
  api.desktopAppWindows=async()=>[{...win,appId:'another'}];
  assert.equal((await execute(api,request,()=>true,'r',{readAccess:true})).elements,undefined);
  assert.equal(calls.length,1);
});
test('requires a choice for multiple windows and never releases stale or cancelled snapshots',async()=>{
  const api={desktopAppCatalog:async()=>[app],desktopAppWindows:async()=>[win,{...win,id:'another-window'}],desktopElements:async()=>{throw Error('must not inspect');}};
  const r=await execute(api,parse('Inspect Editor'),()=>true,'r',{readAccess:true});
  assert.equal(r.windows.length,2);
  assert.equal(r.elements,undefined);
  let current=true;
  api.desktopElements=async()=>{current=false;return snapshot;};
  assert.deepEqual(await inspectDesktopWindow(api,win,'r',()=>current),{response:'Acción cancelada.'});
  api.desktopElements=async()=>{throw Error('stale');};
  assert.equal((await inspectDesktopWindow(api,win,'r',()=>true)).elements,undefined);
});
installFakeDom();
const {buildPrompt}=await import('../src/views/chat.ts');
const {State,DEFAULT_SETTINGS}=await import('../src/core/state.ts');
const flush=()=>new Promise(r=>setTimeout(r,0));
test('desktop choices grow only the expanded chat and stay within the island panel',()=>{
  assert.equal(chatPromptHeight(0),240);
  assert.equal(chatPromptHeight(0,true),300);
  assert.equal(islandSize('expanded','prompt',0,true).h,300);
  assert.equal(islandSize('compact','prompt',0,true).h,32);
});
test('real prompt keeps observed labels local and only performs a control change on explicit click',async()=>{
  State.settings={...DEFAULT_SETTINGS};State.view='prompt';State.droppedFile=null;
  const original=internals.invoke;const calls=[];
  internals.invoke=async(cmd,args)=>{
    calls.push([cmd,args]);
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'local'},capabilities:{aiChat:true,desktopControl:true,desktopRead:true}},revocationPending:false};
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return [];
    if(cmd==='desktop_app_catalog')return [app];
    if(cmd==='desktop_app_windows')return [win];
    if(cmd==='desktop_elements')return snapshot;
    if(cmd==='desktop_element_action')return;
    return original(cmd,args);
  };
  const view=buildPrompt(()=>{});
  try{
    await flush();await flush();
    const input=view.el.querySelector('.chat-input');input.value='Inspecciona Editor';input.fire('input');
    view.el.querySelector('.send-btn').fire('click');await flush();await flush();
    const controls=view.el.querySelector('.novo-ui-controls');
    assert.ok(controls);
    assert.equal(State.desktopChoiceOpen,true);
    assert.equal(calls.some(([cmd])=>cmd==='desktop_element_action'||cmd==='novo_chat_start'),false);
    const activate=controls.querySelector('.novo-action-approve');assert.ok(activate);
    activate.fire('click');activate.fire('click');await flush();await flush();
    assert.equal(view.el.querySelector('.novo-confirm'),null);
    const actions=calls.filter(([cmd])=>cmd==='desktop_element_action');
    assert.equal(actions.length,1);
    assert.equal(actions[0][1].elementId,'control-token');
    assert.equal(actions[0][1].action,'toggle');
    assert.equal(view.el.querySelector('.novo-ui-controls'),null);
    assert.equal(State.desktopChoiceOpen,false);
  }finally{view.dispose();internals.invoke=original;}
});

test('named actions require a unique, enabled and compatible control from a complete observation',()=>{
  const item={...toggle,canInvoke:true,label:'Guardar'};
  const command=parse('Novo, haz clic en Guardar en Editor.');
  assert.deepEqual(command,{action:'inspect',appId:'Editor',target:{kind:'invoke',label:'Guardar'}});
  const match=(controls,truncated=false)=>resolveControl({controls,truncated},command.target);
  assert.equal(match([item]),item);
  assert.equal(match([item,item]),null);
  assert.equal(match([item],true),null);
  assert.equal(match([{...item,label:'Guardar como'}]),null);
  assert.equal(match([{...item,enabled:false}]),null);
  assert.equal(match([{...item,canInvoke:false}]),null);
  assert.equal(parseDesktopPlan('Planifica: abre Editor; pulsa Guardar en Editor').at(-1).target.kind,'invoke');
  assert.equal(parseDesktopPlan('Planifica: pulsa Guardar en Editor; abre Editor'),null);
  assert.deepEqual(parse('Escribe "Hola  mundo" en Mensaje de Editor').target,{kind:'set-text',label:'Mensaje',value:'Hola  mundo'});
});
test('a sensitive named action stays local and an old confirmation cannot be reused',async()=>{
  State.settings={...DEFAULT_SETTINGS};State.view='prompt';
  const original=internals.invoke;const calls=[];
  internals.invoke=async(cmd,args)=>{
    calls.push([cmd,args]);
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'local'},capabilities:{aiChat:true,desktopControl:true,desktopRead:true}},revocationPending:false};
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return [];
    if(cmd==='desktop_app_catalog')return [app];
    if(cmd==='desktop_app_windows')return [win];
    if(cmd==='desktop_elements')return {controls:[{...toggle,role:'button',label:'Enviar',canInvoke:true}],truncated:false};
    if(cmd==='desktop_element_action'||cmd==='desktop_capture_discard')return;
    return original(cmd,args);
  };
  const view=buildPrompt(()=>{});
  const submit=async()=>{
    const input=view.el.querySelector('.chat-input');
    input.value='Pulsa Enviar en Editor';input.fire('input');
    view.el.querySelector('.send-btn').fire('click');await flush();await flush();
    return view.el.querySelector('.novo-confirm');
  };
  try{
    await flush();await flush();
    const stale=await submit();assert.ok(stale);
    view.el.querySelector('.novo-reject').fire('click');
    const current=await submit();assert.ok(current);
    stale.fire('click');
    assert.equal(calls.some(([cmd])=>cmd==='desktop_element_action'||cmd==='novo_chat_start'),false);
    current.fire('click');current.fire('click');await flush();
    assert.deepEqual(calls.filter(([cmd])=>cmd==='desktop_element_action').map(([,args])=>args.action),['invoke']);
  }finally{view.dispose();internals.invoke=original;}
});

test('the Novo cursor can point without clicking, and explicit click consumes that selection once',async()=>{
  State.settings={...DEFAULT_SETTINGS};State.view='prompt';
  const original=internals.invoke;const events=[];
  internals.invoke=async(cmd,args)=>{
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'local'},capabilities:{aiChat:true,desktopControl:true,desktopRead:true}},revocationPending:false};
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return [];
    if(cmd==='desktop_app_catalog')return [app];
    if(cmd==='desktop_app_windows')return [win];
    if(cmd==='desktop_capture')return {id:'photo',width:400,height:200,canClick:true,dataUrl:'data:image/png;base64,AAAA'};
    if(cmd==='desktop_click_capture'){events.push(args);return;}
    return original(cmd,args);
  };
  const view=buildPrompt(()=>{});
  try{
    await flush();await flush();
    const input=view.el.querySelector('.chat-input');input.value='Captura Editor';input.fire('input');
    view.el.querySelector('.send-btn').fire('click');await flush();await flush();
    const preview=view.el.querySelector('.novo-window-preview');
    preview.getBoundingClientRect=()=>({left:10,top:15,width:200,height:100});
    preview.listeners.get('click')[0]({clientX:110,clientY:25});
    assert.ok(view.el.querySelector('.novo-target'));
    assert.deepEqual(events,[]);
    view.el.querySelector('.novo-pointer-tools').children[0].fire('click');
    await flush();
    assert.deepEqual(events.map(e=>[e.captureId,e.operation,e.x,e.y]),[['photo','move',200,20]]);
    const approve=view.el.querySelector('.novo-confirm');approve.fire('click');approve.fire('click');
    await flush();
    assert.deepEqual(events.map(e=>e.operation),['move','click']);
    assert.equal(view.el.querySelector('.novo-target'),null);
  }finally{view.dispose();internals.invoke=original;}
});

test('only unambiguous navigation and presentation actions skip extra review',()=>{
  const back={...toggle,role:'button',canInvoke:true,toggleState:null,label:'Atrás'};
  assert.equal(isRoutineControl(back,'invoke','Editor'),true);
  assert.equal(isRoutineControl(toggle,'toggle','Editor'),true);
  assert.equal(isRoutineControl(back,'invoke','Configuración de red'),false);
  for(const label of ['Enviar','Permitir','Pagar','Eliminar','Conectar','Atrás y enviar','Aceptar','Wi‑Fi']){
    assert.equal(isRoutineControl({...back,label},'invoke','Editor'),false);
  }
  assert.equal(isRoutineControl({...back,role:'field'},'set-text','Editor'),false);
  const on=parse('Activa el wifi'),off=parse('Desactiva el Wi-Fi.');
  const wifi={...back,label:'Wi‑Fi',toggleState:'off'};
  assert.equal(resolveControl({controls:[wifi]},on.target),wifi);
  assert.equal(resolveControl({controls:[wifi]},off.target),null);
  assert.equal(resolveControl({controls:[wifi,wifi]},on.target),null);
  assert.equal(resolveControl({controls:[{...wifi,toggleState:null}]},on.target),null);
});

test('routine navigation executes once but a network switch requires a separate, scoped confirmation',async()=>{
  State.settings={...DEFAULT_SETTINGS};State.view='prompt';State.paused=false;
  const original=internals.invoke;const events=[];
  internals.invoke=async(cmd,args)=>{
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'demo'},capabilities:{aiChat:true,desktopControl:true,desktopRead:true}},revocationPending:false};
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return [];
    if(cmd==='desktop_app_catalog')return [app,{...app,id:'sys',name:'Configuración'}];
    if(cmd==='desktop_app_windows')return [{...win,id:args.appId,appId:args.appId}];
    if(cmd==='desktop_elements')return {controls:[args.windowId==='sys'?{...toggle,label:'Wi-Fi',id:'wifi',role:'button'}:
      {...toggle,label:'Atrás',id:'back',role:'button',toggleState:null,canInvoke:true}],truncated:false};
    if(cmd==='desktop_element_action'){events.push([args.elementId,args.action]);return;}
    if(cmd==='desktop_capture_discard')return;
    return original(cmd,args);
  };
  const view=buildPrompt(()=>{});
  const submit=async text=>{
    const input=view.el.querySelector('.chat-input');input.value=text;input.fire('input');
    view.el.querySelector('.send-btn').fire('click');await flush();await flush();
  };
  try{
    await flush();await flush();
    await submit('Pulsa Atrás en Editor');
    assert.deepEqual(events,[['back','invoke']]);
    await submit('Activa el Wi-Fi');
    assert.match(view.el.querySelector('.novo-review-operation').textContent,/Activar.*Wi-Fi.*Configuración/);
    assert.equal(events.length,1);
    view.el.querySelector('.novo-reject').fire('click');assert.equal(events.length,1);
    await submit('Activa el Wi-Fi');
    const confirm=view.el.querySelector('.novo-confirm');
    confirm.fire('click');confirm.fire('click');await flush();
    assert.deepEqual(events,[['back','invoke'],['wifi','toggle']]);
  }finally{view.dispose();internals.invoke=original;}
});

test('a window-close control must be uniquely observed and never qualifies as routine',()=>{
  const close={id:'close-control',label:'Close',role:'button',enabled:true,canInvoke:true};
  const target={kind:'invoke',label:'Cerrar ventana'};
  assert.deepEqual(resolveControl({controls:[close],truncated:false},target),close);
  assert.equal(isRoutineControl(close,'invoke','Bloc de notas'),false);
  assert.equal(resolveControl({controls:[close,{...close,id:'other',label:'Cerrar'}],truncated:false},target),null);
  assert.equal(resolveControl({controls:[{...close,role:'menu item'}],truncated:false},target),null);
  assert.equal(resolveControl({controls:[{...close,canInvoke:false}],truncated:false},target),null);
  assert.equal(resolveControl({controls:[close],truncated:true},target),null);
});
