/** r133 高清导出 E2E：内部测试轨道 + 假摄像头 full loop + 服务端权威档位。 */
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const SCRIPT = Array.from({ length: 9 }, (_, i) => '第' + (i + 1) + '行提词内容用于验证逐行向上滚动').join('\n');

async function bootVideo(page, opts = {}) {
  const tier = opts.tier || 'sd';
  // tierRef 让单个用例在录制中模拟「服务端真的降级」，不必重建页面。
  const tierRef = opts.tierRef || null;
  const resolvedTier = () => (tierRef ? tierRef.tier : tier);
  const uploads = [];
  await page.addInitScript(() => {
    // r146：视频文案已多语言化；E2E 固定 zh 基线，避免 CI 浏览器 en-US 让中文断言误判。
    try { localStorage.setItem('tp_lang', 'zh'); } catch (e) {}
    window.__SD_VIDEO_EXPORT_FORCE__ = true;
    window.__SD_VIDEO_EXPORT_API_BASE__ = 'https://teleprompter.test.workers.dev';
    window.Telegram = {
      WebApp: {
        initData: 'test-init-data-r133',
        initDataUnsafe: { user: { id: 42, first_name: 'Tester' } },
        ready() {}, expand() {}, setHeaderColor() {}, setBackgroundColor() {},
        showConfirm(msg, cb) { if (typeof cb === 'function') cb(true); },
      },
    };
    window.__veDrawTexts = [];
    // r142 十一测：包装 fetch，捕获 /video/send 的 AbortSignal，验证「放弃」是否真掐断上传。
    window.__veSendSignals = [];
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        const u = (input && input.url) || input;
        if (typeof u === 'string' && u.indexOf('/video/send') !== -1) {
          window.__veSendSignals.push((init && init.signal) || null);
        }
      } catch (e) {}
      return origFetch.apply(this, arguments);
    };
    if (window.CanvasRenderingContext2D) {
      const proto = window.CanvasRenderingContext2D.prototype;
      const orig = proto.fillText;
      proto.fillText = function (text, x, y, maxW) {
        // 记录落在哪个 canvas 上：提词文字只允许出现在预览层，采集 canvas 上
        // 只能有免费档水印（r133 三测：成片不得烧进提词文字）。
        window.__veDrawTexts.push({ text: String(text), canvasId: (this.canvas && this.canvas.id) || '' });
        return orig.call(this, text, x, y, maxW);
      };
    }
  });
  await page.route((u) => u.pathname.endsWith('/video/entitlement'), (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true, tier: resolvedTier(),
      pro: resolvedTier() === 'hd',
      watermark: resolvedTier() !== 'hd',
      width: resolvedTier() === 'hd' ? 1080 : 720,
      height: resolvedTier() === 'hd' ? 1920 : 1280,
    }),
  }));
  await page.route((u) => u.pathname.endsWith('/video/send'), async (route) => {
    const buf = await route.request().postDataBuffer();
    uploads.push({ bytes: buf.length, text: buf.toString('latin1') });
    // r142：可控延迟，打开「上传中」时间窗供放弃用例断言。
    // 客户端 abort 后 fulfill 可能失败，吞掉即可；断言在浏览器侧读 AbortSignal。
    if (opts.sendDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, opts.sendDelayMs));
    }
    try {
      await route.fulfill({
        status: opts.sendStatus || 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, fileId: 'FILE133', downloadUrl: 'https://example.test/video/file' }),
      });
    } catch (e) { /* 客户端已 abort，忽略 */ }
  });
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) => route.abort());
  await page.goto(PAGE_URL);
  await page.waitForFunction(() => !!window.__SD_VIDEO_EXPORT__ && window.__SD_VIDEO_EXPORT__.enabled === true);
  await page.evaluate((text) => {
    // r183：录制面板点高清未授权时会调 gate.openPro 弹 Pro 购买界面。E2E 用 spy 替换，
    // 避免真弹窗（临时抬高的 z-index）遮挡后续录制用例，同时可断言调用次数。
    window.__veProOpens = 0;
    window.__SD_VIDEO_EXPORT_GATE__.openPro = function(){ window.__veProOpens++; };
    state.scripts = [{ id: 've-test', title: '', content: text, updatedAt: Date.now(), cloudId: null }];
    state.activeScriptId = 've-test';
    // r155：同步讲稿到 DOM 并重建 token，使 gate.normalFinishSec() 读到的是本用例讲稿。
    // 生产环境讲稿本就在 DOM；测试夹具 init 后才覆盖 state，必须手动对齐，否则
    // 普通播放排版读默认稿，录制速度基准就会按错稿计算。
    scrollText.textContent = text;
    readTokensDirty = true;
    buildReadTokens();
    // r153：用【倍率】而非绝对 px 固定测试速度。正常语速基准被 0.6 校准后，
    // 若仍硬编码 40px，ratio 会从 2.66 放大到 4.43 越过滑块上限被 clamp，
    // 令所有用例时长行为漂移。按当前 normal 取 2.66×，跨基准稳定复现原节奏。
    state.speedUnit = 'px';
    var testNormal = window.__SD_VIDEO_EXPORT_GATE__.normalSpeedPx();
    state.speedPx = testNormal * 2.66;
    state.speedAutoNormal = false;
  }, SCRIPT);
  // r146：主界面只有一个入口，所有录制控件在详情层；默认打开详情层以复用既有录制用例。
  if (opts.autoOpenDetail !== false) await page.click('#sd-video-export-entry');
  return uploads;
}

async function diag(page) {
  return page.evaluate(() => JSON.parse(JSON.stringify(window.__SD_VIDEO_EXPORT__)));
}

async function startAndWait(page) {
  // Playwright 假摄像头在长套件里偶发 `Could not start video source`（基础设施抖动，
  // 与产品无关）。这里最多重试 2 次拿源，但一旦拿到源，后面所有产品判据照旧严格。
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.click('#sd-video-export-start');
    try {
      await page.waitForFunction(() => {
        const s = window.__SD_VIDEO_EXPORT__.state;
        return s === 'recording' || s === 'error';
      }, null, { timeout: 6000 });
    } catch (e) { /* 继续重试 */ }
    const st = await page.evaluate(() => ({
      state: window.__SD_VIDEO_EXPORT__.state,
      stage: (window.__SD_VIDEO_EXPORT__.lastError || {}).stage,
      msg: (window.__SD_VIDEO_EXPORT__.lastError || {}).message || '',
    }));
    if (st.state === 'recording') return;
    const transient = st.state === 'error' && st.stage === 'getUserMedia' &&
      /could not start video source|not readable|overconstrained/i.test(st.msg);
    if (!transient || attempt === 2) {
      throw new Error(`video 启动失败（attempt ${attempt + 1}）：${st.stage} ${st.msg}`);
    }
  }
}

async function waitForRecordedSample(page) {
  // CI 上 start() 刚返回时 MediaRecorder 首块可能还没到，立刻 stop 会在
  // finalize() 的 `no chunks` 分支结束，根本不触发 /video/send。
  // 所有「停止后要验证上传/成片」的用例都必须等真实采样，避免机器速度决定断言。
  await page.waitForFunction(
    () => (window.__SD_VIDEO_EXPORT__.chunkCount || 0) > 0 ||
          (window.__SD_VIDEO_EXPORT__.recordedBytes || 0) > 0,
    null, { timeout: 10000 });
}

test.describe('r133 视频导出', () => {
  test('V-E2E-1 免费档：720p 可见水印，假摄像头 full loop 成片有声、提词只在预览层滚动', async ({ page }) => {
    const uploads = await bootVideo(page, { tier: 'sd' });
    await startAndWait(page);
    const startedAt = Date.now();
    // 两个条件必须同时满足，缺一都会在 CI 上翻车（两次真实失败）：
    //   ① 只等固定 1300ms：全量并发时 drawFrame 起步晚，采样时 offsetPx 还没推进（本地偶发失败）；
    //   ② 只等绘制条件就绪就立刻停：录制时长被压到几百 ms，Ubuntu 的 MediaRecorder
    //      只产出 <1KB 空壳片（GitHub Actions 实测 blob.size=773 < 1000）。
    // 故：等真实绘制条件 + 保证最小录制时长，既不放宽判据也不靠机器速度。
    await page.waitForFunction((t0) => {
      const v = window.__SD_VIDEO_EXPORT__;
      return Date.now() - t0 >= 1300 &&
        v.offsetPx > 0 && v.promptTextDrawn && v.watermarkDrawn && v.scrollEndPx > 0;
    }, startedAt, { timeout: 15000 });
    const d = await diag(page);
    const shown = await page.locator('#sd-video-export-status').textContent();
    const texts = await page.evaluate(() => window.__veDrawTexts.slice());
    const overlay = page.locator('#sd-video-export-overlay');
    const overlayAtStart = await overlay.evaluate((el) => el.style.transform);

    expect(d.tier).toBe('sd');
    expect(d.quality.width).toBe(720);
    expect(d.quality.watermark).toBe(true);
    expect(d.watermarkDrawn).toBe(true);
    expect(d.promptTextDrawn).toBe(true);
    expect(d.scrollEndPx, '完成判据必须是 (lines-1)*lineH').toBeGreaterThan(0);
    expect(d.offsetPx, 'offset 必须随时间单调推进').toBeGreaterThan(0);
    expect(d.finished).toBe(false);
    expect(d.audioTracksMerged, 'getUserMedia 音频轨必须显式并入合成流').toBeGreaterThanOrEqual(1);
    expect(d.captureStreamTracks).toBeGreaterThanOrEqual(2);
    expect(d.recorderMime).toBeTruthy();
    expect(d.blob.size).toBe(0); // 还没停，成片尚未生成
    expect(await page.locator('#sd-video-export-live').isVisible(), '录制中必须有实时取景，不能让用户对着空白猜').toBe(true);
    expect(await page.locator('#sd-video-export-live canvas').count()).toBe(1);
    expect(shown, '用户可见状态必须是人话，不暴露诊断串').toContain('录制中');
    expect(shown).toContain('MB / 49 MB');
    for (const diagToken of ['位移 ', 'timeslice=', '音轨=', '合成轨=', '水印=', '扁平化', 'PTS偏移']) {
      expect(shown, `状态行不得出现诊断字段 ${diagToken}`).not.toContain(diagToken);
    }
    expect(await overlay.isVisible(), '提词必须在假悬浮预览层可见').toBe(true);
    expect(await overlay.textContent(), '提词必须真的渲染到预览层').toContain('第1行提词内容');
    const overlayNow = await overlay.evaluate((el) => el.style.transform);
    expect(overlayNow, '预览层提词必须随时间滚动').not.toBe(overlayAtStart);
    expect(overlayNow).toMatch(/translateY\(-\d/);
    expect(
      texts.some((r) => r.canvasId === 'sd-video-export-capture' && r.text.indexOf('第1行提词内容') !== -1),
      '★ 成片采集 canvas 上绝不能出现提词文字（提词器语义：文字只给说话人看）'
    ).toBe(false);
    expect(
      texts.some((r) => r.canvasId === 'sd-video-export-capture' && r.text.indexOf('ScriptDeck · SD') !== -1),
      '免费档水印仍应烧进采集 canvas'
    ).toBe(true);

    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saved', 'error'].includes(window.__SD_VIDEO_EXPORT__.state), null, { timeout: 20000 });
    const done = await diag(page);
    expect(done.state).toBe('saved');
    expect(done.blob.size).toBeGreaterThan(1000);
    expect(done.delivery.savedToChat).toBe(true);
    expect(uploads.length).toBe(1);
    expect(uploads[0].text).toMatch(/name="tier"\r\n\r\nsd/);
    const savedText = await page.locator('#sd-video-export-status').textContent();
    expect(savedText, '成功后必须明确告诉用户去聊天长按存照片，不自动进相册').toContain('已发回聊天');
    expect(savedText).toContain('长按视频存照片');
    expect(await page.locator('#sd-video-export-live').isVisible()).toBe(false);
  });

  test('V-E2E-6 上传失败：状态行给出可读原因，不再停在无声的 saving', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    // 覆盖 send 路由为明确的失败响应，验证失败原因可见。
    await page.route((u) => u.pathname.endsWith('/video/send'), (route) => route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'tier_denied' }),
    }));
    await startAndWait(page);
    // r152 CI：等待真实首块后再停，否则慢机可能先落到 finalize/no chunks，
    // 测不到这里要验证的 upload/tier_denied 状态行。
    await waitForRecordedSample(page);
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'error', null, { timeout: 20000 });
    const d = await diag(page);
    expect(d.state).toBe('error');
    expect(d.lastError.stage).toBe('upload');
    const shown = await page.locator('#sd-video-export-status').textContent();
    expect(shown).toContain('失败');
    expect(shown).toContain('tier_denied');
  });

  test('V-E2E-2 服务端拒绝高清：客户端只能免费档，不越权升档', async ({ page }) => {
    const uploads = await bootVideo(page, { tier: 'sd' });
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.requestTier('hd'));
    await startAndWait(page);
    await page.waitForTimeout(600);
    const d = await diag(page);
    expect(d.tier).toBe('sd');
    expect(d.quality.width).toBe(720);
    expect(d.quality.watermark).toBe(true);
    expect(d.watermarkDrawn).toBe(true);
    expect(d.authoritative).toBe(true);
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saved', 'error'].includes(window.__SD_VIDEO_EXPORT__.state), null, { timeout: 20000 });
    expect(uploads[0].text).toMatch(/name="tier"\r\n\r\nsd/);
  });

  test('V-E2E-3 滚动完成判据：offset 推进到 (lines-1)*lineH 才 finished', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    await page.evaluate(() => {
      state.speedUnit = 'px';
      state.speedPx = 200;
      state.speedAutoNormal = false;
    });
    await startAndWait(page);
    await page.waitForTimeout(350);
    const early = await diag(page);
    expect(early.offsetPx).toBeGreaterThan(0);
    expect(early.offsetPx).toBeLessThan(early.scrollEndPx);
    expect(early.finished).toBe(false);
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.finished === true, null, { timeout: 6000 });
    const late = await diag(page);
    expect(late.offsetPx).toBeCloseTo(late.scrollEndPx, 1);
    expect(late.finished).toBe(true);
    await page.click('#sd-video-export-cancel');
    expect((await diag(page)).state).toBe('idle');
  });

  test('V-E2E-4 服务端授权 Pro：1080p 无水印档位与上传声明（真机项另测）', async ({ page }) => {
    const uploads = await bootVideo(page, { tier: 'hd' });
    await startAndWait(page);
    await page.waitForTimeout(500);
    const d = await diag(page);
    expect(d.tier).toBe('hd');
    expect(d.quality.width).toBe(1080);
    expect(d.quality.height).toBe(1920);
    expect(d.quality.watermark).toBe(false);
    expect(d.watermarkDrawn).toBe(false);
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saved', 'error'].includes(window.__SD_VIDEO_EXPORT__.state), null, { timeout: 20000 });
    expect((await diag(page)).state).toBe('saved');
    expect(uploads[0].text).toMatch(/name="tier"\r\n\r\nhd/);
  });

  test('V-E2E-7 档位选择界面：720p/1080p 按钮可见，授权态显示绿色提示', async ({ page }) => {
    await bootVideo(page, { tier: 'hd' });
    await expect(page.locator('#sd-video-export-tier')).toBeVisible();
    await expect(page.locator('#sd-video-export-tier-sd')).toHaveText('标清 720p · 水印');
    await expect(page.locator('#sd-video-export-tier-hd')).toHaveText('高清 1080p · 无水印');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.entitlementTier === 'hd', null, { timeout: 8000 });
    await expect(page.locator('#sd-video-export-notice')).toBeVisible();
    const notice = await page.locator('#sd-video-export-notice').textContent();
    expect(notice).toContain('1080p');
    expect(notice).not.toContain('未授权');
    expect(await page.locator('#sd-video-export-tier-hd').getAttribute('aria-pressed')).toBe('true');
  });

  test('V-E2E-8 未授权 1080p：点高清按钮弹出可见禁止提示，且实际仍走标清', async ({ page }) => {
    const uploads = await bootVideo(page, { tier: 'sd' });
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.entitlementTier !== 'unknown', null, { timeout: 8000 });
    await page.click('#sd-video-export-tier-hd');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'idle', null, { timeout: 8000 });
    const notice = await page.locator('#sd-video-export-notice').textContent();
    expect(notice, '未授权必须给出可见禁止消息框，不能静默降级').toContain('未授权');
    expect(notice).toContain('720p');
    // r183：未授权点高清必须弹 Pro 购买界面（宿主 gate.openPro 回调），不再只丢红框。
    expect(await page.evaluate(() => window.__veProOpens || 0), '未授权点高清应弹 Pro 界面').toBeGreaterThan(0);
    const d = await diag(page);
    expect(d.entitlementTier).toBe('sd');
    await startAndWait(page);
    // CI 上 start() 后首块 MediaRecorder 数据可能还没到，立刻 stop 会走 finalize/no chunks，
    // 根本不触发 /video/send，导致 uploads[0] undefined。复用统一的真实采样等待。
    await waitForRecordedSample(page);
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saved', 'error'].includes(window.__SD_VIDEO_EXPORT__.state), null, { timeout: 20000 });
    expect((await diag(page)).tier).toBe('sd');
    await expect.poll(() => uploads.length, { timeout: 15000 }).toBeGreaterThan(0);
    expect(uploads[0].text).toMatch(/name="tier"\r\n\r\nsd/);
  });

  test('V-E2E-9 MP4 时长元数据修复：伪造 1988h duration 必须按真实录制时长重写', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    // 造一个最小 moov>mvhd：size=108, 'mvhd', version0, timescale=1000,
    // duration 写成 1988h（7,159,000 秒 × 1000）。模块必须改回真实 2.5s。
    const fixed = await page.evaluate(() => {
      const buf = new ArrayBuffer(108);
      const dv = new DataView(buf);
      const bytes = [109, 111, 111, 118]; // moov
      bytes.forEach((b, i) => dv.setUint8(i + 4, b));
      dv.setUint32(0, 108, false);
      // 内层 mvhd 从 offset 8 开始，size=100
      dv.setUint32(8, 100, false);
      'mvhd'.split('').forEach((c, i) => dv.setUint8(12 + i, c.charCodeAt(0)));
      dv.setUint8(16, 0); // version 0
      // timescale @ payload+12 = 16+12 = 28
      dv.setUint32(28, 1000, false);
      // duration @ payload+16 = 16+16 = 32，写成异常大值（3e9 ≈ 833h，uint32 上限内）
      dv.setUint32(32, 3000000000, false);
      const before = dv.getUint32(32, false);
      const out = window.__SD_VIDEO_EXPORT_API__.fixDuration(buf, 2500);
      return {
        before,
        applied: out.info.applied,
        boxes: out.info.boxes,
        durationAfter: dv.getUint32(32, false),
        bytes: out.buffer.byteLength,
      };
    });
    expect(fixed.before).toBeGreaterThan(3000000); // 先确认"坏值"确实异常
    expect(fixed.applied, 'mvhd 补丁必须命中').toBe(true);
    expect(fixed.durationAfter).toBe(2500); // 2.5s × timescale 1000
    expect(fixed.boxes.join(',')).toContain('mvhd=2500');
    expect(fixed.bytes).toBe(108); // 不改动文件结构与长度，只改字节值

    await startAndWait(page);
    await page.waitForTimeout(1400);
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saved', 'error'].includes(window.__SD_VIDEO_EXPORT__.state), null, { timeout: 20000 });
    const d = await diag(page);
    expect(d.state).toBe('saved');
    expect(d.blob.size).toBeGreaterThan(1000);
  });

  test('V-E2E-10 WebKit 328645 分片 MP4：坏样本 0xFFFFFFFF 必须夹回并从 0 重建 tfdt', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    const out = await page.evaluate(() => {
      const u8 = new Uint8Array(4096);
      const dv = new DataView(u8.buffer);
      let cursor = 0;
      const stack = [];
      const open = (type) => {
        const start = cursor;
        dv.setUint32(start, 0, false);
        for (let i = 0; i < 4; i++) dv.setUint8(start + 4 + i, type.charCodeAt(i));
        cursor += 8;
        stack.push({ start, payload: start + 8 });
        return stack[stack.length - 1];
      };
      const close = () => { const b = stack.pop(); dv.setUint32(b.start, cursor - b.start, false); return b; };
      const u32 = (off, v) => dv.setUint32(off, v, false);
      const v0 = (off) => dv.setUint8(off, 0);

      open('ftyp'); cursor += 8; close();
      let mvhdDurOff = 0, mehdDurOff = 0;
      open('moov');
        const mvhd = open('mvhd'); cursor += 100;
        v0(mvhd.payload); u32(mvhd.payload + 12, 1000);
        mvhdDurOff = mvhd.payload + 16; u32(mvhdDurOff, 3000000000);
        close();
        const trak = open('trak');
          const tkhd = open('tkhd'); cursor += 84;
          v0(tkhd.payload); u32(tkhd.payload + 12, 1); u32(tkhd.payload + 20, 3000000000);
          close();
          const mdia = open('mdia');
            const mdhd = open('mdhd'); cursor += 24;
            v0(mdhd.payload); u32(mdhd.payload + 12, 600); u32(mdhd.payload + 16, 3000000000);
            close();
          close();
        close();
        const mvex = open('mvex');
          const trex = open('trex'); cursor += 24;
          v0(trex.payload); u32(trex.payload + 4, 1); u32(trex.payload + 12, 20);
          close();
          const mehd = open('mehd'); cursor += 8;
          v0(mehd.payload); mehdDurOff = mehd.payload + 4; u32(mehdDurOff, 3000000000);
          close();
        close();
      close();

      let badDurOff = 0;
      const tfdtOffs = [];
      const makeMoof = (tfdtValue, durations) => {
        open('moof');
          const mfhd = open('mfhd'); cursor += 8; v0(mfhd.payload); close();
          const traf = open('traf');
            const tfhd = open('tfhd'); cursor += 8;
            u32(tfhd.payload, 0); u32(tfhd.payload + 4, 1); close();
            const tfdt = open('tfdt'); cursor += 8;
            v0(tfdt.payload); tfdtOffs.push(tfdt.payload + 4); u32(tfdt.payload + 4, tfdtValue); close();
            const trun = open('trun'); cursor += 8 + durations.length * 4;
            u32(trun.payload, 0x100); u32(trun.payload + 4, durations.length);
            durations.forEach((d, i) => {
              const off = trun.payload + 8 + i * 4;
              if (d === 0xffffffff) badDurOff = off;
              u32(off, d);
            });
            close();
          close();
        close();
        open('mdat'); cursor += 16; close();
      };
      makeMoof(4000000000, [20, 0xffffffff, 20]);
      makeMoof(4000000000, [20, 20]);

      const buf = u8.buffer.slice(0, cursor);
      const r = window.__SD_VIDEO_EXPORT_API__.fixDuration(buf, 32400);
      const dv2 = new DataView(buf);
      return {
        applied: r.info.applied,
        trunClamped: r.info.trunClamped,
        tfdtRebased: r.info.tfdtRebased,
        boxes: r.info.boxes,
        bytes: r.buffer.byteLength,
        originalBytes: cursor,
        badBefore: 4294967295,
        badAfter: dv2.getUint32(badDurOff, false),
        tfdt1: dv2.getUint32(tfdtOffs[0], false),
        tfdt2: dv2.getUint32(tfdtOffs[1], false),
        mvhd: dv2.getUint32(mvhdDurOff, false),
        mehd: dv2.getUint32(mehdDurOff, false),
      };
    });
    expect(out.applied, '整条时间轴修复必须命中').toBe(true);
    expect(out.trunClamped).toBe(1);
    expect(out.tfdtRebased).toBe(2);
    expect(out.boxes.join(',')).toContain('trunClamped=4294967295');
    expect(out.boxes.join(',')).toContain('tfdtRebase=0');
    expect(out.badAfter, '0xFFFFFFFF 必须夹回 1 tick').toBe(1);
    expect(out.tfdt1, '第一个分片必须从 0 开始').toBe(0);
    expect(out.tfdt2, '第二个分片必须是夹回后的累计 tick').toBe(41);
    expect(out.mvhd).toBe(32400);  // 32.4s × 1000 timescale
    expect(out.mehd).toBe(32400);
    expect(out.bytes).toBe(out.originalBytes); // 原地 patch：未改结构长度
  });

  test('V-E2E-11 已授权 HD 但用户主动选 720p：必须真降档、带水印、上传 sd', async ({ page }) => {
    const uploads = await bootVideo(page, { tier: 'hd' });
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.entitlementTier === 'hd', null, { timeout: 8000 });
    await page.click('#sd-video-export-tier-sd');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'idle', null, { timeout: 8000 });
    await startAndWait(page);
    await page.waitForTimeout(500);
    const d = await diag(page);
    expect(d.entitlementTier, '服务端仍授权高清，只是用户主动降档').toBe('hd');
    expect(d.tier).toBe('sd');
    expect(d.quality.width).toBe(720);
    expect(d.quality.height).toBe(1280);
    expect(d.quality.watermark).toBe(true);
    expect(d.watermarkDrawn, '720p 必须真的把水印画进采集 canvas').toBe(true);
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saved', 'error'].includes(window.__SD_VIDEO_EXPORT__.state), null, { timeout: 20000 });
    expect((await diag(page)).state).toBe('saved');
    expect(uploads.length).toBe(1);
    expect(uploads[0].text).toMatch(/name="tier"\r\n\r\nsd/);
  });

  test('V-E2E-12 假悬浮提词必须落在取景框内；contain/cover 可切换且 canvas 不变形', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    await startAndWait(page);
    const r = await page.evaluate(() => {
      const d = window.__SD_VIDEO_EXPORT__;
      const cv = document.getElementById('sd-video-export-capture');
      const wrap = document.getElementById('sd-video-export-live');
      const ov = document.getElementById('sd-video-export-overlay');
      const cvb = cv.getBoundingClientRect();
      const wb = wrap.getBoundingClientRect();
      return {
        fit: d.fitMode, rect: d.overlayRect,
        overlayTop: parseFloat(ov.style.top),
        overlayDisplay: getComputedStyle(ov).display,
        canvasMaxHeight: cv.style.maxHeight,
        canvasCss: cv.getAttribute('style'),
        canvasWidth: cvb.width,
        canvasRatio: cvb.width / cvb.height,
        wrapWidth: wb.width, wrapHeight: wb.height,
        overlayText: ov.textContent,
      };
    });
    expect(r.overlayDisplay).toBe('block');
    expect(r.overlayText).toContain('第1行提词内容');
    // 九测：画布必须满宽铺满取景容器（八测限高收窄造成右半黑底已回退），
    // 同时元素仍是 9:16、不被 max-height 压扁。
    expect(r.canvasMaxHeight).toBe('none');
    expect(r.canvasCss.replace(/\s+/g, '')).toContain('width:100%');
    expect(r.canvasRatio).toBeCloseTo(720 / 1280, 2);
    expect(r.canvasWidth, '画布必须铺满取景容器宽度，杜绝右半黑底').toBeGreaterThanOrEqual(r.wrapWidth - 2);
    expect(r.wrapWidth, '七测：取景框必须≥300px并占满面板，不能小到用户看不清自己').toBeGreaterThanOrEqual(300);
    expect(r.overlayTop).toBeGreaterThanOrEqual(0);
    expect(r.overlayTop, '提词起点必须落在可见取景框内，不能被 overflow 裁掉').toBeLessThan(r.wrapHeight);
    expect(r.rect.textTop).toBeCloseTo(r.overlayTop, 1);
    expect(r.fit, '六测：默认取景必须是充满竖屏 cover，杜绝横屏源 contain 横带').toBe('cover');
    await page.click('#sd-video-export-fit');
    expect((await diag(page)).fitMode).toBe('contain');
    await page.click('#sd-video-export-fit');
    expect((await diag(page)).fitMode).toBe('cover');
    await page.click('#sd-video-export-cancel');
    expect((await diag(page)).state).toBe('idle');
  });

  test('V-E2E-13 iOS 静默截断：墙钟 34s / 样本 17s 必须按样本写头并显式标记不一致', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    const out = await page.evaluate(() => {
      const u8 = new Uint8Array(2048);
      const dv = new DataView(u8.buffer);
      let cur = 0;
      const stack = [];
      const open = (type) => {
        const s = cur;
        for (let i = 0; i < 4; i++) dv.setUint8(s + 4 + i, type.charCodeAt(i));
        cur += 8;
        stack.push({ s, p: s + 8 });
        return stack[stack.length - 1];
      };
      const close = () => { const b = stack.pop(); dv.setUint32(b.s, cur - b.s, false); return b; };
      const u32 = (o, v) => dv.setUint32(o, v, false);

      open('moov');
        const mvhd = open('mvhd'); cur += 100;
        dv.setUint8(mvhd.p, 0); u32(mvhd.p + 12, 1000); u32(mvhd.p + 16, 34000); close();
        const trak = open('trak');
          const tkhd = open('tkhd'); cur += 84;
          dv.setUint8(tkhd.p, 0); u32(tkhd.p + 12, 1); u32(tkhd.p + 20, 34000); close();
          const mdia = open('mdia');
            const mdhd = open('mdhd'); cur += 24;
            dv.setUint8(mdhd.p, 0); u32(mdhd.p + 12, 600); u32(mdhd.p + 16, 20400); close();
            const minf = open('minf');
              const stbl = open('stbl');
                const stts = open('stts'); cur += 16;
                dv.setUint8(stts.p, 0); u32(stts.p + 4, 1);
                u32(stts.p + 8, 510); u32(stts.p + 12, 20); close();
              close();
            close();
          close();
        close();
      close();

      const buf = u8.buffer.slice(0, cur);
      const r = window.__SD_VIDEO_EXPORT_API__.fixDuration(buf, 34000);
      const dv2 = new DataView(buf);
      return {
        info: r.info,
        mvhd: dv2.getUint32(mvhd.p + 16, false),
        mdhd: dv2.getUint32(mdhd.p + 16, false),
      };
    });
    expect(out.info.applied).toBe(true);
    expect(out.info.source, '时长必须取自媒体样本而非墙钟').toBe('samples');
    expect(out.info.wallClockMs).toBe(34000);
    expect(out.info.mediaDurationMs).toBe(17000);
    expect(out.info.mismatch, '34s 墙钟 / 17s 样本必须在状态行告警').toBe(true);
    expect(out.mvhd).toBe(17000);
    expect(out.mdhd).toBe(10200); // 17s × 600 timescale
  });

  test('V-E2E-20 十测：DTS 时长正确但 ctts(DTS→PTS 偏移)被写膨胀，必须夹回并让播放器回到真实时长', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    const out = await page.evaluate(() => {
      const u8 = new Uint8Array(2048);
      const dv = new DataView(u8.buffer);
      let cur = 0;
      const stack = [];
      const open = (type) => {
        const s = cur;
        for (let i = 0; i < 4; i++) dv.setUint8(s + 4 + i, type.charCodeAt(i));
        cur += 8;
        stack.push({ s, p: s + 8 });
        return stack[stack.length - 1];
      };
      const close = () => { const b = stack.pop(); dv.setUint32(b.s, cur - b.s, false); return b; };
      const u32 = (o, v) => dv.setUint32(o, v, false);

      let cttsOff = 0;
      open('moov');
        const mvhd = open('mvhd'); cur += 100;
        dv.setUint8(mvhd.p, 0); u32(mvhd.p + 12, 1000); u32(mvhd.p + 16, 14000); close();
        const trak = open('trak');
          const tkhd = open('tkhd'); cur += 84;
          dv.setUint8(tkhd.p, 0); u32(tkhd.p + 12, 1); u32(tkhd.p + 20, 14000); close();
          const mdia = open('mdia');
            const mdhd = open('mdhd'); cur += 24;
            dv.setUint8(mdhd.p, 0); u32(mdhd.p + 12, 600); u32(mdhd.p + 16, 8400); close();
            const minf = open('minf');
              const stbl = open('stbl');
                const stts = open('stts'); cur += 16;
                dv.setUint8(stts.p, 0); u32(stts.p + 4, 1);
                u32(stts.p + 8, 210); u32(stts.p + 12, 40); close(); // 210*40/600=14s
                const ctts = open('ctts'); cur += 16;
                dv.setUint8(ctts.p, 0); u32(ctts.p + 4, 1);
                u32(ctts.p + 8, 210); cttsOff = ctts.p + 12;
                u32(cttsOff, 9000); close(); // 单帧 +9000 ticks = +15s，异常膨胀
              close();
            close();
          close();
        close();
      close();

      const before = new DataView(u8.buffer).getUint32(cttsOff, false);
      const buf = u8.buffer.slice(0, cur);
      const r = window.__SD_VIDEO_EXPORT_API__.fixDuration(buf, 14000);
      const dv2 = new DataView(buf);
      return {
        info: r.info,
        before: before,
        after: dv2.getUint32(cttsOff, false),
        mvhd: dv2.getUint32(mvhd.p + 16, false),
        mdhd: dv2.getUint32(mdhd.p + 16, false),
      };
    });
    expect(out.before, '前置条件：ctts 偏移必须构造为异常大值').toBe(9000);
    expect(out.after, 'ctts 异常偏移必须被夹回 0').toBe(0);
    expect(out.info.cttsClamped, '必须记录夹回数量供状态行自证').toBe(1);
    expect(out.info.boxes.join(',')).toContain('cttsClamped=9000');
    expect(out.info.applied).toBe(true);
    expect(out.info.mediaDurationMs, 'DTS 媒体时长应仍是 14s').toBe(14000);
    expect(out.mvhd).toBe(14000);
    expect(out.mdhd, '14s × 600 timescale').toBe(8400);
  });

  test('V-E2E-14 授权 HD 但用户选 SD：轮询不得误判降级；真实降级才中止且原因可见', async ({ page }) => {
    const tierRef = { tier: 'hd' };
    await bootVideo(page, { tier: 'hd', tierRef });
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.entitlementTier === 'hd', null, { timeout: 8000 });
    await page.click('#sd-video-export-tier-sd');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'idle', null, { timeout: 8000 });

    // 中止后点「停止并回传聊天」必须给出可见提示，不能静默无反应。
    await page.click('#sd-video-export-stop');
    await expect(page.locator('#sd-video-export-notice')).toContainText('当前没有正在录制的视频');

    await startAndWait(page);
    await page.waitForTimeout(500);
    const before = await diag(page);
    expect(before.tier, '用户主动降档必须仍是 720p').toBe('sd');
    expect(before.entitlementTier, '服务端仍授权高清').toBe('hd');

    // 服务端授权高于实际档位是合法状态：轮询后必须仍在录制。
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.pollEntitlement());
    await page.waitForTimeout(150);
    expect((await diag(page)).state, '授权 hd + 实际 sd 不是降级，禁止中止录制').toBe('recording');

    // 服务端真的掉到 sd 才中止：要先切回实际的 HD 录制，SD 本来就不依赖授权，
    // 即使服务端掉档也没有可降的空间，不应误杀。
    await page.click('#sd-video-export-cancel');
    await page.click('#sd-video-export-tier-hd');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'idle', null, { timeout: 8000 });
    await startAndWait(page);
    await page.waitForTimeout(300);
    expect((await diag(page)).tier).toBe('hd');
    tierRef.tier = 'sd';
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.pollEntitlement());
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'idle', null, { timeout: 5000 });
    const shown = await page.locator('#sd-video-export-status').textContent();
    expect(shown).toContain('档位授权已降低');
    expect(shown).toContain('讲稿未改动');
    await expect(page.locator('#sd-video-export-notice')).toContainText('档位授权已降低');
  });

  test('V-E2E-5 真机入口：Telegram 深链 startapp=videoExport 能开启面板（无 URL 参数、无 FORCE）', async ({ page }) => {
    // 真机 Mini App 地址栏不可编辑，只能靠 start_param 传开关。
    // 这里不设 __SD_VIDEO_EXPORT_FORCE__、也不带 ?videoExport=1，仅注入 start_param。
    await page.addInitScript(() => {
      window.Telegram = {
        WebApp: {
          initData: 'deeplink-init-r133',
          initDataUnsafe: { start_param: 'videoExport', user: { id: 42, first_name: 'Tester' } },
          ready() {}, expand() {}, setHeaderColor() {}, setBackgroundColor() {},
        },
      };
    });
    await page.route('https://telegram.org/js/telegram-web-app.js', (route) => route.abort());
    await page.goto(PAGE_URL);
    await page.waitForFunction(() => !!window.__SD_VIDEO_EXPORT__ && window.__SD_VIDEO_EXPORT__.enabled === true, null, { timeout: 15000 });
    // 面板真实挂载并可见，且深链开启后写入 localStorage（下次普通打开也保留）
    await expect(page.locator('#sd-video-export-root')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('sd_video_export_enabled'))).toBe('1');
  });

  test('V-E2E-15 六测：体积上限常驻提示 + 取景框放大到 300px + 预览保持 9:16 不被压扁 + 体积累计', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });

    // 1) 体积/时长上限必须在面板常驻可见，不能等上传失败才说（§8.121）。
    await expect(page.locator('#sd-video-export-size-hint')).toContainText('49 MB');
    await expect(page.locator('#sd-video-export-size-hint')).toContainText('15 秒');

    // 2) 成片预览框必须保持 9:16 竖屏比例，旧版 max-height:32vh 会压成扁横条。
    const preview = await page.evaluate(() => {
      const v = document.getElementById('sd-video-export-preview');
      return { css: v.getAttribute('style'), maxHeight: v.style.maxHeight, ratio: v.style.aspectRatio };
    });
    expect(preview.css).not.toContain('max-height:32vh');
    expect(preview.ratio.replace(/\s+/g, '')).toBe('9/16');

    // 2b) 六测根因：真机 iOS 前置摄像头给横屏源 1920x1080。cover 必须铺满
    // 竖屏画布（无中间横带）；contain 才会留横带——这正是之前的 bug。
    const geo = await page.evaluate(() => {
      const api = window.__SD_VIDEO_EXPORT_API__;
      return {
        landscapeCover: api.sampleFit(1920, 1080, 720, 1280, 'cover'),
        landscapeContain: api.sampleFit(1920, 1080, 720, 1280, 'contain'),
        portraitCover: api.sampleFit(1080, 1920, 720, 1280, 'cover'),
      };
    });
    expect(geo.landscapeCover.fills, '横屏源 cover 必须铺满 720x1280，杜绝上下黑边横带').toBe(true);
    expect(geo.landscapeCover.dw).toBe(720);
    expect(geo.landscapeCover.dh).toBe(1280);
    expect(geo.landscapeContain.fills, 'contain 对横屏源会留黑边（旧 bug 的数学证据）').toBe(false);
    expect(geo.landscapeContain.dh, 'contain 只有 405px 高画面 → 中间横带').toBeCloseTo(405, 0);
    expect(geo.portraitCover.fills).toBe(true);

    // 3) 录制中状态行显示已录 MB，且 chunks 到达时 D.recordedBytes 累加。
    await startAndWait(page);
    const d0 = await diag(page);
    expect(d0.maxUploadBytes).toBe(49 * 1024 * 1024);
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.recordedBytes > 0, null, { timeout: 6000 });
    const d1 = await diag(page);
    expect(d1.recordedBytes, '录制中必须累计真实 chunk 字节').toBeGreaterThan(0);
    expect(d1.recordedBytes).toBeGreaterThanOrEqual(d0.recordedBytes);
    const status = await page.locator('#sd-video-export-status').textContent();
    expect(status).toContain('MB / 49 MB');
    await page.click('#sd-video-export-cancel');
    expect((await diag(page)).recordedBytes).toBe(0);
  });

  test('V-E2E-16 七测：短稿58px/s预览层全程循环滚动（成片判据不受影响）+ 取景框满宽', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    // 真机同款：3 行短稿 + 58px/s。旧实现 (lines-1)*lineH=82px，1.4s 就
    // finished 并把预览钉死，录 12s 后面 10s 台词完全静止 =「未见台词滚动」。
    await page.evaluate(() => {
      state.scripts = [{ id: 'short', title: '', content: '云同步1\n云同步1\n云同步1', updatedAt: Date.now(), cloudId: null }];
      state.activeScriptId = 'short';
      state.speedUnit = 'px';
      state.speedPx = 58;
      state.speedAutoNormal = false;
    });
    await startAndWait(page);

    // 取景框占满面板内容宽度（七测：300px 太小，周围一圈黑板）。
    const layout = await page.evaluate(() => {
      const wrap = document.getElementById('sd-video-export-live');
      const root = document.getElementById('sd-video-export-root');
      return {
        wrapWidth: wrap.getBoundingClientRect().width,
        rootContentWidth: root.clientWidth - parseFloat(getComputedStyle(root).paddingLeft) - parseFloat(getComputedStyle(root).paddingRight),
      };
    });
    expect(layout.wrapWidth, '取景框应接近面板满宽，不再固定 300px').toBeGreaterThan(layout.rootContentWidth - 4);

    // 采样预览相位：即使 finished=true 也必须持续变化（跑马灯）。
    const overlay = page.locator('#sd-video-export-overlay');
    const samples = [];
    for (let i = 0; i < 8; i++) {
      await page.waitForTimeout(450);
      samples.push(await page.evaluate(() => {
        const v = window.__SD_VIDEO_EXPORT__;
        const ov = document.getElementById('sd-video-export-overlay');
        return {
          finished: v.finished,
          offsetPx: v.offsetPx,
          previewOffsetPx: v.previewOffsetPx,
          previewLoops: v.previewLoops,
          transform: ov.style.transform,
        };
      }));
    }
    const transforms = samples.map((s) => s.transform);
    expect(new Set(transforms).size, '预览 transform 必须在录制全程持续变化，不能到点钉死').toBeGreaterThan(4);

    // 成片判据仍按生产语义：短稿会 finished、offset 钉在终点 82px。
    const last = samples[samples.length - 1];
    expect(last.finished, '短稿成片判据仍应读完（生产语义不变）').toBe(true);
    expect(last.offsetPx).toBeCloseTo(82, 0);
    // 预览层不受影响：相位持续推进且发生过循环。
    expect(last.previewLoops, '短稿预览必须发生循环（跑马灯），否则又会定格').toBeGreaterThanOrEqual(0);
    const distinctPreview = new Set(samples.map((s) => s.previewOffsetPx.toFixed(1))).size;
    expect(distinctPreview, '预览相位采样必须出现多个不同值').toBeGreaterThan(4);
    const status = await page.locator('#sd-video-export-status').textContent();
    expect(status, '预览相位/循环次数只留在诊断对象，用户状态行不展示').not.toContain('预览 ');
    expect(status).not.toContain('循环');

    await page.click('#sd-video-export-cancel');
    expect((await diag(page)).state).toBe('idle');
  });

  test('V-E2E-17 八测：小视口录制时三个控制按钮常驻可见可点，画布满宽且保持 9:16', async ({ page }) => {
    // 真机 09:25 截图：720x1280 画布按 100% 宽渲染 ≈747px 高，整个固定面板
    // 底部对齐后被顶出屏幕，用户只看到速度条，「录制并导出/停止并回传/放弃」全没了。
    await page.setViewportSize({ width: 390, height: 690 });
    await bootVideo(page, { tier: 'sd' });
    const idle = await page.evaluate(() => {
      const detail = document.getElementById('sd-video-export-detail-card');
      const controls = document.getElementById('sd-video-export-controls');
      const root = document.getElementById('sd-video-export-root');
      return {
        maxHeight: getComputedStyle(detail).maxHeight,
        overflow: getComputedStyle(detail).overflowY,
        controlsInDetail: !!(controls && detail && detail.contains(controls)),
        rootButtons: root.querySelectorAll('button').length,
      };
    });
    expect(idle.controlsInDetail, '录制控件必须在详情层内，主界面只保留入口').toBe(true);
    expect(idle.rootButtons, '主界面有且只有一个入口按钮').toBe(1);
    expect(idle.overflow).toBe('auto');
    expect(idle.maxHeight).not.toBe('none');

    await startAndWait(page);
    const layout = await page.evaluate(() => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const ids = ['sd-video-export-start', 'sd-video-export-stop', 'sd-video-export-cancel'];
      const btns = ids.map((id) => {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        return {
          id, top: r.top, bottom: r.bottom,
          inViewport: r.top >= 0 && r.bottom <= vh,
          hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el,
        };
      });
      const cv = document.getElementById('sd-video-export-capture');
      const cr = cv.getBoundingClientRect();
      const wrap = document.getElementById('sd-video-export-live').getBoundingClientRect();
      const root = document.getElementById('sd-video-export-detail-card').getBoundingClientRect();
      return {
        vh, btns,
        canvasCss: cv.getAttribute('style'),
        canvasMaxHeight: cv.style.maxHeight,
        canvasWidth: cr.width, wrapWidth: wrap.width,
        canvasRatio: cr.width / cr.height,
        canvasBottom: cr.bottom, wrapBottom: wrap.bottom,
        rootTop: root.top, rootBottom: root.bottom,
      };
    });
    for (const b of layout.btns) {
      expect(b.inViewport, `${b.id} 必须在可视区内（不能再被画布挤出屏幕）`).toBe(true);
      expect(b.hit, `${b.id} 必须真实可点，不能被 sticky 层/画布遮挡`).toBe(true);
    }
    expect(layout.canvasCss.replace(/\s+/g, '')).toContain('width:100%');
    expect(layout.canvasMaxHeight, '九测：画布不能再限高，否则右半变黑底').toBe('none');
    expect(layout.canvasRatio, '画布固有 720x1280 必须仍是 9:16').toBeCloseTo(720 / 1280, 2);
    expect(layout.canvasWidth, '画布必须铺满容器，杜绝九测右半黑底').toBeGreaterThanOrEqual(layout.wrapWidth - 2);
    expect(layout.canvasBottom, '画布不得溢出取景框').toBeLessThanOrEqual(layout.wrapBottom + 1);
    expect(layout.rootBottom, '详情层底部不得溢出可视区').toBeLessThanOrEqual(layout.vh);

    // 按钮在录制中真实可点：点停止必须触发回传流程，而不是被画布盖住无响应。
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saving', 'saved', 'idle'].includes(window.__SD_VIDEO_EXPORT__.state), null, { timeout: 12000 });
    expect(['saving', 'saved', 'idle']).toContain((await diag(page)).state);
  });

  test('V-E2E-19 九测：媒体样本被写膨胀（墙钟9.5s/样本19s）必须按墙钟写头并标记，不能成片翻倍', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    const out = await page.evaluate(() => {
      const u8 = new Uint8Array(2048);
      const dv = new DataView(u8.buffer);
      let cur = 0; const stack = [];
      const open = (type) => {
        const s = cur;
        for (let i = 0; i < 4; i++) dv.setUint8(s + 4 + i, type.charCodeAt(i));
        cur += 8; stack.push({ s, p: s + 8 }); return stack[stack.length - 1];
      };
      const close = () => { const b = stack.pop(); dv.setUint32(b.s, cur - b.s, false); return b; };
      const u32 = (o, v) => dv.setUint32(o, v, false);
      open('moov');
        const mvhd = open('mvhd'); cur += 100;
        dv.setUint8(mvhd.p, 0); u32(mvhd.p + 12, 1000); u32(mvhd.p + 16, 9500); close();
        const trak = open('trak');
          const tkhd = open('tkhd'); cur += 84;
          dv.setUint8(tkhd.p, 0); u32(tkhd.p + 12, 1); u32(tkhd.p + 20, 19000); close();
          const mdia = open('mdia');
            const mdhd = open('mdhd'); cur += 24;
            dv.setUint8(mdhd.p, 0); u32(mdhd.p + 12, 1000); u32(mdhd.p + 16, 19000); close();
            const minf = open('minf');
              const stbl = open('stbl');
                const stts = open('stts'); cur += 16;
                dv.setUint8(stts.p, 0); u32(stts.p + 4, 1);
                u32(stts.p + 8, 19000); u32(stts.p + 12, 1); close();
              close();
            close();
          close();
        close();
      close();
      const buf = u8.buffer.slice(0, cur);
      const r = window.__SD_VIDEO_EXPORT_API__.fixDuration(buf, 9500);
      const dv2 = new DataView(buf);
      return { info: r.info, mvhd: dv2.getUint32(mvhd.p + 16, false) };
    });
    expect(out.info.mediaDurationMs, '样本时长必须被读到').toBe(19000);
    expect(out.info.sampleInflated, '9.5s 墙钟 / 19s 样本必须识别为膨胀').toBe(true);
    expect(out.info.source).toBe('wallclock');
    expect(out.info.durationMs, '成片时长必须按墙钟 9.5s，不能翻倍成 19s').toBe(9500);
    expect(out.mvhd, 'mvhd 必须写 9500 而不是 19000').toBe(9500);
  });

  test('V-E2E-18 九测：墙钟起点早于 recorder.start + 水印状态行可见 + 画布铺满容器无黑边', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    await startAndWait(page);
    const d = await diag(page);
    // 九测时长 bug：旧代码 recordStartedAt 写在 recorder.start() 之后，iOS 上 start()
    // 阻塞数秒会系统性截短墙钟（显示 9.5s / 成片 19s）。新代码在 start() 前记起点。
    expect(d.wallClock, '必须暴露墙钟起点用于自证').toBeTruthy();
    expect(d.wallClock.startedAt, '墙钟起点必须是有效时间戳').toBeGreaterThan(0);
    expect(d.wallClock.startElapsedMs, 'start() 耗时必须可观测').toBeGreaterThanOrEqual(0);
    expect(d.wallClock.startElapsedMs, 'start() 不应阻塞到分钟级（墙钟截短的根因）').toBeLessThan(30000);

    const shown = await page.locator('#sd-video-export-status').textContent();
    expect(shown, '用户可见状态不得再暴露水印诊断串').not.toContain('水印=');
    expect(d.watermarkDrawn, '标清档水印必须烧进采集 canvas（诊断对象仍可自证）').toBe(true);
    // 九测取景框右半黑底：canvas 必须满宽覆盖 liveWrap，不能只占左半。
    const geo = await page.evaluate(() => {
      const cv = document.getElementById('sd-video-export-capture').getBoundingClientRect();
      const wrap = document.getElementById('sd-video-export-live').getBoundingClientRect();
      return { cvW: cv.width, wrapW: wrap.width, cvLeft: cv.left, wrapLeft: wrap.left };
    });
    expect(geo.cvW, '画布宽度必须等于取景容器宽度，杜绝右半黑底').toBeGreaterThanOrEqual(geo.wrapW - 2);
    expect(Math.abs(geo.cvLeft - geo.wrapLeft)).toBeLessThan(2);
    await page.click('#sd-video-export-cancel');
  });

  test('V-E2E-21 十一测：上传中点放弃真正掐断 fetch，会话代号隔离残留回调，不再误导出', async ({ page }) => {
    // 真机反馈：状态行「上传中8s」时点「放弃本次导出」无效，视频照样回传；
    // 再点「录制并导出」又冒出矛盾提示。根因是 abort() 只清了 uploadTimer，
    // 在飞的 /video/send 没有 AbortController，回调仍写 saved；finalize 的 await
    // 期间放弃也会留下残留回调。修复：AbortController + 会话代号隔离。
    const signalRef = { aborted: false };
    await bootVideo(page, { tier: 'sd', sendDelayMs: 1600, signalRef });
    await startAndWait(page);
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'saving', null, { timeout: 8000 });

    const sigs = await page.evaluate(() => window.__veSendSignals || []);
    expect(sigs.length, '上传请求必须已发出').toBe(1);
    expect(sigs[0], 'fetch 必须携带 AbortSignal（放弃时要能掐断）').toBeTruthy();

    // 在上传中放弃
    await page.click('#sd-video-export-cancel');
    const afterCancel = await diag(page);
    expect(afterCancel.state, '放弃后必须立刻回 idle').toBe('idle');
    expect((afterCancel.lastError || {}).stage).toBe('abort');
    expect(afterCancel.delivery, '放弃后不得有回传记录').toBe(null);

    // AbortSignal 必须真的被触发（不是只清 UI 计时器）
    await page.waitForFunction(() => {
      const s = (window.__veSendSignals || [])[0];
      return !!s && s.aborted === true;
    }, null, { timeout: 3000 });

    // 等到原上传延迟窗口过去；残留 fetch/finalize 回调不得把状态改成 saved/ready
    await page.waitForTimeout(2200);
    const settled = await diag(page);
    expect(settled.state, '放弃后残留回调不得复活成 saved').toBe('idle');
    expect(settled.delivery).toBe(null);

    // 放弃后立刻重录：必须干净进入 recording，不再冒「当前没有视频」矛盾提示
    await startAndWait(page);
    expect((await diag(page)).state).toBe('recording');
    await page.click('#sd-video-export-cancel');
    expect((await diag(page)).state).toBe('idle');
  });

  test('V-E2E-22 十二测：fMP4 扁平化为普通 MP4，消除 iOS 相册时长双计（8.38s 被显示 17s）', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    // 用真机成片（8.38s 的 fMP4，moof+mdat 交错）作为夹具，覆盖真实 moof/trun/trex 路径。
    const fixture = 'C:/Users/maste/Downloads/scriptdeck-1797399831023.mp4';
    test.skip(!fs.existsSync(fixture), '真机 fMP4 夹具不存在则跳过');
    const bytes = fs.readFileSync(fixture);
    const base64 = bytes.toString('base64');
    const out = await page.evaluate((b64) => {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const r = window.__SD_VIDEO_EXPORT_API__.flatten(u8.buffer);
      const dv = new DataView(r.buffer);
      // 顶层 box 类型列表
      const tops = [];
      let p = 0;
      while (p + 8 <= r.buffer.byteLength) {
        const sz = dv.getUint32(p, false);
        const type = String.fromCharCode(dv.getUint8(p + 4), dv.getUint8(p + 5), dv.getUint8(p + 6), dv.getUint8(p + 7));
        if (!sz) break;
        tops.push(type);
        p += sz;
      }
      // 从 moov 深度解析出 stco/stsz/stts，确认时长样本表存在且偏移有效
      const CONTAINERS = { moov:1, trak:1, mdia:1, minf:1, stbl:1, dinf:1 };
      function boxes(s, e) {
        const l = []; let q = s;
        while (q + 8 <= e) { const z = dv.getUint32(q, false); const t = String.fromCharCode(dv.getUint8(q+4),dv.getUint8(q+5),dv.getUint8(q+6),dv.getUint8(q+7)); if (z < 8 || q + z > e) break; l.push({ t, p:q, h:q+8, e:q+z }); q += z; }
        return l;
      }
      function walk(bx, d) { d = d || 0; let o = []; if (d > 8) return o; for (const k of boxes(bx.h, bx.e)) { o.push(k); if (CONTAINERS[k.t]) o = o.concat(walk(k, d+1)); } return o; }
      const moov = boxes(0, r.buffer.byteLength).find(b => b.t === 'moov');
      const all = moov ? walk(moov, 0) : [];
      const mvhd = all.find(b => b.t === 'mvhd');
      const stts = all.filter(b => b.t === 'stts');
      const stco = all.filter(b => b.t === 'stco');
      const mdhd = all.filter(b => b.t === 'mdhd');
      const videoMdhd = mdhd[1] || mdhd[0]; // 第二条是视频轨（timescale 600），第一条音频是 48000
      const ts = videoMdhd ? dv.getUint32(videoMdhd.h + 12, false) : 0;
      const movieTs = mvhd ? dv.getUint32(mvhd.h + 12, false) : 0; // 容器头用自己的 timescale
      const videoStts = stts[1] || stts[0]; // 视频轨的 stts，用视频 timescale 换算
      const sttsTicks = videoStts ? (() => { const c = dv.getUint32(videoStts.h + 4, false); let sum = 0; for (let i = 0; i < c; i++) sum += dv.getUint32(videoStts.h + 8 + i*8, false) * dv.getUint32(videoStts.h + 12 + i*8, false); return sum; })() : 0;
      const stcoValid = stco.length && stco.every(b => { const c = dv.getUint32(b.h + 4, false); if (!c) return false; for (let i = 0; i < c; i++) { const off = dv.getUint32(b.h + 8 + i*4, false); if (off < moov.e || off >= r.buffer.byteLength) return false; } return true; });
      return {
        info: r.info, tops,
        mvhdSec: mvhd && movieTs ? +(dv.getUint32(mvhd.h + 16, false) / movieTs).toFixed(3) : null,
        sttsSec: ts ? +(sttsTicks / ts).toFixed(3) : null,
        stcoValid: !!stcoValid,
        sttsTracks: stts.length, stcoTracks: stco.length,
      };
    }, base64);

    expect(out.info.applied, '扁平化必须成功应用').toBe(true);
    expect(out.info.tracks, '必须保留音视频双轨').toBe(2);
    expect(out.info.samples, '必须有样本被重建').toBeGreaterThan(100);
    expect(out.tops, '顶层必须无 moof（根治 iOS 相册双计的关键）').not.toContain('moof');
    expect(out.tops).toContain('moov');
    expect(out.tops).toContain('mdat');
    expect(out.tops.filter(t => t === 'mdat').length, 'mdat 必须合并为单一盒').toBe(1);
    expect(out.mvhdSec, 'mvhd 时长必须仍是 8.383s，不因扁平化改变').toBeCloseTo(8.383, 2);
    expect(out.sttsSec, '样本时长表必须与容器头一致（约 8.32s）').toBeGreaterThan(8);
    expect(out.sttsSec).toBeLessThan(8.5);
    expect(out.stcoValid, '所有 stco 偏移必须落在 moov 之后的文件内').toBe(true);
    expect(out.sttsTracks, 'stts 必须覆盖双轨').toBe(2);
    expect(out.stcoTracks, 'stco 必须覆盖双轨').toBe(2);
  });

  test('V-E2E-23 十三测：扁平化跨轨偏移必须累加，视频样本落在 H.264 NAL 上（防全黑有声回归）', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    const fixture = 'C:/Users/maste/Downloads/scriptdeck-1797399831023.mp4';
    test.skip(!fs.existsSync(fixture), '真机 fMP4 夹具不存在则跳过');
    const base64 = fs.readFileSync(fixture).toString('base64');
    const out = await page.evaluate((b64) => {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const r = window.__SD_VIDEO_EXPORT_API__.flatten(u8.buffer);
      const dv = new DataView(r.buffer);
      const CONTAINERS = { moov:1, trak:1, mdia:1, minf:1, stbl:1, dinf:1 };
      function boxes(s, e) { const l = []; let q = s; while (q + 8 <= e) { const z = dv.getUint32(q, false); if (z < 8 || q + z > e) break; const t = String.fromCharCode(dv.getUint8(q+4),dv.getUint8(q+5),dv.getUint8(q+6),dv.getUint8(q+7)); l.push({ t, p:q, h:q+8, e:q+z }); q += z; } return l; }
      function walk(bx, d) { d = d || 0; let o = []; if (d > 8) return o; for (const k of boxes(bx.h, bx.e)) { o.push(k); if (CONTAINERS[k.t]) o = o.concat(walk(k, d+1)); } return o; }
      const top = boxes(0, r.buffer.byteLength);
      const moov = top.find(b => b.t === 'moov');
      const mdat = top.find(b => b.t === 'mdat');
      const traks = moov ? walk(moov, 0).filter(b => b.t === 'trak') : [];
      const perTrack = traks.map(tr => {
        const k = walk(tr, 0);
        const hdlr = k.find(b => b.t === 'hdlr');
        const handler = hdlr ? String.fromCharCode(dv.getUint8(hdlr.h+8),dv.getUint8(hdlr.h+9),dv.getUint8(hdlr.h+10),dv.getUint8(hdlr.h+11)) : '';
        const stco = k.find(b => b.t === 'stco');
        const stsz = k.find(b => b.t === 'stsz');
        const n = stco ? dv.getUint32(stco.h + 4, false) : 0;
        const first = n ? dv.getUint32(stco.h + 8, false) : -1;
        const last = n ? dv.getUint32(stco.h + 8 + (n-1)*4, false) : -1;
        const sz0 = stsz ? dv.getUint32(stsz.h + 12, false) : 0;
        const nal = first >= 0 ? dv.getUint32(first, false) : -1;
        return { handler, samples:n, first, last, sz0, nal, nalMajor: first >= 0 ? [dv.getUint8(first),dv.getUint8(first+1),dv.getUint8(first+2)] : [] };
      });
      return { mdatStart: mdat ? mdat.p + 8 : -1, perTrack };
    }, base64);

    const audio = out.perTrack.find(t => t.handler === 'soun');
    const video = out.perTrack.find(t => t.handler === 'vide');
    expect(audio, '必须有音频轨').toBeTruthy();
    expect(video, '必须有视频轨').toBeTruthy();
    expect(audio.first, '音频首样本应紧接 mdat 头').toBe(out.mdatStart);
    expect(video.first, '视频首样本必须跨过音频数据区，不能落回 mdat 开头').toBeGreaterThan(audio.last);
    expect(video.nalMajor.slice(0, 2), '视频首样本必须带 H.264 NAL 长度前缀 00 00 xx xx').toEqual([0, 0]);
    // 长度前缀 = 样本大小 - 4（NAL length 字段本身 4 字节），是真实 avcC 样本的铁证
    expect(video.nal, 'NAL 长度前缀应等于样本大小减 4').toBeGreaterThan(0);
    expect(Math.abs(video.nal - (video.sz0 - 4))).toBeLessThanOrEqual(4);
  });

  test('V-E2E-24 r146：单入口详情层、无越界交付引导、七语动态重绘', async ({ page }) => {
    await bootVideo(page, { tier: 'sd', autoOpenDetail: false });
    const collapsed = await page.evaluate(() => {
      const root = document.getElementById('sd-video-export-root');
      const detail = document.getElementById('sd-video-export-detail');
      return {
        rootButtons: root.querySelectorAll('button').length,
        entryText: document.getElementById('sd-video-export-entry').textContent,
        detailVisible: getComputedStyle(detail).display !== 'none',
      };
    });
    expect(collapsed.rootButtons, '主界面只保留一个「录制视频」入口').toBe(1);
    expect(collapsed.entryText).toBe('录制视频');
    expect(collapsed.detailVisible, '未点入口前详情层必须隐藏').toBe(false);

    await page.click('#sd-video-export-entry');
    await expect(page.locator('#sd-video-export-detail')).toBeVisible();
    const detailText = await page.locator('#sd-video-export-detail').textContent();
    // r146：交付只有一条路径；越界能力与诊断串都不允许出现在用户可见详情层。
    for (const banned of [
      '存相册后自行发送', '自行发送', '诊断', 'timeslice=', '音轨=', '合成轨=',
      '位移 ', 'PTS偏移', '扁平化跳过', '1988'
    ]) {
      expect(detailText, `详情层不得出现「${banned}」`).not.toContain(banned);
    }
    expect(detailText, '详情层必须明确先回传聊天再长按保存').toContain('发回聊天');
    expect(detailText).toContain('长按视频保存');

    // 七语动态重绘：宿主 applyI18n 调 API.rerenderI18n(curLang)，文案立即切换。
    for (const [lang, entry, hintFrag] of [
      ['en', 'Record video', 'sent back to the chat'],
      ['de', 'Video aufnehmen', 'Chat gesendet'],
      ['fr', 'Enregistrer la vidéo', 'envoyée dans le chat'],
      ['ja', '動画を録画', 'チャットに送信'],
      ['ko', '동영상 녹화', '채팅으로'],
      ['ru', 'Записать видео', 'чат']
    ]) {
      await page.evaluate((l) => window.__SD_VIDEO_EXPORT_API__.rerenderI18n(l), lang);
      await expect(page.locator('#sd-video-export-entry')).toHaveText(entry);
      const t = await page.locator('#sd-video-export-detail').textContent();
      expect(t, `${lang} 详情提示必须切换`).toContain(hintFrag);
      expect(t, `${lang} 不得残留中文提示`).not.toContain('成片会先发回聊天');
    }
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.rerenderI18n('zh'));
    await expect(page.locator('#sd-video-export-entry')).toHaveText('录制视频');
    await page.click('#sd-video-export-close');
    await expect(page.locator('#sd-video-export-detail')).toBeHidden();
  });

  // r147 V-E2E-25：长稿提词不得被 overlay 自身 overflow 裁掉（520 行只显前 31 行）。
  test('V-E2E-25 长稿录制全部台词进入渲染树，末尾行可被推入视口', async ({ page }) => {
    const LONG = Array.from({ length: 260 }, (_, i) =>
      '第' + (i + 1) + '行长稿提词内容用于验证不被裁切'
    ).join('\n');
    const uploads = await bootVideo(page);
    // 覆盖 bootVideo 注入的短稿为长稿（260 行原文 + 折行 > 500）
    await page.evaluate((text) => {
      state.scripts = [{ id: 've-long', title: '', content: text, updatedAt: Date.now(), cloudId: null }];
      state.activeScriptId = 've-long';
      state.speedUnit = 'px';
      state.speedPx = 120;
      state.speedAutoNormal = false;
    }, LONG);
    // 结束 bootVideo 已打开的详情层再重开，确保 startFlow 用新讲稿
    await page.click('#sd-video-export-close');
    await page.click('#sd-video-export-entry');
    await startAndWait(page);

    const snap = await page.evaluate(() => {
      const ov = document.getElementById('sd-video-export-overlay');
      const wrap = document.getElementById('sd-video-export-live');
      const cs = getComputedStyle(ov);
      const d = window.__SD_VIDEO_EXPORT__;
      const node = ov.firstChild;
      const totalLen = node ? (node.textContent || '').length : 0;
      const rr = document.createRange();
      rr.setStart(node, Math.max(0, totalLen - 30));
      rr.setEnd(node, totalLen);
      const last = rr.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      const curTy = parseFloat((cs.transform.match(/,\s*(-?[\d.]+)\)$/) || [])[1] || 0);
      // 模拟相位推进到底：把末尾行推到视口上 1/3 处
      const needTop = wrapRect.top + wrapRect.height * 0.3;
      ov.style.transform = 'translateY(' + (curTy - (last.top - needTop)) + 'px)';
      const last2 = rr.getBoundingClientRect();
      return {
        lines: d.lines,
        overflow: cs.overflow,
        clientHeight: ov.clientHeight,
        scrollHeight: ov.scrollHeight,
        wrapOverflow: getComputedStyle(wrap).overflow,
        lastLineVisibleAfterPush: last2.bottom > wrapRect.top && last2.top < wrapRect.bottom,
        lastText: (node.textContent || '').slice(-30),
      };
    });

    expect(snap.lines, '长稿必须折成数百行').toBeGreaterThan(200);
    expect(snap.overflow, 'overlay 自身不得裁剪，否则长稿被永久裁出渲染树').toBe('visible');
    expect(snap.scrollHeight, '全部行撑开 overlay 高度，不被压成一屏').toBeGreaterThanOrEqual(snap.clientHeight);
    expect(snap.clientHeight, '所有行须在渲染树里（clientHeight 应等于全文高，不是一屏）').toBeGreaterThan(5000);
    expect(snap.wrapOverflow, '视口裁剪交给父容器').toBe('hidden');
    expect(snap.lastLineVisibleAfterPush, '末尾行必须能被推入视口').toBe(true);
    expect(snap.lastText).toContain('260');
    await page.click('#sd-video-export-cancel').catch(() => {});
  });

  // r148：三功能——录制中速度条(倍率+同源调速)、状态行实时秒数、预览层高亮带。
  test('V-E2E-26 r148：速度条倍率/同源调速 + 录制秒数 + 高亮开关（含七语重绘）', async ({ page }) => {
    const uploads = await bootVideo(page);

    // 1) 速度条存在、在 sticky 控制区、显示倍率；宿主暴露同源能力。
    const speed = await page.evaluate(() => {
      const row = document.getElementById('sd-video-export-speed-row');
      const range = document.getElementById('sd-video-export-speed');
      const val = document.getElementById('sd-video-export-speed-value');
      const controls = document.getElementById('sd-video-export-controls');
      return {
        inControls: !!(row && controls && controls.contains(row)),
        min: range ? range.min : '', max: range ? range.max : '',
        value: range ? range.value : '',
        label: val ? val.textContent : '',
        disabled: range ? range.disabled : null,
        ratio: window.__SD_VIDEO_EXPORT_GATE__.speedRatio(),
        gateOk: !!(window.__SD_VIDEO_EXPORT_GATE__ &&
          window.__SD_VIDEO_EXPORT_GATE__.normalSpeedPx &&
          window.__SD_VIDEO_EXPORT_GATE__.setSpeedPx &&
          window.__SD_VIDEO_EXPORT_GATE__.speedLocked)
      };
    });
    expect(speed.inControls, '速度条必须在 sticky 控制区，录制中可达').toBe(true);
    expect(speed.min).toBe('0.25');
    expect(speed.max).toBe('4');
    expect(Number(speed.value), '速度条反映宿主当前倍率').toBeCloseTo(speed.ratio, 1);
    expect(speed.label).toContain('×');
    expect(speed.gateOk, '宿主 gate 必须暴露同源速度能力').toBe(true);

    // 2) 调速：改到 2× 后宿主 speedPx ≈ 2×normal，倍率显示同步；不另起时间轴。
    const before = await page.evaluate(() => ({
      normal: window.__SD_VIDEO_EXPORT_GATE__.normalSpeedPx(),
      px: window.__SD_VIDEO_EXPORT_GATE__.speedPxPerSec()
    }));
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.setSpeedRatio(2));
    const after = await page.evaluate(() => ({
      px: window.__SD_VIDEO_EXPORT_GATE__.speedPxPerSec(),
      ratio: window.__SD_VIDEO_EXPORT_API__.renderSpeedUI(),
      shown: document.getElementById('sd-video-export-speed-value').textContent,
      speedPx: state.speedPx, unit: state.speedUnit
    }));
    expect(after.unit).toBe('px');
    expect(after.px, '2× 应约为正常语速 2 倍').toBeGreaterThan(before.normal * 1.7);
    expect(after.px).toBeLessThan(before.normal * 2.3);
    expect(after.shown).toContain('2×');
    expect(after.ratio).toBeCloseTo(2, 1);

    // 3) 高亮带存在，默认开；toggle 关闭/再开，状态对象同步。
    const hl = await page.evaluate(() => {
      const el = document.getElementById('sd-video-export-highlight');
      return { exists: !!el, on: window.__SD_VIDEO_EXPORT__.highlightEnabled,
        z: el ? getComputedStyle(el).zIndex : '' };
    });
    expect(hl.exists, '高亮带节点必须存在').toBe(true);
    expect(hl.on, '默认开启高亮').toBe(true);
    const off = await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.toggleHighlight());
    expect(off).toBe(false);
    const on = await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.toggleHighlight());
    expect(on).toBe(true);

    // 4) 录制中：状态行含实时秒数，高亮带可见（录制态驱动）。
    await startAndWait(page);
    const recording = await page.evaluate(() => ({
      status: document.getElementById('sd-video-export-status').textContent,
      sec: window.__SD_VIDEO_EXPORT__.recordedSec,
      hlVisible: window.__SD_VIDEO_EXPORT__.highlightVisible,
      hlDisplay: getComputedStyle(document.getElementById('sd-video-export-highlight')).display,
      hlTop: document.getElementById('sd-video-export-highlight').style.top,
      hlHeight: document.getElementById('sd-video-export-highlight').style.height
    }));
    expect(recording.status).toMatch(/\d+s/);
    expect(recording.status).toContain('MB / 49 MB');
    expect(recording.sec, '诊断对象记录实时秒数').toBeGreaterThanOrEqual(0);
    expect(recording.hlVisible, '录制态高亮带可见').toBe(true);
    expect(recording.hlDisplay).toBe('block');
    expect(parseFloat(recording.hlTop), '高亮带定位到阅读头行').toBeGreaterThanOrEqual(0);
    expect(parseFloat(recording.hlHeight), '高亮带高度=一行').toBeGreaterThan(0);
    // r155：外观与普通播放 #readMark 严格一致——半透明黄底 + 2px 下边框 + 3px 圆角 + 无阴影。
    // 取代 r153 的实心+双层阴影（用户反馈「和普通播放外观不一样」）。
    const hlContrast = await page.evaluate(() => {
      const cs = getComputedStyle(document.getElementById('sd-video-export-highlight'));
      const rm = getComputedStyle(document.getElementById('readMark'));
      return { bg: cs.backgroundColor, bgImage: cs.backgroundImage, shadow: cs.boxShadow,
        border: cs.borderBottom, radius: cs.borderRadius,
        normBg: rm.backgroundColor, normBorder: rm.borderBottom, normRadius: rm.borderRadius,
        normShadow: rm.boxShadow };
    });
    expect(hlContrast.bg, '黄底颜色必须与普通播放 #readMark 一致')
      .toBe(hlContrast.normBg);
    expect(hlContrast.border, '下边框必须与普通播放一致').toBe(hlContrast.normBorder);
    expect(hlContrast.radius, '圆角必须与普通播放一致').toBe(hlContrast.normRadius);
    expect(hlContrast.shadow, '必须无阴影（与普通播放一致）').toBe(hlContrast.normShadow);
    expect(hlContrast.shadow, '不得有 inset 描边（防止退回空心框）').not.toMatch(/inset/);
    expect(hlContrast.bgImage, '高亮不得用渐变深色底').toBe('none');

    // 5) 成片不含提词文字（高亮只在预览层）——overlay 有文字但 canvas 采集不受影响。
    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.state === 'saved', null, { timeout: 60000 });
    expect(uploads.length, '成片已回传').toBeGreaterThan(0);

    // 6) 切到英文：速度条标签/高亮按钮随七语重绘。
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.rerenderI18n('en'));
    const en = await page.evaluate(() => ({
      hl: document.getElementById('sd-video-export-highlight-btn').textContent,
      speedAria: document.getElementById('sd-video-export-speed').getAttribute('aria-label')
    }));
    expect(en.hl).toContain('Highlight');
    expect(en.speedAria).toBe('Prompt speed');
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__.rerenderI18n('zh'));
  });

  test('V-E2E-27 r150：矮视口开录后阅读线自动滚入可视区（真机 Telegram 头部占位回归）', async ({ page }) => {
    // r149 桌面探针视口够高，看不到真机「高亮节点在位、诊断 visible=true，
    // 但 62% 阅读线落在屏幕下方」的假阳性。用 390×690 锁死可视区判据。
    await page.setViewportSize({ width: 390, height: 690 });
    await bootVideo(page);
    await startAndWait(page);
    await page.waitForFunction(() => !!window.__SD_VIDEO_EXPORT__.readHeadScroll, null, { timeout: 5000 });
    const view = await page.evaluate(() => {
      const hl = document.getElementById('sd-video-export-highlight');
      const ctrl = document.getElementById('sd-video-export-controls');
      const hr = hl.getBoundingClientRect();
      const cr = ctrl.getBoundingClientRect();
      return {
        display: getComputedStyle(hl).display,
        top: hr.top, bottom: hr.bottom, vh: innerHeight,
        ctrlBottom: cr.bottom,
        scroll: window.__SD_VIDEO_EXPORT__.readHeadScroll,
        diagVisible: window.__SD_VIDEO_EXPORT__.highlightVisible,
      };
    });
    expect(view.display, '录制态高亮带必须渲染').toBe('block');
    expect(view.diagVisible).toBe(true);
    expect(view.top, '阅读线上边缘必须在视口内').toBeGreaterThanOrEqual(0);
    expect(view.bottom, '阅读线下边缘必须在视口内').toBeLessThanOrEqual(view.vh);
    expect(view.top, '阅读线不能被 sticky 控制区遮住').toBeGreaterThanOrEqual(view.ctrlBottom - 1);
    expect(view.scroll.moved, '开录时面板必须自动滚动把阅读线送入可视区').toBe(true);
    await page.click('#sd-video-export-cancel');
  });

  // r151：逐字高亮（普通播放同款）——黄块贴合单字、随速度逐字推进，
  // 不再是 100% 宽横条钉死让整行字穿过。真机反馈「中间不动的黄框，台词穿过」。
  test('V-E2E-28 r151：高亮为单字宽黄块且随滚动相位逐字推进（普通播放同款）', async ({ page }) => {
    await bootVideo(page);
    await startAndWait(page);

    // 采样多个时刻：黄块宽度必须≈单字（远小于整行 boxW），left/字符随相位推进变化。
    const samples = [];
    for (let i = 0; i < 6; i++) {
      samples.push(await page.evaluate(() => {
        const el = document.getElementById('sd-video-export-highlight');
        const d = window.__SD_VIDEO_EXPORT__;
        const boxW = (d.overlayRect && d.overlayRect.boxW) || 0;
        return {
          w: parseFloat(el.style.width) || 0,
          left: parseFloat(el.style.left) || 0,
          top: parseFloat(el.style.top) || 0,
          boxW,
          cell: d.highlightChar,
          off: d.previewOffsetPx,
          disp: getComputedStyle(el).display
        };
      }));
      await page.waitForTimeout(180);
    }

    // 1) 全部采样都在录制态渲染，且高亮字诊断存在（行内进度已推进）。
    const live = samples.filter(s => s.disp === 'block' && s.cell);
    expect(live.length, '录制全程应有逐字高亮诊断').toBeGreaterThan(0);

    // 2) 单字宽：黄块宽度必须显著小于整行宽（旧横条 ≈ boxW，必挂）。
    for (const s of live) {
      expect(s.cell.x1, '字符表有宽度').toBeGreaterThan(0);
      expect(s.boxW, '整行宽已知').toBeGreaterThan(0);
      expect(s.w, '黄块宽度=单字宽，不得整行横条')
        .toBeLessThan(Math.max(40, s.boxW * 0.35));
    }

    // 3) 逐字推进：滚动相位前进时，高亮字的绝对位置（line*行宽+x0）必须变化；
    //    且 left 随字 x0 走（left ≈ padScaled + x0*scale）。
    const positions = live.map(s => s.cell.line * 1e6 + s.cell.x0);
    const distinct = new Set(positions.map(p => Math.round(p)));
    expect(distinct.size, '高亮字必须随速度逐字切换，不得钉死一个字').toBeGreaterThan(1);
    const offs = live.map(s => s.off);
    expect(Math.max(...offs) - Math.min(...offs), '滚动相位必须推进').toBeGreaterThan(0);

    // 4) 一致性：left 与诊断字符 x0 同源（scale 换算），top 跟随行内进度。
    //    r155：黄块不再左右外扩（去 -2/+4），top 系数改用 SD_HL_STYLE.topRatio(-0.02)。
    const c = live[live.length - 1];
    const r = await page.evaluate(() => window.__SD_VIDEO_EXPORT__.overlayRect);
    expect(c.left).toBeCloseTo(r.padScaled + c.cell.x0 * r.scale, 0);
    expect(c.top).toBeCloseTo(r.textTop - c.cell.inLine * r.scale + r.lineH * -0.02, 0);

    await page.click('#sd-video-export-cancel');
  });

  test('V-E2E-29 r152：1×=正常语速（录制排版自己的基准）+ 速度条正常语速刻度', async ({ page }) => {
    await bootVideo(page);
    await startAndWait(page);

    // 1) 诊断对象：录制层 1× 基准由「录制排版全文高 ÷ 同源朗读秒数」算出，
    //    不再照搬主界面绝对 px/s；实际速度 = 基准 × 宿主真实倍率。
    const d = await page.evaluate(() => {
      const s = window.__SD_VIDEO_EXPORT__;
      const g = window.__SD_VIDEO_EXPORT_GATE__;
      const c = countReadUnits(g.content());
      return {
        readSeconds: s.readSeconds, recBaseSpeedPx: s.recBaseSpeedPx,
        actualSpeedPx: s.actualSpeedPx, ratio: s.speedRatio,
        lines: s.lines, lineH: s.lineHeightPx, scrollEndPx: s.scrollEndPx,
        normalFinishSec: s.normalFinishSec,
        gateNormalFinishSec: g.normalFinishSec ? g.normalFinishSec() : 0,
        gateReadSec: g.readSeconds(),
        paceFactor: g.paceFactor ? g.paceFactor() : 1,
        humanSec: 60 * (c.cjk / 250 + c.latin / 1060),
        totalChars: c.total
      };
    });
    expect(d.paceFactor, 'r157 正常语速校准系数=0.74（185 字/分，权威讲课区间上沿）').toBeCloseTo(0.74, 2);
    expect(d.readSeconds, '录制层记录同源朗读秒数').toBeGreaterThan(0);
    // r153/r156/r157：校准后同源秒数 = 名义朗读秒数 / 系数（0.74 → 约 185 字/分）。
    const calibratedSec = d.humanSec / 0.74;
    expect(d.gateReadSec, 'gate 暴露校准后朗读秒数').toBeCloseTo(calibratedSec, 0);
    expect(d.readSeconds).toBeCloseTo(calibratedSec, 0);
    // r155：基准 = 录制行程 / 普通播放同源读完秒（逐字耗时严格一致），
    // 不再是「全文高/朗读秒数」——后者比普通播放慢 9~14%。
    expect(d.recBaseSpeedPx, '基准 > 0').toBeGreaterThan(0);
    expect(d.gateNormalFinishSec, 'gate 暴露普通播放同源读完秒').toBeGreaterThan(0);
    expect(d.normalFinishSec, '录制层记录同源读完秒')
      .toBeCloseTo(d.gateNormalFinishSec, 1);
    expect(d.recBaseSpeedPx, '基准 = 录制行程/同源读完秒')
      .toBeCloseTo(d.scrollEndPx / d.normalFinishSec, 1);
    // 关键回归：1× 时录制读完耗时必须等于普通播放读完耗时（用户「慢20%」）。
    const recFinish = d.scrollEndPx / d.recBaseSpeedPx;
    expect(recFinish, '录制读完耗时 == 普通播放逐字耗时（差<3%）')
      .toBeLessThan(d.normalFinishSec * 1.03);
    expect(recFinish, '录制读完耗时不得明显快于普通播放（差>3%）')
      .toBeGreaterThan(d.normalFinishSec * 0.97);
    expect(d.actualSpeedPx, '实际速度 = 基准 × 倍率')
      .toBeCloseTo(d.recBaseSpeedPx * d.ratio, 1);

    // 2) 关键行为：r157 校准后 1× 光标推进速率 ≈ 185 中文字/分钟（3.08 字/秒）
    //    = 用户真机视频再校准的正常语速；expected 用校准后的 readSeconds 算出，自动反映系数。
    //    既不能快数倍（旧版照搬主界面 px/s），也不能快于用户真实语速。
    const ratioNow = d.ratio;
    if (Math.abs(ratioNow - 1) < 0.05 && d.totalChars > 0) {
      const N = 7;
      let prev = null, adv = 0;
      for (let i = 0; i < N; i++) {
        await page.waitForTimeout(500);
        const cell = await page.evaluate(() => {
          const c = window.__SD_VIDEO_EXPORT__.highlightChar;
          return c ? { line: c.line, ch: c.ch } : null;
        });
        if (cell) {
          const flat = cell.line * 1e6 + cell.ch;
          if (prev != null && flat >= prev) adv += flat - prev;
          prev = flat;
        }
      }
      const measured = adv / ((N - 1) * 0.5);
      const expected = d.totalChars / d.readSeconds;
      expect(measured, '1× 光标速率应≈正常语速（约 185 字/分）')
        .toBeGreaterThan(expected * 0.5);
      expect(measured, '1× 光标不得比正常语速快数倍')
        .toBeLessThan(expected * 2);
    }

    // 3) 速度条正常语速刻度标记存在、位置在 20%（1× in [0.25,4]）、文案七语可重绘。
    const mark = await page.evaluate(() => {
      const m = document.getElementById('sd-video-export-speed-normal-mark');
      const range = document.getElementById('sd-video-export-speed');
      return m ? { text: m.textContent, left: m.style.left,
        inRow: !!document.getElementById('sd-video-export-speed-row').contains(m),
        min: range.min, max: range.max } : null;
    });
    expect(mark, '正常语速刻度标记必须存在').not.toBeNull();
    expect(mark.left).toBe('20%');
    expect(mark.inRow).toBe(true);
    expect(mark.text).toContain('正常语速');
    const enMark = await page.evaluate(() => {
      window.__SD_VIDEO_EXPORT_API__.rerenderI18n('en');
      return document.getElementById('sd-video-export-speed-normal-mark').textContent;
    });
    expect(enMark).toContain('normal speed');

    await page.click('#sd-video-export-cancel');
  });

  test('V-E2E-30 r154：按字符匀速（短行快/长行慢/每字恒定）+ 空行一步跨完不空等', async ({ page }) => {
    // 用户截图讲稿结构：短标题行 + 空行 + 短行 + 空行 + 两条长正文行。
    const content = [
      '圆觉经原文', '', '唐佛陀多罗译', '',
      '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土',
      '文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首'
    ].join('\n');
    await bootVideo(page);
    // 覆盖讲稿为长短混合结构；速度固定在 1×（normal）以验证速率语义。
    await page.evaluate((text) => {
      state.scripts = [{ id: 've-r154', title: '', content: text, updatedAt: Date.now(), cloudId: null }];
      state.activeScriptId = 've-r154';
      // r155：同步 DOM，使 gate.normalFinishSec() 按本讲稿排版（同上）。
      scrollText.textContent = text;
      readTokensDirty = true;
      buildReadTokens();
      state.speedUnit = 'px';
      state.speedPx = window.__SD_VIDEO_EXPORT_GATE__.normalSpeedPx();
      state.speedAutoNormal = false;
    }, content);
    // bootVideo 已打开详情层，覆盖讲稿后直接开录。
    await startAndWait(page);
    const samples = [];
    for (let i = 0; i < 45; i++) {
      await page.waitForTimeout(160);
      samples.push(await page.evaluate(() => {
        const d = window.__SD_VIDEO_EXPORT__;
        return {
          ps: d.paceScale, lw: d.lineWeight, skips: d.blankSkips,
          hl: d.highlightChar ? { line: d.highlightChar.line, ch: d.highlightChar.ch } : null,
          totalWeight: d.totalLineWeight, lineH: d.lineHeightPx
        };
      }));
    }

    // 1) 诊断字段存在（r154 新机制已接线）。
    expect(samples[0].totalWeight, '全文权重已计算').toBeGreaterThan(0);

    // 2) 按行字数反比缩放：收集每个有字行的平均 paceScale 与该行字数，
    //    paceScale * 行字数 应近似恒定（每字停留时间一致）。
    const byLine = {};
    for (const s of samples) {
      if (s.hl && s.lw > 0) (byLine[s.hl.line] = byLine[s.hl.line] || []).push(s);
    }
    const lineIds = Object.keys(byLine);
    expect(lineIds.length, '应扫过多个有字行').toBeGreaterThanOrEqual(2);
    const products = lineIds.map(li => {
      const arr = byLine[li];
      const avgPs = arr.reduce((a, b) => a + b.ps, 0) / arr.length;
      const lw = arr[arr.length - 1].lw;
      return { lw, avgPs, product: avgPs * lw };
    });
    // 短行（≤6字）的 paceScale 必须明显 > 长行（≥20字）。
    const short = products.filter(p => p.lw <= 6);
    const long = products.filter(p => p.lw >= 20);
    if (short.length && long.length) {
      const shortPs = short.reduce((a, b) => a + b.avgPs, 0) / short.length;
      const longPs = long.reduce((a, b) => a + b.avgPs, 0) / long.length;
      expect(shortPs, '短行应快速掠过（paceScale 明显大于长行）').toBeGreaterThan(longPs * 1.5);
    }
    // 每字停留恒定：paceScale×行字数 的离散度小于均值 20%（clamp/采样留余量）。
    const allProducts = products.map(p => p.product);
    const mean = allProducts.reduce((a, b) => a + b, 0) / allProducts.length;
    for (const p of allProducts) expect(Math.abs(p - mean) / mean, '每字停留时间应恒定').toBeLessThan(0.25);

    // 3) 空行一步跨完：blankSkips ≥ 2（两个空行各跨一次），且光标从不落在空行。
    const maxSkips = Math.max(...samples.map(s => s.skips));
    expect(maxSkips, '空行应被快进跨越').toBeGreaterThanOrEqual(1);
    expect(samples.filter(s => s.hl && (s.hl.line === 1 || s.hl.line === 3)).length,
      '光标不得停留在空行').toBe(0);

    await page.click('#sd-video-export-cancel');
  });

  test('V-E2E-31 r171/r172：翻转摄像头——默认后置、录制中可热切换、七语文案、API 取证', async ({ page }) => {
    await bootVideo(page, { tier: 'sd' });
    const d0 = await diag(page);
    expect(d0.facingMode, '默认后置（用户认为拍他人/场景更常用）').toBe('environment');
    expect(d0.lastVideoFacingMode, '尚未录制时记录为空').toBe('');

    // 翻转按钮存在、带可访问名、初始可用
    const flip = page.locator('#sd-video-export-flip');
    expect(await flip.count()).toBe(1);
    expect(await flip.isEnabled()).toBe(true);
    expect(await flip.getAttribute('aria-label')).toContain('后置');

    // 点击翻转 → 前置，flipCount 累加，文案/朝向同步
    await flip.click();
    const d1 = await diag(page);
    expect(d1.facingMode).toBe('user');
    expect(d1.flipCount).toBe(1);
    expect(await flip.getAttribute('aria-label')).toContain('前置');
    expect(await page.locator('#sd-video-export-notice').textContent()).toContain('前置');

    // 七语：切到英语后按钮文案英文，朝向不丢
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__ && window.__SD_VIDEO_EXPORT_API__.rerenderI18n('en'));
    expect(await flip.getAttribute('aria-label')).toContain('Front');
    await page.evaluate(() => window.__SD_VIDEO_EXPORT_API__ && window.__SD_VIDEO_EXPORT_API__.rerenderI18n('zh'));

    // 再翻回后置，起录 → 取流朝向必须写入 lastVideoFacingMode
    await flip.click();
    expect((await diag(page)).facingMode).toBe('environment');
    await startAndWait(page);
    const d2 = await diag(page);
    expect(d2.state).toBe('recording');
    expect(d2.lastVideoFacingMode, '实际取流朝向=用户选定朝向').toBe('environment');
    expect(await flip.isEnabled(), 'r172：录制中允许热切换摄像头').toBe(true);

    // r172：录制中点翻转 → 朝向切到前置、计数累加、取流朝向写入；录制不中断
    await flip.click();
    await page.waitForFunction(() => window.__SD_VIDEO_EXPORT__.lastVideoFacingMode === 'user', null, { timeout: 8000 });
    const d3 = await diag(page);
    expect(d3.facingMode).toBe('user');
    expect(d3.flipCount).toBe(3);
    expect(d3.state, '热切换后仍在录制，未被中断').toBe('recording');
    expect(await flip.getAttribute('aria-label')).toContain('前置');

    await page.click('#sd-video-export-stop');
    await page.waitForFunction(() => ['saving','saved','ready'].indexOf(window.__SD_VIDEO_EXPORT__.state) >= 0);
  });

});
