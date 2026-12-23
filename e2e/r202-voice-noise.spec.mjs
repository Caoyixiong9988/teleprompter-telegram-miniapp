// r202 E2E：呼吸声/键盘声不得让光标在停读时继续跑
// 真机 348dc2ca：用户确认「停止朗读但有呼吸声/敲键盘声时光标仍快速移动，停读 1~2 秒后才停」。
// 用例直接驱动 index.html 的真实函数 voiceMeterTick / voiceOnResult / voiceVadStep。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R201_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说时文殊师利菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中华及第二月善男子空实无华病者妄执由妄执故非唯惑此虚空自性亦复迷彼实华生处由此妄有轮转生死故名无明';

// 云端链路判定需要 Telegram iOS 环境（voiceIsCloud），否则 voiceOnResult 不登记锚点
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
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceStartAt = window.__mockNow;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
  }, SCRIPT);
}

// 每 120ms 一次电平采样；每帧调用 voiceVadStep 推进阅读头
async function run(page, { seconds, rmsAt, feedAt }){
  return page.evaluate(({ seconds, rmsAt, feedAt }) => {
    const FRAME = 16.7, TICK = 120;
    let acc = 0, t = 0;
    const marks = {};
    while (t < seconds * 1000){
      window.__mockNow = 1000000 + t;
      acc += FRAME;
      if (acc >= TICK){
        acc -= TICK;
        const nowT = window.__mockNow;
        const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
        voiceMeterLastAt = nowT;
        voiceMeterTick(rmsAt(t / 1000), nowT, dtMs);
      }
      for (const f of feedAt){
        if (!f.done && t >= f.at * 1000){
          f.done = true;
          const atV = voiceVoicedMs;
          if (f.text) voiceCloudText = (voiceCloudText + ' ' + f.text).trim();
          voiceOnResult({ transcript: f.text || '', snapshot: voiceCloudText, atVoicedMs: atV });
        }
      }
      const step = voiceVadStep(FRAME / 1000, window.__endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      t += FRAME;
      for (const m of Object.keys(marks)){} // noop
      const sec = Math.round(t / 1000);
      if (Math.abs(t - sec * 1000) < FRAME) marks[sec] = +(readHeadContentY / window.__perChar).toFixed(1);
    }
    return {
      marks,
      head: +(readHeadContentY / window.__perChar).toFixed(1),
      voicedMs: Math.round(voiceVoicedMs),
      blind: voiceAsrBlindNow,
      anchor: +(voiceAnchorY / window.__perChar).toFixed(1),
      norm: window.__norm,
    };
  }, { seconds, rmsAt: undefined, feedAt });
}

test.describe('r202 呼吸声/键盘声不得让光标在停读时继续跑', () => {
  test('停读后仍有高电平「其他声音」+ ASR 空转写：光标必须停下（不得继续外推）', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    const out = await page.evaluate(({ norm }) => {
      const FRAME = 16.7, TICK = 120;
      // 0~8s 正常朗读（rms 0.02），每 4s 一片有文本的 ASR；8s 之后停读但环境仍有 0.14 的响声
      const rmsAt = (s) => (s < 8 ? 0.02 : 0.14);
      const feeds = [
        { at: 1.6, text: norm.slice(0, 10) },
        { at: 5.6, text: norm.slice(10, 24) },
        { at: 9.6, text: norm.slice(24, 30) },
        { at: 13.6, text: '' },      // 停读：Whisper 什么都没听到
        { at: 17.6, text: '' },
        { at: 21.6, text: '' },
      ];
      let acc = 0, t = 0;
      const marks = {};
      while (t < 24000){
        window.__mockNow = 1000000 + t;
        acc += FRAME;
        if (acc >= TICK){
          acc -= TICK;
          const nowT = window.__mockNow;
          const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
          voiceMeterLastAt = nowT;
          voiceMeterTick(rmsAt(t / 1000), nowT, dtMs);
        }
        for (const f of feeds){
          if (!f.done && t >= f.at * 1000){
            f.done = true;
            if (f.text) voiceCloudText = (voiceCloudText + ' ' + f.text).trim();
            voiceOnResult({ transcript: f.text || '', snapshot: voiceCloudText, atVoicedMs: voiceVoicedMs });
          }
        }
        const step = voiceVadStep(FRAME / 1000, window.__endY);
        readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
        voiceHeadFloor = readHeadContentY;
        t += FRAME;
        const sec = Math.round(t / 1000);
        if (Math.abs(t - sec * 1000) < FRAME) marks[sec] = +(readHeadContentY / window.__perChar).toFixed(1);
      }
      return { marks, voicedMs: Math.round(voiceVoicedMs), blind: voiceAsrBlindNow };
    }, { norm });

    // 停读 8s 后（16s）到 24s 之间光标不得再前进超过 1 字
    const a = out.marks[16], b = out.marks[24];
    expect(b - a, `停读后光标从 ${a} 走到 ${b}（应停住）`).toBeLessThanOrEqual(1);
    // 停读期间发声时长不得被「其他声音」继续充电
    expect(out.voicedMs, `停读后 voicedMs 仍被充电到 ${out.voicedMs}`).toBeLessThan(16000);
  });

  test('单帧键盘敲击瞬态不得给发声时长充电、不得续命静音判据', async ({ page }) => {
    await boot(page);
    const out = await page.evaluate(() => {
      // 安静底噪 0.002，每 0.45s 一个 120ms 的键盘尖峰 0.05
      const rmsAt = (s) => ((s % 0.45) < 0.12 ? 0.05 : 0.002);
      let acc = 0, t = 0;
      while (t < 6000){
        window.__mockNow = 1000000 + t;
        acc += 16.7;
        if (acc >= 120){
          acc -= 120;
          const nowT = window.__mockNow;
          const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
          voiceMeterLastAt = nowT;
          voiceMeterTick(rmsAt(t / 1000), nowT, dtMs);
        }
        t += 16.7;
      }
      return { voicedMs: Math.round(voiceVoicedMs), confirmed: voiceVadConfirmed, sustain: voiceVadSustain };
    });
    expect(out.voicedMs, `键盘瞬态给发声时长充了 ${out.voicedMs}ms（应为 0）`).toBe(0);
  });

  test('朗读中单片幻觉（无法定位）不得中断跟随；连续两片才停', async ({ page }) => {
    await boot(page);
    const norm = await page.evaluate(() => window.__norm);
    const out = await page.evaluate(({ norm }) => {
      const FRAME = 16.7;
      const feeds = [
        { at: 1.6, text: norm.slice(0, 10) },
        { at: 5.6, text: '谢谢大家观看本期节目' },   // 单片幻觉
        { at: 9.6, text: norm.slice(10, 24) },        // 恢复正常
      ];
      let acc = 0, t = 0;
      const flags = {};
      while (t < 12000){
        window.__mockNow = 1000000 + t;
        acc += FRAME;
        if (acc >= 120){
          acc -= 120;
          const nowT = window.__mockNow;
          const dtMs = Math.max(0, Math.min(300, nowT - (voiceMeterLastAt || nowT)));
          voiceMeterLastAt = nowT;
          voiceMeterTick(0.02, nowT, dtMs);
        }
        for (const f of feeds){
          if (!f.done && t >= f.at * 1000){
            f.done = true;
            if (f.text) voiceCloudText = (voiceCloudText + ' ' + f.text).trim();
            voiceOnResult({ transcript: f.text || '', snapshot: voiceCloudText, atVoicedMs: voiceVoicedMs });
          }
        }
        const step = voiceVadStep(FRAME / 1000, window.__endY);
        readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
        voiceHeadFloor = readHeadContentY;
        t += FRAME;
        const sec = Math.round(t / 1000);
        if (Math.abs(t - sec * 1000) < FRAME) flags[sec] = voiceAsrBlindNow;
      }
      return { flags, head: +(readHeadContentY / window.__perChar).toFixed(1) };
    }, { norm });
    expect(out.flags[7], '单片幻觉后不应立刻判定停读').toBe(false);
    expect(out.flags[11], '恢复正常转写后必须恢复跟随').toBe(false);
    expect(out.head, '朗读中光标应继续前进').toBeGreaterThan(20);
  });
});
