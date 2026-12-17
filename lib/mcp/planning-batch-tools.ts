import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { prisma } from '@/lib/prisma'
import { scopedToolRegistrar, scopeChallenge } from './tool-authorization'
import { planningOperations, requiredScopesForOperation, scopeForOperation, type PlanningOperation } from './planning-contracts'
import { localPlanningOperations, validatePlanningBatch } from './planning-batch-contract'
import { batchRequiredScopes, preparePlanningBatch, planningBatchPresentation, isPlanningBatch, readPlanningBatch } from './planning-batch'
import { lockPlanningUser, planningFingerprint, type ProposalActor } from './planning-proposals'
import { PlanningError } from './planning-executor'

const reply = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })
const error = (code: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: code }] })
const item = z.object({ operation: z.enum(localPlanningOperations as [PlanningOperation, ...PlanningOperation[]]),
  payload: z.record(z.unknown()), dependsOn: z.array(z.number().int().min(0).max(49)).max(49).optional(),
  bindings: z.array(z.object({ field: z.enum(['goalId', 'projectId']), from: z.number().int().min(0).max(49) }).strict()).max(2).optional() }).strict()
const batch = z.array(item).min(1).max(50)
const safeError = (e: unknown) => e instanceof PlanningError ? e.code : 'action_unavailable'

export function registerPlanningBatchTools(server: McpServer, actor: ProposalActor, scopes: string[]) {
  const register = scopedToolRegistrar(server, scopes)
  const required = (row: { operation: string; payload: unknown }) => isPlanningBatch(row.operation)
    ? batchRequiredScopes(readPlanningBatch(row.payload).items)
    : requiredScopesForOperation(row.operation as PlanningOperation)
  const deny = (needed: string[]) => needed.some(s => !scopes.includes(s)) ? scopeChallenge(needed) : null
  const visible = (row: { operation: string; payload: unknown }) => {
    if (!isPlanningBatch(row.operation) && !Object.prototype.hasOwnProperty.call(planningOperations, row.operation)) return false
    try { return required(row).every(s => scopes.includes(s)) } catch { return false }
  }
  const summary = (row: { id: string; operation: string; status: string; expiresAt: Date; result: unknown; payload: unknown; createdAt: Date }) => ({
    ...planningBatchPresentation(row), operation: row.operation, createdAt: row.createdAt,
  })
  register('preview_planning_batch', {
    description: 'Valida formato, permisos y orden de un lote local sin guardar ni ejecutar. No valida conflictos actuales de recursos.',
    inputSchema: { items: batch }, annotations: { readOnlyHint: true, idempotentHint: true },
  }, async ({ items }): Promise<CallToolResult> => {
    try {
      const plan = validatePlanningBatch(items)
      const denied = deny(batchRequiredScopes(plan.items))
      return denied ?? reply({ valid: true, mode: 'validation_only', order: plan.order, requiredScopes: batchRequiredScopes(plan.items),
        limitations: ['No comprueba propiedad, conflictos actuales ni disponibilidad de recursos.'] })
    } catch { return error('invalid_batch') }
  })
  register('propose_planning_batch', {
    description: 'Prepara una revisión conjunta de operaciones locales. El usuario selecciona y aprueba en Novo. No ejecuta cambios.',
    inputSchema: { items: batch, idempotencyKey: z.string().uuid() }, annotations: { readOnlyHint: false, idempotentHint: true },
  }, async ({ items, idempotencyKey }): Promise<CallToolResult> => {
    try {
      const plan = validatePlanningBatch(items)
      const denied = deny(batchRequiredScopes(plan.items))
      if (denied) return denied
      const row = await preparePlanningBatch(actor, plan.items, idempotencyKey)
      return reply(planningBatchPresentation(row))
    } catch (e) { return error(safeError(e)) }
  })
  register('list_planning_actions', {
    description: 'Lista propuestas propias de este cliente con su estado registrado. No ejecuta cambios.',
    inputSchema: { limit: z.number().int().min(1).max(50).default(30), cursor: z.string().max(128).optional() },
    annotations: { readOnlyHint: true },
  }, async ({ limit, cursor }): Promise<CallToolResult> => {
    const rows = await prisma.mcpActionProposal.findMany({ where: { userId: actor.userId, clientId: actor.clientId, origin: 'mcp' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) })
    const page = rows.slice(0, limit)
    return reply({ actions: page.filter(visible).map(summary), nextCursor: rows.length > limit ? page.at(-1)?.id : null })
  })
  register('get_planning_actions_status', {
    description: 'Consulta en una llamada el estado real de hasta 50 propuestas propias.',
    inputSchema: { ids: z.array(z.string().min(1).max(128)).min(1).max(50) }, annotations: { readOnlyHint: true },
  }, async ({ ids }): Promise<CallToolResult> => {
    const rows = await prisma.mcpActionProposal.findMany({ where: { id: { in: ids }, userId: actor.userId, clientId: actor.clientId, origin: 'mcp' } })
    const map = new Map(rows.filter(visible).map(r => [r.id, r]))
    return reply({ actions: ids.map(id => map.has(id) ? summary(map.get(id)!) : { proposalId: id, status: 'not_found_or_unavailable' }) })
  })
  register('cancel_planning_action', {
    description: 'Cancela una propuesta pendiente de este cliente. Nunca revierte recursos ya aplicados.',
    inputSchema: { id: z.string().min(1).max(128) }, annotations: { readOnlyHint: false, idempotentHint: true },
  }, async ({ id }): Promise<CallToolResult> => {
    try {
      const row = await prisma.$transaction(async tx => {
        await lockPlanningUser(tx, actor.userId)
        const p = await tx.mcpActionProposal.findFirst({ where: { id, userId: actor.userId, clientId: actor.clientId, origin: 'mcp' } })
        if (!p || !visible(p)) throw new PlanningError('proposal_not_found')
        if (p.status === 'rejected') return p
        if (p.status !== 'pending') throw new PlanningError('invalid_proposal_state')
        return tx.mcpActionProposal.update({ where: { id }, data: { status: 'rejected', decidedAt: new Date() } })
      })
      return reply(summary(row))
    } catch (e) { return error(safeError(e)) }
  })
  register('retry_planning_action', {
    description: 'Prepara una nueva revisión de una propuesta caducada o fallida. Requiere nueva aprobación; jamás ejecuta.',
    inputSchema: { id: z.string().min(1).max(128), idempotencyKey: z.string().uuid() },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, async ({ id, idempotencyKey }): Promise<CallToolResult> => {
    try {
      const row = await prisma.$transaction(async tx => {
        await lockPlanningUser(tx, actor.userId)
        const old = await tx.mcpActionProposal.findFirst({ where: { id, userId: actor.userId, clientId: actor.clientId, origin: 'mcp' } })
        if (!old || !visible(old) || isPlanningBatch(old.operation)) throw new PlanningError('proposal_not_found')
        const op = old.operation as PlanningOperation
        const payload = planningOperations[op].parse(old.payload)
        const fingerprint = planningFingerprint(old.operation, payload)
        if (fingerprint !== old.fingerprint) throw new PlanningError('invalid_proposal')
        const existing = await tx.mcpActionProposal.findUnique({ where: { userId_clientId_idempotencyKey: {
          userId: actor.userId, clientId: actor.clientId, idempotencyKey } } })
        if (existing) {
          if (existing.fingerprint !== fingerprint || existing.operation !== old.operation) throw new PlanningError('idempotency_key_reused')
          return existing
        }
        if (!(old.status === 'failed' || old.status === 'expired' || (old.status === 'pending' && old.expiresAt <= new Date())))
          throw new PlanningError('invalid_proposal_state')
        const applied = await tx.mcpActionProposal.findFirst({ where: { userId: actor.userId, fingerprint, status: 'applied' }, select: { id: true } })
        if (applied) throw new PlanningError('already_applied')
        const fresh = await tx.mcpActionProposal.create({ data: { ...actor, origin: 'mcp', operation: op, payload: payload as never,
          requiredScope: scopeForOperation(op), fingerprint, idempotencyKey, expiresAt: new Date(Date.now() + 1800000) } })
        await tx.mcpActionProposal.update({ where: { id }, data: { status: 'superseded', decidedAt: new Date(), result: { replacementId: fresh.id } } })
        return fresh
      })
      return reply(summary(row))
    } catch (e) { return error(safeError(e)) }
  })
}
