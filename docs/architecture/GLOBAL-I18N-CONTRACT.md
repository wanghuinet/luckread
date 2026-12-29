# LuckRead Global UI Internationalization Contract

**Contract ID:** GLOBAL-I18N-CONTRACT  
**Status:** V1 implementation contract  
**Version:** 1.0  
**Date:** 2026-12-29  
**Repository:** `wanghuinet/luckread`  
**Product target:** X-class multilingual experience across Native App, Web and H5

## 1. Product decision

LuckRead supports the canonical 53 locales in `packages/i18n/locales.json`. English remains the default for a new installation, anonymous visitor, or account without an explicit preference. Users can select any supported interface language. A locale being registered is not evidence that its UI catalog is translated or release-ready.

V1 completion means all user-facing, in-scope product UI in Native App, Web and H5 has explicit message coverage for all 53 locales, correct language selection and persistence, and verified layout/rendering. English fallback is a resilience mechanism only; it must never count as translated coverage or pass the release gate.

The three clients are:
- Native App: React Native / Expo under `app/`.
- Web: W01 public and authenticated web surfaces.
- H5: W01 mobile web routes and embedded/public content surfaces.

Where Web and H5 share a W01 route/component, they share the same locale runtime and message keys; they still require separate viewport and route acceptance.

## 2. Independent language dimensions

These settings are separate and must not overwrite one another:

1. **Interface language** — labels, navigation, buttons, dialogs, validation, system messages and accessibility text. Default `en`; user-selectable.
2. **Content-reading preference** — the language(s) the user prefers to read. This is not automatically changed by interface-language selection.
3. **Content translation preference** — whether translation is enabled, target language, understood/excluded source languages and per-language controls. Translation remains OFF by default and follows the separate GLOBAL-CONTENT-TRANSLATION contract.

Never infer the content translation target solely from the interface locale. Never rewrite original user content when changing any language setting.

## 3. Ownership and architecture

- `packages/i18n` owns the canonical locale manifest, locale normalization, direction metadata, message-key contract, locale catalogs, formatting helpers and validation tooling.
- Native App consumes the shared package through the existing app locale adapter/store.
- W01 consumes the same shared package for Web and H5 presentation. W01 is not a locale authority or translation engine.
- W02 / Better Auth is the authoritative account-profile owner for an authenticated user's interface locale, using the existing account profile API and field-level authorization. Do not add a second locale-preference database or make W01 authoritative.
- Anonymous preference is stored locally using each platform's existing secure/local preference mechanism and, on Web/H5, the existing locale cookie where appropriate. On sign-in, reconcile with the W02 account preference using one documented precedence rule; on sign-out, do not leak the previous account's locale into another account session.
- W03 owns content translation only. It does not own interface catalogs or UI locale preferences.
- No new Worker, database, queue, cache product, or account preference service is introduced for UI i18n.

If current runtime code conflicts with this ownership contract, inventory all readers/writers and reconcile through the existing W02 API; do not silently create a parallel writer.

## 4. Locale and catalog requirements

The 53-locale manifest is canonical. Do not duplicate locale lists in App, W01 or W03. All consumers use shared normalization, BCP 47 tags, aliases and RTL metadata.

For every supported locale:
- A complete catalog must contain every required English message key.
- No required value may be empty, missing, or merely copied from English and counted as translated.
- Interpolation variables, plural/select branches, rich-text placeholders and accessibility meaning must match the source contract.
- Translation metadata must record locale, catalog version, review state and provenance outside the user-facing message payload.
- New English keys fail CI until every required locale has a value and the locale coverage report is updated.
- Locale labels are displayed in their native form; language names are not translated into the currently selected locale.

English is the source catalog. Simplified Chinese and Traditional Chinese remain distinct locales with distinct translations. Do not merge them or use ambiguous language tags.

## 5. Message and formatting rules

- Use stable semantic keys, not page-specific duplicated strings where the meaning is shared.
- Use ICU MessageFormat (or an explicitly approved equivalent) for pluralization, gender/select cases and parameterized messages. Do not concatenate translated fragments.
- Format dates, times, numbers, percentages and currencies through locale-aware platform/Intl APIs; do not hard-code English formats.
- Keep user-generated content, usernames, URLs, email addresses, identifiers, code and brand/product names unchanged unless a separately approved content policy says otherwise.
- Preserve semantic meaning, tone, placeholders, punctuation conventions and accessibility labels.
- Avoid text embedded in images. Any image containing unavoidable text needs locale-specific assets or a text-based alternative.
- Font fallback must cover Latin, CJK, Arabic, Hebrew, Indic, Thai, Khmer, Myanmar and other supported scripts without tofu or clipping.

## 6. RTL and layout

RTL locales are `ar`, `fa`, `ur` and `he`, as declared by the canonical manifest.

RTL acceptance covers more than setting `direction: rtl`:
- Navigation order, alignment, drawers, tabs, back/forward affordances, icons with directional meaning, text input, cursor behavior and mixed-direction text.
- Numbers, dates, URLs, email addresses, usernames and embedded LTR fragments.
- Native App and Web/H5 layout mirroring must be intentional; brand marks and non-directional icons must not be mirrored.
- Dynamic direction changes must update the active UI without requiring a reinstall or corrupting navigation state.

Use logical start/end layout properties where supported. Avoid hard-coded left/right assumptions.

## 7. Selection, persistence and precedence

- The language selector lists all 53 locales and uses the native language label.
- A user change updates visible UI immediately, then persists through the correct authority.
- Authenticated preference is stored by W02 and is consistent across devices after account hydration.
- Anonymous preference is local to the device/browser and does not become another user's preference.
- A stale or failed preference request must not silently report success. Show a recoverable error and preserve a clearly defined last-known-good locale.
- On first use, device locale may select a supported locale only if product behavior explicitly permits it; otherwise use English. Unsupported device locales resolve to English.
- Account switching must rehydrate the selected account's preference and prevent cross-account leakage.
- The precedence rule for authenticated sessions is W02 account preference first, then anonymous local preference only when the account has no saved locale, then the documented first-use default.

## 8. Scope and completion boundary

V1 includes all shipped and reachable user-facing UI surfaces in Native App, Web and H5: navigation, home/feed, discovery/search, profile, post/content detail, creator surfaces, notifications, messages, settings, account entry points, forms, validation, errors, empty/loading states, dialogs, menus, accessibility labels and legal/help surfaces that are part of the product.

The inventory must enumerate actual routes/screens and shared components from the current repository. Do not assume a PR title or a list of selected screens proves complete coverage.

Third-party hosted pages that LuckRead does not control are recorded as exclusions with owner and reason. CMS-authored content and user-generated content are not UI catalog strings; they follow their own language/content policies.

## 9. Quality and acceptance gates

A locale is release-ready only when it passes all applicable gates:

1. **Structural:** exact key parity, valid ICU syntax, placeholders/plural branches match, no empty values, no duplicate/obsolete keys.
2. **Linguistic:** native-level review for meaning, grammar, terminology, tone and locale conventions. Machine-generated text is marked draft until reviewed.
3. **Functional:** language selection, persistence, account switching, fallback, formatting and accessibility work.
4. **Visual:** no clipping, overlap, truncation that hides meaning, overflow, broken line wrapping, font glyph gaps or unusable controls at supported viewport sizes.
5. **RTL:** all four RTL locales pass dedicated directionality tests.
6. **Regression:** route/screen coverage, critical user flows, snapshots and automated UI tests pass.
7. **Operational:** missing-key/fallback telemetry is observable without logging sensitive user content; rollout can be disabled safely.

A locale cannot be called complete based only on a registry entry, a language menu, a successful build, or English fallback.

## 10. Delivery sequence

Execute in dependency order, as substantial reviewable phases:

- **I18N-0 — Baseline and route inventory:** enumerate App screens, W01 Web routes, H5 routes, shared components, catalog keys, hard-coded user-facing strings, persistence writers/readers, RTL risks and existing tests. Publish a machine-readable coverage baseline.
- **I18N-1 — Shared runtime and contract closure:** reconcile this contract with existing code; complete catalog schema, ICU formatting, shared lookup/fallback, locale persistence contract, key ownership and CI. Do not duplicate locale registries.
- **I18N-2 — Native App completion:** localize every in-scope screen/component and validate all critical flows, account switching, fonts, dynamic type and RTL.
- **I18N-3 — Web and H5 completion:** localize every in-scope W01 route and shared component; validate desktop, tablet and mobile viewports and route-specific language behavior.
- **I18N-4 — 53-locale content completion:** deliver all catalog translations with provenance and review status; native review priority is based on user reach, market importance and script/RTL risk, but every locale must meet the V1 release threshold before being marked complete.
- **I18N-5 — Cross-client acceptance and release:** run the 53-locale × client × route coverage matrix, visual/regression tests, RTL and accessibility checks, verify W02 preference synchronization, then publish a source-pinned release report and deploy only the affected runtimes.

A phase may be split into multiple PRs only when necessary for safe CI and review. Do not create duplicate locale frameworks or parallel catalogs.

## 11. Required evidence

The closeout package must include:
- Current route/screen inventory for all three clients, including explicit exclusions.
- Catalog key parity and per-locale translation/review coverage report.
- Exact main commit and PRs for each phase.
- CI run links and test results.
- Language preference read/write ownership and cross-account/device evidence.
- RTL and visual regression evidence for representative scripts and all RTL locales.
- Remaining known limitations and explicit release exclusions.

The terms "53 locales supported", "53 catalogs translated", and "three clients fully accepted" are separate claims and must be reported separately.
