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
- User translation preferences are resolved by the already-approved settings owner. W01 passes the resolved target language; W03 does not create a second user-preference store.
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
- `mode` is `MANUAL` or `AUTO`. AUTO means W01 has resolved the target from the user's existing preferences; it does not authorize W03 to read or mutate account preferences.
- `expectedContentVersion` is optional for read-only public content but, when supplied, must match the canonical W03 content version.
- The caller cannot submit source text, ownerUserId, provider, model, or source hash as authoritative input.
- POST requires `Idempotency-Key`, authenticated principal, correlation ID, caller marker, and transport version.

## 5. Authorization and source integrity

1. W03 loads the content by contentId from its canonical store.
2. W03 applies the same visibility and membership/owner rules as the corresponding content read. Unpublished drafts are translatable only by an authorized owner/editor; public content is available under its normal read rules.
3. **Current implementation blocker:** W03 stores `body_ref` as a first-party HTTPS media URL, but has no existing bodyRef text resolver or object-storage binding. The App client reads body references through the existing media URL. W01's `media-delivery` route validates the canonical `img.luckread.com` / `video.luckread.com` URL, asks W03 for publication/member visibility, then reads the R2 object. W01's publish-preflight helper is a narrowly scoped reader, not a general translation API.
4. The current W01 Wrangler source names its R2 bucket `luckread-w01-assets-placeholder`. The repository's release blocker register explicitly says this source value does not prove that the bucket exists or that a production/test bucket is provisioned. The W09 Worker Master assigns Platform / Storage / Reliability to W09, but the W09 README currently admits only AuditEvent and NotificationPushEndpoint physical schema/runtime slices; it does not define a general object-storage read service or binding. Therefore neither W01's placeholder binding nor W09's logical storage responsibility proves an approved W03 object-read path.
5. Before runtime implementation, admit an explicit least-privilege storage-read boundary under the existing topology. Prefer a W03 read-only binding to the verified existing content-object bucket only if the exact production bucket, object-key format, upload writer, ownership, and access policy are confirmed; otherwise define the smallest W09-owned storage contract and service binding through the normal Worker change-control process. The contract must specify key derivation, private-content authorization, body size/content-type limits, timeouts, and tests. Do not route W03 through W01, accept client-supplied source text, or fetch arbitrary URLs.
6. Once that boundary is admitted, W03 resolves title/body from the canonical aggregate and approved storage adapter. If resolution fails, translation is unavailable.
6. W03 calculates the source hash itself and binds the translation to the exact source revision/version and hash.
7. Before persisting the result, W03 verifies that the source version/hash has not changed during generation. A stale result is rejected and must not be served as current.
8. W03 returns only the current translation matching contentId, source revision/hash, target language, and provider/model identity.

## 6. Response and failure behavior

A successful response contains the translation identity, content identity/version, source and target language, status, translated title/body, provider/model identifiers, and creation time. Provider secrets and raw upstream credentials are never returned.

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

- No translation of private messages/DMs by default.
- No independent translation-preference persistence in W01, W02, or W03.
- No W04 translation execution or distribution ownership.
- No new Worker, Neon project, database, queue, cache service, or public W03 route.
- No production provider secret or rollout change.

## 9. Current implementation blocker

**Translation generation is not ready for runtime implementation yet.** The canonical content body is represented by a first-party media URL, but the repository does not currently prove a production R2 bucket binding that W03 can safely use. W01's configured bucket name is explicitly a placeholder and the W09 README does not admit a general object-storage read service. Resolve the actual storage bucket/writer and approve the least-privilege W03 read boundary first; then update the transport contract with exact caller, callee, object-key rules, authorization, content-type/size limits, timeout, and tests. The existing W01 delivery and publish-preflight helpers must not be repurposed as an undocumented generic W03 storage API.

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
