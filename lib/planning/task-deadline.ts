// A calendar date stays actionable throughout the viewer's local day.
// A timestamp (including UTC midnight) is an explicit point in time.
export function taskDeadlineMs(value: string | null | undefined): number {
  if (!value) return Number.NaN
  const calendarDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!calendarDay) return Date.parse(value)
  const [, y, m, d] = calendarDay.map(Number)
  const end = new Date(y, m - 1, d, 23, 59, 59, 999)
  return end.getFullYear() === y && end.getMonth() === m - 1 && end.getDate() === d ? end.getTime() : Number.NaN
}

export function isTaskOverdue(value: string | null | undefined, now = Date.now()): boolean {
  return taskDeadlineMs(value) < now
}
