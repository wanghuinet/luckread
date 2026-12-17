# AUTH-SOCIAL-ACCOUNT-EXPERIENCE-CONTRACT

Status: PROPOSED
Product references: TikTok, X, Threads
Authority: W02 / Better Auth
Content platform: W01 / Payload CMS (content only)
Related:
- AUTH-ACCOUNT-CENTER-OWNERSHIP-CONTRACT.md
- AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md
- AUTH-PROVIDER-ADAPTER-CONTRACT.md
- docs/72-USER-CENTER-PROFILE-SETTINGS-AND-ACCOUNT-LIFECYCLE-CONTRACT-v1.0.md
- docs/73-APP-SETTINGS-PRIVACY-CENTER-CONTRACT-v1.0.md

## 1. Product objective

Build a consumer social-platform account experience with the clarity, security, discoverability and lifecycle completeness users expect from TikTok, X and Threads.

This contract adopts common product patterns, not proprietary implementation, branding, visual assets, copy or undocumented internal behavior.

One human account has one immutable LuckRead user ID across APP, H5, Web and supported clients. Account identity, credentials, profile and account lifecycle are authoritative in W02. All surfaces consume the same versioned W02 account APIs.

## 2. Product principles

1. Registration friction is low; security and abuse prevention remain strong.
2. Ask for only essential information during registration. Profile enrichment is progressive.
3. Username is a unique, human-readable handle; immutable user ID remains the system key.
4. Users can understand and control their public profile and privacy.
5. Sensitive operations require recent authentication or step-up MFA.
6. Sessions and devices are visible and individually revocable.
7. Account state transitions are explicit, auditable, idempotent and recoverable where policy permits.
8. Settings must reflect persisted server truth. No fake toggles or local-only success for account-scoped controls.
9. The same account behavior and data contract applies across iOS, Android, H5 and Web.
10. Domain services own their business data. W02 provides identity and account capabilities, not a monolithic social database.

## 3. Registration and first-run experience

### 3.1 Registration methods

Enable only methods that have a complete production delivery and recovery path:
- Email + password + verified email.
- Approved OAuth/OIDC providers (e.g. Apple, Google) after provider configuration and account-linking safeguards.
- Phone OTP only after provider delivery, abuse controls, resend quotas and recovery are production-ready.
- Passkey enrollment and sign-in as a progressive security option.

Never expose a method merely because Better Auth has a plugin for it. Feature availability is gated by provider setup, schema, rate limits, monitoring, abuse tests and real end-to-end evidence.

### 3.2 Registration steps

Recommended flow:
1. Choose a supported sign-up method.
2. Enter required identifier and credential, accept required terms/privacy policy.
3. Server validates input, abuse/rate limits, idempotency and consent.
4. W02 creates the identity and durable registration outcome.
5. Verification challenge is delivered without revealing whether an account exists.
6. User verifies the identifier.
7. W02 activates the account according to the account-state machine.
8. User chooses or confirms a unique username.
9. Optional avatar, display name, bio, language and interests are completed later.
10. User enters the feed/home experience.

Do not require a phone number, real name, birth date, avatar or long biography unless a specific legal/product eligibility policy requires it.

### 3.3 Registration security

- Generic responses prevent account enumeration.
- Per-IP, per-identifier-hash and global provider budgets are independently bounded.
- Resend and verification attempts have cooldowns and abuse controls.
- Idempotency protects retries, double taps, client timeouts and lost responses.
- Passwords use Better Auth's supported secure hashing; no plaintext credential logging or storage.
- Consent records include policy version, purpose and timestamp.
- Bot challenges are risk-triggered where possible, accessible and recoverable.
- Never silently weaken verification to make E2E pass.

## 4. Login and account access

Support a consistent login entry point with:
- email/username plus password where enabled;
- configured OAuth providers;
- passkeys when enabled;
- email verification and MFA challenge where policy requires;
- forgot password and account recovery;
- clear handling for pending verification, restricted, suspended and deleted accounts.

Security behavior:
- Generic invalid-credential errors.
- Rate limits and progressive abuse controls.
- Step-up authentication for risky or sensitive actions.
- New-device/security notifications when supported.
- No trust-device bypass for privileged operations.
- Password reset revokes sessions according to the W02 security policy.
- Account state is checked server-side on every authenticated authority boundary.

## 5. Account profile and public profile

### 5.1 Self-service profile

Users can manage:
- username / handle;
- display name;
- avatar;
- biography;
- locale and timezone;
- profile visibility and discoverability controls;
- approved optional profile fields introduced by versioned schema.

Username policy remains governed by the existing W02 username-change contract (uniqueness, 30-day cooldown, previous-handle reservation and idempotency). Do not create a competing username writer in Payload or another Worker.

### 5.2 Public profile

Public profile may expose only allow-listed fields:
- user ID;
- username;
- display name;
- avatar;
- bio;
- approved public badges / creator references supplied by their owning domains;
- public content and social counts supplied by the owning domains.

Never expose email, phone, private profile fields, security state, MFA state, session metadata, moderation evidence, internal role assignments or risk signals.

Profile visibility and interaction rules must be enforced by the appropriate authoritative domain, not by hiding UI elements.

### 5.3 Profile media

Avatar upload uses the approved media/storage pipeline. W02 stores a canonical media reference, not arbitrary untrusted external URLs. Validate content type, size, dimensions, malware policy and ownership. Replacing an avatar must not orphan assets without lifecycle cleanup.

## 6. Account and identity settings

Provide a clear Account area for:
- verified email view and email-change workflow;
- phone view and phone-change workflow when phone verification is enabled;
- password change;
- linked identity providers and safe link/unlink;
- username and handle;
- verification status;
- account creation / identity metadata that is safe to display.

Changing primary email, phone, password or identity provider requires reauthentication or step-up verification as appropriate. Prevent unlinking the last usable sign-in method. Notify existing verified channels about sensitive changes where supported.

## 7. Security center

Provide:
- current device/session indicator;
- active session/device list with approximate device/client label, created time and last active time;
- revoke one session;
- revoke all other sessions;
- MFA status and enrollment;
- TOTP setup and verification;
- encrypted backup/recovery codes, regenerate with step-up and invalidate prior codes;
- password reset/change history where supported;
- security event history and alerts with privacy-safe metadata.

Session listing is self-only, bounded and cursor-paginated. Revocation is idempotent, ownership-checked and promptly effective. Current-session logout is distinct from revoke-other-sessions.

Do not store raw secrets, full IP histories or unnecessary device fingerprints in profile fields.

## 8. Privacy and safety controls

Expose controls only when the owning service supports durable read/write:
- public / protected profile visibility;
- who can follow or request to follow;
- who can mention or tag;
- who can reply / interact;
- message permissions and message requests;
- read receipts where supported;
- blocked and muted accounts;
- hidden words / content filters where supported;
- discoverability by email/phone where policy permits;
- recommendation/personalization controls when W04 supports them.

Privacy UI must state scope: account-wide, device-only, conversation-level or per-content. Social relationship decisions belong to Social; message privacy belongs to Messaging; notification delivery belongs to Notification; recommendation controls belong to Feed/Personalization.

## 9. Preferences and notifications

Account preferences may include language, timezone, accessibility and communication choices. Distinguish:
- account preference vs device preference;
- in-app notification category vs OS push permission;
- security-critical messages vs optional marketing;
- global preference vs per-user follow/post notification.

Persist account-scoped preferences through their owning API. Security notifications cannot be suppressed where policy requires them.

## 10. Account lifecycle and recovery

Model and enforce explicit states:
- PENDING_VERIFICATION
- ACTIVE
- RESTRICTED
- FROZEN
- SUSPENDED
- BANNED
- DELETION_REQUESTED
- DELETION_PENDING
- DELETED
- RESTORED / REACTIVATED only through approved transition policy

The exact allowed transitions, guards, reason codes and side effects are defined by AUTH-013 / AUTH-015 and account state machine contracts. No client or non-authority Worker can set account state directly.

Provide:
- account recovery request and verification;
- appeal / support entry point;
- temporary deactivation only if policy and downstream semantics are implemented;
- deletion request with reauthentication, idempotency, grace period and cancellation where allowed;
- final deletion/anonymization orchestration respecting legal/financial/rights/moderation retention;
- export request with scoped authorization and expiring download.

Do not perform immediate hard delete as a single request. Revoke sessions and propagate durable lifecycle events to dependent domains.

## 11. Account center navigation and interaction

The app should follow familiar consumer-social information architecture:
- Profile / personal homepage.
- Edit profile.
- Account.
- Security.
- Privacy and safety.
- Notifications.
- Preferences / accessibility.
- Your activity / data controls.
- Help / appeals.
- Log out.

Settings are reachable from the avatar/profile menu. Avoid adding a permanent bottom navigation tab solely for settings. Every screen shows loading, empty, saved, validation, conflict, offline and retry states. Destructive operations require clear confirmation and explain impact.

## 12. Domain ownership boundaries

| Capability | Authority |
|---|---|
| Identity, credentials, sessions, MFA, account state, basic/private profile | W02 / Better Auth |
| Public author/content presentation and editorial workflows | W01 / Payload content only, reading W02 profile API |
| Follow graph, blocks, mutes, relationship privacy | W05 / Social |
| Content, posts, articles, video and creator publishing | W03 / Content |
| Creator/organization qualification and entitlements | W08 / Creator |
| Notifications and delivery preferences | Notification authority |
| Messages and message requests | Messaging authority |
| Feed/recommendation personalization | Feed / Personalization authority |
| Subscription, billing, commerce and financial records | W07 / corresponding finance authority |

All domain records reference the immutable W02 user ID. Domain services must not maintain shadow credentials or independent account status.

## 13. Delivery phases

### Phase 1 — authority and API foundation
- Inventory all account routes, DTOs, tables, fields, readers and writers.
- Bind canonical profile and account APIs to W02.
- Preserve existing auth/session/username/MFA behavior.
- Introduce profile read/update API with field allow-lists, ETag/If-Match concurrency, validation and audit.
- Keep W01 as a temporary compatibility proxy; no Payload writes.

### Phase 2 — profile and identity completeness
- Migrate profile source of truth to W02.
- Add email/phone change and linked-provider management only where providers and recovery paths are ready.
- Add profile visibility and discoverability through domain-owned privacy APIs.
- Reconcile all profile consumers across APP/H5/Web.

### Phase 3 — security center
- Complete session/device list/revoke, MFA, recovery codes, security history and step-up flows.
- Add real-account APP/H5 E2E and security notification evidence.

### Phase 4 — privacy, preferences and lifecycle
- Wire blocks/mutes and interaction privacy to their existing domain authorities.
- Complete account recovery, export, deactivation/deletion and appeal workflows with durable state machines and downstream convergence.

### Phase 5 — retire W01 account logic
- Remove W01 registration, account/profile authority, Payload user auth projection dependency and obsolete routes only after every reader/writer is migrated and acceptance passes.
- Payload remains content-only.

Each phase requires implementation, tests, CI, security review and exact-SHA evidence before closure. Do not mark future phases complete from this contract.

## 14. Mandatory acceptance

- Cross-platform registration/login parity and verified account activation.
- Duplicate signup, concurrent username change, idempotent retries and lost-response recovery.
- Enumeration resistance, rate limits, abuse challenge and resend quotas.
- Public/private profile field isolation; cross-account access denied.
- ETag concurrency: missing precondition rejected, stale precondition rejected, successful write returns new ETag.
- Session ownership, cursor bounds, revoke-current/revoke-other semantics and prompt revocation.
- MFA replay prevention, backup-code one-time use, recovery and step-up.
- Email/phone/provider linking and unlinking cannot orphan an account.
- Account state blocks disallowed authentication and actions.
- Privacy and notification preferences persist in the owning service and survive logout/login/device change as applicable.
- Deletion/export are idempotent, auditable, cancellable only under policy, and downstream reconciliation is proven.
- W01/Payload outage does not break W02 authentication or account self-service.
- No credentials, private profile data, security state or internal risk details leak into public APIs, logs, Payload content records or shared caches.

## 15. Explicit non-goals

- Do not copy TikTok/X/Threads source code, proprietary UI assets, brand identity or private backend behavior.
- Do not put all social/business data into Better Auth's user table.
- Do not modify Better Auth Core or Payload CMS Core.
- Do not deploy or migrate production data merely because a phase contract is approved.
- Do not create parallel account systems in W01, W05, W07, W08 or clients.
