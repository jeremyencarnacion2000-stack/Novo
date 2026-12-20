'use client'

import { CalendarCheck, Flame, ListChecks } from 'lucide-react'
import { useRoutineStats } from '@/hooks/use-swr'
import { useTranslation } from '@/lib/i18n'

const metricMaterial = {
    background: 'color-mix(in srgb, var(--popover) 72%, var(--novo-context-background))',
    backdropFilter: 'var(--novo-context-backdrop-filter)',
    WebkitBackdropFilter: 'var(--novo-context-backdrop-filter)',
}

export function RoutineStatsCard() {
    const { data, isLoading } = useRoutineStats()
    const { language } = useTranslation()
    const es = language === 'es'
    const stats = data?.stats
    const surface = 'min-w-0 rounded-2xl border border-border/75 bg-popover/95 p-3 text-popover-foreground sm:p-4'

    if (isLoading) {
        return (
            <div aria-busy="true" className="grid grid-cols-3 gap-2 sm:gap-3">
                {[0, 1, 2].map(index => (
                    <div key={index} className={surface}><div className="h-16 rounded-xl bg-muted motion-safe:animate-pulse" /></div>
                ))}
            </div>
        )
    }

    if (!stats) return null

    const metrics = [
        { label: es ? 'Racha actual' : 'Current streak', value: `${stats.currentStreak} d`, icon: Flame },
        { label: es ? 'Tasa de cumplimiento' : 'Completion rate', value: `${stats.completionRate}%`, icon: ListChecks },
        { label: es ? 'Sesiones registradas' : 'Sessions logged', value: new Intl.NumberFormat(language).format(stats.totalCompletions), icon: CalendarCheck },
    ]

    return (
        <section aria-label={es ? 'Progreso de rutinas' : 'Routine progress'} className="grid gap-2.5">
            <h2 className="text-sm font-semibold">
                {es ? `Progreso · últimos ${stats.period} días` : `Progress · last ${stats.period} days`}
            </h2>
            <dl className="grid grid-cols-3 gap-2 sm:gap-3">
                {metrics.map(({ label, value, icon: Icon }) => (
                    <div key={label} className={surface} style={metricMaterial}>
                        <dt className="flex items-center gap-1.5 text-xs font-medium leading-snug text-muted-foreground">
                            <Icon aria-hidden className="hidden size-4 shrink-0 sm:block" />
                            <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
                        </dt>
                        <dd className="mt-2 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</dd>
                    </div>
                ))}
            </dl>
        </section>
    )
}
