import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { getIssuer } from '@/lib/mcp/resource'
import { decidePlanningBatch, readPlanningBatch, isPlanningBatch } from '@/lib/mcp/planning-batch'
import { loadPlanningNames } from '@/lib/mcp/planning-review-data'
import { describePlanningAction } from '@/lib/mcp/planning-presentation'
import { refreshPlanningViews } from '@/lib/mcp/planning-refresh'
import { PlanningError } from '@/lib/mcp/planning-executor'
import { prisma } from '@/lib/prisma'

export const maxDuration = 60

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get('origin') !== new URL(getIssuer()).origin) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { id } = await context.params
  const form = await request.formData()
  const decision = z.enum(['approve', 'reject', 'revert', 'renew']).safeParse(form.get('decision'))
  const selected = z.array(z.string().regex(/^\d{1,2}$/).transform(Number)).max(50).safeParse(form.getAll('selected'))
  if (!decision.success || !selected.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  let code = 'updated'
  try {
    const row = await prisma.mcpActionProposal.findFirst({ where: { id, userId: session.user.id } })
    if (!row || !isPlanningBatch(row.operation)) throw new PlanningError('proposal_not_found')
    if (decision.data === 'renew') {
      if (row.origin !== 'web' || row.status !== 'pending' || row.expiresAt > new Date()) throw new PlanningError('invalid_proposal_state')
      const renewed = await prisma.mcpActionProposal.updateMany({ where: { id, userId: session.user.id, origin: 'web', status: 'pending', expiresAt: { lte: new Date() } },
        data: { expiresAt: new Date(Date.now() + 30 * 60_000) } })
      if (renewed.count !== 1) throw new PlanningError('invalid_proposal_state')
    } else {
    if (decision.data === 'approve' && row.status === 'pending') {
      const { items } = readPlanningBatch(row.payload)
      const names = await loadPlanningNames(session.user.id, items)
      if (selected.data.some(i => !items[i] || !describePlanningAction(items[i].operation, items[i].payload, names).complete))
        throw new PlanningError('incomplete_review')
    }
    const result = await decidePlanningBatch(session.user.id, id, decision.data, selected.data)
    if (result && ['applied', 'partial', 'reverted', 'partial_revert'].includes(result.status)) refreshPlanningViews()
    }
  } catch (e) { code = e instanceof PlanningError ? e.code : 'action_unavailable' }
  const target = new URL('/settings/mcp/actions/' + encodeURIComponent(id), getIssuer())
  target.searchParams.set('result', code)
  return NextResponse.redirect(target, 303)
}
