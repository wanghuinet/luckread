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


## 3A. Cloudflare Hyperdrive target reconciliation

The W01 and W02 `HYPERDRIVE` bindings both point to the same Cloudflare Hyperdrive config:

- Config: `luckread-identity-neon` / `f30f4ca1127042208ae7108722c1f531`.
- Origin host: `ep-icy-breeze-azdp8x8q-pooler.c-3.ap-southeast-1.aws.neon.tech`.
- Database: `luckread`; runtime user: `luckread_runtime`; origin connection limit: 60.
- Hyperdrive caching is disabled.
- Neon lists the production read-write endpoint as `ep-icy-breeze-azdp8x8q.c-3.ap-southeast-1.aws.neon.tech` with `pooler_enabled=false`.

**Reconciliation required:** Cloudflare Hyperdrive is configured with the pooled hostname (`-pooler`), while the Neon endpoint metadata reports `pooler_enabled=false`. The current read-only inspection does not establish whether this is a valid provider-side pooled hostname for this endpoint or stale/mismatched configuration. Do not modify Hyperdrive or Neon endpoint settings until the endpoint mapping is verified with Neon endpoint configuration/API and the W01/W02 connection architecture owner.

Both W01 and W02 currently share this one Hyperdrive config and origin connection limit. This report does not claim they have independent database compute clusters.

## 4. 发布阻塞项

以下项目全部完成并产生可核验证据前，保持注册发布 BLOCKED：

1. 保护 D1-01 `production` branch，并完成生产目标、账号和连接路径的双重确认。
2. 在 W01 配置随机生成、至少 32 字节的 `REGISTRATION_FINGERPRINT_KEY_K1`；不得把密钥写入 Git、PR、日志或聊天。
3. 先部署并验证包含 recovery-only endpoint 的 W02 版本。
4. 对 W01 注册入口安排短时维护/暂停。
5. 使用 main 上已审查的 D1-01 runner，单独授权后执行 forward-only migration 0002；确认 ledger order 780、字段、trigger、索引与 postflight。
6. 部署包含 lease/fencing 的 W01 版本。
7. 完成注册、重复请求、同 key 不同 payload、过期恢复、pending identity proof、Payload projection 精确复用、consent exactly-once 的 smoke/E2E。
8. 核实 W01/W02 共用的 Hyperdrive config 与 Neon pooled/direct endpoint 元数据一致，确认 origin connection limit 60 足以覆盖两 Worker 的连接预算；否则先走独立配置变更审查。\n9. 通过后恢复注册入口，并保存部署 SHA、migration ledger、Worker version IDs 与验收结果。

## 5. 本次没有执行的操作

- 没有执行 Neon DDL/DML 或迁移。
- 没有新增、轮换或删除 Cloudflare Secret。
- 没有修改 Worker bindings、routes、traffic percentage 或 deployment。\n- 没有修改 Hyperdrive origin、连接限制或缓存设置。
- 没有修改 Neon branch protection、compute、pooler 或数据库内容。
- 没有读取或输出任何 Secret 值。

**最终结论：** 代码与本地 PostgreSQL 18 演练已合并，但生产环境仍未完成 AUTH-001 切换。当前最直接的阻塞是 D1-01 migration 0002 缺失、W01 指纹密钥缺失，以及 W01/W02 生产部署版本落后于 #2626。