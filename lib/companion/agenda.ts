import { createHash } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { emitTwinSignal } from '@/lib/twin-signal'
import { advanceRecurringTask } from '@/lib/mcp/planning-executor'
import { syncTaskChecklist } from '@/lib/task-checklist-sync'
import { CompanionError, type CompanionOAuthPrincipal } from './auth'

const identity = { requestId: z.string().uuid(), owner: z.string().min(1).max(128) }
export const agendaSchema = z.discriminatedUnion('action', [
  z.object({ ...identity, action: z.literal('create'), title: z.string().trim().min(1).max(180),
    dueDate: z.string().date() }).strict(),
  z.object({ ...identity, action: z.literal('complete'), taskId: z.string().min(1).max(128),
    version: z.number().int().positive(), updatedAt: z.string().datetime() }).strict(),
])

export async function listAgenda(actor: CompanionOAuthPrincipal) {
  if (!actor.scopes.has('tasks:read')) throw new CompanionError(403, 'permission_required')
  const where = { userId: actor.userId, archivedAt: null }
  const [open, recent] = await Promise.all([
    prisma.task.findMany({
      where: { ...where, status: { in: ['todo', 'in-progress'] } },
      select: { id: true, title: true, priority: true, status: true, scheduledStart: true,
        scheduledEnd: true, dueDate: true, estimatedMinutes: true, version: true, updatedAt: true },
      orderBy: [{ scheduledStart: 'asc' }, { dueDate: 'asc' }, { updatedAt: 'desc' }, { id: 'asc' }], take: 251,
    }),
    prisma.task.findMany({
      where: { ...where, status: 'done', updatedAt: { gte: new Date(Date.now() - 91 * 86400000) } },
      select: { updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 1001,
    }),
  ])
  return { owner: actor.userId, tasks: open.slice(0, 250).map(t => ({ ...t, title: t.title.slice(0, 240) })),
    truncated: open.length > 250, activity: recent.slice(0, 1000).map(t => t.updatedAt), limited: recent.length > 1000 }
}

// Only direct island button presses enter this path. Chat proposals keep their separate approval flow.
export async function changeAgenda(actor: CompanionOAuthPrincipal, deviceId: string, input: z.infer<typeof agendaSchema>) {
  const { userId, clientId, grantId } = actor
  if (input.owner !== userId || !actor.scopes.has('tasks:write') || !actor.scopes.has('tasks:read'))
    throw new CompanionError(403, 'permission_required')
  const idempotencyKey = 'agenda:' + deviceId + ':' + input.requestId
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  const key = { userId, scope: 'companion_agenda', idempotencyKey }
  const result = await prisma.$transaction(async tx => {
    const lock = 'novo:device:' + userId + ':' + deviceId
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`
    const device = await tx.companionDevice.findFirst({ where: { userId, deviceId, clientId, grantId, revokedAt: null }, select: { id: true } })
    if (!device) throw new CompanionError(403, 'device_revoked')
    const previous = await tx.mutationRequest.findUnique({ where: { userId_scope_idempotencyKey: key } })
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new CompanionError(409, 'revision_conflict')
      return { id: previous.resourceId, task: null }
    }
    let task
    if (input.action === 'create') {
      task = await tx.task.create({ data: { userId, title: input.title, dueDate: input.dueDate, priority: 'medium', status: 'todo', tags: '[]' } })
    } else {
      const changed = await tx.task.updateMany({
        where: { userId, id: input.taskId, version: input.version, updatedAt: new Date(input.updatedAt),
          archivedAt: null, status: { in: ['todo', 'in-progress'] } },
        data: { status: 'done', version: { increment: 1 } },
      })
      if (!changed.count) throw new CompanionError(409, 'revision_conflict')
      task = await tx.task.findFirstOrThrow({ where: { id: input.taskId, userId } })
      await advanceRecurringTask(tx, task)
    }
    await tx.mutationRequest.create({ data: { ...key, fingerprint, resourceType: 'task', resourceId: task.id } })
    await tx.mcpAuditLog.create({ data: { userId, clientId, tool: 'companion_agenda', action: input.action,
      resourceType: 'task', resourceId: task.id, resultStatus: 'succeeded', resultSummary: 'Agenda updated',
      idempotencyKey, requestId: input.requestId, completedAt: new Date() } })
    return { id: task.id, task }
  })
  if (result.task) {
    emitTwinSignal({ userId, signal: input.action === 'create' ? 'task_created' : 'task_completed' })
    if (input.action === 'complete') {
      const { title, priority, status, dueDate } = result.task
      await syncTaskChecklist({ userId, taskId: result.id, title, priority, status, dueDate })
        .catch(() => console.warn('[companion] Checklist sync skipped.'))
    }
  }
  return { id: result.id }
}
