'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { useCognitiveTwin } from '@/lib/cognitive-twin-context'
import { useCognitivePhase } from '@/lib/cognitive-context'
import { springConfig } from '@/lib/design-tokens'
import { useChecklist, useSWRWithConfig } from '@/hooks/use-swr'
import { useTranslation } from '@/lib/i18n'
import { useNovoMotionPolicy } from '@/hooks/use-novo-motion-policy'
import { nowPalette, selectNowTask, type NowTask, type NowTone } from './now-context'

const REFRESH_INTERVAL = 15 * 60_000
const CLOCK_INTERVAL = 30_000
const CALENDAR_DISRUPTIONS = ['calendar_meeting_overload', 'calendar_no_focus_window', 'calendar_peak_conflict']

const PLATFORMS = {
  notion: { href: '/checklist', action: 'Ver tareas', label: 'Notion', headline: 'Hay tareas de Notion que conviene revisar.' },
  todoist: { href: '/checklist', action: 'Ver tareas', label: 'Todoist', headline: 'Hay tareas de Todoist que conviene revisar.' },
  calendar: { href: '/calendar', action: 'Ver calendario', label: 'Calendario', headline: 'Apareció un cambio en tu calendario.' },
  gmail: { href: '/connectors', action: 'Ver conectores', label: 'Gmail', headline: 'Hay información de Gmail que conviene revisar.' },
  books: { href: '/library', action: 'Ver biblioteca', label: 'Biblioteca', headline: 'Hay una recomendación en tu biblioteca.' },
  device: { href: '/companion', action: 'Ver Companion', label: 'Companion', headline: 'Companion registró actividad reciente.' },
} as const

const SIGNAL_HEADLINE: Record<string, string> = {
  calendar_meeting_overload: 'Tienes reuniones muy seguidas. Reserva un margen antes de tu siguiente bloque.',
  calendar_no_focus_window: 'Tu calendario no deja espacio para concentrarte. Protege un bloque corto hoy.',
  calendar_peak_conflict: 'Una reunión cae dentro de tu ventana de mayor enfoque. Considera mover el trabajo profundo.',
  notion_overdue_accumulation: 'Hay tareas vencidas que necesitan una decisión. Empieza por la más importante.',
  todoist_overdue_accumulation: 'Hay tareas vencidas que necesitan una decisión. Empieza por la más importante.',
  context_switching: 'Has cambiado de contexto varias veces. Elige una sola tarea para los próximos minutos.',
  switch_context: 'Has cambiado de contexto varias veces. Elige una sola tarea para los próximos minutos.',
}

interface PlatformSignal {
  changeType: string
  createdAt: string
  platform: keyof typeof PLATFORMS
}

interface AmbientState {
  status: 'active' | 'paused' | 'insufficient_context'
  initiative: string
  recommendation: { title: string; nextStep: string; taskId?: string | null } | null
  question?: string
}

export const FRICTION_TIP: Record<string, string> = {
  procrastination: 'Empieza con el paso más pequeño posible, solo 2 minutos.',
  context_switching: 'Cierra todo lo demás y quédate en una sola cosa.',
  overcommitment: 'Elige una sola cosa. Lo demás espera.',
  lack_of_structure: 'Bloquea 25 minutos ahora, sin más planeación.',
}

const DAY_LABELS = { morning: 'Mañana', day: 'Día', evening: 'Tarde', night: 'Noche' }
const FOCUS_WINDOW = 'Ventana estimada de enfoque'
const AMBIENT_INITIATIVES = ['PROACTIVE_SUGGESTION', 'UPDATE_RECOMMENDATION', 'URGENT_NOTIFICATION']

function cleanTaskTitle(title: string, resumeCopy: string) {
  if (/twin\s*agent/i.test(title) && /retomar|resume/i.test(title)) return resumeCopy
  if (/context[_ -]?switching|switch[_ -]?context/i.test(title)) return resumeCopy
  return title.replace(/^\s*\p{Extended_Pictographic}\s*/u, '').trim() || title
}

function taskWindow(start: number, end: number, now: number) {
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
  const dayTime = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()
  return [sameDay(start, now) ? time.format(start) : dayTime.format(start), sameDay(start, end) ? time.format(end) : dayTime.format(end)].join(' – ')
}

export function NowHero() {
  const { twin } = useCognitiveTwin()
  const { t } = useTranslation()
  const phase = useCognitivePhase()
  const motionMode = useNovoMotionPolicy()
  const card = useRef<HTMLElement>(null)
  const [inViewport, setInViewport] = useState(true)
  const [pageVisible, setPageVisible] = useState(true)
  const [now, setNow] = useState<number | null>(null)

  // Reuse the dashboard's task and checklist data. Color/time changes are
  // driven by a local clock, independently of network refreshes.
  const tasks = useSWRWithConfig<NowTask[]>('/api/tasks')
  const checklist = useChecklist()
  const ambient = useSWRWithConfig<{ state: AmbientState | null }>('/api/cognitive/ambient', {
    refreshInterval: REFRESH_INTERVAL,
    shouldRetryOnError: false,
  })
  const signal = useSWRWithConfig<{ signal: PlatformSignal | null }>('/api/cognitive/active-signal', {
    refreshInterval: REFRESH_INTERVAL,
    shouldRetryOnError: false,
  })

  useEffect(() => {
    let interval: number | undefined
    const updateTime = () => setNow(Date.now())
    const onVisibility = () => {
      window.clearInterval(interval)
      const visible = document.visibilityState !== 'hidden'
      setPageVisible(visible)
      if (visible) {
        updateTime()
        interval = window.setInterval(updateTime, CLOCK_INTERVAL)
      }
    }
    onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const { mutate: refreshTasks } = tasks
  const { mutate: refreshChecklist } = checklist
  useEffect(() => {
    const refresh = () => {
      void refreshTasks().catch(() => undefined)
      void refreshChecklist().catch(() => undefined)
    }
    const events = ['cognitive:task-completed', 'cognitive:task-reopened', 'voice-command-executed']
    for (const event of events) window.addEventListener(event, refresh)
    return () => { for (const event of events) window.removeEventListener(event, refresh) }
  }, [refreshTasks, refreshChecklist])

  const selected = now === null ? null : selectNowTask(
    Array.isArray(tasks.data) ? tasks.data : [],
    Array.isArray(checklist.data) ? checklist.data : [],
    now,
  )
  const loading = now === null || (!selected?.urgent && (tasks.isLoading || checklist.isLoading))
  useEffect(() => {
    const element = card.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setInViewport(entry.isIntersecting), { threshold: 0.05 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [loading])

  if (loading) return <div className="h-48 rounded-[28px] bg-foreground/[0.03]" aria-busy="true" aria-label="Cargando Ahora" />

  const state = ambient.error ? null : ambient.data?.state
  const paused = state?.status === 'paused'
  const activeSignal = signal.error ? null : signal.data?.signal
  const signalTime = Date.parse(activeSignal?.createdAt ?? '')
  const source = activeSignal && !paused && now - signalTime < 86_400_000 && signalTime <= now + CLOCK_INTERVAL
    && Object.hasOwn(PLATFORMS, activeSignal.platform) ? PLATFORMS[activeSignal.platform] : null
  const contextUnavailable = !!(tasks.error || checklist.error)
  const peak = phase === 'PEAK_FOCUS'
  const recovery = phase === 'SYNAPTIC_FATIGUE' || phase === 'REDUCED_CAPACITY_MODE'
  const contextLabel = paused ? 'Twin en pausa'
    : state?.status === 'active' ? 'Twin con contexto'
    : state?.status === 'insufficient_context' ? 'Twin con poco contexto'
    : ambient.isLoading ? 'Consultando Twin…'
    : 'Contexto del Twin no disponible'

  let headline = contextUnavailable ? 'Tu lista no se pudo actualizar' : 'No hay tareas pendientes'
  let detail = contextUnavailable ? 'Puedes consultar la lista y volver a intentar.' : 'Añade una tarea cuando tengas algo que organizar.'
  let link = { href: '/checklist', label: contextUnavailable ? 'Ver lista' : 'Abrir lista' }
  let reason: string | null = peak && twin.energyCurve.chronotype ? FOCUS_WINDOW : null
  let tone: NowTone = peak ? 'focus' : recovery ? 'recovery' : 'rhythm'

  const asks = state?.status === 'active' && state.initiative === 'ASK_USER' && state.question
  const recommends = state?.status === 'active' && AMBIENT_INITIATIVES.includes(state.initiative) && state.recommendation
  if (selected && (selected.urgent || (!source && !asks && !recommends))) {
    const { task } = selected
    headline = cleanTaskTitle(task.title, t('dashboard.twinResume'))
    reason = selected.label
    detail = selected.active || selected.upcoming
      ? 'Bloque · ' + taskWindow(selected.start, selected.end, now) + (selected.overdue ? ' · Vencida' : '')
      : selected.overdue ? 'Revisa si sigue siendo una prioridad o si conviene reprogramarla.'
        : typeof task.estimatedMinutes === 'number' && task.estimatedMinutes > 0
          ? 'Duración estimada · ' + task.estimatedMinutes + ' min'
          : task.status === 'in-progress' ? 'Retoma el trabajo que ya comenzaste.' : 'Revísala para elegir el siguiente paso.'
    tone = selected.active || task.status === 'in-progress' ? 'current'
      : selected.overdue ? 'overdue' : selected.urgent ? 'attention' : tone
    link = { href: '/checklist?' + (task.manual ? 'itemId=' : 'taskId=') + encodeURIComponent(task.id), label: 'Ver tarea' }
  } else if (source && activeSignal) {
    headline = SIGNAL_HEADLINE[activeSignal.changeType] ?? source.headline
    reason = source.label
    detail = activeSignal.platform === 'calendar' ? 'Revisa los bloques antes de cambiar tu plan.' : 'Consulta la fuente para ver qué cambió.'
    tone = 'signal'
    link = { href: source.href, label: source.action }
  } else if (asks || recommends) {
    headline = asks || (recommends ? recommends.title : headline)
    detail = asks ? 'Novo necesita tu criterio para orientar el siguiente paso.' : (recommends ? recommends.nextStep : detail)
    reason = asks ? 'Por confirmar' : 'Sugerencia del Twin'
    tone = asks ? 'attention' : 'focus'
    link = { href: '/cognitive', label: 'Ver contexto' }
  } else if (paused) {
    headline = 'Tu Twin está en pausa'
    detail = 'Puedes revisar tus preferencias en el Centro cognitivo.'
    link = { href: '/cognitive', label: 'Ver preferencias' }
  }

  const palette = nowPalette(new Date(now).getHours(), paused ? 'paused' : tone)
  const animated = motionMode === 'full' && inViewport && pageVisible

  return (
    <motion.section
      ref={card}
      aria-labelledby="novo-now-title"
      initial={motionMode === 'full' ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={motionMode === 'full' ? springConfig.smooth : { duration: 0 }}
      className="novo-now-panel"
      data-now-tone={paused ? 'paused' : tone}
      data-now-period={palette.period}
      data-novo-motion={motionMode}
      style={{ '--now-primary': palette.primary, '--now-secondary': palette.secondary, '--now-tertiary': palette.accent } as CSSProperties}
    >
      <div aria-hidden className="novo-thinking-pill__fields novo-now-procedural-fields" data-active={animated ? 'true' : 'false'}>
        <span className="novo-thinking-pill__field novo-thinking-pill__field--one" />
        <span className="novo-thinking-pill__field novo-thinking-pill__field--two" />
        <span className="novo-thinking-pill__field novo-thinking-pill__field--three" />
      </div>
      <div aria-hidden className="novo-now-noise" />
      <div className="novo-now-content">
        <header className="novo-now-header">
          <p className="novo-now-kicker"><span aria-hidden className="novo-now-light" />Ahora <span className="novo-now-period">{DAY_LABELS[palette.period]}</span></p>
          <span className="novo-now-status">{contextLabel}</span>
        </header>
        <div className="novo-now-decision">
          {reason && <p className="novo-now-reason">{reason}</p>}
          <h2 id="novo-now-title" className="novo-now-title">{headline}</h2>
          {detail && <p className="novo-now-detail">{detail}</p>}
        </div>
        <Link href={link.href} className="novo-now-link">
          {link.label} <ArrowRight aria-hidden="true" size={15} />
        </Link>
        {reason === PLATFORMS.calendar.label && activeSignal && CALENDAR_DISRUPTIONS.includes(activeSignal.changeType) && (
          <Link href="/planning" className="novo-now-link novo-now-link-secondary">Revisar mi plan</Link>
        )}
      </div>
    </motion.section>
  )
}
