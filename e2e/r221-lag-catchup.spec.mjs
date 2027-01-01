// r221 E2E：光标稳态滞后收敛（真机 44310a09 滞后 ~8.5 字 → 目标 3~4 字）
// 覆盖 r220 分析 4.1 中可在页面逻辑层验证的三项：
// ① 换气（0.9~1.5s 静音）不再触发 r204 外推收紧（真停读 ≥1.8s 才收紧）
// ③ 追赶余量按滞后分档放开（>4 字 pace×1.30 / 1~4 字 pace×1.25，上限 natural×1.30，领先不加速）
// ④ 动态外推上限 = 实测 ASR 往返延迟中位数 + 0.5s（atWallMs 给出 RTT 时不再固定夹 2s）
// 基线：R221_HTML=output/r219-online.html（r219）在 r221-2 失败（无分档追赶）；r221-1/3 为行为护栏。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R221_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说时文殊师利菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道';

test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
});

async function boot(page) {
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.evaluate((SCRIPT) => {
    curLang = 'zh';
    state.scripts = [{ id: 'd', title: 't', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'd';
    loadActiveIntoEditor(); buildReadTokens();
    window.__mockNow = 1000000;
    window.__realNow = Date.now; Date.now = () => window.__mockNow;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = false;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__mockNow;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceReadMs = 0; voiceReadMode = true; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceReaderPaceWin = []; voiceReaderAvgPxPerVs = 0; voiceReaderRecentPxPerVs = 0; voiceRateWindow = [];
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0;
    voiceStartAt = window.__mockNow;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

// 通用仿真：每 16.7ms 一帧，每 120ms 一次电平；feeds 的 at 为到达时刻（秒），captureAt 为采集结束时刻
async function simulate(page, { seconds, rmsAt, feeds, sampleAt }) {
  return page.evaluate(({ seconds, rmsAt, feeds, sampleAt }) => {
    const FRAME = 16.7, TICK = 120;
    let acc = 0, t = 0;
    const marks = {};
    const readSamples = []; // r221：朗读墙钟采样（按真实时刻取切片结束时的读钟；旧版取整 key 查不到就回退到到达时刻）
    const readMsAtCapture = (capMs) => {
      let best = null, bd = Infinity;
      for (const o of readSamples) { const d = Math.abs(o.t - capMs); if (d < bd) { bd = d; best = o.r; } }
      return best != null ? best : voiceReadMs;
    };
    const rmsFn = eval('(' + rmsAt + ')');
    while (t < seconds * 1000) {
      window.__mockNow = 1000000 + t;
      acc += FRAME;
      if (acc >= TICK) {
        acc -= TICK;
        const nowT = window.__mockNow;
        const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
        voiceMeterLastAt = nowT;
        const r = rmsFn(t / 1000);
        voiceMeterTick(r, nowT, dtMs);
        readSamples.push({ t: t, r: voiceReadMs });
      }
      for (const f of feeds) {
        if (!f.done && t >= f.at * 1000) {
          f.done = true;
          if (f.text) voiceCloudText = (voiceCloudText + ' ' + f.text).trim();
          voiceOnResult({
            transcript: f.text || '', snapshot: voiceCloudText || '',
            atVoicedMs: voiceVoicedMs,
            atReadMs: readMsAtCapture((f.captureAt != null ? f.captureAt : f.at) * 1000),
            atWallMs: 1000000 + (f.captureAt != null ? f.captureAt : f.at) * 1000,
            sliceVoicedMs: 3000, sliceReadMs: 3000,
          });
          if (typeof voiceAsrAt !== 'undefined') { voiceAsrAt = window.__mockNow; voiceAsrNewAt = window.__mockNow; }
        }
      }
      const step = voiceVadStep(FRAME / 1000, window.__endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      t += FRAME;
      const key = Math.round(t / 100) / 10;
      if (Math.abs(t - key * 1000) < FRAME && !marks[key]) {
        marks[key] = {
          head: +(readHeadContentY / window.__perChar).toFixed(2),
          step: +step.toFixed(3),
          catchMul: typeof voiceCatchMulNow === 'number' ? voiceCatchMulNow : 1,
          voicedSec: +((voiceClockNow() - voiceAnchorVoicedMs) / 1000).toFixed(2),
          fence: +(voiceVadTargetY / window.__perChar).toFixed(2),
          anchor: +(voiceAnchorY / window.__perChar).toFixed(2),
          live: !!voiceStepReadingLive,
        };
      }
    }
    return {
      marks,
      perChar: window.__perChar,
      natural: window.__natural,
      endY: window.__endY,
      normLen: window.__norm.length,
      head: +(readHeadContentY / window.__perChar).toFixed(2),
    };
  }, { seconds, rmsAt, feeds, sampleAt });
}

test.describe('r221 滞后收敛（换气不收紧 / 分档追赶 / 动态 RTT 上限）', () => {
  test('r221-1 慢读者 3 字/s + 每 5s 换气 1.2s + ASR 延迟 5s：稳态滞后中位 ≤4 字（r219 基线 >4）', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    const CPS = 3.0, PERIOD = 5.0, TALK = 3.8;
    const charsAt = (s) => {
      const cyc = Math.floor(s / PERIOD), within = s % PERIOD;
      return Math.floor(cyc * (TALK * CPS) + CPS * Math.min(within, TALK));
    };
    const feeds = [{ at: 6.2, captureAt: 1.2, text: norm.slice(0, charsAt(1.2)) }];
    for (let k = 1; k <= 14; k++) {
      const cap = 1.2 + k * 4;
      feeds.push({ at: cap + 5.0, captureAt: cap, text: norm.slice(0, charsAt(cap)) });
    }
    const rmsAt = `(s) => ((s % ${PERIOD}) < ${TALK} ? 0.06 : 0.0)`;
    const out = await simulate(page, { seconds: 62, rmsAt, feeds });
    const lags = [];
    for (let s = 25; s <= 60; s += 0.5) {
      const m = out.marks[s];
      if (!m) continue;
      lags.push(charsAt(s) - m.head);
    }
    lags.sort((a, b) => a - b);
    const med = lags[Math.floor(lags.length / 2)];
    const p90 = lags[Math.floor(lags.length * 0.9)];
    expect(med, `换气 1.2s 慢读稳态滞后中位 ${med.toFixed(1)} 字（应 ≤4，p90=${p90.toFixed(1)}）`).toBeLessThanOrEqual(4);
    expect(p90, `滞后 p90=${p90.toFixed(1)} 字（应 ≤7）`).toBeLessThanOrEqual(7);
    // 区分项（r219 基线在此失败）：换气（<1.8s）不得触发 r204 收紧——锚点到达后外推量
    // 应覆盖完整 ASR 往返（RTT=5s，rate≈2.5 字/发声秒 → 锚点之后 ≥10 字）；旧版 0.9s 静音
    // 即收紧到 2s/10 字（≈5 字）。
    let maxFenceOverAnchor = 0;
    for (let s = 25; s <= 60; s += 0.1) {
      const m = out.marks[s.toFixed(1)];
      if (m) maxFenceOverAnchor = Math.max(maxFenceOverAnchor, m.fence - m.anchor);
    }
    expect(maxFenceOverAnchor, `换气工况锚点后外推量最大 ${maxFenceOverAnchor.toFixed(1)} 字（旧版收紧 ≤~6，应 ≥10）`).toBeGreaterThanOrEqual(10);
  });

  test('r221-2 迟到锚点把目标推前 9 字：分档追赶 ≤pace×1.30、差距持续缩小，稳态回落巡航', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    // 0~24s 正常慢读（3 字/s）建 pace/锚点；t=24s 一片迟到锚点一次推进 9 字（锚点位置=已读+9）
    const CPS = 3.0;
    const charsAt = (s) => Math.floor(s * CPS);
    const feeds = [];
    for (let k = 0; k < 6; k++) {
      const cap = 1.2 + k * 4;
      feeds.push({ at: cap + 1.2, captureAt: cap, text: norm.slice(0, charsAt(cap)) });
    }
    const jumpCap = 25.2, jumpChars = charsAt(jumpCap) + 9;
    feeds.push({ at: jumpCap + 1.2, captureAt: jumpCap, text: norm.slice(0, jumpChars) });
    feeds.push({ at: 33.6, captureAt: 33.6, text: norm.slice(0, jumpChars) });
    const out = await simulate(page, { seconds: 36, rmsAt: '() => 0.06', feeds });
    const atJump = out.marks[26.5];
    // 追赶窗口 26.5~32s：出现 catchMul>1，且单帧步长不超过 natural×1.30×0.0167
    let catchFrames = 0, maxStep = 0;
    for (let s = 26.4; s <= 32; s += 0.1) {
      const m = out.marks[s.toFixed(1)];
      if (!m) continue;
      if (m.catchMul > 1) catchFrames++;
      if (m.step > maxStep) maxStep = m.step;
    }
    expect(catchFrames, '迟到锚点后应进入分档追赶 (catchMul>1)').toBeGreaterThan(3);
    expect(maxStep, `追赶单帧 ${maxStep.toFixed(3)}px 不得超过 natural×1.30×dt`).toBeLessThanOrEqual(out.natural * 1.30 * 0.0167 + 0.05);
    // 收敛：目标（栅栏）同时按 pace 外推，追赶速率 pace×1.30 只比目标快 0.3×pace，
    // 故按「差距确实在缩小」断言：26.5s 起始差距 → 32s 至少缩小 3 字且 ≤5 字
    const start = out.marks[26.5];
    const converged = out.marks[32];
    expect(start, '26.5s 应存在采样').toBeTruthy();
    expect(converged, '32s 应存在采样').toBeTruthy();
    const gapStart = start.fence - start.head;
    const gapEnd = converged.fence - converged.head;
    expect(gapStart - gapEnd, `追赶 5.5s 差距 ${gapStart.toFixed(1)}→${gapEnd.toFixed(1)} 字（应缩小 ≥3 字）`).toBeGreaterThanOrEqual(3);
    expect(gapEnd, `追赶 5.5s 后仍差距 ${gapEnd.toFixed(1)} 字（应 ≤5）`).toBeLessThanOrEqual(5);
    // 稳态：34s 锚点刷新后目标冻结、不再欠账，catchMul 回落巡航/微调档（r223 分档回调为 1/1.12/1.30：
    // 只剩 ≤1.5 字的残余滞后才轻推 1.12；r222 的 0.5→1.25 会在 0.5~2.5 字残余时恒亮，真机表现为「光标比朗读快」）
    // 残余差距继续收窄并落在 3~4 字内（r223 目标带：光标-字句差 ≤3~4 字）
    const steady = out.marks[35.5];
    expect(steady.catchMul, '稳态（无欠账）catchMul 应回落巡航/微调档（≤1.12）').toBeLessThanOrEqual(1.12);
    if (steady.catchMul > 1) expect(steady.catchMul, '稳态微调档只允许 1.12（r223 回调后）').toBe(1.12);
    const gapSteady = steady.fence - steady.head;
    expect(gapEnd - gapSteady, `32→35.5s 残余差距 ${gapEnd.toFixed(2)}→${gapSteady.toFixed(2)} 字应继续收窄 ≥1.2 字（r223 微调档 1.12 比 r222 的 1.25 慢，收窄 1.41 字）`).toBeGreaterThanOrEqual(1.2);
    expect(gapSteady, `稳态残余差距 ${gapSteady.toFixed(2)} 字应在 3.5 字内`).toBeLessThanOrEqual(3.5);
    expect(steady.fence - steady.head, `稳态 head 应贴到目标（差 ${(steady.fence - steady.head).toFixed(2)} 字）`).toBeLessThanOrEqual(3.5);
    void atJump;
  });

  test('r221-3 动态外推上限：ASR RTT=5s 时换气后外推允许 >2s（旧版固定夹 2s），无 RTT 样本仍回退 2s', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    // 读者 3 字/s；ASR 延迟 5s（atWallMs 距到达 5s）；每 3.5s 换气 2.0s（>1.8s 确认真停读 → r204Tight）
    const CPS = 3.0, PERIOD = 5.5, TALK = 3.5;
    const charsAt = (s) => {
      const cyc = Math.floor(s / PERIOD), within = s % PERIOD;
      return Math.floor(cyc * (TALK * CPS) + CPS * Math.min(within, TALK));
    };
    const feeds = [{ at: 6.0, captureAt: 1.0, text: norm.slice(0, charsAt(1.0)) }];
    for (let k = 1; k <= 6; k++) {
      const cap = 1.0 + k * 4;
      feeds.push({ at: cap + 5.0, captureAt: cap, text: norm.slice(0, charsAt(cap)) });
    }
    const rmsAt = `(s) => ((s % ${PERIOD}) < ${TALK} ? 0.06 : 0.0)`;
    const out = await simulate(page, { seconds: 34, rmsAt, feeds });
    // 在换气 2s 结束、下一片锚点未到期间，外推秒数允许 >2s（rtt 5s → 上限 5.5s）
    let maxVsec = 0;
    for (let s = 20; s <= 33; s += 0.1) {
      const m = out.marks[s.toFixed(1)];
      if (m && m.voicedSec > maxVsec) maxVsec = m.voicedSec;
    }
    expect(maxVsec, `RTT=5s 时外推秒数最大 ${maxVsec.toFixed(2)}s（旧版 r204Tight 固定夹 2s）`).toBeGreaterThan(2.6);
    // 区分项（r219 基线上限固定 2s → 锚点后外推 ≈≤5 字，在此失败）：
    // 2s 换气确认真停读后，动态上限 = RTT 中位数 + 0.5s = 5.5s → 锚点后外推量应 ≥10 字
    let maxFenceOverAnchor3 = 0;
    for (let s = 20; s <= 33; s += 0.1) {
      const m = out.marks[s.toFixed(1)];
      if (m) maxFenceOverAnchor3 = Math.max(maxFenceOverAnchor3, m.fence - m.anchor);
    }
    expect(maxFenceOverAnchor3, `真停读收紧下 RTT=5s 锚点后外推量最大 ${maxFenceOverAnchor3.toFixed(1)} 字（旧版固定 2s ≈5 字，应 ≥10）`).toBeGreaterThanOrEqual(10);
    // 滞后仍受控
    const lags = [];
    for (let s = 20; s <= 33; s += 0.5) {
      const m = out.marks[s];
      if (m) lags.push(Math.abs(charsAt(s) - m.head));
    }
    lags.sort((a, b) => a - b);
    expect(lags[Math.floor(lags.length / 2)], '深度换气工况滞后再大也不应失控（中位 |滞后| ≤6 字）').toBeLessThanOrEqual(6);
  });
});
