import { Prisma } from '@prisma/client'
import { canTransitionRecommendation, isTerminalRecommendationState } from '@/lib/cognitive/action-state-machine'
import { nextOccurrenceAfter, recurrenceSchema } from '@/lib/planning/schedule'
import { planningOperations, type PlanningOperation } from './planning-contracts'

type Tx = Prisma.TransactionClient
type Entity = 'routine' | 'task' | 'project' | 'goal' | 'calendar' | 'workout' | 'checklist' | 'recommendation'
type Snapshot = Record<string, any>
export type PlanningUndo = { type: Entity; id: string; before: Snapshot | null; after: Snapshot }[]

export class PlanningError extends Error {
  constructor(public code: string) { super(code) }
}
const fail = (code: string): never => { throw new PlanningError(code) }
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
function stableSnapshot(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)
}
const json = (value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull =>
  value === null ? Prisma.DbNull : plain(value) as Prisma.InputJsonValue

const routineInclude = { days: { orderBy: [{ order: 'asc' as const }, { id: 'asc' as const }],
  include: { exercises: { orderBy: [{ order: 'asc' as const }, { id: 'asc' as const }] } } } }

async function snapshot(tx: Tx, userId: string, type: Entity, id: string): Promise<Snapshot | null> {
  const where = { id, userId }
  switch (type) {
    case 'routine': return plain(await tx.routine.findFirst({ where, include: routineInclude }))
    case 'task': return plain(await tx.task.findFirst({ where }))
    case 'project': return plain(await tx.project.findFirst({ where }))
    case 'goal': return plain(await tx.goal.findFirst({ where }))
    case 'calendar': return plain(await tx.calendarEvent.findFirst({ where }))
    case 'workout': return plain(await tx.workoutLog.findFirst({ where: { id, routine: { userId } }, include: { exercises: { orderBy: { id: 'asc' } } } }))
    case 'checklist': return plain(await tx.checklistItem.findFirst({ where }))
    case 'recommendation': return plain(await tx.recommendedAction.findFirst({ where, include: { outcomes: { orderBy: { id: 'asc' } } } }))
  }
}

// Lock the owned row before editing its children. A concurrent edit invalidates
// the snapshot instead of silently overwriting it.
async function begin(tx: Tx, userId: string, type: Exclude<Entity, 'workout'>, id: string) {
  const before = await snapshot(tx, userId, type, id)
  if (!before) return fail('resource_not_found')
  const where = { id, userId, updatedAt: new Date(before.updatedAt) }
  const data = { updatedAt: new Date() }
  const result = type === 'routine' ? await tx.routine.updateMany({ where, data: { ...data, version: { increment: 1 } } })
    : type === 'task' ? await tx.task.updateMany({ where, data: { ...data, version: { increment: 1 } } })
    : type === 'project' ? await tx.project.updateMany({ where, data: { ...data, version: { increment: 1 } } })
    : type === 'goal' ? await tx.goal.updateMany({ where, data: { ...data, version: { increment: 1 } } })
    : await tx.calendarEvent.updateMany({ where, data })
  if (result.count !== 1) return fail('resource_changed')
  return before
}

async function reference(tx: Tx, userId: string, type: 'goal' | 'project', id: string | null | undefined) {
  if (!id) return
  const found = type === 'goal' ? await tx.goal.findFirst({ where: { id, userId, archivedAt: null }, select: { id: true } })
    : await tx.project.findFirst({ where: { id, userId, archivedAt: null }, select: { id: true } })
  if (!found) fail('reference_not_found')
}

async function dependencies(tx: Tx, userId: string, type: 'task' | 'project', ids: string[] | undefined, self?: string) {
  if (!ids) return
  const rows = type === 'task'
    ? (await tx.task.findMany({ where: { userId, archivedAt: null }, select: { id: true, dependsOnTaskIds: true } })).map((r) => [r.id, r.dependsOnTaskIds] as const)
    : (await tx.project.findMany({ where: { userId, archivedAt: null }, select: { id: true, dependsOnProjectIds: true } })).map((r) => [r.id, r.dependsOnProjectIds] as const)
  const graph = new Map<string, readonly string[]>(rows)
  if (ids.some((id) => !graph.has(id) || id === self)) fail('invalid_dependency')
  const visiting = new Set<string>()
  const visited = new Set<string>()
  function visit(id: string) {
    if (visiting.has(id)) fail('dependency_cycle')
    if (visited.has(id)) return
    visiting.add(id)
    for (const child of graph.get(id) ?? []) visit(child)
    visiting.delete(id)
    visited.add(id)
  }
  if (self) graph.set(self, ids)
  for (const id of ids) visit(id)
  if (self) visit(self)
}

function routineData(input: Record<string, any>) {
  const { daysOfWeek, planningDetails, ...rest } = input
  return { ...rest, ...(daysOfWeek !== undefined ? { daysOfWeek: JSON.stringify(daysOfWeek) } : {}),
    ...(planningDetails !== undefined ? { planningDetails: json(planningDetails) } : {}) }
}
function taskData(input: Record<string, any>) {
  const { tags, recurrence, scheduledStart, scheduledEnd, ...rest } = input
  return { ...rest, ...(tags !== undefined ? { tags: JSON.stringify(tags) } : {}),
    ...(recurrence !== undefined ? { recurrence: json(recurrence) } : {}),
    ...(scheduledStart !== undefined ? { scheduledStart: scheduledStart ? new Date(scheduledStart) : null } : {}),
    ...(scheduledEnd !== undefined ? { scheduledEnd: scheduledEnd ? new Date(scheduledEnd) : null } : {}) }
}
function goalData(input: Record<string, any>) {
  const { milestones, metrics, ...rest } = input
  return { ...rest, ...(milestones !== undefined ? { milestones: json(milestones) } : {}), ...(metrics !== undefined ? { metrics: json(metrics) } : {}) }
}
function projectData(input: Record<string, any>) {
  const { tags, ...rest } = input
  return { ...rest, ...(tags !== undefined ? { tags: JSON.stringify(tags) } : {}) }
}
function calendarData(input: Record<string, any>) {
  const { start, end, recurrence, ...rest } = input
  return { ...rest, ...(start !== undefined ? { start: new Date(start) } : {}),
    ...(end !== undefined ? { end: new Date(end) } : {}), ...(recurrence !== undefined ? { recurrence: json(recurrence) } : {}) }
}
function validateTaskWindow(input: Record<string, any>) {
  const start = input.scheduledStart && new Date(input.scheduledStart)
  const end = input.scheduledEnd && new Date(input.scheduledEnd)
  if (Boolean(start) !== Boolean(end) || (start && end && end <= start)) fail('invalid_task_window')
  if (input.recurrence && !start) fail('recurrence_requires_schedule')
}
function validateEvent(input: Record<string, any>) {
  if (new Date(input.end) <= new Date(input.start)) fail('invalid_calendar_window')
  if (input.recurrence && input.recurrence.timezone !== input.timezone) fail('timezone_mismatch')
}
async function validateLinks(tx: Tx, userId: string, input: Record<string, any>, type?: 'task' | 'project', self?: string) {
  await reference(tx, userId, 'goal', input.goalId)
  await reference(tx, userId, 'project', input.projectId)
  if (type) await dependencies(tx, userId, type, input[type === 'task' ? 'dependsOnTaskIds' : 'dependsOnProjectIds'], self)
}

// Called inside the same transaction as the completed task. A unique occurrence
// key makes retries converge on the same next instance.
export async function advanceRecurringTask(tx: Tx, task: Snapshot) {
  const rule = recurrenceSchema.safeParse(task.recurrence)
  if (!rule.success || !task.scheduledStart || !task.scheduledEnd || task.archivedAt) return null
  const start = new Date(task.scheduledStart)
  const root = task.recurrenceSeriesId
    ? await tx.task.findFirst({ where: { id: task.recurrenceSeriesId, userId: task.userId }, select: { scheduledStart: true } }) : null
  const next = nextOccurrenceAfter(root?.scheduledStart ?? start, start, rule.data)
  if (!next) return null
  const seriesId = task.recurrenceSeriesId || task.id
  const key = `${seriesId}:${next.toISOString()}`
  const duration = new Date(task.scheduledEnd).getTime() - start.getTime()
  const due = task.dueDate && !Number.isNaN(Date.parse(task.dueDate))
    ? new Date(next.getTime() + Date.parse(task.dueDate) - start.getTime()).toISOString() : null
  const existing = await tx.task.findUnique({ where: { userId_recurrenceOccurrenceKey: { userId: task.userId, recurrenceOccurrenceKey: key } } })
  if (existing) return { task: existing, created: false }
  const nextTask = await tx.task.upsert({
    where: { userId_recurrenceOccurrenceKey: { userId: task.userId, recurrenceOccurrenceKey: key } },
    update: {},
    create: { userId: task.userId, title: task.title, priority: task.priority, status: 'todo',
      projectId: task.projectId, goalId: task.goalId, tags: task.tags, estimatedMinutes: task.estimatedMinutes,
      dependsOnTaskIds: task.dependsOnTaskIds, recurrence: json(rule.data), recurrenceSeriesId: seriesId,
      recurrenceOccurrenceKey: key, scheduledStart: next, scheduledEnd: new Date(next.getTime() + duration), dueDate: due },
  })
  return { task: nextTask, created: true }
}

export async function executePlanningOperation(tx: Tx, userId: string, operation: PlanningOperation, raw: unknown) {
  // Revalidate the stored payload at the point of execution.
  const p: Record<string, any> = planningOperations[operation].parse(raw)
  const undo: PlanningUndo = []
  const capture = async (type: Entity, id: string, before: Snapshot | null) => {
    const after = await snapshot(tx, userId, type, id)
    if (!after) return fail('resource_not_found')
    undo.push({ type, id, before, after })
  }
  let id: string
  switch (operation) {
    case 'create_routine': {
      await validateLinks(tx, userId, p)
      const { days, ...data } = p
      const row = await tx.routine.create({ data: { ...routineData(data), name: p.name, description: p.description,
        timeOfDay: p.timeOfDay, duration: p.duration, userId,
        days: { create: days.map((d: any, order: number) => ({ name: d.name, weekday: d.weekday, order,
          exercises: { create: d.exercises.map((e: any, index: number) => ({ ...e, order: index })) } })) } } })
      id = row.id; await capture('routine', id, null); break
    }
    case 'update_routine':
    case 'archive_routine':
    case 'set_routine_active':
    case 'create_routine_day':
    case 'update_routine_day':
    case 'reorder_routine_days':
    case 'create_routine_exercise':
    case 'update_routine_exercise':
    case 'remove_routine_exercise': {
      id = p.routineId ?? p.id
      const before = await begin(tx, userId, 'routine', id)
      if (operation === 'update_routine') {
        await validateLinks(tx, userId, p.changes)
        await tx.routine.update({ where: { id }, data: routineData(p.changes) })
      } else if (operation === 'archive_routine') {
        await tx.routine.update({ where: { id }, data: { archivedAt: new Date(), isActive: false } })
      } else if (operation === 'set_routine_active') {
        if (before.archivedAt && p.active) fail('resource_archived')
        await tx.routine.update({ where: { id }, data: { isActive: p.active } })
      } else if (operation === 'create_routine_day') {
        const order = await tx.routineDay.count({ where: { routineId: id } })
        await tx.routineDay.create({ data: { routineId: id, name: p.day.name, weekday: p.day.weekday, order,
          exercises: { create: p.day.exercises.map((e: any, index: number) => ({ ...e, order: index })) } } })
      } else if (operation === 'reorder_routine_days') {
        const current = before.days as Snapshot[]
        if (current.length !== p.dayIds.length || current.some((d) => !p.dayIds.includes(d.id))) fail('invalid_day_order')
        for (const [order, dayId] of (p.dayIds as string[]).entries()) {
          await tx.routineDay.updateMany({ where: { id: dayId, routineId: id }, data: { order } })
        }
      } else {
        const day = await tx.routineDay.findFirst({ where: { id: p.dayId, routineId: id } })
        if (!day) fail('day_not_found')
        if (operation === 'update_routine_day') {
          await tx.routineDay.update({ where: { id: p.dayId }, data: p.changes })
        } else if (operation === 'create_routine_exercise') {
          const order = await tx.routineExercise.count({ where: { dayId: p.dayId } })
          await tx.routineExercise.create({ data: { ...p.exercise, dayId: p.dayId, order } })
        } else {
          const exercise = await tx.routineExercise.findFirst({ where: { id: p.exerciseId, dayId: p.dayId } })
          if (!exercise) fail('exercise_not_found')
          if (operation === 'update_routine_exercise') await tx.routineExercise.update({ where: { id: p.exerciseId }, data: p.changes })
          else await tx.routineExercise.delete({ where: { id: p.exerciseId } })
        }
      }
      await capture('routine', id, before); break
    }
    case 'record_routine_session': {
      if (!(await tx.routine.findFirst({ where: { id: p.routineId, userId, archivedAt: null }, select: { id: true } }))) fail('resource_not_found')
      const row = await tx.workoutLog.create({ data: { routineId: p.routineId, date: new Date(p.date),
        duration: p.durationSeconds, completed: true, exercises: { create: p.exercises.map((e: any) => ({
          exerciseName: e.name, muscleGroup: e.muscleGroup, setsDone: e.setsDone, repsDone: e.repsDone, weight: e.weight, notes: e.notes,
        })) } } })
      id = row.id; await capture('workout', id, null); break
    }
    case 'create_scheduled_task': {
      await validateLinks(tx, userId, p, 'task'); validateTaskWindow(p)
      const row = await tx.task.create({ data: { ...taskData(p), title: p.title, status: p.status ?? 'todo',
        priority: p.priority ?? 'medium', userId, tags: JSON.stringify(p.tags ?? []) } })
      id = row.id; await capture('task', id, null); break
    }
    case 'update_scheduled_task':
    case 'archive_task': {
      id = p.id
      const before = await begin(tx, userId, 'task', id)
      if (operation === 'update_scheduled_task' && p.revision && new Date(before.updatedAt).toISOString() !== new Date(p.revision).toISOString()) fail('resource_changed')
      if (operation === 'archive_task') await tx.task.update({ where: { id }, data: { archivedAt: new Date() } })
      else {
        await validateLinks(tx, userId, p.changes, 'task', id)
        validateTaskWindow({ ...before, ...p.changes })
        const row = await tx.task.update({ where: { id }, data: taskData(p.changes) })
        if (before.status !== 'done' && row.status === 'done') {
          const next = await advanceRecurringTask(tx, row)
          // Existing occurrences may have been created by an earlier completion.
          // They must never be archived by a reversal of this operation.
          if (next?.created) await capture('task', next.task.id, null)
        }
      }
      await capture('task', id, before); break
    }
    case 'execute_day_plan':
    case 'reschedule_tasks': {
      for (const item of p.tasks) {
        const before = await begin(tx, userId, 'task', item.id)
        validateTaskWindow({ ...before, ...item })
        await tx.task.update({ where: { id: item.id }, data: { scheduledStart: new Date(item.scheduledStart), scheduledEnd: new Date(item.scheduledEnd) } })
        await capture('task', item.id, before)
      }
      id = p.tasks[0].id; break
    }
    case 'create_goal': {
      const row = await tx.goal.create({ data: { ...goalData(p), title: p.title, userId, status: p.status ?? 'active' } })
      id = row.id; await capture('goal', id, null); break
    }
    case 'update_goal':
    case 'archive_goal': {
      id = p.id
      const before = await begin(tx, userId, 'goal', id)
      await tx.goal.update({ where: { id }, data: operation === 'archive_goal' ? { archivedAt: new Date(), status: 'paused' } : goalData(p.changes) })
      await capture('goal', id, before); break
    }
    case 'create_project': {
      await validateLinks(tx, userId, p, 'project')
      const row = await tx.project.create({ data: { ...projectData(p), title: p.title, userId, description: p.description ?? '', tags: JSON.stringify(p.tags ?? []), status: p.status ?? 'not-started', priority: p.priority ?? 'medium' } })
      id = row.id; await capture('project', id, null); break
    }
    case 'update_project':
    case 'archive_project': {
      id = p.id
      const before = await begin(tx, userId, 'project', id)
      if (operation === 'update_project') await validateLinks(tx, userId, p.changes, 'project', id)
      await tx.project.update({ where: { id }, data: operation === 'archive_project' ? { archivedAt: new Date() } : projectData(p.changes) })
      await capture('project', id, before); break
    }
    case 'create_calendar_block': {
      validateEvent(p)
      const row = await tx.calendarEvent.create({ data: { ...calendarData(p), title: p.title,
        start: new Date(p.start), end: new Date(p.end), userId, source: 'novo' } })
      id = row.id; await capture('calendar', id, null); break
    }
    case 'update_calendar_block':
    case 'cancel_calendar_block': {
      id = p.id
      const before = await begin(tx, userId, 'calendar', id)
      if (before.source !== 'novo') fail('external_event_requires_provider')
      if (before.description?.startsWith('novo-task:')) fail('derived_resource')
      if (operation === 'update_calendar_block') validateEvent({ ...before, ...p.changes })
      await tx.calendarEvent.update({ where: { id }, data: operation === 'cancel_calendar_block' ? { cancelledAt: new Date() } : calendarData(p.changes) })
      await capture('calendar', id, before); break
    }
    case 'sync_calendar_block': return fail('external_dispatch_required')
    case 'sync_integration': return fail('external_dispatch_required')
    case 'update_checklist_item': {
      id = p.id
      const before = await snapshot(tx, userId, 'checklist', id)
      if (!before) return fail('resource_not_found')
      const changed = await tx.checklistItem.updateMany({ where: { id, userId, updatedAt: new Date(before.updatedAt) }, data: {
        ...p.changes, ...(p.changes.dueDate !== undefined ? { dueDate: p.changes.dueDate ? new Date(p.changes.dueDate) : null } : {}),
      } })
      if (changed.count !== 1) fail('resource_changed')
      await capture('checklist', id, before); break
    }
    case 'record_recommendation_outcome': {
      id = p.actionId
      const before = await snapshot(tx, userId, 'recommendation', id)
      if (!before || !canTransitionRecommendation(before.status, p.response)) return fail('invalid_recommendation_transition')
      const now = new Date()
      const status = ['helpful', 'unhelpful', 'intrusive'].includes(p.response) ? before.status : p.response
      const changed = await tx.recommendedAction.updateMany({ where: { id, userId, updatedAt: new Date(before.updatedAt) }, data: {
        status, statusAt: now, responseAt: now, lastActor: 'mcp',
        ...(p.response === 'started' ? { startedAt: now } : {}),
        ...(p.response === 'completed' ? { completedAt: now } : {}),
        ...(isTerminalRecommendationState(status) ? { terminalReason: p.reason ?? p.response } : {}),
      } })
      if (changed.count !== 1) fail('resource_changed')
      await tx.outcomeEvent.create({ data: { userId, planId: before.planId, recommendedActionId: id, type: p.response,
        metadata: { actor: 'mcp', ...(p.reason ? { reason: p.reason } : {}) } } })
      await capture('recommendation', id, before); break
    }
  }
  return { result: { resourceId: id!, affected: undo.length, resources: undo.map(({ type, id }) => ({ type, id })) }, undo }
}

const restoreFields: Record<Exclude<Entity, 'workout'>, string[]> = {
  routine: ['name', 'description', 'timeOfDay', 'duration', 'isActive', 'scheduledTime', 'daysOfWeek', 'objective', 'frequency', 'level', 'tempo', 'method', 'planningDetails', 'archivedAt', 'projectId', 'goalId'],
  task: ['title', 'status', 'priority', 'dueDate', 'projectId', 'goalId', 'scheduledStart', 'scheduledEnd', 'estimatedMinutes', 'recurrence', 'recurrenceSeriesId', 'recurrenceOccurrenceKey', 'dependsOnTaskIds', 'archivedAt', 'tags', 'scheduledHour', 'scheduledReason'],
  project: ['title', 'description', 'status', 'priority', 'startDate', 'dueDate', 'progress', 'tags', 'notes', 'archivedAt', 'goalId', 'dependsOnProjectIds'],
  goal: ['title', 'description', 'status', 'timeframe', 'deadline', 'priority', 'progress', 'milestones', 'metrics', 'archivedAt'],
  calendar: ['title', 'description', 'start', 'end', 'allDay', 'recurrence', 'timezone', 'cancelledAt'],
  checklist: ['completed', 'priority', 'dueDate'],
  recommendation: ['status', 'statusAt', 'responseAt', 'startedAt', 'completedAt', 'terminalReason', 'lastActor'],
}

export async function revertPlanningOperation(tx: Tx, userId: string, undo: PlanningUndo) {
  // Check every affected resource before changing any of them.
  for (const entry of undo) {
    const current = await snapshot(tx, userId, entry.type, entry.id)
    if (stableSnapshot(current) !== stableSnapshot(entry.after)) fail('resource_changed')
  }
  for (const entry of [...undo].reverse()) {
    const { type, id, before } = entry
    if (type === 'workout') {
      await tx.workoutLog.delete({ where: { id } }); continue
    }
    if (type === 'checklist' || type === 'recommendation') {
      if (!before) return fail('reversal_unavailable')
      const data = Object.fromEntries(restoreFields[type].map((key) => [key, before[key]]))
      if (type === 'checklist') await tx.checklistItem.update({ where: { id }, data })
      else {
        const previous = new Set((before.outcomes as Snapshot[]).map((o) => o.id))
        const added = (entry.after.outcomes as Snapshot[]).filter((o) => !previous.has(o.id)).map((o) => o.id)
        await tx.outcomeEvent.deleteMany({ where: { id: { in: added }, userId, recommendedActionId: id } })
        await tx.recommendedAction.update({ where: { id }, data })
      }
      continue
    }
    await begin(tx, userId, type, id)
    if (!before) {
      const archivedAt = new Date()
      if (type === 'routine') await tx.routine.update({ where: { id }, data: { archivedAt, isActive: false } })
      else if (type === 'task') await tx.task.update({ where: { id }, data: { archivedAt } })
      else if (type === 'project') await tx.project.update({ where: { id }, data: { archivedAt } })
      else if (type === 'goal') await tx.goal.update({ where: { id }, data: { archivedAt, status: 'paused' } })
      else await tx.calendarEvent.update({ where: { id }, data: { cancelledAt: archivedAt } })
      continue
    }
    const data: Record<string, any> = {}
    for (const key of restoreFields[type]) {
      const value = before[key]
      data[key] = ['planningDetails', 'recurrence', 'milestones', 'metrics'].includes(key) ? json(value ?? null) : value
    }
    if (type === 'routine') {
      await tx.routine.update({ where: { id }, data })
      await tx.routineDay.deleteMany({ where: { routineId: id } })
      for (const day of before.days as Snapshot[]) {
        await tx.routineDay.create({ data: { id: day.id, routineId: id, name: day.name, weekday: day.weekday, order: day.order,
          exercises: { create: (day.exercises as Snapshot[]).map((e) => ({ id: e.id, name: e.name, muscleGroup: e.muscleGroup,
            sets: e.sets, reps: e.reps, tempo: e.tempo, notes: e.notes, order: e.order })) } } })
      }
    } else if (type === 'task') await tx.task.update({ where: { id }, data })
    else if (type === 'project') await tx.project.update({ where: { id }, data })
    else if (type === 'goal') await tx.goal.update({ where: { id }, data })
    else await tx.calendarEvent.update({ where: { id }, data })
  }
}

/** Read committed resources back after the write transaction has completed. */
export async function verifyPlanningPersistence(tx: Tx, userId: string, entries: PlanningUndo) {
  for (const entry of entries) {
    const current = await snapshot(tx, userId, entry.type, entry.id)
    if (!current || stableSnapshot(current) !== stableSnapshot(entry.after)) return false
  }
  return entries.length > 0
}
