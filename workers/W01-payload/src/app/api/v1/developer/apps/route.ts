import { createDeveloperApp, listDeveloperApps } from '@/developer-apps/developer-app-client'

export async function GET(request: Request): Promise<Response> {
  return listDeveloperApps(request)
}

export async function POST(request: Request): Promise<Response> {
  return createDeveloperApp(request)
}
