/** @jest-environment node */
jest.mock("@/lib/mcp/auth",()=>({validateMcpBearerToken:jest.fn()}))
jest.mock('@/lib/companion/auth',()=>({
  CompanionError:jest.requireActual('@/lib/companion/auth').CompanionError,
  requireCompanionOAuth:jest.fn(),
}))
jest.mock('@/lib/companion/devices',()=>({requireActiveCompanionDevice:jest.fn()}))
jest.mock('@/lib/companion/life-brief',()=>({loadLifeBrief:jest.fn()}))
import {GET} from './route'
import {CompanionError, requireCompanionOAuth} from '@/lib/companion/auth'
import {requireActiveCompanionDevice} from '@/lib/companion/devices'
import {loadLifeBrief} from '@/lib/companion/life-brief'

const actor={userId:'owner',clientId:'client',grantId:'grant',scopes:new Set(['device:connect','tasks:read','calendar:read']),expiresAt:2_000_000_000}
const request=(device=true)=>new Request('https://novo.test/api/companion/life-brief?userId=other',{headers:device?{'X-Novo-Device-Id':'device'}:{}})
beforeEach(()=>{
  jest.resetAllMocks()
  ;(requireCompanionOAuth as jest.Mock).mockResolvedValue(actor)
  ;(requireActiveCompanionDevice as jest.Mock).mockResolvedValue({})
  ;(loadLifeBrief as jest.Mock).mockResolvedValue({owner:'owner'})
})
test('owner comes only from OAuth; verifies device and grant at both boundaries',async()=>{
  const response=await GET(request())
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({owner:'owner'})
  expect(requireCompanionOAuth).toHaveBeenCalledTimes(2)
  expect(requireActiveCompanionDevice).toHaveBeenCalledTimes(2)
  expect(loadLifeBrief).toHaveBeenCalledWith(actor)
})
test('missing or revoked device never reads private context',async()=>{
  expect((await GET(request(false))).status).toBe(400)
  ;(requireActiveCompanionDevice as jest.Mock).mockRejectedValueOnce(new CompanionError(403,'device_revoked'))
  expect((await GET(request())).status).toBe(403)
  expect(loadLifeBrief).not.toHaveBeenCalled()
})
test('discard response when scope is removed during the read',async()=>{
  ;(requireCompanionOAuth as jest.Mock).mockResolvedValueOnce(actor).mockResolvedValueOnce({...actor,scopes:new Set(['device:connect','tasks:read'])})
  expect((await GET(request())).status).toBe(403)
})
