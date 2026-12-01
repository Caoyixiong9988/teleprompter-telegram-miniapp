// 诊断：语音跟随读完 → 完成卡 → 二次启动 的状态/层级链路（2026-12-01）
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PAGE_URL = pathToFileURL(path.resolve('index.html')).href;
const SCRIPT = '今天我们要学习提词器的使用方法，先把稿子读熟，再配合语速慢慢练习。读到最后一句的时候，提词器会弹出完成卡，记录你这次完整的朗读。';

const b = await chromium.launch();
const p = await b.newPage();
await p.addInitScript(() => {
  window.__recog = null;
  window.SpeechRecognition = class {
    constructor(){ this.calls={start:0,stop:0}; window.__recog=this; }
    start(){ this.calls.start++; }
    stop(){ this.calls.stop++; }
  };
  window.Telegram = { WebApp: {
    initData:'diag', initDataUnsafe:{user:{first_name:'T'}},
    ready(){}, expand(){}, setHeaderColor(){}, setBackgroundColor(){},
    openTelegramLink(u){ (window.__tgLinks=window.__tgLinks||[]).push(String(u)); }
  }};
  Object.defineProperty(navigator, 'share', { configurable:true, value: async function(d){ (window.__shares=window.__shares||[]).push(d); } });
  Object.defineProperty(navigator, 'canShare', { configurable:true, value:()=>true });
});
await p.route('https://telegram.org/js/telegram-web-app.js', r => r.abort());
await p.goto(PAGE_URL);

const snap = () => p.evaluate(() => ({
  voiceFollowing, playing, voiceProgressRatio: +voiceProgressRatio.toFixed(3),
  head: Math.round(readHeadContentY), endY: Math.round(readEndContentY()),
  voiceSheetHidden: document.getElementById('voiceSheet').classList.contains('hidden'),
  finishHidden: document.getElementById('finishOverlay').classList.contains('hidden'),
  toggleText: document.getElementById('btnVoiceToggle').textContent,
  voiceStatus: document.getElementById('voiceStatus').textContent,
  reads: state.reads, readCounted,
  zVoice: getComputedStyle(document.getElementById('voiceSheet')).zIndex,
  zFinish: getComputedStyle(document.getElementById('finishOverlay')).zIndex,
  recogStarts: window.__recog ? window.__recog.calls.start : -1,
  recogStops: window.__recog ? window.__recog.calls.stop : -1,
}));

console.log('SETUP', JSON.stringify(await p.evaluate((s) => {
  state.scripts = [{ id:'d1', title:'诊断稿', content:s, updatedAt:Date.now() }];
  state.activeId = 'd1'; state.isPro = true; state.finishCard = true; state.reads = 0;
  document.getElementById('voiceSheet').classList.remove('hidden');
  return { len: s.length };
}, SCRIPT)));

console.log('S0_BEFORE', JSON.stringify(await snap()));
await p.click('#btnVoiceToggle');
console.log('S1_START', JSON.stringify(await snap()));

// 模拟识别：先一小段（静止），再整段（突进）
await p.evaluate((s) => {
  window.__recog.onresult({ resultIndex:0, results:[{ isFinal:false, 0:{ transcript:s.slice(0,6) } }] });
}, SCRIPT);
await p.waitForTimeout(120);
console.log('S2_PARTIAL', JSON.stringify(await snap()));
await p.evaluate((s) => {
  window.__recog.onresult({ resultIndex:0, results:[{ isFinal:true, 0:{ transcript:s } }] });
}, SCRIPT);
await p.waitForTimeout(1100);
console.log('S3_FULL', JSON.stringify(await snap()));

// 完成卡应已自动弹出，语音面板应自动收起，按钮回到「开始」
console.log('S4_AFTER_FINISH', JSON.stringify(await snap()));

// 用户点「继续提词」，再按语音跟随 → 必须是启动而不是停止
await p.evaluate(() => { document.getElementById('btnFinishClose').click(); });
await p.click('#btnVoice');
await p.click('#btnVoiceToggle');
await p.waitForTimeout(150);
console.log('S5_SECOND_START', JSON.stringify(await snap()));

// 第二次朗读到末尾 → 必须再次计次并弹完成卡
await p.evaluate((s) => {
  window.__recog.onresult({ resultIndex:0, results:[{ isFinal:true, 0:{ transcript:s } }] });
}, SCRIPT);
await p.waitForTimeout(1100);
console.log('S6_SECOND_FINISH', JSON.stringify(await snap()));

await b.close();
