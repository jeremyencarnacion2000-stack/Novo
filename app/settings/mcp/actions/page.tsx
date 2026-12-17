import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { describePlanningAction } from '@/lib/mcp/planning-presentation'
import { loadPlanningNames } from '@/lib/mcp/planning-review-data'
import { localPlanningOperations } from '@/lib/mcp/planning-batch-contract'
import { isPlanningBatch } from '@/lib/mcp/planning-batch'
import { messages, statusLabels } from '@/components/planning/mcp-action-review'

export const dynamic = 'force-dynamic'

export default async function McpActionsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/api/auth/signin')
  const { error } = await searchParams
  const proposals = await prisma.mcpActionProposal.findMany({ where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, operation: true, status: true, createdAt: true, expiresAt: true, origin: true, payload: true } })
  const state = (p: typeof proposals[number]) => p.status === 'pending' && p.expiresAt <= new Date() ? 'expired' : p.status
  const recoverable = proposals.filter(p => p.origin === 'mcp' && localPlanningOperations.includes(p.operation as never) && ['pending', 'failed', 'expired'].includes(state(p)))
  const names = await loadPlanningNames(session.user.id, recoverable.slice(0, 50))
  const detail = (p: typeof proposals[number]) => { const view = describePlanningAction(p.operation, p.payload, names); return view.fields.slice(0, 2).map(f => f.value).join(' · ') }
  const title = (op: string) => isPlanningBatch(op) ? 'Lote de planificación' : describePlanningAction(op, {}).title
  return <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
    <h1 className="text-2xl font-semibold">Acciones de agentes</h1>
    <p className="opacity-75">Revisa propuestas y consulta el resultado registrado de cada cambio.</p>
    {error && messages[error] && <p role="alert">{messages[error]}</p>}
    {recoverable.length > 0 && <form method="post" action="/api/mcp/actions/batch" className="space-y-3 rounded-xl border p-4">
      <h2 className="font-semibold">Preparar una nueva revisión conjunta</h2>
      <p className="text-sm">Selecciona propuestas pendientes o caducadas. Se preparará una revisión nueva sin aplicar cambios.</p>
      {recoverable.slice(0, 50).map(p => <label key={p.id} className="flex items-center gap-3">
        <input type="checkbox" name="ids" value={p.id} defaultChecked={describePlanningAction(p.operation, p.payload, names).complete} />
        <span>{title(p.operation)} · {detail(p)} · {statusLabels[state(p)]} · {p.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</span>
      </label>)}
      <button className="rounded-full border px-5 py-2">Preparar revisión</button>
    </form>}
    {proposals.length === 0 && <p>No hay propuestas todavía.</p>}
    <ul className="space-y-2">{proposals.map(p => <li key={p.id}>
      <Link className="block rounded-xl border p-4" href={'/settings/mcp/actions/' + encodeURIComponent(p.id)}>
        <span className="font-medium">{title(p.operation)}</span>
        <span className="ml-3 opacity-75">{statusLabels[state(p)] ?? 'Sin confirmar'} · {p.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</span>
      </Link>
    </li>)}</ul>
  </main>
}
