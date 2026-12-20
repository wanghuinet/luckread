# LuckRead MiniApp Runtime API & Compatibility Contract v1.0

> Status: CONTRACT BASELINE / IMPLEMENTATION NOT VERIFIED. Binding attachment to the Open Platform v1.5 parent and Runtime/API specification v1.0.
> Scope: the controlled LuckRead MiniApp host and the two management surfaces (Creator Center, Developer Console). This is not a promise of undocumented native or third-party platform access.

## 1. Normative rules

MUST, MUST NOT, SHOULD and MAY are normative. Every Runtime API MUST be represented in a versioned capability catalog and conformance suite before release. A method listed here is a target contract, not evidence that it exists.

The Runtime is a host-controlled capability bridge. MiniApp code is untrusted. It MUST NOT execute with Worker privileges, access host secrets, import internal Worker modules, connect to databases/queues/storage credentials, inspect other apps, or bypass domain authorization through a developer credential.

## 2. Runtime surfaces

- Host ABI: lifecycle, routing, rendering, permission prompts, app isolation and host compatibility.
- Runtime SDK (`lr.*`): typed in-app APIs. No raw host bridge is exposed.
- Developer Platform OpenAPI: app registration, build, review, release, diagnostics and aggregate reporting, using the canonical repository OpenAPI.
- Domain APIs: W01 ingress delegates to W02/W03/W05/W06/W07/W08/W10/W11 authorities.
- Provider adapters: optional external services; never implicit Runtime capabilities.

## 3. P0 Runtime contract

| Family | Required behavior | Security / failure rule |
|---|---|---|
| `lr.app` | app/release/runtime metadata, sanitized launch options | No host secrets or internal topology |
| `lr.lifecycle` | launch/show/hide/error/unload subscriptions | Deterministic ordering; listeners released on unload |
| `lr.navigation` | route push/replace/back/relaunch/current route | Same-app routes only; declared route validation |
| `lr.network` | HTTPS request, upload/download, socket where admitted | Manifest allowlist, redirect revalidation, size/time limits |
| `lr.storage` | app/user scoped key-value store, quota/info/clear | Namespace isolation; clear cannot affect another app |
| `lr.filesystem` | user-selected file refs and scoped temporary files | Opaque expiring refs; no raw bucket URL or path traversal |
| `lr.media` | image/video/audio picker, preview and playback | User gesture/consent, codec/size/duration limits |
| `lr.device` | coarse capability and safe device class | No persistent hardware fingerprint |
| `lr.clipboard` | explicit user-gesture read/write | Read requires consent and user gesture |
| `lr.share` | platform share sheet, signed deep link and attribution token | No arbitrary open redirect; revocable links |
| `lr.auth` | current-user state and platform login handoff | No password/token access; W02 remains identity authority |
| `lr.permission` | declared capability status, prompt and revocation | Denial is final for the current call; fail closed |
| `lr.content` | authorized content read/write workflows | W03 is content authority; no direct DB |
| `lr.social` | authorized follow/comment/reaction/share operations | W05 is social authority; block/mute rules apply |
| `lr.commerce` | product display and order/payment handoff | W07 is order/payment/entitlement authority |
| `lr.analytics` | consent-aware, schema-validated event submission | W11 derives reports; no client-submitted revenue truth |

## 4. Extended capability admission

Camera, microphone, location, contacts, Bluetooth, NFC, background execution, push, local network, device sensors, arbitrary file access, external intents, native code, WebAssembly and unrestricted sockets are NOT granted by this baseline. Each requires a separate capability proposal with purpose limitation, threat model, host support matrix, user-consent UX, policy review, data retention, quotas and adversarial tests. Contacts, precise location, biometric templates and persistent identifiers are denied by default unless a narrowly scoped lawful use case is separately approved.

## 5. Manifest and package ABI

Every release declares:
- manifest schema version, app ID, organization ID, package entry points and route table;
- Runtime ABI range and minimum host version;
- exact capability IDs, purpose strings, data categories and optionality;
- HTTPS domains, redirect policy and allowed request methods;
- CPU/memory/time/storage/network/media budgets;
- dependency lockfile, license metadata, artifact digest and source/build provenance;
- privacy policy URL, support contact, age/region restrictions and content classification.

Unknown fields fail validation unless explicitly declared as forward-compatible extensions. Capability escalation, domain expansion, new data categories, new SDK permissions or a changed entry point requires re-review. A release is immutable after digest assignment.

## 6. Error, retry and event semantics

All asynchronous methods return typed results and reject with a stable error envelope: `code`, safe `message`, opaque `requestId`, `retryable`, and bounded `details`. Required codes include INVALID_ARGUMENT, NOT_AUTHENTICATED, CONSENT_REQUIRED, PERMISSION_DENIED, CAPABILITY_UNAVAILABLE, APP_SUSPENDED, RELEASE_REVOKED, RUNTIME_INCOMPATIBLE, NETWORK_NOT_ALLOWED, RESOURCE_LIMIT_EXCEEDED, QUOTA_EXCEEDED, RATE_LIMITED, TIMEOUT, CONFLICT, NOT_FOUND and SERVICE_UNAVAILABLE.

Only explicitly idempotent operations may be automatically retried. Mutations use an idempotency key and stable operation status. Event listeners are at-least-once where delivered asynchronously; consumers deduplicate by event ID. No event includes credentials, raw session tokens or unnecessary personal data.

## 7. Runtime lifecycle and compatibility

Lifecycle: install/resolve → verify signature/digest → verify review and release state → check host ABI → resolve grants → initialize isolated context → launch → foreground/background → unload. Suspended apps and revoked releases cannot start new sessions. Existing sessions must be terminated or moved to a defined safe state within a bounded policy window. Rollback may target only a previously approved, non-revoked immutable release.

Compatibility is tested across supported OS/browser/host versions, screen classes, network states and locale. Runtime ABI changes require a published support matrix, deprecation window, migration guide and backward-compatibility tests. No silent fallback to unrestricted browser/native APIs is allowed.

## 8. Conformance gates

P0 test suites cover lifecycle order, route escape, cross-app storage isolation, authorization and consent revocation, SSRF/DNS rebinding/redirect escape, payload limits, quota exhaustion, malicious archive/package, crash containment, revoked release launch, SDK/host ABI parity, locale/time-zone handling and accessibility of permission prompts.

Acceptance requires source SHA, SDK package/version, manifest schema, host integration test, negative security tests and exact-SHA CI evidence. A type declaration, mock host or documentation entry alone is not acceptance.

## 9. Ownership

W01 is public ingress only; W02 identity/session/token/consent authority; W03 content; W05 social; W06 moderation decisions; W07 commerce; W08 CASL authorization; W10 only existing admitted asynchronous paths; W11 derived analytics. Runtime host code belongs in an existing approved client/runtime package. No new Worker, DB domain, Queue, Service Binding or Payload Core modification is authorized.

## 10. Acceptance status

This contract closes the normative API/compatibility definition only. Implementation status remains NOT VERIFIED until real host and owner integration evidence is linked to each admitted feature ID in Batch 09. No production enablement is implied.
