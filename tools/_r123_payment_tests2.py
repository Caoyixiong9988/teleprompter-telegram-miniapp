import io

p = 'p3-payments/test-payments.mjs'
s = io.open(p, encoding='utf-8').read()

# sentMessages[0] 是 notifyRefundCompleted 的完成通知，[1] 才是主回执；改用 last。
old = """  assert.match(sentMessages[0].body.text, /退款已自动审核通过并立即执行|Refund approved and completed/);
  assert.match(sentMessages[0].body.text, /Stars 已退回|Stars for order/);
  assert.doesNotMatch(sentMessages[0].body.text, /尚未退款|not a completed refund|Stars 未退回/);
  assert.doesNotMatch(sentMessages[0].body.text, /有效期至|valid until|2027/);
"""
new = """  const mainReply = sentMessages[sentMessages.length - 1].body.text;
  assert.match(mainReply, /退款已自动审核通过并立即执行|Refund approved and completed/);
  assert.match(mainReply, /Stars 已退回|Stars for order/);
  assert.doesNotMatch(mainReply, /尚未退款|not a completed refund|Stars 未退回/);
  assert.doesNotMatch(mainReply, /有效期至|valid until|2027/);
"""
assert old in s
s = s.replace(old, new)

# c3 在共享 ENV.DB 里留下了一笔退款审计；测试 f 用相对计数。
old = """test('f) 一百一十一轮：Telegram 外部退款对账 → 精确撤销该 charge 的 Pro，退款记录带订单身份', async () => {
  sentMessages.length = 0;
  const chargeId = 'charge_r111_external_refund_xyz';"""
if old not in s:
    old = """test('f) 一百一十一轮：Telegram 外部退款对账 → 精确撤销该 charge 的 Pro，退款记录带订单身份', async () => {
  sentMessages.length = 0;
"""
new = """test('f) 一百一十一轮：Telegram 外部退款对账 → 精确撤销该 charge 的 Pro，退款记录带订单身份', async () => {
  sentMessages.length = 0;
  const refundsBefore = ENV.DB.refunds().length; // r123: c3 的即时退款也写入审计
"""
assert old in s
s = s.replace(old, new, 1)
# 上一步若匹配的是较短串，需要补回 chargeId 行（原串较长时未被替换）
if "const chargeId = 'charge_r111_external_refund_xyz';" not in s:
    s = s.replace("  const refundsBefore = ENV.DB.refunds().length; // r123: c3 的即时退款也写入审计\n  const chargeId",
                  "  const refundsBefore = ENV.DB.refunds().length; // r123: c3 的即时退款也写入审计\n  const chargeId")

old = """  const rec = ENV.DB.refunds();
  assert.equal(rec.length, 1);
  assert.equal(rec[0].tg_payment_charge_id, chargeId);
  assert.equal(rec[0].product_id, 'pro_month');
  assert.equal(rec[0].source, 'telegram_reconcile');
  assert.equal(rec[0].order_short, chargeId.slice(0, 8) + '…' + chargeId.slice(-4));
"""
new = """  const rec = ENV.DB.refunds();
  assert.equal(rec.length, refundsBefore + 1);
  const mine = rec.find(function (x) { return x.tg_payment_charge_id === chargeId; });
  assert.ok(mine, '外部退款必须写入本 charge 的审计');
  assert.equal(mine.product_id, 'pro_month');
  assert.equal(mine.source, 'telegram_reconcile');
  assert.equal(mine.order_short, chargeId.slice(0, 8) + '…' + chargeId.slice(-4));
"""
assert old in s
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('patched')
