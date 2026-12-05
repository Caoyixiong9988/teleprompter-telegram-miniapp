/* 第三十二轮取证：验证「analyser 未连 destination → rms 恒 0」根因与修复。
   Chromium 会自动 pull source→analyser，所以无法直接复现 WebKit 行为；
   做法：用「只有存在 source→…→destination 路由才出数据」的严格替身 Context
   模拟 WebKit 语义 —— 未连 destination 时 getByteTimeDomainData 恒 128（rms=0），
   连了才吐真实波形。对同一段电平输入跑两遍：旧链路 vs 修复链路。 */
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: UA });
const page = await ctx.newPage();
page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 200)));

await page.addInitScript(() => {
  window.Telegram = { WebApp: {
    initData: 'user=%7B%22id%22%3A1%7D', initDataUnsafe: { user: { id: 1 } },
    platform: 'ios', ready(){}, expand(){}, onEvent(){}, offEvent(){},
    HapticFeedback: { impactOccurred(){}, notificationOccurred(){} },
    MainButton: { show(){}, hide(){}, setText(){} }, BackButton: { show(){}, hide(){} },
  }};
  window.__rms = 0.02;            // 人声电平
  window.__strictWebkit = true;   // 严格语义：未连 destination 不出数据
  window.__muteConnect = false;   // 调试开关：吞掉 gain→destination 的 connect

  class FakeNode {
    constructor(ctx, kind){ this.ctx = ctx; this.kind = kind; this._outs = []; this.fftSize = 1024; }
    connect(next){ this._outs.push(next); return next; }
  }
  class FakeAnalyser extends FakeNode {
    constructor(ctx){ super(ctx, 'analyser'); }
    getByteTimeDomainData(buf){
      // WebKit 语义：只有图里存在 source→…→destination 路径时才 pull 出数据
      let reaches = false;
      const walk = (n, seen) => {
        if (!n || seen.has(n)) return; seen.add(n);
        if (n._isDest){ reaches = true; return; }
        (n._outs || []).forEach(o => walk(o, seen));
      };
      walk(this.ctx._src, new Set());
      const rms = (window.__strictWebkit && !reaches) ? 0 : window.__rms;
      const amp = Math.max(-1, Math.min(1, rms * 4));
      for (let i = 0; i < buf.length; i++){
        buf[i] = Math.round(128 + 127 * amp * Math.sin(i * 0.37));
      }
    }
  }
  class FakeGain extends FakeNode {
    constructor(ctx){ super(ctx, 'gain'); this.gain = { value: 1 }; }
    connect(next){
      if (window.__muteConnect) return next; // 模拟旧版：根本没连 destination
      return super.connect(next);
    }
  }
  class StrictCtx {
    constructor(){
      this.state = 'running';
      this.destination = { _isDest: true, _outs: [] };
    }
    createMediaStreamSource(){ const n = new FakeNode(this, 'src'); this._src = n; return n; }
    createAnalyser(){ const n = new FakeAnalyser(this); this._an = n; return n; }
    createGain(){ return new FakeGain(this); }
    resume(){ this.state = 'running'; return Promise.resolve(); }
    close(){ this.state = 'closed'; }
  }
  window.AudioContext = StrictCtx; window.webkitAudioContext = StrictCtx;

  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => ({ getTracks: () => [{ stop(){} }], getAudioTracks: () => [{ stop(){} }] }),
  }});
  class FR {
    constructor(){ this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
    static isTypeSupported(t){ return t === 'audio/mp4'; }
    start(){ this.state = 'recording'; }
    stop(){ this.state = 'inactive'; if (this.ondataavailable) this.ondataavailable({ data: { size: 0 } }); if (this.onstop) setTimeout(() => this.onstop(), 0); }
  }
  window.MediaRecorder = FR;
  window.fetch = async (u) => {
    if (String(u).includes('/api/asr')) return { ok: true, json: async () => ({ text: '天哪我们居然建立了六十个讲稿' }) };
    return { ok: true, json: async () => ({}) };
  };
});

await page.goto(PAGE_URL);
await page.waitForTimeout(250);
await page.evaluate(() => {
  curLang = 'zh'; state.isPro = true; state.finishCard = false;
  const line = '天哪，我们居然建立了六十个讲稿，每一个都花了很多时间，我今天要把它全部读完。';
  state.scripts = [{ id: 'r32', title: 'r32', content: Array(8).fill(line).join('\n'), updatedAt: Date.now() }];
  state.activeId = 'r32'; loadActiveIntoEditor();
});
await page.waitForTimeout(150);

const run = async (label, muteConnect) => {
  const r = await page.evaluate(async ({ muteConnect }) => {
    stopVoiceFollow(true);
    await new Promise(r => setTimeout(r, 150));
    window.__strictWebkit = true;
    window.__muteConnect = muteConnect;
    startVoiceFollow();
    const samples = [];
    for (let i = 0; i < 16; i++){
      await new Promise(r => setTimeout(r, 120));
      samples.push({
        t: (i + 1) * 120,
        rms: +(window.__voiceAudioRms || 0).toFixed(4),
        vadOn: voiceVadOn,
        voiced: Math.round(voiceVoicedMs),
        head: Math.round(readHeadContentY),
      });
    }
    return { samples, diag: JSON.parse(JSON.stringify(voiceDiag)) };
  }, { muteConnect });
  console.log('\n=== ' + label + ' ===');
  console.log('诊断: AC=' + (r.diag.acState || '?') + '  首采=' + r.diag.sampleMs + 'ms'
    + '  rms=' + r.diag.rms + '  起声=' + (r.diag.vadOn ? r.diag.vadMs + 'ms' : '从未')
    + '  起走=' + (r.diag.moveMs || '—') + 'ms');
  console.log('时间序列:');
  r.samples.forEach(s => console.log('  t=' + String(s.t).padStart(4) + 'ms  rms=' + String(s.rms).padEnd(7)
    + ' vadOn=' + String(s.vadOn).padEnd(5) + ' voiced=' + String(s.voiced).padStart(5)
    + ' head=' + s.head));
  return r;
};

await run('A) 旧链路：analyser 未连 destination（模拟 WebKit 语义）', true);
await run('B) 修复后：analyser → gain(0) → destination', false);

await ctx.close();
await browser.close();
