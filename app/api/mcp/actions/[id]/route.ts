import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { getIssuer } from '@/lib/mcp/resource'
import { decidePlanningProposal } from '@/lib/mcp/planning-proposals'
import { PlanningError } from '@/lib/mcp/planning-executor'

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  // Browser form submissions must originate from Novo itself.
  if (request.headers.get('origin') !== new URL(getIssuer()).origin) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { id } = await context.params
  const decision = z.enum(['approve', 'reject', 'revert']).safeParse((await request.formData()).get('decision'))
  if (!decision.success) return NextResponse.json({ error: 'invalid_decision' }, { status: 400 })
  let code = 'updated'
  try {
    await decidePlanningProposal(session.user.id, id, decision.data)
  } catch (error) {
    code = error instanceof PlanningError ? error.code : 'action_unavailable'
  }
  const target = new URL('/settings/mcp/actions/' + encodeURIComponent(id), getIssuer())
  target.searchParams.set('result', code)
  return NextResponse.redirect(target, 303)
}
