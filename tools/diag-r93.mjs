import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const URL = pathToFileURL(path.resolve('index.html')).href;
const browser = await chromium.launch();

async function run(projectName, launchOpts) {
  const b = await chromium.launch(launchOpts);
  const page = await b.newPage({ viewport: { width: 390, height: 760 } });
  page.on('pageerror', e => console.log(`[${projectName}][pageerror]`, e.message));
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test-init-data', initDataUnsafe: { user: { first_name: 'T' } }, ready(){}, expand(){}, setHeaderColor(){}, setBackgroundColor(){}, openTelegramLink(){}, switchInlineQuery(){} } };
  });
  await page.goto(URL);
  await page.waitForTimeout(600);

  const out = await page.evaluate(async () => {
    const R = {};
    // 造一份长稿（含 UUID，复现真机文案）
    scrollText.textContent = Array.from({ length: 80 }, (_, i) =>
      `第${i + 1}行 32304c23-2917-4fc0-bf33-38208c7ae383 天哪我们居然建了60个讲稿内容用于测试高亮定位和滚动条表现。`
    ).join('\n');
    readTokensDirty = true;
    state.readMark = true;
    state.speedUnit = 'px'; state.speedPx = 60;
    document.getElementById('app').classList.remove('voice-following');

    // ---------- BUG1: playing 时两条滚动条 ----------
    setPlaying(false, false);
    R.beforePlay = {
      overflowY: getComputedStyle(viewport).overflowY,
      scrollbarW: viewport.offsetWidth - viewport.clientWidth,
      progressDisplay: getComputedStyle(document.getElementById('playProgress')).display,
      playingClass: document.getElementById('app').classList.contains('playing'),
    };
    setPlaying(true);
    await new Promise(r => setTimeout(r, 200));
    R.playing = {
      overflowY: getComputedStyle(viewport).overflowY,
      scrollbarW: viewport.offsetWidth - viewport.clientWidth,
      progressDisplay: getComputedStyle(document.getElementById('playProgress')).display,
      playingClass: document.getElementById('app').classList.contains('playing'),
      voiceClass: document.getElementById('app').classList.contains('voice-following'),
    };

    // ---------- BUG2: 暂停后高亮错位 ----------
    // 模拟播放推进到中段：直接设 offset/head 并重画
    buildReadTokens();
    offset = Math.round(maxOffset() * 0.5);
    readHeadContentY = offset + readHeadScreenY();
    updateReadMark(true);
    await new Promise(r => setTimeout(r, 80));
    const mark = document.getElementById('readMark');
    const vpR = viewport.getBoundingClientRect();
    const mkR = mark.getBoundingClientRect();
    const headScreenY = vpR.top + readHeadScreenY();
    R.playingMark = {
      display: mark.style.display,
      markTop: Math.round(mkR.top), markLeft: Math.round(mkR.left), markW: Math.round(mkR.width),
      headScreenY: Math.round(headScreenY),
      deltaY: Math.round(mkR.top - headScreenY),
      offset, head: Math.round(readHeadContentY), scrollTop: Math.round(viewport.scrollTop),
      transform: scrollText.style.transform,
    };
    // 暂停（keepMark=true）
    setPlaying(false, true);
    await new Promise(r => setTimeout(r, 120));
    const mkR2 = mark.getBoundingClientRect();
    R.pausedMark = {
      display: mark.style.display,
      markTop: Math.round(mkR2.top), markLeft: Math.round(mkR2.left), markW: Math.round(mkR2.width),
      headScreenY: Math.round(headScreenY),
      deltaY: Math.round(mkR2.top - headScreenY),
      offset, head: Math.round(readHeadContentY), scrollTop: Math.round(viewport.scrollTop),
      transform: scrollText.style.transform,
    };

    // ---------- BUG3: 暂停后点击定位 → 复位到开头 ----------
    // 先停在中部
    offset = Math.round(maxOffset() * 0.6);
    readHeadContentY = offset + readHeadScreenY();
    viewport.scrollTop = offset;
    programmaticScrollTarget = offset;
    await new Promise(r => setTimeout(r, 60));
    const before = { offset: Math.round(offset), head: Math.round(readHeadContentY), scrollTop: Math.round(viewport.scrollTop), caret: caretSeekOffset };
    // 点在视口中部偏下的文字
    const r = scrollText.getBoundingClientRect();
    const cy = vpR.top + vpR.height * 0.5;
    const cx = vpR.left + vpR.width * 0.5;
    scrollText.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: cx, clientY: cy }));
    await new Promise(r => setTimeout(r, 120));
    const after = { offset: Math.round(offset), head: Math.round(readHeadContentY), scrollTop: Math.round(viewport.scrollTop), caret: caretSeekOffset, reachedEnd };
    // 再点播放看起点
    const beforeToggle = { offset: Math.round(offset), head: Math.round(readHeadContentY), caret: caretSeekOffset };
    togglePlay();
    await new Promise(r => setTimeout(r, 60));
    const afterToggle = { offset: Math.round(offset), head: Math.round(readHeadContentY), playing };
    R.clickSeek = { before, after, beforeToggle, afterToggle };

    return R;
  });
  console.log(`\n===== ${projectName} =====`);
  console.log(JSON.stringify(out, null, 2));
  await b.close();
}

await run('chromium', {});
await browser.close();
