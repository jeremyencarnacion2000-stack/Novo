import test from 'node:test'
import assert from 'node:assert/strict'
import {LifeBriefStore,BRIEF_OWNER_KEY,BRIEF_REFRESH_MS,BRIEF_MAX_AGE_MS,parseBrief,personalDay,describeBrief,reminderFor} from '../src/core/life-brief.ts'
import {quickCommand} from '../src/core/quick-command.ts'
const base=new Date(2027,0,2,10,0), now=+base
const iso=offset=>new Date(now+offset).toISOString()
const task=(id,title,dueDate,start=null)=>({id,title,dueDate,priority:'high',status:'todo',scheduledStart:start,scheduledEnd:start?iso(60*60_000):null,estimatedMinutes:30})
const fixture=(owner='me')=>({version:1,owner,observedAt:iso(0),proactive:true,partial:false,
  tasks:[task('old','Entrega atrasada','2027-01-01'),task('today','Repasar','2027-01-02',iso(30*60_000)),task('future','Lectura','2027-01-03')],
  school:[{id:'school',title:'Examen',priority:'high',dueDate:'2027-01-02T00:00:00Z'}],
  calendar:[{id:'class',title:'Biología',start:iso(10*60_000),end:iso(60*60_000),allDay:false}],
  goals:[{id:'goal',title:'Universidad',priority:'high',deadline:null,progress:20}],
  recommendations:[{id:'rec',taskId:null,title:'Repasar biología',nextStep:'Leer apuntes',updatedAt:iso(0)}]})
function setup(savedOwner=''){
  let time=now,paused=false,account='me',status='connected',calls=0,fetch;
  const values=new Map(savedOwner?[[BRIEF_OWNER_KEY,savedOwner]]:[])
  const store=new LifeBriefStore({clock:()=>time,paused:()=>paused,status:async()=>({state:status,revocationPending:false,
    authorization:{user:{id:account},capabilities:{taskRead:true}}}),fetch:async()=>{calls++;return fetch?fetch():{...fixture(account),observedAt:new Date(time).toISOString()}},
    storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},changed:()=>{}})
  return {store,values,calls:()=>calls,advance:ms=>time+=ms,pause:()=>paused=true,account:a=>account=a,status:s=>status=s,fetch:f=>fetch=f}
}
test('personal plan includes overdue, current school, future calendar; spoken paths acknowledge missing sections',()=>{
  const b=fixture()
  const today=personalDay(b,base)
  assert.deepEqual(today.tasks.map(t=>t.id),['old','today'])
  assert.equal(today.school[0].id,'school')
  assert.equal(today.calendar[0].id,'class')
  assert.deepEqual(personalDay(b,base,1).tasks.map(t=>t.id),['future'])
  assert.match(describeBrief(b,'next',base),/Biología/)
  assert.match(describeBrief(b,'studies',base),/Examen/)
  assert.match(describeBrief(b,'goals',base),/Universidad/)
  assert.match(describeBrief(b,'recommendation',base),/Leer apuntes/)
  assert.match(describeBrief({...b,calendar:null,partial:true},'brief',base),/No tengo permiso.*limitada/)
})
test('validates account, timestamps, row count, unavailable sections and malformed response',()=>{
  const b=fixture()
  assert.ok(parseBrief(b,'me',now))
  for(const invalid of [{...b,owner:'other'},{...b,observedAt:iso(-BRIEF_MAX_AGE_MS-1)},
    {...b,tasks:Array(61).fill(b.tasks[0])},{...b,calendar:[{...b.calendar[0],end:'bad'}]},{...b,goals:undefined}])
    assert.equal(parseBrief(invalid,'me',now),null)
})
test('reminders are bounded, private and only when allowed',()=>{
  const b=fixture()
  assert.deepEqual(reminderFor(b,now),{key:'event:class:'+iso(10*60_000),label:'Próximo · 10 min'})
  assert.equal(reminderFor({...b,proactive:false},now),null)
  assert.equal(reminderFor(b,now+BRIEF_MAX_AGE_MS+1),null)
  const due=reminderFor({...b,calendar:[]},now)
  assert.equal(due.label,'3 pendientes · Hoy')
  assert.doesNotMatch(due.label,/Entrega|Examen|Repasar/)
})
test('manual summary does not enable polling; explicit opt-in survives restart only for that owner',async()=>{
  const s=setup()
  await s.store.refresh();assert.equal(s.calls(),0)
  await s.store.refresh(true);assert.equal(s.calls(),1)
  assert.equal(s.store.enabled,false)
  s.store.toggle();assert.equal(s.values.get(BRIEF_OWNER_KEY),'me')
  await s.store.refresh();assert.equal(s.calls(),1)
  s.advance(BRIEF_REFRESH_MS);await s.store.refresh();assert.equal(s.calls(),2)
  s.account('another');s.advance(BRIEF_REFRESH_MS);await s.store.refresh()
  assert.equal(s.calls(),2);assert.equal(s.store.brief,null);assert.equal(s.values.has(BRIEF_OWNER_KEY),false)
})
test('pause/account epoch invalidates delayed response, no other account content or offline cache survives',async()=>{
  const s=setup('me')
  let resolve
  s.fetch(()=>new Promise(r=>{resolve=r}))
  const pending=s.store.refresh()
  await new Promise(r=>setImmediate(r))
  s.store.reset(true);resolve(fixture());assert.equal(await pending,null)
  assert.equal(s.store.brief,null)
  s.fetch(()=>fixture());await s.store.refresh(true)
  s.pause();await s.store.refresh();assert.equal(s.store.brief,null)
  assert.equal(s.values.has(BRIEF_OWNER_KEY),false)
})
test('failure and stale snapshots do not disclose stored context',async()=>{
  const s=setup('me');await s.store.refresh()
  s.advance(BRIEF_MAX_AGE_MS+1);assert.equal(s.store.current(),null)
  s.fetch(()=>{throw Error('provider secret')});await s.store.refresh()
  assert.match(s.store.error,/No pude verificar/)
  assert.equal(s.store.brief,null)
})
test('new spoken queries are complete, read-only and do not capture unrelated or negative requests',()=>{
  assert.deepEqual(quickCommand('Novo, ¿qué tengo de la universidad?'),{kind:'studies'})
  assert.deepEqual(quickCommand('¿Cuáles son mis objetivos activos?'),{kind:'goals'})
  assert.deepEqual(quickCommand('Mi recomendación más reciente'),{kind:'recommendation'})
  for(const s of ['borra mis objetivos activos','no me digas mis objetivos activos','mis objetivos activos y abre Chrome'])assert.equal(quickCommand(s),null)
})
test('all-day university evaluations show as dated calendar entries, not exact alarms',()=>{
  const b=fixture()
  b.calendar=[{id:'eval',title:'Parcial',start:'2027-01-02T00:00:00Z',end:'2027-01-03T00:00:00Z',allDay:true,source:'school'}]
  assert.equal(reminderFor(b,now).label,'Evaluación · Hoy')
  assert.match(describeBrief(b,'studies',base),/Evaluaciones en el calendario: Parcial/)
  assert.equal(personalDay(b,base,1).calendar.length,0)
})
