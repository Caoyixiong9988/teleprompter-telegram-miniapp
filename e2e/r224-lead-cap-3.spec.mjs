// r224 E2E：真机 c1439ee4（关机重启）「39s 之前略快于朗读，之后恒定落后约 12 字到朗读结束」
// 根因：r213/r215 的领先刹车上限 VOICE_P0_LEAD_CHARS=8（稳态归零点 8.8 字）。光标先被允许
// 领先到 +8 字，再线性刹到 0（整段停等 3.5s），朗读者越过 ~10 字后欠账追不回（锚点/追赶只够跟速）。
// r224：上限收到 3 字（归零点 3.3 字）。两条用例：
//   r224-1 领先 4.5 字即刹停（r223 基线仍全速走）；
//   r224-2 从 +8 字领先回落的闭环：领先量被压回 ≤3.6 字并在此贴行（r223 永久停在 +8 字）。
// 基线：R224_HTML=output/r223-baseline.html 应两条都失败。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R224_HTML || 'index.html')).href;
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
    voiceVadOn = false; voiceVadEverOn = false; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__mockNow;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0; voiceMoveQuietSinceAt = 0; voiceQuietPinBudgetPx = 0;
    voiceReadMs = 0; voiceReadMode = true; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceReaderPaceWin = []; voiceReaderAvgPxPerVs = 0; voiceReaderRecentPxPerVs = 0; voiceRateWindow = [];
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceStartAt = window.__mockNow;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    voiceAsrRttSamples = []; voiceCatchMulNow = 1; voiceLastLoudReadMs = 0; voiceCloudPendingLoudReadMs = 0;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

test.describe('r224 领先刹车上限 8→3 字（真机 39s 后恒定落后 12 字）', () => {
  test('r224-1 稳态领先 4.5 字：r224 立即刹停（step≈0），r223 基线仍全速前进', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => {
      const now = window.__mockNow;
      const natural = window.__natural;
      const perChar = window.__perChar;
      const pace = natural * 0.7;
      voiceAnchorCount = 5;
      voiceAnchorY = perChar * 40;
      voiceAnchorVoicedMs = 0;
      voiceAnchorWallMs = now - 1000;
      voiceAnchorLiftPx = 0;
      voiceReadMode = true;
      voiceReadMs = 1000;
      voiceMeasuredPxPerVs = pace;
      voiceSmoothedRate = pace;
      voiceReaderAvgPxPerVs = pace;
      voiceReaderRecentPxPerVs = pace;
      voiceRateLongPx = 0;
      voiceSpeechLike = true; voiceSpeechLikeAt = now; voiceSpeechLikeCount = 5;
      voiceReadLiveAt = now;
      voiceAudioLoudAt = now; voiceRmsLoudAt = now;
      voiceVadOn = false; voiceVadEverOn = true; voiceVadOffAt = 0;
      voiceQuietSinceAt = 0; voiceAsrBlindNow = false; voiceAsrNewAt = now; voiceAsrNoEvCount = 0;
      const estReader = Math.min(window.__endY, voiceGapAwareAdvance(voiceAnchorY, 1.0 * pace));
      // 只增栅栏高于阅读头：保证 gap>0.5 进入步长计算，由 leadBrake 决定是否刹停
      voiceVadTargetY = estReader + perChar * 30;
      readHeadContentY = estReader + perChar * 4.5;
      voiceHeadFloor = readHeadContentY;
      let step = 0;
      try { step = voiceVadStep(0.016, window.__endY); } catch (e) { return { err: String(e) }; }
      return { step, stepChars: step / perChar, leadChars: 4.5 };
    });
    expect(r.err, r.err || '').toBeUndefined();
    // 稳态领先 4.5 字：r224 上限 3 字 → 超出 1.5 字 / 归零宽 0.3 字 → leadBrake=0 → step=0；
    // r223 基线上限 8 字 → 未触发刹车 → 按 pace×dt 前进约 0.49 字（gap>0 已具备）
    expect(r.step, `r224 领先 4.5 字应刹停，实测 step=${r.step}（${r.stepChars} 字）`).toBeLessThan(0.05);
  });

  test('r224-2 从 +8 字领先回落的闭环：r224 压回 3.3 字贴行，r223 永久停在 +8 字', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => {
      const dtMs = 16, dt = dtMs / 1000;
      const now0 = window.__mockNow;
      const natural = window.__natural;
      const perChar = window.__perChar;
      const pace = natural * 0.7;
      const baseY = perChar * 40;
      voiceAnchorCount = 5;
      voiceAnchorY = baseY;
      voiceAnchorVoicedMs = 0;
      voiceAnchorWallMs = now0;
      voiceAnchorLiftPx = 0;
      voiceReadMode = true;
      voiceMeasuredPxPerVs = pace;
      voiceSmoothedRate = pace;
      voiceReaderAvgPxPerVs = pace;
      voiceReaderRecentPxPerVs = pace;
      voiceRateLongPx = 0;
      voiceVadOn = false; voiceVadEverOn = true; voiceVadOffAt = 0;
      voiceQuietSinceAt = 0; voiceAsrBlindNow = false; voiceAsrNoEvCount = 0;
      const readerAt = (elapsedSec) => Math.min(window.__endY, voiceGapAwareAdvance(baseY, elapsedSec * pace));
      const startReader = readerAt(0);
      readHeadContentY = startReader + perChar * 8; // 先领先 8 字（r223 允许的旧稳态）
      voiceHeadFloor = readHeadContentY;
      voiceVadTargetY = startReader + perChar * 80; // 高栅栏：gap 始终 >0，只由 leadBrake 决定步长
      let maxStep = 0, moved = 0;
      const N = Math.round(2.5 / dt);
      for (let i = 1; i <= N; i++) {
        const now = now0 + i * dtMs;
        window.__mockNow = now;
        voiceReadMs = i * dtMs;
        voiceSpeechLike = true; voiceSpeechLikeAt = now; voiceSpeechLikeCount = 5;
        voiceReadLiveAt = now; voiceAudioLoudAt = now; voiceRmsLoudAt = now; voiceAsrNewAt = now;
        let step = 0;
        try { step = voiceVadStep(dt, window.__endY); } catch (e) { return { err: String(e) }; }
        readHeadContentY += step;
        if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor; else voiceHeadFloor = readHeadContentY;
        moved += step;
        if (step > maxStep) maxStep = step;
        // 保持只增栅栏远在前方（避免被刹车期改写后 gap 闭合干扰本测试）
        voiceVadTargetY = Math.max(voiceVadTargetY, startReader + perChar * 80);
      }
      const elapsed = N * dt;
      const readerEnd = readerAt(elapsed);
      return {
        finalLeadChars: +((readHeadContentY - readerEnd) / perChar).toFixed(2),
        movedChars: +(moved / perChar).toFixed(2),
        readerChars: +((readerEnd - startReader) / perChar).toFixed(2),
        maxStep: +maxStep.toFixed(3),
      };
    });
    expect(r.err, r.err || '').toBeUndefined();
    // 2.5s 朗读者约前进 2.5×0.7×natural/10.44 ≈ 9.3 字；r224 先停等让读者把 8 字领先吃到 3.3 字，
    // 之后贴行 → 终点领先 ∈ [3.0, 3.8] 字；r223 基线全程以同速跟走、领先恒停在 ~8 字。
    expect(r.finalLeadChars, `r224 终点领先 ${r.finalLeadChars} 字（应被压回 3~3.8 字；r223 基线会停在 ~8 字）`).toBeGreaterThanOrEqual(2.8);
    expect(r.finalLeadChars, `r224 终点领先 ${r.finalLeadChars} 字（应被压回 3~3.8 字）`).toBeLessThanOrEqual(3.9);
    expect(r.readerChars, `读者前进 ${r.readerChars} 字`).toBeGreaterThan(7.0);
  });
});
