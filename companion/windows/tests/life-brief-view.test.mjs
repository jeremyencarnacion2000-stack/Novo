import {test} from 'node:test'
import assert from 'node:assert/strict'
import {installFakeDom} from './fakedom.mjs'
import {internals,emit} from './tauri.mjs'
installFakeDom()
const {State}=await import('../src/core/state.ts')
const {buildFocus}=await import('../src/views/focus.ts')
const flush=()=>new Promise(r=>setImmediate(r))

test('brief view requires explicit opt-in, quiet cue and safe reset on pause/account change',async()=>{
  const original=internals.invoke
  let read=0,write=0,owner='me'
  const date=new Date(),day=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
  internals.invoke=async(cmd,args)=>{
    if(cmd==='novo_account_status')return {state:'connected',revocationPending:false,authorization:{user:{id:owner},capabilities:{taskRead:true,taskWrite:true}}}
    if(cmd==='novo_life_brief'){read++;return {version:1,owner,observedAt:new Date().toISOString(),proactive:true,partial:false,
      tasks:[{id:'task',title:'Tarea privada',priority:'high',status:'todo',dueDate:day,scheduledStart:null,scheduledEnd:null,estimatedMinutes:null}],
      school:[],calendar:[],goals:[],recommendations:[]}}
    if(cmd==='novo_agenda')return {owner,tasks:[],activity:[],limited:false,truncated:false}
    if(cmd==='novo_agenda_change'||cmd==='novo_chat_start')write++
    return original(cmd,args)
  }
  State.mode='expanded';State.view='focus';State.paused=false;State.focusPhase='idle';State.voiceSession=false
  const desk=buildFocus({setView(v){State.view=v;State.notify()},collapse(){},openSettingsWindow(){}})
  try{
    desk.focus.sync();await flush()
    assert.equal(read,0)
    const click=name=>[...desk.focus.el.walk()].find(e=>e.getAttribute('aria-label')===name)?.fire('click')
    click('Resumen');await flush();await flush()
    assert.match(desk.focus.el.textContent,/Tarea privada/)
    assert.equal(State.lifeReminder,'')
    click('Activar recordatorios')
    assert.match(State.lifeReminder,/pendiente/)
    assert.doesNotMatch(State.lifeReminder,/Tarea privada/)
    State.voiceSession=true;State.notify();assert.equal(State.lifeReminder,'')
    State.voiceSession=false;State.paused=true;State.notify()
    assert.doesNotMatch(desk.focus.el.textContent,/Tarea privada/)
    assert.equal(State.lifeReminder,'')
    State.paused=false;owner='another';emit('novo-account-changed',{});await flush()
    assert.equal(State.lifeReminder,'')
    assert.equal(write,0)
  }finally{desk.focus.dispose();internals.invoke=original;State.paused=false;State.voiceSession=false}
})
