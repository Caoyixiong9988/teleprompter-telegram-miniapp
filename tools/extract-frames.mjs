import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';

const vids = [
  { p: 'C:/Users/maste/Documents/xwechat_files/wxid_a574je9mocbf12_f9fe/msg/video/2026-12/156f668443fb083f15002b669fb77485.mp4', tag: 'v1' },
  { p: 'C:/Users/maste/Documents/xwechat_files/wxid_a574je9mocbf12_f9fe/msg/video/2026-12/d02033fef7b827d7e2f92b4805dc63d9.mp4', tag: 'v2' },
];
const out = 'C:/Users/maste/WorkBuddy/2026-10-31-05-47-23/output/frames';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 760 } });
for (const v of vids) {
  const url = 'file:///' + v.p.replace(/\\/g, '/');
  await page.setContent(`<body style="margin:0;background:#000"><video id="v" src="${url}" muted playsinline style="width:420px"></video></body>`);
  const dur = await page.evaluate(async () => {
    const el = document.getElementById('v');
    await new Promise((res, rej) => { if (el.readyState >= 1) res(); else { el.onloadedmetadata = res; el.onerror = rej; } });
    return el.duration;
  });
  console.log(v.tag, 'duration', dur);
  const n = Math.min(24, Math.max(6, Math.floor(dur * 1.5)));
  for (let i = 0; i < n; i++) {
    const t = (dur * (i + 0.5)) / n;
    await page.evaluate(async (t) => {
      const el = document.getElementById('v');
      el.currentTime = t;
      await new Promise(r => { el.onseeked = r; setTimeout(r, 800); });
    }, t);
    await page.screenshot({ path: path.join(out, `${v.tag}_${String(i).padStart(2, '0')}.jpg`), quality: 70, type: 'jpeg' });
  }
}
await browser.close();
console.log('done');
