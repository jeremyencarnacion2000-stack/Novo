import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export default async function McpActionsPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/api/auth/signin')
  const proposals = await prisma.mcpActionProposal.findMany({ where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, operation: true, status: true, createdAt: true } })
  return <main className="mx-auto max-w-3xl space-y-5 p-6">
    <h1 className="text-2xl font-semibold">Acciones de agentes</h1>
    <p className="opacity-75">Revisa propuestas y consulta el historial de cambios de tus conexiones MCP.</p>
    {proposals.length === 0 && <p>No hay propuestas todavía.</p>}
    <ul className="space-y-2">{proposals.map((p) => <li key={p.id}>
      <Link className="block rounded-xl border p-4" href={'/settings/mcp/actions/' + p.id}>
        <span className="font-medium">{p.operation.replaceAll('_', ' ')}</span>
        <span className="ml-3 opacity-75">{p.status} · {p.createdAt.toISOString()}</span>
      </Link>
    </li>)}</ul>
  </main>
}
