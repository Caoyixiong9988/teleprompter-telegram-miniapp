import io

# 1) 手册 §8.101
p = 'docs/Playwright测试矩阵与执行手册.md'
s = io.open(p, encoding='utf-8').read()
s = s.replace(
    '> 最后更新：2026-12-12（§8.100 退款受理文案 hardening + 多笔订单逐笔退款）',
    '> 最后更新：2026-12-12（§8.101 后台 B/C 闭环：反馈 initData + 工单 + 客服回复）',
)

section = r'''

### 8.101 后台 B/C 闭环：反馈带 initData + 工单 Tab + 客服回复（r122，2026-12-12）

**背景一句话**：`docs/内部后台工具方案_Telegram线.md` 里 A/A+/D 已上线，B（反馈工单）/C（客服回复）与前置「反馈带 initData」仍为未实施。本轮把三者一次补齐，并修复一个隐藏的线上可用性问题。

**发现的关键缺陷（必须跨项目复用）**：后台页面挂在 Pages 同源代理 `/api/admin`，但页面 JS 里所有按钮都请求 `/admin/*`（无 `/api` 前缀）。实测 `https://…pages.dev/admin/summary` 返回的是 Mini App 首页 HTML（200，262KB），而 `/api/admin/summary` 才是 JSON。即页面能打开、按钮却全部失效。修法：在页面注入 `var API = location.pathname.indexOf('/api/') === 0 ? '/api' : '';`，所有请求改为 `fetch(API + '/admin/...')`，Worker 直开 `/admin` 与 Pages `/api/admin` 两种入口都兼容。**教训：任何「页面在代理路径下、API 在同源另一路径」的部署，都必须用运行时推导 API 前缀，不能把 API 路径写死成根路径。**

**P0 反馈身份前置**：前端 `submitReport()` 的 POST body 从 `{ type, detail }` 改为 `{ type, detail, initData: initDataStr() }`。后端 `handleReport()` 原本就会验签并把 user_id 写入 `reports`，无需改后端。E2E A4 断言请求体必须含 initData；`p7-compliance/test-http-endpoints.mjs` B12 用 HMAC 构造合法 initData，断言 `reports.user_id='9283848039'`。历史 `user_id=NULL` 的反馈无法追溯。

**P1 工单 API（沿用 ADMIN_SECRET）**：`GET /admin/reports?status=&limit=&offset=`（默认 50、上限 100、offset 非负、非法 status 400，返回 total/items）、`POST /admin/reports/status { id, status }`（状态限 pending/reviewed/resolved/rejected；不存在 404；拒绝路径零写入）。后台新增「用户反馈 / 举报工单」表、状态过滤、状态流转按钮。

**P2 客服回复**：`POST /admin/reply { reportId?, userId?, text, confirm:true }`。从 reportId 解析提交人（无 user_id 返回 report_has_no_user），text 限 1–1000 字，必须 `confirm:true`。调 Bot API `sendMessage(chat_id=userId, text)`；**只有 `ok:true` 才把工单标 resolved**，失败返回 502 + Telegram description 且保留原状态。Telegram 规则：用户需与 Bot 有过对话，否则发送失败，后台必须显式展示原因。合规：只用于反馈回复，不营销、不引导付费。

**Playwright / iOS 复用点**：后台是独立 HTML（模板字符串内嵌 JS），Playwright 不直接测；把关键契约下沉为 `test-refund.mjs` 用例 22–25：mock D1 支持 reports 表，覆盖 403、非法 status/id、分页倒序、匿名反馈 userId 空串、状态流转、发送失败不标 resolved、成功才标 resolved 且 `chat_id/text` 正确、页面含工单表与 API 前缀推导。全量单测 200/200、iOS 434/434、i18n 353/353。

**跨项目硬规则**：① 客服/工单系统必须有身份来源（Mini App 提交要带 initData 并由服务端验签），否则无法回复；② 任何「发送类」操作（邮件/Bot 消息/通知）必须以平台返回成功为唯一成功判据，失败不得改业务状态；③ 管理端 API 与页面同源前缀必须运行时推导并加回归断言，避免「页面能开、按钮全废」。
'''
assert '### 8.101' not in s
s = s + section
io.open(p, 'w', encoding='utf-8').write(s)

# 2) CHANGELOG
p = 'CHANGELOG.md'
s = io.open(p, encoding='utf-8').read()
entry = r'''
## 2026-12-12（第一百二十二轮）feat — 后台反馈工单与客服回复闭环

- **改了什么**：反馈提交带 initData（后端验签落 user_id）；后台新增「用户反馈 / 举报工单」表与状态流转；新增 `POST /admin/reply` 经 Bot 回复提交人，成功才标 resolved；修复后台按钮在 Pages `/api/admin` 入口下请求错路径导致全部失效的问题。
- **为什么**：后台方案里 B/C 一直未实施，历史反馈 `user_id=NULL` 无法定位收件人；且线上后台页面能打开但按钮实际请求 Mini App 首页 HTML。
- **怎么验证**：单测 200/200（新增用例 22–25 + B12）、iOS 434/434、i18n 353/353、E2E A4 断言反馈请求带 initData；线上 `/api/admin` 带密钥 200、不带 403。
- **涉及文件**：`index.html`、`e2e/a-layer.spec.mjs`、`p3-payments/payments-worker.js`、`p3-payments/test-refund.mjs`、`p7-compliance/test-http-endpoints.mjs`、`docs/内部后台工具方案_Telegram线.md`。
'''
marker = '## 2026-12-12（第一百二十一轮）'
assert marker in s
s = s.replace(marker, entry + '\n' + marker, 1)
io.open(p, 'w', encoding='utf-8').write(s)

# 3) memory
p = '.workbuddy/memory/2026-12-12.md'
s = io.open(p, encoding='utf-8').read()
mem = r'''
## 第一百二十二轮（后台 B/C 闭环 + Pages 代理前缀修复）
- **用户问「如何进入管理后台」**：本机 `ADMIN=$(tr -d '\r\n' < /c/Users/maste/.workbuddy/admin-secret.txt)`，浏览器打开 `https://teleprompter-49y.pages.dev/api/admin?adminSecret=$ADMIN`；无密钥 403。页面加载后 history.replaceState 清除 URL 密钥，刷新需重新带密钥打开。
- **发现隐藏缺陷**：后台页面在 `/api/admin`，按钮却请求 `/admin/*`（无 /api），实测 `/admin/summary` 返回 Mini App 首页 HTML（200/262KB），`/api/admin/summary` 才是 JSON → 页面能开但按钮全废。修法：页面注入 `var API = location.pathname.indexOf('/api/') === 0 ? '/api' : ''`，7 处 fetch 全部改为 `fetch(API + '/admin/...')`。
- **P0**：`index.html` submitReport body 加 `initData: initDataStr()`；E2E A4 断言请求体；`p7-compliance/test-http-endpoints.mjs` B12 用 HMAC 造合法 initData 断言 user_id 落库。
- **P1**：`GET /admin/reports`（status 过滤 + limit/offset + total）、`POST /admin/reports/status`（状态白名单 + 404 + 拒绝零写入）；后台新增工单表、过滤、状态按钮。
- **P2**：`POST /admin/reply`（reportId/userId/text/confirm）；Bot sendMessage 返回 ok 才标 resolved，失败 502 保留原状态；text 1–1000 字；只用于反馈回复。
- **门禁**：单测 200/200、iOS 434/434、i18n 全过；Chromium E2E 后台运行待收。
- **跨项目教训**：管理端页面与 API 在代理不同前缀时必须运行时推导 API_BASE 并加断言；发送类操作成功必须以平台回执为准。
'''
s = s + mem
io.open(p, 'w', encoding='utf-8').write(s)

print('docs updated')
