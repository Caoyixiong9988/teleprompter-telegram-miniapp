// r223 E2E：两段重启后实测（b1d0dd52 / 47007aa7）
//   ① 题处停留 >10s 后朗读不立即启动、重读第一段才动
//   ② 此前落后 10~12 字，现在光标明显快于朗读速度
// 覆盖两项：
//   r223-1 追赶分档回调 + estReader 去 lift：滞后 1 字不追（r222：MID=0.5 即 1.25×），3 字 1.12×，6 字 1.30×
//   r223-2 内容证据破声学死锁：电平门限压死（读钟/发声增量为 0）时 ASR 连续转出可定位经文 →
//          门限乘数下调、锚点继续前进、读钟恢复、光标恢复跟随（r222：锚点停在题尾、光标冻在题首）
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R223_HTML || 'index.html')).href;
const SCRIPT = '圆觉经原文\n\n\n唐佛陀多罗译\n\n\n如是我闻，一时婆伽婆，入于神通大光明藏，三昧正受，一切如来光严住持，是诸众生，清净觉地，身心寂灭，平等本际，圆满十方，不二随顺，于不二境，现诸净土，与大菩萨摩诃萨十万人俱，其名曰，文殊师利菩萨，普贤菩萨，普眼菩萨，金刚藏菩萨，弥勒菩萨，清净慧菩萨，威德自在菩萨，辩音菩萨，净诸业障菩萨，普觉菩萨，圆觉菩萨，贤善首菩萨等，而为上首，与诸眷属，皆入三昧，同住如来平等法会。';

test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
});

async function boot(page, opts = {}) {
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.evaluate(({ SCRIPT, EVER_ON }) => {
    curLang = 'zh';
    state.scripts = [{ id: 'r223', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r223';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    window.__realNow = Date.now; Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = !!EVER_ON;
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
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
    window.__Y = (k) => voiceNormCharToY(k);
  }, { SCRIPT, EVER_ON: !!opts.everOn });
}

// 仿真 A：正常声学（rms 有朗读调制），读钟/发声增量均满额 —— 用于语速估计与追赶分档
async function simulate(page, { seconds, rmsAt, feeds, ticks = 100 }) {
  return page.evaluate(({ seconds, rmsAt, feeds, ticks }) => {
    const FRAME = 16.7, TICK = 120;
    let acc = 0, t = 0;
    const rmsFn = eval('(' + rmsAt + ')');
    const marks = [];
    const readAt = [];
    while (t < seconds * 1000) {
      window.__T = 1000000 + t;
      acc += FRAME;
      if (acc >= TICK) {
        acc -= TICK;
        const dtMs = Math.max(0, Math.min(300, window.__T - (voiceMeterLastAt || window.__T)));
        voiceMeterLastAt = window.__T;
        voiceMeterTick(rmsFn(t / 1000), window.__T, dtMs);
        readAt.push({ t: t, r: voiceReadMode ? voiceReadMs : voiceVoicedMs });
      }
      for (const f of feeds) {
        if (!f.done && t >= f.at * 1000) {
          f.done = true;
          const snap = f.snapshot != null ? f.snapshot : ((f.prevText ? f.prevText + ' ' : '') + (f.text || '')).trim();
          let rAt = readAt.length ? readAt[readAt.length - 1].r : 0;
          if (f.captureAt != null) {
            let best = null, bd = 1e9;
            for (const o of readAt) { const d = Math.abs(o.t - f.captureAt * 1000); if (d < bd) { bd = d; best = o.r; } }
            if (best != null) rAt = best;
          }
          voiceOnResult({
            transcript: f.text || '', snapshot: snap,
            atVoicedMs: voiceVoicedMs, atReadMs: Math.round(rAt),
            atWallMs: 1000000 + (f.captureAt != null ? f.captureAt : f.at) * 1000,
            sliceVoicedMs: f.sliceVoicedMs != null ? f.sliceVoicedMs : 4000,
            sliceReadMs: f.sliceReadMs != null ? f.sliceReadMs : 4000,
          });
          voiceAsrAt = window.__T;
        }
      }
      const step = voiceVadStep(FRAME / 1000, window.__endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      t += FRAME;
      if (marks.length === 0 || t >= marks.length * ticks) {
        marks.push({
          t: +(t / 1000).toFixed(1),
          head: +(voiceYToNormIndex(readHeadContentY) || 0).toFixed(1),
          measX: +(voiceMeasuredPxPerVs / window.__natural).toFixed(3),
          avgX: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3),
          recX: +(voiceReaderRecentPxPerVs / window.__natural).toFixed(3),
          rateX: +(voiceSmoothedRate / window.__natural).toFixed(3),
          catchMul: voiceCatchMulNow,
          cn: voiceAnchorCount,
        });
      }
    }
    const measSeries = [];
    return { marks, measX: +(voiceMeasuredPxPerVs / window.__natural).toFixed(3), avgX: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3), recX: +(voiceReaderRecentPxPerVs / window.__natural).toFixed(3), cn: voiceAnchorCount };
  }, { seconds, rmsAt, feeds, ticks });
}

test.describe('r223 重启后停顿启动 / 光标语速同步', () => {
  test('r223-1 追赶分档：真实滞后 1 字不追（r222：1.25×），3 字 1.12×，6 字 1.30×', async ({ page }) => {
    await boot(page, { everOn: true });
    const res = await page.evaluate(() => {
      const out = {};
      const perChar = window.__perChar, endY = window.__endY, nat = window.__natural;
      const rate = nat * 0.67;
      const tryLag = (lagChars, liftChars) => {
        const now = window.__T;
        const y25 = window.__Y(25);
        voiceAnchorCount = 3;
        voiceAnchorY = y25; voiceAnchorLiftPx = perChar * liftChars; voiceAnchorWallMs = now - 3000;
        voiceAnchorVoicedMs = 200000; voiceReadMs = 200000 + 3000; voiceReadMode = true;
        voiceReadActiveAt = now; voiceReadLiveAt = now; voiceReadRealAt = now;
        voiceMeasuredPxPerVs = rate; voiceSmoothedRate = rate;
        voiceReaderAvgPxPerVs = rate; voiceReaderRecentPxPerVs = rate;
        voiceAsrRttSamples = [2500, 2600]; voiceAsrAt = now; voiceAsrNewAt = now; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
        voiceVadOn = true; voiceVadEverOn = true; voiceAudioLoudAt = now; voiceRmsLoudAt = now; voiceVadConfirmed = true;
        voiceQuietSinceAt = 0; voiceMoveQuietSinceAt = 0; voiceSpeechLike = true; voiceSpeechLikeAt = now;
        voiceTargetProgress = 0.2; voiceVadTargetY = y25 + rate * 3 + perChar * liftChars;
        voiceCatchMulNow = 1;
        // 阅读头摆在「读者外推位置 − lagChars 字」
        readHeadContentY = y25 + rate * 3 - perChar * lagChars;
        voiceHeadFloor = readHeadContentY;
        window.__T = now + 16;
        voiceVadStep(0.016, endY);
        return voiceCatchMulNow;
      };
      window.__T = 1000000;
      out.lag1 = tryLag(1.0, 0);
      out.lag3 = tryLag(3.0, 0);
      out.lag6 = tryLag(6.0, 0);
      out.lag1lift = tryLag(1.0, 0.6);
      return out;
    });
    expect(res.lag1).toBe(1);
    expect(res.lag3).toBe(1.12);
    expect(res.lag6).toBe(1.30);
    expect(res.lag1lift).toBe(1.12); // 1.0 字真实滞后 + 0.6 字 lift 偏置 = 1.6 > MID(1.5)
  });

  test('r223-2 内容证据破声学死锁：低增益门限压死（发声/读钟增量为 0）时锚点仍推进、门限下调、光标恢复（r222：冻在题首）', async ({ page }) => {
    await boot(page, { everOn: false });
    const res = await page.evaluate(() => {
      const norm = window.__norm;
      const FRAME = 16.7, TICK = 120, SIL = 250;
      let acc = 0, silAcc = 0, t = 0;
      setPlaying(true);
      const caps = [1.2, 3.2, 5.2];
      for (let e = 9.2; e < 40; e += 4) caps.push(e);
      const CPS = 3.4;
      const charsAt = (s) => Math.min(norm.length, Math.floor(s * CPS));
      const pending = [];
      let k = 0, nextCap = caps[0];
      const snap = { v: '' };
      const marks = [];
      while (t < 30000) {
        window.__T = 1000000 + t;
        const sec = t / 1000;
        if (sec * 1000 >= nextCap * 1000) {
          const prevCap = k === 0 ? 0 : caps[k - 1];
          if (k < caps.length) {
            const text = norm.slice(charsAt(prevCap), charsAt(nextCap));
            pending.push({ due: (nextCap + 2.5) * 1000, text });
          }
          k++;
          nextCap = k < caps.length ? caps[k] : 1e9;
        }
        acc += FRAME;
        if (acc >= TICK) {
          acc -= TICK;
          const dtMs = Math.max(0, Math.min(300, window.__T - (voiceMeterLastAt || window.__T)));
          voiceMeterLastAt = window.__T;
          voiceMeterTick(0.003, window.__T, dtMs); // 恒定低电平：门限压死
        }
        silAcc += FRAME;
        if (silAcc >= SIL) { silAcc -= SIL; voiceSilenceCheck(); }
        while (pending.length && pending[0].due <= t) {
          const p = pending.shift();
          if (p.text) { snap.v = (snap.v + ' ' + p.text).trim(); }
          voiceOnResult({
            transcript: p.text, snapshot: snap.v,
            atVoicedMs: 0, atReadMs: 0, atWallMs: window.__T - 2500,
            sliceVoicedMs: 0, sliceReadMs: 0,
          });
          voiceAsrAt = window.__T;
        }
        let step = 0;
        if (playing) {
          step = voiceVadStep(FRAME / 1000, window.__endY);
          readHeadContentY += step;
          if (readHeadContentY > voiceHeadFloor) voiceHeadFloor = readHeadContentY;
        }
        t += FRAME;
        if (!marks.length || t >= marks.length * 2000) {
          marks.push({ t: +sec.toFixed(1), cn: voiceAnchorCount, scale: +voiceVadScale.toFixed(2), vad: voiceVadOn ? 1 : 0, play: playing ? 1 : 0,
            head: +(voiceYToNormIndex(readHeadContentY) || 0).toFixed(1), anc: +(voiceYToNormIndex(voiceAnchorY) || 0).toFixed(1) });
        }
      }
      return { marks, cn: voiceAnchorCount, scale: +voiceVadScale.toFixed(2), head: +(voiceYToNormIndex(readHeadContentY) || 0).toFixed(1), anc: +(voiceYToNormIndex(voiceAnchorY) || 0).toFixed(1) };
    });
    expect(res.cn).toBeGreaterThanOrEqual(3);
    expect(res.scale).toBeLessThanOrEqual(0.4);
    expect(res.anc).toBeGreaterThanOrEqual(20);
    expect(res.head).toBeGreaterThanOrEqual(15);
  });
});
