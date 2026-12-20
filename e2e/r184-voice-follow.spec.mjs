import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r184：语音跟随两个真机 bug 回归（重复稿回跳 + 十几秒停止） =================
   视频：207 字重复稿「云同步1」×8，Telegram iOS 云端 ASR。
   ① 12.8s 文稿弹回顶部、13.6s 又滚回 → 回跳起点
   ② 14s 后高亮与文稿都不再动 → 停止跟随
   根因①：setPlaying(true) 无条件 scrollTop=0，语音跟随时 VAD/ASR 反复调用，
          把用户手指预览的 scrollTop 清零；暂停分支又设回 offset → 来回跳。
   根因②：ASR 停更（重复稿去重）后 voicedSec 撞 7s 上限 + 35% 安全网 → target 冻结。
*/

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function bootCloud(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }) }
    });
    class FakeRecorder {
      constructor(stream, opts) { this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
      static isTypeSupported(t) { return t === 'audio/mp4'; }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        if (this.ondataavailable) this.ondataavailable({ data: new Blob([new Uint8Array(512)], { type: 'audio/mp4' }) });
        if (this.onstop) this.onstop();
      }
    }
    window.MediaRecorder = FakeRecorder;
    window.FileReader = class {
      readAsDataURL(blob) { this.result = 'data:audio/mp4;base64,' + 'A'.repeat(1400); if (this.onload) this.onload(); }
    };
    const origFetch = window.fetch.bind(window);
    window.fetch = async (u, opts) => {
      if (String(u).indexOf('/api/asr') >= 0)
        return new Response(JSON.stringify({ ok: true, text: '', lang: 'zh' }), { status: 200, headers: { 'content-type': 'application/json' } });
      return origFetch(u, opts);
    };
  });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(300);
  return { context, page };
}

test('r184 语音跟随：setPlaying 不清零手指预览位置（回跳起点回归）', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await page.evaluate(() => {
    state.isPro = true; state.finishCard = false;
    const st = document.getElementById('scrollText');
    st.textContent = Array(60).fill('云同步1 云同步1').join('\n');
    st.dispatchEvent(new Event('input', { bubbles: true }));
    try { leaveEditMode(); } catch (e) {}
  });
  const r = await page.evaluate(() => {
    const vp = document.getElementById('viewport');
    const app = document.getElementById('app');
    app.classList.add('voice-following');
    voiceFollowing = true;
    vp.scrollTop = 120;
    const before = vp.scrollTop;
    setPlaying(true); // 模拟 VAD 开口 / ASR 新文字反复触发
    const afterFollowing = vp.scrollTop;
    voiceFollowing = false;
    app.classList.remove('voice-following');
    vp.scrollTop = 120;
    setPlaying(true);
    const afterNormal = vp.scrollTop;
    return { before, afterFollowing, afterNormal };
  });
  expect(r.before, '手指预览滚动已生效').toBe(120);
  expect(r.afterFollowing, '语音跟随时 setPlaying 不清零 scrollTop').toBe(120);
  expect(r.afterNormal, '普通播放态仍清零 scrollTop').toBe(0);
  await context.close();
});

test('r184 语音跟随：ASR 停更但持续发声时外推不冻结（停止跟随回归）', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await page.evaluate(() => {
    state.isPro = true; state.finishCard = false;
    const st = document.getElementById('scrollText');
    st.textContent = Array(8).fill('云同步1').join(' ');
    st.dispatchEvent(new Event('input', { bubbles: true }));
    try { leaveEditMode(); } catch (e) {}
    try { buildReadTokens(); } catch (e) {}
  });
  const r = await page.evaluate(() => {
    const vEnd = readEndContentY();
    // 模拟 ASR 锚点停在 baseY=91，用户持续朗读，ASR 心跳停更 20s（重复稿去重）
    voiceMeterAlive = true; voiceMeterReady = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true;
    voiceVoicedMs = 3000; voiceAnchorVoicedMs = 0; voiceAnchorY = 91.1; voiceAnchorCount = 1;
    voiceVadTargetY = 91.1; voiceHeadFloor = 91.1; voiceMeasuredPxPerVs = 0;
    voiceAnchorUpdatedAt = 0; voiceVadOffAt = 0; voiceVadEvidenceAt = 0;
    voiceAudioLoudAt = Date.now();
    voiceLastResultAt = Date.now() - 20000;
    voiceAsrAt = Date.now() - 20000;
    voiceFollowing = true;
    const t0 = voiceVadTargetY;
    for (let f = 0; f < 30; f++) {
      voiceVoicedMs += 120; // 用户持续发声
      voiceAudioLoudAt = Date.now();
      voiceVadOn = true;
      voiceVadStep(0.12, vEnd);
    }
    return { t0, t1: voiceVadTargetY, vEnd };
  });
  expect(r.t1, 'ASR 停更但持续发声：外推目标必须继续前进，不冻结').toBeGreaterThan(r.t0 + 20);
  await context.close();
});
