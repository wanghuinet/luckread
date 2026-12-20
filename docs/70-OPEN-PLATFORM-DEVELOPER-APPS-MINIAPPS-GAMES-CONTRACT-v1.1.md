# LuckRead 小程序开放平台实施契约 v1.1（产品方向修订版）

> **合同状态：REVISED / REVIEW REQUIRED；不是已交付功能清单，也不是生产发布授权。**
>
> 修订对象：原 `docs/70-OPEN-PLATFORM-DEVELOPER-APPS-MINIAPPS-GAMES-CONTRACT-v1.1.md`
> 基线：`main@db66cfa2f180ca335044a5526c9790fa220c2d7b`（2026-12-20）
> 修订原则：保留原 v1.1 的 OAuth、OpenAPI、CASL、开发者应用管理等底层设计；将产品主线纠正为 **LuckRead 自有小程序平台与开发者流量生态**。
>
> 本合同取代原 v1.1 的产品定义和交付顺序。原 v1.1 中“微信小程序/第三方应用作为调用 LuckRead 内容 API 的主要产品目标”不再适用。微信小程序不属于 LuckRead 的目标宿主接入对象；Taro/微信适配器只可作为开发者构建工具的可选导出目标，不能定义平台定位。

## 0. 一句话产品定义与成功闭环

LuckRead 建设一个由平台提供开发、运行、审核、发布、分发、分享、商业推广和效果归因能力的 **Mini App Platform**。开发者在 LuckRead 创建自己的小程序，发布到 LuckRead 小程序市场，通过 LuckRead 站内发现与用户分享获取流量；开发者也可以授权 LuckRead 帮助其在 TikTok 等外部社交/广告平台推广小程序，并在 LuckRead 查看来源、成本和转化效果。

唯一核心闭环：

**开发者入驻 → 创建小程序 → 开发/预览/测试 → 提交审核 → 发布版本 → LuckRead 市场分发/站内分享 →（可选）外部广告推广 → 深链回流 → 打开/注册/活跃/转化 → 归因分析与优化。**

平台的核心客户是小程序开发者；核心用户体验是 LuckRead 用户在 LuckRead 内发现并使用小程序。外部广告推广是可选增长服务，不是首发必须启用的生产功能。

### 0.1 明确纠正的产品方向

- **不是**让微信小程序接入 LuckRead 内容和用户 API。
- **不是**仅向第三方网站/APP提供 OAuth 登录和内容 API 的 API-only 平台。
- **不是**让开发者把任意服务器代码上传后在 LuckRead Worker 特权环境执行。
- **是**LuckRead 自己拥有小程序发现入口、运行容器/受控运行时、开发者门户、审核发布、站内分发和分享体系。
- **是**为开发者提供外部推广工作流：授权广告账户、创建推广活动、审核素材、设置预算、投放、深链回流、归因与报表。
- OAuth、OpenAPI、CASL、Webhook 是支撑小程序平台的底层能力，不是平台最终产品。

## 1. 产品边界、术语与角色

### 1.1 术语

| 术语 | 本合同定义 |
|---|---|
| Mini App / 小程序 | 开发者创建并发布到 LuckRead 平台、由 LuckRead 客户端受控运行环境打开的独立应用。 |
| Mini App Package | 经构建、签名、扫描、审核并绑定不可变 digest 的发布制品；不是可直接执行的 Worker 代码。 |
| Mini App Runtime | LuckRead 客户端内的受控容器/渲染与能力桥接层，负责加载、隔离、权限提示、生命周期和版本切换。 |
| Developer | 个人或组织开发者，使用 LuckRead 开发者门户管理应用、成员、版本、推广和数据。 |
| App Listing | 小程序市场中的名称、图标、截图、介绍、分类、隐私说明、版本和审核状态等公开资料。 |
| Distribution | LuckRead 内部搜索、分类、榜单、推荐位、活动、分享链路等站内流量分发。 |
| Campaign | 开发者为推广小程序创建的站内推广或外部广告活动。 |
| Attribution | 将曝光、点击、打开、注册、关键事件和成本按合规规则关联到来源/活动的过程。 |
| External Ad Provider | TikTok 等第三方广告平台；其账户、审核、投放权限和结算仍受该平台规则约束。 |

### 1.2 平台角色

- **开发者/组织管理员**：创建应用、管理团队、提交版本、授权推广账户、设定预算和查看报表。
- **小程序终端用户**：在 LuckRead 发现、打开、使用、分享、举报小程序，并控制隐私授权。
- **LuckRead 审核员/治理人员**：审核开发者、应用、版本、权限、素材和广告活动；处置违规内容。
- **LuckRead 平台运营人员**：配置分类、推荐位、活动、流量规则和平台级安全策略；不得绕过审计。
- **广告账户授权人**：证明其有权代表广告账户授权；必须与开发者组织和活动建立可审计关联。

## 2. 冻结架构与权威边界

### 2.1 不变的基础设施约束

- 保持仓库定义的 12 Workers 和 5 个数据库域；每轮实施必须重新核对 main 的真实配置，不把数量当成脱离代码的永久假设。
- 新增 **0 Worker、0 数据库、0 Queue、0 Service Binding**。
- 只复用现有 Worker、Service Binding、Queue/Workflow、数据库域和平台服务；没有真实可用的现有调用路径时必须标记 BLOCKED，不得通过隐藏 hostname fetch、公开路由 loopback 或新增绑定绕过。
- 不修改 Payload Core；通过已支持扩展点集成。
- 客户端和第三方小程序不得直连 Neon/D1、R2、Queue、Durable Object、Hyperdrive、内部 Worker 或存储桶。
- APP/H5/PC 的平台公共 API 仍经 W01；各领域写入必须终止于其唯一权威 Worker。
- 不在 Worker 特权环境中执行开发者任意 JS、WASM、Node 服务端包或未经审核的插件。
- 不得把外部广告账户 token、广告平台 secret 或小程序私钥放入客户端包、URL、日志或分析事件。

### 2.2 Worker 责任矩阵

| Worker | 本合同职责 | 明确禁止 |
|---|---|---|
| W01 | 小程序市场与开发者门户公共入口、公开 API、版本化 DTO、OpenAPI、统一网关、请求校验、缓存/限流边界、向权威 Worker 代理。 | OAuth 签发、身份权威、应用/发布状态权威、广告账户凭证权威、直接跨域写 DB。 |
| W02 | 开发者身份、API_CLIENT/OAuth client、团队授权所需身份凭据、开发者应用安全主体、授权 consent、令牌与凭证生命周期。 | 小程序内容、市场推荐决策、审核结论、广告投放执行。 |
| W03 | 小程序页面内容/内容实体的领域权威（仅限现有内容模型适配可覆盖的部分）、用户内容访问和内容权限。 | OAuth、DeveloperApp、发布审批权威、广告账本。 |
| W05 | 小程序分享、关注、互动、评论、消息通知等现有社交领域能力；传播事件按最小必要原则输出。 | 开发者身份、广告账户授权、流量归因最终账本。 |
| W06 | 开发者/应用/版本/素材/广告活动审核，违规举报、风控决策、封禁/申诉和治理审计事件构造。 | DeveloperApp/OAuth 凭证主数据、内容/社交领域数据主写入、重复审计库。 |
| W08 | 复用现有 CASL 与 Organization/OrgMembership，判定开发者团队和应用资源级权限。 | 新建第二套 RBAC/ABAC 或替代 CASL。 |
| W10 | 复用现有 Workflow、事件封装、幂等、重试与调度能力，执行已经有合法运行通道的发布后任务、统计汇总或投放任务编排。 | 自行成为广告/内容业务权威，假设未配置的通用 dispatcher 或新 Queue。 |
| W11 | 站内曝光/点击/打开/使用和外部 campaign 归因的派生分析、聚合、报表。 | 权威身份、发布状态、广告支出/结算账本、访问授权决策。 |
| W12 | 外部广告/第三方平台 provider adapter 的逻辑归属候选；只有在现有可用调用路径被证明后才可承载运行代码。 | 新增 Worker/绑定/Queue/数据库；无授权的广告投放；保存不受控凭证；绕过 provider API 审核。 |
| W09 | 按现有权威边界承接审计事件等平台持久化（若已有合同定义）。 | 创建第二套审计源或未经授权扩大 D1-03 写入。 |
| W07 | 仅在未来涉及订阅、付费 API、开发者商业交易时复用既有 commerce authority。 | 为小程序平台新建钱包、订单或支付账本。 |

W04、W09、W12 等其他 Worker 的当前具体职责与绑定，必须以当前 main Worker Master、配置和 owner registry 为准；本表不构成创建或扩大其物理资源的授权。

### 2.3 数据域所有权（沿用既有五域）

| Domain | 既有权威边界 | 本合同约束 |
|---|---|---|
| D1-01 `luckread` | W01/W02/W07/W08 | 开发者身份、OAuth client 和应用安全身份优先由 W02 持有；应用元数据若不属于身份安全域，必须先做实体 owner/registry 决策，禁止默认塞进 W02。 |
| D1-02 `luckreadpro` | W03/W05 | 现有内容和社交权威；小程序页面内容或社交行为只复用已有实体/服务，不重复建内容或社交库。 |
| D1-03 `luckread_governance` | W06/W09/W10/W11 | 审核/治理决策、审计、执行元数据和分析各自按既有 owner 写入；不把它当通用 app registry。 |
| D1-04 `luckread_finance` | W07 | 任何未来费用、结算、退款和财务事实必须由 W07 管理；广告预算执行记录不是开发者自行维护的“钱包”。 |
| D1-05 `allluck` | W11 | 仅派生分析。当前 schema/运行是否就绪必须重新核对；不可用时不得宣称实时归因报表已交付。 |

**强制要求：**每个新增实体必须在实施前引用 Entity Registry、Persistence Registry 和 Worker Master 中的唯一 owner；若 registry 未定义 owner，先在实现 PR 中补足最小必要的 ownership evidence，不得在多个 Worker 重复持久化同一事实。跨域引用使用 opaque ID，不创建跨域外键。

## 3. 产品功能总图与交付闭环

| 产品模块 | 开发者/用户可见能力 | 权威/主要模块 | 首发优先级 |
|---|---|---|---|
| 开发者中心 | 入驻、开发者资料、组织/成员、应用列表、密钥/环境管理 | W01/W02/W08 | P0 |
| 小程序创建 | 新建应用、模板/示例、应用 ID、基本信息、权限声明 | W01/W02/W06 | P0 |
| 开发工具链 | CLI/SDK、项目模板、构建、预览、测试、上传制品 | 客户端工具链 + W01；制品存储复用现有存储路径 | P0 |
| 运行容器 | LuckRead 内打开小程序、生命周期、路由、能力授权、版本兼容 | LuckRead APP/H5 客户端 + W01 | P0 |
| 版本发布 | 草稿、测试版、提交审核、审核意见、发布、灰度、回滚 | W02 app identity + W06 review + W01 gateway | P0 |
| 小程序市场 | 首页入口、分类、搜索、详情页、榜单、精选/活动 | W01 + 现有内容/搜索/分析能力 | P0 |
| 站内分享 | 分享卡片、深链、邀请、归因参数、打开回流 | W05 + W01 + W11 | P0 |
| 流量统计 | 曝光、点击、打开、启动成功、活跃、留存、关键事件 | W11 | P0 基础统计 |
| 站内推广 | 运营精选位/活动位，开发者申请和查看表现 | W06 审核 + W11 统计 | P1 |
| 外部广告推广 | TikTok 等 provider 授权、素材、活动、预算、投放、暂停、报表 | W06/W10/W12/W11；费用域依情况 W07 | P1，受 provider/transport gate |
| 开发者商业化 | 订阅、付费功能、交易分成等 | W07 | 后续独立合同 |
| 高级推荐/自动优化 | 个性化推荐、自动预算优化、预测和竞价优化 | W11/运营 | 延后，不是 1.0 blocker |

首发目标不是建设高级推荐算法，而是完成一个开发者能够真实创建、提交、发布、被用户发现、分享并看到基本流量数据的小程序平台。

## 4. 开发者生命周期与小程序状态机

### 4.1 开发者生命周期

`INVITED/REGISTERED → PROFILE_PENDING → VERIFIED → ACTIVE → RESTRICTED/SUSPENDED → CLOSED`

- 开发者身份与登录由 W02 管理；组织成员和资源权限由 W08/CASL 判定。
- 开发者实名/KYB 或商业主体验证按地区、风险和功能要求分层启用，不得无差别收集过量身份资料。
- 账号停用必须撤销相关应用凭证/推广授权或使其不可用；所有处置可审计并有申诉路径。
- 允许个人开发者先使用沙箱；生产发布/外部广告能力可要求更高验证等级。

### 4.2 小程序状态机

`DRAFT → DEVELOPMENT → TESTING → SUBMITTED → IN_REVIEW → APPROVED → PUBLISHED`

附加状态：`REJECTED`、`SUSPENDED`、`REVOKED`、`ARCHIVED`。

- 状态迁移必须有明确 actor、reason、policy version、时间、目标版本和审计事件。
- 只有审核通过的不可变 release digest 可以进入生产分发。
- 已发布版本更新必须重新走风险分级审核；权限扩张、敏感 API、支付/广告能力变化必须重新审核。
- 回滚只能回到仍符合当前安全策略的已审核版本。
- Suspended/Revoked 应在客户端打开时即时或有界时间内阻断，不能仅从市场列表隐藏。
- 开发者不能通过改写版本号、覆盖同一 artifact 或复用审核 ID 绕过审核。

### 4.3 发布制品

每个 release 至少包含：app ID、版本、平台/Runtime ABI、manifest、权限声明、路由声明、资源清单、构建来源、artifact digest、签名信息、SBOM/依赖清单、扫描结果、审核记录、发布日期与回滚目标。

制品必须不可变；上传完成后计算 digest；审核与发布绑定 digest，而不是绑定可变 URL。制品下载使用短时、授权的签名 URL；禁止公开 bucket listing 和永久公开写入 URL。

## 5. 小程序开发工具与运行安全

### 5.1 最小开发者工具链

- 官方 CLI：创建项目、模板初始化、依赖/SDK 版本检查、本地开发、构建、测试、上传。
- 统一 SDK：鉴权、路由/深链、平台 API、事件埋点、分享、错误处理、能力授权。
- 本地预览：开发者账号与测试设备绑定；测试数据与生产用户隔离。
- 构建校验：manifest/schema、权限声明、资源体积、依赖许可、危险 API、敏感数据泄漏、密钥扫描。
- 发布上传：分片/续传（若现有存储支持）、digest 校验、幂等上传、构建 provenance。
- 文档/示例：从正式 API/SDK 生成，避免手工维护漂移。

### 5.2 Runtime 安全边界

LuckRead 小程序 Runtime 必须是受控客户端运行环境，不是 Worker 上的任意代码执行器。

- 每个小程序有独立 app identity、release digest、权限清单和隔离的本地存储命名空间。
- 小程序只能调用公开、版本化、已授权的 LuckRead 平台 API；不得获得 Worker binding、数据库连接、内部 hostname 或平台 secret。
- Runtime 能力通过 capability bridge 暴露，按最小权限申请：用户资料、媒体选择/上传、分享、通知等；敏感能力在调用时提供清晰用途和用户授权。
- 不允许跨 app 读取存储、Cookie、token、文件或 WebView 上下文；防止任意导航、开放重定向、脚本注入、供应链污染和跨应用消息伪造。
- CSP、origin isolation、导航 allowlist、下载/上传限制、资源大小/CPU/内存/网络预算、超时和崩溃隔离必须有自动化测试。
- 运行时 API/ABI 版本化；旧版本弃用必须有公告、迁移窗口和兼容矩阵。
- 服务端仍对每次请求执行 token、scope、CASL、资源 owner、账号状态、内容权限和治理状态检查；客户端隐藏按钮不是安全控制。
- 不在首发承诺原生任意插件、Node.js 服务端、WASM 特权模块或跨应用后台常驻任务。

### 5.3 平台宿主与导出目标

LuckRead 自身 APP/H5 是首要宿主。开发者可按实际支持情况构建 Web/H5 预览或受限导出包。Taro 等项目只作为开发工具/可选跨端适配器，不能让产品退化成“微信小程序调用 LuckRead API”。任何外部平台导出都必须服从其自己的审核、隐私、SDK、支付与分发政策。

## 6. 开发者门户、市场和站内分发

### 6.1 开发者门户

最少提供：开发者入驻、团队成员与角色、应用创建、应用设置、环境管理、权限声明、构建版本、测试预览、提交审核、审核意见、发布记录、凭证管理、站内分享配置、推广活动、用量/流量报表、申诉与安全通知。

门户操作使用现有 W01 入口；身份和 app client 由 W02；团队权限由 W08/CASL；审核由 W06。不能仅提供静态页面或假数据冒充完成。

### 6.2 小程序市场

P0 页面：市场首页、分类列表、搜索结果、应用详情、开发者主页、榜单/精选、最近使用/收藏（仅在现有用户/内容能力允许时）。

每个 Listing 显示必要的开发者主体、版本、权限说明、隐私政策、支持联系方式、更新时间、评分/举报入口（若首发启用评分必须防刷和治理）。

搜索与分类是基础发现能力；高级个性化推荐、机器学习排序、广告竞价推荐延后。首发可以使用明确、可解释的规则排序与运营精选，不得把付费推广伪装成自然推荐。

### 6.3 站内分发与公平性

- 站内流量入口包括市场、分类、搜索、榜单、活动、分享链接、开发者主页。
- 记录曝光必须定义可见阈值/去重窗口；点击、有效打开、启动成功等事件必须分别定义，不能混为一个“流量”数字。
- 自然分发与付费推广位必须清晰标识；开发者不得购买伪造的自然排名。
- 排序规则需具备基本反作弊、质量门槛、违规降权、重复刷量检测和人工复核；高级推荐算法明确延后。
- 开发者不得通过自刷、设备农场、奖励诱导、机器人或互刷网络制造虚假曝光/点击/安装。
- 流量分配、精选位和活动参与应有可审计的运营记录与申诉机制。

### 6.4 分享与深链

- 每个小程序有稳定、不可猜测的 app ID 和可分享的 canonical deep link。
- 分享卡片包含应用名称、图标、简短说明、来源/活动归因标识；敏感个人信息不得放进 URL。
- 深链需验证签名/有效期/目标 app/release 状态，拒绝任意 URL 跳转和开放重定向。
- 用户打开分享链接时：若已安装/可用则在 LuckRead Runtime 打开；否则进入安全的应用详情/安装引导；不支持的客户端展示受控 fallback。
- 分享归因必须去重、防伪造，并尊重用户隐私选择；不能把分享者身份泄漏给第三方广告平台。
- 分享功能可复用 W05 现有社交/通知能力，不新建社交图谱。

## 7. 站外推广与 TikTok 等广告平台

### 7.1 产品目标

开发者可以选择“推广我的 LuckRead 小程序”，授权自己有权管理的外部广告账户，由 LuckRead 提供活动创建、素材管理、落地页/深链、投放状态、预算控制、转化追踪和效果报表。

LuckRead 不得假设拥有 TikTok 或其他平台的广告 API 权限。每个 provider 必须通过其官方开发者审核、账户授权、广告政策、素材审查和权限审批。首发先支持经批准的 provider；其他平台采用 provider-neutral adapter 接口，不得用虚构接口冒充已接入。

### 7.2 外部广告授权

- 由广告账户合法管理员发起 OAuth/官方授权；验证授权主体、广告账户、开发者组织、地域和可用权限。
- 使用官方最小权限 scope；token 仅存于受保护服务端存储，密钥加密/轮换/撤销，客户端永不接触。
- 授权撤销、过期、账户封禁、权限变化必须阻止新投放并触发告警。
- 广告账户与 LuckRead 开发者组织绑定，跨组织不得读取、编辑或投放。
- 不得收集广告账户密码，不得要求用户提供 Cookie，不得通过浏览器自动化或非官方接口绕过平台授权。
- 每个 provider 的接入状态必须单独标记：`NOT_STARTED`、`SANDBOX_ONLY`、`APPROVED`、`PRODUCTION_ENABLED`、`SUSPENDED`。

### 7.3 Campaign 生命周期

`DRAFT → VALIDATING → SUBMITTED → PROVIDER_REVIEW → SCHEDULED → RUNNING → PAUSED/COMPLETED`

附加状态：`REJECTED`、`FAILED`、`CANCELLED`、`BUDGET_LOCKED`。

Campaign 至少包含：developer org、app ID、release digest、provider/account、objective、地域/受众设置、素材版本、落地页/deep link、预算币种与上限、日预算、开始/结束时间、审批人、provider campaign ID、状态和审计记录。

### 7.4 预算与投放授权（强制财务护栏）

- 创建活动不等于允许扣费；每次首次投放、预算提高、地域/受众扩张和自动续投都必须有清晰、可审计的开发者授权。
- 默认禁止自动增加预算；默认禁止自动续投；超出授权上限必须 fail closed。
- 展示币种、每日/总预算、平台预估费用、税费/币种限制和暂停方式；不得承诺广告平台最终扣费与预估完全一致。
- 支持紧急暂停、撤销 provider token、超预算保护和投放失败告警；预算状态与 provider 回执定期对账。
- 不得在没有独立批准时使用 LuckRead 自有资金垫付、代充值、代收款、分账或提供广告信用额度。
- 广告支出、充值、退款、税务、开发者余额和结算属于财务事实；一旦需要持久化为财务账目，必须通过 W07 既有权威和单独合同，不能写入 W11 分析库。
- 本合同不授权真实广告投放、广告账户生产授权、广告费用、充值或任何真实资金操作。

### 7.5 素材与落地页治理

- 每个素材绑定 app/release/campaign，记录来源、版权/授权、声明、地域限制、审核结果和版本 digest。
- 检查恶意跳转、误导性承诺、违规商品、未成年人定向、隐私泄露、侵权和平台政策违规。
- 外部广告落地页使用 LuckRead 控制的安全 deep link；拒绝任意 URL 和动态跳转参数注入。
- 应用被暂停/撤销、落地页失效或素材被判违规时，关联 campaign 必须按策略自动暂停或进入人工复核。
- 外部 provider 的广告审核与 LuckRead 内部审核是两道不同的 gate，任何一道拒绝都不能绕过。

### 7.6 Provider adapter 与当前阻塞

W12 当前在已审查 main 中只有 README，没有可运行实现/测试/部署配置；W01/W10 的现有绑定也未证明存在可用的通用外部调用通道。因此：

1. 可以先实现 provider-neutral types、契约、mock sandbox tests、素材/活动状态模型和 W10 可复用编排适配（仅在现有调用路径内）。
2. 不得声称 TikTok Ads 已接通、已通过审核或可以真实投放。
3. 不得通过新增 W12 Worker、Queue、Service Binding 或 DB 解决；如果现有拓扑无法提供安全调用路径，必须提交最小范围架构变更请求，等待单独授权。
4. 在 provider approval、transport、secret storage、budget authorization、callback verification、reconciliation 全部 VERIFIED 前，真实投放开关保持关闭。

## 8. 流量事件、归因与分析

### 8.1 事件定义

至少区分以下事件（名称可映射到现有 event envelope，不要求创建重复事件系统）：

- `miniapp.listing.impression`：应用卡片达到可见阈值。
- `miniapp.listing.click`：用户点击应用详情/打开入口。
- `miniapp.open`：Runtime 接受打开请求。
- `miniapp.launch.success` / `miniapp.launch.failure`：运行时启动结果。
- `miniapp.session.start` / `miniapp.session.end`：有效使用会话。
- `miniapp.share.created` / `miniapp.share.opened`：分享创建与分享链路打开。
- `miniapp.key_event`：开发者声明且经审核允许的业务事件。
- `campaign.impression` / `campaign.click` / `campaign.provider.conversion`：外部平台活动事件。
- `attribution.touchpoint` / `attribution.conversion`：归因处理结果。

### 8.2 归因规则

- 每个事件具有 event ID、schema version、occurred_at、received_at、app ID、release digest、source/channel/campaign ID（适用时）、匿名或假名化 session reference、consent state 和 correlation ID。
- 去重使用稳定 event ID 和有界去重窗口；重复 webhook/callback 不得重复计数。
- 明确区分 last-click、first-touch、平台回传和 view-through 等模型；首发先提供透明、可解释的基础模型，不把不同模型的结果相加成“总用户”。
- 时区、币种、事件迟到、跨设备和平台回传缺失必须在报表说明；不得伪造精确个人级跨平台追踪。
- 外部 provider 的聚合数据与 LuckRead 内部用户事件可能无法一一匹配，必须显示差异和归因置信度。
- 广告平台回传、SDK 事件和 server-side event 都必须验签/鉴权、限流、校验 schema、防重放和去重。

### 8.3 隐私与数据最小化

- 不出售用户个人数据，不把用户私密内容、私信、敏感画像或不必要的设备指纹发送给广告平台。
- 按适用法律和地区政策取得所需同意；提供拒绝个性化追踪/撤回同意的机制。
- 优先使用聚合统计和短期假名化标识；明示保留期、用途、删除和访问控制。
- IP、设备标识、广告 click ID 等不得无限期保存或作为跨服务通用身份。
- 用户撤回同意、删除请求和平台政策变更必须影响后续采集与归因处理；依法必须保留的审计事实与可删除的分析标识分离。
- W11/D1-05 是派生分析域；它不是权限决策或财务账本。如果当前 D1-05 未完成 schema/runtime admission，报表只能明确标记未就绪，不得用 mock 数据冒充。

### 8.4 开发者报表

P0 基础指标：曝光、点击、详情页打开、Runtime 启动成功/失败、活跃会话、分享创建/打开、来源渠道、版本维度、时间维度。

P1 推广指标：provider spend、impressions、clicks、provider conversions、LuckRead opens、注册/关键事件、CPA/ROAS（仅在数据与费用来源足够可靠时显示）。

每个指标必须定义公式、去重规则、时区、延迟、数据来源和已知盲区。广告支出只从 provider 回执/财务权威读取，不能由客户端自行上报。

## 9. OAuth、API 与权限（作为底层支撑）

### 9.1 OAuth

- W02 是唯一身份与 OAuth authority；优先评估 Better Auth 官方 OAuth Provider 与当前 pinned 版本兼容性。
- 用户委托使用 Authorization Code + PKCE S256；服务端到服务端 client credentials 仅供审核通过的 confidential clients 和严格限制 scope。
- 精确 redirect URI、audience binding、refresh rotation、revocation、introspection、consent 和 secret rotation 必须通过真实集成测试。
- 禁止 implicit/password grant；禁止匿名 dynamic client registration；公开客户端不得持有 client secret。
- 广告 provider token 与 LuckRead OAuth token 分域、分用途、分密钥管理，不能混用。

### 9.2 Scope 与 CASL

Scope 是 API 粗粒度门槛；W08 CASL 和领域 Worker 的资源/业务状态检查仍必须执行。建议 scope 按真实能力拆分：

- `developer.apps.read`、`developer.apps.write`
- `miniapp.build.upload`、`miniapp.release.submit`、`miniapp.release.publish`
- `miniapp.listing.read`、`miniapp.analytics.read`
- `miniapp.share.create`
- `miniapp.campaign.read`、`miniapp.campaign.write`
- `miniapp.ads.account.connect`、`miniapp.ads.spend.authorize`
- 业务域 scope（如 `content.read`、`social.write`）仅在确实有对应公开 API 且经过审核时开放。

禁止通配 admin/root/all scope。广告 spend authorize 必须有单独、可审计的用户确认，不能仅由常驻 OAuth scope 自动授权。

### 9.3 Public API 分组

公共 API 全部经 W01，具体 operationId、DTO、错误码和 owner 必须进入 canonical OpenAPI；以下是功能分组而非宣称当前已存在的 endpoint：

- `/developer/*`：开发者、团队、应用、环境、凭证。
- `/miniapps/*`：应用详情、市场 listing、搜索、分类、版本和发布状态。
- `/miniapps/{appId}/builds/*`：构建上传、校验、测试和版本提交。
- `/miniapps/{appId}/releases/*`：提交审核、审核状态、发布、灰度和回滚请求。
- `/miniapps/{appId}/sharing/*`：分享配置、deep link 和分享统计。
- `/miniapps/{appId}/analytics/*`：基础流量和留存报表。
- `/miniapps/{appId}/campaigns/*`：推广活动草稿、审核、暂停和报表。
- `/developer/ad-accounts/*`：provider 授权、状态、撤销；真实 provider 接入前保持不可用。
- `/openapi.json`、`/developer/docs`：公开 API 契约和文档。

禁止把内部 Worker endpoint、存储 URL、广告 secret、原始用户数据或 provider 凭证返回给客户端。

## 10. 数据模型与持久化准入

以下为逻辑模型需求，不代表表已存在，也不授权立即迁移。每个实体必须先经 Entity/Persistence Registry owner 审查。

| 逻辑实体 | 核心字段/约束 | Owner 规则 |
|---|---|---|
| Developer | developer_id、W02 user ref、verification/status | W02 身份；不得复制用户主表 |
| DeveloperOrganization | 复用既有 Organization/OrgMembership | W08/W02 现有 owner；不得建第二套团队表 |
| MiniApp | app_id、owner/org ref、name、type、status、manifest version、created/updated | 先确定唯一 canonical owner；W02 仅持有安全 client identity，不默认承担所有 app metadata |
| MiniAppEnvironment | app_id、environment、client_id、redirect/origin allowlist、status | W02 OAuth/client authority |
| MiniAppRelease | release_id、app_id、version、artifact digest、runtime ABI、manifest digest、review state、published_at | 需在 registry 明确 owner；审核决策归 W06 |
| MiniAppArtifact | immutable digest、object reference、size、SBOM、signature、scan evidence | 复用现有存储 owner/上传路径，不新增存储服务 |
| MiniAppListing | title、icon、description、category、privacy/support URLs、listing state | 先复用现有内容/实体模型；若不适配才提出最小新实体及 owner 决策 |
| ReviewCase | subject type/id、release digest、reviewer、decision、reason、policy version、timestamps | W06 治理权威 |
| DistributionPlacement | surface、slot、eligibility、rank/weight、sponsor flag、start/end、operator | 复用现有治理/分发实体；不得将推荐结果写成内容权威 |
| ShareLink | app/release ref、opaque token、expiry、source/campaign、creator ref (最小化) | 复用 W05 分享/链接能力；不能存明文用户隐私 |
| Campaign | app/release、provider/account ref、objective、budget cap/currency、status、authorization evidence | provider 状态/执行按 adapter；预算/费用财务事实不得归 W11 |
| AdAccountGrant | provider、external account ref、scope、token ref/key version、expires/revoked | 凭证安全 owner 必须明确；只存密文/secret reference，不在 W12/日志明文 |
| AttributionEvent/Aggregate | event ID、schema version、app/release、source、campaign、pseudonymous session、consent、dedupe key | W11 派生分析；不可作为权限或财务事实 |
| AuditEvent | actor、action、subject、reason、policy version、correlation、occurred_at | 按现有 W06→W09 审计持久化 owner |

### 10.1 Schema gate

- 不得直接把上述表名当作迁移指令。
- 必须先搜索当前实体、表、registry、迁移和现有服务，证明没有成熟可复用实体。
- 对 D1-01/D1-02/D1-03/D1-04/D1-05 分别证明 owner、读写路径、FK 边界和迁移 manifest。
- 本地 PostgreSQL 18 rehearsal、owner verifier、migration ledger 和 rollback evidence 全部通过后才可请求生产迁移审批。
- 不得因 D1-05 当前未就绪就把分析权威迁入其他域；可暂缓报表功能。

## 11. 安全、审核与反滥用

### 11.1 小程序供应链

构建制品必须有 digest、来源、依赖清单、许可证、扫描结果和发布签名；依赖漏洞/恶意包/密钥泄漏/危险 API 必须阻断或进入人工复核。版本不可变；撤销版本必须能在运行时阻止加载。

### 11.2 API 与应用隔离

对 app ID、developer org、release、artifact、campaign、ad account 每个对象做服务端 owner/tenant 校验。防止 IDOR、越权、跨组织访问、token audience 混淆、scope 扩张、重放、SSRF、DNS rebinding、开放重定向、缓存泄漏、上传滥用和 webhook 伪造。

### 11.3 风险治理

- 新开发者、异常发布频率、恶意分享、自刷流量、批量注册、异常广告点击和素材违规应有独立风险信号。
- 单个 IP、设备信号或自动化评分不得单独导致永久封禁；高影响处置需审计、理由和申诉。
- 对用户和开发者暴露稳定错误码，不泄漏风控规则和内部风险分数。
- 举报、下架、广告暂停、凭证撤销和申诉流程必须可追踪。
- 未成年人保护、地区限制、敏感类别和广告定向限制按适用地区和 provider policy 执行。

## 12. 成熟项目复用策略

复用优先，但必须按组件边界审查许可证、版本、运行环境、维护状态和真实集成成本。

| 项目/技术 | 复用定位 | 边界 |
|---|---|---|
| Better Auth + OAuth Provider | W02 身份与 OAuth 底座 | 验证与 pinned 版本、schema、Cloudflare runtime 兼容后再引入；不部署第二套身份服务。 |
| CASL | W08 现有授权引擎 | 复用既有 7.1.1 与 policy model；不加 OpenFGA。 |
| Hey API | canonical OpenAPI 生成 TS SDK/DTO | 只从已实现且已审查 API 生成；不生成虚假 API。 |
| Scalar | 开发者 API 文档 | 直接消费 canonical OpenAPI；不建立第二文档后端。 |
| Taro | 可选开发工具/跨端客户端适配 | LuckRead 自有 Runtime 仍是主宿主；Taro 不是平台 Runtime 或安全边界。 |
| Svix Webhooks | 借鉴签名、重试、幂等、delivery 语义/可兼容客户端库 | 不部署 standalone Svix server；先证明 W10/W12 现有运行路径。 |
| Playgama Bridge | 可选 HTML5 游戏平台适配 | LGPL-3.0-or-later；独立法律审查和隔离，不作为首发核心。 |
| 现有 Payload/Next、Worker/Workflow、R2 上传路径 | 复用仓库现有扩展点和资源路径 | 不修改 Payload Core，不假设所有 Worker 已有相同存储权限。 |

禁止重复建设第二 API gateway、OAuth server、RBAC、社交后端、游戏后端、Webhook 独立服务、广告交易账本。任何额外成熟项目必须先给出 canonical repo、固定 commit、许可证、复用文件/模块、适配量和测试证据；“推荐了项目”不等于已集成。

## 13. 1.0 / 1.1 分阶段验收

### P0 — LuckRead 小程序基础平台（1.0 必须具备）

1. 开发者注册/登录和组织权限复用 W02/W08。
2. 开发者门户能真实创建、编辑和管理 MiniApp。
3. 官方 SDK/CLI 最小可用：初始化、构建、manifest 校验、上传和本地预览。
4. 受控 Runtime 能在 LuckRead APP/H5 打开审核通过的小程序版本。
5. 版本制品不可变、digest 校验、审核、发布、下架和回滚闭环。
6. 小程序市场包含列表、分类、详情、搜索基础能力。
7. 分享 deep link 可回流到 LuckRead 小程序并完成来源识别。
8. 基础曝光、点击、打开、启动成功/失败统计可查询；真实分析不可用时明确 BLOCKED，不使用 mock 冒充。
9. 关键权限、隔离、上传、审核和分享安全测试通过。
10. 端到端测试覆盖开发者创建到用户打开的完整链路。

### P1 — 外部推广与增长

1. Provider adapter contract 和 sandbox 测试。
2. 广告账户官方授权与撤销。
3. 素材、campaign、预算、审批和紧急暂停。
4. TikTok 等 provider 的官方审核/生产权限。
5. 广告 click/deep link/callback 的签名校验、去重和归因。
6. 费用对账与财务权威边界。
7. 开发者推广报表、CPA/ROAS（数据足够时）。
8. 真实投放需单独获得用户/账户 owner 的明确预算授权；本合同不授权花费。

### 延后范围

- 高级机器学习推荐、自动竞价和预算优化。
- 广告自动创意生成和自动扩量。
- 小程序内复杂支付/开发者分账/钱包。
- 任意服务端代码托管、通用插件市场和跨应用后台常驻执行。
- 对微信小程序生态的反向接入或把微信作为 LuckRead 的小程序宿主。

## 14. 测试与验收证据

### 14.1 P0 必须通过

- Developer/Organization tenant isolation、CASL 权限矩阵、凭证轮换与撤销。
- MiniApp 状态机非法迁移、重复提交、并发版本、审核与发布 digest 绑定。
- Artifact 上传校验、恶意包/依赖/secret 检测、不可变存储和回滚。
- Runtime 跨应用隔离、能力授权、CSP、导航/网络限制、资源预算、崩溃隔离。
- 市场搜索/分类/详情 API 与 UI 契约测试。
- 分享 deep link 签名、过期、重放、篡改、fallback、跨应用跳转阻断。
- 曝光/点击/打开/启动事件定义、去重、迟到事件和隐私同意测试。
- 完整 E2E：开发者创建 → 构建上传 → 审核 → 发布 → 市场发现 → 用户打开 → 分享 → 报表。
- exact SHA CI 全绿，无 blocking review；不得跳过测试、降低阈值或以 mock-only 代替真实链路。

### 14.2 P1 必须通过

- Provider OAuth state/nonce/redirect/PKCE（按 provider 标准）、最小 scope、token 加密/轮换/撤销。
- 广告账户跨组织隔离、预算授权、上限 fail-closed、暂停和撤销。
- 素材审核、provider policy 拒绝、活动状态机和异常停止。
- Callback/webhook 签名、重放、幂等、乱序、重试和对账。
- SSRF、DNS rebinding、私网/metadata 地址、redirect、超时和 payload size 测试。
- provider sandbox 与正式 API 审核状态有证据；未获批准的 provider 标记 NOT_STARTED/SANDBOX_ONLY。
- 广告成本、归因模型、时区、币种、延迟和差异说明测试。

### 14.3 状态标签

只允许：`VERIFIED`、`PARTIAL`、`MISSING`、`BLOCKED`、`NOT VERIFIED`。

- 文档/接口草案/README 不代表实现。
- 测试清点不代表测试通过。
- mock provider 不代表 TikTok 已接通。
- API 返回 200 不代表真实 Runtime/分发/归因闭环已完成。
- schema 文件存在不代表 migration 已应用或生产已切换。
- 只有 exact candidate SHA 上的源代码、测试、CI、运行证据和 owner 审查共同支持时才可标 VERIFIED。

## 15. 实施顺序与不可跳过的依赖

1. **产品合同/实体 owner gate**：确定 MiniApp、Release、Artifact、Listing、Campaign、Attribution 的既有实体复用与唯一 owner；更新 canonical OpenAPI。
2. **开发者身份与门户**：W02/W08 身份、团队和应用管理；不重复注册系统。
3. **SDK/CLI 与制品链路**：模板、构建、manifest、扫描、digest、上传；复用现有存储和安全路径。
4. **Runtime 与能力模型**：先实现受控最小能力集和隔离，再开放 API；不执行任意开发者服务端代码。
5. **审核发布与市场**：W06 审核、版本发布、下架回滚、W01 市场 API/UI。
6. **站内分享和基础流量**：W05 分享、深链、W11 事件统计；D1-05 未就绪时不得伪造报表。
7. **外部广告推广**：先 provider-neutral sandbox，再核实 W12 transport/secret 路径和 provider official approval；预算、财务和真实投放另行授权。
8. **整体验收**：从开发者创建到用户打开、分享、统计的端到端证据；P1 另行通过 provider/预算 gate。

每一步必须建立在当前 main 的最新 SHA 上，检查现有 PR/分支/迁移/registry/CI，复用已 VERIFIED 代码；不得重复开发已经完成的注册、CASL、内容、社交或工作流底座。

## 16. 安全与生产权限

本合同只定义产品、架构、接口、代码实现和非生产测试的边界，不授权：

- 合并任何 PR（除非另行明确授权并满足 CI/Review 要求）；
- 生产 DDL、生产迁移执行、数据导入或切换；
- Worker 部署、DNS/Service Binding/Queue/secret/WAF/Cloudflare 生产配置变更；
- 开放生产 OAuth issuer、启用广告 provider 生产授权；
- 真实广告投放、广告账户扣费、充值、代付、预算增加或自动续投；
- 对真实用户进行未经批准的数据追踪、跨平台身份匹配或画像处理。

所有生产动作都必须单独经过明确授权、预算/风险确认和可回滚方案。禁止把本合同视为对外部广告费用的概括授权。

## 17. 当前基线状态（不得把目标写成已完成）

以下是对 `main@db66cfa2f180ca335044a5526c9790fa220c2d7b` 的已知静态审查结论；后续实施必须在最新 main 重新验证。

| 能力 | 基线状态 | 说明 |
|---|---|---|
| W01 公共 API/门户宿主 | PARTIAL | 已有 API/OpenAPI/Gateway 基础；不是小程序开发者门户或 Runtime 的完整实现。 |
| W02 身份/API_CLIENT | PARTIAL | Better Auth 已存在；OAuth Provider 尚需兼容性验证和集成。 |
| W03 内容权威 | VERIFIED FOR EXISTING DOMAIN；MINIAPP ADAPTER NOT VERIFIED | 可复用现有内容能力，不等于小程序内容/页面系统已完成。 |
| W05 社交权威 | VERIFIED FOR EXISTING DOMAIN；MINIAPP SHARE FLOW NOT VERIFIED | 可复用现有社交能力，不等于小程序分享归因已完成。 |
| W06 审核治理 | PARTIAL | 现有治理基础存在；小程序版本/素材/广告审核流程未证明完成。 |
| W08 CASL | VERIFIED FOR EXISTING FOUNDATION；MINIAPP POLICY NOT VERIFIED | 不重复建权限引擎；小程序动作矩阵待实现/验证。 |
| W10 Workflow | PARTIAL | 有现有工作流与重试基础；通用发布/广告调度路径未证明完成。 |
| W11 analytics | PARTIAL / NOT VERIFIED FOR MINIAPP ATTRIBUTION | 需要核验事件、D1-05 schema/runtime 与归因实现。 |
| W12 provider adapter runtime | MISSING / BLOCKED | 基线仅 README；没有已证明的通用 provider 执行通道。 |
| Developer Portal | MISSING | 不能由 OAuth/API 文档代替。 |
| MiniApp SDK/CLI/build | MISSING | 需实际工具、包、构建和测试。 |
| MiniApp Runtime | MISSING | 必须有 LuckRead 宿主运行/隔离实现。 |
| Review/release/market | MISSING / PARTIAL | 需逐项以真实代码重新审查，不以合同目标标 VERIFIED。 |
| Internal distribution/share attribution | NOT VERIFIED | 需要完整 E2E。 |
| External ads/TikTok production | BLOCKED / NOT AUTHORIZED | provider 审核、W12 通道、凭证和预算授权均未完成。 |
| Five DB domains | 按当前仓库审计状态重新核验 | 不能仅凭 2026-12-18 的只读快照宣称当前实时状态。 |

## 18. 合同变更记录

- v1.1 原始版：以第三方应用调用 LuckRead API 为主产品定义。
- v1.1 修订版（本文件）：将产品主线修正为 LuckRead 自有 Mini App Platform；第三方开发者在 LuckRead 创建、开发、发布、分发和分享小程序；站外广告推广与归因作为受授权、受审核的增长能力。
- 保留原版有价值的 W02 OAuth、W08 CASL、W01 OpenAPI、W03/W05 领域 API、W06 审核、W10 异步和成熟项目复用设计，但全部从属于 Mini App 生命周期与流量闭环。

**最终验收原则：**LuckRead 开放平台的完成标准不是“第三方能拿 token 调用 API”，而是开发者能在 LuckRead 创建并发布小程序，用户能在 LuckRead 发现、打开和分享，开发者能获得可信的站内流量数据；外部广告推广则在 provider、预算、隐私、运行通道全部合规通过后才启用。
