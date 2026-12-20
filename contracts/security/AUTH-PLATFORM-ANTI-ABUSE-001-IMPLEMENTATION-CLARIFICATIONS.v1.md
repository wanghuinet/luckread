# AUTH-PLATFORM-ANTI-ABUSE-001 — 执行澄清与验收补充 v1

- 适用合同：`contracts/security/AUTH-PLATFORM-ANTI-ABUSE-001.v2.md`（含 v2.1 §§12–16）
- 适用实现：W02 registration operation / PR #2649 及其后续同一注册闭环实现
- 状态：PR #2650 的绑定补充条款；不是生产放行、合并或部署授权
- 生效条件：本文件随总合同一并审查、合并后生效
- 目的：消除入口路由歧义，分离注册阶段验收与全平台长期目标，并明确注册事务、风险决策和开源复用的证据门槛

## 1. 权威架构与入口路由的唯一解释

### 1.1 权威边界

1. W02 是唯一账号与注册权威：身份创建、凭证、邮箱验证状态、账号状态、Session、账号级风险状态、注册 operation、consent 权威记录及恢复状态均由 W02 拥有。
2. Better Auth 是 W02 内部唯一身份 provider；LuckRead 通过受控 adapter 使用 Better Auth。不得 fork 或修改 Better Auth Core，不得在其他 Worker 建立第二套账号/身份/Session。
3. W01 可以继续作为现有 App/H5/PC 公共 API ingress，并通过既有、已配置的 W02 Service Binding 转发注册请求；此入口角色不使 W01 成为注册业务权威。
4. W01 对注册请求只允许执行与注册业务无关的通用 ingress 职责：请求大小/协议边界、必要的 CORS/origin 处理、可信 Cloudflare 元数据透传、认证的内部转发和通用可用性保护。任何注册专属校验、幂等决策、指纹生成/持久化、限流策略裁决、挑战验证、consent 写入、身份创建或注册状态改变均归 W02。
5. W01 只能在 W02 已持久化完成身份/consent/投影意图后，异步消费或接收最小化、版本化、幂等的 profile projection。W01/Payload 不得反向创建或修复身份权威状态。
6. 不要求也不假设存在公开 W02 hostname；不得为满足“direct-to-W02”字面含义而新增 DNS、Worker、Service Binding 或公开入口。

### 1.2 术语修正

本合同及相关文档中的 “direct-to-W02” 统一解释为 **W02-terminal-authority**，即请求最终由 W02 执行注册与身份决策；不代表客户端绕过现有 W01 公共 ingress 直接访问 W02 公网地址。

PR #2649 中已更新的以下契约是当前实现分支的路由证据：
- `contracts/transport/public-worker-terminal-routing.v1.json`
- `contracts/api/auth-operation-policy.v1.json`

这两份契约的更新仅证明设计/静态契约已对齐，不证明 runtime binding、调用链、consent ownership、Outbox delivery 或 client cutover 已完成。必须继续以实际路由代码、Service Binding 配置、集成测试和 E2E 证明运行时行为。

### 1.3 旧路径保留与退役

- W01 旧注册编排在新 W02 链路通过本文件第 4 节验收、完成非生产演练并获得单独切换批准前，必须保持可恢复；不得提前删除或让旧路径成为无声失效路径。
- 迁移期间必须明确唯一写入者。不得让新旧链路同时创建身份或写 consent；若保留兼容入口，必须由明确的版本/路由策略确保单请求只进入一个权威执行路径。
- W01 旧路径退役是独立 gate；合并代码 PR 不等于授权生产切换或删除生产兼容能力。

## 2. 分层范围：注册交付与全平台目标不得混为一个验收项

### 2.1 注册阶段 B — 独立可验收交付

注册阶段 B 的范围仅包括：
- W02 唯一注册权威及 W01 透明 ingress/proxy；
- Better Auth 身份创建、密码/凭证处理、邮箱验证状态和稳定错误映射；
- 注册输入规范化、大小限制、幂等键、HMAC 请求指纹、冲突与 replay；
- W02 operation reservation、lease/fencing、身份物化后的恢复；
- W02 consent 证据持久化及 policy version 校验；
- W02 注册专用风险决策、可信网络元数据、分层限流、挑战服务端验证和防重放；
- durable projection intent、内部认证、幂等消费、ack/retry/dead-letter/reconciliation；
- 邮箱枚举保护、秘密不入日志、正常用户误伤保护；
- 注册相关审计、可观测性、故障降级、回滚和 E2E。

阶段 B 完成不得被解释为内容、互动、消息、交易等全平台风控完成。

### 2.2 阶段 C/D — 后续全平台交付

W03 内容、W05 社交互动、W06 治理、W07 交易、W08 授权、W10 异步和 W11 分析等域，按各自权威边界单独实施和验收。未实现的消息或业务域只能列为后续范围，不得制造空壳风险接口来宣称完成。

阶段 B 的验收不得等待阶段 C/D 全部完成；阶段 C/D 也不得借用注册阶段测试来宣称全平台已 VERIFIED。

## 3. 注册事务一致性：禁止“伪原子性”

### 3.1 必须明确事务边界

注册包含 Better Auth 身份物化、consent 写入、operation 状态推进和 projection outbox intent。只有在相同 Neon/PostgreSQL transaction、相同连接/事务上下文中真实提交的写入，才可称为原子事务。

如果 Better Auth adapter 生命周期或 consent writer 无法加入同一数据库事务：
- 必须定义可恢复状态机和每一步持久化状态；
- 必须定义身份已创建但 consent/outbox 尚未完成时的恢复、重试、对账和补偿策略；
- 不能把多个独立 DB/API 调用描述成 atomic transaction；
- 不能把 mock 中的先后调用顺序当作崩溃一致性证据；
- 不得在身份已物化后把 operation 简单标记 FAILED 并允许新身份重建。

### 3.2 最低状态语义

实现必须可区分至少以下事实（可映射到现有 schema，不要求照搬名称）：
- reservation acquired / in progress；
- identity creation pending / identity materialized；
- consent pending / consent durable；
- projection intent pending / durable；
- operation completed / replayable；
- recoverable failure / terminal rejection。

每个推进动作必须受 operation ID、generation、lease token/fencing 条件约束。过期 owner 不得继续写入；重试不得创建第二个身份、重复 consent 或重复投影副作用。

### 3.3 Outbox 交付要求

- 事件只能在对应注册 operation 已达到合同定义的可投影状态后被 claim；不得提前投影未完成身份。
- consumer 必须验证内部调用来源、schema/version、event ID 和目标身份；必须幂等。
- ack 只能在投影成功或已确认的幂等结果后执行；失败按有界退避重试，达到上限进入可审计 dead-letter/reconciliation。
- 必须测试重复、乱序、超时、consumer 重启、lease 过期、ack 丢失、投影成功但 ack 失败等场景。
- 不得将“outbox row 已写入”描述为“projection 已送达”。

## 4. 注册阶段 B 的完成门槛

阶段 B 只有同时满足以下条件才可标记 VERIFIED：

1. **唯一权威**：真实 runtime route 证明注册最终进入 W02；W01 不含注册业务决策或身份/consent 权威写入。
2. **身份生命周期**：Better Auth 的实际配置和测试证明注册、邮箱验证、错误映射和 Session 边界；不能仅凭 package 版本或迁移文件存在推断插件启用。
3. **幂等与并发**：相同 key/相同 payload replay、相同 key/不同 payload conflict、并发 reservation、lease expiry/fencing、重复身份保护均有真实 PostgreSQL 集成测试。
4. **Consent**：policy version、用户同意时间、必要的证据字段和唯一约束真实持久化；失败/重试/恢复不丢失、不重复、不伪造同意。
5. **反滥用**：W02 route 真实调用 server-side policy evaluator；网络元数据来自可信 ingress；多维限流键由服务端派生；客户端指纹只能是可缺失、可伪造的低置信度信号。
6. **Challenge**：验证服务端校验、hostname/action、expiry、single-use、nonce/request binding、replay、provider timeout/unavailable 策略。若 Turnstile 当前未配置，不得虚构已启用；非生产替代测试不代表生产供应商已就绪。
7. **恢复与投影**：持久化状态机、Outbox claim/ack、内部认证、幂等 consumer、重试/dead-letter/reconciliation 和故障注入均有证据。
8. **隐私与可访问性**：密码、密码哈希、session/token、challenge secret 不进入日志/事件/指纹；共享 IP、移动网络、隐私浏览器、辅助技术和合法重复操作有回归覆盖。
9. **兼容与回滚**：所有 active callers、routing contracts、schema/readers、旧路径兼容和恢复工具已盘点；非生产切换/回滚演练通过。
10. **CI 与审查**：必需 CI 在精确 PR head SHA 全绿，无阻塞 review；测试不能通过跳过、降低阈值或 mock-only 方式“造绿”。

任何必需能力仍为 MISSING/PARTIAL/NOT VERIFIED 时，阶段 B 不得宣称完成。只有生产密钥/供应商配置等确属环境前置条件的事项，才可单列 BLOCKED；必须同时提供非生产替代验证和精确生产前置条件。

## 5. 风险信号、策略和公平性补充

- IP、ASN、UA、设备指纹、邮箱域、挑战结果均不得单独触发永久封禁。
- 浏览器 SDK 采集必须可选、最小化、可版本化；不采集与注册安全无关的高熵数据；明确用途、保留期、删除和用户告知要求。
- 指纹缺失、浏览器隐私限制、辅助技术、共享网络和网络切换不得自动等同恶意。
- 对风险供应商/挑战服务故障制定分场景降级：高风险操作可要求替代验证或暂缓；低风险正常访问不能因单个供应商故障全站拒绝。
- 风险响应对外只暴露稳定、低泄漏错误码；内部保留 decision ID、策略版本、原因类别和审计证据。
- 限流区分边缘近似限流与严格持久化配额；不得把 Cloudflare RateLimit binding 描述为跨全局强一致配额。
- 所有自动限制必须有 scope、expiry、appeal/recovery path；高影响账号处置需人工复核。

## 6. 开源复用的准入补充

### 6.1 项目审计与代码引入分开

审计某项目、固定 SHA、查看许可证或 benchmark，不代表批准把它加入依赖或生产代码。每个真实引入必须逐文件记录：
- canonical repo、commit SHA、原始路径、目标路径；
- 文件级许可证/版权/NOTICE；
- 复制或移植差异及必要性；
- 运行时/crypto/Worker 兼容证明；
- 依赖增加、bundle/CPU/内存/延迟影响；
- 单元、集成、对抗和隐私测试；
- 更新/漏洞响应责任人和上游变更跟踪方式。

### 6.2 当前候选状态不得升级

- OpenFingerprint：仅 PARTIAL / PORT-EVALUATION；没有通过隐私、伪造、运行时和真实调用路径验证前，不进入生产依赖。
- FCaptcha：PATTERN_ONLY；任何源代码移植必须先完成逐文件来源、Worker 兼容、crypto、资源成本和许可证审查。
- Turnstile：USE-IF-ALREADY-AVAILABLE；只可在只读核实当前配置后声明环境可用。配置/secret/绑定变更仍需用户单独批准。
- Tirreno：PATTERN_ONLY；不得将 AGPL 代码复制、链接或部署到专有代码库，除非完成正式法律审查。
- Trench：REJECT。
- Synapse Shield、FPScanner、Guardpost：NOT VERIFIED；不阻塞阶段 B，也不得写成已采用能力。
- Better Auth：现有 W02 身份底座；必须验证实际启用插件和 runtime 配置，不能由依赖存在推断功能开启。

### 6.3 不得为“复用”而增加基础设施

不得引入新 Worker、数据库、Queue、Service Binding、Redis 或独立风控服务。任何候选若必须依赖这些设施，除非用户另行批准架构变更，否则只可借鉴设计或拒绝。

## 7. 资源基线和生产权限

- “12 Workers / 5 database domains”只能作为待重新核验的仓库/账户基线，不得作为永久常量。每个实施 PR 必须附精确 SHA 的代码绑定/配置清单；账户级生产资源只能只读核验，不能未经批准修改。
- 本合同授权在分支/PR 内进行代码、测试、合同和非生产验证工作；不授权合并 PR、生产 DDL/迁移执行、Worker 部署、流量切换、secret/binding/DNS/WAF/Cloudflare 生产配置变更或真实用户数据处置。
- W01 旧注册路径退役、生产新链路启用、供应商开通或生产挑战配置均需独立审批。

## 8. 证据与状态报告格式

每个交付项必须报告：
- Requirement ID / contract section；
- status：VERIFIED / PARTIAL / MISSING / BLOCKED / NOT VERIFIED；
- runtime code path / owner Worker；
- exact commit SHA；
- test command + result + environment；
- CI check URL / exact head SHA；
- known limitations / rollback behavior。

“合同已写”“代码已存在”“单元测试通过”“PR checks 全绿”均不能单独证明完整注册闭环。PR 全绿是必要条件，不是业务验收的充分条件。

## 9. 与现有合同和 PR 的优先关系

1. 本补充只澄清 AUTH-PLATFORM-ANTI-ABUSE-001 的执行与验收，不得默默改写其他已批准合同。
2. `AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md` 中 direct-to-W02 的解释按本文件 §1.2 统一为 W02 terminal authority；若原合同尚未合并/批准，必须在同一合同修订中同步该术语，避免两份文件各自独立演化。
3. `AUTH-ACCOUNT-CENTER-OWNERSHIP-CONTRACT.md` 继续约束 Better Auth/W02 唯一身份权威与 W01 content-only/投影边界。
4. PR #2649 的路由契约更新是 reviewed-branch evidence，不是生产运行证据；PR #2649 未完成的 consent、Outbox、anti-abuse、E2E 项目仍然是开放门槛。
5. 本文件与总合同冲突时，优先采用更严格的身份权威、隐私、安全和生产授权边界；任何架构冲突必须先修订合同，不得由实现者自行选择较宽松解释。

## 10. 明确禁止

- 不得声称注册系统或全平台风控已经完成，除非对应阶段的全部门槛 VERIFIED。
- 不得将 W01 透明 ingress 误称为 W01 注册权威；也不得借“薄代理”之名在 W01 保留注册业务逻辑。
- 不得把 mock 调用顺序、文档状态、PR check success 或 outbox row 存在等同于真实端到端成功。
- 不得把 client fingerprint 当作设备身份或唯一封禁依据。
- 不得把实验基准指标、上游 benchmark 或模拟样本写成 LuckRead 真实效果。
- 不得以本合同为由执行生产资源变更、部署、迁移、流量切换或合并。

