import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { recurrenceSchema, recurringStarts } from '@/lib/planning/schedule'
import { CompanionError, type CompanionOAuthPrincipal } from './auth'

const DAY = 86_400_000
const limit = 60
const text = (value: string, max = 180) => value.slice(0, max)

/** Bounded, read-only context for the Companion. No model, external API,
 * activity upload, notification delivery or mutation. Device auth is checked
 * at the route boundary. Optional sections require their existing scopes. */
export async function loadLifeBrief(actor: CompanionOAuthPrincipal, now = new Date()) {
  if (!actor.scopes.has('tasks:read')) throw new CompanionError(403, 'permission_required')
  const userId = actor.userId
  const calendar = actor.scopes.has('calendar:read')
  const goals = actor.scopes.has('goals:read')
  const recommendations = actor.scopes.has('recommendations:read')
  const from = new Date(+now - DAY), to = new Date(+now + 2 * DAY)
  const [tasks, school, events, academic, objectives, suggested, preferences, profile] = await Promise.all([
    prisma.task.findMany({
      where: { userId, archivedAt: null, status: { in: ['todo', 'in-progress'] } },
      select: { id: true, title: true, priority: true, status: true, dueDate: true,
        scheduledStart: true, scheduledEnd: true, estimatedMinutes: true },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { scheduledStart: 'asc' }, { id: 'asc' }],
      take: limit + 1,
    }),
    // Existing tasks:read already permits standalone checklist items; don't
    // duplicate a school item linked to a canonical task.
    prisma.checklistItem.findMany({
      where: { userId, source: 'school', completed: false, taskId: null },
      select: { id: true, text: true, priority: true, dueDate: true },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], take: limit + 1,
    }),
    calendar ? prisma.calendarEvent.findMany({
      where: { userId, cancelledAt: null, start: { lt: to },
        OR: [{ end: { gt: from } }, { recurrence: { not: Prisma.DbNull } }],
        AND: [{ OR: [{ source: { not: 'novo' } }, { description: null },
          { description: { not: { startsWith: 'novo-task:' } } }] }] },
      select: { id: true, title: true, start: true, end: true, allDay: true, recurrence: true },
      orderBy: [{ start: 'asc' }, { id: 'asc' }], take: limit + 1,
    }) : Promise.resolve(null),
    // The web calendar already projects dates of course evaluations.
    // Read only those event labels/dates under calendar:read, never grades,
    // scores, weights, professor names or unrelated course records.
    calendar ? prisma.grade.findMany({
      where: { userId, course: { userId }, date: { gte: from, lt: to } },
      select: { id: true, name: true, date: true, course: { select: { code: true, name: true } } },
      orderBy: [{ date: 'asc' }, { id: 'asc' }], take: limit + 1,
    }) : Promise.resolve(null),
    goals ? prisma.goal.findMany({
      where: { userId, archivedAt: null, status: 'active' },
      select: { id: true, title: true, priority: true, deadline: true, progress: true },
      orderBy: [{ deadline: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }, { id: 'asc' }], take: 6,
    }) : Promise.resolve(null),
    recommendations ? prisma.recommendedAction.findMany({
      where: { userId, status: { in: ['proposed', 'modified', 'accepted', 'started'] },
        updatedAt: { gte: new Date(+now - DAY) } },
      select: { id: true, taskId: true, title: true, nextStep: true, updatedAt: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 6,
    }) : Promise.resolve(null),
    prisma.userSettings.findUnique({ where: { userId }, select: { notifications: true } }),
    actor.scopes.has('twin:read') ? prisma.cognitiveProfile.findUnique({ where: { userId },
      select: { proactiveEnabled: true, notificationPreference: true, interruptionTolerance: true } }) : Promise.resolve(null),
  ])
  const localEvents = (events ?? []).slice(0, limit).flatMap(event => {
    const duration = +event.end - +event.start
    if (duration <= 0) return []
    const rule = recurrenceSchema.safeParse(event.recurrence)
    const starts = rule.success ? recurringStarts(event.start, rule.data, new Date(+from - duration), to) : [event.start]
    return starts.filter(start => +start < +to && +start + duration > +from).map(start => ({
      id: event.id + ':' + start.toISOString(), title: text(event.title), start: start.toISOString(),
      end: new Date(+start + duration).toISOString(), allDay: event.allDay, source: 'calendar' as const,
    }))
  })
  const schoolEvents = (academic ?? []).slice(0, limit).map(item => {
    const start = new Date(item.date.toISOString().slice(0, 10) + 'T00:00:00Z')
    return { id: 'school:' + item.id, title: text((item.course.code || item.course.name) + ': ' + item.name),
      start: start.toISOString(), end: new Date(+start + DAY).toISOString(), allDay: true, source: 'school' as const }
  })
  const entries = [...localEvents, ...schoolEvents].sort((a,b)=>a.start.localeCompare(b.start)).slice(0, limit + 1)
  return {
    version: 1 as const, owner: userId, observedAt: now.toISOString(),
    // Account settings can suppress optional proactive reminders. A user still
    // has to enable local reminders explicitly (per account and device).
    proactive: preferences?.notifications !== false && profile?.proactiveEnabled !== false &&
      profile?.notificationPreference !== 'none' && profile?.interruptionTolerance !== 'low',
    tasks: tasks.slice(0, limit).map(task => ({ ...task, title: text(task.title),
      scheduledStart: task.scheduledStart?.toISOString() ?? null, scheduledEnd: task.scheduledEnd?.toISOString() ?? null })),
    school: school.slice(0, limit).map(item => ({ id: item.id, title: text(item.text),
      priority: item.priority, dueDate: item.dueDate?.toISOString() ?? null })),
    calendar: events === null ? null : entries.slice(0, limit),
    goals: objectives?.slice(0, 5).map(goal => ({ ...goal, title: text(goal.title) })) ?? null,
    recommendations: suggested?.slice(0, 5).map(action => ({ ...action, title: text(action.title),
      nextStep: text(action.nextStep, 220), updatedAt: action.updatedAt.toISOString() })) ?? null,
    partial: tasks.length > limit || school.length > limit || (events?.length ?? 0) > limit || (academic?.length ?? 0) > limit ||
      entries.length > limit || (objectives?.length ?? 0) > 5 || (suggested?.length ?? 0) > 5,
  }
}
