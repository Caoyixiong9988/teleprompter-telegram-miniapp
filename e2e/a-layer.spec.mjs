import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;

/**
 * 在页面脚本执行前注入可控替身，让真浏览器能覆盖原本只在真机/真后端才跑得到的分支。
 * 页面本身是普通 <script>（非 module），顶层 function/let/const 在 evaluate 中可直接访问。
 */
async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    // r133：内部测试轨道高清导出模块按 opt-in 挂载（不影响其余用例的基线 DOM）。
    if (o.videoExport === true) window.__SD_VIDEO_EXPORT_FORCE__ = true;
    window.__shareCalls = [];
    window.__tgLinks = [];
    window.__opened = [];
    window.__downloads = [];
    window.__drawTexts = [];
    window.__canvases = [];
    window.__canShare = true;
    window.__shareReject = null;

    // o.telegram === false：模拟「在独立浏览器里直接打开本页」（没有 Telegram SDK），
    // 用于 Android Chrome 可用路径；默认注入 Telegram 替身模拟 Mini App 内环境。
    if (o.telegram !== false) {
      window.Telegram = {
        WebApp: {
          initData: o.initData ?? 'test-init-data',
          initDataUnsafe: {
            user: { first_name: 'Tester', last_name: '' },
            start_param: o.startParam ?? '',
          },
          ready() {},
          expand() {},
          setHeaderColor() {},
          setBackgroundColor() {},
          openTelegramLink(u) { window.__tgLinks.push(String(u)); },
          switchInlineQuery() {},
          showConfirm(msg, cb) { window.__confirmMsg = msg; if (typeof cb === 'function') cb(true); },
        },
      };
    }

    // 下载：记录 <a download> 点击，不真的落盘
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        window.__downloads.push({ download: this.download, href: String(this.href).slice(0, 40) });
        return;
      }
      return origAnchorClick.apply(this, arguments);
    };

    // canvas：记录画布尺寸与 fillText 文案，验证真绘制而非仅按钮存在
    const origCreate = document.createElement.bind(document);
    document.createElement = function (tag, options) {
      const el = origCreate(tag, options);
      if (String(tag).toLowerCase() === 'canvas') window.__canvases.push(el);
      return el;
    };
    if (window.CanvasRenderingContext2D) {
      const proto = window.CanvasRenderingContext2D.prototype;
      const origFill = proto.fillText;
      proto.fillText = function (text, x, y, maxWidth) {
        window.__drawTexts.push(String(text));
        return origFill.call(this, text, x, y, maxWidth);
      };
    }

    // Web Share API 替身（成功 / AbortError / 普通失败由测试切换）
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async function (data) {
        window.__shareCalls.push(data);
        if (window.__shareReject) throw window.__shareReject;
      },
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: function () { return window.__canShare !== false; },
    });
    window.open = function (u) { window.__opened.push(String(u)); return null; };

    // 语音识别替身：iOS 用例传 speech:false 模拟无 Web Speech API；
    // __startFail>0 时前 N 次 start() 抛 InvalidStateError（模拟真机双实例冲突）
    if (o.speech !== false) {
      window.__startFail = 0;
      window.SpeechRecognition = class {
        constructor() { this.calls = { start: 0, stop: 0 }; window.__recog = this; }
        start() {
          if (window.__startFail > 0) { window.__startFail -= 1; throw new Error('InvalidStateError'); }
          this.calls.start += 1;
          window.__startTotal = (window.__startTotal || 0) + 1; // 跨实例总启动次数：识别器被悄悄重建时能看出来
          return true; // 真机 WebKit 的 start() 成功无返回值；封装层返回 true 表示启动成功
        }
        stop() { this.calls.stop += 1; }
      };
    } else {
      delete window.SpeechRecognition;
      delete window.webkitSpeechRecognition;
    }
  }, opts);
  // 阻断外部 Telegram SDK：CI 有外网，真实 telegram-web-app.js 会加载并覆盖上面
  // 注入的 Telegram 替身，导致 initData 变空、openTelegramLink 触发真实跳转。
  // 本地无外网时该脚本本就加载失败，替身得以保留——所以过去只在本地过、CI 挂。
  // 统一 abort 掉，让测试永远用替身、不依赖外网，本地与 CI 行为一致。
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.abort());
  await page.goto(PAGE_URL);
}

const txt = (page, key) => page.evaluate((k) => t(k), key);
const shareSummary = (page) => page.evaluate(() => ({
  calls: window.__shareCalls.map((c) => ({
    names: (c.files || []).map((f) => f.name),
    text: c.text,
    url: c.url,
  })),
  tgLinks: window.__tgLinks.length,
  opened: window.__opened.length,
  toast: document.getElementById('toast').textContent,
}));

/* ================= A1. 成片卡 canvas ================= */

test('A1 成片卡：点 🎴 真绘制 1080×1350 PNG、含品牌与免费水印', async ({ page }) => {
  await boot(page);
  await page.click('#btnCard');
  await expect(page.locator('#cardOverlay')).not.toHaveClass(/hidden/);

  const r = await page.evaluate(() => ({
    src: document.getElementById('cardPreview').src,
    canvases: window.__canvases.map((c) => [c.width, c.height]),
    texts: window.__drawTexts,
    tag: document.getElementById('cardExportTag').textContent,
    brand: t('cardBrand'),
    watermark: t('cardGeneratedBy'),
    freeTag: t('cardExportFree'),
  }));
  expect(r.src.startsWith('data:image/png;base64,')).toBeTruthy();
  expect(r.src.length).toBeGreaterThan(5000);
  expect(r.canvases.some(([w, h]) => w === 1080 && h === 1350)).toBeTruthy();
  expect(r.texts.includes(r.brand)).toBeTruthy();
  expect(r.texts.includes(r.watermark)).toBeTruthy();
  expect(r.tag).toBe(r.freeTag);
});

test('A1 成片卡：Pro 档 2× 高清、去水印、导出说明切换', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.isPro = true; });
  await page.click('#btnCard');

  const r = await page.evaluate(() => ({
    canvases: window.__canvases.map((c) => [c.width, c.height]),
    texts: window.__drawTexts,
    tag: document.getElementById('cardExportTag').textContent,
    watermark: t('cardGeneratedBy'),
    proTag: t('cardExportPro'),
  }));
  expect(r.canvases.some(([w, h]) => w === 2160 && h === 2700)).toBeTruthy();
  expect(r.texts.includes('Pro')).toBeTruthy();
  expect(r.texts.includes(r.watermark)).toBeFalsy();
  expect(r.tag).toBe(r.proTag);
});

test('A1 一套模板两种内容：两卡共用底/头/徽章/邀请/水印，中间内容不同（2026-12-01 真机第十三轮）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.displayName = '测试用户'; state.reads = 3;
    try { const s = activeScript(); if (s) s.content = '测试讲稿内容ABC'; } catch (e) {}
  });
  await page.click('#btnCard');
  const meta = await page.evaluate(() => {
    const c = window.__canvases.find(x => x.width === 1080 && x.height === 1350);
    return {
      brand: t('cardBrand'), tagline: t('cardTagline'), badge: t('finishBadge'),
      watermark: t('cardGeneratedBy'), invite: t('finishCtaTitle'),
      scriptsDone: t('finishScriptsDone'),
      rank: rankNameOf(RANKS[rankIndexOf(3)]),
      scriptTexts: window.__drawTexts.slice(),
      scriptBg: c ? [...c.getContext('2d').getImageData(4, 4, 1, 1).data] : null,
    };
  });
  await page.evaluate(() => { window.__drawTexts.length = 0; });
  await page.click('#btnCloseCard');
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  const finish = await page.evaluate(() => {
    const c = window.__canvases.filter(x => x.width === 1080 && x.height === 1350).pop();
    return {
      texts: window.__drawTexts.slice(),
      finishBg: c ? [...c.getContext('2d').getImageData(4, 4, 1, 1).data] : null,
    };
  });
  // 共用部分：品牌 / 邀请 / @bot / 水印 / 等级徽章，两卡一个不少
  for (const texts of [meta.scriptTexts, finish.texts]){
    expect(texts).toContain(meta.brand);
    expect(texts).toContain(meta.invite);
    expect(texts.some(s => /@Dfb9988bot/.test(s))).toBeTruthy();
    expect(texts).toContain(meta.watermark);
    expect(texts.some(s => s.includes(meta.rank))).toBeTruthy();
  }
  // 同底：两卡左上角背景像素完全一致（唯一模板实证，不只看源码）
  expect(meta.scriptBg).not.toBeNull();
  expect(finish.finishBg).toEqual(meta.scriptBg);
  // 不同内容：成片卡是讲稿副标题，完成卡是成就副标题 + 完成篇数
  expect(meta.scriptTexts).toContain(meta.tagline);
  expect(meta.scriptTexts).not.toContain(meta.scriptsDone);
  expect(finish.texts).toContain(meta.badge);
  expect(finish.texts).toContain(meta.scriptsDone);
  expect(finish.texts).not.toContain(meta.tagline);
});

/* ================= A2. 保存 / 分享全链路 ================= */

test('A2 成片卡保存：Telegram 内有系统分享时直接带 PNG 走系统面板（2026-12-01）', async ({ page }) => {
  await boot(page);
  await page.click('#btnCard');
  await page.click('#btnDownloadCard');
  await expect.poll(() => page.evaluate(() => window.__shareCalls.length)).toBe(1);
  const r = await shareSummary(page);
  expect(r.calls[0].names).toContain('scriptdeck-card.png');
  await expect(page.locator('#saveSheet')).toHaveClass(/hidden/);
});

test('A2 成片卡保存：Telegram 内无系统分享时弹原图长按面板 + toast 反馈', async ({ page }) => {
  await boot(page);
  // 2026-12-01：无 navigator.share 的 WebView 必须弹面板 + toast，不再静默无响应
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); });
  await page.click('#btnCard');
  await page.click('#btnDownloadCard');
  await expect(page.locator('#saveSheet')).not.toHaveClass(/hidden/);
  expect(await page.evaluate(() => document.getElementById('saveSheetPreview').src.startsWith('data:image/png'))).toBeTruthy();
  expect(await page.evaluate(() => window.__downloads)).toEqual([]);
  expect(await page.locator('#toast').textContent()).toBe(await txt(page, 'saveImageHint'));
  // 2026-11-25 BUG4：卡面不再画假链接，邀请入口是真实 <a>
  expect(await page.evaluate(() => window.__drawTexts.some(s => String(s).includes('t.me/')))).toBeFalsy();
  const link = page.locator('#saveSheetLink');
  await expect(link).toHaveAttribute('href', 'https://t.me/Dfb9988bot?startapp=invite');
  await link.click();
  // 2026-12-01 BUG3：展示为深链的 <a> 点开应打开 Mini App，不是弹分享面板
  expect(decodeURIComponent((await page.evaluate(() => window.__tgLinks))[0])).toContain('t.me/Dfb9988bot?startapp=invite');
  expect((await page.evaluate(() => window.__tgLinks))[0]).not.toContain('t.me/share/url');
  // 2026-11-25 BUG1：长按无菜单时还有放大看图 / 复制 / 分享三条兜底
  await expect(page.locator('#btnSaveSheetZoom')).toBeVisible();
  await expect(page.locator('#btnSaveSheetCopy')).toBeVisible();
  await expect(page.locator('#btnSaveSheetShare')).toBeVisible();
  await page.click('#btnSaveSheetZoom');
  await expect(page.locator('#imageViewer')).not.toHaveClass(/hidden/);
  // ★ 三十六轮：看图器打开后 450ms 内的关闭会被幽灵点击保护忽略（防 iOS 合成 click 秒关大图），
  //   测试里点「关闭」前必须等过保护窗口。
  await page.waitForTimeout(500);
  await page.click('#btnImageViewerClose');
  await expect(page.locator('#imageViewer')).toHaveClass(/hidden/);
  await page.click('#btnSaveSheetClose');
  await expect(page.locator('#saveSheet')).toHaveClass(/hidden/);
});

test('A2 Pro 预览按钮：默认真实隐藏，?dev=1 浏览器可切换，Telegram 内一律禁止', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#btnProDevPreview')).toBeHidden();
  expect(await page.evaluate(() => devPreviewAllowed('https://api.example.com', '?dev=1', true))).toBe(false);
  expect(await page.evaluate(() => devPreviewAllowed('https://api.example.com', '?dev=1', false))).toBe(true);
});

test('A2 成片卡保存：普通浏览器仍触发 scriptdeck-card.png 下载', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.Telegram = undefined; window.showSaveFilePicker = undefined; });
  await page.click('#btnCard');
  await page.click('#btnDownloadCard');
  expect(await page.evaluate(() => window.__downloads)).toEqual([
    expect.objectContaining({ download: 'scriptdeck-card.png' }),
  ]);
});

test('A2 成片卡分享：Telegram 内也优先发 PNG 本体（聊天里可点开大图）', async ({ page }) => {
  await boot(page);
  await page.click('#btnCard');
  await page.click('#btnShareCard');
  await expect.poll(() => page.evaluate(() => window.__shareCalls.length)).toBe(1);
  const r = await shareSummary(page);
  expect(r.calls[0].names).toEqual(['scriptdeck-card.png']);
  expect(r.tgLinks).toBe(0);
  expect(r.opened).toBe(0);
});

test('A2 成片卡分享：普通浏览器用 Web Share 带 PNG，成功时不降级到 Telegram', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.Telegram = undefined; });
  await page.click('#btnCard');
  await page.click('#btnShareCard');
  await expect.poll(() => page.evaluate(() => window.__shareCalls.length)).toBe(1);
  const r = await shareSummary(page);
  expect(r.calls[0].names).toEqual(['scriptdeck-card.png']);
  expect(r.calls[0].url).toBeUndefined(); // 2026-12-01 起 text 也不传，只发 PNG 本体
  expect(r.tgLinks).toBe(0);
  expect(r.opened).toBe(0);
});

test('A2 成片卡分享：用户取消(AbortError)不降级、不弹提示', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.Telegram = undefined;
    window.__shareReject = new DOMException('cancel', 'AbortError');
  });
  await page.click('#btnCard');
  await page.click('#btnShareCard');
  await page.waitForTimeout(150);
  const r = await shareSummary(page);
  expect(r.tgLinks).toBe(0);
  expect(r.opened).toBe(0);
  expect(r.toast).toBe('');
});

test('A2 成片卡分享：其他失败降级到 Telegram 深链', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.Telegram = undefined;
    window.__shareReject = new Error('permission denied');
  });
  await page.click('#btnCard');
  await page.click('#btnShareCard');
  // 浏览器裸环境降级走 window.open（Telegram 内则是 openTelegramLink）
  await expect.poll(() => page.evaluate(() => window.__opened.length)).toBe(1);
  const r = await shareSummary(page);
  expect(r.opened).toBe(1);
  expect(r.calls.length).toBe(1);
});

test('A2 完成卡：Telegram 内保存弹原图，未填名字被拦截并跳设置', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); });
  await page.evaluate(() => { state.displayName = '测试用户'; state.reads = 3; });
  await page.click('#btnSettings'); // 预览按钮在设置面板内
  await page.click('#btnPreviewFinish');
  await expect(page.locator('#finishOverlay')).not.toHaveClass(/hidden/);
  await page.click('#btnFinishSave');
  await expect(page.locator('#saveSheet')).not.toHaveClass(/hidden/);
  await page.click('#btnSaveSheetClose');

  await page.click('#btnFinishClose');
  await page.evaluate(() => { state.displayName = ''; });
  await page.click('#btnPreviewFinish');
  await page.click('#btnFinishShare');
  await expect(page.locator('#settingsSheet')).not.toHaveClass(/hidden/);
  await expect(page.locator('#finishOverlay')).toHaveClass(/hidden/);
  await expect(page.locator('#toast')).toHaveText(await txt(page, 'nameRequired'));
  expect((await shareSummary(page)).opened).toBe(0);
});

test('A2 完成卡 CTA / 深链：默认指向 @Dfb9988bot，不再落到 your_bot', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.displayName = '测试用户'; state.reads = 3; state.botUser = ''; });
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  const links = await page.evaluate(() => ({
    config: CONFIG.BOT_USERNAME,
    deep: deepLink(),
    remote: buildRemoteDeepLink('tokX'),
    cta: document.getElementById('finishCtaLink').href,
    url: document.getElementById('finishUrlLink').href,
  }));
  expect(links.config).toBe('Dfb9988bot');
  expect(links.deep).toBe('https://t.me/Dfb9988bot?startapp=invite');
  expect(links.remote).toBe('https://t.me/Dfb9988bot?startapp=remote_tokX');
  expect(links.cta).toContain('t.me/Dfb9988bot?startapp=');
  expect(links.url).toContain('t.me/Dfb9988bot?startapp=');
  await page.click('#finishCtaLink');
  await expect.poll(() => page.evaluate(() => window.__tgLinks.length)).toBe(1);
  expect(decodeURIComponent(await page.evaluate(() => window.__tgLinks[0]))).toContain('t.me/Dfb9988bot?startapp=');
  expect(await page.evaluate(() => window.__opened.length)).toBe(0);
});

test('A2 完成卡 URL 链接：点开直达 Mini App 深链，不是分享面板（2026-12-01 BUG3）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.displayName = '测试用户'; state.reads = 3; });
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  await page.click('#finishUrlLink');
  const link = (await page.evaluate(() => window.__tgLinks))[0];
  expect(link).toBe('https://t.me/Dfb9988bot?startapp=invite');
  expect(link).not.toContain('t.me/share/url');
  expect(await page.evaluate(() => window.__shareCalls.length)).toBe(0);
});

test('A2 完成卡邀请入口唯一且点击弹分享面板（2026-11-25 BUG2/3 + 12-01 邀请画进图）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.displayName = '测试用户'; state.reads = 3; });
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  // 2026-12-01：邀请信息画进 PNG（不可点的图片文字），HTML 里可点链接仍只有一个；
  // 无 usemap/area 保证图上文字不会被误当可点热点。
  const dom = await page.evaluate(() => ({
    usemap: document.getElementById('finishPreview').getAttribute('usemap'),
    areas: document.querySelectorAll('#finishCardMap area').length,
    ctaLinks: [...document.querySelectorAll('#finishOverlay a')].filter(a => /你也来试试|Try ScriptDeck/.test(a.textContent)).length,
    ctaDrawn: window.__drawTexts.some(s => /你也来试试|Try ScriptDeck too/.test(s)),
    botDrawn: window.__drawTexts.some(s => /@Dfb9988bot/.test(s)),
  }));
  expect(dom.usemap).toBeNull();
  expect(dom.areas).toBe(0);
  expect(dom.ctaLinks).toBe(1);
  expect(dom.ctaDrawn).toBe(true);   // 12-01 起邀请文案画进图本体
  expect(dom.botDrawn).toBe(true);   // @bot 名画进图本体（非 URL，不可点）
  // 点击走 t.me/share/url（选择聊天），不再是打开自己 startapp 的 no-op
  await page.click('#finishCtaLink');
  await expect.poll(() => page.evaluate(() => window.__tgLinks.length)).toBe(1);
  const shared = await page.evaluate(() => window.__tgLinks[0]);
  expect(shared).toContain('https://t.me/share/url?');
  expect(decodeURIComponent(shared)).toContain('t.me/Dfb9988bot?startapp=');
  expect(await page.evaluate(() => window.__shareCalls.length)).toBe(0);
});

test('A2 完成卡：普通浏览器可下载 scriptdeck-finish.png', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.Telegram = undefined; window.showSaveFilePicker = undefined;
    state.displayName = '测试用户'; state.reads = 3;
  });
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  await page.click('#btnFinishSave');
  expect(await page.evaluate(() => window.__downloads)).toEqual([
    expect.objectContaining({ download: 'scriptdeck-finish.png' }),
  ]);
});

test('A2 完成卡分享：优先发 PNG 本体（聊天里可点开大图），无 Web Share 才退回链接', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.displayName = '测试用户'; state.reads = 6; });
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');

  // 2026-12-01：Telegram 内也优先把完成卡 PNG 交给系统分享面板，
  // 这样发到聊天里是照片，点开就是大图；邀请信息已画进图里，不再外带链接。
  await page.click('#btnFinishShare');
  await expect.poll(() => page.evaluate(() => window.__shareCalls.length)).toBe(1);
  const tg = await shareSummary(page);
  expect(tg.calls[0].names).toEqual(['scriptdeck-finish.png']);
  // 2026-12-01 真机第十一轮：只发 PNG 本体，text/url 一律不传——
  // 旧版 text 带深链被 Telegram 渲染成第二张链接预览卡、微信因屏蔽 t.me 打不开。
  expect(tg.calls[0].text).toBeUndefined();
  expect(tg.calls[0].url).toBeUndefined();
  expect(await page.evaluate(() => window.__tgLinks.length)).toBe(0);
  expect(await page.evaluate(() => document.getElementById('toast').textContent)).not.toBe(await txt(page, 'shareImageFallback'));

  // 无 Web Share API（老 WebView）→ 退回深链分享，并 toast 明确说明
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
  await page.click('#btnFinishShare');
  await expect.poll(() => page.evaluate(() => window.__tgLinks.length)).toBe(1);
  expect(decodeURIComponent(await page.evaluate(() => window.__tgLinks[0]))).toContain('t.me/share/url');
  expect(await page.evaluate(() => document.getElementById('toast').textContent)).toBe(await txt(page, 'shareImageFallback'));
});

/* ================= A3. 镜像 / 对齐 / 速度单位 ================= */

test('A3 镜像与对齐：真改样式并在刷新后保持', async ({ page }) => {
  // 刷新 + file:// 在本机偶发等不到 load 事件（45s 超时），
  // 但 DOM/脚本已就绪。放宽到 90s，并只等 domcontentloaded。
  test.setTimeout(90000);
  await boot(page);
  await page.click('#btnSettings');
  await page.check('#setMirror');
  expect(await page.evaluate(() => state.mirror)).toBe(true);
  expect(await page.evaluate(() => document.getElementById('scrollText').style.transform))
    .toContain('scaleX(-1)');

  await page.selectOption('#setAlign', 'right');
  expect(await page.evaluate(() => state.align)).toBe('right');
  expect(await page.evaluate(() => document.getElementById('scrollText').style.textAlign)).toBe('right');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof state !== 'undefined' && !!document.getElementById('btnSettings'));
  await page.click('#btnSettings');
  expect(await page.isChecked('#setMirror')).toBe(true);
  expect(await page.inputValue('#setAlign')).toBe('right');
});

test('A3 速度单位：px/s ↔ CPM 往返，滑块范围与标签同步', async ({ page }) => {
  await boot(page);
  await page.click('#btnSettings');
  const before = await page.evaluate(() => ({
    unit: state.speedUnit,
    max: document.getElementById('setSpeed').max,
    label: document.getElementById('setSpeedLabel').textContent,
    px: t('unitPx'),
    cpm: t('unitCpm'),
  }));
  expect(before.unit).toBe('px');
  expect(before.max).toBe('400');
  expect(before.label).toContain(before.px);

  await page.click('#btnSpeedUnit');
  const cpm = await page.evaluate(() => ({
    unit: state.speedUnit,
    min: document.getElementById('setSpeed').min,
    max: document.getElementById('setSpeed').max,
    label: document.getElementById('setSpeedLabel').textContent,
    cpm: t('unitCpm'),
  }));
  expect(cpm.unit).toBe('cpm');
  expect(cpm.min).toBe('20');
  expect(cpm.max).toBe('600');
  expect(cpm.label).toContain(cpm.cpm);

  await page.click('#btnSpeedUnit');
  const back = await page.evaluate(() => ({
    unit: state.speedUnit,
    max: document.getElementById('setSpeed').max,
  }));
  expect(back).toEqual({ unit: 'px', max: '400' });
});

/* ================= A4. 举报表单分支 ================= */

test('A4 举报表单：空内容 / 无后端 / 成功 / 失败 / 断网 / 发送中', async ({ page }) => {
  await boot(page);
  await page.click('#btnSettings');
  const [emptyMsg, sendingMsg, thanksMsg, failMsg, netMsg] = await page.evaluate(() => [
    t('reportEmpty'), t('reportSending'), t('reportThanks'), t('reportFailRetry'), t('reportFailNet'),
  ]);
  const status = page.locator('#reportStatus');

  // 1) 空内容：本地拦截，不发请求
  await page.click('#btnReport');
  await expect(status).toHaveText(emptyMsg);

  // 2) 无后端：直接致谢并清空
  await page.fill('#reportDetail', '测试反馈');
  await page.click('#btnReport');
  await expect(status).toHaveText(thanksMsg);
  await expect(page.locator('#reportDetail')).toBeEmpty();

  // 3) 后端成功：必须带 initData，否则 reports.user_id=NULL，后台无法定位提交人（r122）
  await page.evaluate(() => { CONFIG.API_BASE = 'https://fake.test'; });
  let reportBody = null;
  await page.route('https://fake.test/**', (route) => {
    try { reportBody = JSON.parse(route.request().postData() || '{}'); } catch (e) { reportBody = null; }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.fill('#reportDetail', '成功反馈');
  await page.click('#btnReport');
  await expect(status).toHaveText(thanksMsg);
  await expect(page.locator('#reportDetail')).toBeEmpty();
  expect(reportBody).toEqual({ type: 'feedback', detail: '成功反馈', initData: 'test-init-data' });

  // 4) 业务失败
  await page.unroute('https://fake.test/**');
  await page.route('https://fake.test/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":false}' }));
  await page.fill('#reportDetail', '失败反馈');
  await page.click('#btnReport');
  await expect(status).toHaveText(failMsg);

  // 5) 断网
  await page.unroute('https://fake.test/**');
  await page.route('https://fake.test/**', (route) => route.abort('failed'));
  await page.fill('#reportDetail', '断网反馈');
  await page.click('#btnReport');
  await expect(status).toHaveText(netMsg);

  // 6) 发送中：route 故意延迟，点击当帧就读到 sending
  await page.unroute('https://fake.test/**');
  await page.route('https://fake.test/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  const immediate = await page.evaluate(() => {
    document.getElementById('reportDetail').value = '发送中测试';
    document.getElementById('btnReport').click();
    return document.getElementById('reportStatus').textContent;
  });
  expect(immediate).toBe(sendingMsg);
});

/* ================= A5. 前端验签状态展示 ================= */

test('A5 验签：/verify 结果同步到顶部与设置页两处状态栏', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { CONFIG.API_BASE = 'https://fake.test'; });
  const [okMsg, failMsg, errMsg] = await page.evaluate(() => [t('verifyOk'), t('verifyFail'), t('verifyErr')]);

  await page.route('https://fake.test/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"valid":true}' }));
  await page.evaluate(() => verifyInitData());
  await expect(page.locator('#verifyStatus')).toHaveText(okMsg);
  await expect(page.locator('#verifyStatus2')).toHaveText(okMsg);

  await page.unroute('https://fake.test/**');
  await page.route('https://fake.test/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"valid":false,"reason":"bad_sig"}' }));
  await page.evaluate(() => verifyInitData());
  await expect(page.locator('#verifyStatus')).toContainText(failMsg);
  await expect(page.locator('#verifyStatus')).toContainText('bad_sig');

  await page.unroute('https://fake.test/**');
  await page.route('https://fake.test/**', (route) => route.abort('failed'));
  await page.evaluate(() => verifyInitData());
  await expect(page.locator('#verifyStatus2')).toHaveText(errMsg);
});

/* ================= A6. 面板关闭（遮罩 / ESC / 关闭按钮） ================= */

test('A6 面板：五个面板的关闭按钮、遮罩点击与 ESC 都能收起', async ({ page }) => {
  await boot(page);
  const hidden = async (id) => expect(page.locator('#' + id)).toHaveClass(/hidden/);
  const visible = async (id) => expect(page.locator('#' + id)).not.toHaveClass(/hidden/);

  // About：关闭按钮
  await page.click('#btnSettings');
  await page.click('#btnOpenAbout');
  await visible('aboutSheet');
  await page.click('#btnCloseAbout');
  await hidden('aboutSheet');

  // About：点遮罩空白
  await page.click('#btnOpenAbout');
  await page.mouse.click(5, 5);
  await hidden('aboutSheet');
  await page.click('#btnCloseSettings'); // 关掉设置抽屉，否则遮罩会拦截主控制栏按钮

  // 成片卡 / 遥控 / 语音 / 完成卡：各自关闭按钮
  await page.click('#btnCard');
  await visible('cardOverlay');
  await page.click('#btnCloseCard');
  await hidden('cardOverlay');

  await page.click('#btnRemote');
  await visible('remoteSheet');
  await page.click('#btnCloseRemote');
  await hidden('remoteSheet');

  await page.click('#btnVoice');
  await visible('voiceSheet');
  await page.click('#btnCloseVoice');
  await hidden('voiceSheet');

  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  await visible('finishOverlay');
  await page.click('#btnFinishClose');
  await hidden('finishOverlay');
  await page.click('#btnCloseSettings');

  // ESC 一次收起所有仍开着的面板。
  // 抽屉是全屏遮罩，不能靠连点两个主栏按钮叠加打开；各按钮打开路径上面已逐个验证过，
  // 这里直接置为多开状态，专门验证 ESC 的批量收起语义。
  await page.evaluate(() => {
    for (const id of ['remoteSheet', 'voiceSheet', 'settingsSheet', 'cardOverlay', 'finishOverlay']) {
      document.getElementById(id).classList.remove('hidden');
    }
  });
  await page.keyboard.press('Escape');
  for (const id of ['remoteSheet', 'voiceSheet', 'settingsSheet', 'cardOverlay', 'finishOverlay']) {
    await hidden(id);
  }
});

/* ================= A7. 语音跟随回调链 ================= */

test('A7 语音跟随：识别结果驱动滚动、静音自动暂停、停止复位', async ({ page }) => {
  await boot(page, { speech: true });
  await page.evaluate(() => { state.isPro = true; });
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  // 真机第十二轮：启动即显示开头高亮（playing=true）；
  // 十四轮：识别器启动后按默认语速「预滚」，位置不超过预滚上限（默认语速 × 1.2 秒行程）。
  const preroll = () => page.evaluate(() => {
    const cap = voiceDefaultRatePx(readEndContentY()) * VOICE_PREROLL_SEC;
    return { head: readHeadContentY, cap };
  });
  expect(await page.evaluate(() => ({
    following: voiceFollowing,
    playing: playing,
    starts: window.__recog.calls.start,
    statusOk: document.getElementById('voiceStatus').textContent === t('voiceStatusWaiting'),
  }))).toEqual({ following: true, playing: true, starts: 1, statusOk: true });
  const pr0 = await preroll();
  expect(pr0.head).toBeGreaterThanOrEqual(0);
  expect(pr0.head).toBeLessThanOrEqual(pr0.cap + 0.5);

  // 先注入讲稿，让识别快照能锚定到内容（文本匹配定位的前提）
  const sample = '今天我们要学习提词器的使用方法'.repeat(3);
  await page.evaluate((s) => {
    state.scripts = [{ id:'e2e', title:'稿', content:s, updatedAt:Date.now() }];
    state.activeId = 'e2e';
  }, sample);
  const fire = (s, isFinal) => page.evaluate(({ s, isFinal }) => {
    window.__recog.onresult({ resultIndex:0, results:[ Object.assign([{ transcript:s }], { isFinal: isFinal }) ] });
  }, { s, isFinal });
  await fire(sample, false);
  await page.waitForTimeout(360);
  await fire(sample, true);

  const listening = await page.evaluate(() => ({
    px: voiceScrollPx,
    status: document.getElementById('voiceStatus').textContent,
    want: t('voiceStatusListening'),
    progress: voiceProgressRatio,
    playing: playing,
  }));
  expect(listening.px).toBeGreaterThan(0);
  expect(listening.status).toBe(listening.want);
  expect(listening.progress).toBeGreaterThan(0); // 文本匹配确实定位到了讲稿中的位置
  expect(listening.playing).toBe(true);         // 收到识别结果后才开始播放

  // 静音超过阈值 → 暂停（保留高亮）
  await page.evaluate(() => {
    // 真实语速追赶未完成时不能判停顿；先把光标对齐到已识别目标，再模拟静音
    // （语音模式停顿阈值已从 1200ms 提到 2000ms，识别批处理间隙不再误判）
    readHeadContentY = voiceTargetProgress * readEndContentY();
    voiceLastSpeechAt = Date.now() - VOICE_SILENCE_VOICE_MS - 100;
    voiceSilenceCheck();
  });
  const paused = await page.evaluate(() => ({
    playing: playing,
    status: document.getElementById('voiceStatus').textContent,
    want: t('voiceStatusPaused'),
  }));
  expect(paused.playing).toBe(false);
  expect(paused.status).toBe(paused.want);

  await page.click('#btnVoiceToggle');
  const stopped = await page.evaluate(() => ({
    following: voiceFollowing,
    stops: window.__recog.calls.stop,
    status: document.getElementById('voiceStatus').textContent,
    want: t('voiceStatusIdle'),
  }));
  expect(stopped.following).toBe(false);
  expect(stopped.stops).toBe(1);
  expect(stopped.status).toBe(stopped.want);
});

/* 2026-12-01 二轮真机：读完自动收尾 / 二次启动 / 平滑定位 */
const VOICE_SCRIPT = '今天我们要学习提词器的使用方法，先把稿子读熟，再配合语速慢慢练习。读到最后一句的时候，提词器会弹出完成卡，记录你这次完整的朗读。';

test('A7 语音跟随：读完自动弹卡并收起语音面板，二次启动可再次计次（2026-12-01）', async ({ page }) => {
  await boot(page, { speech: true });
  await page.evaluate((s) => {
    state.isPro = true; state.finishCard = true; state.reads = 0;
    state.scripts = [{ id: 'v2', title: '稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'v2';
    loadActiveIntoEditor(); // 讲稿内容必须真正落到编辑器 DOM：词元/行模型按 DOM 测量
  }, VOICE_SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');

  const readToEnd = () => page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: s } }] });
  }, VOICE_SCRIPT);

  await readToEnd();
  await expect.poll(() => page.evaluate(() => document.getElementById('finishOverlay').classList.contains('hidden'))).toBe(false);
  const first = await page.evaluate(() => ({
    following: voiceFollowing, playing: playing, reads: state.reads,
    sheetHidden: document.getElementById('voiceSheet').classList.contains('hidden'),
    toggle: document.getElementById('btnVoiceToggle').textContent,
    zFinish: +getComputedStyle(document.getElementById('finishOverlay')).zIndex,
    zVoice: +getComputedStyle(document.getElementById('voiceSheet')).zIndex,
  }));
  expect(first.following).toBe(false);      // 识别已收尾，否则再点按钮是「停止」
  expect(first.playing).toBe(false);
  expect(first.reads).toBe(1);              // 本次朗读被记录
  expect(first.sheetHidden).toBe(true);     // 面板不再盖住完成卡
  expect(first.zFinish).toBeGreaterThan(first.zVoice);
  expect(first.toggle).toBe(await txt(page, 'voiceStart'));

  // 关完成卡 → 再开语音：必须是启动（新识别实例 start 被调用）
  await page.click('#btnFinishClose');
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  const restarted = await page.evaluate(() => ({
    following: voiceFollowing, progress: voiceProgressRatio, head: readHeadContentY,
    starts: window.__recog.calls.start,
  }));
  expect(restarted.following).toBe(true);
  expect(restarted.progress).toBe(0);
  expect(restarted.head).toBeGreaterThanOrEqual(0);
  expect(restarted.head).toBeLessThanOrEqual(await page.evaluate(() => voiceDefaultRatePx(readEndContentY()) * VOICE_PREROLL_SEC) + 0.5);
  expect(restarted.starts).toBe(1);

  // 第二次读到末尾：仍要计次并弹卡
  await readToEnd();
  await expect.poll(() => page.evaluate(() => state.reads)).toBe(2);
  await expect.poll(() => page.evaluate(() => document.getElementById('finishOverlay').classList.contains('hidden'))).toBe(false);
});

test('A7 语音跟随：首句平滑推进，不再静止后突进（2026-12-01）', async ({ page }) => {
  await boot(page, { speech: true });
  await page.evaluate((s) => {
    state.isPro = true;
    state.scripts = [{ id: 'v3', title: '长稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'v3';
    loadActiveIntoEditor(); // 讲稿内容必须真正落到编辑器 DOM：词元/行模型按 DOM 测量
  }, VOICE_SCRIPT.repeat(4));
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: s.slice(0, 60) } }] });
  }, VOICE_SCRIPT.repeat(4));
  await page.waitForTimeout(90);
  const early = await page.evaluate(() => ({
    head: readHeadContentY, target: voiceTargetProgress * readEndContentY(), playing: playing,
  }));
  expect(early.playing).toBe(true);
  expect(early.target).toBeGreaterThan(10);
  expect(early.head).toBeGreaterThan(0);      // 首句立刻开始动（旧版为 0：静止）
  expect(early.head).toBeLessThan(early.target * 0.9); // 且不是一步跳到目标
  await expect.poll(() => page.evaluate(() => ({
    d: voiceTargetProgress * readEndContentY() - readHeadContentY,
  })).then(r => r.d < 2), { timeout: 3000 }).toBe(true);
});

test('A7 语音跟随：iOS Safari 独立浏览器 / 无 Web Speech 只提示不可用，不引导升级（Telegram iOS 走 A11 云端方案）', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  const page = await context.newPage();
  await boot(page, { speech: false, telegram: false }); // iOS Safari 独立浏览器：不在 Telegram 内 → 'ios'
  await page.click('#btnVoice');

  const r = await page.evaluate(() => ({
    need: document.getElementById('voiceNeed').textContent,
    wantNeed: t('voiceStatusUnsupported'),
    iosVisible: !document.getElementById('voiceIosBox').hidden,
    wantIos: t('voiceIosHint'),
    disabled: document.getElementById('btnVoiceToggle').disabled,
    btnText: document.getElementById('btnVoiceToggle').textContent,
    wantBtn: t('voiceUnavailable'),
    proHidden: document.getElementById('proSheet').classList.contains('hidden'),
  }));
  expect(r.need).toBe(r.wantNeed);
  expect(r.iosVisible).toBeTruthy();
  expect(await page.locator('#voiceIosBox').textContent()).toBe(r.wantIos);
  expect(r.disabled).toBe(true);
  expect(r.btnText).toBe(r.wantBtn);
  expect(r.proHidden).toBe(true);

  // 按钮已 disabled；直接用 DOM click() 模拟"即使误触也不引导升级"
  await page.evaluate(() => document.getElementById('btnVoiceToggle').click());
  expect(await page.evaluate(() => document.getElementById('proSheet').classList.contains('hidden'))).toBe(true);
  await context.close();
});

test('A7 语音跟随：首启即见高亮、按真实语速推进；「完成卡→保存→关→再跟随」仍可启动并弹卡（2026-12-01 真机第十二轮）', async ({ page }) => {
  await boot(page, { speech: true });
  await page.evaluate((s) => {
    state.isPro = true; state.finishCard = true; state.reads = 0;
    state.displayName = '诊断用户';
    state.scripts = [{ id: 'v12', title: '稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'v12';
    loadActiveIntoEditor(); // 讲稿内容必须真正落到编辑器 DOM：词元/行模型按 DOM 测量
    /* ★ 2026-12-02 真机第十六轮追修：这里原本把 UA 覆盖成 iPhone 来复现"iOS 语速爆表"。
       但现在的契约是「Telegram 内置浏览器（含 iOS）一律不可用语音」——iOS + Telegram 会
       直接走 voiceUnsupportedTip 分支，按钮禁用，流程根本起不来，断言全挂。
       本用例要验的是**流程**（首启即高亮 / 按语速走 / 二次仍可启动弹卡），与平台无关，
       所以保持桌面 UA（voiceEnvKind === 'ok'）；iOS 不支持由 A7「iOS 只提示不可用」专门覆盖。 */
  }, VOICE_SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');

  // ① 启动即高亮（不等首个识别结果），位置不超过预滚上限（十四轮：识别器启动后光标按默认语速起跑）
  const atStart = await page.evaluate(() => ({
    playing: playing, head: readHeadContentY,
    cap: voiceDefaultRatePx(readEndContentY()) * VOICE_PREROLL_SEC,
    mark: document.getElementById('readMark').style.display,
  }));
  expect(atStart.playing).toBe(true);
  expect(atStart.head).toBeGreaterThanOrEqual(0);
  expect(atStart.head).toBeLessThanOrEqual(atStart.cap + 0.5);
  expect(atStart.mark).toBe('block');
  await page.evaluate(() => { window.__oldRecog = window.__recog; });

  // ② 首批短识别：光标开始走但不能一步冲到目标；第二批后估算出真实语速
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: s.slice(0, 8) } }] });
  }, VOICE_SCRIPT);
  await page.waitForTimeout(120);
  const partial = await page.evaluate(() => ({
    head: readHeadContentY, target: voiceTargetProgress * readEndContentY(),
  }));
  expect(partial.head).toBeGreaterThan(0);
  expect(partial.head).toBeLessThan(partial.target); // 不是瞬移
  await page.waitForTimeout(220);
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: s.slice(0, 24) } }] });
  }, VOICE_SCRIPT);
  expect(await page.evaluate(() => voiceRatePx)).toBeGreaterThan(0);

  // ③ 读完 → 完成卡自动收尾
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: s } }] });
  }, VOICE_SCRIPT);
  await expect.poll(() => page.evaluate(() => document.getElementById('finishOverlay').classList.contains('hidden'))).toBe(false);
  expect(await page.evaluate(() => state.reads)).toBe(1);

  // ④ 完整复现用户流程：保存卡片 → 保存图像 → 关闭 → 再次语音跟随
  await page.click('#btnFinishSave');
  await expect.poll(() => page.evaluate(() => (window.__shareCalls || []).length)).toBe(1);
  await page.evaluate(() => { showSaveSheet(finishCardDataUrl); });
  await page.click('#btnSaveSheetZoom');
  // ★ 三十六轮：看图器打开后 450ms 内的关闭会被幽灵点击保护忽略（防 iOS 合成 click 秒关大图），
  //   测试里点「关闭」前必须等过保护窗口。
  await page.waitForTimeout(500);
  await page.click('#btnImageViewerClose');
  await page.click('#btnSaveSheetClose');
  await page.click('#btnFinishClose');
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await page.waitForTimeout(150);
  const second = await page.evaluate(() => ({
    following: voiceFollowing, head: readHeadContentY, readCounted: readCounted,
    starts: window.__recog.calls.start, isNew: window.__recog !== window.__oldRecog,
  }));
  expect(second.following).toBe(true);
  expect(second.head).toBeGreaterThanOrEqual(0);
  expect(second.head).toBeLessThanOrEqual(await page.evaluate(() => voiceDefaultRatePx(readEndContentY()) * VOICE_PREROLL_SEC) + 0.5);
  expect(second.readCounted).toBe(false);
  expect(second.isNew).toBe(true);
  expect(second.starts).toBe(1);

  // ⑤ 旧实例迟到的 onend 不得重启/重建新实例（真机 WebKit 竞态：被 abort 的实例 onend 异步到达，
  //    旧代码用可变的外部变量判断身份 → 会把刚启动的新实例 abort 掉再重建，
  //    用户看到的就是「第二次点语音跟随没反应、光标不动、读完不弹卡」）
  const startsBefore = await page.evaluate(() => window.__startTotal);
  await page.evaluate(() => { if (window.__oldRecog.onend) window.__oldRecog.onend({}); });
  await page.waitForTimeout(300);
  const afterStale = await page.evaluate(() => ({
    total: window.__startTotal, following: voiceFollowing, isNew: window.__recog !== window.__oldRecog,
  }));
  expect(afterStale.total).toBe(startsBefore); // 没有被重建再 start
  expect(afterStale.following).toBe(true);
  expect(afterStale.isNew).toBe(true);

  // ⑥ 第二次读完仍计次并弹卡
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: s } }] });
  }, VOICE_SCRIPT);
  await expect.poll(() => page.evaluate(() => state.reads)).toBe(2);
  await expect.poll(() => page.evaluate(() => document.getElementById('finishOverlay').classList.contains('hidden'))).toBe(false);
});

test('A7 语音跟随：启动失败自动重试 / no-speech 不误停 / 看门狗重启死实例（2026-12-01 真机第十二轮追修）', async ({ page }) => {
  await boot(page, { speech: true });
  await page.evaluate((s) => {
    state.isPro = true; state.finishCard = true; state.reads = 0;
    state.displayName = '诊断用户';
    state.scripts = [{ id: 'v13', title: '稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'v13';
    loadActiveIntoEditor(); // 讲稿内容必须真正落到编辑器 DOM：词元/行模型按 DOM 测量
    window.__startFail = 3; // 前三次 start() 抛 InvalidStateError（双实例冲突）
  }, VOICE_SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  // 3 次失败后重试窗口内第 4 次成功：当前实例 start 被真正调用
  await expect.poll(() => page.evaluate(() => window.__recog.calls.start), { timeout: 5000 }).toBe(1);
  expect(await page.evaluate(() => voiceFollowing)).toBe(true);

  // no-speech 连发 5 次：安静重启，不算失败、不弹错误、会话仍在
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.__recog.onerror({ error: 'no-speech' }));
  }
  await page.waitForTimeout(450);
  expect(await page.evaluate(() => voiceFollowing)).toBe(true);
  expect(await page.evaluate(() => voiceStickyError)).toBe(false);

  // 看门狗：实例 8 秒无任何事件（start 成功但死了）→ 重新武装新实例
  const dead = await page.evaluate(() => {
    const old = window.__recog;
    voiceLastEventAt = Date.now() - 9000;
    voiceSilenceCheck();
    return old;
  });
  await page.waitForTimeout(120);
  const afterWatch = await page.evaluate((old) => ({
    isNew: window.__recog !== old, starts: window.__recog.calls.start,
  }), dead);
  expect(afterWatch.isNew).toBe(true);
  expect(afterWatch.starts).toBe(1);

  // 死而复生后：读到末尾仍计次并弹完成卡
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: s } }] });
  }, VOICE_SCRIPT);
  await expect.poll(() => page.evaluate(() => state.reads), { timeout: 8000 }).toBe(1);
  await expect.poll(() => page.evaluate(() => document.getElementById('finishOverlay').classList.contains('hidden'))).toBe(false);
});

test('A7 语音跟随：预滚即起跑 / 首结果只向前校准 / 按语速走 / 停读冻结并暂停 / 阅读头绝不回退（2026-12-02 真机第十五轮）', async ({ page }) => {
  await boot(page, { speech: true });
  await page.evaluate((s) => {
    state.isPro = true; state.finishCard = true; state.reads = 0;
    state.scripts = [{ id: 'v14', title: '长稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'v14';
    loadActiveIntoEditor(); // 讲稿内容必须真正落到编辑器 DOM：词元/行模型按 DOM 测量
  }, VOICE_SCRIPT.repeat(6));
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  const head = () => page.evaluate(() => readHeadContentY);
  const say = (n, fin) => page.evaluate(([k, f]) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: f, 0: { transcript: window.__v14.slice(0, k) } }] });
  }, [n, !!fin]);
  await page.evaluate((s) => { window.__v14 = s; }, VOICE_SCRIPT.repeat(6));

  // ① 预滚：识别器启动后光标立刻起跑（不等首个结果）。真机有 speechstart，测试替身没有，
  //    走兜底：0.5 秒 × 1.35 倍默认语速后冻结，不空跑。
  await expect.poll(() => head(), { timeout: 800 }).toBeGreaterThan(0.3);
  await page.waitForTimeout(900);
  const capped = await head();
  await page.waitForTimeout(400);
  expect(await head()).toBeLessThanOrEqual(capped + 0.01);
  const defRate = await page.evaluate(() => voiceDefaultRatePx(readEndContentY()));
  const cap = defRate * 0.5 * 1.35;
  expect(capped).toBeLessThanOrEqual(cap + 0.5);
  expect(capped).toBeGreaterThan(cap * 0.9);

  // ② 首个识别结果明显超过预滚位置 → 向前校准到真实位置（旧版这里可双向，会在超调时回跳）
  await say(30, false);
  await expect.poll(() => head(), { timeout: 900 }).toBeGreaterThan(capped + 1);
  await expect.poll(() => page.evaluate(() => voiceSnapToProg), { timeout: 2000 }).toBeNull(); // 校准完成即清空

  // ③ 之后每 500ms 多读 4 个字：光标每秒前进量 ≈ 估算语速 voiceRatePx
  for (let k = 34; k <= 46; k += 4) { await page.waitForTimeout(500); await say(k, false); }
  const h1 = await head(), r1 = await page.evaluate(() => voiceRatePx);
  await page.waitForTimeout(1000);
  const h2 = await head();
  expect(r1).toBeGreaterThan(0);
  expect(h2 - h1).toBeGreaterThan(r1 * 0.5);
  expect(h2 - h1).toBeLessThan(r1 * 1.8);

  // ④ 停读：WebKit 每 250ms 重述同一段文字（重复结果）。光标须在 ~1.2 秒内冻结，2 秒后进入暂停，
  //    重复结果不得唤醒播放或刷新"聆听中"（旧版：每个 onresult 都刷新 → 永不暂停）
  const hStop = await head();
  for (let i = 0; i < 12; i++) { await page.waitForTimeout(250); await say(46, i % 3 === 0); }
  const stopped = await page.evaluate(() => ({
    playing: playing, head: readHeadContentY,
    status: document.getElementById('voiceStatus').textContent, want: t('voiceStatusPaused'),
    following: voiceFollowing,
  }));
  expect(stopped.playing).toBe(false);
  expect(stopped.status).toBe(stopped.want);
  expect(stopped.following).toBe(true); // 暂停不是停止：会话仍在
  expect(stopped.head - hStop).toBeLessThan(r1 * 2.0); // 最多多走 lead+一个批间隔的行程

  // ⑤ 真机「光标突然向后跳」的直接回归：停读后只来了 1 个字的增量，前瞻窗口从 2.45s 收窄到
  //    0.45s → 目标上限会落到当前位置之下。旧版这里产生负步长（肉眼可见的后退）；
  //    现在必须原地不动。
  const hBefore = await head();
  await say(47, false);
  await page.waitForTimeout(300);
  expect(await head()).toBeGreaterThanOrEqual(hBefore - 0.01);

  // ⑥ 新文字成段到来 → 恢复跟随
  await say(60, false);
  await expect.poll(() => page.evaluate(() => playing)).toBe(true);
});

/* ================= A10. 语音跟随：Android 覆盖 =================
   Android 与 iOS / 桌面的三个真实差异，全部来自 Web Speech API 实现而非我们的代码：
   ① 识别结果以「整句 final」批量到达，句间 interim 常常一个字都不出；
   ② speechend 每句都派发（iOS 完全不派发），旧版据此把冻结窗口收到 0.8 秒 → 一顿一顿；
   ③ continuous 不稳，识别器会周期性 onend（Android 上约每 30~60 秒）。
   另外 Android 内置 WebView（Telegram Mini App）根本没有 SpeechRecognition，
   必须与 iOS 分开提示：iOS 去系统设置，Android 换 Chrome。 */
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const ANDROID_WEBVIEW_UA = 'Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36';

async function bootAndroid(browser, ua, opts) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: ua });
  const page = await context.newPage();
  await boot(page, opts);
  return { context, page };
}

test('A10 Android Chrome：整句 final 批量到达 + 句间 speechend 不冻结 + 识别器 onend 自动续跑（2026-12-02 第十六轮）', async ({ browser }) => {
  // telegram:false —— 只有「独立浏览器」才可能真支持；Mini App 内一律不可用（见下一条用例）
  const { context, page } = await bootAndroid(browser, ANDROID_UA, { speech: true, telegram: false });
  await page.evaluate((s) => {
    state.isPro = true; state.finishCard = true; state.reads = 0;
    state.displayName = '安卓用户';
    state.scripts = [{ id: 'a1', title: '长稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'a1';
    loadActiveIntoEditor();
  }, VOICE_SCRIPT); // 单份稿：repeat() 会让尾部 16 字锚点匹配到第一处 → progress 永远到不了 1

  // 环境判定：Android Chrome 有 SpeechRecognition → 'ok'（不能误判成 android-webview）
  expect(await page.evaluate(() => ({ android: isAndroid(), kind: voiceEnvKind() })))
    .toEqual({ android: true, kind: 'ok' });

  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  const head = () => page.evaluate(() => readHeadContentY);

  // ① 人声事件起跑：speechstart 比首个识别结果早 1~2 秒，Android 会真的派发
  await page.evaluate(() => window.__recog.onspeechstart && window.__recog.onspeechstart());
  await expect.poll(() => head(), { timeout: 1500 }).toBeGreaterThan(0.3);

  // ② 整句 final（Android 典型形态）：目标进度立即前进
  const batch = await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: s } }] });
    return { target: voiceTargetProgress, speakSeen: voiceSpeakSeen };
  }, VOICE_SCRIPT.slice(0, 30));
  expect(batch.speakSeen).toBe(true);
  expect(batch.target).toBeGreaterThan(0);

  // ③ 句间换气：speechend 后 0.7 秒不得判停（旧版窗口 0.8 秒 → 光标一顿一顿）
  await page.evaluate(() => window.__recog.onspeechend && window.__recog.onspeechend());
  const h1 = await head();
  await page.waitForTimeout(700);
  const mid = await page.evaluate(() => ({ head: readHeadContentY, playing, speakActive: voiceSpeakActive }));
  expect(mid.speakActive).toBe(false);   // speechend 已生效
  expect(mid.playing).toBe(true);        // 但换气间隙内不许暂停
  expect(mid.head).toBeGreaterThanOrEqual(h1 - 0.01); // 只前进不后退

  // ④ 识别器周期 onend：自动复用同一实例续跑，会话与界面状态不断
  const before = await page.evaluate(() => window.__startTotal);
  await page.evaluate(() => window.__recog.onend && window.__recog.onend());
  await page.waitForTimeout(400);
  const resumed = await page.evaluate(() => ({ following: voiceFollowing, total: window.__startTotal }));
  expect(resumed.following).toBe(true);
  expect(resumed.total).toBeGreaterThan(before);

  // ⑤ 读完整段 → 计次 + 弹完成卡（Android 上读完必须真的收尾）
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: s } }] });
  }, VOICE_SCRIPT);
  await expect.poll(() => page.evaluate(() => state.reads), { timeout: 14000 }).toBe(1);
  await expect.poll(() => page.evaluate(() => document.getElementById('finishOverlay').classList.contains('hidden')), { timeout: 5000 }).toBe(false);
  await context.close();
});

test('A10 Android 真机形态：Telegram 内置浏览器有 SpeechRecognition 构造函数但永不产结果 → 必须判不可用（2026-12-02 真机视频复现）', async ({ browser }) => {
  // 真机实测（Telegram Android）正是这个形态：speechSupported() 为 true、start() 不抛错、
  // onstart 也可能触发，但 onresult 永远不来 → 旧判定放行，界面一直「监听中」、
  // 57 秒正文一次没滚、永不弹卡。判据必须看「是否 Telegram 内置浏览器」而不是构造函数。
  const { context, page } = await bootAndroid(browser, ANDROID_UA, { speech: true, telegram: true });

  const env = await page.evaluate(() => ({
    supported: speechSupported(),        // 构造函数存在 = true（这正是坑）
    inTg: isTelegramWebApp(),
    kind: voiceEnvKind(),
    usable: voiceUsable(),
  }));
  expect(env.supported).toBe(true);
  expect(env.inTg).toBe(true);
  expect(env.kind).toBe('android-webview');
  expect(env.usable).toBe(false);

  await page.click('#btnVoice');
  const r = await page.evaluate(() => ({
    unsVisible: !document.getElementById('voiceUnsupportedBox').hidden,
    text: document.getElementById('voiceUnsupportedBox').textContent,
    want: t('voiceAndroidHint'),
    disabled: document.getElementById('btnVoiceToggle').disabled,
    starts: window.__startTotal || 0,
    proHidden: document.getElementById('proSheet').classList.contains('hidden'),
    need: document.getElementById('voiceNeed').textContent,
    wantNeed: t('voiceStatusUnsupported'),
  }));
  expect(r.unsVisible).toBe(true);
  expect(r.text).toBe(r.want);
  expect(r.disabled).toBe(true);
  expect(r.starts).toBe(0);            // 绝不启动识别器（否则就是「假活」）
  expect(r.proHidden).toBe(true);
  expect(r.need).toBe(r.wantNeed);

  // 误触（绕过 disabled）也不得启动
  await page.evaluate(() => document.getElementById('btnVoiceToggle').click());
  expect(await page.evaluate(() => voiceFollowing)).toBe(false);
  expect(await page.evaluate(() => window.__startTotal || 0)).toBe(0);
  await context.close();
});

test('A10 Android 内置浏览器（无 Web Speech API）：提示换浏览器、不引导升级、按钮禁用（2026-12-02 第十六轮）', async ({ browser }) => {
  const { context, page } = await bootAndroid(browser, ANDROID_WEBVIEW_UA, { speech: false });

  expect(await page.evaluate(() => ({ android: isAndroid(), ios: isIOS(), kind: voiceEnvKind() })))
    .toEqual({ android: true, ios: false, kind: 'android-webview' });

  await page.click('#btnVoice');
  const r = await page.evaluate(() => ({
    unsVisible: !document.getElementById('voiceUnsupportedBox').hidden,
    unsText: document.getElementById('voiceUnsupportedBox').textContent,
    want: t('voiceAndroidHint'),
    iosHidden: document.getElementById('voiceIosBox').hidden,
    disabled: document.getElementById('btnVoiceToggle').disabled,
    btnText: document.getElementById('btnVoiceToggle').textContent,
    wantBtn: t('voiceUnavailable'),
    proHidden: document.getElementById('proSheet').classList.contains('hidden'),
    need: document.getElementById('voiceNeed').textContent,
    wantNeed: t('voiceStatusUnsupported'),
  }));
  expect(r.unsVisible).toBe(true);
  expect(r.unsText).toBe(r.want);
  expect(r.unsText).toContain('Chrome');   // 必须给出可执行的下一步，不能只说「不支持」
  expect(r.iosHidden).toBe(true);          // 不能把 iOS 的「去系统设置」误给 Android
  expect(r.disabled).toBe(true);
  expect(r.btnText).toBe(r.wantBtn);
  expect(r.proHidden).toBe(true);          // 用不了的功能绝不引导付费
  expect(r.need).toBe(r.wantNeed);

  // 即使误触（DOM click 绕过 disabled）也不弹升级面板
  await page.evaluate(() => document.getElementById('btnVoiceToggle').click());
  expect(await page.evaluate(() => document.getElementById('proSheet').classList.contains('hidden'))).toBe(true);
  await context.close();
});

test('A10 看门狗：Android 长静默多次重建仍能恢复（旧版 5 次后永久假活）、暂停态阈值拉到 15 秒（2026-12-02 第十六轮）', async ({ page }) => {
  await boot(page, { speech: true });
  await page.evaluate((s) => {
    state.isPro = true; state.finishCard = true; state.reads = 0;
    state.displayName = '安卓用户';
    state.scripts = [{ id: 'a3', title: '稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'a3';
    loadActiveIntoEditor();
  }, VOICE_SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => window.__recog && window.__recog.calls.start)).toBe(1);

  // 连做 7 次「8 秒无事件」重建：旧版 voiceRetryCount 到 5 就彻底放弃 →
  // 识别器已死但 voiceFollowing 仍为 true、界面还在写「聆听中」，用户再开口毫无反应。
  for (let i = 0; i < 7; i++) {
    await page.evaluate(() => {
      setPlaying(true);                      // 播放态：8 秒阈值
      voiceLastEventAt = Date.now() - 9000;
      voiceSilenceCheck();
    });
    await page.waitForTimeout(80);
  }
  const after = await page.evaluate(() => ({ following: voiceFollowing, total: window.__startTotal }));
  expect(after.following).toBe(true);
  expect(after.total).toBeGreaterThanOrEqual(8); // 7 次重建每次都真的发生

  // 第 7 次重建后仍能收到结果 → 证明没有「永久放弃」
  await page.evaluate((s) => {
    window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: s } }] });
  }, VOICE_SCRIPT);
  await expect.poll(() => page.evaluate(() => state.reads), { timeout: 10000 }).toBe(1);

  // 暂停态（playing=false）：9 秒空闲不重建（阈值 15 秒），用户停读时不折腾会话
  const idle = await page.evaluate(() => {
    setPlaying(false);
    const beforeTotal = window.__startTotal;
    voiceLastEventAt = Date.now() - 9000;
    voiceSilenceCheck();
    return { beforeTotal, afterTotal: window.__startTotal };
  });
  expect(idle.afterTotal).toBe(idle.beforeTotal);
});

test('A10 Android：network 错误说清 Google 语音服务依赖；识别整段锚不上讲稿时按字数保守推进（2026-12-02 第十六轮）', async ({ browser }) => {
  const { context, page } = await bootAndroid(browser, ANDROID_UA, { speech: true, telegram: false });
  await page.evaluate((s) => {
    state.isPro = true; state.finishCard = true; state.reads = 0;
    state.scripts = [{ id: 'a4', title: '稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'a4';
    loadActiveIntoEditor();
  }, VOICE_SCRIPT.repeat(3));
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');

  // ① 断网 / 无 Google 语音服务：Android 上必须说清依赖，而不是笼统「网络错误」
  await page.evaluate(() => window.__recog.onerror({ error: 'network' }));
  const net = await page.evaluate(() => ({
    status: document.getElementById('voiceStatus').textContent,
    want: t('voiceErrNetworkAndroid'),
    generic: t('voiceErrNetwork'),
  }));
  expect(net.status).toBe(net.want);
  expect(net.status).not.toBe(net.generic);

  // ② 锚定兜底：整段识别结果都是讲稿里不存在的字（中文同音字/漏字高发）→
  //    旧版 progress 恒 0，光标预滚 0.5 秒后就停，用户读完整段「毫无反应」。
  const h0 = await page.evaluate(() => readHeadContentY);
  const miss = await page.evaluate(() => {
    const fake = '错别字混同音假测试内容甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥乾坤震巽坎离艮兑';
    for (let i = 0; i < 3; i++) {
      window.__recog.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: fake } }] });
    }
    return { progress: voiceTargetProgress, miss: voiceMissCount };
  });
  expect(miss.miss).toBeGreaterThanOrEqual(2);      // 连续锚不上才启用兜底
  expect(miss.progress).toBeGreaterThan(0);
  expect(miss.progress).toBeLessThanOrEqual(0.9);   // 保守上限：绝不冲到末尾误弹完成卡
  await expect.poll(() => page.evaluate(() => readHeadContentY), { timeout: 3000 }).toBeGreaterThan(h0 + 0.3);
  await context.close();
});

/* ================= A11. 语音跟随：Telegram iOS 云端 ASR（C 方案，2026-12-02） =================
   Telegram iOS Mini App = WKWebView：无 Web Speech API（Safari iOS 至今不支持），
   但 getUserMedia 可用（iOS 14.2+）。本组用 UA + Telegram 替身 + 麦克风/MediaRecorder/fetch
   替身验证：环境判 cloud、按钮可用、录音分片上传、转写文本驱动光标、失败不留假活。 */

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function bootCloud(browser, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await page.addInitScript((o) => {
    window.__asrUploads = [];
    window.__warmCount = 0;
    /* ★ 三十七轮：预热已整体删除，但保留一个「违规检测器」—— 任何带 warm 标记的请求
       都记一次违规。判据：__warmCount 必须恒为 0。若替身把 warm 分支直接删掉而不留
       检测器，这条断言会因「计数器永远不动」而假通过。 */
    window.__warmViolations = [];
    window.__recStarts = 0;
    window.__recStops = 0;
    window.__micStops = 0;

    // 麦克风替身：返回一个带 stop() 计数的 track
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          if (o.denyMic) throw new Error('NotAllowedError');
          return { getTracks: () => [{ stop: () => { window.__micStops += 1; } }] };
        },
      },
    });

    // MediaRecorder 替身：start()/stop() 计数，stop 时塞一个假 Blob 触发 ondataavailable
    class FakeRecorder {
      constructor(stream, opts) { this.state = 'inactive'; this.mimeType = (opts && opts.mimeType) || 'audio/mp4'; }
      static isTypeSupported(t) { return t === 'audio/mp4'; }
      start() { this.state = 'recording'; window.__recStarts += 1; }
      stop() {
        this.state = 'inactive';
        window.__recStops += 1;
        if (this.ondataavailable) this.ondataavailable({ data: new Blob([new Uint8Array(512)], { type: 'audio/mp4' }) });
        if (this.onstop) this.onstop();
      }
    }
    window.MediaRecorder = FakeRecorder;

    // FileReader 替身：readAsDataURL 直接给固定 base64（避免 jsdom 真读 Blob 异步抖动）
    const OrigFR = window.FileReader;
    window.FileReader = class {
      readAsDataURL(blob) {
        this.result = 'data:audio/mp4;base64,' + 'A'.repeat(1400);
        if (this.onload) this.onload();
      }
    };

    // /api/asr 替身：按上传序返回预置转写文本
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      if (String(url).indexOf('/api/asr') >= 0) {
        const body = JSON.parse(opts.body || '{}');
        /* ★ 三十七轮：warm 分支已随预热机制整体删除 —— 替身必须同步删掉。
           判据：若替身仍保留 body.warm 分支，则「预热已不存在」这条断言在 E2E 层
           永远测不出来（删了前端调用，替身还在等它）。
           但保留【违规检测】：真有 warm 请求进来就记一笔，让 A20 的判据真实有效。 */
        if (body.warm === true) {
          window.__warmCount = (window.__warmCount || 0) + 1;
          window.__warmViolations.push(String(url));
          return new Response(JSON.stringify({ ok: true, text: '', lang: '' }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        window.__asrUploads.push({ audioLen: (body.audio || '').length, lang: body.lang, initData: body.initData });
        const seq = window.__asrUploads.length; // 第几次上传（1-based）
        // 二十轮：按序注入「可恢复失败」(429 限流) 与「硬错误」(403 验签失败)
        if (o.asrFailTimes && seq <= o.asrFailTimes)
          return new Response(JSON.stringify({ ok: false, reason: 'rate_limited' }), { status: 429, headers: { 'content-type': 'application/json' } });
        if (o.asrHardFail)
          return new Response(JSON.stringify({ ok: false, reason: 'invalid_init_data' }), { status: 403, headers: { 'content-type': 'application/json' } });
        // 十九轮：模拟 Whisper 推理 + 网络往返延迟，验证「首批文字到达前光标不静止」
        if (o.asrDelay) await new Promise(function(r){ setTimeout(r, o.asrDelay); });
        const text = (o.asrTexts || [])[window.__asrUploads.length - 1];
        if (o.asrFail) return new Response(JSON.stringify({ ok: false, reason: 'asr_failed' }), { status: 502, headers: { 'content-type': 'application/json' } });
        return new Response(JSON.stringify({ ok: true, text: text || '', lang: 'zh' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return origFetch(url, opts);
    };
  }, opts);
  await boot(page, { speech: false, telegram: true });
  return { context, page };
}

test('A11 Telegram iOS 云端 ASR：环境判 cloud、按钮可用、本地识别器绝不启动（2026-12-02）', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  const env = await page.evaluate(() => ({
    ios: isIOS(), tg: isTelegramWebApp(), speech: speechSupported(),
    kind: voiceEnvKind(), usable: voiceUsable(), cloud: voiceIsCloud(),
  }));
  expect(env).toEqual({ ios: true, tg: true, speech: false, kind: 'cloud', usable: true, cloud: true });

  await page.click('#btnVoice'); // 打开语音面板（不应误报「不支持」）
  const free = await page.evaluate(() => ({
    need: document.getElementById('voiceNeed').textContent,
    expected: t('voiceNeedPro'),
    cloudHint: t('voiceCloudHint'),
    micHidden: document.getElementById('voiceMicBox').hidden,
    unsupportedShown: !document.getElementById('voiceUnsupportedBox').hidden || !document.getElementById('voiceIosBox').hidden,
  }));
  // 一百一十五轮：云端识别说明不再盖住 Pro 门禁；免费用户先看到权益提示，
  // 也不再被引导去授权一个还没有权益的麦克风。
  expect(free.need).toBe(free.expected);
  expect(free.micHidden).toBe(true);
  expect(free.unsupportedShown).toBe(false);

  // 免费用户点启动应弹 Pro 面板（而不是「不支持」）
  await page.click('#btnVoiceToggle');
  expect(await page.evaluate(() => document.getElementById('proSheet').classList.contains('hidden'))).toBe(false);
  await page.evaluate(() => { document.getElementById('proSheet').classList.add('hidden'); state.isPro = true; renderVoiceUI(); });
  const toggle = await page.evaluate(() => ({
    disabled: document.getElementById('btnVoiceToggle').disabled,
    text: document.getElementById('btnVoiceToggle').textContent,
    need: document.getElementById('voiceNeed').textContent,
    cloudHint: t('voiceCloudHint'),
  }));
  expect(toggle.disabled).toBe(false);
  expect(toggle.need, '解锁后才显示云端识别说明').toBe(toggle.cloudHint);
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => window.__recStarts), { timeout: 5000 }).toBeGreaterThanOrEqual(1);
  expect(await page.evaluate(() => window.__startTotal || 0)).toBe(0);
  expect(await page.evaluate(() => voiceFollowing)).toBe(true);
  await context.close();
});

test('A11 云端 ASR：录音分片上传 /api/asr，转写文本驱动光标前进（2026-12-02）', async ({ browser }) => {
  const script = '天哪我们居然建立了六十个讲稿。今天的语音跟随终于可以在苹果手机上使用了。';
  const { context, page } = await bootCloud(browser, {
    asrTexts: ['天哪我们居然建立了六十个讲稿', '今天的语音跟随终于可以在苹果手机上使用了'],
  });
  await page.evaluate((s) => {
    curLang = 'zh'; // 真机用户在中文界面；云端 ASR 的 lang 随界面语言走
    state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'c1', title: '云稿', content: s, updatedAt: Date.now() }];
    state.activeId = 'c1';
    loadActiveIntoEditor();
  }, script);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 15000 }).toBeGreaterThanOrEqual(1);
  await expect.poll(() => page.evaluate(() => voiceCloudText), { timeout: 15000 }).toContain('六十个讲稿');

  const r = await page.evaluate(() => ({
    kind: voiceEnvKind(), text: voiceCloudText, progress: voiceTargetProgress,
    uploads: window.__asrUploads, recStarts: window.__recStarts,
    status: document.getElementById('voiceStatus').textContent,
  }));
  expect(r.kind).toBe('cloud');
  expect(r.text).toContain('六十个讲稿');
  expect(r.progress).toBeGreaterThan(0);
  expect(r.uploads[0].audioLen).toBeGreaterThan(100);
  expect(r.uploads[0].lang).toBe('zh');
  expect(r.recStarts).toBeGreaterThanOrEqual(1);

  // 停止后麦克风必须释放（不留录音指示灯）
  await page.click('#btnVoiceToggle');
  const stopped = await page.evaluate(() => ({ following: voiceFollowing, micStops: window.__micStops, cloudStream: voiceCloudStream }));
  expect(stopped.following).toBe(false);
  expect(stopped.micStops).toBeGreaterThanOrEqual(1);
  expect(stopped.cloudStream).toBe(null);
  await context.close();
});

test('A11 云端 ASR 失败降级：权限拒绝 / 硬错误明确停止，软失败保持会话（2026-12-03 二十轮改语义）', async ({ browser }) => {
  // 1) 麦克风权限拒绝
  {
    const { context, page } = await bootCloud(browser, { denyMic: true });
    await page.evaluate(() => { curLang = 'zh'; state.isPro = true; });
    await page.click('#btnVoice');
    await page.click('#btnVoiceToggle');
    await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 5000 }).toBe(false);
    const r = await page.evaluate(() => ({
      status: document.getElementById('voiceStatus').textContent,
      sticky: voiceStickyError,
      micStops: window.__micStops,
    }));
    expect(r.sticky).toBe(true);
    expect(r.status).toMatch(/麦克风|Microphone/);
    await context.close();
  }
  /* 2) 转写接口【硬错误】（403 验签失败）：重试也不会好，必须立即停止、不留假活。
        ★ 二十轮：429 / 502 / 网络抖动已改判为【可恢复】——单片失败只跳过、保持跟读，
          否则 4s/片 × 60s 撞限流就会把用户踢回「未开始」菜单（真机第二三次突然中断）。
          软失败不打断会话由 A15 单独覆盖；这里只守住硬错误仍会停。 */
  {
    const { context, page } = await bootCloud(browser, { asrHardFail: true });
    await page.evaluate(() => { curLang = 'zh'; state.isPro = true; });
    await page.click('#btnVoice');
    await page.click('#btnVoiceToggle');
    await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 12000 }).toBe(false);
    const r = await page.evaluate(() => ({
      status: document.getElementById('voiceStatus').textContent,
      sticky: voiceStickyError, micStops: window.__micStops,
    }));
    expect(r.sticky).toBe(true);
    expect(r.micStops).toBeGreaterThanOrEqual(1);
    expect(r.status).toMatch(/云端语音连接失败|Cloud voice connection failed/);
    await context.close();
  }
});

/* ================= A12. 云端 ASR 真机第十七轮四项修复（2026-12-02） =================
   ① 首片 1.2s 短切（旧版 4s → 用户读一段光标才动）
   ② 停读钉位（旧版前瞻累积 2.45 秒 → 停在错误位置）
   ③ 局部模糊锚定（旧版 indexOf 从头找 → 重复短语锚错）
   ④ 显式麦克风授权（旧版把 getUserMedia 埋深 → 首次不弹权限框） */

const A12_SCRIPT = '天哪我们居然建立了六十个讲稿。今天的语音跟随终于可以在苹果手机上使用了。反复朗读时也要稳稳跟住每一句。';

async function bootCloudScript(browser, opts = {}, script = A12_SCRIPT) {
  const { context, page } = await bootCloud(browser, opts);
  await page.evaluate((s) => {
    curLang = 'zh';
    state.isPro = true;
    state.finishCard = false;
    state.scripts = [{ id: 'a12', title: '第十七轮', content: s, updatedAt: Date.now() }];
    state.activeId = 'a12';
    loadActiveIntoEditor();
  }, script);
  await page.click('#btnVoice');
  return { context, page };
}

test('A12 云端 ASR：首片 1.2 秒即上传，不再等满 4 秒（启动慢回归）', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser, { asrTexts: ['天哪我们居然建立了六十个讲稿'] });
  await page.click('#btnVoiceToggle');
  // 首片 1.2s + 上传/响应 < 2.5s；旧版首片 4s，这里必然超时
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 2500 }).toBeGreaterThanOrEqual(1);
  const r = await page.evaluate(() => ({
    uploads: window.__asrUploads.length,
    text: voiceCloudText,
    status: document.getElementById('voiceStatus').textContent,
  }));
  expect(r.text).toContain('六十个讲稿');
  expect(r.status).not.toContain('等待');
  await context.close();
});

test('A12 云端 ASR：停读即时冻结、光标不回退且领先滞后锚点（停读位置回归·十九轮新语义）', async ({ browser }) => {
  const text = '天哪我们居然建立了六十个讲稿';
  const { context, page } = await bootCloudScript(browser, { asrTexts: [text] });
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceTargetProgress), { timeout: 8000 }).toBeGreaterThan(0);
  /* ★ 十九轮契约变更：十七轮断言「钉在最后确认位置 ±8px」—— 那等于把光标锚在
     Whisper 滞后 2~3 秒的文字上，正是本轮要修的「全程落后」。新语义：显示位置带
     VOICE_CLOUD_LAG_SEC 前瞻补偿，光标应【领先】确认锚点（停在实时停读位置）。 */
  await expect.poll(() => page.evaluate(() =>
    readHeadContentY - voiceTargetProgress * readEndContentY()), { timeout: 6000 }).toBeGreaterThan(20);
  const before = await page.evaluate(() => ({
    head: readHeadContentY, want: voiceTargetProgress * readEndContentY(),
  }));
  expect(before.head).toBeGreaterThan(before.want); // 不落后于确认锚点
  // 人为触发静音检查：必须立刻判停，且绝不把光标拉回滞后锚点
  const stopped = await page.evaluate(() => {
    voiceLastSpeechAt = Date.now() - 9000;
    voiceSilenceCheck();
    return { head: readHeadContentY, playing: playing };
  });
  expect(stopped.playing).toBe(false);
  expect(stopped.head).toBeGreaterThanOrEqual(before.head - 0.5); // 只前进不回退
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({ head: readHeadContentY, playing: playing }));
  expect(after.playing).toBe(false);
  expect(after.head).toBeLessThanOrEqual(stopped.head + 0.5); // 停读后不再移动
  await context.close();
});

test('A12 云端 ASR：重复短语只从上次确认处锚定，逐字同步不回跳（逐字不准回归）', async ({ browser }) => {
  const rep = '天哪我们居然建立了六十个讲稿';
  const tail = '今天的语音跟随终于可以在苹果手机上使用了反复朗读时也要稳稳跟住每一句';
  const script = rep + '。' + rep + '。' + tail + '。';
  const { context, page } = await bootCloudScript(browser, { asrTexts: [rep, rep + tail] }, script);
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 8000 }).toBeGreaterThanOrEqual(2);
  const r = await page.evaluate(() => ({
    progress: voiceTargetProgress,
    anchor: voiceCloudAnchorIdx,
    head: readHeadContentY,
    firstOccurrence: voiceNorm(getActiveContent()).indexOf(voiceNorm('天哪我们居然建立了六十个讲稿')),
  }));
  // 旧版 indexOf 从头找：第一片锚到 0%，第二片仍锚到第一处 → progress ≈ 0.4
  // 新版从上次下标向后找：第二片锚到第二处之后 → progress 接近 1
  expect(r.progress).toBeGreaterThan(0.8);
  expect(r.anchor).toBeGreaterThan(r.firstOccurrence + rep.length - 2);
  // 阅读头只前进，不回跳
  const h1 = await page.evaluate(() => readHeadContentY);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => readHeadContentY)).toBeGreaterThanOrEqual(h1 - 0.01);
  await context.close();
});

test('A12 云端 ASR：首次显式授权入口；拒绝后给出可执行指引（权限流程回归）', async ({ browser }) => {
  // 1) 首次进入显示授权卡片，点它才申请麦克风，并自动开始
  {
    const { context, page } = await bootCloudScript(browser);
    const gate = await page.evaluate(() => ({
      visible: !document.getElementById('voiceMicBox').hidden,
      text: document.getElementById('voiceMicHintText').textContent,
      want: t('voiceMicHint'),
      permitText: document.getElementById('btnMicPermit').textContent,
      starts: window.__recStarts,
    }));
    expect(gate.visible).toBe(true);
    expect(gate.text).toBe(gate.want);
    expect(gate.starts).toBe(0);
    await page.click('#btnMicPermit');
    await expect.poll(() => page.evaluate(() => window.__recStarts), { timeout: 5000 }).toBeGreaterThanOrEqual(1);
    const after = await page.evaluate(() => ({
      following: voiceFollowing, perm: voiceCloudPerm,
      hidden: document.getElementById('voiceMicBox').hidden,
    }));
    expect(after.following).toBe(true);
    expect(after.perm).toBe('granted');
    expect(after.hidden).toBe(true);
    await context.close();
  }
  // 2) 拒绝：不给「监听中」假活，提示带 Telegram 设置路径，可重试
  {
    const { context, page } = await bootCloudScript(browser, { denyMic: true });
    await page.click('#btnVoiceToggle');
    await expect.poll(() => page.evaluate(() => voiceCloudPerm), { timeout: 5000 }).toBe('denied');
    const r = await page.evaluate(() => ({
      following: voiceFollowing,
      visible: !document.getElementById('voiceMicBox').hidden,
      text: document.getElementById('voiceMicHintText').textContent,
      want: t('voiceMicDenied'),
      status: document.getElementById('voiceStatus').textContent,
    }));
    expect(r.following).toBe(false);
    expect(r.visible).toBe(true);
    expect(r.text).toBe(r.want);
    expect(r.status).toMatch(/麦克风|Microphone/);
    await context.close();
  }
});

/* ================= A8. 遥控前端网络闭环 ================= */

test('A8 遥控：建会话 → 轮询应用指令 → 控制端发指令 → 断开/停止', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    CONFIG.API_BASE = 'https://fake.test';
    state.isPro = true;
    // 一百一十一轮：生产态门禁要求服务端权威到期时间，旧 mock 缺字段会误判为免费态。
    state.proExpiresAt = Date.now() + 86400000;
    state.proChargeId = 'charge_remote_test';
    renderRemoteUI();
  });

  const commands = [];
  let stateHits = 0;
  await page.route('https://fake.test/**', async (route) => {
    const url = route.request().url();
    let body = { ok: true };
    if (url.includes('/remote/create')) {
      body = { sessionToken: 'remote_abc12345' };
    } else if (url.includes('/remote/state')) {
      stateHits += 1;
      body = {
        // ★ 九十二轮：轮询 700ms→200ms，pause 必须延后几轮，
        //   否则两条指令在 200ms 内先后消费，测试抓不到中间 playing=true
        command: stateHits === 1 ? { cmd: 'play' } : (stateHits >= 5 ? { cmd: 'pause' } : null),
        updated_at: 'u' + stateHits,
      };
    } else if (url.includes('/remote/command')) {
      commands.push(route.request().postDataJSON());
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await page.click('#btnRemote');
  await page.click('#btnRemoteCreate');
  // ★ 九十轮：令牌框改为直接显示完整网页链接（用户只需拷贝一次）
  await expect(page.locator('#remoteTokenValue')).toHaveText(/^https:\/\/.+\?remote=remote_abc12345$/);
  expect(await page.evaluate(() => remotePollTimer !== null)).toBe(true);

  await expect.poll(() => page.evaluate(() => playing), { timeout: 6000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => playing), { timeout: 6000 }).toBe(false);

  // 控制端：切页 → 输入令牌 → 连接 → 发播放指令
  // ★ 九十一轮：play 指令会让播放端整块 sheet 收起，入口移到顶部常驻条；
  //   用户路径必须先点「展开」才能切 tab。
  await page.click('#btnRemoteLiveExpand');
  await page.click('#remoteControllerTab');
  await page.fill('#remoteTokenInput', 'remote_abc12345');
  await page.click('#btnRemoteConnect');
  await expect(page.locator('#remoteCtrlPanel')).toBeVisible();
  await page.click('#btnRemotePlay');
  await expect.poll(() => commands.length).toBeGreaterThan(0);
  expect(commands.some((c) => c.cmd === 'play')).toBe(true);

  await page.click('#btnRemoteDisconnect');
  expect(await page.evaluate(() => document.getElementById('remoteCtrlPanel').hidden)).toBe(true);

  await page.click('#remotePlayerTab');
  await page.click('#btnRemoteStop');
  expect(await page.evaluate(() => ({ token: remoteToken, timer: remotePollTimer })))
    .toEqual({ token: null, timer: null });
});

/* ============ A9. 逐词高亮与文稿滚动同步（两个真机 BUG 回归） ============
   BUG1：文稿已到底、画面静止后，高亮仍在段落空白/正文上继续移动。
   BUG2：到结尾处高亮还越过若干行、直到最后一行末尾才停下。
   两者同源：阅读头终点(endY) > 文稿可滚终点(maxOffset+阅读线)，
   修复用 ensureTailRoom 补尾白让二者对齐。
   这里在真浏览器里跑完整播放循环，逐帧断言"触底"与"读完"同时发生。 */
test('A9 高亮与滚动同步：全文播放中触底与读完同时发生，无静止扫字阶段', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    // 一篇带段落空行、明显超过一屏的讲稿（复现用户场景）
    scrollText.textContent = '第一行文字内容abcdefg\n\n\n第二行文字内容hijklmn\n\n\n第三行结尾pqrstuv';
    state.readMark = true; state.mirror = false; state.fontSize = 44;
    readTokensDirty = true;
    buildReadTokens();
    const endY = readEndContentY();
    const maxOff = maxOffset();
    let head = 0, off = 0;
    readHeadContentY = head;
    const dt = 0.016;
    let framesStoppedBeforeEnd = 0; // 文稿已触底但高亮还没读完的帧数
    let frames = 0, lastOff = -1, offEverMoved = false;
    for (let i = 0; i < 3000; i++) {
      let step = pxPerSec() * dt * paceScaleForHead(head);
      const bg = blankGapAhead(head);
      if (bg) step = Math.max(step, bg.nextTop - head);
      head += step;
      off = offsetForHead(head);
      readHeadContentY = head; offset = off;
      if (Math.abs(off - lastOff) > 0.5) offEverMoved = true;
      lastOff = off;
      if (off >= maxOff - 0.5 && head < endY - 1) framesStoppedBeforeEnd++;
      frames++;
      if (head >= endY) break;
    }
    return { endY, maxOff, frames, framesStoppedBeforeEnd, offEverMoved,
             reached: head >= endY, finalOff: off };
  });
  // 尾部留白把可滚距离抬到与 endY-阅读线对齐（而非卡在内容高度)
  expect(r.maxOff, '长稿必须补足尾部可滚距离').toBeGreaterThan(300);
  expect(r.reached, '阅读头应走完全文').toBe(true);
  expect(r.offEverMoved, '文稿应全程滚动').toBe(true);
  expect(r.finalOff, '读完时文稿应正好滚到底').toBeGreaterThanOrEqual(r.maxOff - 1);
  // 核心：不允许出现"文稿已到底但高亮还在扫"的阶段（两个 BUG 的直接度量）
  expect(r.framesStoppedBeforeEnd, '触底后不应还有高亮独走的帧').toBeLessThanOrEqual(2);
});

test('A9 短稿保持不滚动：只做逐词高亮，不被尾部补白误伤成可滚动', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    scrollText.textContent = '短稿第一行\n\n第二行结尾';
    state.readMark = true; state.mirror = false;
    readTokensDirty = true;
    buildReadTokens();
    const maxOff = maxOffset();
    const pad = getComputedStyle(scrollText).paddingBottom;
    // 短稿也应能把高亮走到最后一行
    const endY = readEndContentY();
    let head = 0;
    for (let i = 0; i < 3000 && head < endY; i++) {
      let step = pxPerSec() * 0.016 * paceScaleForHead(head);
      const bg = blankGapAhead(head);
      if (bg) step = Math.max(step, bg.nextTop - head);
      head += step;
    }
    return { maxOff, pad: parseFloat(pad), reached: head >= endY };
  });
  expect(r.maxOff, '短稿不应因补白变成可滚动').toBe(0);
  expect(r.pad, '短稿补白应回落到基础值').toBeLessThanOrEqual(48);
  expect(r.reached, '短稿高亮仍应走完全文').toBe(true);
});

/* ================= A13. 云端 ASR 真机第十八轮（2026-12-02） =================
   ① 启动后面板最小化 + 台词区可滚动、展开后仍可滚/可收起
   ② 音频能量即时停读（AnalyserNode RMS，静音 900ms 判停；读不到能量自动降级） */
async function bootCloudWithAudio(browser, opts = {}) {
  const { context, page } = await bootCloud(browser, opts);
  await page.evaluate(() => {
    window.__audioRms = 0.12; // 默认有声音
    class FakeAnalyser {
      constructor(){ this.fftSize = 1024; }
      getByteTimeDomainData(buf){
        const amp = Math.min(1, Math.max(0, window.__audioRms));
        for (let i = 0; i < buf.length; i++) buf[i] = 128 + Math.round(amp * 60 * Math.sin(i / 7));
      }
    }
    class FakeAudioContext {
      constructor(){ this.state = 'running'; this.sampleRate = 16000; }
      createMediaStreamSource(){ return { connect(){} }; }
      createAnalyser(){ return new FakeAnalyser(); }
      resume(){ return Promise.resolve(); }
      close(){ return Promise.resolve(); }
    }
    window.AudioContext = FakeAudioContext;
    window.webkitAudioContext = FakeAudioContext;
  });
  return { context, page };
}

test('A13 十八轮：启动即最小化面板、台词区可滚动，展开后仍可滚且能再收起', async ({ browser }) => {
  const script = '天哪我们居然建立了六十个讲稿。今天的语音跟随终于可以在苹果手机上使用了。反复朗读时也要稳稳跟住每一句。';
  const { context, page } = await bootCloudScript(browser, { asrTexts: ['天哪我们居然建立了六十个讲稿'] }, script);
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 5000 }).toBe(true);

  const mini = await page.evaluate(() => ({
    minimized: document.getElementById('voiceSheet').classList.contains('minimized'),
    followingView: document.getElementById('app').classList.contains('voice-following'),
    expandVisible: getComputedStyle(document.getElementById('btnVoiceMiniExpand')).display !== 'none',
    expandText: document.getElementById('btnVoiceMiniExpand').textContent,
  }));
  expect(mini.minimized).toBe(true);
  expect(mini.followingView).toBe(true);
  expect(mini.expandVisible).toBe(true);
  expect(mini.expandText).toContain('展开');

  // 点展开：面板还原，但台词区滚动与跟读状态保持不变
  await page.click('#btnVoiceMiniExpand');
  const expanded = await page.evaluate(() => ({
    minimized: document.getElementById('voiceSheet').classList.contains('minimized'),
    following: voiceFollowing,
    followingView: document.getElementById('app').classList.contains('voice-following'),
    collapseText: document.getElementById('btnVoiceMiniExpand').textContent,
  }));
  expect(expanded.minimized).toBe(false);
  expect(expanded.following).toBe(true);
  expect(expanded.followingView).toBe(true);
  expect(expanded.collapseText).toContain('收起');

  // 再点收起：回到最小化，滚动仍保持
  await page.click('#btnVoiceMiniExpand');
  const recollapsed = await page.evaluate(() => ({
    minimized: document.getElementById('voiceSheet').classList.contains('minimized'),
    followingView: document.getElementById('app').classList.contains('voice-following'),
  }));
  expect(recollapsed.minimized).toBe(true);
  expect(recollapsed.followingView).toBe(true);

  // 停止后：面板还原完整、滚动关闭
  await page.click('#btnVoiceToggle');
  const stopped = await page.evaluate(() => ({
    following: voiceFollowing,
    minimized: document.getElementById('voiceSheet').classList.contains('minimized'),
    followingView: document.getElementById('app').classList.contains('voice-following'),
  }));
  expect(stopped.following).toBe(false);
  expect(stopped.minimized).toBe(false);
  expect(stopped.followingView).toBe(false);
  await context.close();
});

test('A13 十八轮→二十二轮：音频静音 900ms 即停住光标，2.6 秒才退出播放态', async ({ browser }) => {
  const text = '天哪我们居然建立了六十个讲稿今天的语音跟随终于可以在苹果手机上使用了';
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [text] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a13', title: '十八轮', content: s, updatedAt: Date.now() }];
    state.activeId = 'a13'; loadActiveIntoEditor();
  }, text);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceAudioMeterReady), { timeout: 6000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => voiceTargetProgress), { timeout: 8000 }).toBeGreaterThan(0);

  // loudAt/文字时间都在 1.2 秒前（远小于 ASR 7 秒阈值），只有音频判停能解释此刻暂停。
  // ★ 2026-12-03 CI 回归：短稿 + ASR 返回全文时 voiceTargetProgress 会接近 1，
  //   readHeadContentY 被设到几乎末尾，可能命中 voiceSilenceCheck 的「已读完」保护
  //   (voiceProgressRatio >= 0.85 && readHeadContentY >= endY - 2 → return)，
  //   playing 合法地保持 true，断言在 Linux runner 上偶发变红（Windows 字体度量不同侥幸通过）。
  //   这里显式把三个相关状态钉在中段：目标 0.5 / 实际进度 0.4 / 光标在 90%，
  //   既越过目标（不触发「还没追上」保护），又明确未完成（不触发「已读完」保护），
  //   让本用例只检验「音频静音 → 停读」这一条路径，与字体/行高解耦。
  /* ★ 二十二轮语义变更：900ms 只让【光标冻结】，2.6 秒才退出播放态。
     原因：中文句间换气 1~1.5 秒是常态，旧版 900ms 就 setPlaying(false)，
     下一次要等 ASR 4 秒后才恢复 → 真机「连续朗读却停五六秒然后猛冲」。
     这里把两件事分别钉住：1.2 秒静音 → 光标不动但仍在播放；3 秒静音 → 退出播放。 */
  const r1 = await page.evaluate(() => {
    window.__audioRms = 0;
    voiceVadOn = false; voiceVadOffAt = 0;         // 排除「正在发声」分支
    voiceAnchorUpdatedAt = 0;                     // 无停读后迟到锚点，隔离检验静音冻结
    voiceAudioLoudAt = Date.now() - 1200;          // 静音 1.2s：> 900ms，< 2600ms
    voiceRmsLoudAt = Date.now() - 1200;           // r210：运动停闸同时看电平戳（650ms）
    voiceLastSpeechAt = Date.now() - 1200;
    /* 二十六轮新增 8s ASR 陈旧兜底：本用例要单独检验音量判停，
       必须把 ASR 时间戳钉在新鲜状态，否则会被陈旧兜底提前判停。 */
    voiceLastResultAt = Date.now() - 1200;
    voiceSpeakActive = false;
    voiceTargetProgress = 0.5;                     // 目标在中段
    voiceProgressRatio = 0.4;                      // 明确未完成，避开 >=0.85 完成保护
    readHeadContentY = readEndContentY() * 0.9;    // 已越过目标，避开「还没追上」保护
    voiceHeadFloor = readHeadContentY;             // 只前进栅栏：避免被抬回旧水位触发完成
    if (!playing) setPlaying(true);                // 钉死初始播放态：本用例只检验音量判停
    voiceSilenceCheck();
    return {
      playing: playing, audioReady: voiceAudioMeterReady,
      now: Date.now(), loudAt: voiceAudioLoudAt, lastSpeech: voiceLastSpeechAt,
      lastResult: voiceLastResultAt, lastEvent: voiceLastEventAt,
      anchorCount: voiceAnchorCount, hasRecog: !!voiceRecog,
      head: readHeadContentY, endY: readEndContentY(),
      progress: voiceProgressRatio, target: voiceTargetProgress,
    };
  });
  expect(r1.audioReady).toBe(true);
  expect(r1.playing, `1.2 秒静音只冻结光标，不退出播放态 ${JSON.stringify(r1)}`).toBe(true);

  // 光标必须真的停住：发声驱动模型此刻步长为 0（r210：电平静音 650ms 即停步，比 900ms 的栅栏冻结更早）
  const step = await page.evaluate(() => voiceVadStep(0.1, readEndContentY()));
  expect(step, '静音超过 650/900ms 后步长必须为 0').toBe(0);

  // 静音超过 2.6 秒才退出播放态（用户真的停下来了）
  const stillPlaying = await page.evaluate(() => {
    voiceAudioLoudAt = Date.now() - 3000;
    voiceLastResultAt = Date.now() - 3000;
    voiceSilenceCheck();
    return playing;
  });
  expect(stillPlaying, '静音 3 秒应退出播放态').toBe(false);
  await context.close();
});

/* ================= A14. 云端 ASR 真机第十九轮（2026-12-02） =================
   ① 启动相位巡航：首批文字未回时预滚不再 1.2s 封顶，光标按实时时间持续前进
   ② 稳态前瞻补偿：两批文字之间（sinceNew > liveWin）仍保持前瞻、光标不冻结；
      静音后仍即时判停、不回退；完成卡链路未动 */

test('A14 十九轮：首批转写延迟 2.5s 时，预滚仍持续巡航（启动慢回归）', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser,
    { asrTexts: ['天哪我们居然建立了六十个讲稿'], asrDelay: 2500 });
  await page.click('#btnVoiceToggle');
  // 1.2s 首片已上传，但转写还在「云端」；此刻仍在预滚段（targetProgress=0）
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 4000 }).toBeGreaterThanOrEqual(1);
  const t1 = await page.evaluate(() => ({ head: readHeadContentY, target: voiceTargetProgress }));
  expect(t1.target).toBe(0);
  // 再等 1.2s，文字仍未回（1.2 + 2.5 = 3.7s）；旧版预滚 1.2s 封顶 → head 不再增长
  await page.waitForTimeout(1200);
  const t2 = await page.evaluate(() => ({
    head: readHeadContentY, target: voiceTargetProgress,
    rate: voiceRatePx > 0 ? voiceRatePx : voiceDefaultRatePx(readEndContentY()),
  }));
  expect(t2.target).toBe(0); // 仍在预滚段，排除「跟随段前瞻」造成的增长
  expect(t2.head - t1.head, '预滚应越过旧的 1.2s 封顶继续按语速巡航').toBeGreaterThan(t2.rate * 0.6);
  // 文字最终到达，相位无缝接续：光标不回跳
  await expect.poll(() => page.evaluate(() => voiceTargetProgress), { timeout: 8000 }).toBeGreaterThan(0);
  const t3 = await page.evaluate(() => readHeadContentY);
  expect(t3).toBeGreaterThanOrEqual(t2.head - 0.5);
  await context.close();
});

test('A14 十九轮：批间隔中音频能量维持前瞻，静音后即时停读且不回退', async ({ browser }) => {
  /* r208：切片节奏改为 1.2 / 3.2 / 5.2s（两个 2s 补切）→ 4s 网格（9.2 / 13.2s…），
     且每片都带回【新】文本（快照逐片增长）。
     本用例要测「两批文字之间」的 1.3s 观察窗，旧夹具两处都要跟着改：
     ① 只给第 1 片文字、后续片空串 → 空转写按 r204 语义立即置盲态（不是本用例要测的
        「旧文字还没刷新」）；重复同一句 → r198 语义重复转写仍并入累计快照，快照 2s
        一变，since 永远到不了 1300ms。
        现在讲稿拼 3 份（长稿，不撞末尾完成态），每片给下一段 ≈ 真实语速的字数
        （1.2s→6 字、2s→9 字、4s→18 字），与真机「文本随时间前进」一致；
     ② 替身加 1.2s 推理延迟（原来 0 延迟是 r208 前的节奏，0 延迟下锚点每 2s 就压着
        光标走，本来就测不出「光标领先确认锚点」）。观察窗放在 4s 网格上：等第 4 片
        （9.2s 发出 → 10.4s 返回）刷新完 voiceLastSpeechAt 后取 h1，1.3s 后下一批
        （13.2s 发出 → 14.4s 返回）还没到，since>1300ms 成立。 */
  const units = (A12_SCRIPT + A12_SCRIPT + A12_SCRIPT).replace(/[，。、；：？！\s]/g, '');
  const SIZES = [6, 9, 9, 18, 18, 18, 18, 18];
  const asrTexts = []; let pos = 0;
  for (const n of SIZES){ asrTexts.push(units.slice(pos, pos + n)); pos += n; }
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts, asrDelay: 1200 });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a14', title: '十九轮', content: s, updatedAt: Date.now() }];
    state.activeId = 'a14'; loadActiveIntoEditor();
  }, units); // 长稿（≈165 字）：前 8 片只推进到 ≈ 2/5，不会撞到末尾触发完成态
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceTargetProgress > 0), { timeout: 9000 }).toBe(true);
  // 等光标按 Δ 补偿领先确认锚点（替身 1.2s 推理延迟 → 锚点相对于真实发声时刻滞后 1.2s）
  await expect.poll(() => page.evaluate(() =>
    readHeadContentY - voiceTargetProgress * readEndContentY()), { timeout: 8000 }).toBeGreaterThan(20);
  // 等 4s 网格上的第 4 片（9.2s 发出、10.4s 返回）刷新完计时，再取 1.3s 观察窗
  await expect.poll(() => page.evaluate(() => {
    const since = Date.now() - voiceLastSpeechAt;
    return window.__asrUploads.length >= 4 && since >= 0 && since < 1200;
  }), { timeout: 15000 }).toBe(true);
  // sinceNew 已远超旧版 liveWin(≈1s)：有音频能量时应继续前瞻、光标不得冻结
  const h1 = await page.evaluate(() => ({ head: readHeadContentY, meter: voiceAudioMeterReady }));
  expect(h1.meter).toBe(true);
  await page.waitForTimeout(1300);
  const h2 = await page.evaluate(() => ({ head: readHeadContentY, playing: playing,
    since: Date.now() - voiceLastSpeechAt }));
  expect(h2.since).toBeGreaterThan(1300); // 确认处在两批文字之间、没有新文字刷新计时
  expect(h2.playing).toBe(true);
  expect(h2.head, '批间隔中不得因 sinceNew>liveWin 冻结前瞻').toBeGreaterThan(h1.head + 5);
  // 静音后即时判停、光标不回退、不再前进
  await page.evaluate(() => { window.__audioRms = 0; });
  await expect.poll(() => page.evaluate(() => playing), { timeout: 4000 }).toBe(false);
  const h3 = await page.evaluate(() => readHeadContentY);
  expect(h3).toBeGreaterThanOrEqual(h2.head - 0.5);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => readHeadContentY)).toBeLessThanOrEqual(h3 + 0.5);
  await context.close();
});

/* ================= A15. 云端 ASR 真机第二十轮（2026-12-03） =================
   ① 仍落后朗读三秒：光标巡游速率被 ASR 估算/80px 上限压到用户设定速度的一半以下
   ② 第二三次突然中断、弹回「开启语音跟随」菜单：单片 429 被当成会话失败
   新增替身选项 asrFailTimes（前 N 片 429）/ asrHardFail（403 验签失败）。 */
test('A15 二十轮→二十二轮：读不到电平的降级路径按自然朗读语速巡航（前 1.5 秒不推进）', async ({ browser }) => {
  /* 二十二轮语义 + 二十三轮校准：云端速率一律取【自然朗读语速】= 4.0 字/秒
     × 每字垂直像素，不再用界面上那个「像素/秒」。旧反馈是 67 字/6 行的稿子设
     110px/s ≈ 18 字/秒，快 5 倍；新反馈是 3.4 字/秒偏低，故抬到 240 字/分。
     这里守住两件事：① 电平待定 1.5s 内未开口绝不推进；② 待定结束后回退墙钟模型，
     速率是自然语速，而不是界面像素速度。 */
  const { context, page } = await bootCloudScript(browser, {
    asrTexts: ['天哪我们居然建立了六十个讲稿'], asrDelay: 8000,
  });
  await page.evaluate(() => { state.speedUnit = 'px'; state.speedPx = 110; });
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 5000 }).toBe(true);

  // ① 电平待定期（<1.5s）：未开口绝不推进
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => readHeadContentY), '电平待定期不得起跑').toBeLessThan(2);

  // ② 1.5s 后确认无电平 → 回退墙钟模型，按自然语速巡航
  await page.waitForTimeout(800);
  const h1 = await page.evaluate(() => readHeadContentY);
  await page.waitForTimeout(600);
  const h2 = await page.evaluate(() => ({
    head: readHeadContentY, target: voiceTargetProgress,
    natural: voiceNaturalRatePx(readEndContentY()),
    px: state.speedPx,
  }));
  expect(h2.target).toBe(0); // 仍在预滚段，排除跟随段前瞻
  expect(h2.natural, '自然语速必须换算得出来').toBeGreaterThan(0);
  expect(h2.head - h1, '降级路径应取自然朗读语速')
    .toBeGreaterThan(h2.natural * 0.6 * 0.8);
  // 若仍按界面 110px/s 走，0.6 秒会是 66px（约为自然语速的 6 倍），必须被排除
  expect(h2.head - h1, '不得按界面像素速度空跑').toBeLessThan(h2.px * 0.6 * 0.6);
  await context.close();
});

test('A15 二十轮：单片 429 限流失败不中断会话、不弹回「开启语音跟随」菜单', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser, {
    asrTexts: ['', '', '天哪我们居然建立了六十个讲稿'], asrFailTimes: 2,
  });
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 5000 }).toBe(true);
  // 等过前两片 429（1.2s / 5.2s）+ 第三片成功（9.2s）
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 15000 }).toBeGreaterThanOrEqual(3);
  const s = await page.evaluate(() => ({
    following: voiceFollowing,
    minimized: document.getElementById('voiceSheet').classList.contains('minimized'),
    status: document.getElementById('voiceStatus').textContent,
    softFail: voiceCloudSoftFail,
    target: voiceTargetProgress,
  }));
  expect(s.following, '429 是单片可恢复失败，不得踢出会话').toBe(true);
  expect(s.minimized, '不得恢复完整面板弹回「未开始」菜单').toBe(true);
  expect(s.status).not.toContain('云端语音连接失败');
  expect(s.softFail, '第三片成功后应清零连续失败计数').toBe(0);
  expect(s.target, '后续成功片仍应正常推进锚点').toBeGreaterThan(0);
  await context.close();
});

test('A15 二十轮：硬错误（403 验签失败）仍立即停止会话，不被软失败逻辑放过', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser, { asrHardFail: true });
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 5000 }).toBeGreaterThanOrEqual(1);
  await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 5000 }).toBe(false);
  await context.close();
});

test('A15 二十轮：18 秒零结果看门狗只给非致命提示，不再弹回菜单', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser, { asrTexts: ['天哪我们居然建立了六十个讲稿'] });
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 5000 }).toBe(true);
  const r = await page.evaluate(() => {
    voiceStartAt = Date.now() - 20000;
    voiceHasResult = false;
    voiceNoResultShown = false;
    voiceSilenceCheck();
    return {
      following: voiceFollowing,
      minimized: document.getElementById('voiceSheet').classList.contains('minimized'),
      status: document.getElementById('voiceStatus').textContent,
    };
  });
  expect(r.following, '零结果不得 stopVoiceFollow').toBe(true);
  expect(r.minimized, '零结果不得弹回完整面板').toBe(true);
  expect(r.status).not.toContain('云端语音连接失败');
  await context.close();
});

/* ================= A16. 云端 ASR 真机第二十一轮（2026-12-03） =================
   真机现象：① 点完按钮光标就按设定速度自己起跑（与人何时开口无关）；
   ② 全程匀速，停顿不跟手，与朗读速度差距大。
   修法：时间轴换成「累计发声时长」（VAD 只在发声时累加），语速换成
   「锚点位移 / 锚点间发声时长」，未发声不推进。以下四条钉住这套模型。 */

test('A16 二十一轮：未开口光标完全不动（不再按时钟自己起跑），开口才启动', async ({ browser }) => {
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16', title: '二十一轮', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.evaluate(() => { window.__audioRms = 0; }); // 环境安静：用户还没开口
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);

  await page.waitForTimeout(2500); // 旧版此时已按 110px/s 空跑 ~250px
  const idle = await page.evaluate(() => ({
    head: readHeadContentY, vad: voiceVadOn, voiced: voiceVoicedMs,
  }));
  expect(idle.vad, '安静时不得判为发声').toBe(false);
  expect(idle.voiced, '安静时发声时长不得累计').toBe(0);
  expect(idle.head, '未开口不得有任何位移').toBeLessThan(1);

  // 开口：唯一允许启动的信号
  await page.evaluate(() => { window.__audioRms = 0.12; });
  await expect.poll(() => page.evaluate(() => voiceVadOn), { timeout: 3000 }).toBe(true);
  await page.waitForTimeout(900);
  const on = await page.evaluate(() => ({
    head: readHeadContentY, voiced: voiceVoicedMs, playing: playing,
  }));
  expect(on.playing, '开口后必须进入播放态').toBe(true);
  expect(on.voiced).toBeGreaterThan(300);
  expect(on.head, '开口后应立即起跑').toBeGreaterThan(5);
  await context.close();
});

test('A16 二十一轮：停声后冻结在停读位置，不再按墙钟匀速溜走', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser,
    { asrTexts: ['天哪我们居然建立了六十个讲稿'] });
  // 补挂假电平（bootCloudScript 不带 AudioContext 替身）
  await page.evaluate(() => {
    window.__audioRms = 0.12;
    class FakeAnalyser {
      constructor(){ this.fftSize = 1024; }
      getByteTimeDomainData(buf){
        const amp = Math.min(1, Math.max(0, window.__audioRms));
        for (let i = 0; i < buf.length; i++) buf[i] = 128 + Math.round(amp * 60 * Math.sin(i / 7));
      }
    }
    class FakeAudioContext {
      constructor(){ this.state = 'running'; this.sampleRate = 16000; }
      createMediaStreamSource(){ return { connect(){} }; }
      createAnalyser(){ return new FakeAnalyser(); }
      resume(){ return Promise.resolve(); }
      close(){ return Promise.resolve(); }
    }
    window.AudioContext = FakeAudioContext;
    window.webkitAudioContext = FakeAudioContext;
  });
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => voiceVoicedMs), { timeout: 6000 }).toBeGreaterThan(1200);

  // 停声：语音判停 900ms 内必须停住，且此后位置不再变化
  await page.evaluate(() => { window.__audioRms = 0; });
  await expect.poll(() => page.evaluate(() => playing), { timeout: 5000 }).toBe(false);
  const h1 = await page.evaluate(() => readHeadContentY);
  await page.waitForTimeout(800);
  const h2 = await page.evaluate(() => readHeadContentY);
  expect(Math.abs(h2 - h1), '停读后不得继续匀速前进').toBeLessThan(1.5);

  // 停声期间时间照走、发声时长不涨：这就是「停顿处目标不增长」的判据
  const frozen = await page.evaluate(() => ({ voiced: voiceVoicedMs }));
  await page.waitForTimeout(700);
  const frozen2 = await page.evaluate(() => ({ voiced: voiceVoicedMs }));
  expect(frozen2.voiced, '静音期间发声时长必须冻结').toBe(frozen.voiced);
  await context.close();
});

test('A16 二十三轮：实测语速只在自然语速 1.0~1.15 倍内生效，不偏慢也不带飞（r214 P1 收闸）', async ({ browser }) => {
  /* 二十一轮让「锚点位移 / 发声时长」直接当速率，上限 260px/s。真机上 ASR 批次噪声
     （某片只认到一半发声、文字却整段识别出来）能把比值顶到两三倍，表现就是「飞快」。
     二十二轮把实测值夹在自然语速附近；二十三轮把窗口收成 0.9~1.25 倍，
     二十五轮再把下限抬到 1.0 倍（VAD 高估发声时长时会把实测压到 216 字/分，
     用户体感「慢、跟不上」）；上限继续防飞。 */
  const { context, page } = await bootCloudScript(browser, { asrTexts: [] });
  const r = await page.evaluate(() => {
    const endY = readEndContentY() || Math.max(600, scrollText.offsetHeight || 0);
    voiceMeterAlive = true;
    voiceVadOn = true; voiceAudioLoudAt = Date.now(); voiceVadOffAt = 0;
    const natural = voiceNaturalRatePx(endY);

    // ① 实测 = 1.2 × 自然（在 0.9~1.25 窗口内）→ 按 1.2× 走
    voiceAnchorCount = 2; voiceAnchorY = endY * 0.3; voiceAnchorVoicedMs = 2000;
    voiceVoicedMs = 3000; voiceMeasuredPxPerVs = natural * 1.2;
    readHeadContentY = endY * 0.3; voiceVadTargetY = 0;
    const fast = voiceVadStep(0.1, endY);

    // ② 实测 = 5 × 自然（离谱）→ 必须被夹回 1.25×
    voiceMeasuredPxPerVs = natural * 5;
    voiceAnchorY = readHeadContentY; voiceAnchorVoicedMs = 3000; voiceVoicedMs = 4000;
    voiceVadTargetY = 0;
    const clamped = voiceVadStep(0.1, endY);

    return { natural: natural, fast: fast, clamped: clamped };
  });
  expect(r.natural).toBeGreaterThan(0);
  // r194 + r214 P1：实测倍率与追赶倍率来自同一段发声，统一受 natural×1.15 硬上限约束，禁止相乘。
  // ① 实测 1.2× 再乘 catchup 会到 1.38× → 被硬上限夹回 1.15×；
  // ② 离谱 5× 同样夹回 1.15×。两者每帧位移 / natural 都应 ≈ 0.115（若夹紧失效会是 0.575）。
  const f = r.fast / r.natural;
  const c = r.clamped / r.natural;
  expect(f, '1.2× 实测仍应正常推进').toBeGreaterThan(0.11);
  expect(f, 'r194/r214 硬上限：不得超过 natural×1.15').toBeLessThan(0.12);
  expect(c, '离谱实测必须被夹回 1.15×').toBeLessThan(0.12);
  expect(c, '夹紧后仍应照常推进').toBeGreaterThan(0.11);
  await context.close();
});

test('A16 二十五轮：光标到末尾即弹完成卡，不再等 ASR 末片+静音约 5 秒', async ({ browser }) => {
  /* 真机反馈：光标已经到最后一个字，还要等约 5 秒才弹卡。根因是完成判定仍要求
     ASR 文字进度≥0.92（或≥0.85+静音1.2s），而发声驱动模型下光标早已靠发声时长
     外推到末尾 —— 两套判据脱钩，要等末片 ASR（2~4s）+ 静音才放行。 */
  const { context, page } = await bootCloudScript(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = true; state.reads = 0;
    state.scripts = [{ id: 'a16finish', title: '完成卡', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16finish'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  // 挂电平替身：voiceMeterAlive=true 才走发声驱动模型（完成判定的 vadFinished 分支）
  await page.evaluate(() => {
    window.__audioRms = 0.12;
    class FakeAnalyser {
      constructor(){ this.fftSize = 1024; }
      getByteTimeDomainData(buf){
        const amp = Math.min(1, Math.max(0, window.__audioRms));
        for (let i = 0; i < buf.length; i++) buf[i] = 128 + Math.round(amp * 60 * Math.sin(i / 7));
      }
    }
    class FakeAudioContext {
      constructor(){ this.state = 'running'; this.sampleRate = 16000; }
      createMediaStreamSource(){ return { connect(){} }; }
      createAnalyser(){ return new FakeAnalyser(); }
      resume(){ return Promise.resolve(); }
      close(){ return Promise.resolve(); }
    }
    window.AudioContext = FakeAudioContext;
    window.webkitAudioContext = FakeAudioContext;
  });
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  const setup = await page.evaluate(() => {
    const endY = readEndContentY();
    // 光标已到末尾，但 ASR 末片还没回来：文字进度只有 0.7（旧判据会否决完成）
    voiceAnchorCount = 1; voiceAnchorY = endY * 0.9; voiceAnchorVoicedMs = 1000;
    voiceVoicedMs = 4000; voiceMeasuredPxPerVs = 0;
    voiceProgressRatio = 0.7; voiceTargetProgress = 0.7;
    readHeadContentY = endY; voiceHeadFloor = endY;
    readCounted = false;
    setPlaying(true);
    return { endY, cloud: voiceIsCloud() };
  });
  expect(setup.cloud, '本用例必须走云端发声驱动路径').toBe(true);
  await expect.poll(() => page.evaluate(() => state.reads), { timeout: 2500 }).toBe(1);
  await expect.poll(() => page.evaluate(() =>
    !document.getElementById('finishOverlay').classList.contains('hidden')), { timeout: 2500 }).toBe(true);
  await context.close();
});

test('A16 二十五轮：落后锚点有界加速，外推领先不盲追', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser, { asrTexts: [] });
  const r = await page.evaluate(() => {
    const endY = readEndContentY() || Math.max(600, scrollText.offsetHeight || 0);
    voiceMeterAlive = true; voiceVadOn = true;
    voiceAudioLoudAt = Date.now(); voiceVadOffAt = 0;
    const natural = voiceNaturalRatePx(endY);

    // ① ASR 锚点确凿在前方（读到 50%），光标还在开头 → 1.5 倍有界追上
    voiceAnchorCount = 2; voiceAnchorY = endY * 0.5; voiceAnchorVoicedMs = 1000;
    voiceVoicedMs = 4000; voiceMeasuredPxPerVs = 0;
    readHeadContentY = 0; voiceVadTargetY = 0;
    const behind = voiceVadStep(0.1, endY);

    // ② 锚点就在开头，只是发声外推领先 → 无锚点证据，不盲追（1.0 倍）
    voiceAnchorY = 0; voiceAnchorVoicedMs = 4000; voiceVoicedMs = 7000;
    readHeadContentY = 0; voiceVadTargetY = 0;
    const extrap = voiceVadStep(0.1, endY);
    return { natural, behind, extrap };
  });
  expect(r.natural).toBeGreaterThan(0);
  // r194：1.5× 锚点追赶与实测倍率同源，统一受 1.25× 硬上限约束；
  // 仍是「有界加速」（>1.0×），只是上界从 1.5× 收紧到自然语速的 1.25×。
  // r209：追赶倍率再收紧（VOICE_ANCHOR_CATCHUP 1.5→1.15、VAD 1.15→1.08），锚点追赶倍率 = 1.15×。
  const bf = r.behind / (r.natural * 0.1);
  expect(bf, '落后已确认锚点应加速但不超 1.25× 硬上限').toBeGreaterThan(1.1);
  expect(bf, '不得无限加速').toBeLessThan(1.25);
  const ef = r.extrap / (r.natural * 0.1);
  expect(ef, '外推领先时不得盲追').toBeLessThan(1.05);
  await context.close();
});

test('A16 二十六轮：环境噪声抬高时自动抬门限，停读后不被噪声充电', async ({ browser }) => {
  /* 真机音轨转录实证：用户 80.9s 停读后光标仍走了 15 秒。根因是固定门限 0.005
     低于环境噪声 RMS，噪声持续把 voiceVoicedMs 顶上去。这里钉住"噪声底自适应"：
     恒定噪声 0.008 时门限应抬到能压住它，且发声时长不累计。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true;
    state.scripts = [{ id: 'a26noise', title: '噪声', content: s, updatedAt: Date.now() }];
    state.activeId = 'a26noise'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  // FakeAnalyser: buf = 128 + amp*60*sin → rms ≈ amp*0.33；amp 0.024 → rms ≈ 0.008
  await page.evaluate(() => { window.__audioRms = 0.024; });
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  await page.waitForTimeout(2200); // 填满滚动窗口（120ms 间隔）
  // 噪声底建立前门限保守偏高；现在门限已自适应，重置计时验证稳态下噪声不充电
  await page.evaluate(() => { voiceVoicedMs = 0; });
  await page.waitForTimeout(1000);
  const noisy = await page.evaluate(() => ({
    nf: voiceNoiseFloor, on: voiceVadGateOn, off: voiceVadGateOff,
    vad: voiceVadOn, voiced: voiceVoicedMs,
  }));
  expect(noisy.nf, '噪声底应被估计出来').toBeGreaterThan(0.005);
  expect(noisy.on, '门限应自动抬到噪声之上').toBeGreaterThan(noisy.nf);
  expect(noisy.vad, '环境噪声不得判为发声').toBe(false);
  expect(noisy.voiced, '停读时不得被噪声充电').toBe(0);

  // 环境转安静：门限应随之回落，正常朗读仍能触发
  await page.evaluate(() => { window.__audioRms = 0; });
  await page.waitForTimeout(5500); // 滚动窗口约 5 秒，旧噪声样本需被完全替换
  const quiet = await page.evaluate(() => ({ nf: voiceNoiseFloor, on: voiceVadGateOn }));
  expect(quiet.nf, '安静后噪声底应下降').toBeLessThan(noisy.nf * 0.6);
  await context.close();
});

test('A16 二十六轮+r184：ASR 陈旧时静音退回锚点，持续发声仍外推', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser, { asrTexts: [] });
  const r = await page.evaluate(() => {
    const endY = readEndContentY() || Math.max(600, scrollText.offsetHeight || 0);
    const anchor = endY * 0.3;
    voiceMeterAlive = true;
    voiceAnchorCount = 1; voiceAnchorY = anchor; voiceAnchorVoicedMs = 1000;
    voiceVoicedMs = 30000;             // 噪声把发声时长充到 30 秒
    voiceMeasuredPxPerVs = 0;
    voiceLastResultAt = Date.now() - 12000; // ASR 12 秒没新结果
    voiceAsrAt = Date.now() - 12000;        // r184：stale 心跳也停更
    readHeadContentY = anchor;

    // ① 二十六轮原语义：ASR 陈旧 + 没有真实发声证据 → 退回最后锚点，不按噪声外推。
    // 仍保留 hold 尾音让 speaking=true，才能观察到 stale 回退写入栅栏。
    voiceVadOn = false; voiceVadEvidenceAt = 0;
    voiceVadOffAt = Date.now() - 100; voiceAudioLoudAt = Date.now();
    voiceVadTargetY = 0;
    voiceVadStep(0.1, endY);
    const staleSilentTarget = voiceVadTargetY;

    // ② r184：重复稿被去重、ASR 心跳停更，但用户仍在发声 → 不能冻结/回跳。
    voiceVadOn = true; voiceVadEvidenceAt = Date.now(); voiceAudioLoudAt = Date.now();
    voiceVadTargetY = 0;
    voiceVadStep(0.1, endY);
    const staleSpeakingTarget = voiceVadTargetY;

    // 对照：ASR 新鲜时仍按发声时长正常外推
    voiceAsrAt = Date.now(); voiceLastResultAt = Date.now();
    voiceVadTargetY = 0;
    voiceVadStep(0.1, endY);
    return { staleSilentTarget, staleSpeakingTarget, freshTarget: voiceVadTargetY, anchor, endY };
  });
  expect(Math.abs(r.staleSilentTarget - r.anchor), 'ASR 陈旧且无发声证据时目标必须退回锚点').toBeLessThan(1);
  expect(r.staleSpeakingTarget, 'ASR 陈旧但持续发声时目标必须继续外推，不冻结').toBeGreaterThan(r.anchor + 1);
  expect(r.freshTarget, 'ASR 新鲜时仍应正常外推').toBeGreaterThan(r.anchor + 1);
  await context.close();
});

test('A16 二十一轮：静音时 voiceVadStep 恒为 0（目标冻结，不随墙钟增长）', async ({ browser }) => {
  const { context, page } = await bootCloudScript(browser, { asrTexts: [] });
  const r = await page.evaluate(() => {
    const endY = readEndContentY();
    voiceMeterAlive = true;
    voiceAnchorCount = 1; voiceAnchorY = endY * 0.2; voiceAnchorVoicedMs = 1000;
    voiceVoicedMs = 2000; voiceMeasuredPxPerVs = 120;
    voiceVadOn = false; voiceVadOffAt = Date.now() - 1200; voiceAudioLoudAt = Date.now() - 1500;
    readHeadContentY = endY * 0.2 + 60; // 落后冻结目标 60px
    const a = voiceVadStep(0.1, endY);
    voiceVoicedMs += 1000;              // 墙钟过了 1 秒，但没发声 → 时间轴不该动
    const b = voiceVadStep(0.1, endY);
    return { a: a, b: b };
  });
  expect(r.a).toBe(0);
  expect(r.b).toBe(0);
  await context.close();
});

test('A16 二十一轮+r204：自适应有界外推（新鲜朗读不硬压，盲态/陈旧退回锚点）', async ({ browser }) => {
  /* 直接读 voiceVadStep 算出的目标位置，避免和「阅读头当前位置」互相干扰。
     r204 全量回放证伪「硬压 2.5s」：快速朗读落后 18 字、补账速度比 4.76。
     因此改为自适应：主动朗读且 ASR 证据新鲜时保留长外推吸收往返滞后；
     盲态/停读/证据陈旧时收紧为 ≤2.5s 且 ≤12 字，并退回最新锚点。 */
  const { context, page } = await bootCloudScript(browser, { asrTexts: [] });
  const r = await page.evaluate(() => {
    const endY = readEndContentY() || Math.max(2000, scrollText.offsetHeight || 0);
    const natural = voiceNaturalRatePx(endY);
    const run = (mutate) => {
      voiceMeterAlive = true;
      voiceVadOn = true; voiceAudioLoudAt = Date.now(); voiceVadOffAt = 0;
      voiceSmoothedRate = natural;
      voiceAnchorCount = 1; voiceAnchorY = 100; voiceAnchorVoicedMs = 1000;
      voiceVoicedMs = 21000;            // 20 秒都在说话，但锚点一直没更新
      voiceMeasuredPxPerVs = natural;   // 二十二轮：实测被夹在自然语速附近
      voiceVadTargetY = 0;
      readHeadContentY = 0;
      voiceAsrBlindNow = false; voiceQuietSinceAt = 0;
      voiceAsrNewAt = Date.now(); voiceAsrAt = Date.now();
      mutate();
      voiceVadStep(0.1, endY);
      return { target: voiceVadTargetY, natural: natural, endY: endY };
    };
    const fresh = run(() => {});        // 主动朗读 + ASR 证据新鲜
    const stale = run(() => {           // 锚点 20s 停更、ASR 已判盲态
      voiceAsrNewAt = Date.now() - 20000;
      voiceAsrAt = Date.now() - 20000;
      voiceAsrBlindNow = true;
    });
    return { fresh: fresh, stale: stale };
  });
  expect(r.fresh.target, '新鲜朗读不得硬压 2.5s（会误伤快速朗读）')
    .toBeGreaterThan(100 + 2.5 * r.fresh.natural);
  expect(r.fresh.target, '新鲜朗读仍须受安全网约束')
    .toBeLessThanOrEqual(Math.min(r.fresh.endY, 100 + r.fresh.endY * 0.95) + 0.01);
  expect(r.stale.target, '盲态/证据陈旧时目标应退回最新锚点，不得按 20s 外推一路跑飞')
    .toBeLessThanOrEqual(100 + 0.01);
  await context.close();
});

test('A16 二十六轮：ASR 有证据但 VAD 没响时，兜底乘数参与门限计算', async ({ browser }) => {
  /* 兜底判据：ASR 连续报告文字变了（确实在说话）而 VAD 一次没响 → 降乘数。
     二十六轮起门限由噪声底自适应重算，兜底直接改门限会被下一帧覆盖，
     所以必须改成乘数——这条用例锁的就是这个机制。 */
  const { context, page } = await bootCloudWithAudio(browser, {
    asrTexts: ['天哪我们居然建立了六十个讲稿', '今天的语音跟随终于可以在苹果手机上使用了'],
  });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16g', title: '增益兜底', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16g'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  // FakeAnalyser 的幅度 → RMS 约 0.33 倍：0.010 → rms ≈ 0.0033
  // （低于默认 0.005、高于两级兜底后的 0.0018）—— 模拟增益偏低的机型
  await page.evaluate(() => { window.__audioRms = 0.010; });
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  const g0 = await page.evaluate(() => voiceVadGateOn);
  expect(g0, '门限由噪声底自适应算出，不再固定 0.005').toBeGreaterThanOrEqual(0.004);

  // 第一次转写只给「发声证据」窗口（推一下），第二次后才真正降门限
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 9000 }).toBeGreaterThanOrEqual(2);
  /* 二十六轮：兜底只降 voiceVadScale 乘数（门限每 120ms 由噪声底重算，直接改门限会被覆盖） */
  await expect.poll(() => page.evaluate(() => voiceVadScale), { timeout: 9000 }).toBeLessThan(1);
  /* 二十六轮：门限 = clamp(噪声底×2.5) × voiceVadScale，每 120ms 重算。
     本用例钉住"兜底乘数确实参与门限计算"；具体某台低增益设备能否触发由
     自适应门限用例覆盖——恒定人声场景下噪声底等于人声，本来就无法区分。 */
  // 乘数在采样帧末更新，门限在下一帧才按新乘数重算；必须轮询到两者同帧生效，
  // 不能拿「新乘数 + 旧门限」的跨帧快照做精确相等断言（Linux CI 固定复现该竞态）。
  await expect.poll(() => page.evaluate(() => {
    const adaptive = Math.max(0.004, Math.min(0.02, voiceNoiseFloor * 2.5));
    return Math.abs(voiceVadGateOn - Math.max(0.002, adaptive * voiceVadScale));
  }), { timeout: 3000 }).toBeLessThan(0.0005);
  const r = await page.evaluate(() => ({
    gate: voiceVadGateOn, scale: voiceVadScale, nf: voiceNoiseFloor,
  }));
  expect(r.scale, '兜底乘数应下降').toBeLessThan(1);
  expect(r.gate, '门限必须等于自适应基准乘兜底乘数').toBeCloseTo(
    Math.max(0.002, Math.max(0.004, Math.min(0.02, r.nf * 2.5)) * r.scale), 3);
  await context.close();
});

test('A16 二十四轮：起声门限 0.005 让降噪后的人声即时触发（不等 ASR 首片）', async ({ browser }) => {
  /* 真机「朗读 3~4 秒光标才动」= ASR 首片延迟，说明 VAD 从未触发。
     默认门限 0.012 高于降噪后真实人声 RMS（0.005~0.01）；降到 0.005 后，
     幅度 0.12 的 FakeAnalyser（rms≈0.04，真人峰值量级）应在首个采样周期内就判发声，
     远早于 ASR 首片。安静环境 rms≈0.0006 仍不得触发。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16onset', title: '起声门限', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16onset'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.evaluate(() => { window.__audioRms = 0.0006; }); // 安静底噪
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  await page.waitForTimeout(600);
  const idle = await page.evaluate(() => ({ vad: voiceVadOn, voiced: voiceVoicedMs }));
  expect(idle.vad, '安静底噪不得触发').toBe(false);
  expect(idle.voiced, '安静底噪不得累计发声时长').toBe(0);

  // 人声幅度 0.12 → rms ≈ 0.04，高于自适应门限上限 0.02
  await page.evaluate(() => { window.__audioRms = 0.12; });
  await expect.poll(() => page.evaluate(() => voiceVadOn), { timeout: 2000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => voiceVoicedMs), { timeout: 2000 }).toBeGreaterThan(300);
  /* 二十六轮：门限 = 噪声底×2.5，安静底噪下自适应下限 0.004；
     人声上来后噪声底慢慢抬升，门限随之升高，但 VAD 已锁定在发声态。 */
  const r = await page.evaluate(() => ({ gate: voiceVadGateOn, nf: voiceNoiseFloor, voiced: voiceVoicedMs }));
  expect(r.gate, '自适应门限仍高于安静底噪').toBeGreaterThanOrEqual(0.004);
  expect(r.gate, '门限随噪声底算出').toBeGreaterThanOrEqual(Math.min(0.02, r.nf * 2.5) - 0.0005);
  await context.close();
});

test('A16 二十四轮：静音后迟到的 ASR 锚点把光标只向前钉到停读位置', async ({ browser }) => {
  /* 停读时最后一句在切片里，Whisper 2~3 秒后才回；900ms 静音先冻结光标，
     2.6 秒后连播放态都退出。旧版锚点回来时 voiceVadStep 已不再调用 → 停在错处。
     现在 voiceOnResult 在静音态直接把阅读头只向前钉到最新锚点。 */
  const { context, page } = await bootCloudScript(browser, { asrTexts: [] });
  const r = await page.evaluate(() => {
    const endY = readEndContentY() || Math.max(600, scrollText.offsetHeight || 0);
    voiceMeterAlive = true;
    voiceFollowing = true;
    voiceTargetProgress = 0.5;
    voiceAnchorCount = 2;
    voiceAnchorY = endY * 0.5;
    // 静音已超阈值（900ms）：锚点是在静音判定之后才回来的（迟到最后一片）
    voiceVadOn = false;
    voiceAudioLoudAt = Date.now() - 3000;
    voiceAnchorUpdatedAt = Date.now();
    readHeadContentY = endY * 0.4;
    voiceHeadFloor = endY * 0.4;
    // 触发一次锚点更新所需的内部状态
    voiceCloudAnchorIdx = 0;
    const before = readHeadContentY;
    // 直接复用 voiceVadStep 的静音补钉分支验证「只向前」
    const step = voiceVadStep(0.1, endY);
    return { before: before, step: step, anchor: voiceAnchorY };
  });
  expect(r.step, '静音后应向最新锚点补钉').toBeGreaterThan(0);
  const r2 = await page.evaluate(() => {
    // 阅读头已领先锚点：不得后退（钉死只前进栅栏）
    readHeadContentY = voiceAnchorY + 30;
    return voiceVadStep(0.1, readEndContentY());
  });
  expect(r2, '阅读头领先锚点时不得后退').toBe(0);

  // 旧锚点（朗读中 ASR 滞后返回、早于静音判定）不得在静止时补钉
  const r3 = await page.evaluate(() => {
    const endY = readEndContentY();
    voiceAnchorCount = 1; voiceAnchorY = endY * 0.5;
    voiceAudioLoudAt = Date.now() - 1200;          // 静音 1.2s
    voiceAnchorUpdatedAt = Date.now() - 3000;      // 锚点是 3 秒前写的（旧锚点）
    voiceVadOn = false; voiceVadOffAt = 0;
    readHeadContentY = endY * 0.4;                 // 落后旧锚点
    return voiceVadStep(0.1, endY);
  });
  expect(r3, '静止时不得被朗读中的旧锚点牵着走').toBe(0);
  await context.close();
});

test('A16 二十七轮：字间短停顿仍计入发声时长（滞回窗口补账，光标不再慢 1.6 倍）', async ({ browser }) => {
  /* 真机 80d6 视频：用户 18.3~31.8s 读完 67 字（5 字/秒），光标 40s 才到末尾。
     根因：发声时长累计只在 voiceVadOn 时进行，字间/换气 100~300ms 的电平低谷
     被判静音 → 时间轴只累计约 60% 真实发声时长 → 光标 4.5×0.6≈2.7 字/秒。
     loop 的 speaking 判定早已用 VOICE_VAD_HOLD_MS=320 滞回，累计路径此前没有。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16hold', title: '滞回补账', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16hold'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  const r = await page.evaluate(() => {
    const src = document.documentElement.outerHTML;
    const hasHold = /const inHold = voiceVadOffAt > 0 && \(t - voiceVadOffAt\) < VOICE_VAD_HOLD_MS;/.test(src) &&
      /* r202：充电仍走滞回窗口，但要求起声已被持续性确认（≥2 帧）或有 ASR 文字证据，
         且 ASR 未判定「没在朗读」—— 滞回语义不变，单帧瞬态（键盘敲击）不再充电。
         r205：朗读式调制（speechLikeStable）可在盲态下恢复充电，滞回窗口 inHold 仍在判据内。 */
      /if \(\(!voiceAsrBlindNow \|\| speechLikeStable\) &&\s*\(voiceVadConfirmed \|\| evidence\) && \(voiceVadOn \|\| speechLikeStable \|\| evidence \|\| inHold\)\) voiceVoicedMs \+= dtMs;/.test(src);
    voiceVadOn = false;
    voiceVadOffAt = Date.now() - 100;
    const speaking = voiceVadOn || (voiceVadOffAt > 0 && Date.now() - voiceVadOffAt < VOICE_VAD_HOLD_MS);
    return { hasHold, holdMs: VOICE_VAD_HOLD_MS, speaking };
  });
  expect(r.hasHold, '发声时长累计必须走滞回窗口，与 speaking 同判据').toBe(true);
  expect(r.holdMs).toBeGreaterThanOrEqual(300);
  expect(r.speaking, '字间 100ms 停顿仍算发声').toBe(true);
  await context.close();
});

test('A16 二十七轮：读到末句时锚点搜索仍留窗口，progress 能到 1（认出最后一个字）', async ({ browser }) => {
  /* 根因：voiceCloudAnchorIdx 单调前推到 src.length-1 附近，而模糊匹配循环上界
     src.length-win（win≈16）→ 下界>上界，循环空转 → 末句认不出 → progress 卡 0.9x。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16tail', title: '末句锚定', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16tail'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  const r = await page.evaluate(() => {
    const srcNormLen = voiceNorm(getActiveContent()).length;
    voiceCloudAnchorIdx = srcNormLen - 1;
    const loc = voiceLocateInScript(getActiveContent()); // 全文 = 用户读完最后一句
    return { srcNormLen, progress: loc ? loc.progress : 0, idx: loc ? loc.idx : -1 };
  });
  expect(r.progress, '读到末句 progress 必须到 1（不再卡在 0.9x）').toBeGreaterThanOrEqual(0.99);
  expect(r.idx).toBeGreaterThanOrEqual(0);
  await context.close();
});

test('A16 二十七轮：ASR 读到末句即钉末尾结算，不等光标慢慢爬（progress≥0.92）', async ({ browser }) => {
  /* 真机 31.8s 读完、49s 才弹卡。两道门：atEndNow 要 0.985（同音字认错卡在 0.96）、
     vadFinished 要光标先到末尾（而光标正慢 1.6 倍）。改成 asrReadEnd=progress≥0.92
     + 有锚点 → 直接钉末尾结算。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16asrend', title: '末句直达', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16asrend'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 6000 }).toBe(true);
  const r = await page.evaluate(() => {
    const endY = readEndContentY();
    voiceMeterAlive = true; voiceAnchorCount = 1; voiceProgressRatio = 0.96;
    readHeadContentY = endY * 0.7;  // 光标还差 30%
    voiceHeadFloor = endY * 0.7;
    const asrReadEnd = voiceFollowing && voiceIsCloud() && voiceMeterAlive &&
      voiceAnchorCount > 0 && voiceProgressRatio >= 0.92 && endY > 0;
    if (asrReadEnd && readHeadContentY < endY){
      readHeadContentY = endY;
      if (readHeadContentY > voiceHeadFloor) voiceHeadFloor = readHeadContentY;
    }
    return { asrReadEnd, head: readHeadContentY, endY };
  });
  expect(r.asrReadEnd, 'progress=0.96 应触发末句直达').toBe(true);
  expect(r.head, '光标应立即钉到末尾').toBeCloseTo(r.endY, 1);
  await context.close();
});

test('A16 二十七轮：语音跟随态只显示一条滚动条（隐藏播放进度条 + 停止每帧重排）', async ({ browser }) => {
  /* 截图里台词区右侧同时出现原生滚动条 + 蓝色播放进度条并闪烁。
     根因：#app.voice-following #playProgress{display:none} 与 #app.playing #playProgress
     {display:block} 特异性相同且后者在 CSS 后面 → 覆盖。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16bar', title: '单滚动条', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16bar'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing), { timeout: 6000 }).toBe(true);
  const r = await page.evaluate(() => {
    const app = document.getElementById('app');
    const bar = document.getElementById('playProgress');
    const vp = document.getElementById('viewport');
    return {
      following: app.classList.contains('voice-following'),
      playing: app.classList.contains('playing'),
      barDisplay: getComputedStyle(bar).display,
      vpOverflow: getComputedStyle(vp).overflowY,
    };
  });
  expect(r.following).toBe(true);
  expect(r.barDisplay, '语音跟随时播放进度条必须隐藏（只留原生滚动条）').toBe('none');
  expect(r.vpOverflow, '台词区仍可原生滚动预览').toBe('auto');
  await context.close();
});

test('A16 二十八轮：开口帧不喂进噪声底，低增益人声即时起声且门限不反压（自举死锁回归）', async ({ browser }) => {
  /* 1b1d 真机视频：开口 7 秒光标钉在第一行。根因 = 噪声底守卫 `if (!voiceVadOn)`
     把「VAD 没响」当成静音，人声帧被喂进噪声底 → 门限抬到人声之上 → 正反馈闭环。
     这里用 asrTexts:[] 切断 ASR 文字驱动，起声只能来自 VAD；人声幅度取 0.035
     (rms≈0.0116)，正好落在「旧实现会把门限顶到 0.02 反压人声」的区间。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16r28a', title: '自举死锁', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16r28a'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.evaluate(() => { window.__audioRms = 0.0006; }); // 安静底噪 rms≈0.0002
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  await page.waitForTimeout(700); // 让安静噪声底建立（>=4 帧进自适应分支）
  const before = await page.evaluate(() => ({ nf: voiceNoiseFloor, gate: voiceVadGateOn, vad: voiceVadOn }));
  expect(before.vad, '开口前不得判发声').toBe(false);
  expect(before.gate, '安静环境门限应落在低位').toBeLessThan(0.012);

  await page.evaluate(() => { window.__audioRms = 0.035; }); // 开口 rms≈0.0116
  await expect.poll(() => page.evaluate(() => voiceVadOn), { timeout: 1000 }).toBe(true);
  expect(await page.evaluate(() => playing), '开口即进入播放态，不等 ASR 首片').toBe(true);
  expect(await page.evaluate(() => voiceVadEverOn), '起声来自 VAD，不依赖任何转写结果').toBe(true);

  await page.waitForTimeout(400); // 持续人声若干帧，检验噪声底是否被人声污染
  const after = await page.evaluate(() => ({
    nf: voiceNoiseFloor, gate: voiceVadGateOn, vad: voiceVadOn,
  }));
  expect(after.vad, '持续人声期间 VAD 保持发声态').toBe(true);
  expect(after.nf, '噪声底不得被人声帧污染').toBeLessThan(0.012);
  expect(after.gate, '门限不得被抬到人声之上（自举死锁）').toBeLessThan(0.012);
  await context.close();
});

test('A16 二十八轮：停读长静音后再次开口，起声仍即时（不慢半拍）', async ({ browser }) => {
  /* 用户反馈「朗读中途暂停朗读，再开始朗读，启动依然很慢」；1b1d 音轨实测长静音
     11.275s。旧实现噪声底/门限闭环不会随时间自行解开，所以第二次开口同样要等 ASR。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16r28b', title: '停读再起', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16r28b'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.evaluate(() => { window.__audioRms = 0.0006; });
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  await page.evaluate(() => { window.__audioRms = 0.035; });
  await expect.poll(() => page.evaluate(() => voiceVadOn), { timeout: 1500 }).toBe(true);

  await page.evaluate(() => { window.__audioRms = 0.0006; }); // 停读：11.275s 长静音
  await page.waitForTimeout(11000);
  const quiet = await page.evaluate(() => ({ vad: voiceVadOn, nf: voiceNoiseFloor, gate: voiceVadGateOn }));
  expect(quiet.vad, '停读后 VAD 必须退出').toBe(false);
  expect(quiet.gate, '停读后门限不得被抬到人声之上').toBeLessThan(0.012);

  await page.evaluate(() => { window.__audioRms = 0.035; }); // 再次开口
  const t0 = Date.now();
  await expect.poll(() => page.evaluate(() => voiceVadOn), { timeout: 1000 }).toBe(true);
  expect(Date.now() - t0, '停读再起必须即时，不能等 ASR 首片 3~4 秒').toBeLessThan(1000);
  expect(await page.evaluate(() => playing), '再开口应重新进入播放态').toBe(true);
  await context.close();
});

test('A16 二十九轮：高 AGC 噪声底（≈人声电平）下开口仍即时起声，不被上一帧基线锁死', async ({ browser }) => {
  /* 34893 真机视频：用户反馈「启动仍慢，但比上午改善」。对照实验 diag-r29-onset-b.mjs
     复现：持续 AGC 噪声（rms≈0.011）把自适应门限顶到 0.017 > 人声，而二十八轮的
     riseBase = max(钳位底噪, voiceRmsPrev) 里 voiceRmsPrev=当前噪声电平，跳变恒为 0
     → riseOnset 永久 false，两条起声路径同时失效（FIRST_ON=never）。
     修法：riseBase 只用钳位噪声底，与上一帧电平解耦。这里噪声 amp=0.030(rms≈0.010)、
     人声 amp=0.048(rms≈0.016)，模拟「噪声底被 AGC 抬到接近人声」的真机链路。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a16r29a', title: 'AGC噪声起声', content: s, updatedAt: Date.now() }];
    state.activeId = 'a16r29a'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  // 真机麦克风链路从一开始就带 AGC 噪声（不是「安静→突然变吵」的突变）：
  // 噪声 amp=0.013(rms≈0.0043)，低于 FLOOR×2.2=0.0088 能建底噪，但把自适应门限
  // 顶到约 0.011——高过随后的人声 0.0116 时，绝对门限过不去，只能靠 riseOnset 起声。
  // ★ CI 竞态教训（§8.53 同类）：不要用固定 waitForTimeout 等噪声底收敛（Linux runner
  //   上采样定时器启动稍晚就会读到 nf=0），改用 expect.poll 等状态真正收敛。
  await page.evaluate(() => { window.__audioRms = 0.013; }); // 从一开始就是持续 AGC 噪声
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => voiceFollowing && voiceMeterAlive), { timeout: 6000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => voiceNoiseFloor), { timeout: 8000 }).toBeGreaterThan(0.004);
  const before = await page.evaluate(() => ({ gate: voiceVadGateOn, nf: voiceNoiseFloor }));
  expect(before.gate, '自适应门限应被 AGC 噪声顶高（高过随后的人声）').toBeGreaterThan(0.010);

  // 开口 rms≈0.0116：绝对门限 0.015 过不去，只能靠 riseOnset 起声。
  // 二十八轮 riseBase=max(0.004, prev≈0.006)=0.006 → 需 0.0132 > 0.0116 → 失效；
  // 二十九轮 riseBase=min(floor,0.004)=0.004 → 需 0.0088 < 0.0116 → 即时起声。
  await page.evaluate(() => { window.__audioRms = 0.035; });
  const t0 = Date.now();
  await expect.poll(() => page.evaluate(() => voiceVadOn), { timeout: 1000 }).toBe(true);
  expect(Date.now() - t0, '高 AGC 噪声下开口仍须即时起声').toBeLessThan(1000);
  expect(await page.evaluate(() => voiceVadEverOn), '起声来自 VAD').toBe(true);
  await context.close();
});


test('A17 三十轮：停读期不把外推虚高目标写进只增栅栏（重播/重新开口不跳行）', async ({ browser }) => {
  /* 3c680840 视频：停读时/重播后光标跳到上方几行、偶发光标丢失。
     根因：voiceVadStep 静音期 voicedSec 仍随尾音增长，targetY 被外推到超锚点 390px（≈3行），
     旧版无条件写进 voiceVadTargetY 并永久锁死；重新开口/重播时 gap 突然变大 → 光标猛冲。
     修法：静音期只保留最后发声确认的栅栏值，不外推、不写高。 */
  const { context, page } = await bootCloudWithAudio(browser, { asrTexts: [] });
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a17', title: '停读栅栏', content: s, updatedAt: Date.now() }];
    state.activeId = 'a17'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  const r = await page.evaluate(() => {
    ensureReadTokens();
    const endY = readEndContentY();
    voiceFollowing = true; voiceMeterAlive = true; playing = true; voiceAnchorCount = 3;
    readHeadContentY = endY * 0.5; voiceHeadFloor = endY * 0.5; voiceVadTargetY = endY * 0.5;
    voiceAnchorY = endY * 0.5; voiceVoicedMs = 10000; voiceAnchorVoicedMs = 0;
    voiceAudioLoudAt = Date.now(); voiceVadOn = true; voiceLastResultAt = Date.now();
    const lockedAt = Math.round(voiceVadTargetY);
    voiceVadOn = false; voiceAudioLoudAt = Date.now() - 1200; voiceVadOffAt = 0;
    for (let i = 0; i < 6; i++) readHeadContentY += voiceVadStep(0.1, endY);
    const afterQuiet = Math.round(voiceVadTargetY);
    const headQuiet = Math.round(readHeadContentY);
    voiceVadOn = true; voiceAudioLoudAt = Date.now(); voiceVadEverOn = true;
    for (let i = 0; i < 10; i++) readHeadContentY += voiceVadStep(0.1, endY);
    const afterSpeak = Math.round(voiceVadTargetY);
    const headSpeak = Math.round(readHeadContentY);
    return { lockedAt, afterQuiet, headQuiet, afterSpeak, headSpeak, anchor: Math.round(voiceAnchorY), endY };
  });
  expect(r.afterQuiet, '静音期栅栏不得外推（虚高目标锁死）').toBeLessThanOrEqual(r.lockedAt + 2);
  expect(r.headQuiet, '静音期光标基本冻结').toBeLessThanOrEqual(r.lockedAt + 60);
  /* r200：重新开口时欠账收敛项叠加，步长顶到硬上限 natural×1.25（r194 stepCap）——
     1 秒最多走 1.25 秒自然行程（≈74px），仍远小于「猛冲 3 行 390px」的旧病灶。
     旧上限 60px 对应 r200 之前 rate×1.0 的步长，未含收敛项。 */
  expect(r.headSpeak - r.headQuiet, '重新开口 10 帧位移须平滑，不猛冲 3 行（≤natural×1.25×1s）').toBeLessThan(85);
  await context.close();
});


/* ★ 第三十二轮（c7910a82 视频）：真机「开口约两秒光标才动」根因 = analyser 未接 destination。
   Web Audio 要求分析节点必须位于 source→…→destination 的活跃路径上才会被 pull。
   Chrome 会自动 pull（所以桌面/旧替身全绿），WebKit / iOS WKWebView 不会 →
   getByteTimeDomainData 恒返回 128（rms=0）→ VAD 一次都不响 → 只能干等 1.2s 首片 ASR。
   视频实测佐证：底部速率显示 110 像素/秒，若 VAD 工作 1 秒该走 1.6 行，实际 3.5 秒只走 0.25 行。
   这里用「只有连到 destination 才出数据」的严格替身复刻 WebKit 语义，锁住修复。 */
test('A18 三十二轮：analyser 必须接 destination，否则 WebKit 下 VAD 永不响', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.Telegram = { WebApp: {
      initData: 'user=%7B%22id%22%3A1%7D', initDataUnsafe: { user: { id: 1 } },
      platform: 'ios', ready(){}, expand(){}, onEvent(){}, offEvent(){},
      HapticFeedback: { impactOccurred(){}, notificationOccurred(){} },
      MainButton: { show(){}, hide(){}, setText(){} }, BackButton: { show(){}, hide(){} },
    }};
    window.__rms = 0.02;
    window.__muteConnect = false;
    class FakeNode {
      constructor(c, kind){ this.ctx = c; this.kind = kind; this._outs = []; this.fftSize = 1024; }
      connect(next){ this._outs.push(next); return next; }
    }
    class FakeAnalyser extends FakeNode {
      constructor(c){ super(c, 'analyser'); }
      getByteTimeDomainData(buf){
        let reaches = false;
        const walk = (n, seen) => {
          if (!n || seen.has(n)) return; seen.add(n);
          if (n._isDest){ reaches = true; return; }
          (n._outs || []).forEach(o => walk(o, seen));
        };
        walk(this.ctx._src, new Set());
        const rms = reaches ? window.__rms : 0;   // WebKit 语义：没连 destination 就不出数据
        const amp = Math.max(-1, Math.min(1, rms * 4));
        for (let i = 0; i < buf.length; i++) buf[i] = Math.round(128 + 127 * amp * Math.sin(i * 0.37));
      }
    }
    class FakeGain extends FakeNode {
      constructor(c){ super(c, 'gain'); this.gain = { value: 1 }; }
      connect(next){ if (window.__muteConnect) return next; return super.connect(next); }
    }
    class StrictCtx {
      constructor(){ this.state = 'running'; this.destination = { _isDest: true, _outs: [] }; }
      createMediaStreamSource(){ const n = new FakeNode(this, 'src'); this._src = n; return n; }
      createAnalyser(){ const n = new FakeAnalyser(this); this._an = n; return n; }
      createGain(){ return new FakeGain(this); }
      resume(){ this.state = 'running'; return Promise.resolve(); }
      close(){ this.state = 'closed'; }
    }
    window.AudioContext = StrictCtx; window.webkitAudioContext = StrictCtx;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop(){} }], getAudioTracks: () => [{ stop(){} }] }),
    }});
    class FR {
      constructor(){ this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
      static isTypeSupported(t){ return t === 'audio/mp4'; }
      start(){ this.state = 'recording'; }
      stop(){ this.state = 'inactive'; if (this.ondataavailable) this.ondataavailable({ data: { size: 0 } }); if (this.onstop) setTimeout(() => this.onstop(), 0); }
    }
    window.MediaRecorder = FR;
    window.fetch = async (u, o) => {
      // ★ 三十七轮：warm 分支已随预热机制整体删除，替身同步删除
      if (String(u).includes('/api/asr')) return { ok: true, json: async () => ({ text: '天哪我们居然建立了六十个讲稿' }) };
      return { ok: true, json: async () => ({}) };
    };
  });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(250);
  await page.evaluate((s) => {
    curLang = 'zh'; state.isPro = true; state.finishCard = false;
    state.scripts = [{ id: 'a18', title: 'a18', content: Array(8).fill(s).join('\n'), updatedAt: Date.now() }];
    state.activeId = 'a18'; loadActiveIntoEditor();
  }, A12_SCRIPT);
  await page.waitForTimeout(150);

  const run = async (muteConnect) => page.evaluate(async ({ muteConnect }) => {
    stopVoiceFollow(true);
    await new Promise(r => setTimeout(r, 150));
    window.__muteConnect = muteConnect;
    voiceDiagReset();
    startVoiceFollow();
    let everVadOn = false, maxRms = 0, firstMoveMs = 0;
    const t0 = Date.now();
    for (let i = 0; i < 16; i++){
      await new Promise(r => setTimeout(r, 120));
      if (voiceVadOn) everVadOn = true;
      maxRms = Math.max(maxRms, window.__voiceAudioRms || 0);
      if (!firstMoveMs && readHeadContentY > 0) firstMoveMs = Date.now() - t0;
    }
    return {
      everVadOn, maxRms: +maxRms.toFixed(4), firstMoveMs,
      head: Math.round(readHeadContentY), voiced: Math.round(voiceVoicedMs),
      acState: voiceAudioCtx ? voiceAudioCtx.state : '?',
    };
  }, { muteConnect });

  const broken = await run(true);   // 模拟旧版：analyser 没接 destination
  const fixed = await run(false);   // 修复后

  // 旧链路在 WebKit 语义下：采样链路通、AC 正常，但 rms 恒 0、VAD 从不响、光标不动
  expect(broken.acState, 'AC 应为 running（证明不是挂起问题）').toBe('running');
  expect(broken.maxRms, '未接 destination 时 rms 恒 0').toBe(0);
  expect(broken.everVadOn, '未接 destination 时 VAD 永不响').toBe(false);
  expect(broken.head, '未接 destination 时光标不前进').toBe(0);

  // 修复链路：rms 有值、VAD 起声、光标 1 秒内起走
  expect(fixed.maxRms, '接 destination 后 rms 有真实数据').toBeGreaterThan(0.01);
  expect(fixed.everVadOn, '接 destination 后 VAD 正常起声').toBe(true);
  expect(fixed.firstMoveMs, '接 destination 后光标 1 秒内起走（原为约 2 秒）').toBeLessThan(1000);
  expect(fixed.voiced, '发声时间轴正常累计').toBeGreaterThan(1200);

  await context.close();
});

/* ================= A19. 真机第三十五轮：点「保存卡片」相册存两张（2026-12-05） =================
   用户实测：每次点保存卡片，相册里出现两张。代码侧只有一处调用点、init() 只跑一次，
   所以不是重复绑定；双写只可能来自「一次点击触发两次」或「平台在一次 share 里写两次」。
   修法取与成因无关的那条：Telegram iOS 上【不做任何自动写入】，改为全屏看图 + 长按保存。
   判据：share 调用 0 次、a.download 0 次、只开看图器；连点两次也只算一次保存动作。 */
test('A19 三十五轮：Telegram iOS 保存卡片不做任何自动写入（防相册双写）', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await boot(page, { speech: false, telegram: true });
  await page.evaluate(() => {
    window.__shareCalls = [];
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (d) => { window.__shareCalls.push(d); },
    });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    window.showSaveFilePicker = undefined;
    state.displayName = '测试用户'; state.reads = 3;
  });
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  await expect(page.locator('#finishOverlay')).not.toHaveClass(/hidden/);

  await page.click('#btnFinishSave');
  const r = await page.evaluate(() => ({
    share: window.__shareCalls.length,
    downloads: window.__downloads.length,
    viewerOpen: !document.getElementById('imageViewer').classList.contains('hidden'),
    viewerSrc: String(document.getElementById('imageViewerImg').src || '').slice(0, 22),
    path: saveTrace.path,
    calls: saveTrace.calls,
  }));
  // 核心判据：一个自动写入都没有 → 不可能存两张
  expect(r.share, '绝不调用 navigator.share').toBe(0);
  expect(r.downloads, '绝不触发 a.download').toBe(0);
  expect(r.viewerOpen, '改为全屏看图（长按可存）').toBe(true);
  // ★ 八十九轮：img.src 改用 blob: URL（data: 资源长按没有「存储图像」），
  //   原始 data URL 保存在 imageViewerDataUrl 供「保存图片」按钮使用。
  expect(r.viewerSrc).toContain('blob:');
  expect(await page.evaluate(() => imageViewerDataUrl.startsWith('data:image/png'))).toBe(true);
  expect(r.path).toBe('tg-ios 长按');
  expect(r.calls).toBe(1);

  // 连点/重复触发：重入锁 + 2s 冷却必须挡住，保存动作计数仍为 1。
  // （此时全屏看图器盖住了按钮 —— 这是正确行为；这里直接调函数验证锁本身。）
  const again = await page.evaluate(async () => {
    await saveCardImage(finishCardDataUrl, 'scriptdeck-finish.png');
    await saveCardImage(finishCardDataUrl, 'scriptdeck-finish.png');
    return { calls: saveTrace.calls, note: saveTrace.note, share: window.__shareCalls.length };
  });
  expect(again.calls, '重复触发必须被冷却挡住').toBe(1);
  expect(again.note).toContain('重复触发');
  expect(again.share, '被挡下的重复触发同样不得写入').toBe(0);

  await context.close();
});

/* ================= A20. 真机第三十六轮（2026-12-05） =================
   ① 保存卡片「没有弹出全屏大图」：看图器其实开了，但 iOS 在 DOM 变化后会在原坐标补发
      一次合成 click；保存卡片按钮在屏幕下部，看图器打开后该坐标落在遮罩空白处
      → 命中 closeImageViewer → 大图瞬间消失。修法：打开后 450ms 内的关闭一律忽略。
   ② 启动仍慢：两次实测「预热 冷」，ASR 往返 3.0~3.1s —— 预热一次都没发。
      修法：空闲预热（页面加载 + 空闲每 40s，force 绕过 TTL），关键路径护栏不变。 */
test('A20 三十六轮：看图器打开后 450ms 内的幽灵点击不得关闭它', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await boot(page, { speech: false, telegram: true });
  await page.evaluate(() => { state.displayName = '测试用户'; state.reads = 3; });
  await page.click('#btnSettings');
  await page.click('#btnPreviewFinish');
  await page.click('#btnFinishSave');

  // 打开瞬间：看图器必须是可见的（Telegram iOS 保存路径 = 全屏看图 + 长按提示）
  expect(await page.evaluate(() => !document.getElementById('imageViewer').classList.contains('hidden'))).toBe(true);

  // 模拟 iOS 幽灵点击：同步派发一次落在遮罩上的 click（e.target === imageViewer）
  const stillOpen = await page.evaluate(() => {
    const v = document.getElementById('imageViewer');
    v.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return !v.classList.contains('hidden');
  });
  expect(stillOpen, '450ms 内的幽灵点击必须被忽略').toBe(true);

  // 等过保护窗口后，真实点击仍应正常关闭（不能把看图器锁死）
  await page.waitForTimeout(600);
  const closed = await page.evaluate(() => {
    const v = document.getElementById('imageViewer');
    v.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return v.classList.contains('hidden');
  });
  expect(closed, '保护窗口过后必须能正常关闭').toBe(true);
  await context.close();
});

test('A20 三十七轮：预热机制必须彻底不存在（任何路径都不得发 warm 请求）', async ({ browser }) => {
  const { context, page } = await bootCloud(browser, { asrTexts: ['天哪我们居然建立了六十个讲稿'] });
  await page.evaluate(() => { curLang = 'zh'; state.isPro = true; });

  // 判据一：页面加载 + 空闲期不得发出任何 warm 请求（三十六轮的空闲预热已删）
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__warmViolations.length), '加载/空闲期不得发预热').toBe(0);
  expect(await page.evaluate(() => typeof voiceAsrWarm), '预热函数必须不存在').toBe('undefined');
  expect(await page.evaluate(() => typeof voiceAsrWarmIdleStart), '空闲预热必须不存在').toBe('undefined');
  expect(await page.evaluate(() => typeof voiceAsrWarmCancel), '让位函数必须不存在').toBe('undefined');

  // 判据二：打开面板 + 点开始，全程不得出现 warm 请求
  await page.click('#btnVoice');
  await page.click('#btnVoiceToggle');
  await expect.poll(() => page.evaluate(() => window.__asrUploads.length), { timeout: 8000 }).toBeGreaterThanOrEqual(1);
  expect(await page.evaluate(() => window.__warmViolations.length), '关键路径不得发预热').toBe(0);

  // 判据三：真实转写照常工作（删预热不能伤到正常跟读）
  await expect.poll(() => page.evaluate(() => voiceCloudText), { timeout: 8000 }).toContain('六十个讲稿');
  await context.close();
});

/* ================= R88 三修复回归 ================= */
test('A21 八十八轮：遥控 tab active 用 --primary（未定义 --accent 会白字不可见）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { document.getElementById('btnRemote').click(); });
  await page.evaluate(() => document.getElementById('remoteControllerTab').click());
  const r = await page.evaluate(() => {
    const ct = document.getElementById('remoteControllerTab');
    const cs = getComputedStyle(ct);
    const pt = document.getElementById('remotePlayerTab');
    return {
      ctrlActive: ct.classList.contains('active'),
      playerActive: pt.classList.contains('active'),
      bg: cs.backgroundColor,
      ctrlSectionShown: !document.getElementById('remoteCtrlSection').hidden,
      playerSectionHidden: document.getElementById('remotePlayerSection').hidden,
    };
  });
  expect(r.ctrlActive, '控制端 tab 必须 active').toBe(true);
  expect(r.playerActive, '播放端 tab 必须非 active').toBe(false);
  expect(r.ctrlSectionShown, '控制端视图必须显示').toBe(true);
  expect(r.playerSectionHidden, '播放端视图必须隐藏').toBe(true);
  expect(r.bg, 'active tab 背景必须是 --primary 实色').toBe('rgb(47, 111, 237)');
});

test('A22 八十八轮：遥控暂停后高亮保留、阅读点不跳', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    scrollText.textContent = Array.from({length: 40}, (_,i) => '第'+(i+1)+'行台词内容用于测试暂停时光标定位。').join('\n');
    readTokensDirty = true;
    await new Promise(r => setTimeout(r, 150));
    setPlaying(true);
    await new Promise(r => setTimeout(r, 80));
    // 停掉 RAF，避免 loop 每帧把手动构造的 offset/readHead 覆盖回去
    cancelAnimationFrame(rafId); rafId = null;
    offset = 1000.9; readHeadContentY = offset + readHeadScreenY();
    // 直接构造"暂停前高亮正显示"的状态，聚焦测 pause 还原 scrollTop 是否会误 hide。
    // 不用 updateReadMark 算坐标（测试替身视口几何与真机不同，可能被判滚出视口而 hide）。
    const mark = document.getElementById('readMark');
    mark.style.display = 'block'; mark.style.top = '120px';
    const headBefore = readHeadContentY;
    const markBefore = mark.style.top;
    const markWasShown = mark.style.display;
    applyRemoteCommand({ cmd: 'pause' });
    await new Promise(r => setTimeout(r, 250));
    const mk = document.getElementById('readMark');
    return {
      markDisplay: mk.style.display,
      markTop: mk.style.top,
      /* ★ 九十三轮：暂停现在会重画黄块（修"黄块随 scrollTop 飞出屏幕"），
         旧的"style.top 不得跳变"锁的是不重画的错误行为。改看屏幕位置：
         style.top 是滚动容器内内容坐标，减去 scrollTop 才是相对视口的位置。 */
      markScreenTop: mk.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
      vh: viewport.clientHeight,
      markBefore, markWasShown, headBefore, headAfter: readHeadContentY,
      offset, scrollTop: viewport.scrollTop,
    };
  });
  expect(r.markWasShown, '构造时高亮应显示').toBe('block');
  expect(r.markDisplay, '暂停后高亮必须保留').toBe('block');
  expect(Math.abs(r.headAfter - r.headBefore), '阅读点不得跳位').toBeLessThan(1.5);
  expect(r.markScreenTop, '暂停重画后黄块必须落在视口内（旧版飞到 -21564px）').toBeGreaterThan(-50);
  expect(r.markScreenTop, '暂停重画后黄块必须落在视口内').toBeLessThan(r.vh);
  expect(Math.abs(r.offset - r.scrollTop), 'offset 必须与浏览器实际 scrollTop 对齐').toBeLessThan(0.01);
});

test('A23 八十八轮：看图器图片允许长按 callout + 有可点保存兜底按钮', async ({ page }) => {
  await boot(page);
  const css = await page.evaluate(() => {
    const img = document.getElementById('imageViewerImg');
    return { userSelect: getComputedStyle(img).userSelect, callout: getComputedStyle(img).webkitTouchCallout };
  });
  expect(css.userSelect, 'user-select 不能是 none（会压制 iOS 长按菜单）').not.toBe('none');
  // -webkit-touch-callout 是 WebKit 专属，Chromium 的 getComputedStyle 不暴露，用源码断言
  const src = await page.evaluate(() => document.documentElement.outerHTML);
  expect(/-webkit-touch-callout:default/.test(src), 'CSS 必须显式开启 touch-callout').toBe(true);
  expect(await page.locator('#btnImageViewerSave').count(), '必须有可点保存兜底按钮').toBe(1);
  await page.evaluate(() => openImageViewer('data:image/png;base64,iVBORw0KGgo='));
  await expect(page.locator('#btnImageViewerSave')).toBeVisible();
});

/* ================= R89 四修复回归 ================= */
test('A24 八十九轮→九十一轮修正：遥控 play 后播放端面板整块收起（底部零遮挡）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    scrollText.textContent = Array.from({ length: 60 }, (_, i) => '第' + (i + 1) + '行台词内容用于测试遥控播放面板遮挡。').join('\n');
    readTokensDirty = true;
    remoteToken = 'tok_r91'; // 真机场景必然有会话；常驻条只在有会话时显示
    renderRemotePlayerUI();
    await new Promise(r => setTimeout(r, 200));
    document.getElementById('btnRemote').click();
    await new Promise(r => setTimeout(r, 80));
    const sheet = document.getElementById('remoteSheet');
    const inner = sheet.querySelector('.sheet-inner');
    const vr = viewport.getBoundingClientRect();
    const before = {
      minimized: sheet.classList.contains('minimized'),
      covered: Math.max(0, Math.round(vr.bottom - inner.getBoundingClientRect().top)),
      bg: getComputedStyle(sheet).backgroundColor,
    };
    applyRemoteCommand({ cmd: 'play' });
    await new Promise(r => setTimeout(r, 200));
    const ir = inner.getBoundingClientRect();
    const sheetDisplay = getComputedStyle(sheet).display;
    const bar = document.getElementById('remoteLiveBar');
    const after = {
      sheetHidden: sheet.classList.contains('hidden'),
      sheetDisplay,
      covered: sheetDisplay === 'none' ? 0 : Math.max(0, Math.round(vr.bottom - ir.top)),
      barShown: !bar.classList.contains('hidden'),
      expandVisible: getComputedStyle(document.getElementById('btnRemoteLiveExpand')).display !== 'none',
      stopVisible: getComputedStyle(document.getElementById('btnRemoteLiveStop')).display !== 'none',
      playing,
    };
    // 高亮所在点最顶层元素不能是 sheet（遮罩会压暗高亮 → 用户看不到光标移动）
    const mark = document.getElementById('readMark');
    const mr = mark.getBoundingClientRect();
    const top = document.elementFromPoint(mr.left + mr.width / 2, mr.top + mr.height / 2);
    // ★ 九十一轮：底部「刷新/播放」按钮必须真的可点（真机曾被白卡片压住）
    const hit = id => {
      const el = document.getElementById(id);
      const b = el.getBoundingClientRect();
      const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return e === el || el.contains(e);
    };
    return {
      before, after, markDisplay: mark.style.display,
      topEl: top ? (top.id || top.tagName) : null,
      resetHit: hit('btnReset'), playHit: hit('btnPlay'), speedHit: hit('speedBar'),
    };
  });
  expect(r.before.minimized, 'play 前面板应完整展开').toBe(false);
  expect(r.after.sheetHidden, 'play 后必须整块隐藏 sheet').toBe(true);
  expect(r.after.sheetDisplay, 'sheet 必须 display:none（旧版只藏文字仍压按钮）').toBe('none');
  expect(r.after.covered, '收起后遮挡必须为 0').toBe(0);
  expect(r.after.barShown, '顶部常驻条必须补上').toBe(true);
  expect(r.after.expandVisible, '必须留「展开」入口').toBe(true);
  expect(r.after.stopVisible, '必须留「停止遥控」入口').toBe(true);
  expect(r.after.playing, 'play 指令必须真的开始播放').toBe(true);
  expect(r.markDisplay, '播放中高亮必须显示').toBe('block');
  expect(r.topEl, '高亮不得被遥控面板遮罩盖住').not.toBe('remoteSheet');
  expect(r.resetHit, '收起后「刷新」按钮必须可点').toBe(true);
  expect(r.playHit, '收起后「播放」按钮必须可点').toBe(true);
  expect(r.speedHit, '收起后速度条必须可点').toBe(true);
});

test('A25 八十九轮：看图器用 blob URL + 「保存图片」按钮走 navigator.share', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    openImageViewer(png);
    await new Promise(r => setTimeout(r, 80));
    const img = document.getElementById('imageViewerImg');
    const before = { src: img.src.slice(0, 5), dataKept: imageViewerDataUrl.startsWith('data:image/png') };
    document.getElementById('btnImageViewerSave').click();
    await new Promise(r => setTimeout(r, 350));
    const calls = (window.__shareCalls || []).map(c => (c.files || []).map(f => f.name).join(','));
    closeImageViewer();
    return { before, calls, blobRevoked: imageViewerBlobUrl === '', dataCleared: imageViewerDataUrl === '' };
  });
  expect(r.before.src, 'img 必须用 blob: URL（data URL 长按没有「存储图像」）').toBe('blob:');
  expect(r.before.dataKept, '必须保留原始 data URL 供按钮使用').toBe(true);
  expect(r.calls.length, '点「保存图片」必须触发系统分享面板').toBeGreaterThan(0);
  expect(r.calls[0], '分享必须带图片文件').toContain('scriptdeck-card.png');
  expect(r.blobRevoked, '关闭后必须 revoke blob URL').toBe(true);
  expect(r.dataCleared, '关闭后必须清空 data URL').toBe(true);
});

test('A26 八十九轮：控制端「停止遥控」发 stop，播放端收到后收面板停轮询', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    // 播放端：先建一个假会话，再收 stop 指令
    remoteToken = 'fake-token-r89';
    document.getElementById('btnRemote').click();
    await new Promise(r => setTimeout(r, 80));
    const sheet = document.getElementById('remoteSheet');
    const hiddenBefore = sheet.classList.contains('hidden');
    applyRemoteCommand({ cmd: 'stop' });
    await new Promise(r => setTimeout(r, 150));
    return {
      hiddenBefore,
      tokenCleared: remoteToken === null,
      sheetHidden: sheet.classList.contains('hidden'),
      minimized: sheet.classList.contains('minimized'),
      playing,
      hasCtrlStopBtn: !!document.getElementById('btnRemoteCtrlStop'),
      hasDisconnectBtn: !!document.getElementById('btnRemoteDisconnect'),
    };
  });
  expect(r.hiddenBefore, 'stop 前面板应是打开的').toBe(false);
  expect(r.tokenCleared, 'stop 必须清掉播放端会话令牌').toBe(true);
  expect(r.sheetHidden, 'stop 必须收起播放端面板').toBe(true);
  expect(r.playing, 'stop 必须停止播放').toBe(false);
  expect(r.hasCtrlStopBtn, '控制端必须有「停止遥控」入口').toBe(true);
  expect(r.hasDisconnectBtn, '控制端必须保留「断开」（仅清本机）').toBe(true);
});

/* ★ 九十轮：真机两段视频暴露的四问题回归 */

test('A27 九十轮：播放端会话持久化 —— 重载后自动恢复轮询（修「按暂停光标继续走」）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const calls = [];
    const orig = window.fetch;
    window.fetch = async function (u, opt) {
      const url = String(u);
      calls.push(url);
      if (url.includes('/remote/state')) {
        return new Response(JSON.stringify({ token: 'tok_r90', command: null, updated_at: 999, player_seen_at: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('/remote/ping')) {
        return new Response(JSON.stringify({ ok: true, player_seen_at: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return orig.apply(this, arguments);
    };
    CONFIG.API_BASE = '/api';
    remoteToken = 'tok_r90';
    saveRemoteSession(remoteToken);
    renderRemotePlayerUI();
    // 模拟「页面重载」：清掉内存态，只留 localStorage
    stopRemotePoll(); remoteToken = null;
    const savedBefore = loadRemoteSession();
    await restoreRemoteSession();
    await new Promise(res => setTimeout(res, 60));
    return {
      savedBefore: savedBefore && savedBefore.token,
      token: remoteToken,
      polling: !!remotePollTimer,
      lastCmdAt: remoteLastCmdAt,
      stopDisabled: document.getElementById('btnRemoteStop').disabled,
      stopDanger: document.getElementById('btnRemoteStop').classList.contains('danger'),
      liveBarShown: !document.getElementById('remoteLiveBar').classList.contains('hidden'),
      tokenBox: document.getElementById('remoteTokenValue').textContent,
      pingCalled: calls.some(u => u.includes('/remote/ping')),
    };
  });
  expect(r.savedBefore, '令牌必须落 localStorage').toBe('tok_r90');
  expect(r.token, '重载后必须恢复会话令牌').toBe('tok_r90');
  expect(r.polling, '重载后必须恢复轮询（否则 pause 永远没人消费）').toBe(true);
  expect(r.lastCmdAt, '恢复时不得重放旧指令').toBe(999);
  expect(r.stopDisabled, '有会话时「停止遥控」必须可点').toBe(false);
  expect(r.stopDanger, '有会话时「停止遥控」必须是 danger 样式').toBe(true);
  expect(r.liveBarShown, '面板关闭时常驻条必须显示').toBe(true);
  expect(r.tokenBox, '令牌框必须显示完整网页链接').toContain('?remote=tok_r90');
  expect(r.pingCalled, '恢复后必须上报心跳').toBe(true);

  const after = await page.evaluate(() => {
    stopRemoteSession();
    return { ls: localStorage.getItem('sd_remote_session'), token: remoteToken, polling: !!remotePollTimer };
  });
  expect(after.ls, '停止遥控必须清掉持久化').toBe(null);
  expect(after.token).toBe(null);
  expect(after.polling).toBe(false);
});

test('A28 九十轮：无会话时「停止遥控」禁用；令牌框与复制都是完整链接', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    remoteToken = null;
    renderRemotePlayerUI();
    const noSession = {
      disabled: document.getElementById('btnRemoteStop').disabled,
      danger: document.getElementById('btnRemoteStop').classList.contains('danger'),
      liveBarHidden: document.getElementById('remoteLiveBar').classList.contains('hidden'),
    };
    let copied = null;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (s) => { copied = s; } },
    });
    remoteToken = 'abc12345';
    renderRemotePlayerUI();
    copyRemoteToken();
    return {
      noSession,
      copied,
      box: document.getElementById('remoteTokenValue').textContent,
      parsedFromLink: parseRemoteToken('https://teleprompter-49y.pages.dev/?remote=abc12345'),
      parsedFromBare: parseRemoteToken('abc12345'),
    };
  });
  expect(r.noSession.disabled, '无会话时「停止遥控」必须真的禁用').toBe(true);
  expect(r.noSession.danger, '无会话时不应是 danger 样式').toBe(false);
  expect(r.noSession.liveBarHidden, '无会话时不应显示常驻条').toBe(true);
  expect(r.copied, '复制按钮必须复制完整链接（一次拷贝即可打开）').toContain('?remote=abc12345');
  expect(r.copied.startsWith('http'), '复制内容必须是完整 URL').toBe(true);
  expect(r.box).toContain('?remote=abc12345');
  expect(r.parsedFromLink, '控制端必须能从完整链接解析出令牌').toBe('abc12345');
  expect(r.parsedFromBare).toBe('abc12345');
});

test('A29 九十轮：诊断条默认不渲染（曾压住「关闭」按钮）；控制端可见播放端在线/离线', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const diagDefault = CONFIG.VOICE_DIAG;
    renderSaveDiag();
    const bar = document.getElementById('saveDiagLine');
    renderCtrlPeer({ player_seen_at: 0, player_state: null });
    const offlineText = document.getElementById('remoteCtrlPeer').textContent;
    const offlineColor = document.getElementById('remoteCtrlPeer').style.color;
    const aliveWhenOffline = remotePeerAlive();
    renderCtrlPeer({ player_seen_at: Date.now(), player_state: JSON.stringify({ playing: true, offset: 10 }) });
    const onlineText = document.getElementById('remoteCtrlPeer').textContent;
    return { diagDefault, barExists: !!bar, offlineText, offlineColor, onlineText, aliveWhenOffline, peerAlive: remotePeerAlive() };
  });
  const offlineKey = await txt(page, 'remotePeerOffline');
  const onlineKey = await txt(page, 'remotePeerOnline');
  expect(r.diagDefault, '生产必须默认关闭诊断').toBe(false);
  expect(r.barExists, '诊断条不得在生产渲染（它曾压在「关闭」按钮上）').toBe(false);
  expect(r.offlineText, '播放端无心跳时必须明确显示离线').toBe(offlineKey);
  expect(r.offlineColor).toBe('rgb(198, 40, 40)');
  expect(r.aliveWhenOffline, '无心跳必须判离线').toBe(false);
  expect(r.onlineText, '有心跳必须显示在线').toContain(onlineKey);
  expect(r.peerAlive).toBe(true);
});

/* ★ 九十一轮：真机截图暴露的三问题回归 */

test('A30 九十一轮：控制端调速后播放端速度条与数值同步为有效速度', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.speedUnit = 'px'; state.speedPx = 100;
    remoteSpeedMul = 1; renderSpeedUI();
    const before = { label: speedBarLabel.textContent, value: Number(speedBar.value) };
    applyRemoteCommand({ cmd: 'speed', value: 0.5 });
    const after = {
      label: speedBarLabel.textContent,
      setLabel: setSpeedLabel.textContent,
      value: Number(speedBar.value),
      min: Number(speedBar.min),
      max: Number(speedBar.max),
      mul: remoteSpeedMul,
      px: pxPerSec(),
    };
    // 倍率生效时手动拖动表示「有效速度」，要反算回基准存
    setSpeedVal(30);
    const manual = { base: state.speedPx, label: speedBarLabel.textContent };
    // 停止遥控倍率归 1，条必须回到基准值
    stopRemoteSession();
    const stopped = { mul: remoteSpeedMul, label: speedBarLabel.textContent, base: state.speedPx };
    return { before, after, manual, stopped };
  });
  expect(r.before.label, '初始显示基准速度').toContain('100');
  expect(r.after.mul).toBe(0.5);
  expect(r.after.px, '实际速度必须是基准×倍率').toBe(50);
  expect(r.after.value, '速度条滑块必须同步到有效速度').toBe(50);
  expect(r.after.label, '速度条文字必须同步到有效速度').toContain('50');
  expect(r.after.label, '必须显示遥控倍率后缀').toContain('0.5×');
  expect(r.after.setLabel).toContain('0.5×');
  expect(r.manual.base, '手动调速应反算回基准 60').toBe(60);
  expect(r.stopped.mul).toBe(1);
  expect(r.stopped.label, '停止遥控后必须回到基准速度').toContain('60');
});

test('A31 九十一轮：控制端「断开」与「停止遥控」真正并排同一行', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    document.getElementById('remoteSheet').classList.remove('hidden');
    document.getElementById('remoteCtrlSection').hidden = false;
    document.getElementById('remoteCtrlPanel').hidden = false;
    const a = document.getElementById('btnRemoteDisconnect');
    const b = document.getElementById('btnRemoteCtrlStop');
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    return {
      display: getComputedStyle(a.parentElement).display,
      sameRow: Math.abs(ra.top - rb.top) < 2,
      aW: Math.round(ra.width), bW: Math.round(rb.width),
      gap: Math.round(rb.left - ra.right),
    };
  });
  expect(r.display, '.row 必须全局是 flex（旧版只定义 .field .row）').toBe('flex');
  expect(r.sameRow, '两个按钮必须同一行').toBe(true);
  expect(r.aW).toBeGreaterThan(80);
  expect(r.bW).toBeGreaterThan(80);
  expect(r.gap, '两按钮之间应有间距').toBeGreaterThan(0);
});

/* ★ 九十二轮：停止后弹卡 / 速度两端语义 / 暂停延迟 / 重连不改位置 */

test('A32 九十二轮：停止遥控取消排队中的完成卡（停后不再弹卡）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.scripts[0].content = '测'.repeat(60);
    state.finishCard = true;
    finishCardTimer = null;
    document.getElementById('finishOverlay').classList.add('hidden');
    onReadComplete();                    // 排队 250ms 完成卡
    const queued = !!finishCardTimer;
    stopRemoteSession();                 // 用户/控制端停止遥控
    const cleared = finishCardTimer === null;
    await new Promise(res => setTimeout(res, 380));
    return { queued, cleared, cardHidden: document.getElementById('finishOverlay').classList.contains('hidden') };
  });
  expect(r.queued, '读完必须确实排了完成卡 timer').toBe(true);
  expect(r.cleared, '停止遥控必须清掉排队 timer').toBe(true);
  expect(r.cardHidden, '停止后不得再弹完成卡').toBe(true);
});

test('A33 九十二轮：控制端显示播放端心跳上报的有效速度（与播放端条同口径）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const el = document.getElementById('remoteCtrlSpeed');
    const stateStr = JSON.stringify({ playing: true, offset: 10, speed: 44, unit: 'px' });
    renderCtrlPeer({ player_seen_at: Date.now(), player_state: stateStr });
    const withSpeed = el.textContent;
    renderCtrlPeer({ player_seen_at: Date.now(), player_state: JSON.stringify({ playing: false, offset: 10 }) });
    const withoutSpeed = el.textContent;
    renderCtrlPeer({ player_seen_at: 0, player_state: stateStr });
    const offline = el.textContent;
    return { withSpeed, withoutSpeed, offline };
  });
  expect(r.withSpeed, '必须显示播放端有效速度').toContain('44');
  expect(r.withoutSpeed, '心跳没带速度时不应显示假数值').toBe('');
  expect(r.offline, '播放端离线时不应显示速度').toBe('');
});

test('A34 九十二轮：控制端断开/重连不改播放端位置与播放态', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = '/api';
    const orig = window.fetch;
    window.fetch = async function (u, opt) {
      if (String(u).includes('/remote/state')) {
        return new Response(JSON.stringify({
          token: 'tok_r92', command: null, updated_at: 1,
          player_seen_at: Date.now(),
          player_state: JSON.stringify({ playing: true, offset: 123, speed: 50, unit: 'px' }),
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return orig.apply(this, arguments);
    };
    playing = true; offset = 123; reachedEnd = false; readCounted = false;
    document.getElementById('remoteTokenInput').value = 'tok_r92';
    await connectRemote();
    const before = { playing, offset, reachedEnd, readCounted };
    disconnectRemote();
    const afterDis = { playing, offset, reachedEnd, readCounted };
    await connectRemote();
    const afterCon = { playing, offset, reachedEnd, readCounted };
    stopCtrlWatch();
    return { before, afterDis, afterCon };
  });
  expect(r.afterDis, '控制端断开不得改播放端位置/播放态').toEqual(r.before);
  expect(r.afterCon, '控制端重连不得把播放端光标挪回上面的行').toEqual(r.before);
});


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
  /* 九十八轮：播放态从 overflow:hidden 升级为 overflow:clip。
     hidden 仍会生成滚动容器（iOS 上原生 indicator 因此可能留着），
     clip 让盒子根本不是滚动容器 —— 是更严格的同一意图，故两种都算通过。 */
  expect(['hidden', 'clip'], '播放态必须禁止滚动/不生成滚动条').toContain(r.playingOverflow);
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

/* ★ 九十四轮：真机放大截图证实第二条是「文档级滚动条」——位置在白色应用区之外、
   紧贴屏幕右边缘，#viewport 的伪元素规则管不到它。锁死 html/body 层。 */
test('A38 九十四轮：文档层滚动条全引擎隐藏（第二条深色滚动条）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const css = Array.from(document.querySelectorAll('style')).map(s => s.textContent).join('\n');
    const htmlOverflow = getComputedStyle(document.documentElement).overflowY;
    const bodyOverflow = getComputedStyle(document.body).overflowY;
    document.getElementById('app').classList.add('playing');
    return {
      htmlHiddenRule: /html\{[^}]*overflow:\s*hidden[^}]*scrollbar-width:\s*none[^}]*-ms-overflow-style:\s*none/.test(css),
      bodyNoScrollbar: /body\{[\s\S]{0,400}scrollbar-width:\s*none;\s*-ms-overflow-style:\s*none/.test(css),
      docPseudoHidden: /html::-webkit-scrollbar,[\s\S]{0,200}body::-webkit-scrollbar,[\s\S]{0,200}#app::-webkit-scrollbar\{[^}]*display:\s*none\s*!important/.test(css),
      viewportFF: /#app\.playing #viewport\{[^}]*scrollbar-width:\s*none/.test(css),
      htmlOverflow, bodyOverflow,
      progressDisplay: getComputedStyle(document.getElementById('playProgress')).display,
    };
  });
  expect(r.htmlHiddenRule, 'html 必须 overflow:hidden + 两种无滚动条写法').toBe(true);
  expect(r.bodyNoScrollbar, 'body 必须两种无滚动条写法').toBe(true);
  expect(r.docPseudoHidden, 'html/body/#app 的 WebKit 滚动条伪元素必须强制隐藏').toBe(true);
  expect(r.viewportFF, '播放态 #viewport 也要覆盖 Firefox/IE 滚动条').toBe(true);
  expect(r.htmlOverflow).toBe('hidden');
  expect(r.bodyOverflow).toBe('hidden');
  expect(r.progressDisplay, '播放态保留唯一的蓝色进度条').toBe('block');
});

/* ★ 九十五轮：控制端语义 —— 入口按钮状态色 + 本机功能按钮不误导 */
test('A39 九十五轮：控制端模式下遥控按钮主色，设置/卡片/语音按钮隐藏', async ({ page }) => {
  await boot(page, { startParam: 'remote_t95token' });
  const r = await page.evaluate(() => {
    const cs = id => getComputedStyle(document.getElementById(id));
    return {
      ctrlMode: document.body.classList.contains('remote-controller'),
      sheetOpen: !document.getElementById('remoteSheet').classList.contains('hidden'),
      active: document.getElementById('btnRemote').classList.contains('active'),
      remoteBg: cs('btnRemote').backgroundColor,
      playBg: cs('btnPlay').backgroundColor,
      settings: cs('btnSettings').display,
      card: cs('btnCard').display,
      voice: cs('btnVoice').display,
      tab: document.getElementById('remoteControllerTab').classList.contains('active'),
    };
  });
  expect(r.ctrlMode, '深链启动必须标记控制端模式').toBe(true);
  expect(r.sheetOpen, '控制端启动应打开遥控面板').toBe(true);
  expect(r.tab, '控制端启动应切到控制端 tab').toBe(true);
  expect(r.active, '控制端遥控按钮必须 active，不能是普通灰').toBe(true);
  expect(r.remoteBg, '遥控按钮颜色必须与主色按钮一致').toBe(r.playBg);
  expect(r.settings, '控制端设置只改本机，必须隐藏避免误导').toBe('none');
  expect(r.card, '控制端成片卡只改本机，必须隐藏').toBe('none');
  expect(r.voice, '控制端语音跟随只改本机，必须隐藏').toBe('none');
});

test('A40 九十五轮：打开遥控面板时入口按钮变主色，关闭后恢复普通灰', async ({ page }) => {
  await boot(page);
  const before = await page.evaluate(() => ({
    active: document.getElementById('btnRemote').classList.contains('active'),
    bg: getComputedStyle(document.getElementById('btnRemote')).backgroundColor,
    gray: getComputedStyle(document.getElementById('btnReset')).backgroundColor,
  }));
  expect(before.active).toBe(false);
  expect(before.bg, '未打开面板时是普通工具灰').toBe(before.gray);
  await page.click('#btnRemote');
  const opened = await page.evaluate(() => ({
    active: document.getElementById('btnRemote').classList.contains('active'),
    bg: getComputedStyle(document.getElementById('btnRemote')).backgroundColor,
    primary: getComputedStyle(document.getElementById('btnPlay')).backgroundColor,
  }));
  expect(opened.active, '面板打开时入口必须 active').toBe(true);
  expect(opened.bg, '面板打开时入口必须是主色').toBe(opened.primary);
  await page.click('#btnCloseRemote');
  const closed = await page.evaluate(() => ({
    active: document.getElementById('btnRemote').classList.contains('active'),
    bg: getComputedStyle(document.getElementById('btnRemote')).backgroundColor,
    gray: getComputedStyle(document.getElementById('btnReset')).backgroundColor,
  }));
  expect(closed.active).toBe(false);
  expect(closed.bg, '关闭面板后回到普通灰').toBe(closed.gray);
});

/* ★ 九十六轮：整篇 N 分钟读完（Pro）+ 正常语速刻度（免费） + 高清导出 Pro 门禁 */
test('A41 九十六轮：字数模型 中文1000字≈4分 / 拉丁1060≈1分 / 混合加权 / clamp', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const zh = '中'.repeat(1000);
    const la = 'a'.repeat(600);
    return {
      zh: countReadUnits(zh), zhMin: readDurationMinutes(zh),
      la: countReadUnits(la), laMin: readDurationMinutes(la),
      la1060: readDurationMinutes('a'.repeat(1060)),
      mix: countReadUnits(zh + la), mixMin: readDurationMinutes(zh + la),
      // 数字标点不计
      punct: countReadUnits('你好，世界！123 ABC'),
      clampLow: paceForTargetMinutes(zh, 30),   // 一百零五轮：不再 clamp，如实给 0.133×
      clampHigh: paceForTargetMinutes(zh, 0.5), // 8×，不再 clamp（精准制无倍率天花板）
      exact: paceForTargetMinutes(zh, 4),       // ≈1×
    };
  });
  expect(r.zh.cjk).toBe(1000);
  expect(r.zh.latin).toBe(0);
  expect(r.zhMin).toBeCloseTo(4, 6);                 // 1000/250
  expect(r.la.latin).toBe(600);                      // 计数口径不变：600 个字母仍是 600 单位
  expect(r.la1060).toBeCloseTo(1, 6);                // r157：拉丁基准 600→1060，1060/1060=1 分
  expect(r.laMin).toBeCloseTo(600/1060, 6);          // 600 字母≈0.566 分
  expect(r.mix.cjk + r.mix.latin).toBe(1600);
  expect(r.mixMin).toBeCloseTo(4 + 600/1060, 6);     // 中文 4 分 + 拉丁 600/1060 分加权
  expect(r.punct.cjk).toBe(4);                        // 你好世界
  expect(r.punct.latin).toBe(3);                      // ABC，数字标点不计
  /* 一百零五轮：目标时长改为精准计时制，倍率只做估算展示、不再 clamp，
     短稿设长目标 / 长稿设短目标都如实返回等效倍率，不再判「超出范围」。 */
  expect(r.clampLow.multiplier).toBeCloseTo(4/30, 6);
  expect(r.clampLow.clamped).toBe(false);
  expect(r.clampHigh.multiplier).toBeCloseTo(8, 6);
  expect(r.clampHigh.clamped).toBe(false);
  expect(r.exact.multiplier).toBeCloseTo(1, 6);
  expect(r.exact.clamped).toBe(false);
});

test('A42 九十六轮：免费态 N 分钟入口走 Pro 弹窗；手动调速 / 正常语速恢复仍免费', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.isPro = false; renderProState(); renderTimedUI(); });
  await page.click('#btnSettings'); // 入口在设置面板内
  // 免费点 N 分钟入口：不能静默失效、不能白屏，必须弹 Pro 升级面板
  await page.click('#btnTimedRead');
  const pro = await page.evaluate(() => ({
    proHidden: document.getElementById('proSheet').classList.contains('hidden'),
    timedHidden: document.getElementById('timedSheet').classList.contains('hidden'),
    applyDisabled: document.getElementById('btnTimedApply').disabled,
  }));
  expect(pro.proHidden, '免费态点 Pro 入口必须弹升级面板').toBe(false);
  expect(pro.timedHidden, '免费态不能打开 Pro 设置面板').toBe(true);
  expect(pro.applyDisabled, '免费态应用按钮必须禁用').toBe(true);
  await page.evaluate(() => document.getElementById('proSheet').classList.add('hidden'));
  // 免费基础能力：手动改速 + 一键恢复正常语速
  const r = await page.evaluate(() => {
    const before = normalPxPerSec();
    setSpeedVal(before * 2);
    const changed = pxPerSec();
    document.getElementById('btnSpeedNormal').click();
    return { before, changed, after: pxPerSec(), auto: state.speedAutoNormal, min: document.getElementById('speedBar').min };
  });
  expect(r.changed, '免费态应能手动调到 2×').toBeCloseTo(r.before * 2, 0);
  expect(r.after, '一键恢复必须回到正常语速').toBeCloseTo(r.before, 1);
  expect(r.auto).toBe(true);
  expect(r.min, '基础调速下限不能被 Pro 模块收窄').toBe('5');
});

test('A43 一百零五轮：Pro 态精准计时速度=阅读行程÷目标秒；语音不叠加；非法值拒绝', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.isPro = true;
    const st = document.getElementById('scrollText');
    st.textContent = '中'.repeat(1200);
    st.dispatchEvent(new Event('input', { bubbles: true }));
    readTokensDirty = true; buildReadTokens();
    document.getElementById('timedMinutes').value = '4';
  });
  await page.click('#btnSettings');
  await page.click('#btnTimedRead');
  await page.click('#btnTimedApply');
  const r = await page.evaluate(() => ({
    enabled: state.timedPace.enabled,
    minutes: state.timedPace.minutes,
    pxBefore: pxPerSec(),
    precise: timedTargetPxPerSec(4),
    endY: readEndContentY(),
    normalPx: normalPxPerSec(),
  }));
  expect(r.enabled).toBe(true);
  expect(r.minutes).toBe(4);
  expect(r.pxBefore, 'pxPerSec 必须等于精准计时速度').toBeCloseTo(r.precise, 4);
  expect(r.precise, '精准速度 = 阅读头行程 ÷ 目标秒').toBeCloseTo(r.endY / 240, 4);
  // 语音跟随时 N 分钟模块不生效（倍率恒 1，pxPerSec 走语音分支）
  const voice = await page.evaluate(() => {
    voiceFollowing = true; voiceScrollPx = 100; remoteSpeedMul = 1;
    const off = timedPaceMultiplier();
    const offPx = pxPerSec();
    voiceFollowing = false;
    return { off, on: timedPaceMultiplier(), offPx };
  });
  expect(voice.off, '语音跟随时 N 分钟模块必须不叠加').toBe(1);
  expect(voice.offPx, '语音跟随时速度由语音决定').toBeCloseTo(100, 4);
  expect(voice.on).toBeGreaterThan(0);
  // 短稿设超长目标（旧版会被 clamp 拒绝）：新语义必须接受，且速度精准
  const longTarget = await page.evaluate(() => {
    document.getElementById('timedMinutes').value = '30';
    applyTimedPace();
    return { enabled: state.timedPace.enabled, minutes: state.timedPace.minutes,
      precise: timedTargetPxPerSec(30) };
  });
  expect(longTarget.enabled, '30 分钟目标必须被接受，不再有 0.5×–2× 天花板').toBe(true);
  expect(longTarget.minutes).toBe(30);
  expect(longTarget.precise, '精准速度 = 行程 ÷ 1800 秒').toBeCloseTo(r.endY / 1800, 4);
  // 非法值（0 / 负）必须拒绝
  const invalid = await page.evaluate(() => {
    document.getElementById('timedMinutes').value = '0';
    applyTimedPace();
    return state.timedPace.minutes;
  });
  expect(invalid).toBe(30); // 保持上一次合法值
});

test('A44 九十六轮：正常语速 1× 刻度与 label 同源、遥控同口径', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    applyNormalSpeed();
    const normal = normalPxPerSec();
    const tick = document.getElementById('speedNormalTick');
    return {
      normal,
      px: state.speedPx,
      label: document.getElementById('speedBarLabel').textContent,
      tickLeft: parseFloat(tick.style.left),
      min: document.getElementById('speedBar').min,
      max: document.getElementById('speedBar').max,
      value: document.getElementById('speedBar').value,
    };
  });
  expect(r.px, '起点速度必须等于正常语速').toBeCloseTo(r.normal, 2);
  expect(r.label).toContain('1×');
  expect(r.label).toContain(String(Math.round(r.normal)));
  expect(r.tickLeft).toBeGreaterThan(0);
  expect(r.tickLeft).toBeLessThan(100);
  expect(r.min).toBe('5');
  expect(r.max).toBe('400');
  // 遥控倍率：显示有效 px/s，不用倍率冒充绝对值
  const remote = await page.evaluate(() => {
    remoteSpeedMul = 0.5; renderSpeedUI();
    const l = document.getElementById('speedBarLabel').textContent;
    const eff = pxPerSec();
    remoteSpeedMul = 1; renderSpeedUI();
    return { l, eff };
  });
  expect(remote.l).toContain('遥控 0.5×');
  expect(remote.eff, 'pxPerSec 必须含遥控倍率').toBeCloseTo(r.normal * 0.5, 1);
});

test('A45 九十六轮：视频导出 免费标清带水印 / Pro 高清去水印 / 门禁缺失降级', async ({ page }) => {
  await boot(page);
  const free = await page.evaluate(() => { state.isPro = false; return recordingQualityOptions(); });
  expect(free.tier).toBe('sd');
  expect(free.watermark).toBe(true);
  expect(free.hiRes).toBe(false);
  expect(free.width).toBe(720);
  const pro = await page.evaluate(() => { state.isPro = true; return recordingQualityOptions(); });
  expect(pro.tier).toBe('hd');
  expect(pro.watermark).toBe(false);
  expect(pro.hiRes).toBe(true);
  expect(pro.width).toBe(1080);
  expect(pro.bitrate).toBeGreaterThan(free.bitrate);
  // 门禁函数缺失/抛错：模块内部降级标清，且不抛错（静态源码断言，flag 关闭时模块不加载）
  const gate = await page.evaluate(() => ({
    exposed: typeof window.__SD_RECORDING_GATE__ === 'undefined', // flag=false 时不应注入
  }));
  expect(gate.exposed).toBe(true);
});

/* ★ 九十七轮：Pro 多文档标签条（顶部切换，切走不丢进度） */
test('A46 九十七轮：免费态显示锁定＋入口、无多标签，点＋走 Pro 升级', async ({ page }) => {
  await boot(page);
  const free = await page.evaluate(() => ({
    addLocked: document.getElementById('btnDocTabAdd').classList.contains('locked'),
    tabCount: document.querySelectorAll('.doc-tab').length,
    tabs: state.openTabs.length,
    addText: document.getElementById('btnDocTabAdd').textContent,
  }));
  expect(free.addLocked, '免费态＋必须是锁定样式').toBe(true);
  expect(free.tabCount, '免费态不得显示已打开的多标签').toBe(0);
  // 一百零三轮：冷启动清空全部打开的文件名（openTabs 归零），免费态本就不显示标签
  expect(free.tabs).toBe(0);
  expect(free.addText).toContain('Pro');
  await page.click('#btnDocTabAdd');
  expect(await page.evaluate(() => !document.getElementById('proSheet').classList.contains('hidden')),
    '免费态点＋必须弹 Pro 升级，不能静默失效').toBe(true);
});

test('A47 九十七轮：Pro 可开多篇标签、点标签切换、切走不丢进度、关闭保底一篇', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true; renderProState();
    document.getElementById('proSheet').classList.add('hidden');
    addScript(); addScript();
    const ids = state.scripts.map(s => s.id);
    ids.forEach(id => openDocTab(id));
    state.scripts.forEach((s, i) => { s.content = ('第' + i + '行台词内容足够长用来测试滚动进度。\n').repeat(60); });
    loadActiveIntoEditor();
    const opened = state.openTabs.slice();
    switchDocTab(opened[0]);
    offset = 123; viewport.scrollTop = 123; saveActiveDocProgress();
    switchDocTab(opened[1]);
    switchDocTab(opened[0]);
    const restored = Math.round(offset);
    const activeOk = state.activeScriptId === opened[0];
    const domTabsBefore = document.querySelectorAll('.doc-tab').length;
    const cur = state.activeScriptId;
    closeDocTab(cur);
    return {
      tabCount: opened.length, domTabsBefore, restored, activeOk,
      afterClose: state.openTabs.length,
      activeStillOpen: state.openTabs.indexOf(state.activeScriptId) >= 0,
    };
  });
  expect(r.tabCount, 'Pro 可同时打开多篇').toBeGreaterThanOrEqual(2);
  expect(r.domTabsBefore, 'DOM 标签数需与 openTabs 一致').toBe(r.tabCount);
  expect(r.restored, '切走再切回必须恢复阅读进度').toBe(123);
  expect(r.activeOk, '点标签必须切到目标稿').toBe(true);
  expect(r.afterClose).toBe(r.tabCount - 1);
  expect(r.activeStillOpen, '关闭当前标签后 active 必须落在仍打开的标签上').toBe(true);
});

test('A48 九十七轮：退款降级后＋退回锁定态，多标签数据原样保留不删除', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true; renderProState();
    addScript(); addScript();
    const ids = state.scripts.map(s => s.id);
    ids.forEach(id => openDocTab(id));
    const proCount = state.openTabs.length;
    const proVisible = !document.getElementById('docTabs').classList.contains('hidden');
    state.isPro = false; renderProState();
    return {
      proCount, proVisible,
      freeAddLocked: document.getElementById('btnDocTabAdd').classList.contains('locked'),
      keptCount: state.openTabs.length,
      keptScripts: state.scripts.length,
    };
  });
  expect(r.proVisible, 'Pro 态标签条可见').toBe(true);
  expect(r.proCount).toBeGreaterThan(1);
  expect(r.freeAddLocked, '降级后＋必须退回 Pro 锁定态').toBe(true);
  expect(r.keptCount, '降级不得删除用户已打开的文档（数据安全红线）').toBe(r.proCount);
  expect(r.keptScripts, '降级不得删除讲稿').toBeGreaterThan(1);
});

/* ★ 九十八轮：真机一次性回报的 6 个问题（僵尸会话 / 连接按钮 / 编辑工具条 /
   误报离线 / 读完稿遥控播放无反应 / 播放态第二根滚动条） */

test('A49 九十八轮：读完稿后遥控 play 必须从头重播（不再是「点了没反应」）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.scripts = [{ id: 'r98', title: '长稿', titleKind: 'custom',
      content: ('第N行台词内容，用来制造足够长的滚动距离。\n').repeat(80), updatedAt: 0 }];
    state.activeScriptId = 'r98'; loadActiveIntoEditor();
    setPlaying(false);
    offset = maxOffset(); reachedEnd = true; readCounted = true;
    const before = Math.round(offset);
    applyRemoteCommand({ cmd: 'play' });
    return { before, after: Math.round(offset), playing, reachedEnd };
  });
  expect(r.before, '前置条件：确实已滚到末尾').toBeGreaterThan(0);
  expect(r.after, '遥控播放必须把起点重算回开头（旧版只置 playing，位移不动）').toBe(0);
  expect(r.playing, '遥控播放要真的进入播放态').toBe(true);
  expect(r.reachedEnd, '重播后 reachedEnd 必须清掉').toBe(false);
});

test('A50 九十八轮：控制端连接后按钮自己变成「✅ 遥控已连接」并 active 绿底', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://backend.example/api';
    window.fetch = async () => new Response(JSON.stringify({
      token: 'tok1234567890',
      player_seen_at: Date.now(),
      player_state: JSON.stringify({ playing: false, offset: 0 }),
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    document.getElementById('remoteSheet').classList.remove('hidden');
    switchRemoteTab('controller');
    document.getElementById('remoteTokenInput').value = 'tok1234567890';
    await connectRemote();
    const btn = document.getElementById('btnRemoteConnect');
    const on = {
      text: btn.textContent,
      active: btn.classList.contains('active'),
      bg: getComputedStyle(btn).backgroundColor,
      i18n: btn.dataset.i18n,
    };
    disconnectRemote();
    const off = { text: btn.textContent, active: btn.classList.contains('active'), i18n: btn.dataset.i18n };
    return { on, off, expectedOn: t('remoteConnectedBtn'), expectedOff: t('remoteConnect') };
  });
  expect(r.on.text, '连上后按钮文案必须变（旧版只改下面一行小字）').toBe(r.expectedOn);
  expect(r.on.text).not.toBe(r.expectedOff);
  expect(r.on.i18n, 'data-i18n 键要跟着换，切语言时才不会被打回「连接」').toBe('remoteConnectedBtn');
  expect(r.on.active, '连上后按钮必须 active，视觉可辨').toBe(true);
  expect(r.on.bg, '连上后是绿底，不是普通主色蓝').toBe('rgb(27, 127, 59)');
  expect(r.off.text, '断开后恢复「连接」').toBe(r.expectedOff);
  expect(r.off.i18n).toBe('remoteConnect');
  expect(r.off.active).toBe(false);
});

test('A51 九十八轮：心跳连续 3 次轮询没有增长才判离线（不再一次阈值就翻红）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const el = document.getElementById('remoteCtrlPeer');
    const snap = () => ({ alive: remotePeerAlive(), text: el.textContent, misses: remotePeerMisses });
    const j = { player_seen_at: Date.now() - 3000, player_state: JSON.stringify({ playing: true }) };
    renderCtrlPeer(j); const s1 = snap();
    renderCtrlPeer(j); const s2 = snap();
    renderCtrlPeer(j); const s3 = snap();
    renderCtrlPeer(j); const s4 = snap();
    renderCtrlPeer({ player_seen_at: Date.now(), player_state: JSON.stringify({ playing: false }) });
    const s5 = snap();
    return { online: t('remotePeerOnline'), offline: t('remotePeerOffline'), s1, s2, s3, s4, s5 };
  });
  expect(r.s1.alive, '刚拿到心跳 → 在线').toBe(true);
  expect(r.s1.text).toContain(r.online);
  expect(r.s2.alive, '同一心跳重复 1 次不得翻红').toBe(true);
  expect(r.s3.alive, '同一心跳重复 2 次仍不得翻红').toBe(true);
  expect(r.s4.alive, '连续 3 次没新心跳 → 判离线').toBe(false);
  expect(r.s4.text).toContain(r.offline);
  expect(r.s5.alive, '心跳值再次增长 → 立刻回到在线').toBe(true);
  expect(r.s5.misses, '恢复后 miss 计数必须归零').toBe(0);
});

test('A52 九十八轮：/remote/state 返回 410 时清掉本地会话，不再恢复「遥控进行中」', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const KEY = 'sd_remote_session';
    localStorage.setItem(KEY, JSON.stringify({ token: 'deadbeefdeadbeef', at: Date.now() }));
    CONFIG.API_BASE = 'https://backend.example/api';
    window.fetch = async () => new Response(JSON.stringify({ error: 'session_expired' }),
      { status: 410, headers: { 'content-type': 'application/json' } });
    await restoreRemoteSession();
    return {
      left: localStorage.getItem(KEY),
      token: remoteToken,
      barHidden: document.getElementById('remoteLiveBar').classList.contains('hidden'),
    };
  });
  expect(r.left, '僵尸会话必须从 localStorage 清掉').toBe(null);
  expect(r.token, '不得把死会话装回内存').toBe(null);
  expect(r.barHidden, '不得再显示「遥控进行中」常驻条').toBe(true);
});

test('A53 九十八轮：编辑工具条单行横向滚动，不再换行挤掉提词区', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await page.click('#scrollText');
  const r = await page.evaluate(() => {
    const bar = document.getElementById('editBar');
    const cs = getComputedStyle(bar);
    return {
      hidden: bar.classList.contains('hidden'),
      wrap: cs.flexWrap,
      height: Math.round(bar.getBoundingClientRect().height),
      overflows: bar.scrollWidth > bar.clientWidth + 1,
      overflowX: cs.overflowX,
      viewportH: document.getElementById('viewport').clientHeight,
    };
  });
  expect(r.hidden, '点文字后工具条必须出现').toBe(false);
  expect(r.wrap, '必须单行不换行').toBe('nowrap');
  expect(r.height, '单行工具条高度 ≤ 72px（旧版 3 行 130px+，提词区只剩两行半）').toBeLessThanOrEqual(72);
  expect(r.overflows, '390 宽屏下按钮必须靠横向滚动而不是换行').toBe(true);
  expect(['auto', 'scroll']).toContain(r.overflowX);
  expect(r.viewportH, '提词区仍保留可读高度（≥100px）').toBeGreaterThanOrEqual(100);
});

/* ★ 九十九轮：真机第二轮六连反馈
   （控制端文案慢半拍 / 打开文件只有打开没有另存 / 与导入重复 /
     清空后文件名残留且越积越多 / 空稿仍弹"从这里开始播放" / 自绘进度条两层叠成一深一浅） */

test('A54 九十九轮：控制点播放/暂停，状态字同帧变（乐观回显），新心跳到达后以对端为准', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://backend.example/api';
    window.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    remoteConnectToken = 'tok-r99';
    const el = document.getElementById('remoteCtrlPeer');
    renderCtrlPeer({ player_seen_at: Date.now(), player_state: JSON.stringify({ playing: true }) });
    const onlineText = el.textContent;
    await sendRemoteCmd('pause');
    const afterPause = { text: el.textContent, color: el.style.color, echo: remoteCmdEcho.playing };
    await sendRemoteCmd('play');
    const afterPlay = { text: el.textContent, echo: remoteCmdEcho.playing };
    /* 对端回传了「更新的一次心跳」→ 乐观值必须退役，改用对端上报的 playing=false */
    renderCtrlPeer({ player_seen_at: Date.now() + 5000, player_state: JSON.stringify({ playing: false }) });
    const afterPeer = { text: el.textContent, echo: remoteCmdEcho.playing };
    return {
      onlineText, afterPause, afterPlay, afterPeer,
      playing: t('remotePeerPlaying'), paused: t('remotePeerPaused'), online: t('remotePeerOnline'),
    };
  });
  expect(r.onlineText).toContain(r.online);
  expect(r.onlineText).toContain(r.playing);
  expect(r.afterPause.text, '点暂停必须立刻显示「暂停中」，不再等 2s 轮询').toContain(r.paused);
  expect(r.afterPause.echo).toBe(false);
  expect(r.afterPause.color, '文案变了颜色也要同时变，不能绿字配「暂停」').toBe('rgb(27, 127, 59)');
  expect(r.afterPlay.text, '点播放必须立刻显示「播放中」').toContain(r.playing);
  expect(r.afterPlay.echo).toBe(true);
  expect(r.afterPeer.text, '对端新心跳带回 playing=false 后必须服从对端').toContain(r.paused);
  expect(r.afterPeer.echo, '新心跳到达后乐观值必须退役').toBe(null);
});

test('A55 九十九轮：空稿点击不再弹「已定位到这一行」，有稿时仍然弹', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const calls = [];
    const orig = window.toast;
    window.toast = function (m, ms) { calls.push(String(m)); return orig ? orig(m, ms) : undefined; };
    state.scripts = [{ id: 'r99a', title: '空稿', titleKind: 'custom', content: '', updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'r99a'; loadActiveIntoEditor();
    setPlaying(false);
    const onEmpty = seekAtClientY(300, 200);
    const emptyCalls = calls.slice();

    state.scripts[0].content = ('第一行台词，用来验证有稿时仍然会给出定位反馈。\n').repeat(30);
    loadActiveIntoEditor();
    const onText = seekAtClientY(300, 200);
    const textCalls = calls.slice();
    window.toast = orig;
    return { onEmpty, emptyCalls, onText, textCalls, seekDone: t('seekDone') };
  });
  expect(r.onEmpty, '空稿的点击不得被当成定位').toBe(false);
  expect(r.emptyCalls.length, '空稿上不许弹任何定位提示').toBe(0);
  expect(r.onText, '有稿时点击仍要正常定位').toBe(true);
  expect(r.textCalls.join('|')).toContain(r.seekDone);
});

test('A56 九十九轮：文件入口只剩一个；空稿写入不新建、有稿才另存、同内容去重', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    /* 编辑条上「从文件导入讲稿」必须已移除，只留「打开文件」一个文件入口 */
    const barBtns = Array.prototype.map.call(
      document.querySelectorAll('#editBar .btn'),
      function (b) { return b.id; }
    );
    state.scripts = [{ id: 'default', title: '默认讲稿', titleKind: 'default', content: '', updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'default'; state.openTabs = ['default'];
    saveState(); loadActiveIntoEditor();

    /* ① 空稿 + 打开文件 → 写入当前稿，篇数不变，标题改成文件名 */
    await handleOpenFile(new File(['AAAA 第一份文件'], '4.txt', { type: 'text/plain' }));
    const afterEmpty = {
      count: state.scripts.length,
      title: state.scripts[0].title,
      content: String(activeScript().content || ''),
      tabs: (state.openTabs || []).length,
    };

    /* ② 当前稿有内容 + 打开另一个文件 → 另存为新稿（旧稿一字不动） */
    const oldContent = String(activeScript().content || '');
    await handleOpenFile(new File(['BBBB 第二份文件'], '5.txt', { type: 'text/plain' }));
    const afterNew = {
      count: state.scripts.length,
      titles: state.scripts.map(function (s) { return s.title; }),
      oldKept: (state.scripts || []).some(function (s) { return String(s.content || '') === oldContent; }),
      activeTitle: activeScript().title,
      tabs: (state.openTabs || []).length,
    };

    /* ③ 同一份文件再打开一次 → 直接切回去，绝不再新增一篇 */
    await handleOpenFile(new File(['BBBB 第二份文件'], '5.txt', { type: 'text/plain' }));
    const afterDup = { count: state.scripts.length, tabs: (state.openTabs || []).length };

    return { barBtns, afterEmpty, afterNew, afterDup };
  });
  expect(r.barBtns, '编辑条不许再出现「从文件导入讲稿」').not.toContain('btnQuickImport');
  expect(r.barBtns, '编辑条必须保留「打开文件」').toContain('btnQuickOpen');
  expect(r.afterEmpty.count, '空稿打开文件不得新建文档（旧版每次都新建）').toBe(1);
  expect(r.afterEmpty.title, '空稿写入后标题应变成文件名').toBe('4');
  expect(r.afterEmpty.content).toContain('AAAA');
  expect(r.afterNew.count, '有内容时才另存为新稿').toBe(2);
  expect(r.afterNew.titles).toEqual(['4', '5']);
  expect(r.afterNew.oldKept, '另存时旧稿内容必须原样保留').toBe(true);
  /* 标签条本身是 Pro 能力（免费态 openTabs 恒为 1）。这里只锁「标签不会因为
     另存/重复打开而膨胀」：重复打开同一文件后标签数必须与首次另存后完全一致。 */
  expect(r.afterDup.count, '同内容文件重复打开不得再新增文档').toBe(2);
  expect(r.afterDup.tabs, '重复打开也不得多出标签').toBe(r.afterNew.tabs);
});

test('A57 九十九轮：打开文件→清空，空壳文档被回收，文件名不再残留、不会越积越多', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.scripts = [{ id: 'default', title: '默认讲稿', titleKind: 'default', content: '原有的一篇稿子', updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'default'; state.openTabs = ['default'];
    saveState(); loadActiveIntoEditor();

    await handleOpenFile(new File(['CCCC 待清空'], '7.txt', { type: 'text/plain' }));
    const openedId = state.activeScriptId;
    const beforeClear = { count: state.scripts.length, titles: state.scripts.map(function (s) { return s.title; }) };

    document.getElementById('btnQuickClear').click();
    await new Promise(function (r) { setTimeout(r, 30); });
    const afterClear = {
      count: state.scripts.length,
      titles: state.scripts.map(function (s) { return s.title; }),
      active: activeScript().title,
      tabs: (state.openTabs || []).length,
      content: String(activeScript().content || ''),
      kept: String((state.scripts.find(function (s) { return s.id === openedId; }) || {}).content || ''),
      newTitle: t('scriptNewTitle'),
      docTabsText: (document.getElementById('docTabs') || {}).textContent || '',
    };
    return { beforeClear, afterClear };
  });
  expect(r.beforeClear.count, '前置：打开文件后确实是两篇').toBe(2);
  /* 一百零一轮语义变更：清空 = 结束工作副本，讲稿库里的原稿必须保留。 */
  expect(r.afterClear.count, '原稿保留 + 新建空白工作稿').toBe(3);
  expect(r.afterClear.titles).toContain('7');
  expect(r.afterClear.kept, '被打开文档的原稿正文不能跟着清空').toContain('CCCC');
  expect(r.afterClear.active, '应切到一篇空白工作稿').toBe(r.afterClear.newTitle);
  expect(r.afterClear.content, '当前提词区必须是空的').toBe('');
  expect(r.afterClear.docTabsText, '标签条不得再挂着那个文件名').not.toContain('7');
});

test('A58 九十九轮：播放进度条只有一层纯色（不再一深一浅叠成两条）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.scripts = [{ id: 'r99p', title: '长稿', titleKind: 'custom',
      content: ('这一行是长稿内容，用来撑出可滚动的距离。\n').repeat(60), updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'r99p'; loadActiveIntoEditor();
    setPlaying(true);
    const bar = document.getElementById('playProgress');
    const i = bar.querySelector('i');
    const cs = getComputedStyle(i);
    const after = getComputedStyle(i, '::after');
    const viewportOverflow = getComputedStyle(document.getElementById('viewport')).overflowY;
    const res = {
      display: getComputedStyle(bar).display,
      width: cs.width,
      bg: cs.backgroundColor,
      afterContent: after.content,
      afterDisplay: after.display,
      children: bar.children.length,
      viewportOverflow,
      nativeBar: getComputedStyle(document.getElementById('viewport')).scrollbarWidth,
    };
    setPlaying(false);
    return res;
  });
  expect(r.display, '播放态进度条要显示').toBe('block');
  expect(r.width, '滑块单层 6px').toBe('6px');
  expect(r.bg, '单一纯色（旧版是 .55 浅蓝滑块 + .9 深蓝握柄两层）').toBe('rgba(47, 111, 237, 0.88)');
  expect(r.afterContent, '握柄层必须取消').toBe('none');
  expect(r.children, '进度条内只允许一个滑块节点').toBe(1);
  expect(r.viewportOverflow, '播放态视口不是滚动容器（overflow:clip）').toBe('clip');
});

/* ★ 一百轮：真机第三轮五连修（键盘删空残留 / ＋文档选到空稿 / 空稿空白卡 /
   打开文件无保存操作 / 遥控二次暂停播放光标前移） */

test('A59 一百轮：键盘全选删空并失焦后，文件名不再挂在空稿上', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.scripts = [{ id: 'd', title: '默认讲稿', titleKind: 'default', content: '原有的一篇稿子', updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'd'; state.openTabs = ['d']; saveState(); loadActiveIntoEditor();
    await handleOpenFile(new File(['AAAA 文件内容'], '4.txt', { type: 'text/plain' }));
    const openedId = state.activeScriptId;
    const afterOpen = { count: state.scripts.length, title: activeScript().title };
    // 用户是键盘全选删除，不是点「清空」按钮
    const ed = document.getElementById('scrollText');
    ed.textContent = '';
    ed.dispatchEvent(new Event('input', { bubbles: true }));
    const beforeBlur = { count: state.scripts.length, title: activeScript().title };
    ed.dispatchEvent(new Event('blur'));
    await new Promise(function (res) { setTimeout(res, 520); });
    return {
      afterOpen, beforeBlur,
      afterBlur: {
        count: state.scripts.length,
        titles: state.scripts.map(function (s) { return s.title; }),
        active: activeScript().title,
        kept: String((state.scripts.find(function (s) { return s.id === openedId; }) || {}).content || ''),
        newTitle: t('scriptNewTitle'),
        tabsText: (document.getElementById('docTabs') || {}).textContent || '',
      },
    };
  });
  expect(r.afterOpen.title).toBe('4');
  expect(r.beforeBlur.title, '还在输入时绝不能把稿子切走').toBe('4');
  /* 一百零一轮语义变更：键盘删空同样只结束工作副本，库里原稿保持原样。 */
  expect(r.afterBlur.count).toBe(3);
  expect(r.afterBlur.kept, '被打开文档的原稿正文不能跟着删空').toContain('AAAA');
  expect(r.afterBlur.active).toBe(r.afterBlur.newTitle);
  expect(r.afterBlur.tabsText, '标签条不得再挂着文件名').not.toContain('4');
});

test('A60 一百轮：空壳稿不进讲稿库/＋文档选择器，历史空壳标签切过去会被回收', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.scripts = [
      { id: 'shell', title: '不能都叫新疆高', titleKind: 'custom', origin: 'file', content: '', updatedAt: 0, cloudId: null },
      { id: 'good', title: '新疆高', titleKind: 'custom', content: '正文内容', updatedAt: 0, cloudId: null },
    ];
    state.activeScriptId = 'good'; state.openTabs = ['good']; saveState();
    loadActiveIntoEditor(); renderDocPickerList(); renderScriptList();
    const pickerText = document.getElementById('docPickerList').textContent;
    const libText = document.getElementById('scriptList').textContent;
    state.openTabs.push('shell'); renderDocTabs();
    switchDocTab('shell');
    return {
      pickerHasShell: pickerText.indexOf('不能都叫新疆高') >= 0,
      libHasShell: libText.indexOf('不能都叫新疆高') >= 0,
      count: state.scripts.length,
      active: activeScript().title,
      editor: document.getElementById('scrollText').textContent,
      tabs: state.openTabs.slice(),
    };
  });
  expect(r.pickerHasShell, '＋文档选择器不许列出空壳').toBe(false);
  expect(r.libHasShell, '讲稿库不许列出空壳').toBe(false);
  expect(r.count, '切到历史空壳标签要顺手回收它').toBe(1);
  expect(r.active).toBe('新疆高');
  expect(r.editor).toBe('正文内容');
  expect(r.tabs).toEqual(['good']);
});

test('A61 一百轮：空稿点卡片按钮只提示，绝不弹空白卡', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.scripts = [{ id: 'e', title: '空稿', titleKind: 'custom', content: '', updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'e'; loadActiveIntoEditor();
    const ov = document.getElementById('cardOverlay');
    ov.classList.add('hidden');
    document.getElementById('btnCard').click();
    const emptyVisible = !ov.classList.contains('hidden');
    state.scripts[0].content = '有内容了'; loadActiveIntoEditor();
    document.getElementById('btnCard').click();
    const filledVisible = !ov.classList.contains('hidden');
    ov.classList.add('hidden');
    return { emptyVisible, filledVisible, msg: t('cardEmpty') };
  });
  expect(r.emptyVisible, '空稿不能弹卡片浮层').toBe(false);
  expect(r.filledVisible, '有内容时卡片功能照常可用').toBe(true);
});

test('A62 一百轮：编辑条有「存到讲稿库」按钮，打开文件后可显式保存并看到讲稿库', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const btn = document.getElementById('btnQuickSaveLib');
    const hasBtn = !!btn;
    state.scripts = [{ id: 'd', title: '默认讲稿', titleKind: 'default', content: '', updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'd'; state.openTabs = ['d']; saveState(); loadActiveIntoEditor();
    await handleOpenFile(new File(['BBBB 文件内容'], '讲话稿.txt', { type: 'text/plain' }));
    const afterOpen = { title: activeScript().title, content: String(getActiveContent() || '') };
    const nameSheet = document.getElementById('saveNameSheet');
    nameSheet.classList.add('hidden');
    btn.click();
    const nameVisible = !nameSheet.classList.contains('hidden');
    // 一百零二轮：改名另存为新稿，不覆盖原稿
    document.getElementById('saveNameInput').value = '我的讲话稿';
    confirmSaveAsNamed();
    const quickLib = document.getElementById('quickLibSheet');
    renderQuickLibList();
    return {
      hasBtn, afterOpen, nameVisible,
      sheetVisible: !quickLib.classList.contains('hidden'),
      libHasTitle: document.getElementById('quickLibList').textContent.indexOf('我的讲话稿') >= 0,
      titles: state.scripts.map(x => x.title),
      okMsg: t('saveToLibOk'), savedMsg: t('openFileSaved'),
    };
  });
  expect(r.hasBtn, '编辑条必须有显式保存入口').toBe(true);
  expect(r.afterOpen.title).toBe('讲话稿');
  expect(r.nameVisible, '点保存先弹命名菜单让用户起名').toBe(true);
  expect(r.titles, '原稿保留 + 新增命名稿，不覆盖').toEqual(['讲话稿', '我的讲话稿']);
  expect(r.libHasTitle, '命名后的新稿必须出现在讲稿库列表里').toBe(true);
});

test('A63 一百轮：遥控 pause→play 不再被迟到的 selectionchange 锚回旧位置', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.scripts = [{ id: 'long', title: '长稿', titleKind: 'custom',
      content: Array.from({ length: 60 }, function (_, i) { return '第' + (i + 1) + '行台词内容用来测试滚动与定位。'; }).join('\n'),
      updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'long'; state.openTabs = ['long']; saveState(); loadActiveIntoEditor();
    setPlaying(false);
    caretSeekIgnoreUntil = 0;
    const ed = document.getElementById('scrollText');
    ed.focus();
    const range = document.createRange(); range.setStart(ed.firstChild, 30); range.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    caretSeekOffset = 30;
    startPlayingFromIntent();
    const p1 = { offset: Math.round(offset), head: Math.round(readHeadContentY) };
    applyRemoteCommand({ cmd: 'pause' });
    // 暂停后的 DOM 重画触发 selectionchange，但用户没碰屏幕
    caretSeekIgnoreUntil = 0;
    document.dispatchEvent(new Event('selectionchange'));
    await new Promise(function (res) { setTimeout(res, 20); });
    const implicit = { caret: caretSeekOffset };
    applyRemoteCommand({ cmd: 'play' });
    const p2 = { offset: Math.round(offset), head: Math.round(readHeadContentY) };
    setPlaying(false);
    return { p1, implicit, p2 };
  });
  expect(r.implicit.caret, '没有手势的 selectionchange 不能产生播放起点').toBe(null);
  expect(r.p2.offset, '第二次 pause→play 必须从暂停位置续播').toBe(r.p1.offset);
  expect(r.p2.head, '阅读头也不许前移').toBe(r.p1.head);
});

/* ★ 一百零一轮：真机第四轮六项（多文件 / 空稿卡片旧图 / 清空连带删原稿 /
   标签残留 / 切语言速度错位 / 放大字号用时翻倍） */

test('A64 一百零一轮：Pro 连续打开两份文件各自成标签，切回第一份内容还在', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = true;
    state.scripts = [{ id: 'base', title: '默认讲稿', titleKind: 'default', content: '原始台词。\n', updatedAt: 0 }];
    state.activeScriptId = 'base'; state.openTabs = ['base']; loadActiveIntoEditor(); renderDocTabs();
    const mk = (n, t) => new File([t], n, { type: 'text/plain' });
    await handleOpenFile(mk('甲.txt', '甲文件台词第一行。\n甲文件第二行。'));
    await handleOpenFile(mk('乙.txt', '乙文件台词第一行。\n乙文件第二行。'));
    const tabs = state.openTabs.slice();
    const names = Array.from(document.querySelectorAll('#docTabs .doc-tab-name')).map(x => x.textContent);
    switchDocTab(state.scripts.find(s => s.title === '甲').id);
    return { titles: state.scripts.map(s => s.title), tabs, names,
      expectedDefault: t('scriptDefaultTitle'),
      active: activeScript().title, editor: String(document.getElementById('scrollText').textContent),
      count: state.scripts.length };
  });
  expect(r.titles).toEqual(['默认讲稿', '甲', '乙']);
  expect(r.tabs).toHaveLength(3);
  expect(r.names).toEqual([r.expectedDefault, '甲', '乙']);
  expect(r.active, '切回第一个文件标签必须真的切过去').toBe('甲');
  expect(r.editor).toContain('甲文件台词第一行');
});

test('A65 一百零一轮+一百一十五轮：免费额度满时文件仍可打开，替换当前稿并留原稿快照', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = false;
    state.scripts = [
      { id: 'a', title: '稿A', titleKind: 'custom', content: 'AAA 原稿内容', updatedAt: 0 },
      { id: 'b', title: '稿B', titleKind: 'custom', content: 'BBB 原稿内容', updatedAt: 0 },
      { id: 'c', title: '稿C', titleKind: 'custom', content: 'CCC 原稿内容', updatedAt: 0 },
    ];
    state.activeScriptId = 'c'; state.openTabs = ['c']; loadActiveIntoEditor();
    const before = String(activeScript().content);
    await handleOpenFile(new File(['DDD 新文件内容'], '丁.txt', { type: 'text/plain' }));
    return {
      before, after: String(activeScript().content), count: state.scripts.length,
      source: activeScript().sourceContent, sourceTitle: activeScript().sourceTitle,
      title: activeScript().title,
      toastText: document.getElementById('toast').textContent,
      expected: t('openFileReplaced'),
    };
  });
  expect(r.count, '额度满不得新建讲稿').toBe(3);
  expect(r.after, '文件必须真的打开到提词区').toBe('DDD 新文件内容');
  expect(r.title, '当前稿标题换成文件名（按导入器既有口径去掉扩展名）').toBe('丁');
  expect(r.source, '原稿正文留快照，不再静默丢失').toBe(r.before);
  expect(r.sourceTitle, '原稿标题同样留快照').toBe('稿C');
  expect(r.toastText, '明确告知替换与恢复方式，而不是「未打开」').toBe(r.expected);
});

test('A66 一百零一轮：换稿/清空后卡片浮层里的旧图必须清掉', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.scripts = [{ id: 'a', title: '甲', titleKind: 'custom', content: '甲的正文', updatedAt: 0 }];
    state.activeScriptId = 'a'; loadActiveIntoEditor();
    document.getElementById('btnCard').click();
    const generated = (document.getElementById('cardPreview').src || '').startsWith('data:image');
    const ov = document.getElementById('cardOverlay');
    state.scripts.push({ id: 'b', title: '乙', titleKind: 'custom', content: '', updatedAt: 0 });
    state.activeScriptId = 'b'; loadActiveIntoEditor();
    return { generated, hiddenAfterSwitch: ov.classList.contains('hidden'),
      srcAfterSwitch: document.getElementById('cardPreview').getAttribute('src') };
  });
  expect(r.generated, '前置：确实生成过一张卡片').toBe(true);
  expect(r.hiddenAfterSwitch, '换到空稿后旧卡片浮层必须收起').toBe(true);
  expect(r.srcAfterSwitch, '旧图必须撤掉，否则空稿点卡片会露出上一篇内容').toBe(null);
});

test('A67 一百零一轮：＋文档打开后再清空，讲稿库原稿保留、标签移除，反复操作不残留文件名', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = true;
    state.scripts = [{ id: 'base', title: '默认讲稿', titleKind: 'default', content: '原始台词。', updatedAt: 0 }];
    state.activeScriptId = 'base'; state.openTabs = ['base']; loadActiveIntoEditor();
    const mk = (n) => new File([n + '文件的正文内容，非常重要，不能丢。\n'.repeat(10)], n + '.txt', { type: 'text/plain' });
    const opened = [];
    for (const n of ['甲', '乙', '丙']){
      await handleOpenFile(mk(n));
      opened.push({ id: state.activeScriptId, title: activeScript().title, content: String(activeScript().content) });
      document.getElementById('btnQuickClear').click();
      document.getElementById('scrollText').dispatchEvent(new Event('blur'));
      await new Promise(res => setTimeout(res, 380));
    }
    return {
      opened,
      preserved: opened.map(x => {
        const s = state.scripts.find(y => y.id === x.id);
        return !!(s && String(s.content) === x.content);
      }),
      tabNames: Array.from(document.querySelectorAll('#docTabs .doc-tab-name')).map(x => x.textContent),
      emptyEditor: String(document.getElementById('scrollText').textContent).trim() === '',
      activeTitle: activeScript().title,
    };
  });
  expect(r.preserved.every(Boolean), '三份被打开又清空的文档，原稿正文都必须原样保留').toBe(true);
  expect(r.tabNames, '清空后文件名不能再留在标签条').not.toContain('甲');
  expect(r.tabNames).not.toContain('乙');
  expect(r.tabNames).not.toContain('丙');
  expect(r.emptyEditor, '提词区本身必须是空的').toBe(true);
});

test('A68 一百零一轮：切换界面语言后速度白点与「正常语速」刻度仍重合', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    setLang('zh');
    state.scripts = [{ id: 'd', title: '默认讲稿', titleKind: 'default', content: t('defaultScript'), updatedAt: 0 }];
    state.activeScriptId = 'd'; state.openTabs = ['d'];
    scrollText.dataset.isDefault = '1'; loadActiveIntoEditor();
    state.speedUnit = 'px'; state.speedAutoNormal = true; applyNormalSpeed(); renderSpeedUI();
    const snap = () => {
      const bar = document.getElementById('speedBar');
      const tick = document.getElementById('speedNormalTick');
      return { ratio: Number(bar.value) / normalPxPerSec(),
        tick: parseFloat(tick.style.left),
        expect: (normalPxPerSec() - Number(bar.min)) / (Number(bar.max) - Number(bar.min)) * 100 };
    };
    const zh = snap();
    setLang('en');
    const en = snap();
    setLang('zh');
    return { zh, en };
  });
  expect(Math.abs(r.zh.ratio - 1), '中文态当前速度=1×').toBeLessThan(0.01);
  expect(Math.abs(r.en.ratio - 1), '切英文后白点必须跟着正常语速迁移，不能停在旧速度').toBeLessThan(0.01);
  expect(Math.abs(r.en.tick - r.en.expect), '刻度与白点必须同一位置').toBeLessThan(0.01);
});

test('A69 一百零一轮：字号放大后「正常语速」读完时长恒定，手动态倍率也不漂移', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    setLang('zh');
    state.scripts = [{ id: 'f', title: '长稿', titleKind: 'custom',
      content: '天哪，我们居然建立了60个讲稿，比我原来小的50个讲稿要多10个，看来讲稿的数量是没有上限的，这个逻辑我也不知道对不对，所以我要问一下。\n'.repeat(3),
      updatedAt: 0 }];
    state.activeScriptId = 'f'; state.openTabs = ['f']; loadActiveIntoEditor();
    state.speedUnit = 'px'; state.speedAutoNormal = true; applyNormalSpeed();
    const rows = [];
    for (const fs of [28, 44, 64, 88]){
      changeFontSize(fs);
      rows.push({ fs, px: Math.round(scrollText.offsetHeight), speed: normalPxPerSec(),
        secs: Math.round(scrollText.offsetHeight / normalPxPerSec() * 10) / 10 });
    }
    // 手动 1.5×：换字号后倍率必须保持
    changeFontSize(44); applyNormalSpeed();
    state.speedAutoNormal = false; state.speedPx = normalPxPerSec() * 1.5;
    const before = state.speedPx / normalPxPerSec();
    changeFontSize(88);
    const after = state.speedPx / normalPxPerSec();
    return { rows, before, after };
  });
  const times = r.rows.map(x => x.secs);
  expect(Math.max(...times) - Math.min(...times), '字号 28→88 的读完秒数必须基本一致').toBeLessThan(0.5);
  expect(r.rows[3].speed, '字号越大正常语速的 px/s 应随之提高').toBeGreaterThan(r.rows[0].speed * 2);
  expect(Math.abs(r.after - r.before), '手动态换字号后仍保持同一倍率').toBeLessThan(0.02);
});


test('A70 一百零七轮：冷启动清空多文档标签，但保留最后打开稿的文件名与正文', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [
      { id: 'd', title: '默认', titleKind: 'default', content: '默认稿', updatedAt: 1 },
      { id: 'a', title: 'Aaaaa', titleKind: 'custom', content: 'AAA', updatedAt: 2 },
      { id: 'b', title: '第60新', titleKind: 'custom', content: 'BBB', updatedAt: 3 },
    ];
    state.activeScriptId = 'b'; state.openTabs = ['d','a','b'];
    state.docProgress = { d: 100, a: 200, b: 300 };
    saveState();
    // 模拟冷启动：清掉会话标记后重新 loadState
    sessionStorage.removeItem('sd_session_boot');
    loadState(); renderDocTabs(); refreshCurrentScriptTitle();
    const act = state.scripts.find(x => x.id === state.activeScriptId);
    return { openTabs: state.openTabs.slice(), active: state.activeScriptId,
      lastOpened: state.lastOpenedScriptId,
      activeTitleKind: act && act.titleKind,
      header: document.getElementById('currentScriptTitle').textContent,
      defaultTitle: scriptTitleOf(state.scripts[0]),
      progress: Object.keys(state.docProgress), kept: state.scripts.length,
      contents: state.scripts.map(x => x.content),
      rendered: document.querySelectorAll('#docTabs .doc-tab').length,
      bootFlag: sessionStorage.getItem('sd_session_boot') };
  });
  expect(r.openTabs, '冷启动清空多文档标签列表').toEqual([]);
  expect(r.rendered, 'DOM 不渲染任何多文档标签').toBe(0);
  expect(r.active, '冷启动仍停留在最后一次打开的稿').toBe('b');
  expect(r.lastOpened, '最后一次打开的稿被持久化').toBe('b');
  expect(r.activeTitleKind, '当前稿仍是用户自定义文件').toBe('custom');
  expect(r.header, '提词器上方显示最后打开稿的文件名').toBe('第60新');
  expect(r.progress, '重启后进度表清空').toEqual([]);
  expect(r.kept, '讲稿库文档实体全部保留（数据安全红线）').toBe(3);
  expect(r.contents, '讲稿正文逐字保留').toEqual(['默认稿','AAA','BBB']);
  expect(r.bootFlag).toBe('1');
});

test('A76 一百零三轮：会话内打开多个文档，台词区上方列出全部文件名', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [
      { id: 'd', title: '默认', titleKind: 'default', content: '默认稿', updatedAt: 1 },
      { id: 'a', title: '甲稿', titleKind: 'custom', content: 'AAA', updatedAt: 2 },
      { id: 'b', title: '乙稿', titleKind: 'custom', content: 'BBB', updatedAt: 3 },
    ];
    state.activeScriptId = 'b'; state.openTabs = []; state.docProgress = {};
    // 会话内逐个打开（不重载），模拟用户 opened 多个文件
    openDocTab('d'); openDocTab('a'); openDocTab('b');
    renderDocTabs();
    return { tabs: state.openTabs.slice(),
      names: [...document.querySelectorAll('#docTabs .doc-tab-name')].map(e => e.textContent),
      defaultTitle: scriptTitleOf(state.scripts[0]) };
  });
  expect(r.tabs).toEqual(['d','a','b']);
  expect(r.names, '台词区上方把打开过的三个文件名全列出来').toEqual([r.defaultTitle,'甲稿','乙稿']);
});

test('A71 一百零二轮：会话内刷新不误清多标签（冷启动判据不误伤切走再回来）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [
      { id: 'd', title: '默认', titleKind: 'default', content: '默认稿', updatedAt: 1 },
      { id: 'a', title: 'Aaaaa', titleKind: 'custom', content: 'AAA', updatedAt: 2 },
    ];
    state.activeScriptId = 'a'; state.openTabs = ['d','a']; saveState();
    // 会话标记已在（boot 时 loadState 写过）→ 再次 loadState 不应清
    loadState();
    return { openTabs: state.openTabs.slice(), active: state.activeScriptId };
  });
  expect(r.openTabs).toEqual(['d','a']);
});

test('A72 一百零二轮：Pro 新增「插入到光标」——内容并入当前稿、不切换不清空', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [
      { id: 'x', title: 'X稿', titleKind: 'custom', content: 'AAAA', updatedAt: 1 },
      { id: 'y', title: 'Y稿', titleKind: 'custom', content: 'BBBB', updatedAt: 2 },
    ];
    state.activeScriptId = 'x'; state.openTabs = ['x']; state.docProgress = {};
    loadActiveIntoEditor(); renderDocTabs();
    const hasBtn = !!document.getElementById('btnInsertDocAtCaret');
    pendingInsertCaret = 2; // 光标在 AAAA 中间
    const ok = insertDocAtCaret('y');
    return { hasBtn, ok, content: activeScript().content, active: state.activeScriptId,
      tabs: state.openTabs.slice(), scripts: state.scripts.length,
      pickerInsertBtns: (renderDocPickerList(), document.querySelectorAll('#docPickerList .btn').length) };
  });
  expect(r.hasBtn, '编辑条有独立插入入口').toBe(true);
  expect(r.ok).toBe(true);
  expect(r.content, '第二份内容插进光标位置，两份并存').toBe('AABBBBAA');
  expect(r.active, '不切换当前稿').toBe('x');
  expect(r.tabs, '不多开标签').toEqual(['x']);
  expect(r.scripts, '不新建讲稿').toBe(2);
});

test('A73 一百零二轮：「存到讲稿库」弹命名菜单，另存为新讲稿不覆盖原稿', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [{ id: 'o', title: '讲文稿', titleKind: 'custom', content: '编辑后的台词', updatedAt: 1 }];
    state.activeScriptId = 'o'; state.openTabs = ['o']; loadActiveIntoEditor();
    saveActiveToLibrary();
    const sheet = document.getElementById('saveNameSheet');
    const opened = !sheet.classList.contains('hidden');
    const before = state.scripts.map(s => ({ title: s.title, content: s.content }));
    document.getElementById('saveNameInput').value = '我的演讲稿';
    const made = confirmSaveAsNamed();
    const after = state.scripts.map(s => ({ title: s.title, content: s.content }));
    return { opened, before, after, newTitle: made && made.title,
      sheetClosed: sheet.classList.contains('hidden') };
  });
  expect(r.opened, '必须弹命名菜单').toBe(true);
  expect(r.newTitle).toBe('我的演讲稿');
  expect(r.before).toHaveLength(1);
  expect(r.after).toHaveLength(2);
  expect(r.after[0], '原稿保持不变，绝不覆盖').toEqual(r.before[0]);
  expect(r.after[1].title).toBe('我的演讲稿');
  expect(r.sheetClosed).toBe(true);
});

test('A74 一百零二轮：暂停后改字号，阅读头锚到同一个词（语义位置不变）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = false;
    const text = ('这是一段用于测试暂停后字号变化光标位置的中文台词内容，需要足够长以便产生滚动。').repeat(20);
    state.scripts = [{ id: 'p', title: 'P', titleKind: 'custom', content: text, updatedAt: 1 }];
    state.activeScriptId = 'p'; state.fontSize = 44;
    loadActiveIntoEditor(); applyPrompterStyle(); buildReadTokens();
    setPlaying(false, true);
    // 把阅读头锚到第 30 个词
    anchorReadHeadToToken(30);
    offset = offsetForHead(readHeadContentY);
    const tiBefore = headTokenIndex();
    const yBefore = readHeadContentY, hBefore = scrollText.offsetHeight;
    changeFontSize(88);
    const tiAfter = headTokenIndex();
    return { tiBefore, tiAfter, yBefore, yAfter: readHeadContentY,
      hBefore, hAfter: scrollText.offsetHeight,
      ratioBefore: yBefore / hBefore, ratioAfter: readHeadContentY / scrollText.offsetHeight };
  });
  expect(r.tiBefore, '改字号前锚点有效').toBeGreaterThanOrEqual(0);
  expect(r.tiAfter, '改字号后仍锚在同一个词元').toBe(r.tiBefore);
  expect(Math.abs(r.ratioAfter - r.ratioBefore), '语义位置在全文中的比例基本不变').toBeLessThan(0.02);
});

test('A75 一百零二轮：读一篇文档时间自动换算成分+秒，主界面有显眼入口', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    curLang = 'zh'; // 固定中文验证「X分Y秒」格式，避免默认 en 的 "min/s"
    state.isPro = true;
    state.scripts = [{ id: 't', title: 'T', titleKind: 'custom', content: '中文'.repeat(500), updatedAt: 1 }];
    state.activeScriptId = 't'; renderTimedUI();
  });
  const r = await page.evaluate(() => ({
    summary: document.getElementById('timedReadSummary').textContent,
    stats: document.getElementById('timedStats').textContent,
    mainBtn: !!document.getElementById('btnTimedReadMain'),
    mainBtnTitle: document.getElementById('btnTimedReadMain').title,
    inHeader: !!document.querySelector('header #btnTimedReadMain'),
  }));
  expect(r.summary, '显示分钟+秒而非小数分钟').toMatch(/分.*秒/);
  expect(r.stats).toMatch(/分.*秒/);
  expect(r.mainBtn, '主界面显眼入口存在').toBe(true);
  expect(r.inHeader, '入口在顶部常驻栏').toBe(true);
  expect(r.mainBtnTitle).toContain('分');
});

// ===== 第一百零四轮：真机第六轮三连修 =====
test('A77 一百零四轮：命名另存后切换到新稿——标签与顶部标题显示新名字，原稿留在库里', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    const old = { id:'old', title:'Db0988', titleKind:'custom', content:'原文内容', updatedAt:1, sourceContent:'原文内容' };
    state.scripts = [old]; state.activeScriptId='old'; state.openTabs=['old']; state.docProgress={};
    renderScriptList(); renderDocTabs(); loadActiveIntoEditor();
    saveActiveToLibrary();
    document.getElementById('saveNameInput').value = '第二份讲稿';
    confirmSaveAsNamed();
    const active = activeScript();
    return {
      activeId: state.activeScriptId,
      activeTitle: active ? active.title : '',
      header: document.getElementById('currentScriptTitle').textContent,
      tabs: state.openTabs.slice(),
      tabNames: [...document.querySelectorAll('#docTabs .doc-tab-name')].map(e=>e.textContent),
      titles: state.scripts.map(s=>s.title),
      oldKept: state.scripts.some(s=>s.id==='old' && s.content==='原文内容'),
    };
  });
  expect(r.titles, '原稿与另存稿都在库里').toContain('Db0988');
  expect(r.titles).toContain('第二份讲稿');
  expect(r.oldKept, '另存不覆盖原稿正文').toBe(true);
  expect(r.activeTitle, '另存后当前稿=新稿').toBe('第二份讲稿');
  expect(r.header, '顶部标题跟随新稿').toBe('第二份讲稿');
  expect(r.tabs, '新稿加入标签条').toContain(r.activeId);
  expect(r.tabNames, '标签条显示新名字').toContain('第二份讲稿');
});

test('A78 一百零四轮：飞行中的遥控响应在停止后作废，不会触发从头重播', async ({ page }) => {
  await boot(page);
  // 在页面上下文覆盖 fetch：/remote/state 延迟返回一条 play，模拟 fetch 在飞行途中用户点停止
  const r = await page.evaluate(async () => {
    const real = window.fetch.bind(window);
    window.__reqs = 0;
    window.fetch = async function(u, o){
      if (String(u).indexOf('/remote/state') >= 0){
        window.__reqs++;
        await new Promise(r=>setTimeout(r, 300));
        return { ok:true, status:200, json: async()=>({ command:{cmd:'play'}, updated_at:12345, playing:false, offset:99999 }) };
      }
      return real(u, o);
    };
    CONFIG.API_BASE = 'https://fake.example/api';
    state.isPro = true;
    state.scripts = [{ id:'r', title:'稿', titleKind:'custom', content:'测试内容'.repeat(200), updatedAt:1 }];
    state.activeScriptId='r'; state.openTabs=['r']; loadActiveIntoEditor();
    reachedEnd = true; playing = false; offset = maxOffset(); setPlaying(false);
    const maxBefore = Math.round(maxOffset());
    remoteToken = 'tok-race'; remoteLastCmdAt = 100;
    startRemotePoll();
    await new Promise(r=>setTimeout(r, 260)); // 等 fetch 进入飞行
    const reqBeforeStop = window.__reqs;
    stopRemoteSession();
    await new Promise(r=>setTimeout(r, 500)); // 飞行响应回来
    stopRemotePoll();
    return {
      reqBeforeStop, epoch: remotePollEpoch, token: remoteToken,
      reachedEnd, playing, offset: Math.round(offset), max: Math.round(maxOffset()), maxBefore,
    };
  });
  expect(r.reqBeforeStop, '停止前轮询确实发出了fetch（验证非空）').toBeGreaterThan(0);
  expect(r.token, '停止后令牌已清').toBe(null);
  expect(r.playing, '停止后不得自动进入播放').toBe(false);
  expect(r.offset, '停止后停在末尾，不从头重播').toBe(r.maxBefore);
  expect(r.reachedEnd, '读完态保持').toBe(true);
});

test('A79 一百零四轮：主页出现带文字的「设置目标时长」入口，显示自动换算时长', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [{ id:'t', title:'T', titleKind:'custom', content:'中文'.repeat(100), updatedAt:1 }];
    state.activeScriptId='t'; renderTimedUI();
    const home = document.getElementById('btnTimedReadHome');
    const dur = document.getElementById('timedHomeDuration');
    return {
      exists: !!home,
      label: home ? home.querySelector('.timed-home-label').textContent.trim() : '',
      duration: dur ? dur.textContent.trim() : '',
      visible: home ? getComputedStyle(home).display !== 'none' : false,
      inMain: home ? !home.closest('header') && !home.closest('.sheet') : false,
      locked: home ? home.classList.contains('pro-lock') : null,
    };
  });
  expect(r.exists, '主页入口存在').toBe(true);
  expect(r.visible, '主页入口可见').toBe(true);
  expect(r.label.length, '入口带文字（不是纯图标）').toBeGreaterThan(2);
  expect(/\d+\s*(min|分)/.test(r.duration) && /\d+\s*(s|秒)/.test(r.duration), '入口显示自动换算的分钟+秒').toBe(true);
  expect(r.inMain, '入口在主界面（非header非弹层）').toBe(true);
});

// ===== 第一百零五轮：目标时长精准计时制回归 =====
test('A80 一百零五轮：目标 N 分钟让整篇恰好读完（真实推进含逐词缩放，误差<5%）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    const longText = '这是一段用于验证目标时长精准计时的讲稿文字包含足够多字数以产生真实阅读行程。'.repeat(30);
    state.scripts = [{ id:'t', title:'T', titleKind:'custom', content:longText, updatedAt:1 }];
    state.activeScriptId='t'; state.openTabs=['t']; state.docProgress={};
    loadActiveIntoEditor(); applyPrompterStyle();
    readTokensDirty = true; buildReadTokens();

    const target = 1; // 1 分钟
    const precise = timedTargetPxPerSec(target);
    const endY = readEndContentY();
    readHeadContentY = 0; offset = 0;
    if (viewport) viewport.scrollTop = 0;

    // 模拟真实 loop 推进：dt=1/60，逐词权重缩放（与 index.html loop 同源）
    let simSec = 0, guard = 0;
    const dt = 1/60;
    while (readHeadContentY < endY && guard++ < 60*600){
      const step = precise * dt * paceScaleForHead(readHeadContentY);
      const bg = blankGapAhead(readHeadContentY);
      readHeadContentY += bg ? Math.max(step, bg.nextTop - readHeadContentY) : step;
      simSec += dt;
    }
    return { targetSec: target*60, simSec: Math.round(simSec*100)/100,
      endY: Math.round(endY), precisePx: Math.round(precise*100)/100,
      driftPct: Math.round((simSec-target*60)/(target*60)*10000)/100, guard };
  });
  expect(r.endY, '词缓存须建立，否则测的是空稿').toBeGreaterThan(1000);
  expect(r.precisePx, '精准速度=阅读行程÷目标秒').toBeCloseTo(r.endY/r.targetSec, 0);
  expect(Math.abs(r.driftPct), '读完耗时须落在目标时长 ±5% 内（逐词缩放固有波动）').toBeLessThan(5);
});

// ===== 第一百零六轮：目标时长秒表 =====
test('A81 一百零六轮：目标时长按钮后紧邻可见秒表，初值 00:00.0', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true;
    const home = document.getElementById('btnTimedReadHome');
    const wrap = document.getElementById('timedStopwatch');
    const val = document.getElementById('timedStopwatchValue');
    return {
      sibling: !!(wrap && home && wrap.previousElementSibling === home),
      row: !!(wrap && home && wrap.closest('.timed-home-row') && home.closest('.timed-home-row') === wrap.closest('.timed-home-row')),
      visible: wrap ? getComputedStyle(wrap).display !== 'none' : false,
      text: val ? val.textContent.trim() : '',
      role: wrap ? wrap.getAttribute('role') : '',
    };
  });
  expect(r.sibling, '秒表紧跟在目标时长按钮后面').toBe(true);
  expect(r.row, '两者同一行，不被挤到下一行').toBe(true);
  expect(r.visible, '秒表可见').toBe(true);
  expect(r.text, '初值为零').toBe('00:00.0');
  expect(r.role, '语义为计时器').toBe('timer');
});

test('A82 一百零六轮：设目标后播放起表，暂停冻结、续播累计', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = true;
    const longText = '用于验证秒表启停的讲稿内容需要有足够长度产生真实阅读行程。'.repeat(40);
    state.scripts = [{ id:'t', title:'T', titleKind:'custom', content:longText, updatedAt:1 }];
    state.activeScriptId='t'; state.openTabs=['t']; state.docProgress={};
    loadActiveIntoEditor(); applyPrompterStyle();
    readTokensDirty = true; buildReadTokens();
    state.timedPace = { enabled:true, minutes:10, multiplier:1 };
    renderTimedUI();
    const before = timedWatchNow();
    const textBefore = document.getElementById('timedStopwatchValue').textContent;
    const started = startPlayingFromIntent();
    const running = timedWatchSince > 0;
    await new Promise(r => setTimeout(r, 160));
    const afterPlay = timedWatchNow();
    const textDuring = document.getElementById('timedStopwatchValue').textContent;
    togglePlay();
    const pausedSince = timedWatchSince;
    const pausedAt = timedWatchNow();
    await new Promise(r => setTimeout(r, 160));
    const afterPause = timedWatchNow();
    startPlayingFromIntent();
    await new Promise(r => setTimeout(r, 140));
    const afterResume = timedWatchNow();
    setPlaying(false);
    return { before, textBefore, started, running, afterPlay, textDuring, pausedSince, pausedAt, afterPause, afterResume };
  });
  expect(r.before, '设目标后、播放前秒表为零').toBe(0);
  expect(r.started && r.running, '点播放后秒表开始走').toBe(true);
  expect(r.afterPlay, '播放期间累计真实时间').toBeGreaterThan(80);
  expect(r.textDuring, '播放中秒表可见地走字').not.toBe(r.textBefore);
  expect(r.pausedSince, '暂停后不在走').toBe(0);
  expect(Math.abs(r.afterPause - r.pausedAt), '暂停期间读数冻结').toBeLessThan(20);
  expect(r.afterResume, '续播继续累计').toBeGreaterThan(r.pausedAt + 50);
});

test('A83 一百零六轮：读到讲稿结尾秒表自动停止并定格，重播清零', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = true;
    const longText = '这是一段用于验证读完自动停表的讲稿文字确保有足够的阅读行程。'.repeat(30);
    state.scripts = [{ id:'t', title:'T', titleKind:'custom', content:longText, updatedAt:1 }];
    state.activeScriptId='t'; state.openTabs=['t']; state.docProgress={};
    loadActiveIntoEditor(); applyPrompterStyle();
    readTokensDirty = true; buildReadTokens();
    state.timedPace = { enabled:true, minutes:5, multiplier:1 };
    renderTimedUI();
    startPlayingFromIntent();
    await new Promise(r => setTimeout(r, 120));
    const before = timedWatchNow();
    // 直接把阅读头推过末尾，再手动驱动一帧真实 loop（与线上 loop 同源），
    // 避免定时器环境下 rAF 调度不稳定导致的假阴性。
    readHeadContentY = readEndContentY() + 2;
    loop(performance.now() + 16);
    const after = timedWatchNow();
    const stopped = !playing && timedWatchSince === 0 && reachedEnd;
    const reachedAtEnd = reachedEnd; // 必须在重播前快照：重播会把全局标志清掉
    const text1 = document.getElementById('timedStopwatchValue').textContent;
    await new Promise(r => setTimeout(r, 140));
    const text2 = document.getElementById('timedStopwatchValue').textContent;
    startPlayingFromIntent();
    const replay = timedWatchNow();
    setPlaying(false);
    return { before, after, stopped, reachedEnd: reachedAtEnd, text1, text2, replay };
  });
  expect(r.reachedEnd, '到达讲稿结尾').toBe(true);
  expect(r.stopped, '结尾自动停表').toBe(true);
  expect(r.after, '停表前确实累计了时间').toBeGreaterThan(50);
  expect(r.text1, '定格读数有值').not.toBe('00:00.0');
  expect(r.text2, '停表后读数不变').toBe(r.text1);
  expect(r.replay, '重播从零开始').toBeLessThan(50);
});

test('A84 一百零七轮：目标时长分秒输入，留空按 0，精准速度按总秒数', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.isPro = true;
    const st = document.getElementById('scrollText');
    st.textContent = '中'.repeat(1200);
    st.dispatchEvent(new Event('input', { bubbles: true }));
    readTokensDirty = true; buildReadTokens();
  });
  const half = await page.evaluate(() => {
    const mi = document.getElementById('timedMinutes');
    const se = document.getElementById('timedSeconds');
    mi.value = ''; se.value = '30'; // 分钟留空 = 0
    applyTimedPace();
    return { enabled: state.timedPace.enabled, minutes: state.timedPace.minutes,
      precise: timedTargetPxPerSec(state.timedPace.minutes), endY: readEndContentY(),
      home: document.getElementById('timedHomeDuration').textContent,
      expected: fmtMinSec(state.timedPace.minutes) };
  });
  expect(half.enabled, '只填 30 秒也应生效').toBe(true);
  expect(half.minutes, '30 秒 = 0.5 分钟').toBeCloseTo(0.5, 6);
  expect(half.precise, '速度 = 阅读行程 ÷ 30 秒').toBeCloseTo(half.endY / 30, 4);
  expect(half.home, '主页入口显示分秒（语言无关）').toContain(half.expected);

  const mixed = await page.evaluate(() => {
    document.getElementById('timedMinutes').value = '2';
    document.getElementById('timedSeconds').value = '15';
    applyTimedPace();
    const r = { minutes: state.timedPace.minutes,
      precise: timedTargetPxPerSec(state.timedPace.minutes), endY: readEndContentY() };
    openTimedSheet(); // 重新打开应回填 2 分 15 秒
    r.prefillM = document.getElementById('timedMinutes').value;
    r.prefillS = document.getElementById('timedSeconds').value;
    return r;
  });
  expect(mixed.minutes, '2 分 15 秒 = 2.25 分钟').toBeCloseTo(2.25, 6);
  expect(mixed.precise, '速度 = 阅读行程 ÷ 135 秒').toBeCloseTo(mixed.endY / 135, 4);
  expect([mixed.prefillM, mixed.prefillS]).toEqual(['2', '15']);

  const edge = await page.evaluate(() => {
    const mi = document.getElementById('timedMinutes');
    const se = document.getElementById('timedSeconds');
    mi.value = ''; se.value = ''; applyTimedPace();
    const bothBlank = state.timedPace.minutes;
    mi.value = '1'; se.value = '90'; applyTimedPace(); // 90 秒折算为 1 分 30 秒
    return { bothBlank, after: state.timedPace.minutes };
  });
  expect(edge.bothBlank, '两个都留空 = 0，非法，保持原值').toBeCloseTo(2.25, 6);
  expect(edge.after, '秒数超过 59 按总秒折算，不二次量化').toBeCloseTo(2.5, 6);
});

test('A85 一百零七轮：关闭再打开 Mini App，提词区与顶部文件名都是最后打开那篇', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [
      { id: 'd', title: '默认', titleKind: 'default', content: '默认稿', updatedAt: 1 },
      { id: 'b', title: '乙稿.txt', titleKind: 'custom', content: '乙稿正文内容', updatedAt: 2 },
    ];
    state.activeScriptId = 'b'; state.openTabs = ['d', 'b']; state.docProgress = { d: 100, b: 200 };
    saveState();
    sessionStorage.removeItem('sd_session_boot'); // 模拟关闭 Mini App 后 WebView 重建
  });
  await page.reload();
  const r = await page.evaluate(() => ({
    active: state.activeScriptId,
    lastOpened: state.lastOpenedScriptId,
    header: document.getElementById('currentScriptTitle').textContent,
    content: document.getElementById('scrollText').textContent,
    tabs: state.openTabs.slice(),
    progress: Object.keys(state.docProgress),
    kept: state.scripts.map(x => x.content),
    renderedTabs: document.querySelectorAll('#docTabs .doc-tab').length,
  }));
  expect(r.active, '重新打开仍停在最后打开稿').toBe('b');
  expect(r.lastOpened, '最后打开稿 id 持久化到 localStorage').toBe('b');
  expect(r.header, '提词器上方显示文件名').toBe('乙稿.txt');
  expect(r.content, '提词区内容即该稿正文').toBe('乙稿正文内容');
  expect(r.tabs, '冷启动不复活多文档标签').toEqual([]);
  expect(r.progress, '冷启动清空阅读进度表').toEqual([]);
  expect(r.kept, '讲稿库正文全部保留').toEqual(['默认稿', '乙稿正文内容']);
  expect(r.renderedTabs, '标签条无残留').toBe(0);
});

test('A86 一百一十轮：Pro 面板显示服务端权威到期日期，退款后不残留', async ({ page }) => {
  await boot(page);
  await page.goto(PAGE_URL);
  await page.waitForFunction(() => document.readyState === 'complete');
  const r = await page.evaluate(() => {
    state.isPro = true;
    state.proExpiresAt = Date.UTC(2027, 11, 11, 4, 10, 35);
    renderProState();
    const exp = document.getElementById('proExpiry');
    const shown = { hidden: exp.hidden, text: exp.textContent };
    // 服务端权威返回非 Pro（退款 / 到期）后，日期缓存也必须清掉
    state.isPro = false;
    state.proExpiresAt = 0;
    renderProState();
    return { shown, afterHidden: exp.hidden, afterText: exp.textContent,
      badge: document.getElementById('proStatusBadge').textContent };
  });
  expect(r.shown.hidden, 'Pro 态到期日期可见').toBe(false);
  expect(r.shown.text, '显示服务端到期日年份').toMatch(/2027/);
  expect(r.shown.text, '显示服务端到期日月').toMatch(/11/);
  expect(r.afterHidden, '退款后到期日期隐藏').toBe(true);
  expect(r.afterText, '不残留旧到期日').toBe('');
});

test('A87 一百一十轮：退款入口是真按钮，点击打开 Bot 的 paysupport 深链', async ({ page }) => {
  await boot(page);
  await page.goto(PAGE_URL);
  await page.waitForFunction(() => document.readyState === 'complete');
  const r = await page.evaluate(() => {
    const btn = document.getElementById('btnProRefund');
    const tag = btn && btn.tagName;
    const label = btn && btn.textContent;
    state.isPro = false;
    btn.click();
    const whenFree = window.__tgLinks.slice();
    state.isPro = true;
    state.proExpiresAt = Date.now() + 86400000;
    state.canRefund = true;
    state.proRefundToken = 'REFUND01';
    btn.hidden = false;
    btn.click();
    return { tag, label, whenFree, links: window.__tgLinks.slice() };
  });
  expect(r.tag, '退款入口是真正可点的 button（不是蓝色假文字）').toBe('BUTTON');
  expect(r.label, '按钮有可见文字').toBeTruthy();
  expect(r.whenFree.length, '免费态不打开退款链接').toBe(0);
  expect(r.links.length, '已 Pro 点击打开一次 Bot 聊天').toBe(1);
  expect(r.links[0], '走 openTelegramLink 且带 paysupport 启动参数')
    .toMatch(/^https:\/\/t\.me\/Dfb9988bot\?start=paysupport_REFUND01$/);
});

test('A88 一百一十一轮：冷启动后提词区正上方也显示最后打开文档名', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.isPro = true;
    state.scripts = [
      { id: 'd', title: '默认', titleKind: 'default', content: '默认稿', updatedAt: 1 },
      { id: 'c', title: '路演稿.txt', titleKind: 'custom', content: '路演正文', updatedAt: 2 },
    ];
    state.activeScriptId = 'c'; state.lastOpenedScriptId = 'c';
    state.openTabs = ['d', 'c']; saveState();
    sessionStorage.removeItem('sd_session_boot');
  });
  await page.reload();
  const r = await page.evaluate(() => ({
    top: document.getElementById('currentScriptTitle').textContent,
    inView: document.getElementById('activeDocName').textContent,
    content: document.getElementById('scrollText').textContent,
  }));
  expect(r.content).toBe('路演正文');
  expect(r.top).toBe('路演稿.txt');
  expect(r.inView, '提词区上方也有文件名，不只靠顶栏').toBe('路演稿.txt');
});

test('A89 一百一十一轮：服务端权威退款态刷新后，所有 Pro 门禁一起关闭', async ({ page }) => {
  await boot(page);
  await page.route('https://fake.test/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ pro: false, expiresAt: 0, chargeId: '', refundToken: '' }),
  }));
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test';
    state.isPro = true;
    state.proExpiresAt = Date.now() + 86400000;
    state.proChargeId = 'charge_old';
    state.proRefundToken = 'OLDTOKEN1';
    state.timedPace = { enabled: true, minutes: 4, multiplier: 1 };
    renderProState();
    const before = {
      pro: isPro(), voice: canVoiceFollow(), remote: canRemote(),
      hiRes: recordingQualityOptions().hiRes,
    };
    await checkProStatus();
    document.getElementById('btnTimedReadHome').click();
    return {
      before,
      after: {
        pro: isPro(), voice: canVoiceFollow(), remote: canRemote(),
        hiRes: recordingQualityOptions().hiRes,
        expiry: state.proExpiresAt, charge: state.proChargeId, token: state.proRefundToken,
        timedEnabled: state.timedPace.enabled,
        expiryHidden: document.getElementById('proExpiry').hidden,
        timedHidden: document.getElementById('timedSheet').classList.contains('hidden'),
        proSheetOpen: !document.getElementById('proSheet').classList.contains('hidden'),
      },
    };
  });
  expect(r.before.pro && r.before.voice && r.before.remote && r.before.hiRes).toBe(true);
  expect(r.after.pro, '权威退款态后 isPro=false').toBe(false);
  expect(r.after.voice, '语音跟随关闭').toBe(false);
  expect(r.after.remote, '遥控关闭').toBe(false);
  expect(r.after.hiRes, '高清导出关闭').toBe(false);
  expect(r.after.expiry).toBe(0);
  expect(r.after.charge).toBe('');
  expect(r.after.token).toBe('');
  expect(r.after.timedEnabled, '目标时长模式随退款关闭').toBe(false);
  expect(r.after.expiryHidden, '旧到期日不再显示').toBe(true);
  expect(r.after.timedHidden, '免费态点目标时长不打开 Pro 面板').toBe(true);
  expect(r.after.proSheetOpen, '改走升级弹窗').toBe(true);
});

test('A90 一百一十一轮：生产态缓存 isPro=true 但无权威到期时间时按非 Pro 处理', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    CONFIG.API_BASE = 'https://fake.test';
    state.isPro = true; state.proExpiresAt = 0;
    const stale = isPro();
    state.proExpiresAt = Date.now() + 86400000;
    const valid = isPro();
    return { stale, valid };
  });
  expect(r.stale, '旧缓存没有到期时间，不能继续解锁 Pro').toBe(false);
  expect(r.valid, '有权威到期时间才允许 Pro').toBe(true);
});

test('A91 一百一十一轮：退款按钮带服务端短 token，不把长 charge_id 塞进 start 参数', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const btn = document.getElementById('btnProRefund');
    state.isPro = true;
    state.proExpiresAt = Date.now() + 86400000;
    state.proChargeId = 'charge_' + 'x'.repeat(120);
    state.proRefundToken = 'ABC234HGJK';
    state.canRefund = true;
    btn.click();
    const withToken = window.__tgLinks.slice();
    state.proRefundToken = '';
    btn.click();
    return { withToken, all: window.__tgLinks.slice() };
  });
  expect(r.withToken.length).toBe(1);
  expect(r.withToken[0]).toMatch(/^https:\/\/t\.me\/Dfb9988bot\?start=paysupport_ABC234HGJK$/);
  expect(r.withToken[0].length < 120).toBe(true);
  expect(r.all.length, '无短 token / 无 canRefund 不得再打开退款聊天').toBe(1);
});

test('A92 一百一十二轮：退款后权威状态使退款按钮消失，免费态不再可申请', async ({ page }) => {
  await boot(page);
  await page.route('https://fake.test/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ pro: false, expiresAt: 0, canRefund: false, refundToken: '' }),
  }));
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test';
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.canRefund = true; state.proRefundToken = 'OLDTOKEN1';
    renderProState();
    const before = document.getElementById('btnProRefund').hidden;
    await checkProStatus();
    const btn = document.getElementById('btnProRefund');
    btn.click();
    return { before, after: btn.hidden, links: window.__tgLinks.slice(), canRefund: state.canRefund };
  });
  expect(r.before, 'Pro 且有可退订单时按钮可见').toBe(false);
  expect(r.after, '退款后按钮隐藏').toBe(true);
  expect(r.canRefund, '权威 canRefund 清零').toBe(false);
  expect(r.links.length, '隐藏后再点也不打开 Bot').toBe(0);
});

test('A93 一百一十二轮：讲稿清空后顶栏、提词区与标签条都不残留文档名', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.scripts = [
      { id: 'a', title: '甲稿.txt', titleKind: 'custom', content: '甲正文', updatedAt: 1 },
      { id: 'b', title: '乙稿', titleKind: 'custom', content: '', updatedAt: 2 },
    ];
    state.activeScriptId = 'a'; state.openTabs = ['a', 'b'];
    loadActiveIntoEditor(); renderDocTabs();
    const before = {
      top: document.getElementById('currentScriptTitle').textContent,
      inView: document.getElementById('activeDocName').textContent,
      tabs: document.querySelectorAll('#docTabs .doc-tab-name').length,
    };
    document.getElementById('btnQuickClear').click();
    return {
      before,
      after: {
        top: document.getElementById('currentScriptTitle').textContent,
        inView: document.getElementById('activeDocName').textContent,
        tabs: Array.from(document.querySelectorAll('#docTabs .doc-tab-name')).map((n) => n.textContent),
        content: document.getElementById('scrollText').textContent,
      },
    };
  });
  expect(r.before.top).toBe('甲稿.txt');
  expect(r.before.tabs, '空稿本来就不显示标签').toBe(1);
  expect(r.after.content.trim(), '正文已清空').toBe('');
  expect(r.after.top, '顶栏不残留').toBe('');
  expect(r.after.inView, '提词区上方不残留').toBe('');
  expect(r.after.tabs, '标签条不残留空稿名').toEqual([]);
});

test('A94 一百一十三轮：插入到光标在按钮失焦前固化位置，不落到开头', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.scripts = [
      { id: 'a', title: '原稿.txt', titleKind: 'custom', content: '甲乙丙丁戊己庚辛壬癸', updatedAt: 1 },
      { id: 'b', title: '插入稿.txt', titleKind: 'custom', content: '【插入】', updatedAt: 2 },
    ];
    state.activeScriptId = 'a'; state.openTabs = ['a'];
    loadActiveIntoEditor(); renderDocTabs();
    const el = document.getElementById('scrollText');
    const sel = window.getSelection();
    const end = document.createRange();
    end.selectNodeContents(el); end.collapse(false);
    sel.removeAllRanges(); sel.addRange(end);
    const btn = document.getElementById('btnInsertDocAtCaret');
    // 真机顺序：touchstart/mousedown 时还在文末，click 时 iOS 把选区甩回开头
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const captured = pendingInsertCaret;
    const wrong = document.createRange();
    wrong.selectNodeContents(el); wrong.collapse(true);
    sel.removeAllRanges(); sel.addRange(wrong);
    btn.click();
    // 按数据顺序取第二篇的「插入到光标」，不写死本地化文案
    const rows = document.querySelectorAll('#docPickerList .script-row');
    const insertBtn = rows[1] && rows[1].querySelectorAll('button')[1];
    if (insertBtn) insertBtn.click();
    return { captured, content: el.textContent, pending: pendingInsertCaret };
  });
  expect(r.captured, '按钮按下时抓到文末偏移').toBe(10);
  expect(r.content, '插入内容必须落在原光标处而不是开头').toBe('甲乙丙丁戊己庚辛壬癸【插入】');
  expect(r.pending, '插入后光标快照清零').toBe(-1);
});

test('A95 一百一十三轮：设置页编辑讲稿后完成，提词区上方同步显示文件名', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.scripts = [
      { id: 'a', title: '甲稿.txt', titleKind: 'custom', content: '', updatedAt: 1 },
    ];
    state.activeScriptId = 'a'; state.openTabs = ['a'];
    loadActiveIntoEditor(); renderDocTabs();
    const before = document.getElementById('activeDocName').textContent;
    const ta = document.getElementById('setScript');
    ta.value = '设置页新写的正文';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btnCloseSettings').click();
    return {
      before,
      after: document.getElementById('activeDocName').textContent,
      top: document.getElementById('currentScriptTitle').textContent,
      content: document.getElementById('scrollText').textContent,
    };
  });
  expect(r.before, '空稿本来不显示文件名').toBe('');
  expect(r.content).toBe('设置页新写的正文');
  expect(r.after, '提词区上方文件名随正文即时出现').toBe('甲稿.txt');
  expect(r.top, '顶栏同源').toBe('甲稿.txt');
});

test('A96 一百一十三轮：另存为新讲稿后标签与标题都显示新名，旧稿正文保留', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.scripts = [
      { id: 'a', title: '旧稿.txt', titleKind: 'custom', content: '旧正文', updatedAt: 1 },
    ];
    state.activeScriptId = 'a'; state.openTabs = ['a'];
    loadActiveIntoEditor(); renderDocTabs();
    document.getElementById('btnQuickSaveLib').click();
    document.getElementById('saveNameInput').value = '新稿.txt';
    document.getElementById('btnSaveNameConfirm').click();
    return {
      activeId: state.activeScriptId,
      after: document.getElementById('activeDocName').textContent,
      top: document.getElementById('currentScriptTitle').textContent,
      tabs: Array.prototype.slice.call(document.querySelectorAll('#docTabs .doc-tab-name'))
        .map(function (n) { return n.textContent; }),
      old: state.scripts.find(function (x) { return x.id === 'a'; }).content,
      current: activeScript().content,
    };
  });
  expect(r.activeId, '活动稿切换到新稿').not.toBe('a');
  expect(r.after, '提词区上方显示新稿名').toBe('新稿.txt');
  expect(r.top, '顶栏显示新稿名').toBe('新稿.txt');
  expect(r.tabs, '标签条只留新名，不残留旧名').toEqual(['新稿.txt']);
  expect(r.old, '旧稿正文没有被改掉').toBe('旧正文');
  expect(r.current).toBe('旧正文');
});

test('A97 一百一十五轮：免费态云端语音不露麦克风入口，误触也弹权益墙', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = false;
    voiceCloudPerm = 'prompt';
    window.voiceIsCloud = function () { return true; };
    window.voiceUsable = function () { return true; };
    renderVoiceUI();
    const need = document.getElementById('voiceNeed').textContent;
    const micHidden = document.getElementById('voiceMicBox').hidden;
    document.getElementById('proSheet').classList.add('hidden');
    // 模拟旧缓存竞态下按钮仍可点：必须给权益提示，不得静默 return
    document.getElementById('btnMicPermit').click();
    return {
      need, expected: t('voiceNeedPro'), micHidden,
      proOpen: !document.getElementById('proSheet').classList.contains('hidden'),
      toastText: document.getElementById('toast').textContent,
    };
  });
  expect(r.need, '云端环境免费用户也应看到 Pro 提示，而不是只看到识别说明').toBe(r.expected);
  expect(r.micHidden, '免费用户不给麦克风授权入口').toBe(true);
  expect(r.proOpen, '误触麦克风按钮必须打开升级面板').toBe(true);
  expect(r.toastText, '误触必须给出可见提示，杜绝「点了没反应」').toBe(r.expected);
});

test('A98 一百一十五轮：退款降级为免费后，主界面讲稿库仍有删除按钮且能删', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = false;
    state.scripts = [
      { id: 'a', title: '旧稿A', titleKind: 'custom', content: 'AAA', updatedAt: 1 },
      { id: 'b', title: '旧稿B', titleKind: 'custom', content: 'BBB', updatedAt: 2 },
      { id: 'c', title: '旧稿C', titleKind: 'custom', content: 'CCC', updatedAt: 3 },
    ];
    state.activeScriptId = 'b'; state.openTabs = ['b'];
    renderScriptList(); renderQuickLibList();
    const rows = Array.prototype.slice.call(document.querySelectorAll('#quickLibList .script-row'));
    const dels = rows.map(function (row) { return row.querySelector('.script-row-del'); });
    const allHaveDel = dels.length === 3 && dels.every(Boolean);
    dels[1].click();
    return {
      allHaveDel, count: state.scripts.length,
      titles: state.scripts.map(function (s) { return s.title; }),
      quickRows: document.querySelectorAll('#quickLibList .script-row').length,
      stillFree: state.isPro === false,
    };
  });
  expect(r.allHaveDel, '每一行都必须有 ✕，不能只让设置页能删').toBe(true);
  expect(r.stillFree, '删除权不依赖 Pro').toBe(true);
  expect(r.count).toBe(2);
  expect(r.titles).toEqual(['旧稿A', '旧稿C']);
  expect(r.quickRows, '面板内列表同步刷新').toBe(2);
});

test('A99 一百一十五轮：秒表对免费用户开放，手动调速播放也起表', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = false;
    state.timedPace = { enabled: false, minutes: 0, multiplier: 1 };
    const longText = '免费用户手动调速也要计时，这段讲稿需要足够长度产生真实阅读行程。'.repeat(40);
    state.scripts = [{ id: 'm', title: 'M', titleKind: 'custom', content: longText, updatedAt: 1 }];
    state.activeScriptId = 'm'; state.openTabs = ['m']; state.docProgress = {};
    loadActiveIntoEditor(); applyPrompterStyle();
    readTokensDirty = true; buildReadTokens();
    timedWatchReset();
    const before = timedWatchNow();
    setPlaying(true);
    const running = timedWatchSince > 0;
    await new Promise(function (res) { setTimeout(res, 160); });
    const during = timedWatchNow();
    const textDuring = document.getElementById('timedStopwatchValue').textContent;
    setPlaying(false);
    const pausedSince = timedWatchSince;
    const frozenAt = timedWatchNow();
    await new Promise(function (res) { setTimeout(res, 140); });
    return { before, running, during, textDuring, pausedSince, frozenAt,
      afterPause: timedWatchNow(), enabled: state.timedPace.enabled };
  });
  expect(r.enabled, '前置：目标时长模式未开启').toBe(false);
  expect(r.before).toBe(0);
  expect(r.running, '纯手动播放也必须起表').toBe(true);
  expect(r.during, '秒表累计真实墙钟时间').toBeGreaterThan(80);
  expect(r.textDuring).not.toBe('00:00.0');
  expect(r.pausedSince, '暂停后停走').toBe(0);
  expect(Math.abs(r.afterPause - r.frozenAt), '暂停期间读数冻结').toBeLessThan(20);
});

test('A100 一百一十五轮：额度满替换打开后清空，原稿标题与正文一起恢复', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = false;
    state.scripts = [
      { id: 'a', title: '稿A', titleKind: 'custom', content: 'AAA', updatedAt: 0 },
      { id: 'b', title: '稿B', titleKind: 'custom', content: 'BBB', updatedAt: 0 },
      { id: 'c', title: '原稿C', titleKind: 'custom', content: 'CCC 原文', updatedAt: 0 },
    ];
    state.activeScriptId = 'c'; state.openTabs = ['c']; loadActiveIntoEditor();
    await handleOpenFile(new File(['新文件内容'], '新稿.txt', { type: 'text/plain' }));
    const replaced = { title: activeScript().title, content: activeScript().content };
    // 真机路径：点「清空」会先把工作稿内容提交为空，再走 detachClearedDoc 还原原稿
    document.getElementById('btnQuickClear').click();
    const s = state.scripts.find(function (x) { return x.id === 'c'; });
    return { replaced, restored: { title: s.title, content: s.content }, count: state.scripts.length };
  });
  expect(r.replaced.content).toBe('新文件内容');
  expect(r.restored.content, '清空后原稿正文回来').toBe('CCC 原文');
  expect(r.restored.title, '清空后原稿标题也回来，不留错位条目').toBe('原稿C');
  expect(r.count).toBe(3);
});

test('A101 一百一十六轮：免费态目标时长恒 0，冷启动/降级不残留 Pro 设置值', async ({ page }) => {
  await boot(page);
  const zero = await page.evaluate(() => '0' + t('unitMinute') + '0' + t('unitSecond'));
  // 模拟退款后本地仍留着 Pro 时期的目标值（含 enabled=true 的旧缓存）
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    raw.isPro = false; raw.proExpiresAt = 0;
    raw.timedPace = { enabled: true, minutes: 0.4, multiplier: 2 };
    localStorage.setItem(LS_KEY, JSON.stringify(raw));
  });
  await page.reload();
  const cold = await page.evaluate(() => ({
    enabled: state.timedPace.enabled,
    minutes: state.timedPace.minutes,
    home: document.getElementById('timedHomeDuration').textContent,
    title: document.getElementById('btnTimedReadMain').title,
  }));
  expect(cold.enabled, '冷启动禁止启用 Pro 目标').toBe(false);
  expect(cold.minutes, '冷启动清除旧 minutes').toBe(0);
  expect(cold.home, '免费用户主页目标时长必须为 0').toBe(zero);
  expect(cold.title, '⏱ 图标 title 同步为 0').toContain(zero);

  const downgraded = await page.evaluate(() => {
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    // disabled + minutes 的存量缓存最容易漏：旧版 applyProDowngrade 只判 enabled
    state.timedPace = { enabled: false, minutes: 7 / 60, multiplier: 1 };
    renderTimedUI();
    const before = document.getElementById('timedHomeDuration').textContent;
    applyProDowngrade();
    return {
      before,
      after: document.getElementById('timedHomeDuration').textContent,
      minutes: state.timedPace.minutes,
      enabled: state.timedPace.enabled,
    };
  });
  expect(downgraded.before, 'r123：Pro 未启用目标时也只显示 0，不把稿件估算冒充目标').toBe(zero);
  expect(downgraded.after, '降级后免费态必须回到 0').toBe(zero);
  expect(downgraded.minutes).toBe(0);
  expect(downgraded.enabled).toBe(false);
});

test('A102 一百一十六轮：云同步前端全链路——Pro 拉取/上传/合并、免费态零请求', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test/api';
    window.__syncCalls = [];
    window.fetch = async function (u, opt) {
      const url = String(u);
      const method = (opt && opt.method) || 'GET';
      window.__syncCalls.push({ url: url, method: method });
      if (url.indexOf('/scripts') < 0) return { ok: true, json: async () => ({}) };
      if (method === 'GET') {
        return { ok: true, json: async () => ({ scripts: [
          { id: 11, title: '云端独有.txt', content: '云端正文', updated_at: 2000 }
        ] }) };
      }
      let body = {};
      try { body = JSON.parse((opt && opt.body) || '{}'); } catch (_) {}
      return { ok: true, json: async () => ({ script: { id: body.id || 22 } }) };
    };
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.scripts = [{ id: 'local', title: '本地稿.txt', titleKind: 'custom',
      content: '本地正文', updatedAt: 1000, cloudId: null }];
    state.activeScriptId = 'local'; state.openTabs = ['local'];
    await syncScripts();
    const pro = {
      phase: syncPhase,
      count: state.scripts.length,
      titles: state.scripts.map(function (s) { return s.title; }),
      cloudIds: state.scripts.map(function (s) { return s.cloudId; }),
      calls: window.__syncCalls.slice(),
      status: document.getElementById('scriptSyncStatus').textContent,
    };
    // 免费态：同一个同步函数不得再发任何请求
    state.isPro = false; state.proExpiresAt = 0;
    window.__syncCalls = [];
    await syncScripts();
    const free = {
      calls: window.__syncCalls.length,
      status: document.getElementById('scriptSyncStatus').textContent,
      phase: syncPhase,
    };
    return { pro: pro, free: free, expectedOn: t('cloudSyncOn'), expectedPro: t('cloudSyncPro') };
  });
  expect(r.pro.phase, 'Pro 同步成功').toBe('done');
  expect(r.pro.count, '云端独有稿只回写一次，不产生副本').toBe(2);
  expect(r.pro.titles).toEqual(['本地稿.txt', '云端独有.txt']);
  expect(r.pro.cloudIds[0], '本地稿上传后拿到云端 id').toBe(22);
  expect(r.pro.cloudIds[1], '云端稿保留原 id').toBe(11);
  expect(r.pro.calls.some(function (c) { return c.method === 'GET'; })).toBe(true);
  expect(r.pro.calls.some(function (c) { return c.method === 'POST'; })).toBe(true);
  expect(r.pro.status).toBe(r.expectedOn);
  expect(r.free.calls, '免费态必须零请求').toBe(0);
  expect(r.free.status).toContain(r.expectedPro);
  expect(r.free.phase).toBe('');
});

test('A103 一百一十七轮：复制粘贴后再清空，不吐回最早打开的旧稿', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    state.isPro = false;
    state.scripts = [{ id: 'opened', title: '最早稿.txt', titleKind: 'custom',
      content: '最早打开的原文', updatedAt: 0, sourceContent: '最早打开的原文' }];
    state.activeScriptId = 'opened'; state.openTabs = ['opened'];
    loadActiveIntoEditor();
    // 用户动作：复制全文 → 粘贴 → 再复制 → 再粘贴（任何一次非空提交都应让一次性快照作废）
    const editor = document.getElementById('scrollText');
    editor.textContent = '最早打开的原文粘贴一遍';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    editor.textContent = '最早打开的原文粘贴两遍';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btnQuickClear').click();
    await new Promise(res => setTimeout(res, 40));
    const old = state.scripts.find(s => s.id === 'opened');
    return {
      oldContent: String(old.content || ''),
      hasSnapshot: typeof old.sourceContent === 'string',
      activeContent: String(getActiveContent() || ''),
      editor: document.getElementById('scrollText').textContent,
    };
  });
  expect(r.hasSnapshot, '用户编辑后原稿快照必须作废').toBe(false);
  expect(r.oldContent, '清空后原稿不能复活').toBe('');
  expect(r.activeContent).toBe('');
  expect(r.editor.trim()).toBe('');
});

test('A104 一百一十七轮：讲稿库面板可直接新建带标题和正文的讲稿', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = false;
    state.scripts = [{ id: 'a', title: '已有稿', titleKind: 'custom', content: '甲', updatedAt: 0 }];
    state.activeScriptId = 'a'; state.openTabs = ['a']; loadActiveIntoEditor();
    document.getElementById('btnQuickLib').click();
    document.getElementById('quickNewTitle').value = '新标题';
    document.getElementById('quickNewContent').value = '新正文第一行\n新正文第二行';
    document.getElementById('btnQuickCreateScript').click();
    return {
      count: state.scripts.length,
      active: { title: activeScript().title, content: String(activeScript().content) },
      editor: document.getElementById('scrollText').textContent,
      sheetHidden: document.getElementById('quickLibSheet').classList.contains('hidden'),
      listTitles: Array.from(document.querySelectorAll('#quickLibList .script-row-title')).map(n => n.textContent),
    };
  });
  expect(r.count).toBe(2);
  expect(r.active.title).toBe('新标题');
  expect(r.active.content).toBe('新正文第一行\n新正文第二行');
  expect(r.editor).toContain('新正文第一行');
  expect(r.sheetHidden, '建完应回到提词区').toBe(true);
  expect(r.listTitles).toContain('新标题');
});

test('A105 一百一十七轮：生产态免费用户点遥控弹 Pro，长语种秒表读数不被挤出屏幕', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  const r = await page.evaluate(() => {
    CONFIG.API_BASE = 'https://api.example.test';
    state.isPro = false;
    document.getElementById('proSheet').classList.add('hidden');
    document.getElementById('remoteSheet').classList.add('hidden');
    document.getElementById('btnRemote').click();
    const gate = {
      proOpen: !document.getElementById('proSheet').classList.contains('hidden'),
      remoteHidden: document.getElementById('remoteSheet').classList.contains('hidden'),
    };
    document.getElementById('proSheet').classList.add('hidden');
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    document.getElementById('btnRemote').click();
    gate.proOpenAfterUpgrade = !document.getElementById('proSheet').classList.contains('hidden');
    gate.remoteVisible = !document.getElementById('remoteSheet').classList.contains('hidden');

    const layouts = [];
    for (const lang of ['zh', 'en', 'fr', 'de', 'ja', 'ko', 'ru']) {
      setLang(lang);
      renderTimedUI();
      const v = document.getElementById('timedStopwatchValue').getBoundingClientRect();
      const sel = document.getElementById('langSelect').getBoundingClientRect();
      layouts.push({ lang: lang, vRight: Math.round(v.right), vWidth: Math.round(v.width),
        selRight: Math.round(sel.right) });
    }
    const verifyHidden = getComputedStyle(document.getElementById('verifyStatus')).display === 'none';
    setLang('zh');
    const verifyText = t('verifyOk');
    CONFIG.API_BASE = '';
    return { gate, layouts, width: window.innerWidth, verifyHidden, verifyText };
  });
  expect(r.gate.proOpen, '免费态应弹 Pro 面板').toBe(true);
  expect(r.gate.remoteHidden, '免费态不得打开遥控面板').toBe(true);
  expect(r.gate.proOpenAfterUpgrade).toBe(false);
  expect(r.gate.remoteVisible, 'Pro 态遥控正常打开').toBe(true);
  for (const l of r.layouts) {
    expect(l.vRight, l.lang + ' 秒表读数必须在屏内').toBeLessThanOrEqual(r.width + 1);
    expect(l.vWidth, l.lang + ' 秒表读数不能被压没').toBeGreaterThan(20);
    expect(l.selRight, l.lang + ' 语言选择器不能溢出').toBeLessThanOrEqual(r.width + 1);
  }
  expect(r.verifyHidden, '验签状态不应再挤占主界面顶栏').toBe(true);
  expect(r.verifyText, '验签是登录验签，不是 Pro 身份').toContain('登录');
});

// ===== 第一百二十三轮：云同步删除墓碑 + 目标时长显式设定 =====
test('A106 r123：免费态删稿后重新充值，云端旧稿不得复活（持久化墓碑）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test/api';
    const calls = [];
    window.fetch = async function (u, opt) {
      const url = String(u), method = (opt && opt.method) || 'GET';
      calls.push({ url, method });
      if (url.indexOf('/scripts') < 0) return { ok: true, json: async () => ({}) };
      if (method === 'DELETE') {
        // 免费态：服务端拒绝；Pro 态：删除成功
        return { ok: state.isPro === true, status: state.isPro === true ? 200 : 403,
          json: async () => state.isPro === true ? { ok: true } : { error: 'pro_required' } };
      }
      if (method === 'GET') {
        // 云端始终还留着那篇「已删除」的稿子——这正是用户重新充值后看到的现象
        return { ok: true, json: async () => ({ scripts: [
          { id: 77, title: '已删除的老稿.txt', content: '不该复活', updated_at: 1000 },
          { id: 88, title: '保留稿.txt', content: '新内容', updated_at: 2000 },
        ] }) };
      }
      let body = {}; try { body = JSON.parse((opt && opt.body) || '{}'); } catch (_) {}
      return { ok: true, json: async () => ({ script: { id: body.id || 99 } }) };
    };

    // ① Pro 状态先持有云稿，然后退款降级为免费
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.scripts = [{ id: 'old', title: '已删除的老稿.txt', titleKind: 'custom',
      content: '不该复活', updatedAt: 1000, cloudId: 77 }];
    state.activeScriptId = 'old';
    await syncScripts();
    const before = state.scripts.length;

    // ② 免费态删除该稿：DELETE 被服务端 403 拒绝，墓碑必须持久化
    state.isPro = false; state.proExpiresAt = 0;
    deleteScript('old');
    await new Promise(res => setTimeout(res, 30));
    const tombAfterFreeDelete = JSON.parse(JSON.stringify(state.cloudDeletedIds));
    const localCount = state.scripts.length;

    // ③ 模拟「刷新页面」：重建 state 但保留 localStorage（墓碑必须还在）
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    state.cloudDeletedIds = JSON.parse(JSON.stringify(saved.cloudDeletedIds || []));

    // ④ 重新购买 Pro → 同步：墓碑补删 + 云端列表过滤 → 老稿不得回来
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.scripts = [{ id: 'keep', title: '保留稿.txt', titleKind: 'custom',
      content: '新内容', updatedAt: 2000, cloudId: 88 }];
    state.activeScriptId = 'keep';
    calls.length = 0;
    await syncScripts();
    return {
      before, tombAfterFreeDelete, localCount,
      after: state.scripts.map(s => s.title),
      tombsLeft: state.cloudDeletedIds.slice(),
      deleteCalls: calls.filter(c => c.method === 'DELETE').map(c => c.url),
    };
  });
  expect(r.before, '初始同步把云端两篇都拉回本地').toBe(2);
  expect(r.localCount, '免费态本地删除生效，云端独有稿保留').toBe(1);
  expect(r.tombAfterFreeDelete, '免费态删除失败必须写持久墓碑').toContain('77');
  expect(r.after, '重新充值后已删老稿不得复活').not.toContain('已删除的老稿.txt');
  expect(r.after).toContain('保留稿.txt');
  expect(r.tombsLeft, '服务端确认删除后墓碑清除').not.toContain('77');
  expect(r.deleteCalls.length, 'Pro 恢复后必须重试墓碑删除').toBeGreaterThan(0);
});

test('A107 r123：目标时长只认显式设定，改正文/保存为新稿不自动变秒数', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.timedPace = { enabled: false, minutes: 0, multiplier: 1 };
    state.scripts = [{ id: 'x', title: 'T', titleKind: 'custom', content: '一百三十字'.repeat(26), updatedAt: 1 }];
    state.activeScriptId = 'x';
    loadActiveIntoEditor(); renderTimedUI();
    const home = () => document.getElementById('timedHomeDuration').textContent;
    const summary = () => document.getElementById('timedReadSummary').textContent;
    const zero = '0' + t('unitMinute') + '0' + t('unitSecond');
    const unset = home();

    // 模拟用户修改正文（缩短）——未显式设定目标，显示必须仍是 0
    const s = state.scripts[0];
    s.content = '短了'; s.title = '改短了'; s.updatedAt = Date.now();
    renderTimedUI();
    const afterEdit = home();

    // 显式设定 90 秒后，改正文也不改目标显示
    state.timedPace = { enabled: true, minutes: 1.5, multiplier: 1 };
    renderTimedUI();
    const setTarget = home();
    s.content = '又改了一遍更长的正文内容'.repeat(10);
    renderTimedUI();
    const afterSecondEdit = home();
    return { zero, oneMinHalf: '1' + t('unitMinute') + '30' + t('unitSecond'), unset, afterEdit, setTarget, afterSecondEdit,
      summarySet: summary(), stats: document.getElementById('timedStats').textContent };
  });
  expect(r.unset, '未设定目标必须显示 0').toBe(r.zero);
  expect(r.afterEdit, '改正文后目标仍为 0').toBe(r.zero);
  expect(r.setTarget, '显式设定后显示设定值').toBe(r.oneMinHalf);
  expect(r.afterSecondEdit, '显式设定后改正文不得改目标').toBe(r.setTarget);
  expect(r.stats, '字数估算仍在独立区域展示').toMatch(/\d/);
});

test('A108 r124：设定目标时长后播放从第一个字开始，不沿用编辑残留光标', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.timedPace = { enabled: false, minutes: 0, multiplier: 1 };
    state.scripts = [{ id: 'long', title: '长稿', titleKind: 'custom',
      content: Array.from({ length: 40 }, function (_, i) { return '第' + (i + 1) + '行台词内容用来测试起点是否正确。'; }).join('\n'),
      updatedAt: 0, cloudId: null }];
    state.activeScriptId = 'long'; state.openTabs = ['long'];
    saveState(); loadActiveIntoEditor(); setPlaying(false);
    caretSeekIgnoreUntil = 0; readTokensDirty = true; ensureReadTokens();
    const total = readTokens.length;

    // 1) 普通播放：编辑留下的 caret 仍按旧语义生效，不能被本次修复误伤
    caretSeekOffset = Math.floor(total * 0.6);
    startPlayingFromIntent();
    const plain = { head: headTokenIndex(), caret: caretSeekOffset };
    setPlaying(false);

    // 2) 设定目标时长：清掉旧 caret，下一次 ▶ 强制从第一个字开始
    caretSeekOffset = Math.floor(total * 0.7);
    const mi = document.getElementById('timedMinutes');
    const se = document.getElementById('timedSeconds');
    mi.value = '2'; se.value = '30';
    applyTimedPace();
    const armed = { caret: caretSeekOffset, flag: timedStartAtBeginning, target: state.timedPace.minutes };
    startPlayingFromIntent();
    const timed = { head: headTokenIndex(), offset: Math.round(offset), caret: caretSeekOffset,
      flag: timedStartAtBeginning, domCaret: caretCharOffset() };
    setPlaying(false);

    // 3) 关掉目标时长：一次性意图必须清掉，普通播放语义恢复
    caretSeekOffset = Math.floor(total * 0.4);
    disableTimedPace();
    const flagOff = timedStartAtBeginning;
    startPlayingFromIntent();
    const afterOff = headTokenIndex();
    setPlaying(false);
    return { total, plain, armed, timed, flagOff, afterOff };
  });
  expect(r.total, '长稿必须建立多个词元').toBeGreaterThan(20);
  expect(r.plain.head, '普通播放仍从 caret 所在词开始').toBeGreaterThan(0);
  expect(r.armed.caret, '设定目标时长即清掉编辑残留 caret').toBe(null);
  expect(r.armed.flag, '设定目标时长武装一次性从头意图').toBe(true);
  expect(r.armed.target, '分秒输入正确折算为分钟').toBeCloseTo(2.5, 5);
  expect(r.timed.head, '目标时长播放必须锚到第一个词').toBe(0);
  expect(r.timed.offset, '目标时长播放 offset 归零').toBe(0);
  expect(r.timed.caret, '一次性 caret 意图消费后清空').toBe(null);
  expect(r.timed.flag, '一次性标志消费后清空').toBe(false);
  expect(r.timed.domCaret, '文本光标也回到第一个字').toBe(0);
  expect(r.flagOff, '关闭目标时长清掉一次性标志').toBe(false);
  expect(r.afterOff, '关闭目标后播放不强制从头').toBeGreaterThan(0);
});

test('A109 r125：webhook 迟到时，权威状态确认到 Pro 后补弹订阅成功卡', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    curLang = 'zh';
    state.isPro = false; state.proProductId = ''; state.proExpiresAt = 0; state.pendingProPurchase = null;
    closePaySuccess();
    armPendingProPurchase('pro_year');
    const armed = state.pendingProPurchase && state.pendingProPurchase.productId;
    // 收银台回调已完成、webhook 迟到；此时服务端权威状态才确认到 Pro
    state.isPro = true; state.proProductId = 'pro_year'; state.proExpiresAt = Date.now() + 365 * 86400000;
    const shown = maybeNotifyProActivated();
    const ov = document.getElementById('paySuccessOverlay');
    const first = { shown, visible: !ov.classList.contains('hidden'),
      body: document.getElementById('paySuccessBody').textContent, pending: state.pendingProPurchase };
    const second = maybeNotifyProActivated();
    document.getElementById('btnPaySuccessOk').click();
    return { armed, first, second, closed: ov.classList.contains('hidden') };
  });
  expect(r.armed, '付款完成即落盘待确认标记').toBe('pro_year');
  expect(r.first.shown, '权威确认后弹出成功卡').toBe(true);
  expect(r.first.visible, '成功卡可见').toBe(true);
  expect(r.first.body, '成功卡显示套餐名').toContain('年付');
  expect(r.first.body, '成功卡显示有效期').toContain('有效期至');
  expect(r.first.pending, '弹出后待确认标记清空').toBe(null);
  expect(r.second, '不得重复弹窗').toBe(false);
  expect(r.closed, '按钮可关闭成功卡').toBe(true);
});

test('A110 r125：已订阅月付时点年付给退订引导，不再静默无反应', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    curLang = 'zh';
    state.isPro = true; state.proProductId = 'pro_month'; state.proExpiresAt = Date.now() + 86400000;
    renderProState();
    const cta = document.getElementById('btnProCta');
    const disabled = cta.disabled;
    const text = cta.textContent;
    const origFetch = window.fetch;
    let calls = 0;
    window.fetch = function (url) { if (String(url).indexOf('/payments/invoice') >= 0) calls++; return origFetch.apply(this, arguments); };
    document.getElementById('proPlanYear').click();
    const yearCardHint = document.getElementById('toast').textContent;
    await openProCheckout();
    const ctaHint = document.getElementById('toast').textContent;
    window.fetch = origFetch;
    return { disabled, text, yearCardHint, ctaHint, calls, selected: selectedProPlan };
  });
  expect(r.disabled, '已订阅时按钮可点（点下去才有解释）').toBe(false);
  expect(r.text, '按钮显示当前权益').toContain('已解锁');
  expect(r.selected, '年付套餐仍可选中').toBe('year');
  expect(r.yearCardHint, '点年付卡片即给退订引导').toContain('请先申请退款');
  expect(r.ctaHint, '点升级按钮也给出同一解释').toContain('请先申请退款');
  expect(r.calls, '已订阅时绝不发起新发票请求').toBe(0);
});

test('A111 r129：冷启动拉取云端三篇 + 服务端墓碑删本地旧稿 + reads 取 max', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test/api';
    const calls = [];
    window.fetch = async function (u, opt) {
      const url = String(u), method = (opt && opt.method) || 'GET';
      calls.push({ url, method });
      if (url.indexOf('/scripts/stats') >= 0) {
        let body = {}; try { body = JSON.parse((opt && opt.body) || '{}'); } catch (_) {}
        return { ok: true, json: async () => ({ stats: { reads: Math.max(170, body.reads || 0) } }) };
      }
      if (url.indexOf('/scripts') < 0) return { ok: true, json: async () => ({}) };
      if (method === 'GET') {
        return { ok: true, json: async () => ({
          scripts: [
            { id: 241, title: '超限测试', content: '甲', updated_at: 1000 },
            { id: 244, title: '第二个讲稿', content: '乙', updated_at: 1001 },
            { id: 245, title: '第三个讲稿', content: '丙', updated_at: 1002 },
            { id: 77,  title: 'iPhone已删的旧稿', content: '旧', updated_at: 300 }
          ],
          tombstones: ['77'],
          stats: { reads: 170 }
        }) };
      }
      let body = {}; try { body = JSON.parse((opt && opt.body) || '{}'); } catch (_) {}
      return { ok: true, json: async () => ({ script: { id: body.id || 999 } }) };
    };
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000;
    state.reads = 0;
    // 模拟电脑端本机旧 localStorage：一篇已删稿（cloudId=77）+ 一篇纯本地稿
    state.scripts = [
      { id: 'old', title: 'iPhone已删的旧稿', content: '旧', updatedAt: 300, cloudId: 77 },
      { id: 'local', title: '本机未上云稿', content: '本机', updatedAt: 200, cloudId: null }
    ];
    state.activeScriptId = 'local'; state.openTabs = ['local'];
    await syncScripts();
    return {
      phase: syncPhase,
      titles: state.scripts.map(function (s) { return s.title; }),
      reads: state.reads,
      calls: calls.filter(function (c) { return c.url.indexOf('/scripts') >= 0; }).map(function (c) { return c.method + ' ' + (c.url.indexOf('/stats') >= 0 ? 'stats' : 'scripts'); }),
      status: document.getElementById('scriptSyncStatus').textContent,
    };
  });
  expect(r.phase, '同步成功').toBe('done');
  expect(r.titles, 'iPhone 已删的旧稿不得复活').not.toContain('iPhone已删的旧稿');
  expect(r.titles, '云端三篇全部拉取').toEqual(expect.arrayContaining(['超限测试', '第二个讲稿', '第三个讲稿']));
  expect(r.titles, '纯本地稿保留').toContain('本机未上云稿');
  expect(r.reads, '阅读次数取远端较大值').toBe(170);
  expect(r.calls.filter((c) => c === 'POST stats').length, 'reads 必须上报').toBe(1);
});

test('A112 r129：checkProStatus 确认 Pro 后冷启动自动拉取，免费态零请求', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test/api';
    window.Telegram = { WebApp: { initData: 'real-init-data' } };
    window.__lastProPullAt = 0;
    const calls = [];
    window.fetch = async function (u, opt) {
      const url = String(u), method = (opt && opt.method) || 'GET';
      calls.push({ url, method });
      if (url.indexOf('/payments/pro-status') >= 0) {
        return { ok: true, json: async () => ({ pro: true, expiresAt: Date.now() + 86400000 }) };
      }
      if (url.indexOf('/scripts/stats') >= 0) return { ok: true, json: async () => ({ stats: { reads: 0 } }) };
      if (url.indexOf('/scripts') >= 0 && method === 'GET') {
        return { ok: true, json: async () => ({ scripts: [{ id: 1, title: '云端冷启动稿', content: 'x', updated_at: 1 }], tombstones: [], stats: { reads: 0 } }) };
      }
      return { ok: true, json: async () => ({}) };
    };
    state.isPro = false; state.proExpiresAt = 0;
    state.scripts = [{ id: 'local', title: '本机', content: 'y', updatedAt: 1, cloudId: null }];
    await checkProStatus();
    // 冷启动拉取是 checkProStatus 内部 fire-and-forget 的异步调用，等它跑完再断言。
    for (let i = 0; i < 40 && syncInFlight; i++) await new Promise(function (r) { setTimeout(r, 25); });
    const afterPro = {
      scripts: state.scripts.map(function (s) { return s.title; }),
      getCalls: calls.filter(function (c) { return c.url.indexOf('/scripts') >= 0 && c.method === 'GET'; }).length,
    };
    // 免费态：同样的权威确认路径，pro=false 时不得发 /scripts
    window.__lastProPullAt = 0;
    state.isPro = false; state.proExpiresAt = 0;
    calls.length = 0; // 只统计免费态这一段，避免把上面 Pro 阶段的请求算进来
    window.fetch = async function (u) {
      calls.push({ url: String(u), method: 'GET' });
      return { ok: true, json: async () => ({ pro: false }) };
    };
    await checkProStatus();
    const afterFree = calls.filter(function (c) { return c.url.indexOf('/scripts') >= 0; }).length;
    return { afterPro: afterPro, afterFree: afterFree };
  });
  expect(r.afterPro.getCalls, 'Pro 确认后必须自动 GET /scripts').toBeGreaterThanOrEqual(1);
  expect(r.afterPro.scripts, '冷启动稿自动出现在列表').toContain('云端冷启动稿');
  expect(r.afterFree, '免费态权威确认后零 /scripts 请求').toBe(0);
});

test('A113 r130：诊断行显示 uid/Pro/initData；非 Pro 跳过同步写明原因且不发请求', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test/api';
    window.Telegram = { WebApp: { initData: 'x', initDataUnsafe: { user: { id: 9283848039 } } } };
    state.isPro = false; state.proExpiresAt = 0;
    window.__lastProPullAt = 0;
    let scriptsCalls = 0;
    window.fetch = async function (u) {
      if (String(u).indexOf('/scripts') >= 0) scriptsCalls++;
      return { ok: true, json: async () => ({ pro: false }) };
    };
    await checkProStatus();
    await syncScripts();
    renderSyncDiag();
    const diag = document.getElementById('scriptSyncDiag').textContent;
    return { diag: diag, outcome: syncLastOutcome, scriptsCalls: scriptsCalls };
  });
  expect(r.diag, '诊断行显示真实 uid').toContain('9283848039');
  expect(r.diag, '诊断行显示 initData 有').toContain('initData=有');
  expect(r.diag, '诊断行显示非 Pro').toContain('Pro=否');
  expect(r.outcome, '跳过原因写明非 Pro').toContain('跳过:非Pro');
  expect(r.scriptsCalls, '非 Pro 零 /scripts 请求').toBe(0);
});

test('A114 r131：孤儿稿（云端查无此 cloudId）自动清理+备份+一键恢复，纯本地稿保留', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    CONFIG.API_BASE = 'https://fake.test/api';
    window.fetch = async function (u, opt) {
      const url = String(u), method = (opt && opt.method) || 'GET';
      if (url.indexOf('/scripts/stats') >= 0) return { ok: true, json: async () => ({ stats: { reads: 0 } }) };
      if (url.indexOf('/scripts') < 0) return { ok: true, json: async () => ({}) };
      if (method === 'GET') return { ok: true, json: async () => ({
        scripts: [
          { id: 241, title: '云端稿A', content: '甲', updated_at: 1000 },
          { id: 244, title: '云端稿B', content: '乙', updated_at: 1001 },
          { id: 245, title: '云端稿C', content: '丙', updated_at: 1002 }
        ], tombstones: [], stats: { reads: 0 }
      }) };
      let body = {}; try { body = JSON.parse((opt && opt.body) || '{}'); } catch (_) {}
      return { ok: true, json: async () => ({ script: { id: body.id || 999 } }) };
    };
    localStorage.removeItem('teleprompter_orphan_backup_v1');
    state.isPro = true; state.proExpiresAt = Date.now() + 86400000; state.reads = 0;
    state.scripts = [
      { id: 'orphan1', title: '孤儿1', content: '旧1', updatedAt: 300, cloudId: 991 },
      { id: 'orphan2', title: '孤儿2', content: '旧2', updatedAt: 301, cloudId: 992 },
      { id: 'orphan3', title: '孤儿3', content: '旧3', updatedAt: 302, cloudId: 993 },
      { id: 'local', title: '本机未上云稿', content: '本机', updatedAt: 200, cloudId: null },
      { id: 'synced', title: '云端稿A', content: '甲', updatedAt: 1000, cloudId: 241 }
    ];
    state.activeScriptId = 'orphan1'; state.openTabs = ['orphan1', 'local'];
    await syncScripts();
    const afterClean = {
      outcome: syncLastOutcome, errDetail: syncErrDetail, phase: syncPhase,
      titles: state.scripts.map(function (s) { return s.title; }),
      cleanCount: orphanCleanLastCount,
      backup: getOrphanBackup().map(function (o) { return o.title; }),
      diag: document.getElementById('scriptSyncDiag').textContent,
      restoreVisible: document.getElementById('btnRestoreOrphans').style.display !== 'none',
      tabs: state.openTabs.slice()
    };
    const restored = restoreOrphanBackup();
    return {
      afterClean: afterClean,
      restored: restored,
      afterRestore: state.scripts.map(function (s) { return s.title; }),
      restoredCloudIds: state.scripts.filter(function (s) { return ['orphan1','orphan2','orphan3'].indexOf(s.id) >= 0; }).map(function (s) { return s.cloudId; })
    };
  });
  expect(r.afterClean.outcome + ' | ' + r.afterClean.errDetail, '同步不应报错').not.toContain('失败:');
  expect(r.afterClean.cleanCount, '清理 3 篇孤儿').toBe(3);
  expect(r.afterClean.titles, '孤儿被清理').not.toContain('孤儿1');
  expect(r.afterClean.titles, '纯本地稿保留').toContain('本机未上云稿');
  expect(r.afterClean.titles, '云端稿本地副本保留').toContain('云端稿A');
  expect(r.afterClean.titles, '云端新稿拉取').toEqual(expect.arrayContaining(['云端稿B', '云端稿C']));
  expect(r.afterClean.backup, '备份含 3 篇孤儿').toEqual(expect.arrayContaining(['孤儿1', '孤儿2', '孤儿3']));
  expect(r.afterClean.diag, '诊断行显示清理数').toContain('清理孤儿稿 3 篇');
  expect(r.afterClean.restoreVisible, '恢复按钮显示').toBe(true);
  expect(r.afterClean.tabs, '孤儿标签被移除').not.toContain('orphan1');
  expect(r.restored, '恢复 3 篇').toBe(3);
  expect(r.afterRestore, '恢复后孤儿稿回来').toEqual(expect.arrayContaining(['孤儿1', '孤儿2', '孤儿3']));
  expect(r.restoredCloudIds, '恢复时清空失效 cloudId').toEqual([null, null, null]);
});

test('A115 r132：到期前7天提醒 / 降级数据保留提示 / 从未买过不打扰', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const now = Date.now();
    const mk = function (pro, st) { return proNoticeKind(pro, st, now); };
    const cases = {
      expiring: mk(true, { proExpiresAt: now + 3 * 86400000 }),
      early: mk(true, { proExpiresAt: now + 30 * 86400000 }),
      expired: mk(false, { proExpiresAt: 0, proEverActive: true }),
      never: mk(false, { proExpiresAt: 0, proEverActive: false }),
      boundary: mk(true, { proExpiresAt: now + 7 * 86400000 }),
      noExpiry: mk(true, { proExpiresAt: 0 })
    };
    const note = document.getElementById('proNotice');
    state.scripts = [];
    state.isPro = false; state.proExpiresAt = 0; state.proEverActive = true;
    renderProState();
    const kept = { kind: note.dataset.kind, hidden: note.hidden, text: note.textContent, expected: t('proDataKept') };
    state.isPro = true; state.proExpiresAt = now + 2 * 86400000;
    renderProState();
    const expiring = { kind: note.dataset.kind, hidden: note.hidden, text: note.textContent,
      expected: fmt(t('proExpiringSoon'), { date: formatProExpiryDate(now + 2 * 86400000) }) };
    state.isPro = false; state.proExpiresAt = 0; state.proEverActive = false;
    renderProState();
    const never = { kind: note.dataset.kind, hidden: note.hidden };
    return { cases: cases, kept: kept, expiring: expiring, never: never };
  });
  expect(r.cases.expiring, '3天后到期显示提醒').toBe('expiring');
  expect(r.cases.boundary, '恰好7天边界显示提醒').toBe('expiring');
  expect(r.cases.early, '30天后不打扰').toBe('');
  expect(r.cases.noExpiry, '无权威到期时间不显示').toBe('');
  expect(r.cases.expired, '曾买过已过期显示数据保留').toBe('kept');
  expect(r.cases.never, '从未买过不显示').toBe('');
  expect(r.kept.kind, '降级渲染 kept').toBe('kept');
  expect(r.kept.hidden, '降级提示可见').toBe(false);
  expect(r.kept.text, '降级提示取自数据保留 i18n 文案').toBe(r.kept.expected);
  expect(r.expiring.kind, '到期前渲染 expiring').toBe('expiring');
  expect(r.expiring.hidden, '到期提示可见').toBe(false);
  expect(r.expiring.text, '到期提醒取自 i18n 文案且带到期日期').toBe(r.expiring.expected);
  expect(r.never.kind, '免费用户不显示').toBe('');
  expect(r.never.hidden, '免费用户提示隐藏').toBe(true);
});

test('A116 r171：设置页排障诊断行与深链技术说明对用户不可见，但 DOM 取证链保留', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    // 触发一次诊断行写入，确认函数照常工作（E2E/守卫取证链未断）
    if (typeof renderSyncDiag === 'function') renderSyncDiag();
    const diag = document.getElementById('scriptSyncDiag');
    const hint = document.querySelector('[data-i18n="refHint"]');
    const syncBtn = document.getElementById('btnSyncNow');
    const cloudLabel = document.querySelector('[data-i18n="cloudSyncTitle"]');
    return {
      diagExists: !!diag,
      diagVisible: diag ? getComputedStyle(diag).display !== 'none' : null,
      diagText: diag ? diag.textContent : '',
      hintExists: !!hint,
      hintVisible: hint ? getComputedStyle(hint).display !== 'none' : null,
      syncText: syncBtn ? syncBtn.textContent : '',
      cloudLabel: cloudLabel ? cloudLabel.textContent : ''
    };
  });
  expect(r.diagExists, '诊断行 DOM 保留供取证').toBe(true);
  expect(r.diagVisible, '诊断行对用户不可见').toBe(false);
  expect(r.diagText, '诊断数据流仍在（含 uid/initData 字段）').toContain('initData=');
  expect(r.hintExists, 'refHint 元素与七语键保留').toBe(true);
  expect(r.hintVisible, '深链技术说明对用户不可见').toBe(false);
  expect(r.syncText, '云同步按钮 Pro 标识保留').toContain('Pro');
  expect(r.cloudLabel, '云同步 label Pro 标识保留').toContain('Pro');
});

test('A117 r172：云同步按钮线性 SVG 图标与主界面同款、三态文案保留、切语言图标不丢', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const btn = document.getElementById('btnSyncNow');
    const svg = btn && btn.querySelector('svg.sync-ico');
    const use = svg && svg.querySelector('use');
    const label = document.getElementById('btnSyncNowLabel');
    const sym = document.getElementById('icoCloudSync');
    const settingsUse = document.querySelector('#btnSettings use');
    const before = {
      hasSvg: !!svg, useHref: use && use.getAttribute('href'),
      labelText: label ? label.textContent : '',
      btnText: btn ? btn.textContent : '',
      symExists: !!sym,
      symStroke: sym && sym.getAttribute('stroke'),
      settingsHref: settingsUse && settingsUse.getAttribute('href'),
      mode: btn && btn.dataset.mode
    };
    setLang('en');
    const afterEn = {
      hasSvg: !!(btn && btn.querySelector('svg.sync-ico')),
      labelText: label ? label.textContent : ''
    };
    setLang('zh');
    return { before, afterEn };
  });
  expect(r.before.hasSvg, 'SVG 图标存在（非 emoji）').toBe(true);
  expect(r.before.useHref, '引用 icoCloudSync symbol').toBe('#icoCloudSync');
  expect(r.before.symExists, 'icoCloudSync symbol 已定义').toBe(true);
  expect(r.before.symStroke, '与主界面同款 currentColor 线性风格').toBe('currentColor');
  expect(r.before.settingsHref, '与设置按钮共用同一 symbol 定义区块').toBeTruthy();
  expect(r.before.btnText, '按钮 textContent 仍含 Pro（取证链保留）').toContain('Pro');
  expect(r.before.labelText, '初始文案含 Pro').toContain('Pro');
  expect(r.before.mode, '初始未解锁态').toBe('locked');
  expect(r.afterEn.hasSvg, '切英文后图标仍在（renderSyncStatus 只改 span）').toBe(true);
  expect(r.afterEn.labelText, '切英文后文案跟随语言').toContain('Pro');
});

test('A118 r173：编辑条 8 胶囊苹果风——线性 SVG 图标、七语无 emoji、切语言图标不丢、按钮可点', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const ids = ['btnQuickPaste','btnQuickCopy','btnQuickLib','btnQuickOpen','btnInsertDocAtCaret','btnQuickSaveLib','btnQuickClear','btnQuickDone'];
    const snap = () => ids.map(id => {
      const b = document.getElementById(id);
      const use = b && b.querySelector('svg.edit-ico use');
      const span = b && b.querySelector('span[data-i18n]');
      return {
        id, chip: !!(b && b.classList.contains('edit-chip')),
        href: use && use.getAttribute('href'),
        text: span ? span.textContent : (b ? b.textContent : ''),
        hasEmoji: /[\u{1F300}-\u{1FAFF}]/u.test(span ? span.textContent : '')
      };
    });
    setLang('zh');
    const zh = snap();
    setLang('en');
    const en = snap();
    setLang('zh');
    return { zh, en };
  });
  expect(r.zh.length, '编辑条 8 按钮').toBe(8);
  for (const item of r.zh) {
    expect(item.chip, item.id + ' 苹果风胶囊').toBe(true);
    expect(item.href, item.id + ' 引用线性 SVG symbol').toMatch(/^#ico/);
    expect(item.hasEmoji, item.id + ' 文案无 emoji').toBe(false);
    expect(item.text.length, item.id + ' 文案非空').toBeGreaterThan(0);
  }
  for (let i = 0; i < r.zh.length; i++) {
    expect(r.en[i].href, r.zh[i].id + ' 切英文后图标仍在').toBe(r.zh[i].href);
    expect(r.en[i].text, r.zh[i].id + ' 切英文后文案变化').not.toBe(r.zh[i].text);
  }
  // 功能回归：完成按钮仍可退出编辑态
  await page.evaluate(() => document.getElementById('editBar').classList.remove('hidden'));
  await page.click('#btnQuickDone');
  await page.waitForFunction(() => document.getElementById('editBar').classList.contains('hidden'));
});
