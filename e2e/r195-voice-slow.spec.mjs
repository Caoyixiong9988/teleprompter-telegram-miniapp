import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r195：慢速朗读时「光标快于语速」35 秒后明显 =================
   视频：9b262ca4e89b3135fb6a44a5055051fa.mp4（86.6s，13967 字佛经长稿）。
   现象：r194 把速度上限夹到 1.25×natural 后，用户仍反馈光标快于语速，35 秒后明显。
   根因：VOICE_RATE_ADJ_MIN = 1.0 把 rate 硬钉在 ≥natural=4.5 字/秒（270 字/分），
   而主界面速度条 1×=185 字/分，用户读佛经实测约 3 字/秒（180 字/分）。
   于是光标系统性快 46%，偏差随朗读时长累积——35 秒后肉眼可见 2~3 行。
   r194 只修了上限没动下限，故问题依旧。
   修法：下限 1.0 → 0.6（162 字/分），让实测语速 EMA 收敛到真实语速；
   上限仍 1.25×natural，快速朗读不回归。
   本 E2E 用真实 voiceVadStep + mock 时钟 60fps 回放 60 秒，覆盖用户反馈的 35 秒后区间。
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
    state.scripts = [{ id: 'r195', title: '佛经', content: s, updatedAt: Date.now() }];
    state.activeScriptId = 'r195';
    loadActiveIntoEditor(); buildReadTokens();
  }, SCRIPT);
  return { context, page };
}

async function replay(page, userCps, totalSec) {
  return page.evaluate(({ userCps, totalSec }) => {
    let mockNow = 1000000; const realNow = Date.now; Date.now = () => mockNow;
    const advance = (ms) => { mockNow += ms; };
    const endY = readEndContentY();
    const srcLen = voiceNorm(getActiveContent()).length;
    const natural = voiceNaturalRatePx(endY);
    const perCharPx = endY / srcLen;

    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = mockNow; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = mockNow;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0;
    state.speedPx = natural;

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

    const FRAME = 16.7, METER_TICK = 120, ASR_GAP = 4000;
    let meterAcc = 0, nextAsr = ASR_GAP;
    const t0 = mockNow, samples = [];
    while (mockNow - t0 < totalSec * 1000) {
      const s = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY += s;
      if (voiceFollowing) {
        if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor;
        else voiceHeadFloor = readHeadContentY;
      }
      meterAcc += FRAME;
      if (meterAcc >= METER_TICK) {
        meterAcc -= METER_TICK;
        voiceAudioLoudAt = mockNow;
        voiceVoicedMs += METER_TICK;
      }
      const elapsed = mockNow - t0;
      if (elapsed >= nextAsr) {
        const readCharsAtAnchor = Math.max(0, userCps * ((nextAsr - 2000) / 1000));
        anchorAt(nextAsr - 2000, readCharsAtAnchor / srcLen);
        nextAsr += ASR_GAP;
      }
      advance(FRAME);
      if (samples.length === 0 || elapsed >= samples[samples.length - 1].tMs + 5000) {
        const trueChars = userCps * (elapsed / 1000);
        samples.push({
          tMs: elapsed, t: Math.round(elapsed / 1000),
          trueChars: +trueChars.toFixed(1),
          headChars: +(readHeadContentY / perCharPx).toFixed(1),
          leadChars: +((readHeadContentY / perCharPx) - trueChars).toFixed(1),
          rateX: +((voiceSmoothedRate || 0) / natural).toFixed(2)
        });
      }
    }
    Date.now = realNow;
    return { natural, perCharPx, samples };
  }, { userCps, totalSec });
}

test('r195 慢速朗读 3 字/秒：35 秒后光标不得系统性强于语速（偏差 ≤3 字）', async ({ browser }) => {
  const { context, page } = await boot(browser);
  const r = await replay(page, 3.0, 60);
  const after35 = r.samples.filter(s => s.t >= 35);
  expect(after35.length).toBeGreaterThan(3);
  for (const s of after35) {
    expect(Math.abs(s.leadChars), `t=${s.t}s 光标与朗读进度偏差 ${s.leadChars} 字`).toBeLessThanOrEqual(3);
  }
  const at35 = after35[0];
  expect(Math.abs(at35.leadChars), '35 秒点必须已被覆盖').toBeLessThanOrEqual(3);
  await context.close();
});

test('r195 快速朗读 5 字/秒：下调下限后仍跟得上，不引入变慢回归', async ({ browser }) => {
  const { context, page } = await boot(browser);
  const r = await replay(page, 5.0, 40);
  const later = r.samples.filter(s => s.t >= 20);
  for (const s of later) {
    expect(Math.abs(s.leadChars), `t=${s.t}s 快速朗读偏差 ${s.leadChars} 字`).toBeLessThanOrEqual(3);
  }
  await context.close();
});
