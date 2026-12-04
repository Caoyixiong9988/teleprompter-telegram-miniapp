/* 对照实验：模拟 AudioContext 被 iOS 挂起（state=suspended，电平恒 0）。
   预期若假设成立：VAD 永不响 → voiceVoicedMs 恒 0 → 光标在首个锚点回来前完全不动，
   表现为「朗读约两秒才动」。与 AC 正常（同目录 diag-r31-verify）形成对照。 */
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: UA });
const page = await ctx.newPage();

await page.addInitScript((mode) => {
  window.Telegram = { WebApp: {
    initData: 'diag_init_data', platform: 'ios',
    ready(){}, expand(){}, onEvent(){}, offEvent(){},
    setHeaderColor(){}, setBackgroundColor(){}, isExpanded: true,
    HapticFeedback: { impactOccurred(){} },
  } };
  class FakeAnalyser {
    constructor(){ this.fftSize = 1024; }
    connect(){}
    getByteTimeDomainData(buf){
      /* suspended：输出纯直流 128，RMS 恒 0（iOS 挂起时的典型读数） */
      if (window.__acDead){ for (let i = 0; i < buf.length; i++) buf[i] = 128; return; }
      const d = 2;
      for (let i = 0; i < buf.length; i++) buf[i] = (i % 2 === 0) ? 128 + d : 128 - d;
    }
  }
  class FakeCtx {
    constructor(){ this.state = window.__acDead ? 'suspended' : 'running'; this.sampleRate = 48000; this.destination = {}; }
    createMediaStreamSource(){ return { connect(){} }; }
    createAnalyser(){ return new FakeAnalyser(); }
    resume(){ if (window.__acDead) return Promise.reject(new Error('NotAllowedError')); return Promise.resolve(); }
    close(){ return Promise.resolve(); }
  }
  window.__acDead = (mode === 'dead');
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
}, process.argv[2] || 'dead');

await page.goto(PAGE_URL);
await page.waitForTimeout(300);
await page.evaluate(() => {
  curLang = 'zh'; state.isPro = true;
  const line = '天哪，我们居然建立了七百六十个新闻站点，每一个都花了很多时间，我今天要全部读完。';
  state.scripts = [{ id: 'diag', title: 't', content: Array(10).fill(line).join('\n'), updatedAt: Date.now() }];
  state.activeId = 'diag'; loadActiveIntoEditor();
});
await page.waitForTimeout(250);

/* 每 200ms 采一次光标位置，画出 0~3s 的起走曲线 */
const curve = await page.evaluate(async () => {
  startVoiceFollow();
  const samples = [];
  for (let i = 1; i <= 15; i++) {
    await new Promise(r => setTimeout(r, 200));
    samples.push({ t: (i * 200) + 'ms', head: Math.round(readHeadContentY), voiced: Math.round(voiceVoicedMs), vad: voiceVadOn });
  }
  return {
    samples,
    diag: (document.getElementById('voiceDiagLine') || {}).textContent || '(无)',
    acState: voiceAudioCtx ? voiceAudioCtx.state : 'null',
  };
});

console.log('模式:', process.argv[2] || 'dead', '| AC:', curve.acState);
console.log('诊断行:', curve.diag);
console.table(curve.samples);

await ctx.close();
await browser.close();
