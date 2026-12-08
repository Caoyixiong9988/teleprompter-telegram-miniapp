// 九十一轮：新增 remoteExpand（顶部常驻条「展开」入口），七语各一键
import fs from 'fs';
const p = 'index.html';
let s = fs.readFileSync(p, 'utf8');
const values = ['展开', 'Expand', 'Ausklappen', 'Déplier', '展開', '펼치기', 'Развернуть'];
const qs = ['"', '"', "'", "'", '"', '"', '"'];
let i = 0;
const anchor = /^(\s*)remoteStopped:(['"])(.*?)\2,\s*$/gm;
s = s.replace(anchor, (m, indent) => {
  const v = values[i], q = qs[i];
  i++;
  return m + '\n' + `${indent}remoteExpand:${q}${v}${q},`;
});
if (i !== 7) { console.error('锚点数异常:', i); process.exit(1); }
fs.writeFileSync(p, s);
console.log('done: 插入 remoteExpand', i, '处');
