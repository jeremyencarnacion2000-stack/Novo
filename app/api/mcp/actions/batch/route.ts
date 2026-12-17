import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { authOptions } from '@/lib/auth'
import { getIssuer } from '@/lib/mcp/resource'
import { recoverPlanningBatch } from '@/lib/mcp/planning-batch'
import { PlanningError } from '@/lib/mcp/planning-executor'

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== new URL(getIssuer()).origin) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const form = await request.formData()
  const ids = z.array(z.string().min(1).max(128)).min(1).max(50).safeParse(form.getAll('ids'))
  if (!ids.success) return NextResponse.json({ error: 'invalid_selection' }, { status: 400 })
  try {
    const row = await recoverPlanningBatch(session.user.id, ids.data, randomUUID())
    return NextResponse.redirect(new URL('/settings/mcp/actions/' + encodeURIComponent(row.id), getIssuer()), 303)
  } catch (e) {
    return NextResponse.redirect(new URL('/settings/mcp/actions?error=' + (e instanceof PlanningError ? encodeURIComponent(e.code) : 'action_unavailable'), getIssuer()), 303)
  }
}
