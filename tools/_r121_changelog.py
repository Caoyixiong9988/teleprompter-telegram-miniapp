import io

p = 'CHANGELOG.md'
s = io.open(p, encoding='utf-8').read()
anchor = '## 2026-12-12（第一百二十轮）feat/docs — 后台管理核心实施清单 + 手动调整订购期限'
entry = """## 2026-12-12（第一百二十一轮）fix — 多笔订单逐笔退款 + 退款受理文案 hardening

- **现象 1**：11-30 月付、12-11 年付、12-12 16:18 月付共三次购买且三次申请退款，Telegram 星星流水只显示退回一次。
- **根因 1（历史认账口径）**：11-30 与 12-11 两笔在 r114 已按用户确认以 `source=user_confirmed` 写入 `refunds` 并把支付行标 `refunded`，**但当时未调用 `refundStarPayment`，平台从未真的退回这 2 颗 Star**；只有 16:18 那笔在 r119 真退。用户看到「只退一次」是准确的平台事实，不是平台吞钱。
- **现象 2 / 根因 2**：18:28 再次购买 1⭐ 并点退款，回执「申请已收到」但 Star 未退、Pro 仍有效、期限 2027-01-11。生产 D1 确认该笔 `payments_stars#4=completed`、`users_pro` 仍持有、`refund_requests#11=pending`——Bot 只写申请单，无人执行 `/admin/refund`。
- **处置**：先备份生产 D1（`output/r121-before.sql`，49290 字节），再 `POST /api/admin/refund` 对第 4 笔真实退款 → `ok:true, stars:1, proRevoked:true`。幂等复测返回 409 `already_refunded`，未重复退款。终态：`payments_stars` 4 笔全 refunded、`users_pro=0`、`refunds=4`、`refund_requests#11=done`。
- **文案 hardening**：`paysupport` 四类回执全部显式写明「尚未退款 / Stars 未退回 / Pro 仍有效 / 管理员执行后才到账」；`index.html` 七语 `proRefundGuide` 强调「提交申请≠退款」。
- **验证**：`test-payments.mjs` 新增三条回执语义断言；`verify-ios-editor.mjs` 新增七语退款引导守卫。全量单测 195/195、iOS 守卫 434/434、i18n 全过。
- **文档**：跨项目手册新增 §8.100（多笔逐笔退款 + 本地账本写 refunded 必须对应真实平台退款 + 超时先查账再重试）。
- **涉及文件**：`p3-payments/payments-worker.js`、`p3-payments/test-payments.mjs`、`index.html`、`verify-ios-editor.mjs`、`docs/Playwright测试矩阵与执行手册.md`。

"""
assert anchor in s, 'anchor not found'
s = s.replace(anchor, entry + anchor, 1)
io.open(p, 'w', encoding='utf-8').write(s)
print('changelog entry prepended')
