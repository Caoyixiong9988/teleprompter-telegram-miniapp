// r222 E2E：真机 fe8e6230（关机重启后）仍恒定落后 7~12 字的微调覆盖
// ① r204 盲态「仍在出声」判据取三路声学证据最新（audioLoud / rmsLoud / readLiveAt）——
//    AGC 未稳时 voiceAudioLoudAt 几秒不刷新，旧版据此判停读把外推夹在 RTT 上限内
// ② RTT 抖动期间 r204 外推上限：按窗口内最大 RTT（+0.5s，夹 12s）而不是中位数（旧版被中位数夹短）
// 基线：R222_HTML=output/r221-online-check.html 或任意 r221 旧版应在两条都失败。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R222_HTML || 'index.html')).href;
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
    Date.now = () => window.__mockNow;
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
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceReadActiveAt = 0; voiceReadRealAt = 0;
    voiceStartAt = window.__mockNow;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    voiceAsrRttSamples = []; voiceCatchMulNow = 1;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

test.describe('r222 重启后滞后微调（r204 三路声学证据 / RTT 上限取最大）', () => {
  test('r222-1 r204 盲态判据取三路声学证据最新：audioLoud 陈旧 5s 但 readLiveAt 0.4s 前刷新 → 不判停读、外推不被夹', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => {
      const now = window.__mockNow;
      const natural = window.__natural;
      const perChar = window.__perChar;
      // 造「朗读中、AGC 未稳导致 voiceAudioLoudAt 5s 没刷新」的状态；RTT 样本全等 4000ms
      // → 新旧 rttBoundSec 同为 4.5s，唯一变量是 r204Tight 的三路证据判据。
      voiceAnchorCount = 5;
      voiceAnchorY = perChar * 40;
      voiceAnchorVoicedMs = 0;
      voiceAnchorWallMs = now - 7600;
      voiceAnchorLiftPx = 0;
      voiceVadTargetY = 0;
      voiceReadMode = true;
      voiceReadMs = 7000;                  // 距锚点已读 7.0s
      voiceMeasuredPxPerVs = natural * 0.8;
      voiceSmoothedRate = natural * 0.8;
      voiceReaderAvgPxPerVs = natural * 0.8;
      voiceReaderRecentPxPerVs = natural * 0.8;
      voiceRateLongPx = 0;
      voiceSpeechLike = true; voiceSpeechLikeAt = now; voiceSpeechLikeCount = 5; // speechNow 真（auth）
      voiceVadOn = false; voiceVadEverOn = true; voiceVadOffAt = 0;
      voiceAudioLoudAt = now - 5000;       // 旧版唯一判据 → 判停读（r204Tight 真）
      voiceRmsLoudAt = now - 5000;
      voiceReadLiveAt = now - 400;         // r222 第三路：读钟 live 刚刷新 → 仍在朗读
      voiceQuietSinceAt = 0;
      voiceAsrBlindNow = false; voiceAsrNewAt = now; voiceAsrNoEvCount = 0;
      voiceAsrRttSamples = [4000, 4000, 4000, 4000];
      readHeadContentY = voiceAnchorY;
      voiceHeadFloor = readHeadContentY;
      try { voiceVadStep(0.016, window.__endY); } catch (e) { return { err: String(e) }; }
      const outChars = (voiceVadLoopTargetY - voiceAnchorY) / perChar;
      return { outChars: +outChars.toFixed(1), tight: typeof r204Tight !== 'undefined' ? r204Tight : null };
    });
    expect(r.err, r.err || '').toBeUndefined();
    // 新：非停读 → 外推 7.0s×0.8×4.5 = 25.2 字；旧：r204Tight 真 → 夹在 4.5s×0.8×4.5 = 16.2 字
    expect(r.outChars, `外推量 ${r.outChars} 字（旧版按 audioLoud 判停读夹到 ≈16 字，应 ≥23 字）`).toBeGreaterThanOrEqual(23);
    expect(r.outChars, `外推量 ${r.outChars} 字不得越界（≤25.2+1）`).toBeLessThanOrEqual(26.5);
  });

  test('r222-2 RTT 抖动 [3,3,4,9]s 时 r204 外推上限按最大 RTT=9.5s（旧版中位 4.5s 夹短外推）', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => {
      const now = window.__mockNow;
      const natural = window.__natural;
      const perChar = window.__perChar;
      // 造「确认朗读中 + 但 5s 没有新电平证据 → r204Tight 真」的状态（auth 仍有效）
      voiceAnchorCount = 5;
      voiceAnchorY = perChar * 40;
      voiceAnchorVoicedMs = 0;
      voiceAnchorWallMs = now - 10500;
      voiceAnchorLiftPx = 0;
      voiceVadTargetY = 0;
      voiceReadMode = true;
      voiceReadMs = 10500;                 // 距锚点已读 10.5s
      voiceMeasuredPxPerVs = natural * 0.8;
      voiceSmoothedRate = natural * 0.8;
      voiceReaderAvgPxPerVs = natural * 0.8;
      voiceReaderRecentPxPerVs = natural * 0.8;
      voiceRateLongPx = 0;
      voiceSpeechLike = true; voiceSpeechLikeAt = now; voiceSpeechLikeCount = 5; // speechNow 真（auth）
      voiceVadOn = false; voiceVadEverOn = true; voiceVadOffAt = 0;
      voiceAudioLoudAt = now - 5000; voiceRmsLoudAt = now - 5000; voiceReadLiveAt = now - 5000; // 三路声学证据均陈旧 → r204Tight
      voiceQuietSinceAt = 0;
      voiceAsrBlindNow = false; voiceAsrNewAt = now; voiceAsrNoEvCount = 0;
      voiceAsrRttSamples = [3000, 3000, 4000, 9000];
      readHeadContentY = voiceAnchorY;
      voiceHeadFloor = readHeadContentY;
      try { voiceVadStep(0.016, window.__endY); } catch (e) { return { err: String(e) }; }
      const outChars = (voiceVadLoopTargetY - voiceAnchorY) / perChar;
      return { outChars: +outChars.toFixed(1), tight: typeof r204Tight !== 'undefined' ? r204Tight : null };
    });
    expect(r.err, r.err || '').toBeUndefined();
    // 新：rate(0.8n)×9.5s = 0.8×4.5×9.5 = 34.2 字；旧：0.8×4.5×4.5 = 16.2 字
    expect(r.outChars, `RTT 抖动时锚点后外推量 ${r.outChars} 字（旧中位夹短 ≈16 字，应 ≥24 字）`).toBeGreaterThanOrEqual(24);
    expect(r.outChars, `外推量 ${r.outChars} 字不得越界（≤9.5s×0.8×4.5≈34.2+1）`).toBeLessThanOrEqual(36);
  });
});
