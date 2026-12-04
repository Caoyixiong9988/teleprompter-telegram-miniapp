/* 第三十一轮诊断：启动后光标"约两秒才动"到底是
   (A) VAD 起声慢 / voiceVoicedMs 不涨，还是
   (B) 起声正常但位移速率太小、前两秒不足一行肉眼不可见。
   方法：真实布局 + 真实 rate 常量，模拟 VAD 每 120ms 正常累计发声，
   记录每 100ms 的 head 位移与"已走行数"。 */
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: UA });
const page = await ctx.newPage();
await page.goto(PAGE_URL);
await page.waitForTimeout(300);

const r = await page.evaluate(async () => {
  curLang = 'zh'; state.isPro = true;
  const line = '天哪，我们居然建立了七百六十个新闻站点，每一个都花了很多时间，我今天要把它全部读完。';
  state.scripts = [{ id: 'r31', title: 't', content: Array(12).fill(line).join('\n'), updatedAt: Date.now() }];
  state.activeId = 'r31'; loadActiveIntoEditor();
  await new Promise(r => setTimeout(r, 250));
  ensureReadTokens();

  const vEnd = readEndContentY();
  const natural = voiceNaturalRatePx(vEnd);
  const defRate = voiceDefaultRatePx(vEnd);
  const rate = natural > 0 ? natural : defRate;
  const lineH = readLines && readLines.length ? readLines[0].height : 0;

  /* 模拟：t=0 开口，VAD 立即起声（最乐观），voiceVoicedMs 按真实墙钟累计。
     每 100ms 一帧调 voiceVadStep，与真实 loop 同参数。 */
  voiceFollowing = true; playing = true;
  voiceAnchorCount = 0; voiceAnchorY = 0; voiceAnchorVoicedMs = 0;
  voiceVadTargetY = 0; voiceHeadFloor = 0; voiceVoicedMs = 0;
  voiceMeasuredPxPerVs = 0; voiceLastResultAt = 0;
  voiceVadOn = true; voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = 0; voiceVadOffAt = 0;
  readHeadContentY = 0;

  const trace = [];
  let elapsedMs = 0;
  const startHead = readHeadContentY;
  for (let i = 0; i < 40; i++) {            // 0 ~ 4.0s
    await new Promise(r => setTimeout(r, 100));
    elapsedMs += 100;
    voiceVoicedMs = elapsedMs;               // VAD 认可发声（最乐观）
    voiceAudioLoudAt = Date.now();           // 持续有声
    const step = voiceVadStep(0.1, vEnd);
    readHeadContentY += step;
    if (i % 5 === 4) {                       // 每 0.5s 记一次
      trace.push({
        t: (elapsedMs / 1000).toFixed(1) + 's',
        head: Math.round(readHeadContentY),
        moved: Math.round(readHeadContentY - startHead),
        lines: lineH > 0 ? (readHeadContentY / lineH).toFixed(2) : '?',
      });
    }
  }
  return { vEnd: Math.round(vEnd), natural: +natural.toFixed(2), defRate: +defRate.toFixed(2), rate: +rate.toFixed(2), lineH: +lineH.toFixed(1), trace };
});

console.log('vEnd(px) =', r.vEnd, '| naturalRate(px/s) =', r.natural, '| defaultRate =', r.defRate, '| 生效rate =', r.rate, '| 首行行高 =', r.lineH);
console.log('');
console.log('假设 VAD 一开口就起声（最乐观），光标位移随时间：');
console.table(r.trace);

await ctx.close();
await browser.close();
