import { createHmac, randomBytes } from 'node:crypto'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import type { PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { MCP_SCOPES } from './scopes'

export const MCP_DEVICE_SCOPES = [
  'tasks:read', 'tasks:write', 'goals:read', 'goals:write', 'recommendations:read',
  'projects:read', 'projects:write', 'routines:read', 'routines:write', 'calendar:read', 'calendar:write', 'calendar:google:write',
  'recommendations:update', 'activity:write', 'twin:read',
  'integrations:read', 'integrations:write', 'device:activity:write',
  'device:connect', 'ai:chat', 'device:activity:read', 'device:work:read', 'device:work:execute',
  'device:work-context:read', 'device:work-context:write',
  'projects:read', 'device:work:read', 'device:work:execute',
] as const
export type McpDeviceScope = (typeof MCP_DEVICE_SCOPES)[number]

function tokenPepper(): string {
  const configured = process.env.MCP_TOKEN_PEPPER || process.env.NEXTAUTH_SECRET
  if (configured) return configured

  // Tests and local prototypes can exercise the implementation without
  // embedding a production secret. Production must explicitly configure one.
  if (process.env.NODE_ENV !== 'production') return 'novo-local-mcp-token-pepper'
  throw new Error('MCP_TOKEN_PEPPER or NEXTAUTH_SECRET must be configured in production')
}

export function hashMcpPersonalAccessToken(token: string): string {
  return createHmac('sha256', tokenPepper()).update(token).digest('hex')
}

export function normalizeMcpDeviceScopes(scopes: readonly string[]): McpDeviceScope[] {
  const allowed = new Set<string>(MCP_SCOPES)
  const requested = new Set(scopes.filter((s) => allowed.has(s) && (MCP_DEVICE_SCOPES as readonly string[]).includes(s)))
  requested.add('tasks:read')
  return [...requested] as McpDeviceScope[]
}

export function createMcpPersonalAccessTokenSecret(): string {
  return `novo_mcp_${randomBytes(32).toString('base64url')}`
}

export function mcpTokenPrefix(token: string): string {
  return token.slice(0, 17)
}

export async function issueMcpPersonalAccessToken(input: {
  userId: string
  name: string
  scopes: readonly string[]
  expiresAt: Date
}, db: Pick<PrismaClient, 'mcpPersonalAccessToken'> = prisma) {
  const token = createMcpPersonalAccessTokenSecret()
  const scopes = normalizeMcpDeviceScopes(input.scopes)
  const record = await db.mcpPersonalAccessToken.create({
    data: {
      userId: input.userId,
      name: input.name.trim(),
      tokenPrefix: mcpTokenPrefix(token),
      tokenHash: hashMcpPersonalAccessToken(token),
      scopes,
      expiresAt: input.expiresAt,
    },
  })

  return { record, token }
}

export async function validateMcpPersonalAccessToken(token: string): Promise<
  | { ok: true; userId: string; authInfo: AuthInfo; tokenId: string }
  | { ok: false }
> {
  if (!token.startsWith('novo_mcp_') || token.length < 30) return { ok: false }

  const record = await prisma.mcpPersonalAccessToken.findUnique({
    where: { tokenHash: hashMcpPersonalAccessToken(token) },
    select: {
      id: true,
      userId: true,
      scopes: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
    },
  })

  if (!record || record.revokedAt || !record.expiresAt || record.expiresAt <= new Date()) return { ok: false }

  const now = new Date()
  // Usage is an approximate audit timestamp; authorization is still checked on every request.
  if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() >= 5 * 60 * 1000) {
    await prisma.mcpPersonalAccessToken.update({
      where: { id: record.id },
      data: { lastUsedAt: now },
      select: { id: true },
    })
  }

  return {
    ok: true,
    userId: record.userId,
    tokenId: record.id,
    authInfo: {
      token,
      clientId: `novo-device:${record.id}`,
      scopes: record.scopes,
      expiresAt: Math.floor(record.expiresAt.getTime() / 1000),
    },
  }
}
