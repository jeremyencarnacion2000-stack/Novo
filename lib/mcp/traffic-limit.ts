import { rateLimit } from '@/lib/rate-limit'

// Unknown tools use the stricter write budget. Client IDs are shared across
// accounts, so the client bucket must always be scoped to the owner.
const reads = new Set(['read_tasks', 'get_pending_tasks', 'read_objectives', 'read_recommendations',
  'read_routines', 'read_integration_data', 'read_routine_details', 'read_projects', 'read_twin_planning_context',
  'read_recommendation_history', 'read_planning_schedule', 'read_calendar_blocks', 'preview_weekly_plan',
  'preview_planning_period', 'preview_planning_action', 'preview_planning_batch', 'preview_task_durations',
  'get_planning_action_status', 'get_planning_actions_status', 'list_planning_actions'])

export function mcpTrafficKind(body: unknown): 'read' | 'write' | 'protocol' {
  if (!body || typeof body !== 'object') return 'protocol'
  const call = body as { method?: string; params?: { name?: string } }
  if (call.method !== 'tools/call') return 'protocol'
  return call.params?.name && reads.has(call.params.name) ? 'read' : 'write'
}
export function limitMcpTraffic(userId: string, clientId: string, kind: ReturnType<typeof mcpTrafficKind>) {
  const limits = kind === 'read' ? [240, 360] : kind === 'write' ? [60, 120] : [120, 180]
  const client = rateLimit('mcp:' + kind + ':client:' + userId + ':' + clientId, limits[0], 60_000)
  const user = rateLimit('mcp:' + kind + ':user:' + userId, limits[1], 60_000)
  const denied = [client, user].filter(r => !r.allowed)
  return denied.length ? Math.max(1, Math.ceil(Math.max(...denied.map(r => r.resetIn)) / 1000)) : null
}
