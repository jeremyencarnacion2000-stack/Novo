import type { Prisma } from '@prisma/client'
import type { PlanningBatchItem } from './planning-batch-contract'

// Exact-name matches are warnings for recovered creates, not proof of identity.
export async function planningRecoveryConflicts(tx: Prisma.TransactionClient, userId: string, items: PlanningBatchItem[]) {
  const values = items.map((item, index) => ({ index, operation: item.operation, payload: item.payload as Record<string, unknown> }))
  const names = (op: string, key: string) => values.filter(v => v.operation === op && typeof v.payload[key] === 'string').map(v => v.payload[key] as string)
  const routineNames = names('create_routine', 'name'), goalNames = names('create_goal', 'title')
  const projectNames = names('create_project', 'title'), taskNames = names('create_scheduled_task', 'title')
  const eventNames = names('create_calendar_block', 'title')
  const [routines, goals, projects, tasks, events] = await Promise.all([
    routineNames.length ? tx.routine.findMany({ where: { userId, archivedAt: null, name: { in: routineNames, mode: 'insensitive' } }, select: { name: true } }) : [],
    goalNames.length ? tx.goal.findMany({ where: { userId, archivedAt: null, title: { in: goalNames, mode: 'insensitive' } }, select: { title: true } }) : [],
    projectNames.length ? tx.project.findMany({ where: { userId, archivedAt: null, title: { in: projectNames, mode: 'insensitive' } }, select: { title: true } }) : [],
    taskNames.length ? tx.task.findMany({ where: { userId, archivedAt: null, title: { in: taskNames, mode: 'insensitive' } }, select: { title: true } }) : [],
    eventNames.length ? tx.calendarEvent.findMany({ where: { userId, cancelledAt: null, title: { in: eventNames, mode: 'insensitive' } }, select: { title: true, start: true } }) : [],
  ])
  const norm = (s: unknown) => typeof s === 'string' ? s.trim().toLocaleLowerCase('en-US') : ''
  const matches = new Set<number>()
  for (const { index, operation, payload: p } of values) {
    const list = operation === 'create_routine' ? routines.map(r => r.name) : operation === 'create_goal' ? goals.map(r => r.title)
      : operation === 'create_project' ? projects.map(r => r.title) : operation === 'create_scheduled_task' ? tasks.map(r => r.title) : []
    if (list.some(n => norm(n) === norm(p.name ?? p.title)) || (operation === 'create_calendar_block' &&
      events.some(e => norm(e.title) === norm(p.title) && +e.start === Date.parse(String(p.start))))) matches.add(index)
  }
  return matches
}
