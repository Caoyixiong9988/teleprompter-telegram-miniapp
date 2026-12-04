/* 验证第三十一轮诊断埋点：走完整 startVoiceFollow（替身麦克风/录音器/ASR），
   检查 #voiceDiagLine 是否渲染出 AC 状态、首采、首片、锚点、起走五个时间点。 */
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: UA });
const page = await ctx.newPage();

await page.addInitScript(() => {
  window.Telegram = { WebApp: {
    initData: 'diag_init_data', platform: 'ios',
    ready(){}, expand(){}, onEvent(){}, offEvent(){},
    setHeaderColor(){}, setBackgroundColor(){}, isExpanded: true,
    HapticFeedback: { impactOccurred(){} },
  } };
  class FakeAnalyser {
    constructor(){ this.fftSize = 1024; }
    connect(){}
    getByteTimeDomainData(buf){ const d = 2; for (let i = 0; i < buf.length; i++) buf[i] = (i % 2 === 0) ? 128 + d : 128 - d; }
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
  const stream = { getTracks: () => [{ stop(){} }] };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => stream } });
  class FR {
    constructor(s, o){ this.mimeType = (o && o.mimeType) || 'audio/mp4'; this.state = 'inactive'; }
    static isTypeSupported(){ return true; }
    start(){ this.state = 'recording'; if (this.onstart) setTimeout(() => this.onstart(), 0); }
    stop(){
      this.state = 'inactive';
      if (this.ondataavailable) this.ondataavailable({ data: new Blob(['fake-mp4-bytes'], { type: 'audio/mp4' }) });
      if (this.onstop) setTimeout(() => this.onstop(), 0);
    }
  }
  window.MediaRecorder = FR;
  window.fetch = async (u) => {
    if (String(u).includes('/api/asr')) {
      return { ok: true, json: async () => ({ ok: true, text: '天哪我们居然建立了七百六十个新闻站点' }) };
    }
    return { ok: true, json: async () => ({}) };
  };
});

await page.goto(PAGE_URL);
await page.waitForTimeout(300);
await page.evaluate(() => {
  curLang = 'zh'; state.isPro = true;
  const line = '天哪，我们居然建立了七百六十个新闻站点，每一个都花了很多时间，我今天要全部读完。';
  state.scripts = [{ id: 'diag', title: 't', content: Array(10).fill(line).join('\n'), updatedAt: Date.now() }];
  state.activeId = 'diag'; loadActiveIntoEditor();
});
await page.waitForTimeout(250);
await page.evaluate(() => { startVoiceFollow(); });
await page.waitForTimeout(3000);

const r = await page.evaluate(() => ({
  diagLine: (document.getElementById('voiceDiagLine') || {}).textContent || '(未渲染)',
  voiceDiag: JSON.parse(JSON.stringify(voiceDiag)),
  vadOn: voiceVadOn,
  voicedMs: Math.round(voiceVoicedMs),
  head: Math.round(readHeadContentY),
  prog: +voiceTargetProgress.toFixed(3),
  cfgDiag: CONFIG.VOICE_DIAG,
  hasCtx: !!voiceAudioCtx,
  ctxState: voiceAudioCtx ? voiceAudioCtx.state : 'null',
  meterAlive: voiceMeterAlive,
  micStart: voiceMicStartAt,
  following: voiceFollowing,
  playing: playing,
}));
console.log(JSON.stringify(r, null, 2));
await ctx.close();
await browser.close();
