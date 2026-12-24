> **历史快照 / 不再是当前发布操作指令（2026-12-24 校正）**  
> 本文记录的是 2026-12-17 的旧 W01 持久化 + W02 prepare/recovery 架构及当日生产状态。其 W01 指纹密钥要求、W01 registration persistence、order 780–850 的旧切换顺序、旧 W02 prepare/recover 路由及回滚桥说明均已被后续架构切换取代。当前注册路径是 W01 bounded ingress → W02 `POST /internal/auth/registration/execute`；W02 是唯一注册/身份 authority，指纹密钥仅属于 W02。当前部署和数据库状态应以最新的 `REGISTRATION-TWO-PHASE-EXECUTION.md`、精确部署证据及当前生产只读核验为准。**不得将本文旧步骤作为当前部署、迁移或 secret 修改授权。** 本文仅保留历史审计证据，不删除、不改写历史结果。

---

# AUTH-001 生产发布前只读核验（2026-12-17）

**状态：BLOCKED — 不得开始生产切换。**  
**核验基准 main：** `953774760c33dabba9b86a4c923a68719b4fdf29`  
**范围：** D1-01 Neon `luckread` 数据库、Cloudflare W01/W02 Worker 部署元数据与 Secret 绑定名称。  
**方法：** 只读 API / PostgreSQL catalog 查询；未读取任何 Secret 值，未执行 DDL/DML、密钥写入、Worker 部署或路由变更。

## 1. D1-01 Neon 生产目标

- Neon project：`tiny-leaf-24641486`（`luckread`），PostgreSQL 18。
- Branch：`production` / `br-weathered-bonus-azcmei70`，当前 `ready`、default=true。
- 该 production branch 当前 `protected=false`。这是生产发布前的治理阻塞项；本次未更改保护状态。
- 当前读写 compute：`ep-icy-breeze-azdp8x8q`，active；该 endpoint 的 `pooler_enabled=false`。W01/W02 使用的 Cloudflare Hyperdrive binding 仍需在独立发布核验中确认连接池配置与目标一致。

## 2. 0002 迁移未应用

生产数据库 `public.neon_schema_migration_ledger` 对 D1-01 的只读查询结果：

- 已记录：`D1-01-W01-AUTH-001-REGISTRATION-BATCH-0001`，order 760。
- 未发现：`D1-01-W01-AUTH-001-STALE-RESERVATION-LEASE-0002`，order 780。

生产 `public.auth_registration_envelopes` 当前只有历史字段 `idempotency_key`、`active_key`、`payload_hash`、`state`、`expires_at` 等；未发现 `fencing_generation`、`fencing_token`、`lease_expires_at`，也未发现该表的非内部触发器。

**结论：** AUTH-001 的 fencing schema 尚未进入 D1-01 生产数据库。不得先部署依赖新 schema 的 W01 代码，也不得让新旧 Worker 在 schema 切换窗口并行写注册表。

## 3. Cloudflare Worker 当前状态

Cloudflare account 的只读脚本列表确认：

- W01：`luckread-w01-payload`，最新部署版本 #152，version `f9ebe6e7-86a0-48e5-82e4-9ca7a7b35b00`，创建于 `2026-12-17T00:28:38Z`。
- W02：`luckread-w02`，最新部署版本 #61，version `f8166b40-2838-423a-b078-8eca420ca116`，创建于 `2026-12-16T05:53:58Z`。
- AUTH-001 runtime PR #2626 于 `2026-12-17T05:51:12Z` 合并。因此上述 W01/W02 当前部署版本均早于该合并提交，不能据此认定生产已运行最新恢复逻辑。

### W01 Secret binding

只读列出 W01 的 Secret 名称，当前只有：

- `PAYLOAD_SECRET`

缺少代码合同要求的 W01-only `REGISTRATION_FINGERPRINT_KEY_K1`。

### W02 Secret binding

只读列出 W02 的 Secret 名称，当前只有：

- `RESEND_API_KEY`

本专项指纹密钥不应配置到 W02；它只属于 W01。


## 3A. Cloudflare Hyperdrive 连接目标核对

W01 和 W02 的 `HYPERDRIVE` 绑定目前指向同一个 Cloudflare Hyperdrive 配置：

- Config: `luckread-identity-neon` / `f30f4ca1127042208ae7108722c1f531`.
- Origin host: `ep-icy-breeze-azdp8x8q-pooler.c-3.ap-southeast-1.aws.neon.tech`.
- Database: `luckread`; runtime user: `luckread_runtime`; origin connection limit: 60.
- Hyperdrive caching is disabled.
- Neon lists the production read-write endpoint as `ep-icy-breeze-azdp8x8q.c-3.ap-southeast-1.aws.neon.tech` with `pooler_enabled=false`.

**待核实：** Cloudflare Hyperdrive 配置使用带 `-pooler` 的主机名，而 Neon endpoint 元数据显示 `pooler_enabled=false`。当前只读检查无法证明该 pooled hostname 对此 endpoint 仍然有效，也无法排除配置陈旧或不匹配。必须先通过 Neon endpoint 配置/API 及 W01/W02 数据库连接架构责任方核实映射，不得先修改 Hyperdrive 或 Neon endpoint。

W01 和 W02 目前共用这一个 Hyperdrive 配置及其 60 个 origin connection limit。本报告不声称两者拥有独立数据库计算集群。

## 4. 发布阻塞项

以下项目全部完成并产生可核验证据前，保持注册发布 BLOCKED：

1. 保护 D1-01 `production` branch，并完成生产目标、账号和连接路径的双重确认；当前记录显示该 branch 尚未受保护。
2. 分别为 W01 和 W02 配置独立随机生成、至少 32 字节的 `REGISTRATION_FINGERPRINT_KEY_K1`；两 Worker 绝不能复用同一个密钥值。W02 还必须配置 `TURNSTILE_SECRET_KEY`、`RESEND_WEBHOOK_SECRET`，以及经批准的 `REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION`、`REGISTRATION_GLOBAL_BUDGET_PER_MINUTE`、`REGISTRATION_GLOBAL_BUDGET_PER_HOUR`、`REGISTRATION_GLOBAL_BUDGET_PER_DAY`。所有 secret 只做 presence-only 核验，所有预算数值必须由政策/运营责任方批准；不得在本执行中自行发明。
3. 先部署 W02 兼容版本（候选源提交 `f1e8bc6737b57b88e0f2d4c6a50a453acc63020`，PR #2649 merge commit）。该版本同时保留旧 `/internal/auth/registration/prepare`、`/recover-existing` 路由和新 `/execute` 路由；在数据库迁移完成前，W01 仍只调用旧兼容路由，不得提前切流到 `/execute`。
4. 对 W01 公共注册入口安排受控短时维护/暂停，并验证暂停生效；不要让当前 W01 v152 与 fencing schema 并行写入。
5. 通过受保护的 D1-01 runner，在单独生产授权后执行经审查的 forward-only migration suffix（order 780–850）；核对 exact ledger、字段、trigger、索引、role grants 和 postflight。不得执行 ad-hoc SQL。
6. 部署 W01 兼容桥版本（候选源提交同为 `f1e8bc6737b57b88e0f2d4c6a50a453acc63020`）：该提交中的 W01 仍保留旧注册 route，但 `registration-persistence.ts` 已使用 `fencing_generation`、`fencing_token`、`lease_expires_at` 和 transaction-local fencing context；同一提交中的 W02 保留旧 prepare/recovery 路由。先在隔离环境完成构建、PG18、恢复和回滚验证，再考虑生产部署。
7. 使用兼容桥版本执行旧入口 smoke/E2E，确认 lease/fencing、重复请求、同 key 不同 payload、过期恢复、pending identity proof 和 consent 持久化。
8. 通过单独验收后，再部署 W01 薄入口版本（PR #2652 merge commit `c6ff7532b05f8c13acefde1091131d7fe9e847b9`），使 W01 只把注册请求转发到 W02 `/execute`。W02 canonical operation schema 和运行配置必须已经就绪。
9. 薄入口切换失败时，只能回滚到已验证的 W01 fencing 兼容桥版本；**不得回滚到当前生产 W01 v152**，因为该 bundle 不含 fencing 字段/写入逻辑，在 order 780 生效后不兼容。
10. 核实 W01/W02 共用的 Hyperdrive config 与 Neon pooled/direct endpoint 元数据一致，确认 origin connection limit 60 足以覆盖两 Worker 的连接预算；否则先走独立配置变更审查。通过后恢复注册入口，并保存部署 SHA、migration ledger、Worker version IDs 与验收结果。

以上是候选顺序，不是部署授权。桥接提交必须先在隔离环境重新构建并通过当前 CI/E2E，确认 Cloudflare 构建产物与提交一致；未完成前不得将它称为已验证的生产回滚版本。

## 5. 本次没有执行的操作

- 没有执行 Neon DDL/DML 或迁移。
- 没有新增、轮换或删除 Cloudflare Secret。
- 没有修改 Worker bindings、routes、traffic percentage 或 deployment。
- 没有修改 Hyperdrive origin、连接限制或缓存设置。
- 没有修改 Neon branch protection、compute、pooler 或数据库内容。
- 没有读取或输出任何 Secret 值。

**最终结论：** 代码与本地 PostgreSQL 18 演练已合并，但生产环境仍未完成 AUTH-001 切换。当前最直接的阻塞是 D1-01 migration 0002 缺失、W01 指纹密钥缺失，以及 W01/W02 生产部署版本落后于 #2626。


## 6. 2026-12-22 active-bundle compatibility and rollback-bridge reconciliation

The read-only Cloudflare active-version module scan establishes:

- Active W01 v152 (`f9ebe6e7-86a0-48e5-82e4-9ca7a7b35b00`) does not contain `fencing_generation`, `fencing_token`, `lease_expires_at`, `setFencingContext` or `AUTH001_FENCING_REJECTED`. It still contains the legacy `/internal/auth/registration/prepare` path and envelope persistence.
- Active W02 v61 (`f8166b40-2838-423a-b078-8eca420ca116`) contains legacy prepare/identity-confirmation/rollback routes but not canonical `/internal/auth/registration/execute` or the registration operation/risk tables.
- The W01 order-780 migration adds non-null fencing constraints and a database trigger. The active v152 bundle is therefore not a safe post-780 rollback target.

A source-level compatibility bridge exists at PR #2649 merge commit `f1e8bc6737b57b88e0f2d4c6a50a453acc63020`, before W01 thin-ingress PR #2652:

- W01 `src/app/auth/register/route.ts` at that commit still uses the legacy W01 registration route and W02 prepare/recovery client (blob `85e9bd8bf3e17474a9d0871664509045edbe70d9`).
- W01 `src/auth/registration-persistence.ts` at that commit contains fencing-aware writes, including the three lease columns and transaction-local fencing context (blob `98f611c64c4238b0b842330a22b3f8b88b6f3629`).
- W02 `src/index.ts` at that commit exposes both the new `/execute` route and legacy `/prepare`/`/recover-existing` routes (blob `4df678845402bb67ef916b26e013b386b91baf40`).
- Those three exact file blobs are identical at PR #2649 head `16d9ed378dc5e791d0300e5e2d1d5126b41d7be6` and merge commit `f1e8bc6737b57b88e0f2d4c6a50a453acc63020`.
- Component CI evidence: PR #2626 exact head `1914a866594d6aa413a2efa805345cd9d0951166` passed W01 Payload PostgreSQL 18 Runtime Rehearsal run `49986420870`; PR #2649 exact head `16d9ed378dc5e791d0300e5e2d1d5126b41d7be6` passed full D1-01 PostgreSQL 18 run `50621754381` and W02 Better Auth Boundary CI run `50621754184`.

The bridge is therefore source- and component-CI-verified, but it is not a built/staged/deployed Cloudflare Worker artifact and no integrated staging W01→W02 compatibility E2E has been proven. Before production use, build from the exact commit in an isolated environment, verify the bundle/source parity, run the W01 PostgreSQL 18 lease/fencing and W02 legacy-route compatibility tests together, deploy to staging, and record exact Cloudflare version IDs. After order 780, never roll back to W01 v152; use only a fully staged and verified fencing-aware bridge.

The current production traffic sample includes 503 responses, but request-level logs/caller identity remain unavailable. The release remains BLOCKED. No Worker deployment, database mutation, secret/config change, traffic pause or route change was performed by this read-only reconciliation.


## 7. 2026-12-22 W01/W02 runtime binding-name audit (values not read)

A read-only Cloudflare Workers script-settings inspection returned binding names and types only:

- W01 `luckread-w01-payload`: `AUTH_REGISTER_LIMITER` (ratelimit), `HYPERDRIVE`, `W02_AUTH`, and `PAYLOAD_SECRET` are present. `REGISTRATION_FINGERPRINT_KEY_K1` is absent.
- W02 `luckread-w02`: `AUTH_SESSION_WRITE_LIMITER`, `HYPERDRIVE`, `RESEND_API_KEY`, and `AUTH_EMAIL_FROM` are present. The following are absent: `REGISTRATION_FINGERPRINT_KEY_K1`, `TURNSTILE_SECRET_KEY`, `RESEND_WEBHOOK_SECRET`, `REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION`, `REGISTRATION_GLOBAL_BUDGET_PER_MINUTE`, `REGISTRATION_GLOBAL_BUDGET_PER_HOUR`, and `REGISTRATION_GLOBAL_BUDGET_PER_DAY`.
- The public App/H5/Web Turnstile site keys are build-time/client configuration and are not established by this Worker settings query. Their exact staging build presence remains unverified.
- Active W01 v152 and W02 v61 bundle marker scans show both active bundles predate the current W02 registration implementation; neither bundle contains the newer W02 binding names/route markers. These absent settings are release prerequisites for the candidate code, not a proven root cause for the historical 503 samples.
- The binding query did not retrieve secret values, database URLs, or payloads. No settings were changed.

The W01 and W02 `REGISTRATION_FINGERPRINT_KEY_K1` values must be independently generated and independently provisioned. W02 uses its own value for registration request fingerprints and keyed abuse/account-spray pseudonyms; it must never receive the W01 key value. The operations contract `docs/security/AUTH-001-REGISTRATION-FINGERPRINT-KEY-OPERATIONS.md` is authoritative for this separation.

The release remains BLOCKED until each required secret is provisioned out-of-band, approved budget caps are supplied, the public site keys are verified in the target client builds, and staging runtime tests prove the resulting bindings are actually consumed. This section authorizes no secret write or deployment.
