# LuckRead 开源代码来源、借鉴与复用总台账 v1.0

**状态：ACTIVE_INDEX / EVIDENCE_QUALIFIED / INCOMPLETE_AUDIT**  
**仓库：** wanghuinet/luckread  
**本次核对基线：** main @ 59e22a82d9013fe94fdfd653dc11823f918baba0  
**记录日期：** 2026-12-01

本文件是后续开发者查找上游来源的总入口。严格区分：
- COPIED_OR_ADAPTED：有代码/文件级复用证据。
- DEPENDENCY_USED：通过 package manager 使用上游包，不代表复制了源码。
- REFERENCE_ONLY：仅参考交互或设计，没有确认复制代码。
- EVALUATION_COPY_NOT_PRODUCTION：隔离评估副本，不计入生产复用。
- CANDIDATE_NOT_INTEGRATED：候选项目，尚未集成。

证据不足的字段必须标记 NEEDS_EVIDENCE，不得推测补齐。

## 1. 从哪里开始查

| 想查什么 | 首选记录 | 用途 |
|---|---|---|
| 所有上游代码来源总入口 | 本文件 | 总索引、状态和源文件映射 |
| APP 已用开源依赖、版本、许可证和 X-clone 候选 | [APP 开源复用登记表](../contracts/frontend/LUCKREAD-APP-OPEN-SOURCE-REUSE-REGISTRY.v1.md) | APP 依赖与 UI 复用准入 |
| W01 Payload 官方模板来源与 blob 比较 | [上游来源证据 JSON](../contracts/dependencies/upstream-source-provenance.v1.json) | 精确模板 commit、文件 hash 比较和审查限制 |
| W01 X/Twitter UI 组件复用地图 | [前端社交复用基线](../contracts/frontend/LUCKREAD-FRONTEND-SOCIAL-BASELINE.v1.2.md) | PR、来源组件、目标路径和 API 边界 |
| MIT 前端复用声明 | [W01 前端第三方声明](../workers/W01-payload/src/app/(frontend)/THIRD_PARTY_NOTICES.md) 与 [复用组件声明](../workers/W01-payload/src/app/(frontend)/components/reuse/THIRD_PARTY_NOTICES.md) | 原作者、许可证和改造范围 |
| APP 隔离评估导入 | [app/UPSTREAM.md](../app/UPSTREAM.md) | 无许可证 twitter-ui 评估副本 |
| 上游依赖防篡改策略 | [upstream dependency policy](../contracts/dependencies/upstream-dependency-policy.v1.json) | 保护 Payload、Better Auth、CASL 等上游包 |

## 2. 已有文件级证据的代码复用

### 2.1 ccrsxx/twitter-clone — W01 Web 前端展示层

- 状态：COPIED_OR_ADAPTED（已有第三方声明和目标文件证据；完整逐文件差异仍需补齐）
- 上游：https://github.com/ccrsxx/twitter-clone
- 许可证：MIT；原声明版权为 Copyright (c) 2022 ccrsxx。
- 上游 commit：NEEDS_EVIDENCE。必须从实际导入时 Git 历史/PR 补齐不可变 commit，不能用当前默认分支 HEAD 代替。
- 已记录上游源路径：
  - src/components/tweet/tweet.tsx
  - src/components/tweet/tweet-stats.tsx
  - src/components/tweet/tweet-with-parent.tsx
  - src/components/tweet/tweet-parent.tsx
  - src/components/user/user-details.tsx
  - src/components/layout/user-home-layout.tsx
  - src/components/user/user-home-avatar.tsx
  - src/components/user/user-nav.tsx
  - tailwind.config.js、postcss.config.js、src/styles/globals.scss、src/styles/fonts.scss
  - src/components/login/login-main.tsx、src/components/sidebar/sidebar.tsx
- LuckRead 目标路径：
  - workers/W01-payload/src/app/(frontend)/components/reuse/LuckReadSocialPostCard.tsx
  - workers/W01-payload/src/app/(frontend)/users/[userId]/TwitterCloneProfileHeader.tsx
  - workers/W01-payload/src/app/(frontend)/users/[userId]/TwitterCloneProfileNav.tsx
  - workers/W01-payload/src/app/(frontend)/publish/PublishComposer.tsx（社交复用基线指出为呈现参考；具体上游逐组件映射仍待核对）
- 详细证据：W01 两份 THIRD_PARTY_NOTICES.md；PR #1042、#1043、#1044、#1046–#1048、#1053–#1062 的来源/功能记录见社交复用基线。
- 复用内容：Tweet/Post 卡片、统计信息、用户资料/导航、父评论与回复线程呈现、部分布局和样式基础。
- 明确未复用：上游 Firebase Authentication、Firestore、Cloud Storage、上游后端写操作和数据权限逻辑。
- LuckRead 权威边界：身份由 W02 Better Auth；前端请求经 W01；内容由 W03；社交读写由 W05。
- 待补：精确上游 commit、逐文件 diff、每个 LuckRead 目标文件的源路径映射，以及历史导入 PR 的完整列表。

### 2.2 Payload 官方 Cloudflare D1 模板 — W01 项目骨架/起始模板

- 状态：COPIED_OR_ADAPTED（模板起始来源有精确 commit 和 Git blob 比较证据；当前代码已深度定制）
- 上游：https://github.com/payloadcms/payload
- 模板目录：templates/with-cloudflare-d1
- 上游 commit：9a2cdcb87aacae41b66ab558a056d974c8f38f4e
- 模板 tree：369bfb899fa6951c05b7469cf8da80a5e6acb145
- manifest 记录的 template src tree：6a3650d40b78110169641681f02e79f2dff667b2
- 已有比较结果（来自 upstream-source-provenance.v1.json）：比较 W01 550 个 tracked blobs 与上游模板 45 个 blobs；7 个同路径文件 blob 完全一致，24 个同路径但内容不同，519 个本地文件不在上游对应路径，14 个上游文件未出现在 W01 对应路径。
- 7 个 byte-identical 文件：.prettierrc.json、.yarnrc、src/app/(payload)/admin/[[...segments]]/not-found.tsx、src/app/(payload)/admin/[[...segments]]/page.tsx、src/app/(payload)/api/[...slug]/route.ts、src/app/(payload)/custom.css、vitest.setup.ts。
- 24 个同路径修改文件及 519 个本地文件：以 provenance JSON 的分类为准。不能仅凭路径差异断言它们都是原创或都是上游复制。
- 边界：现有聚焦审查没有发现被审查文件中修改 Payload Core 或维护私有 Payload fork；这不是对全部 W01 文件的逐行语义审计。
- 当前迁移注意：这是历史 Cloudflare D1 模板起点证据，不代表当前允许恢复 D1 运行时。当前目标仍为 Neon；不要复制/恢复模板中的 D1 runtime adapter 或配置。
- 待补：24 个修改文件逐项归类；模板许可证/版本适用范围复核；持续记录历史模板起点和当前 Neon 定制的关系。

### 2.3 founded-labs/react-native-reusables — APP UI primitives

- 状态：COPIED_OR_ADAPTED（现有 APP 登记表和本地许可证文件有证据；逐组件源映射待补）
- 上游：https://github.com/founded-labs/react-native-reusables
- 许可证：MIT；仓库内已有 app/components/ui/LICENSE.react-native-reusables.txt。
- LuckRead 目标：app/components/ui/。
- 边界：只确认已落地的 UI primitive 复用；不能据此推断整个上游组件库均已导入。
- 上游 commit / 源文件路径：NEEDS_EVIDENCE，需从导入 PR/历史和文件差异补齐。
- 详细入口：APP 开源复用登记表 §3（UI primitives）。

## 3. 作为依赖使用的上游项目（不是复制代码的证据）

下列项目以包依赖或官方集成方式使用。除非未来发现某个源文件被复制进 LuckRead，否则只能标为 DEPENDENCY_USED，不能写成复制/移植了上游源码。

| 上游项目 | LuckRead 用途 / 位置证据 | 记录规则 |
|---|---|---|
| [Payload CMS](https://github.com/payloadcms/payload) | W01 使用 payload、@payloadcms/* 包；W01 package manifest 当前版本 3.90.2 | 使用官方包和扩展 API，不等于复制 Payload Core |
| [Better Auth](https://github.com/better-auth/better-auth) | W02 package manifest 使用 better-auth@1.7.30、@better-auth/utils@0.5.0（独立版本） | 官方身份认证依赖；LuckRead 自有适配和权限边界单独记录 |
| [CASL](https://github.com/stalniy/casl) | W08 package manifest 使用 @casl/ability@7.1.1 | 使用授权引擎包；LuckRead 自己维护授权策略和规则 |
| [Expo](https://github.com/expo/expo) | APP Expo SDK 58 及 Expo 模块，详见 APP 开源复用登记表 | 以当前锁文件为准，登记表版本快照需随升级更新 |
| [React Navigation](https://github.com/react-navigation/react-navigation) | APP 导航依赖，详见 APP 开源复用登记表 | 包依赖，不代表复制整个上游仓库 |
| [Shopify FlashList](https://github.com/Shopify/flash-list) | APP 长列表依赖，详见 APP 开源复用登记表 | 包依赖 |
| [TanStack Query](https://github.com/TanStack/query) | APP 请求缓存和分页依赖，详见 APP 开源复用登记表 | 包依赖 |
| [Gorhom Bottom Sheet](https://github.com/gorhom/react-native-bottom-sheet) | APP 原生底部弹层依赖，详见 APP 开源复用登记表 | 包依赖 |
| [NativeWind](https://github.com/nativewind/nativewind) | APP 样式适配依赖，详见 APP 开源复用登记表 | 包依赖 |
| Expo Image / Image Picker / Camera / Video / Notifications / Secure Store | APP 媒体、相机、视频、推送和凭证存储，详见 APP 开源复用登记表 | 官方包依赖 |

版本规则：本表只在明确读取到的 package manifest 中记录精确版本；APP 版本和 resolved integrity 以 app/package.json、app/bun.lockb 为准。更新时必须从同一 main SHA 重新读取锁文件，不得把历史登记表版本当成永远当前。

## 4. 隔离评估副本与禁止误用的参考项目

### 4.1 saulsharma/twitter-ui

- 状态：EVALUATION_COPY_NOT_PRODUCTION / BLOCKED_LICENSE
- 上游：https://github.com/saulsharma/twitter-ui
- 导入 commit：2a8ae528012a888a0f5be99d006cdfa4ed3ae006
- 导入日期：2026-10-20；记录见 app/UPSTREAM.md。
- 许可证：在记录的上游 commit 未发现 LICENSE 文件；当前记录不授予复制、分发或商业使用权。
- 状态说明：隔离的 Expo / React Native 评估副本；记录称未接入 LuckRead Web 前端、Workers、账号、API 或生产部署。不可作为已复用生产代码统计。

### 4.2 仅供参考或被许可证阻止的 X/Twitter 克隆

以 APP 开源复用登记表 §4 和社交复用基线 §4 为准：
- jokerhutt/x-clone：登记为无标准 LICENSE / 非商业声明，不能当成可商业复制代码。
- MkdirRaiden/twitter-clone-client：登记为无标准 LICENSE，只能按已授权范围参考，不能默认拥有开源复制权。
- Nash2610/X-Clone：登记为 MIT 参考项目；尚无已确认的 LuckRead 文件级代码复用映射。
- 其他公开仓库：公开可见不等于许可可用；没有许可证或书面授权证据，一律不得复制进生产。

## 5. 阶段二税务/订阅项目：当前是候选，不是 LuckRead 已复用代码

产品讨论中曾提出税务计算引擎、订阅计费/账本引擎、VAT 规则样例、支付编排/PSP connector 示例等研究方向。当前本次仓库证据没有证明 LuckRead 已复制或集成这些候选项目的代码。

- OpenSalesTax / Recurso / Veltix 等：CANDIDATE_NOT_INTEGRATED；许可证、精确 commit、维护情况、测试、数据更新来源和税务专业适用性审核前，不进入生产复用清单。
- Hyperswitch：LuckRead 有自己的 Hyperswitch API/支付适配代码和相关配置；这表示集成该支付服务/API，不自动证明复制了 Hyperswitch 仓库源码。需以 W07 源码 import、依赖和锁文件证据为准。
- Stripe / Commercetools tax connector 示例：目前只作为技术研究候选，不能记录为已集成或已复用。

## 6. 每次复用必须追加的证据字段

任何 PR 新增复制、移植、vendor 或基于上游改造的代码，必须在本台账追加一条，不能只在聊天中说明。

| 字段 | 必填内容 |
|---|---|
| Status | COPIED_OR_ADAPTED / DEPENDENCY_USED / REFERENCE_ONLY / EVALUATION_COPY_NOT_PRODUCTION / CANDIDATE_NOT_INTEGRATED |
| Upstream owner/repo + URL | 上游仓库 |
| Upstream immutable commit SHA / tag | 不可变版本；没有就标 NEEDS_EVIDENCE |
| Upstream source path(s) | 上游源文件 |
| License SPDX + exact LICENSE/NOTICE path or written permission | 许可证/授权证据 |
| Copyright holder / required notice | 原作者与必须保留的声明 |
| LuckRead destination path(s) | 本仓库目标文件 |
| Copy/adaptation type and exact changes | 复制/改造类型和实际改动 |
| Explicitly excluded upstream code | 明确剔除的 auth、DB、storage、payments、backend |
| LuckRead introducing PR and commit | 引入 PR 和提交 |
| Dependency name/version/integrity | 如适用 |
| Tests/build/device evidence | 未执行写 NOT_RUN |
| Reviewer / review date / unresolved legal risk | 审查人与未解决风险 |

## 7. 后续开发的固定查找顺序

1. 先读本文件，按功能查已有来源和目标文件。
2. 再读 APP 登记表或具体 Worker 的 THIRD_PARTY_NOTICES。
3. 检查当前 main 的 package manifests、lockfiles、imports 和现有目标组件。
4. 搜索历史 PR/commit，确认代码是否已经落地；不要重新开发已复用或已合并的组件。
5. 复制源码前，核实上游精确 commit、源文件、LICENSE/NOTICE。
6. 完成后在同一 PR 更新本台账和相应目录 NOTICE；必要时保留 SPDX/copyright header。
7. 没有证据就标记未核实，不得写成已复用或已验证。

## 8. 许可证和来源记录原则

- 不删除上游文件的版权和许可证声明。
- MIT/BSD 等许可证要求的版权和许可文本按原样保留；逐文件或逐片段来源可用 SPDX/NOTICE/REUSE 方式补充。
- 包依赖的许可证义务与复制源文件不同；不能只靠一个总 README 替代依赖许可证清单。
- GPL/AGPL/LGPL/商业限制/无许可证项目必须按实际分发和组合方式单独评估，不能仅凭“开源”标签推断兼容。
- 本台账是工程溯源记录，不替代法律意见或正式开源合规审查。

参考规范：
- GitHub：Reusing other people's code in your projects — https://docs.github.com/en/get-started/learning-to-code/reusing-other-peoples-code-in-your-projects
- REUSE Specification 3.3 — https://reuse.software/spec/
- CNCF attribution recommendations — https://github.com/cncf/foundation/blob/main/policies-guidance/recommendations-for-attribution.md

## 9. 当前未完成的溯源工作

1. 为 ccrsxx/twitter-clone 找到 LuckRead 实际首次导入的上游 commit，并完成源/目标逐文件映射。
2. 为 react-native-reusables 找到导入 commit、具体源组件路径和目标组件路径。
3. 对 Payload 模板 24 个同路径修改文件完成配置/扩展/生成文件/源代码改动分类。
4. 审查 W01 全部 local-only 文件，不能仅靠 blob 比较断言其原创。
5. 从全仓 lockfiles 生成 package SBOM/许可证清单，并把依赖使用与复制源代码分开。
6. 对其他 Workers 继续检查 copied source、vendor、git URL/file/workspace dependency；没有证据时不猜测来源。
7. 补齐每条记录对应的引入 PR/commit、测试结果和许可证复核日期。

**重要状态：** 本台账是已有证据的汇总和后续查找入口，不宣称已经完成全仓逐文件版权审计。未完成项必须保留，不能因文档存在而自动关闭。

## 10. Phase 2 reuse decisions — existing Worker capability reuse (2026-12-01)

本节登记阶段二本轮实际采用的仓库内部复用，不把内部模块误记为外部开源代码，也不新增版权/许可证归属。

### 10.1 W06 已批准政策决议核验

- 复用分类：`REUSE_EXISTING`
- 源实现：`workers/W06-governance/src/jurisdiction-policy-review-store-postgres.ts` — `verifyApprovedDecision`
- 既有调用入口：`workers/W06-governance/src/index.ts` — `POST /internal/jurisdiction-policy-reviews/verify-approved-decision`
- 既有传输合同：`contracts/transport/W07-W06-jurisdiction-policy-review-http-binding.v1.json`
- 本次使用方：`workers/W07-subscription-commerce/src/index.ts`
- 复用行为：让 W06 继续拥有审核决议；核对 policy ID、version、market、product、transaction、hash、决议 ID、当前 APPROVED 状态及是否有后续撤销/替代决议。
- 避免的重复实现：没有在 W07 新建第二份审核决议表、第二套审核状态机或第二个审核验证器。
- 边界：验证通过只代表该次审核决议当前有效，不等同于税务、PSP、消费者披露或市场交易能力准入。

### 10.2 W07 既有审计存储

- 复用分类：`REUSE_EXISTING`
- 源存储：W07 D1-04 Neon PostgreSQL 既有 `audit_events` 表；现有迁移/Schema 以 `workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0007_w07_d1_04_merchant_seller.sql` 和既有 W07 audit 写入为准。
- 本次使用方：`workers/W07-subscription-commerce/src/jurisdiction-policy-registry-postgres.ts`
- 复用行为：将已由 W06 核验的决议作为 append-only 审计回执记录；用确定性 event ID、精确政策哈希、decision ID 和 Idempotency-Key 处理重放/冲突。
- 新增的专用准入凭证：`jurisdiction_policy_admission_receipts`（D1-04 Finance 域，迁移 `0009_w07_d1_04_jurisdiction_policy_admission_receipts.sql`），只记录精确政策 ID/version/hash、W06 政策决议 ID、税务与支付能力决议 ID/提供方引用；唯一约束阻止同一政策版本出现冲突凭证，数据库触发器禁止 UPDATE/DELETE，并在 INSERT 时核对两条 provider source references。
- `audit_events` 继续承担审计事实，不把它误作市场准入凭证；新增表不是第二套通用审计系统，而是供 PostgreSQL 写入保护和市场准入查询使用的不可变领域凭证。
- 当前回执状态：`ADMISSION_READY`，`admissionReady=true` 仅表示精确政策与两类提供方决议已验证并持久化；不单独激活创作者市场或支付。实际市场准入时再次调用 W06 核验政策、商家市场审查、税务能力与支付能力是否仍有效。

### 10.3 复用既有 API、权限和 Service Binding

- W01：复用 `workers/W01-payload/src/app/api/v1/admin/moderation/[[...path]]/route.ts` 中的 `resolvePath`、`authorizeModerationRequest`、`callW07Subscription` 及现有 request-body 限额处理。
- W08：复用既有 CASL `jurisdiction.policy.manage` 权限，不创建第二套权限规则。
- W07→W06：复用现有 `W06_GOVERNANCE` Service Binding 和既有 W07 transport headers；未新增 Binding。
- W01→W07：复用现有 `W07_SUBSCRIPTION` Service Binding 和 `callW07Subscription` 客户端；未新增 Binding。
- 复用分类：以上全部为 `REUSE_EXISTING`；本次没有从外部仓库复制或 vendor 任何新源码，没有新增第三方 package dependency，因此不产生新的外部 SPDX/NOTICE 条目。
- 本次最小自研范围：增加 W07 对既有 W06 决议的消费时复核、专用不可变准入凭证、应用层/数据库层准入接线及针对性测试；不自建通用工作流或审批平台。
- 本次新增能力复用既有 W06 `verify-approved-decision` 接口和 W07 `W06_GOVERNANCE` Service Binding；没有新建 Worker、DB 域、Queue 或 Binding。
- 原审批消费入口由 PR `#2420` 引入；本次闭环在 PR `#2434` 中推进，后续落地 commit 以该 PR 最终合并记录为准。

后续人员查找政策审批消费时，先从本节的 W06 verifier 和 W07 audit receipt 两个现有所有者入口进入；不要重复开发同类 store 或状态机。



## 11. Phase 2 provider capability review — W06/W07 implementation reuse (2026-12-02)

本节记录 PR #2432 的内部复用边界。当前 PR 未从外部仓库复制、移植或 vendor 新源码，也未增加第三方 package dependency；因此没有新增外部 SPDX/NOTICE 义务。

### 11.1 复用的既有内部实现

| Reuse source | Existing capability reused | New consumer / extension |
|---|---|---|
| `workers/W06-governance/src/moderation-postgres-pool.ts` | W06-owned PostgreSQL pool type and runtime pool boundary | `provider-capability-review-store-postgres.ts` |
| `workers/W06-governance/src/merchant-market-review-store-postgres.ts` | W06 transaction, row-lock, version/If-Match, idempotency and append-only decision patterns | New provider capability review request/decision store |
| `workers/W09-platform/src/audit-event-postgres-adapter.ts` | Existing W09 audit SQL contract assertion and append-only audit authority | W06 provider capability review decision audit writes |
| `workers/W01-payload/src/app/api/v1/admin/moderation/[[...path]]/route.ts` | Existing moderation route resolution, W08 authorization, W06/W07 service dispatch and request-body limits | Provider review list/decision and submission routes |
| `workers/W08-creator/src/authz/casl-policy.ts` | Existing L7/L8 platform-admin CASL pattern and restricted/frozen account denies | New `provider.capability.review` action and subject |
| `workers/W07-subscription-commerce/src/jurisdiction-policy-registry-postgres.ts` | Existing immutable policy version/hash/source-reference persistence | Exact tax/PSP provider IDs, references and W06 decision IDs |
| `workers/W07-subscription-commerce/src/merchant-market-admission-postgres.ts` | Existing exact-market creator admission resolver and fail-closed W06 review verification | Per-order W06 tax and PSP capability re-verification |
| `workers/W07-subscription-commerce/src/order-http-runtime.ts` | Existing immutable market-admission snapshot attachment | Persist exact provider capability tuple and decision IDs in order snapshot |

### 11.2 New original implementation

- W06-owned append-only tables and store: `provider_capability_review_requests`, `provider_capability_review_decisions`, `provider_capability_review_idempotency`.
- New W06 internal operations: submit, list pending, decide/revoke, and verify an exact approved provider/capability/market/reference tuple.
- W07 policy source references now bind exactly one `TAX_CALCULATION` and one `PAYMENT_PROCESSING` decision per market policy; provider references are persisted into immutable policy versions.
- W07 verifies decisions before policy draft persistence and rechecks them for every order; order snapshots preserve capability type, provider ID, provider reference and decision ID.
- The schema rehearsal reuses the existing PostgreSQL 18 local CI environment and existing W06 `W06_GOVERNANCE` Service Binding; no new Worker, Queue, Service Binding or database is introduced.

### 11.3 Provenance and validation

- Reuse classification: `REUSE_EXISTING` for the internal sources above; `ORIGINAL_IMPLEMENTATION` for the provider review store, exact-tuple verification, source-reference binding, order snapshot extension and tests.
- External upstream repository / commit / license: `NOT_APPLICABLE — no external source copied or vendored in this PR`.
- Third-party dependency delta: `NONE`.
- Introducing PR: `wanghuinet/luckread#2432`.
- Validation: exact-commit CI and disposable PostgreSQL 18.6 rehearsal are pending; do not record schema rehearsal as passed until the workflow artifact is available.
- Release boundary: remote Neon DDL, provider production activation, real payments, tax-market activation and production cutover remain unauthorized.


## 12. Global jurisdiction catalog data provenance

- Artifact: `contracts/market/global-jurisdiction-catalog.v1.json`.
- Purpose: complete ISO 3166-1 alpha-2 country/territory scope inventory with explicit fail-closed governance defaults; it is not a legal/tax/provider approval dataset.
- Upstream data: `mledoze/countries`, pinned to commit `5d15c0ff8c87ef2f1f8e944093522d4b2de2dd5b`, source file `countries.json`.
- Attribution: mledoze/countries contributors.
- License: Open Database License (ODbL-1.0), https://opendatacommons.org/licenses/odbl/1-0/. The catalog is a transformed subset of the upstream database; preserve attribution and ODbL share-alike obligations for this derived database in subsequent redistribution.
- Transformation: retain only the 249 records marked `officially-assigned`; omit the single `user-assigned` XK record from the ISO baseline; retain alpha-2 code and common English name; sort by code; assign `REVIEW_REQUIRED` to every evidence gate.
- No upstream executable code was copied; no runtime dependency was added.
- Refresh rule: any source revision or record-count change requires an explicit reviewed catalog update and a corresponding CI validator update; never silently auto-activate newly listed jurisdictions.
- Safety boundary: catalog presence is not market admission. Exact W07 creator-market admission, W06 decisions, tax/PSP capability and buyer-market transaction checks remain authoritative and fail closed.
