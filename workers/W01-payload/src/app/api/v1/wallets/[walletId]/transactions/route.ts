import { authorizeWalletReadPermission, mapOrderAdapterError, orderAdapterError } from '../../../../../../commerce/w07-commerce-client.js'
import { resolveCookieSubscriptionPrincipal, callW07Subscription, W07SubscriptionClientError } from '../../../../../../subscription/w07-subscription-client.js'
import { W08CreatorClientError } from '../../../../../../auth/w08-creator-client.js'
import { TrafficLimitError, enforcePublicReadRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'
type RouteContext={params:Promise<{walletId:string}>}
/** Transaction history is cursor-paginated and cannot bypass wallet ownership. */
export async function GET(request:Request,context:RouteContext):Promise<Response>{
 try{
  await enforcePublicReadRateLimit(request)
  const {walletId}=await context.params
  if(typeof walletId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(walletId))return orderAdapterError(404,'RESOURCE_NOT_FOUND','Wallet not found')
  const principal=await resolveCookieSubscriptionPrincipal(request);if(principal instanceof Response)return principal
  const denied=await authorizeWalletReadPermission(request,principal,walletId);if(denied)return denied
  const cursor=new URL(request.url).searchParams.get('cursor'),query=cursor===null?'':'?cursor='+encodeURIComponent(cursor)
  return await callW07Subscription({request,pathname:'/wallets/'+encodeURIComponent(walletId)+'/transactions'+query,method:'GET',principal})
 }catch(error){
  if(error instanceof TrafficLimitError)return rateLimitResponse(request)
  if(error instanceof W07SubscriptionClientError)return orderAdapterError(error.status,error.code,error.message)
  if(error instanceof W08CreatorClientError)return orderAdapterError(503,'AUTHORIZATION_UNAVAILABLE','Wallet authorization unavailable')
  return mapOrderAdapterError(error)
 }
}
