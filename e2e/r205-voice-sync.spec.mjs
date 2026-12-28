// r205 E2E：停顿/换气/续读时的光标同步（朗读式语音调制解除盲态、不得冻结后跳行）
// 真机 a6688f15：每次 >2.6s 停顿后，r204 的停读闭锁把真声电平一并挡在门外 →
// 续读后光标冻结 4~7s（等下一片 ASR），随后在播放态已退出时被锚点单帧瞬移 30~60 字（≈2~4 行）。
// 用例直接驱动 index.html 的真实函数 voiceMeterTick / voiceOnResult / voiceVadStep / voiceSilenceCheck，
// 用「音节级起伏的调制电平」模拟真实朗读，用「恒定高电平」模拟呼吸声。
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
async function simulate(page, { seconds, segments, captureEnds, latency, emptyCaps }){
  return page.evaluate(({ seconds, segments, captureEnds, latency, emptyCaps }) => {
    const FRAME = 16.7, TICK = 120, SILENCE_CHECK = 250;
    const endY = window.__endY, norm = window.__norm, perChar = window.__perChar;
    const cps = window.__cps;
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
            return 0.004 + 0.13 * m * env;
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
  }, { seconds, segments, captureEnds, latency, emptyCaps });
}

const SLICES = [1.2, 5.2, 9.2, 13.2, 17.2, 21.2, 25.2, 29.2, 33.2];

test.describe('r205 停顿/续读光标同步', () => {
  test('真声停顿 6s 后续读：1.5s 内恢复推进、不跳行、不滞后', async ({ page }) => {
    await boot(page);
    const out = await simulate(page, {
      seconds: 30,
      segments: [
        { kind: 'speech', a: 0, b: 10 },
        { kind: 'silence', a: 10, b: 16 },
        { kind: 'speech', a: 16, b: 30 },
      ],
      captureEnds: SLICES,
      latency: 2.2,
    });
    const m = out.marks;
    if (process.env.R205_DEBUG) console.log(JSON.stringify(m));
    // 停顿期间（12.6s 闭锁后）光标不得再走
    expect(m[15].h - m[12].h, `停顿期间光标从 ${m[12].h} 走到 ${m[15].h}`).toBeLessThanOrEqual(2);
    // 续读后 1.5s 内必须开始推进（旧版要等 4~7s 下一片 ASR）
    expect(m[17.5].h - m[16].h, `续读 1.5s 后光标仍停在 ${m[16].h}→${m[17.5].h}`).toBeGreaterThanOrEqual(1.5);
    // 不得出现单秒大跳（旧版 30~60 字）
    let maxJump = 0, jumpAt = 0;
    for (let s = 11; s <= 29; s++){
      const d = m[s + 1].h - m[s].h;
      if (d > maxJump){ maxJump = d; jumpAt = s; }
    }
    expect(maxJump, `第 ${jumpAt}s 单秒跳了 ${maxJump} 字`).toBeLessThanOrEqual(8);
    // 续读段结束时应与真实朗读位置基本同步（不落后 1 行以上）
    expect(m[29].h, `结束时光标 ${m[29].h} vs 真实 ${m[29].p}`).toBeGreaterThan(m[29].p - 8);
    expect(m[29].h, `结束时光标 ${m[29].h} vs 真实 ${m[29].p}`).toBeLessThan(m[29].p + 6);
  });

  test('停顿期间恒定呼吸声 0.14 + 空转写：光标必须冻结（r204 回归）', async ({ page }) => {
    await boot(page);
    const out = await simulate(page, {
      seconds: 24,
      segments: [
        { kind: 'speech', a: 0, b: 8 },
        { kind: 'breath', a: 8, b: 24 },
      ],
      captureEnds: [1.2, 5.2, 9.2, 13.2, 17.2, 21.2],
      latency: 2.2,
    });
    const m = out.marks;
    expect(m[23].h - m[12].h, `呼吸声期间光标从 ${m[12].h} 走到 ${m[23].h}`).toBeLessThanOrEqual(2);
    expect(out.voicedMs, `呼吸声给发声时长充到 ${out.voicedMs}ms`).toBeLessThan(12000);
  });

  test('呼吸声停顿后真声续读：呼吸不解除盲态、真声立即解除且不跳行', async ({ page }) => {
    await boot(page);
    const out = await simulate(page, {
      seconds: 30,
      segments: [
        { kind: 'speech', a: 0, b: 8 },
        { kind: 'breath', a: 8, b: 15 },
        { kind: 'speech', a: 15, b: 30 },
      ],
      captureEnds: SLICES,
      latency: 2.2,
    });
    const m = out.marks;
    if (process.env.R205_DEBUG) console.log(JSON.stringify(m));
    // 呼吸段中后段：光标不得走
    expect(m[14].h - m[11].h, `呼吸段光标从 ${m[11].h} 走到 ${m[14].h}`).toBeLessThanOrEqual(2);
    // 真声续读后 1.5s 内恢复推进
    expect(m[16.5].h - m[15].h, `续读 1.5s 后光标仍停在 ${m[15].h}→${m[16.5].h}`).toBeGreaterThanOrEqual(1.5);
    let maxJump = 0, jumpAt = 0;
    for (let s = 9; s <= 29; s++){
      const d = m[s + 1].h - m[s].h;
      if (d > maxJump){ maxJump = d; jumpAt = s; }
    }
    expect(maxJump, `第 ${jumpAt}s 单秒跳了 ${maxJump} 字`).toBeLessThanOrEqual(8);
    expect(m[29].h, `结束时光标 ${m[29].h} vs 真实 ${m[29].p}`).toBeGreaterThan(m[29].p - 8);
  });

  test('连续朗读中连续两片空转写：朗读式调制在持续，不得置盲态冻结', async ({ page }) => {
    await boot(page);
    const out = await simulate(page, {
      seconds: 22,
      segments: [{ kind: 'speech', a: 0, b: 22 }],
      captureEnds: [1.2, 5.2, 9.2, 13.2, 17.2, 21.2],
      latency: 2.2,
      emptyCaps: [9.2, 13.2],
    });
    const m = out.marks;
    for (let s = 4; s <= 21; s++){
      expect(m[s].blind, `第 ${s}s 连续朗读被误判盲态`).toBe(false);
    }
    expect(m[21].h - m[12].h, '连续朗读光标应持续推进').toBeGreaterThan(20);
  });
});
