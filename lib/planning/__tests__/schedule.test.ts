import { nextOccurrenceAfter, nextRecurringStart, recurrenceSchema, recurringStarts, routineStarts, scheduleConflicts } from '../schedule'

describe('planning calendar', () => {
  const weekly = recurrenceSchema.parse({ frequency: 'weekly', timezone: 'America/New_York' })
  it('keeps the local hour through daylight saving changes', () => {
    const starts = recurringStarts(new Date('2026-03-01T14:00:00Z'), weekly,
      new Date('2026-03-01T00:00:00Z'), new Date('2026-03-16T00:00:00Z'))
    expect(starts.map(d => d.toISOString())).toEqual([
      '2026-03-01T14:00:00.000Z', '2026-03-08T13:00:00.000Z', '2026-03-15T13:00:00.000Z',
    ])
  })
  it('clamps monthly dates and respects the end of a series', () => {
    const monthly = recurrenceSchema.parse({ frequency: 'monthly', timezone: 'UTC', until: '2026-02-28T10:00:00Z' })
    const feb = nextRecurringStart(new Date('2026-01-31T10:00:00Z'), monthly)!
    expect(feb.toISOString()).toBe('2026-02-28T10:00:00.000Z')
    expect(nextRecurringStart(feb, monthly)).toBeNull()
  })
  it('keeps the original monthly anchor after a short month', () => {
    const monthly = recurrenceSchema.parse({ frequency: 'monthly', timezone: 'UTC' })
    expect(nextOccurrenceAfter(new Date('2026-01-31T10:00Z'), new Date('2026-02-28T10:00Z'), monthly)?.toISOString())
      .toBe('2026-03-31T10:00:00.000Z')
  })
  it('detects overlaps without treating adjacent blocks as conflicts', () => {
    const slot = (id: string, start: string, end: string) => ({ id, title: id, source: 'routine', start: new Date(start), end: new Date(end) })
    expect(scheduleConflicts([
      slot('a', '2026-01-01T10:00Z', '2026-01-01T11:00Z'),
      slot('b', '2026-01-01T10:30Z', '2026-01-01T11:30Z'),
      slot('c', '2026-01-01T11:30Z', '2026-01-01T12:00Z'),
    ])).toEqual([{ first: 'a', second: 'b', overlapMinutes: 30 }])
  })
  it('places Thursday and Sunday routines in the requested time zone', () => {
    expect(routineStarts('18:00', ['thursday'], 'America/Santo_Domingo',
      new Date('2026-12-17T00:00Z'), new Date('2026-12-19T00:00Z')).map(d => d.toISOString()))
      .toEqual(['2026-12-17T22:00:00.000Z'])
  })
})
