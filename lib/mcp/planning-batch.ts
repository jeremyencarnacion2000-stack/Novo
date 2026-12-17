import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requiredScopesForOperation, scopeForOperation, type PlanningOperation } from './planning-contracts'
import { validatePlanningBatch, localPlanningOperations, type PlanningBatchItem } from './planning-batch-contract'
import { decidePlanningProposal, preparePlanningProposal, planningFingerprint, lockPlanningUser, isPlanningProposalAuthorized, type ProposalActor } from './planning-proposals'
import { PlanningError } from './planning-executor'
import { planningRecoveryConflicts } from './planning-recovery-conflicts'
import { getIssuer } from './resource'

type Tx = Prisma.TransactionClient
type BatchData = { items: PlanningBatchItem[]; sources?: string[] }
type ItemResult = { index: number; status: 'applied' | 'failed' | 'skipped' | 'reverted'; code?: string; proposalId?: string; resourceId?: string }
type BatchResult = { selected: number[]; items: ItemResult[] }
const batchOperation = 'planning_batch'
const batchScope = 'planning:batch'
const allowed = new Set<string>(localPlanningOperations)
const fail = (code: string): never => { throw new PlanningError(code) }

export function batchRequiredScopes(items: PlanningBatchItem[]) {
  return Array.from(new Set(items.flatMap(item => requiredScopesForOperation(item.operation))))
}
function childKey(id: string, index: number) {
  const hex = createHash('sha256').update(id + ':' + index).digest('hex').slice(0, 32).split('')
  hex[12] = '5'; hex[16] = '8'
  const s = hex.join('')
  return s.slice(0, 8) + '-' + s.slice(8, 12) + '-' + s.slice(12, 16) + '-' + s.slice(16, 20) + '-' + s.slice(20)
}
function parseData(raw: unknown): BatchData {
  const data = raw as Partial<BatchData> | null
  if (!data || !Array.isArray(data.items)) return fail('invalid_proposal')
  const { items } = validatePlanningBatch(data.items)
  if (data.sources && (!Array.isArray(data.sources) || data.sources.length !== items.length || data.sources.some(s => typeof s !== 'string'))) return fail('invalid_proposal')
  return { items, ...(data.sources ? { sources: data.sources } : {}) }
}
function present(row: { id: string; status: string; expiresAt: Date; result: unknown }) {
  return { proposalId: row.id, status: row.status === 'pending' && row.expiresAt <= new Date() ? 'expired' : row.status,
    expiresAt: row.expiresAt, nextAction: row.status === 'pending' ? 'owner_review_in_novo' : null, reviewUrl: getIssuer() + '/settings/mcp/actions/' + encodeURIComponent(row.id), result: row.result }
}
export const planningBatchPresentation = present

async function insertBatch(tx: Tx, actor: ProposalActor, data: BatchData, key: string, origin: 'mcp' | 'web') {
  const fingerprint = planningFingerprint(batchOperation, data)
  const existing = await tx.mcpActionProposal.findUnique({ where: {
    userId_clientId_idempotencyKey: { userId: actor.userId, clientId: actor.clientId, idempotencyKey: key },
  } })
  if (existing) {
    if (existing.fingerprint !== fingerprint || existing.origin !== origin || existing.operation !== batchOperation) return fail('idempotency_key_reused')
    return existing
  }
  return tx.mcpActionProposal.create({ data: { ...actor, origin, requiredScope: batchScope, operation: batchOperation,
    idempotencyKey: key, fingerprint, payload: data as unknown as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 30 * 60_000) } })
}

export async function preparePlanningBatch(actor: ProposalActor, raw: unknown, key: string) {
  const { items } = validatePlanningBatch(raw)
  return prisma.$transaction(async tx => {
    await lockPlanningUser(tx, actor.userId)
    return insertBatch(tx, actor, { items }, key, 'mcp')
  })
}

// The signed-in owner explicitly requests a new review of old proposals.
// Nothing is applied here. Superseding prevents the old links from executing too.
export async function recoverPlanningBatch(userId: string, ids: string[], key: string) {
  if (!ids.length || ids.length > 50 || new Set(ids).size !== ids.length) return fail('invalid_selection')
  return prisma.$transaction(async tx => {
    await lockPlanningUser(tx, userId)
    const rows = await tx.mcpActionProposal.findMany({ where: { userId, id: { in: ids }, origin: 'mcp' } })
    if (rows.length !== ids.length) return fail('proposal_not_found')
    const ordered = ids.map(id => rows.find(r => r.id === id)!)
    if (ordered.some(r => !allowed.has(r.operation) || !['pending', 'failed', 'expired'].includes(r.status))) return fail('invalid_proposal_state')
    const applied = await tx.mcpActionProposal.findMany({ where: { userId, status: 'applied', fingerprint: { in: ordered.map(r => r.fingerprint) } }, select: { fingerprint: true } })
    if (applied.length) return fail('already_applied')
    const data = parseData({ items: ordered.map(r => ({ operation: r.operation, payload: r.payload, dependsOn: [] })), sources: ids })
    const batch = await insertBatch(tx, { userId, clientId: 'novo-web' }, data, key, 'web')
    await tx.mcpActionProposal.updateMany({ where: { userId, id: { in: ids }, status: { in: ['pending', 'failed', 'expired'] } },
      data: { status: 'superseded', result: { replacementId: batch.id }, decidedAt: new Date() } })
    return batch
  })
}

const safeCodes = new Set(['permission_revoked', 'resource_not_found', 'resource_changed', 'reference_not_found',
  'invalid_task_window', 'invalid_calendar_window', 'invalid_dependency', 'dependency_cycle', 'invalid_proposal',
  'proposal_expired', 'invalid_proposal_state', 'reversal_unavailable', 'already_applied', 'verification_pending', 'dependency_unavailable'])
function errorCode(e: unknown) { return e instanceof PlanningError && safeCodes.has(e.code) ? e.code : 'action_unavailable' }

export async function decidePlanningBatch(userId: string, id: string, decision: 'approve' | 'reject' | 'revert', selection: number[] = []) {
  const claim = await prisma.$transaction(async tx => {
    await lockPlanningUser(tx, userId)
    const row = await tx.mcpActionProposal.findFirst({ where: { id, userId } })
    if (!row || row.operation !== batchOperation) return fail('proposal_not_found')
    const data = parseData(row.payload)
    if (row.requiredScope !== batchScope || planningFingerprint(batchOperation, data) !== row.fingerprint) return fail('invalid_proposal')
    const prior = row.result as unknown as BatchResult | null
    if (decision === 'reject') {
      if (row.status === 'rejected') return { done: row }
      if (row.status !== 'pending') return fail('invalid_proposal_state')
      return { done: await tx.mcpActionProposal.update({ where: { id }, data: { status: 'rejected', decidedAt: new Date() } }) }
    }
    if (decision === 'approve' && row.status === 'applied') return { done: row }
    if (decision === 'revert' && row.status === 'reverted') return { done: row }
    if (decision === 'approve' && row.expiresAt <= new Date() && row.status === 'pending') {
      return { done: await tx.mcpActionProposal.update({ where: { id }, data: { status: 'expired', decidedAt: new Date() } }) }
    }
    const resuming = ['partial', 'running', 'partial_revert'].includes(row.status)
    if (row.status === 'running' && row.decidedAt && Date.now() - +row.decidedAt < 120000) return { done: row }
    if (decision === 'approve' && !['pending', 'partial', 'running'].includes(row.status)) return fail('invalid_proposal_state')
    if (decision === 'revert' && !['applied', 'partial', 'partial_revert', 'running'].includes(row.status)) return fail('invalid_proposal_state')
    const selected = resuming || decision === 'revert' ? prior?.selected ?? [] : selection
    if (!selected.length || new Set(selected).size !== selected.length || selected.some(i => !Number.isInteger(i) || i < 0 || i >= data.items.length)) return fail('invalid_selection')
    if (decision === 'approve' && row.status === 'pending' && data.sources) {
      const conflicts = await planningRecoveryConflicts(tx, userId, data.items)
      if (selected.some(i => conflicts.has(i))) return fail('possible_duplicate')
      const fingerprints = selected.map(i => planningFingerprint(data.items[i].operation, data.items[i].payload))
      const applied = await tx.mcpActionProposal.findFirst({ where: { userId, status: 'applied', fingerprint: { in: fingerprints } }, select: { id: true } })
      if (applied) return fail('already_applied')
    }
    if (decision === 'approve') {
      const checked = new Set<string>()
      for (const i of selected) {
        const op = data.items[i].operation
        const scopes = requiredScopesForOperation(op).join(' ')
        if (checked.has(scopes)) continue
        if (!(await isPlanningProposalAuthorized(tx, { ...row, operation: op, requiredScope: scopeForOperation(op) }))) return fail('permission_revoked')
        checked.add(scopes)
      }
    }
    const state: BatchResult = { selected, items: prior?.items ?? [] }
    const running = await tx.mcpActionProposal.update({ where: { id }, data: { status: 'running', decidedAt: new Date(), result: state as unknown as Prisma.InputJsonValue } })
    return { row: running, data, state }
  })
  if ('done' in claim) return claim.done!
  const { row, data, state } = claim
  const order = validatePlanningBatch(data.items).order
  const selected = new Set(state.selected)
  const sequence = decision === 'revert' ? [...order].reverse() : order
  const results = new Map(state.items.map(r => [r.index, r]))
  for (const index of sequence) {
    if (!selected.has(index)) continue
    const previous = results.get(index)
    if (decision === 'approve' && previous?.status === 'applied') continue
    if (decision === 'revert' && (!previous?.proposalId || previous.status === 'reverted' || previous.status === 'skipped')) continue
    const item = data.items[index]
    if (decision === 'approve' && item.dependsOn.some(d => !selected.has(d) || results.get(d)?.status !== 'applied')) {
      results.set(index, { index, status: 'skipped', code: 'dependency_unavailable' })
    } else {
      try {
        if (decision === 'revert') {
          await decidePlanningProposal(userId, previous!.proposalId!, 'revert')
          results.set(index, { ...previous!, status: 'reverted' })
        } else {
          // The same child key is reused after interruption or retry.
          const resolved = { ...(item.payload as Record<string, unknown>) }
          for (const binding of item.bindings ?? []) {
            const resourceId = results.get(binding.from)?.resourceId
            if (!resourceId) throw new PlanningError('dependency_unavailable')
            resolved[binding.field] = resourceId
          }
          const child = await preparePlanningProposal({ userId, clientId: row.clientId, tokenId: row.tokenId ?? undefined,
            grantId: row.grantId, accessTokenHash: row.accessTokenHash }, item.operation, resolved, childKey(id, index), row.origin as 'mcp' | 'web')
          const applied = await decidePlanningProposal(userId, child.id, 'approve')
          if (applied.status !== 'applied') throw new PlanningError('invalid_proposal_state')
          const result = applied.result as { resourceId?: string; verification?: string } | null
          if (result?.verification && result.verification !== 'verified') {
            results.set(index, { index, status: 'failed', code: 'verification_pending', proposalId: child.id, resourceId: result.resourceId })
          } else results.set(index, { index, status: 'applied', proposalId: child.id, resourceId: result?.resourceId })
        }
      } catch (e) {
        results.set(index, { ...previous, index, status: 'failed', code: errorCode(e) })
      }
    }
    state.items = [...results.values()]
    // Persist progress and renew the lease after each independent operation.
    await prisma.mcpActionProposal.updateMany({ where: { id, userId, status: 'running' },
      data: { result: state as unknown as Prisma.InputJsonValue, decidedAt: new Date() } })
  }
  const complete = state.selected.every(i => results.get(i)?.status === (decision === 'revert' ? 'reverted' : 'applied') ||
    (decision === 'revert' && !results.get(i)?.proposalId))
  return prisma.mcpActionProposal.update({ where: { id }, data: {
    status: complete ? (decision === 'revert' ? 'reverted' : 'applied') : (decision === 'revert' ? 'partial_revert' : 'partial'),
    ...(complete && decision === 'revert' ? { revertedAt: new Date() } : {}), result: state as unknown as Prisma.InputJsonValue,
  } })
}

export function isPlanningBatch(operation: string) { return operation === batchOperation }
export function readPlanningBatch(raw: unknown) { return parseData(raw) }
