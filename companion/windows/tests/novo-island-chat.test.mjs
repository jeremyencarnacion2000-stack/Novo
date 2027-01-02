import test from 'node:test';
import assert from 'node:assert/strict';
import {installFakeDom} from './fakedom.mjs';
import {internals,sent,emit,calls} from './tauri.mjs';
installFakeDom();
const {buildPrompt}=await import('../src/views/chat.ts');
const {State}=await import('../src/core/state.ts');
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
test('island sends text through Novo only and labels dropped files as unshared',async()=>{
  calls.length=0;State.view='prompt';State.droppedFile={name:'private.txt',path:'C:\\private\\file.txt'};
  let finish;
  const original=internals.invoke;
  internals.invoke=async(cmd,args)=>{
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'a',displayName:'Ángel'},capabilities:{aiChat:true,activityWrite:false,twinRead:true}},revocationPending:false};
    if(cmd==='novo_chat_models')return [{id:'auto',label:'Automático',allowsTwinMode:false}];
    if(cmd==='novo_conversations')return [];
    const result=await original(cmd,args);
    if(cmd==='novo_chat_start')return new Promise(resolve=>{finish=resolve;});
    return result;
  };
  const view=buildPrompt(()=>{});
  try {
    await flush();await flush();view.sync();
    assert.match(view.el.textContent,/no compartido/i);
    assert.equal(view.el.querySelector('.novo-models'),null);
    assert.equal(view.el.querySelector('.novo-context-panel'),null);
    assert.equal(view.el.querySelector('.novo-twin'),null);
    assert.ok(view.el.querySelector('.novo-chat-settings'));
    view.el.querySelector('.novo-choice-trigger').fire('click');
    assert.ok(view.el.querySelector('.novo-chat-body').classList.contains('history-open'));
    view.el.querySelector('.novo-choice-trigger').fire('click');
    const input=view.el.querySelector('.chat-input');input.value='Hola Novo';
    view.el.querySelector('.send-btn').fire('click');await flush();
    assert.equal(sent('novo_chat_start').length,1);
    assert.equal(sent('chat_send').length,0);assert.equal(sent('chat_models').length,0);
    const request=sent('novo_chat_start')[0].input;
    assert.equal(request.message,'Hola Novo');assert.ok(!JSON.stringify(request).includes('private'));
    emit('novo-chat-event',{type:'delta',requestId:request.requestId,text:'Hola, Ángel'});
    view.sync();assert.match(view.el.textContent,/Hola, Ángel/);
    finish();await flush();assert.match(view.el.textContent,/interrumpida/i);
  } finally {view.dispose?.();internals.invoke=original;State.droppedFile=null;}
});

test('dated reminder proposal displays exact day before committing through explicit approval',async()=>{
  const original=internals.invoke
  let decisions=0
  const pending={id:'cmreminder',requestId:'e9d8a6f2-0ca4-45bb-9d60-9007ad9c6bdf',type:'task.create',
    title:'Entregar práctica',dueDate:'2027-01-03',priority:'medium',status:'proposed',revision:1,
    expiresAt:'2027-01-03T12:00:00Z',approvedAt:null,completedAt:null,result:null}
  State.view='prompt';State.droppedFile=null
  internals.invoke=async(cmd,args)=>{
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'a',displayName:'Demo'},capabilities:{aiChat:true,taskWrite:true,twinRead:true}},revocationPending:false}
    if(cmd==='novo_chat_models')return [{id:'auto',label:'Automático',allowsTwinMode:false}]
    if(cmd==='novo_conversations')return []
    if(cmd==='novo_assistant_actions')return decisions?[]:[pending]
    if(cmd==='novo_assistant_action_decide'){
      decisions++;assert.deepEqual(args,{id:pending.id,revision:1,decision:'confirm'})
      return {...pending,status:'succeeded',revision:3,result:{kind:'task.created',resourceId:'task',dueDate:pending.dueDate}}
    }
    return original(cmd,args)
  }
  const view=buildPrompt(()=>{})
  try{
    await flush();await flush();view.sync()
    assert.match(view.el.textContent,/Fecha: 2027-01-03/)
    assert.equal(decisions,0)
    const approve=[...view.el.walk()].find(e=>e.getAttribute('aria-label')==='Aprobar: Entregar práctica')
    assert.ok(approve);approve.fire('click');await flush();view.sync()
    assert.equal(decisions,1)
    assert.match(view.el.textContent,/Tarea creada en Novo/)
  }finally{view.dispose?.();internals.invoke=original}
})
