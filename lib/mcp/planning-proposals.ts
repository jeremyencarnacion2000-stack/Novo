import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getIssuer, getMcpResourceUri } from './resource'
import { localPlanningOperations } from './planning-batch-contract'
import { planningOperations, scopeForOperation, requiredScopesForOperation, type PlanningOperation } from './planning-contracts'
import { executePlanningOperation, PlanningError, revertPlanningOperation, verifyPlanningPersistence, type PlanningUndo } from './planning-executor'
import { syncApprovedCalendarEvent } from './google-planning-sync'
import { syncPlugin, syncAllPlugins } from '@/lib/plugins/plugin-orchestrator'
import { after } from 'next/server'
import { syncTaskChecklist } from '@/lib/task-checklist-sync'
import { emitTwinSignal } from '@/lib/twin-signal'

export type ProposalActor = { userId: string; clientId: string; tokenId?: string; grantId?: string | null; accessTokenHash?: string | null }
type Tx = Prisma.TransactionClient
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') return '{' + Object.entries(value).filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}'
  return JSON.stringify(value)
}
export const planningFingerprint = (operation: string, payload: unknown) =>
  createHash('sha256').update(canonical({ operation, payload })).digest('hex')

export async function lockPlanningUser(tx: Tx, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'novo:mcp:planning:' + userId}))`
}
export async function preparePlanningProposal(actor: ProposalActor, operation: PlanningOperation, raw: unknown, idempotencyKey: string,
  origin: 'mcp' | 'web' = 'mcp') {
  const payload = planningOperations[operation].parse(raw)
  const requiredScope = scopeForOperation(operation)
  const hash = planningFingerprint(operation, payload)
  return prisma.$transaction(async (tx) => {
    await lockPlanningUser(tx, actor.userId)
    const existing = await tx.mcpActionProposal.findUnique({ where: {
      userId_clientId_idempotencyKey: { userId: actor.userId, clientId: actor.clientId, idempotencyKey },
    } })
    if (existing) {
      if (existing.fingerprint !== hash || existing.origin !== origin) throw new PlanningError('idempotency_key_reused')
      return existing
    }
    return tx.mcpActionProposal.create({ data: { ...actor, origin, requiredScope, operation, idempotencyKey,
      fingerprint: hash, payload: payload as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 30 * 60_000) } })
  })
}

export function proposalPresentation(row: { id: string; status: string; operation: string; expiresAt: Date; result: unknown }) {
  const status = row.status === 'pending' && row.expiresAt <= new Date() ? 'expired' : row.status
  return { proposalId: row.id, operation: row.operation, status, expiresAt: row.expiresAt,
    reviewUrl: getIssuer() + '/settings/mcp/actions/' + encodeURIComponent(row.id),
    nextAction: status === 'pending' ? 'owner_review_in_novo' : status === 'expired' ? 'prepare_new_review' : null, result: row.result }
}

// A proposal is not a durable grant. Recheck the original credential's
// permissions at approval time, including revocation and expiry.
export async function isPlanningProposalAuthorized(tx: Tx, row: { userId: string; clientId: string; tokenId: string | null; grantId: string | null; accessTokenHash: string | null; origin: string; requiredScope: string; operation: string }) {
  if (!(row.operation in planningOperations)) return false
  if (row.origin === 'web') return row.clientId === 'novo-web' && !row.tokenId && !row.grantId && !row.accessTokenHash && (WEB_PLANNING_OPERATIONS.includes(row.operation) || localPlanningOperations.some(op => op === row.operation))
  const required = requiredScopesForOperation(row.operation as PlanningOperation)
  if (row.tokenId) {
    if (row.clientId !== 'novo-device:' + row.tokenId) return false
    const token = await tx.mcpPersonalAccessToken.findFirst({ where: { id: row.tokenId, userId: row.userId,
      revokedAt: null, expiresAt: { gt: new Date() } }, select: { scopes: true } })
    return required.every((scope) => token?.scopes.includes(scope))
  }
  if (!row.grantId || !row.accessTokenHash) return false
  const tokens = await tx.oAuthModel.findMany({ where: { type: 'AccessToken', grantId: row.grantId, accountId: row.userId,
    expiresAt: { gt: new Date() } }, select: { modelId: true, payload: true }, take: 1000 })
  const token = tokens.find((t) => createHash('sha256').update(t.modelId).digest('hex') === row.accessTokenHash)
  if (!token) return false
  const tokenPayload = token.payload as Record<string, any>
  const audiences = Array.isArray(tokenPayload.aud) ? tokenPayload.aud : [tokenPayload.aud]
  const tokenScopes = new Set<string>((tokenPayload.scope ?? '').split(' '))
  if (tokenPayload.clientId !== row.clientId || !audiences.includes(getMcpResourceUri()) || !required.every((s) => tokenScopes.has(s))) return false
  const grant = await tx.oAuthModel.findFirst({ where: { type: 'Grant', modelId: row.grantId, accountId: row.userId,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } })
  if (!grant) return false
  const payload = grant.payload as Record<string, any>
  if (payload.clientId !== row.clientId) return false
  const granted = new Set<string>([
    ...(payload.openid?.scope ?? '').split(' '),
    ...(payload.resources?.[getMcpResourceUri()] ?? '').split(' '),
  ])
  const rejected = new Set<string>([
    ...(payload.rejected?.openid?.scope ?? '').split(' '),
    ...(payload.rejected?.resources?.[getMcpResourceUri()] ?? '').split(' '),
  ])
  return required.every((scope) => granted.has(scope) && !rejected.has(scope))
}

export const WEB_PLANNING_OPERATIONS: readonly string[] = [
  'execute_day_plan', 'reschedule_tasks', 'update_scheduled_task', 'create_calendar_block', 'update_calendar_block', 'cancel_calendar_block', 'sync_calendar_block',
]

// Only local mirrors are reconciled here. Google writes require their own
// approved sync proposal. These best-effort effects run after commit.
function schedulePlanningEffects(userId: string, entries: PlanningUndo, reverting: boolean) {
  const tasks = entries.filter(e => e.type === 'task')
  if (!tasks.length && !entries.some(e => e.type === 'workout')) return
  const run = async () => {
    await Promise.allSettled(tasks.map(async ({ id }) => {
      const task = await prisma.task.findFirst({ where: { id, userId } })
      if (task) await syncTaskChecklist({ userId, taskId: id, title: task.title, priority: task.priority,
        status: task.status, dueDate: task.archivedAt ? null : task.dueDate })
    }))
  }
  try { after(run) } catch { void run() }
  if (!reverting) {
    for (const entry of entries) {
      const signal = entry.type === 'workout' ? 'routine_completed' : entry.type !== 'task' ? null
        : !entry.before ? 'task_created' : entry.before.status !== 'done' && entry.after.status === 'done' ? 'task_completed' : null
      if (signal) void emitTwinSignal({ userId, signal }).catch(() => undefined)
    }
  }
}

export async function decidePlanningProposal(userId: string, id: string, decision: 'approve' | 'reject' | 'revert') {
  // Network I/O must not hold a database transaction open. Claim the exact
  // revision first, then reconcile using the deterministic provider ID.
  const kind = await prisma.mcpActionProposal.findFirst({ where: { id, userId }, select: { operation: true } })
  if (kind?.operation === 'sync_calendar_block' && decision === 'approve') {
    return syncCalendarProposal(userId, id)
  }
  if (kind?.operation === 'sync_integration' && decision === 'approve') {
    return syncIntegrationProposal(userId, id)
  }
  let effects: PlanningUndo | undefined
  const decided = await prisma.$transaction(async (tx) => {
    await lockPlanningUser(tx, userId)
    const row = await tx.mcpActionProposal.findFirst({ where: { id, userId } })
    if (!row) throw new PlanningError('proposal_not_found')
    if (decision === 'revert' && row.status === 'reverted') return row
    if (decision !== 'revert' && ['applied', 'rejected', 'reverted', 'expired'].includes(row.status)) return row
    if (decision === 'approve' && !['pending', 'failed'].includes(row.status)) throw new PlanningError('invalid_proposal_state')
    if (decision === 'revert' && row.status !== 'applied') throw new PlanningError('invalid_proposal_state')
    if (decision !== 'revert' && row.expiresAt <= new Date()) {
      return tx.mcpActionProposal.update({ where: { id }, data: { status: 'expired', decidedAt: new Date() } })
    }
    if (decision === 'reject') {
      if (!['pending', 'failed'].includes(row.status)) throw new PlanningError('invalid_proposal_state')
      return tx.mcpActionProposal.update({ where: { id }, data: { status: 'rejected', decidedAt: new Date() } })
    }
    if (decision === 'approve' && !(await isPlanningProposalAuthorized(tx, row))) throw new PlanningError('permission_revoked')
    if (!(row.operation in planningOperations)) throw new PlanningError('unknown_operation')
    const operation = row.operation as PlanningOperation
    if (scopeForOperation(operation) !== row.requiredScope || planningFingerprint(operation, row.payload) !== row.fingerprint) {
      throw new PlanningError('invalid_proposal')
    }
    if (decision === 'revert') {
      if (!Array.isArray(row.undo)) throw new PlanningError('reversal_unavailable')
      await revertPlanningOperation(tx, userId, row.undo as unknown as PlanningUndo)
      effects = row.undo as unknown as PlanningUndo
      await tx.mcpAuditLog.create({ data: { userId, clientId: row.clientId, tokenId: row.tokenId, tool: operation,
        action: 'revert', resourceType: 'planning', requestId: id, resultStatus: 'succeeded', completedAt: new Date() } })
      return tx.mcpActionProposal.update({ where: { id }, data: { status: 'reverted', revertedAt: new Date() } })
    }
    const { result, undo } = await executePlanningOperation(tx, userId, operation, row.payload)
    effects = undo
    await tx.mcpAuditLog.create({ data: { userId, clientId: row.clientId, tokenId: row.tokenId, tool: operation,
      action: 'approve', resourceType: 'planning', resourceId: result.resourceId, requestId: id,
      resultStatus: 'pending' } })
    return tx.mcpActionProposal.update({ where: { id }, data: { status: 'applied', decidedAt: new Date(),
      result: { ...result, verification: 'pending' } as Prisma.InputJsonValue, undo: undo as unknown as Prisma.InputJsonValue } })
  })
  if (decision === 'approve' && decided.status === 'applied' && Array.isArray(decided.undo)) {
    const entries = decided.undo as unknown as PlanningUndo
    const result = decided.result as Record<string, unknown> | null
    if (result?.verification === 'pending' || result?.verification === 'unconfirmed') {
      try {
        const verified = await verifyPlanningPersistence(prisma, userId, entries)
        const updated = await prisma.$transaction(async tx => {
          const row = await tx.mcpActionProposal.update({ where: { id }, data: {
            result: { ...result, verification: verified ? 'verified' : 'unconfirmed' } as Prisma.InputJsonValue,
          } })
          await tx.mcpAuditLog.updateMany({ where: { userId, requestId: id, action: 'approve' }, data: {
            resultStatus: verified ? 'succeeded' : 'unconfirmed', completedAt: new Date(),
          } })
          return row
        })
        if (effects) schedulePlanningEffects(userId, effects, false)
        return updated
      } catch {
        // The write committed. Keep the verification pending for a safe read-back retry.
      }
    }
  }
  if (effects) schedulePlanningEffects(userId, effects, decision === 'revert')
  return decided
}

async function syncCalendarProposal(userId: string, id: string) {
  const claim = await prisma.$transaction(async (tx) => {
    await lockPlanningUser(tx, userId)
    const row = await tx.mcpActionProposal.findFirst({ where: { id, userId } })
    if (!row) throw new PlanningError('proposal_not_found')
    if (['applied', 'rejected', 'expired'].includes(row.status)) return { row, dispatch: false as const }
    if (row.status === 'running' && row.decidedAt && Date.now() - +row.decidedAt < 120000) return { row, dispatch: false as const }
    if (!['pending', 'uncertain', 'running'].includes(row.status) || row.expiresAt <= new Date()) throw new PlanningError('proposal_expired')
    if (row.requiredScope !== 'calendar:google:write' || !(await isPlanningProposalAuthorized(tx, row))) throw new PlanningError('permission_revoked')
    if (planningFingerprint('sync_calendar_block', row.payload) !== row.fingerprint) throw new PlanningError('invalid_proposal')
    const payload = planningOperations.sync_calendar_block.parse(row.payload)
    const event = await tx.calendarEvent.findFirst({ where: { id: payload.id, userId, source: 'novo' } })
    if (!event) throw new PlanningError('resource_not_found')
    if (event.description?.startsWith('novo-task:')) throw new PlanningError('derived_resource')
    if (event.updatedAt.toISOString() !== new Date(payload.revision).toISOString()) throw new PlanningError('resource_changed')
    const running = await tx.mcpActionProposal.update({ where: { id }, data: { status: 'running', decidedAt: new Date() } })
    return { row: running, dispatch: true as const, event }
  })
  if (!claim.dispatch) return claim.row
  try {
    const result = await syncApprovedCalendarEvent(userId, claim.event)
    return await prisma.$transaction(async (tx) => {
      await lockPlanningUser(tx, userId)
      const current = await tx.calendarEvent.findFirst({ where: { id: claim.event.id, userId } })
      if (!current) throw new PlanningError('resource_not_found')
      await tx.calendarEvent.update({ where: { id: current.id }, data: { googleEventId: result.googleEventId } })
      await tx.mcpAuditLog.create({ data: { userId, clientId: claim.row.clientId, tokenId: claim.row.tokenId,
        tool: 'sync_calendar_block', action: 'approve', resourceType: 'calendar', resourceId: current.id,
        requestId: id, resultStatus: 'succeeded', completedAt: new Date() } })
      return tx.mcpActionProposal.update({ where: { id }, data: { status: 'applied',
        result: { synced: true, localChangedDuringSync: +current.updatedAt !== +claim.event.updatedAt } } })
    })
  } catch {
    // A provider timeout can occur after a successful write. A retry uses
    // the same Google ID and requires another explicit user decision.
    return prisma.mcpActionProposal.update({ where: { id }, data: { status: 'uncertain',
      result: { code: 'google_sync_unconfirmed' } } })
  }
}

async function syncIntegrationProposal(userId: string, id: string) {
  const claim = await prisma.$transaction(async (tx) => {
    await lockPlanningUser(tx, userId)
    const row = await tx.mcpActionProposal.findFirst({ where: { id, userId } })
    if (!row) throw new PlanningError('proposal_not_found')
    if (row.status !== 'pending') return { row, dispatch: false as const }
    if (row.expiresAt <= new Date()) throw new PlanningError('proposal_expired')
    if (row.requiredScope !== 'integrations:write' || !(await isPlanningProposalAuthorized(tx, row))) throw new PlanningError('permission_revoked')
    if (planningFingerprint('sync_integration', row.payload) !== row.fingerprint) throw new PlanningError('invalid_proposal')
    const { provider } = planningOperations.sync_integration.parse(row.payload)
    const running = await tx.mcpActionProposal.update({ where: { id }, data: { status: 'running', decidedAt: new Date() } })
    return { row: running, dispatch: true as const, provider }
  })
  if (!claim.dispatch) return claim.row
  try {
    const results = claim.provider === 'all' ? (await syncAllPlugins(userId)).results : [await syncPlugin(userId, claim.provider)]
    const statuses = results.map((r) => ({ provider: r.provider, status: r.status, signalsEmitted: r.signalsEmitted }))
    const status = results.some((r) => r.status === 'error') ? 'uncertain' : 'applied'
    await prisma.mcpAuditLog.create({ data: { userId, clientId: claim.row.clientId, tokenId: claim.row.tokenId,
      tool: 'sync_integration', action: 'approve', resourceType: 'integration', requestId: id,
      resultStatus: status === 'applied' ? 'succeeded' : 'failed', completedAt: new Date() } })
    return await prisma.mcpActionProposal.update({ where: { id }, data: { status, result: { providers: statuses } } })
  } catch {
    // A provider may have processed the request. Do not dispatch it again.
    return prisma.mcpActionProposal.update({ where: { id }, data: { status: 'uncertain', result: { code: 'sync_unconfirmed' } } })
  }
}
