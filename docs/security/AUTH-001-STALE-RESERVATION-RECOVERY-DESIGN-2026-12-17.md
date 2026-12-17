# AUTH-001 原子租约恢复设计（2026-12-17）

**Feature:** AUTH-001-STALE-RESERVATION-RECOVERY  
**状态：** CLOSED / MERGED；PR #2626 已于 2026-12-17 合并至 main（merge commit `9c8ded7a2fbc44256f74ce75b0bc4f3671eb2019`）；当前 head 42 项检查通过、3 项按设计跳过、0 项失败  
**唯一权威合同：** `contracts/persistence/AUTH-001-stale-reservation-recovery-contract.v1.json`

## 1. 当前问题

#2624 已修复 COMMIT ACK 丢失时的破坏性补偿，并让过期 `IN_PROGRESS` 预留 fail-closed。但这意味着旧预留不会自动消失：它必须经过显式恢复，而不是按 TTL 删除。

当前 W01 表只有 `idempotency_key`、`active_key`、`payload_hash`、`state`、`expires_at` 等字段，没有租约或 fencing 信息。当前 W02 `/internal/auth/registration/prepare` 在身份不存在时会调用 Better Auth sign-up，因此不能作为恢复入口。

## 2. 责任边界

- W02 继续独占 Better Auth Identity、Credential、验证状态与 Session。
- W02 新增 recovery-only 内部入口，只查询并证明已经存在的 pending identity；不创建、不删除、不更新身份。
- W01 独占 Payload User 投影、注册 envelope 与 consent。
- W01 通过现有 W02 Service Binding 调用恢复入口；不允许跨 Worker 直接访问 W02 数据库。

## 3. 原子接管与 fencing

恢复必须先通过单条条件 UPDATE 原子 claim execution lease 已过期的 `IN_PROGRESS` envelope。`expires_at` 是 24 小时幂等保留期限，不是执行租约；初始注册 owner 也必须持有 90 秒租约。旧 `IN_PROGRESS` 行迁移回填使用 `clock_timestamp() + 90 seconds`，给旧 Worker 的非 envelope 副作用留出有界排空窗口；数据库 fencing 会立即拒绝旧版本的 unfenced envelope 写入。claim 成功时递增单调 fencing generation，写入随机 fencing token 与数据库时钟计算的 lease expiry。租约到期决定是否可接管，幂等保留期限不决定活跃 owner 是否失效。并发请求只有一个可以成功。

每次恢复写入都必须同时验证 generation 与 token。仅在应用层检查 lease 不够；数据库必须拒绝旧 Worker 或旧 generation 的 unfenced mutation。迁移上线期间允许注册暂时 fail-closed，不允许旧版本绕过 fencing 继续写入。

## 4. 身份与资料恢复

1. 先比较原 Idempotency-Key 对应的 payload fingerprint；不一致立即 422，不得 claim。
2. W02 recovery-only endpoint 查询现有身份，并核验 email、username、PENDING_VERIFICATION、email_verified=false。
3. 使用 Better Auth 验证提交密码，要求 EMAIL_NOT_VERIFIED 语义；意外创建 session 时撤销并拒绝。
4. W02 查无身份或无法证明时，不得调用 sign-up，不得推断旧请求失败，不得删除或替换 envelope。
5. W01 按 immutable identityId 查询 Payload profile。唯一且完全匹配则复用；不存在才创建；冲突/重复则保留数据并 fail-closed。
6. 只有当前 fencing owner 能提交原 consent_record_id 与原 committed_response，并将 envelope 标为 COMPLETED。

## 5. 需要特别防止的竞态

Payload Local API 的 profile create 与 envelope lease 是两个独立事务。一个在租约到期前已经发起的 create 可能在租约过期后才完成，因此不能声称数据库 trigger 能取消这类已在途的 Payload 操作。`users.identityId` 的唯一约束必须作为第二道幂等保护；旧请求失去租约后不能再 finalize 或删除投影，新 owner 必须重新读取并只复用 identityId、email、username 完全匹配的唯一记录。

旧请求可能在新恢复者 claim 前已通过检查，之后仍尝试创建 Payload profile。因此不能用“先查后建 + 失败时按 identityId 查找并删除”作为清理策略。W01 在此流程中永远不删除或修改已创建的 Payload profile，包括本次请求创建的 profile。Payload Local API 与 Neon envelope lease 是独立事务，无法把删除操作与租约 fencing 原子绑定。遇到失败或唯一约束竞争时，保留投影；下一位 fenced owner 重新读取并核验 identityId、email、username 后复用，任何不匹配都 fail-closed。

## 6. 初始 reservation COMMIT ACK 丢失

初始 reservation 的 INSERT 也必须处理 COMMIT ACK 不确定：丢弃原连接，通过新的 pooled connection 精确核验 reservation ID、Idempotency-Key、payload hash、response digest、consent_record_id、fencing generation 和 fencing token。全部匹配且状态仍为 `IN_PROGRESS` 才能把租约交给后续 W02 prepare；读取失败或任一字段不匹配时保持未知状态，不得启动 W02、替换 reservation 或做补偿。

## 7. 实施与验收顺序

1. 增加 W01 D1-01 forward-only migration 与数据库侧 fencing guard；不修改历史 0001 migration。
2. 实现 W02 recovery-only identity proof 与路由测试。
3. 扩展 W01 persistence 接口：原子 claim、租约释放、fenced consent/finalization；Payload projection 通过 identityId 唯一约束与精确读取进行幂等协调，不做任何补偿删除。
4. 接入 W01 注册 route 的过期预留恢复分支，并保持同 key/different payload 的 422 优先级。
5. 在 disposable PostgreSQL 18 做并发 claim、旧 owner fencing、旧 runtime unfenced write rejection、COMMIT ACK loss、Worker interruption、W02 timeout 和重复 profile 场景演练。
6. 刷新 D1-01 migration manifest / review blob pins，跑完整 CI。
7. 生产 Neon DDL、密钥或 Worker 部署必须另行授权；本合同不授予这些权限。

## 8. 发布顺序与可用性窗口

生产发布必须采用受控顺序，不能把 Worker 与 Schema 当成可任意先后部署的独立变更：

1. 先部署 W02 recovery-only endpoint（尚未被 W01 调用，不改变现有注册路径）。
2. 为 W01 注册入口开启短时维护/暂停，避免旧 Worker 在 Schema 切换期间继续接收注册。
3. 对 D1-01 执行经过单独授权的 forward-only migration 0002。数据库 trigger 会立即拒绝旧版 Worker 的 unfenced envelope 写入。
4. 部署包含 lease/fencing 的 W01 版本。
5. 执行注册、重复请求、过期恢复、W02 pending identity proof 与 Payload projection 的 smoke test 后，再恢复注册入口。

这意味着 Schema 应用到 W01 新版本部署之间存在短暂注册不可用窗口；这是避免旧 Worker 在新 fencing 模型下继续写入的 fail-closed 选择。本 PR 不执行该生产发布，也不授予远程 DDL 或部署权限。

## 9. 明确不做

不修改 Better Auth Core 或 Payload CMS Core；不新增 Worker、Queue、KV、Redis；不让 W01 读写 W02 身份表；不自动删除 pending identity；不因 TTL 删除 IN_PROGRESS envelope；不把本阶段标记为 Stage 1 CLOSED，直到代码、测试和发布证据全部通过。


## 10. 合并与发布状态

- PR #2626 已合并至 `main`，merge commit：`9c8ded7a2fbc44256f74ce75b0bc4f3671eb2019`。
- 合并 head：`1914a866594d6aa413a2efa805345cd9d0951166`；CI：42 success、3 skipped、0 failure。
- 本轮跳过项包括远程 Neon D1-01 schema apply；本轮只验证无 Neon 凭证时的 runner guard 与一次性 PostgreSQL 18 演练。
- 生产发布仍需独立授权：W02 recovery endpoint → 注册入口维护窗口 → Neon migration 0002 → W01 新 Worker → smoke/E2E → 恢复注册。
- 当前生产 Neon Schema、Cloudflare Worker 绑定/密钥与部署状态均未因 PR #2626 改变。
