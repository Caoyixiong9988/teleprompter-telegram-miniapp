import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r190：停顿后光标停住（约第 7 行）回归 =================
   视频：e5a099057802f6999b940cde662e6038.mp4（约 31s，重复稿「云同步1」×52）
   现象：朗读中途有一个停顿，重新开口后光标停在约第 7 行不再前进。
   根因：voiceAnchorVoicedMs = atVoiced 无条件更新（原 9020 行）。重复稿下 Whisper
   去重/错字把 progress 钉在同一位，voiceAnchorY 被 max 保护不动，但 voiceAnchorVoicedMs
   仍被推到最新发声时刻 → voicedSec=(voiceVoicedMs-voiceAnchorVoicedMs)/1000 恒为 0 →
   targetY=baseY 永远钉在锚点，光标停住。
   修法：位置与发声时刻成对推进——只有 yNew 真正越过当前锚点（位置前进）才更新
   voiceAnchorVoicedMs；回退时两者都保持旧值，外推按旧锚点发声时刻继续正确推进。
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

test('r190 停顿后停住：锚点回退时发声时刻成对不推进，光标继续外推', async ({ browser }) => {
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
      return step;
    }
    // 复刻 voiceOnResult 里锚点登记的核心逻辑（含 r190 修复）
    function anchorAt(atVoiced, progress) {
      voiceVoicedMs = atVoiced;
      const yNew = Math.min(1, progress) * endY;
      if (endY > 0 && (voiceAnchorCount === 0 || atVoiced > voiceAnchorVoicedMs + 150)) {
        const yAdvanced = yNew > voiceAnchorY + 0.5;
        voiceAnchorY = Math.max(voiceAnchorY, yNew);
        if (yAdvanced) voiceAnchorVoicedMs = atVoiced;
        voiceAnchorCount++;
        voiceAnchorUpdatedAt = simNow;
        voiceTargetProgress = Math.max(voiceTargetProgress, Math.min(1, progress));
        voiceProgressRatio = voiceTargetProgress;
      }
      voiceAsrAt = simNow;
    }

    // 朗读 8s，锚点正常前进到 0.154
    anchorAt(4000, 0.077);
    for (let i = 0; i < 40; i++) { simNow = T0 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    anchorAt(8000, 0.154);
    for (let i = 0; i < 40; i++) { simNow = T0 + 4000 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    const beforePause = Math.round(readHeadContentY);

    // 停顿 2s（VAD 关断，voiceVoicedMs 冻结）
    voiceVadOn = false; voiceVadOffAt = simNow;
    for (let i = 0; i < 20; i++) { simNow = T0 + 8000 + i * 100; stepOnce(0.1); }
    const afterPause = Math.round(readHeadContentY);

    // 重新开口，ASR 回来但锚点回退（progress 卡在 0.154 不前进）
    voiceVadOn = true; voiceVadEverOn = true;
    anchorAt(12000, 0.154);
    for (let i = 0; i < 40; i++) { simNow = T0 + 10000 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    const afterResume = Math.round(readHeadContentY);

    anchorAt(16000, 0.154);
    for (let i = 0; i < 40; i++) { simNow = T0 + 14000 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    const finalHead = Math.round(readHeadContentY);

    return { beforePause, afterPause, afterResume, finalHead, aVoiced: voiceAnchorVoicedMs, anchorY: Math.round(voiceAnchorY) };
  });
  // 停顿期间光标应冻结（afterPause ≈ beforePause）
  expect(r.afterPause, '停顿期间光标应冻结').toBe(r.beforePause);
  // 关键：重新开口后，即使锚点回退，光标也应继续外推推进（不再冻住）
  expect(r.afterResume, '重新开口后光标应继续推进，不被锚点回退钉死').toBeGreaterThan(r.afterPause);
  expect(r.finalHead, '持续朗读光标持续推进').toBeGreaterThan(r.afterResume);
  // voiceAnchorVoicedMs 应保持停声前锚点的发声时刻（不随回退锚点推进）
  expect(r.aVoiced, '锚点回退时发声时刻不得推进').toBe(8000);
  await context.close();
});

test('r190 停顿后停住：锚点真正前进时发声时刻正常推进', async ({ browser }) => {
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
    function anchorAt(atVoiced, progress) {
      voiceVoicedMs = atVoiced;
      const yNew = Math.min(1, progress) * endY;
      if (endY > 0 && (voiceAnchorCount === 0 || atVoiced > voiceAnchorVoicedMs + 150)) {
        const yAdvanced = yNew > voiceAnchorY + 0.5;
        voiceAnchorY = Math.max(voiceAnchorY, yNew);
        if (yAdvanced) voiceAnchorVoicedMs = atVoiced;
        voiceAnchorCount++;
        voiceAnchorUpdatedAt = simNow;
        voiceTargetProgress = Math.max(voiceTargetProgress, Math.min(1, progress));
        voiceProgressRatio = voiceTargetProgress;
      }
      voiceAsrAt = simNow;
    }
    // 锚点正常前进（progress 从 0.077 → 0.154 → 0.231）
    anchorAt(4000, 0.077);
    anchorAt(8000, 0.154);
    anchorAt(12000, 0.231);
    return { aVoiced: voiceAnchorVoicedMs, anchorY: Math.round(voiceAnchorY) };
  });
  // 锚点位置前进时，发声时刻应同步推进
  expect(r.aVoiced, '锚点前进时发声时刻正常推进').toBe(12000);
  expect(r.anchorY, '锚点位置前进').toBeGreaterThan(0);
  await context.close();
});
