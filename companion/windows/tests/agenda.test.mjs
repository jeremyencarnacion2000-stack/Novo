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
