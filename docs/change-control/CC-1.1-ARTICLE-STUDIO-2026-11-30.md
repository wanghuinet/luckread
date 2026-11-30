# Change Control — LuckRead 1.1 Article Studio Scope Admission — 2026-11-30

**Status:** APPROVED FOR 1.1 PRODUCT-SCOPE ADDENDUM / IMPLEMENTATION GATED  
**Decision:** Add Article Studio as an additive 1.1 creator capability  
**Owner:** W03 — Content / Article / Media (implementation mapping subject to canonical ownership reconciliation)  
**Related contract:** `docs/1.1-ARTICLE-STUDIO-LONGFORM-THEME-TEMPLATE-CONTRACT-v1.0.md`

## 1. Decision

The Product Owner has directed that **LuckRead Article Studio** be included in the 1.1 upgrade scope.

Article Studio provides author-owned reusable long-form article templates with independently configurable Header, Body and Footer regions, visual design tokens, scoped CSS editing, live responsive preview, template reuse, immutable version history and explicit article application/version pinning.

The capability is admitted as a supplemental 1.1 scope item. It does not reopen or rewrite the locked 1.1 core scope document. The supplemental contract is normative for this feature, subject to the existing canonical contract precedence and implementation gates.

## 2. Scope admitted

The 1.1 admission includes:

- author-owned private templates and platform-provided read-only templates;
- Header / Body / Footer visual configuration and scoped CSS;
- editor validation and live desktop/tablet/mobile preview;
- create, update, duplicate, activate, archive, delete and version rollback;
- apply a selected immutable template version to an article;
- default pinned-version semantics for published articles;
- Web/H5/App rendering through shared semantic tokens and approved renderers;
- a separate conservative email-safe adapter, not raw CSS injection;
- security, accessibility, moderation, rights, audit, cache and runtime evidence requirements in the companion contract.

Public template sharing remains gated: it may be enabled only after moderation, licensing, revocation, reporting and takedown paths are verified. Otherwise the first 1.1 release ships private author templates and built-in themes only.

## 3. Architecture constraints

This change is additive and must remain inside the existing architecture:

- no new Worker;
- no new business database authority;
- no new Queue, Service Binding or independent service;
- no direct frontend-to-database access;
- W03 remains the content/article authority;
- W02 remains the identity/account/authorization authority;
- W08 remains the creator/organization authority;
- W06 remains the rights/trust-and-safety authority;
- W01 remains the public ingress/gateway boundary;
- existing storage, cache and async ownership remain unchanged;
- Payload Core and Better Auth Core remain unmodified.

The exact current persistence provider, adapter, migration path, Worker binding and API gateway must be verified against current canonical mappings before code is admitted. This decision does not assert that any infrastructure resource has been created, migrated, bound or runtime-verified.

## 4. Canonical contract and mapping work required before implementation

Before implementation is authorized, the feature must be reconciled into:

1. Blueprint Feature ID mapping. Do not invent or silently reuse a global Feature ID; use contract-local requirement IDs until the canonical mapping is approved.
2. Existing content/article domain entity and migration inventory.
3. Public API/OpenAPI registry and stable error contract.
4. Permission/action matrix using W02 canonical authorization and existing L0-L8 resolution.
5. W03 Worker/resource access mapping and current persistence adapter.
6. Template schema versioning, immutable version and article revision linkage.
7. Existing event/outbox inventory and idempotency/dedupe rules.
8. Cache key, invalidation and public/private read policy.
9. Web/H5/App renderer ownership and email-safe rendering boundary.
10. CSS sanitizer threat model, limits and adversarial test corpus.
11. Accessibility, visual regression, performance and runtime evidence plan.

No code may use an unregistered API, undocumented Payload internal schema, new event transport or alternative authorization source to bypass these gates.

## 5. Non-negotiable behavioral decisions

- Private template is the default.
- CSS is scoped to the article-theme root and validated server-side with a parser/allowlist.
- Arbitrary HTML/JavaScript, event handlers, remote imports and unapproved external resource loading are prohibited.
- Template versions are immutable.
- Published articles pin a specific template version by default.
- Template edits do not silently rewrite published articles.
- Applying a new theme to a published article creates a new article revision and follows the existing review/publication lifecycle.
- System templates are read-only; authors duplicate them to customize.
- Public sharing is disabled until the complete safety/rights/revocation path is verified.
- CSS cannot hide mandatory attribution, rights, paywall, sponsorship, moderation, reporting or accessibility UI.
- Web/H5 may use validated CSS; App consumes shared semantic tokens through native-compatible components. Arbitrary browser CSS is not assumed to run natively.
- Email output uses a separate constrained adapter; raw author CSS is not copied into email markup.

## 6. Delivery and release gates

Delivery is one coherent feature program with four gated phases:

1. Contract/mapping closure.
2. Core template library, visual editor, CSS validator, responsive preview and immutable versions.
3. Article integration, pinned version semantics and multi-client rendering.
4. Security, accessibility, performance, visual regression and runtime verification.

Required acceptance includes cross-user authorization negatives, malicious CSS isolation, no remote resource loads, immutable version/published article behavior, stale-write/idempotency behavior, revocation/cache tests, Web/H5/App parity, email CSS isolation, accessibility and commit-bound runtime evidence.

The feature status must distinguish PLANNED, READY-FOR-CODE, IMPLEMENTED, RUNTIME-VERIFIED and GREEN. This Change Control does not make any of those implementation/evidence states GREEN.

## 7. Precedence and limits

This Change Control supersedes the existing 1.1 scope only to the extent of admitting the Article Studio capability described in the companion contract. All unrelated 1.1 Feature IDs, priorities, architecture topology, Worker ownership, task assignments, Payload/Better Auth boundaries and existing domain authorities remain unchanged.

If a conflict is found with a canonical Blueprint, content, API, permission, lifecycle, storage, migration or security contract, stop and resolve it through an additional explicit decision. Do not silently alter the canonical source.

## 8. Canonical references

- `docs/1.1-MATURE-CREATOR-PLATFORM-SCOPE-v1.0.md`
- `docs/1.1-MATURE-CREATOR-IMPLEMENTATION-HARDENING-CONTRACT-v1.0.md`
- `docs/61-CONTENT-PRODUCTION-CREATION-SYSTEM-CONTRACT-v1.0.md`
- `docs/1.1-ARTICLE-STUDIO-LONGFORM-THEME-TEMPLATE-CONTRACT-v1.0.md`
- `contracts/state-machines/content.json`
- `contracts/api/content-operation-policy.v1.json`
- `docs/00-CURRENT-GATE-STATUS.md`
