// r210 E2E：真机 a360b8ef 视频（关机重启后复测）
//   ① 正文起始位置光标停留过长（9~15s 冻 6 秒）
//   ② 加速已改善但 1 分钟后仍 3 次（77/95~96/114s），光标速度显式高于朗读节奏
//   ③ 朗读停止后光标仍向前移动两行多（音频 100.3~106.0s 静音，高亮 100→102s +54.6px）
// 根因与修法（与本用例一一对应）：
//   ① 空片置盲/迟到滞后锚点把目标钉回旧栅栏 → voiceReadLiveAt 电平豁免盲态 + voiceReadLiveAt 读墙钟
//      + sliceReadMs 口径 + voiceAnchorLiftPx 滞后补偿（封顶 2s×rate）；
//   ② 语速平滑按秒限速（升 0.35/s、降 1.5/s）、长基线夹限 1.08、锚点追赶 1.12；
//   ③ 运动停闸 VOICE_MOVE_QUIET_MS=650（电平静音即停步），不再靠 900ms 桥接尾推。
// 用例直接驱动 index.html 的真实 voiceMeterTick / voiceOnResult / voiceVadStep。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R210_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说来诸菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中华及第二月';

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
    window.__mockNow = 1000000;
    Date.now = () => window.__mockNow;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = false; voiceAudioMeterReady = false;
    voiceVadOn = false; voiceVadEverOn = false;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__mockNow;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRateWindow = [];
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceReadMs = 0; voiceReadMode = false; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceStartAt = window.__mockNow;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    playing = false;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

/* 仿真：真实 meter + 4s 切片（1.5s 延迟）+ 可选滞后锚点 + 可选朗读结束时刻。
   anchorLagChars：锚点文本停在真值前 N 字（仿真 Whisper 对同音字/重复句的定位滞后）。 */
async function simulate(page, { seconds, segs, anchorLagChars = 0, sliceCaps }){
  return page.evaluate(({ seconds, segs, anchorLagChars, sliceCaps }) => {
    const FRAME = 16.7, TICK = 120, LAT = 1500;
    const endY = window.__endY, perChar = window.__perChar, norm = window.__norm;
    function trueCharsAt(sec){
      let c = 0;
      for (const [a, b, cps] of segs){
        if (sec <= a) break;
        c += cps * (Math.min(sec, b) - a);
      }
      return c;
    }
    function speakingAt(sec){ for (const [a, b] of segs){ if (sec >= a && sec <= b) return true; } return false; }
    const caps = sliceCaps || (() => { const a = [3.2, 5.2]; for (let t = 9.2; t <= seconds; t += 4) a.push(t); return a; })();
    const slices = caps.map(cap => ({ cap, at: cap + LAT / 1000, sent: false, vAtCap: null, rAtCap: null }));
    const marks = {};
    let acc = 0, t = 0, sentPos = 0, prevV = 0, prevR = 0;
    while (t < seconds * 1000){
      window.__mockNow = 1000000 + t;
      const sec = t / 1000;
      for (const s of slices){
        if (s.vAtCap == null && sec >= s.cap){ s.vAtCap = voiceVoicedMs; s.rAtCap = voiceReadMs; }
      }
      acc += FRAME;
      while (acc >= TICK){
        acc -= TICK;
        const nowT = window.__mockNow;
        const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
        voiceMeterLastAt = nowT;
        const rms = speakingAt(sec) ? (0.022 + 0.016 * Math.sin(2 * Math.PI * 4 * sec)) : 0.0004;
        voiceMeterTick(rms, nowT, dtMs);
      }
      for (const s of slices){
        if (!s.sent && sec >= s.at){
          s.sent = true;
          const pos = Math.max(0, Math.min(norm.length, Math.floor(trueCharsAt(s.cap) - anchorLagChars)));
          if (pos > sentPos){
            const chunk = norm.slice(sentPos, pos);
            const snap = norm.slice(0, pos);
            sentPos = pos;
            const sliceReadMs = Math.max(0, s.rAtCap - prevR);
            prevR = s.rAtCap;
            voiceOnResult({
              transcript: chunk, snapshot: snap,
              atVoicedMs: s.vAtCap, atReadMs: s.rAtCap,
              atWallMs: 1000000 + s.cap * 1000,
              sliceVoicedMs: Math.max(0, s.vAtCap - prevV), sliceReadMs: sliceReadMs,
            });
            prevV = s.vAtCap;
          } else {
            const sliceReadMs = Math.max(0, s.rAtCap - prevR);
            prevR = s.rAtCap;
            voiceOnResult({
              transcript: '', snapshot: '', atVoicedMs: s.vAtCap, atReadMs: s.rAtCap,
              atWallMs: 1000000 + s.cap * 1000,
              sliceVoicedMs: Math.max(0, s.vAtCap - prevV), sliceReadMs: sliceReadMs,
            });
            prevV = s.vAtCap;
          }
        }
      }
      // 真实播放态：起声后即进入跟随推进（step 自身在无声/停闸时返回 0）
      if (voiceVadOn && !playing) playing = true;
      {
        const step = voiceVadStep(FRAME / 1000, endY);
        readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
        voiceHeadFloor = readHeadContentY;
      }
      t += FRAME;
      const s2 = Math.round(t / 500) / 2;
      if (Math.abs(t - s2 * 1000) < FRAME){
        marks[s2] = {
          h: +(readHeadContentY / perChar).toFixed(2),
          tr: +trueCharsAt(s2).toFixed(2),
          tgt: +(voiceVadTargetY / perChar).toFixed(2),
          a: +(voiceAnchorY / perChar).toFixed(2),
          lift: +(voiceAnchorLiftPx / perChar).toFixed(2),
          rate: +(voiceSmoothedRate / perChar).toFixed(2),
          r: Math.round(voiceReadMs), bl: voiceAsrBlindNow,
          pl: !!playing, cnt: voiceAnchorCount,
        };
      }
    }
    return { marks: marks, head: +(readHeadContentY / perChar).toFixed(2), readMs: Math.round(voiceReadMs), cnt: voiceAnchorCount };
  }, { seconds, segs, anchorLagChars, sliceCaps });
}

test('r210-1 起始不冻结：锚点滞后 4 字（同音字/重复句误定位）时 8~20s 光标持续推进，滞后补偿不越 2s×rate', async ({ page }) => {
  await boot(page);
  const r = await simulate(page, { seconds: 22, segs: [[0.2, 21.8, 4.0]], anchorLagChars: 4 });
  // ① 8~20s 任意 2s 窗口都不得冻结（旧版每片滞后锚点冻 δ/rate 秒，视频起始 9~15s 冻 6s）
  const stalls = [];
  for (let t = 8; t <= 18; t += 2){
    const a = r.marks[t], b = r.marks[t + 2];
    const d = b.h - a.h;
    if (d < 3.5) stalls.push(`${t}~${t + 2}s +${d.toFixed(1)}字`);
  }
  expect(stalls.join(' | '), `8~20s 不得出现 ≥2s 冻结（实测：${stalls.join(' | ') || '无'}）`).toBe('');
  // ② 22s 光标应贴近朗读位置（锚点本带 4 字滞后，限制 ±12 字内）
  expect(Math.abs(r.marks[22].h - r.marks[22].tr), `22s 光标 ${r.marks[22].h} 应贴近真实 ${r.marks[22].tr}（±12 字）`).toBeLessThanOrEqual(12);
  // ③ 滞后补偿量 ≤ 2s×rate（封顶 2s，不能再把滞后锚点当永久领先）
  const lifts = Object.values(r.marks).filter(m => m.lift > 0);
  for (const m of lifts){
    expect(m.lift, `${m.h}s 滞后补偿 ${m.lift} 字应 ≤ 2s×rate(${(2 * m.rate).toFixed(1)})`).toBeLessThanOrEqual(2 * Math.max(m.rate, 1) + 0.6);
  }
});

test('r210-2 停读后不漂移：电平静音 650ms 内停步，一行以内收尾，不再「停读后走两行」', async ({ page }) => {
  await boot(page);
  const r = await simulate(page, { seconds: 14, segs: [[0.2, 6.2, 4.0]], sliceCaps: [3.2, 5.2, 7.2] });
  const s6 = r.marks[6.0], s10 = r.marks[10], s14 = r.marks[14];
  // 朗读在 6.2s 停止；6.0→7.0 允许按 650ms 停闸 + 一帧尾音收尾（≤4.8 字 ≈ 0.8 行），7s 后必须完全静止
  // r217：目标/锚点改走真实排版像素（该段每字 px 与线性 perChar 差约 0.5%），漂移由 4.4→4.6 字，
  // 阈值 4.5→4.8 重标；旧版（≥5~7 字）仍被拦下，回归判据不放宽语义。
  expect(s6.h, `朗读 6s 光标应已推进（实际 ${s6.h} 字，防用例空跑）`).toBeGreaterThan(10);
  const h7 = r.marks[7].h;
  expect(h7 - s6.h, `停读后 6.0→7.0s 漂移 ${(h7 - s6.h).toFixed(1)} 字（应 ≤4.8，旧版 ≥5~7 字/一行半）`).toBeLessThanOrEqual(4.8);
  expect(s10.h - h7, `7~10s 光标应已静止（实际 +${(s10.h - h7).toFixed(1)} 字）`).toBeLessThanOrEqual(0.5);
  expect(s14.h - s10.h, `10~14s 光标应保持静止（实际 +${(s14.h - s10.h).toFixed(1)} 字）`).toBeLessThanOrEqual(0.3);
  // 读墙钟在停读后也停计（900ms 桥接后）
  expect(r.marks[14].r - r.marks[8].r, `停读后读墙钟应停计（实际 +${r.marks[14].r - r.marks[8].r}ms）`).toBeLessThanOrEqual(120);
});

test('r210-3 平滑语速按秒限速：升速 ≤0.4/s、降速 ≤1.6/s，单个偏快样本不再瞬时把 rate 顶到上限', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, endY = window.__endY, natural = window.__natural, perSecN = natural / perChar;
    const setup = () => {
      voiceFollowing = true; playing = true; voiceMeterAlive = true; voiceVadOn = true; voiceVadEverOn = true;
      voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = Date.now(); voiceAsrNewAt = Date.now();
      voiceAsrBlindNow = false; voiceQuietSinceAt = 0; voiceVadTargetY = 0;
      voiceSpeechLike = false; voiceSpeechLikeAt = 0;
      voiceAnchorCount = 3; voiceAnchorY = perChar * 100; voiceAnchorVoicedMs = 4000; voiceVoicedMs = 4000;
      voiceAnchorUpdatedAt = Date.now(); readHeadContentY = perChar * 95; voiceHeadFloor = readHeadContentY;
      voiceRateLongPx = 0; voiceAnchorLiftPx = 0;
    };
    const dt = 1 / 60;
    // 升：measured 直接给 1.25×natural，跑 1s（r214 P1 硬闸已收到 1.15×，measured 被夹到 1.15）
    setup(); voiceSmoothedRate = natural; voiceMeasuredPxPerVs = natural * 1.25;
    for (let i = 0; i < 60; i++){ voiceVadStep(dt, endY); readHeadContentY = perChar * 95; }
    const rise1 = voiceSmoothedRate / natural;
    // 降：measured 掉到 0.5×natural，跑 0.5s
    voiceMeasuredPxPerVs = natural * 0.5;
    for (let i = 0; i < 30; i++){ voiceVadStep(dt, endY); readHeadContentY = perChar * 95; }
    const fall05 = voiceSmoothedRate / natural;
    playing = false; voiceFollowing = false; setVoiceFollowingView(false);
    return { rise1: +rise1.toFixed(3), fall05: +fall05.toFixed(3) };
  });
  // 1s 升：exp(0.35)=1.419，但受 r214 P1 的 1.15× 硬闸封顶
  expect(r.rise1, `1s 升速倍率 ${r.rise1} 应 ≤1.17（r214 P1 上限 1.15；旧版 20%/帧 80ms 即顶格）`).toBeLessThanOrEqual(1.17);
  expect(r.rise1, `1s 升速倍率 ${r.rise1} 应 ≥1.14（仍能收敛到快读的带内上限）`).toBeGreaterThanOrEqual(1.14);
  // 0.5s 降：exp(-1.5*0.5)=0.472
  expect(r.fall05, `0.5s 降速倍率 ${r.fall05} 应 ≥0.40（慢读能快速回落）`).toBeGreaterThanOrEqual(0.40);
  expect(r.fall05, `0.5s 降速倍率 ${r.fall05} 应 ≤0.60`).toBeLessThanOrEqual(0.60);
});

test('r210-4 空片不立即置盲：电平/读墙钟确认仍在朗读时，空转写不清目标、不钉旧锚点', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, now = window.__mockNow;
    voiceMeterAlive = true; voiceVadEverOn = true; voiceVadOn = true; voiceReadMode = true;
    voiceReadMs = 8000; voiceReadRealAt = now - 50; voiceReadRealMs = 8000; voiceReadLiveAt = now - 50;
    voiceAudioLoudAt = now; voiceRmsLoudAt = now; voiceVadEvidenceAt = now;
    voiceAnchorCount = 2; voiceAnchorY = perChar * 40; voiceAnchorVoicedMs = 5000;
    voiceSmoothedRate = window.__natural; voiceMeasuredPxPerVs = window.__natural;
    voiceAsrBlindNow = false; voiceAsrNoEvCount = 0; voiceVadTargetY = perChar * 42;
    readHeadContentY = perChar * 36; voiceHeadFloor = readHeadContentY;
    voiceOnResult({ transcript: '', snapshot: '', atVoicedMs: 8000, atReadMs: 8000, atWallMs: now, sliceVoicedMs: 0, sliceReadMs: 400 });
    const blindAfterEmpty = voiceAsrBlindNow;
    const step = voiceVadStep(0.05, window.__endY);
    return { blindAfterEmpty: !!blindAfterEmpty, step: +(step / perChar).toFixed(2), tgt: +(voiceVadTargetY / perChar).toFixed(1) };
  });
  expect(r.blindAfterEmpty, '有声学在读证据时一片空转写不得立即置盲（旧版 !finalText.trim() 直接置盲 → 起始 6s 冻结）').toBe(false);
  expect(r.step, '盲态不成立时目标继续外推，光标应有位移').toBeGreaterThan(0);
  expect(r.tgt, '目标不得被钉回旧锚点（40 字附近）').toBeGreaterThan(42);
});

test('r210-5 sliceReadMs 口径：VAD 占空比漂移致 sliceVoicedMs=0 但读墙钟走了 600ms → 该片仍可信、锚点推进', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const perChar = window.__perChar, norm = window.__norm, now = window.__mockNow;
    const A = 40;
    voiceAnchorCount = 1; voiceAnchorY = perChar * A; voiceAnchorVoicedMs = 8000; voiceVoicedMs = 12000;
    voiceTargetProgress = A / norm.length; voiceProgressRatio = voiceTargetProgress;
    voiceMeterAlive = true; voiceVadEverOn = true;
    voiceAudioLoudAt = now - 5000; // 距最近人声 5s（>900ms 静音窗），旧判据据此整片拒收
    voiceLastNorm = norm.slice(0, A);
    const txt = norm.slice(70, 86);
    // 真实发声被 VAD 门限漂移整片漏计（sliceVoicedMs=0），但读墙钟在采集期走了 600ms
    voiceOnResult({ transcript: txt, snapshot: norm.slice(0, 86), atVoicedMs: 9000, atReadMs: 12000, atWallMs: now, sliceVoicedMs: 0, sliceReadMs: 600 });
    const afterReadOk = { a: +(voiceAnchorY / perChar).toFixed(1), cnt: voiceAnchorCount };
    // 对照：读墙钟也没走（真空片）→ 仍拒收（r208 语义保持）
    voiceOnResult({ transcript: norm.slice(90, 106), snapshot: norm.slice(0, 106), atVoicedMs: 9500, atReadMs: 12000, atWallMs: now, sliceVoicedMs: 0, sliceReadMs: 0 });
    const afterSilent = { a: +(voiceAnchorY / perChar).toFixed(1), cnt: voiceAnchorCount };
    return { A: A, afterReadOk: afterReadOk, afterSilent: afterSilent };
  });
  expect(r.afterReadOk.a, '读墙钟口径达标的切片应正常锚定（旧版 sliceVoicedMs=0 被当静音幻觉丢弃 → 起始不推进）').toBeGreaterThan(70);
  expect(r.afterReadOk.cnt, '锚点数应 +1').toBe(2);
  expect(r.afterSilent.a, '真空片（voiced=0 且 read=0）仍必须拒收，不得被幻觉串带偏').toBeCloseTo(r.afterReadOk.a, 1);
  expect(r.afterSilent.cnt, '真空片不计锚点').toBe(2);
});
