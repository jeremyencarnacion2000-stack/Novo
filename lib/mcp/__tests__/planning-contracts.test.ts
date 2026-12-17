import { planningOperations, requiredScopesForOperation, scopeForOperation } from '../planning-contracts'
import { normalizeMcpDeviceScopes } from '../personal-access-token'

jest.mock('@/lib/prisma', () => ({ prisma: {} }))

describe('MCP planning contracts', () => {
  it('requires separate permissions and explicit consent for new token scopes', () => {
    expect(normalizeMcpDeviceScopes([])).toEqual(['tasks:read'])
    expect(normalizeMcpDeviceScopes(['goals:read', 'recommendations:read', 'unknown:write']))
      .toEqual(['goals:read', 'recommendations:read', 'tasks:read'])
    expect(scopeForOperation('create_routine')).toBe('routines:write')
    expect(scopeForOperation('sync_calendar_block')).toBe('calendar:google:write')
    expect(requiredScopesForOperation('record_recommendation_outcome')).toEqual(['recommendations:update', 'activity:write'])
  })
  it('validates complete routines without generating individual tasks', () => {
    const input = { name: 'BJJ', duration: 90, scheduledTime: '18:00', daysOfWeek: ['thursday'],
      days: [{ name: 'Técnica', weekday: 'thursday', exercises: [{ name: 'Drill', muscleGroup: 'General', sets: 3, reps: '5' }] }] }
    expect(planningOperations.create_routine.parse(input).days[0].exercises[0].sets).toBe(3)
    expect(planningOperations.create_routine.safeParse({ ...input, userId: 'other' }).success).toBe(false)
    expect(planningOperations.create_routine.safeParse({ ...input, scheduledTime: '25:00' }).success).toBe(false)
  })
  it('rejects duplicate bulk IDs, invalid zones and injected confirmation flags', () => {
    const t = { id: 'a', scheduledStart: '2026-12-17T10:00Z', scheduledEnd: '2026-12-17T11:00Z' }
    expect(planningOperations.reschedule_tasks.safeParse({ tasks: [t, t] }).success).toBe(false)
    expect(planningOperations.create_calendar_block.safeParse({ title: 'x', start: t.scheduledStart, end: t.scheduledEnd, timezone: 'Invalid/Zone' }).success).toBe(false)
    expect(planningOperations.archive_task.safeParse({ id: 'a', confirmed: true }).success).toBe(false)
  })
})
