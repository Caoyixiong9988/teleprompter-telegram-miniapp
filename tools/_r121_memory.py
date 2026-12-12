import io

p = '.workbuddy/memory/2026-12-12.md'
s = io.open(p, encoding='utf-8').read()
entry = """

## 第一百二十一轮（多笔退款逐笔核对 + 受理文案 hardening）
- **用户两问**：① 11-30 月付、12-11 年付、12-12 16:18 月付三次购买三次申请退款，Telegram 星星流水只退一次；② 18:28 再买 1⭐ 月付并申请退款后 Star 未退回、Pro 仍有效、期限显示 2027-01-11。
- **取证**：D1 `payments_stars` 4 笔（前三笔 refunded，第 4 笔 completed）；`users_pro` 只剩第 4 笔 `stxWFfU2F…IjeT`，`expires_at=1799663283387`=2027-01-11 18:28（与截图一致）；`refund_requests#11`（18:28:29，bot）pending。前两笔退款审计 `source=user_confirmed`（r114 认账，**当时没调 Bot API，平台从未真退这 2 星**），第 3 笔 `source=admin`（r119 真退 16:32 +1⭐）。所以「三次申请只退一次」是平台事实。
- **处置**：`wrangler d1 export --remote --output output/r121-before.sql`（49290 字节）→ `POST /api/admin/refund`（Pages 同源代理 + x-admin-secret + chargeId）→ `ok:true, stars:1, proRevoked:true, forced:false`。幂等复测 409 `already_refunded`。终态：4 笔全 refunded、users_pro=0、refunds=4、refund_requests#11=done。
- **网络坑**：POST /api/admin/refund 前两次超时/连接重置（GET /api/health 3/3 200、POST /api/admin/reconcile 200），第 3 轮 attempt2 成功。**超时必须先查 D1 确认未落账，再重试**。
- **代码 hardening**：`payments-worker.js` paysupport 四类回执全部显式「尚未退款 / Stars 未退回 / Pro 仍有效 / 管理员执行后才到账」；`index.html` 七语 `proRefundGuide` 同口径；`test-payments.mjs` 三条新断言；`verify-ios-editor.mjs` 七语语义守卫（434 项）。
- **文档**：手册 §8.100 + CHANGELOG r121 + 本条。跨项目教训：本地账本写 refunded 必须对应真实平台退款，历史认账要明确告诉用户「Stars 未退回」。
- **门禁**：单测 195/195、iOS 434/434、i18n 全过、Chromium E2E 全量（尾部见本条追加）。价格未动，月付仍临时 1⭐。
"""
s = s.rstrip() + '\n' + entry
io.open(p, 'w', encoding='utf-8').write(s)

p2 = '.workbuddy/memory/MEMORY.md'
s2 = io.open(p2, encoding='utf-8').read()
line = '- **退款受理≠到账（r119/r121 两次复现）**：`/paysupport` 只写 `refund_requests` 不改资金/权益，真退必须 `/admin/refund`（Bot API ok 后才撤 Pro）。回执必须显式「尚未退款、Stars 未退回、Pro 仍有效」。**本地账本写 `refunded` 必须对应真实平台退款**；历史 `user_confirmed` 认账只撤权益不产生资金流，必须向用户明说 Stars 未退。多笔购买逐笔按 charge_id 退款；端点超时先查 D1 再决定是否重试（详见手册 §8.98/§8.100）。\n'
s2 = s2.rstrip() + '\n' + line
io.open(p2, 'w', encoding='utf-8').write(s2)
print('memory updated')
