import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 provider webhook ingress cost guards', () => {
  it('applies existing global/IP public ingress limits before buffering or forwarding provider bytes', () => {
    const routes = [
      'src/app/api/v1/webhooks/hyperswitch/route.ts',
      'src/app/api/v1/webhooks/revenuecat/route.ts',
      'src/app/api/v1/webhooks/sumsub/buyer-jurisdiction/route.ts',
    ]
    for (const path of routes) {
      const route = read(path)
      const post = route.slice(route.indexOf('export async function POST'))
      expect(post).toContain('await enforcePublicReadRateLimit(request)')
      expect(post).toContain('TrafficLimitError')
      expect(post).toContain('rateLimitResponse(request)')
      expect(post.indexOf('await enforcePublicReadRateLimit(request)'))
        .toBeLessThan(post.indexOf('await readBoundedProviderWebhookBody(request, errorResponse)'))
      expect(post.indexOf('await readBoundedProviderWebhookBody(request, errorResponse)'))
        .toBeLessThan(post.indexOf('forwardW07'))
      expect(post).toContain('rawBody')
    }
  })

  it('keeps the original bounded provider bytes unchanged for W07 signature verification', () => {
    const reader = read('src/subscription/provider-webhook-body.ts')
    expect(reader).toContain('MAX_PROVIDER_WEBHOOK_BODY_BYTES = 1024 * 1024')
    expect(reader).toContain('reader.cancel()')
    for (const path of [
      'src/app/api/v1/webhooks/hyperswitch/route.ts',
      'src/app/api/v1/webhooks/revenuecat/route.ts',
      'src/app/api/v1/webhooks/sumsub/buyer-jurisdiction/route.ts',
    ]) {
      const route = read(path)
      expect(route).toContain('rawBody })')
      expect(route).not.toContain('request.json()')
      expect(route).not.toContain('request.text()')
    }
  })
})
