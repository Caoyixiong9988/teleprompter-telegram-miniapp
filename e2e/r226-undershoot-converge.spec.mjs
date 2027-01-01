// r226 E2E：620863185025825b04a6d761b51f7185（关机重启后，题尾停 4~5s → 随后恒落后 8~12 字）
// 构造真机「主 pace 窗已成形但偏低（读钟占空比/样本稀释）+ 墙钟 pace 正常（真实读者速度）+ 开场欠账 10 字」
// 的结构条件，验证欠账能否在稳态收敛：
//   r226-1 追赶步长上限 paceRefNow 与 paceRef0 统一口径（纳入墙钟 pace）+ 稳态欠账收敛上限
//          0.05× → 0.12×rate（稳定起锚≥3 且确认发声），开场 10 字欠账在 20s 内收敛到 ≤3 字。
//   r226-2 墙钟目标全程参与（不再要求主 pace 为 0）：目标外推按墙钟秒 × 墙钟 pace 补足 ASR 往返，
//          不因主 pace 成形而退回读钟轴，稳态不越冲（maxLead ≤4 字）。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R226_HTML || 'index.html')).href;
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
    state.scripts = [{ id: 'r226', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r226';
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

// 主 pace 偏低但非零仿真：读钟按 25% 占空比累计；主 pace 稳定在 paceOverrideX×natural
// （模拟重启后被占空比稀释/样本拉低的读钟口径 pace），而墙钟 pace 由锚点 (atWallMs,y) 差分自然成形。
const SIM = async (page, { seconds, cps, paceOverrideX, startHeadBehind }) => page.evaluate(({ seconds, cps, paceOverrideX, startHeadBehind }) => {
  const norm = window.__norm, FRAME = 16.7, SIL = 250, DUTY = 0.25;
  setPlaying(true);
  const caps = [1.2, 3.2, 5.2];
  for (let e = 9.2; e < seconds + 8; e += 4) caps.push(e);
  const SPEECH_AT = 0.5;
  const charsAt = (s) => Math.max(0, Math.min(norm.length, Math.floor(Math.max(0, s - SPEECH_AT) * cps)));
  const pending = [];
  let k = 0, nextCap = caps[0], silAcc = 0, lastT = 0;
  const snap = { v: '' };
  const out = [];
  while (lastT < seconds * 1000) {
    window.__T = 1000000 + lastT;
    const sec = lastT / 1000;
    if (sec >= SPEECH_AT) {
      voiceVadOn = true; voiceVadEverOn = true; voiceVadEvidenceAt = window.__T; voiceVadOffAt = 0;
      voiceAudioLoudAt = window.__T; voiceRmsLoudAt = window.__T;
      voiceSpeechLike = true; voiceSpeechLikeAt = window.__T;
      voiceReadLiveAt = window.__T; voiceReadActiveAt = window.__T;
      voiceReadMs += FRAME * DUTY; voiceVoicedMs += FRAME * DUTY;
    }
    if (sec * 1000 >= nextCap * 1000) {
      const prevCap = k === 0 ? 0 : caps[k - 1];
      if (k < caps.length && sec >= SPEECH_AT) {
        const text = norm.slice(charsAt(prevCap), charsAt(nextCap));
        pending.push({ due: (nextCap + 2.5) * 1000, text, capEnd: nextCap });
      }
      k++;
      nextCap = k < caps.length ? caps[k] : 1e9;
    }
    silAcc += FRAME;
    if (silAcc >= SIL) { silAcc -= SIL; voiceSilenceCheck(); }
    while (pending.length && pending[0].due <= lastT) {
      const p = pending.shift();
      if (p.text) snap.v = (snap.v + ' ' + p.text).trim();
      voiceOnResult({
        transcript: p.text, snapshot: snap.v,
        atVoicedMs: Math.round(voiceReadMs), atReadMs: Math.round(voiceReadMs),
        atWallMs: 1000000 + Math.round(p.capEnd * 1000),
        sliceVoicedMs: Math.round(4000 * DUTY), sliceReadMs: Math.round(4000 * DUTY),
      });
      voiceAsrAt = window.__T;
    }
    if (startHeadBehind != null && voiceAnchorCount === 1 && readHeadContentY === 0) {
      readHeadContentY = Math.max(0, voiceAnchorY - startHeadBehind * window.__perChar);
      voiceHeadFloor = readHeadContentY;
    }
    // 主 pace 窗已成形但偏低（真机重启后读钟口径样本被稀释）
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
        reader: charsAt(lastT / 1000),
        anc: +(voiceYToNormIndex(voiceAnchorY) || 0).toFixed(1),
        avgX: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3),
        rateX: +(voiceSmoothedRate / window.__natural).toFixed(3),
        wallP: +((typeof voiceWallPacePxPerVs === 'number' ? voiceWallPacePxPerVs : 0) / window.__natural).toFixed(3),
        catchMul: voiceCatchMulNow,
        cn: voiceAnchorCount,
      });
    }
  }
  return { out, cn: voiceAnchorCount, avgX: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3) };
}, { seconds, cps, paceOverrideX, startHeadBehind });

test.describe('r226 重启后开场欠账收敛（主 pace 偏低 + 墙钟 pace 正常）', () => {
  test('r226-1 开场落后 10 字：墙钟 pace 纳入追赶上限 + 稳态收敛 0.12× → 20s 内收敛到 ≤3 字；r225 基线收敛过慢', async ({ page }) => {
    await boot(page);
    const res = await SIM(page, { seconds: 30, cps: 3.0, paceOverrideX: 0.62, startHeadBehind: 10 });
    const at = (t) => res.out.reduce((best, o) => Math.abs(o.t - t) < Math.abs(best.t - t) ? o : best, res.out[0]);
    const o8 = at(8), o14 = at(14), o20 = at(20), o28 = at(28);
    const lag8 = o8.head - o8.reader, lag14 = o14.head - o14.reader, lag20 = o20.head - o20.reader, lag28 = o28.head - o28.reader;
    const maxLead = Math.max(...res.out.map(o => o.head - o.reader));
    console.log('r226-1', JSON.stringify({ lag8: +lag8.toFixed(1), lag14: +lag14.toFixed(1), lag20: +lag20.toFixed(1), lag28: +lag28.toFixed(1), maxLead: +maxLead.toFixed(1), avgX: res.avgX, wallP: o20.wallP, cn: res.cn }));
    expect(o20.wallP).toBeGreaterThan(0.3);
    expect(res.avgX).toBeGreaterThan(0); // 主 pace 已成形（r225 墙钟兜底「avg<=0」不再成立）
    expect(lag8).toBeLessThan(-5);       // 开场确有欠账
    expect(Math.abs(lag20)).toBeLessThanOrEqual(3.0);
    expect(Math.abs(lag28)).toBeLessThanOrEqual(3.0);
    expect(maxLead).toBeLessThanOrEqual(4.0);
  });

  test('r226-2 主 pace 成形后墙钟目标不撤：锚点后目标按墙钟秒×墙钟 pace 补足 RTT，稳态不越冲', async ({ page }) => {
    await boot(page);
    const res = await SIM(page, { seconds: 30, cps: 3.0, paceOverrideX: 0.62, startHeadBehind: null });
    const stable = res.out.filter(o => o.t >= 12 && o.t <= 30);
    const lags = stable.map(o => o.head - o.reader);
    const meanLag = lags.reduce((a, b) => a + b, 0) / lags.length;
    const maxLead = Math.max(...lags), minLag = Math.min(...lags);
    console.log('r226-2', JSON.stringify({ meanLag: +meanLag.toFixed(2), minLag: +minLag.toFixed(2), maxLead: +maxLead.toFixed(2), avgX: res.avgX, wallP: stable[stable.length - 1].wallP, cn: res.cn }));
    expect(stable.length).toBeGreaterThan(4);
    expect(res.avgX).toBeGreaterThan(0);
    expect(stable[stable.length - 1].wallP).toBeGreaterThan(0.3);
    expect(Math.abs(meanLag)).toBeLessThanOrEqual(2.5);
    expect(minLag).toBeGreaterThanOrEqual(-3.5);
    expect(maxLead).toBeLessThanOrEqual(4.0);
  });
});
