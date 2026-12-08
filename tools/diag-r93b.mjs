import { chromium, webkit } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const URL = pathToFileURL(path.resolve('index.html')).href;

async function run(name, engine, opts = {}) {
  const browser = await engine.launch(opts);
  const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
  page.on('pageerror', e => console.log(`[${name}][pageerror]`, e.message));
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'x', initDataUnsafe: { user: { first_name: 'T' } }, ready(){}, expand(){}, setHeaderColor(){}, setBackgroundColor(){}, openTelegramLink(){}, switchInlineQuery(){} } };
  });
  await page.goto(URL);
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    scrollText.textContent = Array.from({ length: 80 }, (_, i) =>
      `第${i + 1}行 32304c23-2917-4fc0-bf33-38208c7ae383 天哪我们居然建了60个讲稿内容用于测试高亮定位和滚动条表现。`
    ).join('\n');
    readTokensDirty = true;
    state.readMark = true;
    document.getElementById('app').classList.remove('voice-following');
    setPlaying(false, false);
    buildReadTokens();
    // 暂停态停在中部
    offset = Math.round(maxOffset() * 0.5);
    readHeadContentY = offset + readHeadScreenY();
    viewport.scrollTop = offset;
    programmaticScrollTarget = offset;
  });
  await page.waitForTimeout(250);

  const snap = () => page.evaluate(() => ({
    offset: Math.round(offset), head: Math.round(readHeadContentY),
    scrollTop: Math.round(viewport.scrollTop), caret: caretSeekOffset,
    playing, reachedEnd,
    selAnchor: (() => { const s = window.getSelection(); return s && s.rangeCount ? s.anchorOffset + '@' + (s.anchorNode && s.anchorNode.nodeType === 3 ? s.anchorNode.nodeValue.slice(0, 8) : s.anchorNode && s.anchorNode.tagName) : null; })(),
  }));
  const before = await snap();
  // 真实鼠标点击提词区中部
  const box = await page.locator('#viewport').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await page.waitForTimeout(250);
  const afterClick = await snap();
  await page.locator('#btnPlay').click();
  await page.waitForTimeout(250);
  const afterPlay = await snap();
  // 高亮几何
  const mark = await page.evaluate(() => {
    const m = document.getElementById('readMark');
    const r = m.getBoundingClientRect();
    const vp = viewport.getBoundingClientRect();
    return { display: m.style.display, top: Math.round(r.top - vp.top), left: Math.round(r.left - vp.left), w: Math.round(r.width), headY: Math.round(readHeadContentY), scrollTop: Math.round(viewport.scrollTop), offset: Math.round(offset) };
  });
  console.log(`\n===== ${name} =====`);
  console.log(JSON.stringify({ before, afterClick, afterPlay, mark }, null, 2));
  await browser.close();
}

await run('chromium-realclick', chromium);
await run('webkit-realclick', webkit);
