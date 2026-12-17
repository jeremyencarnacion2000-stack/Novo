// Calendar Event Aggregator - Unifies events from all modules

import { prisma } from './prisma';
import { startOfDay, endOfDay } from 'date-fns';
import { calendarService } from './google';
import { Prisma } from '@prisma/client';
import { recurrenceSchema, recurringStarts, routineStarts } from './planning/schedule';

export interface CalendarEvent {
    id: string;
    title: string;
    start: Date;
    end: Date;
    allDay: boolean;
    source: 'google' | 'checklist' | 'project' | 'school' | 'routine' | 'habit' | 'business' | 'holidays' | 'novo';
    color: string;
    metadata?: {
        projectId?: string;
        courseId?: string;
        routineId?: string;
        priority?: string;
        weight?: number;
        description?: string;
        isHoliday?: boolean;
        taskId?: string;
        googleEventId?: string;
    };
}

// Color scheme for sources
const SOURCE_COLORS = {
    google: '#A5B4FC',      // Indigo 300
    checklist: '#67E8F9',   // Cyan 300
    project: '#6EE7B7',     // Emerald 300
    school: '#C4B5FD',      // Violet 300
    routine: '#FDBA74',     // Orange 300
    habit: '#5EEAD4',       // Teal 300
    business: '#FCA5A5',    // Red 300
    holidays: '#CBD5E1',    // Slate 300
    novo: '#818CF8',        // Indigo 400 — native/AI-created events
};

export class CalendarAggregator {
    /**
     * Get all events for a date range from all sources
     */
    static async getEventsForRange(
        userId: string,
        start: Date,
        end: Date,
        sources?: string[],
        timezone = 'UTC',
        onSourceUnavailable?: (source: string) => void,
    ): Promise<CalendarEvent[]> {
        const events: CalendarEvent[] = [];

        const enabledSources = sources || ['google', 'checklist', 'project', 'school', 'routine', 'habit', 'business', 'holidays', 'novo'];

        // Fetch from all enabled sources in parallel
        const promises: Promise<CalendarEvent[]>[] = [];

        if (enabledSources.includes('novo')) {
            promises.push(this.getNovoEvents(userId, start, end));
        }
        if (enabledSources.includes('google')) {
            promises.push(this.getGoogleEvents(userId, start, end, onSourceUnavailable));
        }
        if (enabledSources.includes('checklist')) {
            promises.push(this.getChecklistEvents(userId, start, end));
        }
        if (enabledSources.includes('project')) {
            promises.push(this.getProjectEvents(userId, start, end));
        }
        if (enabledSources.includes('school')) {
            promises.push(this.getSchoolEvents(userId, start, end));
        }
        if (enabledSources.includes('routine')) {
            promises.push(this.getRoutineEvents(userId, start, end, timezone));
        }
        if (enabledSources.includes('habit')) {
            promises.push(this.getHabitEvents(userId, start, end));
        }
        if (enabledSources.includes('business')) {
            promises.push(this.getBusinessEvents(userId, start, end));
        }
        if (enabledSources.includes('holidays')) {
            promises.push(this.getHolidayEvents(start, end));
        }

        const results = await Promise.all(promises);
        results.forEach(sourceEvents => events.push(...sourceEvents));

        // Sort by start date
        const syncedIds = new Set(events.filter(e => e.source === 'novo').flatMap(e => e.metadata?.googleEventId ? [e.metadata.googleEventId] : []));
        return events.filter(e => e.source !== 'google' || !syncedIds.has(e.id.replace('google:event:', '')))
            .sort((a, b) => a.start.getTime() - b.start.getTime());
    }

    /**
     * Get native Novo calendar events — created directly by the user or by
     * the AI assistant via the CREATE_EVENT action.
     */
    private static async getNovoEvents(
        userId: string,
        start: Date,
        end: Date
    ): Promise<CalendarEvent[]> {
        const [events, tasks] = await Promise.all([prisma.calendarEvent.findMany({
            where: {
                userId,
                cancelledAt: null,
                start: { lt: end },
                OR: [{ end: { gt: start } }, { recurrence: { not: Prisma.DbNull } }],
            },
        }), prisma.task.findMany({ where: { userId, archivedAt: null, status: { not: 'done' },
            scheduledStart: { lt: end }, scheduledEnd: { gt: start } } })]);

        const native = events.flatMap(event => {
          const rule = recurrenceSchema.safeParse(event.recurrence);
          const duration = +event.end - +event.start;
          const starts = rule.success ? recurringStarts(event.start, rule.data, new Date(+start - duration), end)
            : [event.start].filter(s => s < end && +s + duration > +start);
          return starts.map(s => ({
            id: `novo:event:${event.id}:${s.toISOString()}`,
            title: event.title,
            start: s,
            end: new Date(+s + duration),
            allDay: event.allDay,
            source: 'novo' as const,
            color: SOURCE_COLORS.novo,
            metadata: {
                description: event.description || undefined,
                googleEventId: event.googleEventId || undefined,
            },
          }));
        });
        return [...native, ...tasks.filter(t => t.scheduledStart && t.scheduledEnd).map(t => ({
          id: `novo:task:${t.id}`, title: t.title, start: t.scheduledStart!, end: t.scheduledEnd!,
          allDay: false, source: 'novo' as const, color: SOURCE_COLORS.novo,
          metadata: { taskId: t.id, priority: t.priority },
        }))];
    }

    /**
     * Get Business events (deals with expectedClose)
     */
    private static async getBusinessEvents(
        userId: string,
        start: Date,
        end: Date
    ): Promise<CalendarEvent[]> {
        const deals = await prisma.deal.findMany({
            where: {
                userId,
                expectedClose: {
                    gte: start,
                    lte: end,
                },
            },
            include: {
                client: true,
            },
        });

        return deals.map(deal => ({
            id: `business:deal:${deal.id}`,
            title: `🤝 Deal: ${deal.title} (${deal.client.name})`,
            start: startOfDay(deal.expectedClose!),
            end: endOfDay(deal.expectedClose!),
            allDay: true,
            source: 'business' as const,
            color: SOURCE_COLORS.business,
            metadata: {
                description: `Value: $${deal.value} | Stage: ${deal.stage} | Probability: ${deal.probability}%`,
            },
        }));
    }

    /**
     * Get Google Calendar events
     */
    private static async getGoogleEvents(
        userId: string,
        start: Date,
        end: Date,
        onSourceUnavailable?: (source: string) => void,
    ): Promise<CalendarEvent[]> {
        try {
            const events = await calendarService.listEventsForUser(userId, start.toISOString(), 50, end.toISOString());
            return events
                .filter((e: any) => e.start?.dateTime || e.start?.date)
                .map((e: any) => {
                    const isAllDay = !e.start?.dateTime;
                    return {
                        id: `google:event:${e.id}`,
                        title: e.summary || '(Sin título)',
                        start: new Date(e.start.dateTime || e.start.date),
                        end: new Date(e.end.dateTime || e.end.date),
                        allDay: isAllDay,
                        source: 'google' as const,
                        color: SOURCE_COLORS.google,
                        metadata: {
                            description: e.description || undefined,
                        },
                    };
                });
        } catch {
            // Keep native calendar events while letting evidence consumers report a partial read.
            onSourceUnavailable?.('google');
            return [];
        }
    }

    /**
     * Get Daily Checklist events (tasks with dueDate)
     */
    private static async getChecklistEvents(
        userId: string,
        start: Date,
        end: Date
    ): Promise<CalendarEvent[]> {
        const items = await prisma.checklistItem.findMany({
            where: {
                userId,
                dueDate: {
                    gte: start,
                    lte: end,
                },
            },
        });

        return items.map(item => ({
            id: `checklist:${item.id}`,
            title: item.text,
            start: startOfDay(item.dueDate!),
            end: endOfDay(item.dueDate!),
            allDay: true,
            source: 'checklist' as const,
            color: SOURCE_COLORS.checklist,
            metadata: {
                priority: item.priority,
            },
        }));
    }

    /**
     * Get Project events (subtasks with dueDate)
     */
    private static async getProjectEvents(
        userId: string,
        start: Date,
        end: Date
    ): Promise<CalendarEvent[]> {
        const projects = await prisma.project.findMany({
            where: {
                userId,
            },
            include: {
                subtasks: {
                    where: {
                        dueDate: {
                            gte: start,
                            lte: end,
                        },
                    },
                },
            },
        });

        const events: CalendarEvent[] = [];

        for (const project of projects) {
            for (const subtask of project.subtasks) {
                events.push({
                    id: `project:${project.id}:subtask:${subtask.id}`,
                    title: `${project.title}: ${subtask.title}`,
                    start: startOfDay(subtask.dueDate!),
                    end: endOfDay(subtask.dueDate!),
                    allDay: true,
                    source: 'project',
                    color: SOURCE_COLORS.project,
                    metadata: {
                        projectId: project.id,
                        priority: project.priority,
                    },
                });
            }
        }

        return events;
    }

    /**
     * Get School events (assignments and exams)
     */
    private static async getSchoolEvents(
        userId: string,
        start: Date,
        end: Date
    ): Promise<CalendarEvent[]> {
        const courses = await prisma.course.findMany({
            where: {
                userId,
            },
            include: {
                grades: {
                    where: {
                        date: {
                            gte: start,
                            lte: end,
                        },
                    },
                },
            },
        });

        const events: CalendarEvent[] = [];

        for (const course of courses) {
            for (const grade of course.grades) {
                // Show future assignments/exams (those without score yet or all)
                events.push({
                    id: `school:${course.id}:grade:${grade.id}`,
                    title: `${course.code}: ${grade.name}`,
                    start: startOfDay(grade.date),
                    end: endOfDay(grade.date),
                    allDay: true,
                    source: 'school',
                    color: SOURCE_COLORS.school,
                    metadata: {
                        courseId: course.id,
                        weight: grade.weight,
                        description: `${grade.category} - ${grade.weight}% of grade`,
                    },
                });
            }
        }

        return events;
    }

    /**
     * Get Routine events (recurring daily blocks)
     */
    private static async getRoutineEvents(userId: string, start: Date, end: Date, timezone: string): Promise<CalendarEvent[]> {
        const routines = await prisma.routine.findMany({ where: { userId, isActive: true, archivedAt: null }, include: { days: { select: { weekday: true } } } });
        return routines.flatMap(routine => {
          let days: string[] = [];
          try { const parsed = JSON.parse(routine.daysOfWeek || "[]"); if (Array.isArray(parsed)) days = parsed.filter(d => typeof d === "string"); } catch { /* legacy value */ }
          days = [...new Set([...days, ...routine.days.flatMap(d => d.weekday ? [d.weekday] : [])])];
          const time = routine.scheduledTime;
          if (!time || !days.length) return [];
          return routineStarts(time, days, timezone, start, end).map(s => ({ id: "routine:" + routine.id + ":" + s.toISOString(),
            title: routine.name, start: s, end: new Date(+s + routine.duration * 60000), allDay: false,
            source: "routine" as const, color: SOURCE_COLORS.routine, metadata: { routineId: routine.id, description: routine.description } }));
        });
    }

    /**
     * Get Habit events (habit check-ins)
     */
    private static async getHabitEvents(
        userId: string,
        start: Date,
        end: Date
    ): Promise<CalendarEvent[]> {
        const trackers = await prisma.tracker.findMany({
            where: {
                userId,
                type: 'habit',
            },
            include: {
                entries: {
                    where: {
                        // Assuming date is stored as string in format YYYY-MM-DD
                        // We'll need to filter in memory for now
                    },
                },
            },
        });

        const events: CalendarEvent[] = [];

        for (const tracker of trackers) {
            for (const entry of tracker.entries) {
                const entryDate = new Date(entry.date);

                // Check if entry is in range
                if (entryDate >= start && entryDate <= end) {
                    // Only show completed habits (value > 0)
                    if (entry.value > 0) {
                        events.push({
                            id: `habit:${tracker.id}:entry:${entry.id}`,
                            title: `✓ ${tracker.name}`,
                            start: startOfDay(entryDate),
                            end: endOfDay(entryDate),
                            allDay: true,
                            source: 'habit',
                            color: SOURCE_COLORS.habit,
                            metadata: {
                                description: `Completed ${tracker.name}`,
                            },
                        });
                    }
                }
            }
        }
        return events;
    }

    /**
     * Get Holiday events for 2026
     */
    private static async getHolidayEvents(
        start: Date,
        end: Date
    ): Promise<CalendarEvent[]> {
        const holidays2026 = [
            { date: '2026-01-01', title: 'New Year\'s Day' },
            { date: '2026-01-06', title: 'Epiphany' },
            { date: '2026-01-21', title: 'Our Lady of Altagracia' },
            { date: '2026-01-26', title: 'Duarte\'s Day' },
            { date: '2026-02-14', title: 'Valentine\'s Day' },
            { date: '2026-02-27', title: 'Independence Day' },
            { date: '2026-04-03', title: 'Good Friday' },
            { date: '2026-05-01', title: 'Labor Day' },
            { date: '2026-05-31', title: 'Mother\'s Day' },
            { date: '2026-06-04', title: 'Corpus Christi' },
            { date: '2026-08-16', title: 'Restoration Day' },
            { date: '2026-09-24', title: 'Our Lady of Mercedes' },
            { date: '2026-11-06', title: 'Constitution Day' },
            { date: '2026-12-24', title: 'Christmas Eve' },
            { date: '2026-12-25', title: 'Christmas Day' },
            { date: '2026-12-31', title: 'New Year\'s Eve' },
        ];

        return holidays2026
            .map(h => ({
                date: new Date(h.date),
                title: h.title
            }))
            .filter(h => h.date >= start && h.date <= end)
            .map(h => ({
                id: `holiday:${h.date.toISOString()}`,
                title: `🎉 ${h.title}`,
                start: startOfDay(h.date),
                end: endOfDay(h.date),
                allDay: true,
                source: 'holidays' as const,
                color: SOURCE_COLORS.holidays,
                metadata: { isHoliday: true }
            }));
    }
}
