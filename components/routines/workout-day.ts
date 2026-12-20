import type { RoutineDay } from '@/types/routine'

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

export function getDefaultRoutineDay(days: RoutineDay[], date = new Date()): RoutineDay | undefined {
    return days.find(day => day.weekday?.toLowerCase() === weekdays[date.getDay()]) ?? days[0]
}

export function isTimedExercise(target: string) {
    return /\d\s*(?:min(?:s|utos?)?|s(?:ec(?:s|onds?)?|eg(?:undos?)?)?)\b/i.test(target) || /\d+:\d{2}\b/.test(target)
}
