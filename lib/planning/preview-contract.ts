import { z } from 'zod'
import { instantSchema, timezoneSchema } from './schedule'

export const planningPreviewSchema = z.object({
  start: instantSchema, end: instantSchema, timezone: timezoneSchema,
  includeGoogle: z.boolean().default(false),
  useTwinPreferences: z.boolean().default(false),
  availability: z.array(z.object({ start: instantSchema, end: instantSchema }).strict()).min(1).max(100),
  reserveMinutesPerDay: z.number().int().min(0).max(480).default(0),
}).strict()
