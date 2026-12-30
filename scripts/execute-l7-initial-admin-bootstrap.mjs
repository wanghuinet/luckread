import process from 'node:process'

const fail = (message) => {
  console.error(message)
  process.exitCode = 1
}

const oidcRequestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL
const oidcRequestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
if (!oidcRequestUrl || !oidcRequestToken) {
  fail('GitHub Actions OIDC context is unavailable.')
} else {
  try {
    const oidcUrl = new URL(oidcRequestUrl)
    oidcUrl.searchParams.set('audience', 'luckread-w02-l7-bootstrap')
    const oidcResponse = await fetch(oidcUrl, {
      headers: { authorization: 'Bearer ' + oidcRequestToken, accept: 'application/json' },
      cache: 'no-store',
    })
    if (!oidcResponse.ok) throw new Error('GitHub Actions OIDC token issuance failed')
    const oidcPayload = await oidcResponse.json()
    if (typeof oidcPayload.value !== 'string' || oidcPayload.value.length < 100) {
      throw new Error('GitHub Actions returned an invalid OIDC token')
    }

    const response = await fetch('https://api.luckread.com/api/v1/admin/bootstrap/initial-l7-admin', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + oidcPayload.value,
        accept: 'application/json',
      },
      cache: 'no-store',
    })
    const text = await response.text()
    let payload
    try { payload = JSON.parse(text) } catch { payload = null }
    const grant = payload?.data
    if (
      !response.ok ||
      grant?.assignmentId !== 'ra-l7-initial-admin-v1' ||
      grant?.roleId !== 'admin' ||
      grant?.scopeType !== 'global' ||
      grant?.validUntil !== null ||
      !Number.isSafeInteger(grant?.roleVersion) ||
      grant.roleVersion < 1 ||
      typeof grant?.subjectId !== 'string' ||
      !['wanghuinet'].includes(grant?.workflowActor) ||
      typeof grant?.workflowRunId !== 'string' ||
      typeof grant?.replayed !== 'boolean'
    ) {
      console.error(JSON.stringify({
        phase: 'L7_INITIAL_ADMIN_BOOTSTRAP',
        status: response.status,
        error: payload?.error?.code ?? 'BOOTSTRAP_RESULT_INVALID',
        message: 'W02 did not confirm the exact fixed-target permanent L7 assignment.',
      }))
      process.exitCode = 1
    } else {
      console.log(JSON.stringify({
        phase: grant.replayed ? 'L7_INITIAL_ADMIN_ALREADY_GRANTED' : 'L7_INITIAL_ADMIN_GRANTED',
        roleId: grant.roleId,
        scopeType: grant.scopeType,
        validUntil: grant.validUntil,
        roleVersion: grant.roleVersion,
        workflowRunId: grant.workflowRunId,
        replayed: grant.replayed,
      }, null, 2))
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : 'L7 initial admin bootstrap failed')
  }
}
