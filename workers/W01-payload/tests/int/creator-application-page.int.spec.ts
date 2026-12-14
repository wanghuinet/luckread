import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const workerRoot = existsSync(resolve(process.cwd(), 'src/app/(twitter-clone)/creator-application/page.tsx'))
  ? process.cwd()
  : resolve(process.cwd(), 'workers/W01-payload')
const read = (path: string) => readFileSync(resolve(workerRoot, path), 'utf8')

describe('creator qualification application page', () => {
  it('loads the authenticated principal through the W01 public API and redirects expired sessions to login', () => {
    const page = read('src/app/(twitter-clone)/creator-application/page.tsx')
    expect(page).toContain("PUBLIC_API_ORIGIN + '/v1/auth/principal'")
    expect(page).toContain('fetchJson<AuthPrincipalResponse>(request)')
    expect(page).toContain("if (response.status === 401) redirect('/login?returnTo=%2Fcreator-application')")
    expect(page).toContain("if (!principal.active) redirect('/login?returnTo=%2Fcreator-application')")
    expect(page).toContain("layer={principal.layer ?? 'L1'}")
    expect(page).not.toContain('getBetterAuthPrincipal')
    expect(page).not.toContain('W02AuthClientError')
    expect(page).not.toContain('w02-session-client')
  })

  it('reads and submits the applicant-owned application through W01 API', () => {
    const client = read('src/app/(frontend)/creator-application/CreatorApplicationClient.tsx')
    expect(client.match(/fetchJson<ApiPayload>\('\/api\/v1\/creator-applications'/g)?.length).toBe(2)
    expect(client).toContain("method: 'POST'")
    expect(client).toContain("'Idempotency-Key': requestKey.current.key")
    expect(client).toContain("credentials: 'include'")
    expect(client).toContain("cache: 'no-store'")
    expect(client).toContain("window.location.assign('/login?returnTo=%2Fcreator-application')")
  })

  it('presents pending, approved, rejected, retry and grant-pending states without claiming premature access', () => {
    const client = read('src/app/(frontend)/creator-application/CreatorApplicationClient.tsx')
    expect(client).toContain("'PENDING' ? '等待审核'")
    expect(client).toContain("'REJECTED' ? '申请未通过'")
    expect(client).toContain("'GRANTED' ? '已通过 · 权限已生效'")
    expect(client).toContain('W02 权限授予尚未确认')
    expect(client).toContain('重新提交申请')
    expect(client).toContain('刷新状态')
    expect(client).toContain('联系平台审核员重新确认授权')
  })

  it('gates creator operations at L3 and exposes the qualification entry from profile', () => {
    const studio = read('src/app/(frontend)/creator-center/page.tsx')
    const profile = read('src/app/(twitter-clone)/me/profile/page.tsx')
    expect(studio).toContain("if (principal.layer !== 'L3') redirect('/creator-application')")
    expect(profile).toContain('href="/creator-application"')
  })

  it('uses responsive shared X utilities instead of bespoke module CSS', () => {
    const client = read('src/app/(frontend)/creator-application/CreatorApplicationClient.tsx')
    expect(client).toContain('max-w-[840px]')
    expect(client).toContain('grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3')
    expect(client).toContain('focus:ring-2')
    expect(client).not.toContain('styles.')
  })
  it('preserves the canonical cookie or Bearer credential across the W01-to-W08 binding', () => {
    const client = read('src/auth/w08-creator-client.ts')
    expect(client).toContain('const headers = new Headers(request.headers)')
    expect(client).toContain("headers.delete('host')")
    expect(client).toContain("headers.delete('content-length')")
    expect(client).not.toContain("headers.delete('authorization')")
    expect(client).toContain("new Request('https://luckread-w08-creator.internal' + path")
    expect(client).toContain('headers,')
  })


  it('prepares a production L2-to-L3 browser acceptance without recording credentials', () => {
    const config = read('playwright.production.config.ts')
    const liveTest = read('tests/live/creator-qualification.production.spec.ts')
    expect(config).toContain("baseURL: 'https://mp.luckread.com'")
    expect(config).toContain('retries: 0')
    expect(config).toContain("trace: 'off'")
    expect(config).toContain("screenshot: 'off'")
    expect(config).toContain("video: 'off'")
    expect(liveTest).toContain('LUCKREAD_CREATOR_E2E_APPLICANT_EMAIL')
    expect(liveTest).toContain('LUCKREAD_CREATOR_E2E_REVIEWER_EMAIL')
    expect(liveTest).toContain("authorization: 'Bearer ' + sessionToken")
    expect(liveTest).toContain("grant_state === 'GRANTED'")
    expect(liveTest).toContain("applicantPage.goto('/creator-center'")
    expect(liveTest).toContain('sessionTokensStored: false')
    expect(liveTest).toContain('cookieValuesStored: false')
  })

  it('requires distinct creator QA accounts and validates the browser suite before production mutations', () => {
    const workflow = readFileSync(
      resolve(workerRoot, '../../.github/workflows/w01-w02-binding-deploy.yml'),
      'utf8',
    )
    const qaReadiness = workflow.indexOf('Determine optional post-deploy QA acceptance coverage')
    const browserPreflight = workflow.indexOf('Install Chromium and validate creator lifecycle browser suite before production changes')
    const w01Deploy = workflow.indexOf('Deploy W01 application with Service Binding')
    const liveRun = workflow.indexOf('Run real L2-to-L3 creator qualification browser acceptance')
    const authSmoke = workflow.indexOf('Verify real APP login and session behavior after deployment')
    const evidenceUpload = workflow.indexOf('Upload sanitized creator authorization E2E evidence')

    expect(qaReadiness).toBeGreaterThanOrEqual(0)
    expect(workflow).not.toContain('Gate creator lifecycle QA accounts before any production mutation')
    expect(workflow).not.toContain('Require verified QA credentials before production deployment')
    expect(workflow).toContain("steps.qa_readiness.outputs.auth_smoke == 'true'")
    expect(workflow).toContain("steps.qa_readiness.outputs.creator_e2e == 'true'")
    expect(workflow).toContain('LUCKREAD_CREATOR_E2E_APPLICANT_EMAIL')
    expect(workflow).toContain('LUCKREAD_CREATOR_E2E_REVIEWER_EMAIL')
    expect(workflow).not.toContain('wrangler@4.116.0 d1 migrations apply "luckread" --remote --config wrangler.jsonc')
    expect(workflow).toContain('already_applied_to_neon_luckread;schema_postflight_run=42558978832')
    expect(browserPreflight).toBeGreaterThan(qaReadiness)
    expect(w01Deploy).toBeGreaterThan(browserPreflight)
    expect(liveRun).toBeGreaterThan(w01Deploy)
    expect(authSmoke).toBeGreaterThan(w01Deploy)
    expect(evidenceUpload).toBeGreaterThan(liveRun)
  })

  it('builds and deploys W01 with the D1-free Neon production config in the coordinated D1-01 cutover', () => {
    const workflow = readFileSync(
      resolve(workerRoot, '../../.github/workflows/w01-w02-binding-deploy.yml'),
      'utf8',
    )

    expect(workflow).toContain("const w01 = read('workers/W01-payload/wrangler.neon.jsonc')")
    expect(workflow).toContain("opennextjs-cloudflare build --config=wrangler.neon.jsonc")
    expect(workflow).toContain("wrangler@4.156.0 deploy --config wrangler.neon.jsonc")
    expect(workflow).toContain("production Neon config must not bind Cloudflare D1")
    expect(workflow).toContain("readFileSync('wrangler.neon.jsonc','utf8')")
    expect(workflow).not.toContain('pnpm exec opennextjs-cloudflare build\\n')
    expect(workflow).not.toContain('deploy --config wrangler.jsonc 2>&1 | tee ../../artifacts/mapping-0/w01-w02-binding-deploy.log')
  })

  it('routes creator review identity through the W01 public API and restricts review to L7/L8', () => {
    const page = read('src/app/(frontend)/creator-review/page.tsx')
    const client = read('src/app/(frontend)/creator-review/CreatorReviewClient.tsx')
    expect(page).toContain("'https://api.luckread.com'")
    expect(page).toContain("'/v1/auth/principal'")
    expect(page).toContain('fetchJson<AuthPrincipalResponse>')
    expect(page).not.toContain('getBetterAuthPrincipal')
    expect(page).not.toContain('W02AuthClientError')
    expect(page).not.toContain('.internal')
    expect(page).toContain("principal.layer !== 'L7' && principal.layer !== 'L8'")
    expect(page).toContain("redirect('/login?returnTo=%2Fcreator-review')")
    expect(client).toContain("'/api/v1/admin/creator-applications?limit=50'")
    expect(client).toContain("'/api/v1/admin/creator-applications'")
    expect(client).toContain("'If-Match'")
    expect(client).toContain("'Idempotency-Key'")
    expect(client).toContain('通过并授予 L3')
    expect(client).toContain('重试授权')
    expect(client).toContain("onClick={() => void decide(application, 'APPROVED')")
    expect(client).not.toContain('document.getElementById')
  })

})
