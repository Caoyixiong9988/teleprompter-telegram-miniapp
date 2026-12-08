// 九十二轮：新增 remotePeerSpeed（控制端显示播放端有效速度），七语各一键
import fs from 'fs';
const p = 'index.html';
let s = fs.readFileSync(p, 'utf8');
const values = ['播放端当前速度：', 'Player speed: ', 'Aktuelle Geschwindigkeit: ', 'Vitesse actuelle : ', '再生側の現在速度：', '재생 기기 현재 속도: ', 'Текущая скорость: '];
const qs = ['"', '"', "'", "'", '"', '"', '"'];
let i = 0;
const anchor = /^(\s*)remoteExpand:(['"])(.*?)\2,\s*$/gm;
s = s.replace(anchor, (m, indent) => {
  const v = values[i], q = qs[i];
  i++;
  return m + '\n' + `${indent}remotePeerSpeed:${q}${v}${q},`;
});
if (i !== 7) { console.error('锚点数异常:', i); process.exit(1); }
fs.writeFileSync(p, s);
console.log('done: 插入 remotePeerSpeed', i, '处');
