# W02 Account Email Delivery Operations Runbook

- Owner: W02 Identity
- Scope: verification, password-reset and registration-reminder delivery through the W02 Resend adapter
- Status: OPERATIONAL RUNBOOK / ALERTING CONFIGURATION NOT YET VERIFIED
- Related contract: `docs/architecture/AUTH-W02-EMAIL-OWNERSHIP-AND-W01-RETIREMENT-CONTRACT.md`
- Sending policy: `docs/operations/W02-EMAIL-SENDING-MANAGEMENT-POLICY.md`
- Last source review: 2026-12-25
- Product baseline: LuckRead has not launched; do not create legacy migration or compatibility procedures.

## 1. Architecture and evidence boundaries

W02 uses the pinned Better Auth lifecycle callbacks and one W02-owned Resend adapter. The adapter logs bounded, privacy-safe delivery outcomes. A Resend API 2xx means provider acceptance only; it does not prove inbox delivery.

The W02 Resend webhook verifies Svix signatures, enforces a 32 KiB payload bound and a five-minute timestamp window, and logs privacy-safe event metadata. It does not persist a delivery ledger, page an operator, or acknowledge that a person acted on an alert.

Evidence classes must remain separate:

1. **Worker source/CI:** code behavior and deterministic tests.
2. **Cloudflare runtime logs:** emitted event records, subject to configured retention and observability availability.
3. **Resend provider events:** provider-side accepted/delivered/bounced/complained/failed status.
4. **Inbox receipt:** user-confirmed arrival in the intended mailbox.
5. **Production deployment:** active W02 version, public route and provider webhook destination.

Never infer a later class from an earlier one.

## 2. Safe event catalogue

| Event family | Meaning | Required operator interpretation |
|---|---|---|
| `auth.email_verification.delivery_accepted` | Resend accepted a verification message | Not proof of inbox receipt |
| `auth.email_verification.delivery_failure` | Verification send failed | Use `diagnosticCode` and `deliveryAttemptId`; never search logs by recipient |
| `auth.password_reset.delivery_accepted` | Resend accepted a reset message | Not proof of inbox receipt |
| `auth.password_reset.delivery_failure` | Reset send failed | Treat as recovery-path degradation |
| `auth.registration_reminder.delivery_accepted` / `delivery_failure` | Reminder provider result | Does not change account verification state |
| `w02.email.delivery.provider_event` | Signed provider delivery event | Inspect provider event type and message context in Resend |
| `w02.email.suppression.provider_event` | Bounce, complaint or suppression event | Do not retry a suppressed recipient automatically |

Safe diagnostic fields include lifecycle purpose, bounded diagnostic code, delivery attempt ID, HTTP status, safe provider error name/code and provider message ID. Never log or paste recipient addresses, message bodies, verification/reset URLs, tokens, API keys, webhook signing secrets or raw webhook payloads.

## 3. Severity and response

### PAGE — identity email path unavailable

Trigger when repeated verification or password-reset sends fail across multiple attempts or the provider integration is unavailable.

Actions:
1. Confirm the affected W02 Worker version and inspect bounded W02 delivery failure events.
2. Classify failures as unconfigured, timeout, network failure, provider rejection or upstream 5xx/rate-limit.
3. Check Resend service status and the provider dashboard using the safe provider message ID where one exists.
4. Check W02's configured sender domain/provider status through approved dashboard access; never print secret values.
5. If provider-side outage is confirmed, stop repeated manual retries. Keep pending identities pending; do not weaken verification or activation policy.
6. Once service recovers, ask the affected user to request a normal resend/reset through the W02 public endpoint. Existing W02 budgets and cooldowns remain authoritative.
7. Record start/end, affected operation family, diagnostic codes, provider event IDs and recovery confirmation without PII.

### TICKET — individual message delayed or rejected

1. Inspect the corresponding provider message/event by provider message ID.
2. Distinguish accepted, delivered, delayed, bounced, complained and failed states.
3. For bounce/complaint/suppression, honor provider suppression. Do not repeatedly resend to the same suppressed address.
4. For transient failure, use the ordinary W02 resend/reset flow after the cause is corrected; do not create a manual bypass or direct provider-send path.
5. Confirm the user can receive the next message before considering the incident resolved.

### INFO — normal provider lifecycle event

Record only safe operational metadata. No manual retry is required for a delivered message.

## 4. Recovery rules

- Verification email failure must leave the identity in the existing pending-verification state; it must not activate an account.
- Use the public W02 verification-send route and its existing send-budget gate for resend. Do not call Better Auth internals directly.
- Password recovery uses the public W02 reset-request route and its generic response; preserve anti-enumeration.
- Never manually mint, replay, extend or disclose verification/reset tokens.
- Never bypass Turnstile, resend budgets, rate limits, activation rules or provider suppression.
- A provider timeout is an unknown delivery outcome, not proof that no message was accepted. Do not issue unbounded retries.
- Do not add a second queue, email provider, delivery database or W01 mail proxy as an incident workaround.

## 5. Existing automated provider/webhook failure coverage

The current W02 source test suite contains deterministic mocked coverage for:

- provider acceptance and opaque provider message ID logging;
- stable provider idempotency for scheduled reminder delivery;
- malformed idempotency-key rejection before network access;
- provider rejection, including HTTP 422, 429, 500 and 503;
- non-JSON provider error bodies without response-body leakage;
- timeout and network-failure classification;
- missing provider credentials failing closed;
- valid Svix signatures, invalid/missing signatures, stale/malformed timestamps, oversized webhook payloads and absent webhook secret;
- delivery and suppression event telemetry without recipient disclosure;
- webhook redelivery as telemetry-only, with no durable side effect.

These tests mock the provider/network boundary. They prove code-path handling and privacy properties only. They do **not** prove that the configured Resend account accepts a message, that a mailbox receives it, that a Resend dashboard webhook targets the deployed W02 endpoint, or that a human receives/acknowledges an operational alert. Do not repeat these unit tests as a substitute for the missing live integration evidence.

## 6. Non-production environment readiness

Read-only environment inspection on 2026-12-25 found a separate Neon project, `luckread-registration-staging`, with a default `staging` branch and database `luckread_staging`. Its application table/view inventory was empty. However, the Cloudflare account has no `luckread-w02-staging` Worker and no Hyperdrive configuration targeting this staging project. The only W02 script is `luckread-w02`, whose active version 80 is explicitly configured as `CLOUDFLARE_ENV=production` and serves 100% of its script traffic.

The current `.github/workflows/w02-deploy.yml` is production-only and hard-checks the production Worker config and production Hyperdrive target. It is not a staging deployment mechanism. Therefore, the Neon project alone is not a functional W02 staging environment.

Before live email/failure drills, provision a separate W02 staging Worker and Hyperdrive connection, dedicated staging credentials, a non-production Resend API key and webhook signing secret, a staging Turnstile secret, and a separate Resend webhook destination. Do not reuse production secrets, deployment or routes. The production version metadata did not include a source commit SHA annotation; do not infer exact deployed source parity from the version number.

### 6.1 W02 staging runtime origin contract

The W02 runtime now treats `CLOUDFLARE_ENV=staging` as a fail-closed isolated mode. It requires all of the following non-secret Worker variables; omission or malformed values returns the generic identity-service-unavailable response before request routing:

- `W02_PUBLIC_BASE_URL=https://sso.staging.luckread.com`
- `W02_INTERNAL_BASE_URL=https://luckread-w02-staging.internal`
- `W02_AUTH_BASE_URL=https://staging.luckread.com`
- `W02_APP_BASE_URL=https://staging.luckread.com`
- `W02_COOKIE_DOMAIN=.staging.luckread.com`
- `W02_TRUSTED_ORIGINS=https://staging.luckread.com,https://sso.staging.luckread.com`

These are the intended isolated hostname values, not proof that DNS, Worker routes, or service bindings exist. Staging trusted origins must remain within the staging cookie scope; canonical production origins are rejected. Verification and password-reset links are generated against the configured staging origins, never the production app/SSO hosts. The staging Worker must use its own internal service hostname, Hyperdrive, database role, rate-limit namespaces, queues, Turnstile secret, Resend API key and webhook secret.

Production behavior remains pinned to the existing canonical LuckRead origins and cookie domain; the staging variables do not override production settings. Do not add production hosts to staging trusted origins or use a production email callback URL.

## 7. Current alerting configuration assessment

Read-only Cloudflare account inspection on 2026-12-25 found:
- account notification policies contained only Cloudflare's default image-resizing and billing-budget notifications;
- no account notification webhook destination was configured;
- no Workers Observability issue automation was configured.

This does not prove that no other external notification channel exists, and it does not inspect Resend's dashboard or its webhook destination. It does establish that a W02-specific Cloudflare account alert policy/webhook was not present in the inspected account state.

**Current status: actionable W02 email alert delivery, named human owner acknowledgement, and a recovery drill are NOT VERIFIED.** Worker logs are telemetry, not an alerting system.

## 8. Alerting acceptance checklist

Before marking E1 operationally VERIFIED:

- [ ] Choose and document the notification destination and accountable on-call owner.
- [ ] Configure a W02-specific alert for repeated email delivery failures and relevant Workers Observability failures.
- [ ] Ensure alert content contains only safe diagnostic fields and no recipient/token/body/secret.
- [ ] Send a test notification and record successful receipt by the accountable owner.
- [ ] Simulate provider rejection or controlled failure in non-production.
- [ ] Verify alert delivery, acknowledgement, triage and recovery end-to-end.
- [ ] Verify bounce/complaint suppression is honored and no retry storm occurs.
- [ ] Record exact W02 source SHA, deployed version, alert policy identifier (not secret values), test evidence and recovery time.

Do not create a new notification destination or change production account alert policies as part of a source-only PR. Use a separately reviewed production configuration change after the destination and owner are explicitly selected.

## 9. Incident record template

Record:
- incident ID and UTC start/end;
- W02 deployed version and source SHA;
- affected lifecycle operation family;
- bounded diagnostic code(s), HTTP status and provider message/event ID;
- provider event classification;
- notification destination and acknowledgement time;
- mitigation and recovery action;
- confirmation of successful subsequent delivery;
- whether any user-visible verification/reset flow was affected.

Do not record email addresses, passwords, tokens, URLs containing tokens, message contents, raw payloads, API keys or signing secrets.
