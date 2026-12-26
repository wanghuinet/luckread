# LuckRead Global I18n Baseline Audit

**Audit date:** 2026-12-27  
**Repository:** `wanghuinet/luckread`  
**Audit target:** current `feat/public-i18n-15-locales` proposal compared with the repository `main` source tree  
**Status:** Phase 0 baseline; source inspection only, not a runtime or linguistic certification

## 1. Executive findings

The current work establishes a useful public-Web locale foundation, but it does not yet provide global localization across the product.

| Area | Observed baseline | Assessment |
|---|---|---|
| Locale catalogue | 53 locale IDs in W01 public locale module | Registry foundation exists |
| Default locale | English fallback in locale normalization | Correct product direction |
| RTL metadata | `ar`, `fa`, `ur`, `he` | Direction metadata exists; visual/runtime acceptance remains open |
| W01 explicit copy dictionaries | `en`, `zh`, `tw` only | Other 50 locales currently resolve through English fallback in this copy module |
| Display-language selector | Shared public-Web selector and cookie-based persistence | Web foundation only; selector is not proof of translated UI |
| W01 route surfaces | 21 frontend route/layout files and 28 Twitter-clone route/layout files in the main source tree | Broad migration scope remains |
| React Native | 38 application source files under `app/app/`; no app-level i18n/locale/translation source files found by path inventory | Native localization not established |
| Dedicated H5 tree | No path named `h5` found in the recursive main-tree inventory | H5 ownership/entry points need mapping; do not assume a separate app exists |
| Automated translation QA | Existing public i18n integration test checks registry and wiring assumptions | No evidence yet of all-locale resource parity, stale-source detection, or translation review metadata |

## 2. Existing implementation facts

### 2.1 W01 public Web

The candidate branch contains:

- `workers/W01-payload/src/app/(frontend)/i18n/public-locale.ts`
- `workers/W01-payload/src/app/(frontend)/i18n/PublicLanguageToggle.tsx`
- `workers/W01-payload/src/app/(frontend)/i18n/GlobeLanguageMenu.tsx`
- Locale-aware root layouts for the public frontend and Twitter-clone route groups.
- A focused integration test at `workers/W01-payload/tests/int/public-i18n.int.spec.ts`.

The locale module contains a 53-entry public locale registry, locale normalization, BCP 47 tag mapping, cookie reading, and RTL metadata. Its typed public-copy dictionary is explicitly populated for English, Simplified Chinese, and Traditional Chinese. The current `getPublicCopy` behavior falls back to English when a locale dictionary is absent. This is a usability fallback, not a completed translation.

The candidate branch wires language controls into the landing, selected feed/content surfaces, and account entry pages. The current test is primarily structural/source-level verification; it does not establish complete translated coverage for all routes or all locales.

### 2.2 React Native

The `app/` package is a separate Expo/React Native client with its own package and test scripts. The recursive source-tree inventory found 38 TS/TSX/JS/JSX application source files under `app/app/`, but no app-level localization resource, locale registry, translation provider, or language preference implementation by filename/path inspection.

This is a baseline finding, not proof that no incidental locale formatting exists in application code. Phase 1 must inspect imports and runtime entry points before selecting the shared package boundary.

### 2.3 H5 and route ownership

The repository's recursive main-tree inventory did not expose a dedicated `h5/` directory. W01 Next.js public routes may serve mobile-browser/H5 experiences, but that ownership must be confirmed by route and deployment mapping rather than inferred from the absence of a folder.

## 3. Main gaps to close

1. The 53-locale registry is not matched by 53 complete message resources.
2. The existing public-copy fallback can make unsupported locales appear usable while remaining untranslated.
3. React Native has no identified shared localization integration.
4. H5 route ownership and shared-resource consumption are not yet documented.
5. There is no verified canonical resource pipeline shared by Web, H5, and React Native.
6. There is no source-message revision/hash metadata to identify stale translations.
7. There is no demonstrated CI gate for missing, empty, stale, orphaned, duplicate, or ICU-incompatible messages.
8. There is no machine-readable translation task report with review status.
9. RTL has metadata but still needs real component/layout testing on Web, H5, and native.
10. Existing tests do not certify language quality or all-53-locale route coverage.

## 4. Phase 1 implementation decisions

To avoid creating three divergent localization systems:

- Establish one version-controlled canonical locale registry and message resource contract.
- Keep English as the canonical source locale and preserve the 53-locale target.
- Use a mature ICU-compatible localization runtime rather than building a custom message formatter.
- Keep platform adapters thin: Web/H5 and React Native consume the same keys, semantics, and generated resource contract.
- Preserve the existing cookie mechanism for anonymous Web preference until its behavior is verified; use the existing account-preference ownership for authenticated synchronization.
- Do not add a database, worker, or identity authority solely for language selection.
- Treat English fallback as a separately reported development fallback, never as translation coverage.
- Build extraction, source hashing, parity/staleness validation, and report generation before bulk page migration.

## 5. Phase 0 exit status

| Exit criterion | Status |
|---|---|
| Inspect current locale registry and selector | Complete |
| Inspect W01 locale-aware layouts and focused test | Complete |
| Inventory W01 route groups | Complete |
| Inspect React Native package and localization paths | Complete at source-tree level |
| Identify H5 ownership | Partial; dedicated path not found, route mapping remains |
| Establish 53-locale translation coverage baseline | Complete at dictionary-presence level; not linguistic QA |
| Identify shared preference ownership and runtime behavior | Pending deeper code trace |
| Select shared package/library based on installed dependency and build compatibility | Pending Phase 1 |

## 6. Next implementation phase

**Phase 1 — Shared locale infrastructure** begins with a dependency/build compatibility check and a canonical resource schema. It must deliver a shared locale contract consumed by Web/H5 and React Native, typed translation APIs, ICU message validation, and tests proving English default, all 53 locale IDs, locale normalization, persistence boundaries, and RTL metadata.

No production deployment or claim of complete 53-language UI coverage is authorized by this baseline audit.


## 7. Phase 1 implementation update (2026-12-27)

The following changes are now present on the feature branch (PR #2856); they are implementation evidence, not release acceptance:

- `packages/i18n/locales.json` is the canonical 53-locale manifest.
- `packages/i18n/src/index.ts` provides the shared locale ID type, BCP 47 normalization, script-aware Simplified/Traditional Chinese matching, locale metadata, and RTL direction helpers.
- W01's `public-locale.ts` delegates locale normalization and metadata to the shared package.
- `app/lib/i18n/locale.ts` provides an Expo Localization adapter; Metro watches the shared `packages/` directory and Expo TypeScript enables JSON module imports.
- `packages/i18n/catalogs/{en,zh,tw}.json` provide a deliberately small starter catalog for common navigation, the brand tagline, and language-menu accessibility labels. `getMessage` provides English fallback for absent locale resources.
- W01's language menu now reads its trigger, title, and menu accessibility labels from the shared catalog. This is the first real W01 UI consumer, not a full route migration.
- The i18n validator checks catalog key parity and reports explicit shared-catalog coverage separately from legacy W01 copy dictionaries. It never counts English fallback as translation coverage.

### Current measurable coverage

- Registered locales: 53.
- Legacy W01 explicit copy dictionaries: 3 (en, zh, tw).
- Shared starter message catalogs: 3 (en, zh, tw).
- Fully localized UI routes: not yet measured or certified.
- ICU MessageFormat runtime and validation: not yet integrated. The current catalog API intentionally does not implement a custom ICU parser.
- Source revision/hash and stale-translation tracking: not yet implemented.
- React Native UI adoption: adapter exists; screens are not yet migrated.
- H5 route ownership and route-level adoption: still requires mapping.

The shared catalog is an initial slice. Presence of a locale JSON file does not mean that locale is fully translated. Linguistic review, route coverage, ICU plural/select behavior, RTL visual QA, and end-to-end platform acceptance remain open.
