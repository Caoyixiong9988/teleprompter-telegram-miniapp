// r217：真机 f93bc08d（4分57秒）长段连续文字光标加速 / 偈语短句段恢复
//   根因：锚点/pace/领先刹车/光标全部把「归一化字符比例」线性乘 endY（每字固定 endY/normLen），
//   但真实排版每字占像素随段落形态变化——长段排满 ≈10.4~10.9px/字（线性式偏快 13~18%），
//   偈语夹空行 ≈13.8px/字（偏慢 11%）→ 长段越读越超前、偈语段相对放慢。
//   r217 新增 voiceNormLayoutMap/voiceNormCharToY/voiceProgressToY/voiceYToNormIndex，
//   锚点、pace、目标、收尾全部走真实排版像素；pace 滑窗区间按结束时刻筛 + 朗读墙钟。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R217_HTML || 'index.html')).href;

// 长段连续文字 + 偈语短句（句间空行）+ 长段：覆盖真机两种排版形态
const PARA = '文殊师利菩萨汝今谛听当为汝说善男子一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中花及第二月善男子空实无华病者妄执由妄执故非唯惑此虚空自性亦复迷彼实华生处由此妄有轮转生死故名无明善男子此无明者非实有体如梦中人梦时非无及至于醒了无所得如众空华灭于虚空不可说言有定灭处何以故无生处故一切众生于无生中妄见生灭是故说名轮转生死';
const GATHA = '一切诸如来　皆因于幻灭\n\n幻灭亦非灭　非幻亦非生\n\n若能知幻者　是人即见佛\n\n知幻即离幻　离幻即觉知\n\n亦无渐次法　方便亦如是';
const SCRIPT = '圆觉经　文殊章\n\n' + PARA + '\n\n' + GATHA + '\n\n' + PARA;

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
    state.scripts = [{ id: 'r217', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r217';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    const realNow = Date.now;
    window.__restoreNow = () => { Date.now = realNow; };
    Date.now = () => window.__T;
    window.__SCRIPT = SCRIPT;
    window.__norm = voiceNorm(SCRIPT);
    window.__endY = readEndContentY();
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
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
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    playing = false; lastTs = null;
  }, SCRIPT);
}

test('r217-1 排版映射：长段每字像素<线性、偈语空行段>线性；progress→Y 可逆且单调', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(({ PARA, GATHA }) => {
    const m = voiceNormLayoutMap();
    const N = window.__norm.length, endY = window.__endY;
    const raw = window.__SCRIPT;
    // 找长段中段与偈语中段的归一化字符下标
    const normAll = window.__norm;
    const idxOf = (s) => normAll.indexOf(voiceNorm(s)) + Math.floor(voiceNorm(s).length / 2);
    const kPara = idxOf(PARA.slice(100, 200));
    const kGatha = idxOf(GATHA.slice(-25)) + 4; // 偈语段靠后，前面已跨过多处空行
    const pPara = (kPara + 0.5) / N, pGatha = (kGatha + 0.5) / N;
    if (!m) return { ok: false, reason: 'no map' };
    const yPara = voiceProgressToY(pPara, endY), linPara = pPara * endY;
    const yGatha = voiceProgressToY(pGatha, endY), linGatha = pGatha * endY;
    // ppc 对比：按相邻行 top 差（真实行距，含空行带）/ 本行字数
    const ppcAt = (i) => {
      const cnt = m.counts[i];
      if (!(cnt > 0)) return 0;
      const pitch = i + 1 < m.counts.length ? (m.tops[i + 1] - m.tops[i]) : m.heights[i];
      return pitch / cnt;
    };
    let paraPpc = 0, paraCnt = 0, gathaPpc = 0, gathaCnt = 0;
    for (let i = 0; i < m.counts.length; i++){
      const p = ppcAt(i);
      if (!(p > 0)) continue;
      if (Math.abs(m.cum[i] - kPara) < 60){ paraPpc += p; paraCnt++; }
      if (Math.abs(m.cum[i] - kGatha) < 40){ gathaPpc += p; gathaCnt++; }
    }
    paraPpc = paraCnt ? paraPpc / paraCnt : 0;
    gathaPpc = gathaCnt ? gathaPpc / gathaCnt : 0;
    // 单调 + 往返（charToY 为 span 空间；往返用 progress→Y→字数，均在 [0,endY]）
    let mono = true, prev = -999999, maxRt = 0;
    for (let k = 0; k <= N; k += 7){
      const y = voiceProgressToY(k / N, endY);
      if (!(y >= prev - 0.001)) mono = false;
      prev = y;
      const back = voiceYToNormIndex(y);
      if (back == null) { maxRt = 999; break; }
      maxRt = Math.max(maxRt, Math.abs(back - k));
    }
    return { ok: true, N, endY, perChar: window.__perChar, mlen: m.len,
      yPara, linPara, yGatha, linGatha, paraPpc, gathaPpc, mono, maxRt,
      y0: voiceProgressToY(0, endY), y1: voiceProgressToY(1, endY) };
  }, { PARA, GATHA });
  expect(r.ok, '排版映射缓存必须可用').toBe(true);
  expect(r.mlen, '映射归一化字数必须等于 voiceNorm 字数').toBe(r.N);
  expect(r.y0).toBe(0);
  expect(r.y1).toBeCloseTo(r.endY, 0);
  expect(r.yPara, '长段（每字占 px 小）进度→Y 必须小于线性式').toBeLessThan(r.linPara - 10);
  expect(r.yGatha, '偈语空行段（每字占 px 大）进度→Y 必须大于线性式').toBeGreaterThan(r.linGatha + 5);
  expect(r.paraPpc, '长段行内每字像素显著小于线性 perChar').toBeLessThan(r.perChar * 0.97);
  expect(r.gathaPpc, '偈语段行内每字像素显著大于线性 perChar').toBeGreaterThan(r.perChar * 1.05);
  expect(r.mono, 'voiceNormCharToY 必须单调不减').toBe(true);
  expect(r.maxRt, 'progress→Y→字数 往返误差 ≤2 字').toBeLessThanOrEqual(2.5);
});

test('r217-2 长段连续朗读：光标视觉位置跟随真实排版，不随字数线性超前（r216 基线必然超前）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    // 简化真实链路：每 2s 来一片锚点（字符步进 = 该时刻实际朗读字数），锚点间用 voiceVadStep 外推
    const norm = window.__norm, endY = window.__endY, T0 = Date.now();
    // 独立构建行映射（不依赖被测新函数，r216 基线也能跑出真实行为）
    const rawTxt = readTokensText || '';
    const cTops = [], cHeights = [], cCounts = [];
    for (let i = 0; i < readLines.length; i++){
      const ln = readLines[i];
      const a = readTokens[ln.start], b = readTokens[ln.end];
      const cs = a && typeof a.charStart === 'number' ? a.charStart : 0;
      const ce = b && typeof b.charEnd === 'number' ? b.charEnd : cs;
      let seg = ce > cs ? rawTxt.slice(cs, ce) : '';
      seg = seg ? seg.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') : '';
      cTops.push(ln.top); cHeights.push(ln.height > 0 ? ln.height : 1); cCounts.push(seg.length);
    }
    // 归一化到 [0,endY]（首行顶=0、末行底=endY），与产品口径同构
    const cTop0 = cTops.length ? cTops[0] : 0;
    const cLastBot = cTops.length ? cTops[cTops.length - 1] + cHeights[cHeights.length - 1] : 1;
    const cSpan = Math.max(1, cLastBot - cTop0);
    const cSc = endY / cSpan;
    for (let i = 0; i < cTops.length; i++){ cTops[i] = Math.max(0, cTops[i] - cTop0) * cSc; cHeights[i] = cHeights[i] * cSc; }
    const yOfChar = (k) => {
      let acc = 0;
      for (let i = 0; i < cCounts.length; i++){
        const c = cCounts[i];
        if (k < acc + c + 0.5){
          const frac = c > 0 ? Math.max(0, Math.min(1, (k - acc) / c)) : 0;
          return cTops[i] + frac * cHeights[i];
        }
        acc += c;
      }
      return endY;
    };
    const CHARS_PER_SEC = 4.0;
    const DU = 2000; // ASR 片间隔
    let anchorIdx = 0, nextAt = T0 + DU, lastAnchorAt = T0;
    const samples = [];
    // 预热：首个锚点
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0;
    for (let step = 1; step <= 60 * 50; step++){
      const now = T0 + step * 20;
      window.__T = now;
      Date.now = () => now;
      // 发声态（连续朗读）
      voiceVadOn = true; voiceVadOffAt = 0;
      voiceAudioLoudAt = now; voiceRmsLoudAt = now; voiceSpeechLike = true; voiceSpeechLikeAt = now; voiceSpeechLikeCount = 3;
      voiceReadActiveAt = now; voiceReadLiveAt = now; voiceVoicedMs += 20; voiceReadMs += 20;
      voiceAsrAt = now - 1000;
      if (now >= nextAt){
        nextAt += DU;
        const endIdx = Math.min(norm.length, Math.floor((now - T0) / 1000 * CHARS_PER_SEC));
        if (endIdx > anchorIdx){
          const chunk = norm.slice(anchorIdx, endIdx);
          anchorIdx = endIdx;
          voiceCloudText = norm.slice(0, endIdx);
          voiceOnResult({ transcript: chunk, snapshot: voiceCloudText,
            atVoicedMs: voiceVoicedMs, atReadMs: voiceReadMs, atWallMs: now,
            sliceVoicedMs: DU, sliceReadMs: DU });
          voiceAsrNewAt = now; voiceHasResult = true;
        }
      }
      // 20ms 外推一帧
      if (voiceAnchorCount > 0 && readHeadContentY < 0){ readHeadContentY = voiceAnchorY; voiceHeadFloor = voiceAnchorY; }
      const y = voiceVadStep(0.02, endY);
      readHeadContentY = Math.max(readHeadContentY + y, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      if (step % 50 === 0){ // 每秒采样
        const trueChar = (now - T0) / 1000 * CHARS_PER_SEC;
        const t = (now - T0) / 1000;
        const headChar = (function(){ let acc = 0; for (let i = 0; i < cCounts.length; i++){ const c = cCounts[i]; if (readHeadContentY < cTops[i] + cHeights[i]){ return acc + (c ? (readHeadContentY - cTops[i]) / cHeights[i] * c : 0); } acc += c; } return norm.length; })();
        samples.push({ t, trueChar, lead: headChar - trueChar,
          headY: readHeadContentY, trueY: yOfChar(trueChar), anchors: voiceAnchorCount,
          rateX: voiceSmoothedRate / window.__natural, paceX: voiceReaderAvgPxPerVs / window.__natural });
      }
    }
    return { samples, normLen: norm.length };
  });
  // 取 15s~45s（首锚点/加速稳定后、长段仍在继续）的样本
  const mid = r.samples.filter(s => s.t >= 15 && s.t <= 45);
  expect(mid.length).toBeGreaterThan(20);
  const maxLead = Math.max(...mid.map(s => s.lead));
  const minLead = Math.min(...mid.map(s => s.lead));
  const maxAbsPx = Math.max(...mid.map(s => Math.abs(s.headY - s.trueY)));
  // 日志便于诊断
  console.log('r217-2 mid lead chars:', minLead.toFixed(1), '..', maxLead.toFixed(1), 'maxAbsPx', maxAbsPx.toFixed(1),
    'last:', JSON.stringify(mid[mid.length - 1]));
  expect(maxLead, '长段连续朗读光标相对真实位置不得持续超前（>6字即加速）').toBeLessThanOrEqual(6);
  expect(minLead, '长段连续朗读光标不得持续落后（>15字）').toBeGreaterThanOrEqual(-15);
});
