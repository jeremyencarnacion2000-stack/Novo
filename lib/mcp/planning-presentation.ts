import type { PlanningOperation } from './planning-contracts'

const titles: Record<PlanningOperation, string> = {
  create_routine: 'Crear rutina', update_routine: 'Actualizar rutina', archive_routine: 'Archivar rutina',
  set_routine_active: 'Cambiar estado de rutina', create_routine_day: 'Añadir día a rutina',
  update_routine_day: 'Actualizar día de rutina', reorder_routine_days: 'Reordenar días de rutina',
  create_routine_exercise: 'Añadir ejercicio', update_routine_exercise: 'Actualizar ejercicio',
  remove_routine_exercise: 'Quitar ejercicio', record_routine_session: 'Registrar sesión de rutina',
  create_scheduled_task: 'Crear tarea', update_scheduled_task: 'Actualizar tarea', archive_task: 'Archivar tarea',
  reschedule_tasks: 'Reprogramar tareas', execute_day_plan: 'Aplicar plan del día',
  create_goal: 'Crear objetivo', update_goal: 'Actualizar objetivo', archive_goal: 'Archivar objetivo',
  create_project: 'Crear proyecto', update_project: 'Actualizar proyecto', archive_project: 'Archivar proyecto',
  create_calendar_block: 'Crear bloque de calendario', update_calendar_block: 'Actualizar bloque de calendario',
  cancel_calendar_block: 'Cancelar bloque de calendario', sync_calendar_block: 'Sincronizar con Google Calendar',
  update_checklist_item: 'Actualizar elemento de lista', record_recommendation_outcome: 'Registrar resultado de recomendación',
  sync_integration: 'Sincronizar integración',
}

const labels: Record<string, string> = {
  title: 'Título', name: 'Nombre', description: 'Descripción', priority: 'Prioridad', status: 'Estado',
  dueDate: 'Fecha límite', scheduledStart: 'Inicio programado', scheduledEnd: 'Fin programado',
  estimatedMinutes: 'Duración estimada', recurrence: 'Recurrencia', tags: 'Etiquetas',
  active: 'Activa', isActive: 'Activa', timeOfDay: 'Momento del día', duration: 'Duración',
  scheduledTime: 'Hora programada', daysOfWeek: 'Días de la semana', objective: 'Objetivo',
  frequency: 'Frecuencia', level: 'Nivel', tempo: 'Ritmo', method: 'Método', planningDetails: 'Planificación',
  intensity: 'Intensidad', restSeconds: 'Descanso (segundos)', progression: 'Progresión',
  periodization: 'Periodización', days: 'Días', day: 'Día', weekday: 'Día de la semana',
  exercises: 'Ejercicios', exercise: 'Ejercicio', muscleGroup: 'Grupo muscular', sets: 'Series',
  reps: 'Repeticiones', notes: 'Notas', date: 'Fecha', durationSeconds: 'Duración (segundos)',
  setsDone: 'Series realizadas', repsDone: 'Repeticiones realizadas', weight: 'Peso',
  timeframe: 'Período', deadline: 'Fecha límite', progress: 'Progreso', milestones: 'Hitos',
  metrics: 'Métricas', completed: 'Completado', target: 'Meta', current: 'Actual', unit: 'Unidad',
  startDate: 'Fecha de inicio', start: 'Inicio', end: 'Fin', timezone: 'Zona horaria',
  allDay: 'Todo el día', interval: 'Intervalo', weekdays: 'Días de la semana', until: 'Hasta',
  response: 'Resultado', reason: 'Motivo', provider: 'Servicio', revision: 'Fecha de revisión',
}
const refs: Record<string, string> = { routineId: 'routine', dayId: 'day', exerciseId: 'exercise',
  projectId: 'project', goalId: 'goal', actionId: 'recommendation',
  dependsOnTaskIds: 'task', dependsOnProjectIds: 'project', dayIds: 'day' }
const refLabels: Record<string, string> = { routine: 'Rutina', day: 'Día', exercise: 'Ejercicio',
  project: 'Proyecto', goal: 'Objetivo', recommendation: 'Recomendación', task: 'Tarea',
  calendar: 'Bloque', checklist: 'Elemento' }
const values: Record<string, string> = {
  low: 'Baja', medium: 'Media', high: 'Alta', 'very-high': 'Muy alta', moderate: 'Moderada',
  todo: 'Pendiente', 'in-progress': 'En curso', done: 'Hecho', active: 'Activo', completed: 'Completado',
  paused: 'En pausa', 'not-started': 'Sin iniciar', 'on-hold': 'En espera', cancelled: 'Cancelado',
  month: 'Mes', quarter: 'Trimestre', year: 'Año', morning: 'Mañana', afternoon: 'Tarde',
  evening: 'Noche', anytime: 'Cualquier momento', daily: 'Diaria', weekly: 'Semanal', monthly: 'Mensual',
  monday: 'Lunes', tuesday: 'Martes', wednesday: 'Miércoles', thursday: 'Jueves',
  friday: 'Viernes', saturday: 'Sábado', sunday: 'Domingo',
}

function safeText(value: string): boolean {
  const text = value.trim()
  return !/^[\[{]/.test(text) && !/\b(?:select\s+[\s\S]+?\s+from|insert\s+into|delete\s+from|update\s+\S+\s+set|alter\s+table|drop\s+table)\b/i.test(text)
}

export function describePlanningAction(operation: string, raw: unknown, names: Record<string, string> = {}) {
  const fields: { label: string; value: string }[] = []
  let complete = Object.prototype.hasOwnProperty.call(titles, operation)
  const op = operation as PlanningOperation
  const target = operation.includes('routine') ? 'routine' : operation.includes('task') ? 'task'
    : operation.includes('project') ? 'project' : operation.includes('goal') ? 'goal'
    : operation.includes('calendar') ? 'calendar' : operation === 'update_checklist_item' ? 'checklist' : 'recommendation'
  function addRef(kind: string, id: unknown, label?: string) {
    const name = typeof id === 'string' ? names[kind + ':' + id] : undefined
    if (!name || !safeText(name)) { complete = false; return }
    fields.push({ label: label ?? refLabels[kind] ?? 'Elemento', value: name })
  }
  function walk(value: unknown, key = '', prefix = '') {
    if (key === 'changes') { if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value)) walk(v, k, prefix)
    } else complete = false
      return
    }
    if (key === 'id') { addRef(target, value, prefix || undefined); return }
    if (refs[key]) {
      if (Array.isArray(value)) value.forEach(v => addRef(refs[key], v, prefix || undefined))
      else if (value !== null) addRef(refs[key], value, prefix || undefined)
      else fields.push({ label: labels[key] ?? refLabels[refs[key]], value: 'Sin vínculo' })
      return
    }
    if (key === 'tasks' && Array.isArray(value)) {
      value.forEach((task, i) => walk(task, '', 'Tarea ' + (i + 1)))
      return
    }
    if (!key && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value)) walk(v, k, prefix)
      return
    }
    if (!labels[key]) { complete = false; return }
    const label = prefix ? prefix + ' · ' + labels[key] : labels[key]
    if (value === null) { fields.push({ label, value: 'Sin valor' }); return }
    if (Array.isArray(value)) {
      if (value.every(v => typeof v === 'string' || typeof v === 'number')) {
        if (value.some(v => typeof v === 'string' && !safeText(v))) { complete = false; return }
        fields.push({ label, value: value.map(v => values[String(v)] ?? String(v)).join(', ') || 'Ninguno' })
      } else value.forEach((v, i) => walk(v, '', label + ' ' + (i + 1)))
      return
    }
    if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value as object)) walk(v, k, label)
      return
    }
    if (typeof value === 'string' && !safeText(value)) { complete = false; return }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') { complete = false; return }
    const display = typeof value === 'boolean' ? (value ? 'Sí' : 'No')
      : key === 'estimatedMinutes' ? value + ' min'
      : typeof value === 'string' ? (['priority', 'status', 'timeOfDay', 'timeframe', 'frequency', 'weekday', 'intensity'].includes(key) ? values[value] ?? value : value) : String(value)
    fields.push({ label, value: display })
  }
  walk(raw)
  return { title: titles[op] ?? 'Cambio de planificación', fields, complete }
}
