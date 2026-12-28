// r206 E2E：关机重启后「开头停在题尾 8 秒」+「朗读中光标多次冲快、领先 3~4 行」
// 真机 43ecb267（141s，圆觉经）：① 5~13s 高亮钉在题尾「文」字不动（真值已到 24 字）；
// ② 102~114s 光标稳定领先 26~35 字（3~4 行）后靠用户停顿才被赶上。
// 根因：① 自适应噪声底被朗读谷值污染 → gateOn 钉死 0.02、gateOff=floor×1.8 倒挂高于
//        gateOn → sustained/朗读式调制双双失效、ASR 又连片幻觉 → 外推冻结在旧锚点；
//       ② 稳态外推速率长期贴 1.25×natural（VAD 发声时长少计 → 实测语速偏高），
//        每分钟比真实朗读快 1.5~2.3 行，而只增栅栏使超额永不回收。
// 用例驱动 index.html 真实 voiceMeterTick / voiceOnResult / voiceVadStep / voiceSpeechLikeUpdate。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R201_HTML || 'index.html')).href;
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
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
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
    window.__cps = window.__natural / window.__perChar; // 自然语速（字/秒）
  }, SCRIPT);
}

/* 统一仿真：
   - speech 段：音节级起伏的调制电平（4.2Hz 主峰 + 1.3Hz 包络），模拟真实朗读；
   - breath 段：恒定 0.14 高电平（r202/r204 实测呼吸声量级）；
   - silence 段：0。
   - ASR：切片结束时刻 captureEnds，延迟 latency 秒到达；片内转写 = 该片内真实读到的字
     （全在停顿里的片返回空串，跨停顿片只含停顿后读到的字）。
   逐秒记录：光标字位、锚点字位、盲态、语音调制、playing。 */
async function simulate(page, { seconds, segments, captureEnds, latency, emptyCaps, gain, forceMeasured, cpsScale }){
  return page.evaluate(({ seconds, segments, captureEnds, latency, emptyCaps, gain, forceMeasured, cpsScale }) => {
    const FRAME = 16.7, TICK = 120, SILENCE_CHECK = 250;
    const endY = window.__endY, norm = window.__norm, perChar = window.__perChar;
    const cps = window.__cps * (cpsScale || 1);
    const GAIN = gain == null ? 0.13 : gain;
    if (forceMeasured){ voiceMeasuredPxPerVs = window.__natural * forceMeasured; voiceSmoothedRate = voiceMeasuredPxPerVs; }
    // 真实朗读位置（字）：只在 speech 段按自然语速前进
    const posAt = (t) => {
      let acc = 0;
      for (const s of segments){
        if (s.kind !== 'speech') continue;
        if (t <= s.a) break;
        acc += (Math.min(t, s.b) - s.a) * cps;
      }
      return Math.min(norm.length - 1, acc);
    };
    const rmsAt = (t) => {
      for (const s of segments){
        if (t >= s.a && t < s.b){
          if (s.kind === 'breath') return 0.14;
          if (s.kind === 'speech'){
            const m = 0.5 + 0.5 * Math.sin(2 * Math.PI * t * 4.2);
            const env = 0.6 + 0.4 * Math.sin(2 * Math.PI * t * 1.3);
            return 0.004 + GAIN * m * env;
          }
          return 0;
        }
      }
      return 0;
    };
    // 切片：到达前记录采集结束时的 voiceVoicedMs
    const slices = captureEnds.map((c) => ({
      cap: c, at: c + latency, voicedAtCap: 0, text: '',
      inPause: !segments.some(s => s.kind === 'speech' && c > s.a + 0.05 && c <= s.b),
    }));
    const feeds = [];
    let acc = 0, t = 0, lastSil = -1000;
    const marks = {};
    const prevSlicePos = { p: 0 };
    while (t < seconds * 1000){
      window.__mockNow = 1000000 + t;
      const sec = t / 1000;
      // 切片采集结束：记录该时刻发声时长与片内文本
      for (const s of slices){
        if (!s.voicedAtCap && sec >= s.cap){
          s.voicedAtCap = voiceVoicedMs;
          const p0 = posAt(Math.max(0, s.cap - 4)), p1 = posAt(s.cap);
          const forcedEmpty = (emptyCaps || []).some((c) => Math.abs(c - s.cap) < 0.01);
          s.text = (s.inPause || forcedEmpty) ? '' : norm.slice(Math.floor(p0), Math.floor(p1));
        }
      }
      // 到达：写入累计文本后喂 voiceOnResult
      for (const s of slices){
        if (!s.done && sec >= s.at){
          s.done = true;
          if (s.text) voiceCloudText = (voiceCloudText + ' ' + s.text).trim();
          voiceOnResult({
            transcript: s.text,
            snapshot: voiceCloudText || '',
            atVoicedMs: s.voicedAtCap,
            atWallMs: 1000000 + s.cap * 1000,
          });
        }
      }
      acc += FRAME;
      if (acc >= TICK){
        acc -= TICK;
        const nowT = window.__mockNow;
        const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
        voiceMeterLastAt = nowT;
        voiceMeterTick(rmsAt(sec), nowT, dtMs);
      }
      if (sec * 1000 - lastSil >= SILENCE_CHECK){
        lastSil = sec * 1000;
        voiceSilenceCheck();
      }
      // 与真实 loop 一致：只有 playing 时才步进
      if (playing){
        const step = voiceVadStep(FRAME / 1000, endY);
        readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
        voiceHeadFloor = readHeadContentY;
      }
      t += FRAME;
      const s = Math.round(t / 500) / 2; // 0.5s 粒度
      if (Math.abs(t - s * 1000) < FRAME){
        marks[s] = {
          h: +(readHeadContentY / perChar).toFixed(1),
          a: +(voiceAnchorY / perChar).toFixed(1),
          p: +posAt(s).toFixed(1),
          blind: voiceAsrBlindNow, sp: voiceSpeechLike, playing: !!playing,
          quiet: !!voiceQuietSinceAt,
          v: Math.round(voiceVoicedMs), vad: !!voiceVadOn,
          av: Math.round(voiceAnchorVoicedMs),
          loud: Math.round(voiceAudioLoudAt - 1000000),
          go: +voiceVadGateOff.toFixed(4), sus: voiceVadSustain, conf: !!voiceVadConfirmed,
          rate: +(voiceSmoothedRate / perChar).toFixed(2),
          tgt: +(voiceVadTargetY / perChar).toFixed(1),
        };
      }
    }
    return { marks, voicedMs: Math.round(voiceVoicedMs), natural: window.__natural, perChar: perChar, cps: cps };
  }, { seconds, segments, captureEnds, latency, emptyCaps, gain, forceMeasured, cpsScale });
}


const SLICES = [1.2, 5.2, 9.2, 13.2, 17.2, 21.2, 25.2, 29.2, 33.2];

test.describe('r206 起始冻结 + 稳态超速', () => {
  test('低增益朗读（关机重启 AGC 未稳）：门限不得倒挂、噪声底不得被谷值顶高、光标持续推进', async ({ page }) => {
    await boot(page);
    const out = await simulate(page, {
      seconds: 24,
      segments: [{ kind: 'speech', a: 0, b: 24 }],
      captureEnds: SLICES,
      latency: 2.2,
      gain: 0.03,
    });
    const m = out.marks;
    const gate = await page.evaluate(() => ({ on: voiceVadGateOn, off: voiceVadGateOff, floor: voiceNoiseFloor }));
    expect(gate.off, `gateOff ${gate.off} 必须 <= gateOn ${gate.on}×0.9（滞回不得倒挂）`).toBeLessThanOrEqual(gate.on * 0.9 + 1e-6);
    expect(gate.floor, `噪声底 ${gate.floor} 不得被朗读谷值顶到人声量级`).toBeLessThanOrEqual(0.012);
    expect(out.voicedMs, `24s 连续朗读只累计了 ${out.voicedMs}ms 发声时长`).toBeGreaterThan(14000);
    expect(m[12].h, `12s 时光标 ${m[12].h} 应 >= 30 字（真值 ~${m[12].p}）`).toBeGreaterThan(30);
    expect(m[23].h, `23s 时光标 ${m[23].h} 不得落后真值 ${m[23].p} 超过 1 行`).toBeGreaterThan(m[23].p - 8);
  });

  test('首锚点落在题尾 + 连续两片空转写（ASR 幻觉）：光标不得钉死 8 秒', async ({ page }) => {
    await boot(page);
    const out = await simulate(page, {
      seconds: 22,
      segments: [{ kind: 'speech', a: 0, b: 22 }],
      captureEnds: [1.2, 5.2, 9.2, 13.2, 17.2, 21.2],
      latency: 2.2,
      emptyCaps: [5.2, 9.2],
    });
    const m = out.marks;
    expect(m[8].h - m[4].h, `首锚点后 4~8s 光标只走了 ${m[8].h - m[4].h} 字（旧版钉死 0）`).toBeGreaterThan(8);
    expect(m[13].h - m[8].h, `8~13s 空转写期间光标只走了 ${m[13].h - m[8].h} 字`).toBeGreaterThan(12);
    expect(m[21].h, `21s 光标 ${m[21].h} 应跟上真值 ${m[21].p}`).toBeGreaterThan(m[21].p - 10);
  });

  test('慢读 + 低增益：实测语速不得被顶到上限、光标不得持续超前（领先 3~4 行回归）', async ({ page }) => {
    await boot(page);
    // 慢读者（3.6 字/秒 = 0.8×natural）+ 关机重启 AGC 未稳（人声 0.01~0.03）。
    // 旧版：噪声底被朗读谷值顶高 → gateOff 倒挂 → sustained 失效 → voiceVoicedMs 少计
    // → 实测语速被顶到 1.25×natural（5.63 字/秒）→ 每分钟多走 1.5~2.3 行（真机 100~114s +15→+35 字）。
    // 现在：噪声底不污染 + 滞回不倒挂 → voicedMs 计全 → 实测语速回落到真实语速。
    await page.evaluate(() => { voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; });
    const out = await simulate(page, {
      seconds: 26,
      segments: [{ kind: 'speech', a: 0, b: 26 }],
      captureEnds: SLICES,
      latency: 2.2,
      gain: 0.03,
      cpsScale: 0.8,
    });
    const m = out.marks;
    if (process.env.R206_DEBUG) console.log(JSON.stringify(m));
    // 稳态外推速率（20s 后已追平首锚点欠账）必须贴近真实语速，不得被顶到 1.25× 上限
    expect(m[20].rate, `20s 稳态速率 ${m[20].rate} 字/秒 不得高于真实语速 ${out.cps.toFixed(2)}×1.15`).toBeLessThanOrEqual(out.cps * 1.15);
    expect(m[20].rate, `20s 稳态速率 ${m[20].rate} 字/秒 不得低于真实语速 ${out.cps.toFixed(2)}×0.85`).toBeGreaterThanOrEqual(out.cps * 0.85);
    // 24s 时不得领先 / 落后真值超过 1 行（真机 100~114s 领先 26~35 字回归）
    expect(m[24].h, `24s 光标 ${m[24].h} 领先真值 ${m[24].p}（应 ≤1 行）`).toBeLessThanOrEqual(m[24].p + 8);
    expect(m[24].h, `24s 光标 ${m[24].h} 落后真值 ${m[24].p}（应 ≤1 行）`).toBeGreaterThanOrEqual(m[24].p - 8);
  });

  test('朗读式调制判据用相对门限：低增益朗读判真、恒定噪声/键盘脉冲判假', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => {
      const run = (hist, floor, gate) => {
        voiceRmsHistory = hist.slice();
        voiceNoiseFloor = floor;
        return voiceSpeechLikeUpdate(gate);
      };
      return {
        lowGainRead: run([0.004, 0.03, 0.006, 0.028, 0.005, 0.026], 0.0025, 0.03),
        constNoise: run([0.014, 0.0142, 0.0139, 0.0141, 0.014, 0.0138], 0.014, 0.03),
        keyboard: run([0.004, 0.004, 0.09, 0.004, 0.004, 0.004], 0.003, 0.02),
        breath: run([0.14, 0.14, 0.14, 0.14, 0.14, 0.14], 0.004, 0.02),
      };
    });
    expect(r.lowGainRead, '低增益但明显高于噪声底的朗读应判真').toBe(true);
    expect(r.constNoise, '恒定噪声（无起伏）必须判假').toBe(false);
    expect(r.keyboard, '键盘稀疏脉冲必须判假').toBe(false);
    expect(r.breath, '恒定呼吸声必须判假').toBe(false);
  });
});
