import {test} from 'node:test'
import assert from 'node:assert/strict'
import {installFakeDom} from './fakedom.mjs'
import './tauri.mjs'
installFakeDom()
const {State}=await import('../src/core/state.ts')
const {buildFocus}=await import('../src/views/focus.ts')
const {Sound}=await import('../src/core/sound.ts')
const {islandSize}=await import('../src/core/layout.ts')

test('starting, folding, pausing, resuming and finishing use one clock',t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now:Date.UTC(2026,10,25,12)})
  const play=t.mock.method(Sound,'play',()=>{})
  State.mode='expanded';State.view='focus'
  const desk=buildFocus({
    setView(v){State.mode='expanded';State.view=v;State.notify();desk[v].sync()},
    collapse(){State.mode='compact';State.notify()}
  })
  const tap=(el,action)=>{
    const button=[...el.walk()].find(e=>e.getAttribute('aria-label')===action)
    assert.ok(button,action)
    button.fire('click')
  }
  try{
    desk.focus.sync()
    tap(desk.focus.el,'Iniciar')
    assert.equal(State.view,'timer')
    assert.ok(islandSize('expanded','timer').w<islandSize('expanded','focus').w)
    const {el,compact}=desk.timer
    const time=()=>compact.querySelector('.nf-mini-time').textContent
    assert.equal(el.querySelector('.nf-digits').textContent,'25:00')
    t.mock.timers.tick(3000)
    tap(el,'Minimizar temporizador')
    assert.equal(State.mode,'compact')
    assert.equal(time(),'24:57')
    tap(compact,'Pausar')
    t.mock.timers.tick(7000)
    assert.equal(State.focusPhase,'paused')
    assert.equal(time(),'24:57')
    tap(compact,'Reanudar')
    t.mock.timers.tick(1497000)
    assert.equal(time(),'00:00')
    assert.equal(State.focusPhase,'done')
    assert.equal(play.mock.callCount(),1)
    tap(compact,'Repetir')
    assert.equal(time(),'25:00')
    State.mode='expanded';desk.timer.sync()
    tap(el,'Restablecer y volver a la agenda')
    assert.equal(State.focusPhase,'idle')
    assert.equal(State.view,'focus')
  }finally{desk.focus.dispose()}
})

test('spoken local date uses the current Windows day even when the clock crosses midnight',async t=>{
  const local=new Date(2026,11,31,23,59,59)
  t.mock.timers.enable({apis:['Date','setInterval'],now:local.getTime()})
  const desk=buildFocus({setView(){},collapse(){}})
  try{
    const read=()=>desk.quick({kind:'date'},'',()=>true)
    assert.match(await read(),/31 de diciembre de 2026/)
    t.mock.timers.tick(2000)
    assert.match(await read(),/1 de enero de 2027/)
    assert.equal(await desk.quick({kind:'date'},'',()=>false),'Acción cancelada.')
  }finally{desk.focus.dispose()}
})
