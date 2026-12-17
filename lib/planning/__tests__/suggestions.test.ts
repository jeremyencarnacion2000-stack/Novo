jest.mock('@/lib/prisma', () => ({ prisma: {} }))
jest.mock('@/lib/google', () => ({ calendarService: {} }))
import { suggestTaskBlocks, type PlanningTask } from '../context'

const task = (id: string, extra: Partial<PlanningTask> = {}): PlanningTask => ({
  id, title: id, priority: 'medium', estimatedMinutes: 30, scheduledStart: null,
  scheduledEnd: null, dependsOnTaskIds: [], status: 'todo', ...extra,
})
const availability = [{ start: '2026-12-17T13:00:00Z', end: '2026-12-17T16:00:00Z' }]

describe('reviewable planning suggestions', () => {
  it('respects fixed commitments and dependency order', () => {
    const fixed = [{ id: 'fixed', title: 'Universidad', source: 'routine', start: new Date('2026-12-17T13:00Z'), end: new Date('2026-12-17T14:00Z') }]
    const plan = suggestTaskBlocks([task('b', { priority: 'high', dependsOnTaskIds: ['a'] }), task('a')], fixed, availability, 'UTC', 15)
    expect(plan.suggestions.map(s => s.taskId)).toEqual(['a', 'b'])
    expect(plan.suggestions[0].start).toBe('2026-12-17T14:15:00.000Z')
    expect(plan.suggestions[1].start).toBe('2026-12-17T14:45:00.000Z')
  })
  it('reports missing estimates and unresolved dependencies without inventing time', () => {
    const plan = suggestTaskBlocks([task('a', { estimatedMinutes: null }), task('b', { dependsOnTaskIds: ['missing'] })], [], availability, 'UTC')
    expect(plan.suggestions).toEqual([])
    expect(plan.deferred.map(d => d.taskId).sort()).toEqual(['a', 'b'])
  })
  it('rejects overlapping availability', () => {
    expect(() => suggestTaskBlocks([], [], [...availability, ...availability], 'UTC')).toThrow('overlapping_availability')
  })
  it('prefers explicitly selected local periods and counts overlapping commitments once', () => {
    const fixed = [
      { id: 'a', title: 'A', source: 'routine', start: new Date('2026-12-17T13:00Z'), end: new Date('2026-12-17T14:00Z') },
      { id: 'b', title: 'B', source: 'calendar', start: new Date('2026-12-17T13:30Z'), end: new Date('2026-12-17T14:00Z') },
    ]
    const plan = suggestTaskBlocks([task('a')], fixed, [...availability,
      { start: '2026-12-17T17:00Z', end: '2026-12-17T18:00Z' }], 'UTC', 0, ['17:00-18:00'])
    expect(plan.suggestions[0].start).toBe('2026-12-17T17:00:00.000Z')
    expect(plan.workload).toEqual({ availableMinutes: 240, occupiedMinutes: 60, suggestedMinutes: 30, unallocatedMinutes: 150 })
  })
})
