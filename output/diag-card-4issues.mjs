import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;

async function boot(page) {
  await page.addInitScript(() => {
    window.__tgLinks = [];
    window.__opened = [];
    window.__shareCalls = [];
    window.__drawTexts = [];
    window.Telegram = { WebApp: {
      initData: 'diag-init-data',
      initDataUnsafe: { user: { first_name: 'Diag', last_name: '' }, start_param: '' },
      ready() {}, expand() {}, setHeaderColor() {}, setBackgroundColor() {},
      openTelegramLink(u) { window.__tgLinks.push('openTelegramLink:' + u); },
      openLink(u) { window.__opened.push('openLink:' + u); },
      switchInlineQuery() { window.__opened.push('switchInlineQuery'); },
      showConfirm(m, cb) { if (typeof cb === 'function') cb(true); },
    }};
    Object.defineProperty(navigator, 'share', { configurable: true, value: async function (d) {
      window.__shareCalls.push({ names: (d.files || []).map(f => f.name), text: d.text, url: d.url });
    }});
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    window.open = function (u) { window.__opened.push('window.open:' + u); return null; };
    if (window.CanvasRenderingContext2D) {
      const p = window.CanvasRenderingContext2D.prototype;
      const o = p.fillText;
      p.fillText = function (tx, x, y, m) { window.__drawTexts.push(String(tx)); return o.call(this, tx, x, y, m); };
    }
  });
  await page.route('https://telegram.org/js/telegram-web-app.js', r => r.abort());
  await page.goto(PAGE_URL);
  await page.waitForTimeout(120);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await boot(page);

  const free = await page.evaluate(() => {
    window.__drawTexts = [];
    state.isPro = false;
    generateCard();
    return {
      isPro: isPro(),
      tag: document.getElementById('cardExportTag').textContent,
      watermarkText: t('cardGeneratedBy'),
      drawn: window.__drawTexts.includes(t('cardGeneratedBy')),
    };
  });
  console.log('SCENARIO_A_FREE_WATERMARK', JSON.stringify(free));

  const pro = await page.evaluate(() => {
    window.__drawTexts = [];
    state.isPro = true;
    generateCard();
    return {
      isPro: isPro(),
      tag: document.getElementById('cardExportTag').textContent,
      drawn: window.__drawTexts.includes(t('cardGeneratedBy')),
      canvasW: window.__canvases && window.__canvases.length ? window.__canvases[window.__canvases.length - 1].width : null,
    };
  });
  console.log('SCENARIO_B_PRO_NO_WATERMARK', JSON.stringify(pro));

  const save = await page.evaluate(() => {
    state.displayName = '诊断用户';
    state.isPro = true;
    window.__shareCalls = [];
    generateFinishCard();
    const before = document.getElementById('saveSheet').classList.contains('hidden');
    document.getElementById('btnFinishSave').click();
    const after = document.getElementById('saveSheet').classList.contains('hidden');
    return {
      finishCardDataUrlLen: String(finishCardDataUrl || '').length,
      saveSheetHiddenBefore: before,
      saveSheetHiddenAfter: after,
      shareCalls: window.__shareCalls.length,
      toast: document.getElementById('toast').textContent,
    };
  });
  console.log('SCENARIO_C_FINISH_SAVE', JSON.stringify(save));

  const link = await page.evaluate(() => {
    window.__tgLinks = []; window.__opened = [];
    const el = document.getElementById('saveSheetLink');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return { href: el.getAttribute('href'), tgLinks: window.__tgLinks, opened: window.__opened, shareCalls: window.__shareCalls.length };
  });
  console.log('SCENARIO_D_SAVESHEET_LINK_CLICK', JSON.stringify(link));

  const finishLink = await page.evaluate(() => {
    window.__tgLinks = []; window.__opened = [];
    const el = document.getElementById('finishUrlLink');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return { href: el.getAttribute('href'), tgLinks: window.__tgLinks, opened: window.__opened, shareCalls: window.__shareCalls.length };
  });
  console.log('SCENARIO_E_FINISH_LINK_CLICK', JSON.stringify(finishLink));

  const share = await page.evaluate(() => {
    window.__tgLinks = []; window.__shareCalls = [];
    generateFinishCard();
    document.getElementById('btnFinishShare').click();
    return { tgLinks: window.__tgLinks, shareCalls: window.__shareCalls.length };
  });
  console.log('SCENARIO_F_FINISH_SHARE', JSON.stringify(share));
} finally {
  await browser.close();
}
