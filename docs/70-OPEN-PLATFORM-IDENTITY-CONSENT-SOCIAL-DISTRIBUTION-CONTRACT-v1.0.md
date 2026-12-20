# LuckRead Developer Identity, Consent, Social and Distribution Contract v1.0

> Status: CONTRACT BASELINE / IMPLEMENTATION NOT VERIFIED. Parent: Open Platform v1.5.

## 1. Purpose and product boundary

This contract connects developer organizations and MiniApps to existing LuckRead identity, consent, social and content systems. It does not create a third management backend or a new consumer application experience. The only management surfaces remain Creator Center and Developer Console.

## 2. Identity and organization

W02 is the sole identity/session/OAuth/token authority. Developer login uses existing Better Auth identity and session lifecycle. Developer OAuth clients and app credentials are distinct from human user identities. An app credential identifies a client, never a human user and never substitutes for user consent.

Developer organizations and memberships reuse the repository's canonical organization model. W08/CASL authorizes every organization/app resource action. Roles are mapped to resource actions; UI menu hiding is not authorization. W01 provides public ingress and delegates to W02/W08. No second user, organization, session, OAuth issuer, RBAC or permission store may be introduced.

## 3. Authorization and consent separation

Three independent decisions must be evaluated:
1. developer member is authorized to operate the app resource (W08/CASL);
2. client/app is authenticated and has an approved scope (W02);
3. end user has granted the specific purpose-bound capability where required.

A grant is bound to app ID, release digest, user/session, capability, purpose and relevant region/context. Consent screens name the app, purpose, data category and retention. Denial, expiry, account logout, app suspension, credential revocation or consent withdrawal invalidates subsequent calls server-side. Cached UI state is not authority.

Scopes are least-privilege and versioned. Separate scopes for read/write, user data, content, social, commerce, analytics, media and provider operations. No global user directory, private-message access, unrestricted contacts, persistent fingerprint or raw session-token exposure.

## 4. Login and account linking

MiniApps may request a platform login handoff and receive only an opaque, audience-bound, short-lived authorization result. They cannot collect LuckRead passwords or read host cookies. Third-party OAuth login uses official provider flows with state, nonce, PKCE where supported, exact redirect allowlists and W02-managed token lifecycle. Account linking requires proof of control of both identities, collision handling, unlinking, reauthentication for sensitive changes and audit.

## 5. Social and content operations

Content read/write operations delegate to W03 and enforce content visibility, ownership, rights and user access. Follow, comment, reaction, collection, share and notification operations delegate to W05. Existing block/mute, rate, anti-spam and moderation semantics remain effective. Developer feedback and public app reviews are user-generated content; W05 owns interaction mechanics and W06 owns moderation decisions.

A MiniApp cannot impersonate a user, fabricate engagement, mass-follow, scrape private profiles or export social graph data. Bulk operations require explicit reviewed use cases and quotas.

## 6. Share and deep-link contract

Share targets include an app listing, approved app route, content item or campaign landing page. Links are signed, scoped, expiring or revocable, and resolve only to allowlisted destinations. Link metadata is privacy-minimized. Open events carry opaque campaign/source identifiers, not personal data. Redirects are revalidated to prevent open redirect and phishing.

Deep-link resolution verifies app/release availability, region/age policy, user authentication needs and current consent. Suspended or removed apps cannot be reactivated by old links. Universal links, QR codes and platform share sheets must preserve safe fallback behavior.

## 7. Distribution and discovery

Marketplace discovery supports category, text search, publisher profile, curated collections, editorial placements, campaign links and user ratings. Search/recommendation ranking is explicitly outside this contract's initial P0; initial distribution uses deterministic eligibility, category and moderation rules. No pay-to-rank or undisclosed sponsored placement. Sponsored placement must be labeled and audited.

App listings include publisher, version, permissions summary, privacy policy, support, content rating, regions, pricing disclosures and moderation state. Rating/review integrity requires verified interaction signals, abuse controls, edit/delete/report and appeal flows. W06 can suspend listings; W05 owns interaction mechanics; the canonical marketplace owner must be established before any new persistence is added.

## 8. Privacy, retention and user controls

Collect only fields required for a declared purpose. Each event/data field has classification, purpose, owner, retention, deletion/export behavior and access policy. User controls include view/revoke consent, disconnect app, clear app-scoped data where supported, unlink third-party account, report app and request data export/deletion through existing platform workflows.

Analytics identifiers must be pseudonymous and purpose-limited. No cross-app identity graph or device fingerprint is created by this contract. Logs redact tokens, private content and sensitive identifiers.

## 9. Abuse and governance

Controls cover credential stuffing, account enumeration, OAuth abuse, malicious redirect, consent dark patterns, social spam, review manipulation, referral fraud, app impersonation and link phishing. W06 decisions are auditable and appealable. W02 handles identity security and token revocation; W05 handles social mechanics; W08 evaluates resource authorization.

## 10. Acceptance and Batch 09 mapping

Relevant feature IDs: DEV-001..009, MINIAPP-002..003, MINIAPP-009, GAME-002, MARKETPLACE-008, MARKETPLACE-012..013. Contract acceptance requires explicit state diagrams, canonical API schemas, owner mappings, threat tests and privacy tests. Runtime evidence is required before VERIFIED. This document does not change the 47-feature BLOCKED_NOT_GREEN baseline.

## 11. Non-goals and architecture constraints

No new identity provider, organization store, social graph, messaging system, analytics identity graph or permission engine. Reuse W02/W03/W05/W08 and existing data domains. No new Worker, database, Queue, Service Binding or Payload Core modification. Third-party platform capabilities remain subject to official API approval and region eligibility.

## 12. Acceptance status

The identity/consent/social/distribution rules are specified. Complete runnable login handoff, consent UI and enforcement, deep-link service, marketplace search/reviews and abuse controls remain NOT VERIFIED until exact-SHA evidence exists.
