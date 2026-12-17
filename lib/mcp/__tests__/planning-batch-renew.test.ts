/** @jest-environment node */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { prisma } from '@/lib/prisma'
import { decidePlanningBatch } from '@/lib/mcp/planning-batch'
import { POST } from '@/app/api/mcp/actions/[id]/batch/route'

jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/mcp/resource', () => ({ getIssuer: () => 'https://novo.test' }))
jest.mock('@/lib/prisma', () => ({ prisma: { mcpActionProposal: { findFirst: jest.fn(), updateMany: jest.fn() } } }))
jest.mock('@/lib/mcp/planning-batch', () => ({ isPlanningBatch: (op: string) => op === 'planning_batch', decidePlanningBatch: jest.fn(), readPlanningBatch: jest.fn() }))
jest.mock('@/lib/mcp/planning-review-data', () => ({ loadPlanningNames: jest.fn() }))
jest.mock('@/lib/mcp/planning-refresh', () => ({ refreshPlanningViews: jest.fn() }))
jest.mock('@/lib/mcp/planning-executor', () => ({ PlanningError: class extends Error { code: string; constructor(code: string) { super(code); this.code = code } } }))

const model = prisma.mcpActionProposal as unknown as { findFirst: jest.Mock; updateMany: jest.Mock }
const context = { params: Promise.resolve({ id: 'batch' }) }
function request() { return new NextRequest('https://novo.test/api/mcp/actions/batch/batch', { method: 'POST', headers: { origin: 'https://novo.test', 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=renew' }) }
beforeEach(() => {
  jest.resetAllMocks()
  ;(getServerSession as jest.Mock).mockResolvedValue({ user: { id: 'owner' } })
  model.findFirst.mockResolvedValue({ operation: 'planning_batch', origin: 'web', status: 'pending', expiresAt: new Date(0) })
  model.updateMany.mockResolvedValue({ count: 1 })
})
it('renews only an expired owner review without executing it', async () => {
  const response = await POST(request(), context)
  expect(response.status).toBe(303)
  expect(model.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'batch', userId: 'owner', origin: 'web', status: 'pending' }) }))
  expect(decidePlanningBatch).not.toHaveBeenCalled()
})
it('does not renew MCP or already applied batches', async () => {
  model.findFirst.mockResolvedValueOnce({ operation: 'planning_batch', origin: 'mcp', status: 'pending', expiresAt: new Date(0) })
    .mockResolvedValueOnce({ operation: 'planning_batch', origin: 'web', status: 'applied', expiresAt: new Date(0) })
  await POST(request(), context)
  await POST(request(), context)
  expect(model.updateMany).not.toHaveBeenCalled()
})
