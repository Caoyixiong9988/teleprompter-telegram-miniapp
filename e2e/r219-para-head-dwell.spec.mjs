// r219：真机 1d22cfc2（5分23秒，关机重启后）BUG-01「每个自然段的第一个字停留 1~2 秒」
//   根因：r218 只让【阅读头】按 2.2×natural 跨空行带（loop blankCap），而【外推目标】
//         targetY = 锚点 + 已读发声时长×rate 仍按 1.0× 穿过 68px 空行带（多付 ~0.6s 朗读时间）
//         → 头先到下一自然段首字、目标还差 50~68px，头在段首字上钉住等目标追上来。
//   修法：① 外推目标与头同口径跨带（voiceGapAwareAdvance 按 VOICE_BLANK_GAP_RATE 计价）；
//         ② 空行带跨段不得越过当帧外推目标（loop 用 voiceVadLoopTargetY 封顶）——
//            读者段末停顿时头不再抢跑到段首字，连续朗读时头贴着目标以 2.2× 滑过空行带。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const HTML = pathToFileURL(path.resolve(process.env.R219_HTML || 'index.html')).href;
const R218_SRC = fs.readFileSync(path.resolve('e2e/r218-short-para-scroll.spec.mjs'), 'utf8');
const m = R218_SRC.match(/const SCRIPT = ("(?:[^"\\]|\\.)*");/);
if (!m) throw new Error('无法从 r218 spec 提取 SCRIPT');
const SCRIPT = JSON.parse(m[1]);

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
    state.scripts = [{ id: 'r219', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r219';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    const realNow = Date.now;
    window.__restoreNow = () => { Date.now = realNow; };
    Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceAsrAt = window.__T;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceRateTopStreak = 0;
    voiceRateWindow = []; voiceReaderPaceWin = []; voiceReaderAvgPxPerVs = 0; voiceReaderRecentPxPerVs = 0;
    voiceCloudRenewAt = window.__T; voiceCloudRenewCount = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceReadMs = 0; voiceReadMode = true; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceStartAt = window.__T;
    voiceMoveQuietSinceAt = 0; voiceQuietPinBudgetPx = 0; voiceStepReadingLive = false;
    voiceVadLoopTargetY = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = true;
    playing = false; lastTs = null;
    try { cancelAnimationFrame(rafId); } catch (e){}
    window.__endY = readEndContentY();
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

async function armReading(page, { anchorY, headY }){
  return page.evaluate(({ anchorY, headY }) => {
    const T = Date.now();
    voiceVadOn = true; voiceVadEverOn = true;
    voiceAnchorCount = 1; voiceAnchorY = anchorY; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = T;
    voiceVoicedMs = 0; voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceRateWindow = [];
    voiceAudioLoudAt = T; voiceRmsLoudAt = T; voiceVadEvidenceAt = T; voiceVadOffAt = 0;
    voiceAsrNewAt = T; voiceAsrAt = T; voiceAsrBlindNow = false; voiceQuietSinceAt = 0;
    voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
    voiceReadActiveAt = T; voiceReadLiveAt = T; voiceReadMs = 0;
    voiceVadTargetY = anchorY; voiceHeadFloor = headY; voicePlanTargetY = null;
    readHeadContentY = headY;
    playing = true; lastTs = null;
    return { natural: window.__natural, vh: viewport.clientHeight, screenY: readHeadScreenY() };
  }, { anchorY, headY });
}

/* 每帧 20ms 驱动真实 loop；opts.pinVoiced=true 模拟「读者段末停顿」（朗读时钟不走）；
   opts.reach=Y0 记录首次到达 Y0-0.3 的时刻，opts.leave=Y1 到达 Y1 即停 */
async function drive(page, ms, opts = {}){
  const { pinVoiced = false, reach = null, leave = null } = opts;
  return page.evaluate(({ ms, pinVoiced, reach, leave }) => {
    const T0 = Date.now();
    const FRAME = 20;
    const out = { frames: 0, head0: readHeadContentY, maxFrame: 0, tReach: -1, tLeave: -1, head1: null, target1: null };
    for (let i = 1; i <= ms / FRAME; i++){
      const T = T0 + i * FRAME;
      window.__T = T; Date.now = () => T;
      voiceVadOn = true; voiceAudioLoudAt = T; voiceRmsLoudAt = T; voiceVadEvidenceAt = T;
      voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
      voiceReadActiveAt = T; voiceReadLiveAt = T; voiceVoicedMs += FRAME;
      if (pinVoiced) voiceAnchorVoicedMs = voiceReadMs; else voiceReadMs += FRAME;
      const before = readHeadContentY;
      loop(i * FRAME);
      try { cancelAnimationFrame(rafId); } catch (e){}
      const d = readHeadContentY - before;
      if (d > out.maxFrame) out.maxFrame = d;
      out.frames = i;
      if (reach != null && out.tReach < 0 && readHeadContentY >= reach - 0.3) out.tReach = i * FRAME;
      if (leave != null && out.tLeave < 0 && readHeadContentY >= leave){ out.tLeave = i * FRAME; break; }
    }
    out.head1 = readHeadContentY;
    out.target1 = voiceVadLoopTargetY;
    return out;
  }, { ms, pinVoiced, reach, leave });
}

async function firstGap(page){
  return page.evaluate(() => {
    const L = readLines;
    for (let i = 0; i + 1 < L.length; i++){
      const be = L[i].top + L[i].height;
      if (L[i + 1].top - be > 40) return { i, bandEnd: be, nextTop: L[i + 1].top, h: L[i].height };
    }
    return null;
  });
}

test('r219-1 读者段末停顿（目标冻结）时阅读头不得抢跑到下一自然段首字（r218 基线 0.5s 冲到 nextTop 并钉住）', async ({ page }) => {
  await boot(page);
  const info = await firstGap(page);
  expect(info, '讲稿应含题尾空行带').toBeTruthy();
  const a = await armReading(page, { anchorY: info.bandEnd - 30, headY: info.bandEnd - 0.5 });
  const r = await drive(page, 1200, { pinVoiced: true });
  console.log('r219-1', JSON.stringify({ ...info, ...a, ...r }));
  // r219：目标冻结在 anchor（bandEnd-30），toTarget=0 → 头停在段末不跨带
  expect(r.head1, `目标冻结时头不得越过 bandEnd=${info.bandEnd.toFixed(1)} 抢跑到段首 ${info.nextTop.toFixed(1)}`)
    .toBeLessThanOrEqual(info.bandEnd + 0.5);
});

test('r219-2 连续朗读穿过空行带：段首首字停留 ≤0.4s（r218 基线头先到、等目标按 1.0× 跨带 ≈2s+）', async ({ page }) => {
  await boot(page);
  const info = await firstGap(page);
  expect(info, '讲稿应含题尾空行带').toBeTruthy();
  // 锚点在空行带前 120px，朗读时钟从 0 起走：目标必须靠自己跨 68px 空行带
  const a = await armReading(page, { anchorY: info.bandEnd - 120, headY: info.bandEnd - 0.5 });
  const r = await drive(page, 8000, { reach: info.nextTop, leave: info.nextTop + 10 });
  const dwell = r.tReach >= 0 && r.tLeave >= 0 ? r.tLeave - r.tReach : -1;
  console.log('r219-2', JSON.stringify({ ...info, ...a, ...r, dwell }));
  expect(r.tLeave, '连续朗读应跨过空行带并推进段首字 ≥10px').toBeGreaterThan(0);
  expect(dwell, `段首首字停留 ${dwell}ms（r218 基线约 2500ms；r219 应 ≤400ms，约 10px/61px/s）`)
    .toBeLessThanOrEqual(400);
});
