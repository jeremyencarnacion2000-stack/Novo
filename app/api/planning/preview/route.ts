import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { planningPreviewSchema } from '@/lib/planning/preview-contract'
import { previewPlanningPeriod } from '@/lib/planning/context'

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const parsed = planningPreviewSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    return NextResponse.json(await previewPlanningPeriod(session.user.id, parsed.data), { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'invalid_or_unavailable_plan' }, { status: 400 })
  }
}
