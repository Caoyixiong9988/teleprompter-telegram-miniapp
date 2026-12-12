import io

p = 'docs/Playwright测试矩阵与执行手册.md'
s = io.open(p, encoding='utf-8').read()

old = '说明：①「三次退款只退一次」不是平台吞钱——两次历史退款在更早的 r114 已按用户确认认账落库，另一次是 r119 真退，平台侧本就只有一笔真实资金退回；② 18:28 那笔只是「申请受理」，无人执行 `/admin/refund`，所以 Star 未退、Pro 未撤、期限仍在。'

new = ('说明：①「三次购买三次申请只退一次」是**历史认账口径**造成的——11-30 与 12-11 两笔在 r114 按用户当时确认以 '
       '`source=user_confirmed` 写进 `refunds` 并把支付行标 `refunded`，但**当时并未调用 `refundStarPayment`，Telegram 从未真的退回这 2 颗 Star**；'
       '只有 12-12 16:18 那笔是 r119 通过 `/admin/refund` 真实退款（16:32 +1⭐）。所以用户看到「三次申请只退一次」是准确的平台事实。'
       '② 18:28 那笔只是「申请受理」（`refund_requests#11=pending`），无人执行 `/admin/refund`，所以 Star 未退、Pro 未撤、期限仍在。')

assert old in s, 'anchor not found'
s = s.replace(old, new)

old2 = ('**跨项目硬规则**：① 退款类 bot 回执禁止只写「已收到申请」，必须把「钱没退、权益没关、谁来执行」写进同一句话，否则每次都要重演 debug；'
        '② 一笔购买对应一笔 charge_id，**多笔订单必须逐笔退款**，不能用「最近一次」概括，历史认账与平台真实退款要在 `refunds.source` 上区分（user_confirmed vs admin）；'
        '③ 退款端点超时后先查权威账本（D1 支付行状态 + refunds + users_pro），确认未落账才重试，幂等键是 charge_id；'
        '④ Pro 的有效期只是权益展示，退款是否成功以服务端账本 + 平台交易流为准，重开 Mini App 由 `/payments/pro-status` 触发降级。')

new2 = ('**跨项目硬规则**：① 退款类 bot 回执禁止只写「已收到申请」，必须把「钱没退、权益没关、谁来执行」写进同一句话，否则每次都要重演 debug；'
        '② 一笔购买对应一笔 charge_id，**多笔订单必须逐笔退款**，不能用「最近一次」概括；'
        '**本地账本写 `refunded` 必须对应一次真实的平台退款**，历史 `user_confirmed` 认账只撤权益、不产生资金流，必须向用户明说「Stars 未退回」，否则用户数平台流水时必然对不上（本次第①问的根因）；'
        '③ 退款端点超时后先查权威账本（D1 支付行状态 + refunds + users_pro），确认未落账才重试，幂等键是 charge_id；'
        '④ Pro 的有效期只是权益展示，退款是否成功以服务端账本 + 平台交易流为准，重开 Mini App 由 `/payments/pro-status` 触发降级。')

assert old2 in s, 'hard rule anchor not found'
s = s.replace(old2, new2)
io.open(p, 'w', encoding='utf-8').write(s)
print('8.100 refined')
