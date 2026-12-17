import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export default async function ReviewMcpAction({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ result?: string }>
}) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/api/auth/signin')
  const { id } = await params
  const row = await prisma.mcpActionProposal.findFirst({ where: { id, userId: session.user.id } })
  if (!row) notFound()
  const { result } = await searchParams
  const pending = row.status === 'pending' && row.expiresAt > new Date()
  const payload = row.payload as { id?: string; routineId?: string; actionId?: string; tasks?: { id: string }[] }
  const targetId = payload.routineId ?? payload.actionId ?? payload.id
  const taskIds = ['reschedule_tasks', 'execute_day_plan'].includes(row.operation) ? (payload.tasks ?? []).map(t => t.id) : []
  const targets = await Promise.all([
    targetId && row.operation.includes('routine') ? prisma.routine.findFirst({ where: { id: targetId, userId: session.user.id }, select: { id: true, name: true } }) : null,
    targetId && row.operation.includes('task') ? prisma.task.findFirst({ where: { id: targetId, userId: session.user.id }, select: { id: true, title: true } }) : null,
    targetId && row.operation.includes('project') ? prisma.project.findFirst({ where: { id: targetId, userId: session.user.id }, select: { id: true, title: true } }) : null,
    targetId && row.operation.includes('goal') ? prisma.goal.findFirst({ where: { id: targetId, userId: session.user.id }, select: { id: true, title: true } }) : null,
    targetId && row.operation.includes('calendar') ? prisma.calendarEvent.findFirst({ where: { id: targetId, userId: session.user.id, source: 'novo' }, select: { id: true, title: true } }) : null,
    targetId && row.operation === 'update_checklist_item' ? prisma.checklistItem.findFirst({ where: { id: targetId, userId: session.user.id }, select: { id: true, text: true } }) : null,
    targetId && row.operation === 'record_recommendation_outcome' ? prisma.recommendedAction.findFirst({ where: { id: targetId, userId: session.user.id }, select: { id: true, title: true } }) : null,
    taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds }, userId: session.user.id }, select: { id: true, title: true } }) : [],
  ])
  const labels = targets.flatMap(t => Array.isArray(t) ? t : t ? [t] : [])
  const calendarPreview = row.operation === 'sync_calendar_block' && payload.id
    ? await prisma.calendarEvent.findFirst({ where: { id: payload.id, userId: session.user.id, source: 'novo' } }) : null
  return <main className="mx-auto max-w-3xl space-y-5 p-6">
    <Link href="/settings/mcp/actions" className="underline">Historial de acciones</Link>
    <h1 className="text-2xl font-semibold">{row.operation.replaceAll('_', ' ')}</h1>
    <p>Estado {row.status} · Cliente {row.clientId}</p>
    {result && <p role="status" className="rounded-lg border p-3">{result.replaceAll('_', ' ')}</p>}
    <p>Revisa los datos exactos antes de aprobar. La propuesta caduca el {row.expiresAt.toISOString()}.</p>
    {labels.length > 0 && <ul aria-label="Recursos afectados">{labels.map(t => <li key={t.id}>{'name' in t ? t.name : 'text' in t ? t.text : t.title} · {t.id}</li>)}</ul>}
    <pre className="overflow-auto whitespace-pre-wrap rounded-xl border p-4">{JSON.stringify(row.payload, null, 2)}</pre>
    {calendarPreview && <><p>Se sincronizará este bloque con Google Calendar.</p>
      <pre className="overflow-auto whitespace-pre-wrap rounded-xl border p-4">{JSON.stringify(calendarPreview, null, 2)}</pre></>}
    {row.result != null && <pre className="overflow-auto rounded-xl border p-4">{JSON.stringify(row.result, null, 2)}</pre>}
    <form method="post" action={'/api/mcp/actions/' + encodeURIComponent(id)} className="flex flex-wrap gap-3">
      {pending && <>
        <button className="rounded-full border px-5 py-2" name="decision" value="approve">Aprobar cambio</button>
        <button className="rounded-full border px-5 py-2" name="decision" value="reject">Rechazar</button>
      </>}
      {row.status === 'applied' && Array.isArray(row.undo) &&
        <button className="rounded-full border px-5 py-2" name="decision" value="revert">Revertir cambio</button>}
      {row.operation === 'sync_calendar_block' && (row.status === 'uncertain' ||
        (row.status === 'running' && row.decidedAt && Date.now() - +row.decidedAt >= 120000)) && row.expiresAt > new Date() &&
        <button className="rounded-full border px-5 py-2" name="decision" value="approve">Reintentar sincronización</button>}
    </form>
    {row.operation === 'sync_integration' && ['uncertain', 'running'].includes(row.status) &&
      <p role="status">La sincronización puede haber llegado al proveedor. Comprueba su estado antes de crear otra propuesta.</p>}
    {row.status === 'pending' && !pending && <p>La propuesta ha caducado.</p>}
  </main>
}
