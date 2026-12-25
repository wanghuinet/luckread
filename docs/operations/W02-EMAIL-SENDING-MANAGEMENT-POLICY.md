# W02 Email Sending Management Policy

- Owner: W02 Identity
- Status: source policy; live provider metrics and alert delivery are not yet verified
- Applies to: account verification, password reset, and unverified-registration reminders
- Architecture: Better Auth lifecycle callbacks -> one W02 Resend adapter -> Resend
- Related runbook: `W02-ACCOUNT-EMAIL-DELIVERY-RUNBOOK.md`
- Product baseline: LuckRead has not launched; no legacy email traffic or data needs migration.

## 1. Operating principles

1. Keep account email inside W02. Do not create a mail Worker, email microservice, second provider, second database, or second queue.
2. Better Auth owns identity lifecycle and token semantics. W02 supplies only the LuckRead callback adapter, policy gates, and operational telemetry that Better Auth does not provide.
3. Resend is the delivery provider and source of provider delivery/suppression events.
4. Separate interactive transactional sends from scheduled reminders. They have different retry semantics.
5. A provider API acceptance is not inbox delivery. Report accepted, delivered, bounced, complained, suppressed, and user-confirmed inbox receipt as distinct states.
6. Never log recipient addresses, tokens, token-bearing URLs, message content, raw provider payloads, or credentials.

## 2. Mail catalogue and send ownership

| Message | Trigger / owner | Current control |
|---|---|---|
| Email verification | Better Auth callback, invoked through W02 registration/resend boundary | 1-hour token expiry; W02 IP and recipient edge limits; durable recipient budget; provider idempotency key |
| Password reset | Better Auth native `sendResetPassword` callback | Better Auth reset lifecycle and generic public response; provider idempotency key |
| Registration reminders | Existing W02 scheduled lifecycle dispatcher | At most 24-hour, 3-day and 7-day reminders while account remains pending and eligible; same recipient budget; durable action claim and provider idempotency |
| Email-change verification | Not enabled as a current product flow | Do not add templates or dispatch paths until explicitly enabled |

The initial verification email is sent through the explicit W02 registration operation after identity persistence. Better Auth automatic sign-up sending remains disabled to avoid a second send path. Do not turn it on without removing the explicit send path and proving exactly-once behavior.

## 3. Verification-send budget

The current durable per-recipient policy is:

- minimum interval: 60 seconds;
- maximum: 5 sends per one-hour window;
- maximum: 10 sends per one-day window;
- keyed recipient values are HMAC pseudonyms, not raw email addresses;
- edge limits additionally constrain client IP and recipient keys;
- inactive durable budget records are pruned after 30 days.

These are anti-abuse limits, not a delivery retry schedule. A rejected budget check must not call Resend. Do not increase limits to work around provider delivery failures.

## 4. Failure classification and retry policy

### Interactive verification and password-reset sends

- Perform one provider request per user operation.
- Use the deterministic Resend idempotency key for the same lifecycle token/URL.
- Do not run an unbounded in-request retry loop.
- If the outcome is uncertain (timeout/network failure), preserve the lifecycle state and let the user retry through the normal W02 endpoint after the existing controls permit it. The same lifecycle operation uses the same provider idempotency key.
- Never mint a replacement token or bypass resend budgets as an operational workaround.

### Scheduled registration reminders

Only transient delivery failures are retryable:

| Failure | Classification | Action |
|---|---|---|
| Network failure / timeout | Transient | Retry with bounded exponential backoff |
| HTTP 408 / 429 | Transient | Retry with bounded backoff; respect provider throttling |
| HTTP 5xx | Transient | Retry with bounded backoff |
| Missing provider configuration | Permanent | Mark action DEAD; alert/configuration repair |
| Other HTTP 4xx (e.g. 401, 403, 422) | Permanent | Mark action DEAD; fix credentials, sender or request; do not retry repeatedly |
| Budget suppression | Policy suppression, not provider failure | Defer and re-evaluate under the existing budget |
| Bounce / complaint / provider suppression | Recipient/provider suppression | Do not manually retry or bypass Resend suppression |

Reminder retries use the existing durable action record and fencing token. The backoff starts at 60 seconds, doubles up to a 60-minute cap, and stops after 12 attempts. The provider idempotency key is stable for the same reminder action. Permanent provider rejections must be dead-lettered immediately, not sent through all retry attempts.

Do not add a new queue or delivery ledger for these rules. Reuse the existing W02 lifecycle action store.

## 5. Provider events and suppression

- The W02 webhook validates Svix signatures, timestamp skew and payload size before accepting known delivery/suppression event types.
- Resend maintains provider-side suppression for addresses it has bounced or received complaints about. W02 telemetry is not a replacement suppression database.
- Do not retry a bounced, complained or provider-suppressed recipient through a manual provider call.
- Webhook telemetry currently does not persist a per-message delivery ledger or notify a human operator. Do not claim that it does.
- If future product requirements require LuckRead-owned suppression state, first prove a gap in Resend's provider suppression and define a minimal, privacy-safe requirement before adding persistence.

## 6. Deliverability metrics and review

Use Resend's native email metrics and event details as the source of truth. Do not build a parallel analytics service for the initial transactional volume.

Review by message purpose and sender domain:

- attempted and provider-accepted volume;
- delivered, delayed, bounced, complained, failed and suppressed counts;
- bounce and complaint rates as reported by Resend;
- HTTP 4xx/429/5xx and timeout counts;
- reminder retry/dead-letter counts;
- verification budget suppressions;
- provider event-to-alert acknowledgement time once alerting is configured.

Interpretation rules:

- Below 100 sends in a review window, inspect absolute event counts and individual provider events; percentages are statistically volatile.
- Resend's current acceptable-use limits require bounce rate below 4% and complaint rate below 0.08%. Treat these as hard provider boundaries, not operating targets.
- Recommended internal warning thresholds: bounce rate >=2% or complaint rate >=0.04%; critical thresholds: bounce rate >=3% or complaint rate >=0.06%. Evaluate both rolling 7-day and 30-day windows when there are at least 100 sends in the denominator. These are conservative operating thresholds, not observed LuckRead metrics or provider guarantees.
- Below 100 sends, do not let percentages hide individual incidents: any complaint, hard bounce, suppression, or repeated provider rejection requires review. Any complaint should trigger immediate investigation regardless of volume.
- At warning, pause non-essential registration reminders and investigate sender/domain/provider health. At critical, keep reminders paused and escalate to the provider/operator. Do not weaken verification or password-reset security controls; transactional flows remain subject to provider availability and account status.
- Any complaint, hard bounce, provider suppression, or sudden cluster of failures should be investigated even when aggregate percentages are low.
- A provider `delivered` event is not proof that the message appeared in the primary inbox. User-confirmed receipt is a separate evidence class.

No live Resend metric snapshot or human alert acknowledgement is claimed by this source policy.

## 7. Sender and message hygiene

- Authenticate the sending domain with SPF, DKIM and DMARC.
- Keep links on a domain aligned with the sender identity and the configured environment; staging messages must never link to production identity routes.
- Send both plain-text and HTML bodies.
- Keep verification and password-reset messages concise and functional. Avoid marketing content, open/click tracking, and unnecessary third-party assets in security-sensitive messages.
- Use a recognizable monitored sender address rather than an unmonitored no-reply mailbox.
- Keep transactional account mail separate from any future marketing/broadcast stream at the provider/domain level. Do not introduce marketing mail in this work.

## 8. Staging isolation: minimum necessary

For an email-only non-production rehearsal:

- required: a separate W02 staging Worker, Hyperdrive pointing only to the existing staging Neon project, and non-production Resend API/webhook credentials;
- required when the staging route is exercised: staging-only public/internal origins and a test recipient mailbox;
- Turnstile test configuration is needed only when the test exercises a Turnstile-protected path;
- separate rate-limit namespaces are needed only when the staging Worker binds/consumes those namespaces or shared state could affect production;
- separate queues are needed only when the exercised code path requires queue bindings. Do not create queues solely for email delivery;
- no production Worker, Hyperdrive, database, sender credential, webhook destination, queue, DNS route or rate-limit state may be used for test sends or failure injection.

The presence of a staging Neon project alone does not prove an end-to-end staging environment. Provision only dependencies required by the exact tested path.

## 9. Known operational gaps

The source implementation and mocked tests do not prove:

- real Resend acceptance or inbox receipt;
- the active Resend webhook destination;
- configured actionable alert delivery and named human acknowledgement;
- a non-production failure/recovery drill;
- live bounce/complaint rates or sender-domain reputation.

Keep these gaps visible in the runbook. Do not solve them by adding a second mail service, durable ledger, or broad staging infrastructure without evidence.

## 10. References

- Resend Acceptable Use Policy: https://resend.com/legal/acceptable-use
- Resend deliverability and domain warm-up: https://resend.com/guides/email/deliverability/warm-up?type=existing
- Resend email suppression visibility: https://resend.com/changelog/email-suppression-visibility
