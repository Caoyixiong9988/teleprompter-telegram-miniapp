import io
p = 'docs/内部后台工具方案_Telegram线.md'
s = io.open(p, encoding='utf-8').read()

repls = [
    ('> 版本 v1.1 · 2026-12-12 · 状态：**核心已实施并上线**（A 订阅视图 / D 退款 / 订购期限手动调整）；B 反馈工单与 C 客服回复仍未实施。',
     '> 版本 v1.2 · 2026-12-12 · 状态：**A/B/C/D 全量已实施并上线**（A 订阅视图 / A+ 订购期限手动调整 / B 反馈工单 / C 客服回复 / D 退款）。'),
    ('| B | 查看用户反馈/举报 | 列表 + 详情 + 状态流转（pending→reviewed→resolved/rejected） | ❌ 未实施，仍需手动 `wrangler d1 execute ... SELECT * FROM reports` |',
     '| B | 查看用户反馈/举报 | 列表 + 详情 + 状态流转（pending→reviewed→resolved/rejected） | ✅ 已上线（r122）：`/admin/reports` + 后台「用户反馈 / 举报工单」表 |'),
    ('| C | 客服沟通 | 针对某条反馈，回复到提交用户；或按 user_id 主动发消息 | ❌ 未实施（P0 的反馈 initData 也尚未补） |',
     '| C | 客服沟通 | 针对某条反馈，回复到提交用户；或按 user_id 主动发消息 | ✅ 已上线（r122）：`/admin/reply`，Bot 发送成功才标 resolved；内部群通知仍未做 |'),
    ('| 反馈 userId | ❌ 后端已支持从 initData 解析并记录；但**前端提交时未带 initData**，导致实际库里 `user_id=NULL`（用户实测那条即如此） | 前端 `index.html` 反馈提交；后端 `p7-compliance/compliance-worker.js` `handleReport()` |',
     '| 反馈 userId | ✅ r122 前端已补 `initData`，后端验签后落 `reports.user_id`；历史那条 `NULL` 无法追溯 | 前端 `index.html` `submitReport()`；后端 `p7-compliance/compliance-worker.js` `handleReport()` |'),
    ('**结论（更新）**：A / A+ / D 已上线；B / C 及其前置（反馈 initData）仍未做。B/C 的关键前置缺口不变——反馈没带 initData，userId 落空，客服无法定位收件人。',
     '**结论（更新 v1.2）**：A / A+ / B / C / D 全部已上线。B/C 的前置「反馈带 initData」于 r122 修复，新提交的反馈可定位收件人；历史 `user_id=NULL` 的反馈仍无法追溯。'),
    ('### ❌ P0（未做）— 打通客服回复的前提',
     '### ✅ 已完成 — P0 反馈 initData 前置（r122）'),
    ('1. **前端补 initData**：反馈 POST body 加 `initData: (window.Telegram?.WebApp?.initData || \'\')`。后端 `handleReport()` 已支持解析，**无需改后端**。',
     '1. **前端补 initData（已做）**：`submitReport()` body 加 `initData: initDataStr()`。后端 `handleReport()` 验签后落 `reports.user_id`。'),
    ('   - 验证：提交一条反馈 → 查 `reports` 表 `user_id` 非空。门禁：七语、E2E（不新增文案，仅 body 字段）。',
     '   - 验证：E2E A4 断言请求体带 initData；`test-http-endpoints.mjs` B12 HMAC 构造合法 initData，断言落库 user_id。'),
    ('### ❌ P1（未做）— 后台 B 视图',
     '### ✅ 已完成 — P1 后台 B 视图（r122）'),
    ('2. **新增只读 API**（均在 `payments-worker.js`，沿用 `requireAdmin`）：',
     '2. **新增 API**（均在 `payments-worker.js`，沿用 `requireAdmin`）：'),
    ('### ❌ P2（未做）— 客服沟通',
     '### ✅ 已完成 — P2 客服沟通（r122）'),
    ('- ❌ 待验：用户在 Mini App 提交反馈 → 后台 `reports.user_id` 是否成功带上（P0 的核心验证点）。\n- ❌ 待验：Bot `sendMessage` 到该 user_id 是否可达（取决于用户与 Bot 的对话状态）；不可达时后台提示是否清晰。',
     '- ✅ 单元已验：合法 initData → `reports.user_id` 落库（B12）；后台 `/admin/reports` 过滤/分页/状态流转（test-refund 22/23）。\n- ⏳ 真机待验：用户在 Mini App 提交反馈 → 后台 `reports.user_id` 是否非空；Bot `sendMessage` 到该 user_id 是否可达（取决于用户与 Bot 对话状态）；不可达时后台错误提示是否清晰。'),
    ('| 反馈工单 Tab | ❌ 未实施 | 仍需手工 D1 查询 |\n| 客服回复 / 内部群通知 | ❌ 未实施 | 无 `/admin/reply` |\n| 反馈 initData 前置 | ❌ 未实施 | 历史 `reports.user_id=NULL` |',
     '| 反馈工单 Tab | ✅ 已上线（r122） | `/admin/reports` + `/admin/reports/status` + 后台表格 |\n| 客服回复 | ✅ 已上线（r122） | `/admin/reply`，Bot 成功才标 resolved；内部群通知仍未做 |\n| 反馈 initData 前置 | ✅ 已上线（r122） | 前端 `submitReport` 带 initData，B12 单测断言落库 |'),
]
for old, new in repls:
    assert old in s, 'not found: ' + old[:70]
    s = s.replace(old, new)

s = s.replace(
    '**Play 线提醒**：以上全部是 Telegram Stars 口径。',
    '### ✅ r122 补充：Pages 同源代理前缀陷阱\n后台页面挂在 `/api/admin`，页面内按钮却曾请求 `/admin/*`（无 `/api`），实测该路径返回 Mini App 首页 HTML 而非 JSON，导致页面能开、按钮全废。修法：页面注入 `var API = location.pathname.indexOf(\'/api/\') === 0 ? \'/api\' : \'\';`，所有 fetch 用 `API + \'/admin/...\'`，Worker 直开 `/admin` 与 Pages `/api/admin` 都兼容（test-refund 25 断言）。**跨项目规则：代理路径下的管理页必须运行时推导 API 前缀。**\n\n**Play 线提醒**：以上全部是 Telegram Stars 口径。'
)
io.open(p, 'w', encoding='utf-8').write(s)
print('admin doc upgraded to v1.2')
