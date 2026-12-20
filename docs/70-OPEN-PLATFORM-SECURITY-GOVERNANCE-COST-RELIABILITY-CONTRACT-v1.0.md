# LuckRead MiniApp Security, Governance, Cost and Reliability Contract v1.0

> Status: CONTRACT BASELINE / IMPLEMENTATION NOT VERIFIED. This document defines mandatory platform controls, not production readiness.

## 1. Threat model and trust boundaries

Treat developer source, package dependencies, MiniApp runtime code, plugins, uploaded media, user input, provider callbacks and external links as untrusted. Trust boundaries include developer organization, app/release, user/session, host Runtime, W01 ingress, domain Workers, storage, async execution and external providers. Every boundary requires authenticated identity, resource authorization, validation, quotas and audit.

## 2. Package and supply-chain security

Require signed immutable artifacts, reproducible builds, source provenance, SBOM, dependency/license inventory, malware and secret scanning, archive traversal/decompression protection, package-size limits and vulnerability policy. Critical vulnerabilities or compromised publisher keys block release. Signing keys are managed outside source and rotated with audit. A changed manifest or artifact digest invalidates prior review.

## 3. Runtime sandbox and network egress

Isolate each app and release context. Deny cross-app memory/storage, host API introspection, privileged globals, internal host routes and raw credentials. Enforce per-app/user quotas and terminate runaway work. Network defaults to HTTPS allowlist; block localhost, private/link-local/metadata addresses, DNS rebinding, redirect escape, unsupported protocols and open proxy behavior. Revalidate every redirect and resolved address. Apply response-size, timeout, concurrency and bandwidth ceilings.

## 4. Identity, authorization and tenant isolation

W02 authenticates identity; W08/CASL authorizes resource/action; domain owner rechecks its own invariants. App credentials never replace user consent. Every query and mutation is organization/app scoped. Test IDOR, object substitution, cross-tenant references, privilege escalation, stale sessions, token replay and revoked grants. Frontend visibility is never an authorization control.

## 5. Governance lifecycle

Review covers publisher identity, app purpose, permission declarations, data practices, content rights, age/region, accessibility, security, ads and monetization. Decisions include reviewer, policy version, evidence, timestamp, reason and appeal route. Emergency suspension, release revocation and removal are idempotent, auditable and propagated to launch/deep-link paths. Reinstatement requires a new explicit decision. W06 owns moderation decisions; existing audit persistence owner stores audit facts.

## 6. Abuse and fraud defenses

Threat coverage includes credential stuffing, fake developer organizations, automated account farms, app impersonation, malicious packages, phishing links, review manipulation, fake engagement, click/install fraud, resource exhaustion, API scraping, webhook replay and provider token theft. Use layered controls: velocity/rate limits, risk signals, proof-of-control, anomaly detection, human review, step-up authentication and appeal. Avoid brittle single-signal bans; retain evidence and explain decisions safely.

## 7. Cost and resource protection

Before expensive work, enforce quotas for CPU/runtime duration, memory, storage, build minutes, artifact bytes, media processing, egress, API calls, webhook delivery, analytics ingestion and provider operations. Publish free/paid tier limits and overage behavior before consumption. Hard-stop at cap; no silent overage or automatic spend. Queue depth and retry storms have bounded concurrency, retry windows and dead-letter visibility. Cache is never an authorization boundary.

Cloudflare/provider costs are measured by tenant/app where feasible. Alerts trigger before configured thresholds. Untrusted requests cannot cause unbounded fan-out, recursive fetch, decompression bombs or infinite media conversion. Budget and usage counters must be tamper-resistant and reconciled with authoritative billing facts.

## 8. Privacy and data lifecycle

Every field/event has owner, purpose, classification, lawful basis/consent where required, retention, access, export and deletion behavior. Minimize data and redact logs. Support consent withdrawal, app disconnect, user data export/deletion and retention expiry through existing platform workflows. No shadow analytics identity graph, device fingerprint or unrestricted user-data export.

## 9. Reliability and incident response

Define health signals for launch success, crash rate, API latency/error, build/review queue age, upload failures, webhook delivery, provider disconnects, quota saturation and cost anomalies. Alerts route to an accountable operator. Incident playbooks cover app suspend, credential revoke, provider pause, release rollback, data breach, cost runaway and recovery. Backups, restore drills and retention must follow existing database/storage contracts; this document authorizes no production migration or infrastructure addition.

Service objectives are published only after measurement and capacity review. No invented SLA or availability claim is accepted.

## 10. Security verification

Required suites: SAST/dependency scan, secret scan, package malware scan, SSRF/redirect/DNS rebinding, archive bomb/path traversal, cross-tenant IDOR, CASL bypass, consent revocation, token replay, webhook signature/replay, rate/quota bypass, concurrency/idempotency, crash isolation, cost exhaustion and incident rollback. Tests must include negative cases and exact source SHA.

## 11. Ownership and infrastructure

W01 gateway; W02 identity/session/token; W03 content; W05 social; W06 governance; W07 commerce/finance; W08 CASL; W10 existing async; W11 analytics. W12 is only a logical provider-adapter candidate until a real runtime path is proven. Audit persistence remains with its registered owner. Preserve the 12 Worker / five database-domain architecture and existing bindings. No new Worker, DB, Queue, Service Binding, D1-Fabric or Payload Core modification.

## 12. Acceptance status

This contract defines required controls. It does not prove the Runtime sandbox, quotas, security monitoring, incident response, audit coverage or production resilience are implemented. Those capabilities remain NOT VERIFIED until tested against real code and exact-SHA CI.
