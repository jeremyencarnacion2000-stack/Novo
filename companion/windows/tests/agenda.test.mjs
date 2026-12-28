import {test} from 'node:test'
import assert from 'node:assert/strict'
import {byDate,clock,fresh,toggle,timeLeft,restore,streak,day} from '../src/core/agenda.ts'

test('focus clock counts elapsed time through sleep and never marks a task done',()=>{
  let t=toggle(fresh('a',25),1000)
  assert.equal(clock(timeLeft(t,62000)),'23:59')
  t=toggle(t,62000)
  assert.equal(clock(timeLeft(t,3600000)),'23:59')
  t=toggle(restore(JSON.stringify(t),3600000),3600000)
  assert.equal(clock(timeLeft(t,7200000)),'00:00')
  assert.equal(t.id,'a')
  assert.equal(restore('garbage'),null)
  assert.equal(restore(JSON.stringify({...t,total:-1})),null)
})
test('calendar filters keep overdue, floating dates, and the next six local days across year-end',()=>{
  const date=new Date(2026,11,28,20,0)
  const list=[{dueDate:'2027-01-04'},{dueDate:'2027-01-03'},{dueDate:'2026-12-26'},{dueDate:day(date)},{dueDate:null}]
  assert.deepEqual(byDate(list,'today',date),[list[2],list[3]])
  assert.deepEqual(byDate(list,'week',date),[list[2],list[3],list[1]])
  assert.equal(byDate(list,'all',date).length,5)
})
test('activity streak does not end before today is over',()=>{
  assert.deepEqual(streak([1,2,1,0,1,2,0]),{current:2,best:3})
  assert.deepEqual(streak([2,0,0]),{current:0,best:1})
})

import {quickCommand} from '../src/core/quick-command.ts'
test('instant commands accept a complete request, never a fragment, negative or sensitive action',()=>{
  assert.deepEqual(quickCommand('Novo, ¿qué tengo hoy?'),{kind:'brief'})
  assert.deepEqual(quickCommand('Inicia un bloque de foco de veinticinco minutos.'),{kind:'focus',minutes:25})
  assert.deepEqual(quickCommand('Pon un temporizador de 5 minutos'),{kind:'focus',minutes:5})
  assert.deepEqual(quickCommand('Pausa la música, por favor.'),{kind:'media',action:'pause'})
  for(const phrase of ['no pauses la música','di pausa la música','pausa la música y apaga el wifi',
      'pon un temporizador de 0 minutos','inicia foco de 999 minutos','conecta el wifi','borra mi agenda','canción anterior\notra orden'])
    assert.equal(quickCommand(phrase),null)
})
