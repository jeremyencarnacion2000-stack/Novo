import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { prisma } from '@/lib/prisma'
import { auditMcpRead } from './audit'
import { planningOperations, requiredScopesForOperation, type PlanningOperation } from './planning-contracts'
import { preparePlanningProposal, proposalPresentation, type ProposalActor } from './planning-proposals'
import { PlanningError } from './planning-executor'
import { scopedToolRegistrar, scopeChallenge } from './tool-authorization'
import { instantSchema, timezoneSchema } from '@/lib/planning/schedule'
import { taskDuration } from '@/lib/planning/task-duration'
import { loadPlanningSchedule, previewPlanningPeriod } from '@/lib/planning/context'

const reply = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })
const error = (code: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: code }] })

export function registerPlanningTools(server: McpServer, actor: ProposalActor, scopes: string[]) {
  const registerTool = scopedToolRegistrar(server, scopes)
  const { userId } = actor
  const requireScopes = (...required: string[]) => {
    const missing = required.filter((s) => !scopes.includes(s))
    return missing.length ? scopeChallenge(required) : null
  }
  const read = async (tool: string, resourceType: string) =>
    auditMcpRead({ actor, tool, action: 'read', resourceType, summary: 'Planning data read' })

  registerTool('preview_planning_action', {
    description: 'Valida el formato de una operación sin guardar ni ejecutar nada. No comprueba propiedad, conflictos ni disponibilidad externa.',
    inputSchema: { operation: z.enum(Object.keys(planningOperations) as [PlanningOperation, ...PlanningOperation[]]), payload: z.record(z.unknown()), idempotencyKey: z.string().uuid().optional() },
    annotations: { readOnlyHint: true, idempotentHint: true },
  }, async ({ operation, payload }): Promise<CallToolResult> => {
    const required = requiredScopesForOperation(operation)
    const denied = requireScopes(...required)
    if (denied) return denied
    const { idempotencyKey: key, ...data } = payload
    if (key !== undefined && !z.string().uuid().safeParse(key).success) return error('invalid_idempotency_key')
    const result = planningOperations[operation].safeParse(data)
    return reply(result.success
      ? { valid: true, mode: 'validation_only', operation, requiredScopes: required }
      : { valid: false, mode: 'validation_only', operation, issues: result.error.issues.map(({ path, code }) => ({ path, code })) })
  })

  for (const operation of Object.keys(planningOperations) as PlanningOperation[]) {
    // These operations retain their existing public tool names and schemas.
    if (['update_checklist_item', 'record_recommendation_outcome'].includes(operation)) continue
    const schema = planningOperations[operation]
    registerTool(operation, {
      title: operation.replaceAll('_', ' '),
      description: 'Prepara una propuesta para revisión en Novo. No modifica datos hasta que el propietario la apruebe. Reutiliza la misma clave al reintentar.',
      inputSchema: { ...schema.shape, idempotencyKey: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    }, async (args: Record<string, unknown>): Promise<CallToolResult> => {
      const denied = requireScopes(...requiredScopesForOperation(operation))
      if (denied) return denied
      try {
        const { idempotencyKey, ...payload } = args as Record<string, unknown> & { idempotencyKey: string }
        const proposal = await preparePlanningProposal(actor, operation, payload, idempotencyKey)
        return reply(proposalPresentation(proposal))
      } catch (e) {
        return error(e instanceof PlanningError ? e.code : e instanceof z.ZodError ? 'invalid_input' : 'proposal_unavailable')
      }
    })
  }

  registerTool('get_planning_action_status', {
    description: 'Consulta el resultado de una propuesta propia de este cliente.',
    inputSchema: { id: z.string().min(1).max(128) }, annotations: { readOnlyHint: true },
  }, async ({ id }): Promise<CallToolResult> => {
    const row = await prisma.mcpActionProposal.findFirst({ where: { id, userId, clientId: actor.clientId, origin: 'mcp' } })
    if (!row) return error('proposal_not_found')
    if (row.operation === 'planning_batch') {
      const { readPlanningBatch, batchRequiredScopes, planningBatchPresentation } = await import('./planning-batch')
      const denied = requireScopes(...batchRequiredScopes(readPlanningBatch(row.payload).items))
      return denied ?? reply(planningBatchPresentation(row))
    }
    const denied = requireScopes(...requiredScopesForOperation(row.operation as PlanningOperation))
    return denied ?? reply(proposalPresentation(row))
  })

  registerTool('read_routine_details', {
    description: 'Consulta una rutina propia con sus días, ejercicios y sesiones recientes.',
    inputSchema: { id: z.string().min(1).max(128) }, annotations: { readOnlyHint: true },
  }, async ({ id }): Promise<CallToolResult> => {
    const denied = requireScopes('routines:read')
    if (denied) return denied
    const routine = await prisma.routine.findFirst({ where: { id, userId }, include: {
      days: { orderBy: { order: 'asc' }, include: { exercises: { orderBy: { order: 'asc' } } } },
      logs: { orderBy: { date: 'desc' }, take: 20, include: { exercises: true } },
    } })
    if (!routine) return error('resource_not_found')
    await read('read_routine_details', 'routine')
    return reply(routine)
  })

  registerTool('read_projects', {
    description: 'Consulta proyectos propios, prioridades y dependencias.',
    inputSchema: { includeArchived: z.boolean().default(false), limit: z.number().int().min(1).max(100).default(30) },
    annotations: { readOnlyHint: true },
  }, async ({ includeArchived, limit }): Promise<CallToolResult> => {
    const denied = requireScopes('projects:read')
    if (denied) return denied
    const projects = await prisma.project.findMany({ where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { updatedAt: 'desc' }, take: limit })
    await read('read_projects', 'project')
    return reply({ projects })
  })

  registerTool('preview_task_durations', {
    description: 'Calcula duraciones faltantes a partir de horarios válidos. Devuelve propuestas revisables, sin modificar tareas.',
    inputSchema: { limit: z.number().int().min(1).max(100).default(50) }, annotations: { readOnlyHint: true },
  }, async ({ limit }): Promise<CallToolResult> => {
    const tasks = await prisma.task.findMany({ where: { userId, archivedAt: null, estimatedMinutes: null,
      scheduledStart: { not: null }, scheduledEnd: { not: null } }, take: 500, orderBy: { id: 'asc' },
      select: { id: true, title: true, estimatedMinutes: true, scheduledStart: true, scheduledEnd: true, updatedAt: true } })
    const proposals = tasks.flatMap(task => {
      const duration = taskDuration(task)
      return duration?.source === 'schedule' ? [{ title: task.title, source: 'schedule', operation: 'update_scheduled_task',
        payload: { id: task.id, revision: task.updatedAt.toISOString(), changes: { estimatedMinutes: duration.minutes } } }] : []
    })
    return reply({ proposals: proposals.slice(0, limit), total: proposals.length, truncated: tasks.length === 500 || proposals.length > limit, requiresApproval: true })
  })

  registerTool('read_twin_planning_context', {
    description: 'Consulta preferencias, restricciones y estado registrado del Twin, sin inferir datos ausentes.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async (): Promise<CallToolResult> => {
    const denied = requireScopes('twin:read')
    if (denied) return denied
    const [profile, state, twin] = await Promise.all([
      prisma.cognitiveProfile.findUnique({ where: { userId } }),
      prisma.cognitiveStateSnapshot.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }),
      prisma.cognitiveTwinRecord.findUnique({ where: { userId }, select: { isInitialized: true, confidenceScore: true,
        energyCurve: true, metrics: true, bottlenecks: true, updatedAt: true } }),
    ])
    await read('read_twin_planning_context', 'cognitive_twin')
    return reply({ profile, state, twin, availability: {
      profile: profile ? 'recorded' : 'not_recorded', state: state ? 'recorded' : 'not_recorded',
      twin: twin?.isInitialized ? 'initialized' : 'not_initialized',
    }, provenance: {
      profile: profile ? { source: 'cognitive_profile', updatedAt: profile.updatedAt } : null,
      state: state ? { source: state.source, recordedAt: state.createdAt, completeness: state.completeness } : null,
      twin: twin ? { source: 'historical_twin', updatedAt: twin.updatedAt, confidenceIsClinical: false,
        interpretation: 'Historical signals; not a current self-report or medical diagnosis.' } : null,
    } })
  })

  registerTool('read_recommendation_history', {
    description: 'Consulta resultados históricos propios de recomendaciones.',
    inputSchema: { limit: z.number().int().min(1).max(100).default(30) }, annotations: { readOnlyHint: true },
  }, async ({ limit }): Promise<CallToolResult> => {
    const denied = requireScopes('recommendations:read')
    if (denied) return denied
    const outcomes = await prisma.outcomeEvent.findMany({ where: { userId, recommendedActionId: { not: null } },
      orderBy: { createdAt: 'desc' }, take: limit })
    await read('read_recommendation_history', 'recommendation')
    return reply({ outcomes })
  })

  const range = { start: instantSchema, end: instantSchema, timezone: timezoneSchema, includeGoogle: z.boolean().default(false) }
  const validRange = (start: string, end: string) => Date.parse(end) > Date.parse(start) && Date.parse(end) - Date.parse(start) <= 366 * 86400000
  registerTool('read_planning_schedule', {
    description: 'Consulta bloques, disponibilidad ocupada y conflictos. Google solo se consulta si se solicita y está conectado.',
    inputSchema: range, annotations: { readOnlyHint: true },
  }, async (args): Promise<CallToolResult> => {
    const denied = requireScopes('tasks:read', 'routines:read', 'calendar:read')
    if (denied) return denied
    if (!validRange(args.start, args.end)) return error('invalid_range')
    const schedule = await loadPlanningSchedule(userId, args)
    await read('read_planning_schedule', 'schedule')
    return reply(schedule)
  })

  registerTool('read_calendar_blocks', {
    description: 'Consulta bloques locales con su revisión para editar o solicitar sincronización con Google.',
    inputSchema: { start: instantSchema, end: instantSchema }, annotations: { readOnlyHint: true },
  }, async ({ start, end }): Promise<CallToolResult> => {
    const denied = requireScopes('calendar:read')
    if (denied) return denied
    if (!validRange(start, end)) return error('invalid_range')
    const blocks = await prisma.calendarEvent.findMany({ where: { userId, source: 'novo', start: { lt: new Date(end) },
      OR: [{ end: { gt: new Date(start) } }, { recurrence: { not: (await import('@prisma/client')).Prisma.DbNull } }] },
      orderBy: { start: 'asc' }, take: 500 })
    await read('read_calendar_blocks', 'calendar')
    return reply({ blocks: blocks.filter(b => !b.description?.startsWith('novo-task:')) })
  })

  for (const name of ['preview_weekly_plan', 'preview_planning_period']) {
    registerTool(name, {
      description: 'Previsualiza bloques para tareas sin horario en un día, semana, mes o ciclo. No escribe datos.',
      inputSchema: { ...range, availability: z.array(z.object({ start: instantSchema, end: instantSchema }).strict()).min(1).max(100),
        reserveMinutesPerDay: z.number().int().min(0).max(480).default(0), useTwinPreferences: z.boolean().default(false) },
      annotations: { readOnlyHint: true },
    }, async (args): Promise<CallToolResult> => {
      const denied = requireScopes('tasks:read', 'routines:read', 'calendar:read')
      if (denied) return denied
      if (args.useTwinPreferences) { const twinDenied = requireScopes('twin:read'); if (twinDenied) return twinDenied }
      if (name === 'preview_weekly_plan' && Date.parse(args.end) - Date.parse(args.start) > 8 * 86400000) return error('invalid_range')
      try {
        const plan = await previewPlanningPeriod(userId, args)
        await read(name, 'schedule')
        return reply(plan)
      } catch { return error('invalid_or_unavailable_plan') }
    })
  }
}
