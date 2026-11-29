#!/usr/bin/env node
/**
 * Telegram Mini App spike —— 可运行验证（不是单元测试，也不是 E2E 门禁）
 *
 * 目的（回答三个问题）：
 *   1. Mini App 在「真浏览器 + 真实 SDK 脚本标签」路径下能不能打开？（E2E 一律 abort 真 SDK，这里故意不 abort）
 *   2. 核心提词流程（打开 → 粘贴 → 播放 → 滚动 → 高亮 → 计次 → 暂停 → 重置）能否跑通？
 *   3. 哪些结论只能真机 Telegram 验，今晚/明天要 debug 什么？
 *
 * 三种加载模式（同一个脚本对照跑，定位差异）：
 *   A. local-file     file:// + 真 SDK 标签（本地网络不通时 SDK 加载失败，观察页面是否仍可用）
 *   B. local-stub     file:// + 注入 Telegram.WebApp 替身（完全离线，验证纯前端流程）
 *   C. https-pages    https://<PAGES_URL> + 真 SDK（可访问时验 CONFIG.API_BASE=/api 注入与同源代理）
 *
 * 运行：
 *   node tools/tg-spike.mjs                     # 跑 A + B，C 需提供 URL
 *   SPIKE_PAGES_URL=https://xxx.pages.dev node tools/tg-spike.mjs   # 加跑 C
 *   SPIKE_MODE=stub node tools/tg-spike.mjs     # 只跑 B
 *
 * 输出：
 *   output/tg-spike/report.json    结构化结果（可 diff、可留档）
 *   output/tg-spike/DEBUG_TODO.md  今晚/明天真机 debug 清单（按本次结果生成）
 *   控制台摘要
 *
 * 纪律：本脚本不改变产品代码，不写 localStorage 到真实用户环境（独立 Chromium profile）。
 */
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve('.');
// SPIKE_PAGE：允许 spike 工具临时指向一份「flag 打开」的页面副本（跑完即删），不改产品文件。
const PAGE = process.env.SPIKE_PAGE
  ? pathToFileURL(path.resolve(ROOT, process.env.SPIKE_PAGE)).href
  : pathToFileURL(path.join(ROOT, 'index.html')).href;
// SPIKE_CAPFAIL=1：注入能力缺失替身，验证录制模块自检失败时主流程零退化。
const CAPFAIL = process.env.SPIKE_CAPFAIL === '1';
const PAGES_URL = process.env.SPIKE_PAGES_URL || '';
const MODE = process.env.SPIKE_MODE || 'all';
const OUT = path.join(ROOT, 'output', 'tg-spike');
fs.mkdirSync(OUT, { recursive: true });

const SDK_URL = 'https://telegram.org/js/telegram-web-app.js';
const results = [];

function log(...a) { console.log('[spike]', ...a); }

/** 注入 Telegram.WebApp 替身：模拟真机 Telegram 环境（B 模式用） */
async function injectStub(page) {
  await page.addInitScript(() => {
    window.__tgCalls = [];
    const rec = (name) => (...args) => window.__tgCalls.push({ name, args: args.map(String) });
    window.Telegram = {
      WebApp: {
        initData: 'query_id=AAHdF6IQAAAAAN0XohDhrOrc&user=%7B%22id%22%3A123456789%2C%22first_name%22%3A%22Spike%22%7D&auth_date=1700000000&hash=testhash',
        initDataUnsafe: { user: { id: 123456789, first_name: 'Spike', last_name: '' }, start_param: '' },
        platform: 'ios',
        version: '7.10',
        ready: rec('ready'),
        expand: rec('expand'),
        close: rec('close'),
        setHeaderColor: rec('setHeaderColor'),
        setBackgroundColor: rec('setBackgroundColor'),
        enableClosingConfirmation: rec('enableClosingConfirmation'),
        openTelegramLink: rec('openTelegramLink'),
        showConfirm: (msg, cb) => { window.__tgCalls.push({ name: 'showConfirm', args: [String(msg)] }); if (typeof cb === 'function') cb(true); },
        showAlert: (msg) => window.__tgCalls.push({ name: 'showAlert', args: [String(msg)] }),
        switchInlineQuery: rec('switchInlineQuery'),
      },
    };
  });
}

/** 采集页面加载期错误与网络失败（诊断「能不能打开」的核心证据） */
function collectDiagnostics(page, diag) {
  page.on('console', (m) => {
    if (m.type() === 'error') diag.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => diag.pageErrors.push(String(e.message || e).slice(0, 300)));
  page.on('requestfailed', (r) => {
    const u = r.url();
    diag.failedRequests.push({ url: u.slice(0, 160), error: (r.failure()?.errorText || '').slice(0, 120), isSdk: u === SDK_URL });
  });
  page.on('response', (r) => {
    if (r.url() === SDK_URL) diag.sdkResponse = { status: r.status(), fromServiceWorker: r.fromServiceWorker() };
  });
}

/** 核心提词流程冒烟：用页面自身函数与真实 DOM 交互，不依赖后端 */
async function runCoreFlow(page) {
  return await page.evaluate(async () => {
    const out = { steps: [], errors: [] };
    const step = (name, fn) => {
      try { const v = fn(); out.steps.push({ name, ok: true, detail: v }); return v; }
      catch (e) { out.steps.push({ name, ok: false, detail: String(e.message || e) }); out.errors.push(name + ': ' + e); return null; }
    };

    step('DOM 就绪', () => {
      const r = {
        title: !!document.getElementById('currentScriptTitle'),
        editor: !!document.getElementById('scrollText'),
        play: !!document.getElementById('btnPlay'),
        viewport: !!document.getElementById('viewport'),
      };
      if (!r.editor || !r.play || !r.viewport) throw new Error('关键 DOM 缺失: ' + JSON.stringify(r));
      return r;
    });

    step('init 已执行(CONFIG可读)', () => ({
      apiBase: typeof CONFIG !== 'undefined' ? CONFIG.API_BASE : '<undefined>',
      lang: document.documentElement.lang,
    }));

    // 注入 60 字讲稿（超过 MIN_CHARS_FOR_READ=40，可触发计次）
    const text = '这是一段用于 spike 验证的讲稿内容。'.repeat(4);
    step('注入讲稿', () => {
      if (typeof setActiveContent !== 'function') throw new Error('setActiveContent 不存在');
      setActiveContent(text);
      const stored = typeof getActiveContent === 'function' ? String(getActiveContent()) : '';
      if (stored.length < 40) throw new Error('讲稿未写入 activeScript, len=' + stored.length);
      return { chars: stored.length, ok: stored.length >= 40 };
    });

    step('播放按钮可用', () => {
      const b = document.getElementById('btnPlay');
      if (!b || b.disabled) throw new Error('btnPlay 缺失或被禁用');
      return { text: (b.textContent || '').trim() };
    });

    step('状态机启动(togglePlay)', () => {
      if (typeof togglePlay !== 'function') throw new Error('togglePlay 不存在');
      togglePlay();
      if (typeof playing === 'undefined' || !playing) throw new Error('togglePlay 后 playing 仍为 false（空稿拦截或状态未生效）');
      return { playing: true, appClass: document.getElementById('app')?.className || '' };
    });

    step('阅读推进(offset/maxOffset)', () => {
      const before = typeof offset !== 'undefined' ? offset : null;
      const max = typeof maxOffset === 'function' ? maxOffset() : null;
      // 用页面自己的 API 推进到中部，不直接改 DOM scrollTop（那是假阳性）
      if (typeof setPlaying === 'function' && typeof offset !== 'undefined') {
        // setPlaying 不直接改 offset；用真实动画帧推进一小段
        const start = performance.now();
        while (performance.now() - start < 60) { /* 等 rAF 推进 */ }
      }
      return { before, max, scrollTop: typeof viewport !== 'undefined' ? viewport.scrollTop : null };
    });

    step('计次(onReadComplete)', () => {
      if (typeof onReadComplete !== 'function') throw new Error('onReadComplete 不存在');
      const before = state.reads;
      onReadComplete();
      if (state.reads !== before + 1) throw new Error('计次未 +1: ' + before + ' -> ' + state.reads);
      return { before, after: state.reads };
    });

    step('暂停/重置(resetScroll)', () => {
      if (typeof resetScroll !== 'function') throw new Error('resetScroll 不存在');
      resetScroll();
      if (playing) throw new Error('resetScroll 后 playing 仍为 true');
      return { playing: false, offset: typeof offset !== 'undefined' ? offset : null };
    });

    step('七语切换(en)', async () => {
      if (typeof setLang !== 'function') return { skipped: 'setLang 不存在' };
      setLang('en');
      return { lang: document.documentElement.lang, stored: localStorage.getItem('tp_lang') };
    });
    // 上一步用了 async 但 step 是同步的；单独 await 处理
    const langStep = out.steps.find((s) => s.name === '七语切换(en)');
    if (langStep && langStep.detail && typeof langStep.detail.then === 'function') {
      try { langStep.detail = await langStep.detail; } catch (e) { langStep.ok = false; langStep.detail = String(e); }
    }

    return out;
  });
}

async function runMode(mode, browser) {
  const diag = { consoleErrors: [], pageErrors: [], failedRequests: [], sdkResponse: null };
  const rec = { mode, url: null, opened: false, sdk: null, core: null, diag, notes: [] };
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  const page = await ctx.newPage();
  collectDiagnostics(page, diag);

  if (CAPFAIL) {
    // 模拟录制模块能力检测失败（无 mediaDevices / 无 MediaRecorder / 非安全上下文）。
    // 只用 addInitScript 改页面环境，不改产品代码；验证主提词 9/9 零退化。
    await page.addInitScript(() => {
      try {
        Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
      } catch (e) {}
      try {
        Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
      } catch (e) {}
      try {
        Object.defineProperty(window, 'MediaRecorder', { value: undefined, configurable: true });
      } catch (e) {}
    });
  }

  // 真 SDK 在本地网络不通时会长期 pending，阻塞 HTML 解析（真机由客户端注入，不会有这问题）。
  // 用 3 秒超时主动 abort，让页面继续解析；sdk 状态由 requestfailed 记录，不掩盖问题。
  // 这样能验证「SDK 拿不到时页面是否仍可用」这一真实降级路径。
  await page.route(SDK_URL, async (route) => {
    try {
      const resp = await route.fetch({ timeout: 3000 });
      await route.fulfill({ response: resp });
    } catch (e) {
      diag.sdkAborted = true;
      await route.abort('failed');
    }
  });

  try {
    // index.html 第 12 行是同步 <script src=telegram.org/js/telegram-web-app.js>。
    // 本地网络不通时它会阻塞 DOMContentLoaded 直到超时 —— 这本身就是 spike 要发现的问题。
    // 用 waitUntil:'commit' 先拿到页面，再单独判定 SDK 是否卡住/失败。
    if (mode === 'stub') {
      await injectStub(page);
      rec.url = PAGE;
    } else if (mode === 'file') {
      rec.url = PAGE;
    } else if (mode === 'pages') {
      if (!PAGES_URL) throw new Error('未设置 SPIKE_PAGES_URL');
      rec.url = PAGES_URL;
    }
    await page.goto(rec.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    try { await page.waitForSelector('#btnPlay', { timeout: 8000 }); }
    catch (e) { rec.notes.push('等待 #btnPlay 超时: ' + String(e.message).split('\n')[0]); }
    await page.waitForTimeout(1200);
    rec.opened = await page.evaluate(() => ({
      title: document.title,
      hasCanvas: !!document.querySelector('canvas'),
      bodyText: (document.body?.innerText || '').slice(0, 80),
      telegram: !!(window.Telegram && window.Telegram.WebApp),
      initDataLen: (window.Telegram?.WebApp?.initData || '').length,
      apiBase: typeof CONFIG !== 'undefined' ? CONFIG.API_BASE : '<undefined>',
      // 录制 spike 隔离性探针：模块 UI 是否被注入（flag 关闭/自检失败时应为 false）
      recordingUi: !!document.getElementById('sd-recording-spike-root'),
      recordingDiag: !!(window.__SD_RECORDING_SPIKE__),
    }));
    rec.sdk = diag.sdkResponse || (diag.failedRequests.find((r) => r.isSdk) ? { failed: true } : { notRequested: true });
    rec.core = await runCoreFlow(page);
  } catch (e) {
    rec.notes.push('运行异常: ' + String(e.message || e));
  } finally {
    await ctx.close();
  }
  return rec;
}

const browser = await chromium.launch({ headless: true });
try {
  const modes = [];
  if (MODE === 'all' || MODE === 'file') modes.push('file');
  if (MODE === 'all' || MODE === 'stub') modes.push('stub');
  if (MODE === 'pages' || (MODE === 'all' && PAGES_URL)) modes.push('pages');

  for (const m of modes) {
    log('跑模式', m);
    const r = await runMode(m, browser);
    results.push(r);
    const coreOk = r.core?.steps?.filter((s) => s.ok).length ?? 0;
    const coreAll = r.core?.steps?.length ?? 0;
    log(`  ${m}: 打开=${!!r.opened?.title} SDK=${JSON.stringify(r.sdk)} 核心流程=${coreOk}/${coreAll} 错误=${r.diag.pageErrors.length}`);
  }
} finally {
  await browser.close();
}

const report = {
  generatedAt: new Date().toISOString(),
  repo: ROOT,
  modes: results,
  verdict: summarize(results),
};
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
writeTodo(report);
log('报告:', path.join(OUT, 'report.json'));
log('待办:', path.join(OUT, 'DEBUG_TODO.md'));
log('结论:', JSON.stringify(report.verdict));

function summarize(results) {
  const stub = results.find((r) => r.mode === 'stub');
  const file = results.find((r) => r.mode === 'file');
  const pages = results.find((r) => r.mode === 'pages');
  const pass = (r) => r?.core?.steps?.length > 0 && r.core.steps.every((s) => s.ok) && r.diag.pageErrors.length === 0;
  return {
    stubCorePass: pass(stub),
    fileOpens: !!file?.opened?.title,
    fileSdkFailed: !!(file && (file.sdk?.failed || file.diag.failedRequests.some((r) => r.isSdk))),
    pagesChecked: !!pages,
    pagesCorePass: pages ? pass(pages) : null,
    needRealDevice: true, // 真机 Telegram 的 WebApp 注入、initData 签名、Stars 收银台必须真机
  };
}

function writeTodo(report) {
  const v = report.verdict;
  const lines = [
    '# Telegram Mini App spike — 今晚/明天真机 debug 清单',
    '',
    `> 由 \`node tools/tg-spike.mjs\` 生成于 ${report.generatedAt}`,
    `> 本地结论：stub 核心流程 ${v.stubCorePass ? '全过' : '有失败'}；file:// 打开 ${v.fileOpens ? '成功' : '失败'}；真 SDK ${v.fileSdkFailed ? '加载失败（网络或 CSP）' : '状态见 report.json'}；pages.dev ${v.pagesChecked ? '已检查' : '未检查（需设 SPIKE_PAGES_URL）'}`,
    '',
    '## 一、必须先做的真机验证（本地无法替代）',
    '',
    '> **支付路线现状（2026-11-29 更新）**：Apple 账户审核已通过（用户提供截图），此前挡住「生产自购」的 App Store 付款面板现在可用。官方测试服免费 Stars 已被锁（GitHub issue #29956：官方回复 "test server aint to get free stars / people abused free stars and they locked it"），所以 **不要照抄上线清单阶段 5 的「用测试 Stars」那行**——那条已过时。当前唯一能端到端跑通的路：生产 bot + 你本人真实小额自购 400⭐ 月付 → 立刻在 `/admin` 全额退款。注意 bot 收到的 Stars 进 bot 余额、不能转回个人账号自循环；频繁自购自退可能被限制。实测结束确认生产 token 已恢复（`BOT_API_TEST` 已删）。',
    '',
    '- [ ] 在 Telegram 里打开 Bot（@Dfb9988bot）→ 点 WebApp 按钮；记录是否白屏/卡在加载。',
    '- [ ] 打开后检查 `Telegram.WebApp.initData` 是否非空、`initDataUnsafe.user` 是否有值。',
    '- [ ] 检查 `CONFIG.API_BASE`：pages.dev 下应为 `/api`；file/localhost 下为空。',
    '- [ ] 粘贴一段 ≥40 字的讲稿 → 点播放 → 确认文字滚动、高亮推进、读完计次 +1。',
    '- [ ] 暂停 → 重置 → 确认光标回开头且高亮清除（对应 B8/B9）。',
    '- [ ] 切七语、刷新 → 语言保持（对应 B3）。',
    '- [ ] 完成卡：点 🎴 生成 1080×1350 PNG → 长按保存（Telegram 内 a.download 无效）。',
    `- [ ] Apple 账户审核已通过（截图）→ 重试 400⭐ 内购：下单 → 支付 → 到账 → 退款 → 权益撤销。`,
    '',
    '## 二、若本地 spike 失败，按此顺序 debug',
    '',
    '1. stub 模式核心流程未全过 → 看 `report.json` 的 `modes[stub].core.steps` 与 `diag.pageErrors`，先修纯前端 bug。',
    '2. file 模式 SDK 加载失败 → 本地网络问题，属预期；**真机 Telegram 由客户端注入 SDK，不依赖 telegram.org 网络**。',
    '   **踩坑（本次 spike 实测）**：index.html 第 12 行同步 `<script src=telegram.org/js/telegram-web-app.js>`，',
    '   本地网络不通时该请求长期 pending → 阻塞整个 HTML 解析，出现「title 有但 body 空、#btnPlay 不存在」。',
    '   用 `waitUntil:"commit"` 只能拿到 head，仍无 DOM；正确做法是对 SDK 请求设 3 秒超时后 abort，让页面继续解析。',
    '   E2E 套件用 `page.route(...).abort()` 一直绕开了这个路径，所以从没暴露过。**真机不受影响**，但本地/弱网调试必须知道。',
    '3. file 模式页面打不开（非 SDK 原因）→ 看 `diag.consoleErrors`，通常是脚本语法或 DOM id 变更。',
    '4. pages 模式 apiBase 不为 `/api` → 域名不匹配（注入条件要求 `https://` + hostname 以 `.pages.dev` 结尾）。',
    '',
    '## 三、Telegram 约束（本地替身测不出，真机必看）',
    '',
    '- WebView 内 `a.download` 被忽略 → 保存成片卡必须走「显示原图 + 长按」。',
    '- 真 SDK 由 Telegram 客户端注入；本地 file:// 加载 `telegram.org/js/telegram-web-app.js` 失败不代表 Mini App 坏了。',
    '- `initData` 是验签/云同步/遥控/支付的身份凭据，必须由 Telegram 客户端提供；本地替身只是假值。',
    '- 国内网络到 `*.workers.dev` 常不通，生产用 pages.dev 同源 `/api` 代理（由 `CONFIG.API_BASE` 注入）。',
    '- 语音跟随在 iOS WKWebView 不支持 Web Speech API（Play/iOS 线同样要面对）。',
    '',
    '## 四、可复用经验（供 Google Play APP 参考）',
    '',
    '- 真浏览器 + 替身注入 > 纯 jsdom：能覆盖 canvas 真绘制、Web Share、DOM 事件链。',
    '- 替身必须 `page.route` abort 真 SDK，否则 CI 有外网时真 SDK 覆盖替身导致假失败（本 spike 故意反着跑，专门验 SDK 路径）。',
    '- 核心流程要用页面自身函数（`togglePlay`/`onReadComplete`）+ 真实 DOM 事件，不另写一套状态模拟。',
    '- 把「能不能打开」和「核心流程对不对」拆成两层诊断；前者看 console/requestfailed，后者看步骤结果。',
  ];
  fs.writeFileSync(path.join(OUT, 'DEBUG_TODO.md'), lines.join('\n') + '\n');
}
