import io

p = 'p3-payments/test-payments.mjs'
s = io.open(p, encoding='utf-8').read()

# 1) fetch stub: refundStarPayment
old = """    if (typeof url === 'string' && url.includes('getStarTransactions')) {
      return { ok: true, json: async () => starTransactions };
    }
"""
new = """    if (typeof url === 'string' && url.includes('getStarTransactions')) {
      return { ok: true, json: async () => starTransactions };
    }
    if (typeof url === 'string' && url.includes('refundStarPayment')) {
      refundApiCalls.push(JSON.parse((opts && opts.body) || '{}'));
      if (refundApiThrows) throw new Error('refund network down');
      return { ok: true, json: async () => refundApiResponse };
    }
"""
assert old in s
s = s.replace(old, new)

old = """const sentMessages = [];
let starTransactions = { ok: true, result: { transactions: [] } };
"""
new = """const sentMessages = [];
let starTransactions = { ok: true, result: { transactions: [] } };
const refundApiCalls = [];
let refundApiThrows = false;
let refundApiResponse = { ok: true, result: true };
"""
assert old in s
s = s.replace(old, new)

# 2) c2: no order -> no auto refund
old = """test('c2) 一百一十轮：/start paysupport 退款申请回受理确认，绝不自动退款', async () => {"""
new = """test('c2) r123：/start paysupport 无订单时不退款，明确说明未找到可退订单', async () => {"""
assert old in s
s = s.replace(old, new)
old = """  assert.equal(sentMessages.length, 1, '给用户回一条受理确认');
  assert.match(sentMessages[0].body.text, /refund request received/i);
  assert.equal(ENV.DB.paymentCount(), beforeCount, '不得产生任何支付/退款账本写入');
"""
new = """  assert.equal(sentMessages.length, 1, '给用户回一条说明');
  assert.match(sentMessages[0].body.text, /No refundable order|未找到属于当前账号的可退款订单/);
  assert.doesNotMatch(sentMessages[0].body.text, /refund request received|退款申请已收到/);
  assert.equal(d.refundCompleted, false, '无订单必须不退款');
  assert.equal(ENV.DB.paymentCount(), beforeCount, '不得产生任何支付/退款账本写入');
  assert.equal(refundApiCalls.length, 0, '无订单绝不调 Bot 退款 API');
"""
assert old in s
s = s.replace(old, new)

# 3) c3: auto-refund success
old = """test('c3) 一百一十一轮：paysupport 带 chargeId → 写申请单、回执绑定订单、日期为北京时间', async () => {"""
new = """test('c3) r123：paysupport 带 chargeId → 自动审核、即时退款、即时撤 Pro', async () => {"""
assert old in s
s = s.replace(old, new)
old = """  assert.equal(d.refund_support, true);
  assert.equal(d.chargeId, chargeId);
  assert.equal(d.refundRequestRecorded, true);
  assert.equal(ENV.DB.refundRequests().length, 1);
  assert.equal(ENV.DB.refundRequests()[0].charge_id, chargeId);
  assert.equal(ENV.DB.refundRequests()[0].product_id, 'pro_year');
  assert.match(sentMessages[0].body.text, /退款申请已收到|Refund request received/);
  assert.match(sentMessages[0].body.text, /尚未退款|not a completed refund/,
    'r121：申请回执必须显式声明尚未退款，避免用户把受理当到账');
  assert.match(sentMessages[0].body.text, /Stars 未退回|Stars have NOT been returned/,
    'r121：申请回执必须显式声明 Stars 未退回');
  assert.doesNotMatch(sentMessages[0].body.text, /有效期至|valid until|2027/,
    '申请受理回执不能再展示退款前的 Pro 到期日');
  assert.equal(ENV.DB.paymentCount() >= 1, true, '申请不等于退款，不产生支付/退款账本写入');
  assert.equal(ENV.DB.refunds().length, 0);
"""
new = """  assert.equal(d.refund_support, true);
  assert.equal(d.chargeId, chargeId);
  assert.equal(d.refundCompleted, true, 'r123：有订单必须即时退款');
  assert.equal(d.refundRequestRecorded, true);
  assert.equal(ENV.DB.refundRequests().length, 1);
  assert.equal(ENV.DB.refundRequests()[0].charge_id, chargeId);
  assert.equal(ENV.DB.refundRequests()[0].product_id, 'pro_year');
  assert.equal(ENV.DB.refundRequests()[0].source, 'bot_auto');
  assert.equal(ENV.DB.refundRequests()[0].status, 'done', '退款完成后申请单必须结案');
  assert.match(sentMessages[0].body.text, /退款已自动审核通过并立即执行|Refund approved and completed/);
  assert.match(sentMessages[0].body.text, /Stars 已退回|Stars for order/);
  assert.doesNotMatch(sentMessages[0].body.text, /尚未退款|not a completed refund|Stars 未退回/);
  assert.doesNotMatch(sentMessages[0].body.text, /有效期至|valid until|2027/);
  assert.equal(ENV.DB.paymentStatus(chargeId), 'refunded', '支付行同步标记退款');
  assert.equal(ENV.DB.refunds().length, 1, '即时退款必须写入审计');
  assert.equal(ENV.DB.refunds()[0].source, 'auto_bot');
  assert.equal(refundApiCalls.length, 1);
  assert.equal(refundApiCalls[0].telegram_payment_charge_id, chargeId);
  // 14 天窗口内即时退款后，pro-status 必须降级
  const ps = await worker.fetch(new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(await signInitData(BOT_TOKEN, 888888))), ENV);
  assert.equal((await ps.json()).pro, false, '退款后 Pro 必须立即关闭');
"""
assert old in s
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('payment tests patched')
