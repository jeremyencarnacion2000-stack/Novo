import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { planningRecoveryConflicts } from '@/lib/mcp/planning-recovery-conflicts'
import { prisma } from '@/lib/prisma'
import { isPlanningBatch, readPlanningBatch } from '@/lib/mcp/planning-batch'
import { loadPlanningNames } from '@/lib/mcp/planning-review-data'
import { describePlanningAction } from '@/lib/mcp/planning-presentation'
import { ActionFields, BatchFields, messages, statusLabels } from '@/components/planning/mcp-action-review'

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
  const batch = isPlanningBatch(row.operation)
  const actions = batch ? readPlanningBatch(row.payload).items : [{ operation: row.operation, payload: row.payload }]
  const conflicts = batch && readPlanningBatch(row.payload).sources ? [...await planningRecoveryConflicts(prisma, session.user.id, readPlanningBatch(row.payload).items)] : []
  const names = await loadPlanningNames(session.user.id, actions)
  const complete = actions.every(a => describePlanningAction(a.operation, a.payload, names).complete)
  const expired = row.status === 'pending' && row.expiresAt <= new Date()
  const status = expired ? 'expired' : row.status
  const pending = status === 'pending' || (status === 'failed' && row.expiresAt > new Date())
  const resumable = batch && ['partial', 'running'].includes(status)
  const reversible = ['applied', 'partial', 'partial_revert'].includes(status) && (batch || Array.isArray(row.undo))
  const action = '/api/mcp/actions/' + encodeURIComponent(id)
  return <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
    <Link href="/settings/mcp/actions" className="underline">Historial de acciones</Link>
    <h1 className="text-2xl font-semibold">{batch ? 'Revisar cambios de planificación' : describePlanningAction(row.operation, row.payload, names).title}</h1>
    <p role="status" className="rounded-lg border p-3">{statusLabels[status] ?? 'Estado pendiente de revisión'}</p>
    {status === 'failed' && row.result && typeof row.result === 'object' && !Array.isArray(row.result) && typeof row.result.code === 'string' &&
      <p role="alert">{messages[row.result.code] ?? 'No se aplicó el cambio. Revisa los datos antes de reintentar.'}</p>}
    {result && messages[result] && <p role="status" className="rounded-lg border p-3">{messages[result]}</p>}
    {!batch && status === 'applied' && row.result && typeof row.result === 'object' && !Array.isArray(row.result) && row.result.verification !== 'verified' &&
      <p role="status">El cambio figura aplicado. La verificación posterior aún no está registrada.</p>}
    {pending && <p>Revisa los cambios antes de aprobar. La revisión caduca el {row.expiresAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.</p>}
    <form method="post" action={batch ? action + '/batch' : action} className="space-y-4">
      {batch ? <BatchFields payload={row.payload} result={row.result} names={names} editable={pending} conflicts={conflicts} />
        : <section className="space-y-3 rounded-xl border p-4"><ActionFields operation={row.operation} payload={row.payload} names={names} /></section>}
      {batch && pending && <p className="text-sm opacity-75">Desmarca los cambios que quieras excluir. Las dependencias se ejecutan primero. Cada resultado se registra por separado.</p>}
      <div className="flex flex-wrap gap-3">
        {batch && expired && row.origin === 'web' &&
          <button className="rounded-full border px-5 py-2" name="decision" value="renew">Preparar nueva revisión</button>}
        {pending && <>
          <button className="rounded-full border px-5 py-2 disabled:opacity-40" name="decision" value="approve" disabled={!batch && !complete}>Aprobar {batch ? 'selección' : 'cambio'}</button>
          <button className="rounded-full border px-5 py-2" name="decision" value="reject">Rechazar</button>
        </>}
        {!batch && status === 'applied' && row.result && typeof row.result === 'object' && !Array.isArray(row.result) &&
          ['pending', 'unconfirmed'].includes(String(row.result.verification)) &&
          <button className="rounded-full border px-5 py-2" name="decision" value="approve">Verificar persistencia</button>}
        {resumable && <button className="rounded-full border px-5 py-2" name="decision" value="approve">Reintentar cambios pendientes</button>}
        {reversible && <button className="rounded-full border px-5 py-2" name="decision" value="revert">Revertir cambios aplicados</button>}
        {row.operation === 'sync_calendar_block' && status === 'uncertain' && row.expiresAt > new Date() &&
          <button className="rounded-full border px-5 py-2" name="decision" value="approve">Reintentar sincronización</button>}
      </div>
    </form>
    {row.operation === 'sync_integration' && ['uncertain', 'running'].includes(status) &&
      <p role="status">La sincronización puede haber llegado al proveedor. Comprueba su estado antes de crear otra propuesta.</p>}
  </main>
}
