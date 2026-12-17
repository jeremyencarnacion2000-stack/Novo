import type { PlanningTask } from './context'

export function taskDuration(task: Pick<PlanningTask, 'estimatedMinutes' | 'scheduledStart' | 'scheduledEnd'>) {
  if (task.estimatedMinutes && task.estimatedMinutes > 0) return { minutes: task.estimatedMinutes, source: 'estimate' as const }
  if (!task.scheduledStart || !task.scheduledEnd) return null
  const minutes = (+task.scheduledEnd - +task.scheduledStart) / 60000
  // Do not silently round or infer a duration from a broken interval.
  return Number.isInteger(minutes) && minutes > 0 && minutes <= 10080 ? { minutes, source: 'schedule' as const } : null
}
