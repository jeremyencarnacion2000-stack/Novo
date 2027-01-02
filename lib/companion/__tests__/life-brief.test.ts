jest.mock('@/lib/prisma',()=>({prisma:{
  task:{findMany:jest.fn()},checklistItem:{findMany:jest.fn()},calendarEvent:{findMany:jest.fn()},
  grade:{findMany:jest.fn()},goal:{findMany:jest.fn()},recommendedAction:{findMany:jest.fn()},userSettings:{findUnique:jest.fn()},
  cognitiveProfile:{findUnique:jest.fn()},
}}))
jest.mock('@/lib/mcp/auth',()=>({validateMcpBearerToken:jest.fn()}))
import {prisma} from '@/lib/prisma'
import {loadLifeBrief} from '../life-brief'
const db=prisma as unknown as Record<string,Record<string,jest.Mock>>
const now=new Date('2027-01-02T14:00:00Z')
const actor={userId:'owner',clientId:'client',grantId:'grant',scopes:new Set(['tasks:read']),expiresAt:2_000_000_000}
beforeEach(()=>{
  jest.resetAllMocks()
  for(const [key,operation] of Object.entries(db))for(const [name,fn] of Object.entries(operation))
    fn.mockResolvedValue(name==='findMany'?[]:null)
})
test('reads only owner-scoped tasks and school checklist; no extra context without separate grants',async()=>{
  const result=await loadLifeBrief(actor,now)
  expect(result).toMatchObject({owner:'owner',calendar:null,goals:null,recommendations:null,tasks:[],school:[]})
  expect(db.task.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{userId:'owner',archivedAt:null,status:{in:['todo','in-progress']}},take:61}))
  expect(db.checklistItem.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{userId:'owner',source:'school',completed:false,taskId:null},take:61}))
  for(const model of ['calendarEvent','grade','goal','recommendedAction','cognitiveProfile'])expect(Object.values(db[model])[0]).not.toHaveBeenCalled()
  await expect(loadLifeBrief({...actor,scopes:new Set()},now)).rejects.toMatchObject({status:403})
})
test('bounded local calendar expands recurrence and excludes stale end; scope-gated goals and recommendations',async()=>{
  db.calendarEvent.findMany.mockResolvedValue([
    {id:'daily',title:'Clase',start:new Date('2026-12-30T15:00:00Z'),end:new Date('2026-12-30T16:00:00Z'),allDay:false,
      recurrence:{frequency:'daily',timezone:'America/Santo_Domingo'}},
    {id:'cancelled-outside',title:'Old',start:new Date('2026-12-25T12:00:00Z'),end:new Date('2026-12-25T13:00:00Z'),allDay:false,recurrence:null},
  ])
  db.grade.findMany.mockResolvedValue([{id:'exam',name:'Parcial',date:new Date('2027-01-02T12:00:00Z'),course:{code:'BIO-0170',name:'Biología'}}])
  db.goal.findMany.mockResolvedValue([{id:'goal1',title:'Estudios',priority:'high',deadline:'2027-03-01',progress:20}])
  db.recommendedAction.findMany.mockResolvedValue([{id:'rec',taskId:null,title:'Repasar',nextStep:'Leer notas',updatedAt:now}])
  const result=await loadLifeBrief({...actor,scopes:new Set(['tasks:read','calendar:read','goals:read','recommendations:read'])},now)
  expect(result.calendar?.filter(e=>e.source==='calendar').map(e=>e.start)).toEqual(['2027-01-01T15:00:00.000Z','2027-01-02T15:00:00.000Z','2027-01-03T15:00:00.000Z'])
  expect(result.calendar?.find(e=>e.source==='school')).toMatchObject({title:'BIO-0170: Parcial',allDay:true,start:'2027-01-02T00:00:00.000Z'})
  expect(db.grade.findMany.mock.calls[0][0].where).toMatchObject({userId:'owner',course:{userId:'owner'}})
  expect(db.grade.findMany.mock.calls[0][0].select).not.toHaveProperty('score')
  expect(result.goals?.[0].title).toBe('Estudios')
  expect(result.recommendations?.[0].nextStep).toBe('Leer notas')
  for(const name of ['calendarEvent','goal','recommendedAction']){
    const [query]=db[name].findMany.mock.calls[0]
    expect(query.where.userId).toBe('owner')
    expect(query.select).not.toHaveProperty('description')
    expect(query.select).not.toHaveProperty('facts')
  }
  expect(db.calendarEvent.findMany.mock.calls[0][0].where.cancelledAt).toBeNull()
})
test('truncation and notification policy are explicit; no private profile properties selected',async()=>{
  db.task.findMany.mockResolvedValue(Array.from({length:61},(_,i)=>({id:String(i),title:'x'.repeat(300),priority:'high',status:'todo',dueDate:null,scheduledStart:null,scheduledEnd:null,estimatedMinutes:null})))
  db.cognitiveProfile.findUnique.mockResolvedValue({proactiveEnabled:true,notificationPreference:'none',interruptionTolerance:'medium'})
  const data=await loadLifeBrief({...actor,scopes:new Set(['tasks:read','twin:read'])},now)
  expect(data.tasks).toHaveLength(60)
  expect(data.tasks[0].title).toHaveLength(180)
  expect(data.partial).toBe(true)
  expect(data.proactive).toBe(false)
  expect(db.cognitiveProfile.findUnique.mock.calls[0][0].select).not.toHaveProperty('constraints')
})
