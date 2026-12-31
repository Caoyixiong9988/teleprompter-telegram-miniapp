// r214 (P1)：真机 5cc385c8（关机重启后连续朗读 4分15秒，P0 3:00 停滞已消除）
//   P1 三项：① 出口硬闸 1.25→1.15；② 60s 朗读者平均语速带 [0.9×,1.15×]
//             （滑窗区间中位数异常样本滤波）；③ 0.9× 下限门控，停读 650ms 立即绕过
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R214_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者得正住持不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说来诸菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中华及第二月';

test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } };
    function FakeRec(){ this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
    FakeRec.prototype.start = function(){ this.state = 'recording'; };
    FakeRec.prototype.stop = function(){ this.state = 'inactive'; };
    window.MediaRecorder = FakeRec;
    const node = () => ({ connect(){}, disconnect(){}, gain: { value: 0 }, fftSize: 1024,
      getByteTimeDomainData(b){ b.fill(128); } });
    window.AudioContext = function(){
      this.destination = {}; this.state = 'running'; this.sampleRate = 16000;
      this.resume = () => {}; this.close = () => {};
      this.createMediaStreamSource = node; this.createAnalyser = node; this.createGain = node;
    };
  });
});

async function boot(page){
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.evaluate((SCRIPT) => {
    curLang = 'zh';
    state.scripts = [{ id: 'd', title: 't', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'd';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = false; voiceAudioMeterReady = false;
    voiceVadOn = false; voiceVadEverOn = false;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__T;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRateWindow = []; voiceReaderPaceWin = []; voiceReaderAvgPxPerVs = 0; voiceReaderRecentPxPerVs = 0;
    voiceCloudRenewAt = window.__T; voiceCloudRenewCount = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceReadMs = 0; voiceReadMode = false; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceStartAt = window.__T;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    playing = false;
    window.__endY = readEndContentY();
    window.__perChar = window.__endY / voiceNorm(SCRIPT).length;
    window.__norm = voiceNorm(SCRIPT);
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

function liveState(page){
  return page.evaluate(() => {
    const T = Date.now(), pc = window.__perChar, endY = window.__endY;
    voiceReadMode = true; voiceReadMs = 20000;
    voiceAnchorCount = 6; voiceAnchorY = 500; voiceAnchorVoicedMs = 17000;
    voiceAnchorWallMs = T - 1000; voiceAnchorLiftPx = 0; voiceVadTargetY = 100000;
    voiceMeasuredPxPerVs = 3.5 * pc; voiceSmoothedRate = 3.5 * pc; voiceRateLongPx = 0;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadEvidenceAt = T;
    voiceAudioLoudAt = T; voiceRmsLoudAt = T;
    voiceAsrAt = T; voiceAsrNewAt = T;
    voiceAsrBlindNow = false; voiceAsrNoEvCount = 0; voiceQuietSinceAt = 0;
    voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
    voiceReadActiveAt = T; voiceReadLiveAt = T;
    readHeadContentY = 500;
  });
}

test('r214-1 出口硬闸 1.15×：实测语速/追赶倍率再高也封顶 natural×1.15', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    window.__natural = voiceNaturalRatePx(window.__endY);
    const step = voiceVadStep(0.05, window.__endY);
    return { step, natural: window.__natural, max15: VOICE_RATE_ADJ_MAX, followCap: VOICE_RATE_FOLLOW_CAP,
      dt: 0.05, src: document.documentElement.innerHTML };
  });
  expect(r.max15, 'VOICE_RATE_ADJ_MAX 必须为 1.15').toBe(1.15);
  expect(r.followCap, 'VOICE_RATE_FOLLOW_CAP 必须同为 1.15').toBe(1.15);
  expect(r.step, '单帧步长不得超过 natural×1.15×dt').toBeLessThanOrEqual(r.natural * 1.15 * r.dt + 0.01);
  // r218/r221：仅空行带跨段（blankCrossing）放宽到 2.2× 通道；非空行带 maxMul = max(1.15, voiceCatchMulNow)
  expect(r.src, 'loop 出口硬闸须按 blankCrossing 区分：非空行带 maxMul = Math.max(VOICE_RATE_ADJ_MAX, voiceCatchMulNow)')
    .toContain('const maxMul = blankCrossing\n            ? Math.max(VOICE_RATE_ADJ_MAX, VOICE_BLANK_GAP_RATE, voiceCatchMulNow)\n            : Math.max(VOICE_RATE_ADJ_MAX, voiceCatchMulNow);');
  expect(r.src, 'loop 出口硬闸步长须用 maxMul 计算').toContain('const voiceMaxStep = naturalRate * maxMul * safeDt;');
});

test('r214-2 平均语速带 [0.9×,1.15×]：压住虚高 rate、抬起过低 rate，硬闸不越 pace×1.15', async ({ page }) => {
  await boot(page);
  await liveState(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, endY = window.__endY, T = Date.now();
    voiceReaderAvgPxPerVs = 2.0 * pc;
    // 领先 0（阅读头就在读者位置），先测压高：rate 3.5 字/秒 > 2.3 字/秒带顶
    readHeadContentY = voiceAnchorY + (T - voiceAnchorWallMs) / 1000 * voiceReaderAvgPxPerVs;
    const stepHigh = voiceVadStep(0.1, endY);
    const rateHigh = voiceSmoothedRate / pc;
    // 再测抬起：把实测压到 1.0 字/秒 < 1.8 字/秒带底
    voiceMeasuredPxPerVs = 1.0 * pc; voiceSmoothedRate = 1.0 * pc;
    voiceVadTargetY = readHeadContentY;
    const stepLow = voiceVadStep(0.1, endY);
    const rateLow = voiceSmoothedRate / pc;
    return { stepHigh, stepLow, rateHigh, rateLow, pace: 2.0, pc };
  });
  expect(r.rateHigh, '虚高 rate 必须被带顶压到 ≤1.15×pace (2.3 字/秒)').toBeLessThanOrEqual(2.3 + 0.01);
  expect(r.rateHigh, '带顶不得把速率压到带底以下').toBeGreaterThanOrEqual(1.8 - 0.01);
  // r221：分档追赶（滞后 >1 字）允许 pace×1.25 / >4 字 ×1.30，绝对上限 natural×1.30；巡航与 pace 带约束不变
  expect(r.stepHigh, '步长不得越 pace×1.30×dt（r221 分档追赶上限）').toBeLessThanOrEqual(r.pace * 1.30 * 0.1 * r.pc + 0.01);
  expect(r.rateLow, '过低 rate 必须被带底抬到 ≥0.9×pace (1.8 字/秒)').toBeGreaterThanOrEqual(1.8 - 0.01);
  expect(r.stepLow, '带底抬起后须正常前进').toBeGreaterThan(0);
});

test('r214-3 门控下限不复活停读漂移：静音 650ms 后即使有 pace 带也立刻停步', async ({ page }) => {
  await boot(page);
  await liveState(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, endY = window.__endY, T = Date.now();
    voiceReaderAvgPxPerVs = 2.0 * pc;
    readHeadContentY = voiceAnchorY + 3 * pc;
    voiceVadTargetY = readHeadContentY + 80 * pc;
    const stepLive = voiceVadStep(0.05, endY);
    const fenceLive = voiceVadTargetY;
    // 停读 700ms：电平静音 + ASR 证据陈旧，但 pace 带仍在
    window.__T += 700;
    voiceVadOn = false; voiceSpeechLike = false;
    voiceAudioLoudAt = T - 700; voiceRmsLoudAt = T - 700;
    voiceVadEvidenceAt = T - 700; voiceAsrNewAt = T - 700;
    voiceAsrBlindNow = true; voiceQuietSinceAt = T - 700;
    const stepQuietBlind = voiceVadStep(0.05, endY);
    // 只有环境噪声（高 RMS 但无可信定位）也不能因为 0.9× 下限继续走
    voiceAsrBlindNow = false; voiceQuietSinceAt = 0;
    const stepQuietNoise = voiceVadStep(0.05, endY);
    return { stepLive, stepQuietBlind, stepQuietNoise, fenceLive, moveQuiet: voiceVadStep(0.05, endY) };
  });
  expect(r.stepLive, '确认朗读时应正常推进').toBeGreaterThan(0);
  expect(r.stepQuietBlind, '静音+ASR盲态必须停步，不得被 0.9× 下限顶着走').toBe(0);
  expect(r.stepQuietNoise, '停读后环境噪声不得触发 0.9× 下限推进').toBe(0);
});

test('r214-4 pace 滑窗区间中位数异常样本滤波：单个偏高锚点不污染 60s 平均语速', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const T = window.__T, pc = window.__perChar, text = window.__norm;
    voiceIsCloud = () => true;
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceVadEverOn = true;
    voiceVadOn = true; voiceVadEvidenceAt = T; voiceAudioLoudAt = T; voiceRmsLoudAt = T;
    voiceAsrAt = T; voiceAsrNewAt = T; voiceAsrBlindNow = false; voiceAsrNoEvCount = 0;
    voiceQuietSinceAt = 0; voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
    voiceReadMode = true; voiceReadActiveAt = T; voiceReadLiveAt = T;
    // 6 个 10s 切片：正常每片 20 字（2.0 字/秒），第 4 片偶然多定 20 字（4.0 字/秒，
    // 仍在物理拒收阈值 1.1×natural 内，故 topHit=false 会入窗），检验中位数滤波。
    const deltas = [20, 20, 20, 40, 20, 20];
    let pos = 0;
    voiceOnResult({ transcript: text.slice(0, 16), snapshot: text.slice(0, 16),
      atVoicedMs: 10000, atReadMs: 10000, atWallMs: T + 10000, sliceVoicedMs: 10000, sliceReadMs: 10000 });
    pos = 16;
    for (let i = 0; i < deltas.length; i++){
      pos += deltas[i];
      voiceOnResult({ transcript: text.slice(pos - 8, pos), snapshot: text.slice(0, pos),
        atVoicedMs: 10000 + (i + 1) * 10000, atReadMs: 10000 + (i + 1) * 10000,
        atWallMs: T + (i + 2) * 10000, sliceVoicedMs: 10000, sliceReadMs: 10000 });
    }
    const win = voiceReaderPaceWin;
    const slope = ((win[win.length - 1].y - win[0].y) / ((win[win.length - 1].t - win[0].t) / 1000)) / pc;
    return { pace: voiceReaderAvgPxPerVs / pc, slope, winLen: win.length,
      hasMedianFilter: /const ivs = \[\];/.test(document.documentElement.innerHTML)
        && /const rates = ivs\.map\(function\(o\)\{ return o\.r; \}\)\.sort\(function\(a, b\)\{ return a - b; \}\);/.test(document.documentElement.innerHTML) };
  });
  expect(r.hasMedianFilter, 'pace 估计必须使用区间中位数异常样本滤波').toBe(true);
  expect(r.winLen, '可信锚点应全部入窗').toBe(7);
  expect(r.pace, '中位数应滤掉单个偏高锚点，落在 2.0 字/秒附近').toBeCloseTo(2.0, 0);
  expect(r.slope, '首末斜率会被离群拉高，反证中位数的必要性').toBeGreaterThan(r.pace + 0.2);
});
