import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { issueMcpPersonalAccessToken } from '@/lib/mcp/personal-access-token'
import { decidePlanningProposal } from '@/lib/mcp/planning-proposals'
import { POST as callMcp } from '@/app/api/mcp/route'

jest.setTimeout(60_000)
const owners: string[] = []
let owner: string, other: string, token: string

async function tool(bearer: string, name: string, args: Record<string, unknown>) {
  const response = await callMcp(new Request('http://localhost/api/mcp', {
    method: 'POST', headers: { authorization: 'Bearer ' + bearer, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }))
  const body = await response.text()
  const data = body.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim() ?? body
  const parsed = JSON.parse(data)
  if (parsed.error) throw new Error('MCP protocol error')
  return parsed.result
}
async function propose(name: string, args: Record<string, unknown>, key = randomUUID()) {
  const result = await tool(token, name, { ...args, idempotencyKey: key })
  expect(result.isError).not.toBe(true)
  return JSON.parse(result.content[0].text) as { proposalId: string }
}

beforeAll(async () => {
  const { assertIsolatedE2EEnvironment } = await import('../scripts/validate-isolated-e2e-environment.mjs')
  assertIsolatedE2EEnvironment({ ...process.env, DATABASE_URL: process.env.DATABASE_URL_PRODUCTION ?? process.env.DATABASE_URL })
  for (const label of ['owner', 'other']) {
    const user = await prisma.user.create({ data: { email: 'novo-mcp-' + label + '-' + randomUUID() + '@test.invalid' } })
    owners.push(user.id)
  }
  ;[owner, other] = owners
  const issued = await issueMcpPersonalAccessToken({ userId: owner, name: 'Synthetic E2E',
    scopes: ['tasks:read', 'tasks:write', 'routines:read', 'routines:write', 'goals:read', 'goals:write',
      'projects:read', 'projects:write', 'calendar:read', 'calendar:write', 'recommendations:read'],
    expiresAt: new Date(Date.now() + 3600000) })
  token = issued.token
})
afterAll(async () => {
  if (owners.length) await prisma.user.deleteMany({ where: { id: { in: owners } } })
  await prisma.$disconnect()
})

it('persists only approved owned routines, links, recurring tasks and reversals', async () => {
  const goal = await propose('create_goal', { title: 'Synthetic BJJ', priority: 'high', progress: 20 })
  const goalResult = await decidePlanningProposal(owner, goal.proposalId, 'approve')
  const goalId = (goalResult.result as { resourceId: string }).resourceId
  const project = await propose('create_project', { title: 'Synthetic training', goalId })
  const projectResult = await decidePlanningProposal(owner, project.proposalId, 'approve')
  const projectId = (projectResult.result as { resourceId: string }).resourceId
  const key = randomUUID()
  const input = { name: 'Jiu-Jitsu', duration: 90, scheduledTime: '18:00', daysOfWeek: ['thursday'], goalId, projectId,
    days: [{ name: 'Técnica', weekday: 'thursday', exercises: [{ name: 'Drill', muscleGroup: 'General', sets: 3, reps: '5' }] }] }
  const p = await propose('create_routine', input, key)
  expect((await propose('create_routine', input, key)).proposalId).toBe(p.proposalId)
  expect(await prisma.routine.count({ where: { userId: owner } })).toBe(0)
  await expect(decidePlanningProposal(other, p.proposalId, 'approve')).rejects.toMatchObject({ code: 'proposal_not_found' })
  const applied = await decidePlanningProposal(owner, p.proposalId, 'approve')
  await decidePlanningProposal(owner, p.proposalId, 'approve')
  const id = (applied.result as { resourceId: string }).resourceId
  const routine = await prisma.routine.findFirstOrThrow({ where: { id, userId: owner }, include: { days: { include: { exercises: true } } } })
  expect(routine.days[0].exercises[0].name).toBe('Drill')
  expect(await prisma.routine.count({ where: { userId: owner } })).toBe(1)
  const task = await propose('create_scheduled_task', { title: 'Synthetic practice', goalId, projectId,
    scheduledStart: '2030-01-03T18:00:00Z', scheduledEnd: '2030-01-03T19:00:00Z',
    recurrence: { frequency: 'weekly', timezone: 'UTC' } })
  const taskResult = await decidePlanningProposal(owner, task.proposalId, 'approve')
  const taskId = (taskResult.result as { resourceId: string }).resourceId
  const complete = await propose('update_scheduled_task', { id: taskId, changes: { status: 'done' } })
  await decidePlanningProposal(owner, complete.proposalId, 'approve')
  expect(await prisma.task.count({ where: { userId: owner } })).toBe(2)
  await decidePlanningProposal(owner, complete.proposalId, 'revert')
  expect(await prisma.task.count({ where: { userId: owner, archivedAt: null } })).toBe(1)
  await decidePlanningProposal(owner, p.proposalId, 'revert')
  expect(await prisma.routine.findFirst({ where: { id, userId: owner } })).toMatchObject({ isActive: false })
})

it('persists and reverses calendar blocks and atomic bulk rescheduling', async () => {
  const start = '2030-02-07T18:00:00Z', end = '2030-02-07T19:00:00Z'
  const block = await propose('create_calendar_block', { title: 'Synthetic block', start, end, timezone: 'UTC',
    recurrence: { frequency: 'weekly', timezone: 'UTC' } })
  const created = await decidePlanningProposal(owner, block.proposalId, 'approve')
  const eventId = (created.result as { resourceId: string }).resourceId
  const cancel = await propose('cancel_calendar_block', { id: eventId })
  await decidePlanningProposal(owner, cancel.proposalId, 'approve')
  expect((await prisma.calendarEvent.findFirstOrThrow({ where: { id: eventId, userId: owner } })).cancelledAt).toBeTruthy()
  await decidePlanningProposal(owner, cancel.proposalId, 'revert')
  expect((await prisma.calendarEvent.findFirstOrThrow({ where: { id: eventId, userId: owner } })).cancelledAt).toBeNull()

  const ids: string[] = []
  for (const title of ['Synthetic A', 'Synthetic B']) {
    const p = await propose('create_scheduled_task', { title, estimatedMinutes: 60 })
    const r = await decidePlanningProposal(owner, p.proposalId, 'approve')
    ids.push((r.result as { resourceId: string }).resourceId)
  }
  const tasks = ids.map(id => ({ id, scheduledStart: start, scheduledEnd: end }))
  const bad = await propose('reschedule_tasks', { tasks: [...tasks, { ...tasks[0], id: 'missing' }] })
  await expect(decidePlanningProposal(owner, bad.proposalId, 'approve')).rejects.toMatchObject({ code: 'resource_not_found' })
  expect(await prisma.task.count({ where: { userId: owner, id: { in: ids }, scheduledStart: null } })).toBe(2)
  const bulk = await propose('reschedule_tasks', { tasks })
  await decidePlanningProposal(owner, bulk.proposalId, 'approve')
  expect(await prisma.task.count({ where: { userId: owner, id: { in: ids }, scheduledStart: new Date(start) } })).toBe(2)
  await decidePlanningProposal(owner, bulk.proposalId, 'revert')
  expect(await prisma.task.count({ where: { userId: owner, id: { in: ids }, scheduledStart: null } })).toBe(2)
})

it('reviews a recovered batch without applying excluded items and verifies committed resources', async () => {
  const a = await propose('create_goal', { title: 'Fixture batch goal' })
  const b = await propose('create_project', { title: 'Fixture batch project' })
  const { recoverPlanningBatch, decidePlanningBatch } = await import('@/lib/mcp/planning-batch')
  const batch = await recoverPlanningBatch(owner, [a.proposalId, b.proposalId], randomUUID())
  expect(await prisma.goal.count({ where: { userId: owner, title: 'Fixture batch goal' } })).toBe(0)
  await expect(decidePlanningProposal(owner, a.proposalId, 'approve')).rejects.toMatchObject({ code: 'invalid_proposal_state' })
  const applied = await decidePlanningBatch(owner, batch.id, 'approve', [0])
  expect(applied.status).toBe('applied')
  expect(await prisma.goal.count({ where: { userId: owner, title: 'Fixture batch goal' } })).toBe(1)
  expect(await prisma.project.count({ where: { userId: owner, title: 'Fixture batch project' } })).toBe(0)
  const result = applied.result as { items: { proposalId?: string }[] }
  const child = await prisma.mcpActionProposal.findFirstOrThrow({ where: { id: result.items[0].proposalId, userId: owner } })
  expect(child.result).toMatchObject({ verification: 'verified' })
  await decidePlanningBatch(owner, batch.id, 'approve', [0])
  expect(await prisma.goal.count({ where: { userId: owner, title: 'Fixture batch goal' } })).toBe(1)
  expect((await decidePlanningBatch(owner, batch.id, 'revert')).status).toBe('reverted')
})

it('validates batch scopes and exposes batched status without executing proposals', async () => {
  const input = { items: [{ operation: 'create_goal', payload: { title: 'Fixture status goal' } }], idempotencyKey: randomUUID() }
  const response = await tool(token, 'propose_planning_batch', input)
  expect(response.isError).not.toBe(true)
  const id = JSON.parse(response.content[0].text).proposalId
  const status = await tool(token, 'get_planning_actions_status', { ids: [id] })
  expect(JSON.parse(status.content[0].text).actions[0].status).toBe('pending')
  expect(await prisma.goal.count({ where: { userId: owner, title: 'Fixture status goal' } })).toBe(0)
  const denied = await tool(token, 'preview_planning_action', { operation: 'create_goal',
    payload: { title: 'Fixture status goal', idempotencyKey: randomUUID() } })
  expect(JSON.parse(denied.content[0].text)).toMatchObject({ valid: true })
})


it('resolves reviewed batch links to the actual created resources', async () => {
  const response = await tool(token, 'propose_planning_batch', {
    idempotencyKey: randomUUID(), items: [
      { operation: 'create_goal', payload: { title: 'Fixture linked goal' } },
      { operation: 'create_project', payload: { title: 'Fixture linked project' }, dependsOn: [0], bindings: [{ field: 'goalId', from: 0 }] },
      { operation: 'create_scheduled_task', payload: { title: 'Fixture linked task' }, dependsOn: [0, 1],
        bindings: [{ field: 'goalId', from: 0 }, { field: 'projectId', from: 1 }] },
    ],
  })
  const id = JSON.parse(response.content[0].text).proposalId
  const { decidePlanningBatch } = await import('@/lib/mcp/planning-batch')
  const applied = await decidePlanningBatch(owner, id, 'approve', [0, 1, 2])
  expect(applied.status).toBe('applied')
  const goal = await prisma.goal.findFirstOrThrow({ where: { userId: owner, title: 'Fixture linked goal' } })
  const project = await prisma.project.findFirstOrThrow({ where: { userId: owner, title: 'Fixture linked project' } })
  const task = await prisma.task.findFirstOrThrow({ where: { userId: owner, title: 'Fixture linked task' } })
  expect(project.goalId).toBe(goal.id)
  expect(task.goalId).toBe(goal.id)
  expect(task.projectId).toBe(project.id)
})
