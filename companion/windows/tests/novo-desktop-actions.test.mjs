import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDesktopCommand as parse, executeDesktopCommand as execute, canUseNovoProject } from '../src/core/desktop-command.ts';
import { installFakeDom } from './fakedom.mjs';
import { internals } from './tauri.mjs';

const app = {id:'codex', name:'Codex', available:true, canOpen:true, canControl:true, canRead:false};
const win = {appId:'codex', id:'window-1', title:'Ventana 1', minimized:false, maximized:false};
const command = parse('Novo, abre Codex y maximízalo.');
function scenario() {
  const log=[];
  const api={
    desktopAppCatalog:async()=>[app],
    desktopAppOpen:async id=>{log.push(id);return {kind:'opened'};},
    desktopAppWindows:async()=>[win],
    desktopWindowAction:async(id,action)=>log.push([id,action]),
    contextSearch:async()=>({text:'',folders:[],projectHints:[],matchedFiles:0}),
  };
  return {log,api};
}
test('open and adjust one application, in Spanish or English', async()=>{
  assert.deepEqual(command,{appId:'Codex',action:'open',afterOpen:'maximize'});
  assert.deepEqual(parse('Open Codex and maximize it'),command);
  assert.equal(parse('Abre Chrome y minimízalo').afterOpen,'minimize');
  assert.equal(parse('Abre el bloc de notas y restáuralo').afterOpen,'restore');
  for(const text of ['abre Chrome y abre Codex y maximízalo','abre Codex y retoma X y envía el correo',
      'abre Codex y retoma C:/Documentos','abre Codex y maximízalo y ciérralo','abre Codex\ny maximízalo'])assert.equal(parse(text),null);
  const {api,log}=scenario(), steps=[];
  const r=await execute(api,command,()=>true,'r1',{progress:s=>steps.push(s)});
  assert.deepEqual(steps,['catalog','launch','windows','apply']);
  assert.deepEqual(log,['codex',['window-1','maximize']]);
  assert.match(r.response,/abrí Codex.*maximizada/);
});
test('the requested two-step action requires both permissions before launch',async()=>{
  const {api,log}=scenario();
  api.desktopAppCatalog=async()=>[{...app,canControl:false}];
  await execute(api,command,()=>true);
  assert.deepEqual(log,[]);
});
test('a denied launch or unknown receipt is never retried and never followed by a window action',async()=>{
  for(const receipt of [null,{kind:'unknown'}]){
    const {api,log}=scenario();
    api.desktopAppOpen=async()=>{log.push('attempt');return receipt;};
    api.desktopAppWindows=async()=>{log.push('unexpected');return [win];};
    await execute(api,command,()=>true);
    assert.deepEqual(log,['attempt']);
  }
});
test('stale selection, foreign targets, multiple windows and idempotent states stop automatic control',async()=>{
  for(const list of [[],[{...win,appId:'other'}],[win,{...win,id:'window-2'}],[{...win,maximized:true}]]){
    const {api,log}=scenario();
    api.desktopAppWindows=async()=>list;
    const r=await execute(api,command,()=>true);
    assert.deepEqual(log,['codex']);
    assert.equal(!!r.windows,list.length===2);
  }
});
test('cancellation between Windows steps preserves the launch and suppresses the second action',async()=>{
  const {api,log}=scenario();let active=true;
  api.desktopAppWindows=async()=>{active=false;return [win];};
  await execute(api,command,()=>active);
  assert.deepEqual(log,['codex']);
});
test('project continuation with web authorization does not forward unrelated local files',async()=>{
  const {api}=scenario();
  const resume=parse('Abre Codex y retoma ClickHome');
  const auth={device:{scopes:['projects:read']},capabilities:{aiChat:true,taskRead:false}};
  assert.equal(canUseNovoProject(auth,resume),true);
  assert.equal(canUseNovoProject(auth,{...resume,projectQuery:'pendingTasks'}),false);
  assert.equal(canUseNovoProject({...auth,device:{scopes:[]}},resume),false);
  api.contextSearch=async()=>({text:'UNRELATED',folders:['Other'],matchedFiles:1,projectHints:[{name:'Other',source:'folder'}],connections:{github:'PRIVATE'}});
  const result=await execute(api,resume,()=>true,'r',{projectAccess:true});
  assert.deepEqual(result.continuation.context,{text:'',folders:[],matchedFiles:0});
  assert.match(result.continuation.message,/ClickHome/);
  assert.equal((await execute(api,resume,()=>true)).continuation,undefined);
  api.contextSearch=async()=>{throw Error('Local context unavailable');};
  assert.ok((await execute(api,resume,()=>true,'r',{projectAccess:true})).continuation);
  api.contextSearch=async()=>({text:'mixed',folders:['ClickHome','ClickHome'],matchedFiles:2,projectHints:Array(2).fill({name:'ClickHome',source:'folder'})});
  assert.equal((await execute(api,resume,()=>true,'r',{projectAccess:true})).continuation,undefined);
});

installFakeDom();
const {buildPrompt}=await import('../src/views/chat.ts');
const {State,DEFAULT_SETTINGS}=await import('../src/core/state.ts');
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
test('actual prompt prepares a draft and controls a chosen window even when no chat model is returned',async()=>{
  State.settings={...DEFAULT_SETTINGS};State.view='prompt';State.droppedFile=null;
  const original=internals.invoke;const seen=[];
  internals.invoke=async(cmd,args)=>{
    seen.push([cmd,args]);
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'local'},capabilities:{aiChat:true,desktopControl:true}},revocationPending:false};
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return [];
    if(cmd==='desktop_app_catalog')return [app];
    if(cmd==='desktop_app_open')return {kind:'opened'};
    if(cmd==='desktop_app_windows')return [win,{...win,id:'window-2'}];
    if(cmd==='desktop_window_action')return;
    return original(cmd,args);
  };
  const view=buildPrompt(()=>{});
  try{
    await flush();await flush();
    const input=view.el.querySelector('.chat-input'), send=view.el.querySelector('.send-btn');
    view.el.querySelector('.novo-starter').fire('click');
    assert.equal(input.value,'Abre Codex y maximízalo');
    assert.equal(send.disabled,false);
    assert.equal(seen.some(([k])=>k==='desktop_app_open'),false);
    send.fire('click');await flush();
    const apply=view.el.querySelector('.novo-action-approve');
    assert.ok(apply);
    apply.fire('click');apply.fire('click');await flush();
    const changes=seen.filter(([k])=>k==='desktop_window_action');
    assert.equal(changes.length,1);assert.equal(changes[0][1].action,'maximize');
    assert.equal(seen.some(([k])=>k==='novo_chat_start'),false);
  }finally{view.dispose();internals.invoke=original;}
});
