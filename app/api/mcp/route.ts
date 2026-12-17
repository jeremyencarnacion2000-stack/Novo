import { z } from 'zod'
import { createHash } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { CallToolResult, ReadResourceResult } from '@modelcontextprotocol/sdk/types.js'
import { prisma } from '@/lib/prisma'
import { validateMcpBearerToken, wwwAuthenticateHeader } from '@/lib/mcp/auth'
import { isSameDay } from 'date-fns'
import { auditMcpRead, recordMcpSecurityEvent } from '@/lib/mcp/audit'
import { rateLimit } from '@/lib/rate-limit'
import { prepareMcpRequest } from '@/lib/mcp/request-guard'
import { registerPlanningTools } from '@/lib/mcp/planning-tools'
import { preparePlanningProposal, proposalPresentation, type ProposalActor } from '@/lib/mcp/planning-proposals'
import { requiredScopesForOperation, type PlanningOperation } from '@/lib/mcp/planning-contracts'
import { PlanningError } from '@/lib/mcp/planning-executor'

export const runtime = 'nodejs'

function insufficientScope(required: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: `insufficient_scope: this tool requires the "${required}" scope.` }],
  }
}

function ok(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}

function buildServer(userId: string, scopes: string[], actor: ProposalActor) {
  const server = new McpServer({ name: 'novo-cognitive-os', version: '2.0.0' })
  const has = (scope: string) => scopes.includes(scope)
  registerPlanningTools(server, actor, scopes)
  const legacyPriority = (n: number) => n === 3 ? 'high' : n === 2 ? 'medium' : 'low'
  const legacyDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T00:00:00Z' : s
  async function prepareLegacy(operation: PlanningOperation, payload: unknown, key: string): Promise<CallToolResult> {
    for (const scope of requiredScopesForOperation(operation)) if (!has(scope)) return insufficientScope(scope)
    try { return ok(JSON.stringify(proposalPresentation(await preparePlanningProposal(actor, operation, payload, key)))) }
    catch (e) { return { isError: true, content: [{ type: 'text', text: e instanceof PlanningError ? e.code : 'invalid_or_unavailable_proposal' }] } }
  }

  // ── TASK TOOLS ────────────────────────────────────────────────────────────

  server.registerTool('create_task', {
    title: 'Crear tarea',
    description: 'Crea una nueva tarea en Novo.',
    inputSchema: {
      title: z.string().min(1),
      category: z.enum(['Training', 'Study', 'Personal', 'Work']),
      priority: z.number().int().min(1).max(3).describe('1=baja 2=media 3=alta'),
      dueDate: z.string().optional().describe('ISO date string'),
      idempotencyKey: z.string().uuid(),
    },
  }, async (args): Promise<CallToolResult> => {
    return prepareLegacy('create_scheduled_task', { title: args.title, priority: legacyPriority(args.priority), ...(args.dueDate ? { dueDate: legacyDate(args.dueDate) } : {}) }, args.idempotencyKey)
  })

  server.registerTool('read_tasks', {
    title: 'Leer tareas',
    description: 'Consulta las tareas del usuario. Filtra por estado o fecha.',
    inputSchema: {
      status: z.enum(['todo', 'in-progress', 'done', 'all']).optional().default('all'),
      dueBefore: z.string().optional().describe('ISO date — solo tareas que vencen antes de esta fecha'),
      limit: z.number().int().min(1).max(50).optional().default(20),
    },
  }, async (args): Promise<CallToolResult> => {
    if (!has('tasks:read')) return insufficientScope('tasks:read')
    const where: any = { userId, archivedAt: null }
    if (args.status !== 'all') where.status = args.status
    if (args.dueBefore) where.dueDate = { lte: args.dueBefore }
    const [tasks, checklistItems] = await Promise.all([
      prisma.task.findMany({ where, orderBy: { createdAt: 'desc' }, take: args.limit }),
      prisma.checklistItem.findMany({
        where: {
          userId,
          // Tasks due today have a generated checklist mirror. Return the
          // canonical Task only so MCP clients do not see one item twice.
          taskId: null,
          ...(args.status === 'all' ? {} : { completed: args.status === 'done' }),
          ...(args.dueBefore ? { dueDate: { lte: new Date(args.dueBefore) } } : {}),
        },
        select: { id: true, text: true, completed: true, priority: true, dueDate: true, source: true, sourceId: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' }, take: args.limit,
      }),
    ])
    const normalizedChecklist = checklistItems.map((item) => ({
      id: `checklist:${item.id}`, title: item.text, status: item.completed ? 'done' : 'todo',
      priority: item.priority, dueDate: item.dueDate, source: item.source, sourceId: item.sourceId,
      updatedAt: item.updatedAt, resourceType: 'checklist_item' as const,
    }))
    const resources = [...tasks.map((task) => ({ ...task, resourceType: 'task' as const })), ...normalizedChecklist]
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, args.limit)
    await auditMcpRead({ actor, tool: 'read_tasks', action: 'read', resourceType: 'task', summary: `${resources.length} task resources read` })
    return ok(JSON.stringify(resources))
  })

  server.registerTool('get_pending_tasks', {
    title: 'Ver tareas pendientes',
    description: 'Use this when you need the user\'s unfinished Novo tasks before proposing or taking a task action.',
    inputSchema: {
      limit: z.number().int().min(1).max(50).optional().default(20),
    },
    annotations: { readOnlyHint: true },
  }, async (args): Promise<CallToolResult> => {
    if (!has('tasks:read')) return insufficientScope('tasks:read')
    const [tasks, checklistItems] = await Promise.all([
      prisma.task.findMany({
        where: { userId, archivedAt: null, status: { not: 'done' } },
        select: { id: true, title: true, status: true, priority: true, dueDate: true, updatedAt: true },
        orderBy: [{ dueDate: 'asc' }, { updatedAt: 'desc' }], take: args.limit,
      }),
      prisma.checklistItem.findMany({
        where: { userId, taskId: null, completed: false },
        select: { id: true, text: true, priority: true, dueDate: true, source: true, updatedAt: true },
        orderBy: [{ dueDate: 'asc' }, { updatedAt: 'desc' }], take: args.limit,
      }),
    ])
    const pending = [
      ...tasks.map((task) => ({ ...task, resourceType: 'task' as const })),
      ...checklistItems.map((item) => ({
        id: `checklist:${item.id}`, title: item.text, status: 'todo', priority: item.priority,
        dueDate: item.dueDate, source: item.source, updatedAt: item.updatedAt, resourceType: 'checklist_item' as const,
      })),
    ].sort((a, b) => {
      const rank = { high: 0, medium: 1, low: 2 } as Record<string, number>
      return (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3) || b.updatedAt.getTime() - a.updatedAt.getTime()
    }).slice(0, args.limit)
    await auditMcpRead({ actor, tool: 'get_pending_tasks', action: 'read', resourceType: 'task', summary: `${pending.length} pending task resources read` })
    return ok(JSON.stringify({ tasks: pending, count: pending.length }))
  })

  server.registerTool('read_objectives', {
    title: 'Ver objetivos',
    description: 'Consulta objetivos propios con prioridad, hitos, indicadores y progreso.',
    inputSchema: { limit: z.number().int().min(1).max(20).optional().default(10),
      status: z.enum(['active', 'completed', 'paused', 'all']).default('active') },
    annotations: { readOnlyHint: true },
  }, async (args): Promise<CallToolResult> => {
    if (!has('goals:read')) return insufficientScope('goals:read')
    const goals = await prisma.goal.findMany({
      where: { userId, archivedAt: null, ...(args.status === 'all' ? {} : { status: args.status }) },
      select: { id: true, title: true, description: true, status: true, priority: true, deadline: true, progress: true, milestones: true, metrics: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' }, take: 100,
    })
    const rank: Record<string, number> = { high: 0, medium: 1, low: 2 }
    const selected = goals.sort((a, b) => (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3)).slice(0, args.limit)
    await auditMcpRead({ actor, tool: 'read_objectives', action: 'read', resourceType: 'goal', summary: `${selected.length} objectives read` })
    return ok(JSON.stringify({ goals: selected, count: selected.length }))
  })

  server.registerTool('read_recommendations', {
    title: 'Ver recomendaciones',
    description: 'Consulta recomendaciones propias activas para registrar su resultado.',
    inputSchema: { limit: z.number().int().min(1).max(20).optional().default(10) },
    annotations: { readOnlyHint: true },
  }, async (args): Promise<CallToolResult> => {
    if (!has('recommendations:read')) return insufficientScope('recommendations:read')
    const actions = await prisma.recommendedAction.findMany({
      where: { userId, status: { in: ['proposed', 'modified', 'accepted', 'started', 'postponed'] } },
      select: { id: true, taskId: true, title: true, nextStep: true, status: true, estimatedMinutes: true, explanation: true, facts: true, inferences: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' }, take: args.limit,
    })
    await auditMcpRead({ actor, tool: 'read_recommendations', action: 'read', resourceType: 'recommendation', summary: `${actions.length} recommendations read` })
    return ok(JSON.stringify({ recommendations: actions, count: actions.length }))
  })

  server.registerTool('record_recommendation_outcome', {
    title: 'Registrar resultado de recomendación',
    description: 'Registra de forma persistida el resultado de una recomendación propia.',
    inputSchema: {
      actionId: z.string().min(1),
      response: z.enum(['accepted', 'started', 'completed', 'postponed', 'abandoned', 'failed', 'dismissed', 'helpful', 'unhelpful', 'intrusive']),
      reason: z.enum(['lack_of_time', 'too_large', 'external_dependency', 'priority_changed', 'incorrect_recommendation', 'insufficient_information', 'technical_problem', 'other']).optional(),
      idempotencyKey: z.string().uuid(),
    },
  }, async (args): Promise<CallToolResult> => {
    const { idempotencyKey, ...payload } = args
    return prepareLegacy('record_recommendation_outcome', payload, idempotencyKey)
  })

  server.registerTool('complete_task', {
    title: 'Completar tarea',
    description: 'Marca una tarea como completada.',
    inputSchema: { id: z.string().min(1), idempotencyKey: z.string().uuid() },
  }, async (args): Promise<CallToolResult> => {
    return prepareLegacy('update_scheduled_task', { id: args.id, changes: { status: 'done' } }, args.idempotencyKey)
  })

  server.registerTool('start_task', {
    title: 'Iniciar tarea',
    description: 'Marca una tarea propia como iniciada.',
    inputSchema: { id: z.string().min(1), idempotencyKey: z.string().uuid() },
  }, async (args): Promise<CallToolResult> => {
    return prepareLegacy('update_scheduled_task', { id: args.id, changes: { status: 'in-progress' } }, args.idempotencyKey)
  })

  server.registerTool('update_task', {
    title: 'Actualizar tarea',
    description: 'Actualiza campos de una tarea existente.',
    inputSchema: {
      id: z.string().min(1),
      updates: z.object({
        title: z.string().optional(),
        status: z.enum(['todo', 'in-progress', 'done']).optional(),
        priority: z.number().int().min(1).max(3).optional(),
        dueDate: z.string().optional(),
      }),
      idempotencyKey: z.string().uuid(),
    },
  }, async (args): Promise<CallToolResult> => {
    const { priority, dueDate, ...rest } = args.updates
    return prepareLegacy('update_scheduled_task', { id: args.id, changes: { ...rest, ...(priority !== undefined ? { priority: legacyPriority(priority) } : {}), ...(dueDate !== undefined ? { dueDate: legacyDate(dueDate) } : {}) } }, args.idempotencyKey)
  })

  server.registerTool('update_checklist_item', {
    title: 'Actualizar elemento del checklist',
    description: 'Actualiza un elemento manual o sincronizado del checklist que pertenezca al usuario autorizado. Acepta el id devuelto por get_pending_tasks.',
    inputSchema: {
      id: z.string().min(1),
      updates: z.object({
        completed: z.boolean().optional(),
        priority: z.number().int().min(1).max(3).optional(),
        dueDate: z.string().datetime({ offset: true }).nullable().optional(),
      }).refine((updates) => Object.values(updates).some((value) => value !== undefined), {
        message: 'At least one checklist update is required.',
      }),
      idempotencyKey: z.string().uuid(),
    },
  }, async (args): Promise<CallToolResult> => {
    const id = args.id.startsWith('checklist:') ? args.id.slice('checklist:'.length) : args.id
    const { priority, ...rest } = args.updates
    return prepareLegacy('update_checklist_item', { id, changes: { ...rest, ...(priority !== undefined ? { priority: legacyPriority(priority) } : {}) } }, args.idempotencyKey)
  })

  // ── CALENDAR ──────────────────────────────────────────────────────────────

  // ── ROUTINES ──────────────────────────────────────────────────────────────

  server.registerTool('read_routines', {
    title: 'Leer rutinas',
    description: 'Devuelve las rutinas activas del usuario.',
    inputSchema: { activeOnly: z.boolean().optional().default(true) },
  }, async (args): Promise<CallToolResult> => {
    if (!has('routines:read')) return insufficientScope('routines:read')
    const routines = await prisma.routine.findMany({
      where: { userId, archivedAt: null, ...(args.activeOnly ? { isActive: true } : {}) },
      include: { days: true, tasks: true },
      take: 20,
    })
    await auditMcpRead({ actor, tool: 'read_routines', action: 'read', resourceType: 'routine', summary: `${routines.length} routines read` })
    return ok(JSON.stringify(routines))
  })

  // ── COGNITIVE TWIN ────────────────────────────────────────────────────────

  // ── INTEGRATIONS ──────────────────────────────────────────────────────────

  server.registerTool('read_integration_data', {
    title: 'Leer datos de integraciones',
    description: 'Devuelve datos sincronizados de plugins activos.',
    inputSchema: {
      provider: z.enum(['notion', 'todoist', 'slack', 'gcal', 'github', 'all']).default('all'),
    },
  }, async (args): Promise<CallToolResult> => {
    if (!has('integrations:read')) return insufficientScope('integrations:read')
    const accounts = await prisma.integrationAccount.findMany({ where: { userId }, select: { provider: true, createdAt: true } })
    const checklist = await prisma.checklistItem.findMany({
      where: { userId, completed: false, ...(args.provider !== 'all' ? { source: args.provider } : { source: { in: ['notion', 'todoist'] } }) },
      take: 30,
      orderBy: { dueDate: 'asc' },
    })
    await auditMcpRead({ actor, tool: 'read_integration_data', action: 'read', resourceType: 'integration_data', summary: `${checklist.length} pending integration items read` })
    return ok(JSON.stringify({ connectedProviders: accounts.map((a) => a.provider), pendingItems: checklist }))
  })

  server.registerTool('trigger_plugin_sync', {
    title: 'Sincronizar plugin',
    description: 'Fuerza la re-sincronización de un plugin.',
    inputSchema: { provider: z.enum(['notion', 'todoist', 'slack', 'gcal', 'github', 'all']), idempotencyKey: z.string().uuid() },
  }, async (args): Promise<CallToolResult> => {
    return prepareLegacy('sync_integration', { provider: args.provider }, args.idempotencyKey)
  })

  // ── RESOURCES ─────────────────────────────────────────────────────────────

  server.registerResource('cognitive-twin', 'novo://cognitive-twin',
    { description: 'Estado completo del Cognitive Twin.', mimeType: 'application/json' },
    async (uri): Promise<ReadResourceResult> => {
      if (!has('twin:read')) return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(insufficientScope('twin:read')) }] }
      const record = await prisma.cognitiveTwinRecord.findUnique({ where: { userId } })
      await auditMcpRead({ actor, tool: 'read_resource:cognitive-twin', action: 'read', resourceType: 'cognitive_twin', summary: record ? 'Cognitive twin resource read' : 'Uninitialized cognitive twin resource read' })
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(record ?? { isInitialized: false }) }] }
    }
  )

  server.registerResource('tasks-today', 'novo://tasks/today',
    { description: 'Tareas para hoy (vencen hoy, vencidas, o sin fecha).', mimeType: 'application/json' },
    async (uri): Promise<ReadResourceResult> => {
      if (!has('tasks:read')) return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(insufficientScope('tasks:read')) }] }
      const now = new Date()
      const tasks = await prisma.task.findMany({ where: { userId, status: { not: 'done' } }, orderBy: { createdAt: 'desc' } })
      const todays = tasks.filter((t) => {
        if (!t.dueDate) return true
        const d = new Date(t.dueDate)
        return Number.isNaN(d.getTime()) || isSameDay(d, now) || d.getTime() < now.getTime()
      })
      await auditMcpRead({ actor, tool: 'read_resource:tasks-today', action: 'read', resourceType: 'task', summary: `${todays.length} today task resources read` })
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(todays) }] }
    }
  )

  server.registerResource('integrations-status', 'novo://integrations/status',
    { description: 'Estado de conexión de cada plugin.', mimeType: 'application/json' },
    async (uri): Promise<ReadResourceResult> => {
      if (!has('integrations:read')) return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(insufficientScope('integrations:read')) }] }
      const accounts = await prisma.integrationAccount.findMany({ where: { userId }, select: { provider: true, createdAt: true } })
      const googleAcc = await prisma.account.findFirst({ where: { userId, provider: 'google' }, select: { provider: true } })
      const connected = [...accounts.map((a) => ({ provider: a.provider, connectedAt: a.createdAt })), ...(googleAcc ? [{ provider: 'gcal', connectedAt: null }] : [])]
      await auditMcpRead({ actor, tool: 'read_resource:integrations-status', action: 'read', resourceType: 'integration', summary: `${connected.length} integration statuses read` })
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify({ connected }) }] }
    }
  )

  server.registerResource('agent-logs', 'novo://agent/logs',
    { description: 'Últimas 20 acciones del Twin Agent.', mimeType: 'application/json' },
    async (uri): Promise<ReadResourceResult> => {
      if (!has('agent:execute') && !has('twin:read')) return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(insufficientScope('twin:read')) }] }
      const logs = await prisma.twinAgentLog.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 })
      await auditMcpRead({ actor, tool: 'read_resource:agent-logs', action: 'read', resourceType: 'agent_log', summary: `${logs.length} agent logs read` })
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(logs) }] }
    }
  )

  return server
}

async function handle(req: Request): Promise<Response> {
  const prepared = await prepareMcpRequest(req)
  if (!prepared.ok) return prepared.response
  const request = prepared.request
  const auth = await validateMcpBearerToken(request)
  if (!auth.ok) {
    await recordMcpSecurityEvent({
      eventType: 'authorization_rejected',
      clientId: request.headers.get('mcp-client-id') ?? undefined,
      reason: auth.error,
    })
    return new Response(
      JSON.stringify({ error: auth.error, error_description: auth.description }),
      {
        status: auth.status,
        headers: { 'Content-Type': 'application/json', 'WWW-Authenticate': wwwAuthenticateHeader(auth.error, auth.description) },
      }
    )
  }
  const clientId = auth.authInfo.clientId || 'oauth-client'
  const tokenId = auth.kind === 'pat' ? auth.tokenId : undefined
  const perToken = rateLimit(`mcp:client:${clientId}`, 60, 60_000)
  const perUser = rateLimit(`mcp:user:${auth.userId}`, 120, 60_000)
  if (!perToken.allowed || !perUser.allowed) {
    return new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': String(Math.ceil(Math.max(perToken.resetIn, perUser.resetIn) / 1000)) } })
  }
  const server = buildServer(auth.userId, auth.authInfo.scopes, { userId: auth.userId, clientId, tokenId,
    grantId: auth.kind === 'oauth' ? auth.grantId : undefined,
    accessTokenHash: auth.kind === 'oauth' ? createHash('sha256').update(auth.authInfo.token).digest('hex') : undefined })
  const transport = new WebStandardStreamableHTTPServerTransport()
  await server.connect(transport)
  return transport.handleRequest(request, { authInfo: auth.authInfo })
}

export const GET = handle
export const POST = handle
export const DELETE = handle
