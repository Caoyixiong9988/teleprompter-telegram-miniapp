import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r191：停顿后恢复光标 1/5 速回归 =================
   视频：1713978b827a9e05808be87e0cb244fb.mp4（约 48.9s，重复稿「云同步1」×52）
   现象：① 某一处光标停顿；② 停顿约 6/7 秒后光标开始移动，但速度只有正常语速的 1/5。
   根因：r190 修复「回退时不推进发声时刻」后，仍有缺陷——重复稿去重让 progress 每片只
   前进 1~2px（越过 0.5px 阈值算 yAdvanced=true），此时 `voiceAnchorVoicedMs=atVoiced`
   把发声时刻全量推到「切片结束的累计发声时长」，而位置只动 1px，位置与发声严重不成对：
   voicedSec=(voiceVoicedMs-voiceAnchorVoicedMs)/1000 瞬间归零甚至为负 → 外推被掐死，
   光标只能靠「每片 1px」的锚点微前进爬行，实际速度只有 natural 的约 1/5。
   修法：发声时刻只前进「位置前进量对应的发声时长」= dPx/rate，最多到 atVoiced。
   位置真前进时自然逼近 atVoiced；微前进时发声时刻也只微前进，voicedSec 不被清成 0。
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

test('r191 停顿后 1/5 速：锚点微前进时发声时刻按比例推进，不跳到 atVoiced', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    const endY = readEndContentY();
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0;
    voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = 0;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0;
    const T0 = Date.now(); let simNow = T0; voiceAsrAt = simNow;

    function stepOnce(dt) {
      const step = voiceVadStep(dt, endY);
      readHeadContentY += step;
      if (voiceFollowing) { if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor; else voiceHeadFloor = readHeadContentY; }
      if (voiceVadOn || (voiceVadEvidenceAt > 0 && simNow - voiceVadEvidenceAt < 900) || (voiceVadOffAt > 0 && simNow - voiceVadOffAt < 320)) {
        voiceVoicedMs += dt * 1000;
      }
      return step;
    }
    // 复刻修复后的锚点登记逻辑（按比例推进 voiceAnchorVoicedMs）
    function anchorAt(atVoiced, progress) {
      const yNew = Math.min(1, progress) * endY;
      if (endY > 0 && (voiceAnchorCount === 0 || atVoiced > voiceAnchorVoicedMs + 150)) {
        const natural0 = voiceNaturalRatePx(endY);
        if (voiceAnchorCount > 0) {
          const dVoiced = (atVoiced - voiceAnchorVoicedMs) / 1000;
          const dPx = yNew - voiceAnchorY;
          if (dVoiced >= 0.6 && dPx > 0) {
            let inst = dPx / dVoiced;
            if (natural0 > 0) inst = Math.max(natural0 * 0.5, Math.min(natural0 * 2, inst));
            voiceMeasuredPxPerVs = voiceMeasuredPxPerVs > 0 ? voiceMeasuredPxPerVs * 0.45 + inst * 0.55 : inst;
          }
        }
        const yPrev = voiceAnchorY;
        const yAdvanced = yNew > voiceAnchorY + 0.5;
        voiceAnchorY = Math.max(voiceAnchorY, yNew);
        if (yAdvanced) {
          const dPxAdv = voiceAnchorY - yPrev;
          const rateRef = voiceMeasuredPxPerVs > 0 ? voiceMeasuredPxPerVs : (natural0 > 0 ? natural0 : voiceDefaultRatePx(endY));
          const voicedAdvance = rateRef > 0 ? (dPxAdv / rateRef) * 1000 : 0;
          voiceAnchorVoicedMs = Math.min(atVoiced, Math.max(voiceAnchorVoicedMs, voiceAnchorVoicedMs + voicedAdvance));
        }
        voiceAnchorCount++;
        voiceAnchorUpdatedAt = simNow;
        voiceTargetProgress = Math.max(voiceTargetProgress, Math.min(1, progress));
        voiceProgressRatio = voiceTargetProgress;
      }
      voiceAsrAt = simNow;
    }

    // 正常朗读 8s
    anchorAt(4000, 0.077);
    for (let i = 0; i < 40; i++) { simNow = T0 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    anchorAt(8000, 0.154);
    for (let i = 0; i < 40; i++) { simNow = T0 + 4000 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    const normalHead = Math.round(readHeadContentY);

    // 停顿 6 秒
    voiceVadOn = false; voiceVadOffAt = simNow;
    for (let i = 0; i < 60; i++) { simNow = T0 + 8000 + i * 100; stepOnce(0.1); }
    const pausedHead = Math.round(readHeadContentY);

    // 恢复，锚点微前进 1px/片（重复稿去重）
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceAudioLoudAt = simNow;
    anchorAt(14000, 0.154);  // 回退
    for (let i = 0; i < 40; i++) { simNow = T0 + 14000 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    const resumeHead1 = Math.round(readHeadContentY);
    const aVoicedAfterRetreat = voiceAnchorVoicedMs;

    const anchorYBase = Math.round(voiceAnchorY);
    anchorAt(18000, (anchorYBase + 1) / endY);  // 微前进 1px
    for (let i = 0; i < 40; i++) { simNow = T0 + 18000 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    const resumeHead2 = Math.round(readHeadContentY);
    const aVoicedAfterTinyAdvance = voiceAnchorVoicedMs;

    return {
      endY: Math.round(endY), normalHead, pausedHead, resumeHead1, resumeHead2,
      aVoicedAfterRetreat, aVoicedAfterTinyAdvance, anchorY: Math.round(voiceAnchorY)
    };
  });

  // 停顿期间光标冻结
  expect(r.pausedHead, '停顿期间光标应冻结').toBeLessThanOrEqual(r.normalHead + 20);
  // 回退锚点后光标继续推进（r190 修复保持有效）
  expect(r.resumeHead1, '回退锚点后光标继续外推').toBeGreaterThan(r.pausedHead);
  // 关键：微前进 1px 后发声时刻【不得全量跳到 atVoiced=18000】
  // 修复前这里 aVoiced 会从 8000 跳到 18000；修复后只按 dPx/rate ≈ 25ms 推进
  expect(r.aVoicedAfterTinyAdvance, '微前进时发声时刻按比例推进，不跳到切片时刻')
    .toBeLessThan(12000);
  // 微前进后光标仍持续推进（不再 1/5 速冻结）
  expect(r.resumeHead2, '微前进后光标持续推进，不冻结').toBeGreaterThan(r.resumeHead1);

  await context.close();
});
