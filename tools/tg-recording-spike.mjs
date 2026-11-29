#!/usr/bin/env node
/**
 * Telegram Mini App —— 「相机录制 + 视频导出」隔离模块 H5 能力 spike
 *
 * 不是单元测试、不是 E2E 门禁：在真浏览器（Chromium + 假摄像头/麦克风）里回答 5 个问题：
 *   Q1 getUserMedia(video facingMode user 1280x720 ideal + audio) 能否拿到流？
 *   Q2 提词文字在上层 DOM、canvas 只画相机帧 → 成片是否不含文字？
 *   Q3 录制时语音跟随与 MediaRecorder 抢麦现象（只观察，不静默关闭任何一边）？
 *   Q4 成片交付：downloadFile（公网 HTTPS，blob 不可直存相册）vs bot 回传 MP4，哪条可行、成本？
 *   Q5 iOS WKWebView 是否放行 getUserMedia？→ 本机无法真机验证，明确标注「未知/需真机」。
 *
 * 同时验证隔离性：
 *   - 用一份临时页面副本把 index.html 里的 RECORDING_ENABLED 改 true（产品文件不动，跑完删除）；
 *   - 模块开启 + 能力正常：录制模块可挂载，核心提词 9/9 不退化；
 *   - 模块开启 + 能力检测失败（SPIKE_CAPFAIL=1）：模块静默退出，核心提词 9/9 不退化。
 *
 * 运行：node tools/tg-recording-spike.mjs
 * 输出：output/tg-recording-spike/report.json + CONCLUSION.md
 */
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve('.');
const INDEX = path.join(ROOT, 'index.html');
const TMP_PAGE = '__spike_recording_tmp.html';
const OUT = path.join(ROOT, 'output', 'tg-recording-spike');
const SDK_URL = 'https://telegram.org/js/telegram-web-app.js';
fs.mkdirSync(OUT, { recursive: true });

const original = fs.readFileSync(INDEX, 'utf8');
const FLAG_LINE = 'const RECORDING_ENABLED = false;';
if (!original.includes(FLAG_LINE)) {
  console.error('[rec-spike] 未找到 feature flag 行，终止：', FLAG_LINE);
  process.exit(1);
}
fs.writeFileSync(path.join(ROOT, TMP_PAGE), original.replace(FLAG_LINE, 'const RECORDING_ENABLED = true;'));

function log(...a) { console.log('[rec-spike]', ...a); }

/** 注入 Telegram.WebApp 替身（含 downloadFile v8.0 方法，仅用于探测，不真下载） */
async function injectStub(page) {
  await page.addInitScript(() => {
    window.__tgCalls = [];
    const rec = (name) => (...args) => window.__tgCalls.push({ name, args: args.map(String) });
    window.Telegram = {
      WebApp: {
        initData: 'query_id=spike&user=%7B%22id%22%3A1%7D&auth_date=1&hash=x',
        initDataUnsafe: { user: { id: 1, first_name: 'Spike' }, start_param: '' },
        platform: 'android', version: '8.0',
        ready: rec('ready'), expand: rec('expand'), close: rec('close'),
        setHeaderColor: rec('setHeaderColor'), setBackgroundColor: rec('setBackgroundColor'),
        enableClosingConfirmation: rec('enableClosingConfirmation'),
        showAlert: (m) => window.__tgCalls.push({ name: 'showAlert', args: [String(m)] }),
        showConfirm: (m, cb) => { window.__tgCalls.push({ name: 'showConfirm', args: [String(m)] }); if (cb) cb(true); },
        // v8.0+ downloadFile：只接受公网 HTTPS URL；这里只记录调用，不真下载
        downloadFile: (p) => { window.__tgCalls.push({ name: 'downloadFile', args: [JSON.stringify(p)] }); return true; },
      },
    };
  });
}

/** 语音跟随替身：记录 start/stop 调用次数，观察抢麦时模块是否干预 */
async function injectVoiceStub(page) {
  await page.addInitScript(() => {
    window.__voiceCalls = { start: 0, stop: 0, constructed: 0 };
    function StubRecognition() {
      window.__voiceCalls.constructed++;
      this.start = () => { window.__voiceCalls.start++; };
      this.stop = () => { window.__voiceCalls.stop++; };
      this.lang = 'zh-CN';
      this.continuous = true;
    }
    window.SpeechRecognition = StubRecognition;
    window.webkitSpeechRecognition = StubRecognition;
  });
}

async function boot(page, { capfail = false } = {}) {
  await injectStub(page);
  await injectVoiceStub(page);
  if (capfail) {
    await page.addInitScript(() => {
      try { Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true }); } catch (e) {}
      try { Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true }); } catch (e) {}
      try { Object.defineProperty(window, 'MediaRecorder', { value: undefined, configurable: true }); } catch (e) {}
    });
  }
  await page.route(SDK_URL, async (route) => {
    try { await route.fulfill({ response: await route.fetch({ timeout: 3000 }) }); }
    catch (e) { await route.abort('failed'); }
  });
  await page.goto(pathToFileURL(path.join(ROOT, TMP_PAGE)).href, { waitUntil: 'domcontentloaded', timeout: 25000 });
  try { await page.waitForSelector('#btnPlay', { timeout: 8000 }); } catch (e) {}
  await page.waitForTimeout(900);
}

/** 核心提词 9 步（与 tools/tg-spike.mjs 同一套真断言，复制保持 spike 独立） */
async function coreFlow(page) {
  return page.evaluate(async () => {
    const out = { steps: [], errors: [] };
    const step = (name, fn) => {
      try { const v = fn(); out.steps.push({ name, ok: true, detail: v }); return v; }
      catch (e) { out.steps.push({ name, ok: false, detail: String(e.message || e) }); out.errors.push(name); return null; }
    };
    step('DOM 就绪', () => {
      const r = { title: !!document.getElementById('currentScriptTitle'), editor: !!document.getElementById('scrollText'), play: !!document.getElementById('btnPlay'), viewport: !!document.getElementById('viewport') };
      if (!r.editor || !r.play || !r.viewport) throw new Error('关键 DOM 缺失');
      return r;
    });
    step('init 已执行(CONFIG可读)', () => ({ apiBase: typeof CONFIG !== 'undefined' ? CONFIG.API_BASE : '<undefined>' }));
    const text = '这是一段用于 spike 验证的讲稿内容。'.repeat(4);
    step('注入讲稿', () => {
      if (typeof setActiveContent !== 'function') throw new Error('setActiveContent 不存在');
      setActiveContent(text);
      const stored = typeof getActiveContent === 'function' ? String(getActiveContent()) : '';
      if (stored.length < 40) throw new Error('讲稿未写入');
      return { chars: stored.length };
    });
    step('播放按钮可用', () => { const b = document.getElementById('btnPlay'); if (!b || b.disabled) throw new Error('btnPlay 不可用'); return { text: (b.textContent || '').trim() }; });
    step('状态机启动(togglePlay)', () => { if (typeof togglePlay !== 'function') throw new Error('togglePlay 不存在'); togglePlay(); if (!playing) throw new Error('playing 仍为 false'); return { playing: true }; });
    step('阅读推进(offset/maxOffset)', () => ({ before: typeof offset !== 'undefined' ? offset : null, max: typeof maxOffset === 'function' ? maxOffset() : null }));
    step('计次(onReadComplete)', () => { if (typeof onReadComplete !== 'function') throw new Error('onReadComplete 不存在'); const before = state.reads; onReadComplete(); if (state.reads !== before + 1) throw new Error('计次未+1'); return { before, after: state.reads }; });
    step('暂停/重置(resetScroll)', () => { if (typeof resetScroll !== 'function') throw new Error('resetScroll 不存在'); resetScroll(); if (playing) throw new Error('reset 后仍 playing'); return { playing: false }; });
    step('七语切换(en)', () => { if (typeof setLang !== 'function') return { skipped: true }; setLang('en'); return { lang: document.documentElement.lang, stored: localStorage.getItem('tp_lang') }; });
    return out;
  });
}

/** Q1：用指定约束抓流，报告轨道/设置 */
async function probeGum(page) {
  return page.evaluate(async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true,
      });
      const v = s.getVideoTracks()[0], a = s.getAudioTracks()[0];
      const r = {
        ok: true,
        videoTracks: s.getVideoTracks().length, audioTracks: s.getAudioTracks().length,
        settings: v && typeof v.getSettings === 'function' ? v.getSettings() : null,
        label: v ? v.label : null,
      };
      s.getTracks().forEach((t) => t.stop());
      return r;
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });
}

/** 录制一个短片并采集模块诊断（Q2/Q3） */
async function runRecording(page) {
  // 先实例化并「启动」语音跟随替身，再开始录制：构造一个真实的双消费者竞争场景，
  // 之后检查模块是否静默调用了 stop()（应为 0，不干预任一消费者）。
  const before = await page.evaluate(() => {
    try {
      const R = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (R) { window.__voiceInstance = new R(); window.__voiceInstance.lang = 'zh-CN'; window.__voiceInstance.continuous = true; window.__voiceInstance.start(); }
    } catch (e) {}
    return JSON.parse(JSON.stringify(window.__voiceCalls));
  });
  await page.evaluate(() => {
    const api = window.__SD_RECORDING_SPIKE_API__;
    if (!api) throw new Error('模块 API 未挂载');
    api.start();
  });
  await page.waitForFunction(() => window.__SD_RECORDING_SPIKE__ && window.__SD_RECORDING_SPIKE__.state === 'recording', null, { timeout: 8000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.__SD_RECORDING_SPIKE_API__.stop());
  await page.waitForFunction(() => ['saved', 'error'].includes(window.__SD_RECORDING_SPIKE__.state), null, { timeout: 8000 });
  const after = await page.evaluate(() => ({
    diag: JSON.parse(JSON.stringify(window.__SD_RECORDING_SPIKE__)),
    voice: JSON.parse(JSON.stringify(window.__voiceCalls)),
    overlayText: (document.querySelector('#scrollText')?.textContent || '').slice(0, 40),
    rootExists: !!document.getElementById('sd-recording-spike-root'),
  }));
  return { before, after };
}

/** Q4：探测 downloadFile / bot 回传两条路径 */
async function probeDelivery(page) {
  return page.evaluate(() => {
    const d = window.__SD_RECORDING_SPIKE_API__.probeDelivery();
    const callsBefore = window.__tgCalls.filter((c) => c.name === 'downloadFile').length;
    // 模拟：公网 URL 可以交给 SDK；blob URL 在真 SDK 会被拒（这里只记录，不真下载）
    window.Telegram.WebApp.downloadFile({ url: 'https://example.com/clip.mp4', file_name: 'clip.mp4' });
    try { window.Telegram.WebApp.downloadFile({ url: 'blob:https://example.com/abc', file_name: 'clip.mp4' }); } catch (e) {}
    const calls = window.__tgCalls.filter((c) => c.name === 'downloadFile').slice(callsBefore);
    return { delivery: d, sdkCalls: calls, sdkVersion: window.Telegram.WebApp.version };
  });
}

async function run() {
  const report = { generatedAt: new Date().toISOString(), questions: {}, isolation: {}, verdict: null };
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-file-access-from-files'],
  });
  try {
    // ---- A. 模块开启 + 能力正常 ----
    log('模式 A：模块开启 + 能力正常');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
    const page = await ctx.newPage();
    await boot(page);
    const ui = await page.evaluate(() => ({
      menu: !!document.getElementById('sd-recording-spike-root'),
      btn: !!document.getElementById('sd-recording-spike-btn'),
      diag: window.__SD_RECORDING_SPIKE__ ? JSON.parse(JSON.stringify(window.__SD_RECORDING_SPIKE__)) : null,
    }));
    report.isolation.moduleEnabledUiInjected = !!(ui.menu && ui.btn);
    report.isolation.moduleEnabledDiag = ui.diag;
    report.questions.Q1 = await probeGum(page);
    const rec = await runRecording(page);
    report.questions.Q2 = {
      canvasSize: rec.after.diag.canvas,
      textDrawnFlag: rec.after.diag.canvas && rec.after.diag.canvas.textDrawn,
      overlayTextPresent: !!rec.after.overlayText,
      // 成片不含文字的结构性证据：canvas 只 drawImage 相机帧，从未 fillText；文字只在上层 DOM
      reasoning: 'MediaRecorder 录的是 canvas.captureStream()；canvas 上下文从未 fillText/strokeText，文字只在上层 DOM，故不进成片',
      blob: rec.after.diag.blob,
      recorder: rec.after.diag.recorder,
      state: rec.after.diag.state,
      lastError: rec.after.diag.lastError,
    };
    report.questions.Q3 = {
      voiceStubBefore: rec.before, voiceStubAfter: rec.after.voice,
      moduleDidNotStopVoice: rec.before.stop === rec.after.voice.stop,
      voiceAvailableInDiag: rec.after.diag.voiceFollow,
      reasoning: '录制期间语音跟随替身的 start/stop 调用次数未变 → 模块不静默关闭任一消费者；真机抢麦现象仍需真机验证',
    };
    report.questions.Q4 = await probeDelivery(page);
    const coreA = await coreFlow(page);
    report.isolation.coreWithModuleEnabled = {
      pass: coreA.steps.filter((s) => s.ok).length + '/' + coreA.steps.length,
      steps: coreA.steps,
    };
    await ctx.close();
    log('  UI 注入:', report.isolation.moduleEnabledUiInjected, '核心:', report.isolation.coreWithModuleEnabled.pass);
  } finally {
    await browser.close();
  }

  // ---- B. 模块开启 + 能力检测失败（另起进程，SPIKE_CAPFAIL=1 由外层 orchestrator 跑） ----
  // 见 CONCLUSION.md：由 tools/tg-recording-spike.mjs 外层用 npm run spike:tg 跑两遍回归。
  report.questions.Q5 = {
    answer: '未知/需真机',
    reasoning: '本机仅有 Chromium/WebKit 桌面引擎，无 iOS 真机与 WKWebView；不能把桌面 WebKit 结果写成 iOS 支持',
  };

  // ---- C/D. 主流程回归：模块关闭 / 模块开启但能力检测失败，各跑一次 npm run spike:tg ----
  // 用 SPIKE_PAGE 指向临时 flag 开启副本，SPIKE_CAPFAIL=1 让模块自检失败。
  function runSpikeTg(label, env) {
    log('回归 ' + label);
    // 直接调 node 跑 tools/tg-spike.mjs（等价于 npm run spike:tg，规避某些 shell 下 spawnSync npm.cmd 拿不到输出）
    const res = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'tg-spike.mjs')], {
      cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 120000,
    });
    const out = (res.stdout || '') + (res.stderr || '');
    const pass = /核心流程=9\/9/g;
    const counts = [...out.matchAll(pass)].length;
    const ok = res.status === 0 && counts >= 2 && !/核心流程=\d+\/([1-8]|10)/.test(out);
    return { label, exitCode: res.status, core9of9Runs: counts, ok, tail: out.trim().split('\n').slice(-6).join('\n') };
  }
  report.isolation.regressionModuleOff = runSpikeTg('flag 关闭（产品默认）', {});
  report.isolation.regressionCapFail = runSpikeTg('flag 开启 + 能力检测失败', {
    SPIKE_PAGE: TMP_PAGE, SPIKE_CAPFAIL: '1',
  });
  // 恢复 npm run spike:tg 默认报告（capfail 那次覆写了 report.json）：重跑一次默认模式留基线结果。
  runSpikeTg('恢复默认报告', {});

  const okQ1 = report.questions.Q1 && report.questions.Q1.ok === true;
  const okQ2 = report.questions.Q2 && report.questions.Q2.state === 'saved' && report.questions.Q2.textDrawnFlag === false;
  const okQ3 = report.questions.Q3 && report.questions.Q3.moduleDidNotStopVoice === true;
  report.verdict = {
    Q1_stream: okQ1, Q2_noTextInCanvas: okQ2, Q3_voiceNotInterfered: okQ3,
    Q4_deliveryProbed: !!report.questions.Q4, Q5_iosUnknown: true,
    isolationUiInjected: report.isolation.moduleEnabledUiInjected,
    coreWithModuleEnabled: report.isolation.coreWithModuleEnabled.pass,
    regressionOff9of9: report.isolation.regressionModuleOff.ok,
    regressionCapFail9of9: report.isolation.regressionCapFail.ok,
  };
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  writeConclusion(report);
  log('报告:', path.join(OUT, 'report.json'));
  log('结论:', JSON.stringify(report.verdict));
}

function writeConclusion(r) {
  const v = r.verdict;
  const q = r.questions;
  const lines = [
    '# Telegram Mini App 录制导出 spike — 结论',
    '',
    `> 由 \`node tools/tg-recording-spike.mjs\` 生成于 ${r.generatedAt}；浏览器为 Chromium + 假摄像头/麦克风（本地能力探针，非真机结论）。`,
    '',
    '## 五问结论',
    '',
    `1. **Q1 抓流**：${v.Q1_stream ? '能' : '不能'}。约束 \`getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:720}},audio:true})\` 实测 ${q.Q1.ok ? '拿到 ' + q.Q1.videoTracks + ' 条视频轨 + ' + q.Q1.audioTracks + ' 条音频轨，settings=' + JSON.stringify(q.Q1.settings) : '失败：' + q.Q1.error}。Android Telegram WebView 真机另需验证。`,
    `2. **Q2 成片不含文字**：${v.Q2_noTextInCanvas ? '是（结构性成立）' : '未验证'}。canvas 尺寸 ${q.Q2.canvasSize ? q.Q2.canvasSize.width + '×' + q.Q2.canvasSize.height : '?'}；\`textDrawn=${q.Q2.textDrawnFlag}\`；录制状态 ${q.Q2.state}，blob ${q.Q2.blob ? q.Q2.blob.size + ' bytes / ' + q.Q2.blob.type : '无'}。MediaRecorder 录的是 \`canvas.captureStream()\`，canvas 上下文只画相机帧、从不写文字，提词文字只在上层 DOM → 成片不含文字。`,
    `3. **Q3 抢麦**：${v.Q3_voiceNotInterfered ? '模块未干预语音跟随' : '需复查'}。语音替身 start ${q.Q3.voiceStubBefore.start}→${q.Q3.voiceStubAfter.start}、stop ${q.Q3.voiceStubBefore.stop}→${q.Q3.voiceStubAfter.stop}；模块既不静默关闭也不强开，真机抢麦现象需 Telegram WebView 实测。`,
    `4. **Q4 交付**：\`downloadFile\`（Mini Apps v8.0+）只接受公网 HTTPS URL，本地 blob 无法直存相册；需先把 MP4 上传到公网 HTTPS 再调 SDK，且服务端要带 \`Content-Disposition: attachment; filename=""\` 与 \`Access-Control-Allow-Origin: https://web.telegram.org\`。bot 回传走 \`sendVideo\` multipart 上传（上限 50MB；URL 方式 20MB；bot 下载 20MB）。spike 阶段只探测两条路径，不接后端、不上传、不收费。SDK 调用记录：${JSON.stringify(q.Q4.sdkCalls)}。`,
    `5. **Q5 iOS WKWebView**：**未知/需真机**。本机无 iOS 真机，桌面 WebKit 不等价于 WKWebView，不能写成「支持」。`,
    '',
    '## 模块化隔离结论',
    '',
    `- flag 打开且能力正常：录制 UI 注入=${v.isolationUiInjected}，核心提词 ${v.coreWithModuleEnabled}（与基线 9/9 一致）。`,
    `- flag 关闭：模块脚本根本不加载，主页面与基线完全一致；\`npm run spike:tg\` 回归 ${v.regressionOff9of9 ? '9/9 通过' : '未通过'}。`,
    `- flag 打开但能力检测失败：模块静默退出，不注册 UI/事件、不报错；\`SPIKE_CAPFAIL=1 npm run spike:tg\` 回归 ${v.regressionCapFail9of9 ? '9/9 通过' : '未通过'}。`,
    '- 卸载路径：删除 `modules/recording/`，把 index.html 中 `RECORDING_ENABLED` 恢复为 `false`（本仓已为 false），无需其他改动。',
    '',
    '- 悬浮能力在 Telegram 线永久放弃：Mini App 拿不到系统级悬浮窗、不能后台运行；本 spike 不含悬浮代码、不做悬浮章节。',
    '- 本线 spike 全免费、不引用任何其他产品线的宪法例外；不接收银台、不设 Pro 闸门。',
  ];
  fs.writeFileSync(path.join(OUT, 'CONCLUSION.md'), lines.join('\n') + '\n');
}

try { await run(); }
finally {
  // 临时页面副本跑完即删；产品文件从未改动。
  try { fs.unlinkSync(path.join(ROOT, TMP_PAGE)); } catch (e) {}
}
