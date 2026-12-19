import type { ChecklistItem } from '@/types/checklist'
import { taskDeadlineMs } from '@/lib/planning/task-deadline'

export type NowTask = {
  id: string
  title: string
  priority: string
  status?: string
  dueDate?: string | null
  scheduledStart?: string | null
  scheduledEnd?: string | null
  estimatedMinutes?: number | null
  manual?: boolean
}

const priority: Record<string, number> = { high: 0, medium: 1, low: 2 }

function classify(task: NowTask, now: number) {
  const due = taskDeadlineMs(task.dueDate)
  const start = Date.parse(task.scheduledStart ?? '')
  const end = Date.parse(task.scheduledEnd ?? '')
  const active = start <= now && now < end
  const upcoming = now < start && start < end
  const soon = upcoming && start - now <= 60 * 60_000
  const overdue = due < now
  const today = Number.isFinite(due) && new Date(due).toDateString() === new Date(now).toDateString()
  const rank = active ? 0 : task.status === 'in-progress' ? 1 : overdue ? 2 : today ? 3
    : soon ? 4 : upcoming ? 7 : task.priority === 'high' ? 5 : 6
  const label = active ? 'En tu horario' : task.status === 'in-progress' ? 'En curso'
    : overdue ? 'Vencida' : today ? 'Vence hoy' : upcoming ? 'Próximo bloque'
    : task.priority === 'high' ? 'Alta prioridad' : 'Pendiente'
  return { task, rank, label, overdue, active, upcoming, due, start, end, urgent: rank <= 5 }
}

export function selectNowTask(rows: NowTask[], checklist: ChecklistItem[], now: number) {
  // A linked checklist item is a mirror. Only the canonical open task can
  // supply its status and current schedule, even if the mirror is stale.
  const manual: NowTask[] = checklist.filter(item => !item.completed && !item.taskId && !item.task?.id)
    .map(item => ({ id: item.id, title: item.text, priority: item.priority, dueDate: item.dueDate, manual: true }))
  const candidates = [...rows, ...manual]
    .filter(task => task.id && task.title?.trim() && (!task.status || ['todo', 'in-progress'].includes(task.status)))
    .map(task => classify(task, now))
  return candidates.sort((a, b) => a.rank - b.rank ||
    ((a.rank === 4 || a.rank === 7) ? a.start - b.start : 0) ||
    (priority[a.task.priority] ?? 3) - (priority[b.task.priority] ?? 3) ||
    (Number.isFinite(a.due) ? a.due : Infinity) - (Number.isFinite(b.due) ? b.due : Infinity) ||
    a.task.id.localeCompare(b.task.id))[0] ?? null
}

// Local time tints the moving light even when the decision is unchanged.
// The other two colors encode the reason, which is also shown in text.
const dayparts = {
  morning: ['#ff9849', '#ffcc61', '#ff7b68'],
  day: ['#00b894', '#52deac', '#35b6e8'],
  evening: ['#e86573', '#ff9962', '#cc6feb'],
  night: ['#7059ed', '#a98bff', '#4b78ed'],
}
const tones = {
  paused: ['#8793a7', '#afbac4'],
  overdue: ['#ed4a52', '#ff8543'],
  attention: ['#fc8e24', '#ffd154'],
  focus: ['#5b4bf0', '#a259ff'],
  current: ['#009e80', '#51e5af'],
  recovery: ['#ce69bf', '#fb90a5'],
  signal: ['#147edd', '#49c6fa'],
}
export type NowTone = keyof typeof tones | 'rhythm'
export function nowPalette(hour: number, tone: NowTone) {
  const period: keyof typeof dayparts = hour < 5 || hour >= 21 ? 'night' : hour < 11 ? 'morning' : hour < 17 ? 'day' : 'evening'
  const [primary, secondary] = tone === 'rhythm' ? dayparts[period] : tones[tone]
  return { period, primary, secondary, accent: tone === 'paused' ? '#9ba6b4' : dayparts[period][2] }
}
