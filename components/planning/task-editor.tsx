'use client'

import { useEffect, useState } from 'react'

type Item = { id: string; title: string }
type Task = Item & { scheduledStart: string | null; scheduledEnd: string | null; dueDate: string | null;
  estimatedMinutes: number | null; recurrence: null | { frequency: string; interval: number; timezone: string; weekdays?: string[]; until?: string };
  projectId: string | null; goalId: string | null; dependsOnTaskIds: string[] }
function local(v: string | null | undefined) {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(+d)) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}
export function TaskEditor({ timezone, prepare }: { timezone: string; prepare: (operation: string, payload: unknown) => Promise<void> }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [projects, setProjects] = useState<Item[]>([])
  const [goals, setGoals] = useState<Item[]>([])
  const [id, setId] = useState('')
  const [start, setStart] = useState(''), [end, setEnd] = useState(''), [due, setDue] = useState('')
  const [minutes, setMinutes] = useState(''), [frequency, setFrequency] = useState('none'), [interval, setIntervalValue] = useState(1)
  const [zone, setZone] = useState(timezone), [until, setUntil] = useState('')
  const [project, setProject] = useState(''), [goal, setGoal] = useState(''), [dependencies, setDependencies] = useState<string[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    Promise.all(['/api/tasks', '/api/projects', '/api/goals?limit=100'].map(async url => {
      const r = await fetch(url, { signal: controller.signal }); if (!r.ok) throw new Error(); return r.json()
    })).then(([t, p, g]) => { setTasks(t); setProjects(p); setGoals(g) })
      .catch(() => { if (!controller.signal.aborted) setError('No se pudieron cargar las opciones.') })
    return () => controller.abort()
  }, [])
  function select(value: string) {
    setId(value); setError('')
    const t = tasks.find(x => x.id === value)
    setStart(local(t?.scheduledStart)); setEnd(local(t?.scheduledEnd)); setDue(local(t?.dueDate))
    setMinutes(t?.estimatedMinutes ? String(t.estimatedMinutes) : '')
    setFrequency(t?.recurrence?.frequency ?? 'none'); setIntervalValue(t?.recurrence?.interval ?? 1)
    setZone(t?.recurrence?.timezone ?? timezone); setUntil(local(t?.recurrence?.until))
    setProject(t?.projectId ?? ''); setGoal(t?.goalId ?? ''); setDependencies(t?.dependsOnTaskIds ?? [])
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError('')
    try {
      const iso = (v: string) => v ? new Date(v).toISOString() : null
      if (Boolean(start) !== Boolean(end) || (start && end && end <= start) || (frequency !== 'none' && !start)) throw new Error()
      const original = tasks.find(t => t.id === id)
      if (!original) throw new Error()
      const previous = original.recurrence
      const recurrence = frequency === 'none' ? null : { frequency, interval, timezone: zone,
        ...(frequency === 'weekly' && previous?.frequency === 'weekly' && previous.weekdays ? { weekdays: previous.weekdays } : {}),
        ...(until ? { until: iso(until) } : {}) }
      const changes: Record<string, unknown> = {}
      if (start !== local(original.scheduledStart)) changes.scheduledStart = iso(start)
      if (end !== local(original.scheduledEnd)) changes.scheduledEnd = iso(end)
      if (due !== local(original.dueDate)) changes.dueDate = iso(due)
      if (minutes !== (original.estimatedMinutes ? String(original.estimatedMinutes) : '')) changes.estimatedMinutes = minutes ? Number(minutes) : null
      if (frequency !== (previous?.frequency ?? 'none') || interval !== (previous?.interval ?? 1) ||
        zone !== (previous?.timezone ?? timezone) || until !== local(previous?.until)) changes.recurrence = recurrence
      if (project !== (original.projectId ?? '')) changes.projectId = project || null
      if (goal !== (original.goalId ?? '')) changes.goalId = goal || null
      if (JSON.stringify([...dependencies].sort()) !== JSON.stringify([...original.dependsOnTaskIds].sort())) changes.dependsOnTaskIds = dependencies
      if (!Object.keys(changes).length) { setError('No hay cambios para revisar.'); return }
      await prepare('update_scheduled_task', { id, changes })
    } catch { setError('Revisa las fechas y la recurrencia.') }
  }
  return <section className="space-y-4 rounded-2xl border p-5">
    <h2 className="text-xl font-semibold">Horario de una tarea</h2>
    <label className="block">Tarea <select className="ml-3 rounded border bg-background p-2" value={id} onChange={e => select(e.target.value)}>
      <option value="">Seleccionar</option>{tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
    </select></label>
    {id && <form onSubmit={submit} className="space-y-3">
      {([['Inicio', start, setStart], ['Fin', end, setEnd], ['Fecha límite', due, setDue]] as const).map(([label, value, set]) =>
        <label key={label} className="block">{label} <input type="datetime-local" value={value} onChange={e => set(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>)}
      <label className="block">Duración estimada en minutos <input type="number" min={1} max={10080} value={minutes} onChange={e => setMinutes(e.target.value)} className="ml-3 w-24 rounded border bg-transparent p-2" /></label>
      <label className="block">Repetición <select value={frequency} onChange={e => setFrequency(e.target.value)} className="ml-3 rounded border bg-background p-2">
        <option value="none">Sin repetir</option><option value="daily">Diaria</option><option value="weekly">Semanal</option><option value="monthly">Mensual</option>
      </select></label>
      {frequency !== 'none' && <>
        <label className="block">Cada <input required type="number" min={1} max={12} value={interval} onChange={e => setIntervalValue(Number(e.target.value))} className="w-16 rounded border bg-transparent p-2" /> período(s)</label>
        <label className="block">Zona IANA <input required value={zone} onChange={e => setZone(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>
        <label className="block">Hasta, opcional <input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>
      </>}
      <label className="block">Proyecto <select value={project} onChange={e => setProject(e.target.value)} className="ml-3 rounded border bg-background p-2">
        <option value="">Sin proyecto</option>{projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
      <label className="block">Objetivo <select value={goal} onChange={e => setGoal(e.target.value)} className="ml-3 rounded border bg-background p-2">
        <option value="">Sin objetivo</option>{goals.map(g => <option key={g.id} value={g.id}>{g.title}</option>)}</select></label>
      <label className="block">Dependencias <select multiple value={dependencies} onChange={e => setDependencies(Array.from(e.target.selectedOptions, o => o.value))}
        className="ml-3 rounded border bg-background p-2">{tasks.filter(t => t.id !== id).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      <button className="rounded-full border px-4 py-2" type="submit">Revisar cambio</button>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>
}
