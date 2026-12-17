import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const blocks = await prisma.calendarEvent.findMany({ where: { userId: session.user.id, source: 'novo',
    OR: [{ description: null }, { NOT: { description: { startsWith: 'novo-task:' } } }] },
    orderBy: { start: 'desc' }, take: 100 })
  return NextResponse.json({ blocks }, { headers: { 'Cache-Control': 'no-store' } })
}
