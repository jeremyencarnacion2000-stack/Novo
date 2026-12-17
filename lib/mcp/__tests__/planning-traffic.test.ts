/** @jest-environment node */
import { taskDuration } from '@/lib/planning/task-duration'
import { mcpTrafficKind, limitMcpTraffic } from '../traffic-limit'

it('derives only valid whole-minute durations without guessing', () => {
  const start = new Date('2030-01-01T10:00:00Z'), end = new Date('2030-01-01T10:45:00Z')
  expect(taskDuration({ estimatedMinutes: null, scheduledStart: start, scheduledEnd: end })).toEqual({ minutes: 45, source: 'schedule' })
  expect(taskDuration({ estimatedMinutes: 20, scheduledStart: start, scheduledEnd: end })).toEqual({ minutes: 20, source: 'estimate' })
  expect(taskDuration({ estimatedMinutes: null, scheduledStart: end, scheduledEnd: start })).toBeNull()
  expect(taskDuration({ estimatedMinutes: null, scheduledStart: start, scheduledEnd: new Date(+start + 1000) })).toBeNull()
})
it('separates protocol, reads and writes, defaulting unknown tools to writes', () => {
  expect(mcpTrafficKind({ method: 'tools/list' })).toBe('protocol')
  expect(mcpTrafficKind({ method: 'tools/call', params: { name: 'get_planning_actions_status' } })).toBe('read')
  expect(mcpTrafficKind({ method: 'tools/call', params: { name: 'unknown' } })).toBe('write')
  for (let i = 0; i < 60; i++) expect(limitMcpTraffic('a', 'shared', 'write')).toBeNull()
  expect(limitMcpTraffic('a', 'shared', 'write')).toBeGreaterThan(0)
  expect(limitMcpTraffic('a', 'shared', 'read')).toBeNull()
  expect(limitMcpTraffic('b', 'shared', 'write')).toBeNull()
})
