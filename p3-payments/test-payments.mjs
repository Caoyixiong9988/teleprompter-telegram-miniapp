/**
 * test-payments.mjs — P3 本地测试（无需 Cloudflare）
 * 运行：node --test p3-payments/test-payments.mjs
 *
 * 覆盖（对应任务 5 条断言）：
 *   a) 成功支付 → 记录 + 正确发放积分（core 级 + worker 级）
 *   b) 重复 tg_payment_charge_id → 不二次发放（幂等）
 *   c) pre_checkout_query → 应答 answerPreCheckoutQuery ok
 *   d) 未授权 webhook（缺/错 secret）→ 401；/payments/verify 缺 ADMIN_SECRET → 403
 *   e) /invoice 与 /history 使用非法 initData → 401
 *   附加：未知商品不发放；/invoice 合法 → 返回发票链接（stub Bot API）
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { processSuccessfulPayment, STARS_PRODUCTS } from './payments-core.js';
import { InMemoryPaymentsStore } from './inmemory-payments-store.js';
import worker from './payments-worker.js';

const BOT_TOKEN = 'TEST_BOT_TOKEN:abc';
const ADMIN_SECRET = 'super-secret';
const WEBHOOK_SECRET = 'webhook-secret-xyz';

// ── 签发合法 initData（复用与 verify.js 一致的算法）──
async function signInitData(botToken, userId) {
  const params = new URLSearchParams();
  params.set('user', JSON.stringify({ id: userId, first_name: 'Tester' }));
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('query_id', 'test-q');
  const keys = Array.from(params.keys()).sort();
  const dataCheckString = keys.map((k) => k + '=' + params.get(k)).join('\n');
  const enc = (s) => new TextEncoder().encode(s);
  const k1 = await crypto.subtle.importKey('raw', enc('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = new Uint8Array(await crypto.subtle.sign('HMAC', k1, enc(botToken)));
  const k2 = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k2, enc(dataCheckString)));
  const hash = Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
  params.set('hash', hash);
  return params.toString();
}

// ── 模拟 D1（prepare/bind/run/first/all/batch + 唯一约束 + 事务回滚）──
function makeMockDB() {
  const users = new Map();    // userId -> {balance,created_at,updated_at}
  const ledger = [];          // {id,user_id,delta,reason,ref_type,ref_id,created_at}
  const payments = new Map(); // chargeId -> row
  const usersPro = new Map(); // userId -> pro row（一百一十一轮对账测试用）
  const refunds = [];
  const refundRequests = [];
  const refundLinkTokens = new Map();
  let lid = 1, pid = 1, rid = 1;

  function exec(sql, p) {
    const r = {};
    if (sql.includes('INSERT INTO payments_stars')) {
      const [userId, chargeId, , stars, credits, , created_at, productId, expiresAt] = p;
      // 唯一约束：重复 charge_id 抛错（模拟 D1 UNIQUE 失败 → 整批回滚）
      if (payments.has(chargeId)) {
        throw new Error('UNIQUE constraint failed: payments_stars.tg_payment_charge_id');
      }
      payments.set(chargeId, {
        id: pid++, user_id: userId, tg_payment_charge_id: chargeId,
        provider: 'telegram_stars', stars, credits_granted: credits, status: 'completed', created_at,
        product_id: productId || null, expires_at: expiresAt || null,
      });
      r.changes = 1;
    } else if (sql.includes('INSERT INTO users_pro')) {
      const [userId, productId, chargeId, stars, expiresAt, createdAt] = p;
      const old = usersPro.get(String(userId));
      // r126：模拟 SQL 的「保留到期更晚的一笔」。短套餐不得覆盖长套餐的到期/商品/订单/购买时间。
      const keepOld = !!(old && sql.includes('CASE WHEN users_pro.expires_at > excluded.expires_at') &&
        Number(old.expires_at) > Number(expiresAt));
      usersPro.set(String(userId), keepOld ? Object.assign({}, old) : {
        user_id: String(userId), product_id: productId, charge_id: chargeId,
        stars, expires_at: expiresAt, created_at: createdAt,
      });
      r.changes = 1;
    } else if (sql.includes('FROM users_pro p')) {
      r.results = [...usersPro.values()].map(function (u) {
        const pay = payments.get(u.charge_id);
        return Object.assign({}, u, {
          purchased_at: pay ? pay.created_at : u.created_at,
          payment_product_id: pay ? pay.product_id : null,
          refunded: refunds.some((x) => x.tg_payment_charge_id === u.charge_id),
        });
      }).slice(0, p[0] || 100);
    } else if (sql.includes('DELETE FROM users_pro')) {
      for (const [uid, row] of usersPro) {
        if (row.charge_id === p[0]) { usersPro.delete(uid); r.changes = 1; break; }
      }
    } else if (sql.includes('FROM users_pro WHERE charge_id')) {
      r.row = [...usersPro.values()].find((x) => x.charge_id === String(p[0])) || null;
    } else if (sql.includes('FROM users_pro')) {
      const row = usersPro.get(String(p[0]));
      r.row = row || null;
    } else if (sql.includes('INSERT INTO refund_requests')) {
      const [userId, chargeId, productId, source, status, createdAt] = p;
      refundRequests.push({
        id: refundRequests.length + 1, user_id: String(userId), charge_id: String(chargeId),
        product_id: productId || null, source: source || 'bot', status: status || 'pending', created_at: createdAt,
      });
      r.changes = 1;
    } else if (sql.includes('INSERT INTO refund_link_tokens')) {
      const [token, userId, chargeId, productId, createdAt, expiresAt] = p;
      refundLinkTokens.set(String(token), {
        token: String(token), user_id: String(userId), charge_id: String(chargeId),
        product_id: productId || null, created_at: createdAt, expires_at: expiresAt,
      });
      r.changes = 1;
    } else if (sql.includes('SELECT token FROM refund_link_tokens')) {
      const [userId, chargeId, now] = p;
      const row = [...refundLinkTokens.values()].find(function (x) {
        return x.user_id === String(userId) && x.charge_id === String(chargeId) && x.expires_at > now;
      });
      r.row = row || null;
    } else if (sql.includes('FROM refund_link_tokens')) {
      r.row = refundLinkTokens.get(String(p[0])) || null;
    } else if (sql.includes('UPDATE refund_requests')) {
      for (const row of refundRequests) {
        if (row.charge_id === p[0] && row.status === 'pending') { row.status = 'done'; r.changes = 1; }
      }
    } else if (sql.includes('FROM refund_requests')) {
      r.results = refundRequests.slice().reverse().slice(0, p[0] || 50);
    } else if (sql.includes('INSERT INTO refunds')) {
      const [userId, chargeId, stars, creditsRevoked, proRevoked, forced, createdAt,
        productId, paymentCreatedAt, orderShort, source] = p;
      if (refunds.some((x) => x.tg_payment_charge_id === chargeId)) {
        throw new Error('UNIQUE constraint failed: refunds.tg_payment_charge_id');
      }
      refunds.push({
        id: rid++, user_id: String(userId), tg_payment_charge_id: String(chargeId), stars,
        credits_revoked: creditsRevoked, pro_revoked: proRevoked, forced, created_at: createdAt,
        product_id: productId || null, payment_created_at: paymentCreatedAt || null,
        order_short: orderShort || '', source: source || 'admin',
      });
      r.changes = 1;
    } else if (sql.includes('FROM refunds')) {
      const cid = p && typeof p[0] === 'string' && !Number.isInteger(p[0]) ? p[0] : '';
      r.results = cid
        ? refunds.filter((x) => x.tg_payment_charge_id === cid)
        : refunds.slice().reverse().slice(0, (p && p[0]) || 50);
      if (cid) r.row = r.results[0] || null;
    } else if (sql.includes("UPDATE payments_stars SET status = 'refunding'")) {
      // r123: 自动退款原子占位，仅 completed → refunding 抢到才算成功
      const row = payments.get(String(p[0]));
      if (row && row.status === 'completed') { row.status = 'refunding'; r.changes = 1; }
      else { r.changes = 0; }
    } else if (sql.includes("UPDATE payments_stars SET status = 'completed'")) {
      // r123: Bot API 失败归还占位
      const row = payments.get(String(p[0]));
      if (row && row.status === 'refunding') { row.status = 'completed'; r.changes = 1; }
      else { r.changes = 0; }
    } else if (sql.includes("UPDATE payments_stars SET status = 'refunded'")) {
      const row = payments.get(p[0]);
      if (row) { row.status = 'refunded'; r.changes = 1; }
    } else if (sql.includes('INSERT OR IGNORE INTO users_credits')) {
      const [userId, , ca, ua] = p;
      if (!users.has(userId)) users.set(userId, { balance: 0, created_at: ca, updated_at: ua });
      r.changes = 0;
    } else if (sql.includes('UPDATE users_credits')) {
      const [delta, ua, userId] = p;
      const row = users.get(userId);
      if (!row) { r.changes = 0; }
      else if (row.balance + delta < 0) { r.changes = 0; }
      else { row.balance += delta; row.updated_at = ua; r.changes = 1; }
    } else if (sql.includes('INSERT INTO credits_ledger')) {
      const [userId, delta, reason, refType, refId, ca] = p;
      ledger.push({ id: lid++, user_id: userId, delta, reason, ref_type: refType, ref_id: refId, created_at: ca });
      r.changes = 1;
    } else if (sql.includes('SELECT balance FROM users_credits')) {
      const row = users.get(p[0]);
      r.row = row ? { balance: row.balance } : null;
    } else if (sql.includes('FROM credits_ledger')) {
      const [userId, limit] = p;
      r.results = ledger.filter((x) => x.user_id === userId).sort((a, b) => b.id - a.id).slice(0, limit);
    } else if (sql.includes('COUNT(*)')) {
      r.row = { c: payments.size };
    } else if (sql.includes('FROM payments_stars WHERE user_id')) {
      const [userId, limit] = p;
      r.results = [...payments.values()].filter((x) => x.user_id === userId).sort((a, b) => b.id - a.id).slice(0, limit);
    } else if (sql.includes('SELECT tg_payment_charge_id, product_id FROM payments_stars')) {
      const uid = p[0] ? String(p[0]) : '';
      r.results = [...payments.values()]
        .filter((x) => x.status !== 'refunded' && (!uid || String(x.user_id) === uid))
        .map((x) => ({ tg_payment_charge_id: x.tg_payment_charge_id, product_id: x.product_id || null }));
    } else if (sql.includes('SELECT tg_payment_charge_id, product_id, created_at FROM payments_stars')) {
      const [uid, since] = p;
      const row = [...payments.values()]
        .filter((x) => String(x.user_id) === String(uid) && x.status === 'completed' &&
          Number(x.created_at) >= Number(since) && String(x.product_id || '').startsWith('pro_'))
        .sort((a, b) => Number(b.created_at) - Number(a.created_at))[0] || null;
      r.row = row ? {
        tg_payment_charge_id: row.tg_payment_charge_id,
        product_id: row.product_id || '', created_at: row.created_at,
      } : null;
    } else if (sql.includes('FROM payments_stars WHERE tg_payment_charge_id')) {
      r.row = payments.get(String(p[0])) || null;
    } else if (sql.includes('FROM payments_stars')) {
      const [limit] = p;
      r.results = [...payments.values()].sort((a, b) => b.id - a.id).slice(0, limit);
    } else {
      r.changes = 0;
    }
    return r;
  }

  function prepare(sql) {
    const stmt = {
      sql,
      args: [],
      bind(...args) { this.args = args; return this; },
      async run() { return { meta: { changes: exec(this.sql, this.args).changes || 0 } }; },
      async first() { const r = exec(this.sql, this.args); return r.row ?? null; },
      async all() { const r = exec(this.sql, this.args); return { results: r.results ?? [] }; },
      _exec() { return exec(this.sql, this.args); },
    };
    return stmt;
  }

  function snapshot() {
    return {
      users: structuredClone(users),
      ledger: structuredClone(ledger),
      payments: structuredClone(payments),
      usersPro: structuredClone(usersPro),
      refunds: structuredClone(refunds),
      refundRequests: structuredClone(refundRequests),
      refundLinkTokens: structuredClone(refundLinkTokens),
      lid, pid, rid,
    };
  }
  function restore(s) {
    // 用新引用替换，使闭包内后续读取看到回滚后的状态
    users.clear(); ledger.length = 0; payments.clear();
    usersPro.clear(); refunds.length = 0; refundRequests.length = 0; refundLinkTokens.clear();
    for (const [k, v] of s.users) users.set(k, v);
    for (const v of s.ledger) ledger.push(v);
    for (const [k, v] of s.payments) payments.set(k, v);
    for (const [k, v] of s.usersPro) usersPro.set(k, v);
    for (const v of s.refunds) refunds.push(v);
    for (const v of s.refundRequests) refundRequests.push(v);
    for (const [k, v] of s.refundLinkTokens) refundLinkTokens.set(k, v);
    lid = s.lid; pid = s.pid; rid = s.rid;
  }

  async function batch(stmts) {
    const snap = snapshot();
    try {
      const out = [];
      for (const s of stmts) out.push(s._exec());
      return out.map((r) => ({ meta: { changes: (r && r.changes) || 0 } }));
    } catch (e) {
      restore(snap);
      throw e;
    }
  }

  return {
    prepare,
    batch,
    // 测试用内省
    balance: (uid) => users.get(uid)?.balance ?? 0,
    paymentCount: () => payments.size,
    ledgerCount: () => ledger.length,
    hasPayment: (cid) => payments.has(cid),
    paymentStatus: (cid) => payments.get(cid)?.status || '',
    seedPro: (uid, row) => usersPro.set(String(uid), Object.assign({
      user_id: String(uid), product_id: 'pro_year', charge_id: 'seed_charge',
      stars: 4000, expires_at: Date.now() + 86400000, created_at: Date.now(),
    }, row)),
    refunds: () => refunds.slice(),
    refundRequests: () => refundRequests.slice(),
  };
}

const ENV = { DB: makeMockDB(), BOT_TOKEN, ADMIN_SECRET, WEBHOOK_SECRET };

// ── stub Bot API（createInvoiceLink）──
let realFetch;
const sentMessages = [];
let starTransactions = { ok: true, result: { transactions: [] } };
const refundApiCalls = [];
let refundApiThrows = false;
let refundApiResponse = { ok: true, result: true };
before(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (typeof url === 'string' && url.includes('createInvoiceLink')) {
      return {
        ok: true,
        json: async () => ({ ok: true, result: 'https://t.me/invoice/FAKE_LINK_123' }),
      };
    }
    if (typeof url === 'string' && url.includes('getStarTransactions')) {
      return { ok: true, json: async () => starTransactions };
    }
    if (typeof url === 'string' && url.includes('refundStarPayment')) {
      refundApiCalls.push(JSON.parse((opts && opts.body) || '{}'));
      if (refundApiThrows) throw new Error('refund network down');
      return { ok: true, json: async () => refundApiResponse };
    }
    if (typeof url === 'string' && url.includes('sendMessage')) {
      sentMessages.push({ url, body: JSON.parse((opts && opts.body) || '{}') });
      return { ok: true, json: async () => ({ ok: true, result: {} }) };
    }
    return realFetch(url, opts);
  };
});
after(() => {
  globalThis.fetch = realFetch;
});

// ════════════════════════════════════════════════════════
test('a) 核心：成功支付记录 + 正确发放积分', async () => {
  const s = new InMemoryPaymentsStore();
  const r = await processSuccessfulPayment(s, { userId: 'u_a', chargeId: 'c_a', stars: 200, productId: 'credits_pro' });
  assert.equal(r.ok, true);
  assert.equal(r.creditsGranted, STARS_PRODUCTS.credits_pro.credits); // 2400
  assert.equal(await s.getBalance('u_a'), 2400);
  const hist = await s.getPaymentHistory('u_a');
  assert.equal(hist.length, 1);
  assert.equal(hist[0].tg_payment_charge_id, 'c_a');
  assert.equal(hist[0].credits_granted, 2400);
});

test('b) 核心：重复 charge_id 不二次发放（幂等）', async () => {
  const s = new InMemoryPaymentsStore();
  await processSuccessfulPayment(s, { userId: 'u_b', chargeId: 'c_b', stars: 200, productId: 'credits_pro' });
  const r2 = await processSuccessfulPayment(s, { userId: 'u_b', chargeId: 'c_b', stars: 200, productId: 'credits_pro' });
  assert.equal(r2.ok, true);
  assert.equal(r2.duplicate, true);              // 命中幂等
  assert.equal(await s.getBalance('u_b'), 2400); // 余额未翻倍
  assert.equal((await s.getPaymentHistory('u_b')).length, 1);
});

test('b2) 核心：未知商品不发放积分', async () => {
  const s = new InMemoryPaymentsStore();
  const r = await processSuccessfulPayment(s, { userId: 'u_b2', chargeId: 'c_b2', stars: 10, productId: 'nope' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'unknown_product');
  assert.equal(await s.getBalance('u_b2'), 0);
});

test('a/b worker：成功支付记录并原子发积分；重复不二次发放', async () => {
  const upd = {
    update_id: 10,
    message: {
      from: { id: 777777 },
      successful_payment: {
        currency: 'XTR', total_amount: 200,
        telegram_payment_charge_id: 'charge_XYZ', invoice_payload: 'credits_pro',
      },
    },
  };
  const req = () => new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify(upd),
  });

  let r = await worker.fetch(req(), ENV);
  assert.equal(r.status, 200);
  let d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.creditsGranted, 2400);
  assert.equal(ENV.DB.balance('777777'), 2400);
  assert.equal(ENV.DB.paymentCount(), 1);

  // 重复投递同一 charge_id
  r = await worker.fetch(req(), ENV);
  assert.equal(r.status, 200);
  d = await r.json();
  assert.equal(d.duplicate, true);
  assert.equal(ENV.DB.balance('777777'), 2400); // 未翻倍
  assert.equal(ENV.DB.paymentCount(), 1);
});

test('c) worker：pre_checkout_query 应答 answerPreCheckoutQuery ok', async () => {
  const upd = { update_id: 2, pre_checkout_query: { id: 'pcq_1', currency: 'XTR', total_amount: 200, invoice_payload: 'credits_pro' } };
  const r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify(upd),
  }), ENV);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.method, 'answerPreCheckoutQuery');
  assert.equal(d.ok, true);
  assert.equal(d.pre_checkout_query_id, 'pcq_1');
});

test('c2) r123：/start paysupport 无订单时不退款，明确说明未找到可退订单', async () => {
  sentMessages.length = 0;
  const beforeCount = ENV.DB.paymentCount();
  const upd = {
    update_id: 9,
    message: {
      message_id: 1,
      chat: { id: 9283848039 },
      from: { id: 9283848039 },
      text: '/start paysupport',
    },
  };
  const r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify(upd),
  }), ENV);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.refund_support, true, '识别为退款支持命令');
  assert.equal(sentMessages.length, 1, '给用户回一条说明');
  assert.match(sentMessages[0].body.text, /No refundable order|未找到属于当前账号的可退款订单/);
  assert.doesNotMatch(sentMessages[0].body.text, /refund request received|退款申请已收到/);
  assert.equal(d.refundCompleted, false, '无订单必须不退款');
  assert.equal(ENV.DB.paymentCount(), beforeCount, '不得产生任何支付/退款账本写入');
  assert.equal(refundApiCalls.length, 0, '无订单绝不调 Bot 退款 API');
});

test('d) worker：未授权 webhook（缺/错 secret）→ 401', async () => {
  // 缺 secret
  let r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ update_id: 3 }),
  }), ENV);
  assert.equal(r.status, 401);

  // 错误 secret
  r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
    body: JSON.stringify({ update_id: 3 }),
  }), ENV);
  assert.equal(r.status, 401);
});

test('d2) worker：/payments/verify 缺 ADMIN_SECRET → 403；带正确 → 200', async () => {
  let r = await worker.fetch(new Request('https://x/payments/verify'), ENV);
  assert.equal(r.status, 403);

  r = await worker.fetch(new Request('https://x/payments/verify', { headers: { 'x-admin-secret': ADMIN_SECRET } }), ENV);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(typeof d.total, 'number');
});

test('e) worker：/invoice 与 /history 使用非法 initData → 401', async () => {
  const valid = await signInitData(BOT_TOKEN, 'u_e');

  // /invoice 篡改 initData
  let r = await worker.fetch(new Request('https://x/payments/invoice', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ initData: valid + 'X', productId: 'credits_pro' }),
  }), ENV);
  assert.equal(r.status, 401);

  // /history 篡改 initData（GET + query）
  r = await worker.fetch(new Request('https://x/payments/history?initData=' + encodeURIComponent(valid + 'X')), ENV);
  assert.equal(r.status, 401);
});

test('e2) worker：合法 initData 下单 /invoice → 返回发票链接（stub Bot API）', async () => {
  const valid = await signInitData(BOT_TOKEN, 'u_e2');
  const r = await worker.fetch(new Request('https://x/payments/invoice', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ initData: valid, productId: 'credits_starter' }),
  }), ENV);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.invoiceLink, 'https://t.me/invoice/FAKE_LINK_123');
  assert.equal(d.productId, 'credits_starter');
  assert.equal(d.stars, STARS_PRODUCTS.credits_starter.stars);
  assert.equal(d.credits, STARS_PRODUCTS.credits_starter.credits);
});

test('e3) worker：合法 initData 查 /history → 返回该用户支付记录', async () => {
  // 先走一次成功 webhook（777777 已有 1 笔）
  const upd = {
    update_id: 20, message: { from: { id: 777777 },
      successful_payment: { currency: 'XTR', total_amount: 500, telegram_payment_charge_id: 'charge_HIST', invoice_payload: 'credits_ultra' } },
  };
  await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify(upd),
  }), ENV);

  const valid = await signInitData(BOT_TOKEN, 777777);
  const r = await worker.fetch(new Request('https://x/payments/history?initData=' + encodeURIComponent(valid)), ENV);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.ok(d.history.length >= 2);
});

test('合规：payments-core 不导出任何 transfer / withdraw / 赌博 能力', async () => {
  const mod = await import('./payments-core.js');
  for (const banned of ['transfer', 'withdraw', 'payout', 'gamble', 'bet', 'predict', 'fortune']) {
    assert.equal(typeof mod[banned], 'undefined', `绝不能出现 ${banned} —— Stars 仅经 Telegram 官方，积分只平台发放、用户只消耗`);
  }
  assert.equal(typeof mod.processSuccessfulPayment, 'function');
});

test('平台对账 admin 门禁：无/错 ADMIN_SECRET → 403', async () => {
  const noSecret = await worker.fetch(new Request('https://x/admin/summary'), { ADMIN_SECRET: '' }, {});
  assert.equal(noSecret.status, 403);
  const noSecretPage = await worker.fetch(new Request('https://x/admin'), { ADMIN_SECRET: '' }, {});
  assert.equal(noSecretPage.status, 403);
  const wrong = await worker.fetch(new Request('https://x/admin/summary?adminSecret=bad'), { ADMIN_SECRET: 'good' }, {});
  assert.equal(wrong.status, 403);
});


test('c3) r123：paysupport 带 chargeId → 自动审核、即时退款、即时撤 Pro', async () => {
  sentMessages.length = 0;
  const chargeId = 'charge_r111_order_abcdef123456';
  const expiresAt = Date.UTC(2027, 11, 10, 23, 10, 35); // UTC 12-10，北京 12-11
  // 先让支付行真实入账（订单必须由缴款唯一标识），再覆盖权威到期时间做日期断言
  const seed = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({
      update_id: 29, message: { from: { id: 888888 }, successful_payment: {
        currency: 'XTR', total_amount: 4000,
        telegram_payment_charge_id: chargeId, invoice_payload: 'pro_year',
      } },
    }),
  }), ENV);
  assert.equal((await seed.json()).pro, true);
  ENV.DB.seedPro('888888', {
    product_id: 'pro_year', charge_id: chargeId, stars: 4000,
    expires_at: expiresAt, created_at: Date.UTC(2026, 11, 10, 1, 0, 0),
  });
  const req = () => new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({
      update_id: 30,
      message: {
        message_id: 2, chat: { id: 888888 }, from: { id: 888888 },
        text: '/start paysupport_' + chargeId,
      },
    }),
  });
  const r = await worker.fetch(req(), ENV);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.refund_support, true);
  assert.equal(d.chargeId, chargeId);
  assert.equal(d.refundCompleted, true, 'r123：有订单必须即时退款');
  assert.equal(d.refundRequestRecorded, true);
  assert.equal(ENV.DB.refundRequests().length, 1);
  assert.equal(ENV.DB.refundRequests()[0].charge_id, chargeId);
  assert.equal(ENV.DB.refundRequests()[0].product_id, 'pro_year');
  assert.equal(ENV.DB.refundRequests()[0].source, 'bot_auto');
  assert.equal(ENV.DB.refundRequests()[0].status, 'done', '退款完成后申请单必须结案');
  const mainReply = sentMessages[sentMessages.length - 1].body.text;
  assert.match(mainReply, /退款已自动审核通过并立即执行|Refund approved and completed/);
  assert.match(mainReply, /Stars 已退回|Stars for order/);
  assert.doesNotMatch(mainReply, /尚未退款|not a completed refund|Stars 未退回/);
  assert.doesNotMatch(mainReply, /有效期至|valid until|2027/);
  assert.equal(ENV.DB.paymentStatus(chargeId), 'refunded', '支付行同步标记退款');
  assert.equal(ENV.DB.refunds().length, 1, '即时退款必须写入审计');
  assert.equal(ENV.DB.refunds()[0].source, 'auto_bot');
  assert.equal(refundApiCalls.length, 1);
  assert.equal(refundApiCalls[0].telegram_payment_charge_id, chargeId);
  // 14 天窗口内即时退款后，pro-status 必须降级
  const ps = await worker.fetch(new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(await signInitData(BOT_TOKEN, 888888))), ENV);
  assert.equal((await ps.json()).pro, false, '退款后 Pro 必须立即关闭');
});

test('f) 一百一十一轮：Telegram 外部退款对账 → 精确撤销该 charge 的 Pro，退款记录带订单身份', async () => {
  sentMessages.length = 0;
  const refundsBefore = ENV.DB.refunds().length; // r123: c3 的即时退款也写入审计
  const chargeId = 'charge_r111_external_refund_xyz';
  const createdAt = Date.now() - 2 * 86400000;
  ENV.DB.seedPro('999999', {
    product_id: 'pro_month', charge_id: chargeId, stars: 400,
    expires_at: Date.now() + 10 * 86400000, created_at: createdAt,
  });
  // 支付行直接 seed 到 mock DB，模拟历史 webhook 已入账
  const seedResp = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({
      update_id: 31, message: { from: { id: 999999 }, successful_payment: {
        currency: 'XTR', total_amount: 400,
        telegram_payment_charge_id: chargeId, invoice_payload: 'pro_month',
      } },
    }),
  }), ENV);
  assert.equal((await seedResp.json()).pro, true);

  const valid = await signInitData(BOT_TOKEN, 999999);
  const beforeResp = await worker.fetch(
    new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(valid)), ENV);
  const before = await beforeResp.json();
  assert.equal(before.canRefund, true, '未退款时退款按钮判据为真');

  // Bot API 事务：amount 恒正；退款 = outgoing（有 receiver 无 source），id == 原 charge_id
  starTransactions = { ok: true, result: { transactions: [
    { id: chargeId, amount: 400, date: Math.floor(Date.now() / 1000), receiver: { type: 'user', id: 999999 } },
  ] } };
  // 上一轮 pro-status 已缓存「无退款」；这里用 admin 强制对账绕过 60 秒缓存。
  const forceRec = await worker.fetch(new Request('https://x/admin/reconcile', {
    method: 'POST', headers: { 'x-admin-secret': ADMIN_SECRET },
    body: JSON.stringify({ userId: '999999' }),
  }), ENV);
  assert.equal((await forceRec.json()).result.recorded, 1);
  assert.ok(sentMessages.some((m) => /退款已完成|Refund completed/.test(m.body.text)),
    '退款落账后必须主动回一条完成通知，不再让旧有效期留在用户视野');
  const statusResp = await worker.fetch(
    new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(valid)), ENV);
  assert.equal(statusResp.status, 200);
  const status = await statusResp.json();
  assert.equal(status.pro, false, '外部退款同步后 Pro 必须关闭');
  assert.equal(status.canRefund, false, '退款后不能再申请退款');

  const rec = ENV.DB.refunds();
  assert.equal(rec.length, refundsBefore + 1);
  const mine = rec.find(function (x) { return x.tg_payment_charge_id === chargeId; });
  assert.ok(mine, '外部退款必须写入本 charge 的审计');
  assert.equal(mine.product_id, 'pro_month');
  assert.equal(mine.source, 'telegram_reconcile');
  assert.equal(mine.order_short, chargeId.slice(0, 8) + '…' + chargeId.slice(-4));
  assert.equal(ENV.DB.paymentStatus(chargeId), 'refunded', '支付行也必须标记为已退款');
  const adminResp = await worker.fetch(new Request(
    'https://x/admin/refund-records?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), ENV);
  assert.equal(adminResp.status, 200);
  const admin = await adminResp.json();
  // r123: 共享 ENV.DB 里 c3 的即时退款也在列表中；按本 charge 精确定位，不再假定第 0 条。
  const adminMine = admin.items.find(function (x) { return x.orderShort === mine.order_short; });
  assert.ok(adminMine, '后台退款记录必须包含本 charge');
  assert.equal(adminMine.productId, 'pro_month');

  const reqBefore = ENV.DB.refundRequests().length;
  const r2 = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({ update_id: 34, message: {
      message_id: 4, chat: { id: 999999 }, from: { id: 999999 },
      text: '/start paysupport_' + before.refundToken,
    } }),
  }), ENV);
  assert.equal((await r2.json()).ok, true);
  assert.match(sentMessages[sentMessages.length - 1].body.text, /已经完成退款|already been refunded/);
  assert.equal(ENV.DB.refundRequests().length, reqBefore, '已退款订单不得再写申请单');

  starTransactions = { ok: true, result: { transactions: [] } };
});

test('f2) 一百一十一轮：admin/reconcile 403 门禁 + 重复对账不重复入账', async () => {
  let r = await worker.fetch(new Request('https://x/admin/reconcile', { method: 'POST' }), {
    DB: ENV.DB, BOT_TOKEN, ADMIN_SECRET: 'bad', WEBHOOK_SECRET,
  });
  assert.equal(r.status, 403);
  const before = ENV.DB.refunds().length;
  r = await worker.fetch(new Request('https://x/admin/reconcile', {
    method: 'POST', headers: { 'x-admin-secret': ADMIN_SECRET },
    body: JSON.stringify({}),
  }), ENV);
  assert.equal(r.status, 200);
  assert.equal(ENV.DB.refunds().length, before, '已入账退款不会重复写审计');
});

test('c4) 一百一十一轮：短 token 深链可反查完整 chargeId（start 参数不超 64 字符）', async () => {
  sentMessages.length = 0;
  starTransactions = { ok: true, result: { transactions: [] } };
  const chargeId = 'charge_r111_short_token_1234567890';
  const seed = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({
      update_id: 32, message: { from: { id: 777777 }, successful_payment: {
        currency: 'XTR', total_amount: 4000,
        telegram_payment_charge_id: chargeId, invoice_payload: 'pro_year',
      } },
    }),
  }), ENV);
  assert.equal((await seed.json()).pro, true);
  const valid = await signInitData(BOT_TOKEN, 777777);
  const st = await worker.fetch(
    new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(valid)), ENV);
  const stj = await st.json();
  assert.equal(stj.pro, true);
  assert.equal(stj.refundToken.length, 10);
  assert.ok(stj.refundToken.length <= 64);

  const r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({
      update_id: 33,
      message: {
        message_id: 3, chat: { id: 777777 }, from: { id: 777777 },
        text: '/start paysupport_' + stj.refundToken,
      },
    }),
  }), ENV);
  const d = await r.json();
  assert.equal(d.chargeId, chargeId, '短 token 必须反查回完整订单号');
  const reqs = ENV.DB.refundRequests();
  assert.equal(reqs[reqs.length - 1].charge_id, chargeId);
  assert.equal(reqs[reqs.length - 1].user_id, '777777');
});

test('g1) r126：有效年付之上买月付不缩短到期，退月付也不误撤年付', async () => {
  sentMessages.length = 0;
  starTransactions = { ok: true, result: { transactions: [] } };
  const uid = 888001;
  const yearCharge = 'r126_year_888001';
  const monthCharge = 'r126_month_888001';
  async function pay(chargeId, productId, amount) {
    return worker.fetch(new Request('https://x/payments/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: 90, message: { from: { id: uid }, successful_payment: {
        currency: 'XTR', total_amount: amount,
        telegram_payment_charge_id: chargeId, invoice_payload: productId,
      } } }),
    }), ENV);
  }
  async function status() {
    const initData = await signInitData(BOT_TOKEN, uid);
    const r = await worker.fetch(
      new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(initData)), ENV);
    return r.json();
  }

  assert.equal((await pay(yearCharge, 'pro_year', 4000)).status, 200);
  const before = await status();
  assert.equal(before.pro, true);
  assert.equal(before.productId, 'pro_year');
  const yearExpiry = before.expiresAt;

  await new Promise((resolve) => setTimeout(resolve, 5)); // 让月付 created_at 严格更新，退款选单选中它
  assert.equal((await pay(monthCharge, 'pro_month', 1)).status, 200);
  const after = await status();
  assert.equal(after.expiresAt, yearExpiry, '月付不得缩短已有年付到期日');
  assert.equal(after.productId, 'pro_year', '权益权威仍是最长那笔（年付）');
  assert.equal(after.chargeId, yearCharge, 'charge_id 不能被短订单换走，否则退短单会误撤 Pro');
  assert.equal(ENV.DB.paymentCount() >= 2, true, '两笔订单都要留在账本里');

  const refund = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({ update_id: 91, message: { message_id: 5, chat: { id: uid }, from: { id: uid },
      text: '/start paysupport_' + after.refundToken } }),
  }), ENV);
  const d = await refund.json();
  assert.equal(d.refundCompleted, true, '月付应正常自动退款');
  assert.equal(d.chargeId, monthCharge, '退款命中的是后来买的月付');
  const final = await status();
  assert.equal(final.pro, true, '退掉被年付覆盖的月付，不能撤销仍在有效期内的年付');
  assert.equal(final.expiresAt, yearExpiry);
  assert.equal(final.chargeId, yearCharge);
});

test('g2) r126：已过期的旧年付不挡新月付生效', async () => {
  const db = makeMockDB();
  db.seedPro('888002', {
    product_id: 'pro_year', charge_id: 'r126_expired_year',
    expires_at: Date.now() - 1000, created_at: Date.now() - 400 * 86400000,
  });
  const env = { DB: db, BOT_TOKEN, ADMIN_SECRET, WEBHOOK_SECRET };
  const monthCharge = 'r126_month_888002';
  const r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify({ update_id: 92, message: { from: { id: 888002 }, successful_payment: {
      currency: 'XTR', total_amount: 1,
      telegram_payment_charge_id: monthCharge, invoice_payload: 'pro_month',
    } } }),
  }), env);
  assert.equal((await r.json()).pro, true);
  const initData = await signInitData(BOT_TOKEN, 888002);
  const st = await worker.fetch(
    new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(initData)), env);
  const d = await st.json();
  assert.equal(d.productId, 'pro_month', '旧权益已过期，新订单应成为权威');
  assert.equal(d.chargeId, monthCharge);
  assert.ok(d.expiresAt > Date.now());
});
