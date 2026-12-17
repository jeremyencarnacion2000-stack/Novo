import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { lockPlanningUser } from './planning-proposals'

const safe = new Set(['permission_revoked', 'resource_not_found', 'resource_changed', 'reference_not_found',
  'invalid_task_window', 'invalid_calendar_window', 'invalid_dependency', 'dependency_cycle', 'invalid_proposal',
  'invalid_proposal_state', 'incomplete_review', 'action_unavailable', 'reversal_unavailable'])

export async function recordPlanningFailure(userId: string, id: string, code: string) {
  if (!safe.has(code)) return
  await prisma.$transaction(async tx => {
    await lockPlanningUser(tx, userId)
    const row = await tx.mcpActionProposal.findFirst({ where: { id, userId, operation: { not: 'planning_batch' }, status: { in: ['pending', 'failed'] } } })
    if (!row || row.expiresAt <= new Date()) return
    await tx.mcpActionProposal.update({ where: { id }, data: { status: 'failed', decidedAt: new Date(), result: { code } } })
    await tx.mcpAuditLog.create({ data: { userId, clientId: row.clientId, tokenId: row.tokenId,
      tool: row.operation, action: 'approve', resourceType: 'planning', requestId: randomUUID(), resourceId: id,
      resultStatus: 'failed', safeErrorCode: code, completedAt: new Date() } })
  })
}
