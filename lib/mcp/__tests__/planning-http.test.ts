/** @jest-environment node */
import { POST } from '@/app/api/mcp/route'
import { validateMcpBearerToken } from '../auth'
import { prisma } from '@/lib/prisma'
import { preparePlanningProposal } from '../planning-proposals'

jest.mock('../auth', () => ({ validateMcpBearerToken: jest.fn(), wwwAuthenticateHeader: () => 'Bearer' }))
jest.mock('@/lib/prisma', () => ({ prisma: { goal: { findMany: jest.fn() }, recommendedAction: { findMany: jest.fn() } } }))
jest.mock('../audit', () => ({ auditMcpRead: jest.fn(), recordMcpSecurityEvent: jest.fn() }))
jest.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ allowed: true }) }))
jest.mock('../planning-proposals', () => ({ preparePlanningProposal: jest.fn(),
  proposalPresentation: (row: any) => ({ proposalId: row.id, status: row.status }) }))
jest.mock('../planning-executor', () => ({ PlanningError: class extends Error {} }))
jest.mock('@/lib/planning/context', () => ({ loadPlanningSchedule: jest.fn(), previewPlanningPeriod: jest.fn() }))

async function call(method: string, params: Record<string, unknown>) {
  const response = await POST(new Request('https://novo.test/api/mcp', { method: 'POST',
    headers: { authorization: 'Bearer test', accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
  const body = await response.text()
  const line = body.split(/\r?\n/).find(s => s.startsWith('data:'))
  return { status: response.status, rpc: JSON.parse(line ? line.slice(5).trim() : body) }
}
describe('MCP HTTP planning endpoint', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    ;(validateMcpBearerToken as jest.Mock).mockResolvedValue({ ok: true, kind: 'pat', userId: 'owner', tokenId: 'token',
      authInfo: { token: 'test', clientId: 'novo-device:token', scopes: ['goals:read', 'recommendations:read', 'routines:write'] } })
  })
  it('serves scoped reads and prepares writes over the HTTP transport', async () => {
    ;(prisma.goal.findMany as jest.Mock).mockResolvedValue([{ id: 'g', priority: 'high' }])
    ;(prisma.recommendedAction.findMany as jest.Mock).mockResolvedValue([])
    ;(preparePlanningProposal as jest.Mock).mockResolvedValue({ id: 'p', status: 'pending' })
    const goals = await call('tools/call', { name: 'read_objectives', arguments: {} })
    expect(goals.status).toBe(200)
    expect(JSON.parse(goals.rpc.result.content[0].text).goals[0].id).toBe('g')
    const recs = await call('tools/call', { name: 'read_recommendations', arguments: {} })
    expect(recs.rpc.result.isError).not.toBe(true)
    const routine = await call('tools/call', { name: 'create_routine', arguments: {
      name: 'BJJ', duration: 90, idempotencyKey: '11111111-1111-4111-8111-111111111111',
    } })
    expect(JSON.parse(routine.rpc.result.content[0].text).status).toBe('pending')
    expect(preparePlanningProposal).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner', tokenId: 'token' }),
      'create_routine', expect.objectContaining({ name: 'BJJ' }), '11111111-1111-4111-8111-111111111111')
  })
  it('advertises per-tool OAuth scopes in the HTTP catalog', async () => {
    const result = await call('tools/list', {})
    const tools = result.rpc.result.tools as Array<{ name: string; _meta?: { securitySchemes?: unknown } }>
    expect(tools.length).toBeGreaterThan(40)
    expect(tools.every(t => Array.isArray(t._meta?.securitySchemes))).toBe(true)
    expect(tools.find(t => t.name === 'read_objectives')?._meta?.securitySchemes)
      .toEqual([{ type: 'oauth2', scopes: ['goals:read'] }])
  })
  it('denies an ungranted write through HTTP', async () => {
    const result = await call('tools/call', { name: 'archive_task', arguments: {
      id: 't', idempotencyKey: '11111111-1111-4111-8111-111111111111',
    } })
    expect(result.rpc.result.isError).toBe(true)
    expect(preparePlanningProposal).not.toHaveBeenCalled()
  })
})
