// r209 E2E：真机 d7eeba00 视频（重启后复测：1 分钟后光标持续过快 / 换段落后一开口就高速走完一大段 /
//   速度以上一次为基准递推）。
// 根因：时间轴 voiceVoicedMs 只在 VAD 判定发声时累计，而 VAD 占空比随重启后 AGC/门限漂移
//   （0.75 → 0.95）；08 语速样本 inst = Δ位置/Δ发声时长 被占空比抬高、滑窗中位数锁住高样本，
//   再叠加 1.15~1.5 倍追赶与 0.2×rate 收敛项 → 光标以 1.3~1.7× 朗读语速推进；停顿后 ASR 空串/
//   幻觉让「证据陈旧」把外推压在 2s，光标冻在锚点附近，下一片真锚点回来再猛追一段。
// 修法：朗读墙钟 voiceReadMs（只计朗读、桥接 900ms 字间停顿，与 VAD 占空比无关）+ 追赶倍率收紧；
//   切片带回 atReadMs 后自动切到墙钟时间轴（旧夹具不传 atReadMs → 旧语义不变）。
// 用例直接驱动 index.html 的真实 voiceMeterTick / voiceOnResult / voiceVadStep。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R209_HTML || process.env.R201_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说时文殊师利菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中华及第二月善男子空实无华病者妄执由妄执故非唯惑此虚空自性亦复迷彼实华生处由此妄有轮转生死故名无明';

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
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0; voiceAnchorLiftPx = 0;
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

/* 仿真：真实 voiceMeterTick / voiceVadStep + 4s 切片（带 atReadMs）+ 1.5s ASR 延迟。
   segs: [[t0, t1, 字/秒], ...] 朗读段（段间视为停顿）；rmsAt: 字符串表达式 (s, segs) => rms；
   切片在 caps（默认 3.2/5.2/9.2/13.2…）结束，到达时刻 = cap + 1.5s。 */
async function simulate(page, { seconds, segs, rmsAt, sliceCaps, latency = 1.5 }){
  return page.evaluate(({ seconds, segs, rmsAt, sliceCaps, latency }) => {
    const FRAME = 16.7, TICK = 120;
    const endY = window.__endY, perChar = window.__perChar, norm = window.__norm;
    const rmsFn = eval('(' + rmsAt + ')');
    function trueCharsAt(sec){
      let c = 0;
      for (const [a, b, cps] of segs){
        if (sec <= a) break;
        c += cps * (Math.min(sec, b) - a);
      }
      return c;
    }
    const caps = sliceCaps || (() => { const a = [3.2, 5.2]; for (let t = 9.2; t <= seconds; t += 4) a.push(t); return a; })();
    const slices = caps.map(cap => ({ cap, at: cap + latency, pos: Math.floor(trueCharsAt(cap)), sent: false, vAtCap: null, rAtCap: null }));
    let acc = 0, t = 0, sentPos = 0, prevV = 0, prevR = 0;
    const samples = [];
    while (t < seconds * 1000){
      window.__mockNow = 1000000 + t;
      const sec = t / 1000;
      for (const s of slices){
        if (s.vAtCap == null && sec >= s.cap){ s.vAtCap = voiceVoicedMs; s.rAtCap = voiceReadMs; }
      }
      acc += FRAME;
      if (acc >= TICK){
        acc -= TICK;
        const nowT = window.__mockNow;
        const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
        voiceMeterLastAt = nowT;
        voiceMeterTick(rmsFn(sec, segs), nowT, dtMs);
      }
      for (const s of slices){
        if (!s.sent && sec >= s.at){
          s.sent = true;
          if (s.pos > sentPos){
            const chunk = norm.slice(sentPos, s.pos);
            const snap = norm.slice(0, s.pos);
            sentPos = s.pos;
            const sliceReadMs = Math.max(0, s.rAtCap - prevR);
            prevR = s.rAtCap;
            voiceOnResult({
              transcript: chunk, snapshot: snap,
              atVoicedMs: s.vAtCap, atReadMs: s.rAtCap,
              atWallMs: 1000000 + s.cap * 1000,
              sliceVoicedMs: Math.max(0, s.vAtCap - prevV),
              sliceReadMs: sliceReadMs,
            });
            prevV = s.vAtCap;
          }
        }
      }
      const step = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      t += FRAME;
      if (samples.length === 0 || t - samples[samples.length - 1].tMs >= 500){
        samples.push({
          tMs: t,
          t: +(t / 1000).toFixed(1),
          h: +(readHeadContentY / perChar).toFixed(2),
          tr: +trueCharsAt(t / 1000).toFixed(2),
          v: Math.round(voiceVoicedMs), r: Math.round(voiceReadMs),
          rate: +(voiceSmoothedRate / perChar).toFixed(2),
          meas: voiceMeasuredPxPerVs > 0 ? +(voiceMeasuredPxPerVs / perChar).toFixed(2) : 0,
          cnt: voiceAnchorCount, rm: voiceReadMode ? 1 : 0,
        });
      }
    }
    return {
      samples, readMode: voiceReadMode, cnt: voiceAnchorCount, readMs: Math.round(voiceReadMs), voicedMs: Math.round(voiceVoicedMs),
      head: +(readHeadContentY / perChar).toFixed(2), anchor: +(voiceAnchorY / perChar).toFixed(2),
      meas: voiceMeasuredPxPerVs > 0 ? +(voiceMeasuredPxPerVs / perChar).toFixed(2) : 0,
      smooth: +(voiceSmoothedRate / perChar).toFixed(2),
      cps: +(window.__natural / perChar).toFixed(2),
    };
  }, { seconds, segs, rmsAt, sliceCaps, latency });
}

// 音节起伏（4Hz）：rms 在 mean±amp 之间摆动，复核语音调制判据（duty/flux/turns）
const SYL = '(s) => 0.022 + 0.016 * Math.sin(2 * Math.PI * 4 * s)';
// 低占空比：每 1.2s 只在前 0.6s 出声（后 0.6s 掉到静音），900ms 桥接窗内仍算在读，但 voiced 明显少计
const LOW_DUTY = '(s) => ((s % 1.2) < 0.6 ? 0.022 + 0.016 * Math.sin(2 * Math.PI * 4 * s) : 0.0004)';
// 静音（停顿）
const SILENT = '(s) => 0.0004';
// 读/停分段：segs 段内出声，段间静音
const SEG_RMS = '(s, segs) => { for (const [a, b] of segs){ if (s >= a && s <= b) return 0.022 + 0.016 * Math.sin(2 * Math.PI * 4 * s); } return 0.0004; }';
const stamp = '(s, segs) => 0.022 + 0.016 * Math.cos(2 * Math.PI * 4 * s)';
/* 采样点 t 带 ~+1ms/样本 漂移（16.7ms 帧 → 500ms 间隔），按最近点取 */
function pick(samples, tt){ let best = null; for (const s of samples){ if (!best || Math.abs(s.t - tt) < Math.abs(best.t - tt)) best = s; } return best; }

test('r209-1 朗读墙钟与 VAD 占空比无关：占空比 1.0 vs 0.65，实测语速/光标速度都≈真实 4.0 字/秒', async ({ page }) => {
  await boot(page);
  const segs = [[0.2, 28.2, 4.0]];
  const full = await simulate(page, { seconds: 30, segs, rmsAt: SYL });
  await boot(page);
  const low = await simulate(page, { seconds: 30, segs, rmsAt: LOW_DUTY });
  for (const r of [full, low]){
    expect(r.readMode, '切片带 atReadMs 后必须启用朗读墙钟时间轴').toBe(true);
    expect(r.cnt, '应有 ≥5 个锚点').toBeGreaterThanOrEqual(5);
  }
  // ① 两场景的「发声累计」确实差出占空比（证明夹具制造了不同的 VAD 占空比）
  expect(full.voicedMs, `全占空比 voiced=${full.voicedMs} 应明显高于低占空比 ${low.voicedMs}`)
    .toBeGreaterThan(low.voicedMs * 1.12);
  // ② 朗读墙钟对两者几乎相同（≈真实朗读 28s，桥接 600ms 字间停顿）
  expect(Math.abs(full.readMs - low.readMs), `两场景朗读墙钟应几乎一致（${full.readMs} vs ${low.readMs}ms）`)
    .toBeLessThan(1500);
  // ③ 实测语速：旧版按 voiced 当分母（低占空比 → 4.0/0.77≈5.2 字/秒），现在都应≈4.0
  for (const [name, r] of [['全占空比', full], ['低占空比', low]]){
    expect(r.meas, `${name}实测语速 ${r.meas} 字/秒应≈4.0（占空比不再放大 inst）`).toBeGreaterThanOrEqual(3.5);
    expect(r.meas, `${name}实测语速 ${r.meas} 字/秒应≈4.0`).toBeLessThanOrEqual(4.5);
  }
  // ④ 末段 8s 光标平均速度（读墙钟稳态）与真实朗读一致
  for (const [name, r] of [['全占空比', full], ['低占空比', low]]){
    const a = pick(r.samples, 20), b = pick(r.samples, 28);
    const speed = (b.h - a.h) / 8;
    expect(speed, `${name}末段光标速度 ${speed.toFixed(2)} 字/秒应≈真实 4.0（旧版低占空比 >5）`).toBeGreaterThanOrEqual(3.3);
    expect(speed, `${name}末段光标速度 ${speed.toFixed(2)} 字/秒应≤4.5`).toBeLessThanOrEqual(4.6);
    expect(Math.abs(b.h - b.tr), `${name} 28s 光标 ${b.h} 应贴近真实朗读 ${b.tr}（±6 字）`).toBeLessThanOrEqual(6);
  }
});

test('r209-2 不棘轮：先 5 字/秒快读 12s 再降到 3 字/秒，语速与光标随朗读降到真实节奏', async ({ page }) => {
  await boot(page);
  const segs = [[0.2, 12.2, 5.0], [12.2, 34.0, 3.0]];
  const r = await simulate(page, { seconds: 34, segs, rmsAt: SEG_RMS });
  expect(r.readMode).toBe(true);
  // 减速后 3~4 片样本（≈12s）内语速必须落到新节奏，不得停在快读段或 1.25×natural
  expect(r.meas, `末段实测语速 ${r.meas} 字/秒应≈3.0（旧版被滑窗/追赶锁在 5+）`).toBeLessThanOrEqual(3.7);
  expect(r.meas, `末段实测语速 ${r.meas} 字/秒不应塌到 3.0 以下太多`).toBeGreaterThanOrEqual(2.5);
  const a = pick(r.samples, 24), b = pick(r.samples, 33);
  const speed = (b.h - a.h) / 9;
  expect(speed, `快读→慢读后末段光标速度 ${speed.toFixed(2)} 字/秒应≈3.0`).toBeLessThanOrEqual(3.6);
  // r210：快读段（5 字/秒）留下的领先（22s 时 +12.8 字 ≈ 2 行）在慢读段被「等朗读追上」
  //   消耗掉——约 24~28s 光标暂停约 3s 等真值追平，24~33s 平均速度 1.87（r209 旧版靠滞后
  //   补偿栅栏继续外推，lead 不回落、平均 2.35）。这是有意的：领先只能在后续朗读里被消化，
  //   不能靠再按 5 字/秒外推去追。要求「仍在推进（≥1.6）」且 33s 已与朗读位置对齐（±4 字）。
  expect(speed, `快读→慢读后末段光标速度 ${speed.toFixed(2)} 字/秒应≥1.6（消化领先期的平均速度）`).toBeGreaterThanOrEqual(1.6);
  // 不得为了降速把光标甩在朗读位置后面
  expect(b.h - b.tr, `33s 落后 ${(b.tr - b.h).toFixed(1)} 字应 ≤ 8`).toBeGreaterThanOrEqual(-8);
  expect(Math.abs(b.h - b.tr), `33s 光标 ${b.h} 应与朗读位置 ${b.tr} 对齐（±4 字）`).toBeLessThanOrEqual(4);
});

test('r209-3 停顿不累计时间轴：停顿期光标不走、续读不「一开口冲一大段」', async ({ page }) => {
  await boot(page);
  const segs = [[0.2, 12.2, 4.0], [15.8, 32.0, 4.0]];
  const r = await simulate(page, { seconds: 32, segs, rmsAt: SEG_RMS });
  expect(r.readMode).toBe(true);
  const s12 = pick(r.samples, 12.5);
  const s156 = pick(r.samples, 15.5);
  const s18 = pick(r.samples, 18);
  // ① 停顿 3s 内：读墙钟只允许 900ms 桥接，光标最多再走 ~1s 朗读量
  const readGain = (s156.r - s12.r) / 1000;
  expect(readGain, `停顿 3s 期间读墙钟只应增加 ≤1.2s（实际 ${readGain.toFixed(2)}s）`).toBeLessThanOrEqual(1.2);
  const pauseMove = s156.h - s12.h;
  expect(pauseMove, `停顿期间光标只走 ${pauseMove.toFixed(1)} 字（应 ≤ 5，旧版靠外推/噪声持续走）`).toBeLessThanOrEqual(5);
  // ② 续读 2.2s：不得「一开口高速走完一大段」——增量应接近真实 4 字/秒×2.2s
  const resumeMove = s18.h - s156.h;
  expect(resumeMove, `续读 2.5s 光标走 ${resumeMove.toFixed(1)} 字（应 ≤ 12，旧版 1.5× 追赶可冲 15+）`).toBeLessThanOrEqual(12.5);
  expect(resumeMove, `续读 2.5s 光标走 ${resumeMove.toFixed(1)} 字（应 ≥ 5，不能冻住）`).toBeGreaterThanOrEqual(5);
  // ③ 停顿后光标仍在朗读位置附近（不是甩在原地等锚点）
  expect(s156.h - s156.tr, `停顿末光标 ${s156.h} 与真实停顿位置 ${s156.tr} 偏差应 ≤ 8 字`).toBeGreaterThanOrEqual(-8);
});

test('r209-4 朗读墙钟只计朗读：900ms 桥接字间停顿，真停读 >900ms 停计（不再被残留调制窗续期）', async ({ page }) => {
  await boot(page);
  // 用真实 voiceMeterTick 单独验证墙钟累计（不经 voiceOnResult）
  // 0~4s 连续朗读；4~7s 静音（3s，桥接 900ms 后应停计）；7~11s 朗读
  const w = await page.evaluate(({ SYL, SILENT }) => {
    const syl = eval('(' + SYL + ')'), sil = eval('(' + SILENT + ')');
    window.__mockNow = 1000000;
    let t = 0, last = 0;
    const out = {};
    while (t <= 11000){
      window.__mockNow = 1000000 + t;
      const sec = t / 1000;
      if (t - last >= 120){
        const dtMs = Math.max(0, Math.min(300, window.__mockNow - (voiceMeterLastAt || window.__mockNow)));
        voiceMeterLastAt = window.__mockNow; last = t;
        const speaking = (sec >= 0.5 && sec < 4.0) || (sec >= 7.0 && sec < 11.0);
        voiceMeterTick(speaking ? syl(sec) : sil(sec), window.__mockNow, dtMs);
      }
      if (!out.at5 && t >= 5000) out.at5 = Math.round(voiceReadMs);
      if (!out.at6 && t >= 6000) out.at6 = Math.round(voiceReadMs);
      if (!out.at65 && t >= 6500) out.at65 = Math.round(voiceReadMs);
      if (!out.at105 && t >= 10500) out.at105 = Math.round(voiceReadMs);
      t += 16.7;
    }
    out.voiced10 = Math.round(voiceVoicedMs);
    return out;
  }, { SYL, SILENT });
  // 0.5~4s 读 3.5s + 调制窗/桥接 ~0.9~1.2s → at5 应在 [3.6, 5.4]s（r210：调制判据多留 ~150~230ms）
  expect(w.at5, `5s 时读墙钟 ${w.at5}ms 应≈3.5s+0.9s 桥接`).toBeGreaterThanOrEqual(3600);
  expect(w.at5, `5s 时读墙钟 ${w.at5}ms 应≤ 5.4s`).toBeLessThanOrEqual(5400);
  expect(w.at6, `6s 时读墙钟 ${w.at6}ms 应≤ 5.4s（真停读后已停计）`).toBeLessThanOrEqual(5400);
  // 6~6.5s 仍在静音中（桥接已过）：at6.5 应≈at6（停计，仅容 1 帧 80ms 抖动）
  expect(w.at65 - w.at6, `静音期间读墙钟应停计（实际多计 ${w.at65 - w.at6}ms）`).toBeLessThanOrEqual(80);
  // 7~10.5s 读 3.5s → at10.5 ≈ at6.5 + 3.5s
  expect(w.at105 - w.at65, `续读 3.5s 读墙钟应 +3500±400ms（实际 ${w.at105 - w.at65}）`).toBeGreaterThanOrEqual(3100);
  expect(w.at105 - w.at65).toBeLessThanOrEqual(3900);
});
