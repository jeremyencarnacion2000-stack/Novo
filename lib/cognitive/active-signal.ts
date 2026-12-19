// One shared "what's the active platform signal right now" reader, so the
// Ahora hero card and the AI chat context can never disagree about which
// signal to show. Priority: Notion, then Calendar (both directly actionable
// "do something about your schedule/tasks right now" signals), then Gmail/
// Books (lower-urgency awareness signals) — all logged today wins over
// nothing. (The ambient ToastInsight surface doesn't use this — it shows
// whatever TwinEvolutionLog entry is newest, regardless of type, which is
// the right behavior for a general activity feed.)

import { prisma } from '@/lib/prisma';
import { asRecord } from './ambient-twin-primitives';

export interface ActiveSignal {
  id: string;
  changeType: string;
  description: string;
  createdAt: Date;
  platform: 'notion' | 'todoist' | 'calendar' | 'gmail' | 'books' | 'device';
}

const PLATFORM_PREFIX_PRIORITY: { prefix: string; platform: ActiveSignal['platform'] }[] = [
  { prefix: 'notion_', platform: 'notion' },
  { prefix: 'todoist_', platform: 'todoist' },
  { prefix: 'calendar_', platform: 'calendar' },
  { prefix: 'gmail_', platform: 'gmail' },
  { prefix: 'books_', platform: 'books' },
  { prefix: 'device_', platform: 'device' },
];

export async function getActiveSignal(userId: string, allowedSources?: readonly string[]): Promise<ActiveSignal | null> {
  const [settings, excluded, revoked] = await Promise.all([
    prisma.userSettings.findUnique({ where: { userId }, select: { settings: true } }),
    prisma.novoSignalSourcePreference.findMany({ where: { userId, excludedAt: { not: null } }, select: { source: true } }),
    prisma.integrationPermission.findMany({ where: { userId, revokedAt: { not: null } }, select: { provider: true } }),
  ]);
  const prefs = asRecord(settings?.settings);
  if (prefs.ambientTwinPaused === true || prefs.cognitiveLearningPaused === true || prefs.proactiveSuggestionsPaused === true) return null;
  const blockedSources = new Set([...excluded.map(source => source.source), ...revoked.map(permission => permission.provider)]);
  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  for (const { prefix, platform } of PLATFORM_PREFIX_PRIORITY) {
    if (blockedSources.has(platform) || (allowedSources && !allowedSources.includes(platform))) continue;
    const signal = await prisma.twinEvolutionLog.findFirst({
      where: { userId, changeType: { startsWith: prefix }, createdAt: { gte: todayStart, lte: now } },
      orderBy: { createdAt: 'desc' },
    });
    if (signal) {
      return {
        id: signal.id,
        changeType: signal.changeType,
        description: signal.description,
        createdAt: signal.createdAt,
        platform,
      };
    }
  }

  return null;
}
