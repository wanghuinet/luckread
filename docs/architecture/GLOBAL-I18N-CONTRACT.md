# LuckRead Global Internationalization Contract

**Status:** Approved product direction / implementation plan  
**Version:** 1.0  
**Date:** 2026-12-27  
**Repository scope:** `wanghuinet/luckread`  
**Primary implementation surface:** shared `packages/i18n`, React Native app, W01 Web/H5 presentation adapters; content translation executes in W03-content  
**Related PR:** [#2856 — 53-locale public language foundation](https://github.com/wanghuinet/luckread/pull/2856)

## 1. Product decision

LuckRead adopts an X-style, English-first global internationalization model.

- English is the default interface language.
- The product internationalization target is the existing set of 53 locales.
- Users can explicitly choose their interface language; the selection must persist.
- Interface language, content-language preferences, and content translation are three independent capabilities.
- The platform must not represent an English fallback as a completed translation.
- Locale coverage is expanded through shared resources and components, never by maintaining 53 separate page implementations.

This decision explicitly rejects a launch restriction to 10 languages.

## 2. Three independent language systems

### 2.1 Display Language

Controls the language of LuckRead-owned product UI: navigation, menus, labels, buttons, settings, forms, accessibility labels, validation, errors, empty/loading states, and success feedback.

Requirements:

- Default to `en` when no valid preference exists.
- Support explicit user selection from the 53-locale registry.
- Apply consistently across Web, React Native, and H5.
- Preserve the selection for signed-out users using the existing locale cookie mechanism where applicable.
- For signed-in users, synchronize the preference through the existing account-preference ownership model; do not create a second identity/profile authority.
- Changing display language must not change account identity, content, post language, or content-language preferences.
- Use locale-aware formatting for dates, times, numbers, currencies, and plural rules.

### 2.2 Content Languages

Controls which languages a user prefers to read and discover.

Requirements:

- Allow multiple language preferences.
- Keep this setting independent from Display Language.
- Use it as a recommendation, discovery, search, and feed-ranking signal.
- Do not treat it as a mandatory hard filter by default; preserve cross-language discovery.
- Preserve the original language and original content.
- Language detection is advisory and must allow explicit user correction where product UX supports it.

### 2.3 Translation Preferences

Controls whether and how user-generated content is translated.

Requirements:

- Translation is separate from interface localization.
- Preserve the original post/comment/profile text; never overwrite it with a translation.
- Content translation is OFF by default. Users must explicitly enable it in Personal Settings before any proactive/automatic translation occurs. Manual one-off translation requires a direct user action. When enabled, translate eligible unfamiliar-language content into the user's explicitly configured native/preferred reading language. The default UI locale remains English and is not the translation target by implication.
- Roll out automatic translation in controlled stages behind quotas, quality, privacy, provider-health, and cost gates; a manual-only beta is an intermediate release state, not the final product behavior.
- Clearly identify source and target languages and provide a way to show the original.
- Translation failure, unsupported language, or provider outage must leave the original content readable.
- Support excluded/do-not-translate languages.
- Build a provider-neutral adapter so translation vendors can be replaced without changing product surfaces.
- Cache translations by content identity/version, source language, target language, and provider/model version as appropriate.
- Invalidate or supersede cached translations when source content changes.
- Apply quotas, rate limits, abuse controls, observability, and cost controls before enabling broad automatic translation.

## 3. Locale registry

The current target registry contains these 53 locale identifiers:

`en, zh, tw, es, fr, de, pt, ja, ko, ar, hi, id, tr, ru, vi, it, pl, nl, th, fa, bn, ur, ms, fil, sv, no, he, el, sq, az, bg, my, km, ca, ceb, hr, cs, da, et, fi, hu, is, ga, jv, kk, lv, lt, ro, sk, sl, sw, uk, uz`

The registry is a capability catalogue, not proof that every screen has been translated or reviewed.

Requirements:

- Maintain one canonical locale registry and stable locale identifiers.
- Maintain explicit language display names and correct BCP 47 locale tags.
- Normalize supported regional variants consistently.
- Default to English.
- Support RTL direction for Arabic (`ar`), Persian (`fa`), Urdu (`ur`), and Hebrew (`he`).
- Use locale-aware text direction and layout primitives rather than scattered per-page conditionals.
- Do not silently map an unsupported or invalid locale to a misleading language.

## 4. Translation coverage and quality rules

The long-term target is complete localization of LuckRead-owned product UI for all 53 locales, including:

- Public landing and entry surfaces.
- Registration, login, email verification, forgot/reset password.
- Main navigation, menus, and settings.
- Feed, post composer, post actions, follow/unfollow, likes, comments/replies, repost/share.
- Search, notifications, messaging entry points.
- Public profiles and profile editing.
- Creator and content surfaces.
- Help, privacy, security, and system feedback.
- Accessibility labels, placeholders, validation, empty/loading/error/success states.

Rules:

1. Translation keys must be centralized, namespaced, typed where supported, and reused.
2. Do not add page-specific translation forks when a shared component/resource is appropriate.
3. Missing keys must be detected by automated checks.
4. English fallback may keep an incomplete locale usable during development, but must be reported as missing coverage and must not pass completeness gates.
5. Translation completeness and linguistic quality are separate acceptance dimensions.
6. Human/native review is required for release-critical strings and high-impact languages; machine-generated translations must be labeled as needing review until accepted.
7. Brand assets and the slogan **“The World, Within Reach.”** remain unchanged unless a separate brand decision explicitly changes them.

## 5. Cross-platform architecture

A single localization contract must govern:

- React Native application.
- W01 Web application.
- H5 pages and embedded public surfaces.

Implementation principles:

- Prefer mature localization libraries and ICU MessageFormat support over custom translation engines.
- Share locale identifiers, translation key conventions, message semantics, and validation tooling.
- Platform-specific rendering adapters are allowed; divergent translation meaning or locale behavior is not.
- Avoid server/client locale disagreement, hydration mismatch, and visible language flashes.
- Language changes must update the active UI without corrupting in-progress form state or causing duplicate requests.
- Persist preferences through existing storage/account boundaries; do not add a new database or identity authority solely for locale selection.
- Keep content-language preference data separate from display-language preference data.

## 6. RTL and international text

RTL acceptance covers more than setting `dir="rtl"`.

Verify:

- Page and component direction.
- Navigation, menus, drawers, dialogs, and popovers.
- Icons and directional affordances.
- Form fields, cursor movement, placeholders, and mixed-direction input.
- Numbers, dates, URLs, usernames, email addresses, and punctuation in mixed RTL/LTR text.
- Feed cards, profile layouts, and responsive behavior.
- React Native and H5 behavior independently.

Required RTL locales: `ar`, `fa`, `ur`, `he`.

## 7. Phased implementation plan

### Phase 0 — Audit and contract

- Inspect current locale registry, selectors, cookies, layouts, and translation resources.
- Inventory Web, React Native, and H5 localization entry points.
- Identify hard-coded strings and duplicated locale logic.
- Map existing account preference ownership and content-language capabilities.
- Produce a baseline coverage report by locale, platform, route, and namespace.

**Exit criteria:** documented inventory, agreed key/namespace convention, no conflicting locale authority.

### Phase 1 — Shared locale infrastructure

- Finalize the 53-locale registry and BCP 47 mapping.
- Establish shared resource organization and typed translation APIs.
- Standardize locale resolution, persistence, and cross-platform synchronization.
- Add ICU formatting, pluralization, date/time/number formatting.
- Implement shared RTL primitives and locale-aware layout behavior.
- Add missing-key and fallback telemetry.

**Exit criteria:** all clients resolve and persist the same selected locale; English default and RTL foundations pass tests.

### Phase 2 — Product UI localization

- Migrate product-owned strings into shared/localized resources.
- Localize all core routes and interaction states.
- Expand through remaining app, web, and H5 surfaces.
- Populate and review all 53 locale resources.
- Remove obsolete hard-coded language conditionals and duplicate dictionaries.

**Exit criteria:** route/key coverage report shows no missing required keys for the release scope in any of the 53 locales; UI regression checks pass.

### Phase 3 — Content-language preferences

- Add multi-select content-language preferences.
- Keep preferences independent from display language.
- Integrate language signals into feed, search, discovery, and recommendation interfaces.
- Preserve cross-language discovery and user control.
- Add preference persistence and cross-device synchronization through existing account settings.

**Exit criteria:** preference changes do not alter display language or source content; feed/search integration is tested.

### Phase 4 — X-style content translation

- Execute the independent [GLOBAL-CONTENT-TRANSLATION-CONTRACT.md](./GLOBAL-CONTENT-TRANSLATION-CONTRACT.md).
- Implement provider-neutral language detection and translation adapters; do not build a translation engine or bind product surfaces to one vendor.
- Preserve the X-style inline experience: translated-from label, original/translation toggle, manual translation, global controls, and per-language exclusions.
- Keep translation OFF by default. After explicit enablement in Personal Settings and configuration of a native/preferred reading language, allow preference-aware automatic translation for eligible unfamiliar languages, with staged rollout and a kill switch. Manual translation remains an explicit user action.
- Start with posts; expand to comments and other content types only after post translation is stable.
- Add source-revision-aware cache identity, authorization, quotas, abuse controls, observability, and cost budgets.
- Ensure provider failure and unsupported language always fall back to readable original content.

**Exit criteria:** source text is immutable; user controls, automatic-translation policy, cache invalidation, authorization, provider failure, and cost controls are tested.

### Phase 5 — Global quality and release acceptance

- Run locale completeness tests across all 53 locales.
- Run Web, React Native, and H5 regression suites.
- Run RTL visual/interaction tests for all four RTL locales.
- Validate accessibility labels and screen-reader output.
- Review typography, truncation, text expansion, mixed scripts, and locale formatting.
- Verify performance and translation-provider cost budgets.

**Exit criteria:** all required CI checks green, release coverage report approved, no critical locale/RTL regressions.

## 8. Automated quality gates

The implementation must provide machine-verifiable reports for:

- Registry count and duplicate locale identifiers.
- Translation key parity by namespace and locale.
- Missing, empty, and invalid message values.
- Accidental untranslated source-language strings where detectable.
- English fallback usage by route/namespace/locale.
- RTL direction and critical layout behavior.
- Locale persistence across refresh, navigation, and authentication transitions.
- Cross-platform key and behavior parity.
- Translation cache versioning and failure handling.

A locale is not considered complete merely because it appears in a selector or resolves to English fallback.

## 9. Ownership and boundaries

- `packages/i18n` owns the shared UI locale registry, message resources, and platform-neutral localization runtime; React Native, W01 Web, and H5 consume it through thin platform adapters.
- W01 remains the public API / Gateway boundary and owns Web/H5 presentation and locale behavior; it does not own content-translation execution or translation data.
- W03-content is the sole content-translation authority under the canonical Worker Master; see `GLOBAL-CONTENT-TRANSLATION-CONTRACT.md`, `contracts/translation/W01-W03-CONTENT-TRANSLATION-API-v1.0.md`, and `contracts/database/W03-CONTENT-TRANSLATIONS-NEON-SCHEMA-v1.0.md`.
- W04's existing scope is Feed / Recommendation / Search projections and the AUTH-013 account-state projection only. A Feed projection is not content distribution, publishing orchestration, or cross-channel delivery. This i18n work adds no W04 responsibility.
- W02 Better Auth remains the identity authority; do not modify Better Auth core or registration APIs for this work.
- Do not create a parallel account/profile authority for language preferences.
- The display-language preference is backed by the existing W02 self-profile contract: `GET/PATCH /v1/users/me`, the Better Auth `user.locale` field, ETag concurrency, and W02-owned persistence. This field represents UI locale only.
- The authoritative persistence/API owner for multi-select content-language preferences has not yet been admitted. The User Center contract describes the surface, while the APP Settings contract defers W04-owned account-level interests/recommendation controls to 2.0; neither document establishes an implemented content-language preference schema or API.
- The authoritative persistence/API owner for automatic-translation enablement, preferred reading language, and per-language exclusions has not yet been admitted. W03 owns translation execution and artifacts, not user preference authority.
- Until those ownership contracts and read/write APIs are approved, do not add UI switches, local-only persistence, W01/W03-owned preference tables, or guessed W04 fields. Keep automatic translation OFF and manual translation explicit.
- Content language and translation must not alter author identity or original content.
- No unrelated project, billing, or infrastructure redesign is included.

## 10. Delivery and deployment policy

- Implement in coherent phases with reviewable PRs.
- Do not merge a phase until its required CI and acceptance checks are green.
- Do not deploy incomplete global localization as if 53-language coverage were complete.
- Keep the existing 53-locale foundation; do not discard it or reduce the target to 10 locales.
- Update this contract when a deliberate product/architecture decision changes scope.
- Report completed work, incomplete coverage, test evidence, and next phase separately.

## 11. Definition of done

LuckRead's global internationalization is complete when:

1. English is the default and all 53 locales are selectable.
2. Display Language works consistently across App, Web, and H5.
3. All required product UI strings have complete, reviewed translations for the 53-locale target.
4. Content Languages is independent and usable for discovery/recommendation.
5. Preference-aware automatic and on-demand content translation preserve original content and degrade safely; W03 owns translation execution.
6. RTL works correctly for Arabic, Persian, Urdu, and Hebrew.
7. Automated completeness, regression, and release gates pass.
8. No parallel identity authority or unnecessary translation infrastructure has been introduced.


## 12. Continuous localization for every product change

Localization is part of feature completion, not a follow-up translation task.

### 12.1 Required behavior for new and changed UI

- Every new or modified LuckRead-owned user-visible string in React Native, W01 Web, and H5 must use a stable, semantic translation key.
- Hard-coded UI copy is prohibited except proper nouns, user-generated content, brand strings, technical identifiers, and explicitly documented exceptions.
- New pages, components, and settings options must include keys for visible labels, descriptions, placeholders, accessibility names, validation, loading, empty, error, and success states as applicable.
- Keys must be namespaced by product domain and must not be derived from the English sentence itself.
- Reuse a key only when its meaning and usage context are genuinely identical. Do not reuse ambiguous strings merely to reduce key count.

### 12.2 Source revisions and stale translation detection

- English (`en`) is the canonical source locale.
- Every source-message change must update a deterministic source revision/hash for that key.
- A non-English translation whose recorded source revision differs from the current English source is stale until updated and reviewed.
- Key rename or semantic change is treated as a new key; do not silently reinterpret an existing translation.
- Deleted source keys require a reference scan and removal/reporting of orphaned locale entries.

### 12.3 Automated extraction and validation

CI tooling must extract and validate localization usage and detect, at minimum:

- Missing keys, empty translations, duplicate keys, orphaned/unused keys, and unregistered namespaces.
- Stale translations whose source revision/hash no longer matches English.
- ICU placeholder/interpolation mismatches, plural/select branch mismatches, and malformed message syntax.
- Hard-coded user-visible strings in supported source files where static analysis can identify them.
- Coverage by locale, platform, route, and namespace; English fallback usage must be reported separately and never counted as translated coverage.

The tooling must emit a machine-readable report and a translation task artifact containing locale, platform/scope, namespace, key, English source, translator context, source revision/hash, and status. Automated translation may propose draft values, but must never mark them reviewed or accepted.

### 12.4 Merge and release gates

- A feature PR that adds or changes user-visible copy must update the canonical English source and all required locale resources, or explicitly record unresolved translation tasks.
- Required release scope must have zero missing and zero stale required keys across all 53 locales before release acceptance.
- An experimental route may be excluded only through a documented exception with an owner, reason, affected keys/locales, and expiry date. No silent English fallback is allowed to satisfy the gate.
- Release-critical and machine-generated translations require the required linguistic review before being marked accepted.
- Translation completeness is part of the feature's own Definition of Done; it cannot be deferred invisibly to a later phase.

### 12.5 Automation ownership

- Translation extraction, source hashing, parity checks, stale detection, report generation, and CI enforcement are shared tooling responsibilities.
- Translation vendor integration is optional and replaceable; no provider may become the source of truth for English messages or review status.
- The canonical message resources and review metadata remain version-controlled with the product code.
- The baseline audit is recorded in [GLOBAL-I18N-BASELINE-AUDIT.md](./GLOBAL-I18N-BASELINE-AUDIT.md) and must be refreshed as implementation phases migrate additional routes.

---

**Product summary:** English-first, 53-locale global UI target, independent content-language preferences, and user-controlled, preference-aware automatic content translation. Shared UI localization is consumed across clients; W03 is the sole content-translation authority, following X's language separation and translation experience.


## 13. Preference persistence admission record

The following is the current evidence-bound implementation boundary. It is intentionally stricter than the product information architecture: a settings destination or a proposed API in the User Center product contract does not prove that a persistence owner or runtime API exists.

| Preference | Confirmed authority / contract | Admission |
|---|---|---|
| UI display language | W02 self-profile: `GET/PATCH /v1/users/me`; Better Auth `user.locale`; W02 validates the field, enforces authenticated principal, ETag and write limits | **Admitted** for signed-in account synchronization. Anonymous and non-production preview selection continues to use the existing first-party locale cookie. |
| Content languages (multi-select) | User Center describes content preferences; APP Settings v1.0 explicitly defers W04-owned interests and recommendation controls to 2.0. No content-language preference schema, owner API, or cross-client persistence evidence is admitted by this contract. | **Not admitted** for persistence or settings UI. Do not overload `user.locale`. |
| Automatic translation enabled | Content-translation contract defines W03 execution; no approved user-preference owner or persisted preference API is established. | **Not admitted**. Product default remains OFF. |
| Preferred/native reading language | No approved persisted field/API is established; it must remain independent from UI display language. | **Not admitted**. Do not infer it from `user.locale` or device locale. |
| Per-language translation exclusions | No approved preference owner or API is established. | **Not admitted**. |

### 13.1 Required admission sequence

1. Reconcile the User Center contract, APP Settings contract, W04 Feed/Recommendation/Search ownership, and W03 translation execution boundary.
2. Name one existing authoritative persistence owner for each preference group, or explicitly approve a minimal extension to an existing owner. Do not create a new Worker, database, queue, or cache product solely for preferences.
3. Define versioned read/write DTOs, authenticated subject propagation, validation, ETag/concurrency or equivalent conflict handling, idempotency, audit/privacy scope, and cross-client behavior.
4. Define which projections W04 may consume and which preference values W03 may read. Consumers must not become preference authorities.
5. Add contract tests and Web/H5/React Native acceptance before exposing the controls.

A proposed `/v1/me/preferences` path in the User Center product contract is a design recommendation, not an implemented endpoint and not permission to create one without domain-owner admission.
