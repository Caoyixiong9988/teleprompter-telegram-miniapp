import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r194：光标快于语速 + 停读后继续移动 1~2 秒 =================
   视频：9b262ca4e89b3135fb6a44a5055051fa.mp4（86.6s，佛经长稿 avc1）。
   现象：① 有时光标明显快于朗读；② 朗读人停后光标仍继续快速移动约 1~2 秒。

   根因一（超速）：voiceVadStep 发声分支 `rate * mul` 相乘——rate 已被实测语速
   voiceMeasuredPxPerVs 顶到 natural×VOICE_RATE_ADJ_MAX(1.25)，ASR 突发积压文字时
   anchorAhead 使 mul = VOICE_ANCHOR_CATCHUP(1.5)，叠加成 1.875×natural；
   静音补钉分支也按 rate×VOICE_VAD_CATCHUP(1.15) 裸追。实测倍率与追赶倍率来自同一段
   发声，本该共用同一上限，不能相乘。

   根因二（停后继续走）：写高只增栅栏 voiceVadTargetY 的判据是 `speaking`，而 speaking
   包含 voiceVadOffAt < VOICE_VAD_HOLD_MS(320) 的 hold 尾音窗口。用户停读后 320ms 内
   仍判 speaking=true，inHold 还在给 voiceVoicedMs 充电 → voicedSec 继续增长 → 外推的
   targetY 被写进只增栅栏；叠加迟到 ASR 的 evidence 窗口，实测停读后 head 多走 1~2 秒。

   修法：① dt 夹到 0.1s，两处步长统一夹到 natural×VOICE_RATE_ADJ_MAX×dt；
   ② 写高栅栏改认「真实电平发声」voiceVadOn，或 VAD 从未响过的降级路径靠 ASR evidence
   兜底；一旦 sinceLoud > VOICE_AUDIO_QUIET_MS 立刻冻结目标，hold 只作用于发声时长累计。

   本 E2E 直接调用 index.html 里的真实 voiceVadStep，60fps 步进 + 120ms 电平累计，
   mock Date.now() 保证时间判据推进，覆盖：超速夹回、停读冻结、恢复朗读继续跟随。
*/

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨于是文殊师利菩萨在大众中即从座起偏袒右肩右膝着地合掌恭敬而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见';

async function boot(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }) }
    });
  });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(300);
  await page.evaluate((s) => {
    curLang = 'zh';
    state.scripts = [{ id: 'r194', title: '佛经', content: s, updatedAt: Date.now() }];
    state.activeScriptId = 'r194';
    loadActiveIntoEditor(); buildReadTokens();
  }, SCRIPT);
  return { context, page };
}

/* 在页面内搭一套 60fps + 120ms 电平累计的确定性回放，返回驱动函数。
   JS 闭包只在 evaluate 内存在，返回值用数组描述场景，避免跨 evaluate 传函数。 */
async function replay(page, scenario) {
  return page.evaluate((scenario) => {
    let mockNow = 1000000;
    const realNow = Date.now;
    Date.now = () => mockNow;
    const advance = (ms) => { mockNow += ms; };
    const endY = readEndContentY();
    const srcLen = voiceNorm(getActiveContent()).length;
    const natural = voiceNaturalRatePx(endY);
    const perCharPx = endY / srcLen;

    function reset() {
      voiceFollowing = true; setVoiceFollowingView(true);
      voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
      voiceVadOn = true; voiceVadEverOn = true;
      voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
      voiceAudioLoudAt = mockNow; voiceVadEvidenceAt = 0; voiceVadOffAt = 0;
      voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
      voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0;
      readHeadContentY = 0; voiceHeadFloor = 0;
      voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0;
      voiceAsrAt = mockNow; state.speedPx = natural;
    }
    function anchorAt(atVoiced, progress) {
      const yNew = Math.min(1, progress) * endY;
      if (endY > 0 && (voiceAnchorCount === 0 || atVoiced > voiceAnchorVoicedMs + 150)) {
        const natural0 = voiceNaturalRatePx(endY);
        if (voiceAnchorCount > 0) {
          const dVoiced = (atVoiced - voiceAnchorVoicedMs) / 1000, dPx = yNew - voiceAnchorY;
          if (dVoiced >= 0.6 && dPx > 0) {
            let inst = dPx / dVoiced;
            if (natural0 > 0) inst = Math.max(natural0 * 0.5, Math.min(natural0 * 2, inst));
            voiceMeasuredPxPerVs = voiceMeasuredPxPerVs > 0 ? voiceMeasuredPxPerVs * 0.45 + inst * 0.55 : inst;
          }
        } else {
          const dVoiced = atVoiced / 1000;
          if (dVoiced >= 0.6 && yNew > 0) {
            let inst = yNew / dVoiced; const prior = natural0 > 0 ? natural0 : voiceDefaultRatePx(endY);
            inst = Math.max(prior * 0.5, Math.min(prior * 2, inst));
            voiceMeasuredPxPerVs = inst * 0.5 + prior * 0.5;
          }
        }
        const yPrev = voiceAnchorY; const yAdvanced = yNew > voiceAnchorY + 0.5;
        voiceAnchorY = Math.max(voiceAnchorY, yNew);
        if (yAdvanced) {
          const dPxAdv = voiceAnchorY - yPrev;
          const rateRef = voiceMeasuredPxPerVs > 0 ? voiceMeasuredPxPerVs : (natural0 > 0 ? natural0 : voiceDefaultRatePx(endY));
          const voicedAdvance = rateRef > 0 ? (dPxAdv / rateRef) * 1000 : 0;
          voiceAnchorVoicedMs = Math.min(atVoiced, Math.max(voiceAnchorVoicedMs, voiceAnchorVoicedMs + voicedAdvance));
        }
        voiceAnchorCount++; voiceAnchorUpdatedAt = mockNow;
        voiceTargetProgress = Math.max(voiceTargetProgress, Math.min(1, progress));
        voiceProgressRatio = voiceTargetProgress;
      }
      voiceAsrAt = mockNow;
    }
    const FRAME = 16.7, METER_TICK = 120;
    let meterAcc = 0;
    function frame(vadOn) {
      const s = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY += s;
      if (voiceFollowing) {
        if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor;
        else voiceHeadFloor = readHeadContentY;
      }
      meterAcc += FRAME;
      if (meterAcc >= METER_TICK) {
        meterAcc -= METER_TICK;
        if (vadOn) voiceAudioLoudAt = mockNow;
        const evidence = voiceVadEvidenceAt > 0 && (mockNow - voiceVadEvidenceAt) < 900;
        const inHold = voiceVadOffAt > 0 && (mockNow - voiceVadOffAt) < 320;
        if (vadOn || evidence || inHold) voiceVoicedMs += METER_TICK;
      }
      advance(FRAME);
      return s / (FRAME / 1000);
    }
    function frames(n, vadOn) { let maxV = 0; for (let i = 0; i < n; i++) maxV = Math.max(maxV, frame(vadOn)); return maxV; }
    function spokenChars(cps, sec) { return cps * sec; }

    const out = { natural, perCharPx };
    const cps = 4.5;

    if (scenario === 'speed') {
      reset();
      anchorAt(1200, spokenChars(cps, 1.2) / srcLen);
      frames(Math.round(1200 / FRAME), true);
      for (let k = 1; k <= 3; k++) {
        frames(Math.round(4000 / FRAME), true);
        anchorAt(1200 + k * 4000, spokenChars(cps, 1.2 + k * 4) / srcLen);
      }
      // ASR 突发一大段积压文字：anchorAhead 触发 mul=1.5，与 rate 相乘在旧版会到 1.875×natural
      anchorAt(1200 + 4 * 4000, (spokenChars(cps, 1.2 + 4 * 4) + 72) / srcLen);
      out.maxVelBurst = frames(Math.round(2000 / FRAME), true);
      out.vadTargetY = voiceVadTargetY;
      out.head = readHeadContentY;
    } else if (scenario === 'stop') {
      reset();
      anchorAt(1200, spokenChars(cps, 1.2) / srcLen);
      frames(Math.round(1200 / FRAME), true);
      for (let k = 1; k <= 3; k++) {
        frames(Math.round(4000 / FRAME), true);
        anchorAt(1200 + k * 4000, spokenChars(cps, 1.2 + k * 4) / srcLen);
      }
      out.headBeforeStop = readHeadContentY;
      out.vadTargetBeforeStop = voiceVadTargetY;
      // 停读：hold 尾音窗口内 voiceVadOffAt 生效，voiceVoicedMs 仍会被 inHold 充电
      voiceVadOn = false; voiceVadOffAt = mockNow;
      frames(Math.round(2000 / FRAME), false);
      out.headAfterStop = readHeadContentY;
      out.vadTargetAfterStop = voiceVadTargetY;
      // 恢复朗读：不得因为停读冻结而永久停住（r193 不回归）
      voiceVadOn = true; voiceVadOffAt = 0; voiceAudioLoudAt = mockNow;
      for (let k = 4; k <= 6; k++) {
        frames(Math.round(4000 / FRAME), true);
        anchorAt(1200 + k * 4000, spokenChars(cps, 1.2 + k * 4) / srcLen);
      }
      out.headAfterResume = readHeadContentY;
    }

    Date.now = realNow;
    return out;
  }, scenario);
}

test('r194 光标速度硬上限：ASR 突发大锚点也不得超过自然语速 1.25 倍', async ({ browser }) => {
  const { context, page } = await boot(browser);
  const r = await replay(page, 'speed');
  expect(r.natural, '自然语速基准应为正').toBeGreaterThan(0);
  expect(r.maxVelBurst / r.natural, `实测 ${r.maxVelBurst.toFixed(1)}px/s vs natural ${r.natural.toFixed(1)}px/s`).toBeLessThanOrEqual(1.25 + 0.02);
  expect(r.head, '光标确已前进，速度断言不能是静止假阳性').toBeGreaterThan(r.natural);
  await context.close();
});

test('r194 停读后冻结只增栅栏，恢复朗读继续跟随', async ({ browser }) => {
  const { context, page } = await boot(browser);
  const r = await replay(page, 'stop');
  const movedChars = (r.headAfterStop - r.headBeforeStop) / r.perCharPx;
  expect(movedChars, `停读 2 秒光标仍走了 ${movedChars.toFixed(2)} 字`).toBeLessThanOrEqual(1.0);
  expect(r.vadTargetAfterStop, '只增栅栏不得被 hold 尾音写高').toBeLessThanOrEqual(r.vadTargetBeforeStop + 0.5);
  expect(r.headAfterResume - r.headAfterStop, '恢复朗读后必须继续跟随').toBeGreaterThan(r.perCharPx * 5);
  await context.close();
});
