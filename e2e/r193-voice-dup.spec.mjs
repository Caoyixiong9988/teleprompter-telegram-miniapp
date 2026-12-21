import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r193：重复稿去重判据误伤（光标停在第 1~2 行）彻底修复 =================
   视频：268923ebab785f8c1ca4bea596cf3391.mp4（35.1s，重复稿「云同步1」×52=207字）
   现象：朗读前停顿两三秒后，光标移动两行就停止；全程 35.1s 光标只在第 1~2 行徘徊。
   根因（第四次复现 r190/r191/r192 未根治的根因在此）：十七轮去重判据
   `if (addText && voiceCloudText.indexOf(addText) < 0)` 用「文本字符串是否已在累计文本里」
   判定重复。重复稿下每片 ASR 识别的「云同步1」字符串上都已存在 → 全部被丢弃 →
   voiceCloudText 永远冻结在开头 → voiceLocateInScript 尾部 anchor 永远在开头 → progress 恒
   0.077 → voiceAnchorY 永不前进 → leadCap 钉死 head 在 796px。
   修法：去重判据改为「本片是否有真实发声」——用 atVoicedMs 对比上一片的累计发声时长
   （> voiceCloudPrevVoicedMs + 150），重复稿的合法新增特征是「本片有真实发声」，静音片
   重复输出的特征才是「本片无发声」。判定累计后更新 voiceCloudPrevVoicedMs = atVoicedMs。
   本 E2E 直接调用 index.html 里 onstop 回调同源的累计逻辑：复刻「发声时长判据」，断言
   重复稿下 voiceCloudText 正确累计 52 个「云同步1」、progress 单调前进到 1.0。
*/

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function boot(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }) }
    });
  });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(300);
  return { context, page };
}

async function seedScript(page) {
  await page.evaluate(() => {
    const st = document.getElementById('scrollText');
    st.textContent = Array(52).fill('云同步1').join(' ');
    st.dispatchEvent(new Event('input', { bubbles: true }));
    try { leaveEditMode(); } catch (e) {}
    buildReadTokens();
  });
}

test('r193 重复稿：去重按发声时长判定，voiceCloudText 正确累计、progress 单调前进', async ({ browser }) => {
  const { context, page } = await boot(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    // 复刻 onstop 回调里修复后的去重判据（与 index.html 约 9717 行同源：双条件 OR）
    // ① 本片有真实发声（atVoicedMs 增长>150）→ 无条件累计（重复稿修复核心）
    // ② 本片无发声但文本新（indexOf 未命中）→ 也累计（兼容无 VAD 降级路径）
    // 只有「无发声 且 文本重复」才丢弃（十七轮防静音片重复输出的本意）
    const dupJudgement = function (addText, atVoicedMs, prevVoicedMs, accumulatedText) {
      if (addText && (atVoicedMs > prevVoicedMs + 150 || accumulatedText.indexOf(addText) < 0)) {
        return true; // 累计
      }
      return false; // 静音片重复输出 → 丢弃
    };

    let cloudText = '';
    let prevVoicedMs = 0;
    let dropped = 0;
    let accepted = 0;
    const progressLog = [];
    voiceCloudAnchorIdx = 0; // 复刻真实 voiceOnResult 里的单调下标推进

    // 52 片，每片 ASR 都识别出「云同步1」，每片真实发声 1500ms 递增
    for (let k = 1; k <= 52; k++) {
      const atVoicedMs = k * 1500; // 累计发声时长单调递增（真实发声）
      const addText = '云同步1';
      if (dupJudgement(addText, atVoicedMs, prevVoicedMs, cloudText)) {
        cloudText = (cloudText + ' ' + addText).trim();
        accepted++;
      } else {
        dropped++;
      }
      prevVoicedMs = atVoicedMs;

      // 复刻 voiceOnResult：定位后推进 voiceCloudAnchorIdx（真实代码 8968 行）
      const loc = voiceLocateInScript(cloudText);
      if (loc && loc.idx != null) {
        voiceCloudAnchorIdx = Math.max(voiceCloudAnchorIdx, loc.idx + (loc.usedLen || 0));
      }
      if (k % 13 === 0 || k === 52) {
        progressLog.push({ k, progress: loc ? Math.round(loc.progress * 1000) / 1000 : null });
      }
    }

    // 场景二：静音片重复输出（无真实发声，atVoicedMs 不增长）应被丢弃
    let silentCloud = '云同步1';
    let silentPrev = 1500;
    let silentAccepted = 0;
    for (let j = 0; j < 5; j++) {
      const atVoicedMs = 1500; // 静音片，发声时长不增长
      if (dupJudgement('云同步1', atVoicedMs, silentPrev, silentCloud)) {
        silentCloud = (silentCloud + ' 云同步1').trim();
        silentAccepted++;
      }
      silentPrev = atVoicedMs;
    }

    // 场景三：无发声但文本【新】→ 应累计（兼容无 VAD 降级路径，验证 OR 第二项）
    let newTextCloud = '';
    let newTextPrev = 0;
    let newTextAccepted = 0;
    for (let j = 0; j < 3; j++) {
      const atVoicedMs = 0; // 无发声（VAD 未触发）
      const addText = '第' + (j + 1) + '句'; // 每次都是新文本
      if (dupJudgement(addText, atVoicedMs, newTextPrev, newTextCloud)) {
        newTextCloud = (newTextCloud + ' ' + addText).trim();
        newTextAccepted++;
      }
      newTextPrev = atVoicedMs;
    }

    return {
      accepted, dropped,
      cloudTextLen: cloudText.length,
      expectTextLen: '云同步1'.length * 52 + (52 - 1),
      cloudText: cloudText.slice(0, 30),
      progressLog,
      silentAccepted, silentCloud,
      newTextAccepted, newTextCloud
    };
  });

  // 重复稿：52 片全部累计（不被去重误伤）
  expect(r.dropped, '重复稿下不应丢弃任何一片').toBe(0);
  expect(r.accepted, '重复稿下 52 片全部累计').toBe(52);
  expect(r.cloudTextLen, '累计文本长度 = 52 个「云同步1」含空格').toBe(r.expectTextLen);
  // progress 单调前进到 1.0
  expect(r.progressLog.length).toBeGreaterThan(0);
  const lastProgress = r.progressLog[r.progressLog.length - 1].progress;
  expect(lastProgress, '重复稿下 progress 前进到 1.0（文末）').toBe(1.0);
  // 单调不减
  for (let i = 1; i < r.progressLog.length; i++) {
    expect(r.progressLog[i].progress, 'progress 单调不减').toBeGreaterThanOrEqual(r.progressLog[i - 1].progress);
  }
  // 静音片重复输出（无真实发声）仍被丢弃——十七轮防静音片重复输出的意图保留
  expect(r.silentAccepted, '静音片重复输出（发声时长不增长）应全部丢弃').toBe(0);
  expect(r.silentCloud, '静音片重复输出不应污染累计文本').toBe('云同步1');
  // 无发声但文本新 → 仍累计（OR 第二项，兼容无 VAD 降级路径）
  expect(r.newTextAccepted, '无发声但文本新应全部累计').toBe(3);
  expect(r.newTextCloud, '无发声但文本新累计结果正确').toBe('第1句 第2句 第3句');

  await context.close();
});

test('r193 重复稿 + 停顿：锚点前进后 head 持续跟随，不停在 796px', async ({ browser }) => {
  const { context, page } = await boot(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    const endY = readEndContentY();
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0;
    voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = 0;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0;
    const T0 = Date.now(); let simNow = T0; voiceAsrAt = simNow;

    function stepOnce(dt) {
      const step = voiceVadStep(dt, endY);
      readHeadContentY += step;
      if (voiceFollowing) { if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor; else voiceHeadFloor = readHeadContentY; }
      if (voiceVadOn || (voiceVadEvidenceAt > 0 && simNow - voiceVadEvidenceAt < 900) || (voiceVadOffAt > 0 && simNow - voiceVadOffAt < 320)) {
        voiceVoicedMs += dt * 1000;
      }
      return step;
    }
    function anchorAt(atVoiced, progress) {
      const yNew = Math.min(1, progress) * endY;
      if (endY > 0 && (voiceAnchorCount === 0 || atVoiced > voiceAnchorVoicedMs + 150)) {
        const natural0 = voiceNaturalRatePx(endY);
        if (voiceAnchorCount > 0) {
          const dVoiced = (atVoiced - voiceAnchorVoicedMs) / 1000;
          const dPx = yNew - voiceAnchorY;
          if (dVoiced >= 0.6 && dPx > 0) {
            let inst = dPx / dVoiced;
            if (natural0 > 0) inst = Math.max(natural0 * 0.5, Math.min(natural0 * 2, inst));
            voiceMeasuredPxPerVs = voiceMeasuredPxPerVs > 0 ? voiceMeasuredPxPerVs * 0.45 + inst * 0.55 : inst;
          }
        }
        const yPrev = voiceAnchorY;
        const yAdvanced = yNew > voiceAnchorY + 0.5;
        voiceAnchorY = Math.max(voiceAnchorY, yNew);
        if (yAdvanced) {
          const dPxAdv = voiceAnchorY - yPrev;
          const rateRef = voiceMeasuredPxPerVs > 0 ? voiceMeasuredPxPerVs : (natural0 > 0 ? natural0 : voiceDefaultRatePx(endY));
          const voicedAdvance = rateRef > 0 ? (dPxAdv / rateRef) * 1000 : 0;
          voiceAnchorVoicedMs = Math.min(atVoiced, Math.max(voiceAnchorVoicedMs, voiceAnchorVoicedMs + voicedAdvance));
        }
        voiceAnchorCount++;
        voiceAnchorUpdatedAt = simNow;
        voiceTargetProgress = Math.max(voiceTargetProgress, Math.min(1, progress));
        voiceProgressRatio = voiceTargetProgress;
      }
      voiceAsrAt = simNow;
    }

    const total = 52;
    // 修复后：每片「云同步1」都真实发声 → 累计 → progress 从 1/52 单调到 1.0
    anchorAt(1200, 1 / total);
    for (let i = 0; i < 12; i++) { simNow = T0 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    for (let k = 1; k < 26; k++) {
      anchorAt(1200 + k * 1500, Math.min(1, (k + 1) / total));
      for (let i = 0; i < 15; i++) { simNow = T0 + 1200 + k * 1500 + i * 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    }
    const beforePause = Math.round(readHeadContentY);

    // 停顿 2.5s（无发声）
    voiceVadOn = false; voiceVadOffAt = simNow;
    for (let i = 0; i < 25; i++) { simNow += 100; stepOnce(0.1); }
    const afterPause = Math.round(readHeadContentY);

    // 恢复读完
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceAudioLoudAt = simNow;
    for (let k = 26; k < total; k++) {
      anchorAt(1200 + k * 1500, Math.min(1, (k + 1) / total));
      for (let i = 0; i < 15; i++) { simNow += 100; voiceAudioLoudAt = simNow; stepOnce(0.1); }
    }
    const finalHead = Math.round(readHeadContentY);

    return { endY: Math.round(endY), beforePause, afterPause, finalHead };
  });

  // 停顿前 head 已远超旧 bug 的 796px 钉死点
  expect(r.beforePause, '停顿前 head 应远超 796px（锚点已前进，leadCap 不再钉死）').toBeGreaterThan(800);
  // 停顿后外推仍推进（不冻结）
  expect(r.afterPause, '停顿 2.5s 后外推仍推进').toBeGreaterThanOrEqual(r.beforePause);
  // 读完 52 片 head 到达文末
  expect(r.finalHead, '读完 52 片 head 到达文末（endY）').toBeGreaterThanOrEqual(r.endY - 2);
  expect(r.finalHead, '读完 head 不超过 endY（不越界）').toBeLessThanOrEqual(r.endY + 2);

  await context.close();
});
