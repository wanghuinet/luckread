# LuckRead App Settings Domain Ownership Contract v1.0

**Status:** OWNERSHIP BASELINE + SOURCE AUDIT RECORDED — runtime implementation/release acceptance remains separate and incomplete.
**Scope:** Shared settings ownership for React Native App, W01 Web and H5.
**Parent contracts:**
- `docs/72-USER-CENTER-PROFILE-SETTINGS-AND-ACCOUNT-LIFECYCLE-CONTRACT-v1.0.md`
- `docs/73-APP-SETTINGS-PRIVACY-CENTER-CONTRACT-v1.0.md`
- `docs/architecture/AUTH-ACCOUNT-CENTER-OWNERSHIP-CONTRACT.md`
- `docs/architecture/GLOBAL-I18N-CONTRACT.md`

## 1. Purpose

The Settings & Privacy Center is a unified user experience, not a new business or data authority. App, Web and H5 may share navigation, labels, validation presentation and interaction patterns, but every persisted setting has exactly one authoritative owner and an explicit scope.

W01 is the public API gateway and Web/H5 presentation layer. It authenticates/validates requests and routes them to the owning domain. It must not become a generic settings database or duplicate another Worker's state.

## 2. Ownership rules

1. **W02 Identity** owns identity, account profile and account-level attributes explicitly admitted by its API contract. The existing `user.locale` field means UI display language only.
2. **W05 Social/Notifications** owns the existing notification preference and block/mute capabilities where its current API/runtime contracts admit them. OS push permission is device/OS state; push endpoint registration follows the existing push registration owner and is not the same as notification category preferences.
3. **W04** retains only its already-defined Feed/Recommendation/Search projection and AUTH-013 account-state projection scope. Feed projection is not content distribution, publishing orchestration, or cross-channel delivery. Account-level interests and advanced recommendation controls remain unadmitted in this settings baseline; do not create local substitutes or assume a proposed User Center endpoint exists.
4. **W03 Content** owns content records and content-translation execution/artifacts. W03 does not own user preference authority. Translation target preferences must come from an approved preference owner/API before automatic translation can be enabled.
5. **Native App local storage** may own device-only presentation and device behavior preferences, including theme, video autoplay and image-cache operations, where the current App contract explicitly defines them as device-local. They must be labelled as applying to this device, not the account.
6. **W01** owns no independent account/content/social/feed preference state. It may aggregate or proxy contracted APIs, without changing authority.

## 3. Settings ownership matrix

| Setting / capability | Authoritative scope and owner | Current admission / display rule |
|---|---|---|
| UI display language | Account profile: W02 `user.locale`; anonymous web may use first-party locale cookie until sign-in | Web account sync exists in the i18n workstream; native App account sync/localized UI still requires implementation and acceptance. Never reuse this field for content language. |
| Username, email, identity providers, password, sessions and account lifecycle | W02 | Expose only capabilities backed by W02 APIs and security admission. |
| Notification categories (follow, like, comment, mention, etc.) | Account preference: existing W05 notification runtime/API | Reuse the existing integration; do not create a second W01 or App preference store. |
| OS notification permission | Device / operating system | Request only in context; distinguish OS permission from account notification preference. |
| Push installation/token endpoint | Existing push endpoint owner/runtime (W09 platform storage where contracted; notification delivery integration as currently implemented) | Reuse current registration contract. Do not store push tokens as ordinary user preferences or conflate endpoint registration with notification category toggles. |
| Blocked and muted accounts | Social relationship authority: W05 | Read/write through existing social APIs; never treat a local list as authoritative. |
| Theme (light/dark/system) | Device-local App preference | Existing SecureStore-based behavior; explicitly device-scoped unless a separate account-sync contract is approved. |
| Video autoplay | Device-local App preference | Existing device preference; must not be presented as cross-device account state. |
| Clear image cache | Device-local operation | A command, not a persisted account preference; must not imply server-side data deletion. |
| Content interests / advanced recommendation controls | W04 | Deferred to 2.0 under current App Settings contract. Do not expose unsupported controls. |
| Content-language discovery preferences | Not yet admitted | No authoritative persisted field/API is currently approved. Keep unavailable rather than inventing storage. |
| Preferred/native reading language | Not yet admitted | Must be independent from UI locale and content-language discovery. No automatic target-language inference. |
| Automatic translation enabled | Not yet admitted | Translation remains OFF by default. No background translation until an explicit preference is persisted by an approved owner. |
| Manual one-off translation | Explicit user action, executed by W03 | May be offered only through the contracted W01→W03 API and content visibility checks; does not imply automatic translation is enabled. |
| Translation artifacts and translation version metadata | W03 | W03 owns generation, revision validation, private R2 artifacts and Neon metadata; it does not own the user's preference. |
| Privacy/audience/interaction controls | Respective domain owner only after API + enforcement admission | Hidden or unavailable if there is no verified server-side enforcement. Never use local-only switches for account privacy. |
| Data export / account deletion | W02 lifecycle authority plus separately admitted domain workflows | Do not present as available until legal, security, API and downstream lifecycle acceptance is complete. |

## 4. API and persistence rules

- Clients call W01 public APIs for domain operations, except where an existing contract explicitly requires direct W02 identity/authentication endpoints.
- W01 forwards the authenticated W02 principal and validated DTO. It does not accept client-supplied owner IDs as authority.
- Every account-scoped read/write must derive the subject from the authenticated principal and enforce authorization in the owning Worker.
- Mutations must use the owning API's versioning, ETag/concurrency, idempotency, validation and stable error semantics. Do not invent a generic `/v1/me/preferences` endpoint and claim it exists.
- Local storage is allowed only for explicitly device-scoped settings. Account-scoped state must be reloaded from its owner after account switching and must not flash stale values from a previous account.
- No new Worker, database, table, queue, KV namespace, Durable Object or cache product is introduced by this contract.
- No cross-domain direct database reads/writes. Domain APIs and explicitly contracted service bindings are the integration boundary.

## 5. Localization and translation rules

- UI display locale, content discovery languages and preferred translation target are independent concepts.
- UI locale may be stored in W02 `user.locale`; it is never a substitute for reading language.
- Content-language and translation preferences remain unadmitted until one existing settings authority is explicitly selected and its DTO, persistence, validation, concurrency, privacy and API contract are approved.
- W03 consumes a validated target language from the approved preference path; W03 must not create a parallel user-preference table.
- Automatic translation remains disabled by default. Manual translation requires an explicit per-item action.
- All visible settings labels and states use the shared i18n catalogs; do not introduce page-local language dictionaries.

## 6. UI behavior and failure semantics

Every visible setting must identify whether it applies to this device, this account, a content item or the operating system.

For server-backed controls:
- show loading and the last server-confirmed value;
- save through the owning API;
- on failure, restore the confirmed value or show an explicit retryable pending state;
- handle 401, 403, 409/412, timeout and 5xx without false success;
- refresh from the owner when the page is reopened;
- isolate state across account switching.

For device-local controls:
- label device scope where ambiguity is possible;
- persist using the existing App preference mechanism;
- do not imply cross-device synchronization.

Unsupported or unadmitted controls must be hidden or shown as unavailable with an honest explanation. Never render a decorative switch that appears functional.

## 7. Cross-platform conformance

React Native, W01 Web and H5 must share:
- setting identifiers and ownership metadata;
- user-facing meaning and scope labels;
- validation and error-state semantics;
- locale identifiers and translation semantics;
- visibility rules for admitted/deferred capabilities.

Platform adapters may differ in navigation, OS permissions and local storage. They must not create different account-level sources of truth.

## 8. Acceptance gates

A setting is admitted only when all applicable evidence exists:

1. One named authoritative owner and data scope.
2. Versioned request/response DTO and exact API route.
3. Server-side authorization and account isolation for account-scoped data.
4. Persistence and concurrency semantics, including idempotency where needed.
5. Read-after-write and reload persistence tests.
6. Cross-account switching tests with no stale-state flash.
7. Offline, 401, 403, conflict, timeout and 5xx recovery tests.
8. App/Web/H5 behavior and localization coverage.
9. Accessibility and platform-specific permission behavior.
10. Evidence tied to the exact tested commit/build.

A green UI test or a merged documentation PR alone does not mean the setting is implemented or release-ready.

## 9. Explicit non-goals

- No generic Settings Worker or universal preferences database.
- No moving every setting into W02.
- No moving user preferences into W03 translation metadata.
- No treating W01 as the data authority.
- No premature W04 personalization implementation in the 1.0 baseline.
- No automatic translation enabled by default.
- No new language limit; preserve the shared 53-locale target.
- No changes to Better Auth core or Payload CMS core.

## 10. Relationship to existing contracts

This document supplements, and does not override:
- docs/72 User Center domain aggregation and lifecycle principles;
- docs/73 App Settings 1.0 implementation/admission status and 2.0 deferrals;
- W02 account ownership contract;
- Global i18n and content-translation contracts.

If this matrix conflicts with a more specific, already-admitted domain API contract, the specific domain contract controls; update this matrix with evidence rather than silently changing runtime behavior.


## 11. Source audit addendum — 2026-12-27

The source-level owner/API/deployment audit is recorded in:
`docs/reviews/2026-12-27-app-settings-domain-owner-runtime-audit.md`.

Key verified distinctions:
- W01 public notification preference API authenticates and authorizes the request, records W06 audit intent, then delegates to W05.
- W05 owns notification-category preferences and block/mute social state in the D1-02 logical domain; the staged runtime composes Neon PostgreSQL stores.
- W09 is the primary owner of the D1-03 `NotificationPushEndpoint` entity. W05/T14 has only the explicitly scoped self-service registration/deletion and notification-delivery delegation through the separate Governance Hyperdrive.
- Native OS push permission is device/OS state; it is not the account notification preference or the server endpoint record.
- Theme, video-feed autoplay and image-cache clearing are device-local App behavior.
- W02 `user.locale` is UI display language only. Native App language setting/localization remains incomplete.
- Content-language, preferred reading language and automatic-translation preferences remain unadmitted. Automatic translation remains OFF.

The W05 README records that its live deployment has not completed the controlled Neon cutover and that production push delivery remains disabled. Source presence and schema rehearsal do not satisfy production acceptance.

This addendum is source-level evidence only; it does not supersede domain API contracts or assert CI, deployment, live-account, or physical-device acceptance.
