import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r196：长时间朗读光标越跑越快的根因回归 =================
   视频：845a73ad990f8fb03931915272250f97.mp4（85.7s）。35~40s 跟随正常，
   60s 后光标明显快于朗读。真实函数回放（直接调用 voiceOnResult + voiceVadStep）
   定位到两个夹限共同造成：
     ① voiceMeasuredPxPerVs 下夹限 natural*0.5 把慢稿实测语速抬到 ≥2.25 字/秒，
        锚点发声时刻按 dPx/rateRef 推进不足 → voicedSec 信用每片残留、持续累积
        （85 秒回放累积 12.7 秒），外推目标越跑越前；
     ② VOICE_RATE_ADJ_MIN = 0.6×natural（2.7 字/秒）仍高于用户 1.5~2 字/秒，
        光标被硬钉在更快速度。
   修法：两处夹限同时降到 0.2×natural，让实测语速如实反映慢速并让锚点时间轴
   自校正。本 E2E 用真实函数跑 85 秒，断言 35/60/80 秒偏差始终收敛、信用不再累积。
*/

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function boot(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  await context.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } };
  });
  const page = await context.newPage();
  await page.goto(PAGE_URL);
  await page.waitForTimeout(300);
  return { context, page };
}

async function replay(page, userCps, totalMs) {
  return page.evaluate(({ userCps, totalMs }) => {
    // 1600 个互不相同的汉字：保证 voiceLocateInScript 的 16 字尾锚唯一
    let script = '';
    for (let i = 0; i < 1600; i++) script += String.fromCodePoint(0x4E00 + i);
    curLang = 'zh';
    state.scripts = [{ id: 'r196e2e', title: '长稿', content: script, updatedAt: Date.now() }];
    state.activeScriptId = 'r196e2e';
    loadActiveIntoEditor(); buildReadTokens();

    let mockNow = 1000000; const realNow = Date.now; Date.now = () => mockNow;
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
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0;
    state.speedPx = natural;

    const FRAME = 16.7, METER_TICK = 120, ASR_GAP = 4000, ASR_LAG = 2000;
    let meterAcc = 0, nextAsr = ASR_GAP, asrChars = 0;
    const samples = []; const t0 = mockNow;
    while (mockNow - t0 < totalMs) {
      const step = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      meterAcc += FRAME;
      if (meterAcc >= METER_TICK) {
        meterAcc -= METER_TICK;
        voiceAudioLoudAt = mockNow;
        voiceVoicedMs += METER_TICK;
      }
      const elapsed = mockNow - t0;
      if (elapsed >= nextAsr) {
        const readChars = Math.floor(userCps * ((nextAsr - ASR_LAG) / 1000));
        if (readChars > asrChars) {
          asrChars = readChars;
          const snapshot = script.slice(0, asrChars);
          voiceOnResult({ transcript: snapshot.slice(-24), snapshot: snapshot, atVoicedMs: nextAsr - ASR_LAG });
        }
        nextAsr += ASR_GAP;
      }
      mockNow += FRAME;
      if (samples.length === 0 || mockNow - t0 >= samples[samples.length - 1].tMs + 5000) {
        const trueChars = userCps * ((mockNow - t0) / 1000);
        samples.push({
          tMs: mockNow - t0,
          t: Math.round((mockNow - t0) / 1000),
          trueChars: +trueChars.toFixed(1),
          headChars: +(readHeadContentY / perCharPx).toFixed(1),
          leadChars: +((readHeadContentY / perCharPx) - trueChars).toFixed(1),
          rateX: +((voiceSmoothedRate || 0) / natural).toFixed(2),
          voicedSec: +((voiceVoicedMs - voiceAnchorVoicedMs) / 1000).toFixed(2)
        });
      }
    }
    Date.now = realNow;
    return { isCloud: voiceIsCloud(), natural, perCharPx, samples };
  }, { userCps, totalMs });
}

for (const cps of [2.0, 1.5]) {
  test(`r196 ${cps} 字/秒慢稿朗读 85 秒：光标不再越跑越快`, async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const r = await replay(page, cps, 85000);
      expect(r.isCloud, '夹具必须真的走云端路径').toBe(true);
      // 帧步进 16.7ms 会让采样秒点漂移 1 秒，取最接近的采样点
      const at = (t) => r.samples.reduce((best, s) => Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best, r.samples[0]);
      const s35 = at(35), s60 = at(60), s80 = at(80);
      expect(r.samples.length, '采样点齐全').toBeGreaterThan(10);
      for (const [want, s] of [[35, s35], [60, s60], [80, s80]]) {
        expect(Math.abs(s.t - want), `${want}s 附近有采样`).toBeLessThanOrEqual(1);
      }

      // 35/60/80 秒偏差都必须收敛（修复前 2 字/秒为 +17.2/+25.1/+30.8 字）
      for (const s of [s35, s60, s80]) {
        expect(Math.abs(s.leadChars), `${s.t}s 偏差必须 ≤2 字`).toBeLessThanOrEqual(2);
        expect(s.voicedSec, `${s.t}s 外推信用不得累积到 8 秒以上`).toBeLessThan(8);
      }
      // 修复后偏差不应随时间单调扩大
      expect(Math.abs(s80.leadChars), '80 秒偏差不得大于 35 秒').toBeLessThanOrEqual(Math.abs(s35.leadChars) + 0.5);
      // 平滑语速必须贴合用户真实语速（natural 基准 4.5 字/秒）
      const expected = cps / 4.5;
      expect(Math.abs(s80.rateX - expected), '稳态语速必须等于真实语速').toBeLessThan(0.08);
    } finally {
      await context.close();
    }
  });
}
