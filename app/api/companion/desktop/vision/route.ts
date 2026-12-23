import {randomUUID} from 'node:crypto'
import {CompanionError,requireCompanionOAuth} from '@/lib/companion/auth'
import {requireActiveCompanionDevice} from '@/lib/companion/devices'
import {requireCompanionChatEnabled} from '@/lib/companion/feature'
import {companionJson,companionErrorResponse,readCompanionJson} from '@/lib/companion/http'
import {acquireUserChatLease,releaseUserChatLease} from '@/lib/ai/chat-lease'
import {desktopVisionInputSchema,analyzeDesktopImage} from '@/lib/ai/desktop-vision'

export const maxDuration=35
const scopes=['device:connect','ai:chat','device:desktop:control','device:desktop:read'] as const
export async function POST(request:Request){
  let lease:{userId:string;requestId:string}|null=null
  try{
    const actor=await requireCompanionOAuth(request,scopes)
    requireCompanionChatEnabled()
    const deviceId=request.headers.get('X-Novo-Device-Id')
    await requireActiveCompanionDevice(actor,deviceId)
    const parsed=desktopVisionInputSchema.safeParse(await readCompanionJson(request,2_300_000))
    if(!parsed.success)throw new CompanionError(400,'invalid_request')
    const requestId=randomUUID()
    if(!await acquireUserChatLease(actor.userId,requestId))throw new CompanionError(409,'turn_active')
    lease={userId:actor.userId,requestId}
    const result=await analyzeDesktopImage(parsed.data.image,request.signal)
    if(!result)throw new CompanionError(503,'companion_unavailable')
    const current=await requireCompanionOAuth(request,scopes)
    if(current.userId!==actor.userId||current.grantId!==actor.grantId||current.clientId!==actor.clientId)throw new CompanionError(401,'unauthorized')
    await requireActiveCompanionDevice(current,deviceId)
    if(request.signal.aborted)throw new CompanionError(409,'cancelled')
    return companionJson({text:result})
  }catch(error){return companionErrorResponse(error)}
  finally{if(lease)await releaseUserChatLease(lease.userId,lease.requestId).catch(()=>undefined)}
}
