/** @jest-environment node */
import { prisma } from '@/lib/prisma'
import { calendarService } from '@/lib/google'
import { loadPlanningSchedule } from '../context'

jest.mock('@/lib/prisma', () => ({ prisma: {
  calendarEvent: { findMany: jest.fn() }, task: { findMany: jest.fn() },
  routine: { findMany: jest.fn() }, timeBlock: { findMany: jest.fn() },
} }))
jest.mock('@/lib/google', () => ({ calendarService: { listEventsForUser: jest.fn() } }))

describe('owned planning schedule', () => {
  it('finds synthetic overlapping routines without treating task deadlines as booked time', async () => {
    ;(prisma.calendarEvent.findMany as jest.Mock).mockResolvedValue([{
      id: 'deadline', source: 'novo', description: 'novo-task:task1', start: new Date('2026-12-17T00:00Z'),
      end: new Date('2026-12-18T00:00Z'),
    }])
    ;(prisma.task.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.timeBlock.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.routine.findMany as jest.Mock).mockResolvedValue([
      { id: 'bjj', name: 'Jiu-Jitsu', scheduledTime: '18:00', duration: 90, daysOfWeek: '["thursday","sunday"]', days: [] },
      { id: 'a', name: 'Hipertrofia A', scheduledTime: '18:30', duration: 60, daysOfWeek: '["thursday"]', days: [] },
      { id: 'b', name: 'Hipertrofia B', scheduledTime: '18:30', duration: 60, daysOfWeek: '["thursday"]', days: [] },
    ])
    const result = await loadPlanningSchedule('owner', { start: '2026-12-17T00:00:00Z', end: '2026-12-21T00:00:00Z',
      timezone: 'America/Santo_Domingo' })
    expect(result.slots).toHaveLength(4)
    expect(result.conflicts).toHaveLength(3)
    expect(result.possibleRoutineDuplicates).toEqual([expect.objectContaining({ first: 'a', second: 'b' })])
    expect(prisma.routine.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'owner', isActive: true, archivedAt: null } }))
    expect(calendarService.listEventsForUser).not.toHaveBeenCalled()
  })
})
