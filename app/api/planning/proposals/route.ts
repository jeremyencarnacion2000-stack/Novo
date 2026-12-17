import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { getIssuer } from '@/lib/mcp/resource'
import { preparePlanningProposal, WEB_PLANNING_OPERATIONS } from '@/lib/mcp/planning-proposals'
import { type PlanningOperation } from '@/lib/mcp/planning-contracts'
import { PlanningError } from '@/lib/mcp/planning-executor'

const input = z.object({ operation: z.string(), payload: z.unknown(), idempotencyKey: z.string().uuid() }).strict()
export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== new URL(getIssuer()).origin) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const parsed = input.safeParse(await request.json().catch(() => null))
  if (!parsed.success || !WEB_PLANNING_OPERATIONS.includes(parsed.data.operation)) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const row = await preparePlanningProposal({ userId: session.user.id, clientId: 'novo-web' },
      parsed.data.operation as PlanningOperation, parsed.data.payload, parsed.data.idempotencyKey, 'web')
    return NextResponse.json({ id: row.id }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return NextResponse.json({ error: error instanceof PlanningError ? error.code : 'invalid_or_unavailable_proposal' }, { status: 400 })
  }
}
