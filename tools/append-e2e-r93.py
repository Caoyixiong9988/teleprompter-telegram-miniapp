import io

p = 'e2e/a-layer.spec.mjs'
s = io.open(p, encoding='utf-8').read()

block = r'''

/* ★ 九十三轮：真机截图暴露的三问题回归 */

test('A35 九十三轮：播放态隐藏原生滚动条伪元素（iOS 双滚动条）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const css = Array.from(document.querySelectorAll('style')).map(s => s.textContent).join('\n');
    const vpRule = /#app\.playing #viewport\s*\{[^}]*-webkit-overflow-scrolling:\s*auto/.test(css);
    const sbRule = /#app\.playing #viewport::-webkit-scrollbar[^{]*\{[^}]*display:\s*none/.test(css);
    document.getElementById('app').classList.add('playing');
    return {
      vpRule, sbRule,
      progressDisplay: getComputedStyle(document.getElementById('playProgress')).display,
      playingOverflow: getComputedStyle(viewport).overflowY,
    };
  });
  expect(r.vpRule, '播放态必须关掉触控滚动层（-webkit-overflow-scrolling:auto）').toBe(true);
  expect(r.sbRule, '播放态必须显式隐藏原生滚动条伪元素').toBe(true);
  expect(r.progressDisplay, '播放态只留蓝色进度条').toBe('block');
  expect(r.playingOverflow).toBe('hidden');
});

test('A36 九十三轮：暂停重画黄块 —— 不随 scrollTop 飞出屏幕（错位修复）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    scrollText.textContent = Array.from({ length: 80 }, (_, i) => `第${i + 1}行 台词内容用于测试暂停高亮定位。`).join('\n');
    readTokensDirty = true; state.readMark = true;
    document.getElementById('app').classList.remove('voice-following');
    setPlaying(false, false); buildReadTokens();
    offset = Math.round(maxOffset() * 0.5);
    readHeadContentY = offset + readHeadScreenY();
    setPlaying(true);
    await new Promise(res => setTimeout(res, 80));
    const mark = document.getElementById('readMark');
    const vp = viewport.getBoundingClientRect();
    const playingTop = Math.round(mark.getBoundingClientRect().top - vp.top);
    const playingDisplay = mark.style.display;
    setPlaying(false, true);
    await new Promise(res => setTimeout(res, 80));
    const pausedTop = Math.round(mark.getBoundingClientRect().top - vp.top);
    const pausedDisplay = mark.style.display;
    return { playingTop, pausedTop, playingDisplay, pausedDisplay, headScreenY: Math.round(readHeadScreenY()) };
  });
  expect(r.playingDisplay, '播放时黄块必须显示').toBe('block');
  expect(r.pausedDisplay, '暂停时黄块必须保留').toBe('block');
  expect(Math.abs(r.pausedTop - r.playingTop), '暂停不得让黄块飞出屏幕').toBeLessThan(200);
  expect(r.pausedTop, '暂停黄块必须落在视口内').toBeGreaterThan(-50);
  expect(r.pausedTop, '暂停黄块必须落在视口内').toBeLessThan(760);
});

test('A37 九十三轮：点击定位清除 caret 意图 —— 播放从点击处继续（不复位开头）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    scrollText.textContent = Array.from({ length: 80 }, (_, i) => `第${i + 1}行 台词内容用于测试点击定位。`).join('\n');
    readTokensDirty = true; state.readMark = true;
    setPlaying(false, false); buildReadTokens();
    offset = Math.round(maxOffset() * 0.8);
    readHeadContentY = offset + readHeadScreenY();
    viewport.scrollTop = offset; programmaticScrollTarget = offset;
    caretSeekOffset = 0;
    const caretWritten = caretSeekOffset;
    const vp = viewport.getBoundingClientRect();
    seekAtClientY(vp.top + vp.height * 0.5, vp.left + vp.width * 0.5);
    const afterSeek = { offset: Math.round(offset), head: Math.round(readHeadContentY), caret: caretSeekOffset, ignore: Date.now() < caretSeekIgnoreUntil };
    document.dispatchEvent(new Event('selectionchange'));
    const caretAfterLaterSel = caretSeekOffset;
    togglePlay();
    const afterPlay = { offset: Math.round(offset), head: Math.round(readHeadContentY), playing };
    return { caretWritten, afterSeek, caretAfterLaterSel, afterPlay };
  });
  expect(r.caretWritten).toBe(0);
  expect(r.afterSeek.caret, '显式定位必须清掉 caret 意图').toBe(null);
  expect(r.afterSeek.ignore, '必须开忽略窗口防止后续 selectionchange 写回').toBe(true);
  expect(r.caretAfterLaterSel, '忽略窗口内 selectionchange 不得写回 caret').toBe(null);
  expect(r.afterPlay.offset, '播放必须从点击位置继续，不得回开头').toBeGreaterThan(r.afterSeek.offset - 100);
  expect(r.afterPlay.offset, '播放起点不得是开头').toBeGreaterThan(1000);
  expect(r.afterPlay.playing).toBe(true);
});
'''

if 'A35 九十三轮' not in s:
    io.open(p, 'w', encoding='utf-8').write(s + block)
    print('appended')
else:
    print('already present')
