/**
 * HD 录制 spike —— 代码层验证（不是真机结论！）
 * ---------------------------------------------------------------
 * 用途：在无真机/无 Telegram 客户端的环境里，验证 spike 页面本身逻辑正确：
 *   1) 速度模型与生产同源口径自测全过
 *   2) Chromium + 假摄像头：getUserMedia 拿到流 → canvas 合成提词 textDrawn=true
 *      → MediaRecorder 成片 blob 非空 → 提词文字真的进画面（像素采样）
 *   3) 错误名分类表完整（NotAllowedError / NotFoundError / NotReadableError /
 *      TypeError: getUserMedia is not a function 等）
 *   4) WebKit（桌面）能力探测：MediaRecorder / captureStream / MIME 支持快照
 *
 * ★ 桌面 Chromium/fake-device 与桌面 WebKit 都 ≠ Telegram 真机 WebView。
 *   本脚本输出的 report.json 里 deviceClass 恒为 "emulated"，不得作为
 *   「Telegram iOS 能/不能调摄像头」的证据。真机复测清单见 REPORT.md。
 *
 * 运行：node spike/hd-record/verify-code-level.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PAGE = path.join(HERE, 'index.html');
const OUT = path.join(HERE, 'report.json');

const html = fs.readFileSync(PAGE, 'utf8');
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const result = {
  deviceClass: 'emulated (NOT a real Telegram WebView)',
  generatedAt: new Date().toISOString(),
  note: '假摄像头/桌面 WebKit 的代码层验证；不得当作真机结论。',
  chromium: null,
  webkit: null,
  checks: []
};
function check(name, cond, detail) {
  result.checks.push({ name, pass: !!cond, detail: detail ?? null });
}

// ---------------- Chromium + 假摄像头 ----------------
try {
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required'
    ]
  });
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__HD_SPIKE__, null, { timeout: 5000 });

  // 速度模型自测（纯逻辑，与摄像头无关）
  const speed = await page.evaluate(() => window.__HD_SPIKE__ && window.__HD_SPIKE__.speedModel);
  check('速度模型与生产同源口径自测全过', speed && speed.allPass === true, speed);

  const errNames = await page.evaluate(() => window.__HD_SPIKE__ && window.__HD_SPIKE__.errorNames);
  const needed = ['NotAllowedError','NotFoundError','NotReadableError','TypeError: getUserMedia is not a function'];
  check('四类失败错误名分类齐全', needed.every(k => errNames && errNames[k]),
    { needed, present: needed.filter(k => errNames && errNames[k]) });

  // 开摄像头（假设备）
  await page.evaluate(() => window.__HD_SPIKE_API__.openCamera());
  await page.waitForFunction(() => window.__HD_SPIKE__.stream && window.__HD_SPIKE__.stream.videoTracks >= 1,
    null, { timeout: 8000 });
  const streamInfo = await page.evaluate(() => window.__HD_SPIKE__.stream);
  check('getUserMedia 拿到 >=1 视频轨（假设备）', streamInfo && streamInfo.videoTracks >= 1, streamInfo);

  // 注入测试讲稿 + 录制 3 秒（timeslice=1000）
  // 用 >=4 行的稿子：短稿会命中「bandH > contentH」的旧 end=0 bug（真机文字不滚，2026-12-14）。
  const scriptText = '大家好，欢迎来到今天的分享。这一条视频用来验证提词文字能否真正写进画面。请注意看文字是否清晰、是否跟随滚动。段落较长时应当自动换行并按同一速度模型推进，直到读完为止。';
  await page.evaluate(t => window.__HD_SPIKE_API__.setText(t), scriptText);
  await page.evaluate(() => window.__HD_SPIKE_API__.startRecording());
  await page.waitForTimeout(3200);
  const midComposite = await page.evaluate(() => window.__HD_SPIKE__.composite);
  check('提词文字写入 canvas（textDrawn=true）', midComposite && midComposite.textDrawn === true,
    midComposite && { textDrawn: midComposite.textDrawn, lines: midComposite.lines,
      normalPxPerSec: midComposite.normalPxPerSec, effectivePxPerSec: midComposite.effectivePxPerSec });
  check('提词位移实际推进（scrollEndPx>0 且 offsetPx>0）',
    midComposite && midComposite.scrollEndPx > 0 && midComposite.offsetPx > 0 && midComposite.finished === false,
    midComposite && { offsetPx: midComposite.offsetPx, scrollEndPx: midComposite.scrollEndPx,
      finished: midComposite.finished, lines: midComposite.lines, bandH: midComposite.scrollWindowPx });
  check('canvas 尺寸 >= 720x1280 竖屏', midComposite && midComposite.canvas.width >= 720 && midComposite.canvas.height >= 1280,
    midComposite && midComposite.canvas);

  await page.evaluate(() => window.__HD_SPIKE_API__.stopRecording());
  await page.waitForFunction(() => window.__HD_SPIKE__.state === 'saved' || window.__HD_SPIKE__.state === 'error',
    null, { timeout: 8000 });
  const blob = await page.evaluate(() => window.__HD_SPIKE__.blob);
  const state = await page.evaluate(() => window.__HD_SPIKE__.state);
  check('MediaRecorder 生成非空成片 blob', blob && blob.size > 1000,
    { state, blob, errors: await page.evaluate(() => window.__HD_SPIKE__.errors) });

  // 音频轨并入合成流（真机 r132 无声 bug 的回归门禁）
  const recInfo = await page.evaluate(() => window.__HD_SPIKE__.recorder);
  const streamAudio = (streamInfo && streamInfo.audioTracks) || 0;
  check('音频轨并入合成流（成片有声）',
    recInfo && recInfo.audioTracksMerged === streamAudio && recInfo.captureStreamTracks >= 1 + streamAudio,
    { streamAudio, recorder: recInfo });

  // 像素采样：校验画面里确实出现大量白色提词文字（区别于旧版只有摄像头帧）
  const whitePixels = await page.evaluate(() => {
    const c = document.getElementById('out');
    const cx = c.getContext('2d');
    const d = cx.getImageData(0, Math.round(c.height*0.22), c.width, Math.round(c.height*0.3)).data;
    let white = 0, total = 0;
    for (let i=0;i<d.length;i+=16){ total++; if (d[i]>235 && d[i+1]>235 && d[i+2]>235) white++; }
    return { white, total, ratio: total?white/total:0 };
  });
  check('提词文字像素可见（白色文字占比 > 0.2%）', whitePixels.ratio > 0.002, whitePixels);

  result.chromium = {
    deviceClass: 'Chromium desktop + --use-fake-device-for-media-stream',
    userAgent: streamInfo && (await page.evaluate(() => navigator.userAgent)),
    capability: await page.evaluate(() => window.__HD_SPIKE__.capability),
    stream: streamInfo,
    composite: midComposite,
    recorder: await page.evaluate(() => window.__HD_SPIKE__.recorder),
    blob: blob,
    whitePixels: whitePixels,
    pageErrors: errors,
    delivery: await page.evaluate(() => window.__HD_SPIKE__.delivery)
  };
  await browser.close();
} catch (e) {
  result.chromium = { error: String(e && e.stack || e) };
  check('Chromium 代码层流程无异常', false, String(e));
}

// ---------------- WebKit（桌面）能力探测 ----------------
try {
  const browser = await webkit.launch();
  const page = await browser.newPage();
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__HD_SPIKE__, null, { timeout: 5000 });
  const cap = await page.evaluate(() => window.__HD_SPIKE__.capability);
  result.webkit = {
    deviceClass: 'Playwright WebKit desktop（≠ iOS WKWebView）',
    capability: cap,
    note: '此结果只说明桌面 WebKit 内核能力；Telegram iOS 必须用真机复测。'
  };
  check('WebKit 能力探测完成', !!cap && cap.gumType !== undefined, cap && { gumType: cap.gumType, mr: cap.mediaRecorderType });
  await browser.close();
} catch (e) {
  result.webkit = { error: String(e && e.stack || e) };
  check('WebKit 能力探测无异常', false, String(e));
}

server.close();
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log('=== 代码层验证汇总（非真机） ===');
for (const c of result.checks) console.log((c.pass ? 'PASS' : 'FAIL') + '  ' + c.name);
const failed = result.checks.filter(c => !c.pass);
console.log(`\n${result.checks.length - failed.length}/${result.checks.length} passed. 报告：${OUT}`);
process.exitCode = failed.length ? 1 : 0;
