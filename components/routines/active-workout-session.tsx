'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, CheckCircle2, Pause, Play, SkipForward, Timer, X } from 'lucide-react'
import { useSession } from 'next-auth/react'
import { mutate } from 'swr'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { ROUTINE_STATS_KEY } from '@/hooks/use-swr'
import { useToast } from '@/hooks/use-toast'
import { trackActivity } from '@/lib/activity-tracker'
import { createClientIdempotencyKey } from '@/lib/client-idempotency'
import { eventBus } from '@/lib/events/event-bus'
import { useTranslation } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { Routine, RoutineDay } from '@/types/routine'
import { getDefaultRoutineDay, isTimedExercise } from './workout-day'

interface ActiveWorkoutSessionProps {
    routine: Routine
    initialDayId?: string
    onComplete: () => void
    onCancel: () => void
}

interface SetLog {
    completed: boolean
    weight: string
    reps: string
    notes: string
}

const emptySet: SetLog = { completed: false, weight: '', reps: '', notes: '' }
const fieldClass = 'h-10 min-w-0 rounded-xl border-border bg-background text-center text-base tabular-nums shadow-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-65'

function formatTime(seconds: number) {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function signalRestEnding() {
    if ('vibrate' in navigator) navigator.vibrate([200, 100, 200])

    try {
        const AudioContextClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!AudioContextClass) return
        const context = new AudioContextClass()
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.connect(gain).connect(context.destination)
        oscillator.frequency.value = 880
        gain.gain.setValueAtTime(0, context.currentTime)
        gain.gain.linearRampToValueAtTime(0.3, context.currentTime + 0.05)
        gain.gain.linearRampToValueAtTime(0, context.currentTime + 0.3)
        oscillator.onended = () => { void context.close().catch(() => undefined) }
        oscillator.start()
        oscillator.stop(context.currentTime + 0.3)
    } catch {
        // The visible timer remains available when the browser blocks sound.
    }
}

export function ActiveWorkoutSession({ routine, initialDayId, onComplete, onCancel }: ActiveWorkoutSessionProps) {
    const { toast } = useToast()
    const { language } = useTranslation()
    const { data: session } = useSession()
    const es = language === 'es'
    const days = routine.days ?? []
    const [activeDayId, setActiveDayId] = useState(() => initialDayId ?? getDefaultRoutineDay(days)?.id)
    const activeDay = days.find(day => day.id === activeDayId) ?? getDefaultRoutineDay(days)
    const [exitReason, setExitReason] = useState<'complete' | 'cancel' | null>(null)
    const exitReasonRef = useRef<typeof exitReason>(null)
    const [elapsedTime, setElapsedTime] = useState(0)
    const [isTimerRunning, setIsTimerRunning] = useState(true)
    const [restTime, setRestTime] = useState<number | null>(null)
    const [logs, setLogs] = useState<Record<string, Record<number, SetLog>>>({})
    const [isFinishing, setIsFinishing] = useState(false)
    const [saveFailed, setSaveFailed] = useState(false)
    const [needsConfirmation, setNeedsConfirmation] = useState(false)
    const savingRef = useRef(false)
    const finishIntent = useRef<{ key: string; body: string } | null>(null)
    const canRunTimer = Boolean(activeDay) && isTimerRunning && !exitReason

    useEffect(() => {
        if (!canRunTimer) return
        const timer = window.setInterval(() => setElapsedTime(previous => previous + 1), 1000)
        return () => window.clearInterval(timer)
    }, [canRunTimer])

    const isResting = restTime !== null
    useEffect(() => {
        if (!isResting || exitReason || isFinishing) return
        const timer = window.setInterval(() => setRestTime(previous => previous === null ? null : previous + 1), 1000)
        return () => window.clearInterval(timer)
    }, [isResting, exitReason, isFinishing])

    useEffect(() => {
        if (restTime === 55 || restTime === 85 || restTime === 115) signalRestEnding()
    }, [restTime])

    if (!activeDay) return null

    const total = activeDay.exercises.reduce((count, exercise) => count + exercise.sets, 0)
    const done = activeDay.exercises.reduce((count, exercise) => (
        count + Object.values(logs[exercise.id] ?? {}).filter(set => set.completed).length
    ), 0)
    const progress = total ? done / total * 100 : 0
    const locked = isFinishing || needsConfirmation
    const finishLabel = es ? 'Finalizar' : 'Finish'
    const savingLabel = es ? 'Guardando…' : 'Saving…'
    const dayLabel = es ? 'Días de entrenamiento' : 'Training days'
    const finishedSets = es ? `${done} de ${total} series` : `${done} of ${total} sets`
    const ready = restTime !== null && [55, 85, 115].some(start => restTime >= start && restTime < start + 5)

    function requestExit(reason: 'complete' | 'cancel') {
        exitReasonRef.current = reason
        setExitReason(reason)
    }

    function selectDay(day: RoutineDay, target: HTMLButtonElement) {
        if (day.id === activeDay?.id) return
        setActiveDayId(day.id)
        setElapsedTime(0)
        setIsTimerRunning(true)
        setRestTime(null)
        target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }

    function updateSet(exerciseId: string, index: number, patch: Partial<SetLog>) {
        setLogs(previous => ({
            ...previous,
            [exerciseId]: {
                ...previous[exerciseId],
                [index]: { ...(previous[exerciseId]?.[index] ?? emptySet), ...patch },
            },
        }))
        if (patch.completed) setRestTime(0)
    }

    async function handleFinish() {
        if (savingRef.current) return
        if (!session?.user?.id) {
            setSaveFailed(true)
            return
        }
        savingRef.current = true
        setSaveFailed(false)
        setIsFinishing(true)
        const timerWasRunning = isTimerRunning
        setIsTimerRunning(false)
        const intent = finishIntent.current ?? {
            key: createClientIdempotencyKey(),
            body: JSON.stringify({ routineId: routine.id, tasksTotal: total, tasksCompleted: done }),
        }
        finishIntent.current = intent

        try {
            const response = await fetch('/api/routines/completions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Idempotency-Key': intent.key },
                body: intent.body,
            })
            if (!response.ok) {
                if (response.status < 500 && response.status !== 408 && response.status !== 409) finishIntent.current = null
                throw new Error('Unable to confirm workout completion')
            }
        } catch {
            setNeedsConfirmation(finishIntent.current !== null)
            setSaveFailed(true)
            setIsFinishing(false)
            setIsTimerRunning(timerWasRunning)
            savingRef.current = false
            return
        }

        setRestTime(null)
        eventBus.dispatch('HabitCompleted', {
            habitId: routine.id,
            habitName: routine.name,
            type: 'routine',
            completionRate: total > 0 ? done / total : 1,
        })
        void trackActivity('routine', true, { id: routine.id, name: routine.name, module: 'routines' })
        void mutate(ROUTINE_STATS_KEY)
        void mutate('/api/analytics')
        void mutate('/api/routines')
        toast({
            title: es ? 'Entrenamiento guardado' : 'Workout saved',
            description: es ? `Duración · ${formatTime(elapsedTime)}` : `Duration · ${formatTime(elapsedTime)}`,
        })
        requestExit('complete')
    }

    return (
        <Dialog open={!exitReason} onOpenChange={open => { if (!open && !savingRef.current) requestExit('cancel') }} onExitComplete={() => {
            if (exitReasonRef.current === 'complete') onComplete()
            else if (exitReasonRef.current === 'cancel') onCancel()
        }}>
            <DialogContent
                motionPreset="fullscreen"
                showCloseButton={false}
                className="!fixed !inset-0 !h-[100dvh] !max-h-[100dvh] !w-full !max-w-none !overflow-hidden !rounded-none !border-0 !bg-background !p-0 !text-foreground sm:!max-w-none"
            >
                <div data-lenis-prevent className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
                    <header data-testid="workout-header" className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-2 border-b border-border bg-popover px-3 pb-3 pt-[max(0.625rem,env(safe-area-inset-top))] sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:px-6 sm:pb-2.5">
                        <Button variant="ghost" size="icon" onClick={() => requestExit('cancel')} disabled={isFinishing} className="size-11 rounded-full" aria-label={es ? 'Salir del entrenamiento' : 'Exit workout'}>
                            <X aria-hidden className="size-5" />
                        </Button>
                        <DialogTitle title={routine.name} className="min-w-0 text-base font-semibold leading-tight tracking-tight [overflow-wrap:anywhere] line-clamp-2 sm:text-lg">
                            {routine.name}
                        </DialogTitle>
                        <div className="col-span-2 flex items-center justify-between gap-2 sm:col-span-1 sm:justify-end sm:gap-3">
                            <Button variant="outline" onClick={() => setIsTimerRunning(running => !running)} disabled={isFinishing} className="h-11 rounded-full px-3 tabular-nums shadow-none" aria-label={isTimerRunning ? (es ? 'Pausar cronómetro' : 'Pause timer') : (es ? 'Reanudar cronómetro' : 'Resume timer')}>
                                {isTimerRunning ? <Pause aria-hidden className="size-3.5" /> : <Play aria-hidden className="size-3.5" />}
                                {formatTime(elapsedTime)}
                            </Button>
                            <Button onClick={handleFinish} disabled={isFinishing} className="h-11 rounded-full bg-foreground px-4 font-medium text-background shadow-none hover:bg-foreground/90">
                                {isFinishing ? savingLabel : saveFailed ? (es ? 'Reintentar' : 'Retry') : finishLabel}
                            </Button>
                        </div>
                    </header>

                    {saveFailed && <p role="alert" className="shrink-0 border-b border-border bg-muted px-4 py-3 text-sm text-foreground sm:px-6">
                        {es ? 'No se pudo confirmar el guardado. Tu progreso sigue en esta sesión.' : 'Saving could not be confirmed. Your progress is still in this session.'}
                    </p>}

                    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
                        <nav aria-label={dayLabel} data-testid="workout-days" className="min-w-0 shrink-0 border-b border-border bg-[color-mix(in_srgb,var(--popover)_95%,var(--foreground))] md:min-h-0 md:w-[clamp(13rem,21vw,17rem)] md:overflow-y-auto md:border-b-0 md:border-r">
                            <h2 className="hidden px-5 pt-5 text-sm font-semibold md:block">{dayLabel}</h2>
                            <div className="flex gap-2 overflow-x-auto p-3 md:flex-col md:overflow-visible md:p-4">
                                {days.map(day => {
                                    const selected = day.id === activeDay.id
                                    return <button key={day.id} type="button" aria-pressed={selected} disabled={locked} onClick={event => selectDay(day, event.currentTarget)} className={cn(
                                        'flex w-max min-w-[8.5rem] max-w-[min(17rem,calc(100vw-4rem))] shrink-0 items-start justify-between gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:w-full md:min-w-0 md:max-w-none md:px-4 md:py-3',
                                        selected ? 'border-primary/45 bg-primary/10 text-foreground' : 'border-border/70 bg-background text-foreground hover:bg-muted',
                                    )}>
                                        <span className="min-w-0">
                                            <span className="line-clamp-2 block text-sm font-medium leading-snug [overflow-wrap:anywhere]">{day.name}</span>
                                            <span className="mt-1 block text-xs text-muted-foreground">{day.exercises.length} {es ? (day.exercises.length === 1 ? 'ejercicio' : 'ejercicios') : (day.exercises.length === 1 ? 'exercise' : 'exercises')}</span>
                                        </span>
                                        {selected && <Check aria-hidden className="mt-0.5 size-4 shrink-0" />}
                                    </button>
                                })}
                            </div>
                        </nav>

                        <div data-testid="workout-exercises" className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-[color-mix(in_srgb,var(--background)_97%,var(--foreground))]">
                            <div className="mx-auto grid w-full max-w-5xl gap-4 px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 sm:gap-5 sm:px-7 sm:pt-6 lg:px-10">
                                <div className="grid gap-3 rounded-2xl border border-border bg-popover p-4 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,11rem)] sm:items-center sm:gap-5 sm:p-5">
                                    <h2 className="min-w-0 text-lg font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-xl">{activeDay.name}</h2>
                                    <div className="min-w-0">
                                        <p className="mb-2 text-xs font-medium tabular-nums text-muted-foreground">{finishedSets}</p>
                                        <Progress value={progress} aria-label={finishedSets} aria-valuenow={progress} className="h-1.5" />
                                    </div>
                                </div>

                                {activeDay.exercises.map((exercise, position) => {
                                    const timed = isTimedExercise(exercise.reps)
                                    const target = timed ? (es ? 'Tiempo' : 'Time') : 'Reps'
                                    const setLabel = es ? 'Serie' : 'Set'
                                    const weight = es ? 'Carga' : 'Load'
                                    const doneLabel = es ? 'Hecho' : 'Done'

                                    return <article key={exercise.id} className="min-w-0 overflow-hidden rounded-2xl border border-border bg-popover">
                                        <div className="flex items-start gap-3 border-b border-border/70 p-4 sm:gap-4 sm:px-5">
                                            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-xs font-semibold tabular-nums text-muted-foreground">{position + 1}</span>
                                            <div className="min-w-0 flex-1">
                                                <h3 className="text-base font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-lg">{exercise.name}</h3>
                                                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                                    {[exercise.muscleGroup, exercise.reps, exercise.tempo && `Tempo ${exercise.tempo}`].filter(Boolean).join(' · ')}
                                                </p>
                                                {exercise.notes && <p className="mt-2 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{exercise.notes}</p>}
                                            </div>
                                        </div>
                                        <div className="divide-y divide-border/70">
                                            {Array.from({ length: exercise.sets }, (_, index) => {
                                                const log = logs[exercise.id]?.[index] ?? emptySet
                                                const context = `${exercise.name}, ${setLabel.toLowerCase()} ${index + 1}`
                                                return <div key={index} className={cn('grid items-center gap-2 px-3 py-2.5 transition-colors sm:gap-3 sm:px-5', timed ? 'grid-cols-[2rem_minmax(0,1fr)_2.75rem]' : 'grid-cols-[1.65rem_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,.7fr)_2.75rem]', log.completed && 'bg-primary/8')}>
                                                    <span className="self-end pb-3 text-center text-xs font-medium tabular-nums text-muted-foreground">{index + 1}</span>
                                                    {!timed && <label className="min-w-0">
                                                        <span className="mb-1 block text-xs text-muted-foreground">{weight} <span aria-hidden>kg</span></span>
                                                        <Input type="text" inputMode="decimal" aria-label={`${weight} kg, ${context}`} value={log.weight} onChange={event => updateSet(exercise.id, index, { weight: event.target.value })} disabled={locked} placeholder="—" className={fieldClass} />
                                                    </label>}
                                                    <label className={cn('min-w-0', timed && 'w-full max-w-xs')}>
                                                        <span className="mb-1 block text-xs text-muted-foreground">{target}</span>
                                                        <Input type="text" aria-label={`${target}, ${context}`} value={log.reps} onChange={event => updateSet(exercise.id, index, { reps: event.target.value })} disabled={locked} placeholder={exercise.reps} className={fieldClass} />
                                                    </label>
                                                    {!timed && <label className="min-w-0">
                                                        <span className="mb-1 block text-xs text-muted-foreground">RIR</span>
                                                        <Input type="text" inputMode="numeric" aria-label={`RIR, ${context}`} value={log.notes} onChange={event => updateSet(exercise.id, index, { notes: event.target.value })} disabled={locked} placeholder="—" className={fieldClass} />
                                                    </label>}
                                                    <Button type="button" variant="ghost" size="icon" aria-pressed={log.completed} aria-label={`${doneLabel}, ${context}`} onClick={() => updateSet(exercise.id, index, { completed: !log.completed })} disabled={locked} className={cn(
                                                        'mt-4 size-11 rounded-full border shadow-none',
                                                        log.completed ? 'border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background' : 'border-border bg-background text-muted-foreground hover:bg-muted',
                                                    )}>
                                                        <Check aria-hidden className="size-4" />
                                                    </Button>
                                                    {timed && <details className="col-start-2 col-span-2 min-w-0">
                                                        <summary className="w-fit cursor-pointer rounded px-1 text-xs leading-8 text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                                                            {es ? 'Carga y RIR' : 'Load and RIR'}
                                                        </summary>
                                                        <div className="grid grid-cols-2 gap-2 pb-2">
                                                            <label className="min-w-0">
                                                                <span className="mb-1 block text-xs text-muted-foreground">{weight} kg</span>
                                                                <Input type="text" inputMode="decimal" aria-label={`${weight} kg, ${context}`} value={log.weight} onChange={event => updateSet(exercise.id, index, { weight: event.target.value })} disabled={locked} placeholder="—" className={fieldClass} />
                                                            </label>
                                                            <label className="min-w-0">
                                                                <span className="mb-1 block text-xs text-muted-foreground">RIR</span>
                                                                <Input type="text" inputMode="numeric" aria-label={`RIR, ${context}`} value={log.notes} onChange={event => updateSet(exercise.id, index, { notes: event.target.value })} disabled={locked} placeholder="—" className={fieldClass} />
                                                            </label>
                                                        </div>
                                                    </details>}
                                                </div>
                                            })}
                                        </div>
                                    </article>
                                })}

                                {activeDay.exercises.length === 0 && <p className="rounded-2xl border border-border bg-popover p-5 text-sm text-muted-foreground">{es ? 'Este día aún no tiene ejercicios.' : 'This day has no exercises yet.'}</p>}

                                {routine.tasks?.length > 0 && <section className="rounded-2xl border border-border bg-popover p-4 sm:p-5">
                                    <h3 className="text-sm font-semibold">{es ? 'Recordatorios' : 'Reminders'}</h3>
                                    <ul className="mt-3 grid gap-2">
                                        {routine.tasks.map(task => <li key={task.id} className="flex items-start gap-2 text-sm text-muted-foreground">
                                            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
                                            <span className="min-w-0 [overflow-wrap:anywhere]">{task.text}</span>
                                        </li>)}
                                    </ul>
                                </section>}
                            </div>
                        </div>
                    </div>

                    {restTime !== null && <aside aria-label={es ? 'Cronómetro de descanso' : 'Rest timer'} className="shrink-0 border-t border-border bg-popover px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
                        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2 text-sm">
                                <Timer aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                                <span className="font-medium">{ready ? (es ? 'Prepárate' : 'Get ready') : (es ? 'Descanso' : 'Rest')}</span>
                                <span className="tabular-nums text-muted-foreground">{formatTime(restTime)}</span>
                            </div>
                            <Button variant="outline" size="sm" className="h-10 shrink-0 rounded-full shadow-none" onClick={() => setRestTime(null)}>
                                {es ? 'Omitir' : 'Skip'} <SkipForward aria-hidden className="size-3.5" />
                            </Button>
                        </div>
                    </aside>}
                </div>
            </DialogContent>
        </Dialog>
    )
}
