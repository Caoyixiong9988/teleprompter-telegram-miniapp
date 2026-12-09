/**
 * test-remote.mjs — P6(B) 双设备远程控制 本地测试（无需 Cloudflare）
 * 运行：node --test p6-enhance/test-remote.mjs
 *
 * 覆盖：
 *   1) Pro 用户 create 经验签铸造 session_token
 *   2) 非 Pro 用户 create 被拒(403 pro_required)
 *   3) command 更新状态；getState 返回最新指令
 *   4) 缺失 / 无效 token → 401
 *   5) 非法 cmd → 400；未授权 create（坏 initData）→ 401
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import worker from './enhance-worker.js';
import { makeEnv, signInitData, BOT_TOKEN } from './test-helpers.mjs';

const ENV = makeEnv();

function req(method, path, body, query) {
  let url = 'https://x' + path;
  if (query) url += '?' + query;
  const init = { method, headers: { 'content-type': 'application/json' } };
  if (body) init.body = JSON.stringify(body);
  return worker.fetch(new Request(url, init), ENV);
}

test('1) Pro 用户 create 经验签铸造 session_token', async () => {
  ENV.DB.grantPro('u_remote_1');
  const init = await signInitData(BOT_TOKEN, 'u_remote_1');
  const r = await req('POST', '/remote/create', { initData: init });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.ok(typeof d.sessionToken === 'string' && d.sessionToken.length > 0, '应返回非空 token');
  assert.equal(d.owner_user_id, 'u_remote_1');
});

test('2) 非 Pro 用户 create 被拒(403 pro_required)', async () => {
  const init = await signInitData(BOT_TOKEN, 'u_remote_free');
  const r = await req('POST', '/remote/create', { initData: init });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error, 'pro_required');
});

test('3) command 更新状态；getState 返回最新指令', async () => {
  ENV.DB.grantPro('u_remote_2');
  const init = await signInitData(BOT_TOKEN, 'u_remote_2');
  const { sessionToken: token } = (await req('POST', '/remote/create', { initData: init }).then((r) => r.json()));

  // 先 pause
  let c = await req('POST', '/remote/command', { cmd: 'pause' }, 'token=' + encodeURIComponent(token));
  assert.equal(c.status, 200);
  let st = (await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token)).then((r) => r.json()));
  assert.equal(st.command.cmd, 'pause');
  assert.equal(st.command.value, null);
  assert.ok(typeof st.command.updated_at === 'number');

  // 再 speed=1.5（应覆盖为最新）
  c = await req('POST', '/remote/command', { cmd: 'speed', value: 1.5 }, 'token=' + encodeURIComponent(token));
  assert.equal(c.status, 200);
  st = (await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token)).then((r) => r.json()));
  assert.equal(st.command.cmd, 'speed');
  assert.equal(st.command.value, 1.5);
  assert.ok(typeof st.command.updated_at === 'number', 'getState 必须返回最新指令');
});

test('4) 缺失 / 无效 token → 401', async () => {
  // 缺 token
  let r = await req('POST', '/remote/command', { cmd: 'play' });
  assert.equal(r.status, 401);

  // 无效 token
  r = await req('POST', '/remote/command', { cmd: 'play' }, 'token=does_not_exist');
  assert.equal(r.status, 401);

  // getState 无效 token
  r = await req('GET', '/remote/state', null, 'token=nope');
  assert.equal(r.status, 401);
});

test('5) 非法 cmd → 400；未授权 create → 401', async () => {
  ENV.DB.grantPro('u_remote_3');
  const init = await signInitData(BOT_TOKEN, 'u_remote_3');
  const { sessionToken: token } = (await req('POST', '/remote/create', { initData: init }).then((r) => r.json()));

  const badCmd = await req('POST', '/remote/command', { cmd: 'fly' }, 'token=' + encodeURIComponent(token));
  assert.equal(badCmd.status, 400, '非法 cmd 应被拒');

  const badInit = await req('POST', '/remote/create', { initData: (await signInitData(BOT_TOKEN, 'x')) + 'X' });
  assert.equal(badInit.status, 401, '坏 initData 的 create 应被拒');
});

/* ★ 八十九轮：stop 指令 + /remote/delete 会话清理 */
test('6) stop 指令被接受并可被播放端读到', async () => {
  ENV.DB.grantPro('u_remote_4');
  const init = await signInitData(BOT_TOKEN, 'u_remote_4');
  const { sessionToken: token } = (await req('POST', '/remote/create', { initData: init }).then((r) => r.json()));

  const r = await req('POST', '/remote/command', { cmd: 'stop' }, 'token=' + encodeURIComponent(token));
  assert.equal(r.status, 200, 'stop 必须在白名单内（控制端「停止遥控」依赖它）');

  const st = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token)).then((x) => x.json());
  assert.equal(st.command.cmd, 'stop', '播放端必须能读到 stop 指令');
});

test('7) /remote/delete 真正删除会话，删除后 token 失效', async () => {
  ENV.DB.grantPro('u_remote_5');
  const init = await signInitData(BOT_TOKEN, 'u_remote_5');
  const { sessionToken: token } = (await req('POST', '/remote/create', { initData: init }).then((r) => r.json()));

  const del = await req('POST', '/remote/delete', null, 'token=' + encodeURIComponent(token));
  assert.equal(del.status, 200, 'delete 应成功');
  const dj = await del.json();
  assert.equal(dj.ok, true);
  assert.equal(dj.deleted, true, '必须真的删掉 D1 行');

  const after = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token));
  assert.equal(after.status, 401, '删除后 token 必须失效');

  const again = await req('POST', '/remote/delete', null, 'token=' + encodeURIComponent(token));
  assert.equal(again.status, 401, '重复删除应 401（会话已不存在）');
});

/* ★ 九十轮：播放端心跳 —— 控制端据此判断「指令有没有人在消费」。
   真机根因：播放端重载后会话丢失、轮询停止，D1 行还在，控制端仍显示「已连接」，
   pause 写进去永远没人执行。 */
test('8) /remote/ping 记录播放端心跳，state 返回 player_seen_at / player_state', async () => {
  ENV.DB.grantPro('u_remote_6');
  const init = await signInitData(BOT_TOKEN, 'u_remote_6');
  const { sessionToken: token } = (await req('POST', '/remote/create', { initData: init }).then((r) => r.json()));

  // 未上报过心跳：player_seen_at 为 0（控制端据此判离线）
  let st = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token)).then((r) => r.json());
  assert.equal(st.player_seen_at, 0, '未上报心跳时必须为 0');
  assert.equal(st.player_state, null);

  const p = await req('POST', '/remote/ping', { playing: true, offset: 120 }, 'token=' + encodeURIComponent(token));
  assert.equal(p.status, 200);

  st = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token)).then((r) => r.json());
  assert.ok(st.player_seen_at > 0, '心跳时间必须写进 D1');
  assert.equal(JSON.parse(st.player_state).playing, true);
  assert.equal(JSON.parse(st.player_state).offset, 120);

  // 心跳绝不能覆盖指令（否则控制端的 pause 会被心跳冲掉）
  await req('POST', '/remote/command', { cmd: 'pause' }, 'token=' + encodeURIComponent(token));
  await req('POST', '/remote/ping', { playing: false, offset: 130 }, 'token=' + encodeURIComponent(token));
  st = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token)).then((r) => r.json());
  assert.equal(st.command.cmd, 'pause', '心跳不得覆盖 last_command');

  // 无效 token 的心跳必须 401
  const bad = await req('POST', '/remote/ping', { playing: true }, 'token=nope');
  assert.equal(bad.status, 401);
});

/* ★ 九十八轮（真机问题1：僵尸会话）：播放端关机/被杀后不再 ping，D1 行却永久残留，
   用户重启 App 时前端拿这一行验活又拿到 200 → 恢复成「遥控进行中」常驻条，
   而控制端其实早就不存在了。判据：心跳超过 60s 没更新 → 删行 + 410。 */
test('9) 播放端心跳过期 60s → /remote/state 返回 410 并删除会话（僵尸清理）', async () => {
  ENV.DB.grantPro('u_remote_7');
  const init = await signInitData(BOT_TOKEN, 'u_remote_7');
  const { sessionToken: token } = await req('POST', '/remote/create', { initData: init }).then((r) => r.json());
  await req('POST', '/remote/ping', { playing: false, offset: 0 }, 'token=' + encodeURIComponent(token));

  // 心跳新鲜 → 正常 200
  const fresh = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token));
  assert.equal(fresh.status, 200, '新鲜心跳必须可用');

  // 把心跳倒退 61 秒，模拟「关机一夜后重开 App」
  assert.equal(ENV.DB.setPlayerSeenAt(token, Date.now() - 61000), true);

  const gone = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token));
  assert.equal(gone.status, 410, '僵尸会话必须回 410 而不是 200');
  const body = await gone.json();
  assert.equal(body.error, 'session_expired');
  assert.equal(body.reason, 'player_stale');
  assert.equal(ENV.DB.hasSession(token), false, '僵尸会话必须真的从 D1 删掉');

  const again = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token));
  assert.equal(again.status, 401, '删掉之后再访问就是无效 token');
});

/* ★ 九十八轮：心跳必须存下「播放端有效速度 + 单位」。
   旧版只写 playing/offset，控制端 renderCtrlPeer 读的正是 st.speed，
   于是控制端「播放端当前速度」永远空白，两端速度口径看起来始终对不上。 */
test('10) /remote/ping 持久化 speed/unit，state 原样带回', async () => {
  ENV.DB.grantPro('u_remote_8');
  const init = await signInitData(BOT_TOKEN, 'u_remote_8');
  const { sessionToken: token } = await req('POST', '/remote/create', { initData: init }).then((r) => r.json());
  await req('POST', '/remote/ping', { playing: true, offset: 42, speed: 133, unit: 'cpm' },
    'token=' + encodeURIComponent(token));
  const st = await req('GET', '/remote/state', null, 'token=' + encodeURIComponent(token)).then((r) => r.json());
  const ps = JSON.parse(st.player_state);
  assert.equal(ps.speed, 133, '速度必须入库');
  assert.equal(ps.unit, 'cpm', '单位必须入库');
  assert.equal(ps.playing, true);
  assert.equal(ps.offset, 42);
});
