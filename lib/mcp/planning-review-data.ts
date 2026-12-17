import { prisma } from '@/lib/prisma'

const references: Record<string, string> = {
  routineId: 'routine', dayId: 'day', exerciseId: 'exercise', projectId: 'project', goalId: 'goal',
  actionId: 'recommendation', dependsOnTaskIds: 'task', dependsOnProjectIds: 'project', dayIds: 'day',
}

export async function loadPlanningNames(userId: string, actions: { operation: string; payload: unknown }[]) {
  const ids: Record<string, Set<string>> = {}
  function add(kind: string, value: unknown) {
    if (Array.isArray(value)) { value.forEach(v => add(kind, v)); return }
    if (typeof value === 'string') (ids[kind] ??= new Set()).add(value)
  }
  for (const action of actions) {
    const op = action.operation
    const target = op.includes('routine') ? 'routine' : op.includes('task') ? 'task' : op.includes('project') ? 'project'
      : op.includes('goal') ? 'goal' : op.includes('calendar') ? 'calendar' : op === 'update_checklist_item' ? 'checklist' : 'recommendation'
    function visit(v: unknown) {
      if (Array.isArray(v)) { v.forEach(visit); return }
      if (!v || typeof v !== 'object') return
      for (const [key, value] of Object.entries(v)) {
        if (key === 'id') add(target, value)
        else if (references[key]) add(references[key], value)
        else visit(value)
      }
    }
    visit(action.payload)
  }
  const list = (kind: string) => [...(ids[kind] ?? [])]
  const names: Record<string, string> = {}
  const put = (kind: string, rows: { id: string; label: string }[]) => rows.forEach(r => { names[kind + ':' + r.id] = r.label })
  const [routines, tasks, projects, goals, events, checklist, recommendations, days, exercises] = await Promise.all([
    list('routine').length ? prisma.routine.findMany({ where: { userId, id: { in: list('routine') } }, select: { id: true, name: true } }) : [],
    list('task').length ? prisma.task.findMany({ where: { userId, id: { in: list('task') } }, select: { id: true, title: true } }) : [],
    list('project').length ? prisma.project.findMany({ where: { userId, id: { in: list('project') } }, select: { id: true, title: true } }) : [],
    list('goal').length ? prisma.goal.findMany({ where: { userId, id: { in: list('goal') } }, select: { id: true, title: true } }) : [],
    list('calendar').length ? prisma.calendarEvent.findMany({ where: { userId, id: { in: list('calendar') } }, select: { id: true, title: true } }) : [],
    list('checklist').length ? prisma.checklistItem.findMany({ where: { userId, id: { in: list('checklist') } }, select: { id: true, text: true } }) : [],
    list('recommendation').length ? prisma.recommendedAction.findMany({ where: { userId, id: { in: list('recommendation') } }, select: { id: true, title: true } }) : [],
    list('day').length ? prisma.routineDay.findMany({ where: { id: { in: list('day') }, routine: { userId } }, select: { id: true, name: true } }) : [],
    list('exercise').length ? prisma.routineExercise.findMany({ where: { id: { in: list('exercise') }, day: { routine: { userId } } }, select: { id: true, name: true } }) : [],
  ])
  put('routine', routines.map(r => ({ id: r.id, label: r.name })))
  for (const [kind, rows] of [['task', tasks], ['project', projects], ['goal', goals], ['calendar', events], ['recommendation', recommendations]] as const)
    put(kind, rows.map(r => ({ id: r.id, label: r.title })))
  put('checklist', checklist.map(r => ({ id: r.id, label: r.text })))
  put('day', days.map(r => ({ id: r.id, label: r.name })))
  put('exercise', exercises.map(r => ({ id: r.id, label: r.name })))
  return names
}


export async function validateReviewedPlanningAction(userId: string, id: string) {
  const { PlanningError } = await import('./planning-executor')
  const { planningOperations } = await import('./planning-contracts')
  const { describePlanningAction } = await import('./planning-presentation')
  const row = await prisma.mcpActionProposal.findFirst({ where: { id, userId } })
  if (!row) throw new PlanningError('proposal_not_found')
  if (row.status === 'applied') return
  if (!Object.prototype.hasOwnProperty.call(planningOperations, row.operation)) throw new PlanningError('invalid_proposal')
  const names = await loadPlanningNames(userId, [row])
  if (!describePlanningAction(row.operation, row.payload, names).complete) throw new PlanningError('incomplete_review')
}
