import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r198：设备重启后 1 分钟 / 1:25 光标两次加速的根因回归 =================
   视频：f85a29e85583044f22f3ebc0af34926a.mp4（约 100s，13957 字佛经重复稿，重启后重测）。
   根因：r197 的重复句稿兜底用 `Math.abs(loc.progress - charProg)` 双向偏离都回拉到
   字数进度 charProg = normNow.length / srcLenGuard。它假设「累计识别文本长度 = 真实朗读字数」，
   但真机 Whisper 在长佛经稿上会【重复输出】同一句，voiceCloudText 被撑大 → charProg 虚高；
   此时 loc.progress 本身正确，旧双向判据把正确定位覆盖成虚高字数进度 → 锚点被推到朗读位置
   之后、光标越跑越快，60s/85s 两次跃升（rateX 顶到 1.25 上限）。
   修法：改为【单边】判据 `(loc.progress - charProg)`，只在 loc 明显超前（r197 误锚场景）
   时才回拉；loc 落后（r198 重复输出场景）说明字数基准虚高，保留 loc 定位。
   本测试用真实函数回放两种 ASR 行为，断言 60/85 秒偏差收敛、且不随墙钟单调扩大。 */

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function boot(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  await context.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
  const page = await context.newPage();
  await page.goto(PAGE_URL);
  await page.waitForTimeout(200);
  return { context, page };
}

/* mode='clean'：snapshot 累计文本 = 真实朗读字数（r197 原始场景：短快照、重复句稿）
   mode='dupe' ：Whisper 每片重复输出约 60% 本片文字（r198 新场景：累计文本虚高） */
async function replay(page, mode, totalMs) {
  return page.evaluate(({ mode, totalMs }) => {
    const verse = '于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行汝今谛听当为汝说';
    let script = '';
    for (let i = 0; i < 120; i++) script += verse + String.fromCodePoint(0x4E00 + (i % 500));
    curLang = 'zh';
    state.scripts = [{ id: 'r198e2e', title: '佛经', content: script, updatedAt: Date.now() }];
    state.activeScriptId = 'r198e2e';
    loadActiveIntoEditor(); buildReadTokens();

    let mockNow = 1000000; const realNow = Date.now; Date.now = () => mockNow;
    const endY = readEndContentY();
    const srcLen = voiceNorm(getActiveContent()).length;
    const perCharPx = endY / srcLen;
    const natural = voiceNaturalRatePx(endY);
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = mockNow; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = mockNow;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0;
    state.speedPx = natural;

    const userCps = 2.5, FRAME = 16.7, METER_TICK = 120, ASR_GAP = 4000, ASR_LAG = 2000;
    let meterAcc = 0, nextAsr = ASR_GAP, realChars = 0, cloudAccum = '';
    const samples = []; const t0 = mockNow;
    while (mockNow - t0 < totalMs) {
      const step = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      meterAcc += FRAME;
      if (meterAcc >= METER_TICK) { meterAcc -= METER_TICK; voiceAudioLoudAt = mockNow; voiceVoicedMs += METER_TICK; }
      const elapsed = mockNow - t0;
      if (elapsed >= nextAsr) {
        const readChars = Math.floor(userCps * ((nextAsr - ASR_LAG) / 1000));
        if (readChars > realChars) {
          const newText = voiceNorm(script).slice(realChars, readChars);
          realChars = readChars;
          if (mode === 'clean') cloudAccum = voiceNorm(script).slice(0, readChars);
          else {
            const dup = newText.slice(0, Math.ceil(newText.length * 0.6));
            cloudAccum = cloudAccum + newText + dup;
          }
          voiceOnResult({ transcript: newText, snapshot: cloudAccum, atVoicedMs: nextAsr - ASR_LAG });
          voiceAsrAt = mockNow;
        }
        nextAsr += ASR_GAP;
      }
      mockNow += FRAME;
      if (samples.length === 0 || mockNow - t0 >= samples[samples.length - 1].tMs + 5000) {
        samples.push({
          tMs: mockNow - t0, t: Math.round((mockNow - t0) / 1000),
          trueChars: +(userCps * ((mockNow - t0) / 1000)).toFixed(1),
          headChars: +(readHeadContentY / perCharPx).toFixed(1),
          leadChars: +((readHeadContentY / perCharPx) - userCps * ((mockNow - t0) / 1000)).toFixed(1),
          rateX: +((voiceSmoothedRate || 0) / natural).toFixed(2)
        });
      }
    }
    Date.now = realNow;
    return { samples, isCloud: voiceIsCloud(), natural };
  }, { mode, totalMs });
}

function at(samples, t) {
  return samples.reduce((best, s) => Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best, samples[0]);
}

test.describe('r198 重启后长稿重复输出光标加速', () => {
  test('Whisper 重复输出：60s / 85s 两个时间点偏差收敛、不加速', async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const r = await replay(page, 'dupe', 90000);
      expect(r.isCloud, '夹具必须走云端路径').toBe(true);
      const s60 = at(r.samples, 60), s85 = at(r.samples, 85);
      for (const [want, s] of [[60, s60], [85, s85]]) {
        expect(Math.abs(s.t - want), `${want}s 附近有采样`).toBeLessThanOrEqual(1);
        // 修复前 60s lead≈+78、85s lead≈+105 字；修复后应收敛在 ±6 字内
        expect(Math.abs(s.leadChars), `${s.t}s 重复输出偏差 ${s.leadChars} 字应 ≤6`).toBeLessThanOrEqual(6);
      }
      // 偏差不得随时间单调扩大（修复前 +79→+105 持续增长）
      expect(Math.abs(s85.leadChars), '85s 偏差不得大于 60s').toBeLessThanOrEqual(Math.abs(s60.leadChars) + 2);
      // 稳态语速不得顶到上限（修复前 45s/80s rateX 顶到 1.25）
      for (const s of r.samples.filter(x => x.t >= 30)) {
        expect(s.rateX, `${s.t}s 语速倍率不得顶到 1.25 上限`).toBeLessThanOrEqual(0.95);
      }
    } finally { await context.close(); }
  });

  test('r197 原始场景不回归：重复句稿短快照误锚仍被拦住', async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const r = await replay(page, 'clean', 90000);
      expect(r.isCloud, '夹具必须走云端路径').toBe(true);
      for (const t of [35, 60, 85]) {
        const s = at(r.samples, t);
        expect(Math.abs(s.t - t), `${t}s 附近有采样`).toBeLessThanOrEqual(1);
        // 修复前 r197 禁用兜底会飙到 +100 字以上；保留单边判据应 ≤5 字
        expect(Math.abs(s.leadChars), `${t}s 重复句稿偏差 ${s.leadChars} 字应 ≤5`).toBeLessThanOrEqual(5);
      }
    } finally { await context.close(); }
  });
});
