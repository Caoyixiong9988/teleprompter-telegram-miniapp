// r225 E2E：0bed2e9f 重启实测（题尾停约 4s → 随后全程恒定落后约 10 字）
// 根因：重启后读钟占空比低（低增益/门限压死）→ 语速样本与 60s pace 窗被 readDutyLow 整批拒收
//   → voiceReaderAvgPxPerVs 长期为 0 → 语速带/领先刹车/追赶全失效，读钟轴外推又只补了
//   20%×RTT；光标落后读者一个 ASR 往返（≈3s×3字/秒≈9~10 字）且永不收敛。
// 覆盖两项（同一「pace 窗饿死」状态）：
//   r225-1 墙钟 pace 兜底：avgP=0 时用锚点 (atWall,y) 差分中位数封顶 rate + 墙钟补足 RTT 外推 →
//           光标贴读者（r224 基线：rate 按 natural 先验、外推只补读钟 20% → 恒定落后 5 字+）
//   r225-2 落后追赶用墙钟读者位置：开场欠 8 字时 r225 以墙钟 pace×档位追赶并逼近墙钟读者位置，
//           r224 基线 pace 为 0 不触发追赶、只按读钟目标慢爬
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R225_HTML || 'index.html')).href;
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
    state.scripts = [{ id: 'r225', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r225';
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

// 「pace 窗被饿死」仿真：人声在朗读（VAD/调制在线），但读钟只计 20% 墙钟（sliceReadMs=0.2×墙钟，
// 每片都触发 readDutyLow）→ 语速样本与 pace 窗全被拒、avgP=0；锚点按 3.0 字/秒前进、2.5s 后到达。
const SIM = async (page, { seconds, dutyPct, cps, startHeadBehind, record }) => page.evaluate(({ seconds, dutyPct, cps, startHeadBehind, record }) => {
  const norm = window.__norm, FRAME = 16.7, SIL = 250;
  const DUTY = dutyPct / 100;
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
      // 声学在线（低占空比读钟：每帧只按 DUTY 累计）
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
      // 开场欠账：头被摆在锚点之前 startHeadBehind 字
      readHeadContentY = Math.max(0, voiceAnchorY - startHeadBehind * window.__perChar);
      voiceHeadFloor = readHeadContentY;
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
    if (record && Math.round(lastT / FRAME) % 30 === 0) {
      out.push({
        t: +((lastT) / 1000).toFixed(1),
        head: +(voiceYToNormIndex(readHeadContentY) || 0).toFixed(1),
        reader: charsAt(lastT / 1000),
        anc: +(voiceYToNormIndex(voiceAnchorY) || 0).toFixed(1),
        avgP: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3),
        rateX: +(voiceSmoothedRate / window.__natural).toFixed(3),
        wallP: +((typeof voiceWallPacePxPerVs === 'number' ? voiceWallPacePxPerVs : 0) / window.__natural).toFixed(3),
        catchMul: voiceCatchMulNow,
        cn: voiceAnchorCount,
      });
    }
  }
  return { out, cn: voiceAnchorCount, avgX: +(voiceReaderAvgPxPerVs / window.__natural).toFixed(3), head: +(voiceYToNormIndex(readHeadContentY) || 0).toFixed(1) };
}, { seconds, dutyPct, cps, startHeadBehind, record });

test.describe('r225 重启低增益：墙钟 pace 兜底（pace 窗饿死）', () => {
  test('r225-1 pace 窗饿死（读钟 20% 占空比）时：锚点墙钟 pace 封顶 rate + 墙钟补足 RTT 外推 → 光标贴读者；r224 基线恒定落后', async ({ page }) => {
    await boot(page);
    const res = await SIM(page, { seconds: 30, dutyPct: 20, cps: 3.0, startHeadBehind: null, record: true });
    // 取 12~30s 稳态段（锚点/墙钟 pace 已成形）
    const stable = res.out.filter(o => o.t >= 12 && o.t <= 30);
    const lag = stable.map(o => o.head - o.reader);
    const meanLag = lag.reduce((a, b) => a + b, 0) / lag.length;
    const minLag = Math.min(...lag);
    console.log('r225-1', JSON.stringify({ meanLag: +meanLag.toFixed(2), minLag: +minLag.toFixed(2), avgX: res.avgX, cn: res.cn, wallP: stable.length ? stable[stable.length - 1].wallP : -1 }));
    // pace 窗被饿死：主 pace 恒为 0（两边都成立，测试前提）
    expect(res.avgX).toBe(0);
    // r225：墙钟 pace 成形（≈0.56×natural），光标稳态贴读者（|均值| ≤ 2.5 字，最低不低于 −3.5 字）
    expect(stable.length).toBeGreaterThan(4);
    expect(stable[stable.length - 1].wallP).toBeGreaterThan(0.3);
    expect(Math.abs(meanLag)).toBeLessThanOrEqual(2.5);
    expect(minLag).toBeGreaterThanOrEqual(-3.5);
  });

  test('r225-2 开场欠账 8 字：r225 按墙钟读者位置追赶（catchMul>1 且 6s 内收窄 ≥3 字）；r224 无 pace 不追', async ({ page }) => {
    await boot(page);
    const res = await SIM(page, { seconds: 24, dutyPct: 20, cps: 3.0, startHeadBehind: 8, record: true });
    const at = (t) => res.out.reduce((best, o) => Math.abs(o.t - t) < Math.abs(best.t - t) ? o : best, res.out[0]);
    const o8 = at(8), o14 = at(14), o20 = at(20);
    const lag8 = o8.head - o8.reader, lag14 = o14.head - o14.reader, lag20 = o20.head - o20.reader;
    console.log('r225-2', JSON.stringify({ lag8: +lag8.toFixed(2), lag14: +lag14.toFixed(2), lag20: +lag20.toFixed(2), catchAtMax: Math.max(...res.out.map(o => o.catchMul)), wallP: o20.wallP }));
    // r225：墙钟 pace 可用 → 追赶倍率激活，开场 8 字欠账在 6s 内明显收窄并进入 ±3.5 字
    expect(o20.wallP).toBeGreaterThan(0.3);
    expect((lag14 - lag8)).toBeGreaterThanOrEqual(3.0);
    expect(Math.abs(lag20)).toBeLessThanOrEqual(3.5);
  });
});
