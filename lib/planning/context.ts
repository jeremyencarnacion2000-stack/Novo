import { prisma } from '@/lib/prisma'
import { Prisma } from '@prisma/client'
import { calendarService } from '@/lib/google'
import { recurringStarts, recurrenceSchema, routineStarts, scheduleConflicts, type ScheduleSlot } from './schedule'

export type PlanningRange = { start: string; end: string; timezone: string; includeGoogle?: boolean }
function parseDays(raw: string | null, days: { weekday: string | null }[]): string[] {
  let parsed: unknown = []
  try { parsed = JSON.parse(raw || '[]') } catch { /* legacy unstructured value */ }
  return [...new Set([...(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []),
    ...days.flatMap((d) => d.weekday ? [d.weekday] : [])])]
}

/** Reads only local records unless the caller explicitly requests Google. */
export async function loadPlanningSchedule(userId: string, range: PlanningRange) {
  const start = new Date(range.start), end = new Date(range.end)
  if (!(start < end) || +end - +start > 366 * 86_400_000) throw new Error('invalid_range')
  const [events, tasks, routines, blocks] = await Promise.all([
    prisma.calendarEvent.findMany({ where: { userId, cancelledAt: null, start: { lt: end },
      OR: [{ end: { gt: start } }, { recurrence: { not: Prisma.DbNull } }] } }),
    prisma.task.findMany({ where: { userId, archivedAt: null, status: { not: 'done' },
      scheduledStart: { lt: end }, scheduledEnd: { gt: start } } }),
    prisma.routine.findMany({ where: { userId, isActive: true, archivedAt: null }, include: {
      days: { select: { weekday: true, exercises: { select: { name: true } } } },
    } }),
    prisma.timeBlock.findMany({ where: { userId, status: 'pending', startTime: { lt: end }, endTime: { gt: start } } }),
  ])
  const slots: ScheduleSlot[] = []
  for (const event of events) {
    // Legacy task deadline mirrors are all-day reminders, not booked time.
    if (event.source === 'novo' && event.description?.startsWith('novo-task:')) continue
    const rule = recurrenceSchema.safeParse(event.recurrence)
    const duration = +event.end - +event.start
    const starts = rule.success ? recurringStarts(event.start, rule.data, new Date(+start - duration), end)
      : [event.start].filter((s) => s < end && +s + duration > +start)
    for (const s of starts) slots.push({ id: 'event:' + event.id + ':' + s.toISOString(), title: event.title,
      start: s, end: new Date(+s + duration), source: 'calendar' })
  }
  for (const task of tasks) if (task.scheduledStart && task.scheduledEnd) slots.push({
    id: 'task:' + task.id, title: task.title, start: task.scheduledStart, end: task.scheduledEnd, source: 'task',
  })
  const unscheduledRoutines: { id: string; title: string }[] = []
  for (const routine of routines) {
    const days = parseDays(routine.daysOfWeek, routine.days)
    if (!routine.scheduledTime || !days.length) { unscheduledRoutines.push({ id: routine.id, title: routine.name }); continue }
    for (const s of routineStarts(routine.scheduledTime, days, range.timezone, new Date(+start - routine.duration * 60000), end)) {
      if (+s + routine.duration * 60000 <= +start) continue
      slots.push({
      id: 'routine:' + routine.id + ':' + s.toISOString(), title: routine.name, start: s,
      end: new Date(+s + routine.duration * 60_000), source: 'routine',
      })
    }
  }
  // Keep explicit time blocks unless the same routine already covers that start.
  for (const b of blocks) if (!b.routineId || !slots.some(s => s.id === 'routine:' + b.routineId + ':' + b.startTime.toISOString())) slots.push({
    id: 'block:' + b.id, title: b.title, start: b.startTime, end: b.endTime, source: 'time_block',
  })
  let google: 'not_requested' | 'available' | 'partial' | 'unavailable' = 'not_requested'
  if (range.includeGoogle) {
    try {
      const external = await calendarService.listEventsForUser(userId, range.start, 250, range.end)
      for (const event of external) {
        const s = event.start?.dateTime || event.start?.date, e = event.end?.dateTime || event.end?.date
        if (!event.id || !s || !e || event.status === 'cancelled' || events.some((local) => local.googleEventId === event.id)) continue
        const a = new Date(s), b = new Date(e)
        if (a < b) slots.push({ id: 'google:' + event.id, title: event.summary || 'Google Calendar', start: a, end: b, source: 'google' })
      }
      google = external.length >= 250 ? 'partial' : 'available'
    } catch { google = 'unavailable' }
  }
  slots.sort((a, b) => +a.start - +b.start)
  const conflicts = scheduleConflicts(slots)
  const words = (s: string) => new Set(s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g)?.filter(w => w.length > 3) ?? [])
  const similarity = (a: Set<string>, b: Set<string>) => {
    const common = [...a].filter(w => b.has(w)).length
    return common / Math.max(1, new Set([...a, ...b]).size)
  }
  const possibleRoutineDuplicates: { first: string; second: string; reason: string }[] = []
  for (let i = 0; i < routines.length; i++) for (let j = i + 1; j < routines.length; j++) {
    const a = routines[i], b = routines[j]
    const names = similarity(words(a.name), words(b.name))
    const exercises = (r: typeof a) => new Set(r.days.flatMap(d => d.exercises.map(e => e.name.toLowerCase().trim())))
    const x = exercises(a), y = exercises(b)
    if ((words(a.name).size > 0 && names >= 0.6) || (x.size >= 2 && y.size >= 2 && similarity(x, y) >= 0.6)) {
      possibleRoutineDuplicates.push({ first: a.id, second: b.id, reason: 'Nombres o ejercicios similares; requiere revisión' })
    }
  }
  return { slots, conflicts, possibleRoutineDuplicates, unscheduledRoutines, google }
}

export type PlanningTask = { id: string; title: string; priority: string; estimatedMinutes: number | null;
  scheduledStart: Date | null; scheduledEnd: Date | null; dependsOnTaskIds: string[]; status: string }
export type Availability = { start: string; end: string }

export async function previewPlanningPeriod(userId: string, range: PlanningRange & {
  availability: Availability[]; reserveMinutesPerDay: number; useTwinPreferences?: boolean
}) {
  const start = Date.parse(range.start), end = Date.parse(range.end)
  if (!(end > start) || end - start > 90 * 86400000 ||
    range.availability.some(w => Date.parse(w.start) < start || Date.parse(w.end) > end || !(Date.parse(w.end) > Date.parse(w.start)))) {
    throw new Error('invalid_range')
  }
  const [schedule, tasks, profile] = await Promise.all([
    loadPlanningSchedule(userId, range), prisma.task.findMany({ where: { userId, archivedAt: null }, take: 501 }),
    range.useTwinPreferences ? prisma.cognitiveProfile.findUnique({ where: { userId }, select: {
      preferredWorkPeriods: true, typicalSessionMinutes: true, constraints: true,
    } }) : null,
  ])
  if (tasks.length > 500) throw new Error('planning_task_limit')
  const periods = Array.isArray(profile?.preferredWorkPeriods) ? profile.preferredWorkPeriods.filter((v): v is string =>
    typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(v) && v.slice(0, 5) < v.slice(6)) : []
  const plan = suggestTaskBlocks(tasks, schedule.slots, range.availability, range.timezone, range.reserveMinutesPerDay, periods)
  const titles = new Map(tasks.map(t => [t.id, t.title]))
  return { ...plan, suggestions: plan.suggestions.map(s => ({ ...s, title: titles.get(s.taskId) })),
    deferred: plan.deferred.map(d => ({ ...d, title: titles.get(d.taskId) })),
    conflicts: schedule.conflicts, slots: schedule.slots,
    possibleRoutineDuplicates: schedule.possibleRoutineDuplicates, unscheduledRoutines: schedule.unscheduledRoutines,
    google: schedule.google, requiresApproval: true,
    preferences: { requested: !!range.useTwinPreferences, available: !!profile, preferredWorkPeriods: periods,
      typicalSessionMinutes: profile?.typicalSessionMinutes ?? null,
      constraintsNeedReview: Array.isArray(profile?.constraints) ? profile.constraints.length > 0 : Boolean(profile?.constraints) },
  }
}

/** Produces reviewable suggestions. Missing estimates and dependencies stay visible. */
export function suggestTaskBlocks(tasks: PlanningTask[], fixed: ScheduleSlot[], availability: Availability[],
  timezone: string, reserveMinutesPerDay = 0, preferredPeriods: string[] = []) {
  const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  const occupied = fixed.map((s) => ({ start: +s.start, end: +s.end }))
  const windows = availability.map((w) => ({ start: Date.parse(w.start), end: Date.parse(w.end) }))
    .filter((w) => Number.isFinite(w.start) && w.end > w.start).sort((a, b) => a.start - b.start)
  // Reject overlapping availability so the same time cannot be allocated twice.
  if (windows.some((w, i) => i > 0 && windows[i - 1].end > w.start)) throw new Error('overlapping_availability')
  const reserve = new Map<string, number>()
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const preferred = (stamp: number) => {
    const local = clock.format(new Date(stamp))
    return preferredPeriods.some(p => local >= p.slice(0, 5) && local < p.slice(6))
  }
  const rank: Record<string, number> = { high: 0, medium: 1, low: 2 }
  const remaining = tasks.filter((t) => t.status !== 'done' && !t.scheduledStart)
    .sort((a, b) => (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3) || a.id.localeCompare(b.id))
  const done = new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id))
  const finish = new Map(tasks.filter((t) => t.scheduledEnd).map((t) => [t.id, +t.scheduledEnd!]))
  const suggestions: { taskId: string; start: string; end: string; reason: string }[] = []
  const deferred: { taskId: string; reason: string }[] = []
  while (remaining.length) {
    const index = remaining.findIndex((t) => t.dependsOnTaskIds.every((id) => done.has(id) || finish.has(id)))
    if (index < 0) { deferred.push(...remaining.map((t) => ({ taskId: t.id, reason: 'Dependencia pendiente o no disponible' }))); break }
    const [task] = remaining.splice(index, 1)
    if (!task.estimatedMinutes) { deferred.push({ taskId: task.id, reason: 'Falta duración estimada' }); continue }
    const duration = task.estimatedMinutes * 60_000
    const earliest = Math.max(0, ...task.dependsOnTaskIds.map((id) => finish.get(id) ?? 0))
    let placed = false
    for (const window of [...windows].sort((a, b) => Number(preferred(b.start)) - Number(preferred(a.start)) || a.start - b.start)) {
      let cursor = Math.max(window.start, earliest)
      const busy = [...occupied].sort((a, b) => a.start - b.start)
      for (const slot of [...busy, { start: window.end, end: window.end }]) {
        if (slot.end <= cursor) continue
        const key = dayKey(new Date(cursor))
        if (!reserve.has(key)) reserve.set(key, reserveMinutesPerDay * 60_000)
        const start = cursor + (reserve.get(key) ?? 0)
        if (start + duration <= Math.min(slot.start, window.end) && dayKey(new Date(start)) === dayKey(new Date(start + duration - 1))) {
          reserve.set(key, 0)
          const end = start + duration
          occupied.push({ start, end }); finish.set(task.id, end)
          suggestions.push({ taskId: task.id, start: new Date(start).toISOString(), end: new Date(end).toISOString(),
            reason: 'Prioridad ' + task.priority + ', duración estimada y dependencias respetadas' })
          placed = true; break
        }
        cursor = Math.max(cursor, slot.end)
        if (cursor >= window.end) break
      }
      if (placed) break
    }
    if (!placed) deferred.push({ taskId: task.id, reason: 'No hay espacio disponible con la reserva indicada' })
  }
  const availableMinutes = windows.reduce((n, w) => n + (w.end - w.start) / 60000, 0)
  const busySegments = windows.flatMap(w => fixed.map(s => ({ start: Math.max(w.start, +s.start), end: Math.min(w.end, +s.end) }))
    .filter(s => s.end > s.start)).sort((a, b) => a.start - b.start)
  let occupiedMs = 0, end = -Infinity
  for (const s of busySegments) { occupiedMs += Math.max(0, s.end - Math.max(s.start, end)); end = Math.max(end, s.end) }
  const suggestedMinutes = suggestions.reduce((n, s) => n + (Date.parse(s.end) - Date.parse(s.start)) / 60000, 0)
  return { suggestions, deferred, workload: { availableMinutes, occupiedMinutes: occupiedMs / 60000, suggestedMinutes,
    unallocatedMinutes: Math.max(0, availableMinutes - occupiedMs / 60000 - suggestedMinutes) } }
}
