# AUTH Platform Anti-Abuse — Source Reuse Audit (2026-12-20)

- Contract: `AUTH-PLATFORM-ANTI-ABUSE-001.v2.md`
- Repository baseline: `main` = `9355a8b8422cb159ceff7c08d924c79183fe1d30`
- Audit type: GitHub source / metadata / package / license / test-structure inspection; no code copied, no runtime tests executed locally, no production configuration changed.
- PR carrying this audit: #2650 (same contract PR; not merged).

## 1. LuckRead source baseline — facts verified at main SHA

### Existing implementation that must be reused

| Existing source | Verified capability | Boundary / limitation |
|---|---|---|
| `workers/W01-payload/src/auth/registration-fingerprint.ts` | Canonical JSON request fingerprint; HMAC-SHA256 key version `k1`; minimum 32-byte secret; constant-time comparison; legacy SHA-256 compatibility comparison. | This is an idempotency/request-payload fingerprint, **not** a device fingerprint or bot detector. It currently lives in W01 and must move with registration authority only as part of the verified W02 cutover. |
| `workers/W01-payload/src/auth/registration-fingerprint.test.ts` | Tests key separation, stable canonicalization, no raw password disclosure in digest, secret length validation and legacy compatibility. | Does not test device correlation, bot detection, abuse-rate effectiveness or false positives. |
| `workers/W01-payload/src/auth/traffic-limit.ts` | Existing Cloudflare RateLimit binding helper; origin-wide + endpoint/key-part buckets; fail unavailable if required bindings/context are missing. | Current registration call site supplies only `ip:<cf-connecting-ip>` plus origin-wide bucket. It does not correlate email, device, account graph or behavior. RateLimit binding semantics are not a strict global quota. |
| `workers/W02-identity/src/auth/session-rate-limit.ts` | Existing W02 pattern for account + session + endpoint buckets, with explicit unavailable/limited outcomes. | Applies to authenticated session operations, not registration. Reuse its approach and existing binding model; do not create a new limiter service. |
| `workers/W02-identity/src/auth/better-auth.ts` | Better Auth is the W02 identity runtime and already owns email verification, session and MFA configuration. | Better Auth is not a bot/risk engine. Do not replace it or modify its core. |
| `workers/W02-identity/src/neon/registration-operation-postgres.ts` on main and operation coordinator in PR #2649 | Existing W02 operation persistence foundation, reservation/idempotency and fenced lifecycle; PR #2649 composes identity materialization, consent handoff and projection intent. | The PR description still records missing internal route/consent implementation, W01 caller cutover, authenticated Outbox consumer/ack, anti-abuse boundary and E2E. Do not duplicate this transaction system. |

### Important correction to the older registration baseline

The 2026-12-17 baseline document contains a finding that the stored registration payload fingerprint is an unkeyed SHA-256 over password-bearing canonical JSON. The current main source at SHA `9355a8b...` implements versioned HMAC-SHA256 (`hmac-sha256:k1:`) and retains a legacy SHA-256 comparison path for compatibility. Therefore that old finding must not be repeated as the current active-path implementation without checking actual stored records and legacy usage. The current code still computes a legacy digest for compatibility; removal requires an evidence-backed compatibility plan, not a blind deletion.

The same baseline document records a Cloudflare zone/WAF snapshot and old main SHA `9bcd6b...`. Those live configuration observations are stale relative to the current main SHA and must be re-read read-only before any WAF/rate-rule recommendation or configuration change.

## 2. Open-source candidates — fixed revisions and decisions

### A. OpenFingerprint

- Repository: https://github.com/Mokto/openfingerprint
- Audited commit: `035a4b59321cd93f2e126d46d0ae68ba3d2b3de7`
- Latest commit observed: 2026-12-16
- Metadata at audit: MIT; 7 stars; 2 forks; 147 tracked tree entries.
- Components: standalone TypeScript browser SDK; Rust API; API uses Redis for cached registry/short-lived identifications and optional PostgreSQL visitor reconciliation.
- Evidence: SDK declares zero runtime dependencies and no telemetry/remote code; repo provides browser behavior tests and API tests.
- Security/fit limits stated by upstream: internal API listener has no authentication and must be private-network-only; browser profile hashes are pseudonymous groupings, not person or physical-device identities; collisions and split identities occur; comparable accuracy to FingerprintJS is not established; VPN/proxy classification remains unknown; datasets have their own licenses.
- **Decision: PORT / limited SDK evaluation.** The SDK's browser evidence collector is the only plausible low-infrastructure reuse slice. If adopted, send its bounded evidence to W02 and treat all client-originated fields as spoofable, low-confidence inputs. Do not deploy its Rust API, Redis or PostgreSQL visitor store as a separate service under the current architecture contract. Review data-source licenses, privacy disclosure/consent, fingerprint retention and third-party notices before package adoption.

### B. FCaptcha

- Repository: https://github.com/WebDecoy/FCaptcha
- Audited commit: `9b1a93db5ccf9aeb0f1beb277a53339675ce18bd`
- Latest commit observed: 2026-12-19
- Metadata at audit: MIT; 319 stars; 32 forks; 679 tracked tree entries.
- Components/evidence: Go, Python and Node server implementations; Better Auth example; single-use token/siteverify integration examples; hostname/action checks; replay/failure tests; browser benchmark harness; server-parity tests; accessibility checks.
- Upstream benchmark caveat: captured human/agent traces are not a representative human population; 0% observed FPR means no sample in that corpus crossed the threshold, not a population-level zero false-positive rate. Simulated personas are not counted as observed humans.
- Privacy/architecture caveat: self-hosted server retains short-lived IP-keyed state in memory/optional Redis; no cross-session tracking by design; client collects extensive behavioral/environmental signals. Hosted mode sends signals to WebDecoy and is not the selected option.
- **Decision: PATTERN_ONLY initially; PORT only after a bounded W02-compatible adapter proof.** MIT permits adaptation subject to notice preservation, but the complete server is a separate Go/Node/Python process and does not fit the no-new-service/Worker architecture. Do not run hosted FCaptcha. Candidate reusable ideas: challenge token contract, server-side verification, nonce/replay prevention, action/hostname binding, evidence reasons, false-positive benchmark discipline. Any copied source requires exact file-level provenance and a Worker runtime/crypto/latency review.

### C. Tirreno

- Repository: https://github.com/tirrenotechnologies/tirreno
- Audited commit: `3fe61404cf14a8c025f3a2aa49e01415801c9b49`
- Latest commit observed: 2026-12-05
- Metadata at audit: AGPL-3.0; 1,608 stars; 185 forks; 2,176 tracked tree entries; PHP/PostgreSQL.
- Relevant modules include device/event entities, rule services, risk-score queue handler, review queue and event tracking.
- Runtime requires PHP/Apache/PostgreSQL and its own scheduled processing, which would introduce a parallel application/runtime architecture.
- **Decision: PATTERN_ONLY / no source import.** AGPL-3.0 is incompatible with unreviewed direct incorporation into LuckRead's proprietary codebase; obtain a separate legal assessment before any linking, deployment or derivative use. Reuse only high-level event/rule/review concepts.

### D. Trench

- Repository: https://github.com/trytrench/trench
- Audited commit: `b6050f6e83de586b3c79a728ff6b320935cab378`
- Latest commit observed: 2024-04-26; repository README explicitly says under development.
- Metadata at audit: AGPL-3.0; 215 stars; 19 forks; 510 tracked tree entries.
- **Decision: REJECT for direct integration.** Stale maintenance signal, explicitly under development, AGPL-3.0 and separate service/database architecture. Do not spend implementation time on it.

### E. ThreatLib candidate previously mentioned

- URL previously proposed: https://github.com/Blackplane-Systems/Threatlib
- GitHub repository and commit endpoints returned 404 during this audit.
- **Decision: NOT VERIFIED / remove from candidate shortlist.** Do not rely on earlier descriptions until a valid canonical repository and fixed revision are supplied.

## 3. Architecture decision

Do not combine these projects as four independently deployed fraud platforms. The current architecture constraints rule out deploying OpenFingerprint's Rust+Redis service, FCaptcha's separate server, Tirreno or Trench as new services.

Preferred reuse sequence:

1. Keep Better Auth, W02 registration operation store, existing W01/W02 Service Binding and existing rate-limit bindings.
2. Complete the W02 registration authority operation already under PR #2649 before adding anti-abuse logic to the new route.
3. Reuse W02 account/session/endpoint rate-limit pattern for W02 registration-specific keys; derive keys server-side and do not trust forwarded client identity headers except Cloudflare-authenticated ingress metadata.
4. Evaluate OpenFingerprint's MIT SDK as an optional browser evidence collector only; W02 must validate schema, size, version and freshness and must never treat client fingerprint as identity proof.
5. Add a W02-owned server-side challenge verification adapter. Prefer an existing managed challenge provider with server-side verification over deploying a new CAPTCHA server; require action/hostname binding, expiry, single-use/replay protection, explicit outage policy and test doubles. FCaptcha's protocol/tests are reference material, not an approved new service.
6. Keep risk policy and identity-level risk state in W02. Other existing domain Workers execute only domain-specific restrictions through their existing authority boundaries.
7. Build a measured synthetic attack corpus and separately labelled legitimate-user cohort before tuning thresholds. Never use the FCaptcha benchmark's reported rates as LuckRead's achieved rates.

## 4. Current execution status

| Work item | Status | Evidence / remaining work |
|---|---|---|
| Main baseline rechecked | VERIFIED | `9355a8b8422cb159ceff7c08d924c79183fe1d30` |
| Existing request fingerprint audited | VERIFIED | W01 HMAC-SHA256 v1 code + unit tests; not device fingerprint |
| Existing W01/W02 rate-limit patterns audited | VERIFIED | W01 traffic limiter; W02 session limiter |
| Candidate repo metadata/license/structure sampled | PARTIAL | Four valid repos pinned; full dependency/CVE/build/benchmark audit remains |
| OpenFingerprint SDK reuse | PARTIAL | MIT and source structure inspected; runtime/privacy/security integration proof absent |
| FCaptcha reuse | PATTERN_ONLY | MIT and benchmark/tests inspected; server architecture does not fit current no-new-service constraint |
| Tirreno direct reuse | REJECT | AGPL-3.0 and PHP/Postgres runtime mismatch |
| Trench direct reuse | REJECT | AGPL-3.0, stale commit, README says under development |
| ThreatLib | NOT VERIFIED | Candidate URL returned 404 |
| W02 complete registration route | PARTIAL | PR #2649 remains open; see its explicit remaining-work list |
| W02 registration anti-abuse | MISSING | No completed W02-owned risk/challenge/correlation boundary evidenced |
| Cross-account graph / coordinated abuse | MISSING | No verified production implementation identified in this audit |
| Full platform content/social abuse enforcement | NOT VERIFIED | Requires separate per-domain source audit and tests |

## 5. PR #2649 evidence

- PR: https://github.com/wanghuinet/luckread/pull/2649
- Head SHA observed: `04c7c2c7ed5c36ef21da7fa539156d4ca15e5ab3`
- Three check runs were visible for this head at audit time and each reported `success`: Security Hardening, Lightweight admission and overlap check, and verify.
- The commit status endpoint returned an empty array. Check-run success is not equivalent to full registration E2E acceptance.
- The PR body still lists W02 consent persistence/internal transport, W01 caller cutover, authenticated Outbox consumer delivery/ack, registration anti-abuse boundary and E2E verification as remaining work.
- No merge, deployment, production DDL, traffic cutover or production data mutation is authorized by this audit.

## 6. Immediate implementation order

1. Finish PR #2649's missing W02-owned registration transaction and authenticated projection delivery path, with E2E and failure/replay/concurrency coverage.
2. Implement W02 registration risk contract and policy evaluator using existing bindings and persisted operation context; do not build a second registration transaction.
3. Integrate server-side challenge verification and replay protection.
4. Add optional client evidence collection only after privacy review; W02 must remain authoritative and tolerate absent/spoofed client signals.
5. Extend risk checks into existing W03/W05/W06/W07/W08 domain boundaries, starting with abuse cases that can be measured and reversed.
6. Add shadow-mode metrics, human review/appeal and controlled enforcement; keep all production activation separately authorized.

## 7. Non-authorization

This audit does not authorize PR merge, production migrations, deployment, Cloudflare/WAF/rate-limit configuration changes, secrets or binding changes, traffic cutover, or production account actions.
