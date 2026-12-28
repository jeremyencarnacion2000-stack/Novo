jest.mock('@/lib/prisma',()=>({prisma:{$transaction:jest.fn(),task:{findMany:jest.fn()}}}))
jest.mock('@/lib/twin-signal',()=>({emitTwinSignal:jest.fn()}))
jest.mock('@/lib/task-checklist-sync',()=>({syncTaskChecklist:jest.fn(async()=>{})}))
jest.mock('@/lib/mcp/planning-executor',()=>({advanceRecurringTask:jest.fn()}))
jest.mock('@/lib/mcp/auth',()=>({validateMcpBearerToken:jest.fn()}))

import {prisma} from '@/lib/prisma'
import {emitTwinSignal} from '@/lib/twin-signal'
import {advanceRecurringTask} from '@/lib/mcp/planning-executor'
import {agendaSchema,changeAgenda,listAgenda} from '../agenda'

const actor={userId:'owner',clientId:'client',grantId:'grant',scopes:new Set(['tasks:write','tasks:read']),expiresAt:2_000_000_000}
const device='cd78b30e-93ca-4bd0-893a-a3f709b2f105'
const input={requestId:'c8edb8e3-96ec-43df-8ae6-ec2993edc3f8',owner:'owner',action:'create' as const,title:'Personal',dueDate:'2026-12-28'}
const complete={owner:input.owner,requestId:input.requestId,action:'complete' as const,taskId:'mine',version:1,updatedAt:'2026-12-28T00:00:00.000Z'}
const tx={$executeRaw:jest.fn(),companionDevice:{findFirst:jest.fn()},mcpAuditLog:{create:jest.fn()},
  mutationRequest:{create:jest.fn(),findUnique:jest.fn()},task:{create:jest.fn(),updateMany:jest.fn(),findFirstOrThrow:jest.fn()}}

beforeEach(()=>{
  jest.clearAllMocks()
  ;(prisma.$transaction as jest.Mock).mockImplementation(callback=>callback(tx))
  tx.companionDevice.findFirst.mockResolvedValue({id:'active'})
  tx.mutationRequest.findUnique.mockResolvedValue(null)
  tx.task.create.mockResolvedValue({id:'mine'})
})

test('only reads open tasks and recent activity for the owner, with bounded results',async()=>{
  ;(prisma.task.findMany as jest.Mock).mockResolvedValueOnce(Array(251).fill({title:'Example'})).mockResolvedValueOnce([])
  const result=await listAgenda(actor)
  expect(result.tasks).toHaveLength(250)
  expect(result.truncated).toBe(true)
  for(const [query] of (prisma.task.findMany as jest.Mock).mock.calls){
    expect(query.where).toMatchObject({userId:'owner',archivedAt:null})
    expect(query.select).not.toHaveProperty('tags')
    expect(query.take).toBeLessThanOrEqual(1001)
  }
})
test('rejects invalid dates, unknown operations, extra fields and missing grants',async()=>{
  expect(agendaSchema.safeParse(input).success).toBe(true)
  for(const patch of [{dueDate:'2026-02-31'},{title:' '},{action:'delete'},{userId:'other'}])
    expect(agendaSchema.safeParse({...input,...patch}).success).toBe(false)
  await expect(changeAgenda({...actor,scopes:new Set(['tasks:read'])},device,input)).rejects.toMatchObject({status:403})
  await expect(changeAgenda(actor,device,{...input,owner:'other'})).rejects.toMatchObject({status:403})
  expect(prisma.$transaction).not.toHaveBeenCalled()
})
test('rechecks the bound device inside the transaction',async()=>{
  tx.companionDevice.findFirst.mockResolvedValue(null)
  await expect(changeAgenda(actor,device,input)).rejects.toMatchObject({status:403})
  expect(tx.task.create).not.toHaveBeenCalled()
})
test('retry returns the same task without another write, audit or signal',async()=>{
  expect(await changeAgenda(actor,device,input)).toEqual({id:'mine'})
  tx.mutationRequest.findUnique.mockResolvedValue(tx.mutationRequest.create.mock.calls[0][0].data)
  expect(await changeAgenda(actor,device,input)).toEqual({id:'mine'})
  await expect(changeAgenda(actor,device,{...input,title:'Changed'})).rejects.toMatchObject({status:409})
  expect(tx.task.create).toHaveBeenCalledTimes(1)
  expect(emitTwinSignal).toHaveBeenCalledTimes(1)
  expect(tx.mcpAuditLog.create).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(tx.mcpAuditLog.create.mock.calls)).not.toContain('Personal')
})
test('rejects stale completion and carries forward recurrence only on success',async()=>{
  tx.task.updateMany.mockResolvedValueOnce({count:0}).mockResolvedValueOnce({count:1})
  tx.task.findFirstOrThrow.mockResolvedValue({id:'mine',status:'done'})
  await expect(changeAgenda(actor,device,complete)).rejects.toMatchObject({status:409})
  expect(advanceRecurringTask).not.toHaveBeenCalled()
  await changeAgenda(actor,device,complete)
  expect(tx.task.updateMany.mock.calls[0][0].where).toMatchObject({id:'mine',userId:'owner',version:1,updatedAt:new Date(complete.updatedAt)})
  expect(advanceRecurringTask).toHaveBeenCalledTimes(1)
  expect(emitTwinSignal).toHaveBeenCalledWith({signal:'task_completed',userId:'owner'})
})
