# 内部后台工具方案（Telegram Mini App 线）

> 版本 v1.2 · 2026-12-12 · 状态：**A/B/C/D 全量已实施并上线**（A 订阅视图 / A+ 订购期限手动调整 / B 反馈工单 / C 客服回复 / D 退款）。
> 本文件只做方案梳理与承载路径结论；不引用任何 Play 线宪法例外，不涉及收银台改动，不新增 Pro 专享入口。
> 当前价格状态：Pro 月付 1⭐ 为**真机实测临时价**，实测结束后须恢复 400⭐（恢复清单见 `.workbuddy/memory/2026-12-12.md` r118 条）。
> 线上入口：`https://teleprompter-49y.pages.dev/api/admin?adminSecret=...`（经 Pages 同源代理到单体 Worker；无密钥 403）。

---

## 1. 需求与现状

### 1.1 需求
一个**仅内部可见**的后台工具，具备四项能力：

| # | 能力 | 说明 | 状态（2026-12-12） |
|---|---|---|---|
| A | 查看会员订阅情况 | 谁在有效期内、买的月付/年付、付了多少 Stars、何时到期 | ✅ 已上线：`/admin/pro-users` + 后台「当前 Pro 用户」表 |
| A+ | **手动调整订购期限** | 按 user_id 延长/缩短 `expires_at`，强制二次确认 + 写审计 | ✅ 已上线：`POST /admin/subscription/adjust`（r120） |
| B | 查看用户反馈/举报 | 列表 + 详情 + 状态流转（pending→reviewed→resolved/rejected） | ✅ 已上线（r122）：`/admin/reports` + 后台「用户反馈 / 举报工单」表 |
| C | 客服沟通 | 针对某条反馈，回复到提交用户；或按 user_id 主动发消息 | ✅ 已上线（r122）：`/admin/reply`，Bot 发送成功才标 resolved；内部群通知仍未做 |
| D | 退款处理 | 14 天窗口 + 强制留痕 + Bot API 成功后才撤 Pro | ✅ 已上线并实操：`/admin/refund`（r119 退过 1⭐） |

另有已上线的缴款视图：`/admin/summary`、`/admin/refunds`（按 user_id / chargeId 过滤）、退款记录 `/admin/refund-records`、退款申请 `/admin/refund-requests`、外部退款对账 `/admin/reconcile`。

### 1.2 现状盘点（已核实代码）

| 项 | 现状 | 位置 |
|---|---|---|
| 管理后台 | ✅ 已上线：HTML 仪表盘（KPI + 当前 Pro 用户 + 最近 20 笔 + 退款记录 + 退款申请 + 期限调整记录） | `p3-payments/payments-worker.js` `handleAdminPage()` |
| 鉴权 | ✅ `ADMIN_SECRET`，支持 `x-admin-secret` 头或 `?adminSecret=` 查询参；页面加载后 `history.replaceState` 清除 URL 中的密钥 | `requireAdmin()` |
| 退款 | ✅ 完整：14 天窗口、强制退款留痕、原子撤销 Pro/积分、审计 | `/admin/refund` |
| 会员数据 | ✅ 有表：`users_pro(user_id, product_id, charge_id, stars, expires_at, created_at)`；后台只读视图 | `schema.sql` |
| 订购期限调整 | ✅ r120 新增：`POST /admin/subscription/adjust` + `subscription_adjustments` 审计表 + 后台「调整」按钮 | `schema.sql`、`payments-worker.js` |
| 反馈数据 | 有表：`reports(id, type, target_id, detail, user_id, status, created_at)` | `schema.sql` |
| 反馈查看 | ❌ 无界面，只能手动执行 `wrangler d1 execute ... SELECT * FROM reports` | — |
| 客服回复 | ❌ 无 | — |
| 反馈 userId | ✅ r122 前端已补 `initData`，后端验签后落 `reports.user_id`；历史那条 `NULL` 无法追溯 | 前端 `index.html` `submitReport()`；后端 `p7-compliance/compliance-worker.js` `handleReport()` |

**结论（更新 v1.2）**：A / A+ / B / C / D 全部已上线。B/C 的前置「反馈带 initData」于 r122 修复，新提交的反馈可定位收件人；历史 `user_id=NULL` 的反馈仍无法追溯。

---

## 2. Telegram 场景下的承载路径结论

内部后台**不放进 Mini App 前端**（Mini App 对全网开放，任何"管理入口"按钮都会暴露给普通用户，违反"仅内部可见"）。经评估三条可行路径：

| 路径 | 承载 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| ① 扩展现有 Web `/admin` | 独立浏览器页面，ADMIN_SECRET 门禁 | 安全模型现成、无需新入口、开发量最小、退款已在此 | 运营需记住带密钥的 URL | ✅ **推荐：A/B/D 全部承载于此** |
| ② Telegram Bot 私有命令 | 内部人员私聊 Bot 发 `/admin` 命令 | 天然"仅内部"、无需记 URL | 富文本/表格/批量操作体验差；退款二次确认难做 | 🟡 辅助：仅做通知与快捷入口 |
| ③ 内部 Telegram 群组 + Bot 转发 | 新反馈实时推送到内部群 | 响应快、客服场景自然 | 群成员即内部授权，需管控；退群/加人即权限变更 | ✅ **推荐：承载 C 的通知侧** |

### 最终结论（组合方案）

```
┌─────────────────── 内部运营侧 ───────────────────┐
│                                                  │
│  [Web /admin 仪表盘]  ← ADMIN_SECRET 门禁         │
│   ├─ A 会员订阅视图（users_pro）                  │
│   ├─ B 反馈列表 + 状态流转（reports）             │
│   ├─ D 退款（已有，原样保留）                     │
│   └─ C 的「回复」按钮 → 调 Bot API sendMessage    │
│                                                  │
│  [Bot 私有命令 / 内部群]                          │
│   └─ 新反馈实时通知 → 运营点进 Web 后台处理       │
│                                                  │
└──────────────────────────────────────────────────┘
                          │ Bot API
                          ▼
                   用户（Telegram 私聊）
```

- **管理界面**：扩展现有 `/admin`（ADMIN_SECRET），新增"会员订阅""反馈工单"两个 Tab。这是唯一的操作入口，天然不出现在 Mini App。
- **客服沟通**：从后台直接调 Bot API `sendMessage(chat_id, text)` 回复用户。前提是该用户与 Bot 有过对话（Telegram 规则：Bot 只能给 24 小时内互动过、或已建立对话的用户主动发消息）。
- **通知**：新 feedback 提交时，可选推送到内部群（群 chat_id 存环境变量），运营看到后进后台处理。

---

## 3. 实施步骤（按优先级）

### ✅ 已完成 — A / A+ / D
- **D 退款**：`/admin/refund` + `/admin/refund-records` + `/admin/refund-requests` + `/admin/reconcile`，后台逐笔「退款」按钮，14 天窗口与强制留痕；2026-12-12 r119 已真实退过一笔 1⭐ 月付。
- **A 订阅视图**：`/admin/pro-users` 与后台「当前 Pro 用户」表（购买时间 / 到期时间 UTC / 有效状态 / 订单号 / 是否已退款）。
- **A+ 手动调整订购期限（r120）**：见下节。

### ✅ 手动调整订购期限（r120 实施明细）
- **接口**：`POST /admin/subscription/adjust`，`ADMIN_SECRET` 鉴权，body `{ userId, expiresAt, reason, confirm:true }`。
  - `userId` 必须是 5–20 位数字（Telegram user_id）；`expiresAt` 接受毫秒时间戳或可被 `Date.parse` 解析的 ISO 时间；`reason` 1–200 字必填；`confirm` 必须为 true，防止误调用。
  - 到期时间必须在 `(0, 当前时间 + 10 年]` 内；越界 / 非法 / 用户不存在一律拒绝，**不写审计、不改权益**。
- **写入**：单个 D1 batch 原子完成 `UPDATE users_pro SET expires_at=? WHERE user_id=?` + `INSERT INTO subscription_adjustments(...)`；旧值、新值、原因、操作者、时间全部留痕。
- **审计接口 / 界面**：`GET /admin/subscription-adjustments`；后台新增「期限调整记录」表，调整后即时刷新 Pro 用户表与审计表。
- **边界**：**不产生支付、不退 Stars、不新建订阅**；只改已有 `users_pro` 行的到期时间。仅运营内部使用，Mini App 永不暴露入口。
- **验证**：`node --test p3-payments/test-refund.mjs` 覆盖 403 鉴权、参数校验、用户不存在 404、成功调整后 `getProStatus` 返回新到期、审计可读、页面按钮存在。

### ✅ 已完成 — P0 反馈 initData 前置（r122）
1. **前端补 initData（已做）**：`submitReport()` body 加 `initData: initDataStr()`。后端 `handleReport()` 验签后落 `reports.user_id`。
   - 效果：新提交的反馈带 user_id，客服可定位收件人。历史那条 `user_id=NULL` 无法追溯（匿名提交），需知悉。
   - 验证：E2E A4 断言请求体带 initData；`test-http-endpoints.mjs` B12 HMAC 构造合法 initData，断言落库 user_id。

### ✅ 已完成 — P1 后台 B 视图（r122）
2. **新增 API**（均在 `payments-worker.js`，沿用 `requireAdmin`）：
   - `GET /admin/reports` → `SELECT * FROM reports WHERE status=? ORDER BY created_at DESC LIMIT ?`（分页），附总数。
   - `POST /admin/reports/status` → 更新 `reports.status`，带 admin 鉴权。
3. **扩展 `/admin` 页面**：新增反馈工单 Tab（ID、类型、状态、时间、详情、提交人 user_id、状态流转按钮）。
4. **门禁**：仿 `test-refund.mjs` 的 mock DB + 鉴权用例：无密钥 403、有密钥 200、分页边界、状态流转。

### ✅ 已完成 — P2 客服沟通（r122）
5. **Bot 发消息能力**：`payments-worker.js` 已有 `botApiUrl()` 与 BOT_TOKEN，新增 `POST /admin/reply`：
   - 入参 `{ userId 或 reportId, text }`，鉴权后取 chat_id（Telegram user_id 即 chat_id）。
   - 调 `sendMessage`，失败（用户未建立对话/拉黑）时后台显式提示，不静默失败；成功后可把 report 标记 `resolved`。
   - **合规**：客服消息只用于本产品的反馈回复，不发营销、不发付费引导。
6. **（可选）新反馈通知内部群**：配置 `INTERNAL_CHAT_ID` 后异步发摘要（含 report id，不含正文全文），失败不影响主流程。

### 🟡 P3（部分）— 退款增强
7. 现成 `/admin/refund` 已覆盖 D。可选增强：在反馈工单行显示该 user_id 的支付记录与"退款"快捷入口（复用现有接口，不新造退款逻辑）。

---

## 4. 安全与边界

- **仅内部可见**：管理入口只在 `/admin`，永不出现在 Mini App 前端；鉴权沿用 ADMIN_SECRET。
- **密钥不落地 URL**：沿用现有 `history.replaceState` 清除；API 调用走 `x-admin-secret` 头。
- **退款铁律不动**：必须先 `refundStarPayment` 返回 `ok:true` 才撤权益，任何新 UI 不得绕过。
- **期限调整铁律**：只能改 `users_pro.expires_at`，不碰支付/退款行；必须 `confirm:true` + 原因 + 审计同批原子写入；不接受匿名调用，Mini App 无入口。
- **客服消息边界**：仅回复反馈、不营销、不引导付费；发送失败显式提示。
- **隐私**：反馈详情含用户自述，后台页面本身受 ADMIN_SECRET 保护；通知群只发摘要（id + 类型），不发正文。
- **口径**：Stars/400⭐/Pro 只属于 Telegram 线；本方案不涉及 Play 线、不引用任何宪法例外、不改宪法正文。

---

## 5. 真机待验

- ✅ 已验：后台带密钥打开、退款按钮真实退 Stars 并撤 Pro（r119）、期限调整后 `getProStatus` 用新到期时间（单测）。
- ✅ 单元已验：合法 initData → `reports.user_id` 落库（B12）；后台 `/admin/reports` 过滤/分页/状态流转（test-refund 22/23）。
- ⏳ 真机待验：用户在 Mini App 提交反馈 → 后台 `reports.user_id` 是否非空；Bot `sendMessage` 到该 user_id 是否可达（取决于用户与 Bot 对话状态）；不可达时后台错误提示是否清晰。
- ❌ 待验：内部群通知在群成员权限下是否合规（P2 可选项）。

---

## 6. 与讲稿异常修复的关系

本文件是需求 1（后台工具）的承载方案；需求 2（讲稿异常）已独立修复并上线，见 `commit 05cb3c0` 与正文输出。两者互不依赖。

---

## 7. 实施状态核对（2026-12-12）

| 功能 | 状态 | 证据 |
|---|---|---|
| 缴款查看（KPI / 最近交易 / 过滤） | ✅ 线上 | `/admin/summary`、`/admin/refunds`；r119 核验 `totalPayments=3` |
| 退款处理 + 审计 + 外部对账 | ✅ 线上并实操 | `/admin/refund`；r119 退回 1⭐，`proRevoked:true` |
| 订购期限查看 | ✅ 线上 | `/admin/pro-users`，后台「当前 Pro 用户」 |
| **订购期限手动调整** | ✅ r120 新增 | `POST /admin/subscription/adjust` + 审计表 + 后台按钮 |
| 反馈工单 Tab | ✅ 已上线（r122） | `/admin/reports` + `/admin/reports/status` + 后台表格 |
| 客服回复 | ✅ 已上线（r122） | `/admin/reply`，Bot 成功才标 resolved；内部群通知仍未做 |
| 反馈 initData 前置 | ✅ 已上线（r122） | 前端 `submitReport` 带 initData，B12 单测断言落库 |

### ✅ r122 补充：Pages 同源代理前缀陷阱
后台页面挂在 `/api/admin`，页面内按钮却曾请求 `/admin/*`（无 `/api`），实测该路径返回 Mini App 首页 HTML 而非 JSON，导致页面能开、按钮全废。修法：页面注入 `var API = location.pathname.indexOf('/api/') === 0 ? '/api' : '';`，所有 fetch 用 `API + '/admin/...'`，Worker 直开 `/admin` 与 Pages `/api/admin` 都兼容（test-refund 25 断言）。**跨项目规则：代理路径下的管理页必须运行时推导 API 前缀。**

**Play 线提醒**：以上全部是 Telegram Stars 口径。Google Play Billing 的订阅状态以 RTDN + 服务端为准，`cancel` 不等于 `refund`，不要照抄「后台手动改数据库到期时间」的做法（Play 线应走 Billing API 与服务端权威状态）。
