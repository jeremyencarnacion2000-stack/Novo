import { z } from 'zod'
import { instantSchema, recurrenceSchema, timezoneSchema, weekdays } from '@/lib/planning/schedule'

const id = z.string().min(1).max(128)
const title = z.string().trim().min(1).max(500)
const text = z.string().max(5000).nullable().optional()
const priority = z.enum(['low', 'medium', 'high'])
const ids = z.array(id).max(50).refine((v) => new Set(v).size === v.length, 'Duplicate IDs')
const exercise = z.object({
  name: title, muscleGroup: z.string().trim().min(1).max(100), sets: z.number().int().min(1).max(100),
  reps: z.string().min(1).max(100), tempo: text, notes: text,
}).strict()
const day = z.object({
  name: title, weekday: z.enum(weekdays).nullable().optional(),
  exercises: z.array(exercise).max(100).default([]),
}).strict()
const details = z.object({
  intensity: z.enum(['low', 'moderate', 'high', 'very-high']).optional(),
  restSeconds: z.number().int().min(0).max(86400).optional(),
  progression: text, periodization: text,
}).strict().nullable().optional()
const routine = z.object({
  name: title, description: z.string().max(5000).default(''),
  timeOfDay: z.enum(['morning', 'afternoon', 'evening', 'anytime']).default('anytime'),
  duration: z.number().int().min(1).max(1440),
  scheduledTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  daysOfWeek: z.array(z.enum(weekdays)).max(7).optional(),
  isActive: z.boolean().optional(), objective: text, frequency: text, level: text, tempo: text, method: text,
  planningDetails: details, projectId: id.nullable().optional(), goalId: id.nullable().optional(),
})
const task = z.object({
  title, priority: priority.optional(), status: z.enum(['todo', 'in-progress', 'done']).optional(),
  dueDate: instantSchema.nullable().optional(), scheduledStart: instantSchema.nullable().optional(),
  scheduledEnd: instantSchema.nullable().optional(), estimatedMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  recurrence: recurrenceSchema.nullable().optional(), projectId: id.nullable().optional(), goalId: id.nullable().optional(),
  dependsOnTaskIds: ids.optional(), tags: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
})
const milestone = z.object({ title, dueDate: instantSchema.optional(), completed: z.boolean().default(false) }).strict()
const metric = z.object({ name: title, target: z.number().finite(), current: z.number().finite(), unit: z.string().max(80).optional() }).strict()
const goal = z.object({
  title, description: text, status: z.enum(['active', 'completed', 'paused']).optional(),
  timeframe: z.enum(['month', 'quarter', 'year']).optional(), deadline: instantSchema.nullable().optional(),
  priority: priority.optional(), progress: z.number().min(0).max(100).optional(),
  milestones: z.array(milestone).max(100).optional(), metrics: z.array(metric).max(100).optional(),
})
const project = z.object({
  title, description: z.string().max(5000).optional(), status: z.enum(['not-started', 'in-progress', 'completed', 'on-hold', 'cancelled']).optional(),
  priority: priority.optional(), startDate: instantSchema.nullable().optional(), dueDate: instantSchema.nullable().optional(),
  progress: z.number().min(0).max(100).optional(), tags: z.array(z.string().max(80)).max(30).optional(),
  goalId: id.nullable().optional(), dependsOnProjectIds: ids.optional(),
})
const event = z.object({
  title: z.string().trim().min(1).max(200), description: text, start: instantSchema, end: instantSchema,
  timezone: timezoneSchema, allDay: z.boolean().optional(), recurrence: recurrenceSchema.nullable().optional(),
})
const updates = <T extends z.ZodRawShape>(shape: T) => z.object(shape).partial().strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'At least one change is required')

export const planningOperations = {
  create_routine: routine.extend({ days: z.array(day).max(50).default([]) }).strict(),
  update_routine: z.object({ id, changes: updates(routine.shape) }).strict(),
  archive_routine: z.object({ id }).strict(),
  set_routine_active: z.object({ id, active: z.boolean() }).strict(),
  create_routine_day: z.object({ routineId: id, day }).strict(),
  update_routine_day: z.object({ routineId: id, dayId: id, changes: updates(day.omit({ exercises: true }).shape) }).strict(),
  reorder_routine_days: z.object({ routineId: id, dayIds: ids }).strict(),
  create_routine_exercise: z.object({ routineId: id, dayId: id, exercise }).strict(),
  update_routine_exercise: z.object({ routineId: id, dayId: id, exerciseId: id, changes: updates(exercise.shape) }).strict(),
  remove_routine_exercise: z.object({ routineId: id, dayId: id, exerciseId: id }).strict(),
  record_routine_session: z.object({
    routineId: id, date: instantSchema, durationSeconds: z.number().int().min(1).max(86400),
    exercises: z.array(z.object({ name: title, muscleGroup: text, setsDone: z.number().int().min(0).max(100),
      repsDone: text, weight: z.number().finite().min(0).nullable().optional(), notes: text }).strict()).max(100).default([]),
  }).strict(),
  create_scheduled_task: task.extend({ title }).strict(),
  update_scheduled_task: z.object({ id, changes: updates(task.shape), revision: instantSchema.optional() }).strict(),
  archive_task: z.object({ id }).strict(),
  reschedule_tasks: z.object({ tasks: z.array(z.object({ id, scheduledStart: instantSchema, scheduledEnd: instantSchema }).strict()).min(1).max(50)
    .refine((v) => new Set(v.map((x) => x.id)).size === v.length, 'Duplicate task IDs') }).strict(),
  execute_day_plan: z.object({ tasks: z.array(z.object({ id, scheduledStart: instantSchema, scheduledEnd: instantSchema }).strict()).min(1).max(50)
    .refine((v) => new Set(v.map((x) => x.id)).size === v.length, 'Duplicate task IDs') }).strict(),
  create_goal: goal.extend({ title }).strict(),
  update_goal: z.object({ id, changes: updates(goal.shape) }).strict(),
  archive_goal: z.object({ id }).strict(),
  create_project: project.extend({ title }).strict(),
  update_project: z.object({ id, changes: updates(project.shape) }).strict(),
  archive_project: z.object({ id }).strict(),
  create_calendar_block: event.strict(),
  update_calendar_block: z.object({ id, changes: updates(event.shape) }).strict(),
  cancel_calendar_block: z.object({ id }).strict(),
  sync_calendar_block: z.object({ id, revision: instantSchema }).strict(),
  update_checklist_item: z.object({ id, changes: updates({
    completed: z.boolean(), priority, dueDate: instantSchema.nullable(),
  }) }).strict(),
  record_recommendation_outcome: z.object({
    actionId: id, response: z.enum(['accepted', 'started', 'completed', 'postponed', 'abandoned', 'failed', 'dismissed', 'helpful', 'unhelpful', 'intrusive']),
    reason: z.enum(['lack_of_time', 'too_large', 'external_dependency', 'priority_changed', 'incorrect_recommendation', 'insufficient_information', 'technical_problem', 'other']).optional(),
  }).strict(),
  sync_integration: z.object({ provider: z.enum(['notion', 'todoist', 'slack', 'gcal', 'github', 'all']) }).strict(),
} as const
export type PlanningOperation = keyof typeof planningOperations

export function scopeForOperation(op: PlanningOperation): string {
  if (op === 'execute_day_plan') return 'dayplan:execute'
  if (op === 'sync_calendar_block') return 'calendar:google:write'
  if (op === 'update_checklist_item') return 'tasks:write'
  if (op === 'record_recommendation_outcome') return 'recommendations:update'
  if (op === 'sync_integration') return 'integrations:write'
  if (op.includes('routine')) return 'routines:write'
  if (op.includes('task')) return 'tasks:write'
  if (op.includes('goal')) return 'goals:write'
  if (op.includes('project')) return 'projects:write'
  return 'calendar:write'
}

export function requiredScopesForOperation(op: PlanningOperation): string[] {
  if (op === 'execute_day_plan') return ['dayplan:execute', 'tasks:write']
  return op === 'record_recommendation_outcome' ? ['recommendations:update', 'activity:write'] : [scopeForOperation(op)]
}
