import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { getIssuer } from './resource'
import { planningOperations, requiredScopesForOperation, type PlanningOperation } from './planning-contracts'

const fixedScopes: Record<string, string[]> = {
  create_task: ['tasks:write'], read_tasks: ['tasks:read'], get_pending_tasks: ['tasks:read'],
  read_objectives: ['goals:read'], read_recommendations: ['recommendations:read'],
  complete_task: ['tasks:write'], start_task: ['tasks:write'], update_task: ['tasks:write'],
  read_routines: ['routines:read'], read_integration_data: ['integrations:read'],
  trigger_plugin_sync: ['integrations:write'], read_routine_details: ['routines:read'],
  read_projects: ['projects:read'], read_twin_planning_context: ['twin:read'],
  read_recommendation_history: ['recommendations:read'],
  read_planning_schedule: ['tasks:read', 'routines:read', 'calendar:read'],
  read_calendar_blocks: ['calendar:read'],
  preview_weekly_plan: ['tasks:read', 'routines:read', 'calendar:read'],
  preview_planning_period: ['tasks:read', 'routines:read', 'calendar:read'],
  // The operation-specific scopes are checked by the handler.
  preview_planning_action: [], get_planning_action_status: [],
  preview_planning_batch: [], propose_planning_batch: [], list_planning_actions: [],
  get_planning_actions_status: [], cancel_planning_action: [], retry_planning_action: [],
  preview_task_durations: ['tasks:read']
}

export function scopesForTool(name: string): string[] {
  if (Object.prototype.hasOwnProperty.call(planningOperations, name))
    return requiredScopesForOperation(name as PlanningOperation)
  if (Object.prototype.hasOwnProperty.call(fixedScopes, name)) return fixedScopes[name]
  throw new Error('Unmapped MCP tool: ' + name)
}

export function scopeChallenge(required: string[]): CallToolResult {
  const scope = [...new Set(required)].join(' ')
  const resource = getIssuer() + '/.well-known/oauth-protected-resource'
  return {
    isError: true,
    content: [{ type: 'text', text: 'insufficient_scope: authorization required for ' + scope }],
    _meta: { 'mcp/www_authenticate': [
      'Bearer resource_metadata="' + resource + '", error="insufficient_scope", error_description="Additional permission required", scope="' + scope + '"',
    ] },
  }
}

// Preserve SDK overloads at registration sites while enforcing and advertising scopes.
export function scopedToolRegistrar(server: McpServer, scopes: string[]): McpServer['registerTool'] {
  type Callback = (...args: never[]) => unknown
  type Register = (name: string, config: Record<string, unknown>, callback: Callback) => unknown
  const register = server.registerTool.bind(server) as unknown as Register
  const scoped: Register = (name, config, callback) => {
    const required = scopesForTool(name)
    const meta = (config._meta ?? {}) as Record<string, unknown>
    return register(name, {
      ...config, _meta: { ...meta, securitySchemes: [{ type: 'oauth2', scopes: required }] },
    }, async (...args: never[]) => {
      if (required.some(scope => !scopes.includes(scope))) return scopeChallenge(required)
      return callback(...args)
    })
  }
  return scoped as unknown as McpServer['registerTool']
}
