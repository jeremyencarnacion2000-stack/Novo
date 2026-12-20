import { useState } from 'react'
import type { Routine } from '@/types/routine'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Play, Clock, Activity, Dumbbell, Calendar, CheckCircle2 } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslation } from '@/lib/i18n'
import { getDefaultRoutineDay, isTimedExercise } from './workout-day'

interface RoutineDetailViewProps {
    routine: Routine
    onStartWorkout: (dayId: string) => void
}

export function RoutineDetailView({ routine, onStartWorkout }: RoutineDetailViewProps) {
    const { language } = useTranslation()
    const es = language === 'es'
    const [activeDayId, setActiveDayId] = useState(() => getDefaultRoutineDay(routine.days ?? [])?.id ?? '')

    // This state is initialized from the routine data
    const [dayWeekdays, setDayWeekdays] = useState<Record<string, string>>(() => {
        const initial: Record<string, string> = {}
        routine.days?.forEach(day => {
            if (day.weekday) initial[day.id] = day.weekday
        })
        return initial
    })

    const handleWeekdayChange = async (dayId: string, weekday: string) => {
        const newWeekdays = { ...dayWeekdays, [dayId]: weekday }
        setDayWeekdays(newWeekdays)

        // Persist to backend 
        try {
            const updatedDays = routine.days?.map(d => ({
                ...d,
                weekday: d.id === dayId ? weekday : (dayWeekdays[d.id] || d.weekday)
            }))

            await fetch(`/api/routines/${routine.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...routine,
                    days: updatedDays
                })
            })
        } catch (e) {
            console.error('[RoutineDetail] Failed to update weekday:', e)
        }
    }

    if (!routine.days || routine.days.length === 0) {
        return <div className="p-4 text-center text-muted-foreground">{es ? 'Esta rutina aún no tiene días de entrenamiento.' : 'This routine has no training days yet.'}</div>
    }

    const weekdays = [
        { value: 'monday', label: es ? 'Lunes' : 'Monday' },
        { value: 'tuesday', label: es ? 'Martes' : 'Tuesday' },
        { value: 'wednesday', label: es ? 'Miércoles' : 'Wednesday' },
        { value: 'thursday', label: es ? 'Jueves' : 'Thursday' },
        { value: 'friday', label: es ? 'Viernes' : 'Friday' },
        { value: 'saturday', label: es ? 'Sábado' : 'Saturday' },
        { value: 'sunday', label: es ? 'Domingo' : 'Sunday' },
    ]

    return (
        <div className="flex flex-col space-y-6">
            {/* Header Info */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 md:gap-6">
                <div className="space-y-3 md:space-y-4 w-full md:w-auto">
                    <div>
                        <h2 className="text-xl md:text-3xl font-bold break-words pr-4 md:pr-8 leading-tight">{routine.name}</h2>
                        {routine.description && (
                            <p className="text-muted-foreground whitespace-pre-line text-xs md:text-sm mt-1 md:mt-2 break-words leading-relaxed max-w-2xl opacity-80">
                                {routine.description}
                            </p>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Badge variant="outline" className="flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {routine.duration} min
                        </Badge>
                        {routine.frequency && (
                            <Badge variant="outline">{routine.frequency}</Badge>
                        )}
                        {routine.level && (
                            <Badge variant="outline" className="flex items-center gap-1">
                                <Activity className="h-3 w-3" /> {routine.level}
                            </Badge>
                        )}
                        {routine.tempo && (
                            <Badge variant="outline" className="flex items-center gap-1">
                                <span className="font-bold text-xs">Tempo:</span> {routine.tempo}
                            </Badge>
                        )}
                        {routine.method && (
                            <Badge variant="outline" className="flex items-center gap-1">
                                <Dumbbell className="h-3 w-3" /> {routine.method}
                            </Badge>
                        )}
                    </div>
                </div>
                <Button size="lg" onClick={() => onStartWorkout(activeDayId)} className="w-full rounded-full bg-foreground text-background shadow-none hover:bg-foreground/90 sm:w-auto">
                    <Play className="h-4 w-4 mr-2" />
                    {es ? 'Iniciar entrenamiento' : 'Start workout'}
                </Button>
            </div>

            {/* Days Tabs */}
            <Tabs value={activeDayId} onValueChange={setActiveDayId} className="w-full flex flex-col">
                <div className="mb-4 w-full overflow-x-auto rounded-2xl border border-border bg-muted/50 p-1 custom-scrollbar">
                    <TabsList aria-label={es ? 'Días de entrenamiento' : 'Training days'} className="flex h-auto w-max min-w-full shrink-0 justify-start gap-1 rounded-xl bg-transparent p-0">
                        {routine.days.map((day) => (
                            <TabsTrigger
                                key={day.id}
                                value={day.id}
                                className="min-h-10 max-w-[18rem] shrink-0 flex-none truncate rounded-xl px-3 text-muted-foreground data-[state=active]:border-border data-[state=active]:bg-popover data-[state=active]:text-popover-foreground"
                                title={day.name}
                            >
                                {day.name}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </div>
                {routine.days.map((day) => {
                    // Group exercises by muscleGroup (Section)
                    const sections: { [key: string]: typeof day.exercises } = {};
                    day.exercises.forEach(ex => {
                        const group = ex.muscleGroup || 'General';
                        if (!sections[group]) sections[group] = [];
                        sections[group].push(ex);
                    });

                    return (
                        <TabsContent key={day.id} value={day.id} className="space-y-6 animate-in fade-in-50">

                            {/* Weekday Selector */}
                            <div className="flex flex-col gap-3 bg-muted/30 p-3 rounded-lg border sm:flex-row sm:items-center sm:justify-between">
                                <span className="text-sm font-medium text-muted-foreground">{es ? 'Día asignado' : 'Assigned day'}</span>
                                <div className="flex w-full items-center gap-2 sm:w-auto">
                                    <Calendar className="h-4 w-4 text-muted-foreground" />
                                    <Select
                                        value={dayWeekdays[day.id] || ''}
                                        onValueChange={(val) => handleWeekdayChange(day.id, val)}
                                    >
                                        <SelectTrigger aria-label={es ? 'Día asignado' : 'Assigned day'} className="h-9 w-full text-xs sm:w-[140px]">
                                            <SelectValue placeholder={es ? 'Elegir día' : 'Select day'} />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {weekdays.map(wd => (
                                                <SelectItem key={wd.value} value={wd.value}>{wd.label}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>

                            {Object.entries(sections).map(([sectionName, exercises]) => (
                                <div key={sectionName} className="space-y-3">
                                    <h3 className="text-sm font-medium text-muted-foreground uppercase tracking-wider pl-1 border-l-2 border-primary/50">
                                        {sectionName}
                                    </h3>
                                    <div className="grid gap-2 sm:grid-cols-1">
                                        {exercises.map(exercise => (
                                            <Card
                                                key={exercise.id}
                                                className="!gap-2 !rounded-2xl !p-3 !bg-popover text-popover-foreground overflow-hidden"
                                            >
                                                <div className="flex flex-col gap-2">
                                                    <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-3">
                                                        <h4 className="min-w-0 font-bold text-sm md:text-base leading-tight break-words">
                                                            {exercise.name}
                                                        </h4>
                                                        <div className="flex flex-wrap gap-1.5 sm:shrink-0 sm:justify-end">
                                                            <Badge variant="secondary" className="font-bold text-[10px] md:text-xs">
                                                                {exercise.sets} {es ? 'series' : 'sets'}
                                                            </Badge>
                                                            <Badge variant="secondary" className="font-bold text-[10px] md:text-xs">
                                                                {exercise.reps}{isTimedExercise(exercise.reps) ? '' : ' reps'}
                                                            </Badge>
                                                        </div>
                                                    </div>

                                                    {exercise.tempo && (
                                                        <div className="text-[10px] md:text-xs text-muted-foreground flex items-center gap-1.5">
                                                            <span className="font-bold text-primary italic uppercase tracking-wider">Tempo:</span>
                                                            {exercise.tempo}
                                                        </div>
                                                    )}

                                                    {exercise.notes && (
                                                        <p className="text-xs text-muted-foreground/80 italic border-l-2 pl-2 border-primary/20 break-words leading-relaxed">
                                                            {exercise.notes}
                                                        </p>
                                                    )}
                                                </div>
                                            </Card>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </TabsContent>
                    );
                })
                }
            </Tabs >

            {/* Checklist & Reminders */}
            {
                routine.tasks && routine.tasks.length > 0 && (
                    <div className="bg-amber-500/5 border border-amber-500/20 rounded-xl p-4 sm:p-5 space-y-3 mb-12">
                        <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-medium pb-2 border-b border-amber-500/10">
                            <CheckCircle2 className="h-4 w-4" />
                            <span>{es ? 'Recordatorios' : 'Reminders'}</span>
                        </div>
                        <div className="space-y-2">
                            {routine.tasks.map((task, idx) => (
                                <div key={task.id || idx} className="flex items-start gap-3 group">
                                    <div className="mt-0.5 h-4 w-4 rounded border border-amber-500/30 flex items-center justify-center shrink-0 group-hover:border-amber-500/60 transition-colors">
                                        {task.completed && <div className="h-2.5 w-2.5 bg-amber-500 rounded-sm" />}
                                    </div>
                                    <span className="text-sm text-muted-foreground leading-relaxed break-words">{task.text}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )
            }
        </div >
    )
}
