/** @jest-environment node */
import { prisma } from '@/lib/prisma'
import { preparePlanningBatch, decidePlanningBatch } from '../planning-batch'
import { decidePlanningProposal, preparePlanningProposal, isPlanningProposalAuthorized } from '../planning-proposals'

jest.mock('@/lib/prisma', () => ({ prisma: {} }))
jest.mock('../planning-proposals', () => ({
  planningFingerprint: (op: string, p: unknown) => JSON.stringify([op, p]),
  lockPlanningUser: jest.fn(), isPlanningProposalAuthorized: jest.fn(),
  preparePlanningProposal: jest.fn(), decidePlanningProposal: jest.fn(),
}))
jest.mock('../planning-recovery-conflicts', () => ({ planningRecoveryConflicts: async () => new Set() }))

function setup() {
  const rows: any[] = []
  const model = {
    findUnique: async ({ where }: any) => rows.find(r => Object.entries(where.userId_clientId_idempotencyKey).every(([k,v]) => r[k] === v)) ?? null,
    findFirst: async ({ where }: any) => rows.find(r => r.id === where.id && r.userId === where.userId) ?? null,
    create: async ({ data }: any) => { const row = { ...data, id: 'batch', status: 'pending', result: null, decidedAt: null }; rows.push(row); return row },
    update: async ({ where, data }: any) => Object.assign(rows.find(r => r.id === where.id), data),
    updateMany: async ({ where, data }: any) => { const row = rows.find(r => r.id === where.id && r.userId === where.userId && r.status === where.status); if (row) Object.assign(row, data); return { count: row ? 1 : 0 } },
  }
  const tx = { mcpActionProposal: model }
  Object.assign(prisma, tx, { $transaction: async (fn: any) => fn(tx) })
  ;(isPlanningProposalAuthorized as jest.Mock).mockResolvedValue(true)
  ;(preparePlanningProposal as jest.Mock).mockImplementation(async (_actor, op, _payload, key) => ({ id: op + ':' + key }))
  ;(decidePlanningProposal as jest.Mock).mockImplementation(async (_user, id, decision) => ({
    status: decision === 'revert' ? 'reverted' : 'applied', result: { resourceId: id },
  }))
  return rows
}
const actor = { userId: 'owner', clientId: 'client', tokenId: 'token' }
const items = [{ operation: 'create_goal', payload: { title: 'A' }, dependsOn: [1] },
  { operation: 'create_project', payload: { title: 'B' } }]
describe('durable planning batch', () => {
  beforeEach(() => jest.clearAllMocks())
  it('prepares without executing and applies selected changes in dependency order once', async () => {
    setup()
    const row = await preparePlanningBatch(actor, items, 'key')
    expect((await preparePlanningBatch(actor, items, 'key')).id).toBe(row.id)
    expect(decidePlanningProposal).not.toHaveBeenCalled()
    const applied = await decidePlanningBatch('owner', row.id, 'approve', [0, 1])
    expect(applied.status).toBe('applied')
    expect((preparePlanningProposal as jest.Mock).mock.calls.map(c => c[1])).toEqual(['create_project', 'create_goal'])
    await decidePlanningBatch('owner', row.id, 'approve', [0, 1])
    expect(decidePlanningProposal).toHaveBeenCalledTimes(2)
    expect((await decidePlanningBatch('owner', row.id, 'revert')).status).toBe('reverted')
  })
  it('skips excluded dependencies and never executes without permission', async () => {
    setup()
    const row = await preparePlanningBatch(actor, items, 'key')
    ;(isPlanningProposalAuthorized as jest.Mock).mockResolvedValueOnce(false)
    await expect(decidePlanningBatch('owner', row.id, 'approve', [0])).rejects.toMatchObject({ code: 'permission_revoked' })
    expect(decidePlanningProposal).not.toHaveBeenCalled()
    const partial = await decidePlanningBatch('owner', row.id, 'approve', [0])
    expect(partial.status).toBe('partial')
    expect(decidePlanningProposal).not.toHaveBeenCalled()
  })
  it('preserves partial results and retries only unfinished items', async () => {
    setup()
    const row = await preparePlanningBatch(actor, items, 'key')
    ;(decidePlanningProposal as jest.Mock).mockRejectedValueOnce(new Error('private provider failure'))
    const partial = await decidePlanningBatch('owner', row.id, 'approve', [0, 1])
    expect(partial.status).toBe('partial')
    expect(JSON.stringify(partial.result)).not.toContain('private')
    expect((await decidePlanningBatch('owner', row.id, 'approve')).status).toBe('applied')
    expect(decidePlanningProposal).toHaveBeenCalledTimes(3)
  })
  it('cannot approve another owner or a rejected batch', async () => {
    setup()
    const row = await preparePlanningBatch(actor, items, 'key')
    await expect(decidePlanningBatch('other', row.id, 'approve', [0, 1])).rejects.toMatchObject({ code: 'proposal_not_found' })
    await decidePlanningBatch('owner', row.id, 'reject')
    await expect(decidePlanningBatch('owner', row.id, 'approve', [0, 1])).rejects.toMatchObject({ code: 'invalid_proposal_state' })
  })
})
