import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const URL = pathToFileURL(path.resolve('index.html')).href;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.addInitScript(() => {
  window.Telegram = { WebApp: { initData: 'x', initDataUnsafe: { user: { first_name: 'T' } }, ready(){}, expand(){}, setHeaderColor(){}, setBackgroundColor(){}, openTelegramLink(){}, switchInlineQuery(){} } };
});
await page.goto(URL);
await page.waitForTimeout(700);
await page.evaluate(() => {
  scrollText.textContent = Array.from({ length: 80 }, (_, i) =>
    `第${i + 1}行 32304c23-2917-4fc0-bf33-38208c7ae383 天哪我们居然建了60个讲稿内容用于测试高亮定位。`
  ).join('\n');
  readTokensDirty = true; state.readMark = true;
  setPlaying(false, false); buildReadTokens();
  offset = Math.round(maxOffset() * 0.8);
  readHeadContentY = offset + readHeadScreenY();
  viewport.scrollTop = offset; programmaticScrollTarget = offset;
});
await page.waitForTimeout(200);

// 模拟真机时序：先 selectionchange 写 caret=0（光标塌缩开头），再点击中部坐标定位
const r = await page.evaluate(() => {
  const before = { offset: Math.round(offset), head: Math.round(readHeadContentY) };
  // ① 模拟 selectionchange 把 caret 记为开头（真机 WKWebView 常见）
  caretSeekOffset = 0;
  const caretWritten = caretSeekOffset;
  // ② 用户在中部点击 → seekAtClientY 显式定位
  const vp = viewport.getBoundingClientRect();
  seekAtClientY(vp.top + vp.height * 0.5, vp.left + vp.width * 0.5);
  const afterSeek = { offset: Math.round(offset), head: Math.round(readHeadContentY), caret: caretSeekOffset, ignore: Date.now() < caretSeekIgnoreUntil };
  // ③ click 之后又来一次 selectionchange（blur/focus 时序）→ 应被 ignore 窗口挡住
  document.dispatchEvent(new Event('selectionchange'));
  const afterLaterSelChange = { caret: caretSeekOffset };
  // ④ 点播放
  togglePlay();
  const afterPlay = { offset: Math.round(offset), head: Math.round(readHeadContentY), playing };
  return { before, caretWritten, afterSeek, afterLaterSelChange, afterPlay };
});
console.log(JSON.stringify(r, null, 2));
await browser.close();
