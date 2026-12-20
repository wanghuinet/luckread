import { getDeveloperApp, updateDeveloperApp } from '@/developer-apps/developer-app-client'

type RouteContext = { params: Promise<{ appId: string }> }

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { appId } = await context.params
  return getDeveloperApp(request, appId)
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const { appId } = await context.params
  return updateDeveloperApp(request, appId)
}
