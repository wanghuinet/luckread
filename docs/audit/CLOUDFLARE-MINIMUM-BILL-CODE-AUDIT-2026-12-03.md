# LuckRead Cloudflare 最低账单代码审计 — 2026-12-03

状态：SOURCE_AUDIT_IN_PROGRESS  
范围：当前 main 可检索到的 W01 / W03 / W05 / W11 代码与 Wrangler 配置；文章详情页首屏请求链；公开响应缓存；阅读统计入口。  
性质：只读源码与配置审计。本轮未改运行时代码，未部署，未查询 Cloudflare 账户账单、线上 Worker 变量、实际 Cache 命中率或线上流量。

## 结论

**当前不能认定 LuckRead 已按 Cloudflare 最低账单原则设计。** 仓库中已有 Cache API、公开读取 TTL、缓存失效和事件批量入口，但它们主要减少源站/Neon 访问，并没有证明能减少每次访问进入 Worker 的请求计费。当前还发现静态资源被配置为 Worker-first，以及文章页首屏有多条独立 API 请求。

“最低账单”不能以牺牲会员内容权限、账号隔离、内容撤回时效或数据正确性为代价。

## 已确认发现

### CF-COST-001 — W01 静态资源配置为 Worker-first

状态：OPEN  
严重度：P1 / 直接成本风险

证据：
- `workers/W01-payload/wrangler.jsonc`
- `workers/W01-payload/wrangler.neon.jsonc`

两份配置均声明：

```json
"assets": {
  "directory": ".open-next/assets",
  "binding": "ASSETS",
  "run_worker_first": true
}
```

Cloudflare Static Assets 对直接由资产层返回的请求不收 Workers 请求费；但 Worker-first 会让匹配资源先进入 Worker。当前配置使用布尔值 `true`，没有将 Worker-first 限定到确实需要 SSR/动态处理的路径。

影响：
- 页面加载时的 JS、CSS、字体及其他静态构建资源可能不必要地调用 W01。
- 一次文章阅读不一定只产生一次 Worker 请求；静态资源请求也可能增加 W01 计数。
- 对 2 亿页面访问，资源请求扇出可能比文章 HTML 请求本身更显著。

建议方向（待合同和测试批准后实施）：
- 静态资源默认由 Assets 直接响应。
- 只对必须由 Worker 处理的动态 SSR/API/特殊 Range 路径使用 Worker-first。
- 用真实构建产物与请求矩阵验证 Next/OpenNext 路由、版本兼容、媒体 Range，不可简单关闭后直接部署。

### CF-COST-002 — 公开响应使用 Cache API，但没有启用 Worker 前置缓存

状态：OPEN  
严重度：P1 / 架构级成本风险

证据：
- `workers/W01-payload/src/lib/public-response-cache.ts`
- `workers/W01-payload/src/content/public-content-detail-reader.ts`
- `workers/W01-payload/wrangler.jsonc`
- `workers/W03-content/wrangler.jsonc`
- `workers/W05-social/wrangler.jsonc`
- `workers/W11-growth-campaign-analytics-operations/wrangler.jsonc`

当前公开文章详情路径：
- 匿名请求调用 `cachedPublicGet(..., 'content-detail', ..., 30)`。
- 文章详情 TTL 为 30 秒。
- 登录态请求绕过共享公开缓存，走授权后的 W03 路径。
- 缓存实现通过 `caches.default.match/put/delete`。

检查上述四份 Wrangler 配置，没有发现 `cache.enabled: true` 声明。

影响：
- Cache API 命中仍然先执行接收请求的 Worker；它能减少 W03/Neon 查询和业务计算，但不能把请求变成 Worker 外部的静态/CDN 命中。
- Cloudflare Cache API 是请求处理数据中心的局部缓存，不提供 Tiered Cache 的跨 POP 共享能力；不同 POP 的冷缓存会各自回源。
- 因此，不能用当前 30 秒 Cache API 命中率推导 2 亿请求的 Worker 请求费用会大幅下降。

建议方向：
- 将公开文章 HTML/JSON 与动态用户态数据分离。
- 评估公开、可匿名共享的文章页面使用 Worker 前置缓存、Cloudflare CDN Cache Rules 或静态生成/对象存储交付。
- 不要对整个 W01 网关无差别启用前置缓存；认证、会员、写操作、个人资料、会话和敏感响应必须明确绕过。
- 如果使用 Worker Cache，应以独立公开入口/明确的缓存边界为优先，不能让动态鉴权入口被公共缓存。

### CF-COST-003 — 文章详情响应被改成 private/no-store，无法作为公共 CDN 响应复用

状态：OPEN  
严重度：P1 / 公开缓存效率问题

证据：
- `workers/W01-payload/src/lib/public-response-cache.ts` 的 `withCacheHeader()`。
- 缓存命中或 MISS 返回 JSON 时，代码重新生成 requestId，并将响应头设置为 `cache-control: private, no-store`，同时把 requestId 写入 JSON body。
- 内部 Cache API 存储的原始响应使用 `public, max-age=0, s-maxage=TTL`，但交付给调用方的最终 JSON 响应被覆盖成 `private, no-store`。

影响：
- 当前内部 Cache API 可以复用数据，但返回响应本身明确要求下游不缓存。
- 不能把这个响应当作可由 Cloudflare 公共 CDN 或浏览器共享缓存的最终文章响应。
- 每次请求生成 requestId 并重写 JSON body，也增加了 Worker CPU。

建议方向：
- 将请求级 requestId 放入响应头，不要把它混入可共享缓存的正文。
- 将可公开共享的稳定文章数据与请求级元数据分离。
- 对公开数据使用内容版本/ETag/明确 TTL；变更时按版本切换或可靠失效。
- 保持会员内容、登录态个性化字段、权限判断结果不可被公共缓存。

### CF-COST-004 — 文章页首屏产生多条独立请求，匿名访问也会调用个性化端点

状态：OPEN  
严重度：P1 / 高流量请求放大

证据：
- `workers/W01-payload/src/app/(frontend)/content/[contentId]/ContentDetailClient.tsx`

该组件的首屏加载路径可见：
1. 在没有 `initialContent` 时请求 `GET /api/v1/contents/:id`。
2. 请求 `GET /api/v1/users/me`，使用 `credentials: include`。
3. 请求 `GET /api/v1/contents/:id/social`，使用 `credentials: include` 且 `cache: no-store`。
4. 若有 creatorId，再请求 `GET /api/v1/social/follows/:creatorId`，同样为个性化请求。
5. 若有 bodyRef，再单独请求正文资源。

若服务端没有传入 initialContent，则内容详情和 /users/me 并行请求；若传入 initialContent，仍会请求 /users/me。社交摘要、关注状态和正文资源随后加载。

影响：
- 一次文章阅读会被放大为多个 API/资源请求。
- 匿名用户也可能触发 /users/me 和社交状态请求；其中不少请求使用 no-store，不能共享缓存。
- 对 2 亿阅读，这些额外请求可能远比 30 秒内容缓存能节省的数据库查询更影响账单。

建议方向：
- 将匿名公开首屏与登录用户互动状态拆分。
- 公开文章首屏只请求必要的内容与正文；用户互动状态延迟加载，或在已有会话上下文时合并返回。
- 匿名状态不要为了确认“未登录”而无条件发起多条个性化请求；需要设计安全、可验证的会话判定。
- 不要把每位用户的点赞/关注状态并入公共缓存。

### CF-COST-005 — 阅读统计具备批量 API，但启用状态为关闭，客户端批量实现尚未从 App 源码确认

状态：OPEN  
严重度：P1 / 数据完整性与成本模型阻塞项

证据：
- `workers/W01-payload/src/app/api/v1/analytics/events/route.ts`：单次请求最多 90 个事件、请求体最多 64 KiB。
- `workers/W11-growth-campaign-analytics-operations/src/worker.ts`：W11 同样检查事件批次大小并接收内部事件。
- `workers/W11-growth-campaign-analytics-operations/src/analytics-postgres-ingest.ts`：批次进入 PostgreSQL 后，对事件逐条执行 INSERT，再做投影更新。
- W01 与 W11 Wrangler 配置的 `W11_ANALYTICS_INGEST_ENABLED` 均为 `false`。
- 对 `app/` 搜索 `analytics/events`、`content_impression`、`read_progress_25`、`eventBuffer` 等调用点，当前检索未找到客户端上报/批量缓冲的明确实现；这属于“未检索到证据”，不是对整个 App 的绝对不存在断言。

影响：
- 90 是服务端单次请求上限，不代表客户端真的把 90 个事件合并成一次请求。
- 当前仓库默认关闭统计摄取；如果线上也沿用该变量，阅读事件不会按该链路持久化。
- 若开启，必须先证明客户端缓冲、批量、重试、去重和失败补传，否则 2 亿阅读可能产生大量小请求或数据丢失。
- W11 逐条 INSERT 的写入 CPU/数据库成本需要与 Cloudflare Worker 成本分开核算。

建议方向：
- 先完成 App/H5/Web 客户端事件生产和批量缓冲审计。
- 规定按事件数、字节数和最长等待时间触发 flush；页面关闭时使用可靠的发送策略。
- 评估把统计入口改为持久队列/异步批处理的成本收益，但不得未经授权新增 Worker、Queue 或数据库。
- 分开核算 W01 请求、W11 执行、Neon 写入，不能把批量上报误认为零成本。

### CF-COST-006 — 30 秒文章缓存与 10 秒删除/撤回时效要求未形成跨 POP 保证

状态：OPEN  
严重度：P1 / 缓存正确性约束

证据：
- 当前文章详情缓存 TTL 为 30 秒。
- `docs/306` 的删除缓存失效要求为 10 秒。
- 既有缓存审计已指出：Cache API 的失效是 locality-scoped，且 best-effort，不能据此证明所有 POP 在 10 秒内完成失效。
- 文章详情 key 未包含内容 generation；当前依赖精确 key 删除与 TTL/eviction 兜底。

影响：
- 不能简单把文章 TTL 从 30 秒改为 1 天来省源站请求。
- 删除、撤回、转会员、违规隐藏等状态变化必须及时阻止旧内容继续被公开交付。
- 长 TTL 必须配合版本化不可变资源、可靠 purge 或在边缘进行足够强的可见性控制。

建议方向：
- 使用不可变内容版本 URL 缓存正文和媒体；新版本使用新 URL。
- 对状态/权限决策保留短时或强一致验证，不缓存可绕过权限的决定。
- 为撤回/删除定义跨 POP 的可验证失效机制和实测 SLA。

## 已有设计基础（不等于最低账单已达成）

- 公开文章详情匿名/登录请求分流。
- 30 秒 Cache API 响应缓存、规范化 cache key、查询参数白名单。
- 同一 isolate 的 in-flight 合并、有限并发、cache-miss fuse 和有界内存 fallback。
- 文章删除/状态变更路径存在缓存失效调用。
- 点赞/关注聚合有 5 秒 Cache API 缓存。
- W01/W11 具备批量统计入口，单批最多 90 事件。

这些设计主要保护源站、Neon 和业务稳定性；它们不等同于 Worker 请求计费优化。

## 2 亿阅读量成本核算的必要口径

必须至少分开计算：
1. Worker 外部入站请求数（W01/W03/W05/W11 分别统计）。
2. 静态 Assets 直接交付请求数与 Worker-first 请求数。
3. Worker CPU 毫秒数及各 Worker 平均 CPU/请求。
4. 文章 HTML、文章 JSON、正文对象、图片、视频的请求数和字节数。
5. Cache API HIT/MISS、Worker Cache HIT/MISS/BYPASS、CDN Cache HIT/MISS，按 POP 与内容版本拆分。
6. Service Binding 调用数、Neon 查询/写入数、R2 Class A/B 操作和存储量。
7. 阅读事件数量、每批事件数、失败重试和重复事件率。

Cloudflare Workers 当前官方计费规则说明：Paid Standard 包含每月 1,000 万请求与 3,000 万 CPU 毫秒；超额请求按每百万 $0.30，超额 CPU 按每百万毫秒 $0.02。Workers Cache 命中仍按 Worker 请求计费，但不消耗 Worker CPU；静态资产直接交付请求免费且不限量。具体账单必须以账号实际套餐、产品计量和当月账单为准。

## 本轮未完成 / 禁止误报

- 未查询 Cloudflare Dashboard、Zone Cache Rules、真实部署变量、Worker 实际版本、R2 账单或生产请求日志。
- 未运行 2 亿流量压力测试或全球 POP 缓存测试。
- 未验证线上 W01/W11 的统计开关是否与仓库 Wrangler 配置一致。
- 未修改任何业务代码，也未把本审计结论标记为已修复。
- 本文是第一轮源代码成本审计；后续仍需检查其余 Worker、H5/Web 资源链、媒体 CDN/Range/视频播放、缓存规则与账单计量。

## 下一阶段建议

先处理 CF-COST-001、002、003、004 的请求路径与缓存边界设计；再完成 CF-COST-005 的客户端统计链路核验；最后建立 1,000 万、1 亿、2 亿阅读量成本模型及验收测试。任何代码改动必须先保证会员权限、隐私和撤回时效。
