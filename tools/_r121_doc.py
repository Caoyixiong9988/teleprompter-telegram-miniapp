import io

p = 'docs/Playwright测试矩阵与执行手册.md'
s = io.open(p, encoding='utf-8').read()

section = """

### 8.100 退款受理文案 hardening + 多笔订单逐笔退款（r121，2026-12-12）

**用户两问**：① 11-30 月付、12-11 年付、12-12 上午月付共三次购买并三次申请退款，Telegram 星星流水只显示退回一次；② 18:28 再次购买并申请退款后，Star 未退回、Pro 仍有效、期限仍显示 2027-01-11。

**取证结论（生产 D1 + 平台流）**：`payments_stars` 共 4 笔（11-30 月付 / 12-11 年付 / 12-12 16:18 月付 / 12-12 18:28 月付），**前三笔均已 refunded**（第 1/2 笔 source=user_confirmed 历史认账，第 3 笔 r119 真实退款），第 4 笔仍 `completed`；`users_pro` 只剩第 4 笔且 `expires_at=1799663283387`（2027-01-11 18:28，与截图完全一致）；`refund_requests#11`（18:28:29，source=bot）仍 pending。说明：①「三次退款只退一次」不是平台吞钱——两次历史退款在更早的 r114 已按用户确认认账落库，另一次是 r119 真退，平台侧本就只有一笔真实资金退回；② 18:28 那笔只是「申请受理」，无人执行 `/admin/refund`，所以 Star 未退、Pro 未撤、期限仍在。

**处置**：先 `wrangler d1 export --remote` 备份 `output/r121-before.sql`（49290 字节），再 `POST /api/admin/refund` 对第 4 笔 charge 执行真退款 → `ok:true, stars:1, proRevoked:true, forced:false`；随后重复请求正确返回 409 `already_refunded`（幂等有效，未重复扣款/退款）。终态：`payments_stars` 4 笔全 refunded、`users_pro=0`、`refunds=4`（新增 source=admin, order_short=stxWFfU2…IjeT）、`refund_requests#11=done`。跨境网络对 POST 出现超时/连接重置（GET /api/health 3/3 200，POST /api/admin/reconcile 200），重试第 2 次成功——**遇到超时必须先查 D1 再决定是否重试，不能盲连续点**。

**代码 hardening**：`paysupport` 四类回执全部显式写明「尚未退款 / Stars 未退回 / Pro 仍有效 / 管理员执行后才到账」，中英双语句式；`index.html` 七语 `proRefundGuide` 同步强调「提交申请≠退款」。测试：`test-payments.mjs` 回执新增「尚未退款 / not a completed refund / Stars have NOT been returned」三条断言；`verify-ios-editor.mjs` 新增七语退款引导语义守卫。

**跨项目硬规则**：① 退款类 bot 回执禁止只写「已收到申请」，必须把「钱没退、权益没关、谁来执行」写进同一句话，否则每次都要重演 debug；② 一笔购买对应一笔 charge_id，**多笔订单必须逐笔退款**，不能用「最近一次」概括，历史认账与平台真实退款要在 `refunds.source` 上区分（user_confirmed vs admin）；③ 退款端点超时后先查权威账本（D1 支付行状态 + refunds + users_pro），确认未落账才重试，幂等键是 charge_id；④ Pro 的有效期只是权益展示，退款是否成功以服务端账本 + 平台交易流为准，重开 Mini App 由 `/payments/pro-status` 触发降级。

**Playwright / iOS 复用点**：E2E 不碰真实资金；本轮把「文案必须显式声明未退款」下沉为 Node 单测正则 + iOS 源码守卫（七语正则），比让 Playwright 点 Bot 回执更稳定。退款幂等与多笔逐笔退款由 `test-refund.mjs` / `test-payments.mjs` 覆盖。
"""

anchor = '\n### 8.99 内部后台工具：核心已实施清单 + 手动调整订购期限（r120）'
idx = s.index(anchor)
# insert 8.100 after 8.99 block: append at end
s = s.rstrip() + '\n' + section
io.open(p, 'w', encoding='utf-8').write(s)

head_old = '> 最后更新：2026-12-12（§8.99 后台管理工具：核心已实施 + 手动调整订购期限）'
head_new = '> 最后更新：2026-12-12（§8.100 退款受理文案 hardening + 多笔订单逐笔退款）'
assert head_old in s
s = s.replace(head_old, head_new)
io.open(p, 'w', encoding='utf-8').write(s)
print('manual 8.100 appended')
