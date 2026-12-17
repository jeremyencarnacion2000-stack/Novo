/** @jest-environment node */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { registerPlanningTools } from '../planning-tools'
import { preparePlanningProposal } from '../planning-proposals'
import { prisma } from '@/lib/prisma'

jest.mock('@/lib/prisma', () => ({ prisma: { routine: { findFirst: jest.fn() } } }))
jest.mock('../audit', () => ({ auditMcpRead: jest.fn() }))
jest.mock('../planning-proposals', () => ({
  preparePlanningProposal: jest.fn(),
  proposalPresentation: (row: any) => ({ proposalId: row.id, status: row.status }),
}))
jest.mock('../planning-executor', () => ({ PlanningError: class extends Error {} }))
jest.mock('@/lib/planning/context', () => ({ loadPlanningSchedule: jest.fn(), suggestTaskBlocks: jest.fn() }))

async function connect(scopes: string[]) {
  const server = new McpServer({ name: 'test-novo', version: '1' })
  registerPlanningTools(server, { userId: 'owner', clientId: 'client', tokenId: 'token' }, scopes)
  const client = new Client({ name: 'test-client', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  return { client, server }
}

describe('MCP planning protocol with in-memory transport', () => {
  afterEach(() => jest.clearAllMocks())
  it('discovers tools and prepares a complete routine without executing it', async () => {
    ;(preparePlanningProposal as jest.Mock).mockResolvedValue({ id: 'proposal', status: 'pending' })
    const { client, server } = await connect(['routines:write', 'routines:read'])
    try {
      const list = await client.listTools()
      expect(list.tools.map(t => t.name)).toEqual(expect.arrayContaining(['create_routine', 'read_routine_details', 'preview_weekly_plan']))
      const result = await client.callTool({ name: 'create_routine', arguments: {
        name: 'Jiu-Jitsu', duration: 90, scheduledTime: '18:00', daysOfWeek: ['thursday'],
        days: [{ name: 'Técnica', weekday: 'thursday', exercises: [{ name: 'Drill', muscleGroup: 'General', sets: 3, reps: '5' }] }],
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
      } })
      expect(result.isError).not.toBe(true)
      expect(preparePlanningProposal).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner' }), 'create_routine',
        expect.objectContaining({ name: 'Jiu-Jitsu' }), '11111111-1111-4111-8111-111111111111')
      expect(prisma.routine.findFirst).not.toHaveBeenCalled()
    } finally { await client.close(); await server.close() }
  })
  it('advertises scopes and validates a dry run without preparing or executing writes', async () => {
    const { client, server } = await connect(['routines:write'])
    try {
      const list = await client.listTools()
      expect(list.tools.find(t => t.name === 'create_routine')?._meta?.securitySchemes)
        .toEqual([{ type: 'oauth2', scopes: ['routines:write'] }])
      expect(list.tools.find(t => t.name === 'execute_day_plan')?._meta?.securitySchemes)
        .toEqual([{ type: 'oauth2', scopes: ['dayplan:execute', 'tasks:write'] }])
      const preview = await client.callTool({ name: 'preview_planning_action', arguments: {
        operation: 'create_routine', payload: { name: 'Prueba', duration: 30 },
      } })
      expect(JSON.parse((preview.content as Array<{ text: string }>)[0].text))
        .toMatchObject({ valid: true, mode: 'validation_only' })
      const denied = await client.callTool({ name: 'preview_planning_action', arguments: {
        operation: 'create_goal', payload: { title: 'Prueba' },
      } })
      expect(denied.isError).toBe(true)
      expect(denied._meta?.['mcp/www_authenticate']).toEqual(expect.arrayContaining([
        expect.stringContaining('scope="goals:write"'),
      ]))
      expect(preparePlanningProposal).not.toHaveBeenCalled()
    } finally { await client.close(); await server.close() }
  })
  it('rejects missing scopes before touching storage and filters reads by owner', async () => {
    const { client, server } = await connect(['routines:read'])
    try {
      const denied = await client.callTool({ name: 'archive_routine', arguments: {
        id: 'other', idempotencyKey: '11111111-1111-4111-8111-111111111111',
      } })
      expect(denied.isError).toBe(true)
      expect(preparePlanningProposal).not.toHaveBeenCalled()
      ;(prisma.routine.findFirst as jest.Mock).mockResolvedValue(null)
      const read = await client.callTool({ name: 'read_routine_details', arguments: { id: 'other' } })
      expect(read.isError).toBe(true)
      expect(prisma.routine.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'other', userId: 'owner' } }))
    } finally { await client.close(); await server.close() }
  })
})
