# LuckRead Content Translation Contract

**Contract ID:** GLOBAL-CONTENT-TRANSLATION  
**Status:** Approved product direction / implementation contract  
**Version:** 1.0  
**Date:** 2026-12-27  
**Repository:** `wanghuinet/luckread`  
**Parent contract:** [GLOBAL-I18N-CONTRACT.md](./GLOBAL-I18N-CONTRACT.md)  
**Product benchmark:** X translation experience  
**Architecture reference:** Mastodon translation API and open-source provider-adapter patterns

## 1. Product objective

LuckRead content translation must deliver an X-equivalent reading experience across React Native, Web, and H5:

- Detect the language of user-generated content.
- Translate content into the user's chosen reading/display target language according to explicit translation preferences.
- Make the translated text available inline in the feed and content surface.
- Clearly identify the source language and provide an immediate original/translation toggle.
- Let users exclude languages from automatic translation and request translation manually.
- Preserve the source content exactly; translation is an additional representation, never a replacement.
- Fail open to the original content. Translation must never block reading, posting, feed rendering, or navigation.

Translation is **OFF by default** and must never proactively generate translations for a user who has not enabled it. The user explicitly enables translation in Personal Settings. Once enabled, eligible unfamiliar-language content may be translated into the user's configured native/preferred reading language; the target is not inferred from the UI locale. Manual one-off translation remains available as an explicit action when global auto-translation is off. Rollout must be staged behind server-side controls and cost/quality safeguards.

## 2. Scope and non-goals

### In scope

- Posts first.
- Comments and replies after post translation is stable.
- Public profile biographies and other short user-generated text after content-type policy is defined.
- Source-language detection and correction.
- User translation preferences and per-language exclusions.
- Provider-neutral translation service, version-aware cache, quotas, abuse controls, observability, and CI.

### Out of scope for the first release

- Replacing UI localization or the 53-locale registry.
- Translating private messages by default.
- Translating user content in place or modifying the canonical source record.
- Training or fine-tuning a proprietary translation model.
- Building a translation model, ICU engine, translation-memory engine, or vendor-management platform from scratch.
- Treating machine translation as human-reviewed content.

## 3. Product behavior

### 3.1 Translation decision

The client must render the original immediately. Translation may load asynchronously and must not delay the feed.

The decision service considers:

1. User's explicit translation target language.
2. User's languages-understood / do-not-translate list.
3. Content source language and detection confidence.
4. User's auto-translation enabled state.
5. Content visibility, type, policy, and eligibility.
6. Availability, quota, rate limit, and provider health.

If source language is unknown, unsupported, or matches a language the user understands, do not automatically translate. Allow a manual request where supported.

### 3.2 User controls

The product must provide:

- Global auto-translation on/off.
- Target language selection, defaulting to the selected content-reading language or an explicit user choice; never silently equate it with UI language.
- A multi-language "I understand" / "Don't translate" list.
- Per-source-language auto-translation on/off.
- Inline "Translate" when automatic translation is off or the content was not translated.
- "Show original" and "Show translation" without navigating away.
- A way to report a bad translation.

Changing UI display language must not silently rewrite content-language or translation preferences.

### 3.3 Translation presentation

- Show a clear "Translated from {source language}" attribution.
- Keep author identity, timestamps, media, links, mentions, hashtags, and post actions unchanged.
- Preserve paragraph boundaries and line breaks where possible.
- Never translate usernames, URLs, email addresses, code blocks, or opaque identifiers as ordinary prose.
- Mixed-language content must not be blindly translated as one homogeneous string.
- Do not present a translation as the author's original words.
- On translation failure, show the original and a non-blocking retry affordance.

## 4. Translation service architecture

**W03-content is the sole authoritative Worker for content translation**, under the canonical Worker Master responsibility `Content / Article / Media / Translation` and its D1-02 content authority. Translation policy/API execution, language detection, provider adapters, translation persistence, source-revision cache semantics, quotas, and translation observability belong inside W03 or its explicitly contracted internal modules. Do not create a new Worker, database, queue, or cache product until the existing topology and traffic characteristics demonstrate the need.

W01 remains the public API / Gateway boundary and the Web/H5 presentation surface. It may expose or proxy a public route only under an explicit API contract, and render translation controls/results; it must not own translation policy, provider credentials, translation records, or translation cache authority. React Native, Web, and H5 share the client presenter/contract, but call the W03-owned translation capability through the approved public API boundary. `packages/i18n` owns shared UI locale identifiers and UI message resources; it is not the content-translation engine.

W02 remains identity/account/authorization authority and does not own translation. W04's existing scope is Feed / Recommendation / Search projections and the AUTH-013 account-state projection only. Feed projection is not content distribution, publishing orchestration, or cross-channel delivery. This translation contract adds no W04 responsibility or authority. User translation-preference persistence has no admitted authoritative owner/API yet, as confirmed by the App Settings domain-ownership contract and 2026-12-27 source audit. Do not invent a new owner or make W01/W03/W02 a second account-preference authority. Until an existing owner and persisted preference contract are formally admitted, V1 manual translation must use an explicit per-request target-language choice; automatic translation remains disabled.

Required logical components:

1. **Client translation presenter** — renders original/translated state and user controls.
2. **Translation policy/API** — authenticates through existing platform boundaries, checks visibility and preferences, applies quotas, and coordinates requests.
3. **Language detection adapter** — returns a language tag, confidence, and detector version.
4. **Provider adapter** — a stable internal interface over replaceable translation vendors/models.
5. **Translation repository/cache** — stores immutable translation results keyed to the exact source revision and translation configuration.
6. **Observability and cost controls** — tracks latency, cache hit rate, failures, token/character usage, provider spend, and abuse signals.

The translation provider must not become the system of record. Provider credentials remain server-side. No provider secret may ship to React Native, Web, or H5.

### 4.1 Provider-neutral interface

Define a small typed contract equivalent to:

- `detectLanguage(text, context)` → language tag, confidence, detector version.
- `translate(text, sourceLanguage, targetLanguage, options)` → translated text, detected source language, provider/model metadata, quality/status metadata.
- `getCapabilities()` → supported language pairs and limits.

The interface must support timeouts, cancellation where available, bounded retries, provider error normalization, and explicit unsupported-pair results. Avoid a generic orchestration framework unless multiple real providers require it.

Provider selection must be based on supported language-pair coverage (especially all 53 target locales where feasible), quality, latency, data-processing terms, privacy, availability, and total cost. Do not hard-code a vendor into product components or database semantics.

## 5. Data integrity and cache contract

The canonical post/comment/profile record remains the sole source of original text.

A translation record must identify at minimum:

- Content type and stable content ID.
- Exact source revision or deterministic source-text hash.
- Source language and detection confidence.
- Target language.
- Translated text.
- Provider and model/version identifier.
- Translation status and creation timestamp.
- Optional quality/report metadata without changing the source record.

Cache identity must include content identity, exact source revision/hash, source language, target language, and relevant provider/model/configuration version. A source edit must make old translations ineligible for display as current. It must not mutate or delete the canonical source text.

Use existing Neon ownership and migration conventions. Add indexes and retention rules based on measured access patterns. Do not introduce a second content database. Cache policy must define retention, invalidation, retry behavior, and whether a provider/model upgrade triggers lazy retranslation or keeps a still-valid prior translation.

## 6. Security, privacy, and abuse prevention

- Enforce content visibility and authorization before returning cached or newly generated translations.
- Do not allow private or restricted content to become public through translation endpoints or cache keys.
- Do not translate private messages by default; any future DM translation requires a separate explicit privacy/product decision.
- Apply per-user, per-IP, and platform-level rate limits and quotas using existing infrastructure.
- Bound input length, output length, concurrency, retries, and provider spend.
- Protect provider credentials and redact user content from logs unless a documented, approved diagnostic purpose requires it.
- Define provider data retention and training-use requirements before enabling a provider.
- Prevent cache poisoning by binding cache entries to immutable source revision and normalized language identifiers.
- Treat user translation reports as untrusted input; do not automatically publish user-supplied replacement text.

## 7. Performance and resilience

- Original content renders without waiting for translation.
- Use asynchronous translation and deduplicate concurrent requests for the same cache identity.
- Prefer cache hits and batch only where provider semantics and latency justify it.
- Use bounded timeouts and retries with backoff; do not retry permanent unsupported-language or policy errors.
- Apply circuit breaking/provider health controls so an outage cannot degrade feed availability.
- Define measurable budgets for translation latency, cache hit ratio, provider error rate, and cost per translated character/post before broad rollout.
- Translation must not create duplicate feed requests or block scroll/interaction performance.

## 8. Rollout

1. **Foundation:** provider-neutral contract, source-language metadata, immutable translation storage, cache identity, observability.
2. **Post on-demand beta:** manual translation, inline original/translation toggle, provider fallback, feedback.
3. **Preference-aware automation:** user opt-in/controlled automatic translation for unfamiliar languages, per-language exclusions, quotas, and staged cohort rollout.
4. **Default X-style experience:** automatic translation for eligible unfamiliar languages according to user settings, with clear per-language controls and safe fallback.
5. **Expansion:** comments/replies, profiles, and additional eligible content types after privacy, quality, and cost acceptance.

The staged rollout is a risk-control mechanism, not a permanent reduction of the product target to manual-only translation.

## 9. Required tests and acceptance

### Functional

- Correct target-language selection independent of UI language.
- User-understood and excluded languages are not automatically translated.
- Per-language disable and global disable are respected.
- Manual translation remains available where policy allows.
- Original/translation toggle is immediate and stable.
- Original text remains byte-for-byte unchanged in canonical storage.
- Edited source content cannot display an obsolete translation as current.
- Unsupported language and provider failure leave the original readable.
- Mixed-language and short-text detection confidence thresholds are handled safely.

### Security and data

- Visibility/authorization is enforced for cache hits and misses.
- Cross-user cache access cannot expose restricted content.
- Rate limits, quotas, input bounds, and provider secret handling are tested.
- Translation records cannot overwrite author content or identity data.

### Performance and operations

- Original feed rendering does not wait on translation.
- Concurrent duplicate requests are deduplicated.
- Cache hit/miss, latency, error, quota, and cost metrics are observable.
- Provider outage/circuit-breaker behavior is tested.
- Cost ceilings and rollout kill switch are verified.

### Release gates

- Required CI is green.
- Schema migration and rollback strategy are reviewed.
- Provider privacy/data-processing terms are approved.
- Translation quality is evaluated across representative language pairs, including RTL and non-Latin scripts.
- Broad automatic translation remains disabled until quota, cost, quality, privacy, and operational gates pass.

## 10. Architecture boundaries

- **W03-content is the sole content-translation authority**, as already defined by `docs/04-WORKER-MASTER-v1.0.md` (`Content / Article / Media / Translation`) and the W03 × D1-02 binding in `docs/03-WORKER-BINDING-MAPPING-v1.0.md`.
- W01 is the public API/Gateway and Web/H5 presentation boundary only; it may expose the contracted API and render controls/results, but may not own translation execution, provider secrets, translation persistence, or cache authority.
- `packages/i18n` owns shared UI locale/runtime/catalog resources. It is not the content-translation service.
- W02 remains identity/account authority and does not own translation.
- W04 remains Feed / Recommendation / Search; it may consume explicitly authorized projections but gains no content-distribution or translation authority from this contract.
- User translation-preference persistence must reuse the existing approved account-settings ownership; this contract does not create a new account/profile authority.
- UI localization remains governed by `GLOBAL-I18N-CONTRACT.md`.
- The public/internal API surface is defined by `contracts/translation/W01-W03-CONTENT-TRANSLATION-API-v1.0.md` and the machine-readable `contracts/transport/W01-W03-content-http-binding.v1.json`.
- The additive Neon data contract is `contracts/database/W03-CONTENT-TRANSLATIONS-NEON-SCHEMA-v1.0.md`; it is a schema proposal only and does not authorize DDL application.
- W03 uses its existing Neon target and `HYPERDRIVE_CONTENT_PG`; no new database is created.\n- W03 generates each completed translation as a versioned static JSON artifact and stores the artifact in the existing R2 bucket. Neon stores only authoritative metadata/index fields and the R2 object key, not the full translated body. Original source content remains unchanged.\n- Translation artifacts are private objects; clients must not receive unrestricted bucket access or guessable public object URLs. W03 verifies content visibility and current source revision before returning an artifact through the existing W01→W03 API path.\n- R2 artifact keys are deterministic and revision-scoped, e.g. `content-translations/{contentId}/{contentRevision}/{sourceHash}/{targetLanguage}/{providerId}/{providerModel}.json`; writes are idempotent. Source edits create a new key and make prior artifacts ineligible for current reads. Deletion/retention follows W03 content lifecycle. The logical D1-02 domain label does not imply a live D1 runtime.
- **Runtime implementation status (2026-12-28):** W03 now contains the strict `bodyRef` resolver and W03-only R2 source/artifact adapter, plus Neon metadata and identity-lock modules. The W03 Worker has been deployed with the WNAM source and private translation bucket names, and the required secret names are present. Effective credential scope, live source-object reads, artifact write/read round trips, and the production POST/GET route are not yet verified. The M2M100 adapter is implemented, but source-language detection remains an injected dependency with no production implementation. Translation therefore remains disabled until route wiring and end-to-end acceptance pass.
- Content-language preferences and translation preferences remain separate from display language.
- W02 remains identity authority; no translation responsibilities are added to Better Auth.
- W01 remains presentation/content-side and must not become a parallel identity authority.
- Reuse existing Workers, Neon, queues, and cache facilities where appropriate; justify any new resource with measured need.
- No custom translation engine or vendor lock-in in product-facing APIs.

## 11. Definition of done

The first production-ready post-translation release is complete when:

1. Original content remains canonical and immutable.
2. Post translation works across App, Web, and H5.
3. Source/target language labels and original/translation toggles work.
4. User language preferences and per-language exclusions are respected.
5. Provider adapters are replaceable without changing client contracts.
6. Cache identity, source revision invalidation, quotas, and authorization are enforced.
7. Provider failure never blocks original content.
8. CI, quality, privacy, cost, and rollout acceptance gates pass.

**Product summary:** X-style translation is opt-in and OFF by default; when enabled, unfamiliar content is translated into the user's explicitly configured native/preferred reading language. Original content remains immutable, and versioned static translation artifacts are stored privately in the existing R2 bucket.


## Runtime storage permission correction (2026-12-27)

The earlier Object Read only proposal is superseded. The translation runtime has two distinct object-storage needs: source-media reads and immutable private translation-artifact writes/reads. The intended minimum is bucket-scoped source GetObject and target GetObject + PutObject; no DeleteObject, bucket listing, or administrative permission is admitted. The implementation validates first-party host/path and derives the media/{filename} key itself, and keeps credentials server-side. W03 is deployed with the WNAM bucket names and required secret names, but effective permission scopes and real source/artifact round trips remain unverified. Do not enable production translation or delete the ENAM rollback bucket until those checks pass.
