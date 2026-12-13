/**
 * enhance-worker.js — P6 增强模块（Cloudflare Worker, Modules 格式 + D1）
 *
 * 复用：
 *   - shared/verify.js ：initData HMAC 验签（/scripts、/remote/create 门禁）
 *   （P6 不依赖积分/账本，故 ledger-core 无需引入；也绝不重造验签或账本逻辑。）
 *
 * 三大路由合入本 Worker（D1 bind = env.DB；BOT_TOKEN / ADMIN_SECRET 来自 env）：
 *   A) 台词云端同步 /scripts        （initData 验签：list / save 即 upsert / delete owner-only）
 *   B) 双设备远程控制 /remote/*      （Telegram 中转的共享 token；create 需验签，command/state 凭 token）
 *   D) 台词模板库 /templates         （PUBLIC，无鉴权；返回中性口播框架）
 *
 * 合规铁律（凌驾一切，美国 App Store）：
 *   - 模板库只放"中性口播框架"，不含绝对化承诺用语
 *   - 远程控制只是设备间播放指令中转，绝不涉及 P2P 转账 / 赌博
 *   - secret（BOT_TOKEN / ADMIN_SECRET）保持占位，部署时由 wrangler secret put 注入
 *
 * 存储防护（2026-11-10）：/scripts POST 是唯一能让用户无上限写 D1 的入口。
 * 未加限制时单篇可塞到 D1 单行上限 2 MB、篇数不限，足以撑爆免费额度或被恶意刷量。
 * 现按「请求体 → 字段类型 → 字段字节数 → 每用户篇数」四层拦截，且只作用于新增。
 */

import { verifyInitData, getUserIdFromInitData } from '../shared/verify.js';
import { TEMPLATES } from './templates.js';

const ALLOWED_CMDS = ['play', 'pause', 'speed', 'stop'];

/* ★ 九十八轮（真机问题1：僵尸会话）：播放端心跳过期多久判定这会话已死。
   正常播放端每 ~2.4s 上报一次；手机重启 / App 被杀 / WebView 回收后不再上报，
   但 D1 里那一行会永远留着，用户下次打开 App 又被恢复成「遥控进行中」。
   取 60s：足够容忍后台节流与一次长卡顿，又能保证重启后必然判死。 */
const REMOTE_SESSION_STALE_MS = 60000;

// ── /scripts 写入配额（防撑爆 D1 免费额度 / 恶意刷量）──
// 按 UTF-8 字节而非 JS 字符数计算：中文 3 字节/字，与 D1 实际占用一致。
// 请求体上限留出 JSON 转义（最坏约 2 倍）与 initData 的开销，避免误拒合法长稿。
const SCRIPT_LIMITS = Object.freeze({
  MAX_CONTENT_BYTES: 100 * 1024,  // 单篇正文 100 KiB
  MAX_TITLE_BYTES:   1024,        // 标题 1 KiB
  MAX_PER_USER:      200,         // 每用户最多 200 篇
  MAX_BODY_BYTES:    256 * 1024,  // 整个请求体 256 KiB
});

function utf8Bytes(s) {
  return new TextEncoder().encode(s).length;
}

/**
 * 仅供 /scripts POST 使用：先用 Content-Length 快速拒绝明显超大的请求，
 * 再读文本按实际 UTF-8 字节数复核（防伪造 header / chunked 无长度）。
 * 其他路由继续用 readJson()，行为保持不变。
 */
async function readJsonLimited(request, maxBytes) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, status: 413, error: 'payload_too_large' };
  }
  let raw;
  try {
    raw = await request.text();
  } catch {
    return { ok: false, status: 400, error: 'invalid_body' };
  }
  if (utf8Bytes(raw) > maxBytes) {
    return { ok: false, status: 413, error: 'payload_too_large' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'invalid_body' };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, status: 400, error: 'invalid_body' };
  }
}

// ── D1 Store 适配器（实现 P6 所需的 scripts / remote_sessions 读写）──
class D1EnhanceStore {
  constructor(db) {
    this.db = db;
  }

  // ── scripts ──
  async countScripts(userId) {
    const row = await this.db
      .prepare('SELECT COUNT(*) AS n FROM scripts WHERE user_id = ?')
      .bind(userId)
      .first();
    return Number(row?.n ?? 0);
  }
  async listScripts(userId) {
    const rows = await this.db
      .prepare('SELECT id, user_id, title, content, updated_at FROM scripts WHERE user_id = ? ORDER BY updated_at DESC')
      .bind(userId)
      .all();
    return rows.results ?? [];
  }
  async getScript(id) {
    return this.db
      .prepare('SELECT id, user_id, title, content, updated_at FROM scripts WHERE id = ?')
      .bind(id)
      .first();
  }
  async insertScript({ userId, title, content, updatedAt }) {
    const info = await this.db
      .prepare('INSERT INTO scripts (user_id, title, content, updated_at) VALUES (?,?,?,?)')
      .bind(userId, title, content, updatedAt)
      .run();
    const id = info.meta?.lastRowId ?? info.meta?.changes ?? null;
    return this.getScript(id);
  }
  async updateScript({ id, userId, title, content, updatedAt }) {
    await this.db
      .prepare('UPDATE scripts SET title = ?, content = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .bind(title, content, updatedAt, id, userId)
      .run();
    return this.getScript(id);
  }
  async deleteScript({ id, userId }) {
    const info = await this.db
      .prepare('DELETE FROM scripts WHERE id = ? AND user_id = ?')
      .bind(id, userId)
      .run();
    return (info.meta?.changes ?? 0) > 0;
  }

  // ── r129 跨设备墓碑：删除成功后写一行，供其他设备同步时删除本地对应稿 ──
  async addTombstone({ userId, cloudId, deletedAt }) {
    await this.db
      .prepare('INSERT OR REPLACE INTO script_tombstones (user_id, cloud_id, deleted_at) VALUES (?,?,?)')
      .bind(userId, String(cloudId), deletedAt)
      .run();
  }
  async listTombstones(userId) {
    const rows = await this.db
      .prepare('SELECT cloud_id, deleted_at FROM script_tombstones WHERE user_id = ?')
      .bind(userId)
      .all();
    return (rows.results ?? []).map((r) => String(r.cloud_id));
  }

  // ── r129 跨设备用户统计：reads 取 max 合并，避免旧设备回退 ──
  async getStats(userId) {
    const row = await this.db
      .prepare('SELECT reads FROM user_stats WHERE user_id = ?')
      .bind(userId)
      .first();
    return { reads: Number(row?.reads ?? 0) };
  }
  async setStats({ userId, reads, updatedAt }) {
    await this.db
      .prepare('INSERT INTO user_stats (user_id, reads, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET reads = MAX(user_stats.reads, excluded.reads), updated_at = excluded.updated_at')
      .bind(userId, reads, updatedAt)
      .run();
  }

  // ── users_pro（与 payments 同 D1；云同步是 Pro 权益，未订阅禁止读写）──
  async getProStatus(userId) {
    const row = await this.db
      .prepare('SELECT user_id, expires_at FROM users_pro WHERE user_id = ? AND expires_at > ?')
      .bind(userId, Date.now())
      .first();
    return !!row;
  }

  // ── remote_sessions ──
  async createSession({ ownerUserId, sessionToken, createdAt }) {
    await this.db
      .prepare('INSERT INTO remote_sessions (owner_user_id, session_token, last_command, created_at, updated_at) VALUES (?,?,?,?,?)')
      .bind(ownerUserId, sessionToken, null, createdAt, createdAt)
      .run();
    return this.getSession(sessionToken);
  }
  async getSession(token) {
    return this.db
      .prepare('SELECT id, owner_user_id, session_token, last_command, created_at, updated_at, player_seen_at, player_state FROM remote_sessions WHERE session_token = ?')
      .bind(token)
      .first();
  }
  async updateCommand({ token, lastCommand, updatedAt }) {
    await this.db
      .prepare('UPDATE remote_sessions SET last_command = ?, updated_at = ? WHERE session_token = ?')
      .bind(lastCommand, updatedAt, token)
      .run();
    return this.getSession(token);
  }
  /* ★ 九十轮：播放端心跳。控制端据此判断「指令有没有人在消费」——
     真机根因：播放端页面重载后会话丢失、轮询停止，D1 行还在，控制端仍显示「已连接」，
     pause 写进去永远没人执行。现在播放端每 ~2.8s 上报一次，控制端能看见「播放端离线」。 */
  async updatePlayerSeen({ token, state, at }) {
    await this.db
      .prepare('UPDATE remote_sessions SET player_seen_at = ?, player_state = ? WHERE session_token = ?')
      .bind(at, state, token)
      .run();
    return this.getSession(token);
  }
  /* ★ 八十九轮：真正结束遥控会话（旧版两端「停止/断开」都只清本机，D1 行永久留存）。
     只由播放端（会话所有者）在消费完 stop 指令后调用，避免与 700ms 轮询竞争：
     若控制端先删，播放端就读不到 stop 指令、面板不会收。 */
  async deleteSession(token) {
    await this.db
      .prepare('DELETE FROM remote_sessions WHERE session_token = ?')
      .bind(token)
      .run();
    /* 以「删后查不到」为成功判据，不依赖 run() 返回的 meta.changes ——
       不同 D1 驱动/本地 mock 的 run() 返回形状不一致，meta 可能缺失。 */
    const still = await this.getSession(token);
    return !still;
  }
}

// ── HTTP 工具 ──────────────────────────────────────────────
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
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

function corsPreflight() {
  return new Response(null, {
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    },
  });
}

// 验签并取 user_id（复用 P2 verify.js）
async function authUser(initData, env) {
  const v = await verifyInitData(initData, env.BOT_TOKEN);
  if (!v.valid) return { ok: false, status: 401, error: v.reason };
  const userId = getUserIdFromInitData(initData);
  if (!userId) return { ok: false, status: 401, error: 'no_user_id' };
  return { ok: true, userId };
}

// 生成随机的 session_token（Web Crypto；Cloudflare Workers 与 Node 22+ 均原生支持）
function mintToken() {
  return (globalThis.crypto?.randomUUID?.() || 'tok_' + Date.now() + '_' + Math.random().toString(16).slice(2));
}

// ── 路由 ───────────────────────────────────────────────────
/* ★ 九十轮：remote_sessions 惰性加列（player_seen_at / player_state）。
   生产 D1 已建表，不能要求每次发版都手动跑迁移；这里在首次命中 /remote/* 时
   尝试 ADD COLUMN，已存在则忽略异常。模块级标记避免每个请求都跑 DDL。 */
let remoteColsReady = false;
async function ensureRemoteCols(db) {
  if (remoteColsReady) return;
  try { await db.prepare('ALTER TABLE remote_sessions ADD COLUMN player_seen_at INTEGER').run(); } catch (e) {}
  try { await db.prepare('ALTER TABLE remote_sessions ADD COLUMN player_state TEXT').run(); } catch (e) {}
  remoteColsReady = true;
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'OPTIONS') return corsPreflight();

  if (path.startsWith('/remote')) {
    try { await ensureRemoteCols(env.DB); } catch (e) {}
  }

  // ── D) 模板库（PUBLIC，无鉴权）──
  if (path === '/templates') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    return json({ templates: TEMPLATES });
  }

  // ── A) 台词云端同步（Pro 权益：未订阅禁止读写，避免非付费占用云存储）──
  if (path === '/scripts') {
    if (request.method === 'GET') {
      const initData = url.searchParams.get('initData') || '';
      const a = await authUser(initData, env);
      if (!a.ok) return json({ error: a.error }, a.status);
      const store = new D1EnhanceStore(env.DB);
      if (!(await store.getProStatus(a.userId))) return json({ error: 'pro_required' }, 403);
      const list = await store.listScripts(a.userId);
      // r129：一并返回墓碑与跨设备统计，让设备 B 冷启动能删掉设备 A 已删的稿、同步 reads。
      // 这三项同源同响应，避免多请求时序差造成「先拉列表后拉墓碑」的中间态。
      const [tombstones, stats] = await Promise.all([
        store.listTombstones(a.userId), store.getStats(a.userId),
      ]);
      return json({ scripts: list, tombstones, stats });
    }
    if (request.method === 'POST') {
      const parsed = await readJsonLimited(request, SCRIPT_LIMITS.MAX_BODY_BYTES);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
      const body = parsed.body;
      const a = await authUser(body.initData, env);
      if (!a.ok) return json({ error: a.error }, a.status);
      const { id, title, content } = body;
      if (!title || content == null) return json({ error: 'missing_fields' }, 400);
      // 类型校验必须先于字节校验：非字符串会绕过 utf8Bytes，且会以异常值写入 D1。
      if (typeof title !== 'string' || typeof content !== 'string') {
        return json({ error: 'invalid_fields' }, 400);
      }
      if (utf8Bytes(title) > SCRIPT_LIMITS.MAX_TITLE_BYTES) {
        return json({ error: 'title_too_long' }, 400);
      }
      if (utf8Bytes(content) > SCRIPT_LIMITS.MAX_CONTENT_BYTES) {
        return json({ error: 'content_too_long' }, 400);
      }
      const store = new D1EnhanceStore(env.DB);
      if (!(await store.getProStatus(a.userId))) return json({ error: 'pro_required' }, 403);
      const now = Date.now();
      if (id != null) {
        const existing = await store.getScript(id);
        if (!existing) return json({ error: 'not_found' }, 404);
        if (existing.user_id !== a.userId) return json({ error: 'forbidden' }, 403); // 越权拒删/改
        const updated = await store.updateScript({ id, userId: a.userId, title, content, updatedAt: now });
        return json({ script: updated });
      }
      // 仅新增消耗配额；更新已有讲稿不受篇数上限影响。
      if ((await store.countScripts(a.userId)) >= SCRIPT_LIMITS.MAX_PER_USER) {
        return json({ error: 'script_limit_reached', limit: SCRIPT_LIMITS.MAX_PER_USER }, 409);
      }
      const created = await store.insertScript({ userId: a.userId, title, content, updatedAt: now });
      return json({ script: created });
    }
    if (request.method === 'DELETE') {
      const body = await readJson(request);
      const a = await authUser(body.initData, env);
      if (!a.ok) return json({ error: a.error }, a.status);
      const store = new D1EnhanceStore(env.DB);
      if (!(await store.getProStatus(a.userId))) return json({ error: 'pro_required' }, 403);
      const { id } = body;
      if (id == null) return json({ error: 'missing_id' }, 400);
      const existing = await store.getScript(id);
      if (!existing) return json({ error: 'not_found' }, 404);
      if (existing.user_id !== a.userId) return json({ error: 'forbidden' }, 403); // 所有权校验
      await store.deleteScript({ id, userId: a.userId });
      // r129：删除即写墓碑。即使另一台设备此刻离线，下次同步也会按墓碑删掉本地副本。
      await store.addTombstone({ userId: a.userId, cloudId: id, deletedAt: Date.now() });
      return json({ ok: true });
    }
    return json({ error: 'method_not_allowed' }, 405);
  }

  // ── r129 跨设备阅读次数：Pro + 验签；写 max，服务端权威，不信任客户端上报的减小值 ──
  if (path === '/scripts/stats') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    const parsed = await readJsonLimited(request, SCRIPT_LIMITS.MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    const body = parsed.body;
    const a = await authUser(body.initData, env);
    if (!a.ok) return json({ error: a.error }, a.status);
    const store = new D1EnhanceStore(env.DB);
    if (!(await store.getProStatus(a.userId))) return json({ error: 'pro_required' }, 403);
    const raw = Number(body.reads);
    if (!Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw) || raw > 1000000) {
      return json({ error: 'invalid_reads' }, 400);
    }
    await store.setStats({ userId: a.userId, reads: raw, updatedAt: Date.now() });
    const stats = await store.getStats(a.userId);
    return json({ stats });
  }

  // ── B) 双设备远程控制 ──
  if (path === '/remote/create') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    const body = await readJson(request);
    const a = await authUser(body.initData, env);
    if (!a.ok) return json({ error: a.error }, a.status);
    const store = new D1EnhanceStore(env.DB);
    // 双设备遥控是 Pro 权益：仅 Pro 订阅者可创建（托管）遥控会话；控制端凭 token 操作，无需 Pro。
    if (!(await store.getProStatus(a.userId))) return json({ error: 'pro_required' }, 403);
    const now = Date.now();
    const token = mintToken();
    await store.createSession({ ownerUserId: a.userId, sessionToken: token, createdAt: now });
    return json({ sessionToken: token, owner_user_id: a.userId, created_at: now });
  }

  if (path === '/remote/command') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    const token = url.searchParams.get('token');
    if (!token) return json({ error: 'missing_token' }, 401);
    const store = new D1EnhanceStore(env.DB);
    const session = await store.getSession(token);
    if (!session) return json({ error: 'invalid_token' }, 401);
    const body = await readJson(request);
    const { cmd, value } = body;
    if (!ALLOWED_CMDS.includes(cmd)) return json({ error: 'invalid_cmd' }, 400);
    const now = Date.now();
    const lastCommand = JSON.stringify({ cmd, value: value ?? null, updated_at: now });
    await store.updateCommand({ token, lastCommand, updatedAt: now });
    return json({ ok: true, command: { cmd, value: value ?? null } });
  }

  /* ★ 八十九轮：结束遥控会话。凭 token 删除（与 command/state 同级鉴权：token 为
     122 位熵 UUID，不可枚举）。前端只让播放端调用 —— 控制端发 stop 指令，
     播放端消费后再删，避免删早了播放端读不到 stop。 */
  if (path === '/remote/delete') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    const token = url.searchParams.get('token');
    if (!token) return json({ error: 'missing_token' }, 401);
    const store = new D1EnhanceStore(env.DB);
    const session = await store.getSession(token);
    if (!session) return json({ error: 'invalid_token' }, 401);
    const deleted = await store.deleteSession(token);
    return json({ ok: true, deleted });
  }

  if (path === '/remote/state') {
    if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
    const token = url.searchParams.get('token');
    if (!token) return json({ error: 'missing_token' }, 401);
    const store = new D1EnhanceStore(env.DB);
    const session = await store.getSession(token);
    if (!session) return json({ error: 'invalid_token' }, 401);
    /* ★ 九十八轮（真机问题1）：僵尸会话判死。
       播放端关机/被杀后不会再 ping，但会话行不会自己消失 —— 用户重启 App 时
       前端拿这一行去 /remote/state 验活，拿到 200 就又恢复「遥控进行中」常驻条，
       而控制端早已不存在（真机截图：只剩一条「遥控进行中」和停止按钮）。
       判据用服务端时间戳，不信任何客户端声称：超过 60s 没心跳 → 删行 + 410。
       410 而不是 401：401 语义是「令牌不对」，410 是「会话曾经存在、现已终结」，
       前端据此提示"会话已结束"而不是误导用户以为令牌抄错。 */
    const seenAt = Number(session.player_seen_at) || 0;
    if (seenAt && (Date.now() - seenAt) > REMOTE_SESSION_STALE_MS) {
      await store.deleteSession(token);
      return json({ error: 'session_expired', reason: 'player_stale', player_seen_at: seenAt }, 410);
    }
    let command = null;
    if (session.last_command) {
      try { command = JSON.parse(session.last_command); } catch { command = null; }
    }
    /* ★ 九十轮：带上播放端心跳，控制端据此显示在线/离线。 */
    return json({
      token, command, updated_at: session.updated_at,
      player_seen_at: session.player_seen_at || 0,
      player_state: session.player_state || null,
    });
  }

  /* ★ 九十轮：播放端心跳上报（凭 token，与 command/state 同级鉴权）。
     只写「最近一次心跳时间 + 当前播放态」，不写 last_command，不影响指令去重。 */
  if (path === '/remote/ping') {
    if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
    const token = url.searchParams.get('token');
    if (!token) return json({ error: 'missing_token' }, 401);
    const store = new D1EnhanceStore(env.DB);
    const session = await store.getSession(token);
    if (!session) return json({ error: 'invalid_token' }, 401);
    const body = await readJson(request).catch(() => ({}));
    const playing = !!(body && body.playing);
    const offset = Number(body && body.offset);
    /* ★ 九十八轮：心跳必须一并存下「播放端有效速度 + 单位」。
       旧版只写 playing/offset，而控制端 renderCtrlPeer 读的正是 st.speed ——
       于是控制端「播放端当前速度」永远是空（读到 null 就不显示），
       两端速度口径看起来始终对不上。 */
    const speed = Number(body && body.speed);
    const unit = (body && body.unit === 'cpm') ? 'cpm' : 'px';
    const state = JSON.stringify({
      playing,
      offset: Number.isFinite(offset) ? offset : 0,
      speed: Number.isFinite(speed) ? speed : null,
      unit,
    });
    const now = Date.now();
    await store.updatePlayerSeen({ token, state, at: now });
    return json({ ok: true, player_seen_at: now });
  }

  return json({ error: 'not_found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    return handle(request, env);
  },
};
