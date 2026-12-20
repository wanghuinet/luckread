# LuckRead MiniApp Runtime & Platform API Specification v1.0

> Status: CONTRACT SPECIFICATION / IMPLEMENTATION NOT VERIFIED.
> Parent contract: `docs/70-OPEN-PLATFORM-DEVELOPER-APPS-MINIAPPS-GAMES-CONTRACT-v1.5.md`.
> Product scope: Developer Console and Creator Center only. This document specifies the developer-facing platform contract and the SDK/runtime that developers build against; it does not specify consumer APP/H5/PC user-experience delivery.
> Baseline reviewed: `main@f1e8bc6737b57b88e0f2d4c6a50a453acc63020a`, plus the open-platform v1.5 contract branch. This is a design contract, not evidence that the APIs or runtime exist.

## 1. Purpose and non-negotiable design

LuckRead must provide a coherent MiniApp development platform, not a loose collection of REST endpoints. The platform contract has four distinct surfaces:

1. **MiniApp Runtime SDK**: APIs called by code running inside an approved MiniApp in the LuckRead host.
2. **Developer Platform OpenAPI**: server APIs used by the Creator Center / Developer Console and authorized developer tooling for app registration, builds, releases, permissions, diagnostics and analytics.
3. **Domain APIs**: existing platform capabilities reached through W01 and delegated to their existing authority owners (W02/W03/W05/W06/W07/W08/W10/W11).
4. **Provider adapters**: optional, separately approved integrations such as TikTok, Meta, Google and X. A provider adapter is not part of the MiniApp Runtime and cannot be inferred from OAuth login support.

No MiniApp may access databases, R2 buckets, Worker bindings, internal Worker endpoints, Queue/Workflow internals, Hyperdrive, secrets, Payload internals or another MiniApp's storage. No arbitrary developer server-side JavaScript/WASM/Node process executes in a privileged Worker environment. No new Worker, database domain, Queue or Service Binding is authorized by this specification.

## 2. Protocol and package conventions

- Public server APIs use the existing canonical `/v1` API namespace and existing OpenAPI file: `contracts/openapi/v1/openapi.yaml`.
- Do not create a second OpenAPI document or duplicate existing endpoint definitions. New operations must be added to the canonical OpenAPI only after owner, DTO, scope, error, quota, persistence and tests are admitted.
- Runtime APIs use the `lr.*` namespace and are versioned by Runtime ABI, not by inventing REST endpoints for local device operations.
- Every package declares `runtimeApiVersion`, `minimumHostVersion`, `manifestVersion`, `entrypoints`, `permissions`, `networkDomains`, `resourceBudgets` and immutable artifact digest.
- Runtime ABI compatibility is explicit: additive optional fields are backward compatible; removing/renaming methods, changing security semantics or narrowing previously granted behavior requires a major ABI version and migration window.
- SDK packages and CLI binaries are version-pinned and reproducible. The SDK is a typed convenience layer over documented Runtime and OpenAPI contracts, not a bypass around them.
- All identifiers are opaque. Clients must not infer database IDs, tenant ownership or internal topology from identifiers.

## 3. Runtime capability model

Every capability follows the same admission sequence:

`manifest declaration → developer explanation → platform policy check → review (when sensitive) → user consent (when required) → runtime grant → call-time enforcement → audit/usage event`.

A declared capability is not automatically granted. A user denial, expired grant, app suspension, incompatible host, missing device capability or policy block must fail closed with a stable error code. Capability grants are scoped to app ID, release digest, user/session, device context and purpose; they cannot be transferred to another app or release.

### 3.1 P0 Runtime API catalog

| Namespace | P0 methods | Purpose | Default |
|---|---|---|---|
| `lr.app` | `getInfo()`, `getEnvironment()`, `getLaunchOptions()` | Read app/release/runtime metadata and sanitized launch parameters | Allow |
| `lr.lifecycle` | `onLaunch(fn)`, `onShow(fn)`, `onHide(fn)`, `onError(fn)`, `off(event, fn)` | Lifecycle events and error observation | Allow |
| `lr.navigation` | `navigateTo(route, params?)`, `redirectTo(route, params?)`, `navigateBack(delta?)`, `reLaunch(route, params?)`, `getCurrentRoute()` | In-app route navigation only | Allow |
| `lr.network` | `request(options)`, `uploadFile(options)`, `downloadFile(options)`, `connectSocket(options)` | Network operations with domain allowlist, TLS and resource limits | Permission + allowlist |
| `lr.storage` | `get(key)`, `set(key, value)`, `remove(key)`, `clear()`, `getInfo()` | App-scoped local key/value storage | Allow within quota |
| `lr.filesystem` | `chooseFile(options)`, `readFile(ref)`, `writeTempFile(data)`, `removeTempFile(ref)`, `getFileInfo(ref)` | Sandboxed temporary files and user-selected files | User gesture / permission |
| `lr.media` | `chooseImage(options)`, `previewImage(options)`, `chooseVideo(options)`, `getMediaInfo(ref)`, `playAudio(options)`, `stopAudio()`, `playVideo(options)` | Media selection and playback | User gesture / permission |
| `lr.device` | `getSystemInfo()`, `getNetworkType()`, `vibrate(options?)`, `setScreenOrientation(value)` | Limited device metadata and non-sensitive controls | Allow or permission |
| `lr.clipboard` | `getText()`, `setText(text)` | Clipboard access | User gesture + consent |
| `lr.share` | `createLink(options)`, `share(options)` | Platform-mediated sharing and signed deep links | User gesture |
| `lr.auth` | `getAuthState()`, `login(options)`, `requestUserConsent(options)`, `revokeGrant(grantId)` | Platform-mediated identity and consent | Explicit user action |
| `lr.permission` | `getGranted()`, `request(capabilities)`, `openSettings()` | Inspect/request/revoke runtime grants | Allow |
| `lr.content` | `getContent(id)`, `listContent(options)` | Access only content exposed by an approved public API and the current principal's permissions | Scope + domain policy |
| `lr.social` | `follow(target)`, `unfollow(target)`, `createComment(options)`, `listComments(options)` | Social operations through W05-owned APIs | Scope + domain policy |
| `lr.commerce` | `createOrder(options)`, `getOrder(orderId)`, `getEntitlements()` | Commerce operations through W07-owned APIs | Approved commerce scope; purchase confirmation |
| `lr.analytics` | `track(eventName, properties)` | Developer-declared, schema-limited product events | Allow within quota/policy |

The method names above are the proposed stable SDK surface. They are not claims that implementations or endpoints currently exist. Method signatures, platform support and permission details must be represented in generated SDK types and contract tests before a method is marked IMPLEMENTED.

### 3.2 P1 / deferred Runtime capabilities

The following must not block a secure P0 baseline and must remain unavailable until platform support and risk review are proven:

- Camera capture, microphone/recording, precise location, Bluetooth, NFC, contacts, calendar, background location and other sensitive device APIs.
- Push notification registration, scheduled/background execution and persistent sockets beyond explicitly approved limits.
- Native plugin execution, arbitrary file-system access, arbitrary URL schemes, unrestricted external navigation and custom native modules.
- Game controller, advanced graphics/WebGL extensions, native game engine bindings, cloud save and leaderboard APIs until resource, moderation and data ownership are verified.
- Payments beyond the existing W07-approved order/payment/entitlement flow.
- Cross-app invocation or data sharing beyond a narrowly scoped, user-approved, reviewed contract.

### 3.3 Unsupported capability behavior

The Runtime must expose `lr.app.getEnvironment()` with a capability support matrix for the current host. Unsupported methods must reject with `CAPABILITY_UNAVAILABLE`; they must not silently fall back to browser globals, native bridges, hidden endpoints or another app's privileges.

## 4. Manifest contract

A package manifest is declarative and must be validated before build, upload, review and launch. Minimum logical shape:

```json
{
  "manifestVersion": "1",
  "appId": "opaque-platform-id",
  "name": "Example MiniApp",
  "version": "1.0.0",
  "entrypoints": { "main": "src/main" },
  "runtime": {
    "apiVersion": "1.0",
    "minimumHostVersion": "1.0.0"
  },
  "permissions": [],
  "networkDomains": [],
  "resourceBudgets": {
    "maxPackageBytes": 0,
    "maxStorageBytes": 0,
    "maxConcurrentRequests": 0,
    "maxExecutionTimeMs": 0
  },
  "privacy": {
    "policyUrl": "https://developer.example/privacy",
    "dataPurposes": []
  }
}
```

The zero values above are schema placeholders, not permitted production limits. Actual quotas must be supplied by a measured platform policy and displayed in Developer Console. The manifest must reject unknown privileged capabilities, wildcard domains, unsafe schemes, malformed URLs, undeclared data purposes, duplicate permissions and incompatible Runtime versions.

Manifest changes to permissions, domains, privacy purposes, entrypoints or resource budgets create a new immutable manifest digest and may trigger re-review. A published release cannot be mutated in place.

## 5. Permission and consent contract

Permission declarations are capability identifiers, not role names. Initial capability families:

- `runtime.network.request`
- `runtime.storage.local`
- `runtime.files.user-selected`
- `runtime.media.image`
- `runtime.media.video`
- `runtime.device.basic-info`
- `runtime.clipboard.read`
- `runtime.clipboard.write`
- `runtime.share.create`
- `identity.login`
- `identity.profile.basic`
- `content.read`
- `social.read`
- `social.write`
- `commerce.order.create`
- `commerce.order.read`
- `analytics.event.write`

Rules:

1. Scopes gate API families; W08/CASL and the domain owner still authorize the concrete resource and action.
2. End-user consent is separate from developer organization membership and OAuth client authorization.
3. A developer cannot self-grant user consent or grant capabilities to another app.
4. Sensitive permissions require purpose text, data category, retention disclosure, review and user consent where applicable.
5. Revocation must take effect server-side and in the Runtime; cached grants cannot survive app suspension or token revocation.
6. A permission prompt must identify the requesting app, purpose and data category. No bundled consent for unrelated purposes.
7. No global user directory, private messages, device fingerprint, raw session token, full contact list or unrestricted location API is exposed to MiniApps.

## 6. Runtime request and response semantics

All asynchronous Runtime methods return a Promise. A successful call resolves to a typed result; a failed call rejects with a canonical `LrError`:

```ts
type LrError = {
  code: string;
  message: string;
  requestId: string;
  retryable: boolean;
  details?: Record<string, unknown>;
};
```

Required common codes include:

- `INVALID_ARGUMENT`
- `NOT_AUTHENTICATED`
- `CONSENT_REQUIRED`
- `PERMISSION_DENIED`
- `CAPABILITY_UNAVAILABLE`
- `APP_SUSPENDED`
- `RELEASE_REVOKED`
- `RUNTIME_INCOMPATIBLE`
- `RESOURCE_LIMIT_EXCEEDED`
- `QUOTA_EXCEEDED`
- `NETWORK_NOT_ALLOWED`
- `RATE_LIMITED`
- `TIMEOUT`
- `CONFLICT`
- `NOT_FOUND`
- `SERVICE_UNAVAILABLE`
- `INTERNAL_ERROR`

Messages are developer-actionable but must not reveal secrets, internal hostnames, risk scores, policy thresholds or other tenants' data. `requestId` must correlate client, W01 and domain-side logs without embedding personal data.

## 7. Developer Platform OpenAPI groups

The following are logical API groups, not a declaration that every route already exists. Existing operations in `contracts/openapi/v1/openapi.yaml` and `contracts/api/api-inventory.v1.json` must be reused. Before adding an operation, reconcile path + HTTP method + operationId + DTO + owner; do not create a duplicate route or a parallel API catalog.

| Group | Candidate operations | Authority / gate |
|---|---|---|
| Developer identity and org | Read developer profile; list orgs/members; invite/remove member; view role grants | W02 identity, existing org owner and W08/CASL |
| App registry | Create/read/update app metadata; list apps; rotate/revoke app credentials | W02 for client credentials; canonical app metadata owner must be established before persistence |
| Manifest and validation | Validate manifest; return structured diagnostics and policy violations | W01 public entry; Runtime/build validator; W06 policy decisions |
| Build and artifacts | Create build; upload artifact using existing approved storage path; query build; inspect digest/SBOM/scan | Existing artifact/storage owner; no direct bucket credentials |
| Releases | Create release candidate; submit review; query review; publish/rollback request; suspend request | W06 review; release-state owner must be explicitly registered; W01 is gateway only |
| Runtime diagnostics | Query compatible host/ABI matrix, crash summaries and resource usage | Existing telemetry/analytics owners; no raw user private data |
| Sharing | Create/revoke signed share link; inspect aggregate share results | W05 share authority; W11 derived analytics |
| Analytics | Query app/release/time-window aggregates and event validation status | W11 only when D1-05 schema/runtime is VERIFIED |
| Webhooks | Manage event subscriptions and delivery attempts | Reuse admitted webhook/event delivery path; no assumed standalone service |
| Growth | Draft campaign, validate creative, request review, view provider connection and campaign state | Provider-neutral contract; W06/W10/W12 gates; no real spend without separate authorization |

Proposed path families from the parent contract remain candidates: `/developer/*`, `/miniapps/*`, `/miniapps/{appId}/builds/*`, `/miniapps/{appId}/releases/*`, `/miniapps/{appId}/sharing/*`, `/miniapps/{appId}/analytics/*`, `/miniapps/{appId}/campaigns/*`, `/developer/ad-accounts/*`. They must not be added mechanically if an equivalent canonical path already exists.

## 8. Canonical HTTP API rules

Every admitted operation must define:

- `operationId`, method/path, owner Worker and public/private classification.
- Authentication mode, audience, required scopes and CASL resource action.
- Request/response DTOs with strict unknown-field handling and size bounds.
- Stable success status and canonical error responses.
- Cursor pagination for large collections; maximum page size and stable ordering.
- Idempotency key semantics for retryable mutations and retention window.
- Rate limits, quotas, payload limits, timeout and retry behavior.
- Read/write classification, cache policy and authorization-aware cache keys.
- Audit event, privacy classification, retention and data deletion behavior.
- Contract tests, owner integration tests and E2E evidence.
- Deprecation policy and minimum supported SDK/Runtime version.

Mutations must be safe under duplicate requests and concurrent retries. A timeout does not imply failure; clients must query operation status or retry with the same idempotency key. Do not automatically retry non-idempotent mutations without an idempotency contract.

## 9. Build, artifact and release API lifecycle

Required developer workflow:

`create app → validate manifest → local preview → build → upload → verify digest → scan → submit review → receive decision → publish → monitor → rollback/suspend`.

- Build output is immutable and content-addressed by digest.
- Upload initiation and completion must be bound to the developer organization, app ID, build ID, declared size and allowed media type.
- Server verifies actual bytes, digest, archive traversal, decompression limits, malware, secrets, dependency licenses and package structure.
- A successful upload is not approval; scan success is not policy approval; approval is not publication.
- Release publication binds app ID, manifest digest, artifact digest, Runtime ABI and review decision.
- Rollback selects a previously approved immutable release; it cannot reactivate a revoked or unsafe artifact.
- App suspension and emergency release revocation must block future launches and define behavior for already-open sessions.
- Build and review operations expose durable status and safe retry semantics; duplicate submissions cannot create duplicate releases or review cases.

## 10. Network, storage and isolation rules

- Network requests are HTTPS-only by default and restricted to manifest-declared domains and platform-approved endpoints.
- Block localhost, private networks, link-local, cloud metadata, unsupported schemes, DNS rebinding, redirect escape and oversized responses.
- No arbitrary proxying, open redirect or server-side fetch controlled by untrusted MiniApp input.
- Local storage is app-scoped, user-scoped and quota-limited; clearing one app cannot affect another.
- Temporary file references are opaque, short-lived and bound to the requesting app/session; no raw storage credentials or permanent bucket URLs.
- Media selection uses a platform-mediated picker and only returns selected assets or scoped references.
- Cache keys include app/release/tenant and authorization context where applicable; cache is never an authorization boundary.
- Runtime processes/frames are isolated. Cross-app communication is denied unless a separately reviewed, user-approved message contract exists.

## 11. Webhooks and platform events

Webhook/event delivery is asynchronous and must use the existing admitted delivery path. Do not assume W10 can dispatch arbitrary provider callbacks or that W12 currently has an executable transport.

Every event envelope must include:

- `eventId`, `eventType`, `schemaVersion`, `occurredAt`, `deliveredAt`, `appId`, `releaseDigest` when applicable, and opaque `correlationId`.
- A signed body with timestamp and key version; consumers verify signature and enforce a bounded replay window.
- At-least-once delivery semantics; consumers deduplicate by event ID.
- Bounded exponential retry, maximum delivery age, dead-letter/terminal status and operator-visible diagnostics.
- No secrets, session tokens, raw private messages or unnecessary personal data in payloads.

Initial event families: `miniapp.build.completed`, `miniapp.review.updated`, `miniapp.release.published`, `miniapp.release.suspended`, `miniapp.runtime.error`, `miniapp.share.opened`, `miniapp.analytics.threshold`. Event publication is gated by actual owner and delivery-path evidence.

## 12. SDK and CLI deliverables

The SDK/CLI are not considered delivered by a README or generated type declarations alone.

### 12.1 SDK packages

- Runtime SDK: typed `lr.*` methods, capability detection, error normalization and lifecycle helpers.
- Developer API client: generated from canonical OpenAPI using the repository-approved generator (evaluate the existing Hey API proposal before adding tooling).
- Test utilities: manifest validator, permission fixtures, fake host only for unit tests, and real host integration tests.
- Webhook verifier: signature and replay-window verification compatible with the admitted delivery format.
- Examples: one minimal content app, one interactive/media app and one HTML5 game, each with explicit permissions and working build/test flows.

### 12.2 CLI commands

| Command | Required behavior |
|---|---|
| `lr create` | Create project from an approved template and pin compatible SDK/Runtime versions |
| `lr dev` | Start local preview using a documented simulator/host bridge |
| `lr validate` | Validate manifest, permissions, routes, domains, package size and compatibility |
| `lr build` | Reproducible production build and artifact digest |
| `lr test` | Unit and contract tests |
| `lr test:e2e` | Run against a real supported test host/API path |
| `lr upload` | Upload artifact through approved platform endpoint |
| `lr releases` | List release candidates and status |
| `lr submit` | Submit an immutable release candidate for review |
| `lr publish` | Request publication only after approval and required permission |
| `lr rollback` | Request rollback to a previously approved release |
| `lr logs` | Retrieve authorized, redacted diagnostics |
| `lr doctor` | Diagnose local toolchain, SDK, Runtime ABI and authentication configuration |

All commands must return non-zero on failure, produce machine-readable output option, redact credentials and provide actionable diagnostics. Destructive or privileged commands must show target app/release and require explicit confirmation.

## 13. TikTok / Meta / Google / X integration boundary

Provider integration is a separate optional service layer, not a Runtime API and not implied by user login or content sharing.

- Each provider has an independent capability matrix: login, content publishing, account insights, ads account connection, campaign management, reporting, webhook/callback support and geographic availability.
- Each capability requires official product documentation, app review status, approved scopes, account eligibility and sandbox/production evidence.
- Use official OAuth/authorization and APIs only. Never collect passwords/cookies or automate provider websites to bypass access controls.
- Tokens are server-side secrets under an explicitly assigned credential owner; never returned to SDK, browser or MiniApp.
- Campaign spend, budget increases, automatic renewal, recharge and financial settlement remain disabled absent separate explicit authorization.
- A provider is marked `NOT_STARTED`, `SANDBOX_ONLY`, `APPROVED`, `PRODUCTION_ENABLED` or `SUSPENDED` with evidence and timestamp.
- No universal promise that a provider supports all operations in every country, account type or ad objective.

## 14. Ownership and integration boundaries

| Concern | Owner |
|---|---|
| Public API ingress, canonical OpenAPI, request validation and response DTO | W01 |
| User identity, OAuth clients, credentials, consent and token lifecycle | W02 |
| Content and content access | W03 |
| Social graph, comments, sharing and interactions | W05 |
| App/release/material/campaign moderation decisions and appeals | W06 |
| Commerce orders, payment and entitlements | W07 |
| Organization resource authorization and CASL policy | W08 |
| Existing asynchronous execution and scheduling only where a real route exists | W10 |
| Derived analytics and aggregates only | W11 |
| External provider adapter logic only if an approved existing runtime path is proven | W12 logical candidate |
| Audit persistence | Existing registered audit persistence owner; do not create a second audit store |

A proposed entity or endpoint cannot be implemented until the canonical Entity/Persistence/API registries identify one owner and the five database-domain boundaries are reconciled. W01 remains the public ingress and does not become the domain authority. The Creator Center and Developer Console are the only management backends; no separate author backend is introduced.

## 15. Required conformance and security tests

### Runtime conformance

- API support matrix matches actual host capabilities and Runtime ABI.
- Lifecycle ordering, route handling and app suspension/revocation behavior.
- Per-app storage isolation, quota enforcement and cross-app access denial.
- Network allowlist, redirect escape, SSRF, DNS rebinding and oversized payload rejection.
- Permission prompt, denial, revocation and stale-grant rejection.
- Media picker user gesture and temporary-file isolation.
- Resource exhaustion, timeout, crash containment and host recovery.
- Runtime upgrade compatibility and revoked artifact launch rejection.

### OpenAPI and developer workflow

- OpenAPI lint, operationId uniqueness, schema validation and generated SDK parity.
- Auth audience, scope, CASL, tenant isolation and IDOR tests.
- Idempotency, duplicate submissions, concurrent release operations and retry recovery.
- Artifact digest, archive traversal, malware/secret/dependency scanning and immutable storage.
- Review decision bound to exact manifest/artifact digest.
- Publish, suspend, revoke and rollback state-machine tests.
- Webhook signature, replay, duplicate, ordering, retry and terminal failure tests.
- Privacy minimization, log redaction, consent withdrawal and data-retention tests.
- End-to-end: create app → validate → build → upload → scan → review → publish → host launch → share → query aggregate analytics.

### Provider tests

- OAuth state/nonce/redirect validation and least-privilege scopes.
- Account-to-organization binding and cross-tenant isolation.
- Token encryption, rotation, expiry and revocation.
- Budget authorization, fail-closed cap, pause and callback verification.
- Provider sandbox evidence and explicit production approval gate.

Mocks may isolate external providers or simulate the host in unit tests. They cannot replace real LuckRead API, storage, authorization, release and host integration evidence.

## 16. Acceptance status and release gates

Status values: `VERIFIED`, `PARTIAL`, `MISSING`, `BLOCKED`, `NOT VERIFIED`.

A method or endpoint may be marked `VERIFIED` only when its exact source commit, canonical OpenAPI/SDK contract, owner integration, real test path, security tests and exact-SHA CI evidence are recorded. A contract row, mock, static page, generated client or HTTP 200 alone is insufficient.

### P0 acceptance

1. A developer can initialize a template, validate a manifest, run a local preview and build an immutable package.
2. The platform can validate, upload, scan and bind a release candidate to an immutable digest.
3. A reviewed release can be opened in a supported LuckRead host using the declared Runtime ABI and permission bridge.
4. Core P0 Runtime APIs have documented support, typed SDK methods, stable errors and conformance tests.
5. App/tenant isolation, permissions, revocation, resource limits and network controls pass adversarial tests.
6. Developer Console can inspect build/review/release state and authorized diagnostics.
7. No new Worker, database, Queue or Service Binding is introduced.

### P1 acceptance

1. Sensitive device APIs and advanced game/media features are individually admitted and tested.
2. Webhooks and advanced event delivery have a verified existing execution path.
3. Provider integrations have official approval, sandbox/production evidence and separate budget authorization.
4. Commerce integration is verified against W07 and existing entitlement authority.

### Explicitly not accepted as completion

- A list of proposed endpoint names without schemas and tests.
- A browser page that imitates an IDE without a working build/runtime path.
- A webview that executes arbitrary untrusted scripts without isolation and capability enforcement.
- A mock-only provider or mock-only platform integration.
- A provider login integration represented as advertising access.
- A Runtime SDK that silently falls back to unrestricted browser or native APIs.
- Any claim that the whole platform is equivalent to WeChat or TikTok based solely on API count.

## 17. Relationship to existing repository contracts

This specification extends, but does not replace:

- `docs/70-OPEN-PLATFORM-DEVELOPER-APPS-MINIAPPS-GAMES-CONTRACT-v1.5.md` — product and architecture parent.
- `docs/00-LUCKREAD-BLUEPRINT-ENHANCEMENT-BATCH-09-DEVELOPER-MINIAPP-OPENPLATFORM-GAME-v1.0.md` — canonical DEV/MINIAPP/GAME/MARKETPLACE feature IDs.
- `contracts/api/api-inventory.v1.json` — endpoint inventory and evidence requirements.
- `contracts/openapi/v1/openapi.yaml` — canonical public API contract.
- `contracts/alignment/mapping-batches/BATCH09-DEV-MINIAPP-GAME-MARKETPLACE-real-evidence-reconciliation.v1.md` — current feature evidence reconciliation.

The Batch 09 reconciliation currently states `BLOCKED_NOT_GREEN` for its 47 feature IDs. This specification does not change those statuses. It supplies the missing technical detail needed for implementation and admission; statuses can change only with code and evidence.

## 18. Change log

- v1.0: Defines the Runtime SDK, capability/permission model, manifest, error semantics, developer OpenAPI groups, build/release lifecycle, SDK/CLI, provider boundary, ownership and conformance gates. No implementation or production activation is implied.
