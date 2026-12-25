// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const configs = [
  new URL('../../wrangler.jsonc', import.meta.url),
  new URL('../../wrangler.neon.jsonc', import.meta.url),
]

describe('W01 identity retirement configuration', () => {
  it.each(configs)('does not declare W02-owned registration or authentication bindings (%s)', (url) => {
    const config = JSON.parse(readFileSync(url, 'utf8')) as {
      vars?: Record<string, unknown>
      ratelimits?: Array<{ name?: string }>
    }
    expect(config.vars?.REGISTRATION_INGRESS_MODE).toBeUndefined()
    expect((config.ratelimits ?? []).map(item => item.name).filter(name => name?.startsWith('AUTH_'))).toEqual([])
  })
})
