/** @jest-environment node */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { POST } from '@/app/api/mcp/actions/[id]/batch/route'
import { decidePlanningBatch } from '../planning-batch'

jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('../resource', () => ({ getIssuer: () => 'https://novo.test' }))
jest.mock('../planning-batch', () => ({ decidePlanningBatch: jest.fn(), isPlanningBatch: () => true }))
jest.mock('@/lib/prisma', () => ({ prisma: {} }))
jest.mock('../planning-review-data', () => ({}))
const context = { params: Promise.resolve({ id: 'batch' }) }
function request(origin: string, body: string) {
  return new NextRequest('https://novo.test/api/mcp/actions/batch/batch', { method: 'POST',
    headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body })
}
it('requires the owner session and a same-origin explicit decision', async () => {
  ;(getServerSession as jest.Mock).mockResolvedValue(null)
  expect((await POST(request('https://evil.test', 'decision=approve&selected=0'), context)).status).toBe(403)
  expect((await POST(request('https://novo.test', 'decision=approve&selected=0'), context)).status).toBe(401)
  expect(decidePlanningBatch).not.toHaveBeenCalled()
})
it('rejects invalid selection syntax before dispatch', async () => {
  ;(getServerSession as jest.Mock).mockResolvedValue({ user: { id: 'owner' } })
  expect((await POST(request('https://novo.test', 'decision=approve&selected=oops'), context)).status).toBe(400)
  expect(decidePlanningBatch).not.toHaveBeenCalled()
})
