// r208 E2E：真机 0cbe4291 视频四现象（题尾停留 4s / 加速后一直接前速 / 60s 后跳到段末才停 / 60s 后多次过快）
//   ① 静音分片（采集期累计发声 <150ms）Whisper 幻觉「字幕志愿者 / 尔时世尊…」不得写锚点/进度/唤醒播放
//   ② 暂停态收尾钉位只允许 ≤2.5 字（旧版无条件钉到 anchorY → 84.0→85.0s 单帧 +7 字）
//   ③ 步长天花板跟实测语速：慢读者（2.8 字/秒）追赶上限 = max(rate, natural×0.6)×1.25，不再恒为 natural×1.25
//   ④ 语速长基线（首锚点至今 位置差/发声差）对 measured/window/smoothed/rate 硬上夹 1.15×
//   ⑤ 首锚点 fullAdvance 直接对齐 atVoiced（慢读者不再留残差先冲后等）
//   ⑥ 首锚点前外推上限 3.5s（配合首片后 2s 补切，题尾静止从 4.5s 收到 ~1.5s）
// 用例驱动 index.html 真实 voiceOnResult / voiceVadStep / voiceMeterTick / voiceRateApplyLongCap。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R201_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说时文殊师利菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道';

test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
});

async function boot(page){
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.evaluate((SCRIPT) => {
    curLang = 'zh';
    state.scripts = [{ id: 'd', title: 't', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'd';
    loadActiveIntoEditor(); buildReadTokens();
    window.__mockNow = 1000000;
    Date.now = () => window.__mockNow;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = false; voiceAudioMeterReady = false;
    voiceVadOn = false; voiceVadEverOn = false;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__mockNow;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRateWindow = [];
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceStartAt = window.__mockNow;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    playing = false;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

test('r208-1 静音片幻觉拒收：采集期发声 <150ms 的转写不写锚点/进度/证据，也不得唤醒播放或钉位', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, norm = window.__norm, now = window.__mockNow;
    const A = 40; // 已确认锚点 40 字
    voiceAnchorCount = 1;
    voiceAnchorY = perChar * A; voiceAnchorVoicedMs = 8000; voiceVoicedMs = 12000;
    voiceTargetProgress = A / norm.length; voiceProgressRatio = voiceTargetProgress;
    voiceMeterAlive = true; voiceVadEverOn = true;
    voiceAudioLoudAt = now - 5000; // 静音 5s（>2.6s 播放态已退出）
    voiceLastNorm = norm.slice(0, A);
    playing = false;
    readHeadContentY = perChar * 30;
    const hall = norm.slice(70, 86); // 可定位的幻觉串（真机 84s「尔时世尊告文殊师利菩萨言善哉善哉」）
    const cloud = voiceCloudText;
    // 静音片：sliceVoicedMs = 0
    voiceOnResult({ transcript: hall, snapshot: norm.slice(0, 86), atVoicedMs: 9000, atWallMs: now, sliceVoicedMs: 0 });
    const afterSilent = {
      a: +(voiceAnchorY / perChar).toFixed(2), prog: +(voiceTargetProgress * norm.length).toFixed(2),
      playing: !!playing, head: +(readHeadContentY / perChar).toFixed(2), cnt: voiceAnchorCount,
    };
    // 对照：同一片若采集期确有发声（800ms）→ 正常锚定
    voiceOnResult({ transcript: hall, snapshot: norm.slice(0, 86), atVoicedMs: 10000, atWallMs: now, sliceVoicedMs: 800 });
    const afterVoiced = { a: +(voiceAnchorY / perChar).toFixed(2), cnt: voiceAnchorCount, playing: !!playing };
    return { A: A, afterSilent, afterVoiced, hallLen: hall.length, cloudBefore: cloud };
  });
  expect(r.afterSilent.a, '静音幻觉片不得推进锚点').toBeCloseTo(40, 1);
  expect(r.afterSilent.prog, '静音幻觉片不得推进确认进度').toBeCloseTo(40, 1);
  expect(r.afterSilent.playing, '静音幻觉片不得把暂停态重新起播（题尾「快速移到段末才暂停」）').toBe(false);
  expect(r.afterSilent.head, '静音幻觉片不得触发钉位').toBeCloseTo(30, 1);
  expect(r.afterSilent.cnt, '静音幻觉片不得计入锚点数').toBe(1);
  expect(r.afterVoiced.a, '同一片含真实发声时应正常锚定').toBeGreaterThan(60);
  expect(r.afterVoiced.cnt).toBe(2);
});

test('r208-2 暂停态收尾钉位 ≤2.5 字：大锚点跳只留给恢复后追赶，小步仍钉到位', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, norm = window.__norm, now = window.__mockNow;
    const setup = (headChars, anchorChars) => {
      voiceAnchorCount = 1;
      voiceAnchorY = perChar * anchorChars; voiceAnchorVoicedMs = 8000; voiceVoicedMs = 11000;
      voiceTargetProgress = anchorChars / norm.length; voiceProgressRatio = voiceTargetProgress;
      voiceMeterAlive = true; voiceVadEverOn = true;
      voiceAudioLoudAt = now - 5000;
      voiceRateLongPx = 0; voiceRateWindow = [];
      playing = false; voiceFollowing = true;
      readHeadContentY = perChar * headChars; voiceHeadFloor = readHeadContentY;
    };
    // ① 小步：头 51.2 字，锚点前进到 52 字 → 差 0.8 ≤ 2.5 → 仍钉到位
    setup(51.2, 51);
    voiceOnResult({ transcript: norm.slice(40, 52), snapshot: norm.slice(0, 52), atVoicedMs: 9000, atWallMs: now, sliceVoicedMs: 3000 });
    const small = { a: +(voiceAnchorY / perChar).toFixed(1), head: +(readHeadContentY / perChar).toFixed(1) };
    // ② 大跳：头 30 字，锚点前进到 60 字 → 旧版单帧瞬移 30 字；新版不钉（差 30 > 2.5 字）
    setup(30, 40);
    voiceOnResult({ transcript: norm.slice(40, 60), snapshot: norm.slice(0, 60), atVoicedMs: 10000, atWallMs: now, sliceVoicedMs: 3000 });
    const big = { a: +(voiceAnchorY / perChar).toFixed(1), head: +(readHeadContentY / perChar).toFixed(1) };
    return { big, small, pinConst: VOICE_SILENT_PIN_MAX_CHARS };
  });
  expect(r.pinConst).toBe(2.5);
  expect(r.big.a).toBeGreaterThan(58);
  expect(r.big.head, `暂停态大锚点跳不得单帧瞬移（头应停在 30 字附近，实际 ${r.big.head}）`).toBeLessThanOrEqual(30.5);
  expect(r.small.head, '小步收尾（≤2.5 字）仍应钉到位').toBeGreaterThan(51.8);
});

test('r208-3 步长天花板跟实测语速：慢读者 2.8 字/秒追赶 ≤3.5 字/秒，快读者仍 ≤natural×1.25', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, endY = window.__endY, natural = window.__natural;
    const perSec = natural / perChar; // 自然语速 字/秒
    const run = (rateChars) => {
      const rate = rateChars * perChar;
      voiceFollowing = true; playing = true;
      voiceMeterAlive = true; voiceVadOn = true; voiceVadEverOn = true;
      voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = Date.now(); voiceAsrNewAt = Date.now();
      voiceAsrBlindNow = false; voiceQuietSinceAt = 0; voiceVadTargetY = 0;
      voiceSpeechLike = false; voiceSpeechLikeAt = 0;
      voiceMeasuredPxPerVs = rate; voiceSmoothedRate = rate;
      voiceRateWindow = [rate, rate, rate];
      voiceRateLongPx = 0;
      voiceAnchorCount = 3; voiceAnchorY = perChar * 160; voiceAnchorVoicedMs = 8000; voiceVoicedMs = 8000;
      voiceAnchorUpdatedAt = Date.now();
      readHeadContentY = perChar * 100; voiceHeadFloor = readHeadContentY;
      const dt = 0.1;
      let maxStep = 0;
      for (let i = 0; i < 10; i++){
        const step = voiceVadStep(dt, endY);
        maxStep = Math.max(maxStep, step / dt / perChar);
        readHeadContentY += step;
        voiceHeadFloor = readHeadContentY;
      }
      return { maxSpeed: +maxStep.toFixed(3), smoothed: +(voiceSmoothedRate / perChar).toFixed(2) };
    };
    const slow = run(2.8);
    const fast = run(perSec * 1.2);
    // 恢复默认
    playing = false; voiceFollowing = false; setVoiceFollowingView(false);
    return { perSec: +perSec.toFixed(2), slow: slow, fast: fast, followCap: VOICE_RATE_FOLLOW_CAP, adjMax: VOICE_RATE_ADJ_MAX };
  });
  const slowCeil = Math.max(2.8, r.perSec * 0.6) * r.followCap; // ≈3.5 字/秒
  const fastCeil = Math.min(r.perSec * r.adjMax, Math.max(r.perSec * 1.2, r.perSec * 0.6) * r.followCap);
  expect(r.slow.maxSpeed, `慢读者追赶峰值 ${r.slow.maxSpeed} 字/秒应 ≤ ${slowCeil.toFixed(2)}（旧版恒为 natural×1.25=${(r.perSec * r.adjMax).toFixed(2)}）`)
    .toBeLessThanOrEqual(slowCeil + 0.05);
  expect(r.slow.maxSpeed, '仍应高于实测语速（欠账要能收敛，不能压成匀速）').toBeGreaterThan(2.8 * 1.1);
  expect(r.fast.maxSpeed, `快读者峰值 ${r.fast.maxSpeed} 应 ≤ natural×1.25 且不超过跟随上限 ${fastCeil.toFixed(2)}`)
    .toBeLessThanOrEqual(Math.min(r.perSec * r.adjMax, fastCeil) + 0.05);
});

test('r208-4 语速长基线硬上夹：measured / 滑窗 / smoothed / voiceVadStep 的 rate 都 ≤ 长基线×1.15', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, endY = window.__endY, natural = window.__natural;
    const longChars = 3.0, capChars = longChars * VOICE_RATE_LONG_CAP;
    const hi = natural / perChar * 1.25; // 被连续偏高片顶到上限的语速（字/秒）
    voiceRateLongPx = longChars * perChar;
    voiceMeasuredPxPerVs = hi * perChar;
    voiceSmoothedRate = hi * perChar;
    voiceRateWindow = [hi * perChar, hi * perChar, hi * perChar];
    voiceRateApplyLongCap();
    const afterCap = {
      measured: +(voiceMeasuredPxPerVs / perChar).toFixed(2),
      smoothed: +(voiceSmoothedRate / perChar).toFixed(2),
      winMax: +(Math.max.apply(null, voiceRateWindow) / perChar).toFixed(2),
    };
    // voiceVadStep 里 rate 的硬上夹：把 measured/smoothed 又拨回上限，再跑一帧
    voiceMeasuredPxPerVs = hi * perChar;
    voiceSmoothedRate = hi * perChar;
    voiceRateWindow = [];
    voiceFollowing = true; playing = true;
    voiceMeterAlive = true; voiceVadOn = true; voiceVadEverOn = true;
    voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = Date.now(); voiceAsrNewAt = Date.now();
    voiceAsrBlindNow = false; voiceQuietSinceAt = 0; voiceVadTargetY = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0;
    voiceAnchorCount = 3; voiceAnchorY = perChar * 160; voiceAnchorVoicedMs = 8000; voiceVoicedMs = 8000;
    voiceAnchorUpdatedAt = Date.now();
    readHeadContentY = perChar * 100; voiceHeadFloor = readHeadContentY;
    let maxStep = 0;
    for (let i = 0; i < 5; i++){
      const step = voiceVadStep(0.1, endY);
      maxStep = Math.max(maxStep, step / 0.1 / perChar);
      readHeadContentY += step; voiceHeadFloor = readHeadContentY;
    }
    playing = false; voiceFollowing = false; setVoiceFollowingView(false);
    return {
      longChars: longChars, capChars: +capChars.toFixed(2), hi: +hi.toFixed(2),
      afterCap: afterCap, stepMax: +maxStep.toFixed(2),
      smoothedAfter: +(voiceSmoothedRate / perChar).toFixed(2),
    };
  });
  expect(r.afterCap.measured, `measured ${r.afterCap.measured} 应被夹到 ${r.capChars}`).toBeLessThanOrEqual(r.capChars + 0.05);
  expect(r.afterCap.winMax, '滑窗元素也应被夹（否则中位数立刻弹回）').toBeLessThanOrEqual(r.capChars + 0.05);
  expect(r.afterCap.smoothed).toBeLessThanOrEqual(r.capChars + 0.05);
  expect(r.afterCap.measured, '不应被压到低于长基线').toBeGreaterThanOrEqual(r.longChars * 0.95);
  expect(r.smoothedAfter, 'voiceVadStep 内 rate 也须被长基线夹住').toBeLessThanOrEqual(r.capChars + 0.05);
  expect(r.stepMax, `步长峰值 ${r.stepMax} 字/秒应 ≤ 夹后天花板（${(r.capChars * 1.25).toFixed(2)} 附近）`)
    .toBeLessThanOrEqual(r.capChars * 1.25 + 0.1);
});

test('r208-5 首锚点 fullAdvance 直接对齐 atVoiced（慢读者不再留发声残差先冲后等）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, norm = window.__norm, now = window.__mockNow;
    voiceMeterAlive = true; voiceVadEverOn = true; voiceAudioLoudAt = now;
    voiceVoicedMs = 4000; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceRateWindow = []; voiceRateLongPx = 0;
    voiceFollowing = true; playing = true;
    const text = norm.slice(0, 10);
    voiceOnResult({ transcript: text, snapshot: text, atVoicedMs: 4000, atWallMs: now, sliceVoicedMs: 4000 });
    return {
      cnt: voiceAnchorCount,
      anchorVoicedMs: Math.round(voiceAnchorVoicedMs),
      anchorVoicedPre: 0,
      firstY: +(voiceFirstAnchorY / perChar).toFixed(1),
      anchorY: +(voiceAnchorY / perChar).toFixed(1),
      firstVoiced: Math.round(voiceFirstAnchorVoicedMs),
      longPx: voiceRateLongPx,
    };
  });
  expect(r.cnt, '首锚点应生效').toBe(1);
  expect(r.anchorVoicedMs, `首锚点发声时刻应直接对齐 atVoiced=4000ms（旧版按 natural 比例推进只到 ~1100~1800ms）`).toBe(4000);
  expect(r.firstVoiced, '首锚点基准发声时刻同步记录').toBe(4000);
  expect(r.firstY).toBeGreaterThan(5);
  expect(r.longPx, '首锚点时尚无长基线').toBe(0);
});

test('r208-6 首锚点前外推上限 3.5s：开口 6 秒仍不越 16.75 字（旧版 3s 上限只有 13.5 字）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const FRAME = 16.7, TICK = 120, endY = window.__endY, perChar = window.__perChar;
    voiceFollowing = true; playing = false; setVoiceFollowingView(true);
    voiceMeterAlive = false; voiceAudioMeterReady = false;
    voiceVadOn = false; voiceVadEverOn = false;
    voiceAnchorCount = 0; voiceAnchorY = 0; voiceAnchorVoicedMs = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceRateWindow = []; voiceRateLongPx = 0;
    voiceLoudSince = 0; voiceStartAt = 1000000;
    readHeadContentY = 0; voiceHeadFloor = 0; voicePlanTargetY = null;
    window.__mockNow = 1000000;
    let acc = 0, t = 0, at3 = 0, at45 = 0, at6 = 0;
    while (t < 6000){
      window.__mockNow = 1000000 + t;
      acc += FRAME;
      if (acc >= TICK){
        acc -= TICK;
        const nowT = window.__mockNow;
        const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
        voiceMeterLastAt = nowT;
        const rms = (t / 1000) > 0.6 ? 0.02 : 0;
        voiceMeterTick(rms, nowT, dtMs);
        if (t > 700 && !playing) setPlaying(true);
      }
      const step = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      t += FRAME;
      if (t >= 3000 && !at3) at3 = readHeadContentY / perChar;
      if (t >= 4500 && !at45) at45 = readHeadContentY / perChar;
      if (t >= 6000) at6 = readHeadContentY / perChar;
    }
    try { cancelAnimationFrame(rafId); } catch (e){}
    const naturalCps = window.__natural / perChar;
    playing = false; voiceFollowing = false; setVoiceFollowingView(false);
    return {
      naturalCps: +naturalCps.toFixed(2), cap: VOICE_PRE_ANCHOR_EXTRAP_MAX_SEC,
      at3: +at3.toFixed(2), at45: +at45.toFixed(2), at6: +at6.toFixed(2),
    };
  });
  expect(r.cap).toBe(3.5);
  expect(r.at6, `开口 6s 预滚应贴 3.5s 上限（≈${(3.5 * r.naturalCps).toFixed(1)} 字），实际 ${r.at6}`).toBeLessThanOrEqual(3.5 * r.naturalCps + 0.6);
  expect(r.at6, '上限 3.5s 应高于旧版 3s 上限（旧版 6s 时仅 ≈13.5 字）').toBeGreaterThan(3.0 * r.naturalCps + 0.8);
  expect(r.at6 - r.at45, '4.5s 后应已封顶（不再继续外推）').toBeLessThanOrEqual(0.6);
});
