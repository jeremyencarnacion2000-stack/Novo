/// <reference types="jest" />
import { CalendarAggregator } from '../calendar-aggregator';
import { calendarService } from '@/lib/google';
import { prisma } from '@/lib/prisma';

jest.mock('@/lib/google', () => ({
  calendarService: { listEventsForUser: jest.fn() },
}));

jest.mock('@/lib/prisma', () => ({
  prisma: {
    checklistItem: { findMany: jest.fn().mockResolvedValue([]) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
    course: { findMany: jest.fn().mockResolvedValue([]) },
    routine: { findMany: jest.fn().mockResolvedValue([]) },
    tracker: { findMany: jest.fn().mockResolvedValue([]) },
    deal: { findMany: jest.fn().mockResolvedValue([]) },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    calendarEvent: { findMany: jest.fn().mockResolvedValue([]) },
  },
}));

describe('CalendarAggregator google events', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('maps real Google Calendar API events into CalendarEvent shape', async () => {
    (calendarService.listEventsForUser as jest.Mock).mockResolvedValue([
      {
        id: 'abc123',
        summary: 'Team sync',
        start: { dateTime: '2026-07-13T09:00:00' },
        end: { dateTime: '2026-07-13T09:30:00' },
      },
    ]);

    const start = new Date('2026-07-13T00:00:00');
    const end = new Date('2026-07-13T23:59:59');
    const events = await CalendarAggregator.getEventsForRange('user-1', start, end, ['google']);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: 'google:event:abc123',
      title: 'Team sync',
      allDay: false,
      source: 'google',
    });
  });

  it('returns an empty array when Google is not connected (API call fails)', async () => {
    (calendarService.listEventsForUser as jest.Mock).mockRejectedValue(new Error('no token'));

    const start = new Date('2026-07-13T00:00:00');
    const end = new Date('2026-07-13T23:59:59');
    const events = await CalendarAggregator.getEventsForRange('user-1', start, end, ['google']);

    expect(events).toEqual([]);
  });

  it('reports incomplete Google evidence while retaining healthy native events', async () => {
    (calendarService.listEventsForUser as jest.Mock).mockRejectedValue(new Error('calendar unavailable'));
    (prisma.calendarEvent.findMany as jest.Mock).mockResolvedValue([{ id: 'native-1', title: 'Native meeting', start: new Date('2026-07-13T09:00:00Z'), end: new Date('2026-07-13T10:00:00Z'), allDay: false }]);
    const unavailable = jest.fn();
    const events = await CalendarAggregator.getEventsForRange('user-1', new Date('2026-07-13T00:00:00Z'), new Date('2026-07-14T00:00:00Z'), ['novo', 'google'], 'UTC', unavailable);
    expect(events).toEqual([expect.objectContaining({ title: 'Native meeting', source: 'novo' })]);
    expect(unavailable).toHaveBeenCalledWith('google');
  });
});
