import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve('index.html')).href;
test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
});
const boot = async (page, script) => {
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.waitForFunction(() => typeof loop === 'function' && typeof buildReadTokens === 'function');
  if (script) {
    await page.evaluate((s) => {
      scrollText.textContent = s;
      readTokensDirty = true;
      buildReadTokens();
    }, script);
  }
};

// 构造含明显空白带的行几何（两行间 72px 空白，行高 68px）
const GAP_LINES = [
  { start: 0, end: 7, top: 0, height: 68, weight: 8 },
  { start: 8, end: 15, top: 140, height: 68, weight: 8 },
  { start: 16, end: 23, top: 208, height: 44, weight: 8 },
];

test('r211-1 空白带内高亮钉前行末字，不提前跳到下一行行首', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate((lines) => {
    readLines = lines;
    readTokens = Array.from({ length: 24 }, (_, i) => ({
      left: (i % 8) * 30 + 20, top: lines[Math.floor(i / 8)].top,
      w: 28, h: 36, rw: 1, txt: '字' + i,
    }));
    readTokensDirty = false;
    state.readMark = true; state.mirror = false;
    playing = true;
    const out = [];
    for (const y of [60, 68, 90, 120, 139, 140, 180]){
      readHeadContentY = y;
      const bg = blankGapAhead(y);
      const lit = (() => {
        let li = 0;
        while (li < readLines.length - 1 && y > readLines[li].top + readLines[li].height) li++;
        if (bg && li > 0) li--;
        const ln = readLines[li];
        const frac = bg ? 1 : Math.max(0, Math.min(1, (y - ln.top) / Math.max(1, ln.height)));
        return { li, frac, token: bg ? ln.end : ln.start };
      })();
      out.push({ y, bg: !!bg, ...lit, headToken: headTokenIndex() });
    }
    playing = false;
    return out;
  }, GAP_LINES);
  // 68<=y<140 为空白带：高亮保持行0末字 7，headTokenIndex 一致
  for (const x of r.filter(x => x.y >= 68 && x.y < 140)){
    expect(x.bg, `y=${x.y} 应识别为空白带`).toBe(true);
    expect(x.token, `y=${x.y} 空白带内应钉前行末字 7`).toBe(7);
    expect(x.headToken, `y=${x.y} headTokenIndex 应同步钉前行末字 7`).toBe(7);
  }
  // 进入下一行后正常切到行1首字 8
  expect(r.find(x => x.y === 140).token).toBe(8);
});

test('r211/r218 真实 loop 跨空白带：单帧平滑（≤上限/60）+ 空行带 2.2×natural 硬闸（平滑非瞬移）', async ({ page }) => {
  const LONG_SCRIPT = '如是我闻。一时婆伽婆入于神通大光明藏，三昧正受，一切如来光严住持。'
    + '\n\n' + '于是文殊师利菩萨在大众中，即从座起，顶礼佛足，右绕三匝，长跪叉手。'
    + '\n\n' + '而白佛言：大悲世尊，愿为此来诸菩萨众，说与如来平本起清净因地法行。';
  await boot(page, LONG_SCRIPT);
  const r = await page.evaluate(() => {
    buildReadTokens();
    const lines = readLines;
    let gi = -1, bandEnd = 0, nextTop = 0;
    for (let i = 0; i + 1 < lines.length; i++){
      const be = lines[i].top + lines[i].height;
      if (lines[i + 1].top - be > 40){ gi = i; bandEnd = be; nextTop = lines[i + 1].top; break; }
    }
    if (gi < 0) return { err: 'no gap' };
    voiceFollowing = true; playing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true;
    voiceAnchorCount = 1; voiceAnchorY = bandEnd; voiceAnchorVoicedMs = 0; voiceVoicedMs = 3000;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceRateWindow = [];
    voiceAudioLoudAt = Date.now(); voiceRmsLoudAt = Date.now(); voiceVadEvidenceAt = Date.now();
    voiceAsrNewAt = Date.now(); voiceAsrAt = Date.now(); voiceAsrBlindNow = false; voiceQuietSinceAt = 0;
    voiceVadOffAt = 0; voiceRateTopStreak = 0;
    // 目标跨越空白带并保持推进（模拟锚点已落在下一段、外推仍在走）
    voiceVadTargetY = nextTop + 200; voiceHeadFloor = 0; voicePlanTargetY = null;
    voiceSpeechLike = true; voiceSpeechLikeAt = Date.now(); voiceSpeechLikeCount = 3;
    readHeadContentY = bandEnd - 0.5;
    const vEnd = readEndContentY();
    const natural = voiceNaturalRatePx(vEnd);
    let t = 1000, maxFrame = 0, max1s = 0;
    const q = [];
    try { clearInterval(voiceSilenceTimer); } catch (e){}
    lastTs = null;
    loop(t); cancelAnimationFrame(rafId);
    for (let i = 0; i < 900 && readHeadContentY < nextTop - 0.5; i++){
      t += 16;
      const b = readHeadContentY;
      loop(t); cancelAnimationFrame(rafId); // 阻止 rAF 用真实时间戳覆盖虚拟 lastTs
      const d = readHeadContentY - b;
      maxFrame = Math.max(maxFrame, d);
      q.push(d);
      if (q.length > 62) q.shift();
      if (q.length === 62) max1s = Math.max(max1s, q.reduce((a, c) => a + c, 0));
    }
    const after = readHeadContentY;
    try { cancelAnimationFrame(rafId); } catch (e){}
    playing = false; voiceFollowing = false; setVoiceFollowingView(false);
    return { gi, gapLen: +(nextTop - bandEnd).toFixed(2), natural: +natural.toFixed(2),
      maxFrame: +maxFrame.toFixed(2), max1s: +max1s.toFixed(2),
      ceil1s: +(natural * Math.max(VOICE_RATE_ADJ_MAX, VOICE_BLANK_GAP_RATE)).toFixed(2),
      after: +after.toFixed(2), nextTop: +nextTop.toFixed(2) };
  });
  expect(r.err, '稿件应存在段落空白带').toBeUndefined();
  expect(r.gapLen, '空白带应 > 40px').toBeGreaterThan(40);
  expect(r.maxFrame, `单帧位移 ${r.maxFrame}px 不得超过 1s 上限/60 (${(r.ceil1s / 60).toFixed(2)}px)`)
    .toBeLessThanOrEqual(r.ceil1s / 60 + 0.2);
  expect(r.max1s, `1 秒位移 ${r.max1s}px 不得超过 natural×2.2=${r.ceil1s}px（r211 旧版瞬移 ${r.gapLen}px；r218 空行带 2.2×）`)
    .toBeLessThanOrEqual(r.ceil1s + 0.5);
  expect(r.after, '最终跨过空白带到达下一行行首').toBeGreaterThanOrEqual(r.nextTop - 0.5);
  expect(r.after, '不得越过下一行行首').toBeLessThanOrEqual(r.nextTop + 1);
});
