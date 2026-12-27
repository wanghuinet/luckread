# LuckRead App Settings — Domain Owner and Runtime Source Audit

**Date:** 2026-12-27  
**Repository:** `wanghuinet/luckread`  
**Inspected ref:** `feat/public-i18n-15-locales`  
**Inspected HEAD before this review:** `305ccb46fa36247ad74b9f25b1dcff819a91657e`  
**Status:** SOURCE AUDIT COMPLETE FOR THE SETTINGS SURFACES BELOW / LIVE RUNTIME ACCEPTANCE NOT ESTABLISHED

This review inspects source, contracts, Neon composition and deployment documentation. It does not claim a live account test, remote deployment, or real-device acceptance.

## 1. Confirmed ownership and request paths

| Setting / capability | App behavior and public API | Gateway / service path | Authoritative owner and persistence | Acceptance status |
|---|---|---|---|---|
| Notification categories: follow, like, comment, mention | `app/app/(drawer)/notification-preferences.tsx`; `app/lib/notification-preferences-api.ts`; GET/PATCH `/api/v1/notification-preferences` | W01 authenticates principal, checks W08 self permission, records mutation intent through W06, then calls W05 `/internal/social/notification-preferences` | W05 owns preference semantics and `social_notification_preferences` in the D1-02 logical social domain; staged W05 runtime composes the PostgreSQL store from `HYPERDRIVE_NEON_SOCIAL` | Source path exists; W05 README says live deployment has not yet completed the Neon cutover. Production end-to-end acceptance remains outstanding. |
| OS notification permission | App reads/requests native OS permission through `app/lib/push-notifications.ts` | iOS/Android operating system APIs | Device / operating system | Device state; not an account preference. |
| Push endpoint registration/removal | App registers with PUT `/api/v1/push/endpoints/{installationId}`; W01 route supports authenticated registration/removal | W01 authenticates W02 principal, authorizes via W08, records audit intent through W06, delegates the scoped operation to W05 | W09 is primary owner of `NotificationPushEndpoint` in D1-03 / `luckread_governance`; W05/T14 is only the explicitly contracted self-service PUT/DELETE delegate using separate `HYPERDRIVE_NEON_GOVERNANCE` | Source and owner-boundary contracts exist. W05 live Neon cutover and push delivery are not proven complete; production config currently says `PUSH_DELIVERY_ENABLED=false`. |
| Blocked accounts | App `blocked-muted.tsx`; GET/POST `/api/v1/interactions/blocks`; DELETE `/api/v1/interactions/blocks/{targetUserId}` | W01 validates principal/request and proxies to W05 internal social routes | W05 owns `social_user_interactions` in D1-02 logical social domain, Neon PostgreSQL staged store | Source paths and PostgreSQL store tests/rehearsal scripts exist. Real-account runtime closeout remains required by docs/73. |
| Muted accounts | Same App screen; GET/POST `/api/v1/interactions/mutes`; DELETE `/api/v1/interactions/mutes/{targetUserId}` | W01 proxies to W05 internal social routes | W05 owns `social_user_interactions` in D1-02 logical social domain, Neon PostgreSQL staged store | Same as Blocked accounts. |
| Appearance: light/dark/system | `app/lib/theme-preference-store.ts` | No Worker API | Device-local SecureStore | Source implements hydrate/save and rolls back UI state on persistence failure. docs/73 still requires unified real-account Android/iOS runtime closeout for the settings module; appearance itself is device-local, not account-synced. |
| Video feed autoplay | `app/lib/video-feed-autoplay-preference.ts`; SecureStore read/write | No Worker API | Device-local SecureStore; dedicated vertical video feed only | Source implementation exists; no cross-device/account sync. |
| Clear image cache | `app/lib/image-cache-management.ts`; Expo Image memory/disk cache APIs | No Worker API | Device-local operation | Clears only managed image caches; not server data, drafts, upload files or video cache. |
| UI display language | W01 Web language menu syncs signed-in `user.locale`; current native `app/app/(drawer)/settings.tsx` does not expose a language setting | W02 `/v1/users/me` locale persistence contract; W01 Web adapter | W02 owns account UI locale only | Web path exists in i18n workstream. Native App setting/localized UI integration is not complete. |
| Content-language preferences / preferred reading language / auto-translation | No working setting in current native Settings screen | No admitted account preference API found | Not yet admitted; W03 owns translation execution/artifacts, not user preference authority | Keep hidden/unavailable; auto-translation remains OFF. |
| W04 interests/recommendation preferences | No 1.0 setting control | No admitted W04 persisted settings API identified in this review | W04 domain when separately admitted | Deferred by docs/73 to 2.0. |

## 2. Important ownership distinctions

1. **W01 is the gateway, not the data owner.** The W01 routes are adapters/proxies and must not gain duplicate preference tables.
2. **W05 owns notification category preferences and block/mute social relationships.** These are W05 social-domain records in the D1-02 logical domain. The staged runtime uses Neon PostgreSQL through the social Hyperdrive.
3. **W09 owns push endpoint records.** W05 has only the explicitly bounded T14 registration/deletion and notification-delivery access. Do not describe push endpoints as W05-owned data.
4. **OS permission and push endpoint are different.** The OS owns whether permission is granted; W09 owns the server-side routing endpoint record; W05 delivers notifications under the admitted delivery contract.
5. **Theme, autoplay and image-cache clearing are device-local.** They do not need a Worker and must not be advertised as cross-device account preferences.
6. **W02 `user.locale` is UI display locale only.** It must not be reused for content discovery languages or preferred translation target.
7. **W03 owns translation generation and artifacts, not user translation preferences.** No automatic translation is enabled by this audit.

## 3. Deployment and acceptance boundary

The source tree contains Neon runtime composition for W05:
- `HYPERDRIVE_NEON_SOCIAL` for W05 social data.
- `HYPERDRIVE_NEON_GOVERNANCE` for the separately scoped W09-owned push endpoint registry.
- W05 `src/entry.ts` composes both pools separately; the governance pool is not reused as the social pool.

However, `workers/W05-social/README.md` explicitly records that the live W05 deployment has not completed the controlled Neon cutover and still uses legacy-named Hyperdrive aliases. It also records that production push delivery is disabled. Therefore, source implementation and schema rehearsal must not be reported as proof that current production settings are fully live.

For notification preferences, block/mute and push endpoints, the release evidence still needs:
- exact deployed W01/W05/W09 versions and binding verification;
- real authenticated account read-after-write and reload;
- account-switch isolation;
- denied/expired session and permission-denial behavior;
- push permission vs endpoint lifecycle tests;
- current production deployment and security E2E evidence.

For device-local settings, the remaining evidence is Android/iOS runtime behavior, relaunch persistence, theme consistency, failure recovery and accessibility.

## 4. Source-level gaps and cleanup candidates

### 4.1 Native UI localization
The native Settings page currently contains hard-coded Chinese labels and does not expose UI language selection. It must be migrated to the shared `packages/i18n` catalog/runtime when the native localization adapter is admitted. Do not add a language picker before it actually changes the App UI and persists the account UI locale through W02.

### 4.2 Push endpoint legacy source comment
The historical source file `workers/W09-platform/migrations-d1-03/0001_notification_push_endpoints.sql` describes W05 as owner. The canonical owner boundary, D1 domain master, W09 Neon schema artifact and W05 runtime comments identify **W09 as primary owner** and W05 as a scoped delegate. The legacy D1 migration is a source-history artifact, not the Neon runtime schema. Keep the canonical W09 boundary authoritative; reconcile the stale historical comment only through a controlled source/generator change so generated artifacts and fingerprints are not accidentally invalidated.

### 4.3 Contract wording
`contracts/persistence/NOTIFY-002-W05-D1-03-PUSH-ENDPOINT-PERSISTENCE.v1.json` still describes the persistence adapter as Cloudflare D1 and execution as NOT_EXECUTED, while the separate Neon D1-03 schema contract and W05 source README describe a staged Neon PostgreSQL schema. This is not permission to infer production cutover. The persistence contract status/adapter wording should be reconciled with the canonical Neon schema and deployment evidence in a dedicated change; do not edit only one file and create another contract conflict.

### 4.4 Settings ownership contract precision
The domain ownership matrix should distinguish:
- W05 social preferences / block-mute state (D1-02 logical domain, staged Neon runtime);
- W09 push endpoint authority (D1-03 logical domain, W05 scoped delegate);
- OS permission (device/OS);
- device-local App settings;
- W02 UI locale;
- not-yet-admitted content and translation preferences.

## 5. Recommended implementation order

1. **Close source/contract drift first:** reconcile push endpoint persistence contract wording against W09 Neon schema and deployment truth; preserve W09 ownership and W05's narrow delegation.
2. **Finish W05 controlled Neon cutover and runtime evidence** before calling notification and block/mute account settings release-ready. Do not create a second settings implementation.
3. **Complete native i18n adapter and W02 UI-locale sync** so App language selection actually changes all native UI text.
4. **Only after a preference owner/API is admitted**, implement content-language and translation settings across App/Web/H5. Keep automatic translation disabled until then.
5. Keep W04 advanced interests/recommendation controls in the deferred 2.0 scope.

## 6. Evidence sources inspected

- `app/app/(drawer)/settings.tsx`
- `app/app/(drawer)/notification-preferences.tsx`
- `app/lib/notification-preferences-api.ts`
- `app/lib/push-notifications.ts`
- `app/lib/block-mute-management-api.ts`
- `app/lib/theme-preference-store.ts`
- `app/lib/video-feed-autoplay-preference.ts`
- `app/lib/image-cache-management.ts`
- `workers/W01-payload/src/app/api/v1/notification-preferences/route.ts`
- `workers/W01-payload/src/app/api/v1/push/endpoints/[installationId]/route.ts`
- `workers/W01-payload/src/app/api/v1/interactions/blocks/route.ts`
- `workers/W01-payload/src/app/api/v1/interactions/mutes/route.ts`
- `workers/W05-social/src/neon/runtime.ts`
- `workers/W05-social/src/notification-preferences-store-postgres.ts`
- `workers/W05-social/src/block-mute-list-read-store-postgres.ts`
- `workers/W05-social/src/push-endpoint-runtime.ts`
- `workers/W05-social/README.md`
- `workers/W05-social/wrangler.jsonc`
- `contracts/api/notification-preferences.v1.json`
- `contracts/persistence/NOTIFY-002-W05-D1-03-PUSH-ENDPOINT-PERSISTENCE.v1.json`
- `contracts/transport/d1-03-entity-owner-boundary.v1.json`
- `contracts/database/neon-d1-03-w09-platform-schema.v1.json`
- `docs/09-D1-DOMAIN-MASTER-v1.0.md`
- `docs/73-APP-SETTINGS-PRIVACY-CENTER-CONTRACT-v1.0.md`

**Limit:** This is a source and contract audit only. No build, CI, deployment, live account test, or physical-device test was executed as part of this review.
