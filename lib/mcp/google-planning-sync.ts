import { createHash } from 'node:crypto'
import { google } from 'googleapis'
import { getGoogleAuthClientForUser } from '@/lib/google'
import { recurrenceSchema } from '@/lib/planning/schedule'

type LocalEvent = { id: string; title: string; description: string | null; start: Date; end: Date;
  allDay: boolean; timezone: string | null; recurrence: unknown; cancelledAt: Date | null; googleEventId: string | null }
const weekdays: Record<string, string> = { monday: 'MO', tuesday: 'TU', wednesday: 'WE', thursday: 'TH', friday: 'FR', saturday: 'SA', sunday: 'SU' }
export function googleRecurrence(value: unknown): string[] | undefined {
  const parsed = recurrenceSchema.safeParse(value)
  if (!parsed.success) return undefined
  const r = parsed.data
  const until = r.until ? ';UNTIL=' + new Date(r.until).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z') : ''
  const days = r.weekdays ? ';BYDAY=' + r.weekdays.map((d) => weekdays[d]).join(',') : ''
  return ['RRULE:FREQ=' + r.frequency.toUpperCase() + ';INTERVAL=' + r.interval + days + until]
}
function localDate(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  return part('year') + '-' + part('month') + '-' + part('day')
}

// The caller has already claimed and approved a durable proposal. The fixed
// Google ID allows a retry after a lost response without creating duplicates.
export async function syncApprovedCalendarEvent(userId: string, event: LocalEvent) {
  const auth = await getGoogleAuthClientForUser(userId, ['calendar'])
  const calendar = google.calendar({ version: 'v3', auth })
  const eventId = event.googleEventId || createHash('sha256').update('novo:' + userId + ':' + event.id).digest('hex')
  if (event.cancelledAt) {
    try { await calendar.events.delete({ calendarId: 'primary', eventId }) }
    catch (e: any) { if (![404, 410].includes(Number(e?.code))) throw e }
    return { googleEventId: event.googleEventId, synced: true }
  }
  const timezone = event.timezone || 'UTC'
  const body = {
    summary: event.title, description: event.description || undefined,
    start: event.allDay ? { date: localDate(event.start, timezone) } : { dateTime: event.start.toISOString(), timeZone: timezone },
    end: event.allDay ? { date: localDate(event.end, timezone) } : { dateTime: event.end.toISOString(), timeZone: timezone },
    recurrence: googleRecurrence(event.recurrence) ?? [],
  }
  if (event.googleEventId) {
    await calendar.events.patch({ calendarId: 'primary', eventId, requestBody: body })
  } else {
    try { await calendar.events.insert({ calendarId: 'primary', requestBody: { ...body, id: eventId } }) }
    catch (e: any) {
      if (Number(e?.code) !== 409) throw e
      await calendar.events.patch({ calendarId: 'primary', eventId, requestBody: body })
    }
  }
  return { googleEventId: eventId, synced: true }
}
