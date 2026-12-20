# LuckRead Developer Toolchain, Extension and App Lifecycle Contract v1.0

> Status: CONTRACT BASELINE / IMPLEMENTATION NOT VERIFIED. Parent: Open Platform v1.5 and Runtime/API v1.0.

## 1. Developer experience outcome

A developer must be able to create a project, run a local preview, validate permissions, build a reproducible package, test against an approved host, upload an immutable artifact, inspect review feedback, publish an approved release, monitor it and roll back without direct access to LuckRead infrastructure.

## 2. Official toolchain

The platform toolchain consists of versioned Runtime SDK, Developer API client generated from the canonical OpenAPI, CLI, project templates, component library, local preview host, test harness, build pipeline, diagnostics and documentation. IDE integrations are optional clients of the same CLI/API, not separate authorities.

Required CLI commands and behavior:
- `lr create`: initialize an approved template and pinned dependency versions.
- `lr dev`: run local preview with explicit host/ABI simulation label.
- `lr validate`: validate manifest, routes, permissions, domains, package size and compatibility.
- `lr build`: deterministic build, dependency lock, SBOM/license inventory and digest.
- `lr test` / `lr test:e2e`: unit/contract tests and real supported-host integration tests.
- `lr upload`: upload through a scoped, expiring upload session; never request bucket credentials.
- `lr submit`: submit the exact digest for review.
- `lr releases`, `lr logs`, `lr doctor`: authorized release/diagnostic views with redaction.
- `lr publish`, `lr rollback`: request state transitions; server enforces review, permission and target validity.

Commands MUST have non-zero exit codes on failure, stable machine-readable output, actionable diagnostics and secret redaction. Destructive operations show organization, app, environment and release digest before confirmation.

## 3. Project templates and component ecosystem

Official starter templates cover content/reader, interactive media, comic/episode reader and HTML5 game. Templates are maintained, versioned, signed and scanned. The component library supplies accessible, localized and responsive UI primitives, media controls, navigation, forms, commerce handoff and social/share components.

Templates and components cannot bundle hidden permissions, arbitrary remote scripts, trackers or undeclared domains. Dependencies are pinned, license-scanned and reproducible. Deprecated templates receive a migration path and security support window.

## 4. Local development and testing

Local preview MUST clearly distinguish simulated services from real platform services. A fake host is permitted for unit tests only. Contract, integration and end-to-end tests must exercise actual authenticated LuckRead API, storage upload path, review state and supported Runtime host. Test identities and fixtures are isolated from production users and data.

Required tools: source maps, breakpoints/log inspection where host supports it, network inspector with redacted headers, permission-state inspector, route inspector, performance/resource profiler, accessibility checks, locale/RTL preview, device/viewport matrix and crash diagnostics. No tool may reveal secrets or another tenant's data.

## 5. Build and artifact supply chain

Builds are reproducible from a pinned toolchain and lockfile. Every artifact records source revision, builder version, dependencies, SBOM, licenses, manifest digest, artifact digest and signature/provenance. Upload sessions are bound to developer org, app, build ID, declared size and allowed media types. Server verifies bytes and digest, archive traversal, decompression limits, malware, secrets, license policy and package structure.

Artifacts are immutable and content-addressed. Rebuilds produce a new digest. Review approval binds to the exact manifest and artifact digests; changing either invalidates approval.

## 6. Review, publication and rollback state machine

Canonical lifecycle: DRAFT → VALIDATING → BUILT → UPLOADED → SCANNING → REVIEWING → APPROVED or REJECTED → PUBLISHED → SUPERSEDED / SUSPENDED → REMOVED. State transitions are server-authoritative, audited and idempotent. A timeout does not imply failure; clients query operation status with the same idempotency key.

Review decisions cover functionality, declared permissions, privacy, content rights, security, age/region suitability, advertising claims and monetization behavior. Appeals are available with evidence and decision history. Emergency suspension blocks new launches; current sessions follow a defined safe-termination policy. Rollback selects a previously approved, non-revoked digest only.

## 7. Extensions and plugin marketplace

Third-party plugins are separately registered packages with publisher identity, version, declared API surface, permissions, dependencies, support policy, pricing (if any), changelog and security contact. Plugin installation is explicit and app/org scoped. No plugin receives ambient authority. Plugins execute within the same sandbox and capability policy as MiniApps.

Plugin review includes provenance, license, dependency, secret, malware, network and permission analysis. Revocation propagates to dependent apps; incompatible upgrades require developer consent and revalidation. Plugin ratings/reviews are user-generated content subject to W05 social authority and W06 moderation. Revenue/commission uses W07 and existing finance/ledger authorities.

## 8. Organization collaboration

Developer organizations reuse existing identity and organization models. Member invitations, role changes, app transfer, credential rotation and ownership changes require W02 identity and W08/CASL authorization. Every privileged action is audited. No parallel organization, role or member database is introduced. Personal projects can be transferred only through an explicit ownership-transfer workflow with reauthorization and audit.

## 9. Service levels and support

The platform publishes supported SDK/CLI versions, Runtime ABI matrix, deprecation windows, maintenance windows, incident status and support channels. Build/review queues expose durable status, retry guidance and correlation IDs. Service-level targets must be based on measured capacity and operational approval; this contract does not invent uptime guarantees.

## 10. Batch 09 mapping

This contract primarily governs DEV-001..005, DEV-018..019, MINIAPP-001..007, GAME-001, GAME-003..005 and MARKETPLACE-009..011. It does not mark those features VERIFIED. Each feature still requires source, persistence/API owner, security, lifecycle tests and exact-SHA evidence in the canonical reconciliation.

## 11. Architecture and prohibited shortcuts

Reuse existing Workers, five database domains, queues/workflows, storage and service bindings only where a real path is proven. No new Worker/DB/Queue/Binding, no arbitrary server-side code execution, no Payload Core changes, no duplicate API catalog, no direct database access and no mock-only acceptance.

## 12. Acceptance status

The developer toolchain and extension lifecycle are contractually specified. Actual CLI, SDK, templates, simulator, build, plugin marketplace, release orchestration and support operations remain NOT VERIFIED until runnable artifacts and end-to-end evidence are recorded.
