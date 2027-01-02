// r227 E2E：8b2dad7377db3c6372314c60f0caf54d（4m56s，题尾起步后 10 字欠账 30s 内不收敛且不扩大）
// 真机 Whisper medium 分批到达时，两片结果间隔可超过 VOICE_CONTENT_READ_MS(5.2s)，
// 使 r226 的 wallExtrapUsable 随 contentReading 整段撤出 → 墙钟目标消失 → 欠账固化。
// 本夹具保持恒定 2.5s ASR 往返（不模拟无界积压），仅把「结果交付间隔」拉长到 6.5s：
//   r227-1 开场欠账 10 字 + 主 pace 偏低 + 读钟占空比低：30s 内收敛 ≤3 字且 maxLead ≤4（r226 基线失败）。
//   r227-2 朗读中 ASR 分批间隙墙钟外推保持可用；停读后光标不跑飞。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R227_HTML || 'index.html')).href;
const SCRIPT = '圆觉经原文\n\n\n唐佛陀多罗译\n\n\n如是我闻，一时婆伽婆，入于神通大光明藏，三昧正受，一切如来光严住持，是诸众生，清净觉地，身心寂灭，平等本际，圆满十方，不二随顺，于不二境，现诸净土，与大菩萨摩诃萨十万人俱，其名曰，文殊师利菩萨，普贤菩萨，普眼菩萨，金刚藏菩萨，弥勒菩萨，清净慧菩萨，威德自在菩萨，辩音菩萨，净诸业障菩萨，普觉菩萨，圆觉菩萨，贤善首菩萨等，而为上首，与诸眷属，皆入三昧，同住如来平等法会。';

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
  await page.evaluate(({ SCRIPT }) => {
    curLang = 'zh';
    state.scripts = [{ id: 'r227', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r227';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = true;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__T;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceReadMs = 0; voiceReadMode = true; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceReaderPaceWin = []; voiceReaderAvgPxPerVs = 0; voiceReaderRecentPxPerVs = 0; voiceRateWindow = [];
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0;
    voiceStartAt = window.__T; voiceLastSpeechAt = window.__T; voiceMicStartAt = window.__T;
    voiceMoveQuietSinceAt = 0; voiceQuietPinBudgetPx = 0; voiceStepReadingLive = false;
    voiceCatchMulNow = 1; voiceAsrRttSamples = []; voiceLastLoudReadMs = 0; voiceCloudPendingLoudReadMs = 0;
    voicePrevResultWallMs = 0;
    try { voiceWallPaceWin = []; voiceWallPacePxPerVs = 0; voiceAnchorArriveSec = 0; } catch (e) {}
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    voiceContentSilentStreak = 0; voiceContentEvidenceAt = 0;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
    window.__Y = (k) => voiceNormCharToY(k);
  }, { SCRIPT });
}

// 恒定 RTT 2.5s，结果每 batchSec 交付一次；读钟按 duty 占空比累计；主 pace 稳定偏低。
const SIM = async (page, { seconds, cps, paceOverrideX, batchSec, duty, startHeadBehind, stopAt }) => page.evaluate(({ seconds, cps, paceOverrideX, batchSec, duty, startHeadBehind, stopAt }) => {
  const norm = window.__norm, FRAME = 16.7, SIL = 250, RTT = 2500, SPEECH_AT = 0.5;
  setPlaying(true);
  const charsAt = (s) => Math.max(0, Math.min(norm.length, Math.floor(Math.max(0, s - SPEECH_AT) * cps)));
  const pending = [];
  let silAcc = 0, lastT = 0, prevAtWall = 0;
  const snap = { v: '' };
  const out = [];
  while (lastT < seconds * 1000) {
    window.__T = 1000000 + lastT;
    const sec = lastT / 1000;
    const speakingNow = sec >= SPEECH_AT && (stopAt == null || sec < stopAt);
    if (speakingNow) {
      voiceVadOn = true; voiceVadEverOn = true; voiceVadEvidenceAt = window.__T; voiceVadOffAt = 0;
      voiceAudioLoudAt = window.__T; voiceRmsLoudAt = window.__T;
      voiceSpeechLike = true; voiceSpeechLikeAt = window.__T;
      voiceReadLiveAt = window.__T; voiceReadActiveAt = window.__T;
      voiceLastSpeechAt = window.__T;
      voiceReadMs += FRAME * duty; voiceVoicedMs += FRAME * duty;
    } else {
      voiceVadOn = false; voiceSpeechLike = false;
    }
    if (lastT >= 8500 && lastT % Math.round(batchSec * 1000) < FRAME) {
      const atWall = lastT - RTT;
      pending.push({ due: lastT, atWall });
    }
    silAcc += FRAME;
    if (silAcc >= SIL) { silAcc -= SIL; voiceSilenceCheck(); }
    while (pending.length && pending[0].due <= lastT) {
      const p = pending.shift();
      const a = charsAt(prevAtWall / 1000), b = charsAt(p.atWall / 1000);
      const chunk = norm.slice(a, b);
      if (chunk) {
        snap.v = norm.slice(0, b);
        voiceOnResult({
          transcript: chunk, snapshot: snap.v,
          atVoicedMs: Math.round(voiceReadMs), atReadMs: Math.round(voiceReadMs),
          atWallMs: 1000000 + Math.round(p.atWall),
          sliceVoicedMs: Math.round(4000 * duty), sliceReadMs: Math.round(4000 * duty),
        });
      }
      prevAtWall = p.atWall;
    }
    if (startHeadBehind != null && voiceAnchorCount === 1 && readHeadContentY === 0) {
      readHeadContentY = Math.max(0, voiceAnchorY - startHeadBehind * window.__perChar);
      voiceHeadFloor = readHeadContentY;
    }
    if (voiceAnchorCount >= 2) {
      voiceReaderAvgPxPerVs = window.__natural * paceOverrideX;
      voiceReaderRecentPxPerVs = window.__natural * paceOverrideX;
      voiceMeasuredPxPerVs = window.__natural * paceOverrideX;
    }
    let step = 0;
    if (playing) {
      step = voiceVadStep(FRAME / 1000, window.__endY);
      if (step > 0 || voiceStepReadingLive) {
        const bg = blankGapAhead(readHeadContentY);
        if (bg) {
          const blankCap = window.__natural * 2.2 * (FRAME / 1000);
          const toT = Math.max(0, voiceVadLoopTargetY - readHeadContentY);
          step = Math.min(bg.nextTop - readHeadContentY, Math.max(step, blankCap), toT);
        }
      }
      if (step < 0) step = 0;
      readHeadContentY += step;
      if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor; else voiceHeadFloor = readHeadContentY;
    }
    lastT += FRAME;
    if (Math.round(lastT / FRAME) % 30 === 0) {
      out.push({
        t: +(lastT / 1000).toFixed(1),
        head: +(voiceYToNormIndex(readHeadContentY) || 0).toFixed(1),
        reader: charsAt(stopAt == null ? lastT / 1000 : Math.min(lastT / 1000, stopAt)),
        avgX: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3),
        rateX: +(voiceSmoothedRate / window.__natural).toFixed(3),
        wallP: +((typeof voiceWallPacePxPerVs === 'number' ? voiceWallPacePxPerVs : 0) / window.__natural).toFixed(3),
        catchMul: voiceCatchMulNow, cn: voiceAnchorCount,
        asrNewAge: voiceAsrNewAt ? +((window.__T - voiceAsrNewAt) / 1000).toFixed(1) : -1,
        wallOn: window.__vdiag ? window.__vdiag.wallExtrapUsable : -1,
      });
    }
  }
  return { out, cn: voiceAnchorCount, avgX: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3) };
}, { seconds, cps, paceOverrideX, batchSec, duty, startHeadBehind, stopAt });

test.describe('r227 ASR 分批到达下的欠账收敛与停读安全', () => {
  test('r227-1 分批到达 6.5s + 读钟占空比 0.35 + 开场欠账 10 字：30s 内收敛 ≤3 字且不越冲', async ({ page }) => {
    await boot(page);
    const res = await SIM(page, { seconds: 40, cps: 3.0, paceOverrideX: 0.62, batchSec: 6.5, duty: 0.35, startHeadBehind: 10 });
    const at = (t) => res.out.reduce((best, o) => Math.abs(o.t - t) < Math.abs(best.t - t) ? o : best, res.out[0]);
    const o8 = at(8), o28 = at(28), o38 = at(38);
    const lag8 = o8.head - o8.reader, lag28 = o28.head - o28.reader, lag38 = o38.head - o38.reader;
    const maxLead = Math.max(...res.out.map(o => o.head - o.reader));
    console.log('r227-1', JSON.stringify({ lag8: +lag8.toFixed(1), lag28: +lag28.toFixed(1), lag38: +lag38.toFixed(1), maxLead: +maxLead.toFixed(1), avgX: res.avgX, wallP: o28.wallP, cn: res.cn }));
    expect(res.avgX).toBeGreaterThan(0);
    expect(o28.wallP).toBeGreaterThan(0.3);
    expect(lag8).toBeLessThan(-5);
    expect(Math.abs(lag28)).toBeLessThanOrEqual(3.0);
    expect(Math.abs(lag38)).toBeLessThanOrEqual(3.0);
    expect(maxLead).toBeLessThanOrEqual(4.0);
  });

  test('r227-2 朗读中 ASR 分批间隙墙钟外推保持可用；停读后不跑飞', async ({ page }) => {
    await boot(page);
    const res = await SIM(page, { seconds: 40, cps: 3.0, paceOverrideX: 0.62, batchSec: 6.5, duty: 0.35, startHeadBehind: null, stopAt: 30 });
    const mid = res.out.filter(o => o.t >= 10 && o.t < 28);
    const tail = res.out.filter(o => o.t >= 33 && o.t <= 40);
    const staleGaps = mid.filter(o => o.asrNewAge > 5.2);
    const gapMove = staleGaps.length > 1 ? staleGaps[staleGaps.length - 1].head - staleGaps[0].head : 0;
    const tailLags = tail.map(o => o.head - o.reader);
    const maxLead = Math.max(...tailLags);
    console.log('r227-2', JSON.stringify({ staleGapFrames: staleGaps.length, gapMove: +gapMove.toFixed(1), wallOnInGap: staleGaps.filter(o => o.wallOn === 1).length, tailMaxLead: +maxLead.toFixed(1), tailEndLag: +tailLags[tailLags.length - 1].toFixed(1) }));
    expect(staleGaps.length).toBeGreaterThanOrEqual(3);
    expect(gapMove).toBeGreaterThan(1.0); // ASR 分批间隙音频仍在读，光标继续推进
    expect(tailLags.length).toBeGreaterThan(5);
    expect(maxLead).toBeLessThanOrEqual(4.0);
  });
});
