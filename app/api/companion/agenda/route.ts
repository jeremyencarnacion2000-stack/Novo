import { CompanionError, requireCompanionOAuth } from '@/lib/companion/auth'
import { requireActiveCompanionDevice } from '@/lib/companion/devices'
import { companionErrorResponse, companionJson, readCompanionJson } from '@/lib/companion/http'
import { listAgenda, changeAgenda, agendaSchema } from '@/lib/companion/agenda'

export const dynamic = 'force-dynamic'

async function authorize(request: Request, write = false) {
  const actor = await requireCompanionOAuth(request, ['device:connect', 'tasks:read', ...(write ? ['tasks:write'] : [])])
  const deviceId = request.headers.get('X-Novo-Device-Id')
  if (!deviceId) throw new CompanionError(400, 'device_id_required')
  await requireActiveCompanionDevice(actor, deviceId)
  return { actor, deviceId }
}

export async function GET(request: Request) {
  try {
    const { actor } = await authorize(request)
    return companionJson(await listAgenda(actor))
  } catch (error) { return companionErrorResponse(error) }
}

export async function POST(request: Request) {
  try {
    const { actor, deviceId } = await authorize(request, true)
    const parsed = agendaSchema.safeParse(await readCompanionJson(request, 4096))
    if (!parsed.success) throw new CompanionError(400, 'invalid_request')
    return companionJson(await changeAgenda(actor, deviceId, parsed.data))
  } catch (error) { return companionErrorResponse(error) }
}
