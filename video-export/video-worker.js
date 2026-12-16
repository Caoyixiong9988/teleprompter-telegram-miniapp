/**
 * video-worker.js — 高清视频导出交付后端（r133，内部测试轨道）
 *
 * 路由（挂在单体 Worker 的 /video 前缀下）：
 *   GET  /video/entitlement?initData=...  服务端权威档位（Pro / 内部测试白名单）
 *   POST /video/send   multipart 上传成片 → Bot API sendVideo 回聊天（不存视频本体）
 *   GET  /video/file?fileId=...&initData=...  可选的公网 HTTPS 下载（≤20MB，仅元数据入库）
 *
 * 红线：
 *   1. 不接收银台、不改价、不引用 Stars 价格；Pro 只从 users_pro 权威读取。
 *   2. 客户端传来的 tier 只是「申请」，服务端二次验权；非 Pro 申请 hd 一律 403。
 *   3. initData HMAC 验签 + D1 限流 + MIME/大小白名单；视频本体不落 D1/R2/KV。
 *   4. wrangler.toml 无 R2/KV 绑定，本模块不新建付费资源；>20MB 的 downloadFile
 *      路径留作待办（Telegram getFile 上限 20MB），主路径是 bot sendVideo。
 */
import { verifyInitData, getUserIdFromInitData } from '../shared/verify.js';
import { botApiUrl, reconcileExternalRefunds } from '../p3-payments/payments-worker.js';

const MAX_VIDEO_BYTES = 50 * 1024 * 1024;      // Telegram Bot API multipart 上限
const MAX_GETFILE_BYTES = 20 * 1024 * 1024;    // Bot API getFile 只能取 ≤20MB
const RATE_LIMIT_PER_MINUTE = 6;
const ALLOWED_MIME = new Set(['video/mp4', 'video/webm']);
const UPLOAD_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'cache-control': 'no-store',
};

function json(obj, status = 200, headers = UPLOAD_HEADERS) {
  return new Response(JSON.stringify(obj), { status, headers });
}

export function tierConfig(tier) {
  return tier === 'hd'
    ? { tier: 'hd', width: 1080, height: 1920, watermark: false, hiRes: true }
    : { tier: 'sd', width: 720, height: 1280, watermark: true, hiRes: false };
}

export function internalHdUsers(env) {
  return String((env && env.INTERNAL_VIDEO_HD_USERS) || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
}

/** 权威档位：Pro 由 users_pro.expires_at 决定；内部测试白名单只用于 1080p 真机验证。 */
export async function resolveTier(env, userId) {
  let pro = false;
  let expiresAt = 0;
  try {
    // 与 /payments/pro-status 同源：先认账外部退款，再读权益行。
    await reconcileExternalRefunds(env, { userId, maxPages: 3 });
  } catch (e) { /* 对账失败不误授权益，下面仍以 D1 为准 */ }
  try {
    const row = await env.DB.prepare('SELECT expires_at FROM users_pro WHERE user_id = ?')
      .bind(String(userId)).first();
    expiresAt = Number(row && row.expires_at) || 0;
    pro = expiresAt > Date.now();
  } catch (e) { pro = false; }
  const internal = internalHdUsers(env).includes(String(userId));
  const hd = pro || internal;
  const cfg = tierConfig(hd ? 'hd' : 'sd');
  cfg.pro = pro;
  cfg.internalTest = internal && !pro;
  cfg.expiresAt = expiresAt;
  return cfg;
}

async function auth(initData, env) {
  const v = await verifyInitData(initData, env.BOT_TOKEN);
  if (!v.valid) return { ok: false, status: 401, error: v.reason };
  const userId = getUserIdFromInitData(initData);
  if (!userId) return { ok: false, status: 401, error: 'no_user_id' };
  return { ok: true, userId };
}

let tablesReady = false;
async function ensureTables(db) {
  if (tablesReady) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS video_send_limits (
    user_id TEXT NOT NULL,
    bucket  INTEGER NOT NULL,
    cnt     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, bucket)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS video_deliveries (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    file_id    TEXT NOT NULL,
    tier       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    mime       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_video_deliveries_user ON video_deliveries(user_id, created_at DESC)').run();
  const stale = Math.floor(Date.now() / 60000) - 10;
  try { await db.prepare('DELETE FROM video_send_limits WHERE bucket < ?').bind(stale).run(); } catch (e) {}
  tablesReady = true;
}

async function rateLimitOk(db, userId) {
  await ensureTables(db);
  const bucket = Math.floor(Date.now() / 60000);
  await db.prepare(`INSERT INTO video_send_limits (user_id, bucket, cnt) VALUES (?, ?, 1)
    ON CONFLICT(user_id, bucket) DO UPDATE SET cnt = cnt + 1`).bind(String(userId), bucket).run();
  const row = await db.prepare('SELECT cnt FROM video_send_limits WHERE user_id = ? AND bucket = ?')
    .bind(String(userId), bucket).first();
  return Number(row && row.cnt) <= RATE_LIMIT_PER_MINUTE;
}

function mediaExt(file) {
  const type = String((file && file.type) || '').toLowerCase();
  if (type === 'video/mp4') return 'mp4';
  if (type === 'video/webm') return 'webm';
  return '';
}

async function handleEntitlement(request, env) {
  if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
  const url = new URL(request.url);
  const initData = url.searchParams.get('initData') || '';
  const a = await auth(initData, env);
  if (!a.ok) return json({ error: a.error }, a.status);
  const cfg = await resolveTier(env, a.userId);
  return json({
    ok: true,
    tier: cfg.tier,
    pro: cfg.pro,
    internalTest: cfg.internalTest,
    width: cfg.width,
    height: cfg.height,
    watermark: cfg.watermark,
    hiRes: cfg.hiRes,
    expiresAt: cfg.expiresAt,
  });
}

async function handleSend(request, env) {
  if (request.method !== 'POST') return json({ error: 'method_not_post' }, 405);
  const ct = String(request.headers.get('content-type') || '').toLowerCase();
  if (ct.indexOf('multipart/form-data') === -1) return json({ error: 'expect_multipart' }, 415);
  let form;
  try { form = await request.formData(); } catch (e) { return json({ error: 'bad_multipart' }, 400); }

  const initData = String(form.get('initData') || '');
  const a = await auth(initData, env);
  if (!a.ok) return json({ error: a.error }, a.status);

  const claim = String(form.get('tier') || 'sd');
  if (claim !== 'sd' && claim !== 'hd') return json({ error: 'bad_tier' }, 400);
  // ★ 二次验权：客户端说 hd 不算数，权威档位说了算。越权直接拒绝，不落库、不调 Bot API。
  const authoritative = await resolveTier(env, a.userId);
  if (claim === 'hd' && authoritative.tier !== 'hd') {
    return json({ error: 'tier_denied', allowedTier: authoritative.tier }, 403);
  }
  // r144：授权是「上限」，最终档位 = min(用户偏好, 服务端授权)。
  // claim=hd 时上面已确认 authoritative.tier==='hd'；claim=sd 是用户主动降档（合法权利）。
  // 不能无条件用 authoritative.tier 覆盖：白名单/Pro 用户选 720p 时被错标成 1080p。
  const tier = claim;

  const video = form.get('video');
  if (!video || typeof video.arrayBuffer !== 'function') return json({ error: 'missing_video' }, 400);
  const mime = String(video.type || '').toLowerCase();
  const ext = mediaExt(video);
  if (!ALLOWED_MIME.has(mime) || !ext) return json({ error: 'unsupported_media_type', mime }, 415);
  const size = Number(video.size || 0);
  if (!(size > 0)) return json({ error: 'empty_video' }, 400);
  if (size > MAX_VIDEO_BYTES) {
    return json({ error: 'video_too_large', maxBytes: MAX_VIDEO_BYTES, bytes: size }, 413);
  }
  if (!(await rateLimitOk(env.DB, a.userId))) {
    return json({ error: 'rate_limited', limit: RATE_LIMIT_PER_MINUTE }, 429);
  }

  const tgForm = new FormData();
  tgForm.append('chat_id', a.userId);
  tgForm.append('video', video, 'scriptdeck-' + Date.now() + '.' + ext);
  tgForm.append('caption', 'ScriptDeck 导出成片（' + (tier === 'hd' ? '1080p 无水印' : '720p 标清') + '）· 长按可存照片');
  tgForm.append('supports_streaming', 'true');

  let tgData;
  try {
    const resp = await fetch(botApiUrl(env, 'sendVideo'), { method: 'POST', body: tgForm });
    tgData = await resp.json();
  } catch (e) {
    return json({ error: 'bot_api_failed', description: String(e && e.message || e) }, 502);
  }
  if (!tgData || !tgData.ok) {
    return json({ error: 'telegram_send_failed', description: (tgData && tgData.description) || 'unknown' }, 502);
  }

  const fileId = String((tgData.result && tgData.result.video && tgData.result.video.file_id) || '');
  await env.DB.prepare(`INSERT INTO video_deliveries
    (user_id, file_id, tier, size, mime, created_at) VALUES (?,?,?,?,?,?)`)
    .bind(a.userId, fileId, tier, size, mime, Date.now()).run();

  const params = new URLSearchParams({ fileId, initData });
  const downloadUrl = fileId
    ? new URL('/video/file?' + params.toString(), request.url).toString()
    : '';
  return json({
    ok: true,
    savedToChat: true,
    fileId,
    downloadUrl,
    tier,
    bytes: size,
    mime,
    downloadNote: fileId && size <= MAX_GETFILE_BYTES
      ? 'downloadFile 可用（≤20MB）'
      : '大于 20MB 的公网下载需 R2/KV 或本地 Bot API Server；当前主路径为 sendVideo 回聊天',
  });
}

function downloadHeaders(filename) {
  return {
    'content-type': 'application/octet-stream',
    'content-disposition': 'attachment; filename="' + filename.replace(/["\r\n]/g, '') + '"',
    'access-control-allow-origin': 'https://web.telegram.org',
    'access-control-expose-headers': 'content-disposition, content-type',
    'cache-control': 'private, no-store',
  };
}

async function handleFile(request, env) {
  if (request.method !== 'GET') return json({ error: 'method_not_get' }, 405);
  const url = new URL(request.url);
  const initData = url.searchParams.get('initData') || '';
  const fileId = url.searchParams.get('fileId') || '';
  const a = await auth(initData, env);
  if (!a.ok) return json({ error: a.error }, a.status, downloadHeaders('denied.txt'));
  if (!fileId) return json({ error: 'missing_file_id' }, 400, downloadHeaders('denied.txt'));

  await ensureTables(env.DB);
  const row = await env.DB.prepare('SELECT user_id, size, mime FROM video_deliveries WHERE file_id = ?')
    .bind(fileId).first();
  if (!row || String(row.user_id) !== a.userId) {
    return json({ error: 'not_found' }, 404, downloadHeaders('denied.txt'));
  }
  const size = Number(row.size) || 0;
  if (size > MAX_GETFILE_BYTES) {
    return json({ error: 'file_too_large_for_bot_api', maxBytes: MAX_GETFILE_BYTES },
      410, downloadHeaders('denied.txt'));
  }
  let info;
  try {
    const resp = await fetch(botApiUrl(env, 'getFile') + '?file_id=' + encodeURIComponent(fileId));
    info = await resp.json();
  } catch (e) {
    return json({ error: 'bot_api_failed' }, 502, downloadHeaders('denied.txt'));
  }
  if (!info || !info.ok || !info.result || !info.result.file_path) {
    return json({ error: 'file_unavailable' }, 404, downloadHeaders('denied.txt'));
  }
  const fileUrl = botApiUrl(env, '').replace(/\/$/, '') + '/' + String(info.result.file_path);
  const fileResp = await fetch(fileUrl);
  if (!fileResp || !fileResp.ok) return json({ error: 'download_failed' }, 502, downloadHeaders('denied.txt'));
  const ext = String(row.mime).indexOf('mp4') !== -1 ? 'mp4' : 'webm';
  return new Response(fileResp.body, {
    status: 200,
    headers: downloadHeaders('scriptdeck-' + fileId.slice(0, 12) + '.' + ext),
  });
}

async function handle(request, env) {
  const path = new URL(request.url).pathname;
  try {
    if (path === '/video/entitlement') return await handleEntitlement(request, env);
    if (path === '/video/send') return await handleSend(request, env);
    if (path === '/video/file') return await handleFile(request, env);
    return json({ error: 'not_found', path }, 404);
  } catch (e) {
    return json({ error: 'internal_error', description: String(e && e.message || e) }, 500);
  }
}

export default { fetch: handle };
