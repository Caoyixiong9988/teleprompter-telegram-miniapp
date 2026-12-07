// 诊断：遥控 pause 是否真的让播放端停下；以及页面重载后会话是否丢失
import { chromium } from 'playwright';
import path from 'path';

const file = 'file:///' + path.resolve('index.html').replace(/\\/g, '/');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 780 } });
page.on('console', m => console.log('[console]', m.text()));

let stateCmd = null, stateAt = 0;
await page.addInitScript(() => {
  window.__fetchCalls = [];
  const orig = window.fetch;
  window.fetch = async function (u, opt) {
    const url = String(u);
    window.__fetchCalls.push((opt && opt.method || 'GET') + ' ' + url);
    if (url.includes('/remote/create')) {
      return new Response(JSON.stringify({ sessionToken: 'tok_test_1', owner_user_id: 'u1', created_at: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/remote/state')) {
      const c = window.__stateCmd, at = window.__stateAt;
      return new Response(JSON.stringify({ token: 'tok_test_1', command: c, updated_at: at }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return orig.apply(this, arguments);
  };
});

await page.goto(file);
await page.waitForTimeout(400);

// 1) 让 canRemote 通过：伪造 Pro + Telegram initData + API_BASE
await page.evaluate(() => {
  window.Telegram = { WebApp: { initData: 'x', initDataUnsafe: {}, platform: 'ios', ready(){}, expand(){}, onEvent(){}, setHeaderColor(){}, enableClosingConfirmation(){} } };
  CONFIG.API_BASE = '/api';
  state.isPro = true;   // isPro() 读 state.isPro
  // 塞一份长稿，避免「读完自动 setPlaying(false)」干扰判据
  const long = new Array(40).fill('我们居然建立了六十个讲稿，这我原来小小的五十个讲稿。').join('');
  try { state.scripts = [{ id: 's1', title: 't', content: long }]; state.activeId = 's1'; } catch (e) {}
  try { loadActiveIntoEditor(); } catch (e) {}
});
// isPro 走本地状态：直接调 createRemoteSession 看是否被门禁拦
const created = await page.evaluate(async () => {
  try { await createRemoteSession(); } catch (e) { return 'ERR ' + e.message; }
  return { token: remoteToken, polling: !!remotePollTimer };
});
console.log('create ->', JSON.stringify(created));

// 2) 手动开始播放
await page.evaluate(() => { window.__stateCmd = null; window.__stateAt = 0; });
await page.evaluate(() => { togglePlay(); });
await page.waitForTimeout(1200);
const before = await page.evaluate(() => ({ playing, offset: Math.round(offset), head: Math.round(readHeadContentY) }));
console.log('播放 1.2s 后 ->', JSON.stringify(before));

// 3) 让 /remote/state 返回 pause
await page.evaluate(() => { window.__stateCmd = { cmd: 'pause', value: null, updated_at: 12345 }; window.__stateAt = 12345; });
await page.waitForTimeout(1500);
const afterPause = await page.evaluate(() => ({ playing, offset: Math.round(offset), head: Math.round(readHeadContentY), last: remoteLastCmdAt, minimized: document.getElementById('remoteSheet').classList.contains('minimized') }));
console.log('收到 pause 1.5s 后 ->', JSON.stringify(afterPause));
await page.waitForTimeout(1000);
const stillPaused = await page.evaluate(() => ({ playing, offset: Math.round(offset) }));
console.log('再等 1s ->', JSON.stringify(stillPaused));

// 4) play 是否会最小化面板 + 继续
await page.evaluate(() => { window.__stateCmd = { cmd: 'play', value: null, updated_at: 22222 }; window.__stateAt = 22222; });
await page.waitForTimeout(1200);
const afterPlay = await page.evaluate(() => ({ playing, offset: Math.round(offset), minimized: document.getElementById('remoteSheet').classList.contains('minimized') }));
console.log('收到 play 1.2s 后 ->', JSON.stringify(afterPlay));

// 5) 关键：页面重载后，会话/轮询是否还在？
await page.reload();
await page.waitForTimeout(600);
const afterReload = await page.evaluate(() => ({ token: remoteToken, polling: !!remotePollTimer, sheetHidden: document.getElementById('remoteSheet').classList.contains('hidden'), ls: Object.keys(localStorage).filter(k => /remote/i.test(k)) }));
console.log('页面重载后 ->', JSON.stringify(afterReload));

await browser.close();
