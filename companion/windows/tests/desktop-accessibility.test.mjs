import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDesktopCommand as parse, executeDesktopCommand as execute, inspectDesktopWindow } from '../src/core/desktop-command.ts';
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
    const actions=calls.filter(([cmd])=>cmd==='desktop_element_action');
    assert.equal(actions.length,1);
    assert.equal(actions[0][1].elementId,'control-token');
    assert.equal(actions[0][1].action,'toggle');
    assert.equal(view.el.querySelector('.novo-ui-controls'),null);
    assert.equal(State.desktopChoiceOpen,false);
  }finally{view.dispose();internals.invoke=original;}
});
