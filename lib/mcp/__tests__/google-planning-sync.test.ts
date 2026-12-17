/** @jest-environment node */
import { googleRecurrence, syncApprovedCalendarEvent } from '../google-planning-sync'

const insert = jest.fn(), patch = jest.fn(), remove = jest.fn()
jest.mock('googleapis', () => ({ google: { calendar: () => ({ events: {
  insert: (...args: unknown[]) => insert(...args), patch: (...args: unknown[]) => patch(...args),
  delete: (...args: unknown[]) => remove(...args),
} }) } }))
jest.mock('@/lib/google', () => ({ getGoogleAuthClientForUser: jest.fn().mockResolvedValue({}) }))

const event = { id: 'event', title: 'Entrenamiento', description: null, start: new Date('2026-12-17T22:00Z'),
  end: new Date('2026-12-17T23:30Z'), allDay: false, timezone: 'America/Santo_Domingo',
  recurrence: { frequency: 'weekly', interval: 1, weekdays: ['thursday'], timezone: 'America/Santo_Domingo' },
  cancelledAt: null, googleEventId: null }

describe('approved Google calendar synchronization', () => {
  beforeEach(() => { jest.resetAllMocks(); insert.mockResolvedValue({}); patch.mockResolvedValue({}); remove.mockResolvedValue({}) })
  it('serializes recurrence and uses a stable ID when an insert response is lost', async () => {
    expect(googleRecurrence(event.recurrence)).toEqual(['RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TH'])
    insert.mockRejectedValueOnce({ code: 409 })
    const result = await syncApprovedCalendarEvent('owner', event)
    expect(insert.mock.calls[0][0].requestBody.id).toBe(result.googleEventId)
    expect(patch.mock.calls[0][0].eventId).toBe(result.googleEventId)
    expect((await syncApprovedCalendarEvent('owner', event)).googleEventId).toBe(result.googleEventId)
  })
  it('treats an already deleted event as reconciled', async () => {
    remove.mockRejectedValueOnce({ code: 404 })
    expect(await syncApprovedCalendarEvent('owner', { ...event, googleEventId: 'remote', cancelledAt: new Date() }))
      .toEqual({ googleEventId: 'remote', synced: true })
  })
})
