// r207 E2E：题尾停留偏长（换行建词元阻塞 + 语音分支不跳空白带）+ 约 30s 变快后一直快（语速棘轮）
// 真机 45a78bb4（118.83s，圆觉经，r206 线上版）：
//   ① 开口后 2.4s 光标不动（题尾停留）：buildReadTokens 逐词 Range 实测桌面 1584ms / iPhone 4.8~7.9s
//      同步阻塞，标题空白带 93px 在语音分支按像素匀速空扫 1.7~4s；
//   ② 约 31~38s「菩萨名字」段首次变快后一直保持：单个偏快样本（相似名单误跨 1~2 个名字，
//      落在 1.1×natural 容差内）经 EMA(0.55) 抬高会话语速，回落机制整段未触发。
// 用例驱动 index.html 真实 buildReadTokens / loop / voiceRatePushSample / voiceNaturalRatePx。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R201_HTML || 'index.html')).href;
const BODY_UNIT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨';
const LONG_SCRIPT = '圆觉经原文\n\n\n唐佛陀多罗译\n\n' + Array.from({ length: 140 }, () => BODY_UNIT).join('\n\n');

test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
});

async function boot(page, text){
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.evaluate((text) => {
    curLang = 'zh';
    state.scripts = [{ id: 'd', title: 't', content: text, updatedAt: Date.now() }];
    state.activeScriptId = 'd';
    loadActiveIntoEditor();
  }, text);
}

test('r207-1 长稿（~14000 字含标题/空行）：行盒快路径构建 < 600ms（旧版 1500ms+ 阻塞）且几何与逐字测量一致', async ({ page }) => {
  await boot(page, LONG_SCRIPT);
  const r = await page.evaluate((text) => {
    readTokensDirty = true;
    const t0 = performance.now();
    buildReadTokens();
    const ms = performance.now() - t0;
    const tok = readTokens, lines = readLines, st = scrollText;
    // 快路径应当直接命中（返回非 null 且与最终 readTokens 等长）
    let fast = null;
    try { fast = readTokensFastPath(tokenizeForRead(), st.getBoundingClientRect()); } catch (e){ fast = null; }
    // 抽 24 个词元与逐字 Range 精测对照
    const stRect = st.getBoundingClientRect();
    const rng = document.createRange();
    let maxDiff = 0;
    const step = Math.max(1, Math.floor(tok.length / 24));
    for (let i = 0; i < tok.length; i += step){
      const tk = tok[i];
      rng.setStart(tk.node, tk.start); rng.setEnd(tk.node, tk.end);
      const rc = rng.getBoundingClientRect();
      const dl = Math.abs((rc.left - stRect.left) - tk.left);
      const dt = Math.abs((rc.top - stRect.top) - tk.top);
      const dw = Math.abs(rc.width - tk.w);
      maxDiff = Math.max(maxDiff, dl, dt, dw);
    }
    // 标题后的空白带（两行 top 间距远大于正常行高）
    let gap = null;
    for (let i = 0; i + 1 < lines.length; i++){
      const bandEnd = lines[i].top + lines[i].height;
      if (lines[i + 1].top - bandEnd > 40){
        gap = { i: i, bandEnd: bandEnd, nextTop: lines[i + 1].top };
        break;
      }
    }
    return {
      ms: +ms.toFixed(1), chars: text.length, tok: tok.length, lines: lines.length,
      fastLen: fast ? fast.length : -1, maxDiff: +maxDiff.toFixed(2), gap: gap,
      endY: readEndContentY(),
    };
  }, LONG_SCRIPT);
  expect(r.chars).toBeGreaterThan(12000);
  expect(r.lines, '长稿应生成 >1000 行').toBeGreaterThan(1000);
  expect(r.fastLen, '行盒快路径应命中（返回与词元数等长的几何数组）').toBe(r.tok);
  expect(r.ms, `buildReadTokens 耗时 ${r.ms}ms 应 < 600ms（旧版桌面 1584ms / iPhone 4.8~7.9s）`).toBeLessThan(600);
  expect(r.maxDiff, `抽检词元几何与逐字精测最大偏差 ${r.maxDiff}px 应 ≤ 0.6px`).toBeLessThanOrEqual(0.6);
  expect(r.gap, '标题与正文之间应存在明显空白带').not.toBeNull();
  expect(r.gap.nextTop - r.gap.bandEnd, '空白带高度应 > 40px').toBeGreaterThan(40);
});

test('r207-2 / r211 / r218 语音跟随跨标题空白带：按空行带通道 2.2×natural 平滑跨段，不再单帧瞬移（1s ≤ natural×2.2）', async ({ page }) => {
  await boot(page, LONG_SCRIPT);
  await page.evaluate(() => {
    buildReadTokens();
    const lines = readLines;
    let gi = -1, bandEnd = 0, nextTop = 0;
    for (let i = 0; i + 1 < lines.length; i++){
      const be = lines[i].top + lines[i].height;
      if (lines[i + 1].top - be > 40){ gi = i; bandEnd = be; nextTop = lines[i + 1].top; break; }
    }
    window.__gap = { gi, bandEnd, nextTop };
  });
  const gap = await page.evaluate(() => window.__gap);
  expect(gap.gi, '应找到标题空白带').toBeGreaterThanOrEqual(0);

  const r = await page.evaluate(({ bandEnd, nextTop }) => {
    // 语音驱动状态：正在朗读、锚点与目标一致、证据新鲜 → voiceVadStep 返回正步长
    voiceFollowing = true; playing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true;
    voiceAnchorCount = 1; voiceAnchorY = bandEnd; voiceAnchorVoicedMs = 0; voiceVoicedMs = 3000;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceRateWindow = [];
    voiceAudioLoudAt = Date.now(); voiceRmsLoudAt = Date.now(); voiceVadEvidenceAt = Date.now();
    voiceAsrNewAt = Date.now(); voiceAsrAt = Date.now(); voiceAsrBlindNow = false; voiceQuietSinceAt = 0;
    voiceVadOffAt = 0; voiceRmsLoudAt = Date.now(); voiceRateTopStreak = 0;
    voiceVadTargetY = 0; voiceHeadFloor = 0; voicePlanTargetY = null;
    voiceSpeechLike = true; voiceSpeechLikeAt = Date.now(); voiceSpeechLikeCount = 3;
    readHeadContentY = bandEnd - 0.5; // 刚进空白带
    const vEnd = readEndContentY();
    const natural = voiceNaturalRatePx(vEnd);
    const max1s = natural * Math.max(VOICE_RATE_ADJ_MAX, VOICE_BLANK_GAP_RATE);
    let t = 1000, maxFrame = 0, max1sStep = 0;
    const q = [];
    lastTs = null;
    loop(t); // 首帧建 lastTs，dt=0
    for (let i = 0; i < 600 && readHeadContentY < nextTop + 0.5; i++){
      t += 16;
      const before = readHeadContentY;
      loop(t);
      const d = readHeadContentY - before;
      maxFrame = Math.max(maxFrame, d);
      q.push(d);
      if (q.length > 63) q.shift();
      if (q.length === 63) max1sStep = Math.max(max1sStep, q.reduce((a, b) => a + b, 0));
    }
    const after = readHeadContentY;
    try { cancelAnimationFrame(rafId); } catch (e){}
    playing = false; voiceFollowing = false; setVoiceFollowingView(false);
    return { before: +(bandEnd - 0.5).toFixed(2), after: +after.toFixed(2),
      nextTop: +nextTop.toFixed(2), maxFrame: +maxFrame.toFixed(2),
      max1sStep: +max1sStep.toFixed(2), max1s: +max1s.toFixed(2),
      gapLen: +(nextTop - bandEnd).toFixed(2) };
  }, gap);
  expect(r.maxFrame, `单帧跨段位移 ${r.maxFrame}px 不得超过 1s 上限 ${r.max1s}px / 60 ≈ ${(r.max1s / 60).toFixed(2)}px`)
    .toBeLessThanOrEqual(r.max1s / 60 + 0.2);
  // 滑窗 63 帧 × 16ms = 1.008s，上限按窗口实际时长折算（r218：空行带通道 2.2×natural）
  expect(r.max1sStep, `1 秒位移 ${r.max1sStep}px 不得超过 natural×2.2×1.008=${(r.max1s * 1.008).toFixed(1)}px（r211 旧版瞬移 ${r.gapLen}px；r218 空行带通道 2.2×）`)
    .toBeLessThanOrEqual(r.max1s * 1.008 + 0.5);
  expect(r.after, '应平滑跨到下一行行首，不越过').toBeGreaterThanOrEqual(r.nextTop - 0.5);
  expect(r.after, '应恰好落在下一行行首，不越过').toBeLessThanOrEqual(r.nextTop + 1);
});

test('r207-3 语速去棘轮：单个偏快样本只引入 ≤10% 瞬时偏移，下一片正常样本即压回；连续两片一致才采纳', async ({ page }) => {
  await boot(page, LONG_SCRIPT);
  const r = await page.evaluate(() => {
    // ① 单样本离群（+20%）：中位数窗口把影响压到一半（旧版 EMA 0.55 权重 → +11% 且长期保持）
    voiceMeasuredPxPerVs = 4.0; voiceRateWindow = [];
    const spike = voiceRatePushSample(4.8);
    const back = voiceRatePushSample(4.0);
    const after = voiceRateWindow.slice();
    // ② 连续两片一致的新语速：第二片后应向上收敛（真实换速能被跟上）
    voiceMeasuredPxPerVs = 4.0; voiceRateWindow = [];
    const step1 = voiceRatePushSample(4.4);
    const step2 = voiceRatePushSample(4.5);
    // ③ 窗口受 VOICE_RATE_WINDOW 限制，旧样本自然淘汰（不会长期滞留抬高）
    voiceMeasuredPxPerVs = 5.0; voiceRateWindow = [];
    voiceRatePushSample(5.0); voiceRatePushSample(5.0); voiceRatePushSample(5.0);
    const settled = voiceRatePushSample(3.6);
    return {
      spike: +spike.toFixed(3), back: +back.toFixed(3), win: after.length,
      step1: +step1.toFixed(3), step2: +step2.toFixed(3),
      settled: +settled.toFixed(3), windowConst: VOICE_RATE_WINDOW,
    };
  });
  expect(r.windowConst).toBe(3);
  expect(r.spike, `单样本 4.0→4.8 离群后速率 ${r.spike} 应 ≤ 4.41（≤+10%）`).toBeLessThanOrEqual(4.41);
  expect(r.spike, '离群样本不得被完全忽略（仍应有一次小幅响应）').toBeGreaterThan(4.0);
  expect(r.back, `下一片正常样本 4.0 后应回落到 4.0（实际 ${r.back}）`).toBeCloseTo(4.0, 2);
  expect(r.step2, `连续两片 4.4/4.5 一致后应采纳新语速（实际 ${r.step2}）`).toBeGreaterThanOrEqual(4.35);
  expect(r.settled, `连续 4 片 5.0 后来一片 3.6：中位数应按最新样本回落（实际 ${r.settled}）`).toBeLessThanOrEqual(5.0);
});

test('r207-4 自然语速参数缓存：每帧不再归一化全文（<0.2ms/次），讲稿/语言变化即失效重算', async ({ page }) => {
  await boot(page, LONG_SCRIPT);
  const r = await page.evaluate(() => {
    const endY = readEndContentY();
    const expect1 = VOICE_CPS_CJK * (endY / voiceNorm(getActiveContent()).length);
    const t0 = performance.now();
    let v = 0;
    for (let i = 0; i < 400; i++) v = voiceNaturalRatePx(endY);
    const perCall = (performance.now() - t0) / 400;
    // 切语言/切英文讲稿：缓存必须失效（旧值 4.5 字/秒 vs 新值 12.5 字/秒）
    curLang = 'en';
    state.scripts[0].content = 'hello world '.repeat(100);
    const expected2 = VOICE_CPS_LATIN * (endY / voiceNorm('hello world '.repeat(100)).length);
    const v2 = voiceNaturalRatePx(endY);
    return {
      perCall: +perCall.toFixed(4), v: +v.toFixed(4), expect1: +expect1.toFixed(4),
      v2: +v2.toFixed(4), expect2: +expected2.toFixed(4),
    };
  });
  expect(r.v, '中文讲稿自然语速按 CJK 4.5 字/秒换算').toBeCloseTo(r.expect1, 2);
  expect(r.v2, '切换讲稿/语言后缓存失效，按拉丁 12.5 字符/秒重算').toBeCloseTo(r.expect2, 2);
  expect(r.perCall, `缓存后单次调用 ${r.perCall}ms 应 < 0.2ms（旧版每次归一化全文 1.9ms）`).toBeLessThan(0.2);
});
