> **历史决策记录 / 已被后续架构决策取代（2026-12-24 校正）**  
> 本文早期方案中的 W01 Payload User 创建、W01 registration envelope/consent 写入、W02 `/prepare` 与跨 Worker eventual-consistency流程，属于历史设计阶段。后续已切换为 W02 Better Auth + W02 注册执行器作为唯一身份和注册流程权威，W01 仅保留受限入口转发及 author ID 关联。本文继续作为变更决策历史保存，不得作为当前实现、代码新增或生产切换依据；当前规则以 `AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md` 和 `REGISTRATION-TWO-PHASE-EXECUTION.md` 为准。

---

# CC-MAPPING-0-AUTH-001-REGISTRATION-TRANSPORT-AND-ATOMICITY-2026-09-27

## Status

`TRANSPORT_RECONCILED / ATOMIC_PERSISTENCE_BLOCKED`

## Scope

Narrow the remaining AUTH-001 registration gate using the already-admitted W01 -> W02 internal transport. No new Worker, D1, public endpoint, queue type, Payload fork, or topology change is introduced.

## Existing transport authority

The repository already has an admitted and runtime-verified W01 -> W02 HTTP Service Binding:

- caller: W01;
- binding: W02_AUTH;
- callee: W02 (luckread-w02);
- direction: W01 -> W02;
- purpose: governed AUTH/T01/T03 calls;
- W01 remains public API/Gateway;
- W02 remains Identity/Account/Authorization authority and D1-01 owner;
- no direct W01 D1-01 authority is granted.

The transport decision explicitly requires operation IDs, wire schemas, timeout/retry/failure behavior and mutation idempotency to be bound to existing contracts before runtime acceptance.

The deployment/transport evidence already verifies the binding at runtime. This is inherited; it is not rerun by this change.

## AUTH-001 implication

AUTH-001 resource policy permits:

- `rpcMax = 1`;
- `outboundMax = 0`.

Therefore one internal W01 -> W02 Service Binding call is compatible with the resource envelope. `outboundMax=0` is not a reason to forbid the already-admitted internal transport.

This closes the transport-mechanism question.

## Remaining atomicity problem

The current authority model simultaneously establishes:

1. W01 is the public API/Gateway edge and has no authoritative D1 write ownership.
2. W02 is the sole D1-01 Identity/Account/Authorization writer.
3. Payload-native User authentication remains the required password boundary in W01.
4. ENT-IDENTITY and ENT-CREDENTIAL persistence belong to the D1-01 authority.
5. AUTH-001 declares `SINGLE_AUTHORITATIVE_WRITE` with `d1WriteMax=1` and `d1WriteRowsMax=4`.

The repository does not currently contain a transaction contract that spans the W01 Payload User write and the W02 D1-01 identity/credential write.

A simple sequence such as:

`W01 create Payload User -> W02 create Identity/Credential`

would create two independent persistence authorities and a partial-failure window. It also cannot be described as one D1 mutation under the current operation budget.

The inverse sequence has the same failure-window problem.

A cross-worker compensation path would add additional writes and would no longer satisfy the current single-write envelope.

## No implicit solution

This control therefore does not authorize any of the following by inference:

- W01 direct writes to `auth_identities` or `auth_credentials`;
- a second D1 writer;
- distributed database transactions;
- a new saga/compensation framework;
- a new queue/event type for registration materialization;
- Payload Core modification;
- bypass of the existing Payload-native password boundary.

## Next governed gate

The next Change Control must explicitly admit one of two facts, based on existing architecture/contracts rather than code inference:

1. a concrete single-writer transaction boundary that owns the complete registration persistence outcome while preserving Payload-native password handling; or
2. an explicit eventual-consistency/reconciliation contract stating that AUTH-001 completion is allowed before Identity/Credential materialization, including the authoritative state machine, replay/idempotency, failure recovery and admission semantics.

Until one of those contracts exists, the registration runtime implementation remains unauthorized.

## Result

Closed:

- public API edge authority = W01;
- identity/account D1 authority = W02/D1-01;
- W01 -> W02 transport mechanism;
- registration field/entity vocabulary subset;
- Payload-native password boundary;
- User-ID authority;
- first account-state persistence semantics.

Blocked:

- registration internal wire operation contract;
- atomic-vs-eventual registration persistence semantics;
- consent persistence authority;
- concrete authRegister handler;
- executable security/anti-abuse/integration evidence;
- Evidence Registry admission;
- Mapping 0 promotion.


## 2026-12-16 Decision — admit the existing Neon eventual-consistency recovery path

### Decision

This 2026-12-16 decision supersedes the earlier Payload-native password-boundary assumption in `CC-MAPPING-0-AUTH-001-NATIVE-EMAIL-REGISTRATION-DECISION-2026-09-27.md` for the migrated Neon runtime. It does not modify Payload Core or Better Auth Core.

Select option 2 above: AUTH-001 registration uses a narrowly scoped eventual-consistency boundary across the already-existing W01 Payload and W02 Identity authorities. This supersedes the earlier assumption that the whole registration can be one cross-worker transaction. It does not claim distributed atomicity.

### Authoritative write boundaries

- W02 remains the sole writer and source of truth for Better Auth Identity, Credential, account state, and sessions in the existing Neon `luckread` database.
- W01 remains the public registration edge. It creates the Payload user-profile projection, then commits the consent record and AUTH-001 registration envelope together in the W01 Neon registration-persistence transaction. The profile projection is a separate Payload write with guarded compensating cleanup if the consent/envelope commit fails.
- W01 never writes W02-owned Identity/Credential tables directly.
- The W01 registration envelope is COMPLETED only after the W02 identity is confirmed, the W01 Payload profile projection exists, and the W01 consent/envelope transaction commits. This is an operation-specific staged commit with compensation, not a distributed transaction. An HTTP success is not returned while either side is incomplete.
- The existing W01 → W02 service binding is the only cross-worker transport. No new Worker, queue, D1 database, or generic saga framework is admitted.

### Recovery state machine

1. The single W01-to-W02 prepare RPC invokes Better Auth inside W02 to create or locate the authoritative Neon identity and credential in `PENDING_VERIFICATION`; email verification remains mandatory.
2. W02 confirms the identity before returning its immutable ID. W01 creates the Payload profile projection, then commits consent plus registration envelope in its Neon registration-persistence transaction.
3. If a prior attempt created a W02 identity but failed before the W01 profile/envelope completed, a retry may resume only when all of these conditions hold:
   - W02 confirms the same normalized email and requested username;
   - the identity remains `PENDING_VERIFICATION` and `email_verified=false`;
   - W01 confirms that no Payload profile projection exists for that identity;
   - Better Auth validates the supplied existing password and returns the specific `EMAIL_NOT_VERIFIED` response (a successful sign-in is never accepted as proof in this recovery path).
4. On successful proof, W01 reuses the existing immutable W02 identity ID, creates the missing Payload profile projection, and commits consent plus registration envelope. It does not change the password, delete the identity, create a session, or bypass email verification.
5. If any precondition is absent, the request fails closed as an existing registration. A completed profile is never overwritten. If W01's profile write succeeds but its consent/envelope transaction fails, W01 attempts to delete only that W01 projection and releases its incomplete envelope reservation; it never calls W02 a second time.
6. If a newly created identity cannot be confirmed inside the W02 prepare operation, W02 invokes its own guarded rollback before returning failure. W01 does not issue a second service-binding RPC. The rollback deletes only the exact pending, sessionless identity after its ownership/state preconditions pass.

### Bounded transport and query behavior

- The single W01 → W02 registration prepare RPC has a 25-second caller-side timeout.
- W02 connection acquisition is bounded to 5 seconds; identity confirmation and guarded rollback use transaction-scoped PostgreSQL `statement_timeout` of 5 seconds; Better Auth SQL uses a 10-second PostgreSQL statement timeout.
- The recovery path logs only event names, diagnostic codes, Cloudflare Ray ID, and safe error types. It never logs email, username, password, token, session cookie, or database credentials.

### Admission boundary

This decision admits only the AUTH-001 Neon recovery behavior described above. It does not promote AUTH-001 or Mapping 0 to GREEN, does not authorize phone registration, does not change Payload Core or Better Auth Core, and does not authorize D1 fallback or data migration.


### Neon runtime refinement — single W01-to-W02 prepare RPC

For the migrated Neon runtime, this decision also supersedes the earlier Payload-native password/W02 scheduled-materializer assumption in:

- `CC-MAPPING-0-AUTH-001-EVENTUAL-MATERIALIZATION-ADMISSION-2026-09-28.md`;
- `CC-MAPPING-0-AUTH-001-RUNTIME-IMPLEMENTATION-ADMISSION-2026-09-27.md`;
- `CC-MAPPING-0-AUTH-001-REGISTRATION-ENVELOPE-WRITER-BOUNDARY-2026-09-27.md`.

The active code already uses W02 Better Auth as the Neon Identity/Credential authority and W01 Payload Users as a profile projection. The registration transport is therefore constrained as follows:

- W01 makes exactly one service-binding RPC to `POST /internal/auth/registration/prepare`.
- That single W02 operation performs Better Auth sign-up, Neon identity confirmation, and—only for an existing pending/unverified identity—password proof via Better Auth sign-in. These are in-process W02 operations, not additional W01-to-W02 RPCs.
- W02 returns only the immutable identity ID, account state, and a resumed indicator. It never returns a password, credential hash, verification token, or session.
- If a newly created W02 identity cannot be confirmed inside that same W02 operation, W02 uses its own guarded rollback before returning failure.
- Once W02 preparation succeeds, W01 commits the Payload profile projection, consent record, and registration envelope in its own transaction. If that W01 transaction fails, W01 removes only its own incomplete profile/envelope state; it does not issue a second W02 RPC or delete the pending W02 identity.
- A later retry may reuse that pending W02 identity only when email and username match, account state remains `PENDING_VERIFICATION`, email remains unverified, no W01 profile exists, and the in-process Better Auth sign-in returns `EMAIL_NOT_VERIFIED` after validating the supplied password.
- This preserves `authRegister.resource.rpcMax=1`, `outboundMax=0`, and the existing W01 commit authority. Email delivery remains a separate verification operation after the registration commit.

The earlier D1 scheduled-materializer evidence remains historical evidence for the D1 implementation; it is not asserted as the active Neon runtime path.
