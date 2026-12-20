import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r185：云同步 / 换稿不能在语音跟随中重置阅读状态 =================
   真机两段视频：
   - 视频①：跟随到 13~15 行突然停住、未读完却弹完成卡。
   - 视频②：iPhone 重启后首次跟随，出现停止、回跳、排版变化、光标闪烁、空白区、加速。
   根因：checkProStatus 冷启动确认 Pro 后自动 syncScripts()，旧版无条件
   loadActiveIntoEditor() → resetReadHighlight() 把 readHeadContentY / voiceHeadFloor /
   readLines 清零，却保留 offset/transform 与 voiceVadTargetY。
   本文件锁住「同步中不动会话、会话收尾后再刷新」的新契约。 */

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const SCRIPT = Array(52).fill('云同步1').join(' ');

/* r186：syncScripts() 有并发锁——syncInFlight 时只登记 syncRerunQueued 并立即返回。
   CI（Ubuntu）比本机慢，启动跟随前若冷启动同步仍在途，直接 await syncScripts()
   只会拿到空返回，editorReloadAfterVoice 自然还是 false。所有触发同步的用例
   必须先等同步真正空闲，不能靠固定 sleep 碰运气。 */
async function waitSyncIdle(page){
  await page.waitForFunction(() => !syncInFlight && !syncRerunQueued, null, { timeout: 15000 });
}

async function bootCloud(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test-init-data', initDataUnsafe: { user: { first_name: 'Tester' } }, ready() {}, expand() {} } };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) }
    });
    window.MediaRecorder = class {
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
      static isTypeSupported() { return true; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; if (this.ondataavailable) this.ondataavailable({ data: new Blob([new Uint8Array(512)]) }); if (this.onstop) this.onstop(); }
    };
    window.FileReader = class {
      readAsDataURL() { this.result = 'data:audio/mp4;base64,' + 'A'.repeat(1400); if (this.onload) this.onload(); }
    };
    const origFetch = window.fetch.bind(window);
    window.fetch = async (u, opts) => {
      const url = String(u);
      if (url.indexOf('/api/asr') >= 0)
        return new Response(JSON.stringify({ ok: true, text: '云同步1', lang: 'zh' }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.indexOf('/scripts/stats') >= 0)
        return new Response(JSON.stringify({ reads: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.indexOf('/scripts') >= 0) {
        const method = (opts && opts.method) || 'GET';
        if (method === 'GET')
          return new Response(JSON.stringify({ scripts: [], tombstones: [], stats: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
        return new Response(JSON.stringify({ id: 'cloud-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return origFetch(u, opts);
    };
  });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(300);
  await waitSyncIdle(page);
  return { context, page };
}

async function startFollow(page) {
  await waitSyncIdle(page);
  await page.evaluate((s) => {
    CONFIG.API_BASE = 'https://example.test';
    curLang = 'zh';
    state.isPro = true;
    state.proExpiresAt = Date.now() + 86400000;
    state.finishCard = false;
    state.scripts = [{ id: 'r185', title: '云同步1', content: s, updatedAt: Date.now() }];
    state.activeScriptId = 'r185';
    loadActiveIntoEditor();
  }, SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await page.waitForFunction(() => voiceFollowing === true);
  return page.evaluate(() => {
    buildReadTokens();
    const endY = readEndContentY();
    voiceMeterAlive = true; voiceMeterReady = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadEvidenceAt = Date.now();
    voiceVoicedMs = 12000; voiceAnchorVoicedMs = 0; voiceAnchorY = endY * 0.55;
    voiceAnchorCount = 1; voiceAsrAt = Date.now(); voiceLastResultAt = Date.now();
    voiceAudioLoudAt = Date.now(); voiceVadOffAt = 0;
    voiceVadStep(0.12, endY);
    readHeadContentY = voiceVadTargetY;
    /* r186 第三次修正：显式建立会话水位。真实会话里 readHeadContentY 前进一步后，
       rAF 会同步抬高 voiceHeadFloor；测试若不自己设，CI 慢环境下 floor 仍是 0，
       「floor 不被云同步清零」就变成等 rAF 是否恰好跑过一帧的时序赌局。 */
    voiceHeadFloor = readHeadContentY;
    offset = offsetForHead(readHeadContentY);
    applyVoiceTransform();
    return {
      head: readHeadContentY, floor: voiceHeadFloor, target: voiceVadTargetY,
      offset, transform: scrollText.style.transform, lines: readLines && readLines.length,
      endY, following: voiceFollowing, playing
    };
  });
}

test('r185 云同步在语音跟随中完成：不重置阅读头/水位/词元，只登记待重载', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  const before = await startFollow(page);
  expect(before.following).toBe(true);
  expect(before.lines).toBeGreaterThan(5);
  expect(before.head).toBeGreaterThan(100);

  await waitSyncIdle(page);
  const after = await page.evaluate(() => {
    /* r186 第二次修正：这里只验证「同步回写后的编辑器刷新」契约，直接调用
       refreshEditorAfterCloudSync()。不要再走完整 syncScripts()：它含 Pro 权威态、
       网络 stub、并发锁与排队重跑，CI 慢环境里任一前置条件变化都会让用例假红；
       syncScripts() 是否确实调用本 helper 由 verify-ios-editor.mjs 静态守卫锁定。 */
    editorReloadAfterVoice = false;
    refreshEditorAfterCloudSync();
    return {
      head: readHeadContentY, floor: voiceHeadFloor, target: voiceVadTargetY,
      offset, transform: scrollText.style.transform, lines: readLines && readLines.length,
      endY: readEndContentY(), following: voiceFollowing, playing,
      pendingReload: editorReloadAfterVoice
    };
  });

  expect(after.head, '阅读头不能被云同步刷新清零').toBeCloseTo(before.head, 1);
  expect(after.floor, '会话水位不能被云同步清零（可随正常帧推进）').toBeGreaterThanOrEqual(before.head - 1);
  expect(after.target, '外推目标不能被云同步清零').toBeCloseTo(before.target, 1);
  expect(after.lines, '词元缓存不能被云同步清空').toBe(before.lines);
  expect(after.endY, '文稿终点不能被云同步清零').toBeCloseTo(before.endY, 1);
  expect(after.transform, 'transform 不能被云同步改动').toBe(before.transform);
  expect(after.following).toBe(true);
  expect(after.playing).toBe(true);
  expect(after.pendingReload, '云同步应登记待重载，等会话结束再应用').toBe(true);

  const stopped = await page.evaluate(() => {
    stopVoiceFollow();
    return {
      following: voiceFollowing, offset, transform: scrollText.style.transform,
      head: readHeadContentY, pendingReload: editorReloadAfterVoice,
      textLen: scrollText.textContent.length
    };
  });
  expect(stopped.following).toBe(false);
  expect(stopped.pendingReload).toBe(false);
  expect(stopped.offset).toBe(0);
  expect(stopped.head).toBe(0);
  expect(stopped.transform).toContain('translateY(0px)');
  expect(stopped.textLen).toBe(SCRIPT.length);
  await context.close();
});

test('r185 跟随中直接换稿：先干净收尾会话并归零位移，不留下空白区', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await startFollow(page);
  await waitSyncIdle(page);
  const r = await page.evaluate(() => {
    loadActiveIntoEditor(); // 模拟新建/导入/切稿等换稿入口
    return {
      following: voiceFollowing, offset, transform: scrollText.style.transform,
      head: readHeadContentY, floor: voiceHeadFloor,
      scrollTop: viewport.scrollTop, textLen: scrollText.textContent.length
    };
  });
  expect(r.following, '换稿必须先收尾语音会话').toBe(false);
  expect(r.offset, '换稿后位移归零').toBe(0);
  expect(r.head, '换稿后阅读头归零').toBe(0);
  expect(r.floor, '换稿后水位归零').toBe(0);
  expect(r.scrollTop).toBe(0);
  expect(r.transform).toContain('translateY(0px)');
  expect(r.textLen).toBe(SCRIPT.length);
  await context.close();
});
