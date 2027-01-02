import { CompanionError, requireCompanionOAuth } from '@/lib/companion/auth'
import { requireActiveCompanionDevice } from '@/lib/companion/devices'
import { companionErrorResponse, companionJson } from '@/lib/companion/http'
import { loadLifeBrief } from '@/lib/companion/life-brief'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const required = ['device:connect', 'tasks:read']
    const actor = await requireCompanionOAuth(request, required)
    const deviceId = request.headers.get('X-Novo-Device-Id')
    if (!deviceId) throw new CompanionError(400, 'device_id_required')
    await requireActiveCompanionDevice(actor, deviceId)
    const result = await loadLifeBrief(actor)
    const current = await requireCompanionOAuth(request, required)
    if (current.userId !== actor.userId || current.clientId !== actor.clientId || current.grantId !== actor.grantId ||
      [...actor.scopes].some(scope => !current.scopes.has(scope))) throw new CompanionError(403, 'permission_required')
    await requireActiveCompanionDevice(current, deviceId)
    return companionJson(result)
  } catch (error) { return companionErrorResponse(error) }
}
