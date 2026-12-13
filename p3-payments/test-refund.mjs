/**
 * test-refund.mjs — 后台退款 + 退款后撤销 Pro 权益（P3 回归）
 * 运行：node --test p3-payments/test-refund.mjs
 *
 * 覆盖：
 *   1) 退款资格纯逻辑（14 天窗口 / force / 非法时间）与积分扣回上限
 *   2) users_pro.charge_id 精确撤销：退旧单不误撤后买的更长订阅
 *   3) /admin/refunds、/admin/refund 的 ADMIN_SECRET 门禁与参数校验
 *   4) 退款成功 → Bot API 参数正确、支付行标 refunded、Pro 撤销、pro-status 降为 false、审计留痕
 *   5) 积分包退款 → 扣回积分且不追成负数；已消耗部分只扣余额
 *   6) 重复退款 409、超期 409、force 放行并留痕
 *   7) 铁律：Bot API 失败 / 未配 token 时，本地状态一律不动（不先撤权益）
 *   8) /admin 页面含可点击退款按钮；单体 worker.js 的 /admin 路由可达（修 404）
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import worker from './payments-worker.js';
import monolith from '../worker.js';
import { InMemoryPaymentsStore } from './inmemory-payments-store.js';
import {
  evaluateRefundEligibility,
  revokeAmount,
  REFUND_WINDOW_DAYS,
  REFUND_WINDOW_MS,
} from './payments-core.js';

const BOT_TOKEN = 'TEST_BOT_TOKEN:abc';
const ADMIN_SECRET = 'super-secret';
const WEBHOOK_SECRET = 'webhook-secret-xyz';

// ── stub Bot API：记录 refundStarPayment 调用，可切换成功/失败 ──
let realFetch;
let refundApiCalls = [];
let refundApiResponse = { ok: true, result: true };
let refundApiThrows = false;
let replyApiCalls = [];
let replyApiResponse = { ok: true, result: { message_id: 9001 } };
let replyApiThrows = false;

before(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (typeof url === 'string' && url.includes('refundStarPayment')) {
      refundApiCalls.push({ url, body: JSON.parse(opts.body) });
      if (refundApiThrows) throw new Error('network down');
      return { ok: true, json: async () => refundApiResponse };
    }
    if (typeof url === 'string' && url.includes('createInvoiceLink')) {
      return { ok: true, json: async () => ({ ok: true, result: 'https://t.me/invoice/FAKE' }) };
    }
    if (typeof url === 'string' && url.includes('sendMessage')) {
      replyApiCalls.push({ url, body: JSON.parse(opts.body) });
      if (replyApiThrows) throw new Error('send network down');
      return { ok: true, json: async () => replyApiResponse };
    }
    return realFetch(url, opts);
  };
});
after(() => { globalThis.fetch = realFetch; });

function resetApi() {
  refundApiCalls = [];
  refundApiResponse = { ok: true, result: true };
  refundApiThrows = false;
  replyApiCalls = [];
  replyApiResponse = { ok: true, result: { message_id: 9001 } };
  replyApiThrows = false;
}

// ── 模拟 D1（支持支付/订阅/退款/积分全部 SQL + batch 事务回滚）──
function makeRefundDB() {
  const payments = new Map();   // chargeId -> row
  const users = new Map();      // userId -> {balance}
  const pro = new Map();        // userId -> {product_id, charge_id, expires_at}
  const refunds = new Map();    // chargeId -> row
  const adjustments = [];       // r120：期限调整审计
  const reports = new Map();    // r122：反馈工单
  const ledger = [];
  let pid = 1;

  function exec(sql, p) {
    const r = {};
    if (sql.includes('INSERT INTO payments_stars')) {
      const [userId, chargeId, , stars, credits, status, created_at] = p;
      if (payments.has(chargeId)) {
        throw new Error('UNIQUE constraint failed: payments_stars.tg_payment_charge_id');
      }
      payments.set(chargeId, {
        id: pid++, user_id: userId, tg_payment_charge_id: chargeId,
        provider: 'telegram_stars', stars, credits_granted: credits,
        status: status || 'completed', created_at,
      });
      r.changes = 1;
    } else if (sql.includes('INSERT OR IGNORE INTO users_credits')) {
      if (!users.has(p[0])) users.set(p[0], { balance: 0 });
      r.changes = 0;
    } else if (sql.includes('INSERT INTO users_pro')) {
      const [userId, productId, chargeId, , expiresAt] = p;
      const old = pro.get(userId);
      // r126：与生产 SQL 同源——只让「到期更晚」的订单成为当前权益权威。
      const keepOld = !!(old && sql.includes('CASE WHEN users_pro.expires_at > excluded.expires_at') &&
        Number(old.expires_at) > Number(expiresAt));
      pro.set(userId, keepOld ? Object.assign({}, old) : {
        product_id: productId, charge_id: chargeId, stars: 0, created_at: Date.now(), expires_at: expiresAt,
      });
      r.changes = 1;
    } else if (sql.includes('INSERT INTO refunds')) {
      const [userId, chargeId, stars, creditsRevoked, proRevoked, forced, createdAt] = p;
      if (refunds.has(chargeId)) {
        throw new Error('UNIQUE constraint failed: refunds.tg_payment_charge_id');
      }
      refunds.set(chargeId, {
        user_id: userId, tg_payment_charge_id: chargeId, stars,
        credits_revoked: creditsRevoked, pro_revoked: proRevoked, forced, created_at: createdAt,
      });
      r.changes = 1;
    } else if (sql.includes('INSERT INTO credits_ledger')) {
      const [userId, delta, reason, refType, refId, createdAt] = p;
      ledger.push({ user_id: userId, delta, reason, ref_type: refType, ref_id: refId, created_at: createdAt });
      r.changes = 1;
    } else if (sql.includes('INSERT INTO reports')) {
      const [type, targetId, detail, userId, status, createdAt] = p;
      const id = reports.size + 1;
      reports.set(id, { id, type, target_id: targetId, detail, user_id: userId,
        status: status || 'pending', created_at: createdAt });
      r.changes = 1;
    } else if (sql.includes('UPDATE reports SET status')) {
      const [status, id] = p;
      const row = reports.get(Number(id));
      if (row) { row.status = status; r.changes = 1; } else { r.changes = 0; }
    } else if (sql.includes('INSERT INTO subscription_adjustments')) {
      const [userId, chargeId, productId, oldExp, newExp, reason, actor, createdAt] = p;
      adjustments.push({ id: adjustments.length + 1, user_id: userId, charge_id: chargeId,
        product_id: productId, old_expires_at: oldExp, new_expires_at: newExp,
        reason, actor, created_at: createdAt });
      r.changes = 1;
    } else if (sql.includes('UPDATE users_pro SET expires_at')) {
      const [newExp, userId] = p;
      const row = pro.get(String(userId));
      if (row) { row.expires_at = newExp; r.changes = 1; } else { r.changes = 0; }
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
      if (row) { row.status = 'refunded'; r.changes = 1; } else { r.changes = 0; }
    } else if (sql.includes('UPDATE users_credits SET balance = balance +')) {
      const [delta, , userId] = p;
      const row = users.get(userId);
      if (!row) r.changes = 0;
      else { row.balance += delta; r.changes = 1; }
    } else if (sql.includes('UPDATE users_credits SET balance = balance -')) {
      const [delta, , userId] = p;
      const row = users.get(userId);
      if (!row) r.changes = 0;
      else { row.balance -= delta; r.changes = 1; }
    } else if (sql.includes('DELETE FROM users_pro WHERE charge_id')) {
      let deleted = 0;
      for (const [uid, row] of pro) {
        if (row.charge_id === p[0]) { pro.delete(uid); deleted++; }
      }
      r.changes = deleted;
    } else if (sql.includes('SELECT balance FROM users_credits')) {
      r.row = { balance: users.get(p[0])?.balance ?? 0 };
    } else if (sql.includes('FROM users_pro WHERE charge_id')) {
      for (const [uid, row] of pro) {
        if (row.charge_id === p[0]) { r.row = { user_id: uid }; break; }
      }
    } else if (sql.includes('FROM users_pro WHERE user_id')) {
      const row = pro.get(p[0]);
      r.row = row ? { user_id: p[0], product_id: row.product_id, charge_id: row.charge_id,
        stars: row.stars, created_at: row.created_at, expires_at: row.expires_at } : null;
    } else if (sql.includes('FROM reports WHERE id')) {
      const row = reports.get(Number(p[0]));
      r.row = row ? { ...row } : null;
    } else if (sql.includes('COUNT(*) AS c FROM reports')) {
      const status = p[0] || '';
      r.row = { c: [...reports.values()].filter((x) => !status || x.status === status).length };
    } else if (sql.includes('FROM reports')) {
      const status = sql.includes('WHERE status') ? (p[0] || '') : '';
      const limit = p[p.length - 2];
      const offset = p[p.length - 1];
      r.results = [...reports.values()].filter((x) => !status || x.status === status)
        .sort((a, b) => b.created_at - a.created_at || b.id - a.id)
        .slice(offset, offset + limit);
    } else if (sql.includes('FROM subscription_adjustments')) {
      const [limit] = p;
      r.results = [...adjustments].reverse().slice(0, limit);
    } else if (sql.includes('FROM payments_stars WHERE tg_payment_charge_id')) {
      r.row = payments.get(p[0]) || null;
    } else if (sql.includes('FROM refunds WHERE tg_payment_charge_id')) {
      r.row = refunds.has(p[0]) ? { id: 1 } : null;
    } else if (sql.includes('FROM payments_stars WHERE user_id')) {
      const [userId, limit] = p;
      r.results = [...payments.values()].filter((x) => x.user_id === userId)
        .sort((a, b) => b.id - a.id).slice(0, limit);
    } else if (sql.includes('COUNT(*)')) {
      r.row = { c: payments.size };
    } else if (sql.includes('COALESCE(SUM')) {
      const rows = [...payments.values()];
      // r127：与生产 SQL 同源——已退款订单不计入净 Stars
      const refunded = rows.filter((x) => x.status === 'refunded')
        .reduce((s, x) => s + x.stars, 0);
      const stars = rows.reduce((s, x) => s + x.stars, 0);
      r.row = {
        stars,
        refunded_stars: refunded,
        net_stars: stars - refunded,
        credits: rows.reduce((s, x) => s + x.credits_granted, 0),
      };
    } else if (sql.includes('FROM payments_stars')) {
      // 过滤分支优先：admin 演练按 user_id / chargeId 查询（getRecentPaymentsFiltered）
      if (/\bAND CAST\(user_id AS TEXT\) = \?/.test(sql)) {
        const [uid, limit] = p;
        r.results = [...payments.values()].filter((x) => String(x.user_id) === String(uid))
          .sort((a, b) => b.id - a.id).slice(0, limit);
      } else if (/\bAND tg_payment_charge_id = \?/.test(sql)) {
        const [cid, limit] = p;
        r.results = [...payments.values()].filter((x) => x.tg_payment_charge_id === cid)
          .sort((a, b) => b.id - a.id).slice(0, limit);
      } else {
        const [limit] = p;
        r.results = [...payments.values()].sort((a, b) => b.id - a.id).slice(0, limit);
      }
    } else if (sql.includes('FROM users_pro p')) {
      // 当前 Pro 用户清单：users_pro LEFT JOIN payments_stars / refunds（getProUsers）
      const [limit] = p;
      const chargeOf = (row) => row.charge_id;
      r.results = [...pro.entries()].map(([uid, row]) => {
        const pay = payments.get(chargeOf(row)) || {};
        return {
          user_id: uid, product_id: row.product_id, charge_id: row.charge_id,
          stars: pay.stars ?? 0, expires_at: row.expires_at,
          created_at: pay.created_at ?? 0, purchased_at: pay.created_at ?? 0,
          refunded: refunds.has(row.charge_id) ? 1 : 0,
        };
      }).sort((a, b) => b.created_at - a.created_at).slice(0, limit);
    } else {
      r.changes = 0;
    }
    return r;
  }

  function prepare(sql) {
    const stmt = {
      sql, args: [],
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
      payments: structuredClone(payments), users: structuredClone(users),
      pro: structuredClone(pro), refunds: structuredClone(refunds),
      adjustments: structuredClone(adjustments), reports: structuredClone(reports),
      ledger: structuredClone(ledger), pid,
    };
  }
  function restore(s) {
    payments.clear(); users.clear(); pro.clear(); refunds.clear(); adjustments.length = 0; ledger.length = 0; reports.clear();
    for (const v of s.adjustments) adjustments.push(v);
    for (const [k, v] of s.payments) payments.set(k, v);
    for (const [k, v] of s.users) users.set(k, v);
    for (const [k, v] of s.pro) pro.set(k, v);
    for (const [k, v] of s.refunds) refunds.set(k, v);
    for (const [k, v] of s.reports) reports.set(k, v);
    for (const v of s.ledger) ledger.push(v);
    pid = s.pid;
  }
  async function batch(stmts) {
    const snap = snapshot();
    try {
      return stmts.map((s) => ({ meta: { changes: s._exec().changes || 0 } }));
    } catch (e) {
      restore(snap);
      throw e;
    }
  }

  return {
    prepare, batch,
    // 测试内省
    payment: (cid) => payments.get(cid),
    proOf: (uid) => pro.get(uid),
    refundOf: (cid) => refunds.get(cid),
    balance: (uid) => users.get(uid)?.balance ?? 0,
    ledgerOf: (uid) => ledger.filter((x) => x.user_id === uid),
    setCreatedAt: (cid, ts) => { const r = payments.get(cid); if (r) r.created_at = ts; },
    setBalance: (uid, v) => { users.set(uid, { balance: v }); },
    refundCount: () => refunds.size,
    adjustments: () => structuredClone(adjustments),
    report: (id) => reports.get(Number(id)) || null,
    setReport: (id, row) => { reports.set(Number(id), { id: Number(id), type: 'feedback',
      target_id: null, detail: '测试反馈', user_id: null, status: 'pending',
      created_at: Date.now(), ...row }); },
  };
}

function envWith(db, extra = {}) {
  return { DB: db, BOT_TOKEN, ADMIN_SECRET, WEBHOOK_SECRET, ...extra };
}

async function seedPayment(env, { userId = '10001', chargeId, productId, stars, daysAgo = 0 }) {
  const upd = {
    update_id: 1,
    message: {
      from: { id: Number(userId) },
      successful_payment: {
        currency: 'XTR', total_amount: stars,
        telegram_payment_charge_id: chargeId, invoice_payload: productId,
      },
    },
  };
  const r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify(upd),
  }), env);
  assert.equal(r.status, 200);
  if (daysAgo) env.DB.setCreatedAt(chargeId, Date.now() - daysAgo * 24 * 3600 * 1000);
  return r.json();
}

async function postRefund(env, { chargeId, force = false, adminSecret = ADMIN_SECRET }) {
  return worker.fetch(new Request('https://x/admin/refund', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-secret': adminSecret },
    body: JSON.stringify({ chargeId, force }),
  }), env);
}

async function signInitData(botToken, userId) {
  const params = new URLSearchParams();
  params.set('user', JSON.stringify({ id: userId, first_name: 'Tester' }));
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  const keys = Array.from(params.keys()).sort();
  const dcs = keys.map((k) => k + '=' + params.get(k)).join('\n');
  const enc = (s) => new TextEncoder().encode(s);
  const k1 = await crypto.subtle.importKey('raw', enc('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = new Uint8Array(await crypto.subtle.sign('HMAC', k1, enc(botToken)));
  const k2 = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k2, enc(dcs)));
  params.set('hash', Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join(''));
  return params.toString();
}

// ════════════════════════════════════════════════════════
test('1) 退款资格纯逻辑：14 天窗口 / force / 非法时间', () => {
  const now = Date.now();
  assert.equal(evaluateRefundEligibility({ createdAt: now - 1000, now }).ok, true);
  assert.equal(evaluateRefundEligibility({ createdAt: now - REFUND_WINDOW_MS - 1, now }).reason, 'refund_window_expired');
  const forced = evaluateRefundEligibility({ createdAt: now - REFUND_WINDOW_MS - 1, now, force: true });
  assert.equal(forced.ok, true);
  assert.equal(forced.forced, true);
  assert.equal(evaluateRefundEligibility({ createdAt: 0, now }).reason, 'invalid_created_at');
  assert.equal(REFUND_WINDOW_DAYS, 14);
  assert.equal(revokeAmount(100, 2400), 100);   // 余额不足只扣余额
  assert.equal(revokeAmount(2400, 2400), 2400); // 全额扣回
  assert.equal(revokeAmount(-5, 2400), 0);      // 不追负数
});

test('2) users_pro 按 charge_id 精确撤销：退旧单不误撤后买的更长订阅', async () => {
  const s = new InMemoryPaymentsStore();
  const exp = Date.now() + 365 * 24 * 3600 * 1000;
  await s.grantPro({ userId: 'u1', chargeId: 'c_old', productId: 'pro_month', stars: 400, expiresAt: exp });
  await s.grantPro({ userId: 'u1', chargeId: 'c_new', productId: 'pro_year', stars: 4000, expiresAt: exp });
  assert.equal((await s.getProStatus('u1')).productId, 'pro_year');
  assert.equal(s.revokeProByCharge('c_old'), false, '旧单已被覆盖，不应撤销当前有效订阅');
  assert.equal((await s.getProStatus('u1')).pro, true);
  assert.equal(s.revokeProByCharge('c_new'), true);
  assert.equal((await s.getProStatus('u1')).pro, false);
});

test('3) /admin/refunds 与 /admin/refund 均需 ADMIN_SECRET', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  let r = await worker.fetch(new Request('https://x/admin/refunds'), env);
  assert.equal(r.status, 403);
  r = await postRefund(env, { chargeId: 'whatever', adminSecret: 'wrong' });
  assert.equal(r.status, 403);
  assert.equal(refundApiCalls.length, 0, '鉴权失败绝不能调用 Bot API');
  r = await worker.fetch(new Request('https://x/admin/refunds', { headers: { 'x-admin-secret': ADMIN_SECRET } }), env);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.windowDays, 14);
  assert.equal(d.items.length, 0);
});

test('4) 参数校验：缺 chargeId 400 / 未知单 404', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  let r = await postRefund(env, { chargeId: '' });
  assert.equal(r.status, 400);
  r = await postRefund(env, { chargeId: 'not-exist' });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'payment_not_found');
});

test('5) Pro 单退款成功：Bot API 参数正确 + 撤销 Pro + pro-status 降级 + 审计留痕', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_pro_1', productId: 'pro_month', stars: 400 });
  assert.ok(db.proOf('10001'), '前置：Pro 已授予');

  const r = await postRefund(env, { chargeId: 'charge_pro_1' });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.proRevoked, true);
  assert.equal(d.creditsRevoked, 0);
  assert.equal(d.stars, 400);

  assert.equal(refundApiCalls.length, 1);
  assert.equal(refundApiCalls[0].body.user_id, 10001);
  assert.equal(refundApiCalls[0].body.telegram_payment_charge_id, 'charge_pro_1');
  assert.ok(refundApiCalls[0].url.includes('/refundStarPayment'));

  assert.equal(db.payment('charge_pro_1').status, 'refunded');
  assert.equal(db.proOf('10001'), undefined, 'Pro 权益必须已撤销');
  assert.equal(db.refundOf('charge_pro_1').pro_revoked, 1);
  assert.equal(db.refundOf('charge_pro_1').forced, 0);

  const initData = await signInitData(BOT_TOKEN, 10001);
  const ps = await worker.fetch(new Request('https://x/payments/pro-status?initData=' + encodeURIComponent(initData)), env);
  assert.equal((await ps.json()).pro, false, '退款后 pro-status 必须降为 false');
});

test('6) 积分包退款：扣回未使用积分并记负向 ledger', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_credits_1', productId: 'credits_pro', stars: 200 });
  assert.equal(db.balance('10001'), 2400);

  const r = await postRefund(env, { chargeId: 'charge_credits_1' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).creditsRevoked, 2400);
  assert.equal(db.balance('10001'), 0);
  const rev = db.ledgerOf('10001').filter((x) => x.reason === 'refund_revoke');
  assert.equal(rev.length, 1);
  assert.equal(rev[0].delta, -2400);
  assert.equal(rev[0].ref_id, 'charge_credits_1');
});

test('7) 积分已被消耗：只扣余额，绝不追成负数', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_spent', productId: 'credits_pro', stars: 200 });
  db.setBalance('10001', 300);
  const r = await postRefund(env, { chargeId: 'charge_spent' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).creditsRevoked, 300);
  assert.equal(db.balance('10001'), 0);
  assert.equal(db.ledgerOf('10001').filter((x) => x.reason === 'refund_revoke')[0].delta, -300);
});

test('8) 重复退款 → 409，且不再调用 Bot API', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_dup', productId: 'pro_month', stars: 400 });
  assert.equal((await postRefund(env, { chargeId: 'charge_dup' })).status, 200);
  const r = await postRefund(env, { chargeId: 'charge_dup' });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, 'already_refunded');
  assert.equal(refundApiCalls.length, 1);
  assert.equal(db.refundCount(), 1);
});

test('9) 超 14 天默认拒绝；force 放行并写 forced=1 留痕', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_old', productId: 'pro_month', stars: 400, daysAgo: 20 });
  let r = await postRefund(env, { chargeId: 'charge_old' });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, 'refund_window_expired');
  assert.equal(refundApiCalls.length, 0, '窗口外拒绝时不能调 Bot API');

  r = await postRefund(env, { chargeId: 'charge_old', force: true });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).forced, true);
  assert.equal(db.refundOf('charge_old').forced, 1);
});

test('10) 铁律：Bot API 失败时本地状态完全不变（不先撤权益）', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_fail', productId: 'pro_month', stars: 400 });

  refundApiResponse = { ok: false, description: 'CHARGE_NOT_FOUND' };
  let r = await postRefund(env, { chargeId: 'charge_fail' });
  assert.equal(r.status, 502);
  assert.equal((await r.json()).error, 'refund_rejected');

  refundApiThrows = true;
  r = await postRefund(env, { chargeId: 'charge_fail' });
  assert.equal(r.status, 502);
  assert.equal((await r.json()).error, 'refund_api_failed');

  assert.equal(db.payment('charge_fail').status, 'completed');
  assert.ok(db.proOf('10001'), '平台没退钱，Pro 绝不能被撤销');
  assert.equal(db.refundCount(), 0);
  resetApi();
});

test('11) 未配置 BOT_TOKEN → 503，且不改本地状态', async () => {
  const db = makeRefundDB();
  const env = envWith(db, { BOT_TOKEN: '' });
  resetApi();
  await seedPayment(env, { chargeId: 'charge_notoken', productId: 'pro_month', stars: 400 });
  const r = await postRefund(env, { chargeId: 'charge_notoken' });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'bot_token_not_configured');
  assert.ok(db.proOf('10001'));
  assert.equal(refundApiCalls.length, 0);
});

test('12) /admin 页面含可点击退款按钮；超期与已退款状态正确呈现', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_page_1', productId: 'pro_month', stars: 400 });
  await seedPayment(env, { chargeId: 'charge_page_2', productId: 'credits_pro', stars: 200, daysAgo: 30 });
  const r = await worker.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes('button class="rf"'), '必须有可点击的退款按钮');
  assert.ok(html.includes('data-charge="charge_page_1"'));
  assert.ok(html.includes('/admin/refund'));
  assert.ok(html.includes('refundStarPayment'));
  assert.ok(html.includes('超 14 天'), '超窗口要有提示');
  assert.ok(html.includes('history.replaceState'), '地址栏里的密钥应被立即清除');
  assert.ok(html.includes('var ADMIN = "super-secret"'), '密钥只注入到脚本变量，供 fetch 带 header 用');
  assert.equal((await worker.fetch(new Request('https://x/admin'), env)).status, 403);
});

test('13) 密钥含 </script> 也不会破坏页面（注入防护）', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  const evil = '</script><script>alert(1)</script>';
  const r = await worker.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(evil)), env);
  assert.equal(r.status, 403, '错误密钥本就不该进页面');
  const env2 = envWith(db, { ADMIN_SECRET: evil });
  const r2 = await worker.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(evil)), env2);
  assert.equal(r2.status, 200);
  const html = await r2.text();
  assert.equal(html.includes('</script><script>alert(1)</script>'), false);
});

test('14) 单体 worker.js 的 /admin 路由可达（此前漏挂导致 404）', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  const r = await monolith.fetch(new Request('https://x/admin/summary?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env);
  assert.equal(r.status, 200, '/admin/summary 不应再是 404');
  const page = await monolith.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env);
  assert.equal(page.status, 200);
  // 九十六轮：新增 /admin/pro-users 也必须经 monolith 转发可达（不能只在 payments worker 里挂）
  const proUsers = await monolith.fetch(new Request('https://x/admin/pro-users?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env);
  assert.equal(proUsers.status, 200, '/admin/pro-users 必须经单体 Worker 可达');
  assert.equal((await proUsers.json()).ok, true);
  const health = await monolith.fetch(new Request('https://x/health'), env);
  assert.equal(health.status, 200);
});

/* ── 九十六轮：控制台完善（14 天边界 / Pro 清单 / 交易过滤 / 幂等）── */
test('15) 14 天窗口边界：13.99 天可退、14.01 天需强制、已退款幂等 409', () => {
  const now = 1800000000000;
  const day = 24 * 3600 * 1000;
  const inWindow = evaluateRefundEligibility({ createdAt: now - 13.99 * day, now });
  assert.equal(inWindow.ok, true, '13.99 天应可直接在窗口内退');
  assert.equal(inWindow.daysLeft, 1, '剩余天数向上取整为 1');
  const expired = evaluateRefundEligibility({ createdAt: now - 14.01 * day, now });
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'refund_window_expired');
  assert.equal(evaluateRefundEligibility({ createdAt: now - 14.01 * day, now, force: true }).forced, true, '14.01 天需强制且留痕');
  // 边界本身：正好 14 天仍可退（age > WINDOW 才过期）
  assert.equal(evaluateRefundEligibility({ createdAt: now - REFUND_WINDOW_MS, now }).ok, true);
});

test('16) 已退款幂等：同一 chargeId 二次退款 409 且不再调用 Bot API', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_idem_1', productId: 'pro_month', stars: 400 });
  const first = await postRefund(env, { chargeId: 'charge_idem_1' });
  assert.equal(first.status, 200);
  const callsAfterFirst = refundApiCalls.length;
  const second = await postRefund(env, { chargeId: 'charge_idem_1' });
  assert.equal(second.status, 409);
  assert.equal((await second.json()).error, 'already_refunded');
  assert.equal(refundApiCalls.length, callsAfterFirst, '幂等命中不得再次调用 Bot API');
  assert.equal(db.proOf('10001'), undefined, '退款后 Pro 订阅行必须已删除');
});

test('17) /admin/pro-users 当前 Pro 用户清单：字段完整 / 门禁 / 退款后即时消失', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'charge_pro_list_1', productId: 'pro_year', stars: 4000, userId: '20001' });
  const forbidden = await worker.fetch(new Request('https://x/admin/pro-users'), env);
  assert.equal(forbidden.status, 403, 'Pro 用户清单必须 ADMIN_SECRET 门禁');
  const r = await worker.fetch(new Request('https://x/admin/pro-users?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.items.length, 1);
  const item = d.items[0];
  assert.equal(item.userId, '20001');
  assert.equal(item.chargeId, 'charge_pro_list_1');
  assert.equal(item.productId, 'pro_year');
  assert.equal(item.active, true);
  assert.equal(item.refunded, false);
  assert.ok(item.purchasedAt > 0 && item.expiresAt > item.purchasedAt, '购买时间与到期时间都必须给出');
  await postRefund(env, { chargeId: 'charge_pro_list_1' });
  const after = await (await worker.fetch(new Request('https://x/admin/pro-users?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env)).json();
  assert.equal(after.items.length, 0, '退款成功后当前 Pro 用户清单应立即不再包含该用户');
});

test('18) /admin/refunds 按 user_id / chargeId 过滤，便于退款演练定位', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  await seedPayment(env, { chargeId: 'charge_filter_a', productId: 'credits_pro', stars: 200, userId: '30001' });
  await seedPayment(env, { chargeId: 'charge_filter_b', productId: 'pro_month', stars: 400, userId: '30002' });
  const base = 'https://x/admin/refunds?adminSecret=' + encodeURIComponent(ADMIN_SECRET);
  const byUser = await (await worker.fetch(new Request(base + '&userId=30001'), env)).json();
  assert.equal(byUser.items.length, 1);
  assert.equal(byUser.items[0].chargeId, 'charge_filter_a');
  assert.equal(byUser.filters.userId, '30001');
  const byCharge = await (await worker.fetch(new Request(base + '&chargeId=charge_filter_b'), env)).json();
  assert.equal(byCharge.items.length, 1);
  assert.equal(byCharge.items[0].userId, '30002');
  assert.equal(byCharge.windowDays, 14);
  const none = await (await worker.fetch(new Request(base + '&userId=99999'), env)).json();
  assert.equal(none.items.length, 0);
});

test('19) /admin 页面含 14 天规则 / Pro 清单 / 过滤入口 / 撤销文案', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  await seedPayment(env, { chargeId: 'charge_page_pro', productId: 'pro_month', stars: 400, userId: '40001' });
  const html = await (await worker.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env)).text();
  assert.ok(html.includes('14 天内无条件全额退款'), '页面必须明确展示 14 天无条件退款规则');
  assert.ok(html.includes('当前 Pro 用户'), '必须有当前 Pro 用户清单');
  assert.ok(html.includes('id="proBody"'));
  assert.ok(html.includes('id="filterUser"') && html.includes('id="filterCharge"'), '必须有按 user_id / chargeId 的过滤入口');
  assert.ok(html.includes('id="btnFilter"'));
  assert.ok(html.includes('/admin/pro-users'), '成功后应调用 Pro 清单刷新端点');
  assert.ok(html.includes('降为 false') && html.includes('扣回该笔发放的未使用积分'), '确认弹窗必须写清撤销 Pro 与扣回积分');
  assert.ok(html.includes('40001'), '首屏 Pro 用户清单应渲染出用户');
});

// ── 一百二十轮：后台手动调整订购期限 ─────────────────────────
function postAdjust(env, body, secret = ADMIN_SECRET) {
  return worker.fetch(new Request('https://x/admin/subscription/adjust', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-secret': secret },
    body: JSON.stringify(body),
  }), env);
}

test('20) 期限调整：无密钥 / 未确认 / 非法参数 / 用户不存在一律拒绝且不写审计', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  await seedPayment(env, { chargeId: 'charge_adj_guard', productId: 'pro_month', stars: 400, userId: '50001' });
  const good = { userId: '50001', expiresAt: new Date(Date.now() + 90 * 864e5).toISOString(), reason: '客服补偿', confirm: true };

  let r = await postAdjust(env, good, 'bad-secret');
  assert.equal(r.status, 403);
  r = await postAdjust(env, Object.assign({}, good, { confirm: false }));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'confirm_required');
  r = await postAdjust(env, Object.assign({}, good, { userId: 'abc' }));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_user_id');
  r = await postAdjust(env, Object.assign({}, good, { reason: '   ' }));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_reason');
  r = await postAdjust(env, Object.assign({}, good, { expiresAt: 'not-a-date' }));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_expires_at');
  r = await postAdjust(env, Object.assign({}, good, { expiresAt: Date.now() + 20 * 365 * 864e5 }));
  assert.equal(r.status, 400, '超过 10 年的到期时间必须拒绝');
  r = await postAdjust(env, Object.assign({}, good, { userId: '99999' }));
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'user_not_found');
  assert.equal(db.adjustments().length, 0, '任何拒绝路径都不得写审计');
  assert.equal((await worker.fetch(new Request('https://x/admin/subscription-adjustments'), env)).status, 403);
});

test('21) 期限调整成功：只改到期时间，旧值/原因/操作者写审计，页面可见按钮与记录', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  await seedPayment(env, { chargeId: 'charge_adj_ok', productId: 'pro_month', stars: 400, userId: '50002' });
  const oldExp = db.proOf('50002').expires_at;
  const newExp = Date.now() + 90 * 864e5;

  const r = await postAdjust(env, { userId: '50002', expiresAt: new Date(newExp).toISOString(), reason: '客服补偿 90 天', confirm: true });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.previousExpiresAt, oldExp);
  assert.equal(body.expiresAt, newExp);
  assert.equal(body.pro, true);
  assert.equal(db.proOf('50002').expires_at, newExp, '只改 users_pro.expires_at');
  assert.equal(db.payment('charge_adj_ok').status, 'completed', '不得改动支付行');
  assert.equal(db.adjustments().length, 1);

  const list = await (await worker.fetch(new Request('https://x/admin/subscription-adjustments?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env)).json();
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].userId, '50002');
  assert.equal(list.items[0].previousExpiresAt, oldExp);
  assert.equal(list.items[0].newExpiresAt, newExp);
  assert.equal(list.items[0].reason, '客服补偿 90 天');
  assert.equal(list.items[0].actor, 'admin');
  assert.ok(list.items[0].orderShort, '审计要带订单短号，便于对账');

  const pros = await (await worker.fetch(new Request('https://x/admin/pro-users?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env)).json();
  assert.equal(pros.items[0].expiresAt, newExp, '权威清单必须用新到期时间');
  const html = await (await worker.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env)).text();
  assert.ok(html.includes('button class="adj"') && html.includes('data-uid="50002"'), 'Pro 用户表要有调整按钮');
  assert.ok(html.includes('id="adjTable"') && html.includes('期限调整记录'), '后台要有期限调整审计表');
  assert.ok(html.includes('/admin/subscription/adjust') && html.includes('confirm: true'), '前端必须带二次确认调用接口');
});

test('21b) r126：后台补偿延长到期后，再买月付不得覆盖补偿期限', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  await seedPayment(env, { chargeId: 'charge_adj_keep', productId: 'pro_month', stars: 1, userId: '50003' });
  const compExp = Date.now() + 90 * 864e5;
  await postAdjust(env, {
    userId: '50003', expiresAt: new Date(compExp).toISOString(),
    reason: '客服补偿 90 天', confirm: true,
  });
  await seedPayment(env, { chargeId: 'charge_after_adj', productId: 'pro_month', stars: 1, userId: '50003' });
  const row = db.proOf('50003');
  assert.equal(row.expires_at, compExp, '客服补偿的到期不能被随后购买的短套餐缩短');
  assert.equal(row.charge_id, 'charge_adj_keep', '权威订单保持为补偿时的订单');
});


// ═══ 一百二十二轮：反馈工单（B）+ 客服回复（C）══════════════════

function getAdmin(url, secret = ADMIN_SECRET) {
  return worker.fetch(new Request('https://x' + url, {
    headers: { 'x-admin-secret': secret },
  }), envForAdmin);
}
let envForAdmin = null;

function postAdmin(path, body, secret = ADMIN_SECRET) {
  return worker.fetch(new Request('https://x' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-secret': secret },
    body: JSON.stringify(body),
  }), envForAdmin);
}

test('22) /admin/reports 门禁、过滤、分页与字段完整', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  assert.equal((await worker.fetch(new Request('https://x/admin/reports'), envForAdmin)).status, 403);
  assert.equal((await getAdmin('/admin/reports?status=bogus')).status, 400);

  db.setReport(1, { type: 'feedback', detail: '第一条', user_id: '9283848039', status: 'pending', created_at: 1000 });
  db.setReport(2, { type: 'abuse', detail: '第二条', user_id: null, status: 'resolved', created_at: 2000 });
  db.setReport(3, { type: 'feedback', detail: '第三条', user_id: '11111', status: 'pending', created_at: 3000 });

  const all = await (await getAdmin('/admin/reports')).json();
  assert.equal(all.ok, true);
  assert.equal(all.total, 3);
  assert.equal(all.items.length, 3);
  assert.equal(all.items[0].id, 3, '按创建时间倒序');
  assert.equal(all.items[0].userId, '11111');
  assert.equal(all.items[1].userId, '', '匿名反馈 userId 为空字符串，不是 NULL');

  const pending = await (await getAdmin('/admin/reports?status=pending&limit=1&offset=0')).json();
  assert.equal(pending.total, 2);
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].detail, '第三条');
  const page2 = await (await getAdmin('/admin/reports?status=pending&limit=1&offset=1')).json();
  assert.equal(page2.items[0].detail, '第一条');

  const page = await (await getAdmin('/admin')).text().catch(() => '');
  envForAdmin = null;
});

test('23) /admin/reports/status 门禁、参数校验与状态流转', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  db.setReport(1, { status: 'pending', user_id: '9283848039' });

  assert.equal((await postAdmin('/admin/reports/status', { id: 1, status: 'reviewed' }, 'bad-secret')).status, 403);
  let r = await postAdmin('/admin/reports/status', { id: 0, status: 'reviewed' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_id');
  r = await postAdmin('/admin/reports/status', { id: 1, status: 'bogus' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_status');
  r = await postAdmin('/admin/reports/status', { id: 999, status: 'reviewed' });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'report_not_found');
  assert.equal(db.report(1).status, 'pending', '所有拒绝路径不得改状态');

  r = await postAdmin('/admin/reports/status', { id: 1, status: 'reviewed' });
  assert.equal(r.status, 200);
  assert.equal(db.report(1).status, 'reviewed');
  envForAdmin = null;
});

test('24) /admin/reply 必须 Bot 成功才标 resolved；失败保留状态', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  resetApi();
  db.setReport(1, { status: 'pending', user_id: '9283848039' });
  db.setReport(2, { status: 'pending', user_id: null });

  assert.equal((await postAdmin('/admin/reply', { reportId: 1, text: '已收到', confirm: true }, 'bad-secret')).status, 403);
  let r = await postAdmin('/admin/reply', { reportId: 1, text: '   ', confirm: true });
  assert.equal((await r.json()).error, 'invalid_text');
  r = await postAdmin('/admin/reply', { reportId: 1, text: '已收到' });
  assert.equal((await r.json()).error, 'confirm_required');
  r = await postAdmin('/admin/reply', { reportId: 1, text: 'x'.repeat(1001), confirm: true });
  assert.equal((await r.json()).error, 'invalid_text', '超过 1000 字的回复必须拒绝');
  r = await postAdmin('/admin/reply', { reportId: 1, userId: 'abc', text: '已收到', confirm: true });
  assert.equal((await r.json()).error, 'invalid_user_id');
  r = await postAdmin('/admin/reply', { reportId: 2, text: '已收到', confirm: true });
  assert.equal((await r.json()).error, 'report_has_no_user');

  replyApiResponse = { ok: false, description: 'chat_not_found' };
  r = await postAdmin('/admin/reply', { reportId: 1, text: '已收到', confirm: true });
  assert.equal(r.status, 502);
  assert.equal((await r.json()).error, 'send_failed');
  assert.equal(db.report(1).status, 'pending', '发送失败绝不标 resolved');

  replyApiResponse = { ok: true, result: { message_id: 9001 } };
  r = await postAdmin('/admin/reply', { reportId: 1, text: '已收到反馈', confirm: true });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.userId, '9283848039');
  assert.equal(d.resolved, true);
  assert.equal(d.messageId, 9001);
  assert.equal(db.report(1).status, 'resolved');
  assert.equal(replyApiCalls.length, 2, '失败与成功各调用一次 sendMessage');
  assert.equal(replyApiCalls[1].body.chat_id, 9283848039);
  assert.equal(replyApiCalls[1].body.text, '已收到反馈');
  envForAdmin = null;
});

test('25) /admin 页面含反馈工单表、状态按钮、回复按钮与 /api 前缀兼容', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  db.setReport(1, { status: 'pending', user_id: '9283848039' });
  const html = await (await getAdmin('/admin')).text();
  assert.ok(html.includes('id="reportTable"') && html.includes('用户反馈 / 举报工单'));
  assert.ok(html.includes('button class="rst"') && html.includes('button class="rpl"'));
  assert.ok(html.includes('/admin/reports/status') && html.includes('/admin/reply'));
  assert.ok(html.includes("var API = location.pathname.indexOf('/api/') === 0 ? '/api' : ''"),
    '后台按钮必须兼容 Pages /api/admin 入口');
  assert.equal((await worker.fetch(new Request('https://x/admin/reports'), envForAdmin)).status, 403);
  envForAdmin = null;
});

test('26) 后台汇总必须同时给出毛额/退款额/净额（r127）', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  resetApi();
  await seedPayment(env, { chargeId: 'net_month', productId: 'pro_month', stars: 400 });
  await seedPayment(env, { chargeId: 'net_year', productId: 'pro_year', stars: 4000 });
  await postRefund(env, { chargeId: 'net_month' });

  const r = await worker.fetch(new Request('https://x/admin/summary?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.totalStarsReceived, 4400, '毛额含已退款订单');
  assert.equal(d.totalStarsRefunded, 400, '退款额来自同一批支付行');
  assert.equal(d.netStarsReceived, 4000, '净额必须是用户真正留下的 Stars');
  assert.equal(d.netStarsReceived, d.totalStarsReceived - d.totalStarsRefunded);

  const html = await (await worker.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env)).text();
  assert.ok(html.includes('id="kpiNet"') && html.includes('净 Stars（收入−退款）'), '后台首屏必须展示净额');
  assert.ok(html.includes('id="kpiRefunded"') && html.includes('已退款 Stars'));
});

test('27) F5 不再 403：首次密钥换 HttpOnly 会话 Cookie，刷新走 Cookie（r127）', async () => {
  const db = makeRefundDB();
  const env = envWith(db);
  const first = await worker.fetch(new Request('https://x/admin?adminSecret=' + encodeURIComponent(ADMIN_SECRET)), env);
  assert.equal(first.status, 200);
  const sc = first.headers.get('set-cookie') || '';
  assert.ok(sc.includes('sd_admin='), '首次带密钥必须签发会话 Cookie');
  assert.ok(sc.includes('HttpOnly') && sc.includes('Secure') && sc.includes('SameSite=Strict'));
  assert.ok(/Max-Age=\d+/.test(sc));
  const token = (sc.match(/sd_admin=([^;]+)/) || [])[1];
  assert.ok(token && token.includes('.'), 'Cookie 里是 HMAC(exp) 会话值，不是 ADMIN_SECRET 本体');
  assert.equal(decodeURIComponent(token).includes(ADMIN_SECRET), false);

  assert.equal((await worker.fetch(new Request('https://x/admin'), env)).status, 403, '无密钥无 Cookie 仍拒绝');
  const viaCookie = await worker.fetch(new Request('https://x/admin', { headers: { cookie: 'sd_admin=' + token } }), env);
  assert.equal(viaCookie.status, 200, '刷新走 Cookie，不应再 403');
  const summary = await worker.fetch(new Request('https://x/admin/summary', { headers: { cookie: 'sd_admin=' + token } }), env);
  assert.equal(summary.status, 200, '后台所有 JSON 端点都要认会话 Cookie');

  const bad = await worker.fetch(new Request('https://x/admin', { headers: { cookie: 'sd_admin=123.bad' } }), env);
  assert.equal(bad.status, 403, '伪造会话必须拒绝');
  const wrongExplicit = await worker.fetch(new Request('https://x/admin?adminSecret=wrong', {
    headers: { cookie: 'sd_admin=' + token },
  }), env);
  assert.equal(wrongExplicit.status, 403, '显式给错密钥不得靠 Cookie 兜底绕过');

  const out = await worker.fetch(new Request('https://x/admin/logout'), env);
  assert.equal(out.status, 200);
  assert.ok((out.headers.get('set-cookie') || '').includes('Max-Age=0'), '退出登录必须清 Cookie');
});

test('28) 后台常驻看板：手动刷新 + 15 秒自动刷新 + 全视图更新（r127）', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  const html = await (await getAdmin('/admin')).text();
  assert.ok(html.includes('id="btnRefresh"') && html.includes('立即刷新'));
  assert.ok(html.includes('id="autoRefresh"') && html.includes('checked'), '默认开启自动刷新');
  assert.ok(html.includes('setInterval(') && html.includes('refreshAll(true)'), '每 15 秒静默刷新所有视图');
  assert.ok(html.includes('refreshSummary()') && html.includes('refreshRecent()'), '净额与最近交易必须一起刷新');
  assert.ok(html.includes('id="btnLogout"') && html.includes('/admin/logout'));
  envForAdmin = null;
});
