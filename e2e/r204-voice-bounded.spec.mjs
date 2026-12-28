// r204 E2E：有界外推 + 采集时刻盲态 + 呼吸声/在途旧片不得推送光标
// 真机 c29bf1192d0：50.7~61.7s 数字静音 Still 走 13 字、82.7~95.2s 静音走 12 字后
// 续读冻结 4~5s、127s 后连续朗读持续超前 8~20 字、读完后静音仍走 12 字。
// 用例直接驱动 index.html 的真实函数 voiceMeterTick / voiceOnResult / voiceVadStep。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R201_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说时文殊师利菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道';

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
    window.__realNow = Date.now; Date.now = () => window.__mockNow;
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
    voiceStartAt = window.__mockNow;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

// 通用仿真：每 16.7ms 一帧，每 120ms 一次电平采样；feeds 的 at 为采集结束时刻（秒）
async function simulate(page, { seconds, rmsAt, feeds }){
  return page.evaluate(({ seconds, rmsAt, feeds }) => {
    const FRAME = 16.7, TICK = 120;
    let acc = 0, t = 0;
    const marks = {}, voicedMarks = {};
    const rmsFn = rmsAt ? eval('(' + rmsAt + ')') : () => 0.02;
    while (t < seconds * 1000){
      window.__mockNow = 1000000 + t;
      acc += FRAME;
      if (acc >= TICK){
        acc -= TICK;
        const nowT = window.__mockNow;
        const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
        voiceMeterLastAt = nowT;
        voiceMeterTick(rmsFn(t / 1000), nowT, dtMs);
      }
      for (const f of feeds){
        if (!f.done && t >= f.at * 1000){
          f.done = true;
          if (f.text) voiceCloudText = (voiceCloudText + ' ' + f.text).trim();
          // captureAt = 切片采集结束墙钟（默认等于到达时刻 at）；at 才是由调度触发的到达时刻
          voiceOnResult({
            transcript: f.text || '',
            snapshot: voiceCloudText || '',
            atVoicedMs: voiceVoicedMs,
            atWallMs: 1000000 + (f.captureAt != null ? f.captureAt : f.at) * 1000,
          });
        }
      }
      const step = voiceVadStep(FRAME / 1000, window.__endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      t += FRAME;
      const sec = Math.round(t / 1000);
      if (Math.abs(t - sec * 1000) < FRAME){
        marks[sec] = +(readHeadContentY / window.__perChar).toFixed(1);
        voicedMarks[sec] = Math.round(voiceVoicedMs);
      }
    }
    return {
      marks,
      voicedMarks,
      head: +(readHeadContentY / window.__perChar).toFixed(1),
      anchor: +(voiceAnchorY / window.__perChar).toFixed(1),
      voicedMs: Math.round(voiceVoicedMs),
      blind: voiceAsrBlindNow,
      quietSince: voiceQuietSinceAt,
      natural: window.__natural,
      perChar: window.__perChar,
      endY: window.__endY,
    };
  }, { seconds, rmsAt, feeds });
}

test.describe('r204 有界外推 + 采集时刻盲态', () => {
  test('连续朗读 24s 锚点滞后：光标相对最新锚点的领先不超过 12 字（127s 后持续加速回归）', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    // 每 4s 一片 ASR，锚点严格按真实朗读 4.5 字/s 前进（切片内容来自窗口前一段）
    const feeds = [];
    for (let k = 0; k < 6; k++){
      const a = k * 4 + 3.6;
      const chars = Math.min(norm.length, Math.round((k + 1) * 4 * 4.5));
      feeds.push({ at: a, text: norm.slice(0, chars) });
    }
    const out = await simulate(page, { seconds: 24, rmsAt: '() => 0.02', feeds });
    const lead = out.head - out.anchor;
    expect(lead, `光标相对锚点超前 ${lead} 字（应 ≤12 字）`).toBeLessThanOrEqual(12.5);
    expect(out.head, '连续朗读仍应正常跟到锚点附近').toBeGreaterThan(out.anchor - 6);
  });

  test('停读后呼吸声高电平 + 在途旧片带新文字：光标必须停住（50.7~61.7s 误移动回归）', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    // 0~8s 正常朗读；8s 停读但一直有 0.14 呼吸声；13.6s 空转写置盲态；
    // 停读后才到达的「旧片」带停读前录进去的文字，不得刷新非盲态
    const feeds = [
      { at: 1.6, text: norm.slice(0, 10) },
      { at: 5.6, text: norm.slice(10, 30) },
      { at: 13.6, text: '' },                                     // 空转写 → voiceAsrBlindNow = true
      { at: 17.6, captureAt: 7.6, text: norm.slice(30, 44) },    // 停读前录进去的旧片迟回（采集时刻 7.6s < 停读 10.6s）
      { at: 21.6, text: '' },
    ];
    const out = await simulate(page, { seconds: 24, rmsAt: '(s) => (s < 8 ? 0.02 : 0.14)', feeds });
    const a = out.marks[14], b = out.marks[24];
    expect(out.blind, '空转写后必须进入盲态').toBe(true);
    expect(b - a, `停读后光标从 ${a} 走到 ${b}（应 ≤2 字收敛余量）`).toBeLessThanOrEqual(2);
    expect(out.voicedMarks[24] - out.voicedMarks[15],
      `盲态后呼吸声仍给发声时长充了 ${out.voicedMarks[24] - out.voicedMarks[15]}ms（应为 0）`).toBe(0);
  });

  test('读完后静音中不得继续推进（144.4~148s 读完仍走 12 字回归）', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    const feeds = [
      { at: 1.6, text: norm.slice(0, 12) },
      { at: 5.6, text: norm.slice(12, 34) },
      { at: 9.6, text: '' },   // 读完：空转写
      { at: 13.6, text: '' },
    ];
    const out = await simulate(page, { seconds: 16, rmsAt: '(s) => (s < 8 ? 0.02 : 0.0)', feeds });
    const a = out.marks[10], b = out.marks[16];
    expect(b - a, `读完后光标从 ${a} 走到 ${b}（应停住）`).toBeLessThanOrEqual(1);
  });

  test('有界外推 + 收敛死区：停读后续读不得先冲再冻结数秒（28s/88s 补账突冲回归）', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    // 0~6s 朗读，6~12s 停读（静音），12s 后续读并每 4s 一片新文字
    const feeds = [
      { at: 1.6, text: norm.slice(0, 12) },
      { at: 5.6, text: norm.slice(12, 28) },
      { at: 11.6, text: '' },  // 静音片：置盲态
      { at: 15.6, text: norm.slice(28, 46) }, // 续读后的新证据
      { at: 19.6, text: norm.slice(46, 64) },
    ];
    const out = await simulate(page, { seconds: 20, rmsAt: '(s) => (s < 6 || s >= 12 ? 0.02 : 0.0)', feeds });
    const atPause = out.marks[11], atResume = out.marks[16], atEnd = out.marks[20];
    expect(atResume - atPause, `停顿期间光标不应移动超过 6 字（实为 ${atResume - atPause}）`).toBeLessThanOrEqual(6);
    expect(atEnd - atResume, `续读后应持续跟随（只走了 ${atEnd - atResume} 字）`).toBeGreaterThan(6);
  });
});
