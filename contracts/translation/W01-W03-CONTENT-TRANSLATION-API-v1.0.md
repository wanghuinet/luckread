# W01 → W03 Content Translation API Contract v1.0

> Status: **CONTRACTED PARTIAL — implementation and runtime evidence pending**
>
> Authority: Worker Master → Worker × D1 Mapping → `contracts/transport/W01-W03-content-http-binding.v1.json`.
>
> Terminal business owner: **W03-content**. Public ingress: **W01**. Persistence: W03's existing D1-02 logical content domain, currently hosted on its verified Neon target.

## 1. Purpose

Define the only admitted public ingress and internal transport for translating canonical LuckRead content. This contract adds no Worker, no new database, and no independent preference/profile authority.

## 2. Ownership

- W03 is the terminal authority for content access checks, canonical source text resolution, source revision/hash, language detection, provider selection, translation records, cache identity, and translation response correctness.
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
  "targetLanguage": "fr",
  "sourceLanguage": "en",
  "mode": "MANUAL",
  "expectedContentVersion": 7
}
```

- `targetLanguage` is required and must be a supported BCP-47 language tag.
- `sourceLanguage` is optional. W03 detects the source language when omitted or when the supplied hint is not trustworthy.
- `mode` is `MANUAL` or `AUTO`. AUTO is forbidden unless the existing Personal Settings record explicitly enables auto-translation and contains a configured native/preferred target language; the default is OFF. MANUAL is permitted only in response to an explicit user action. W01 resolves and forwards the target; W03 does not read or mutate account preferences.
- `expectedContentVersion` is optional for read-only public content but, when supplied, must match the canonical W03 content version.
- The caller cannot submit source text, ownerUserId, provider, model, or source hash as authoritative input.
- POST requires `Idempotency-Key`, authenticated principal, correlation ID, caller marker, and transport version.

## 5. Authorization and source integrity

1. W03 loads the content by contentId from its canonical store.
2. W03 applies the same visibility and membership/owner rules as the corresponding content read. Unpublished drafts are translatable only by an authorized owner/editor; public content is available under its normal read rules.
3. **Verified upload writer and object-key format:** W01 Payload's runtime config installs `@payloadcms/storage-r2` against its `R2` binding, with media prefix `media`. `uploadTextBody` uploads a UTF-8 `.txt` file through the existing `POST /api/v1/media` route; the filename is `luckread-post-{idempotencyKey}.txt`. The Payload URL generator returns `https://img.luckread.com/media/{filename}` for non-video files. The canonical R2 object key for a valid text-body reference is therefore `media/{filename}`, after strict first-party host/path validation and URL decoding.
4. **Live resource verification (2026-12-28):** W01 production deployment `191c0401-aa3e-48eb-9695-6f021af50a53` now binds `R2` to `luckread-w01-assets` (WNAM). The old ENAM bucket remains provisioned for rollback and has not been deleted. W03 source configuration is being switched to the WNAM bucket; its bucket-scoped source-read S3 credentials must be reissued for the new bucket before W03 deployment. Object inventory and a real W03 source-body read remain required acceptance evidence.
5. W09 is the canonical Platform / Storage / Reliability Worker, but its current README admits only AuditEvent and NotificationPushEndpoint physical schema/runtime slices; it does not define a general object-storage read service. No W09 service should be invented for this feature.
6. **Least-privilege W03 access decision for implementation:** Do not add a broad R2 Worker binding to W03 because it would expose operations beyond translation's needs. Use two independent bucket-scoped R2 S3 API credentials held only by W03: (a) source-media bucket credential with GetObject only; (b) translation-artifact bucket credential with GetObject and PutObject only. Do not grant DeleteObject, bucket listing, or administration. The source credential is scoped to the existing W01 media bucket `luckread-w01-assets`; the artifact credential is scoped to the dedicated private bucket `luckread-content-translations`. Use the existing `aws4fetch` dependency with bounded request/response sizes, timeouts, strict object-key allowlists, conditional create-only artifact writes, and integrity verification. Credentials must have an explicit expiry/rotation policy and never be committed or logged. Use S3-compatible endpoints only; do not use Cloudflare REST APIs with object-level credentials. This adds no bucket, Worker, database, queue, or service.
7. Before W03 deployment, provision and install a replacement bucket-scoped source credential for `luckread-w01-assets` with GetObject only; keep the separate translation-artifact credential scoped to `luckread-content-translations` with GetObject/PutObject only. Bind both secrets only to W03. Verify the deployed W01 media upload path and exact R2 bucket/key behavior with an isolated non-production text-body fixture; then test W03 source-read plus private-artifact write/read round trips. The runtime must derive the media/{filename} key only from a strictly validated first-party bodyRef, enforce content visibility in W03 before reading, enforce body size/content-type limits and timeouts. Do not route W03 through W01, accept client-supplied source text, or fetch arbitrary URLs.
8. Once that boundary is provisioned, W03 resolves title/body from the canonical aggregate and approved storage adapter. If resolution fails, translation is unavailable.
6. W03 calculates the source hash itself and binds the translation to the exact source revision/version and hash.
7. Before persisting the result, W03 verifies that the source version/hash has not changed during generation. A stale result is rejected and must not be served as current.
8. W03 returns only the current translation matching contentId, source revision/hash, target language, and provider/model identity.

## 6. Response and failure behavior

A successful response contains the translation identity, content identity/version, source and target language, status, a bounded translated payload read from the private R2 static artifact, provider/model identifiers, artifact content type/size/hash, and creation time. The Neon record stores metadata and the R2 object key, not the translated body. Provider secrets and raw upstream credentials are never returned.

- A translation provider timeout, invalid response, unsupported language pair, or unavailable bodyRef does not alter or hide the original content.
- The presentation layer fails open to the original content and may show a non-blocking translation-unavailable state.
- No automatic retry is performed inside the W01→W03 request. A client retry must reuse the same Idempotency-Key.
- Initial transport timeout budget: 8 seconds; no automatic transport retries.
- Internal and public responses use no-store until a separately reviewed privacy-safe cache policy exists.

## 7. Provider boundary

- Provider adapters execute only in W03.
- Provider selection is server-side and replaceable.
- Provider API keys/secrets are W03-only bindings.
- Provider/model/version are recorded with each translation so model upgrades do not silently overwrite history.
- No provider is selected or deployed by this contract; implementation must verify supported languages, data retention/training terms, regional processing, latency, cost, and error semantics before enabling it.

## 8. Non-goals

- No translation of private messages/DMs by default.\n- No proactive or automatic translation unless the user has explicitly enabled it in Personal Settings; default is OFF.\n- The default UI locale is English, but translation target is the user's explicitly configured native/preferred reading language, independent of UI locale.
- No independent translation-preference persistence in W01, W02, or W03.
- No W04 translation execution or distribution ownership.
- No new Worker, Neon project, database, queue, cache service, or public W03 route.
- No production provider secret or rollout change.

## 9. Current implementation blocker

**Translation generation remains blocked on runtime credential and E2E acceptance.** The least-privilege storage adapter for canonical source reads and private static translation artifact writes/reads is implemented; W01 source media is now stored in the WNAM bucket `luckread-w01-assets`. The source-media bucket credential is GetObject-only. The separate translation-artifact bucket credential permits only GetObject/PutObject. Do not grant DeleteObject, bucket listing, or unrestricted bucket administration. Verify source-body reads and translation-artifact round trips with isolated fixtures. Do not route W03 through W01, expose public object URLs, accept client-supplied source text, or fetch arbitrary URLs.

## 10. Acceptance evidence required

- W01 route forwards only the authenticated W02 principal and validated target language.
- W03 rejects missing caller marker, invalid transport version, missing principal, inaccessible content, invalid language, and stale source version.
- W03 never accepts client-supplied source text or owner identity as authority.
- Idempotency replay returns the same logical result without duplicate provider billing where technically supported.
- Source edit makes older translation ineligible for current reads.
- Provider timeout/invalid payload preserves original content.
- Provider credentials are absent from W01, App, Web, and H5 bundles/logs.
- Positive/negative tests cover public, owner-only, members-only, and deleted/unpublished content access.
- No DDL is applied and no provider is enabled until the corresponding implementation and release gates pass.


## 11. WNAM source-bucket migration rollout gate (2026-12-28)

The W03 source-bucket name change in PR #2865 is configuration/fixture alignment only. It does not prove that a replacement S3 credential has been issued or installed. Until the new bucket-scoped GetObject-only credential for `luckread-w01-assets` is provisioned and installed as W03's `SOURCE_R2_ACCESS_KEY_ID` / `SOURCE_R2_SECRET_ACCESS_KEY`, the deployed W03 runtime must remain on its prior configuration and must not be deployed from this change. The old `luckread-w01-assets-placeholder` ENAM bucket remains the rollback source and must not be deleted until live W03 source reads, translation-artifact GetObject/PutObject round trips, metadata parity, and a full dependency scan are verified.
