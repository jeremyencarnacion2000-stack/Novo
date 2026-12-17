'use client'

import { useEffect, useRef, useState } from 'react'

type Block = { id: string; title: string; start: string; end: string; timezone: string | null; allDay: boolean;
  updatedAt: string; cancelledAt: string | null;
  description: string | null; recurrence: null | { frequency: string; interval: number; weekdays?: string[]; until?: string; timezone: string } }
const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const dayLabels = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
function local(date: string) {
  const d = new Date(date), pad = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}
export function BlockEditor({ timezone, prepare }: {
  timezone: string; prepare: (operation: string, payload: unknown) => Promise<void>
}) {
  const [blocks, setBlocks] = useState<Block[]>([])
  const [selected, setSelected] = useState('')
  const [title, setTitle] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [zone, setZone] = useState(timezone)
  const [frequency, setFrequency] = useState('none')
  const [interval, setIntervalValue] = useState(1)
  const [weekdays, setWeekdays] = useState<string[]>([])
  const [until, setUntil] = useState('')
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController(); request.current = controller
    fetch('/api/planning/blocks', { signal: controller.signal }).then(r => {
      if (!r.ok) throw new Error()
      return r.json()
    }).then(data => setBlocks(data.blocks)).catch(() => { if (!controller.signal.aborted) setError('No se pudieron cargar los bloques.') })
    return () => controller.abort()
  }, [])
  useEffect(() => { if (!selected) setZone(timezone) }, [timezone, selected])
  function select(id: string) {
    setSelected(id); setError('')
    const b = blocks.find(x => x.id === id)
    setTitle(b?.title ?? ''); setStart(b ? local(b.start) : ''); setEnd(b ? local(b.end) : '')
    setZone(b?.timezone || b?.recurrence?.timezone || timezone)
    setFrequency(b?.recurrence?.frequency ?? 'none'); setIntervalValue(b?.recurrence?.interval ?? 1)
    setWeekdays(b?.recurrence?.weekdays ?? []); setUntil(b?.recurrence?.until ? local(b.recurrence.until) : '')
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError('')
    try {
      const a = new Date(start).toISOString(), b = new Date(end).toISOString()
      if (b <= a) throw new Error()
      const recurrence = frequency === 'none' ? null : { frequency, interval, timezone: zone,
        ...(frequency === 'weekly' && weekdays.length ? { weekdays } : {}), ...(until ? { until: new Date(until).toISOString() } : {}) }
      const original = blocks.find(x => x.id === selected)
      if (!original) {
        await prepare('create_calendar_block', { title, start: a, end: b, timezone: zone, recurrence })
        return
      }
      const changes: Record<string, unknown> = {}
      if (title !== original.title) changes.title = title
      if (start !== local(original.start)) changes.start = a
      if (end !== local(original.end)) changes.end = b
      if (zone !== (original.timezone || original.recurrence?.timezone || timezone)) changes.timezone = zone
      const old = original.recurrence
      if (frequency !== (old?.frequency ?? 'none') || interval !== (old?.interval ?? 1) ||
        zone !== (old?.timezone ?? original.timezone ?? timezone) ||
        JSON.stringify([...weekdays].sort()) !== JSON.stringify([...(old?.weekdays ?? [])].sort()) || until !== (old?.until ? local(old.until) : '')) {
        changes.recurrence = recurrence
      }
      if (!Object.keys(changes).length) { setError('No hay cambios para revisar.'); return }
      await prepare('update_calendar_block', { id: selected, changes })
    } catch { setError('Revisa los datos del bloque.') }
  }
  return <section className="space-y-4 rounded-2xl border p-5">
    <h2 className="text-xl font-semibold">Bloques y recurrencias</h2>
    <label className="block">Bloque local
      <select className="ml-3 rounded border bg-background p-2" value={selected} onChange={e => select(e.target.value)}>
        <option value="">Crear bloque</option>
        {blocks.map(b => <option key={b.id} value={b.id}>{b.title} · {new Date(b.start).toLocaleDateString()}{b.cancelledAt ? ' · Cancelado' : ''}</option>)}
      </select>
    </label>
    {blocks.find(b => b.id === selected)?.cancelledAt ? <p>Este bloque está cancelado.</p> : <form onSubmit={submit} className="space-y-3">
      <label className="block">Título <input required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>
      <p className="text-sm opacity-70">Las horas se muestran en la zona del navegador. La recurrencia usa la zona indicada.</p>
      <label className="block">Inicio <input required type="datetime-local" value={start} onChange={e => setStart(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>
      <label className="block">Fin <input required type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>
      <label className="block">Zona IANA <input required value={zone} onChange={e => setZone(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>
      <label className="block">Recurrencia
        <select className="ml-3 rounded border bg-background p-2" value={frequency} onChange={e => setFrequency(e.target.value)}>
          <option value="none">Sin repetir</option><option value="daily">Diaria</option>
          <option value="weekly">Semanal</option><option value="monthly">Mensual</option>
        </select>
      </label>
      {frequency !== 'none' && <>
        <label className="block">Cada <input type="number" min={1} max={12} required value={interval} onChange={e => setIntervalValue(Number(e.target.value))} className="w-16 rounded border bg-transparent p-2" /> período(s)</label>
        {frequency === 'weekly' && <fieldset><legend>Días de la semana</legend>{days.map((d, i) => <label key={d} className="mr-3">
          <input type="checkbox" checked={weekdays.includes(d)} onChange={e => setWeekdays(e.target.checked ? [...weekdays, d] : weekdays.filter(x => x !== d))} /> {dayLabels[i]}
        </label>)}</fieldset>}
        <label className="block">Hasta, opcional <input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} className="ml-3 rounded border bg-transparent p-2" /></label>
      </>}
      <button type="submit" className="rounded-full border px-4 py-2">Revisar cambio</button>
      {selected && <button type="button" className="ml-3 rounded-full border px-4 py-2" onClick={() => void prepare('cancel_calendar_block', { id: selected })}>Revisar cancelación</button>}
      {error && <p role="alert">{error}</p>}
    </form>}
    {selected && <button type="button" className="rounded-full border px-4 py-2" onClick={() => {
      const block = blocks.find(b => b.id === selected)
      if (block) void prepare('sync_calendar_block', { id: block.id, revision: block.updatedAt })
    }}>Revisar sincronización con Google</button>}
  </section>
}
