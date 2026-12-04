/* 第三十一轮诊断 B：把「麦克风电平」换成可控替身，测 VAD 起声的纯逻辑延迟。
   - 前 800ms 喂安静波形（rms≈0.002），之后喂人声（rms≈0.012）
   - 记录 voiceVadOn 首次为 true 的时刻、voiceVoicedMs 首次增长的时刻
   若逻辑侧能 120~360ms 起声 → 真机上的 2 秒延迟来自环境（AudioContext 挂起/权限/编码器），不是判定逻辑。 */
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: UA });
const page = await ctx.newPage();

await page.addInitScript(() => {
  window.__amp = 0.002;            // 当前波形幅度（RMS 近似 = amp/sqrt(2) 量级，这里直接按目标值给）
  window.__acState = 'running';
  class FakeAnalyser {
    constructor(){ this.fftSize = 1024; }
    connect(){}
    getByteTimeDomainData(buf){
      /* 直接构造指定 RMS 的方波：值 128±d，d 使 sqrt(mean(v^2)) = __amp */
      const amp = window.__amp;
      const d = Math.min(127, Math.round(amp * 128));
      for (let i = 0; i < buf.length; i++) buf[i] = (i % 2 === 0) ? 128 + d : 128 - d;
    }
  }
  class FakeCtx {
    constructor(){ this.state = 'running'; this.sampleRate = 48000; this.destination = {}; }
    createMediaStreamSource(){ return { connect(){} }; }
    createAnalyser(){ return new FakeAnalyser(); }
    resume(){ return Promise.resolve(); }
    close(){ return Promise.resolve(); }
  }
  window.AudioContext = FakeCtx;
  window.webkitAudioContext = FakeCtx;
});

await page.goto(PAGE_URL);
await page.waitForTimeout(300);

const r = await page.evaluate(async () => {
  curLang = 'zh'; state.isPro = true;
  voiceFollowing = true; playing = false;
  voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadOn = false;
  voiceVoicedMs = 0; voiceVadOffAt = 0; voiceVadEverOn = false;
  voiceVadScale = 1.0; voiceRmsPrev = 0;
  startVoiceAudioMeter({ getTracks: () => [] });

  const t0 = Date.now();
  let firstVadOn = null, firstVoiced = null;
  const samples = [];
  for (let i = 0; i < 40; i++) {           // 40 × 50ms = 2s
    const elapsed = Date.now() - t0;
    if (elapsed >= 800) window.__amp = 0.012;  // 800ms 处开口
    else window.__amp = 0.002;

    if (voiceVadOn && firstVadOn == null) firstVadOn = Date.now() - t0;
    if (voiceVoicedMs > 0 && firstVoiced == null) firstVoiced = Date.now() - t0;
    if (i % 4 === 0) samples.push({
      t: elapsed + 'ms', rms: +(window.__voiceAudioRms || 0).toFixed(4),
      floor: +(window.__voiceNoiseFloor || 0).toFixed(4), gate: +(voiceVadGateOn || 0).toFixed(4),
      vadOn: voiceVadOn, voiced: Math.round(voiceVoicedMs),
    });
    await new Promise(r => setTimeout(r, 50));
  }
  if (voiceAudioMeterTimer) clearInterval(voiceAudioMeterTimer);
  return { firstVadOn, firstVoiced, samples };
});

console.log('开口时刻 = 800ms');
console.log('VAD 首次起声 =', r.firstVadOn, 'ms');
console.log('voiceVoicedMs 首次增长 =', r.firstVoiced, 'ms');
console.log('');
console.table(r.samples);

await ctx.close();
await browser.close();
