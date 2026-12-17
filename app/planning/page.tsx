'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { BlockEditor } from '@/components/planning/block-editor'
import { TaskEditor } from '@/components/planning/task-editor'

type Window = { start: string; end: string }
type Preview = {
  slots: { id: string; title: string; start: string; end: string }[]
  conflicts: { first: string; second: string; overlapMinutes: number }[]
  possibleRoutineDuplicates: { first: string; second: string; reason: string }[]
  unscheduledRoutines: { id: string; title: string }[]
  suggestions: { taskId: string; title?: string; start: string; end: string; reason: string }[]
  deferred: { taskId: string; title?: string; reason: string }[]
  google: string
  workload: { availableMinutes: number; occupiedMinutes: number; suggestedMinutes: number; unallocatedMinutes: number }
  preferences: { requested: boolean; available: boolean; constraintsNeedReview: boolean }
}
function localInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}
export default function PlanningPage() {
  const [range, setRange] = useState<Window>({ start: '', end: '' })
  const [windows, setWindows] = useState<Window[]>([])
  const [timezone, setTimezone] = useState('')
  const [reserve, setReserve] = useState(15)
  const [google, setGoogle] = useState(false)
  const [twin, setTwin] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const keys = useRef(new Map<string, string>())
  async function prepare(operation: string, payload: unknown) {
    const fingerprint = JSON.stringify({ operation, payload })
    const key = keys.current.get(fingerprint) ?? crypto.randomUUID()
    keys.current.set(fingerprint, key)
    try {
      const res = await fetch('/api/planning/proposals', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation, payload, idempotencyKey: key }) })
      if (!res.ok) throw new Error()
      const { id } = await res.json()
      window.location.assign('/settings/mcp/actions/' + encodeURIComponent(id))
    } catch { setMessage('No se pudo preparar el cambio. Revisa los datos e inténtalo de nuevo.') }
  }
  useEffect(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0)
    const end = new Date(start); end.setDate(end.getDate() + 7)
    setRange({ start: localInput(start), end: localInput(end) })
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone)
  }, [])
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setMessage(''); setPreview(null); setBusy(true)
    try {
      const iso = (v: string) => new Date(v).toISOString()
      const response = await fetch('/api/planning/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start: iso(range.start), end: iso(range.end), timezone, reserveMinutesPerDay: reserve,
          includeGoogle: google, useTwinPreferences: twin, availability: windows.map(w => ({ start: iso(w.start), end: iso(w.end) })) }) })
      if (!response.ok) throw new Error()
      setPreview(await response.json() as Preview)
    } catch { setMessage('Revisa las fechas, la disponibilidad y la conexión de Novo.') }
    finally { setBusy(false) }
  }
  const time = (s: string) => new Date(s).toLocaleString()
  const slotName = (id: string) => preview?.slots.find(s => s.id === id)?.title ?? id
  return <main className="mx-auto max-w-4xl space-y-6 p-6">
    <Link className="underline" href="/calendar">Volver al calendario</Link>
    <h1 className="text-2xl font-semibold">Planificación</h1>
    <p className="opacity-75">Previsualiza un día, semana, mes o ciclo usando tus compromisos y disponibilidad. Esta vista no modifica datos.</p>
    <form onSubmit={submit} className="space-y-4 rounded-2xl border p-5">
      <p>Zona horaria {timezone}</p>
      {(['start', 'end'] as const).map(key => <label key={key} className="block">
        {key === 'start' ? 'Inicio del período' : 'Fin del período'}
        <input required type="datetime-local" className="ml-3 rounded border bg-transparent p-2" value={range[key]}
          onChange={e => setRange({ ...range, [key]: e.target.value })} />
      </label>)}
      <fieldset className="space-y-3"><legend>Disponibilidad</legend>
        {windows.map((w, i) => <div key={i} className="flex flex-wrap gap-2">
          {(['start', 'end'] as const).map(key => <label key={key}>{key === 'start' ? 'Desde' : 'Hasta'}
            <input required type="datetime-local" className="ml-2 rounded border bg-transparent p-2" value={w[key]}
              onChange={e => setWindows(windows.map((v, j) => i === j ? { ...v, [key]: e.target.value } : v))} />
          </label>)}
          <button type="button" onClick={() => setWindows(windows.filter((_, j) => i !== j))}>Quitar</button>
        </div>)}
        <button type="button" className="rounded-full border px-4 py-2" onClick={() => setWindows([...windows, { start: '', end: '' }])}>Añadir intervalo</button>
      </fieldset>
      <label className="block">Reserva diaria en minutos
        <input type="number" min={0} max={480} required value={reserve} onChange={e => setReserve(Number(e.target.value))} className="ml-3 w-20 rounded border bg-transparent p-2" />
      </label>
      <label className="block"><input type="checkbox" checked={google} onChange={e => setGoogle(e.target.checked)} /> Incluir Google Calendar conectado</label>
      <label className="block"><input type="checkbox" checked={twin} onChange={e => setTwin(e.target.checked)} /> Priorizar períodos preferidos del Twin</label>
      <button disabled={busy || !windows.length} className="rounded-full border px-5 py-2" type="submit">{busy ? 'Calculando…' : 'Previsualizar'}</button>
      {message && <p role="alert">{message}</p>}
    </form>
    {preview && <section className="space-y-4" aria-live="polite">
      <h2 className="text-xl font-semibold">Vista previa</h2>
      <p>Google {preview.google}</p>
      <p>Disponibilidad {Math.round(preview.workload.availableMinutes)} min · Ocupado {Math.round(preview.workload.occupiedMinutes)} min · Sugerido {Math.round(preview.workload.suggestedMinutes)} min · Sin asignar {Math.round(preview.workload.unallocatedMinutes)} min</p>
      {preview.preferences.requested && !preview.preferences.available && <p>No hay preferencias del Twin disponibles.</p>}
      {preview.preferences.constraintsNeedReview && <p role="status">Revisa manualmente las restricciones del Twin antes de aprobar.</p>}
      <h3 className="font-semibold">Conflictos ({preview.conflicts.length})</h3>
      <ul>{preview.conflicts.map(c => <li key={c.first + c.second}>{slotName(c.first)} y {slotName(c.second)} · {c.overlapMinutes} min</li>)}</ul>
      <h3 className="font-semibold">Rutinas posiblemente redundantes</h3>
      <ul>{preview.possibleRoutineDuplicates.map(c => <li key={c.first + c.second}>{c.first} · {c.second} · {c.reason}</li>)}</ul>
      <h3 className="font-semibold">Bloques sugeridos</h3>
      <ul>{preview.suggestions.map(s => <li key={s.taskId}>{s.title ?? s.taskId} · {time(s.start)} – {time(s.end)} · {s.reason}</li>)}</ul>
      {preview.suggestions.length > 0 && <button className="rounded-full border px-4 py-2" onClick={() => void prepare('reschedule_tasks', {
        tasks: preview.suggestions.slice(0, 50).map(s => ({ id: s.taskId, scheduledStart: s.start, scheduledEnd: s.end })),
      })}>Revisar {Math.min(50, preview.suggestions.length)} bloques</button>}
      <h3 className="font-semibold">Pendientes de revisar</h3>
      <ul>{preview.deferred.map(d => <li key={d.taskId}>{d.title ?? d.taskId} · {d.reason}</li>)}
        {preview.unscheduledRoutines.map(r => <li key={r.id}>{r.title} · Sin horario definido</li>)}</ul>
    </section>}
    <BlockEditor timezone={timezone} prepare={prepare} />
    <TaskEditor timezone={timezone} prepare={prepare} />
    <Link href="/settings/mcp/actions" className="underline">Revisar propuestas e historial de agentes</Link>
  </main>
}
