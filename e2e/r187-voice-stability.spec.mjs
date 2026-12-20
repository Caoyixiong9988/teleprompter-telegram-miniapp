import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r187：关机重启后语音跟随八类症状回归 =================
   视频：1f04b77227a1d515739849fb4029ab5f.mp4（207 字重复稿「云同步1」×52）
   ① 光标突然加速 / 停读仍前进 / 提前弹卡 → VAD 关断门限低于噪声底，
      voiceVoicedMs 被恒定噪声持续充电，配合 r184 的 95% 外推上限一路跑飞。
   ② 光标消失 / 空白 / 有字无光标 / 文字上移无光标 → 语音跟随中
      setPlaying(false→true) 把同一段位移先后写进 transform 与 scrollTop，
      再次播放时两套坐标系叠加，文稿被推离视口。
   ③ 末尾跳到附近再跳到最后弹卡 → 残留保护只回退 readHeadContentY，
      voiceHeadFloor 仍钉在 endY，下一帧水位栅栏又拉回，形成抖动。
*/

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function bootCloud(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }) }
    });
    window.MediaRecorder = class {
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
      static isTypeSupported() { return true; }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        if (this.ondataavailable) this.ondataavailable({ data: new Blob([new Uint8Array(512)]) });
        if (this.onstop) this.onstop();
      }
    };
    window.FileReader = class {
      readAsDataURL() { this.result = 'data:audio/mp4;base64,' + 'A'.repeat(1400); if (this.onload) this.onload(); }
    };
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

test('r187 语音跟随：播放/暂停/播放不产生 scrollTop+transform 双重位移', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    const vp = document.getElementById('viewport');
    const app = document.getElementById('app');
    app.classList.add('voice-following');
    voiceFollowing = true;
    offset = 600;
    readHeadContentY = 600 + readHeadScreenY();
    vp.scrollTop = 0;
    applyVoiceTransform();
    const shift = () => {
      const m = /translateY\(([-\d.]+)px\)/.exec(scrollText.style.transform || '');
      return (parseFloat(m ? m[1] : 0) || 0) - vp.scrollTop;
    };
    const shifts = [shift()];
    setPlaying(false, true); shifts.push(shift());
    setPlaying(true);        shifts.push(shift());
    setPlaying(false, true); shifts.push(shift());
    setPlaying(true);        shifts.push(shift());
    return { shifts, scrollTop: vp.scrollTop, transform: scrollText.style.transform };
  });
  expect(r.shifts.every((v) => Math.abs(v - r.shifts[0]) < 0.5), '位移恒定，不能随播放态切换翻倍').toBe(true);
  expect(r.scrollTop, '会话内 setPlaying 不写 scrollTop').toBe(0);
  expect(r.transform).toContain('translateY(-600px)');
  await context.close();
});

test('r187 VAD：关断门限高于噪声底，恒定噪声不再给发声时长充电', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    const noise = 0.006;
    const gateOn = Math.max(0.004, Math.min(0.02, noise * 2.5));
    const gateOff = voiceVadGateOffFor(gateOn, noise);
    voiceFollowing = true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadGateOn = gateOn; voiceVadGateOff = gateOff;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0;
    voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAsrAt = Date.now(); voiceAudioLoudAt = Date.now(); voiceVadEvidenceAt = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    const endY = readEndContentY();
    for (let i = 0; i < 100; i++) {
      const rms = noise; // 用户停读：电平恒定在噪声底
      if (rms > voiceVadGateOn) voiceVadOn = true;
      else if (voiceVadOn && rms < voiceVadGateOff) voiceVadOn = false;
      else if (voiceVadOn && rms > Math.max(voiceVadGateOff * 1.5, noise * 1.6)) voiceAudioLoudAt = Date.now();
      if (voiceVadOn) voiceVoicedMs += 120;
      readHeadContentY += voiceVadStep(0.12, endY);
    }
    return { noise, gateOff, voicedMs: voiceVoicedMs, target: voiceVadTargetY, vadOn: voiceVadOn };
  });
  expect(r.gateOff, '关断门限必须高于恒定噪声').toBeGreaterThan(r.noise);
  expect(r.vadOn, '恒定噪声不能把 VAD 永久卡在发声态').toBe(false);
  expect(r.voicedMs, '停读后发声时长必须停止累计').toBe(0);
  expect(r.target, '外推目标不能跑飞').toBe(0);
  await context.close();
});

test('r187 VAD：ASR 连续 8 秒无结果时强制关断卡死的发声态', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  const r = await page.evaluate(() => {
    voiceFollowing = true;
    voiceVadOn = true;
    voiceAsrAt = Date.now() - VOICE_ASR_STALE_MS - 1000;
    const stuck = voiceVadAsrStuck(Date.now());
    if (stuck) { voiceVadOn = false; voiceVadOffAt = Date.now(); }
    return { stuck, vadOn: voiceVadOn };
  });
  expect(r.stuck).toBe(true);
  expect(r.vadOn, 'ASR 停更必须强制关断 VAD').toBe(false);
  await context.close();
});

test('r187 末尾：回退阅读头时同步放低水位，不再 endY↔endY-1 抖动', async ({ browser }) => {
  const { context, page } = await bootCloud(browser);
  await seedScript(page);
  const r = await page.evaluate(() => {
    const endY = readEndContentY();
    readHeadContentY = endY;
    voiceHeadFloor = endY;
    offset = offsetForHead(endY);
    rollbackVoiceHeadAtEnd(endY);
    const rolled = { head: readHeadContentY, floor: voiceHeadFloor, offset };
    // 下一帧的会话级水位栅栏
    if (readHeadContentY < voiceHeadFloor) readHeadContentY = voiceHeadFloor;
    else voiceHeadFloor = readHeadContentY;
    return { endY, rolled, nextHead: readHeadContentY };
  });
  expect(r.rolled.head).toBeCloseTo(r.endY - 1, 1);
  expect(r.rolled.floor, '水位必须与阅读头一起放低').toBeCloseTo(r.rolled.head, 1);
  expect(r.nextHead, '下一帧不能被水位拉回末尾').toBeCloseTo(r.rolled.head, 1);
  await context.close();
});
