/** @jest-environment node */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { decidePlanningProposal } from '../planning-proposals'
import { POST } from '@/app/api/mcp/actions/[id]/route'

jest.mock('@/lib/mcp/planning-review-data', () => ({ validateReviewedPlanningAction: jest.fn() }))
jest.mock('@/lib/mcp/planning-failure', () => ({ recordPlanningFailure: jest.fn() }))
jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('../resource', () => ({ getIssuer: () => 'https://novo.test' }))
jest.mock('../planning-proposals', () => ({ decidePlanningProposal: jest.fn() }))
jest.mock('../planning-executor', () => ({ PlanningError: class extends Error { code = 'error' } }))

function request(origin = 'https://novo.test', decision = 'approve') {
  return new NextRequest('https://novo.test/api/mcp/actions/p1', { method: 'POST',
    headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=' + decision })
}
const context = { params: Promise.resolve({ id: 'p1' }) }
describe('owner review endpoint', () => {
  beforeEach(() => { jest.resetAllMocks(); (getServerSession as jest.Mock).mockResolvedValue({ user: { id: 'owner' } }) })
  it('blocks cross-origin forms and unauthenticated users', async () => {
    expect((await POST(request('https://other.test'), context)).status).toBe(403)
    ;(getServerSession as jest.Mock).mockResolvedValue(null)
    expect((await POST(request(), context)).status).toBe(401)
    expect(decidePlanningProposal).not.toHaveBeenCalled()
  })
  it('accepts only explicit decisions from the signed-in owner', async () => {
    expect((await POST(request('https://novo.test', 'confirmed'), context)).status).toBe(400)
    const response = await POST(request('https://novo.test', 'reject'), context)
    expect(response.status).toBe(303)
    expect(decidePlanningProposal).toHaveBeenCalledWith('owner', 'p1', 'reject')
  })
})
