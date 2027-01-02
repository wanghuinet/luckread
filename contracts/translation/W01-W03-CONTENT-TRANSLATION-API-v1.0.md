# W01 → W03 Content Translation API Contract v1.0

> Status: **CONTRACTED PARTIAL — storage/provider foundations exist; request routes and runtime acceptance remain pending**
>
> Authority: Worker Master → Worker × D1 Mapping → `contracts/transport/W01-W03-content-http-binding.v1.json`.
>
> Terminal business owner: **W03-content**. Public ingress: **W01**. Persistence: W03's existing D1-02 logical content domain, currently hosted on its verified Neon target.

## 1. Purpose

Define the only admitted public ingress and internal transport for translating canonical LuckRead content. This contract adds no Worker, no new database, and no independent preference/profile authority.

## 2. Ownership

- W03 is the terminal authority for content access checks, canonical source text resolution, source revision/hash, explicit source-language validation, provider selection, translation records, cache identity, and translation response correctness.
- W01 exposes the public API through its existing gateway and renders controls/results. W01 does not call translation providers, store translation rows, decide content visibility, or hold provider credentials.
- W02 remains identity/session authority. W01 forwards the authenticated W02 principal using the existing trusted transport headers.
- No authoritative owner or persisted API for content-language / preferred-reading-language / translation preferences has been admitted yet (see the App Settings domain-ownership contract and source audit). Do not describe a Personal Settings owner as already approved or implemented. For V1 MANUAL requests, the user must explicitly choose the target language in the translation action and W01 forwards that choice; this one-off choice is not persisted as an account preference. AUTO requests are forbidden until an existing preference owner, persisted opt-in, and preferred target language are formally admitted and enforced. W03 must not create a second user-preference store. MANUAL requests require a direct user action.
- W04 may consume explicitly authorized language/translation metadata for existing Feed/Search projections only. It is not a translation executor or content-distribution owner.

## 3. Public and internal operations

| Operation | Public W01 route | Internal W03 route | Method |
|---|---|---|---|
| Request / generate translation | `/api/v1/contents/{contentId}/translations` | `/internal/content/contents/{contentId}/translations` | POST |
| Read current translation | `/api/v1/contents/{contentId}/translations/{targetLanguage}` | `/internal/content/contents/{contentId}/translations/{targetLanguage}` | GET |

W03 remains private. The existing `W03_CONTENT` Service Binding is reused. The updated machine-readable operation definitions are in `W01-W03-content-http-binding.v1.json`.

## 4. Request semantics

POST body:

```json
{
  "sourceLanguage": "en",
  "targetLanguage": "fr",
  "mode": "MANUAL",
  "expectedContentVersion": 7
}
```

- `targetLanguage` is required and must be a supported BCP-47 language tag.
- V1 accepts `mode: "MANUAL"` only. `AUTO` is rejected; no preference persistence or automatic translation is admitted in this release.
- `targetLanguage` must be explicitly selected by the user for this request. It is not inferred from UI locale and is not persisted as a preference.
- `sourceLanguage` is required and explicitly selected for this manual request; W03 validates and normalizes it. The source-language value is not inferred from UI locale.
- `expectedContentVersion` is optional for read-only public content but, when supplied, must match the canonical W03 content version.
- The caller cannot submit source text, ownerUserId, provider, model, or source hash as authoritative input.
- POST requires `Idempotency-Key`, authenticated principal, correlation ID, caller marker, and transport version.

## 5. Authorization and source integrity

1. W03 loads the content by contentId from its canonical store.
2. W03 applies the same visibility and membership/owner rules as the corresponding content read. Unpublished drafts are translatable only by an authorized owner/editor; public content is available under its normal read rules.
3. **Verified upload writers and object-key format:** W01 Payload's runtime config installs `@payloadcms/storage-r2` against its `R2` binding, with media prefix `media`. The native app's `uploadTextBody` uploads a UTF-8 `.txt` file through `POST /api/v1/media` using `luckread-post-{idempotencyKey}.txt`; the H5 `PublishComposer` stores a post body through the same Payload media route using `luckread-content-{crypto.randomUUID()}.txt`. Both are served by Payload's URL generator as `https://img.luckread.com/media/{filename}`. The canonical R2 object key for either valid text-body reference is therefore `media/{filename}`. W03 must accept only these two filename patterns after strict first-party host/path validation and URL decoding; the H5 UUID must match the lowercase canonical format emitted by `crypto.randomUUID()`. It must not accept arbitrary filenames, URLs, or client-supplied object keys.
4. **Live resource verification (2026-12-28):** W01 production deployment `191c0401-aa3e-48eb-9695-6f021af50a53` now binds `R2` to `luckread-w01-assets` (WNAM). The old ENAM bucket remains provisioned for rollback and has not been deleted. W03 source configuration is being switched to the WNAM bucket; its bucket-scoped source-read S3 credentials must be reissued for the new bucket before W03 deployment. Object inventory and a real W03 source-body read remain required acceptance evidence.
5. W09 is the canonical Platform / Storage / Reliability Worker, but its current README admits only AuditEvent and NotificationPushEndpoint physical schema/runtime slices; it does not define a general object-storage read service. No W09 service should be invented for this feature.
6. **Least-privilege W03 access decision for implementation:** Do not add a broad R2 Worker binding to W03 because it would expose operations beyond translation's needs. Use two independent bucket-scoped R2 S3 API credentials held only by W03: (a) source-media bucket credential with GetObject only; (b) translation-artifact bucket credential with GetObject and PutObject only. Do not grant DeleteObject, bucket listing, or administration. The source credential is scoped to the existing W01 media bucket `luckread-w01-assets`; the artifact credential is scoped to the dedicated private bucket `luckread-content-translations`. Use the existing `aws4fetch` dependency with bounded request/response sizes, timeouts, strict object-key allowlists, conditional create-only artifact writes, and integrity verification. Credentials must have an explicit expiry/rotation policy and never be committed or logged. Use S3-compatible endpoints only; do not use Cloudflare REST APIs with object-level credentials. This adds no bucket, Worker, database, queue, or service.
7. Before W03 deployment, provision and install a replacement bucket-scoped source credential for `luckread-w01-assets` with GetObject only; keep the separate translation-artifact credential scoped to `luckread-content-translations` with GetObject/PutObject only. Bind both secrets only to W03. Verify the deployed W01 media upload path and exact R2 bucket/key behavior with an isolated non-production text-body fixture; then test W03 source-read plus private-artifact write/read round trips. The runtime must derive the media/{filename} key only from a strictly validated first-party bodyRef, enforce content visibility in W03 before reading, enforce body size/content-type limits and timeouts. Do not route W03 through W01, accept client-supplied source text, or fetch arbitrary URLs.
8. The W03-only `TranslationR2Storage` adapter is implemented. It accepts only the exact first-party `https://img.luckread.com/media/{filename}` bodyRef shape and the two verified native-app/H5 `.txt` filename patterns, derives the `media/{filename}` key, bounds the UTF-8 text read, and reads from the configured source bucket. It never accepts caller-supplied source text, arbitrary filenames, or arbitrary URLs.
9. W03 calculates the source hash itself and binds the translation to the exact source revision/version and hash.
10. Before persisting the result, W03 verifies that the source version/hash has not changed during generation. A stale result is rejected and must not be served as current.
11. W03 returns only the current translation matching contentId, source revision/hash, target language, and provider/model identity.

## 6. Response and failure behavior

A successful response contains the translation identity, content identity/version, source and target language, status, a bounded translated payload read from the private R2 static artifact, provider/model identifiers, artifact content type/size/hash, and creation time. The Neon record stores metadata and the R2 object key, not the translated body. Provider secrets and raw upstream credentials are never returned.

- A translation provider timeout, invalid response, unsupported language pair, or unavailable bodyRef does not alter or hide the original content.
- The presentation layer fails open to the original content and may show a non-blocking translation-unavailable state.
- No automatic retry is performed inside the W01→W03 request. Replaying the same Idempotency-Key and identical request fingerprint never starts a second model generation: a verified cached result may be returned, while an in-progress, completed-without-readable-artifact, or uncertain request is rejected without another provider call. Reusing the key with a different request fingerprint is rejected. A user-initiated new attempt after a failed/uncertain attempt must use a new Idempotency-Key and remains subject to all budgets.
- Initial transport timeout budget: 8 seconds; no automatic transport retries.
- Internal and public responses use no-store until a separately reviewed privacy-safe cache policy exists.

## 7. Provider boundary

- Provider adapters execute only in W03.
- Provider selection is server-side and replaceable.
- Provider API keys/secrets are W03-only bindings.
- Provider/model/version are recorded with each translation so model upgrades do not silently overwrite history.
- The current W03 implementation uses Cloudflare Workers AI M2M100. Any provider/model change requires a separate review of supported languages, data retention/training terms, regional processing, latency, cost, and error semantics.

## 8. Non-goals

- No translation of private messages/DMs by default.\n- No proactive or automatic translation unless the user has explicitly enabled it in Personal Settings; default is OFF.\n- The default UI locale is English, but translation target is the user's explicitly configured native/preferred reading language, independent of UI locale.
- No independent translation-preference persistence in W01, W02, or W03.
- No W04 translation execution or distribution ownership.
- No new Worker, Neon project, database, queue, cache service, or public W03 route.
- No production provider secret or rollout change.

## 9. Current implementation and release gate

The W03 generation route, explicit source-language validation, M2M100 provider, metadata store, identity lock, and R2 adapters are present in source. The hard-budget implementation adds an append-only D1-02 migration and must not be enabled against production until migration 0006 is applied through the reviewed main-only schema workflow and the full runtime acceptance evidence is complete. The versioned initial policy reserves the exact M2M100 chunk count, capped at 42 model calls per request, caps global daily calls at 1,000, per-user daily calls at 50, global concurrency at 2, and per-user concurrency at 1. Provider timeouts retain the full daily reservation and a one-hour concurrency lease because the underlying AI request may continue after the Worker timeout. The budget ledger stores only hashes, counters, and request state; it does not store article text or translations. Do not enable production generation before migration and live R2/Neon acceptance pass. Do not route W03 through W01 for source text, expose public object URLs, accept client-supplied source text, or fetch arbitrary URLs.

## 10. Acceptance evidence required

- W01 route forwards only the authenticated W02 principal and validated target language.
- W03 rejects missing caller marker, invalid transport version, missing principal, inaccessible content, invalid language, and stale source version.
- W03 never accepts client-supplied source text or owner identity as authority.
- Idempotency replay returns the same logical result without duplicate provider billing where technically supported.
- Source edit makes older translation ineligible for current reads.
- Provider timeout/invalid payload preserves original content.
- Provider credentials are absent from W01, App, Web, and H5 bundles/logs.
- Positive/negative tests cover public, owner-only, members-only, and deleted/unpublished content access.
- No DDL from migration 0006 is applied and no production budget policy is active until the corresponding implementation, local rehearsal, remote review, and release gates pass.


## 11. WNAM source-bucket runtime gate (2026-12-28)

PR #2865 switched W03 source configuration to `luckread-w01-assets`; W03 was subsequently deployed from merge commit `b17bac6f4d82215528816584442efbcc759ee4cd` as Worker version `96f2d1b6-1a37-4a8e-9d22-63912520c647` with 100% traffic. W01 production is already bound to the same WNAM bucket. The four required source/target S3 secret names are present on W03, but their effective bucket scopes and live authorization have not yet been proven. The old `luckread-w01-assets-placeholder` ENAM bucket remains the rollback source and must not be deleted until live W03 source reads, translation-artifact GetObject/PutObject round trips, metadata parity, and a full dependency scan are verified.
