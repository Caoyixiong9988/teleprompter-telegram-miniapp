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

// 151 字短稿（复现用户截图的「本篇 151 字」）
const text = '32304c23-2917-4fc0-bf33-38208c7ae383天哪，我们居然建了60个讲稿，我原来小的50个讲稿p多10个，看来讲稿的数量是没有上限的，这个逻辑我也不知道对不对，所以我要问一下你那你你自己都督也太美了，你不会在一起吧？在哪里等于因为是啊，一点不过还是有一幅幅风格很好的积极风景画，其实我很喜欢这个颜色，感觉特别温暖，就像你给我的感觉一样，忍不住想要多看两眼，也可能是我想多了，不过没关系。';
await page.evaluate((t) => {
  scrollText.textContent = t;
  readTokensDirty = true;
  state.readMark = true;
  setPlaying(false, false);
  buildReadTokens();
  window.__tokens = readTokens.map(x => ({ cs: x.charStart, top: Math.round(x.top), w: Math.round(x.w) }));
}, text);
await page.waitForTimeout(200);

const snap = () => page.evaluate(() => {
  const m = document.getElementById('readMark');
  // 当前高亮 token 的 charStart：用 head 反查
  let hit = null;
  if (readTokens && readTokens.length){
    for (let i=0;i<readTokens.length;i++){
      const t=readTokens[i];
      if (readHeadContentY >= t.top - 2 && readHeadContentY <= t.top + t.h + 2){ hit={i, cs:t.charStart, txt:(t.node&&t.node.nodeValue||'').slice(t.start,t.end)}; break; }
    }
  }
  return {
    maxOffset: Math.round(maxOffset()), offset: Math.round(offset), head: Math.round(readHeadContentY),
    caret: caretSeekOffset, playing, hit,
    markDisplay: m.style.display, markTop: Math.round(m.getBoundingClientRect().top - viewport.getBoundingClientRect().top),
    totalChars: (scrollText.textContent||'').length,
  };
});

const before = await snap();
const box = await page.locator('#viewport').boundingBox();
// 点击提词区中部（约第 75 字处）
await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
await page.waitForTimeout(200);
const afterClick = await snap();
await page.locator('#btnPlay').click();
await page.waitForTimeout(200);
const afterPlay = await snap();
await page.waitForTimeout(700);
const after1s = await snap();

console.log(JSON.stringify({ before, afterClick, afterPlay, after1s }, null, 2));
await browser.close();
