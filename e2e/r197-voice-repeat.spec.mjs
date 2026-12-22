/* r197 回归：重复句稿语音跟随不超前 + 编辑完成按钮可达 + 录制关闭有效 */
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HTML = pathToFileURL(path.resolve('index.html')).href;

test.describe('r197 重复句稿与按钮状态机', () => {
  test('重复句稿 95 秒朗读：光标不越跑越快（偏差收敛在 ±3 字内）', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 393, height: 852 },
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    });
    await ctx.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
    const page = await ctx.newPage();
    await page.goto(HTML);
    await page.waitForTimeout(200);

    const r = await page.evaluate(() => {
      const verse = '于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行汝今谛听当为汝说';
      let script = '';
      for (let i = 0; i < 80; i++) script += verse + String.fromCodePoint(0x4E00 + (i % 500));
      curLang = 'zh';
      state.scripts = [{ id: 'r197', title: '重复稿', content: script, updatedAt: Date.now() }];
      state.activeScriptId = 'r197';
      loadActiveIntoEditor(); buildReadTokens();
      let mockNow = 1000000; const realNow = Date.now; Date.now = () => mockNow;
      const endY = readEndContentY();
      const srcLen = voiceNorm(getActiveContent()).length;
      const perCharPx = endY / srcLen;
      const natural = voiceNaturalRatePx(endY);
      voiceFollowing = true; setVoiceFollowingView(true);
      voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
      voiceVadOn = true; voiceVadEverOn = true;
      voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
      voiceAudioLoudAt = mockNow; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = mockNow;
      voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
      voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
      readHeadContentY = 0; voiceHeadFloor = 0;
      voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0;
      state.speedPx = natural;
      const userCps = 2, FRAME = 16.7, METER_TICK = 120, ASR_GAP = 4000, ASR_LAG = 2000;
      let meterAcc = 0, nextAsr = ASR_GAP, asrChars = 0;
      const samples = []; const t0 = mockNow;
      while (mockNow - t0 < 100000) {
        const step = voiceVadStep(FRAME / 1000, endY);
        readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
        voiceHeadFloor = readHeadContentY;
        meterAcc += FRAME;
        if (meterAcc >= METER_TICK) { meterAcc -= METER_TICK; voiceAudioLoudAt = mockNow; voiceVoicedMs += METER_TICK; }
        const elapsed = mockNow - t0;
        if (elapsed >= nextAsr) {
          const readChars = Math.floor(userCps * ((nextAsr - ASR_LAG) / 1000));
          if (readChars > asrChars) {
            asrChars = readChars;
            const snapshot = voiceNorm(script).slice(0, asrChars);
            voiceOnResult({ transcript: snapshot.slice(-24), snapshot: snapshot, atVoicedMs: nextAsr - ASR_LAG });
          }
          nextAsr += ASR_GAP;
        }
        mockNow += FRAME;
        if (samples.length === 0 || mockNow - t0 >= samples[samples.length - 1].tMs + 5000) {
          samples.push({
            tMs: mockNow - t0, t: Math.round((mockNow - t0) / 1000),
            trueChars: +(userCps * ((mockNow - t0) / 1000)).toFixed(1),
            headChars: +(readHeadContentY / perCharPx).toFixed(1)
          });
        }
      }
      Date.now = realNow;
      return { samples, isCloud: voiceIsCloud() };
    });
    expect(r.isCloud, '必须走云端路径').toBe(true);
    for (const t of [35, 60, 95]) {
      const s = r.samples.find(x => x.t === t);
      expect(s, `t=${t} 采样点存在`).toBeTruthy();
      const lead = s.headChars - s.trueChars;
      expect(Math.abs(lead), `t=${t} 重复稿偏差 ${lead.toFixed(1)} 字应在 ±3 字内`).toBeLessThan(3);
    }
    await ctx.close();
  });

  test('窄屏编辑态：完成按钮 sticky 在视口内且 elementFromPoint 命中自身', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 690 }, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    });
    const page = await ctx.newPage();
    await page.goto(HTML + '?videoExport=1');
    await page.waitForTimeout(200);
    const hit = await page.evaluate(() => {
      document.getElementById('app').classList.add('editing');
      document.getElementById('editBar').classList.remove('hidden');
      const btn = document.getElementById('btnQuickDone');
      const r = btn.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { x: +r.x.toFixed(1), w: +r.width.toFixed(1), vw: innerWidth,
        hitId: top ? (top.closest('button') || top).id : null };
    });
    expect(hit.x + hit.w, '完成按钮右边缘在视口内').toBeLessThanOrEqual(hit.vw + 1);
    expect(hit.x, '完成按钮左边缘在视口内').toBeGreaterThanOrEqual(0);
    expect(hit.hitId, '点击命中完成按钮本身').toBe('btnQuickDone');
    await ctx.close();
  });

  test('录制面板：打开后关闭按钮可见可点，点击真的隐藏面板', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 690 }, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    });
    await ctx.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
    const page = await ctx.newPage();
    await page.goto(HTML + '?videoExport=1');
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const entry = document.getElementById('sd-video-export-entry');
      if (!entry) return { noEntry: true };
      entry.click();
      const detail = document.getElementById('sd-video-export-detail');
      const close = document.getElementById('sd-video-export-close');
      const cr = close.getBoundingClientRect();
      const top = document.elementFromPoint(cr.x + cr.width / 2, cr.y + cr.height / 2);
      const hitId = top ? (top.closest('button') || top).id : null;
      const before = getComputedStyle(detail).display;
      close.click();
      const after = getComputedStyle(detail).display;
      return { before, after, hitId, inViewport: cr.y >= 0 && cr.y <= innerHeight };
    });
    expect(r.noEntry, '录制入口存在').toBeFalsy();
    expect(r.before, '面板打开').toBe('flex');
    expect(r.inViewport, '关闭按钮在视口内').toBe(true);
    expect(r.hitId, '关闭按钮可命中').toBe('sd-video-export-close');
    expect(r.after, '点击后面板隐藏').toBe('none');
    await ctx.close();
  });
});
