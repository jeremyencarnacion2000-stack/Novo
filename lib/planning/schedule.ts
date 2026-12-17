import { z } from 'zod'

export const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
export const instantSchema = z.string().datetime({ offset: true })
export const timezoneSchema = z.string().min(1).max(100).refine((zone) => {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return true } catch { return false }
}, 'Use an IANA time zone')

export const recurrenceSchema = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  interval: z.number().int().min(1).max(12).default(1),
  weekdays: z.array(z.enum(weekdays)).min(1).max(7).optional(),
  until: instantSchema.optional(),
  timezone: timezoneSchema,
}).strict().refine((r) => !r.weekdays || r.frequency === 'weekly', 'Weekdays require weekly recurrence')
export type Recurrence = z.infer<typeof recurrenceSchema>

type WallTime = { year: number; month: number; day: number; hour: number; minute: number; second: number }
const DAY = 86_400_000
function wallTime(date: Date, zone: string): WallTime {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const get = (key: string) => Number(parts.find((p) => p.type === key)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') }
}
function wallStamp(w: WallTime) {
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
}
function fromWall(w: WallTime, zone: string): Date {
  const target = wallStamp(w)
  let guess = target
  for (let i = 0; i < 4; i++) {
    const delta = target - wallStamp(wallTime(new Date(guess), zone))
    if (!delta) return new Date(guess)
    guess += delta
  }
  // A nonexistent wall time at a daylight-saving transition is moved forward.
  const actual = wallStamp(wallTime(new Date(guess), zone))
  return new Date(actual < target ? guess + target - actual : guess)
}
function dayStamp(w: WallTime) { return Date.UTC(w.year, w.month - 1, w.day) }

/** Expand in the event's local calendar, keeping the wall clock across DST. */
export function recurringStarts(start: Date, rule: Recurrence, from: Date, to: Date, limit = 500): Date[] {
  if (!(start < to) || !(from < to) || to.getTime() - from.getTime() > 366 * DAY) return []
  const anchor = wallTime(start, rule.timezone)
  const firstDay = dayStamp(anchor)
  const lastDay = dayStamp(wallTime(to, rule.timezone))
  const until = rule.until ? new Date(rule.until).getTime() : Infinity
  const result: Date[] = []
  // Bound historical work as well as the returned range.
  const first = Math.max(firstDay, dayStamp(wallTime(from, rule.timezone)) - DAY)
  for (let day = first; day <= lastDay && result.length < limit; day += DAY) {
    const d = new Date(day)
    const days = Math.round((day - firstDay) / DAY)
    const months = (d.getUTCFullYear() - anchor.year) * 12 + d.getUTCMonth() + 1 - anchor.month
    const weekOffset = (days + (new Date(firstDay).getUTCDay() + 6) % 7) / 7
    const lastOfMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
    const matches = rule.frequency === 'daily' ? days % rule.interval === 0
      : rule.frequency === 'monthly' ? months % rule.interval === 0 && d.getUTCDate() === Math.min(anchor.day, lastOfMonth)
      : Math.floor(weekOffset) % rule.interval === 0 && (rule.weekdays ?? [weekdays[(new Date(firstDay).getUTCDay() + 6) % 7]]).includes(weekdays[(d.getUTCDay() + 6) % 7])
    if (!matches) continue
    const occurrence = fromWall({ ...anchor, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }, rule.timezone)
    if (occurrence >= start && occurrence >= from && occurrence < to && occurrence.getTime() <= until) result.push(occurrence)
  }
  return result
}

export function nextRecurringStart(start: Date, rule: Recurrence): Date | null {
  return nextOccurrenceAfter(start, start, rule)
}

export function nextOccurrenceAfter(anchor: Date, current: Date, rule: Recurrence): Date | null {
  const from = new Date(current.getTime() + 1000)
  return recurringStarts(anchor, rule, from, new Date(from.getTime() + 366 * DAY), 1)[0] ?? null
}

export function routineStarts(time: string, days: readonly string[], zone: string, from: Date, to: Date): Date[] {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !timezoneSchema.safeParse(zone).success ||
      !(from < to) || +to - +from > 368 * DAY) return []
  const [hour, minute] = time.split(':').map(Number)
  const result: Date[] = []
  for (let day = dayStamp(wallTime(from, zone)); day <= dayStamp(wallTime(to, zone)); day += DAY) {
    const d = new Date(day)
    if (!days.includes(weekdays[(d.getUTCDay() + 6) % 7])) continue
    const start = fromWall({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour, minute, second: 0 }, zone)
    if (start >= from && start < to) result.push(start)
  }
  return result
}

export type ScheduleSlot = { id: string; title: string; start: Date; end: Date; source: string }
export function scheduleConflicts(slots: ScheduleSlot[]) {
  const sorted = [...slots].filter((s) => s.end > s.start).sort((a, b) => a.start.getTime() - b.start.getTime())
  const conflicts: { first: string; second: string; overlapMinutes: number }[] = []
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && sorted[j].start < sorted[i].end; j++) {
      if (sorted[i].id === sorted[j].id) continue
      conflicts.push({ first: sorted[i].id, second: sorted[j].id,
        overlapMinutes: Math.ceil((Math.min(+sorted[i].end, +sorted[j].end) - +sorted[j].start) / 60_000) })
    }
  }
  return conflicts
}
