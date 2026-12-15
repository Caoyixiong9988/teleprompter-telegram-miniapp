/**
 * payments-worker.js — P3 Telegram Stars 支付账本（Cloudflare Worker, Modules 格式 + D1）
 *
 * 复用：
 *   - shared/verify.js          ：initData HMAC 验签（/invoice、/history 门禁）
 *   - shared/ledger-core.js     ：积分发放语义（grant 三步：ensureUser→atomicAdjust→recordLedger）
 *   - 同一 D1 库 teleprompter-credits（P2 统一积分总账），使"支付 + 积分"可原子 batch。
 *
 * 路由：
 *   POST /payments/webhook   Telegram Stars webhook：pre_checkout→放行；successful_payment→记录+发积分（幂等）
 *   POST /payments/invoice   经 initData 验签；调用 Bot API createInvoiceLink 返回发票链接
 *   GET  /payments/history   经 initData 验签；返回当前用户 Stars 支付历史
 *   GET  /payments/pro-status 经 initData 验签；Pro 权益权威来源（退款/到期后返回 false）
 *   GET  /payments/verify    ADMIN_SECRET 门禁；运营对账
 *   GET  /admin              ADMIN_SECRET 门禁；Stars 对账 + 退款操作界面（含退款按钮）
 *   GET  /admin/summary      ADMIN_SECRET 门禁；对账 JSON
 *   GET  /admin/refunds      ADMIN_SECRET 门禁；可退款交易列表 JSON（带订单身份）
 *   POST /admin/refund       ADMIN_SECRET 门禁；全额退款并原子撤销 Pro / 扣回积分
 *   GET  /admin/refund-records ADMIN_SECRET 门禁；退款审计记录（带被退订单身份）
 *   GET  /admin/refund-requests ADMIN_SECRET 门禁；用户退款申请（带 charge_id）
 *   POST /admin/subscription/adjust ADMIN_SECRET 门禁；手动调整订购期限（仅改到期时间 + 写审计）
 *   GET  /admin/subscription-adjustments ADMIN_SECRET 门禁；期限调整审计
 *   GET  /admin/reports      ADMIN_SECRET 门禁；反馈/举报工单（状态过滤 + 分页）
 *   POST /admin/reports/status ADMIN_SECRET 门禁；工单状态流转
 *   POST /admin/reply        ADMIN_SECRET 门禁；Bot 客服回复（成功才标 resolved）
 *   POST /admin/reconcile    ADMIN_SECRET 门禁；从 Telegram 交易流同步外部退款（不主动退款）
 *
 * 合规：Stars 只经 Telegram 官方；积分仅平台发放、用户只消耗；无 P2P 转账 / 无赌博。
 * 退款铁律：必须等 Bot API refundStarPayment 返回 ok:true，才写本地撤销；
 *          平台没退钱就先撤权益，是最容易引发客诉的顺序错误。
 * r123：paysupport 由「只登记申请」升级为自动审核 + 即时退款 + 即时撤 Pro，
 *       但归属校验 / 14 天窗口 / D1 原子占位 / Bot API 成功才撤权四道护栏不变。
 *
 * secret（占位，部署时填）：BOT_TOKEN、ADMIN_SECRET、WEBHOOK_SECRET（setWebhook 的 secret_token）
 */

import { verifyInitData, getUserIdFromInitData } from '../shared/verify.js';
import {
  processSuccessfulPayment,
  STARS_PRODUCTS,
  getProduct,
  evaluateRefundEligibility,
  REFUND_WINDOW_DAYS,
  revokeAmount,
} from './payments-core.js';

/**
 * Bot API 地址。默认生产；跑 Telegram 官方测试环境（测试 Stars 免费）时把
 * BOT_API_TEST 设为 '1'，路径会变成 https://api.telegram.org/bot<token>/test/METHOD。
 * BOT_API_BASE 可指向自建 Bot API Server，便于完全离线调试。
 * 注意：官方文档里的 `/bot/test/METHOD` 是 `<token>` 被 HTML 吃掉后的显示，实际必须带 token。
 */
export function botApiUrl(env, method){
  const base = (env.BOT_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
  const flag = String(env.BOT_API_TEST || '');
  const testSegment = (flag === '1' || flag === 'true' || flag === 'test') ? 'test/' : '';
  return `${base}/bot${env.BOT_TOKEN}/${testSegment}${method}`;
}

/* 一百一十一轮：订单身份与对账工具。
   Telegram Stars 的退款交易与原支付共用同一个 id（amount 为负），因此 charge_id
   是唯一可靠的「退款 ↔ 缴款」关联键；chargeId 前 8 + 后 4 位作为人工可念的订单短号。 */
const REFUND_TOKEN_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function makeRefundToken(){
  const bytes = new Uint8Array(10);
  try {
    if (globalThis.crypto && globalThis.crypto.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  } catch (e) { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
  return Array.from(bytes, (b) => REFUND_TOKEN_ALPHABET[b % REFUND_TOKEN_ALPHABET.length]).join('');
}
function orderShortOf(chargeId){
  const v = String(chargeId || '');
  if (!v) return '-';
  return v.length <= 12 ? v : v.slice(0, 8) + '…' + v.slice(-4);
}
function productLabel(productId){
  const p = String(productId || '');
  if (p === 'pro_month') return 'Pro 月付';
  if (productId === 'pro_year') return 'Pro 年付';
  if (p === 'credits_starter') return '积分 Starter';
  if (p === 'credits_pro') return '积分 Pro';
  if (p === 'credits_ultra') return '积分 Ultra';
  return p || '历史订单（未记录商品）';
}
function botDate(ms){
  const n = Number(ms);
  if (!(n > 0) || !Number.isFinite(n)) return '-';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric',
    }).format(new Date(n));
  } catch (e) {
    return new Date(n).toISOString().slice(0, 10);
  }
}
/** 退款真正落到平台后，主动给用户一条完成回执；发送失败不影响账本。 */
async function notifyRefundCompleted(env, userId, chargeId, source, proRevoked){
  const uid = Number(userId || 0);
  if (!env || !env.BOT_TOKEN || env.BOT_TOKEN === '__BOT_TOKEN_PLACEHOLDER__' ||
      !Number.isSafeInteger(uid) || uid <= 0) return false;
  // r126：短订单被长订单覆盖时，退短单不会撤 Pro；回执不能再一刀切说「权益已关闭」。
  const text = proRevoked === false
    ? '退款已完成，订单 ' + orderShortOf(chargeId) + ' 的 Stars 已退回；更长期限的 Pro 权益仍然有效。\n' +
      'Refund completed. Stars for order ' + orderShortOf(chargeId) + ' were returned; a longer active Pro subscription remains valid.'
    : '退款已完成，订单 ' + orderShortOf(chargeId) + ' 的 Pro 权益已关闭。\n' +
      'Refund completed. Pro benefits for order ' + orderShortOf(chargeId) + ' are now closed.';
  try {
    const resp = await fetch(botApiUrl(env, 'sendMessage'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: uid, text }),
    });
    const data = await resp.json();
    return !!(data && data.ok);
  } catch (e) { return false; }
}
/** Bot API 的 amount 恒为正数；退款是 outgoing（有 receiver、无 source），id 与原 charge_id 相同。 */
export function extractRefundTransactions(payload){
  const list = payload && Array.isArray(payload.transactions) ? payload.transactions : [];
  const out = [];
  for (const tx of list){
    if (!tx || tx.pending || tx.failed) continue;
    const raw = tx.amount;
    const amount = Number(raw && typeof raw === 'object' ? raw.amount : raw);
    if (!(amount > 0)) continue;
    // Bot API: source=incoming（用户付款），receiver=outgoing（退款/提现）。退款 id 与原付款 charge_id 一致。
    if (!tx.receiver || tx.source) continue;
    const id = String(tx.id || '');
    if (!id) continue;
    out.push({ id, stars: Math.abs(amount), date: Number(tx.date || 0) * 1000 });
  }
  return out;
}
const RECONCILE_STATE = new Map();
const RECONCILE_TTL_MS = 60 * 1000;

// ── D1 Store 适配器（实现 payments-core 的 Store 接口 + ledger-core 的 Store 接口）──
class D1PaymentsStore {
  constructor(db) {
    this.db = db;
  }

  // ── ledger-core Store 接口（供 grant 语义复用；D1 下由下方 batch 直接发，这里仅备审计用）──
  async ensureUser(userId) {
    const now = Date.now();
    await this.db
      .prepare('INSERT OR IGNORE INTO users_credits (user_id, balance, created_at, updated_at) VALUES (?,0,?,?)')
      .bind(userId, now, now)
      .run();
  }
  async getBalance(userId) {
    const row = await this.db
      .prepare('SELECT balance FROM users_credits WHERE user_id = ?')
      .bind(userId)
      .first();
    return row ? row.balance : 0;
  }
  async atomicAdjust(userId, delta) {
    const now = Date.now();
    const info = await this.db
      .prepare('UPDATE users_credits SET balance = balance + ?, updated_at = ? WHERE user_id = ? AND balance + ? >= 0')
      .bind(delta, now, userId, delta)
      .run();
    return (info.meta?.changes ?? 0) > 0;
  }
  async recordLedger({ userId, delta, reason, refType, refId }) {
    const now = Date.now();
    await this.db
      .prepare('INSERT INTO credits_ledger (user_id, delta, reason, ref_type, ref_id, created_at) VALUES (?,?,?,?,?,?)')
      .bind(userId, delta, reason, refType ?? null, refId ?? null, now)
      .run();
  }
  async getLedger(userId, limit = 50) {
    const rows = await this.db
      .prepare('SELECT id, user_id, delta, reason, ref_type, ref_id, created_at FROM credits_ledger WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .bind(userId, limit)
      .all();
    return rows.results ?? [];
  }

  /**
   * 原子记录支付 + 发放积分（幂等）。三条积分 SQL 与 ledger-core#grant 完全一致，
   * 与支付行 INSERT 一起放进同一个 D1 batch（事务原子）；tg_payment_charge_id 唯一约束
   * 保证重复回调命中 UNIQUE → 整批回滚 → 识别为 duplicate，绝不二次发放。
   */
  async recordPaymentAndGrantTxn({ userId, chargeId, stars, creditsGranted, productId, expiresAt }) {
    const now = Date.now();
    try {
      await this.db.batch([
        // 1) 支付行（UNIQUE 是幂等硬保证）；一百一十一轮：自带订单身份，退款/对账不再靠猜
        this.db.prepare(
          'INSERT INTO payments_stars (user_id, tg_payment_charge_id, provider, stars, credits_granted, status, created_at, product_id, expires_at) VALUES (?,?,?,?,?,?,?,?,?)'
        ).bind(userId, chargeId, 'telegram_stars', stars, creditsGranted, 'completed', now, productId || null, expiresAt || null),
        // 2) ensureUser（与 grant 一致）
        this.db.prepare('INSERT OR IGNORE INTO users_credits (user_id, balance, created_at, updated_at) VALUES (?,0,?,?)')
          .bind(userId, now, now),
        // 3) atomicAdjust（与 grant 一致）
        this.db.prepare('UPDATE users_credits SET balance = balance + ?, updated_at = ? WHERE user_id = ?')
          .bind(creditsGranted, now, userId),
        // 4) recordLedger（与 grant 一致）
        this.db.prepare('INSERT INTO credits_ledger (user_id, delta, reason, ref_type, ref_id, created_at) VALUES (?,?,?,?,?,?)')
          .bind(userId, creditsGranted, 'stars_purchase', 'stars', chargeId, now),
      ]);
      return { inserted: true };
    } catch (e) {
      const msg = String((e && e.message) || e);
      // 重复 charge_id 触发唯一约束 → 视为已处理，不二次发放
      if (/UNIQUE|unique|constraint|tg_payment_charge_id/i.test(msg)) {
        return { inserted: false, duplicate: true };
      }
      throw e;
    }
  }

  async getPaymentHistory(userId, limit = 50) {
    const rows = await this.db
      .prepare(
        'SELECT id, user_id, tg_payment_charge_id, provider, stars, credits_granted, status, created_at, product_id, expires_at FROM payments_stars WHERE user_id = ? ORDER BY id DESC LIMIT ?'
      )
      .bind(userId, limit)
      .all();
    return rows.results ?? [];
  }

  async getRecentPayments(limit = 20) {
    const rows = await this.db
      .prepare(
        'SELECT id, user_id, tg_payment_charge_id, provider, stars, credits_granted, status, created_at, product_id, expires_at FROM payments_stars ORDER BY id DESC LIMIT ?'
      )
      .bind(limit)
      .all();
    return rows.results ?? [];
  }

  async countPayments() {
    const row = await this.db.prepare('SELECT COUNT(*) AS c FROM payments_stars').first();
    return row ? row.c : 0;
  }

  /**
   * 当前 Pro 用户清单（admin 演练用）。数据全来自现有 D1 表，不新增表、不新增定时任务：
   * users_pro 订阅行 LEFT JOIN payments_stars 取购买时间，LEFT JOIN refunds 取退款状态。
   * 退款成功的行会被 recordRefundTxn 从 users_pro 删除，因此「清单里有」本身就意味着未被退款仍有效；
   * 仍保留 refunded 字段是为了让运营在历史对账时一眼看出这笔 charge 已被处理过。
   */
  async getProUsers(limit = 100) {
    const rows = await this.db
      .prepare(
        'SELECT p.user_id, p.product_id, p.charge_id, p.stars, p.expires_at, p.created_at, ' +
        'pay.product_id AS payment_product_id, pay.expires_at AS payment_expires_at, ' +
        'pay.created_at AS purchased_at, ' +
        'CASE WHEN r.id IS NOT NULL THEN 1 ELSE 0 END AS refunded ' +
        'FROM users_pro p ' +
        'LEFT JOIN payments_stars pay ON pay.tg_payment_charge_id = p.charge_id ' +
        'LEFT JOIN refunds r ON r.tg_payment_charge_id = p.charge_id ' +
        'ORDER BY p.created_at DESC LIMIT ?'
      )
      .bind(limit)
      .all();
    return rows.results ?? [];
  }

  /** 最近交易按 user_id / chargeId 过滤（admin 演练用；不新增表）。 */
  async getRecentPaymentsFiltered({ userId, chargeId, limit = 50 } = {}) {
    let sql = 'SELECT id, user_id, tg_payment_charge_id, provider, stars, credits_granted, status, created_at, product_id, expires_at FROM payments_stars WHERE 1=1';
    const binds = [];
    if (userId) { sql += ' AND CAST(user_id AS TEXT) = ?'; binds.push(String(userId)); }
    if (chargeId) { sql += ' AND tg_payment_charge_id = ?'; binds.push(String(chargeId)); }
    sql += ' ORDER BY id DESC LIMIT ?';
    binds.push(limit);
    const rows = await this.db.prepare(sql).bind(...binds).all();
    return rows.results ?? [];
  }

  /**
   * 原子记录 Pro 订阅支付 + 写入/更新 users_pro（幂等；charge_id 唯一约束防重复）。
   * Pro 不发放积分，仅写订阅行（到期前有效）。
   */
  async grantPro({ userId, chargeId, productId, stars, expiresAt }) {
    const now = Date.now();
    try {
      await this.db.batch([
        this.db.prepare(
          'INSERT INTO payments_stars (user_id, tg_payment_charge_id, provider, stars, credits_granted, status, created_at, product_id, expires_at) VALUES (?,?,?,?,?,?,?,?,?)'
        ).bind(userId, chargeId, 'telegram_stars', stars, 0, 'completed', now, productId, expiresAt),
        // r126：权益只能延长、不能被短套餐缩短。保留「到期更晚」那一笔的商品/订单/到期/购买时间，
        // 这样退掉后来买的月付（charge_id 不同）不会误撤仍在有效期内的年付。原子 CASE，避免并发读改写竞态。
        this.db.prepare(
          'INSERT INTO users_pro (user_id, product_id, charge_id, stars, expires_at, created_at) VALUES (?,?,?,?,?,?) ' +
          'ON CONFLICT(user_id) DO UPDATE SET ' +
          'product_id = CASE WHEN users_pro.expires_at > excluded.expires_at THEN users_pro.product_id ELSE excluded.product_id END, ' +
          'charge_id  = CASE WHEN users_pro.expires_at > excluded.expires_at THEN users_pro.charge_id  ELSE excluded.charge_id  END, ' +
          'stars      = CASE WHEN users_pro.expires_at > excluded.expires_at THEN users_pro.stars      ELSE excluded.stars      END, ' +
          'expires_at = CASE WHEN users_pro.expires_at > excluded.expires_at THEN users_pro.expires_at ELSE excluded.expires_at END, ' +
          'created_at = CASE WHEN users_pro.expires_at > excluded.expires_at THEN users_pro.created_at ELSE excluded.created_at END'
        ).bind(userId, productId, chargeId, stars, expiresAt, now),
      ]);
      return { inserted: true };
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/UNIQUE|unique|constraint|tg_payment_charge_id/i.test(msg)) {
        return { inserted: false, duplicate: true };
      }
      throw e;
    }
  }

  async getProStatus(userId) {
    const row = await this.db
      .prepare('SELECT user_id, product_id, charge_id, expires_at, created_at FROM users_pro WHERE user_id = ?')
      .bind(userId)
      .first();
    if (!row) return { pro: false };
    const now = Date.now();
    if (row.expires_at && row.expires_at <= now) return { pro: false, expired: true, chargeId: row.charge_id || '' };
    return { pro: true, productId: row.product_id, expiresAt: row.expires_at,
      chargeId: row.charge_id || '', purchasedAt: row.created_at || 0,
      orderShort: orderShortOf(row.charge_id) };
  }

  /**
   * 一百二十轮：管理端手动调整订购期限。
   * 只改 users_pro.expires_at，不碰支付/退款行；旧值与原因同批写审计，原子提交。
   * 用户不存在时返回 user_not_found，绝不 INSERT 新订阅（不能凭空造 Pro）。
   */
  async getProRow(userId) {
    const row = await this.db
      .prepare('SELECT user_id, product_id, charge_id, stars, expires_at, created_at FROM users_pro WHERE user_id = ?')
      .bind(userId)
      .first();
    return row || null;
  }

  async adjustProExpiry({ userId, expiresAt, reason, actor }) {
    const old = await this.getProRow(userId);
    if (!old) return { ok: false, error: 'user_not_found' };
    const now = Date.now();
    await this.db.batch([
      this.db.prepare('UPDATE users_pro SET expires_at = ? WHERE user_id = ?').bind(expiresAt, userId),
      this.db.prepare(
        'INSERT INTO subscription_adjustments (user_id, charge_id, product_id, old_expires_at, new_expires_at, reason, actor, created_at) VALUES (?,?,?,?,?,?,?,?)'
      ).bind(userId, old.charge_id || null, old.product_id || null,
        old.expires_at ?? null, expiresAt, reason, actor || 'admin', now),
    ]);
    return { ok: true, previousExpiresAt: old.expires_at ?? null, expiresAt };
  }

  async getSubscriptionAdjustments(limit = 50) {
    const rows = await this.db
      .prepare(
        'SELECT id, user_id, charge_id, product_id, old_expires_at, new_expires_at, reason, actor, created_at FROM subscription_adjustments ORDER BY id DESC LIMIT ?'
      )
      .bind(limit)
      .all();
    return rows.results ?? [];
  }

  // ── 一百二十二轮：反馈/举报工单（P7 reports 表只读 + 状态流转）──
  async getReports({ status = '', limit = 50, offset = 0 } = {}) {
    const where = status ? ' WHERE status = ?' : '';
    const args = status ? [status, limit, offset] : [limit, offset];
    const rows = await this.db
      .prepare('SELECT id, type, target_id, detail, user_id, status, created_at FROM reports' +
        where + ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?')
      .bind(...args)
      .all();
    return rows.results ?? [];
  }

  async countReports(status = '') {
    const stmt = status
      ? this.db.prepare('SELECT COUNT(*) AS c FROM reports WHERE status = ?').bind(status)
      : this.db.prepare('SELECT COUNT(*) AS c FROM reports');
    const row = await stmt.first();
    return row?.c ?? 0;
  }

  async getReportById(id) {
    const row = await this.db
      .prepare('SELECT id, type, target_id, detail, user_id, status, created_at FROM reports WHERE id = ?')
      .bind(id)
      .first();
    return row || null;
  }

  async updateReportStatus(id, status) {
    const info = await this.db
      .prepare('UPDATE reports SET status = ? WHERE id = ?').bind(status, id).run();
    return Number(info?.meta?.changes || 0) > 0;
  }

  // ── 退款相关 ──────────────────────────────────────────────
  async getPaymentByChargeId(chargeId) {
    const row = await this.db
      .prepare(
        'SELECT id, user_id, tg_payment_charge_id, stars, credits_granted, status, created_at, product_id, expires_at FROM payments_stars WHERE tg_payment_charge_id = ?'
      )
      .bind(chargeId)
      .first();
    return row || null;
  }

  async getRefundByChargeId(chargeId) {
    const row = await this.db
      .prepare('SELECT id FROM refunds WHERE tg_payment_charge_id = ?').bind(chargeId).first();
    return row || null;
  }

  /**
   * 退款本地落账（单个 D1 batch，原子）。
   * 调用前必须已确认 Bot API refundStarPayment 返回 ok:true —— 平台没退钱，绝不撤权益。
   * Pro 按 charge_id 精确撤销；积分只扣回仍在余额里的部分，不追成负数、不产生用户间转账。
   */
  async recordRefundTxn({ payment, forced, source }) {
    const now = Date.now();
    const balance = await this.getBalance(payment.user_id);
    const creditsToRevoke = revokeAmount(balance, payment.credits_granted);
    const proRow = await this.db
      .prepare('SELECT user_id, product_id, expires_at FROM users_pro WHERE charge_id = ?')
      .bind(payment.tg_payment_charge_id)
      .first();
    const proRevoked = proRow ? 1 : 0;
    // 订单身份优先取支付行（新数据必有）；老数据回退到 users_pro；都没有就留空，绝不猜商品。
    const productId = payment.product_id || (proRow && proRow.product_id) || null;
    const expiresAt = payment.expires_at || (proRow && proRow.expires_at) || null;
    const paymentCreatedAt = payment.created_at || now;
    const orderShort = orderShortOf(payment.tg_payment_charge_id);

    const stmts = [
      this.db.prepare("UPDATE payments_stars SET status = 'refunded' WHERE tg_payment_charge_id = ?")
        .bind(payment.tg_payment_charge_id),
      this.db.prepare(
        'INSERT INTO refunds (user_id, tg_payment_charge_id, stars, credits_revoked, pro_revoked, forced, created_at, product_id, payment_created_at, order_short, source) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
      ).bind(payment.user_id, payment.tg_payment_charge_id, payment.stars, creditsToRevoke,
        proRevoked, forced ? 1 : 0, now, productId, paymentCreatedAt, orderShort, source || 'admin'),
      // 精确按 charge_id 撤销：用户若随后买了更长订阅覆盖了 users_pro 行，退旧单不会误撤当前有效订阅
      this.db.prepare('DELETE FROM users_pro WHERE charge_id = ?').bind(payment.tg_payment_charge_id),
      // 申请单随退款关闭；同一笔重复申请也一并结案，避免后台一直显示 pending。
      this.db.prepare("UPDATE refund_requests SET status = 'done' WHERE charge_id = ? AND status = 'pending'")
        .bind(payment.tg_payment_charge_id),
    ];
    if (creditsToRevoke > 0) {
      stmts.push(
        this.db.prepare('UPDATE users_credits SET balance = balance - ?, updated_at = ? WHERE user_id = ?')
          .bind(creditsToRevoke, now, payment.user_id),
        this.db.prepare('INSERT INTO credits_ledger (user_id, delta, reason, ref_type, ref_id, created_at) VALUES (?,?,?,?,?,?)')
          .bind(payment.user_id, -creditsToRevoke, 'refund_revoke', 'refund', payment.tg_payment_charge_id, now)
      );
    }
    try {
      await this.db.batch(stmts);
      return { ok: true, creditsRevoked: creditsToRevoke, proRevoked: !!proRevoked };
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/UNIQUE|unique|constraint/i.test(msg)) return { ok: false, duplicate: true };
      throw e;
    }
  }

  /**
   * r123 自动退款并发护栏：把 completed 原子占位成 refunding。
   * 只有抢到占位的请求才能调 Bot API 退款，杜绝 webhook 重投导致的重复退款。
   */
  async claimRefund(chargeId) {
    const info = await this.db
      .prepare("UPDATE payments_stars SET status = 'refunding' WHERE tg_payment_charge_id = ? AND status = 'completed'")
      .bind(chargeId).run();
    return Number(info && info.meta && info.meta.changes || 0) > 0;
  }

  /** Bot API 拒绝/网络失败时归还占位，用户可再次申请。 */
  async releaseRefundClaim(chargeId) {
    await this.db
      .prepare("UPDATE payments_stars SET status = 'completed' WHERE tg_payment_charge_id = ? AND status = 'refunding'")
      .bind(chargeId).run();
  }

  /** 退款申请（申请≠退款，零资金/权益副作用）。 */
  async recordRefundRequest({ userId, chargeId, productId, source }) {
    const now = Date.now();
    await this.db.prepare(
      'INSERT INTO refund_requests (user_id, charge_id, product_id, source, status, created_at) VALUES (?,?,?,?,?,?)'
    ).bind(String(userId), String(chargeId), productId || null, source || 'bot', 'pending', now).run();
    return { ok: true, createdAt: now };
  }

  /** 为当前 Pro 订单签发 ≤64 字符的退款深链 token；同订单复用，30 天有效。 */
  async issueRefundToken({ userId, chargeId, productId }) {
    if (!chargeId) return '';
    const now = Date.now();
    const old = await this.db.prepare(
      'SELECT token FROM refund_link_tokens WHERE user_id = ? AND charge_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1'
    ).bind(String(userId), String(chargeId), now).first();
    if (old && old.token) return String(old.token);
    const token = makeRefundToken();
    await this.db.prepare(
      'INSERT INTO refund_link_tokens (token, user_id, charge_id, product_id, created_at, expires_at) VALUES (?,?,?,?,?,?)'
    ).bind(token, String(userId), String(chargeId), productId || null, now,
      now + 30 * 24 * 3600 * 1000).run();
    return token;
  }

  /** Bot 收到 ?start=paysupport_<token> 后反查订单；必须校验 user_id 与有效期。 */
  async resolveRefundToken(token, userId) {
    const row = await this.db.prepare(
      'SELECT user_id, charge_id, product_id, expires_at FROM refund_link_tokens WHERE token = ?'
    ).bind(String(token)).first();
    if (!row || String(row.user_id) !== String(userId)) return null;
    if (!(row.expires_at > Date.now())) return null;
    return row;
  }

  async getRefundRequests(limit = 50) {
    const rows = await this.db.prepare(
      'SELECT id, user_id, charge_id, product_id, source, status, created_at FROM refund_requests ORDER BY id DESC LIMIT ?'
    ).bind(limit).all();
    return rows.results ?? [];
  }

  /** 已成功退款的审计记录：每条自带被退订单身份。 */
  async getRefundHistory(limit = 50) {
    const rows = await this.db.prepare(
      'SELECT id, user_id, tg_payment_charge_id, stars, credits_revoked, pro_revoked, forced, created_at, product_id, payment_created_at, order_short, source ' +
      'FROM refunds ORDER BY id DESC LIMIT ?'
    ).bind(limit).all();
    return rows.results ?? [];
  }

  /** 对账用：仍未被本地标记为退款的 charge_id 清单。 */
  async getPendingChargeIds(userId = '') {
    let sql = "SELECT tg_payment_charge_id, product_id FROM payments_stars WHERE status != 'refunded'";
    const binds = [];
    if (userId) { sql += ' AND CAST(user_id AS TEXT) = ?'; binds.push(String(userId)); }
    const rows = await this.db.prepare(sql).bind(...binds).all();
    return rows.results ?? [];
  }

  /** 当前仍可申请退款的订单：已完成、未退款、14 天内；只认支付行，不靠缓存猜。 */
  async getRefundablePayment(userId, now = Date.now()) {
    const since = now - REFUND_WINDOW_DAYS * 86400000;
    const row = await this.db.prepare(
      "SELECT tg_payment_charge_id, product_id, created_at FROM payments_stars " +
      "WHERE CAST(user_id AS TEXT) = ? AND status = 'completed' AND created_at >= ? " +
      "AND product_id LIKE 'pro_%' ORDER BY created_at DESC LIMIT 1"
    ).bind(String(userId), since).first();
    if (!row || !row.tg_payment_charge_id) return null;
    return {
      tg_payment_charge_id: String(row.tg_payment_charge_id),
      product_id: row.product_id || '',
      created_at: Number(row.created_at || 0),
    };
  }
}

// ── HTTP 工具 ──────────────────────────────────────────────
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type, x-telegram-bot-api-secret-token, x-admin-secret',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    },
  });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

// 验签并取 user_id（复用 P2 verify.js）
async function authUser(initData, env) {
  const v = await verifyInitData(initData, env.BOT_TOKEN);
  if (!v.valid) return { ok: false, status: 401, error: v.reason };
  const userId = getUserIdFromInitData(initData);
  if (!userId) return { ok: false, status: 401, error: 'no_user_id' };
  return { ok: true, userId };
}

// ── 各端点 ─────────────────────────────────────────────────
// Webhook：Telegram Stars 回调（pre_checkout / successful_payment）
async function handleWebhook(request, env) {
  // 1) webhook 签名校验（setWebhook 时设置的 secret_token）
  const secret = request.headers.get('x-telegram-bot-api-secret-token');
  if (!env.WEBHOOK_SECRET || secret !== env.WEBHOOK_SECRET) {
    return json({ error: 'unauthorized' }, 401);
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return json({ error: 'bad_json' }, 400);
  }

  // 2) pre_checkout_query：必须应答 ok（此时尚未扣款，只做放行；商品为功能解锁积分包）
  if (update.pre_checkout_query) {
    const pcq = update.pre_checkout_query;
    // Telegram webhook 支持"以方法作为响应体"：直接返回 answerPreCheckoutQuery
    return json({ method: 'answerPreCheckoutQuery', pre_checkout_query_id: pcq.id, ok: true });
  }

  // 3) successful_payment：记录 + 原子发积分（幂等）
  const msg = update.message;
  if (msg && msg.successful_payment) {
    const sp = msg.successful_payment;
    const chargeId = sp.telegram_payment_charge_id; // 官方唯一支付号
    const stars = sp.total_amount;                  // XTR：金额即为 Stars 数
    const productId = sp.invoice_payload;           // 我们下单时填的 productId
    const userId = String((msg.from && msg.from.id) || '');
    if (!chargeId) return json({ ok: false, error: 'missing_charge_id' }, 200);

    // Pro 订阅商品：写 users_pro（到期前有效），不发放积分
    const product = getProduct(productId);
    if (product && product.kind === 'pro') {
      const store = new D1PaymentsStore(env.DB);
      const expiresAt = Date.now() + (productId === 'pro_year' ? 365 : 30) * 24 * 3600 * 1000;
      const res = await store.grantPro({ userId, chargeId, productId, stars, expiresAt });
      return json({ ok: true, pro: true, duplicate: !!res.duplicate, productId });
    }

    const store = new D1PaymentsStore(env.DB);
    const res = await processSuccessfulPayment(store, { userId, chargeId, stars, productId });
    if (!res.ok) {
      // 未知商品：不发放积分。已回 200 让 Telegram 收下（不再重试），仅留痕于日志。
      return json({ ok: false, error: res.reason }, 200);
    }
    return json({ ok: true, duplicate: !!res.duplicate, creditsGranted: res.creditsGranted });
  }

  // 一百一十一轮：退款深链必须携带 charge_id，申请才能精确到某一笔缴款。
  /* r123：用户明确要求「有客户申请就批准」。从「只写申请单等管理员执行」改为
     自动审核 + 即时退款 + 即时撤权，但保留三道不可拆的护栏：
       ① 订单必须属于发起请求的 Telegram 用户（深链 token 也按 user_id 反查）；
       ② 14 天窗口 + 未退款 + D1 原子占位（claimRefund），杜绝重投/连点重复退款；
       ③ 只有 Bot API refundStarPayment 返回 ok:true 才写本地账并撤 Pro。
     任何一步失败都归还占位、保留 Pro、给用户明确原因，绝不「假装已退」。 */
  const refundText = msg && typeof msg.text === 'string' ? msg.text.trim() : '';
  const pm = refundText.match(/^\/(?:start\s+)?paysupport(?:[_\s]+([A-Za-z0-9_\-]{6,256}))?\b/i);
  if (msg && pm) {
    let chargeId = String(pm[1] || '').trim();
    const rUid = String((msg.from && msg.from.id) || '');
    const store = env.DB ? new D1PaymentsStore(env.DB) : null;
    // 短 token 是 Telegram start 参数的安全载体；长 id 仍兼容历史消息/人工发送。
    if (store && chargeId && chargeId.length < 20) {
      try {
        const resolved = await store.resolveRefundToken(chargeId, rUid);
        if (resolved && resolved.charge_id) chargeId = String(resolved.charge_id);
      } catch (e) { chargeId = ''; }
    }
    let status = { pro: false, expiresAt: 0 };
    if (store && rUid) {
      try { status = await store.getProStatus(rUid); } catch (e) { status = { pro: false, expiresAt: 0 }; }
    }
    let payment = null;
    if (store && chargeId) {
      try { payment = await store.getPaymentByChargeId(chargeId); } catch (e) { payment = null; }
    }
    const owned = !!(payment && String(payment.user_id) === rUid);
    const order = payment
      ? orderShortOf(chargeId) + '｜' + productLabel(payment.product_id) + '｜' + payment.stars + ' Stars'
      : '';

    // 状态判定：已退款 / 不属于本人 / 无可退订单，一律不发起 Bot API。
    let reply;
    let refundResult = null;
    let recorded = false;
    if (chargeId && !owned) {
      reply = '无法把这笔订单退给当前账号，请从 Pro 面板重新点击「立即退款」。\nThis order cannot be refunded to this account; please tap the refund button in the Pro panel again.';
    } else if (owned && payment && (payment.status === 'refunded' || await store.getRefundByChargeId(chargeId))) {
      reply = '该订单已经完成退款，不能重复申请；Stars 已退回，Pro 权益已关闭。\nThis order has already been refunded; Stars were returned and Pro benefits are closed.';
    } else if (!owned || !payment) {
      reply = '未找到属于当前账号的可退款订单；请从 Pro 面板点击「立即退款」以获取绑定订单的深链。\nNo refundable order was found for this account; please tap the refund button in the Pro panel to get an order-bound link.';
    } else {
      // 有本人未退订单 → 自动审核并即时退款（含 14 天窗口 + 原子占位）。
      // 申请单仍落库（source=bot_auto，随后由 recordRefundTxn 结案），保留「谁在何时申请」的审计链。
      try {
        await store.recordRefundRequest({
          userId: rUid, chargeId,
          productId: payment.product_id || status.productId || null,
          source: 'bot_auto',
        });
        recorded = true;
      } catch (e) {}
      refundResult = await autoRefundOwnedPayment(store, env, payment, rUid, order);
      reply = refundResult.reply;
    }

    // 回执发出去之前，本地账本必须已经如实反映结果。
    if (owned && payment && refundResult && refundResult.ok) {
      status = await store.getProStatus(rUid).catch(function () { return { pro: false }; });
    }
    try {
      if (env.BOT_TOKEN && msg.chat && msg.chat.id) {
        await fetch(botApiUrl(env, 'sendMessage'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: msg.chat.id, text: reply }),
        });
      }
    } catch (e) {}
    return json({ ok: true, refund_support: true, pro: !!status.pro,
      chargeId: chargeId || '', refundCompleted: !!(refundResult && refundResult.ok),
      refundRequestRecorded: recorded, orderShort: owned ? orderShortOf(chargeId) : '' });
  }

  /* r133 内部测试轨道：Mini App 地址栏不可编辑、聊天里点自己的 startapp 深链
     被 Telegram 视作 no-op，真机无法开启「高清导出」面板。用 Bot API 原生
     web_app 内联按钮回一条「打开」消息，点按钮由 Telegram 直接带完整 URL
     （含 ?videoExport=1）启动 Mini App——这是真机唯一稳定入口。
     仅内部测试、不接收银台、不涉及价格；任意用户发 /video 都能拿到入口按钮，
     但档位仍由 /video/entitlement 服务端权威裁定，普通用户拿不到 HD。 */
  const videoCmd = refundText.match(/^\/(?:start\s+)?video\b/i);
  if (msg && videoCmd) {
    const appUrl = 'https://teleprompter-49y.pages.dev/?videoExport=1';
    const replyMarkup = {
      inline_keyboard: [[{ text: '打开高清导出测试面板', web_app: { url: appUrl } }]],
    };
    const text = '点下面按钮打开「高清视频导出」内部测试面板（测试轨道，不收费）：';
    try {
      if (env.BOT_TOKEN && msg.chat && msg.chat.id) {
        await fetch(botApiUrl(env, 'sendMessage'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: msg.chat.id, text, reply_markup: replyMarkup }),
        });
      }
    } catch (e) {}
    return json({ ok: true, video_entry: true });
  }

  // 其它更新（普通消息等）忽略
  return json({ ok: true });
}

/**
 * r123 自动退款核心（仅处理已通过「归属本人 + 未退款」判定的订单）。
 * 14 天窗口 → 原子占位 → Bot API 真退 → 本地原子撤权；失败一律归还占位、保留 Pro。
 * 与管理员 /admin/refund 共用同一条退款铁律：平台没退钱，绝不撤权益。
 */
async function autoRefundOwnedPayment(store, env, payment, userId, order) {
  const chargeId = String(payment.tg_payment_charge_id || '');
  const uid = Number(userId);
  if (!chargeId || !Number.isSafeInteger(uid) || uid <= 0) {
    return { ok: false, reply: '订单信息异常，无法自动退款。\nOrder data is invalid; automatic refund was not performed.' };
  }
  if (!env.BOT_TOKEN || env.BOT_TOKEN === '__BOT_TOKEN_PLACEHOLDER__') {
    return { ok: false, reply: '退款通道暂不可用，请稍后再试；本次未扣减 Stars。\nRefund channel is unavailable; please retry later. No Stars were deducted.' };
  }
  const e = evaluateRefundEligibility({ createdAt: payment.created_at, now: Date.now() });
  if (!e.ok) {
    return { ok: false, reason: e.reason,
      reply: '该订单已超过 ' + REFUND_WINDOW_DAYS + ' 天退款窗口，无法自动退款；如需人工处理请联系客服。\nThis order is outside the ' + REFUND_WINDOW_DAYS + '-day refund window; contact support for manual review.' };
  }
  // 原子占位：抢不到说明另一路正在退 / 已经退，绝不重复调 Bot API。
  let claimed = false;
  try { claimed = await store.claimRefund(chargeId); } catch (err) { claimed = false; }
  if (!claimed) {
    return { ok: false, reason: 'already_refunded_or_in_flight',
      reply: '该订单正在退款处理中或已完成退款，请勿重复提交。\nThis order is already being refunded or has been refunded; please do not submit again.' };
  }
  let data;
  try {
    const resp = await fetch(botApiUrl(env, 'refundStarPayment'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: uid, telegram_payment_charge_id: chargeId }),
    });
    data = await resp.json();
  } catch (err) {
    try { await store.releaseRefundClaim(chargeId); } catch (e2) {}
    return { ok: false, reason: 'refund_api_failed',
      reply: '退款服务连接失败，Stars 未退回、Pro 仍有效；请稍后重新点击退款。\nRefund service is unreachable. Stars were not returned and Pro remains active; please retry later.' };
  }
  if (!data || !data.ok) {
    try { await store.releaseRefundClaim(chargeId); } catch (e2) {}
    return { ok: false, reason: 'refund_rejected', detail: data && data.description,
      reply: '平台拒绝了本次退款（' + String((data && data.description) || 'unknown') + '），Stars 未退回、Pro 仍有效；请稍后重试或联系客服。\nThe refund was rejected (' + String((data && data.description) || 'unknown') + '). Stars were not returned and Pro remains active.' };
  }
  // 平台已确认退钱，才写本地账并原子撤 Pro。
  let res;
  try { res = await store.recordRefundTxn({ payment, forced: !!e.forced, source: 'auto_bot' }); }
  catch (err) {
    return { ok: false, reason: 'ledger_failed',
      reply: '退款已在平台完成，但本地记账异常；请勿重复申请，联系客服处理。\nThe refund completed on the platform but local bookkeeping failed. Do not apply again; contact support.' };
  }
  if (!res.ok) {
    return { ok: false, reason: 'already_refunded',
      reply: '该订单已经完成退款，不能重复申请。\nThis order has already been refunded.' };
  }
  await notifyRefundCompleted(env, uid, chargeId, 'auto_bot', res.proRevoked);
  const tailZh = res.proRevoked
    ? ' Pro 权益已关闭，请重新打开小程序以刷新状态。'
    : ' 由于仍有更长期限的有效订阅，Pro 权益保持有效。';
  const tailEn = res.proRevoked
    ? ' Pro benefits are now closed. Reopen the mini app to refresh.'
    : ' A longer active Pro subscription remains, so Pro benefits stay valid.';
  return { ok: true, stars: payment.stars, proRevoked: res.proRevoked,
    reply: '退款已自动审核通过并立即执行：订单 ' + order + ' 的 ' + payment.stars + ' Stars 已退回。' + tailZh +
      '\nRefund approved and completed: ' + payment.stars + ' Stars for order ' + order + ' were returned.' + tailEn };
}

// 创建发票：经 initData 验签 → 调 Bot API createInvoiceLink（XTR / Stars）→ 返回链接
async function handleInvoice(body, env) {
  const a = await authUser(body.initData, env);
  if (!a.ok) return json({ error: a.error }, a.status);

  const productId = body.productId;
  const product = STARS_PRODUCTS[productId];
  if (!product) return json({ error: 'unknown_product' }, 400);

  const url = botApiUrl(env, 'createInvoiceLink');
  const payload = {
    title: product.title,
    description: product.description,
    payload: productId,            // 回传作为 invoice_payload，webhook 据此发积分
    provider_token: '',            // XTR（Stars）必须为空
    currency: 'XTR',
    prices: [{ label: product.title, amount: product.stars }],
  };
  let data;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    data = await resp.json();
  } catch (e) {
    return json({ error: 'invoice_create_failed', detail: String(e && e.message) }, 502);
  }
  if (!data || !data.ok) {
    return json({ error: 'invoice_create_failed', detail: data && data.description }, 502);
  }
  return json({
    invoiceLink: data.result,
    productId,
    stars: product.stars,
    credits: product.credits,
  });
}

// 历史：经 initData 验签
async function handleHistory(initData, env) {
  const a = await authUser(initData, env);
  if (!a.ok) return json({ error: a.error }, a.status);
  const store = new D1PaymentsStore(env.DB);
  const history = await store.getPaymentHistory(a.userId, 50);
  return json({ history });
}

// 管理对账：ADMIN_SECRET 门禁
async function handleVerify(request, env) {
  const provided =
    request.headers.get('x-admin-secret') ||
    new URL(request.url).searchParams.get('adminSecret');
  if (!env.ADMIN_SECRET || provided !== env.ADMIN_SECRET) {
    return json({ error: 'forbidden' }, 403);
  }
  const store = new D1PaymentsStore(env.DB);
  const total = await store.countPayments();
  const recent = await store.getRecentPayments(20);
  return json({ ok: true, total, recent });
}

// ── 平台对账：聚合收到 Stars 总额 / 退款额 / 净额 / 兑换积分总量 / 笔数（ADMIN_SECRET 门禁）──
// r127：净额与毛额必须来自同一条 SQL、同一批支付行，避免两个口径对不上。
const STARS_AGG_SQL =
  "SELECT COALESCE(SUM(stars),0) AS stars, " +
  "COALESCE(SUM(CASE WHEN status='refunded' THEN stars ELSE 0 END),0) AS refunded_stars, " +
  "COALESCE(SUM(CASE WHEN status='refunded' THEN 0 ELSE stars END),0) AS net_stars, " +
  "COALESCE(SUM(credits_granted),0) AS credits FROM payments_stars";

// r127：后台会话 Cookie。首次带 adminSecret 打开页面时写入 HttpOnly Cookie，
// 之后 F5 用 Cookie 鉴权——页面 JS 仍会把 URL 里的密钥抹掉，但刷新不再 403。
// Cookie 里只放 HMAC(exp) 会话值，不放 ADMIN_SECRET 本体；7 天自动过期，可主动退出。
const ADMIN_COOKIE = 'sd_admin';
const ADMIN_SESSION_MS = 7 * 24 * 3600 * 1000;

function adminCookieValue(request) {
  const raw = request.headers.get('cookie') || '';
  const parts = raw.split(';');
  for (const part of parts) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === ADMIN_COOKIE) return part.slice(i + 1).trim();
  }
  return '';
}

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signAdminSession(env, exp) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(String(env.ADMIN_SECRET)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(exp)));
  return String(exp) + '.' + b64url(new Uint8Array(sig));
}

async function verifyAdminSession(env, value) {
  if (!env.ADMIN_SECRET || !value) return false;
  const dot = String(value).lastIndexOf('.');
  if (dot < 1) return false;
  const exp = Number(value.slice(0, dot));
  const now = Date.now();
  if (!Number.isSafeInteger(exp) || exp <= now || exp > now + ADMIN_SESSION_MS + 1000) return false;
  return (await signAdminSession(env, exp)) === String(value);
}

async function requireAdmin(request, env) {
  if (!env.ADMIN_SECRET) return { ok: false };
  const explicit =
    request.headers.get('x-admin-secret') ||
    new URL(request.url).searchParams.get('adminSecret');
  // 显式给了密钥就以它为准：给了错的不能靠 Cookie 兜底绕过。
  if (explicit) return { ok: explicit === env.ADMIN_SECRET };
  const cookie = adminCookieValue(request);
  return { ok: !!(cookie && await verifyAdminSession(env, cookie)) };
}

async function handleAdminSummary(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const store = new D1PaymentsStore(env.DB);
  const total = await store.countPayments();
  const agg = await env.DB.prepare(STARS_AGG_SQL).first();
  const recent = await store.getRecentPayments(20);
  return json({
    ok: true,
    totalPayments: total,
    totalStarsReceived: agg ? agg.stars : 0,
    totalStarsRefunded: agg ? agg.refunded_stars : 0,
    netStarsReceived: agg ? agg.net_stars : 0,
    totalCreditsGranted: agg ? agg.credits : 0,
    recent,
  });
}

// ── 退款（管理员操作）──────────────────────────────────────
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// 可退款交易列表（JSON，便于脚本核对与自动化测试）
async function handleRefundList(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const store = new D1PaymentsStore(env.DB);
  const url = new URL(request.url);
  const userId = (url.searchParams.get('userId') || '').trim();
  const chargeId = (url.searchParams.get('chargeId') || '').trim();
  const recent = (userId || chargeId)
    ? await store.getRecentPaymentsFiltered({ userId, chargeId, limit: 50 })
    : await store.getRecentPayments(50);
  const now = Date.now();
  const items = (recent || []).map((r) => {
    const e = evaluateRefundEligibility({ createdAt: r.created_at, now });
    return {
      chargeId: r.tg_payment_charge_id,
      userId: r.user_id,
      stars: r.stars,
      creditsGranted: r.credits_granted,
      status: r.status,
      createdAt: r.created_at,
      productId: r.product_id || '',
      expiresAt: r.expires_at || 0,
      orderShort: orderShortOf(r.tg_payment_charge_id),
      refundable: r.status !== 'refunded' && e.ok,
      expired: e.reason === 'refund_window_expired',
      daysLeft: e.daysLeft ?? 0,
    };
  });
  return json({ ok: true, windowDays: REFUND_WINDOW_DAYS, filters: { userId, chargeId }, items });
}

/** 当前 Pro 用户清单（admin 演练用）；有效性以 expires_at 为准，与 /payments/pro-status 同源。 */
async function handleAdminProUsers(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const store = new D1PaymentsStore(env.DB);
  const rows = await store.getProUsers(100);
  const now = Date.now();
  const items = (rows || []).map((r) => ({
    userId: r.user_id,
    productId: r.product_id,
    chargeId: r.charge_id,
    stars: r.stars,
    createdAt: r.created_at,
    purchasedAt: r.purchased_at ?? r.created_at,
    expiresAt: r.expires_at,
    active: !(r.expires_at && r.expires_at <= now),
    refunded: !!r.refunded,
    paymentProductId: r.payment_product_id || r.product_id || '',
    orderShort: orderShortOf(r.charge_id),
  }));
  return json({ ok: true, items });
}

/**
 * 执行全额退款。顺序不可调换：
 *   1) 鉴权 → 2) 查单 / 幂等 / 14 天窗口 → 3) 调 Bot API refundStarPayment
 *   4) 只有第 3 步 ok:true 才 recordRefundTxn 撤销 Pro + 扣回积分 + 写审计
 * 管理员主动退款走这里；平台侧带外退款没有 webhook，统一由 reconcileExternalRefunds
 * 按 getStarTransactions 的 outgoing 交易（id==原 charge_id）对账入账，绝不重复退钱。
 */
async function handleRefund(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);

  const body = await readJson(request);
  const chargeId = String(body.chargeId || '').trim();
  const force = body.force === true;
  if (!chargeId) return json({ error: 'missing_charge_id' }, 400);
  if (chargeId.length > 256) return json({ error: 'invalid_charge_id' }, 400);

  const store = new D1PaymentsStore(env.DB);
  const payment = await store.getPaymentByChargeId(chargeId);
  if (!payment) return json({ error: 'payment_not_found' }, 404);
  if (payment.status === 'refunded' || (await store.getRefundByChargeId(chargeId))) {
    return json({ error: 'already_refunded' }, 409);
  }
  const e = evaluateRefundEligibility({ createdAt: payment.created_at, now: Date.now(), force });
  if (!e.ok) return json({ error: e.reason, windowDays: REFUND_WINDOW_DAYS }, 409);

  const userId = Number(payment.user_id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return json({ error: 'invalid_user_id' }, 400);
  if (!env.BOT_TOKEN || env.BOT_TOKEN === '__BOT_TOKEN_PLACEHOLDER__') {
    return json({ error: 'bot_token_not_configured' }, 503);
  }

  // 1) 让 Telegram 真的退钱。任何失败都不改本地状态。
  let data;
  try {
    const resp = await fetch(botApiUrl(env, 'refundStarPayment'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: userId, telegram_payment_charge_id: chargeId }),
    });
    data = await resp.json();
  } catch (err) {
    return json({ error: 'refund_api_failed', detail: String((err && err.message) || err) }, 502);
  }
  if (!data || !data.ok) {
    return json({ error: 'refund_rejected', detail: data && data.description }, 502);
  }

  // 2) 平台已确认退款，才原子撤销本地 Pro 权益与积分
  const res = await store.recordRefundTxn({ payment, forced: !!e.forced, source: 'admin' });
  if (!res.ok) return json({ error: 'already_refunded' }, 409);
  await notifyRefundCompleted(env, payment.user_id, chargeId, 'admin', res.proRevoked);
  return json({
    ok: true,
    chargeId,
    userId: payment.user_id,
    stars: payment.stars,
    creditsRevoked: res.creditsRevoked,
    proRevoked: res.proRevoked,
    forced: !!e.forced,
    productId: payment.product_id || '',
    orderShort: orderShortOf(chargeId),
  });
}

/* 一百一十一轮：把 Telegram 侧已经发生的外部退款同步回本地账本。
   注意这里只「认账」，不调用 refundStarPayment，不会重复退钱。 */
export async function reconcileExternalRefunds(env, { userId = '', maxPages = 3, force = false } = {}) {
  const out = { ok: false, scanned: 0, recorded: 0, skipped: 0, reason: '', cached: false };
  const key = userId || '*';
  const now = Date.now();
  const cached = RECONCILE_STATE.get(key);
  if (!force && cached && now - cached.at < RECONCILE_TTL_MS) {
    return Object.assign({}, cached.result, { cached: true });
  }
  if (!env || !env.DB || !env.BOT_TOKEN || env.BOT_TOKEN === '__BOT_TOKEN_PLACEHOLDER__') {
    out.reason = 'not_configured';
    return out;
  }
  const store = new D1PaymentsStore(env.DB);
  let pending;
  try { pending = await store.getPendingChargeIds(userId); }
  catch (e) { out.reason = 'db_failed'; return out; }
  const wanted = new Set(pending.map((r) => String(r.tg_payment_charge_id)));
  if (!wanted.size) {
    out.ok = true; out.need = false;
    RECONCILE_STATE.set(key, { at: now, result: out });
    return out;
  }
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    let data;
    try {
      const url = botApiUrl(env, 'getStarTransactions') +
        '?offset=' + encodeURIComponent(offset) + '&limit=100';
      const resp = await fetch(url);
      data = await resp.json();
    } catch (e) {
      out.reason = 'bot_api_failed';
      break;
    }
    if (!data || !data.ok) {
      out.reason = (data && data.description) || 'bot_api_rejected';
      break;
    }
    const txList = (data.result && Array.isArray(data.result.transactions)) ? data.result.transactions : [];
    out.scanned += txList.length;
    for (const tx of extractRefundTransactions(data.result || data)) {
      if (!wanted.has(tx.id)) { out.skipped++; continue; }
      let payment;
      try { payment = await store.getPaymentByChargeId(tx.id); } catch (e) { payment = null; }
      if (!payment || payment.status === 'refunded') { out.skipped++; continue; }
      try {
        let hasRefund = null;
        try { hasRefund = await store.getRefundByChargeId(tx.id); } catch (e) { hasRefund = null; }
        if (hasRefund) { out.skipped++; continue; }
        const rec = await store.recordRefundTxn({
          payment, forced: false, source: 'telegram_reconcile',
        });
        if (rec.ok) {
          out.recorded++;
          await notifyRefundCompleted(env, payment.user_id, tx.id, 'telegram_reconcile', rec.proRevoked);
        } else out.skipped++;
      } catch (e) { out.skipped++; }
      wanted.delete(tx.id);
    }
    const next = data.result && data.result.next_offset;
    if (next === undefined || next === null || String(next) === String(offset)) break;
    offset = next;
    if (userId && !wanted.size) break;
  }
  out.ok = !out.reason;
  RECONCILE_STATE.set(key, { at: Date.now(), result: out });
  return out;
}

async function handleAdminReconcile(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const body = await readJson(request);
  const userId = String(body.userId || '').trim();
  const result = await reconcileExternalRefunds(env, { userId, maxPages: 20, force: true });
  return json({ ok: result.ok, result });
}

async function handleAdminRefundRecords(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const rows = await new D1PaymentsStore(env.DB).getRefundHistory(100);
  const items = (rows || []).map((r) => ({
    id: r.id, userId: r.user_id, chargeId: r.tg_payment_charge_id,
    orderShort: r.order_short || orderShortOf(r.tg_payment_charge_id),
    productId: r.product_id || '', stars: r.stars,
    creditsRevoked: r.credits_revoked, proRevoked: !!r.pro_revoked,
    forced: !!r.forced, source: r.source || 'admin',
    createdAt: r.created_at, paymentCreatedAt: r.payment_created_at || 0,
  }));
  return json({ ok: true, items });
}

async function handleAdminRefundRequests(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const rows = await new D1PaymentsStore(env.DB).getRefundRequests(100);
  const items = (rows || []).map((r) => ({
    id: r.id, userId: r.user_id, chargeId: r.charge_id,
    orderShort: orderShortOf(r.charge_id), productId: r.product_id || '',
    source: r.source, status: r.status, createdAt: r.created_at,
  }));
  return json({ ok: true, items });
}

/** 一百二十轮：手动调整订购期限审计（ADMIN_SECRET 门禁）。 */
async function handleAdminSubscriptionAdjustments(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const rows = await new D1PaymentsStore(env.DB).getSubscriptionAdjustments(50);
  const items = (rows || []).map((r) => ({
    id: r.id, userId: r.user_id,
    chargeId: r.charge_id || '', orderShort: r.charge_id ? orderShortOf(r.charge_id) : '',
    productId: r.product_id || '',
    previousExpiresAt: r.old_expires_at ?? null, newExpiresAt: r.new_expires_at,
    reason: r.reason, actor: r.actor || 'admin', createdAt: r.created_at,
  }));
  return json({ ok: true, items });
}

/** 一百二十轮：手动延长/缩短已有用户的 Pro 到期时间；不产生支付、不退 Stars。 */
async function handleAdminAdjustSubscription(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const body = await readJson(request);
  const userId = String(body.userId || '').trim();
  if (!/^\d{5,20}$/.test(userId)) return json({ error: 'invalid_user_id' }, 400);
  if (body.confirm !== true) return json({ error: 'confirm_required' }, 400);
  const reason = String(body.reason || '').trim();
  if (!reason || reason.length > 200) return json({ error: 'invalid_reason' }, 400);

  let expiresAt;
  if (typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt)) {
    expiresAt = body.expiresAt;
  } else {
    expiresAt = Date.parse(String(body.expiresAt || ''));
  }
  const maxExpiresAt = Date.now() + 10 * 365 * 24 * 3600 * 1000;
  if (!Number.isFinite(expiresAt) || expiresAt <= 0 || expiresAt > maxExpiresAt) {
    return json({ error: 'invalid_expires_at' }, 400);
  }

  const store = new D1PaymentsStore(env.DB);
  const result = await store.adjustProExpiry({ userId, expiresAt, reason, actor: 'admin' });
  if (!result.ok) return json({ error: result.error }, 404);
  const status = await store.getProStatus(userId);
  return json({ ok: true, userId, expiresAt: result.expiresAt,
    previousExpiresAt: result.previousExpiresAt, pro: !!status.pro });
}

// ── 一百二十二轮：反馈工单（B）与客服回复（C）──────────────
const REPORT_STATUSES = ['pending', 'reviewed', 'resolved', 'rejected'];

/** GET /admin/reports：状态过滤 + 分页，DEFAULT 50 / MAX 100，offset 非负整数。 */
async function handleAdminReports(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const url = new URL(request.url);
  const status = (url.searchParams.get('status') || '').trim();
  if (status && !REPORT_STATUSES.includes(status)) return json({ error: 'invalid_status' }, 400);
  let limit = Number(url.searchParams.get('limit') || 50);
  let offset = Number(url.searchParams.get('offset') || 0);
  if (!Number.isInteger(limit) || limit < 1) limit = 50;
  if (limit > 100) limit = 100;
  if (!Number.isInteger(offset) || offset < 0) offset = 0;

  const store = new D1PaymentsStore(env.DB);
  const [rows, total] = await Promise.all([
    store.getReports({ status, limit, offset }),
    store.countReports(status),
  ]);
  const items = (rows || []).map((r) => ({
    id: r.id, type: r.type || 'feedback', targetId: r.target_id || '',
    detail: r.detail, userId: r.user_id || '', status: r.status,
    createdAt: r.created_at,
  }));
  return json({ ok: true, items, total, limit, offset });
}

/** POST /admin/reports/status：pending→reviewed→resolved/rejected，非法状态一律拒绝。 */
async function handleAdminReportStatus(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const body = await readJson(request);
  const id = Number(body.id);
  const status = String(body.status || '').trim();
  if (!Number.isSafeInteger(id) || id <= 0) return json({ error: 'invalid_id' }, 400);
  if (!REPORT_STATUSES.includes(status)) return json({ error: 'invalid_status' }, 400);
  const store = new D1PaymentsStore(env.DB);
  const updated = await store.updateReportStatus(id, status);
  if (!updated) return json({ error: 'report_not_found' }, 404);
  return json({ ok: true, id, status });
}

/**
 * POST /admin/reply：管理员用 Bot 向反馈提交人回一条消息。
 * 铁律：只有 Telegram sendMessage 返回 ok:true 才把工单标 resolved；发送失败显式报错，绝不静默成功。
 * 合规：仅用于反馈回复，不营销、不引导付费；text 限长，二次确认由后台页面负责。
 */
async function handleAdminReply(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return json({ error: 'forbidden' }, 403);
  const body = await readJson(request);
  const text = String(body.text || '').trim();
  if (!text || text.length > 1000) return json({ error: 'invalid_text' }, 400);
  if (body.confirm !== true) return json({ error: 'confirm_required' }, 400);

  const store = new D1PaymentsStore(env.DB);
  let userId = String(body.userId || '').trim();
  let userIdFromReport = false;
  const reportId = Number(body.reportId || 0);
  let report = null;
  if (Number.isSafeInteger(reportId) && reportId > 0) {
    report = await store.getReportById(reportId);
    if (!report) return json({ error: 'report_not_found' }, 404);
    if (!userId) {
      userIdFromReport = true;
      if (report.user_id) userId = String(report.user_id);
    }
  }
  if (!/^\d{5,20}$/.test(userId)) {
    return json({ error: userIdFromReport ? 'report_has_no_user' : 'invalid_user_id' }, 400);
  }
  if (!env.BOT_TOKEN || env.BOT_TOKEN === '__BOT_TOKEN_PLACEHOLDER__') {
    return json({ error: 'bot_not_configured' }, 500);
  }

  let data;
  try {
    const resp = await fetch(botApiUrl(env, 'sendMessage'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: Number(userId), text }),
    });
    data = await resp.json();
  } catch (e) {
    return json({ error: 'send_failed', detail: String(e?.message || e) }, 502);
  }
  if (!data || !data.ok) {
    return json({ error: 'send_failed',
      detail: String(data?.description || 'Telegram 未确认送达') }, 502);
  }

  let resolved = false;
  if (report) resolved = await store.updateReportStatus(report.id, 'resolved');
  return json({ ok: true, userId, reportId: report ? report.id : null,
    resolved, messageId: data.result?.message_id ?? null });
}

/** 反馈工单行的操作按钮：状态流转 + 回复（无 user_id 时禁止回复，提示先补 initData）。 */
function reportActions(r) {
  const id = Number(r.id) || 0;
  const canReply = !!r.user_id;
  const next = r.status === 'resolved' || r.status === 'rejected'
    ? 'pending' : (r.status === 'pending' ? 'reviewed' : 'resolved');
  return '<button class="rst" data-id="' + esc(id) + '" data-status="' + esc(next) + '">' +
    esc(next) + '</button> ' +
    (canReply
      ? '<button class="rpl" data-id="' + esc(id) + '" data-uid="' + esc(r.user_id) + '">回复</button>'
      : '<span class="warn">无提交人</span>');
}

// 平台对账 + 退款操作页面（HTML 仪表盘，ADMIN_SECRET 门禁）
async function handleAdminPage(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return new Response('403 Forbidden', { status: 403 });
  const provided =
    request.headers.get('x-admin-secret') ||
    new URL(request.url).searchParams.get('adminSecret') || '';
  const adminLiteral = JSON.stringify(provided).replace(/</g, '\\u003c');

  // r127：首次凭密钥进入时签一个短时会话 Cookie，页面会自动把 URL 清干净；
  // 之后 F5 走 Cookie，不再需要把 adminSecret 留在地址栏或历史记录里。
  let setCookie = '';
  if (provided) {
    const exp = Date.now() + ADMIN_SESSION_MS;
    setCookie = ADMIN_COOKIE + '=' + encodeURIComponent(await signAdminSession(env, exp)) +
      '; Path=/; Max-Age=' + Math.floor(ADMIN_SESSION_MS / 1000) +
      '; HttpOnly; Secure; SameSite=Strict';
  }

  const store = new D1PaymentsStore(env.DB);
  const total = await store.countPayments();
  const agg = await env.DB.prepare(STARS_AGG_SQL).first();
  const recent = await store.getRecentPayments(20);
  const now = Date.now();
  const rows = (recent || []).map((r) => {
    const e = evaluateRefundEligibility({ createdAt: r.created_at, now });
    const refunded = r.status === 'refunded';
    let action;
    if (refunded) {
      action = '<span class="done">已退款</span>';
    } else {
      const tag = e.reason === 'refund_window_expired'
        ? '<span class="warn">超 ' + REFUND_WINDOW_DAYS + ' 天</span> ' : '';
      action = tag + '<button class="rf" data-charge="' + esc(r.tg_payment_charge_id) + '">退款</button>';
    }
    return '<tr><td>' + esc(r.user_id) + '</td><td>' + esc(orderShortOf(r.tg_payment_charge_id)) +
      '<br><span style="color:#888">' + esc(productLabel(r.product_id)) + '</span></td><td>' + esc(r.stars) +
      '</td><td>' + esc(r.credits_granted) + '</td><td>' + esc(r.status) + '</td><td>' +
      esc(new Date(r.created_at).toISOString()) + '</td><td>' + (e.daysLeft ?? 0) + '</td><td>' +
      (refunded ? '否' : (e.ok ? '是' : '需强制')) + '</td><td>' + action + '</td></tr>';
  }).join('');

  // 当前 Pro 用户清单：服务端首屏直出，退款成功后由前端再次拉取 /admin/pro-users 即时刷新
  const proRows = await store.getProUsers(100);
  const proHtml = (proRows || []).map((r) => {
    const active = !(r.expires_at && r.expires_at <= now);
    return '<tr><td>' + esc(r.user_id) + '</td><td>' + esc(r.product_id) + '</td><td>' +
      esc(new Date(r.purchased_at ?? r.created_at).toISOString()) + '</td><td>' +
      esc(new Date(r.expires_at).toISOString()) + '</td><td>' +
      (active ? '<span class="done">有效</span>' : '<span class="warn">已到期</span>') + '</td><td>' +
      esc(orderShortOf(r.charge_id)) + '</td><td>' + esc(r.charge_id) + '</td><td>' +
      (r.refunded ? '<span class="warn">是</span>' : '否') +
      '</td><td><button class="adj" data-uid="' + esc(r.user_id) + '" data-exp="' +
      esc(new Date(r.expires_at).toISOString()) + '">调整期限</button></td></tr>';
  }).join('');

  // 一百一十一轮：退款记录与申请单都带订单身份，避免「退了哪一笔」靠猜。
  const refundRows = await store.getRefundHistory(100);
  const refundHtml = (refundRows || []).map((r) =>
    '<tr><td>' + esc(r.user_id) + '</td><td>' + esc(r.order_short || orderShortOf(r.tg_payment_charge_id)) +
    '</td><td>' + esc(productLabel(r.product_id)) + '</td><td>' + esc(r.stars) + '</td><td>' +
    (r.pro_revoked ? '<span class="done">是</span>' : '否') + '</td><td>' + esc(r.credits_revoked) +
    '</td><td>' + esc(new Date(r.created_at).toISOString()) + '</td><td>' + esc(r.source || 'admin') + '</td></tr>'
  ).join('');
  const requestRows = await store.getRefundRequests(100);
  const requestHtml = (requestRows || []).map((r) =>
    '<tr><td>' + esc(r.user_id) + '</td><td>' + esc(orderShortOf(r.charge_id)) + '</td><td>' +
    esc(productLabel(r.product_id)) + '</td><td>' + esc(r.status) + '</td><td>' +
    esc(new Date(r.created_at).toISOString()) + '</td><td>' + esc(r.charge_id) + '</td></tr>'
  ).join('');
  // 一百二十轮：期限调整审计，任何手动改到期时间都留痕（旧值 → 新值 + 原因 + 时间）
  const adjRows = await store.getSubscriptionAdjustments(50);
  const adjHtml = (adjRows || []).map((r) =>
    '<tr><td>' + esc(r.user_id) + '</td>' +
    '<td>' + esc(r.old_expires_at ? new Date(r.old_expires_at).toISOString() : '无') + '</td>' +
    '<td>' + esc(new Date(r.new_expires_at).toISOString()) + '</td>' +
    '<td>' + esc(productLabel(r.product_id)) + '</td>' +
    '<td>' + esc(r.reason) + '</td>' +
    '<td>' + esc(r.actor || 'admin') + '</td>' +
    '<td>' + esc(new Date(r.created_at).toISOString()) + '</td></tr>'
  ).join('');
  // 一百二十二轮：反馈工单首屏直出（后续由 /admin/reports 过滤刷新）
  const reportRows = await store.getReports({ limit: 50 });
  const reportHtml = (reportRows || []).map((r) =>
    '<tr><td>' + esc(r.id) + '</td><td>' + esc(r.type || 'feedback') + '</td><td>' +
    (r.user_id ? esc(r.user_id) : '<span class="warn">匿名</span>') + '</td><td>' + esc(r.status) +
    '</td><td>' + esc(new Date(r.created_at).toISOString()) + '</td><td>' + esc(r.detail) +
    '</td><td>' + reportActions(r) + '</td></tr>'
  ).join('');

  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Stars 对账与退款</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;background:#f7f8fa;color:#222;max-width:1100px}
.kpi{display:flex;gap:1rem;margin-bottom:1rem;flex-wrap:wrap}
.kpi div{background:#fff;border-radius:12px;padding:1rem 1.5rem;flex:1;min-width:140px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.kpi b{display:block;font-size:1.8rem}.kpi span{color:#888;font-size:.85rem}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.08)}
th,td{padding:.7rem .8rem;text-align:left;border-bottom:1px solid #eee;font-size:.85rem;word-break:break-all}
.note{background:#fff8e6;border:1px solid #f0d9a0;border-radius:10px;padding:.8rem 1rem;font-size:.85rem;line-height:1.6;margin-bottom:1rem}
.note b.hl{color:#c0392b}button.rf{background:#c0392b;color:#fff;border:0;border-radius:6px;padding:.35rem .8rem;cursor:pointer;font-size:.85rem}
button.rf:disabled{background:#aaa;cursor:default}
.done{color:#1f9d55}.warn{color:#b26a00;font-size:.8rem}
#msg{margin:.8rem 0;font-size:.9rem;min-height:1.2em}
label.force{font-size:.85rem;display:inline-flex;gap:.4rem;align-items:center}
.filters{display:flex;gap:.6rem;flex-wrap:wrap;align-items:center;margin:.8rem 0;font-size:.85rem}
.filters input{padding:.4rem .6rem;border:1px solid #ccc;border-radius:6px;font-size:.85rem}
.filters button{background:#2c6ecb;color:#fff;border:0;border-radius:6px;padding:.4rem .9rem;cursor:pointer;font-size:.85rem}
h3{margin-top:1.6rem}#proTable td,#proTable th{font-size:.82rem}
button.sync{background:#2c6ecb;color:#fff;border:0;border-radius:6px;padding:.35rem .8rem;cursor:pointer;font-size:.85rem}
button.adj{background:#6b4fbb;color:#fff;border:0;border-radius:6px;padding:.3rem .6rem;cursor:pointer;font-size:.8rem}
button.adj:disabled{background:#aaa;cursor:default}
button.rst,button.rpl{background:#2c6ecb;color:#fff;border:0;border-radius:6px;padding:.3rem .6rem;cursor:pointer;font-size:.8rem}
button.rpl{background:#1f9d55}
button.rst:disabled,button.rpl:disabled{background:#aaa;cursor:default}
#reportTable td{vertical-align:top}
</style></head>
<body><h1>Telegram Stars 对账与退款</h1>
<div class="kpi">
<div><b id="kpiTotal">${total}</b><span>总笔数</span></div>
<div><b id="kpiStars">${agg ? agg.stars : 0}</b><span>收到 Stars 总额</span></div>
<div><b id="kpiRefunded">${agg ? agg.refunded_stars : 0}</b><span>已退款 Stars</span></div>
<div><b id="kpiNet">${agg ? agg.net_stars : 0}</b><span>净 Stars（收入−退款）</span></div>
<div><b id="kpiCredits">${agg ? agg.credits : 0}</b><span>兑换积分总量</span></div>
<div><b id="kpiPro">${proRows ? proRows.length : 0}</b><span>当前 Pro 用户</span></div>
</div>
<div class="note">
<b class="hl">退款规则：购买后 ${REFUND_WINDOW_DAYS} 天内无条件全额退款。</b>每笔交易都在「剩余天数」列显示窗口剩余，并显示是否可直接退；超出窗口需勾选下方「强制」并留痕。<br>
点击退款后先调用 Telegram <code>refundStarPayment</code>；<b>只有平台确认退款成功</b>，才会撤销该笔授予的 Pro 权益、扣回仍未使用的积分，并写入退款审计。<b>平台没退钱绝不撤权益。</b><br>
客户通过 Pro 面板「申请退款」按钮带订单号申请后，请在此页面按订单短号/支付号操作；<b>Telegram 侧外部退款可用「同步外部退款」按钮对账入账</b>（只认账，不会重复退款）。<br>
<b class="hl">净 Stars = 收到总额 − 已退款</b>，与总笔数、退款审计同源。管理密钥首次进入后写入 HttpOnly 会话 Cookie（7 天），地址栏自动清除；<b>直接 F5 刷新不会再 403</b>，无需在 URL 里保留密钥。点「退出登录」立即清除会话。
</div>
<div id="msg"></div>
<div class="filters">
<button class="sync" id="btnRefresh">立即刷新</button>
<label class="force"><input type="checkbox" id="autoRefresh" checked> 每 15 秒自动刷新</label>
<span id="lastUpdated" style="color:#888"></span>
<button class="sync" id="btnLogout" style="background:#888;margin-left:auto">退出登录</button>
</div>
<label class="force"><input type="checkbox" id="forceChk"> 强制退款（超过 ${REFUND_WINDOW_DAYS} 天，留痕）</label>
<button class="sync" id="btnReconcile">同步外部退款</button>
<h3>当前 Pro 用户</h3>
<table id="proTable"><thead><tr><th>用户 ID</th><th>套餐</th><th>购买时间(UTC)</th><th>到期(UTC)</th><th>有效状态</th><th>订单短号</th><th>chargeId</th><th>已退款</th><th>期限操作</th></tr></thead>
<tbody id="proBody">${proHtml || '<tr><td colspan="9">暂无 Pro 用户</td></tr>'}</tbody></table>
<p style="color:#888;font-size:.8rem">数据来源：users_pro + payments_stars + refunds + refund_requests。退款成功后本表由前端即时刷新；有效状态与 /payments/pro-status 同源（以 expires_at 为准）。</p>
<h3>最近 20 笔</h3>
<div class="filters">
<label>按 user_id 过滤：<input id="filterUser" placeholder="数字用户 ID"></label>
<label>按 chargeId 过滤：<input id="filterCharge" placeholder="支付号" style="width:220px"></label>
<button id="btnFilter">查询</button><button id="btnFilterClear">清除</button>
</div>
<table id="txTable"><thead><tr><th>用户 ID</th><th>订单短号/商品</th><th>Stars</th><th>积分</th><th>状态</th><th>时间(UTC)</th><th>剩余天数</th><th>可退</th><th>操作</th></tr></thead>
<tbody id="txBody">${rows || '<tr><td colspan="9">暂无记录</td></tr>'}</tbody></table>
<p style="color:#888;font-size:.8rem">内部积分 ≠ Stars ≠ 法币；不可提现、不可转账、不可交易。退款后用户端 Pro 状态由 /payments/pro-status 自动降为 false。</p>
<h3>退款记录（每次成功退款对应哪一笔缴款）</h3>
<table id="refundTable"><thead><tr><th>用户 ID</th><th>订单短号</th><th>商品</th><th>Stars</th><th>Pro 撤销</th><th>积分扣回</th><th>退款时间(UTC)</th><th>来源</th></tr></thead>
<tbody id="refundBody">${refundHtml || '<tr><td colspan="8">暂无退款记录</td></tr>'}</tbody></table>
<h3>退款申请（带订单号）</h3>
<table id="reqTable"><thead><tr><th>用户 ID</th><th>订单短号</th><th>商品</th><th>状态</th><th>申请时间(UTC)</th><th>chargeId</th></tr></thead>
<tbody id="reqBody">${requestHtml || '<tr><td colspan="6">暂无退款申请</td></tr>'}</tbody></table>
<h3>期限调整记录（后台手动改到期时间，含旧值与原因）</h3>
<table id="adjTable"><thead><tr><th>用户 ID</th><th>原到期(UTC)</th><th>新到期(UTC)</th><th>商品</th><th>原因</th><th>操作者</th><th>时间(UTC)</th></tr></thead>
<tbody id="adjBody">${adjHtml || '<tr><td colspan="7">暂无期限调整记录</td></tr>'}</tbody></table>
<p style="color:#888;font-size:.8rem">手动调整只改 users_pro.expires_at，不产生支付、不退 Stars、不新建订阅；每次操作均写入审计。用户端下次请求 /payments/pro-status 即按新到期时间返回。</p>
<h3>用户反馈 / 举报工单</h3>
<p style="color:#888;font-size:.8rem">数据来自 reports；提交人 user_id 只有前端带 initData 才会记录（r122 已补）。回复仅用于本产品反馈，不营销、不引导付费；<b>Telegram 明确返回成功才标记 resolved</b>，发送失败保留原状态并显示原因。</p>
<div class="filters">
<label>状态过滤：<select id="reportStatus"><option value="">全部</option><option value="pending">pending</option><option value="reviewed">reviewed</option><option value="resolved">resolved</option><option value="rejected">rejected</option></select></label>
<button id="btnReportFilter">查询</button><span id="reportCount" style="color:#888"></span>
</div>
<table id="reportTable"><thead><tr><th>ID</th><th>类型</th><th>提交人</th><th>状态</th><th>时间(UTC)</th><th>详情</th><th>操作</th></tr></thead>
<tbody id="reportBody">${reportHtml || '<tr><td colspan="7">暂无反馈工单</td></tr>'}</tbody></table>
<script>
var ADMIN = ${adminLiteral};
var WINDOW_DAYS = ${REFUND_WINDOW_DAYS};
// r122：后台页经 Pages 同源代理挂在 /api/admin；页面内按钮必须请求 /api/admin/*。
// 直接打开 Worker 的 /admin 时前缀为空，两种入口都能用。
var API = location.pathname.indexOf('/api/') === 0 ? '/api' : '';
try { history.replaceState(null, '', location.pathname); } catch (e) {}
var msg = document.getElementById('msg');

function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
  return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
}); }

// 退款成功后即时刷新「当前 Pro 用户」清单，运营不用手动刷新整页
async function refreshProUsers() {
  try {
    var r = await fetch(API + '/admin/pro-users?adminSecret=' + encodeURIComponent(ADMIN), { cache: 'no-store' });
    var d = await r.json();
    if (!r.ok || !d.ok) return;
    var body = document.getElementById('proBody');
    if (!body) return;
    body.innerHTML = (d.items || []).length ? (d.items || []).map(function (u) {
      return '<tr><td>' + escHtml(u.userId) + '</td><td>' + escHtml(u.productId) + '</td><td>' +
        escHtml(new Date(u.purchasedAt).toISOString()) + '</td><td>' + escHtml(new Date(u.expiresAt).toISOString()) +
        '</td><td>' + (u.active ? '<span class="done">有效</span>' : '<span class="warn">已到期</span>') +
        '</td><td>' + escHtml(u.orderShort) + '</td><td>' + escHtml(u.chargeId) +
        '</td><td>' + (u.refunded ? '<span class="warn">是</span>' : '否') +
        '</td><td><button class="adj" data-uid="' + escHtml(u.userId) + '" data-exp="' +
        escHtml(new Date(u.expiresAt).toISOString()) + '">调整期限</button></td></tr>';
    }).join('') : '<tr><td colspan="9">暂无 Pro 用户</td></tr>';
    var kpi = document.getElementById('kpiPro');
    if (kpi) kpi.textContent = (d.items || []).length;
  } catch (e) { /* 刷新失败不阻断退款结果展示 */ }
}

// 一百一十一轮：退款申请 / 退款审计即时刷新，保证订单短号与商品始终可见
async function refreshRefundViews() {
  try {
    var [rr, rq] = await Promise.all([
      fetch(API + '/admin/refund-records?adminSecret=' + encodeURIComponent(ADMIN), { cache: 'no-store' }).then(function (r) { return r.json(); }),
      fetch(API + '/admin/refund-requests?adminSecret=' + encodeURIComponent(ADMIN), { cache: 'no-store' }).then(function (r) { return r.json(); }),
    ]);
    var rb = document.getElementById('refundBody');
    if (rb && rr && rr.ok) rb.innerHTML = (rr.items || []).length ? rr.items.map(function (x) {
      return '<tr><td>' + escHtml(x.userId) + '</td><td>' + escHtml(x.orderShort) + '</td><td>' +
        escHtml(x.productId || '历史订单') + '</td><td>' + escHtml(x.stars) + '</td><td>' +
        (x.proRevoked ? '是' : '否') + '</td><td>' + escHtml(x.creditsRevoked) + '</td><td>' +
        escHtml(new Date(x.createdAt).toISOString()) + '</td><td>' + escHtml(x.source) + '</td></tr>';
    }).join('') : '<tr><td colspan="8">暂无退款记录</td></tr>';
    var qb = document.getElementById('reqBody');
    if (qb && rq && rq.ok) qb.innerHTML = (rq.items || []).length ? rq.items.map(function (x) {
      return '<tr><td>' + escHtml(x.userId) + '</td><td>' + escHtml(x.orderShort) + '</td><td>' +
        escHtml(x.productId || '历史订单') + '</td><td>' + escHtml(x.status) + '</td><td>' +
        escHtml(new Date(x.createdAt).toISOString()) + '</td><td>' + escHtml(x.chargeId) + '</td></tr>';
    }).join('') : '<tr><td colspan="6">暂无退款申请</td></tr>';
  } catch (e) { /* 刷新失败不阻断主流程 */ }
}

// 一百二十轮：期限调整审计即时刷新（与 Pro 用户表一起更新）
async function refreshAdjustments() {
  try {
    var r = await fetch(API + '/admin/subscription-adjustments?adminSecret=' + encodeURIComponent(ADMIN), { cache: 'no-store' });
    var d = await r.json();
    var body = document.getElementById('adjBody');
    if (!r.ok || !d.ok || !body) return;
    body.innerHTML = (d.items || []).length ? d.items.map(function (x) {
      return '<tr><td>' + escHtml(x.userId) + '</td><td>' +
        (x.previousExpiresAt ? escHtml(new Date(x.previousExpiresAt).toISOString()) : '—') +
        '</td><td>' + escHtml(new Date(x.newExpiresAt).toISOString()) + '</td><td>' +
        escHtml(x.productId) + '</td><td>' + escHtml(x.reason) + '</td><td>' +
        escHtml(x.actor) + '</td><td>' + escHtml(new Date(x.createdAt).toISOString()) + '</td></tr>';
    }).join('') : '<tr><td colspan="7">暂无期限调整记录</td></tr>';
  } catch (e) { /* 刷新失败不阻断主流程 */ }
}

// r127：净 Stars 与 KPI 从 /admin/summary 取，口径与服务端首屏同源
async function refreshSummary() {
  try {
    var r = await fetch(API + '/admin/summary?adminSecret=' + encodeURIComponent(ADMIN), { cache: 'no-store' });
    var d = await r.json();
    if (!r.ok || !d.ok) return;
    var set = function (id, value) { var el = document.getElementById(id); if (el) el.textContent = value; };
    set('kpiTotal', d.totalPayments);
    set('kpiStars', d.totalStarsReceived);
    set('kpiRefunded', d.totalStarsRefunded);
    set('kpiNet', d.netStarsReceived);
    set('kpiCredits', d.totalCreditsGranted);
  } catch (e) { /* 单块刷新失败不阻断其它视图 */ }
}

function txRowHtml(x) {
  var action = x.status === 'refunded' ? '<span class="done">已退款</span>'
    : (x.refundable ? '<button class="rf" data-charge="' + escHtml(x.chargeId) + '">退款</button>'
      : ((x.expired ? '<span class="warn">超 ' + WINDOW_DAYS + ' 天</span> ' : '') + '<span class="warn">需强制</span>'));
  return '<tr><td>' + escHtml(x.userId) + '</td><td>' + escHtml(x.orderShort) +
    '<br><span style="color:#888">' + escHtml(x.productId || '历史订单') + '</span></td><td>' +
    escHtml(x.stars) + '</td><td>' + escHtml(x.creditsGranted) + '</td><td>' +
    escHtml(x.status) + '</td><td>' + escHtml(new Date(x.createdAt).toISOString()) + '</td><td>' +
    x.daysLeft + '</td><td>' + (x.status === 'refunded' ? '否' : (x.refundable ? '是' : '需强制')) +
    '</td><td>' + action + '</td></tr>';
}

async function refreshRecent() {
  try {
    var r = await fetch(API + '/admin/refunds?adminSecret=' + encodeURIComponent(ADMIN), { cache: 'no-store' });
    var d = await r.json();
    var body = document.getElementById('txBody');
    if (!r.ok || !d.ok || !body) return;
    body.innerHTML = (d.items || []).length ? d.items.map(txRowHtml).join('')
      : '<tr><td colspan="9">暂无记录</td></tr>';
  } catch (e) { /* 单块刷新失败不阻断其它视图 */ }
}

var refreshing = false;
async function refreshAll(silent) {
  if (refreshing) return;
  refreshing = true;
  try {
    await Promise.all([
      refreshSummary(), refreshProUsers(), refreshRecent(),
      refreshRefundViews(), refreshAdjustments(), refreshReports(),
    ]);
    var t = document.getElementById('lastUpdated');
    if (t) t.textContent = '最近更新 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
    if (!silent) { msg.style.color = '#888'; msg.textContent = '已刷新到最新数据'; }
  } catch (e) { /* 后台刷新失败只留提示，不影响已渲染数据 */ }
  refreshing = false;
}

document.getElementById('btnRefresh').addEventListener('click', function () { refreshAll(false); });
document.getElementById('btnLogout').addEventListener('click', function () {
  if (!confirm('退出后台会话？本机 Cookie 会立即清除，再次进入需要重新提供管理密钥。')) return;
  location.href = API + '/admin/logout';
});
// 默认开启：电脑端常驻一个标签页即可随时看到订阅/退订/用户状态变化
setInterval(function () {
  if (!document.hidden) refreshAll(true);
}, 15000);

document.getElementById('btnReconcile').addEventListener('click', async function () {
  if (!confirm('从 Telegram 交易流同步外部退款？\\n只认账，不会再次向用户退款；命中后按 chargeId 精确撤销 Pro 与积分。')) return;
  var btn = this;
  btn.disabled = true;
  msg.style.color = '#888'; msg.textContent = '正在同步 Telegram 交易流…';
  try {
    var r = await fetch(API + '/admin/reconcile', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-secret': ADMIN },
      body: JSON.stringify({})
    });
    var d = await r.json();
    if (!r.ok || !d.ok) throw new Error((d && d.error) || r.status);
    msg.style.color = '#1f9d55';
    msg.textContent = '对账完成：扫描 ' + (d.result.scanned || 0) + ' 笔，新入账退款 ' + (d.result.recorded || 0) + ' 笔';
    await refreshAll(true);
  } catch (e) { msg.style.color = '#c0392b'; msg.textContent = '对账失败：' + (e && e.message ? e.message : e); }
  btn.disabled = false;
});

// 最近交易按 user_id / chargeId 过滤：复用 /admin/refunds 的过滤参数，渲染口径与首屏一致
document.getElementById('btnFilter').addEventListener('click', async function () {
  var uid = document.getElementById('filterUser').value.trim();
  var cid = document.getElementById('filterCharge').value.trim();
  msg.style.color = '#888'; msg.textContent = '查询中…';
  try {
    var q = '/admin/refunds?adminSecret=' + encodeURIComponent(ADMIN) +
      '&userId=' + encodeURIComponent(uid) + '&chargeId=' + encodeURIComponent(cid);
    var r = await fetch(q, { cache: 'no-store' });
    var d = await r.json();
    if (!r.ok || !d.ok) throw new Error(d.error || r.status);
    var body = document.getElementById('txBody');
    body.innerHTML = (d.items || []).length ? (d.items || []).map(function (x) {
      var action = x.status === 'refunded' ? '<span class="done">已退款</span>'
        : (x.refundable ? '<button class="rf" data-charge="' + escHtml(x.chargeId) + '">退款</button>'
          : ((x.expired ? '<span class="warn">超 ' + WINDOW_DAYS + ' 天</span> ' : '') + '<span class="warn">需强制</span>'));
      return '<tr><td>' + escHtml(x.userId) + '</td><td>' + escHtml(x.orderShort) +
        '<br><span style="color:#888">' + escHtml(x.productId || '历史订单') + '</span></td><td>' +
        escHtml(x.stars) + '</td><td>' + escHtml(x.creditsGranted) + '</td><td>' + escHtml(x.status) + '</td><td>' +
        escHtml(new Date(x.createdAt).toISOString()) + '</td><td>' + x.daysLeft + '</td><td>' +
        (x.status === 'refunded' ? '否' : (x.refundable ? '是' : '需强制')) + '</td><td>' + action + '</td></tr>';
    }).join('') : '<tr><td colspan="9">没有匹配的交易</td></tr>';
    msg.style.color = '#1f9d55';
    msg.textContent = '已筛选 ' + (d.items || []).length + ' 笔（窗口 ' + d.windowDays + ' 天）';
  } catch (e) { msg.style.color = '#c0392b'; msg.textContent = '查询失败：' + (e && e.message ? e.message : e); }
});
document.getElementById('btnFilterClear').addEventListener('click', function () {
  document.getElementById('filterUser').value = '';
  document.getElementById('filterCharge').value = '';
  location.reload();
});

document.addEventListener('click', async function (ev) {
  var btn = ev.target.closest ? ev.target.closest('button.rf') : null;
  if (!btn) return;
  var chargeId = btn.getAttribute('data-charge');
  var force = document.getElementById('forceChk').checked;
  if (!confirm('确认全额退还这笔 Stars 支付？\\n支付号：' + chargeId + '\\n订单短号：' +
    chargeId.slice(0, 8) + '…' + chargeId.slice(-4) +
    '\\n退款成功后将立即撤销该笔授予的 Pro 权益（用户端 /payments/pro-status 降为 false），' +
    '并扣回该笔发放的未使用积分（已消耗部分不追成负数）。此操作不可撤销。' +
    (force ? '\\n【强制】已超过 ' + WINDOW_DAYS + ' 天窗口，将写入审计留痕。' : ''))) return;
  btn.disabled = true;
  msg.style.color = '#888'; msg.textContent = '正在请求 Telegram 退款…';
  try {
    var r = await fetch(API + '/admin/refund', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-secret': ADMIN },
      body: JSON.stringify({ chargeId: chargeId, force: force })
    });
    var d = await r.json();
    if (!r.ok || !d.ok) {
      msg.style.color = '#c0392b';
      msg.textContent = '退款失败：' + (d.error || r.status) + (d.detail ? ' — ' + d.detail : '');
      btn.disabled = false;
      return;
    }
    msg.style.color = '#1f9d55';
    msg.textContent = '退款成功：' + d.stars + ' Stars｜撤销 Pro：' + (d.proRevoked ? '是' : '否') +
      '｜扣回积分：' + d.creditsRevoked + (d.forced ? '｜强制留痕' : '');
    btn.outerHTML = '<span class="done">已退款</span>';
    await refreshAll(true); // 即时刷新用户清单、退款审计、净 Stars 与最近交易
  } catch (err) {
    msg.style.color = '#c0392b';
    msg.textContent = '网络错误：' + (err && err.message ? err.message : err);
    btn.disabled = false;
  }
});

// 一百二十轮：手动调整订购期限（二次确认 + 原因 + 审计；不产生支付、不退 Stars）
document.addEventListener('click', async function (ev) {
  var btn = ev.target.closest ? ev.target.closest('button.adj') : null;
  if (!btn) return;
  var userId = btn.getAttribute('data-uid');
  var oldExp = btn.getAttribute('data-exp') || '';
  var raw = prompt('输入新的到期时间（ISO 8601，如 2027-01-11T00:00:00Z）\\n当前到期：' + oldExp, oldExp);
  if (raw === null) return;
  var ms = Date.parse(raw.trim());
  if (!isFinite(ms)) { msg.style.color = '#c0392b'; msg.textContent = '时间格式无效，未做任何改动'; return; }
  var newExp = new Date(ms).toISOString();
  var reason = prompt('调整原因（1–200 字，写入审计）：', '');
  if (reason === null) return;
  reason = reason.trim();
  if (!reason) { msg.style.color = '#c0392b'; msg.textContent = '原因必填，未做任何改动'; return; }
  if (!confirm('确认调整订购期限？\\n用户：' + userId + '\\n原到期：' + oldExp +
    '\\n新到期：' + newExp + '\\n原因：' + reason +
    '\\n\\n仅修改权益到期时间；不产生支付、不退 Stars、不新建订阅。此操作将写入审计。')) return;
  btn.disabled = true;
  msg.style.color = '#888'; msg.textContent = '正在调整期限…';
  try {
    var r = await fetch(API + '/admin/subscription/adjust', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-secret': ADMIN },
      body: JSON.stringify({ userId: userId, expiresAt: newExp, reason: reason, confirm: true })
    });
    var d = await r.json();
    if (!r.ok || !d.ok) throw new Error(d.error || r.status);
    msg.style.color = '#1f9d55';
    msg.textContent = '调整成功：用户 ' + userId + ' 到期 ' + oldExp + ' → ' + newExp;
    await refreshAll(true);
  } catch (err) {
    msg.style.color = '#c0392b';
    msg.textContent = '调整失败：' + (err && err.message ? err.message : err);
    btn.disabled = false;
  }
});

// 一百二十二轮：反馈工单列表与状态过滤
async function refreshReports() {
  try {
    var status = document.getElementById('reportStatus').value;
    var r = await fetch(API + '/admin/reports?adminSecret=' + encodeURIComponent(ADMIN) +
      '&status=' + encodeURIComponent(status) + '&limit=100', { cache: 'no-store' });
    var d = await r.json();
    if (!r.ok || !d.ok) throw new Error(d.error || r.status);
    var count = document.getElementById('reportCount');
    if (count) count.textContent = '共 ' + d.total + ' 条';
    var body = document.getElementById('reportBody');
    if (!body) return;
    body.innerHTML = (d.items || []).length ? d.items.map(function (x) {
      var next = (x.status === 'pending') ? 'reviewed' : 'resolved';
      if (x.status === 'resolved' || x.status === 'rejected') next = 'pending';
      return '<tr><td>' + escHtml(x.id) + '</td><td>' + escHtml(x.type) + '</td><td>' +
        escHtml(x.userId || '匿名') + '</td><td>' + escHtml(x.status) + '</td><td>' +
        escHtml(new Date(x.createdAt).toISOString()) + '</td><td>' + escHtml(x.detail) +
        '</td><td><button class="rst" data-id="' + escHtml(x.id) + '" data-status="' + next + '">' +
        escHtml(next) + '</button> ' + (x.userId
          ? '<button class="rpl" data-id="' + escHtml(x.id) + '" data-uid="' + escHtml(x.userId) + '">回复</button>'
          : '<span class="warn">无提交人</span>') + '</td></tr>';
    }).join('') : '<tr><td colspan="7">暂无反馈</td></tr>';
  } catch (e) { /* 列表刷新失败不阻断其它操作 */ }
}
document.getElementById('btnReportFilter').addEventListener('click', refreshReports);

// 工单状态流转
document.addEventListener('click', async function (ev) {
  var btn = ev.target.closest ? ev.target.closest('button.rst') : null;
  if (!btn) return;
  var id = btn.getAttribute('data-id');
  var status = btn.getAttribute('data-status');
  if (!confirm('确认把工单 #' + id + ' 标记为 ' + status + '？')) return;
  btn.disabled = true;
  try {
    var r = await fetch(API + '/admin/reports/status', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-secret': ADMIN },
      body: JSON.stringify({ id: Number(id), status: status })
    });
    var d = await r.json();
    if (!r.ok || !d.ok) throw new Error(d.error || r.status);
    msg.style.color = '#1f9d55'; msg.textContent = '工单 #' + id + ' 已标记为 ' + status;
    await refreshReports();
  } catch (e) {
    msg.style.color = '#c0392b'; msg.textContent = '状态更新失败：' + (e && e.message ? e.message : e);
    btn.disabled = false;
  }
});

// 客服回复：Bot 明确成功后才标 resolved，失败保留原状态
document.addEventListener('click', async function (ev) {
  var btn = ev.target.closest ? ev.target.closest('button.rpl') : null;
  if (!btn) return;
  var id = Number(btn.getAttribute('data-id'));
  var uid = btn.getAttribute('data-uid') || '';
  var text = prompt('回复用户 ' + uid + '（仅用于本产品反馈，不营销、不引导付费；1–1000 字）：', '');
  if (text === null) return;
  text = text.trim();
  if (!text || text.length > 1000) { msg.style.color = '#c0392b'; msg.textContent = '回复内容需 1–1000 字，未发送'; return; }
  if (!confirm('确认向用户 ' + uid + ' 发送这条反馈回复？\\n' + text +
    '\\n\\nTelegram 成功送达后工单才会标记 resolved；发送失败会显示原因。')) return;
  btn.disabled = true;
  msg.style.color = '#888'; msg.textContent = '正在通过 Bot 发送回复…';
  try {
    var r = await fetch(API + '/admin/reply', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-secret': ADMIN },
      body: JSON.stringify({ reportId: id, userId: uid, text: text, confirm: true })
    });
    var d = await r.json();
    if (!r.ok || !d.ok) {
      msg.style.color = '#c0392b';
      msg.textContent = '回复失败：' + (d.error || r.status) + (d.detail ? '（' + d.detail + '）' : '') + '；工单状态未变更。';
      return;
    }
    msg.style.color = '#1f9d55';
    msg.textContent = '回复已送达用户 ' + d.userId + (d.resolved ? '，工单已标记 resolved' : '');
    await refreshReports();
  } catch (e) {
    msg.style.color = '#c0392b';
    msg.textContent = '网络错误：' + (e && e.message ? e.message : e) + '；工单状态未变更。';
  } finally { btn.disabled = false; }
});
</script>
</body></html>`;
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  return new Response(html, { headers });
}

// r127：退出登录只清会话 Cookie，不碰任何账本数据
function handleAdminLogout() {
  return new Response('<!doctype html><html lang="zh"><meta charset="utf-8">' +
    '<body style="font-family:system-ui;margin:3rem"><h2>已退出后台会话</h2>' +
    '<p>本机 Cookie 已清除；再次进入需要重新提供管理密钥。</p>' +
    '<a href="/api/admin">返回后台</a></body></html>', {
    headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'Set-Cookie': ADMIN_COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict',
    },
  });
}

// ── 路由 ───────────────────────────────────────────────────
async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type, x-telegram-bot-api-secret-token, x-admin-secret',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
      },
    });
  }

  if (path === '/payments/webhook') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    return handleWebhook(request, env);
  }

  if (path === '/payments/invoice') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    const body = await readJson(request);
    return handleInvoice(body, env);
  }

  if (path === '/payments/history') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    const initData = url.searchParams.get('initData') || (await readJson(request)).initData || '';
    return handleHistory(initData, env);
  }

  if (path === '/payments/pro-status') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    const initData = url.searchParams.get('initData') || (await readJson(request)).initData || '';
    const a = await authUser(initData, env);
    if (!a.ok) return json({ error: a.error }, a.status);
    const store = new D1PaymentsStore(env.DB);
    // 一百一十一轮：外部/后台退款不会走我们的 webhook；每次查权威状态时先按 Telegram
    // 交易流对账，命中退款立即按 charge_id 精确撤权益，再返回状态。
    let reconciled = 0;
    try {
      const rec = await reconcileExternalRefunds(env, { userId: a.userId, maxPages: 20 });
      reconciled = rec.recorded || 0;
    } catch (e) {}
    const status = await store.getProStatus(a.userId);
    // 退款入口的权威判据：当前 Pro + 存在未退且仍在 14 天窗口内的支付行。
    // 退款落账后支付行变 refunded，canRefund=false，前端按钮必须消失。
    let refundable = null;
    try { refundable = await store.getRefundablePayment(a.userId); } catch (e) {}
    status.canRefund = !!(status.pro && refundable);
    status.refundChargeId = refundable ? refundable.tg_payment_charge_id : '';
    if (status.pro && (status.chargeId || status.refundChargeId)) {
      try {
        // r126：退款深链指向「最近一笔可退订单」，不是长期限权益的 charge_id。
        // 否则用户在年付之上买月付后点退款，会误退年付并撤掉仍在有效期的 Pro。
        const tokenChargeId = status.refundChargeId || status.chargeId;
        status.refundToken = await store.issueRefundToken({
          userId: a.userId,
          chargeId: tokenChargeId,
          productId: tokenChargeId === status.chargeId
            ? (status.productId || '')
            : ((refundable && refundable.product_id) || ''),
        });
      } catch (e) { status.refundToken = ''; }
    }
    return json(Object.assign({}, status, { reconciled }));
  }

  if (path === '/payments/verify') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleVerify(request, env);
  }

  // 平台对账（P7 Stars 管理落地）：ADMIN_SECRET 门禁
  if (path === '/admin/summary') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminSummary(request, env);
  }
  if (path === '/admin') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminPage(request, env);
  }
  if (path === '/admin/logout') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminLogout();
  }
  if (path === '/admin/refunds') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleRefundList(request, env);
  }
  if (path === '/admin/pro-users') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminProUsers(request, env);
  }
  if (path === '/admin/refund') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    return handleRefund(request, env);
  }
  if (path === '/admin/reconcile') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    return handleAdminReconcile(request, env);
  }
  if (path === '/admin/refund-records') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminRefundRecords(request, env);
  }
  if (path === '/admin/refund-requests') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminRefundRequests(request, env);
  }
  // 一百二十轮：订购期限手动调整 + 审计（只改 users_pro.expires_at，不碰支付/退款）
  if (path === '/admin/subscription/adjust') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    return handleAdminAdjustSubscription(request, env);
  }
  if (path === '/admin/subscription-adjustments') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminSubscriptionAdjustments(request, env);
  }
  // 一百二十二轮：反馈工单 + 客服回复
  if (path === '/admin/reports') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return handleAdminReports(request, env);
  }
  if (path === '/admin/reports/status') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    return handleAdminReportStatus(request, env);
  }
  if (path === '/admin/reply') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    return handleAdminReply(request, env);
  }

  return json({ error: 'not_found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    return handle(request, env);
  },
};
