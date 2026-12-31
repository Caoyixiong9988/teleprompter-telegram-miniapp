// r215：真机 ab39b514（3分33秒，P1 过关三项、新增两项缺陷）
//   ① 停顿后迟到 ASR 锚点让光标在静音里继续匀速走 1.5~3 秒（>1s）
//   ② 两次短句边界微停顿处光标跑到 ceiling，领先约 1~2 行
//   用户建议：光标上限改为朗读者平均语速的 1.1×
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R215_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者得正住持不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说来诸菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中华及第二月';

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
    window.__T = 1000000;
    Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = true;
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
    voiceReadMs = 0; voiceReadMode = true; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceStartAt = window.__T;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = true;
    voiceMoveQuietSinceAt = 0; voiceQuietPinBudgetPx = 0;
    playing = false;
    window.__endY = readEndContentY();
    window.__perChar = window.__endY / voiceNorm(SCRIPT).length;
    window.__norm = voiceNorm(SCRIPT);
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

function liveState(page){
  return page.evaluate(() => {
    const T = Date.now(), pc = window.__perChar;
    voiceAnchorCount = 6; voiceAnchorY = 500; voiceAnchorVoicedMs = 17000; voiceAnchorWallMs = T - 1000;
    voiceAnchorLiftPx = 0; voiceVadTargetY = 100000;
    voiceMeasuredPxPerVs = 3.5 * pc; voiceSmoothedRate = 3.5 * pc; voiceRateLongPx = 0;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadEvidenceAt = T;
    voiceAudioLoudAt = T; voiceRmsLoudAt = T;
    voiceAsrAt = T; voiceAsrNewAt = T;
    voiceAsrBlindNow = false; voiceAsrNoEvCount = 0; voiceQuietSinceAt = 0;
    voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
    voiceReadActiveAt = T; voiceReadLiveAt = T;
    voiceReaderAvgPxPerVs = 3.5 * pc; voiceReaderRecentPxPerVs = 3.5 * pc;
    readHeadContentY = 500; voiceHeadFloor = 500;
  });
}

test('r215-1 停顿后迟到锚点：静音内补钉 ≤2.5 字且 ≤650ms，不再继续走 >1 秒', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const T = Date.now(), pc = window.__perChar, endY = window.__endY;
    // 已停读 8 秒（真静音，无调制/无 VAD/无读墙钟），pause <2.6s 时 voiceQuietSinceAt 尚未锁存
    voiceAnchorCount = 6; voiceAnchorY = 500; voiceAnchorVoicedMs = 15000; voiceAnchorWallMs = T - 8000;
    voiceVadTargetY = 500; voiceMeasuredPxPerVs = 3.5 * pc; voiceSmoothedRate = 3.5 * pc;
    voiceReaderAvgPxPerVs = 3.5 * pc; voiceReaderRecentPxPerVs = 3.5 * pc;
    voiceAudioLoudAt = T - 8000; voiceRmsLoudAt = T - 8000;
    voiceAsrBlindNow = true; voiceAsrNoEvCount = 2; voiceQuietSinceAt = 0;
    voiceSpeechLike = false; voiceReadLiveAt = 0; voiceReadActiveAt = T - 8000;
    readHeadContentY = 500; voiceHeadFloor = 500;
    // 停读 1.4s 后，停读前录进去的最后一片 ASR 迟到，锚点前进 6 字
    window.__T += 1400;
    const tPin = Date.now();
    voiceAnchorY = 500 + 6 * pc;
    voiceAnchorUpdatedAt = Date.now();
    voiceAnchorVoicedMs = 15000;
    const FRAME = 16.7;
    let t = 0, lastMoveAt = 0, moved = 0;
    while (t < 3000){
      window.__T = tPin + t;
      const step = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      if (step > 0.01){ lastMoveAt = t; moved = (readHeadContentY - 500) / pc; }
      t += FRAME;
    }
    return { movedChars: +moved.toFixed(2), lastMoveMs: Math.round(lastMoveAt), pinBudget: VOICE_SILENT_PIN_MAX_CHARS };
  });
  expect(r.movedChars, '静音补钉总量不得超过 2.5 字').toBeLessThanOrEqual(2.6);
  expect(r.lastMoveMs, '静音内运动窗口不得超过 650ms（不得继续走 >1 秒）').toBeLessThanOrEqual(700);
});

test('r215-2 巡航速率上限=朗读者平均语速 1.10×（用户建议），追赶天花板仍 1.15×', async ({ page }) => {
  await boot(page);
  await liveState(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, endY = window.__endY, T = Date.now();
    voiceReaderAvgPxPerVs = 3.0 * pc; voiceReaderRecentPxPerVs = 3.0 * pc;
    voiceMeasuredPxPerVs = 5.0 * pc; voiceSmoothedRate = 5.0 * pc; // 虚高实测
    readHeadContentY = voiceAnchorY + (T - voiceAnchorWallMs) / 1000 * 3.0 * pc;
    const step = voiceVadStep(0.1, endY);
    return { step, pc, natural: window.__natural,
      adjMax: VOICE_RATE_ADJ_MAX, followCap: VOICE_RATE_FOLLOW_CAP, paceMax: VOICE_PACE_BAND_MAX,
      rate: voiceSmoothedRate / pc };
  });
  expect(r.paceMax, '稳态巡航上限 VOICE_PACE_BAND_MAX 须为 1.10').toBeCloseTo(1.10, 5);
  expect(r.adjMax, '出口硬闸保留 1.15 给真加速留通道').toBeCloseTo(1.15, 5);
  expect(r.followCap, '追赶倍率上限保留 1.15').toBeCloseTo(1.15, 5);
  expect(r.rate, '虚高巡航 rate 必须被带顶压到 ≤1.10×pace (3.3 字/秒)').toBeLessThanOrEqual(3.31);
  // r221：分档追赶允许 pace×1.25（1~4 字）/×1.30（>4 字），巡航仍受 pace×1.10 与出口 1.15× 约束
  expect(r.step, '单帧步长不得越 pace×1.30×dt（r221 分档追赶天花板）').toBeLessThanOrEqual(3.0 * 1.30 * 0.1 * r.pc + 0.01);
});

test('r215-3 领先刹车提前：领先 9 字即归零（旧版 12 字才归零，导致领先 1~2 行）', async ({ page }) => {
  await boot(page);
  await liveState(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, endY = window.__endY, T = Date.now();
    voiceReaderAvgPxPerVs = 3.5 * pc; voiceReaderRecentPxPerVs = 3.5 * pc;
    voiceMeasuredPxPerVs = 3.5 * pc; voiceSmoothedRate = 3.5 * pc;
    const est = voiceAnchorY + (T - voiceAnchorWallMs) / 1000 * 3.5 * pc;
    readHeadContentY = est + 9 * pc; // 已领先 9 字
    voiceVadTargetY = readHeadContentY + 200 * pc;
    return { step: voiceVadStep(0.1, endY), pc };
  });
  expect(r.step, '领先 9 字时刹车应已压到 0').toBeLessThanOrEqual(0.01);
});
