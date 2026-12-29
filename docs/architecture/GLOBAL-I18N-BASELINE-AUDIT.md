# Global I18n V1 Baseline Audit

**Audit ID:** GLOBAL-I18N-BASELINE-2026-12-29  
**Status:** Initial source inspection; not a release acceptance report  
**Inspected branch:** `main`  
**Inspected commit:** `d1ba8dd49eb9e62caf456797deeb1abf2347e576`

## 1. Verified current facts

- The canonical manifest is `packages/i18n/locales.json`.
- The manifest declares 53 locale IDs, English as the default, and RTL locales `ar`, `fa`, `ur`, `he`.
- The shared runtime in `packages/i18n/src/index.ts` exports locale normalization, BCP 47 tag lookup, locale metadata and direction helpers, brand tagline lookup, and message-catalog lookup.
- The shared message-catalog directory currently contains exactly three catalogs: `en.json`, `zh.json`, and `tw.json`. The other 50 registered locales are not yet complete shared UI message catalogs and currently rely on English fallback where the shared lookup is used.
- The native app has a locale store in `app/lib/i18n/locale-store.ts`. It reads/writes an anonymous device preference and reads/updates the authenticated user's `/users/me` profile locale through the identity-authority API.
- Native app message lookup is exposed through `app/lib/i18n/use-translation.ts`.
- W01 public locale resolution and message lookup consume the shared package through `workers/W01-payload/src/app/(frontend)/i18n/public-locale.ts`.
- W01 has public language selector/toggle components under `workers/W01-payload/src/app/(frontend)/i18n/`.
- PR #2858 introduced the shared 53-locale foundation, but its own acceptance notes explicitly state that only three message catalogs exist and other locales fall back to English.
- PR #2859 introduced public Web/H5 locale presentation; its scope does not prove every route is localized.
- PR #2860 introduced Native App screen-level localization; its scope does not prove every screen/component is localized.
- PR #2895 adds 53 localized brand-tagline values. A tagline dictionary is not a complete UI message catalog.
- The content-translation contract explicitly separates UI localization from content translation and keeps automatic translation OFF by default.

## 2. Architecture gap requiring immediate correction

The repository currently contains `docs/architecture/GLOBAL-CONTENT-TRANSLATION-CONTRACT.md`, which links to `docs/architecture/GLOBAL-I18N-CONTRACT.md` as its parent contract, but that parent UI internationalization contract is absent from the inspected `main` tree. This audit adds the missing governing contract as a reviewable documentation change; it does not alter runtime behavior.

## 3. Source-tree route inventory snapshot

A recursive Git tree inspection of the exact inspected main commit returned 4,631 entries (not truncated). The following are source-file counts, not unique user-visible screen counts:

- Native App: 38 `.ts/.tsx` files under `app/app/`, including route layouts, HTML/not-found handlers and authentication entry points.
- W01 public frontend route group: 21 `page/layout/loading/error` TSX files under `workers/W01-payload/src/app/(frontend)/`; this includes two E2E-only creator pages.
- W01 Twitter-style route group: 28 `page/layout/loading/error` TSX files under `workers/W01-payload/src/app/(twitter-clone)/`.
- W01 API: 123 `route.ts` files under `workers/W01-payload/src/app/api/`; these are API endpoints and must not be counted as UI screens.
- Payload admin: 15 TSX files under `workers/W01-payload/src/app/(payload)/`; these are a separate admin surface and require an explicit inclusion/exclusion decision.

The 21 + 28 W01 page/layout files are not a verified Web-vs-H5 split. The source tree alone does not establish which routes are rendered as desktop Web, responsive Web or H5. I18N-0 must inspect route metadata, hostnames, layouts, navigation and actual runtime behavior before assigning route coverage. Nested layouts and route groups also mean file counts are not equivalent to user-visible page counts.

## 4. Not yet established by this audit

The following must not be claimed complete until I18N-0 inventory and tests provide evidence:

- Exact count of shipped Native App screens and localized screen coverage.
- Exact count of public Web and H5 routes and localized route coverage.
- Hard-coded user-facing strings remaining outside catalogs.
- Whether every visible language selector is reachable and works on every client.
- Whether W02 profile locale is consistently read/written by Web/H5 and synchronized across devices.
- Account-switch and sign-out locale isolation across all clients.
- Whether dynamic locale changes correctly update navigation, date/number formatting and accessibility labels.
- Full RTL layout correctness on Native App, Web and H5.
- Font/glyph coverage and truncation/overflow behavior for all 53 scripts.
- Native linguistic review status for existing translations.
- ICU plural/select and interpolation coverage.
- Complete critical-flow visual regression evidence.

## 5. Initial coverage snapshot

| Dimension | Verified state | Release interpretation |
|---|---|---|
| Locale registry | 53 IDs | Registry only; not translation coverage |
| Shared UI catalogs | 3 of 53 | 50 locale catalogs missing |
| Homepage brand tagline | 53 locale values | Single brand string only |
| Native App | Foundation and screen localization PRs merged | Route/screen inventory and runtime acceptance pending |
| Web | Public locale presentation PR merged | Full route coverage pending |
| H5 | Shared W01 public presentation PR merged | Full H5 route/viewport coverage pending |
| RTL metadata | 4 locales declared | Visual/functionality acceptance pending |
| Authenticated preference | Native store calls W02 `/users/me` | Web/H5 and cross-device reconciliation pending |
| Content translation | Separate W03 capability | Not a substitute for UI localization |

## 6. Phase-0 inventory requirements

The inventory must be generated from current source, not copied from PR descriptions. It must include:
- App Expo route files and user-facing shared components.
- W01 Next/Payload route groups and nested route files, separated into Web and H5 experiences by actual runtime/route behavior.
- Shared navigation, modal, form, error, empty/loading and accessibility components.
- All catalog keys and source-string call sites, including fallback behavior.
- Locale preference reads/writes and account-switch lifecycle.
- RTL-sensitive styles and directional icons.
- Existing unit, integration, E2E and screenshot tests.

The report must identify duplicate message keys, hard-coded strings, unreferenced keys, untranslated fallback, route gaps and untested language/viewport combinations.

## 7. Release rule

No "complete", "53 languages fully translated", or "App/Web/H5 perfect" claim is allowed until I18N-5 evidence is published. Each locale must be individually marked `draft`, `linguistically-reviewed`, `functionally-verified`, or `release-ready`; unknown status is not treated as passed.
