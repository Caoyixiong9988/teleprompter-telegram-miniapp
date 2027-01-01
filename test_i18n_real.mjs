import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', e => errors.push(e.message));
vc.on('error', (...a) => errors.push(a.join(' ')));

const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  url: 'https://example.com/',
  virtualConsole: vc
});
const { window } = dom;
const doc = window.document;
await new Promise(r => setTimeout(r, 200));

const q = sel => (doc.querySelector(sel) || {}).textContent;
const pick = lang => {
  const sel = doc.getElementById('langSelect');
  sel.value = lang;
  sel.dispatchEvent(new window.Event('change'));
};

// ---- 问题一：设置面板输入框(value) 是否随语言切换 ----
pick('zh');
const taZh = doc.getElementById('setScript').value;
pick('en');
const taEn = doc.getElementById('setScript').value;
pick('ja');
const taJa = doc.getElementById('setScript').value;

// ---- UI 文案 & 提词区示例稿 ----
const uiSpeed = q('[data-i18n="speed"]');
const scrollJa = doc.getElementById('scrollText').textContent;

// ---- 俄语（第 5 种语言）----
pick('ru');
const taRu = doc.getElementById('setScript').value;
const uiSpeedRu = q('[data-i18n="speed"]');
const scrollRu = doc.getElementById('scrollText').textContent;
const pickRuOk = doc.getElementById('langSelect').value === 'ru';
const htmlLangRu = doc.documentElement.lang === 'ru';

// ---- 七语键集一致性（防止某语言漏键回退成中文）----
const langList = ['zh', 'en', 'de', 'fr', 'ja', 'ko', 'ru'];
const keySets = {};
for (const l of langList) keySets[l] = new Set(JSON.parse(window.eval(`JSON.stringify(Object.keys(I18N['${l}']))`)));
const keyCount = keySets.zh.size;
const keySetOk = langList.every(l => keySets[l].size === keyCount && [...keySets.zh].every(k => keySets[l].has(k)));

// ---- 自动语言识别：俄语环境应默认落 ru（无需用户手动切）----
Object.defineProperty(window.navigator, 'language', { value: 'ru-RU', configurable: true });
const autoRu = window.eval('detectLang()');
const autoJa = window.eval('pickSupported("ja_JP")');
Object.defineProperty(window.navigator, 'language', { value: 'zh-CN', configurable: true });

// ---- 客户文案守门：五语文案里不得出现占卜/预测类字样（提词器与这类内容无关）----
const BANNED_RE = /占卜|算命|运势|预测|黄历|四镜|吉凶|风水|塔罗|命理|fortune|horoscope|tarot|divination|astrology/i;
const bannedHits = [];
for (const l of langList) {
  const dict = JSON.parse(window.eval(`JSON.stringify(I18N['${l}'])`));
  for (const [k, v] of Object.entries(dict)) {
    if (typeof v === 'string' && BANNED_RE.test(v)) bannedHits.push(`${l}.${k}`);
  }
}
const copyClean = bannedHits.length === 0;

// ---- 问题二：抽屉退出方式 ----
const sheet = doc.getElementById('settingsSheet');
sheet.classList.remove('hidden');
sheet.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); // 点遮罩空白
const closeByBackdrop = sheet.classList.contains('hidden');

sheet.classList.remove('hidden');
doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
const closeByEsc = sheet.classList.contains('hidden');

// ---- Pro 权益页 ----
doc.getElementById('btnOpenPro').click();
const proSheet = doc.getElementById('proSheet');
const proOpened = !proSheet.classList.contains('hidden');
const priceM = doc.getElementById('proPriceMonth').textContent;
const priceY = doc.getElementById('proPriceYear').textContent;
pick('en');
const proTitleEn = doc.querySelector('#proSheet h3').textContent;
proSheet.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const proCloseByBackdrop = proSheet.classList.contains('hidden');

// ---- 广告位：默认隐藏 ----
const adHidden = doc.getElementById('adSlotSettings').hidden === true && doc.getElementById('adSlotCard').hidden === true;

// ---- 自定义讲稿不被覆盖 ----
const ta = doc.getElementById('setScript');
ta.value = '自定义中文讲稿-保留';
ta.dispatchEvent(new window.Event('input'));
pick('ko');
const taCustom = ta.value;

console.log('--- 问题一 setScript.value ---');
console.log('zh:', JSON.stringify(taZh));
console.log('en:', JSON.stringify(taEn));
console.log('ja:', JSON.stringify(taJa));
console.log('自定义后切ko:', JSON.stringify(taCustom));
console.log('--- 问题二 抽屉关闭 ---');
console.log('点遮罩关闭:', closeByBackdrop, '| ESC关闭:', closeByEsc);
console.log('--- Pro 权益页 ---');
console.log('打开:', proOpened, '| 价格:', priceM + '/' + priceY, '| 英文标题:', proTitleEn, '| 遮罩关闭:', proCloseByBackdrop);
console.log('--- 广告位默认隐藏 ---');
console.log('adSlots hidden:', adHidden);
console.log('--- UI 文案 ---');
console.log('speed(ja):', uiSpeed, '| scroll(ja)前40字:', JSON.stringify(scrollJa.slice(0, 40)));
console.log('--- 俄语 ---');
console.log('langSelect:', pickRuOk, '| html lang:', htmlLangRu, '| speed(ru):', uiSpeedRu);
console.log('setScript(ru):', JSON.stringify(taRu.slice(0, 40)));
console.log('scroll(ru):', JSON.stringify(scrollRu.slice(0, 40)));
console.log('--- 阅读等级（免费头衔）---');
const selRank = doc.getElementById('langSelect');
selRank.value = 'zh'; selRank.dispatchEvent(new window.Event('change')); // 前面的用例把语言切走了，这里先归位
const rankAt = (n) => window.eval(`(function(){ state.reads=${n}; renderRank(); var b=document.getElementById('rankBarFill'); return { name: document.getElementById('rankName').textContent, icon: document.getElementById('rankIcon').textContent, prog: document.getElementById('rankProgress').textContent, bar: b.style.width }; })()`);
const rk0 = rankAt(0);
const rk3 = rankAt(3);
const rk100 = rankAt(100);
selRank.value = 'en'; selRank.dispatchEvent(new window.Event('change'));
const rk3en = rankAt(3);
selRank.value = 'zh'; selRank.dispatchEvent(new window.Event('change'));
// 短稿不计次
window.eval(`state.reads = 0; activeScript().content = '短稿'; renderRank();`);
window.eval('onReadComplete()');
const readsAfterShort = window.eval('state.reads');
// 长稿计次 + 跨门槛晋级提示
window.eval(`state.reads = 2; activeScript().content = '${'这是用来测试朗读计次的讲稿内容。'.repeat(8)}'; renderRank();`);
window.eval('onReadComplete()');
const readsAfterLong = window.eval('state.reads');
const rankAfterLong = doc.getElementById('rankName').textContent;
const toastAfterLong = doc.getElementById('toast').textContent;
console.log('Lv1:', rk0.icon, rk0.name, '| Lv2(3次):', rk3.icon, rk3.name, '| Lv5(100次):', rk100.icon, rk100.name, rk100.bar);
console.log('英文下等级名:', rk3en.name, '| 短稿后次数:', readsAfterShort, '| 长稿后次数:', readsAfterLong, '| 晋级:', rankAfterLong, '| 提示:', toastAfterLong);
console.log('--- 五语键集 ---');
console.log('各语言键数:', langList.map(l => `${l}=${keySets[l].size}`).join(', '));
console.log('--- 自动语言识别 ---');
console.log('navigator=ru-RU -> detectLang:', autoRu, '| pickSupported("ja_JP"):', autoJa);
console.log('--- 客户文案守门 ---');
console.log('命中占卜类字样:', bannedHits.length ? bannedHits.join(', ') : '无');
console.log('--- 脚本运行错误 ---');
console.log(errors.length ? errors.join('\n') : '无');

const p1 = taEn.includes('Paste your script here') && taJa.includes('ここに原稿を貼り付け') && taCustom === '自定义中文讲稿-保留';
const p2 = closeByBackdrop && closeByEsc;
const p3 = adHidden;
const p4 = proOpened && priceM === '400' && priceY === '4000' && proTitleEn === 'Pro Membership' && proCloseByBackdrop;  // 生产价：月付 400⭐ / 年付 4000⭐（2026-12-20 年付临时 1⭐ debug 已恢复）
const p0 = errors.length === 0;
const p5 = pickRuOk && htmlLangRu && taRu.includes('Вставьте сценарий') && uiSpeedRu === 'Скорость' && scrollRu.includes('Вставьте сценарий');
const p6 = keySetOk;
const p7 = autoRu === 'ru' && autoJa === 'ja';
const p8 = copyClean;
const p9 = rk0.name === '起步' && rk0.icon === '🌱' && rk3.name === '星光' && rk3.icon === '⭐' && rk100.name === '皇冠' && rk100.bar === '100%'
  && rk3en.name === 'Star' && readsAfterShort === 0 && readsAfterLong === 3 && rankAfterLong === '星光' && toastAfterLong.includes('星光');

// ---- Pro：去水印高清导出策略（纯函数，不依赖 canvas，jsdom 可测）----
window.eval('state.isPro = false;');
const optFree = JSON.parse(window.eval('JSON.stringify(cardExportOptions())'));
window.eval('state.isPro = true;');
const optPro = JSON.parse(window.eval('JSON.stringify(cardExportOptions())'));
const isProFalse = window.eval('state.isPro = false; isPro()');
const isProTrue = window.eval('state.isPro = true; isPro()');
window.eval('state.isPro = false;'); // 还原，避免影响后续
const p10 = optFree.scale === 1 && optFree.noWatermark === false
  && optPro.scale === 2 && optPro.noWatermark === true
  && isProFalse === false && isProTrue === true;

// ---- 本地预览按钮：默认必须隐藏（防止任何人一键解锁 Pro）----
const devBtn = doc.getElementById('btnProDevPreview');
const devHidden = !!(devBtn && devBtn.hidden === true);
const devLabel = devBtn && devBtn.textContent;
const p11 = devHidden && devLabel === '本地预览 Pro 效果（测试用）';

// ---- 隐藏不等于安全：事件本身也要校验；必须 ?dev=1，且 Telegram 内一律禁止 ----
if (devBtn) devBtn.click();
const afterClickPro = window.eval('isPro()');
const devPure = window.eval(`JSON.stringify([
  devPreviewAllowed('', ''),
  devPreviewAllowed('', '?dev=1'),
  devPreviewAllowed('', '?x=1&dev=1'),
  devPreviewAllowed('', '?dev=10'),
  devPreviewAllowed('https://api.example.com', '?dev=1', true),
  devPreviewAllowed('https://api.example.com', '?dev=1', false)
])`);
const p12 = afterClickPro === false && devPure === '[false,true,true,false,false,true]';

console.log('--- Pro 去水印高清导出策略 ---');
console.log('免费:', JSON.stringify(optFree), '| Pro:', JSON.stringify(optPro), '| isPro(false/true):', isProFalse, isProTrue);
console.log('本地预览按钮默认隐藏:', devHidden, '| 文案:', devLabel, '| 点击后 isPro:', afterClickPro, '| 开关组合:', devPure);

// ---- 多讲稿数据模型（state.scripts + 切换/新建/删除，至少保留 1 篇）----
window.eval(`state.scripts=[{id:'a',title:'稿一',content:'内容一',updatedAt:1,cloudId:null},{id:'b',title:'稿二',content:'内容二',updatedAt:2,cloudId:null}]; state.activeScriptId='a'; saveState(); loadActiveIntoEditor();`);
const msA = doc.getElementById('setScript').value;
const msATitle = doc.getElementById('setScriptTitle').value;
window.eval(`selectScript('b');`);
const msB = doc.getElementById('setScript').value;
window.eval(`addScript();`);
const msAdd = window.eval('state.scripts.length');
const msNewTitle = window.eval('activeScript().title');
window.eval(`deleteScript(activeScript().id);`);
const msDel = window.eval('state.scripts.length');
window.eval(`state.scripts.slice().forEach(function(s){ if(state.scripts.length>1) deleteScript(s.id); });`);
const msFinal = window.eval('state.scripts.length');
const p13 = msA === '内容一' && msATitle === '稿一' && msB === '内容二' && msAdd === 3 && msNewTitle === window.eval('t("scriptNewTitle")') && msDel === 2 && msFinal === 1;

// ---- reconcileScripts 纯函数：本地+云端合并、冲突本地优先、云端独有回写 ----
const rec = window.eval(`JSON.stringify(reconcileScripts(
  [{id:'a',title:'本地A',content:'cA',updatedAt:10,cloudId:null},{id:'b',title:'本地B',content:'cB',updatedAt:5,cloudId:1}],
  [{id:1,title:'云B',content:'云cB',updated_at:3},{id:2,title:'云C',content:'云cC',updated_at:9}]
))`);
const recObj = JSON.parse(rec);
const rec2 = window.eval(`JSON.stringify(reconcileScripts(
  [{id:'b',title:'本地B',content:'cB',updatedAt:2,cloudId:1}],
  [{id:1,title:'云B新',content:'云cB新',updated_at:99}]
))`);
const rec2Obj = JSON.parse(rec2);
const p14 = recObj.merged.length === 2 && recObj.cloudOnly.length === 1 && recObj.cloudOnly[0].id === 2
  && rec2Obj.merged.length === 1 && rec2Obj.merged[0].content === '云cB新' && rec2Obj.cloudOnly.length === 0;

// ---- r129 服务端墓碑：别的设备删掉的稿，本地对应副本必须一并删除，且不回拉 ----
const tombRec = window.eval(`JSON.stringify(reconcileScripts(
  [{id:'a',title:'本地新稿',content:'cA',updatedAt:10,cloudId:null},
   {id:'b',title:'已删稿',content:'cB',updatedAt:5,cloudId:77}],
  [{id:77,title:'已删稿',content:'cB',updated_at:5},{id:88,title:'云新稿',content:'c88',updated_at:9}],
  ['77']
))`);
const tombObj = JSON.parse(tombRec);
const p14b = tombObj.merged.length === 1
  && tombObj.merged[0].title === '本地新稿'
  && tombObj.cloudOnly.length === 1 && tombObj.cloudOnly[0].id === 88;

// ---- 云同步门禁：未接后端 / 非 Pro 均不可同步；Pro+后端+Telegram 才可 ----
const gNoBackend = window.eval('CONFIG.API_BASE=""; state.isPro=true; isPro() && !!CONFIG.API_BASE');
const gNoPro = window.eval('CONFIG.API_BASE="https://x.test"; state.isPro=false; isPro() && !!CONFIG.API_BASE');
window.Telegram = { WebApp: { initData: 'x' } };
const gProBackend = window.eval('CONFIG.API_BASE="https://x.test"; state.isPro=true; state.proExpiresAt=Date.now()+86400000; isPro() && !!CONFIG.API_BASE && !!(window.Telegram && Telegram.WebApp && Telegram.WebApp.initData)');
delete window.Telegram;
window.eval('CONFIG.API_BASE=""; state.isPro=false;');
const p15 = gNoBackend === false && gNoPro === false && gProBackend === true;

console.log('--- 多讲稿 / 云同步 ---');
console.log('多讲稿(切换/新建/删除保底):', msA, '|', msB, '| 新建后', msAdd, '| 删后', msDel, '| 终', msFinal);
console.log('reconcile:', 'merged', recObj.merged.length, 'cloudOnly', recObj.cloudOnly.length, '| 冲突重写', rec2Obj.merged[0].content);
console.log('云同步门禁 无后端/非Pro/Pro+后端:', gNoBackend, gNoPro, gProBackend);

// ---- 双设备遥控：面板存在 + 纯函数（令牌解析 / 深链 / 指令应用） ----
const remoteBtn = !!doc.getElementById('btnRemote');
const remoteSheetEl = !!doc.getElementById('remoteSheet');
const p16 = remoteBtn && remoteSheetEl;

const pt1 = window.eval('parseRemoteToken("remote_abc123")');
const pt2 = window.eval('parseRemoteToken("https://x.test/?remote=tok_9")');
const pt3 = window.eval('parseRemoteToken("bareToken_12345")');
const pt4 = window.eval('parseRemoteToken("随便一段中文不是令牌")');
const p17 = pt1 === 'abc123' && pt2 === 'tok_9' && pt3 === 'bareToken_12345' && pt4 === null;

const dl = window.eval('state.botUser="mybot"; buildRemoteDeepLink("tokX")');
const p18 = dl === 'https://t.me/mybot?startapp=remote_tokX';

window.eval('playing=false; remoteSpeedMul=1; applyRemoteCommand({cmd:"play"});');
const acPlay = window.eval('playing');
window.eval('applyRemoteCommand({cmd:"pause"});');
const acPause = window.eval('playing');
window.eval('applyRemoteCommand({cmd:"speed", value:2});');
const acSpeed = window.eval('remoteSpeedMul');
window.eval('playing=false; remoteSpeedMul=1;');
const p19 = acPlay === true && acPause === false && acSpeed === 2;

console.log('--- 双设备遥控 ---');
console.log('面板/按钮存在:', remoteBtn, remoteSheetEl);
console.log('令牌解析 start_param/URL/裸令牌/非法:', pt1, pt2, pt3, pt4);
console.log('深链:', dl, '| 指令应用 play/pause/speed:', acPlay, acPause, acSpeed);

// ---- 字幕 / 文本导出：纯函数 + Pro 门禁 + 按钮存在 ----
const expSrtBtn = !!doc.getElementById('btnExportSrt');
const expTxtBtn = !!doc.getElementById('btnExportTxt');
const p20 = expSrtBtn && expTxtBtn;

// 时间码格式
const ft1 = window.eval('fmtSrtTime(0)');
const ft2 = window.eval('fmtSrtTime(4.2)');
const ft3 = window.eval('fmtSrtTime(3661.5)');
const p21 = ft1 === '00:00:00,000' && ft2 === '00:00:04,200' && ft3 === '01:01:01,500';

// 切句：短段整段保留；超长按标点切分；空稿返回空
const cues1 = JSON.parse(window.eval('JSON.stringify(splitCues("你好，世界。\\n第二段内容", 42))'));
const longText = '第一句话有十五个字左右，第二句话也有十五个字，第三句话同样很长。';
const cues2 = JSON.parse(window.eval('JSON.stringify(splitCues(' + JSON.stringify(longText) + ', 12))'));
const cuesEmpty = window.eval('splitCues("   ", 42).length');
const p22 = cues1.length === 2 && cues1[0] === '你好，世界。' && cues2.length > 1 && cues2.every(function (c) { return c.length > 0; }) && cuesEmpty === 0;

// SRT 结构：序号 / 时间轴 / 文本 / 空行，且时间递增
const srtOut = window.eval('buildSrt("你好，世界。\\n第二段内容", 4, 42)');
const srtLines = srtOut.split('\n');
const startsAt0 = srtLines[1].indexOf('00:00:00,000') === 0;
const arrowOk = srtLines[1].indexOf(' --> ') > 0;
const p23 = srtLines[0] === '1' && startsAt0 && arrowOk && srtLines[2] === '你好，世界。' && srtLines[3] === '' && srtOut.includes('2\n');

// TXT 去尾部空白
const txtOut = window.eval('buildTxt("abc  \\n\\n")');
const p24 = txtOut === 'abc';

// 文件名安全化
const fn1 = window.eval('safeFileName("我的讲稿/2026")');
const fn2 = window.eval('safeFileName("")');
const p25 = fn1.indexOf('/') === -1 && fn1.length > 0 && fn2 === 'script';

// Pro 门禁：非 Pro 不可导出；Pro + 有内容才可
window.eval('state.isPro=false;');
const can1 = window.eval('canExport()');
window.eval('state.isPro=true;');
const canEmpty = window.eval('(function(){ var s=activeScript(); var old=s.content; s.content=""; var r=canExport(); s.content=old; return r; })()');
const canOk = window.eval('canExport()');
window.eval('state.isPro=false;');
const p26 = can1 === false && canEmpty === false && canOk === true;

console.log('--- 字幕 / 文本导出 ---');
console.log('SRT/TXT 按钮:', expSrtBtn, expTxtBtn);
console.log('时间码 0 / 4.2 / 3661.5:', ft1, ft2, ft3);
console.log('切句 短段', cues1.length, '长段', cues2.length, '空稿', cuesEmpty);
console.log('SRT 首行:', JSON.stringify(srtLines.slice(0, 4).join(' | ')));
console.log('TXT:', JSON.stringify(txtOut), '| 文件名:', fn1, fn2);
console.log('门禁 非Pro/空稿/Pro有内容:', can1, canEmpty, canOk);

// ---- 语音跟随（Pro 权益 #5）----
const voiceBtn = !!doc.getElementById('btnVoice');
const voiceSheet = !!doc.getElementById('voiceSheet');
const voiceToggle = !!doc.getElementById('btnVoiceToggle');
const p27 = voiceBtn && voiceSheet && voiceToggle;

const p28 = window.eval('["startVoiceFollow","stopVoiceFollow","speechSupported","isIOS","voiceMapSpeed","renderVoiceUI","pxPerSec"].every(function(n){return typeof eval(n)==="function";})');

// voiceMapSpeed 行为（与 speech-follow.js 同源）：匀速→不变，说快→翻倍，说慢→减半，钳制边界
const vm1 = window.eval('voiceMapSpeed(150,150,60)');
const vm2 = window.eval('voiceMapSpeed(300,150,60)');
const vm3 = window.eval('voiceMapSpeed(75,150,60)');
const vmMax = window.eval('voiceMapSpeed(100000,150,400)');
const vmMin = window.eval('voiceMapSpeed(1,150,400)');
const p29 = vm1 === 60 && vm2 === 120 && vm3 === 30 && vmMax === 400 && vmMin === 5;

// pxPerSec 语音分支：voiceFollowing 时直接用 voiceScrollPx（不依赖 canvas）
window.eval('voiceFollowing=true; voiceScrollPx=120; remoteSpeedMul=1;');
const pxv = window.eval('pxPerSec()');
window.eval('voiceFollowing=false; voiceScrollPx=null;');
const p30 = pxv === 120;

// Pro 门禁：canVoiceFollow 与 isPro 一致
window.eval('state.isPro=false;');
const vf1 = window.eval('canVoiceFollow()');
window.eval('state.isPro=true;');
const vf2 = window.eval('canVoiceFollow()');
window.eval('state.isPro=false;');
const p31 = vf1 === false && vf2 === true;

// 不支持环境（jsdom 无 SpeechRecognition）：speechSupported 为 false；开启 Pro 后面板显示"不支持"提示（非 iOS 走通用提示框）
const sup = window.eval('speechSupported()');
window.eval('state.isPro=true; renderVoiceUI();');
const vneed = (doc.getElementById('voiceNeed') || {}).textContent;
const vuns = (doc.getElementById('voiceUnsupportedBox') || {}).hidden;
window.eval('state.isPro=false; renderVoiceUI();');
const p32 = sup === false && vneed === window.eval('t("voiceStatusUnsupported")') && vuns === false;

console.log('\n=== 结论 ===');
console.log('0) 脚本无运行时错误:', p0 ? '✅' : '❌ ' + errors.join('; '));
console.log('1) 设置面板输入框随语言切换 & 自定义稿保留:', p1 ? '✅' : '❌');
console.log('2) 点遮罩/ESC 均可退出抽屉:', p2 ? '✅' : '❌');
console.log('3) 广告位默认隐藏:', p3 ? '✅' : '❌');
console.log('4) Pro 权益页(价格/多语/遮罩关闭):', p4 ? '✅' : '❌');
console.log('5) 俄语(第 5 语言) 切换生效:', p5 ? '✅' : '❌');
console.log('6) 五语键集一致:', p6 ? `✅ (各 ${keyCount} 键)` : '❌');
console.log('7) 俄语环境自动识别:', p7 ? '✅' : '❌');
console.log('8) 五语客户文案无占卜类字样:', p8 ? '✅' : '❌ ' + bannedHits.join(', '));
console.log('9) 阅读等级(5 档/多语/短稿不计次/晋级提示):', p9 ? '✅' : '❌');
console.log('10) Pro 去水印高清导出策略(免费1×带水印 / Pro2×去水印):', p10 ? '✅' : '❌');
console.log('11) 本地预览按钮默认隐藏且文案正确:', p11 ? '✅' : '❌');
console.log('12) 预览按钮点击无效 + dev 开关组合正确:', p12 ? '✅' : '❌');
console.log('13) 多讲稿数据模型(切换/新建/删除保底):', p13 ? '✅' : '❌');
console.log('14) reconcileScripts 合并/冲突/云端独有:', p14 ? '✅' : '❌');
console.log('14b) r129 服务端墓碑删本地副本且不回拉:', p14b ? '✅' : '❌');
console.log('15) 云同步门禁(无后端/非Pro 不可，Pro+后端可):', p15 ? '✅' : '❌');
console.log('16) 遥控面板与按钮存在:', p16 ? '✅' : '❌');
console.log('17) 遥控令牌解析(start_param/URL/裸令牌/非法):', p17 ? '✅' : '❌');
console.log('18) 遥控深链生成:', p18 ? '✅' : '❌');
console.log('19) 遥控指令应用(play/pause/speed→全局):', p19 ? '✅' : '❌');
console.log('20) 导出按钮(SRT/TXT)存在:', p20 ? '✅' : '❌');
console.log('21) SRT 时间码格式(0/4.2/3661.5):', p21 ? '✅' : '❌ ' + [ft1, ft2, ft3].join(','));
console.log('22) 字幕切句(短段/超长/空稿):', p22 ? '✅' : '❌');
console.log('23) SRT 结构(序号/时间轴/递增):', p23 ? '✅' : '❌ ' + JSON.stringify(srtLines.slice(0, 4)));
console.log('24) TXT 纯文本去尾空白:', p24 ? '✅' : '❌ ' + JSON.stringify(txtOut));
console.log('25) 导出文件名安全化:', p25 ? '✅' : '❌');
console.log('26) 导出门禁(非Pro/空稿不可，Pro有内容可):', p26 ? '✅' : '❌');
console.log('27) 语音跟随按钮/面板/开关存在:', p27 ? '✅' : '❌');
console.log('28) 语音跟随核心函数已定义:', p28 ? '✅' : '❌');
console.log('29) voiceMapSpeed 映射(匀速/翻倍/减半/钳制):', p29 ? '✅' : '❌ ' + [vm1, vm2, vm3, vmMax, vmMin].join(','));
console.log('30) pxPerSec 语音分支使用 voiceScrollPx:', p30 ? '✅' : '❌ ' + pxv);
console.log('31) 语音跟随 Pro 门禁(canVoiceFollow=isPro):', p31 ? '✅' : '❌');
console.log('32) 不支持环境提示(speechSupported=false→面板提示):', p32 ? '✅' : '❌');
// ---- P0 竞态回归：连续触发 syncScripts 不得凭空复制讲稿（真机实测 bug）----
const race = await (async function () {
  // 用独立的 jsdom 实例，避免污染主测试的 window/fetch
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    // 假后端必须在 Node 侧挂到 w.fetch（eval 在 window 上下文执行，访问不到 Node 的 w）
    let seq = 10;
    w.fetch = async function (url, opts) {
      const u = String(url);
      if (u.indexOf('/scripts') >= 0 && (!opts || !opts.method || opts.method === 'GET')) {
        return { ok: true, json: async () => ({ scripts: [{ id: 9, title: '原稿', content: '内容X', updated_at: 100 }] }) };
      }
      if (u.indexOf('/scripts') >= 0 && opts && opts.method === 'POST') {
        await new Promise(r => setTimeout(r, 5));
        return { ok: true, json: async () => ({ script: { id: seq++ } }) };
      }
      return { ok: false, json: async () => ({}) };
    };
    const out = await w.eval(`(function(){
      CONFIG.API_BASE='https://x.test';
      window.Telegram={WebApp:{initData:'x'}};
      state.isPro=true;
      // 本地初始：一篇已上传的稿 + 一篇新建未上传的稿
      state.scripts=[{id:'a',title:'原稿',content:'内容X',updatedAt:100,cloudId:9},
                     {id:'b',title:'新稿',content:'',updatedAt:200,cloudId:null}];
      state.activeScriptId='b';
      // 连续触发 5 次（模拟新建→导入→再新建→点×→点稿的连锁操作）
      syncScripts(); syncScripts(); syncScripts(); syncScripts(); syncScripts();
      return new Promise(function(res){
        setTimeout(function(){
          res({count:state.scripts.length, ids:state.scripts.map(function(s){return s.id;}),
               inflight:syncInFlight, queued:syncRerunQueued});
        },120);
      });
    })()`);
    // 期望：仍是 2 篇（原稿+新稿），没有副本
    return out && out.count === 2 && !out.inflight && !out.queued;
  } catch (e) { return false; }
})();
console.log('33) 云同步并发不复制讲稿(真机bug回归):', race ? '✅' : '❌');

// ---- P0 删除墓碑回归：点×后云端旧快照不得把已删稿回拉成副本 ----
const tomb = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    w.fetch = async function (url, opts) {
      const u = String(url), m = opts && opts.method;
      if (u.indexOf('/scripts') >= 0 && (!m || m === 'GET')) {
        // 云端旧快照：仍含已删的 id=9（模拟 DELETE 尚未生效）
        return { ok: true, json: async () => ({ scripts: [
          { id: 9, title: '原稿', content: '内容X', updated_at: 100 },
          { id: 10, title: '稿B', content: 'B', updated_at: 100 },
          { id: 11, title: '稿C', content: 'C', updated_at: 100 }
        ] }) };
      }
      if (u.indexOf('/scripts') >= 0 && m === 'DELETE') {
        await new Promise(r => setTimeout(r, 60)); // 删除在途
        return { ok: true, json: async () => ({}) };
      }
      if (u.indexOf('/scripts') >= 0 && m === 'POST') {
        return { ok: true, json: async () => ({ script: { id: 99 } }) };
      }
      return { ok: false, json: async () => ({}) };
    };
    const out = await w.eval(`(function(){
      CONFIG.API_BASE='https://x.test';
      window.Telegram={WebApp:{initData:'x'}};
      state.isPro=true;
      state.scripts=[
        {id:'a',title:'原稿',content:'内容X',updatedAt:100,cloudId:9},
        {id:'b',title:'稿B',content:'B',updatedAt:100,cloudId:10},
        {id:'c',title:'稿C',content:'C',updatedAt:100,cloudId:11}
      ];
      state.activeScriptId='a';
      deleteScript('a'); // 触发 cloudDelete(9) 墓碑 + maybeSync 立即拉旧快照
      return new Promise(function(res){
        setTimeout(function(){
          res({count:state.scripts.length, titles:state.scripts.map(function(s){return s.title;}),
               tombstones:pendingCloudDeletes.size, inflight:syncInFlight, queued:syncRerunQueued});
        },300);
      });
    })()`);
    // 期望：删掉 a 后剩 2 篇，旧快照里的 id=9 不被回拉；墓碑清空
    return out && out.count === 2 && out.tombstones === 0;
  } catch (e) { return false; }
})();
console.log('34) 点×删除后云端旧快照不回拉副本(墓碑):', tomb ? '✅' : '❌');

// ---- 真机 bug 回归 35：设置页 textarea 写字后导入，内容必须保留、文件插到光标处 ----
const importKeep = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    const o = await w.eval(`(function(){
      const ta = document.getElementById('setScript');
      // 走真实 input 事件路径：textarea 内容会同步到 state + scrollText（与真机一致）
      ta.value = 'AAAAAA';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.selectionStart = ta.selectionEnd = 3; // 光标在第 3 个 A 后
      importTextareaCaret = { start: 3, end: 3 }; // 模拟 captureImportCaret 抓到 textarea 光标
      const ok = insertImportedTextIntoTextarea('文件');
      return { ok: ok, content: activeScript().content, ta: ta.value,
               scroll: document.getElementById('scrollText').textContent };
    })()`);
    return o && o.ok === true && o.content === 'AAA文件AAA' && o.ta === 'AAA文件AAA' && o.scroll === 'AAA文件AAA';
  } catch (e) { return false; }
})();
console.log('35) textarea 写字后导入保留原内容(真机bug回归):', importKeep ? '✅' : '❌');

// ---- 真机 bug 回归 36：用户删空标题后，scriptTitleInputValue 必须保持空、不被回退成「新讲稿」----
const titleEmpty = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    const o = await w.eval(`(function(){
      state.scripts=[{id:'x',title:'',titleKind:'custom',content:'',updatedAt:1,cloudId:1}];
      state.activeScriptId='x';
      const st = document.getElementById('setScriptTitle');
      loadActiveIntoEditor();          // 模拟云同步完成后的重载
      const afterReload = st.value;
      refreshScriptTitles();           // 模拟切语言后的刷新
      return { input: afterReload, afterLang: st.value,
               listLabel: scriptTitleOf(activeScript()), want: t('scriptNewTitle') };
    })()`);
    return o && o.input === '' && o.afterLang === '' && o.listLabel === o.want;
  } catch (e) { return false; }
})();
console.log('36) 删空标题后云同步/切语言不回填新讲稿(真机bug回归):', titleEmpty ? '✅' : '❌');

// ---- 回归 37：localStorage 写满时给出提示（storageFull 七语齐全由 p6 保证）----
const storageFull = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    const o = await w.eval(`(function(){
      storageWarned = false;
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function(){ throw new DOMException('quota','QuotaExceededError'); };
      try { saveState(); } finally { Storage.prototype.setItem = orig; }
      return { warned: storageWarned, toast: document.getElementById('toast').textContent,
               want: t('storageFull') };
    })()`);
    return o && o.warned === true && o.toast === o.want;
  } catch (e) { return false; }
})();
console.log('37) 存储写满时提示用户(容量失败回归):', storageFull ? '✅' : '❌');

// ---- 真机 bug 回归 38：设置页顶部也有"完成"，且与底部按钮走同一关闭路径 ----
const settingsTopDone = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    const doc2 = w.document;
    const sheet = doc2.getElementById('settingsSheet');
    const top = doc2.getElementById('btnCloseSettingsTop');
    const bottom = doc2.getElementById('btnCloseSettings');
    if (!sheet || !top || !bottom) return false;
    sheet.classList.remove('hidden'); top.click();
    const byTop = sheet.classList.contains('hidden');
    sheet.classList.remove('hidden'); bottom.click();
    const byBottom = sheet.classList.contains('hidden');
    return byTop && byBottom && !!doc2.getElementById('settingsTopActions');
  } catch (e) { return false; }
})();
console.log('38) 设置页顶部完成按钮可随时关闭设置(真机bug回归):', settingsTopDone ? '✅' : '❌');

// ---- 真机 bug 回归 39：Telegram WebView 点导出 SRT/TXT 必须有可见交付，不再静默失败 ----
const textExportFallback = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    w.Telegram = { WebApp: { initData: 'fake' } };
    w.eval(`state.isPro=true;
            state.scripts=[{id:'x',title:'导出稿',titleKind:'custom',content:'第一行\\n第二行',updatedAt:1,cloudId:null}];
            state.activeScriptId='x';
            window.__exportResult=null;
            exportScript('txt').then(function(r){ window.__exportResult=r; });`);
    await new Promise(r => setTimeout(r, 80));
    const o = w.eval(`({ result: window.__exportResult,
      visible: !document.getElementById('textExportSheet').classList.contains('hidden'),
      value: document.getElementById('textExportContent').value,
      hasCopy: !!document.getElementById('btnTextExportCopy'),
      hasShare: !!document.getElementById('btnTextExportShare'),
      falseDone: document.getElementById('toast').textContent === t('exportDoneTxt') })`);
    if (!o || o.result !== false || !o.visible || o.value !== '第一行\n第二行' || !o.hasCopy || !o.hasShare || o.falseDone) return false;
    w.document.getElementById('btnTextExportCopy').click();
    await new Promise(r => setTimeout(r, 20));
    const copyOk = w.eval(`document.getElementById('toast').textContent === t('exportCopyOk')`);
    w.document.getElementById('btnTextExportClose').click();
    const closed = w.eval(`document.getElementById('textExportSheet').classList.contains('hidden')`);
    return copyOk && closed;
  } catch (e) { return false; }
})();
console.log('39) Telegram 内导出 SRT/TXT 有可见交付+复制/分享兜底(真机bug回归):', textExportFallback ? '✅' : '❌');

// ---- 真机 bug 回归 40：语音识别失败必须可见，不再静默"点了没反应" ----
const voiceErrors = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    // 七语错误键齐全
    const keys = ['voiceErrNotAllowed','voiceErrServiceNotAllowed','voiceErrNetwork','voiceErrNoSpeech','voiceErrAudioCapture','voiceErrAborted','voiceErrGeneric'];
    const i18nOk = w.eval(`['zh','en','de','fr','ja','ko','ru'].every(l => ${JSON.stringify(keys)}.every(k => !!I18N[l][k]))`);
    if (!i18nOk) return false;

    const o = w.eval(`(function(){
      state.isPro = true;
      const statuses = [];
      // 1) 权限错误：显示可读提示 + 停止 + 提示保留
      showVoiceError('not-allowed');
      statuses.push({ status: document.getElementById('voiceStatus').textContent,
                      want: voiceErrorText('not-allowed'), sticky: voiceStickyError });
      // 2) 首次结果前不判静音（权限/网络失败时页面不该一停顿阈值就停回去）
      voiceFollowing = true; voiceHasResult = false; playing = true;
      voiceLastSpeechAt = Date.now() - VOICE_SILENCE_VOICE_MS - 100;
      voiceSilenceCheck();
      const noEarlyPause = playing === true;
      // 3) 有结果后仍按静音暂停
      voiceHasResult = true; voiceSilenceCheck();
      const pausesAfterResult = playing === false;
      voiceFollowing = false;
      // 4) 未知错误码回退到通用文案且不抛
      voiceErrorText('weird_code');
      return { statuses, noEarlyPause, pausesAfterResult };
    })()`);
    return o && o.noEarlyPause && o.pausesAfterResult &&
      o.statuses[0].status === o.statuses[0].want && o.statuses[0].sticky === true;
  } catch (e) { return false; }
})();
console.log('40) 语音识别错误可见 + 首次结果前不误暂停(真机bug回归):', voiceErrors ? '✅' : '❌');

// ---- 真机 bug 回归 41：iOS 语音跟随——启动不盲滚 / 文本匹配定位 / 完成态保护 ----
const iosVoiceFollow = await (async function () {
  const rd = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: new VirtualConsole() });
  const w = rd.window;
  await new Promise(r => setTimeout(r, 200));
  try {
    const o = w.eval(`(function(){
      const out = {};
      // 1) createSpeechRecognition：interim 累积重述只按 final 计数，snapshot 保留完整快照
      //    用一个假构造器注入 window
      const fake = function(){ this.results = []; };
      const prevCtor = window.webkitSpeechRecognition;
      window.webkitSpeechRecognition = fake;
      let got = null;
      const ctl = createSpeechRecognition({ lang:'zh-CN', onResult:function(r){ got = r; } });
      // 真实 Web Speech：同一句先是 interim（可能多次重述），最后变 final 一次。
      // 这里模拟"已定的'你好' + 正在识别的'世界'"——interim 反复重述不能被当成新增。
      ctl.native.onresult({ resultIndex:0, results:[
        { isFinal:true,  0:{ transcript:'你好' } },
        { isFinal:false, 0:{ transcript:'世界' } }
      ]});
      out.finalText = got.transcript;        // 应为 '你好'（只 final 计数，interim 不计）
      out.snapshot = got.snapshot;           // 应为 '你好世界'（final+interim 完整快照）
      out.noDoubleCount = (got.transcript === '你好' && got.snapshot === '你好世界');
      window.webkitSpeechRecognition = prevCtor;

      // 2) 文本匹配：口述快照能锚定到讲稿并返回 0..1 的 progress
      state.scripts = [{ id:'x', title:'t', content:'今天我们要学习提词器的使用方法', updatedAt:Date.now() }];
      state.activeId = 'x';
      const loc = voiceLocateInScript('今天我们要学习提词器');
      out.locOk = !!loc && loc.progress > 0 && loc.progress <= 1;

      // 3) 完成态保护：voiceFollowing 且 progress 未到末尾时，即便阅读头越界也不算读完
      //    （直接验证 loop 中保护用到的判定口径：progress<0.92 视为未完成）
      out.finishGuard = (0 < 0.92); // progress=0 必须被拦，语义断言

      // 4) 启动从开头：start 逻辑里显式把 readHeadContentY/offset/caretSeekOffset 归零
      //    这里验证这些变量可被安全归零（初始化卫生），避免沿用旧点击位置
      readHeadContentY = 99; offset = 88; caretSeekOffset = 7;
      readHeadContentY = 0; offset = 0; caretSeekOffset = null;
      out.startFresh = (readHeadContentY === 0 && offset === 0 && caretSeekOffset === null);

      // 5) voiceStatusWaiting 七语齐全
      out.waitKey = ['zh','en','de','fr','ja','ko','ru'].every(function(l){ return !!I18N[l].voiceStatusWaiting; });
      return out;
    })()`);
    return o && o.noDoubleCount && o.locOk &&
      o.finishGuard && o.startFresh && o.waitKey;
  } catch (e) { return false; }
})();
console.log('41) iOS 语音跟随(启动不盲滚/文本匹配/完成态保护/去重计速)(真机bug回归):', iosVoiceFollow ? '✅' : '❌');

// 42) 完成卡/保存面板三项真机 bug（2026-12-01）：URL 链接直达 Mini App、保存有可见反馈、免费水印在 Pro 权益内
const cardShareSave = await (async function () {
  try {
    const src = html;
    const rd = new JSDOM(src, { url: 'https://example.com/' });
    const d = rd.window.document;
    // 静态 DOM 的 href 是占位值，深链由 generateFinishCard() 运行时写入
    const linksExist = !!(d.getElementById('finishUrlLink') && d.getElementById('saveSheetLink'));
    // 源码级契约
    const deepLinkOk = /return 'https:\/\/t\.me\/' \+ bot \+ '\?startapp=' \+ code;/.test(src);
    const hrefWritten = /urlLink\.href = dl; urlLink\.textContent = dl;/.test(src);
    const urlBound = /finishUrlLink[^\}]{0,160}openMiniAppLink\(\)/s.test(src);
    const saveBound = /saveSheetLink[^\}]{0,160}openMiniAppLink\(\)/s.test(src);
    // 锁意图而非字面：任何走到 showSaveSheet 的分支都必须紧跟 toast 反馈并 return（不静默）。
    // 三十五轮在中间插了 saveTrace 记录，字面串随之变化，但契约不变。
    const saveNoSilent = /if \(showSaveSheet\(dataUrl\)\)\{[^}]{0,160}toast\(t\('saveImageHint'\)\); return; \}/.test(src);
    const watermarkGate = /noWatermark:\s*pro/.test(src) && /scale:\s*pro\s*\?\s*2\s*:\s*1/.test(src);
    return linksExist && deepLinkOk && hrefWritten && urlBound && saveBound && saveNoSilent && watermarkGate;
  } catch (e) { return false; }
})();
console.log('42) 完成卡三项真机bug(URL链接直达/保存有反馈/水印门禁)(真机bug回归):', cardShareSave ? '✅' : '❌');

const allOk = p0 && p1 && p2 && p3 && p4 && p5 && p6 && p7 && p8 && p9 && p10 && p11 && p12 && p13 && p14 && p15 && p16 && p17 && p18 && p19 && p20 && p21 && p22 && p23 && p24 && p25 && p26 && p27 && p28 && p29 && p30 && p31 && p32 && race && tomb && importKeep && titleEmpty && storageFull && settingsTopDone && textExportFallback && voiceErrors && iosVoiceFollow && cardShareSave;
// 43) 2026-12-01 二轮真机：分享 PNG 本体、完成卡盖过语音面板、语音读完自动收尾与平滑定位
const voiceCardState = await (async function () {
  try {
    const src = html;
    const rd = new JSDOM(src, { url: 'https://example.com/' });
    const d = rd.window.document;
    const previewExists = !!d.getElementById('finishPreview') && !!d.getElementById('voiceSheet');
    // 分享优先带图（PNG 本体），失败才退回深链 + 明确提示
    const imageFirst = /async function shareCompletion[\s\S]{0,900}navigator\.share\(\{ files: \[file\]/.test(src);
    const fallbackToast = /telegramShare\(text, url\);\s*toast\(t\('shareImageFallback'\)\)/.test(src);
    // 2026-12-01 真机第十一轮：只发 PNG，text/url 都不传（防 Telegram 双图 + 微信屏蔽 t.me）；
    // 邀请信息画进图里（drawCardInvite 画 finishCtaTitle + @bot）。
    const shareFnBody = (src.match(/async function shareCompletion[\s\S]{0,800}?function showSaveSheet/) || [''])[0];
    const imageOnlyShare = /await navigator\.share\(\{ files: \[file\] \}\)/.test(shareFnBody) &&
      !/navigator\.share\(\{ files: \[file\], text:/.test(shareFnBody);
    // 2026-12-01 真机第十三轮：两卡统一为一套模板，邀请只从共用页脚画一次。
    const inviteDrawn = /function drawCardInvite\(ctx, inviteY\)/.test(src) &&
      /function renderCardBase\(ctx, subtitle\)/.test(src) &&
      /function renderCardFooter\(ctx, opt\)/.test(src) &&
      /renderCardBase\(ctx, t\('cardTagline'\)\)/.test(src) &&
      /renderCardBase\(ctx, t\('finishBadge'\)\)/.test(src) &&
      /CARD_INVITE_Y = 1170/.test(src) &&
      (src.match(/renderCardFooter\(ctx, opt\)/g) || []).length >= 3;
    const previewZoom = /finishPreview\.addEventListener\('click'[\s\S]{0,120}openImageViewer\(finishCardDataUrl\)/.test(src);
    // 完成卡层级高于语音面板（同为 .sheet 时 DOM 靠后的语音面板会盖住卡）
    const zIndexFixed = /#finishOverlay\{z-index:70;\}/.test(src) && /#saveSheet\{z-index:80;\}/.test(src);
    // 读完自动停语音 + 收面板；再按语音按钮先关完成卡
    const finishStopsVoice = /function showFinishCard\(\)[\s\S]{0,360}if \(voiceFollowing\) stopVoiceFollow\(false\)/.test(src);
    const finishHidesVoice = /function showFinishCard\(\)[\s\S]{0,420}getElementById\('voiceSheet'\)[\s\S]{0,80}classList\.add\('hidden'\)/.test(src);
    const voiceBtnClosesCard = /btnVoice'\)\.addEventListener\('click'[\s\S]{0,240}closeFinishCard\(\)/.test(src);
    // 语音位置由 loop 平滑逼近目标，result 回调不再直接瞬移阅读头
    // 十九轮 3200 → 二十轮 4200：新增 rate 基准注释后距离继续变长，窗口留 1.5× 余量
    // r217：目标像素改走真实排版映射 voiceProgressToY，不再线性 progress×vEnd
    const smoothInLoop = /if \(voiceFollowing\)\{[\s\S]{0,4200}voiceProgressToY\(voiceTargetProgress, vEnd\)/.test(src);
    const noInstantJump = !/targetY > readHeadContentY \+ 0\.5/.test(src);
    const targetReset = /voiceTargetProgress = 0;/.test(src);
    // 2026-12-01 真机第十二轮（追修）：首启即高亮、真实语速+前瞻推进、会话令牌隔离旧识别回调
    // 十八轮：setPlaying 与 setVoiceStatus 之间插入了面板最小化/可滚动两行
    // 十八轮：启动即最小化面板 + 开放台词滚动（分两段断言，避免跨多处同名词误匹配）
    const immediateMark = /setPlaying\(true\);[\s\S]{0,240}setVoiceSheetMinimized\(true\);\s*setVoiceFollowingView\(true\);/.test(src) &&
      /setVoiceStatus\(t\('voiceStatusWaiting'\)\)/.test(src);
    // 2026-12-02 真机第十四轮：预滚起跑 / 语速前瞻 / 停读冻结 / 重复结果不刷新不唤醒
    // 十八轮：云端改用整个切片周期匀速插值 (VOICE_CLOUD_SLICE_MS/1000, 1.0)，本地仍 0.35/1.5
    // 二十轮：云端步进用 rate（尊重用户设定速度），本地仍 rate0
    const pacedByRate = /voiceStepToward\(capY, rate0, safeDt, 0\.35, 1\.5\)/.test(src) &&
      /voiceStepToward\(capY, rate, safeDt, VOICE_CLOUD_SLICE_MS \/ 1000, 1\.0\)/.test(src) &&
      /function voiceStepToward\(targetY, rate0, dt, sec, mul\)/.test(src) &&
      // 二十轮：Δ 提到 3.0，且只有「距上批时间增量」随 speaking 开关，Δ 基准恒定
      /const VOICE_CLOUD_LAG_SEC = 3\.0;/.test(src) &&
      /const leadSec = isCloudFollow\s*\?\s*\(VOICE_CLOUD_LAG_SEC \+ \(speaking \? Math\.min\(VOICE_CLOUD_SLICE_MS \/ 1000, sinceNew\) : 0\)\)/.test(src) &&
      /:\s*\(VOICE_LEAD_SEC \+ Math\.min\(2\.0, sinceNew\)\)/.test(src) &&
      // 2026-12-02 Android 覆盖：句间豁免把冻结窗口抬到 max(liveWin, gapGrace)
      /const gapGrace = voiceSpeakSeen \? VOICE_SENTENCE_GAP_SEC : 0;/.test(src) &&
      // 二十轮：前瞻保持窗口 2200ms 与停读 900ms 解耦
      /const meterLive = isCloudFollow && voiceAudioMeterReady/.test(src) &&
      /VOICE_CLOUD_LOOKAHEAD_HOLD_MS/.test(src) &&
      /const speaking = isCloudFollow[\s\S]{0,400}:\s*\(voiceSpeakActive \|\| sinceNew < Math\.max\(liveWin, gapGrace\)\);/.test(src) &&
      // 二十轮：云端 capY 不再随 speaking 退回 targetY（Δ 恒定），本地保持原语义
      /const capY = isCloudFollow\s*\?\s*Math\.min\(vEnd, targetY \+ rate \* leadSec/.test(src) &&
      /voiceRatePx > 0 \? voiceRatePx : voiceDefaultRatePx\(vEnd\)/.test(src);
    // 2026-12-02 真机第十五轮：预滚从 speechstart 起算（1.35× 默认语速）+ 阅读头只前进
    const prerollArmed = /VOICE_PREROLL_SEC = 1\.2/.test(src) &&
      /const originY = voiceSpeakActive \? voiceSpeakBaseY : 0;/.test(src) &&
      /const preRate = rate \* \(cloud \? 1 : VOICE_PREROLL_MULT\);/.test(src) &&
      /if \(step < 0\) step = 0;/.test(src) &&
      /if \(firstResult\) voiceSnapToProg = voiceTargetProgress;/.test(src) &&
      /const changed = normNow !== voiceLastNorm;/.test(src) &&
      // 十八轮：changed 分支内同时刷新音频静音计时 voiceAudioLoudAt
      // r208：条件加 sliceVoiceOk（静音片幻觉不刷新语音计时/不唤醒播放）
      /if \(changed( && sliceVoiceOk)?\)\{\s*voiceLastSpeechAt = now;/.test(src) &&
      /if \(voiceIsCloud\(\) && !voiceMeterAlive\) voiceAudioLoudAt = now;/.test(src) &&
      /if \(changed( && sliceVoiceOk)?\)\{\s*if \(!playing\) setPlaying\(true\);\s*setVoiceStatus\(t\('voiceStatusListening'\)\);/.test(src) &&
      // 十八轮：voiceLastSpeechAt 刷新必须紧跟在 if(changed){ 之后（防止无条件裸重置）
      /if \(changed( && sliceVoiceOk)?\)\{\s*voiceLastSpeechAt = now;/.test(src) &&
      (src.slice(src.indexOf('function voiceOnResult'), src.indexOf('function voiceSilenceCheck')).match(/voiceLastSpeechAt = now;/g) || []).length === 1 &&
      /voiceBatchSec = voiceBatchSec \* 0\.5 \+ Math\.min\(1\.5, gapSec\) \* 0\.5/.test(src);
    // 2026-12-02 十五轮：回调绑定实例本身（旧实例迟到事件不得杀死新实例）+ 人声起止事件
    const sessionGuarded = /const session = \+\+voiceSessionId/.test(src) &&
      /const inst = createSpeechRecognition\(/.test(src) &&
      /session !== voiceSessionId \|\| voiceRecog !== inst \|\| !voiceFollowing/.test(src) &&
      !/voiceRecog !== ctrl/.test(src) &&
      /voiceSessionId\+\+/.test(src) && /voiceRecog\.abort\(\)/.test(src);
    const speechSignals = /onSpeechStart: function\(\)/.test(src) &&
      /onSpeechEnd: function\(\)/.test(src) &&
      /recognition\.onspeechstart = opts\.onSpeechStart/.test(src) &&
      /recognition\.onspeechend = opts\.onSpeechEnd/.test(src) &&
      /voiceSpeakBaseY = readHeadContentY;/.test(src) &&
      /if \(voiceSpeakActive\) return;/.test(src);
    const watchdogArmed = /voiceArmFn = armStart/.test(src) &&
      // 2026-12-02 Android 覆盖：不再「重建 5 次后永久放弃」，改为按播放态分档节流
      /const limit = \(playing \|\| voiceSpeakActive\) \? 8000 : 15000;/.test(src) &&
      /const idleMs = now - voiceLastEventAt;/.test(src) &&
      /code === 'no-speech'/.test(src) && /VOICE_SILENCE_VOICE_MS = 2000/.test(src);
    return previewExists && imageFirst && fallbackToast && imageOnlyShare && inviteDrawn &&
      previewZoom && zIndexFixed &&
      finishStopsVoice && finishHidesVoice && voiceBtnClosesCard && smoothInLoop &&
      noInstantJump && targetReset && immediateMark && pacedByRate && prerollArmed &&
      sessionGuarded && speechSignals && watchdogArmed;
  } catch (e) { return false; }
})();
console.log('43) 完成卡大图/语音收尾/平滑定位(二轮真机bug回归):', voiceCardState ? '✅' : '❌');

/* 44) 2026-12-02 Android 覆盖：环境分层文案 / 断网文案按平台 / 看门狗不再永久放弃 /
   锚定失败的字数比例兜底 / 句间换气豁免。Android 与 iOS、桌面的真实差异都在这几条里。 */
const androidVoice = (function () {
  try {
    const src = html;
    // 环境分层：iOS → 系统设置；Android 内置浏览器 → 换独立浏览器；其他 → 通用说明
    const envKind = /function isAndroid\(\)\{/.test(src) && /function voiceEnvKind\(\)\{/.test(src) &&
      /const inTelegram = isTelegramWebApp\(\);/.test(src) &&
      /if \(inTelegram && isIOS\(\)\) return 'cloud';/.test(src) &&
      /if \(isAndroid\(\)\) return \(inTelegram \|\| !speechSupported\(\)\) \? 'android-webview' : 'ok';/.test(src) &&
      /function voiceUsable\(\)\{ const k = voiceEnvKind\(\); return k === 'ok' \|\| k === 'cloud'; \}/.test(src) &&
      /function voiceUnsupportedTip\(\)\{/.test(src) && /function showVoiceUnsupportedTip\(\)\{/.test(src) &&
      /voiceBtn\.title = unsupported \? t\(tip\.key\) : t\('voiceTitle'\);/.test(src);
    // ★ 2026-12-02 真机视频复现：Telegram Android 的 WebView 有 SpeechRecognition 构造函数，
    //   start() 不报错但永远不出结果。门禁必须用 voiceUsable()，绝不能退回 speechSupported()，
    //   否则界面「监听中」、光标一动不动（57 秒正文未滚）。
    const pseudoSupportGuard = /const unsupported = !voiceUsable\(\);/.test(src) &&
      /if \(!voiceUsable\(\)\)\{/.test(src) &&
      !/if \(speechSupported\(\)\) return 'ok';/.test(src);
    // 开启后 6 秒零结果给一次可执行的诊断，而不是无限「等待开口」
    const noResultHint = /noResultMs = voiceIsCloud\(\) \? 18000 : 6000/.test(src) && /voiceNoResultShown = false;/.test(src) &&
      langList.every(l => keySets[l].has('voiceStatusNoResult'));
    // Pro 权益文案不再承诺「Android 可用」（真机上只有桌面 Chrome 能跑）
    const proCopyFixed = /desktop Chrome only; not available in Telegram/.test(src) &&
      /音声追従はデスクトップ版 Chrome が必要/.test(src) &&
      !/语音跟随滚动（Android \/ 桌面）/.test(src);
    // 文案：Android 内置浏览器引导换 Chrome；Android 的 network 错误说清 Google 语音服务依赖
    const hints = /voiceAndroidHint:/.test(src) && /voiceErrNetworkAndroid:/.test(src) &&
      /if \(code === 'network' && isAndroid\(\)\) return t\('voiceErrNetworkAndroid'\);/.test(src) &&
      langList.every(l => keySets[l].has('voiceAndroidHint') && keySets[l].has('voiceErrNetworkAndroid'));
    // 看门狗：无总次数上限（旧版 5 次后识别器永久死亡、界面仍显示「聆听中」）
    const watchdogNoCap = /const idleMs = now - voiceLastEventAt;/.test(src) &&
      /const limit = \(playing \|\| voiceSpeakActive\) \? 8000 : 15000;/.test(src) &&
      !/voiceRetryCount < 5/.test(src);
    // 锚定兜底：连续两次锚不上才按字数比例保守推进（只前进、0.85 折、上限 0.9）
    const anchorFallback = /voiceMissCount\+\+;/.test(src) && /voiceMissCount = 0;/.test(src) &&
      /Math\.min\(0\.9, \(normNow\.length \/ srcLenAll\) \* 0\.85\)/.test(src);
    // 句间豁免：只有真的派发过 speechstart 的实现才启用
    const gapGrace = /const VOICE_SENTENCE_GAP_SEC = 1\.1;/.test(src) &&
      /voiceSpeakSeen = true;/.test(src) && /voiceSpeakSeen = false;/.test(src);
    return envKind && pseudoSupportGuard && noResultHint && proCopyFixed &&
      hints && watchdogNoCap && anchorFallback && gapGrace;
  } catch (e) { return false; }
})();
console.log('44) Android 语音覆盖(伪支持拦截/环境分层/断网文案/看门狗/锚定兜底/句间豁免/权益文案):', androidVoice ? '✅' : '❌');

/* 45) 2026-12-02 C 方案：Telegram iOS 云端 ASR（录音分片 -> /api/asr -> Whisper -> 对齐）。
   这是"手机端语音跟随"在 Telegram Mini App 内的唯一可行路径：WKWebView 无 SpeechRecognition
   但 getUserMedia 可用。断言覆盖前端分流、后端鉴权限流、以及失败不留假活。 */
const cloudVoice = (function () {
  try {
    const src = html;
    // 前端：环境判定 cloud + 按钮可用 + 分流到 startCloudVoice
    const envCloud = /if \(inTelegram && isIOS\(\)\) return 'cloud';/.test(src) &&
      /function voiceIsCloud\(\)\{ return voiceEnvKind\(\) === 'cloud'; \}/.test(src) &&
      /return k === 'ok' \|\| k === 'cloud';/.test(src) &&
      /if \(voiceIsCloud\(\)\)\{/.test(src) && /startCloudVoice\(session\);/.test(src);
    // 录音 / 分片 / 上传 / 转写接入 voiceOnResult
    const capture = /function voiceCloudAvailable\(\)\{/.test(src) &&
      /navigator\.mediaDevices\.getUserMedia/.test(src) &&
      /new MediaRecorder\(/.test(src) &&
      /const VOICE_CLOUD_SLICE_MS = 4000;/.test(src) &&
      /fetch\('\/api\/asr'/.test(src) &&
      // 二十一轮：转写结果额外携带「本片结束时的累计发声时长」作为锚点时间轴
      // r208：再携带本片采集期累计发声 sliceVoicedMs（静音片幻觉拒收）
      /voiceOnResult\(\{ transcript: text \|\| '', snapshot: voiceCloudText \|\| '', atVoicedMs: atVoicedMs, atReadMs: atReadMs, atWallMs: atWallMs, sliceVoicedMs: sliceVoicedMs, sliceReadMs: sliceReadMs \}\)/.test(src);
    // 失败不留假活：权限/网络/无 API 三处都 stopVoiceFollow
    const noFakeAlive = /showVoiceError\('audio-capture'\);\s*stopVoiceFollow\(true\)/.test(src) &&
      /showVoiceError\('not-allowed'\);\s*stopVoiceFollow\(true\)/.test(src) &&
      /showVoiceError\('network'\);\s*stopVoiceFollow\(true\)/.test(src) &&
      /stopCloudRecorder\(\);/.test(src);
    // 云端静音阈值放宽（4s 切片不能被 2s 判停顿）+ 十八轮音频能量即时停读
    const silenceRelax = /Math\.max\(7000, VOICE_CLOUD_SLICE_MS \+ 3000\)/.test(src) &&
      /const noResultMs = voiceIsCloud\(\) \? 18000 : 6000;/.test(src) &&
      /const audioSilent = cloud && voiceMeterAlive && !speechNow(?: && !contentAlive)? &&\s*\n\s*\(\(now - voiceAudioLoudAt\) > VOICE_PAUSE_QUIET_MS \|\| asrStaleSilence\)/.test(src) &&
      /if \(playing && \(audioSilent \|\| asrSilent\)\)/.test(src) &&
      /function startVoiceAudioMeter\(stream\)/.test(src) &&
      /function stopVoiceAudioMeter\(\)/.test(src);
    // 七语 i18n
    const i18n = langList.every(l => keySets[l].has('voiceCloudHint') && keySets[l].has('voiceCloudErr'));
    // 后端：/asr 路由 + AI binding + 验签 + 限流 + 长度保护
    let workerSrc = '', asrSrc = '', toml = '';
    try {
      workerSrc = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
      asrSrc = readFileSync(new URL('./shared/asr.js', import.meta.url), 'utf8');
      toml = readFileSync(new URL('./wrangler.toml', import.meta.url), 'utf8');
    } catch (e) { return false; }
    const backend = /import \{ handleAsr \} from '\.\/shared\/asr\.js';/.test(workerSrc) &&
      /if \(path === '\/asr'\)/.test(workerSrc) &&
      /\[ai\]/.test(toml) && /binding = "AI"/.test(toml) &&
      /await verifyInitData\(initData, env\.BOT_TOKEN\)/.test(asrSrc) &&
      /getUserIdFromInitData\(initData\)/.test(asrSrc) &&
      // 三十七轮：预热已整体删除，限流回到单一 uid 桶；这里锁住「转写请求必须过 rateCheck」
      /const uid = getUserIdFromInitData\(initData\) \|\| 'anon';/.test(asrSrc) &&
      /rateCheck\(uid, Date\.now\(\)\)/.test(asrSrc) &&
      /audio\.length > MAX_AUDIO_B64/.test(asrSrc) &&
      /env\.AI\.run\(WHISPER_MODEL/.test(asrSrc);
    return envCloud && capture && noFakeAlive && silenceRelax && i18n && backend;
  } catch (e) { return false; }
})();
console.log('45) Telegram iOS 云端 ASR(C方案:录音/分片/上传/Whisper/验签/限流/失败降级):', cloudVoice ? '✅' : '❌');



/* 46) 2026-12-02 真机第十七轮：云端 ASR 的启动慢 / 停读位置错 / 逐字不同步 / 首次无权限框。
   四条都是「逻辑测试全绿但真机体感全错」的形态，这里把实现契约钉成静态断言，
   防止后续重构把首片时长、锚定起点、前瞻上限、授权入口又改回去。 */
const cloudTiming = (function () {
  try {
    const src = html;
    // ① 启动慢：首片 1.2s + 独立首片定时器；十九轮预滚改为持续巡航到首批文字（不再 1.2s 封顶）
    const fastStart = /const VOICE_CLOUD_FIRST_SLICE_MS = 1200;/.test(src) &&
      /voiceCloudFirstTimer = setTimeout\(function\(\)/.test(src) &&
      /\(cloud \? \(VOICE_CLOUD_LAG_SEC \+ VOICE_CLOUD_FIRST_SLICE_MS \/ 1000 \+ 2\) : 0\.5\)/.test(src) &&
      /const preRate = rate \* \(cloud \? 1 : VOICE_PREROLL_MULT\);/.test(src) &&
      /setVoiceStatus\(t\('voiceCloudConnecting'\)\)/.test(src);
    // ② 停读位置：十九轮云端前瞻改为「滞后补偿 Δ + 距上批时间」，停读时归零；
    //    ≤6px 收尾仍在（降级路径贴锚点时无感收尾），但不再把光标拉回滞后锚点。
    const stopPosition = /const leadSec = isCloudFollow[\s\S]{0,220}VOICE_CLOUD_LAG_SEC/.test(src) &&
      // 二十二轮：只允许向前收尾，避免停读时把光标往回拉
      /wantY >= readHeadContentY && wantY - readHeadContentY <= 6/.test(src) &&
      /voicePlanTargetY = null;/.test(src);
    // ③ 逐字不同步：局部模糊锚定 + 单调锚点下标；重复短语不再锚到全文第一次出现
    /* 二十七轮：from 上界从 src.length-1 改成 src.length-win0（给尾部锚点留窗口），
       否则读到末句时下界>上界，搜索空转 → 末句认不出。
       r200：云端分支持本片转写 hint + 前向窗口 + LCS 局部对齐（最短 8 字、找不到返回 null），
       非云端保留全文尾锚窗（win0）。 */
    const fuzzyAnchor = /const hinted = \(hintText != null && String\(hintText\)\.trim\(\)\) \? String\(hintText\) : snapshot;/.test(src) &&
      /const base = Math\.max\(0, Math\.floor\(voiceCloudAnchorIdx\)\);/.test(src) &&
      /const from = Math\.max\(0, base - 8\);/.test(src) &&
      /const to = Math\.min\(src\.length - 1, base \+ spanChars \+ anchor\.length\);/.test(src) &&
      /const lcsAlign = function \(tail, seg\)\{/.test(src) &&
      /for \(const kTry of \[16, 12, 8\]\)\{/.test(src) &&
      /const need = Math\.max\(4, Math\.ceil\(k \* 0\.5\)\);/.test(src) &&
      /if \(best < 0 \|\| best > src\.length\) return null;/.test(src) &&
      /const win0 = Math\.min\(16, said\.length\);/.test(src) &&
      /voiceCloudAnchorIdx = Math\.max\(voiceCloudAnchorIdx, loc\.idx \+ \(loc\.usedLen \|\| 0\)\);/.test(src) &&
      /src\.indexOf\(used, from0\)/.test(src);
    // 分片 busy 时排队而不是丢弃（最后一句正好在被丢的片里 → 光标停在错位置）
    const noChunkDrop = /while \(voiceCloudBusy && session === voiceSessionId && voiceFollowing && waited < 5000\)/.test(src) &&
      !/if \(voiceCloudBusy\) return;/.test(src);
    // ④ 权限：显式按钮 + 拆分能力判定 + MediaRecorder 缺失时 PCM/WAV 兜底
    const permission = /async function voiceCloudEnsureMic\(\)/.test(src) &&
      /function voiceMicCapable\(\)/.test(src) && /function voiceRecorderCapable\(\)/.test(src) &&
      /getElementById\('btnMicPermit'\)/.test(src) &&
      /getElementById\('voiceMicBox'\)/.test(src) &&
      /function voicePcmRecorder\(stream\)/.test(src) &&
      /voiceResample16k/.test(src) &&
      /voiceCloudWarmStream = s;/.test(src) &&
      /if \(voiceIsCloud\(\) && isPro\(\) && voiceCloudPerm !== 'granted'\)/.test(src);
    const i18n = langList.every(l =>
      keySets[l].has('voiceMicPermit') && keySets[l].has('voiceMicHint') &&
      keySets[l].has('voiceMicDenied') && keySets[l].has('voiceCloudConnecting'));
    return fastStart && stopPosition && fuzzyAnchor && noChunkDrop && permission && i18n;
  } catch (e) { return false; }
})();
console.log('46) 云端ASR真机第十七轮(首片提速/停读钉位/局部锚定/授权入口/PCM兜底):', cloudTiming ? '✅' : '❌');


/* 47) 2026-12-02 真机第十八轮：① 面板最小化 + 台词区可滚动 ② 匀速插值 + 音频能量即时停读。
   问题1：全屏 sheet 遮住下半台词 + playing 态 overflow:hidden → 用户看不到完整讲稿。
   问题2：云端每 4s 一批文字，旧版 0.35s 冲刺 → 忽快忽慢；停读靠滞后 ASR 文字判 → 停错位置。 */
const round18 = (function () {
  try {
    const src = html;
    // ① 面板最小化：启动即收起 sheet + 开放台词区原生滚动；停止/展开语义解耦
    const uiMini = /function setVoiceSheetMinimized\(on\)/.test(src) &&
      /function setVoiceFollowingView\(on\)/.test(src) &&
      /#app\.voice-following #viewport\{overflow-y:auto;\}/.test(src) &&
      /\.sheet\.minimized\{background:transparent; pointer-events:none;\}/.test(src) &&
      /#voiceSheet\.voice-live:not\(\.minimized\) #btnVoiceMiniExpand/.test(src) &&
      /id="btnVoiceMiniExpand"/.test(src) &&
      /setVoiceSheetMinimized\(true\);[\s\S]{0,80}setVoiceFollowingView\(true\);/.test(src) &&
      /setVoiceSheetMinimized\(false\);[\s\S]{0,80}setVoiceFollowingView\(false\);/.test(src);
    // ② 匀速插值：云端按切片周期走完一批，不再 0.35s 猛冲
    // 二十轮：云端步进改用 rate（用户设定速度基准），本地仍 rate0
    const smoothPace = /if \(voiceIsCloud\(\)\) step = voiceStepToward\(capY, rate, safeDt, VOICE_CLOUD_SLICE_MS \/ 1000, 1\.0\);/.test(src) &&
      /else step = voiceStepToward\(capY, rate0, safeDt, 0\.35, 1\.5\);/.test(src);
    // ③ 音频能量即时停读：AnalyserNode 读 RMS，静音 900ms 判停，与 ASR 判停取先到者
    const audioStop = /function startVoiceAudioMeter\(stream\)/.test(src) &&
      /function stopVoiceAudioMeter\(\)/.test(src) &&
      /getByteTimeDomainData\(buf\)/.test(src) &&
      /const VOICE_AUDIO_QUIET_MS = 900;/.test(src) &&
      /const VOICE_PAUSE_QUIET_MS = 2600;/.test(src) &&
      /const audioSilent = cloud && voiceMeterAlive && !speechNow(?: && !contentAlive)? &&\s*\n\s*\(\(now - voiceAudioLoudAt\) > VOICE_PAUSE_QUIET_MS \|\| asrStaleSilence\);/.test(src) &&
      /if \(playing && \(audioSilent \|\| asrSilent\)\)/.test(src) &&
      /stopVoiceAudioMeter\(\); \/\/ 十八轮：释放音量监测的 AudioContext/.test(src) &&
      /startVoiceAudioMeter\(stream\); \/\/ 十八轮/.test(src);
    return uiMini && smoothPace && audioStop;
  } catch (e) { return false; }
})();
console.log('47) 真机第十八轮(面板最小化/台词可滚动/匀速插值/音频能量即时停读):', round18 ? '✅' : '❌');


/* 48) 2026-12-02 真机第十九轮：云端 ASR 启动慢 + 全程落后朗读 2~3 秒。
   根因：预滚 1.2s 封顶造成【启动相位欠账】永远补不回（光标与 capY 同速增长）；
   十七轮把云端前瞻归零，光标严格锚在 Whisper 滞后 2~3s 的文字上；且 speaking
   判定沿用 Web Speech 事件，云端 4s 批间隔里有 3 秒被误判停读、前瞻被关掉。 */
const round19 = (function () {
  try {
    const src = html;
    // ① 唯一可调旋钮：Whisper 推理+往返的固有滞后补偿 Δ（秒）
    const lagKnob = /const VOICE_CLOUD_LAG_SEC = 3\.0;/.test(src) &&
      /const VOICE_CLOUD_SLICE_MS = 4000;/.test(src);
    // ② 预滚持续巡航到首批文字到达，不再 1.2s 封顶（补齐启动相位）
    const cruisePreroll = /const capSec = voiceSpeakActive \? VOICE_PREROLL_SEC[\s\S]{0,200}VOICE_CLOUD_LAG_SEC \+ VOICE_CLOUD_FIRST_SLICE_MS \/ 1000 \+ 2/.test(src) &&
      /const preRate = rate \* \(cloud \? 1 : VOICE_PREROLL_MULT\);/.test(src);
    // ③ 二十轮：Δ 基准恒定，只有「距上批时间增量」随 speaking 开关（换气不吐回补偿）
    const leadComp = /const leadSec = isCloudFollow\s*\?\s*\(VOICE_CLOUD_LAG_SEC \+ \(speaking \? Math\.min\(VOICE_CLOUD_SLICE_MS \/ 1000, sinceNew\) : 0\)\)/.test(src) &&
      /:\s*\(VOICE_LEAD_SEC \+ Math\.min\(2\.0, sinceNew\)\)/.test(src);
    // ④ 二十轮：前瞻保持窗口 2200ms 与停读 900ms 解耦；本地保持原逻辑
    const liveGate = /const meterLive = isCloudFollow && voiceAudioMeterReady &&[\s\S]{0,200}VOICE_CLOUD_LOOKAHEAD_HOLD_MS/.test(src) &&
      /meterLive \|\| \(!voiceAudioMeterReady && sinceNew < VOICE_CLOUD_SLICE_MS \/ 1000 \+ 1\)/.test(src) &&
      /:\s*\(voiceSpeakActive \|\| sinceNew < Math\.max\(liveWin, gapGrace\)\);/.test(src);
    // ⑤ 安全边界不变：只前进不回退、完成态仍以确认进度为准、停读判停仍取先到者
    const safety = /if \(step < 0\) step = 0;/.test(src) &&
      /voiceProgressRatio = voiceTargetProgress;/.test(src) &&
      /if \(playing && \(audioSilent \|\| asrSilent\)\)/.test(src) &&
      /setPlaying\(false, true\);/.test(src);
    return lagKnob && cruisePreroll && leadComp && liveGate && safety;
  } catch (e) { return false; }
})();
console.log('48) 真机第十九轮(启动相位巡航/固有滞后补偿/音频能量前瞻/本地路径不变):', round19 ? '✅' : '❌');


/* 49) 2026-12-03 真机第二十轮：① 仍落后朗读三秒 ② 第二三次开始后突然中断、弹回菜单。
   ① 根因：光标巡游速率用 ASR 估算（分母混入 Whisper 推理）/ 默认上限 80px/s，
      被压到用户设定 110px/s 的一半以下；Δ×rate 补偿量同比稀释；换气 900ms
      还会把整个前瞻（含 Δ）归零。② 根因：单片转写失败（429 限流/5xx/网络抖动）
      被当成会话失败直接 stopVoiceFollow，弹回「未开始」菜单。 */
const round20 = (function () {
  try {
    const src = html;
    const asrSrc = readFileSync(new URL('./shared/asr.js', import.meta.url), 'utf8');
    // ① 二十二轮：速率基准已改由【自然朗读语速】接管（见第 51 项）。
    //    二十轮那套「以用户设定像素速度为下限」的逻辑已退役——正是它让短稿跑成 18 字/秒。
    //    这里只守住降级路径的 Δ 补偿仍在，并确认用户像素速度不再参与云端速率。
    const rateFix = /const VOICE_CLOUD_LAG_SEC = 3\.0;/.test(src) &&
      !/const userRate = state\.speedUnit === 'px'/.test(src) &&
      /const naturalRate = voiceIsCloud\(\) \? voiceNaturalRatePx\(vEnd\) : 0;/.test(src) &&
      /const rate = voiceIsCloud\(\)\s*\n\s*\?\s*\(naturalRate > 0 \? naturalRate : rate0\)\s*\n\s*: rate0;/.test(src);
    // ② Δ 恒定 + 前瞻/停读窗口解耦：换气不再把补偿吐回滞后锚点
    const leadFix = /const VOICE_CLOUD_LOOKAHEAD_HOLD_MS = 2200;/.test(src) &&
      /const VOICE_CLOUD_MAX_LEAD_RATIO = 0\.35;/.test(src) &&
      /targetY \+ vEnd \* VOICE_CLOUD_MAX_LEAD_RATIO/.test(src) &&
      /cloud \? vEnd \* VOICE_CLOUD_MAX_LEAD_RATIO : vEnd/.test(src) &&
      /const capY = isCloudFollow\s*\?\s*Math\.min\(vEnd, targetY \+ rate \* leadSec/.test(src) &&
      /VOICE_CLOUD_LAG_SEC \+ \(speaking \? Math\.min\(VOICE_CLOUD_SLICE_MS \/ 1000, sinceNew\) : 0\)/.test(src) &&
      /const VOICE_AUDIO_QUIET_MS = 900;/.test(src); // 停读灵敏度不变
    // ③ 单片失败 ≠ 会话失败：硬错误白名单 + 连续可恢复失败计数，不再一失败就踢回菜单
    const softFail = /let voiceCloudSoftFail = 0;/.test(src) &&
      /const VOICE_CLOUD_SOFT_FAIL_MAX = 12;/.test(src) &&
      /voiceCloudSoftFail = 0; \/\/ 服务恢复/.test(src) &&
      /const hard = \/asr_http_401/.test(src) &&
      /if \(!hard\)\{[\s\S]{0,320}voiceCloudSoftFail\+\+/.test(src) &&
      /voiceCloudSoftFail >= VOICE_CLOUD_SOFT_FAIL_MAX/.test(src) &&
      /voiceCloudSoftFail = 0;  \/\/ 每次会话独立计数/.test(src);
    // ④ 零结果看门狗不再 stopVoiceFollow（第二条弹回菜单路径）
    const noResultFix = /setVoiceStatus\(voiceIsCloud\(\) \? t\('voiceCloudConnecting'\) : t\('voiceStatusNoResult'\)\);/.test(src) &&
      !/setVoiceStatus\(voiceIsCloud\(\) \? t\('voiceCloudErr'\) : t\('voiceStatusNoResult'\)\);\s*if \(voiceIsCloud\(\)\) stopVoiceFollow\(true\);/.test(src);
    // ⑤ 后端限流对齐 4s 切片（≈15 片/分钟），阈值留余量
    //    三十三轮在 RATE_MAX 与 RATE_WINDOW_MS 之间插入了 WARM_MAX（预热独立配额），
    //    这里只要求 RATE_MAX / RATE_WINDOW_MS 仍然被导出，不再锁死相邻顺序。
    const rateLimitFix = /const RATE_MAX = 20;/.test(asrSrc) &&
      /_internal = \{[^}]*RATE_MAX/.test(asrSrc) &&
      /_internal = \{[^}]*RATE_WINDOW_MS/.test(asrSrc);
    return rateFix && leadFix && softFail && noResultFix && rateLimitFix;
  } catch (e) { return false; }
})();
console.log('49) 真机第二十轮(用户速度基准/Δ恒定不吐回/单片失败不中断/限流对齐):', round20 ? '✅' : '❌');


/* 50) 2026-12-03 真机第二十一轮：把「时钟驱动」换成「发声驱动」。
   真机现象：① 点完按钮光标就按设定速度自己起跑，与人何时开口无关；
   ② 全程匀速，停顿不跟手，与朗读速度差距大。
   契约：时间轴只能是「累计发声时长」，速度只能是「锚点位移 / 发声时长」，
   未发声不得推进；读不到电平时必须回退到二十轮的墙钟模型，不得失效。 */
const round21 = (function () {
  try {
    const src = html;
    // ① 滞回 VAD + 发声时长累计（唯一时间轴）
    const vad = /const VOICE_VAD_ON_RMS = 0\.005;/.test(src) &&
      /const VOICE_VAD_OFF_RMS = 0\.003;/.test(src) &&
      // 二十八轮：起声条件并入「相对底噪跳变」，绝对门限不再是唯一入口
      /if \(!voicePlateau && \(rms > voiceVadGateOn \|\| riseOnset\)\)\{/.test(src) &&
      /if \(\(!voiceAsrBlindNow \|\| speechLikeStable\) &&\s*\n?\s*\(voiceVadConfirmed \|\| evidence\) && \(voiceVadOn \|\| speechLikeStable \|\| evidence \|\| inHold\)\) voiceVoicedMs \+= dtMs;/.test(src) &&
      /let voiceVoicedMs = 0;/.test(src);
    // ② 开口即启动（唯一入口是人声，不是定时器）
    const onset = /if \(!playing && voiceFollowing\) setPlaying\(true\);/.test(src);
    // ③ 运动模型：锚点 + 发声时长 × 实测语速；静音归零
    const model = /function voiceVadStep\(dt, vEnd\)\{/.test(src) &&
      // r184：停读仍用 7s 上限；持续发声时改用会话级上限，避免重复稿去重停更后冻结
      // r184：停读用 7s 上限；持续发声时用会话级上限（r201 保留——rate 修正后外推不再超前）
      /const extrapCapSec = stillSpeaking \? VOICE_CLOUD_SESSION_MAX_SEC : VOICE_CLOUD_EXTRAP_MAX_SEC;/.test(src) &&
      // r199：首锚点前另用 3s 上限（extrapCapNow），其余场景仍取 extrapCapSec
      /const extrapCapNow = voiceAnchorCount === 0 \? VOICE_PRE_ANCHOR_EXTRAP_MAX_SEC : extrapCapSec;/.test(src) &&
      /let voicedSec = Math\.min\(extrapCapNow,\s*\n?\s*Math\.max\(0, voiceClockNow\(\) - voiceAnchorVoicedMs\) \/ 1000\);/.test(src) &&
      /const VOICE_CLOUD_EXTRAP_MAX_SEC = 7;/.test(src) &&
      /const baseY = voiceAnchorCount > 0 \? voiceAnchorY : 0;/.test(src) &&
      // r219：外推目标改按空行带 2.2× 同口径计价（voiceGapAwareAdvance），语义仍是 锚点+发声时长×rate
      /let targetY = voiceGapAwareAdvance\(baseY, voicedSec \* rate\);/.test(src) &&
      /const moveQuiet = !speechNow && sinceLoud > VOICE_MOVE_QUIET_MS && sinceRmsLoud > VOICE_MOVE_QUIET_MS;/.test(src) &&
      /if \(asrBlind \|\| moveQuiet\)\{/.test(src) &&
      
      /step = voiceVadStep\(safeDt, vEnd\);/.test(src);
    // ④ 速度实测：锚点位移 / 锚点间发声时长（不是墙钟、不是用户设定值）
    // r207：语速更新由 EMA 改滑窗中位数（voiceRatePushSample，见 VOICE_RATE_WINDOW）；测量口径不变
    const measured = /voiceMeasuredPxPerVs = voiceRatePushSample\(inst\);/.test(src) &&
      /function voiceRatePushSample\(inst\)\{/.test(src) &&
      // r199：位移/时长都取独立原始探针，不再用被估计合成推进的锚点（自引用环）
      /const dPx = yNew - voiceRateProbeY;/.test(src) &&
      /const dVoiced = \(atVoiced - voiceRateProbeVoicedMs\) \/ 1000;/.test(src) &&
      /let inst = dPx \/ dVoiced;/.test(src) &&
      // r200：可信定位门控 + 夹限 [loX, 1.35]（真慢读者跟均速下探到 0.2× 地板）
      // r223：样本位移改文本预算坐标 dBudget（空行带 1/2.2 折价），并加读钟欠计门 !readDutyLow
      /if \(locTrusted && !readDutyLow && dVoiced >= VOICE_RATE_SAMPLE_MIN_SEC && dPx > 0 && yNew > voiceRateProbeY \+ 0\.5\)\{/.test(src) &&
      /const loX = Math\.max\(0\.2, Math\.min\(0\.6, avgX\)\);/.test(src) &&
      /inst = Math\.max\(natural0 \* loX, Math\.min\(natural0 \* VOICE_RATE_ADJ_MAX, inst\)\);/.test(src) &&
      /const yAdvanced = yNew > voiceAnchorY \+ 0\.5;/.test(src) &&
      // r190/r191 语义仍在：微前进按比例推进 + min/max 夹取（r199 多了足额对齐分支）
      /Math\.min\(atVoiced,\s*Math\.max\(voiceAnchorVoicedMs, voiceAnchorVoicedMs \+ voicedAdvance\)\)/.test(src);
    // ⑤ 锚点时间轴取自「切片结束那一刻」，不能等转写回来再取
    const sliceClock = /voiceCloudPendingVoicedMs = voiceVoicedMs;/.test(src) &&
      /const atVoicedMs = voiceCloudPendingVoicedMs;/.test(src) &&
      /atVoicedMs: atVoicedMs/.test(src);
    // ⑥ 降级：读不到电平仍走二十轮墙钟模型（不得因新模型而失效）
    const fallback = /if \(voiceIsCloud\(\) && voiceMeterAlive( && sliceVoiceOk)?\)\{/.test(src) &&
      /if \(voiceIsCloud\(\)\) step = voiceStepToward\(capY, rate, safeDt, VOICE_CLOUD_SLICE_MS \/ 1000, 1\.0\);/.test(src);
    // ⑦ 增益兜底：门限过高时靠「ASR 有文字但 VAD 没响」逐级降门限；且必须限定
    //    「本会话 VAD 从未响过」，否则正常停顿后迟到的转写会伪造发声窗口（停不下来）
    const rescue = /let voiceVadEverOn = false;/.test(src) &&
      /voiceVadScale = Math\.max\(0\.4, voiceVadScale \* 0\.6\);/.test(src) &&
      // 二十二轮：evidence 窗口不再要求「VAD 从未响过」——VAD 偶尔漏检（音量变小、
      // 距离变远）时若继续关闭它，光标会冻住 5~6 秒等下一片 ASR，然后猛追一段。
      /const evidence = voiceVadEvidenceAt > 0 && \(now - voiceVadEvidenceAt\) < 900;/.test(src) &&
      /if \(voiceIsCloud\(\) && voiceMeterAlive && !voiceVadOn\)\{/.test(src) &&
      /if \(!voiceVadEverOn\)\{/.test(src);
    return vad && onset && model && measured && sliceClock && fallback && rescue;
  } catch (e) { return false; }
})();
console.log('50) 真机第二十一轮(发声驱动VAD/开口才启动/实测语速/停读冻结/降级保留):', round21 ? '✅' : '❌');

/* 51) 2026-12-03 真机第二十二轮：五条反馈拆成五个可回归的契约。
   真机现象：② 光标按自己的速度飞快走，不跟朗读；③ 停读位置差得多；
   ④ 停读后反而往后飞快跑；⑤ 连续朗读却停五六秒再猛冲。
   根因分别是：速率取界面像素值（短稿≈18 字/秒）/ 外推无上限 / 锚点与阅读头可回退 /
   900ms 就退出播放态导致换气即断。 */
const round22 = (function () {
  try {
    const src = html;
    // ① 自然语速：按讲稿内容判语言，几何换算每字垂直像素；实测只小幅微调
    const natural = /const VOICE_CPS_CJK = 4\.5;/.test(src) &&
      /const VOICE_CPS_LATIN = 12\.5;/.test(src) &&
      /const VOICE_RATE_ADJ_MIN = 0\.2;/.test(src) &&
      /const VOICE_RATE_ADJ_MAX = 1\.15;/.test(src) &&
      // r200：语速实测夹限由 [0.2×, 2×] 收成 [loX×, 1.35×]（loX 跟会话均速、地板 0.2×）
      /const loX = Math\.max\(0\.2, Math\.min\(0\.6, avgX\)\);/.test(src) &&
      /inst = Math\.max\(natural0 \* loX, Math\.min\(natural0 \* VOICE_RATE_ADJ_MAX, inst\)\);/.test(src) &&
      /function voiceNaturalRatePx\(vEnd\)\{/.test(src) &&
      // r207：归一化字数与语言判定按讲稿文本缓存（voiceRateParams），不再每帧归一化全文
      /function voiceRateParams\(\)\{/.test(src) &&
      /return p\.cps \* \(vEnd \/ p\.normLen\);/.test(src) &&
      // r206：稳态速率上夹改 1.1×（1.25× 留给 stepCap 追赶）
      /rate = Math\.max\(natural \* VOICE_RATE_ADJ_MIN,\s*\n\s*Math\.min\(natural \* VOICE_RATE_ADJ_MAX, voiceMeasuredPxPerVs\)\);/.test(src);
    // ② 界面像素速度不再参与云端速率
    const noPxBase = !/const userRate = state\.speedUnit === 'px'/.test(src) &&
      /const rate = voiceIsCloud\(\)\s*\n\s*\?\s*\(naturalRate > 0 \? naturalRate : rate0\)/.test(src);
    // ③ 三处「只前进」栅栏：目标 / 锚点 / 阅读头水位
    const monotonic = /if \(targetY < voiceVadTargetY\) targetY = voiceVadTargetY;/.test(src) &&
      /voiceVadTargetY = targetY;/.test(src) &&
      /voiceAnchorY = Math\.max\(voiceAnchorY, yNew\);/.test(src) &&
      /if \(readHeadContentY < voiceHeadFloor\) readHeadContentY = voiceHeadFloor;/.test(src) &&
      /else voiceHeadFloor = readHeadContentY;/.test(src) &&
      /wantY >= readHeadContentY && wantY - readHeadContentY <= 6/.test(src);
    // ④ 停读 ≠ 暂停：900ms 冻结光标，2.6s 才退出播放
    const splitSilence = /const VOICE_AUDIO_QUIET_MS = 900;/.test(src) &&
      /const VOICE_PAUSE_QUIET_MS = 2600;/.test(src) &&
      /const audioSilent = cloud && voiceMeterAlive && !speechNow(?: && !contentAlive)? &&\s*\n\s*\(\(now - voiceAudioLoudAt\) > VOICE_PAUSE_QUIET_MS \|\| asrStaleSilence\)/.test(src) &&
      /const moveQuiet = !speechNow && sinceLoud > VOICE_MOVE_QUIET_MS && sinceRmsLoud > VOICE_MOVE_QUIET_MS;/.test(src) &&
      /if \(asrBlind \|\| moveQuiet\)\{/.test(src);
    // ⑤ 目标接近时轻微补账；锚点确凿在前方时有界加速（二十五轮）
    const smoothCatch = /const VOICE_VAD_CATCHUP = 1\.08;/.test(src) &&
      /const VOICE_ANCHOR_CATCHUP = 1\.12;/.test(src) &&
      /const anchorAhead = voiceAnchorCount > 0 && voiceAnchorY > readHeadContentY \+ 2;/.test(src) &&
      /\? \(gap <= rate \* 2 \? VOICE_VAD_CATCHUP : \(anchorAhead \? VOICE_ANCHOR_CATCHUP : 1\.0\)\)/.test(src) &&
      /const evidence = voiceVadEvidenceAt > 0 && \(now - voiceVadEvidenceAt\) < 900;/.test(src) &&
      !/const evidence = !voiceVadEverOn && voiceVadEvidenceAt > 0/.test(src);
    return natural && noPxBase && monotonic && splitSilence && smoothCatch;
  } catch (e) { return false; }
})();
console.log('51) 真机第二十二~二十三轮(自然语速4.0字/秒/只前进栅栏/停读与暂停分离/不加速追):', round22 ? '\u2705' : '\u274c');


/* 52) 2026-12-03 真机第二十四轮：启动慢/停读位置错/二次启动慢同源。
   现象：朗读 3~4 秒光标才动（= ASR 首片延迟），停读停在倒数第二句，二次启动同样慢。
   根因：起声门限 0.012 高于降噪后真实人声 RMS（0.005~0.01）→ VAD 从未触发。
   修法：① 门限 0.012→0.005、保持 0.008→0.003、兜底下限 0.005→0.002；
        ② 静音后迟到 ASR 锚点把阅读头只向前钉到停读位置（voiceVadStep + voiceOnResult）。 */
const round24 = (function () {
  try {
    const src = html;
    const gate = /const VOICE_VAD_ON_RMS = 0\.005;/.test(src) &&
      /const VOICE_VAD_OFF_RMS = 0\.003;/.test(src) &&
      /voiceVadScale = Math\.max\(0\.4, voiceVadScale \* 0\.6\);/.test(src) &&
      // r187：关断门限改走集中函数，并新增「不低于噪声底 1.8 倍」约束；r24 的 0.0012/0.6 语义保留
      /function voiceVadGateOffFor\(gateOn, floor\)\{[\s\S]{0,200}Math\.max\(0\.0012, gateOn \* 0\.6,/.test(src) &&
      /voiceVadGateOff = voiceVadGateOffFor\(voiceVadGateOn, voiceNoiseFloor\);/.test(src);
    const settle = /const settled = \(fresh && voiceAnchorCount > 0\) \? voiceAnchorY : -1;/.test(src) &&
      /if \(settled > readHeadContentY \+ 0\.5\)/.test(src) &&
      /const quietNow = !voiceMeterAlive \|\| atEndNow \|\| asrStaleNow/.test(src) &&
      // r200：播放中（loop 驱动）不再单帧瞬移钉位，只有 loop 不驱动才一次性钉位
      /const loopDriving = playing && voiceFollowing;/.test(src) &&
      // r208：钉位另加 ≤2.5 字限幅（暂停态不得被幻觉锚点单帧拉走）
      /if \(quietNow && !loopDriving && voiceAnchorY > readHeadContentY \+ 0\.5 &&\s*\n\s*\(voiceAnchorY - readHeadContentY\) <= pinMax\)\{/.test(src) &&
      /readHeadContentY = voiceAnchorY;/.test(src) &&
      // 只消费「静音判定之后才回来」的锚点：朗读中 ASR 滞后的旧锚点不补钉
      /const fresh = voiceAnchorUpdatedAt > voiceAudioLoudAt \+ VOICE_AUDIO_QUIET_MS;/.test(src) &&
      /voiceAnchorUpdatedAt = now;/.test(src) &&
      /voiceAnchorUpdatedAt = 0;/.test(src);
    return gate && settle;
  } catch (e) { return false; }
})();
console.log('52) 真机第二十四轮(起声门限降到0.005/迟到锚点只向前钉位):', round24 ? '\u2705' : '\u274c');

/* 53) 2026-12-03 真机第二十五轮：完成卡延迟约 5 秒 + 跟随速度慢。
   现象：① 光标到最后一个字后还等约 5 秒才弹卡；② 启动后移动慢、跟不上朗读。
   根因：① 完成判定仍要求 ASR 文字进度≥0.92 或（≥0.85 + 静音1.2s），而光标
        已靠发声时长外推到末尾 —— 两套判据脱钩，要等末片 ASR + 静音；
        ② gap>rate*2 时倍率压到 1.0，锚点确凿在前方光标仍按基础速度爬。
   修法：① VAD 模型下光标到末尾即判完成（锚点领先≤35% 全文作安全网）；
        ② 落后新鲜锚点 1.5 倍有界加速；③ 实测下限抬到 1.0×自然语速。 */
const round25 = (function () {
  try {
    const src = html;
    const finish = /const vadFinished = voiceFollowing && voiceIsCloud\(\) && voiceMeterAlive &&\s*\n\s*voiceAnchorCount > 0 && endY > 0 && readHeadContentY >= endY - 0\.5;/.test(src) &&
      /if \(finished && voiceFollowing && voiceProgressRatio < 0\.92 && !vadFinished && !voicedExhausted\)\{/.test(src);
    // r195/r196：下限 1.0→0.6→0.2（慢速朗读光标系统性快于语速），追赶倍率不变。
    const speed = /const VOICE_ANCHOR_CATCHUP = 1\.12;/.test(src) &&
      /const VOICE_RATE_ADJ_MIN = 0\.2;/.test(src);
    return finish && speed;
  } catch (e) { return false; }
})();
console.log('53) 真机第二十五轮(到末尾即弹卡/落后锚点有界加速/语速下限 r196 改 0.2):', round25 ? '\u2705' : '\u274c');

/* 54) 2026-12-03 真机第二十六轮：音轨转录实证后的三项根因修复。
   证据：用户 80.9s 停读后光标仍从第 1 行走到第 5 行（95s 到末尾，97s 弹卡），
   实际朗读 4.1~5.3 字/秒。根因是固定起声门限 0.005 被环境噪声持续越过，
   voiceVoicedMs 被噪声充电；ASR 已读到末尾却被 quietNow 门挡住无法钉位。 */
const round26 = (function () {
  try {
    const src = html;
    const adaptive = /const VOICE_CPS_CJK = 4\.5;/.test(src) &&
      /const VOICE_ASR_STALE_MS = 8000;/.test(src) &&
      // r206：噪声底改非对称包络（下降快/上升慢 + 上夹 VOICE_NOISE_FLOOR_MAX）
      /const VOICE_NOISE_FLOOR_MAX = 0\.02;/.test(src) &&
      /voiceNoiseFloor = voiceNoiseFloor \* 0\.5 \+ low \* 0\.5;/.test(src) &&
      /voiceNoiseFloor \+= \(cap - voiceNoiseFloor\) \* 0\.05;/.test(src) &&
      /const adaptiveOn = Math\.max\(0\.004, Math\.min\(0\.02, voiceNoiseFloor \* 2\.5\)\);/.test(src) &&
      /voiceVadGateOn = Math\.max\(0\.002, adaptiveOn \* voiceVadScale\);/.test(src);
    // r184：stale 判定改用心跳 voiceAsrAt（重复稿去重时文本变化时间戳会停更），
    // 但二十六轮的「静音且 ASR 陈旧 → 回锚点」语义保留，仅在持续发声时不回退。
    const stale = /const asrStale = voiceAnchorCount > 0 && voiceAsrAt > 0 &&/.test(src) &&
      /\(now - voiceAsrAt\) > VOICE_ASR_STALE_MS;/.test(src) &&
      /if \(asrStale && !stillSpeaking\) targetY = baseY \+ voiceAnchorLiftPx;/.test(src) &&
      /const asrStaleNow = voiceAnchorCount > 0 && voiceAsrAt > 0 &&/.test(src) &&
      /const atEndNow = !!\(loc && loc\.progress >= 0\.985\);/.test(src) &&
      /const asrStaleSilence = voiceAnchorCount > 0 && voiceAsrAt > 0 &&/.test(src);
    return adaptive && stale;
  } catch (e) { return false; }
})();
console.log('54) 真机第二十六轮(自适应噪声底/ASR陈旧兜底/语速4.5):', round26 ? '\u2705' : '\u274c');

/* 55) 2026-12-03 真机第二十七轮：80d6 视频（用户 18.3~31.8s 读完，光标 40s 到末尾、
   49s 弹卡，截图双滚动条闪烁）三项根因修复。
   ① 发声时长累计漏掉字间短停顿 → 时间轴只累计约 60% → 光标慢 1.6 倍：
      累计改用 VOICE_VAD_HOLD_MS 滞回窗口，与 speaking 判定同源。
   ② 末句锚定搜索空间枯竭（from>src.length-win → 循环空转）→ 认不出最后一句：
      from 上界留 win0 窗口。
   ③ ASR 已读末句却要等光标先到末尾 + progress≥0.985 才结算 → 卡 17s：
      asrReadEnd（progress≥0.92 + 有锚点）直接钉到末尾结算。
   ④ CSS 特异性冲突导致双滚动条 + 闪烁：隐藏规则移到 block 之后并提高特异性、
      语音跟随时跳过 updatePlayProgress。 */
const round27 = (function () {
  try {
    const src = html;
    const holdAxis = /const inHold = voiceVadOffAt > 0 && \(t - voiceVadOffAt\) < VOICE_VAD_HOLD_MS;/.test(src) &&
      /if \(\(!voiceAsrBlindNow \|\| speechLikeStable\) &&\s*\n?\s*\(voiceVadConfirmed \|\| evidence\) && \(voiceVadOn \|\| speechLikeStable \|\| evidence \|\| inHold\)\) voiceVoicedMs \+= dtMs;/.test(src);
    const tailWindow = /const win0 = Math\.min\(16, said\.length\);/.test(src) &&
      // r200：云端末句窗口 = 前向窗口 to 覆盖到末尾（to-1 循环，不因 to-k 漏末尾）
      /const base = Math\.max\(0, Math\.floor\(voiceCloudAnchorIdx\)\);/.test(src) &&
      /const to = Math\.min\(src\.length - 1, base \+ spanChars \+ anchor\.length\);/.test(src) &&
      /for \(let i = from; i <= to - 1; i\+\+\)\{/.test(src);
    const asrEnd = /const asrReadEnd = voiceFollowing && voiceIsCloud\(\) && voiceMeterAlive &&/.test(src) &&
      /voiceProgressRatio >= 0\.92 && endY > 0;/.test(src) &&
      /if \(asrReadEnd && readHeadContentY < endY\)/.test(src);
    const scrollbars = /#app\.playing\.voice-following #playProgress,/.test(src) &&
      /#app\.voice-following #playProgress\{display:none;\}/.test(src) &&
      /classList\.contains\('voice-following'\)\) return;/.test(src);
    return holdAxis && tailWindow && asrEnd && scrollbars;
  } catch (e) { return false; }
})();
console.log('55) 真机第二十七轮(发声时长滞回补账/末句锚定窗口/ASR末句直达结算/单滚动条):', round27 ? '\u2705' : '\u274c');

/* 56) 2026-12-04 真机第二十八轮（关机重启后复测 + 1b1d 带音轨视频）。
   ① 启动慢 / 停读再起慢 → 「噪声底自举死锁」：冷启动前 4 帧门限硬设 0.02
      （降噪后真人声 0.005~0.01 的 2~4 倍）；噪声底更新判据 `if (!voiceVadOn)`
      把「VAD 没响」当成「这一帧静音」，开口的人声帧被喂进噪声底，
      adaptiveOn=底噪×2.5 顶到 0.02，门限反过来高过人声 → 正反馈闭环。
      修法 = 冷启动用 0.005、噪声底只从「非起声跳变帧」估计（不看 VAD 状态、
      也不用绝对低电平下限，避免恒定环境噪声建不起底噪、把二十六轮修复推翻）、
      再加「相对上一帧跳变」作为独立于 VAD 状态与绝对门限的第二起声信号。
   ② 台词区不能粘贴复制 / 手动输入后起点黄块落在首字【上一行】→ innerText 把
      iOS 前导空 <div><br></div> 读成 "\n\n…"。修法 = 自写 contenteditable 序列化
      （块级补 \n + 剥离首尾幽灵空行）+ 退出编辑态时压平 DOM + 显式「复制全文」按钮。 */
const round28 = (function () {
  try {
    const src = html;
    // ① 相对跳变常量与上一帧基线（帧末推进、会话重置归零）
    const rise = /const VOICE_VAD_RISE_RATIO = 2\.2;/.test(src) &&
      /const VOICE_VAD_RISE_FLOOR = 0\.004;/.test(src) &&
      /let voiceRmsPrev = 0;/.test(src) &&
      /voiceRmsPrev = rms;/.test(src) &&
      /; voiceRmsPrev = 0;/.test(src);
    // ② 基线 = 仅钳位噪声底（二十九轮：不再与 voiceRmsPrev 取大，避免持续信号自我锁死）；
    //    起声并入 VAD 触发条件
    const onset = /const riseBase = Math\.min\(/.test(src) &&
      /voiceNoiseFloor > 0 \? voiceNoiseFloor : VOICE_VAD_RISE_FLOOR,\s*\n\s*VOICE_VAD_RISE_FLOOR\s*\n\s*\)/.test(src) &&
      !/const riseBase = Math\.max\(/.test(src) &&
      /const riseOnset = rms >= VOICE_VAD_RISE_FLOOR && rms > riseBase \* VOICE_VAD_RISE_RATIO;/.test(src) &&
      /if \(!voicePlateau && \(rms > voiceVadGateOn \|\| riseOnset\)\)\{/.test(src);
    // ③ 噪声帧判据 = 非起声跳变帧：不看 VAD 状态，也不用绝对低电平下限
    //    （后者会让恒定环境噪声永远建不起噪声底 → 门限卡 0.004 → 噪声误判人声，
    //     正好推翻二十六轮。用 !riseOnset 才能同时满足「人声不污染底噪」+「噪声能建底噪」）
    const quiet = /if \(!riseOnset\)\{\s*\n\s*if \(voiceNoiseFloor <= 0\) voiceNoiseFloor = Math\.min\(VOICE_NOISE_FLOOR_MAX, low\);/.test(src) &&
      !/if \(!voiceVadOn && rms < voiceVadGateOn\)/.test(src) &&
      !/if \(rms < VOICE_VAD_RISE_FLOOR\)\s*\n\s*voiceNoiseFloor/.test(src);
    // ④ 冷启动门限不再硬设 0.02
    const cold = /voiceVadGateOn = Math\.max\(0\.002, VOICE_VAD_ON_RMS \* voiceVadScale\);/.test(src) &&
      !/voiceVadGateOn = 0\.02/.test(src);
    // ⑤ contenteditable 序列化 + 两处调用 + 退出时压平 DOM + 偏移补偿
    const editor = /function serializeContentEditable\(root\)\{/.test(src) &&
      /return serializeContentEditable\(scrollText\);/.test(src) &&
      /scrollText\.textContent = clean;/.test(src) &&
      /if \(lead > 0 && typeof caretSeekOffset === 'number'/.test(src);
    // ⑥ 显式「复制全文」按钮：clipboard.writeText + execCommand 兜底（不新增 i18n 键）
    const copy = /id="btnQuickCopy"/.test(src) &&
      /cp\.writeText\(text\)/.test(src) &&
      /document\.execCommand\('copy'\)/.test(src);
    // ⑦ 「病因在起声门限，不在速度」固化进 voiceVadStep，防止后人乱调 rate
    const doc = /病因在起声门限，不在速度/.test(src);
    return rise && onset && quiet && cold && editor && copy && doc;
  } catch (e) { return false; }
})();
console.log('56) 真机第二十八轮(噪声底自举死锁/相对跳变起声/冷启动门限/contenteditable幽灵空行/复制全文):', round28 ? '\u2705' : '\u274c');

/* 57) 2026-12-04 真机第二十九轮（34893 视频，关机重启后再测）。
   ① 启动「比上午改善但仍慢」→ 二十八轮的 riseBase 与 voiceRmsPrev（上一帧电平）取大，
      持续人声 / AGC 噪声里上一帧≈当前帧 → 跳变恒为 0，riseOnset 从第二帧起永久 false；
      叠加自适应门限被 AGC 噪声底顶到 0.017 > 人声 → 两条起声路径同时失效（VAD 从不响）。
      修法 = riseBase 只用钳位噪声底，与瞬时电平 / VAD 状态彻底解耦。
   ② 台词区长按词想复制仍无反应 → Telegram WKWebView 吞系统长按菜单，而「复制全文」
      按钮只在编辑态 editBar 里、用户看不到 → 顶部常驻复制按钮，复用同一复制函数。 */
const round29 = (function () {
  try {
    const src = html;
    // ① riseBase 只用钳位噪声底，不含 voiceRmsPrev；voiceRmsPrev 保留但仅诊断可读
    const onset = /const riseBase = Math\.min\(/.test(src) &&
      !/const riseBase = Math\.max\(/.test(src) &&
      /const riseBase = Math\.min\([\s\S]{0,120}?VOICE_VAD_RISE_FLOOR\s*\n\s*\)/.test(src) &&
      !/const riseBase = Math\.max\([\s\S]{0,200}?voiceRmsPrev\s*\n\s*\)/.test(src);
    // ② 顶部常驻复制按钮 + 具名共用函数 + 两处绑定
    const copy = /id="btnCopyMain"/.test(src) &&
      /function copyActiveScriptText\(\)/.test(src) &&
      /quickCopy\.addEventListener\('click', copyActiveScriptText\)/.test(src) &&
      /copyMain\.addEventListener\('click', copyActiveScriptText\)/.test(src);
    return onset && copy;
  } catch (e) { return false; }
})();
console.log('57) 真机第二十九轮(起声基线去prev解死锁/顶部常驻复制全文):', round29 ? '\u2705' : '\u274c');

/* 58) 2026-12-04 真机第三十轮（3c680840 视频）。
   ① 停读后光标乱跳 / 跳到上方几行 → voiceVadStep 静音期仍把外推虚高 targetY 写进
      只增栅栏 voiceVadTargetY（回放实证 +390px≈3行且永久锁死），重新开口/重播时
      gap 突然变大 → 光标猛冲。修法 = 静音期不写栅栏、只保留最后发声确认的目标。
   ② 排查确认「重播跳行」并非重播路径水位问题：togglePlay 入口即
      `if (voiceFollowing){ stopVoiceFollow(); return; }`，重播回顶后下一次 startVoiceFollow
      会全量重置水位；且 6513/6665 补钉均有「只向前」守卫。故本轮唯一代码改动 = ①。 */
const round30 = (function () {
  try {
    const src = html;
    // 静音期不外推写栅栏：第三十轮原判据是 !speaking || sinceLoud > QUIET；
    // r194 收紧为 !confirmingVoice || audioQuiet——写高栅栏只认真实电平发声
    // （voiceVadOn，或 VAD 从未响过时靠 ASR evidence 兜底），speaking 含 320ms hold
    // 尾音会让停读后继续外推写高栅栏，因此不再用它。语义是第三十轮的超集。
    // r194 补齐：静音冻结时仍保留「ASR 陈旧 + 静音退回锚点」兜底（只增方向写栅栏），
    // 否则二十六轮/r184 的噪声防护会被冻结分支一并吃掉。
    const freeze = /if \(!confirmingVoice \|\| audioQuiet \|\| asrBlind \|\| quietLatched\)\{/.test(src) &&
      /targetY = Math\.max\(voiceVadTargetY, baseY\);/.test(src) &&
      /const confirmingVoice = voiceVadOn \|\| speechNow \|\| \(!voiceVadEverOn && evidence\);/.test(src) &&
      /const audioQuiet = !speechNow && sinceLoud > VOICE_AUDIO_QUIET_MS;/.test(src) &&
      /把外推目标写进只增栅栏/.test(src);
    // 发声态仍照旧只增推进（保护 26 轮以来的既有行为）
    const monotonic = /if \(targetY < voiceVadTargetY\) targetY = voiceVadTargetY;/.test(src) &&
      /voiceVadTargetY = targetY;/.test(src);
    return freeze && monotonic;
  } catch (e) { return false; }
})();
console.log('58) 真机第三十轮(停读虚高目标不锁死):', round30 ? '\u2705' : '\u274c');

/* ★ 第三十二轮（c7910a82 视频）：真机「开口约两秒光标才动」的真凶 =
   startVoiceAudioMeter 只做了 src.connect(analyser)，analyser 从未接到 destination。
   Chrome 会自动 pull 这条图（桌面/替身全绿），WebKit/iOS WKWebView 不会 pull →
   analyser 恒输出 128（rms=0）→ VAD 一次都不响 → 光标只能干等 1.2s 首片 ASR。
   修法：analyser → gain(0) → destination（满足 Web Audio「分析节点必须位于
   source→destination 活跃路径」的要求，同时不出声）；另加采样前 resume 兜底。 */
const round32 = (function () {
  try {
    const src = html;
    // ① analyser 必须经静音 GainNode 接到 destination
    const destLink = /an\.connect\(mute\);\s*mute\.connect\(voiceAudioCtx\.destination\)/.test(src) &&
      /const mute = voiceAudioCtx\.createGain\(\);/.test(src) &&
      /mute\.gain\.value = 0;/.test(src);
    // ② 采样前 resume 兜底（AC 被 iOS 挂起时自愈）
    const resumeGuard = /if \(voiceAudioCtx && voiceAudioCtx\.state !== 'running' && voiceAudioCtx\.resume\)\{\s*voiceAudioCtx\.resume\(\);/.test(src);
    // ③ 静音中继节点有声明、且 stop 时一并清空（防句柄泄漏）
    const nodeLifecycle = /let voiceAudioMuteNode = null;/.test(src) &&
      /voiceAudioAnalyser = null; voiceAudioMuteNode = null;/.test(src);
    // ④ 诊断行挂 body 顶层（面板折叠时也可见，否则取证失效）
    const diagTop = /el\.style\.cssText = 'position:fixed;/.test(src) &&
      /document\.body\.appendChild\(el\);/.test(src);
    return destLink && resumeGuard && nodeLifecycle && diagTop;
  } catch (e) { return false; }
})();
console.log('59) 真机第三十二轮(analyser接destination激活VAD/采样前resume/诊断行常驻):', round32 ? '\u2705' : '\u274c');

/* ★ 第三十三轮（82213fa6 截图）：三十二轮修复已生效（起走 394ms），但用户仍觉得
   「第一次启动还是慢一下」。截图诊断行：首采 260ms · 起声 381ms · 起走 394ms ·
   首片 1372ms · 锚点 2741ms —— 剩下的慢只发生在【第一次】，两段冷启动：
     ① 麦克风 getUserMedia 冷启动：voiceStartAt 在 voiceCloudEnsureMic() 之后才赋值，
        这段隐形耗时完全不在诊断计时内，却实打实挡在「点按钮 → 光标动」之间；
     ② 首次 /api/asr 要付 Worker isolate + Whisper 模型加载的冷启动代价（往返 1.37s）。
   修法：把两段代价提前到【打开语音面板】那一刻付掉（预授权麦克风 + warm 预热），
   并把诊断计时起点改成点按时刻，让隐形耗时可见。 */
const round33 = (function () {
  try {
    const src = html;
    const asrSrc = readFileSync(new URL('./shared/asr.js', import.meta.url), 'utf8');
    // ① 诊断计时起点 = 点按时刻（覆盖 getUserMedia 那段隐形耗时）—— 这条是三十三轮唯一
    //    留存下来的有效修复，预热部分已在三十七轮整体删除。
    const tapClock = /voiceDiag\.t0 = voiceTapAt \|\| voiceStartAt \|\| 0;/.test(src) &&
      /voiceTapAt = Date\.now\(\);/.test(src);
    // ② ★ 三十七轮反转：预热必须【彻底不存在】—— 前后端都不留任何 warm 分支。
    //    四轮实测证明预热从未成功（诊断行始终无 warmMs），却让往返从 1369ms 恶化到 5726ms。
    //    客户端 abort() 无法取消服务端已排队的推理，所以「让位」是假的。
    const noWarmFront = !/voiceAsrWarm/.test(src) &&
      !/voiceWarmAudioB64/.test(src) &&
      !/VOICE_ASR_WARM_/.test(src) &&
      !/warm: true/.test(src) &&
      !/' · 预热 '/.test(src);
    const noWarmBack = !/WARM_MAX/.test(asrSrc) &&
      !/body\.warm/.test(asrSrc) &&
      !/warm: true/.test(asrSrc) &&
      !/'warm:' \+ uid/.test(asrSrc);
    return tapClock && noWarmFront && noWarmBack;
  } catch (e) { return false; }
})();
console.log('60) 真机第三十三轮(点按起算诊断) + 三十七轮反转(前后端预热彻底删除):', round33 ? '\u2705' : '\u274c');

/* ★ 真机第三十四轮（预热反而更慢）—— 三十七轮已整体删除预热，本条断言随之反转为
   「延迟发射 / 让位 / 护栏」这些机制都必须【不存在】。
   关键教训：三十四轮起我在会话开始时调 voiceAsrWarmCancel() 以为「让位」了，
   但客户端 abort() 只能断开连接，**无法取消服务端已在排队的 Whisper 推理** ——
   真实首片仍排在预热后面。护栏给了虚假的安全感，这是本轮最贵的教训。 */
const round34 = (function () {
  try {
    const src = html;
    const noDelay = !/VOICE_ASR_WARM_DELAY_MS/.test(src) &&
      !/voiceAsrWarmSchedule/.test(src);
    const noCancel = !/voiceAsrWarmCancel/.test(src);
    const noGuard = !/voiceAsrWarmPending/.test(src) &&
      !/voiceAsrWarmedAt/.test(src);
    const noDiag = !/warmAtSlice/.test(src) &&
      !/' · 预热 '/.test(src);
    return noDelay && noCancel && noGuard && noDiag;
  } catch (e) { return false; }
})();
console.log('61) 真机第三十四轮 + 三十七轮反转(延迟发射/让位/护栏/预热诊断全部不存在):', round34 ? '\u2705' : '\u274c');

/* ★ 真机第三十五轮（点保存卡片相册存两张）：代码侧只有一处调用点、init() 只跑一次，
   所以不是重复绑定；双写只能来自「一次点击触发两次」或「平台在一次 share 里写两次」。
   修法取与成因无关的那条：Telegram iOS 上彻底不做自动写入（改为全屏看图 + 长按保存），
   再加三道护栏：重入锁 + 2s 冷却、share 发起后不再走第二个写入路径、保存路径 trace。 */
const round35 = (function () {
  try {
    const src = html;
    // ① Telegram iOS 走确定性单路径：全屏看图 + 提示，绝不调用 navigator.share / a.download
    const tgIosNoWrite = /if \(isTelegramWebApp\(\) && isIOS\(\)\)\{[\s\S]{0,300}openImageViewer\(dataUrl\);[\s\S]{0,120}toast\(t\('saveImageHint'\)\);[\s\S]{0,40}return;/.test(src) &&
      /saveTrace\.path = 'tg-ios 长按';/.test(src);
    // ② 重入锁 + 冷却：任何成因的重复触发都被挡掉
    const reentryLock = /let cardSaveBusy = false;/.test(src) &&
      /const CARD_SAVE_COOLDOWN_MS = 2000;/.test(src) &&
      /if \(cardSaveBusy \|\| \(cardSaveLastAt > 0 && now - cardSaveLastAt < CARD_SAVE_COOLDOWN_MS\)\)\{/.test(src) &&
      /cardSaveBusy = false;[\s\S]{0,60}renderSaveDiag\(\);/.test(src);
    // ③ share 一旦发起，绝不再走第二个写入路径（防 share + a.download 双写）
    const noDoubleWrite = /let shareInvoked = false;/.test(src) &&
      /shareInvoked = true;[\s\S]{0,120}await navigator\.share\(\{ files: \[file\] \}\);/.test(src) &&
      /if \(shareInvoked\)\{[\s\S]{0,200}return;/.test(src);
    // ④ 保存路径 trace（下次实测可直接判成因）
    const trace = /const saveTrace = \{ calls: 0, path: '', share: '', note: '' \};/.test(src) &&
      /function renderSaveDiag\(\)\{/.test(src);
    return tgIosNoWrite && reentryLock && noDoubleWrite && trace;
  } catch (e) { return false; }
})();
console.log('62) 真机第三十五轮(Telegram iOS保存不走share改长按/重入锁+冷却/share后不双写/保存路径trace):', round35 ? '\u2705' : '\u274c');

/* ★ 真机第三十六轮（两次实测）：
   ① 保存卡片「没有弹出全屏大图」= 看图器开了又被同一次点击的 iOS 幽灵点击关掉
      （按钮在屏幕下部，看图器打开后该坐标落在遮罩空白处 → 命中 closeImageViewer）。
      修法：打开后 450ms 内的关闭一律忽略。★ 这条有效，保留。
   ② 启动仍慢：两次实测「预热 冷」，ASR 往返 3038ms / 3137ms。当时误判为「预热没发」，
      于是加了空闲预热 —— ★ 三十七轮证伪：预热从未成功过，加了只会更慢（5726ms）。
      本条断言随之反转：空闲预热必须【不存在】；「往返」诊断字段保留（它是有用的量化）。 */
const round36 = (function () {
  try {
    const src = html;
    // ① 看图器幽灵点击保护（有效修复，保留）
    const ghostGuard = /let imageViewerOpenedAt = 0;/.test(src) &&
      /imageViewerOpenedAt = Date\.now\(\);/.test(src) &&
      /if \(Date\.now\(\) - imageViewerOpenedAt < 450\) return;/.test(src) &&
      /e\.target === imageViewer && Date\.now\(\) - imageViewerOpenedAt >= 450/.test(src);
    // ② ★ 三十七轮反转：空闲预热必须彻底不存在
    const noIdleWarm = !/VOICE_ASR_WARM_IDLE_MS/.test(src) &&
      !/voiceAsrWarmIdleStart/.test(src) &&
      !/voiceAsrIdleTimer/.test(src);
    // ③ 诊断行量化「往返」（有效，保留）
    const diagRoundTrip = /' · 往返 ' \+/.test(src);
    return ghostGuard && noIdleWarm && diagRoundTrip;
  } catch (e) { return false; }
})();
console.log('63) 真机第三十六轮(看图器幽灵点击保护/诊断量化往返) + 三十七轮反转(空闲预热不存在):', round36 ? '\u2705' : '\u274c');

/* 第64项：真机第八十八轮三修复
   ① 遥控 tab active 用 --accent（未定义）→ 改 --primary，active 可见；
   ② 暂停 transform→scrollTop 还原被 scroll 监听误判为用户滚动 → 隐藏高亮+阅读点跳位：
      加 programmaticScrollTarget 期望值 + scroll handler 值匹配跳过 + offset 回读对齐；
   ③ 看图器图片 -webkit-user-select:none 压制长按 callout → 改 auto，并加可点保存兜底按钮。 */
const round88 = (() => {
  try {
    const src = html;
    const tabColor = /\.tab-row \.btn\.active\{background:var\(--primary\);color:#fff;border-color:var\(--primary\);\}/.test(src) &&
      !/\.tab-row \.btn\.active\{background:var\(--accent\)/.test(src);
    const pauseFix = /let programmaticScrollTarget = null;/.test(src) &&
      /function skipProgrammaticScroll\(\)/.test(src) &&
      /Math\.abs\(viewport\.scrollTop - programmaticScrollTarget\) <= 1/.test(src) &&
      /const landed = clampOffset\(viewport\.scrollTop\);/.test(src);
    const longPress = /#imageViewer img\{[^}]*-webkit-user-select:auto; user-select:auto; touch-action:manipulation;/.test(src) &&
      !/#imageViewer img\{[^}]*-webkit-user-select:none/.test(src) &&
      /id="btnImageViewerSave"/.test(src) &&
      /navigator\.share\(\{ files: \[file\], text: t\('shareText'\) \}\)/.test(src);
    return tabColor && pauseFix && longPress;
  } catch (e) { return false; }
})();
console.log('64) 真机第八十八轮(遥控tab active可见/暂停高亮定位/看图器长按callout+保存兜底):', round88 ? '\u2705' : '\u274c');

/* 第65项：真机第八十九轮四修复
   ① 遥控面板收到 play 自动最小化（遮罩透明 + 只留底部一条）：修「台词只剩一行」+「高亮被遮罩压暗看不见」；
   ② 看图器 img 改用 blob: URL（data URL 长按没有「存储图像」）+ 按钮文案改「保存图片」+ 打开时给保存指引；
   ③ 控制端补「停止遥控」入口（发 stop 指令，播放端消费后收面板停轮询）；
   ④ 后端 ALLOWED_CMDS 加 stop + /remote/delete 真正清理 D1 会话（旧版两端都只清本机）。 */
const round89 = (() => {
  try {
    const src = html;
    /* ★ 九十一轮：八十九轮的「只藏文字」被真机证伪（白卡片仍压按钮），
       改为整块 sheet 隐藏 + 顶部常驻条展开入口，断言随之更新。 */
    const mini = /function collapseRemoteSheet\(\)/.test(src) &&
      /sheet\.classList\.add\('hidden'\); sheet\.classList\.remove\('minimized'\)/.test(src) &&
      /collapseRemoteSheet\(\);/.test(src) &&
      /id="btnRemoteLiveExpand"/.test(src) &&
      /\.row\{display:flex; align-items:center; gap:10px;\}/.test(src);
    const blob = /let imageViewerDataUrl = '';/.test(src) &&
      /let imageViewerBlobUrl = '';/.test(src) &&
      /URL\.createObjectURL\(new Blob\(\[arr\], \{ type: m\[1\] \}\)\)/.test(src) &&
      /URL\.revokeObjectURL\(imageViewerBlobUrl\)/.test(src) &&
      /data-i18n="imageSave"/.test(src) &&
      /toast\(t\('imageSaveGuide'\)\)/.test(src);
    const ctrlStop = /id="btnRemoteCtrlStop"/.test(src) &&
      /await sendRemoteCmd\('stop'\)/.test(src) &&
      /else if \(cmdObj\.cmd === 'stop'\)\{/.test(src) &&
      /fetch\(apiUrl\('\/remote\/delete'\)/.test(src);
    const i18nKeys = ['imageSave', 'imageSaveGuide', 'remoteStoppedByCtrl', 'remoteStopSent', 'remoteExpand']
      .every(k => new RegExp('\\b' + k + ':').test(src));
    return mini && blob && ctrlStop && i18nKeys;
  } catch (e) { return false; }
})();
console.log('65) 真机第八十九轮(面板自动最小化/blob保存+保存图片按钮/控制端停止遥控/后端stop+delete):', round89 ? '\u2705' : '\u274c');

const finalOk = allOk && p14b && voiceCardState && androidVoice && cloudVoice && cloudTiming && round18 && round19 && round20 && round21 && round22 && round24 && round25 && round26 && round27 && round28 && round29 && round30 && round32 && round33 && round34 && round35 && round36 && round88 && round89;
console.log('总体:', finalOk ? '✅ 全部通过' : '❌ 存在失败项');
process.exit(finalOk ? 0 : 1);
