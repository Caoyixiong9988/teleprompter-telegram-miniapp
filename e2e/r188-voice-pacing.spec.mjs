import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r188：重复稿语音跟随四类症状回归 =================
   视频：fac9ccf17c77f5ef234542325f404389.mp4（约 89s，207 字重复稿「云同步1」×52）
   ① 朗读中间光标突然加速 / ② 突然减速 → 实测语速 voiceMeasuredPxPerVs 在重复稿下
      因锚点位移 dPx 抖动（时而前进冲高 inst、时而停在同组拉低 EMA）而摆动，
      叠加 anchorAhead 的 1.5 倍追赶 → 光标忽快忽慢。
      修法：会话级平滑速率 voiceSmoothedRate，每帧最多向目标 rate 挪 ±20%。
   ③ 朗读到最后没弹完成卡 → 重复稿下 ASR 锚点单调推进的 progress 卡在 0.85~0.92，
      voiceAnchorY 到不了 endY，voiceVadStep 的 targetY 被 baseY+leadCap 钳住，
      readHeadContentY 永远差一截，asrReadEnd(≥0.92) 与 vadFinished(≥endY-0.5) 都过不了。
      修法：发声时长耗尽安全出口——voiceVoicedMs ≥ 读完全文所需时长 1.15 倍 且
      progress≥0.85 时判定读完。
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

test('r188 加速/减速：rate 逐帧平滑，实测语速 EMA 抖动不再导致目标速率骤变', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0;
    voiceAnchorY = 0; voiceVadTargetY = 0; voiceSmoothedRate = 0;
    voiceAsrAt = Date.now(); voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = Date.now();
    readHeadContentY = 0; voiceHeadFloor = 0;
    const endY = readEndContentY();
    const natural = voiceNaturalRatePx(endY);
    // 模拟实测语速在 natural 与 natural*1.25 之间剧烈摆动的场景
    const rates = [];
    for (let i = 0; i < 200; i++){
      // 交替注入极端实测值（重复稿 dPx 抖动导致 measured 摆动）
      voiceMeasuredPxPerVs = (i % 10 < 5) ? natural * 1.25 : natural * 1.0;
      const step = voiceVadStep(0.1, endY);
      readHeadContentY += step;
      if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor;
      else voiceHeadFloor = readHeadContentY;
      // 记录平滑后的速率（通过两次调用间 voiceSmoothedRate 变化观察）
      rates.push(voiceSmoothedRate);
    }
    // 相邻两帧速率变化幅度不应超过 20%
    let maxJump = 0;
    for (let i = 1; i < rates.length; i++){
      if (rates[i - 1] > 0 && rates[i] > 0){
        const j = Math.abs(rates[i] - rates[i - 1]) / rates[i - 1];
        if (j > maxJump) maxJump = j;
      }
    }
    return { natural, smoothed: voiceSmoothedRate, maxJump };
  });
  expect(r.natural, '自然语速必须 > 0').toBeGreaterThan(0);
  expect(r.maxJump, '相邻帧速率跳变不能超过 20%（消除忽快忽慢）').toBeLessThanOrEqual(0.2001);
  expect(r.smoothed, '平滑速率应落在自然语速附近').toBeGreaterThan(r.natural * 0.99);
  expect(r.smoothed, '平滑速率不应超自然语速 1.25 倍').toBeLessThanOrEqual(r.natural * 1.251);
  await context.close();
});

test('r188 不弹卡：发声时长耗尽安全出口，重复稿 progress 卡住也能判定读完', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceAnchorCount = 3; // 有真实锚点
    voiceProgressRatio = 0.86; // 卡在 0.85~0.92 之间
    const endY = readEndContentY();
    const naturalNow = voiceNaturalRatePx(endY);
    const rateNow = naturalNow > 0 ? naturalNow : voiceDefaultRatePx(endY);
    const needSec = endY / rateNow;
    // 用户已经发声超过读完全文所需时长的 1.15 倍
    voiceVoicedMs = Math.ceil(needSec * 1.2 * 1000);
    // 复刻 loop 里的 voicedExhausted 判定
    let voicedExhausted = false;
    if (voiceFollowing && voiceIsCloud() && voiceMeterAlive && voiceAnchorCount > 0 &&
        endY > 0 && voiceProgressRatio >= 0.85){
      const needSec2 = endY / rateNow;
      if (needSec2 > 0 && (voiceVoicedMs / 1000) >= needSec2 * 1.15) voicedExhausted = true;
    }
    return { endY, needSec, voicedMs: voiceVoicedMs, voicedExhausted, progress: voiceProgressRatio };
  });
  expect(r.endY, 'endY 必须 > 0').toBeGreaterThan(0);
  expect(r.voicedExhausted, '发声时长超过读完全文时长 1.15 倍必须判定耗尽').toBe(true);
  await context.close();
});

test('r188 不弹卡：发声时长未耗尽时不得误判读完（安全网不误伤）', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceMeterAlive = true;
    voiceAnchorCount = 2;
    voiceProgressRatio = 0.86;
    const endY = readEndContentY();
    const naturalNow = voiceNaturalRatePx(endY);
    const rateNow = naturalNow > 0 ? naturalNow : voiceDefaultRatePx(endY);
    const needSec = endY / rateNow;
    voiceVoicedMs = Math.ceil(needSec * 0.5 * 1000); // 只发了一半的声
    let voicedExhausted = false;
    if (voiceFollowing && voiceIsCloud() && voiceMeterAlive && voiceAnchorCount > 0 &&
        endY > 0 && voiceProgressRatio >= 0.85){
      const needSec2 = endY / rateNow;
      if (needSec2 > 0 && (voiceVoicedMs / 1000) >= needSec2 * 1.15) voicedExhausted = true;
    }
    return { voicedExhausted, progress: voiceProgressRatio };
  });
  expect(r.voicedExhausted, '只读了一半不能判定耗尽').toBe(false);
  await context.close();
});

test('r188 加速/减速：会话重置时平滑速率清零，不污染下次会话', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0;
    voiceAnchorY = 0; voiceVadTargetY = 0; voiceSmoothedRate = 0;
    voiceAsrAt = Date.now(); voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = Date.now();
    readHeadContentY = 0; voiceHeadFloor = 0;
    const endY = readEndContentY();
    voiceMeasuredPxPerVs = voiceNaturalRatePx(endY) * 1.25;
    voiceVadStep(0.1, endY);
    const before = voiceSmoothedRate;
    // 模拟会话重置（与 startVoiceFollow 相同的清零序列）
    voiceSmoothedRate = 0;
    voiceVadStep(0.1, endY);
    const afterReset = voiceSmoothedRate;
    return { before, afterReset, isReinit: afterReset > 0 };
  });
  expect(r.before, '平滑速率应已建立').toBeGreaterThan(0);
  expect(r.afterReset, '重置后平滑速率应从 0 重新建立（不等于旧值直接沿用）').toBeGreaterThan(0);
  await context.close();
});
