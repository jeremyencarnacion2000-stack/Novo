import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Edit, Trash2, Clock, CalendarDays, Dumbbell, Activity, Play } from 'lucide-react'
import { Routine } from '@/types/routine'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/lib/i18n'

interface RoutineCardProps {
    routine: Routine
    onEdit: (routine: Routine) => void
    onDelete: (id: string) => void
    onView: (routine: Routine) => void
}

export function RoutineCard({ routine, onEdit, onDelete, onView }: RoutineCardProps) {
    const { language } = useTranslation()
    const es = language === 'es'
    const isStructured = routine.days && routine.days.length > 0

    const handleViewClick = () => {
        onView(routine)
    }

    return (
        <Card
            className="flex h-full cursor-pointer flex-col gap-3 !rounded-3xl !border-border/75 !bg-popover/95 text-popover-foreground transition-colors hover:border-foreground/25"
            onClick={handleViewClick}
            data-flip-from={`routine-${routine.id}`}
        >
            <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0 space-y-1">
                        <CardTitle data-shared-item="text" className="text-lg leading-tight line-clamp-2" title={routine.name}>
                            {routine.name}
                        </CardTitle>
                        <CardDescription className="text-xs line-clamp-2 break-words">
                            {routine.description}
                        </CardDescription>
                    </div>
                    <Badge variant="outline" className={cn('shrink-0 rounded-full', routine.isActive && 'border-primary/40 bg-primary/10 text-foreground')}>
                        {routine.isActive ? (es ? 'Activa' : 'Active') : (es ? 'Inactiva' : 'Inactive')}
                    </Badge>
                </div>
            </CardHeader>
            <CardContent className="flex-1 pb-3">
                <div className="space-y-4">
                    {/* Meta Info */}
                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                        <div className="flex items-center gap-1 bg-muted px-2 py-1 rounded-md">
                            <Clock className="h-3 w-3" />
                            <span>{routine.duration} min</span>
                        </div>
                        {routine.frequency && (
                            <div className="flex items-center gap-1 bg-muted px-2 py-1 rounded-md">
                                <CalendarDays className="h-3 w-3" />
                                <span className="truncate max-w-[100px]">{routine.frequency}</span>
                            </div>
                        )}
                        {routine.level && (
                            <div className="flex items-center gap-1 bg-muted px-2 py-1 rounded-md">
                                <Activity className="h-3 w-3" />
                                <span>{routine.level}</span>
                            </div>
                        )}
                        {routine.method && (
                            <div className="flex items-center gap-1 bg-muted px-2 py-1 rounded-md">
                                <Dumbbell className="h-3 w-3" />
                                <span className="truncate max-w-[100px]">{routine.method}</span>
                            </div>
                        )}
                    </div>

                    {routine.objective && (
                        <p className="text-xs text-muted-foreground italic">
                            {es ? 'Objetivo' : 'Goal'} · {routine.objective}
                        </p>
                    )}

                    {/* Structured Content Preview */}
                    {isStructured ? (
                        <div className="space-y-3">
                            <p className="text-xs font-semibold text-muted-foreground">{es ? 'Plan de entrenamiento' : 'Training plan'}</p>
                            <div className="grid gap-2">
                                {routine.days!.slice(0, 3).map((day) => {
                                    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
                                    const todayWeekday = days[new Date().getDay()]
                                    const isToday = day.weekday?.toLowerCase() === todayWeekday

                                    return (
                                        <div key={day.id} className={cn(
                                            "relative overflow-hidden rounded-xl border",
                                            isToday
                                                ? "border-primary/40 bg-primary/8"
                                                : "border-border/70 bg-muted/35"
                                        )}>
                                            <div className={cn(
                                                "flex items-start justify-between gap-2 px-3 py-2",
                                                isToday ? "bg-primary/10" : "bg-muted/65"
                                            )}>
                                                <div data-testid="routine-day-header" className="flex min-w-0 items-center gap-2">
                                                    <span className="min-w-0 font-semibold text-sm truncate" title={day.name}>{day.name}</span>
                                                    {isToday && (
                                                        <Badge variant="outline" className="h-5 shrink-0 rounded-full px-1.5 text-[10px] text-foreground">{es ? 'Hoy' : 'Today'}</Badge>
                                                    )}
                                                </div>
                                                <Badge variant="outline" className="h-5 shrink-0 rounded-full border-border/70 bg-background px-1.5 text-[10px]">
                                                    {day.exercises.length} {es ? (day.exercises.length === 1 ? 'ejercicio' : 'ejercicios') : (day.exercises.length === 1 ? 'exercise' : 'exercises')}
                                                </Badge>
                                            </div>
                                            <div className="px-3 py-2 space-y-1">
                                                {day.exercises.slice(0, 2).map(ex => (
                                                    <div key={ex.id} className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                                                        <div className={cn("h-1 w-1 rounded-full", isToday ? "bg-primary" : "bg-primary/50")} />
                                                        <span data-testid="routine-exercise-preview" className="min-w-0 flex-1 truncate">{ex.name}</span>
                                                        <span data-testid="routine-exercise-preview-meta" className="ml-auto max-w-[42%] shrink-0 truncate text-[11px] tabular-nums">{ex.sets} × {ex.reps}</span>
                                                    </div>
                                                ))}
                                                {day.exercises.length > 2 && (
                                                    <div className="pl-3 text-[11px] text-muted-foreground">
                                                        +{day.exercises.length - 2} {es ? 'más' : 'more'}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )
                                })}
                                {routine.days!.length > 3 && (
                                    <div className="text-xs text-center text-muted-foreground pt-1 font-medium">
                                        +{routine.days!.length - 3} {es ? 'días' : 'days'}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : (
                        /* Legacy Task List */
                        <div className="space-y-2">
                            <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                                {es ? 'Tareas' : 'Tasks'}
                            </div>
                            {routine.tasks.slice(0, 3).map((task) => (
                                <div key={task.id} className="flex items-center gap-2 text-sm">
                                    <div className={cn("h-2 w-2 rounded-full", task.completed ? "bg-primary" : "bg-muted-foreground/30")} />
                                    <span className={cn("truncate", task.completed && "line-through text-muted-foreground")}>
                                        {task.text}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </CardContent>
            <CardFooter className="pt-0 gap-2">
                <Button
                    className="flex-1 rounded-full bg-foreground text-background shadow-none hover:bg-foreground/90"
                    variant="default"
                    onClick={(e) => {
                        e.stopPropagation()
                        handleViewClick()
                    }}
                >
                    <Play className="h-3 w-3 mr-2" />
                    {es ? 'Ver rutina' : 'View routine'}
                </Button>
                <Button
                    variant="outline"
                    size="icon"
                    aria-label={es ? 'Editar rutina' : 'Edit routine'}
                    className="rounded-full shadow-none"
                    onClick={(e) => {
                        e.stopPropagation()
                        onEdit(routine)
                    }}
                >
                    <Edit className="h-4 w-4" />
                </Button>
                <Button
                    variant="outline"
                    size="icon"
                    aria-label={es ? 'Eliminar rutina' : 'Delete routine'}
                    className="rounded-full shadow-none"
                    onClick={(e) => {
                        e.stopPropagation()
                        onDelete(routine.id)
                    }}
                >
                    <Trash2 className="h-4 w-4" />
                </Button>
            </CardFooter>
        </Card >
    )
}
