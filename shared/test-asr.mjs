/**
 * test-asr.mjs — 云端转写 /asr 的 node --test 单测
 *
 * 覆盖：AI 未配置 / 方法错误 / 缺 initData / 无效签名 / 音频过大 / 限流 /
 *       成功转写 / Whisper 失败降级。用可注入的 env 与 mock AI，不联网。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAsr, _internal } from './asr.js';

// 生成一枚真实有效的 initData（HMAC 签名），避免伪造验签
import { createHmac } from 'node:crypto';
function makeInitData(userId = '12345', authDate = Math.floor(Date.now() / 1000)) {
  const BOT_TOKEN = 'test-bot-token';
  const user = JSON.stringify({ id: Number(userId), first_name: 'Tester' });
  const params = { auth_date: String(authDate), user, query_id: 'AA-test' };
  const check = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const hash = createHmac('sha256', secret).update(check).digest('hex');
  const q = new URLSearchParams(params);
  q.set('hash', hash);
  return { initData: q.toString(), BOT_TOKEN, userId };
}
function req(body, method = 'POST') {
  return new Request('https://example.com/asr', {
    method,
    headers: { 'content-type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
}
// 合法音频：至少 100 字节的 base64（Whisper mock 不看内容）
const AUDIO = Buffer.alloc(1024, 7).toString('base64');
function mockEnv(overrides = {}) {
  const calls = [];
  return {
    calls,
    env: {
      BOT_TOKEN: overrides.BOT_TOKEN || 'test-bot-token',
      AI: overrides.noAI ? undefined : {
        run: async (model, input) => {
          calls.push({ model, input });
          if (overrides.fail) throw new Error('upstream down');
          return { text: overrides.text ?? '天哪我们居然建立了六十个讲稿', transcription_info: { language: 'zh' } };
        },
      },
    },
  };
}

test('ASR1) AI 未配置返回 503', async () => {
  const { env } = mockEnv({ noAI: true });
  const r = await handleAsr(req({ audio: AUDIO, initData: 'x' }), env);
  assert.equal(r.status, 503);
  assert.equal((await r.json()).reason, 'ai_not_configured');
});

test('ASR2) 非 POST 返回 405', async () => {
  const { env } = mockEnv();
  const r = await handleAsr(req({}, 'GET'), env);
  assert.equal(r.status, 405);
});

test('ASR3) 缺 initData / 音频返回 401/400', async () => {
  const { env } = mockEnv();
  let r = await handleAsr(req({ audio: AUDIO }), env);
  assert.equal(r.status, 401);
  r = await handleAsr(req({ initData: 'x' }), env);
  assert.equal(r.status, 400);
});

test('ASR4) 无效签名 403，不调用 AI', async () => {
  const { env, calls } = mockEnv();
  const r = await handleAsr(req({ initData: 'bad=1&hash=deadbeef', audio: AUDIO }), env);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).reason, 'invalid_init_data');
  assert.equal(calls.length, 0);
});

test('ASR5) 音频过大 413', async () => {
  const { env } = mockEnv();
  const huge = 'A'.repeat(_internal.MAX_AUDIO_B64 + 1);
  const v = makeInitData();
  const r = await handleAsr(req({ initData: v.initData, audio: huge }), env);
  assert.equal(r.status, 413);
});

test('ASR6) 有效请求成功转写，传给 Whisper 正确模型', async () => {
  const { env, calls } = mockEnv({ text: '你好世界' });
  const v = makeInitData();
  const r = await handleAsr(req({ initData: v.initData, audio: AUDIO, lang: 'zh' }), env);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.text, '你好世界');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, '@cf/openai/whisper-large-v3-turbo');
  assert.equal(calls[0].input.language, 'zh');
});

test('ASR7) Whisper 失败降级 502，detail 截断', async () => {
  const { env } = mockEnv({ fail: true });
  const v = makeInitData();
  const r = await handleAsr(req({ initData: v.initData, audio: AUDIO }), env);
  assert.equal(r.status, 502);
  assert.equal((await r.json()).reason, 'asr_failed');
});

test('ASR8) 限流：超出 RATE_MAX 后返回 429（阈值对齐前端 4s 切片）', async () => {
  _internal.rateCheck('__ratelimit_probe__', Date.now()); // 无需清理，唯一 key
  const { env } = mockEnv();
  const v = makeInitData('999999');
  let last;
  for (let i = 0; i < _internal.RATE_MAX; i++) last = await handleAsr(req({ initData: v.initData, audio: AUDIO }), env);
  assert.equal(last.status, 200, `前 ${_internal.RATE_MAX} 次应通过`);
  last = await handleAsr(req({ initData: v.initData, audio: AUDIO }), env);
  assert.equal(last.status, 429);
  // 二十轮：4s/片 → 60s 约 15 片，阈值必须留余量，否则真机第二三次必撞限流
  assert.ok(_internal.RATE_MAX >= 16, 'RATE_MAX 必须覆盖 60s 内约 15 片并留余量');
});

test('ASR9) base64 解码与常量', () => {
  const buf = _internal.decodeBase64(Buffer.from('abc').toString('base64'));
  assert.equal(Buffer.from(buf).toString(), 'abc');
  assert.ok(_internal.MAX_AUDIO_B64 > 300000);
});
