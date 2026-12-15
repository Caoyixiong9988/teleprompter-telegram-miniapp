/** r133 高清导出 E2E：内部测试轨道 + 假摄像头 full loop + 服务端权威档位。 */
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const SCRIPT = Array.from({ length: 9 }, (_, i) => '第' + (i + 1) + '行提词内容用于验证逐行向上滚动').join('\n');

async function bootVideo(page, opts = {}) {
  const tier = opts.tier || 'sd';
  const uploads = [];
  await page.addInitScript(() => {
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
    if (window.CanvasRenderingContext2D) {
      const proto = window.CanvasRenderingContext2D.prototype;
      const orig = proto.fillText;
      proto.fillText = function (text, x, y, maxW) {
        window.__veDrawTexts.push(String(text));
        return orig.call(this, text, x, y, maxW);
      };
    }
  });
  await page.route((u) => u.pathname.endsWith('/video/entitlement'), (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true, tier,
      pro: tier === 'hd',
      watermark: tier !== 'hd',
      width: tier === 'hd' ? 1080 : 720,
      height: tier === 'hd' ? 1920 : 1280,
    }),
  }));
  await page.route((u) => u.pathname.endsWith('/video/send'), async (route) => {
    const buf = await route.request().postDataBuffer();
    uploads.push({ bytes: buf.length, text: buf.toString('latin1') });
    await route.fulfill({
      status: opts.sendStatus || 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, fileId: 'FILE133', downloadUrl: 'https://example.test/video/file' }),
    });
  });
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) => route.abort());
  await page.goto(PAGE_URL);
  await page.waitForFunction(() => !!window.__SD_VIDEO_EXPORT__ && window.__SD_VIDEO_EXPORT__.enabled === true);
  await page.evaluate((text) => {
    state.scripts = [{ id: 've-test', title: '', content: text, updatedAt: Date.now(), cloudId: null }];
    state.activeScriptId = 've-test';
    // 固定为慢速，1.3 秒采样时仍未读完；速度仍由生产 pxPerSec() 给出。
    state.speedUnit = 'px';
    state.speedPx = 40;
    state.speedAutoNormal = false;
  }, SCRIPT);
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

test.describe('r133 视频导出', () => {
  test('V-E2E-1 免费档：720p 可见水印，假摄像头 full loop 成片有声、文字入画且真的在动', async ({ page }) => {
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
    expect(shown).toContain('位移 ');
    expect(shown).toContain('px');
    expect(shown).toContain('timeslice=1000ms');
    expect(shown).toMatch(/音轨=\d+/);
    expect(texts.some((t) => t.indexOf('第1行提词内容') !== -1), '讲稿文字必须真正 fillText 进 canvas').toBe(true);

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
});
