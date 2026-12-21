import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r189：语音跟随中途突然停止（15 行左右）回归 =================
   视频：b88a18f30d7e6f5a3ac83e770a0c4c88.mp4（约 33s，重复稿「云同步1」×52）
   现象：朗读中途（约 15 行）光标突然停止不再前进，用户仍在朗读。
   根因：r187 的 voiceVadAsrStuck 用「ASR 停更 8 秒」当 VAD 卡死判据强制关断 VAD；
   但 ASR 停更也可能只是网络抖动 / Whisper 去重 / 服务端限流，此时用户声带仍在振动、
   电平是真实人声。voiceVadOn 被误关 → stillSpeaking=false → 外推封顶 7s →
   targetY 冻住 → 光标中途停止。
   修法：voiceVadAsrStuck 豁免「最近 900ms 内仍有明显高于噪声底的真实人声电平」
   （voiceAudioLoudAt 新鲜），只有 ASR 停更【且】电平也静默才判卡死关断。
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
    window.MediaRecorder = class {
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
      static isTypeSupported() { return true; }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        if (this.ondataavailable) this.ondataavailable({ data: new Blob([new Uint8Array(512)]) });
        if (this.onstop) this.onstop();
      }
    };
  });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(300);
  return { context, page };
}

async function seedScript(page) {
  await page.evaluate(() => {
    const st = document.getElementById('scrollText');
    st.textContent = Array(52).fill('云同步1').join(' ');
    st.dispatchEvent(new Event('input', { bubbles: true }));
    try { leaveEditMode(); } catch (e) {}
    buildReadTokens();
  });
}

test('r189 中途停止：ASR 停更但真实人声在响时，VAD 卡死兜底不得关断（豁免 loudFresh）', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 21000; voiceAnchorVoicedMs = 16000; voiceAnchorCount = 4;
    voiceAnchorY = 500; voiceVadTargetY = 500; voiceSmoothedRate = 0;
    voiceMeasuredPxPerVs = 0;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0.3; voiceProgressRatio = 0.3;
    readHeadContentY = 500; voiceHeadFloor = 500;
    const T0 = Date.now();
    // ASR 已经停更 20 秒（超过 VOICE_ASR_STALE_MS=8000）
    voiceAsrAt = T0 - 20000;
    // 但用户仍在真实朗读：电平明显高于噪声底，voiceAudioLoudAt 每帧刷新
    voiceAudioLoudAt = T0;
    // 复刻 VAD 采样回调里的卡死兜底判定
    const stuck = voiceVadAsrStuck(T0);
    // 模拟推进：如果没被关断，voiceVadStep 仍应产生正向步进（发声时长 21000>16000 仍在涨）
    let step = 0;
    if (!stuck) {
      voiceVadOn = true; // 保持发声态
      step = voiceVadStep(0.1, readEndContentY());
    } else {
      voiceVadOn = false; voiceVadOffAt = T0;
      step = voiceVadStep(0.1, readEndContentY());
    }
    return { stuck, vadOnAfter: voiceVadOn, step };
  });
  expect(r.stuck, '真实人声在响（voiceAudioLoudAt 新鲜）时不得判 VAD 卡死').toBe(false);
  expect(r.vadOnAfter, 'VAD 应保持发声态，不被误关断').toBe(true);
  expect(r.step, '光标应继续产生正向步进，不中途停止').toBeGreaterThan(0);
  await context.close();
});

test('r189 中途停止：ASR 停更且电平也静默时，VAD 卡死兜底必须关断（不误伤豁免）', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 16000; voiceAnchorVoicedMs = 16000; voiceAnchorCount = 4;
    voiceAnchorY = 500; voiceVadTargetY = 500;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0.3; voiceProgressRatio = 0.3;
    readHeadContentY = 500; voiceHeadFloor = 500;
    const T0 = Date.now();
    voiceAsrAt = T0 - 20000; // ASR 停更 20s
    voiceAudioLoudAt = T0 - 5000; // 电平也已经静默 5s（超过 VOICE_AUDIO_QUIET_MS=900）
    const stuck = voiceVadAsrStuck(T0);
    return { stuck };
  });
  expect(r.stuck, 'ASR 停更且电平静默时，VAD 卡死兜底必须关断').toBe(true);
  await context.close();
});

test('r189 中途停止：ASR 正常（未停更）时，卡死兜底永不触发', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceMeterAlive = true;
    voiceVadOn = true;
    const T0 = Date.now();
    voiceAsrAt = T0 - 1000; // ASR 1 秒前还有结果
    voiceAudioLoudAt = T0 - 5000;
    const stuck = voiceVadAsrStuck(T0);
    return { stuck };
  });
  expect(r.stuck, 'ASR 正常时卡死兜底不触发').toBe(false);
  await context.close();
});
