import {randomUUID} from 'node:crypto'
import {CompanionError,requireCompanionOAuth} from '@/lib/companion/auth'
import {requireActiveCompanionDevice} from '@/lib/companion/devices'
import {requireCompanionChatEnabled} from '@/lib/companion/feature'
import {companionJson,companionErrorResponse,readCompanionJson} from '@/lib/companion/http'
import {acquireUserChatLease,releaseUserChatLease} from '@/lib/ai/chat-lease'
import {desktopPlanInputSchema,proposeDesktopPlan} from '@/lib/ai/desktop-plan'

export const maxDuration=30
const scopes=['device:connect','ai:chat','device:desktop:control'] as const

export async function POST(request:Request){
  let lease:{userId:string;requestId:string}|null=null
  try{
    const actor=await requireCompanionOAuth(request,[...scopes])
    requireCompanionChatEnabled()
    const deviceId=request.headers.get('X-Novo-Device-Id')
    await requireActiveCompanionDevice(actor,deviceId)
    const parsed=desktopPlanInputSchema.safeParse(await readCompanionJson(request,128*1024))
    if(!parsed.success)throw new CompanionError(400,'invalid_request')
    const input=parsed.data
    // The desktop catalogue is explicitly shared for this one inference.
    // Never accept screenshots, HWNDs, executable paths or cached user tokens here.
    if(!actor.scopes.has('device:desktop:read'))for(const app of input.apps)app.read=false
    const requestId=randomUUID()
    if(!await acquireUserChatLease(actor.userId,requestId))throw new CompanionError(409,'turn_active')
    lease={userId:actor.userId,requestId}
    const plan=await proposeDesktopPlan(input,request.signal)
    if(!plan)throw new CompanionError(503,'companion_unavailable')
    const current=await requireCompanionOAuth(request,[...scopes])
    if(current.userId!==actor.userId||current.grantId!==actor.grantId||current.clientId!==actor.clientId)throw new CompanionError(401,'unauthorized')
    await requireActiveCompanionDevice(current,deviceId)
    if(request.signal.aborted)throw new CompanionError(409,'cancelled')
    return companionJson(plan)
  }catch(error){return companionErrorResponse(error)}
  finally{if(lease)await releaseUserChatLease(lease.userId,lease.requestId).catch(()=>undefined)}
}
