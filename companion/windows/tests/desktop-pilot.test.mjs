import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Dialogue} from '../src/core/dialogue.ts'
import {executeDesktopPlan,executeDesktopCommand,resolveControl} from '../src/core/desktop-command.ts'
import {installFakeDom} from './fakedom.mjs'
import {internals} from './tauri.mjs'

const app={id:'editor',name:'Editor',available:true,canOpen:true,canRead:true,canControl:true}
const win={appId:'editor',id:'window-token',title:'Editor'}
const tab={id:'tab',role:'tab',selected:false,label:'Vista',enabled:true}
const search={id:'search',label:'Buscar',role:'button',enabled:true,canInvoke:true}
const make=events=>({
  desktopAppCatalog:async()=>[app],
  desktopAppOpen:async()=>{events.push('open');return {kind:'opened'}},
  desktopAppWindows:async()=>[win],
  desktopElements:async()=>{events.push('observe');return {controls:[tab,search],truncated:false}},
  desktopElementAction:async(id,action)=>events.push([id,action]),
  desktopClickCapture:async(...args)=>events.push(args),
  desktopCapture:async()=>({id:'grant',width:241,height:151,canClick:true,dataUrl:'data:image/png;base64,YWJj'}),
  desktopCaptureDiscard:async()=>events.push('discard')
})
test('voice binds controls and scrolling to a verified app with a short-lived context',()=>{
  const d=new Dialogue()
  const s=d.interpret('Abre Editor, maximízalo y señala el botón Buscar').sequence
  assert.deepEqual(s.map(x=>x.action),['open','maximize','inspect'])
  assert.deepEqual(s[2].target,{kind:'point',label:'Buscar'})
  assert.equal(resolveControl({controls:[search,search],truncated:false},s[2].target),null)
  assert.equal(resolveControl({controls:[search],truncated:true},s[2].target),null)
  d.remember({kind:'app',id:'editor'},5000)
  assert.equal(d.interpret('Ahora baja',5500).command.scroll,'scroll-down')
  assert.equal(d.interpret('Señálame Buscar',5600).command.appId,'editor')
  assert.equal(d.interpret('Ahora baja',99000).command,undefined)
  assert.ok(d.interpret('Abre Editor y luego apaga el wifi').clarify)
  assert.equal(d.interpret('Si te digo pulsa Buscar en Editor').command,undefined)
  assert.equal(d.interpret('Escribe en Nombre de Editor el texto Ana y abre Chrome').command.target.value,'Ana y abre Chrome')
})
test('the next control always comes from a new observation after verified selection',async()=>{
  const seq=new Dialogue().interpret('Abre Editor, selecciona Vista y luego pulsa Buscar').sequence
  const events=[],api=make(events)
  const run=()=>executeDesktopPlan(api,seq,()=>true,()=>crypto.randomUUID(),()=>({readAccess:true}),()=>{})
  const r=await run()
  assert.deepEqual(events,['open','observe',['tab','select'],'observe'])
  assert.equal(r.elements.controls[1],search)
  events.length=0
  api.desktopElementAction=async()=>{throw Error('stale')}
  assert.match((await run()).response,/No se confirmó/)
  assert.deepEqual(events,['open','observe'])
  events.length=0
  api.desktopElements=async()=>({controls:[tab,tab]})
  assert.match((await run()).response,/Detuve/)
  assert.deepEqual(events,['open'])
  events.length=0
  api.desktopAppCatalog=async()=>[{...app,canRead:false}]
  await run()
  assert.deepEqual(events,[])
})
test('scroll targets a single ephemeral snapshot, with no transmission or stale action',async()=>{
  const cmd=new Dialogue().interpret('Baja una página en Editor').command
  const events=[],api=make(events)
  let current=true
  const run=()=>executeDesktopCommand(api,cmd,()=>current,'ticket',{readAccess:true})
  assert.ok((await run()).confirmed)
  assert.deepEqual(events,[['grant','ticket',120,75,'scroll-down'],'discard'])
  events.length=0
  const capture=api.desktopCapture
  api.desktopCapture=async()=>{current=false;return capture()}
  assert.ok(!(await run()).confirmed)
  assert.deepEqual(events,['discard'])
})
installFakeDom()
const {buildPrompt}=await import('../src/views/chat.ts')
const {State,DEFAULT_SETTINGS}=await import('../src/core/state.ts')
const flush=()=>new Promise(r=>setTimeout(r,10))
test('real chat guides with no click, retains the app and never retries a local plan in the cloud',async()=>{
  const original=internals.invoke,calls=[]
  State.settings={...DEFAULT_SETTINGS};State.mode='expanded';State.view='prompt'
  internals.invoke=async(cmd,args)=>{
    calls.push([cmd,args])
    if(cmd==='novo_account_status')return {state:'connected',authorization:{user:{id:'local'},capabilities:{aiChat:true,desktopControl:true,desktopRead:true}}}
    if(cmd==='novo_chat_models'||cmd==='novo_conversations')return []
    if(cmd==='desktop_app_catalog')return [app]
    if(cmd==='desktop_app_windows')return [win]
    if(cmd==='desktop_app_open')return {kind:'opened'}
    if(cmd==='desktop_elements')return {controls:[search],truncated:false}
    if(cmd==='desktop_element_action')return
    if(cmd==='desktop_plan')throw Error('no service')
    return original(cmd,args)
  }
  const v=buildPrompt(()=>{})
  const send=async s=>{
    const input=v.el.querySelector('.chat-input')
    input.value=s;input.fire('input');v.el.querySelector('.send-btn').fire('click');await flush()
  }
  const sent=name=>calls.filter(([cmd])=>cmd===name).map(([,arg])=>arg)
  try{
    await flush()
    await send('Abre Editor y señala Buscar')
    assert.deepEqual(sent('desktop_element_action').map(a=>a.action),['point'])
    await send('Ahora pulsa Buscar')
    assert.deepEqual(sent('desktop_element_action').map(a=>a.action),['point','invoke'])
    await send('Organiza mi escritorio para estudiar')
    v.el.querySelector('.novo-ultron').fire('click');await flush()
    assert.deepEqual(sent('desktop_plan').map(a=>a.planner),['openultron'])
    v.el.querySelector('.novo-jarvis').fire('click');await flush()
    assert.deepEqual(sent('desktop_plan').map(a=>a.planner),['openultron','openjarvis'])
    assert.equal(sent('novo_chat_start').length,0)
    assert.equal(sent('desktop_app_open').length,1)
  }finally{v.dispose();internals.invoke=original}
})
