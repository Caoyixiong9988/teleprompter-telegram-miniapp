/**
 * test-video-entry.mjs — r133 内部测试轨道真机入口
 * 覆盖：bot 收到 /video 命令，回一条带 web_app 按钮的消息，URL 含 ?videoExport=1。
 * 背景：Mini App 地址栏不可编辑、聊天里点自身 startapp 深链被 Telegram 视作 no-op，
 *       原生 web_app 内联按钮是真机唯一稳定入口。
 * 运行：node --test p3-payments/test-video-entry.mjs
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import worker from './payments-worker.js';

const BOT_TOKEN = 'TEST_BOT_TOKEN:abc';
const WEBHOOK_SECRET = 'webhook-secret-xyz';
const env = { BOT_TOKEN, WEBHOOK_SECRET };

let realFetch;
let sendCalls = [];
before(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (typeof url === 'string' && url.includes('/sendMessage')) {
      sendCalls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    }
    return realFetch(url, opts);
  };
});
after(() => { globalThis.fetch = realFetch; });

function webhookReq(text) {
  const update = {
    update_id: 1,
    message: { message_id: 10, chat: { id: 42 }, from: { id: 42 }, text },
  };
  return new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    body: JSON.stringify(update),
  });
}

test('V-BOT-1 /video 命令回 web_app 按钮，URL 带 ?videoExport=1，不接收银台', async () => {
  sendCalls = [];
  const r = await worker.fetch(webhookReq('/video'), env);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.video_entry, true);
  assert.equal(sendCalls.length, 1);
  const sent = sendCalls[0].body;
  assert.equal(sent.chat_id, 42);
  const btn = sent.reply_markup.inline_keyboard[0][0];
  assert.match(btn.web_app.url, /\?videoExport=1$/);
  assert.match(btn.web_app.url, /^https:\/\/teleprompter-49y\.pages\.dev\//);
  // 内部测试轨道不含价格/收银台字样
  assert.doesNotMatch(JSON.stringify(sent), /stars|invoice|pay|付费|购买|⭐/i);
});

test('V-BOT-2 /start video 同样能打开（startapp 深链回退场景）', async () => {
  sendCalls = [];
  const r = await worker.fetch(webhookReq('/start video'), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).video_entry, true);
  assert.equal(sendCalls.length, 1);
});

test('V-BOT-3 普通消息不触发入口按钮（不打扰普通对话）', async () => {
  sendCalls = [];
  const r = await worker.fetch(webhookReq('你好'), env);
  assert.equal(r.status, 200);
  assert.equal(sendCalls.length, 0);
  const body = await r.json();
  assert.equal(body.video_entry, undefined);
});

test('V-BOT-4 错误 webhook secret 被拒，不发任何消息', async () => {
  sendCalls = [];
  const update = { update_id: 1, message: { message_id: 1, chat: { id: 42 }, text: '/video' } };
  const r = await worker.fetch(new Request('https://x/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
    body: JSON.stringify(update),
  }), env);
  assert.equal(r.status, 401);
  assert.equal(sendCalls.length, 0);
});
