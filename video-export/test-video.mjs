/** r133 高清导出交付后端门禁：验签 / 权威档位 / 二次验权 / 白名单 / 限流 / 响应头。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import video, { tierConfig, internalHdUsers, resolveTier } from './video-worker.js';

const BASE = 'https://teleprompter.test.workers.dev';
const TOKEN = '123456:test-token-r133';

function bytesToHex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function makeInitData(userId, token = TOKEN) {
  const enc = new TextEncoder();
  const user = JSON.stringify({ id: Number(userId), first_name: 'Tester' });
  const params = new URLSearchParams({ user, auth_date: String(Math.floor(Date.now() / 1000)) });
  const dcs = [...params.keys()].sort().map((k) => k + '=' + params.get(k)).join('\n');
  const key1 = await crypto.subtle.importKey('raw', enc.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = await crypto.subtle.sign('HMAC', key1, enc.encode(token));
  const key2 = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  params.set('hash', bytesToHex(await crypto.subtle.sign('HMAC', key2, enc.encode(dcs))));
  return params.toString();
}

function makeDB({ proUserId = '42', expiresAt = 0 } = {}) {
  const limits = new Map();
  const deliveries = [];
  return {
    limits, deliveries,
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...p) { params = p; return stmt; },
        async run() {
          if (/INSERT INTO video_send_limits/.test(sql)) {
            const k = params[0] + ':' + params[1];
            limits.set(k, (limits.get(k) || 0) + 1);
          } else if (/INSERT INTO video_deliveries/.test(sql)) {
            deliveries.push({
              user_id: params[0], file_id: params[1], tier: params[2],
              size: params[3], mime: params[4], created_at: params[5],
            });
          }
          return { success: true };
        },
        async first() {
          if (/SELECT expires_at FROM users_pro/.test(sql)) {
            return String(params[0]) === String(proUserId) ? { expires_at: expiresAt } : null;
          }
          if (/SELECT cnt FROM video_send_limits/.test(sql)) {
            return { cnt: limits.get(params[0] + ':' + params[1]) || 0 };
          }
          if (/SELECT user_id, size, mime FROM video_deliveries/.test(sql)) {
            return deliveries.find((r) => r.file_id === params[0]) || null;
          }
          return null;
        },
        async all() { return { results: [] }; },
      };
      return stmt;
    },
  };
}

function envWith(db, extra = {}) {
  return { DB: db, BOT_TOKEN: TOKEN, INTERNAL_VIDEO_HD_USERS: '', ...extra };
}
function req(path, init) { return video.fetch(new Request(BASE + path, init), ENV_HOLDER.env, {}); }
const ENV_HOLDER = { env: null };

function fakeFetch(log) {
  return async (url, init) => {
    const u = String(url);
    log.push({ url: u, init });
    if (u.includes('/sendVideo')) {
      return { ok: true, json: async () => ({ ok: true, result: { message_id: 7, video: { file_id: 'FILE123' } } }) };
    }
    if (u.includes('/getFile')) {
      return { ok: true, json: async () => ({ ok: true, result: { file_path: 'videos/file_123.mp4' } }) };
    }
    if (u.includes('/videos/')) {
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }
    throw new Error('unexpected fetch: ' + u);
  };
}

function videoForm({ initData, tier = 'sd', type = 'video/mp4', size = 1024 }) {
  const fd = new FormData();
  fd.append('initData', initData);
  fd.append('tier', tier);
  fd.append('video', new File([new Uint8Array(size)], 'clip.' + (type === 'video/mp4' ? 'mp4' : 'webm'), { type }));
  return fd;
}

test('V1 档位配置：免费 720p 带水印 / Pro 1080p 无水印', () => {
  assert.deepEqual(tierConfig('sd'), { tier: 'sd', width: 720, height: 1280, watermark: true, hiRes: false });
  assert.deepEqual(tierConfig('hd'), { tier: 'hd', width: 1080, height: 1920, watermark: false, hiRes: true });
  assert.deepEqual(internalHdUsers({ INTERNAL_VIDEO_HD_USERS: ' 42, 99 ' }), ['42', '99']);
});

test('V2 resolveTier：过期权益降级、内部测试白名单不是付费墙', async () => {
  const free = await resolveTier(envWith(makeDB({ expiresAt: 0 })), '42');
  assert.equal(free.tier, 'sd');
  assert.equal(free.pro, false);
  const pro = await resolveTier(envWith(makeDB({ expiresAt: Date.now() + 3600e3 })), '42');
  assert.equal(pro.tier, 'hd');
  assert.equal(pro.pro, true);
  const internal = await resolveTier(envWith(makeDB({ expiresAt: 0 }), { INTERNAL_VIDEO_HD_USERS: '42' }), '42');
  assert.equal(internal.tier, 'hd');
  assert.equal(internal.pro, false);
  assert.equal(internal.internalTest, true);
});

test('V3 entitlement 验签：无效 initData 401，有效返回服务端权威档位', async () => {
  const db = makeDB({ expiresAt: Date.now() + 3600e3 });
  ENV_HOLDER.env = envWith(db);
  const bad = await req('/video/entitlement?initData=bad');
  assert.equal(bad.status, 401);
  const good = await req('/video/entitlement?initData=' + encodeURIComponent(await makeInitData('42')));
  assert.equal(good.status, 200);
  const body = await good.json();
  assert.equal(body.tier, 'hd');
  assert.equal(body.watermark, false);
});

test('V4 send 二次验权：免费用户谎报 hd 一律 403，且绝不调 Bot API', async () => {
  const db = makeDB();
  ENV_HOLDER.env = envWith(db);
  const log = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(log);
  try {
    const r = await req('/video/send', {
      method: 'POST', body: videoForm({ initData: await makeInitData('42'), tier: 'hd' }),
    });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).error, 'tier_denied');
    assert.equal(log.length, 0);
    assert.equal(db.deliveries.length, 0);
  } finally { globalThis.fetch = orig; }
});

test('V5 send 成功：有效成片 sendVideo 回聊天、只落元数据不落视频本体', async () => {
  const db = makeDB();
  ENV_HOLDER.env = envWith(db);
  const log = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(log);
  try {
    const r = await req('/video/send', {
      method: 'POST', body: videoForm({ initData: await makeInitData('42'), tier: 'sd' }),
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.ok, true);
    assert.equal(body.savedToChat, true);
    assert.equal(body.fileId, 'FILE123');
    assert.equal(body.tier, 'sd');
    assert.ok(body.downloadUrl.includes('/video/file?'));
    const send = log.find((x) => x.url.includes('/sendVideo'));
    assert.ok(send, '必须调用 sendVideo');
    assert.equal(send.init.body.get('chat_id'), '42');
    assert.ok(send.init.body.get('video'));
    assert.equal(db.deliveries.length, 1);
    assert.equal(db.deliveries[0].size, 1024);
  } finally { globalThis.fetch = orig; }
});

test('V9 r144 白名单 HD 用户主动选 SD：caption/落账/响应一律按 SD，不冒充 1080p', async () => {
  // 复现真机 bug：uid 42 在 INTERNAL_VIDEO_HD_USERS 里（权威档位 hd），
  // 但用户按「标清 720p」录制上传 tier=sd，服务端不得用权威档位覆盖成 hd。
  const db = makeDB();
  ENV_HOLDER.env = envWith(db, { INTERNAL_VIDEO_HD_USERS: '42' });
  const log = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(log);
  try {
    const r = await req('/video/send', {
      method: 'POST', body: videoForm({ initData: await makeInitData('42'), tier: 'sd' }),
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.tier, 'sd');
    const send = log.find((x) => x.url.includes('/sendVideo'));
    const caption = String(send.init.body.get('caption'));
    assert.match(caption, /720p/, 'caption 必须是 720p，不能冒充 1080p');
    assert.doesNotMatch(caption, /1080p/);
    assert.ok(caption.includes('水印') || caption.includes('标清'));
    assert.equal(db.deliveries.length, 1);
    assert.equal(db.deliveries[0].tier, 'sd');
  } finally { globalThis.fetch = orig; }
});

test('V10 r144 白名单 HD 用户申请 HD：仍按 HD 回传（升档合法）', async () => {
  const db = makeDB();
  ENV_HOLDER.env = envWith(db, { INTERNAL_VIDEO_HD_USERS: '42' });
  const log = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(log);
  try {
    const r = await req('/video/send', {
      method: 'POST', body: videoForm({ initData: await makeInitData('42'), tier: 'hd' }),
    });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).tier, 'hd');
    const send = log.find((x) => x.url.includes('/sendVideo'));
    assert.match(String(send.init.body.get('caption')), /1080p 无水印/);
  } finally { globalThis.fetch = orig; }
});

test('V6 send 白名单与大小闸门：MIME 非法 415 / 空片 400 / 超限 413', async () => {
  ENV_HOLDER.env = envWith(makeDB());
  const initData = await makeInitData('42');
  const badMime = await req('/video/send', { method: 'POST', body: videoForm({ initData, type: 'text/plain' }) });
  assert.equal(badMime.status, 415);
  const empty = await req('/video/send', { method: 'POST', body: videoForm({ initData, size: 0 }) });
  assert.equal(empty.status, 400);
  const huge = await req('/video/send', { method: 'POST', body: videoForm({ initData, size: 50 * 1024 * 1024 + 1 }) });
  assert.equal(huge.status, 413);
});

test('V7 send 限流：同一用户第 7 次 429', async () => {
  const db = makeDB();
  ENV_HOLDER.env = envWith(db);
  const log = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(log);
  try {
    const initData = await makeInitData('42');
    let last;
    for (let i = 0; i < 7; i++) {
      last = await req('/video/send', { method: 'POST', body: videoForm({ initData, tier: 'sd' }) });
    }
    assert.equal(last.status, 429);
    assert.equal((await last.json()).error, 'rate_limited');
  } finally { globalThis.fetch = orig; }
});

test('V8 file 下载：归属校验 + Content-Disposition + 仅 web.telegram.org 跨域', async () => {
  const db = makeDB();
  ENV_HOLDER.env = envWith(db);
  const log = [];
  const orig = globalThis.fetch;
  globalThis.fetch = fakeFetch(log);
  try {
    const initData = await makeInitData('42');
    const sent = await req('/video/send', { method: 'POST', body: videoForm({ initData, tier: 'sd' }) });
    const url = (await sent.json()).downloadUrl.replace(BASE, '');
    const other = await req(url.replace(encodeURIComponent(initData), encodeURIComponent(await makeInitData('99'))));
    assert.equal(other.status, 404);
    const ok = await req(url);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-disposition'), /^attachment; filename="scriptdeck-FILE123\.mp4"$/);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://web.telegram.org');
  } finally { globalThis.fetch = orig; }
});
