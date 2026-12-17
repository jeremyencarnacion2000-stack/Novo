/** @jest-environment node */
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { preparePlanningProposal, decidePlanningProposal } from '../planning-proposals'
import { executePlanningOperation, revertPlanningOperation } from '../planning-executor'
import { getMcpResourceUri } from '../resource'

jest.mock('@/lib/prisma', () => ({ prisma: {} }))
jest.mock('../google-planning-sync', () => ({ syncApprovedCalendarEvent: jest.fn() }))
jest.mock('@/lib/plugins/plugin-orchestrator', () => ({ syncPlugin: jest.fn(), syncAllPlugins: jest.fn() }))
jest.mock('../planning-executor', () => ({
  PlanningError: class extends Error { constructor(public code: string) { super(code) } },
  executePlanningOperation: jest.fn(), revertPlanningOperation: jest.fn(),
}))

function store() {
  const rows: any[] = []
  const token = { scopes: ['routines:write'] }
  const tx: any = {
    $executeRaw: jest.fn(),
    mcpActionProposal: {
      findUnique: async ({ where }: any) => rows.find(r => Object.entries(where.userId_clientId_idempotencyKey).every(([k, v]) => r[k] === v)) ?? null,
      findFirst: async ({ where }: any) => rows.find(r => r.id === where.id && r.userId === where.userId) ?? null,
      create: async ({ data }: any) => { const row = { ...data, id: 'p' + rows.length, status: 'pending', tokenId: data.tokenId ?? null,
        grantId: data.grantId ?? null, accessTokenHash: data.accessTokenHash ?? null, result: null }; rows.push(row); return row },
      update: async ({ where, data }: any) => Object.assign(rows.find(r => r.id === where.id), data),
    },
    mcpPersonalAccessToken: { findFirst: async () => token },
    oAuthModel: { findMany: async () => [], findFirst: async () => null },
    mcpAuditLog: { create: jest.fn() },
  }
  Object.assign(prisma, tx, { $transaction: async (fn: any) => fn(tx) })
  return { rows, token, tx }
}
const actor = { userId: 'owner', clientId: 'novo-device:token', tokenId: 'token' }
const key = '11111111-1111-4111-8111-111111111111'

describe('durable MCP proposal boundary', () => {
  beforeEach(() => jest.clearAllMocks())
  it('deduplicates preparation, rejects key reuse and executes only after owner approval', async () => {
    store()
    ;(executePlanningOperation as jest.Mock).mockResolvedValue({ result: { resourceId: 'r1' }, undo: [] })
    const first = await preparePlanningProposal(actor, 'create_routine', { name: 'A', duration: 30 }, key)
    expect((await preparePlanningProposal(actor, 'create_routine', { name: 'A', duration: 30 }, key)).id).toBe(first.id)
    await expect(preparePlanningProposal(actor, 'create_routine', { name: 'B', duration: 30 }, key)).rejects.toMatchObject({ code: 'idempotency_key_reused' })
    expect(executePlanningOperation).not.toHaveBeenCalled()
    await expect(decidePlanningProposal('other', first.id, 'approve')).rejects.toMatchObject({ code: 'proposal_not_found' })
    expect((await decidePlanningProposal('owner', first.id, 'approve')).status).toBe('applied')
    await decidePlanningProposal('owner', first.id, 'approve')
    expect(executePlanningOperation).toHaveBeenCalledTimes(1)
    expect((await decidePlanningProposal('owner', first.id, 'revert')).status).toBe('reverted')
    expect(revertPlanningOperation).toHaveBeenCalledTimes(1)
  })
  it('blocks a revoked permission and rejects without executing', async () => {
    const { token } = store()
    const p = await preparePlanningProposal(actor, 'archive_routine', { id: 'r1' }, key)
    token.scopes = []
    await expect(decidePlanningProposal('owner', p.id, 'approve')).rejects.toMatchObject({ code: 'permission_revoked' })
    expect((await decidePlanningProposal('owner', p.id, 'reject')).status).toBe('rejected')
    expect(executePlanningOperation).not.toHaveBeenCalled()
  })
  it('rejects an OAuth proposal after its access token has been revoked', async () => {
    store()
    const p = await preparePlanningProposal({ userId: 'owner', clientId: 'client', grantId: 'grant',
      accessTokenHash: createHash('sha256').update('revoked').digest('hex') }, 'archive_routine', { id: 'r1' }, key)
    await expect(decidePlanningProposal('owner', p.id, 'approve')).rejects.toMatchObject({ code: 'permission_revoked' })
  })
  it('rechecks the OAuth audience and grant at approval time', async () => {
    const { tx } = store()
    const hash = createHash('sha256').update('opaque-token').digest('hex')
    const resource = getMcpResourceUri()
    tx.oAuthModel.findMany = async () => [{ modelId: 'opaque-token', payload: { clientId: 'client', aud: resource, scope: 'routines:write' } }]
    tx.oAuthModel.findFirst = async () => ({ payload: { clientId: 'client', resources: { [resource]: 'routines:write' } } })
    ;(executePlanningOperation as jest.Mock).mockResolvedValue({ result: { resourceId: 'r1' }, undo: [] })
    const p = await preparePlanningProposal({ userId: 'owner', clientId: 'client', grantId: 'grant', accessTokenHash: hash },
      'archive_routine', { id: 'r1' }, key)
    expect((await decidePlanningProposal('owner', p.id, 'approve')).status).toBe('applied')
    const next = await preparePlanningProposal({ userId: 'owner', clientId: 'client', grantId: 'grant', accessTokenHash: hash },
      'archive_routine', { id: 'r2' }, '22222222-2222-4222-8222-222222222222')
    tx.oAuthModel.findFirst = async () => ({ payload: { clientId: 'client', resources: { [resource]: 'routines:write' },
      rejected: { resources: { [resource]: 'routines:write' } } } })
    await expect(decidePlanningProposal('owner', next.id, 'approve')).rejects.toMatchObject({ code: 'permission_revoked' })
  })
})
