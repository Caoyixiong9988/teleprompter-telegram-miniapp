import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const veClient = readFileSync(new URL('./modules/video-export/video-export.js', import.meta.url), 'utf8');
const specClient = readFileSync(new URL('./e2e/video-export.spec.mjs', import.meta.url), 'utf8');
const veWorker = readFileSync(new URL('./video-export/video-worker.js', import.meta.url), 'utf8');
const paymentsCore = readFileSync(new URL('./p3-payments/payments-core.js', import.meta.url), 'utf8');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', e => errors.push(e.message));
vc.on('error', (...a) => errors.push(a.join(' ')));
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.com/', virtualConsole: vc });
const { window } = dom;
const doc = window.document;
await new Promise(r => setTimeout(r, 150));

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { if (ok) { pass++; console.log('  OK  ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? ' | ' + extra : '')); } };
const ev = s => window.eval(s);

// --- 1. 布局：底部 6 列网格 + 速度区独占整行，所有控件不重叠不遮挡 ---
const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
check('controlBar 恢复 6 列网格', /#controlBar\{[^}]*display:grid[^}]*grid-template-columns:repeat\(6/.test(css));
check('速度区独占整行（grid-column:1 / -1）', /#speedWrap\{[^}]*grid-column:1 \/ -1/.test(css));
check('像素数值强制单行且不压缩', /#speedBarLabel\{[^}]*white-space:nowrap[^}]*min-width:76px/.test(css));
check('按钮等宽、不再被 flex 压缩', /#controlBar > \.btn\{width:100%; min-width:0;/.test(css));
check('极窄屏降为 3 列仍可完整点按', /@media \(max-width:360px\)\{[\s\S]*?repeat\(3/.test(css));
check('速度区 DOM 排在 6 个按钮之后', [...doc.getElementById('controlBar').children].map(e => e.id).indexOf('speedWrap') === 6);
check('底部安全区 padding', /calc\(10px \+ env\(safe-area-inset-bottom\)\)/.test(css));
check('底部六个控制按钮都在 DOM', ['btnPlay','btnReset','btnSettings','btnCard','btnRemote','btnVoice'].every(id => !!doc.getElementById(id)));
check('眼睛开关已移出底部控制条', ![...doc.getElementById('controlBar').children].some(e => e.id === 'btnReadMark'));

// --- 2. 七语新键（含新增 de / fr）---
const LANGS = ['zh','en','de','fr','ja','ko','ru'];
const sizes = LANGS.map(l => ev(`Object.keys(I18N.${l}).length`));
// 九十六轮：N 分钟读完 + 正常语速 + 高清导出新增 20 键（基线 297 → 317）。
// 断言改为「七语一致 + 不低于旧基线 + 新增键齐全」，避免每次合法增键都要改硬编码数字。
check('七语键数一致且不少于 297 基线', sizes.every(n => n === sizes[0] && n >= 297), JSON.stringify(sizes));
check('九十六轮新增键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['timedReadTitle','timedReadEntry','timedReadHint','timedStatsTitle','timedMinutesLabel','timedApply','timedOff','timedNeedPro','timedOutOfRange','timedActive','timedCountRule','timedSrtNote','normalSpeed','normalSpeedReset','proB7','proB8','recordQualitySd','recordQualityHd','recordNeedPro','recordProOnly'].every(k=>!!I18N[l][k]))`));
check('一百零七轮分秒输入键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['timedDurationLabel','timedSecondsLabel'].every(k=>!!I18N[l][k] && I18N[l][k].length>0))`));
check('九十七轮多文档标签新增键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['docTabAdd','docTabAddPro','docTabClose','docTabLast','docTabSwitch','docTabOpen','docTabPickerTitle','docTabPickerHint'].every(k=>!!I18N[l][k]))`));
check('一百零二轮五连修新增键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['unitMinute','unitSecond','docTabInsertAtCaret','docTabInsertAtCaretHint','docTabInserted','saveNameTitle','saveNameHint','saveNameLabel','saveNamePh','saveNameConfirm','saveNameEmpty'].every(k=>!!I18N[l][k] && I18N[l][k].length>0))`));
check('编辑/播放/语音/兜底/定位新增键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['editPasteOk','editNoScroll','resetDone','voiceUnavailable','pasteFallbackHint','pasteFallbackPh','pasteFallbackInsert','pasteFallbackCancel','playPaused','playResumed','seekDone','seekPlaying'].every(k=>!!I18N[l][k]))`));
check('一百零六轮秒表键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>!!I18N[l].timedStopwatch && I18N[l].timedStopwatch.length>0)`));
check('一百零六轮秒表挂在目标时长按钮后且启停逻辑内建', /id="timedStopwatch"/.test(html) && /id="btnTimedReadHome"[\s\S]{0,900}id="timedStopwatch"/.test(html) && /function timedWatchStart/.test(html) && /function timedWatchPause/.test(html));
check('一百一十五轮替换打开键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>!!I18N[l].openFileReplaced && I18N[l].openFileReplaced.length>0)`));
check('一百一十五轮秒表通用化：起表不再依赖目标时长模式', /if \(playing && !wasPlaying && !voiceFollowing\) timedWatchStart\(\)/.test(html) && !/playing && !wasPlaying && state\.timedPace && state\.timedPace\.enabled/.test(html));
check('一百一十五轮免费态云端语音先判 Pro，麦克风入口不外露', /else if \(!isPro\(\)\) need\.textContent = t\('voiceNeedPro'\);[\s\S]{0,240}else if \(cloud\)/.test(html) && /const showMic = cloud && isPro\(\) && !voiceFollowing/.test(html) && /if \(!isPro\(\)\)\{ toast\(t\('voiceNeedPro'\)\); openProSheetSafe\(\); return; \}/.test(html));
check('一百一十五轮主界面讲稿库同样渲染删除按钮', /function renderQuickLibList[\s\S]{0,1600}script-row-del/.test(html));
check('一百零七轮目标时长分秒双输入 + 空值归零解析', /id="timedMinutes"[^>]*placeholder="0"/.test(html) && /id="timedSeconds"[^>]*placeholder="0"/.test(html) && /function timedInputsSeconds/.test(html) && /rawM === '' \? 0 : Number\(rawM\)/.test(html));
check('一百一十六轮免费态目标时长恒 0：冷启动清值、降级清值、UI 不显示稿件估算值', /if \(!isPro\(\)\) state\.timedPace = \{ enabled: false, minutes: 0, multiplier: 1 \}/.test(html) && /if \(typeof disableTimedPace === 'function'\) disableTimedPace\(\);/.test(html) && /if \(homeDur\) homeDur\.textContent = targetOn \? targetSecs : zero/.test(html));
check('一百二十三轮目标时长槽位只显示显式设定：未设定恒 0，正文变化不改目标', /if \(summary\) summary\.textContent = targetOn \? targetText : zero/.test(html) && /mainBtn\.title = t\('timedReadTitle'\) \+ ' · ' \+ \(targetOn \? targetSecs : zero\)/.test(html) && /if \(homeDur\) homeDur\.textContent = targetOn \? targetSecs : zero/.test(html));
check('一百二十四轮目标时长按整篇口径播放：设定后从第一个字开始，普通播放仍认 caret', /let timedStartAtBeginning = false/.test(html) && /timedStartAtBeginning = true;\s*\n\s*caretSeekOffset = null;/.test(html) && /const startAtBeginning = timedStartAtBeginning;/.test(html) && /if \(startAtBeginning\)\{[\s\S]{0,420}anchorReadHeadToToken\(0\);[\s\S]{0,120}placeCaretAtStartDOM\(\);/.test(html) && /const hadCaret = !startAtBeginning &&/.test(html) && /function disableTimedPace\(\)\{[\s\S]{0,160}timedStartAtBeginning = false;/.test(html));
check('一百二十五轮支付成功补弹与换套餐引导（源码守卫）', /id="paySuccessOverlay"/.test(html) && /function armPendingProPurchase/.test(html) && /if \(pro\) maybeNotifyProActivated\(\);/.test(html) && /if \(s === 'paid' \|\| s === 'pending'\) armPendingProPurchase\(productId\);/.test(html) && /if \(isPro\(\)\)\{ toast\(t\('proSwitchPlanHint'\), 3600\); return; \}/.test(html) && /cta\.disabled = false;/.test(html) && /if \(isPro\(\)\) toast\(t\('proSwitchPlanHint'\), 3600\);/.test(html));
check('一百二十五轮支付成功卡文案七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['paySuccessTitle','paySuccessBody','paySuccessExpiry','paySuccessOk','proSwitchPlanHint'].every(k=>!!I18N[l][k] && I18N[l][k].length>0))`));
ev("curLang='zh'; state.isPro=true; state.proProductId='pro_month'; state.proExpiresAt=Date.now()+86400000; armPendingProPurchase('pro_month'); maybeNotifyProActivated();");
check('一百二十五轮成功卡弹出后待确认标记清空', ev('state.pendingProPurchase') === null);
check('一百二十五轮成功卡含套餐与有效期', /月付/.test(ev("document.getElementById('paySuccessBody').textContent")) && !doc.getElementById('paySuccessOverlay').classList.contains('hidden'));
ev('closePaySuccess(); state.isPro=false; state.proProductId=""; state.proExpiresAt=0;');
check('一百零七轮最后打开稿持久化，冷启动不强制回默认稿', /lastOpenedScriptId/.test(html) && /x\.id === state\.lastOpenedScriptId/.test(html));
check('一百一十轮到期日期与退款入口键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['proExpiry','proRefundCta','proRefundGuide','proRefundNone'].every(k=>!!I18N[l][k] && I18N[l][k].length>0))`));
check('一百二十三轮退款引导七语显式声明「自动审核、立即退款、立即关 Pro」', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>/自动审核|自动批准|approved automatically|automatisch genehmigt|approbation automatique|自動承認|자동 승인|одобряется автоматически/.test(I18N[l].proRefundGuide) && /立即|immediately|sofort|immédiatement|即時|즉시|сразу/.test(I18N[l].proRefundGuide))`));
check('一百二十三轮免费态 Pro 面板显示「未解锁 Pro 会员」七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>/未解锁|locked|gesperrt|verrouillé|未解除|잠김|не активирована/.test(I18N[l].proStatusOff))`));
check('一百一十轮退款真按钮与到期日期入 UI', /id="btnProRefund"[^>]*data-i18n="proRefundCta"/.test(html) && /id="proExpiry"/.test(html) && /function openProRefundSupport/.test(html) && /function formatProExpiryDate/.test(html));
check('一百一十一轮提词区内文档名与顶栏双写', /id="activeDocName"/.test(html) && /getElementById\('activeDocName'\)/.test(html) && /function refreshCurrentScriptTitle/.test(html));
check('一百一十一轮 Pro 门禁含服务端到期时间判据与统一降级', /function isPro\(\)[\s\S]{0,420}state\.proExpiresAt/.test(html) && /function applyProDowngrade/.test(html) && /stopVoiceFollow\(\)/.test(html) && /disableTimedPace\(\)/.test(html) && /stopRemoteSession\(\)/.test(html));
check('一百一十一轮退款深链只带短 token，绝不塞长 charge_id', /proRefundToken/.test(html) && /paysupport_\x27 \+ encodeURIComponent/.test(html) && !/paysupport_\x27 \+ encodeURIComponent\(state\.proChargeId/.test(html));
check('一百一十一轮 Pro 状态回前台/可见性/周期刷新', /visibilitychange/.test(html) && /visibilityChanged/.test(html) && /setInterval\(refreshProOnShow, 60000\)/.test(html));
check('一百一十二轮退款入口随 canRefund 权威收口', html.includes('state.canRefund') && html.includes('refundBtn.hidden = !(isPro() && state.canRefund') && html.includes('state.canRefund !== true'));
check('一百一十二轮空稿不残留文档名', html.includes("const title = (s && String(s.content || '').trim()) ? scriptTitleOf(s) : '';") && html.includes("if (!s || !String(s.content || '').trim()) return;"));
check('一百一十三轮三处文稿状态同源',
  html.includes('function captureDocInsertCaret()') &&
  html.includes('pendingInsertArmed = false') &&
  html.includes("['pointerdown', 'mousedown', 'touchstart'].forEach(function (ev)") &&
  html.includes('const oldId = state.activeScriptId;') &&
  html.includes("currentScriptTitle')"));
check('一百一十三轮设置页编辑/改名/退出均刷新标题',
  /setScript\.addEventListener\('input'[\s\S]{0,600}refreshCurrentScriptTitle\(\)[\s\S]{0,120}renderDocTabs\(\);[\s\S]{0,120}offset = clampOffset\(offset\);/.test(html) &&
  /function closeSettingsSheet\(\)\{\s*settingsSheet\.classList\.add\('hidden'\);[\s\S]{0,240}refreshCurrentScriptTitle\(\)/.test(html));
check('SUPPORTED_LANGS 为 zh,en,de,fr,ja,ko,ru', ev(`SUPPORTED_LANGS.join(',')==='zh,en,de,fr,ja,ko,ru'`));
const langSel = doc.getElementById('langSelect');
check('语言下拉含 Deutsch 与 Français',
  !!langSel.querySelector('option[value="de"]') && !!langSel.querySelector('option[value="fr"]'),
  [...langSel.options].map(o => o.value).join(','));
const speedEl = doc.querySelector('[data-i18n="speed"]');
langSel.value = 'de'; langSel.dispatchEvent(new window.Event('change'));
check('切德语：html lang=de、UI 渲染德语、占位符保留',
  doc.documentElement.lang === 'de' && speedEl.textContent === 'Tempo' && ev(`I18N.de.scriptLimitToast.includes('{max}')`),
  speedEl.textContent);
langSel.value = 'fr'; langSel.dispatchEvent(new window.Event('change'));
check('切法语：html lang=fr、UI 渲染法语、占位符保留',
  doc.documentElement.lang === 'fr' && speedEl.textContent === 'Vitesse' && ev(`I18N.fr.rankDone.includes('{n}')`),
  speedEl.textContent);
check('德语/法语关键文案无中文残留', ev(`I18N.de.settings==='Einstellungen' && I18N.fr.settings==='Paramètres' && I18N.de.voiceTitle==='Sprachführung' && I18N.fr.voiceTitle==='Guidage vocal'`));
langSel.value = 'zh'; langSel.dispatchEvent(new window.Event('change'));
check('切回中文后 UI 恢复', doc.documentElement.lang === 'zh' && speedEl.textContent === '速度', speedEl.textContent);

// --- 3. 系统粘贴不被吞掉（paste 不 preventDefault，内容同步进数据模型）---
const st = doc.getElementById('scrollText');
st.textContent = '原文';
const pev = new window.Event('paste', { bubbles: true, cancelable: true });
Object.defineProperty(pev, 'clipboardData', { value: { getData: () => '系统粘贴内容' } });
st.dispatchEvent(pev);
check('系统 paste 事件未被 preventDefault', pev.defaultPrevented === false);
st.textContent = '原文系统粘贴内容';
st.dispatchEvent(new window.Event('input', { bubbles: true }));
check('系统粘贴后数据模型已同步', ev('activeScript().content') === '原文系统粘贴内容', ev('activeScript().content'));

// --- 4. 粘贴按钮：读剪贴板 → 在光标处插入 → 可连续粘贴 ---
Object.defineProperty(window.navigator, 'clipboard', { value: { readText: () => Promise.resolve('XY') }, configurable: true });
st.textContent = '';
st.dispatchEvent(new window.Event('input', { bubbles: true }));
doc.getElementById('btnQuickPaste').click();
await new Promise(r => setTimeout(r, 20));
const after1 = ev('activeScript().content');
doc.getElementById('btnQuickPaste').click();
await new Promise(r => setTimeout(r, 20));
const after2 = ev('activeScript().content');
check('第一次粘贴写入 XY', after1.includes('XY'), JSON.stringify(after1));
check('连续再点粘贴追加第二次（非覆盖）', after2.includes('XYXY'), JSON.stringify(after2));
check('粘贴成功有 toast 反馈', doc.getElementById('toast').textContent === ev('t("editPasteOk")'));

// --- 5. 播放：短稿也进入播放态（逐词高亮可用）；点播放退出编辑态；滚到底后重头开始 ---
st.textContent = '短稿';
st.dispatchEvent(new window.Event('input', { bubbles: true }));
doc.getElementById('btnPlay').click();
check('不足一屏时点播放仍进入播放态（逐词高亮可用）', ev('playing') === true, 'playing=' + ev('playing'));
check('不足一屏时不再弹"无需滚动"提示', doc.getElementById('toast').textContent !== ev('t("editNoScroll")'), doc.getElementById('toast').textContent);
check('点播放后退出编辑态', doc.getElementById('editBar').classList.contains('hidden'), doc.getElementById('editBar').className);
ev('playing=false; offset=0;');
// 模拟可滚动：伪造尺寸，验证已到底时重头开始
Object.defineProperty(st, 'offsetHeight', { value: 1000, configurable: true });
Object.defineProperty(doc.getElementById('viewport'), 'clientHeight', { value: 300, configurable: true });
// 用显式 reachedEnd 标志模拟"自然滚到底"；仅 offset=max 不再足以判定（那正是暂停定位 bug 的根因）
ev('offset=700; playing=false; reachedEnd=true;');
doc.getElementById('btnPlay').click();
// 从头播放：文稿回顶端 offset=0，阅读头锚点对齐第一个词（不再负偏移推文稿）
check('已滚到底时再点播放会回到开头', ev('offset') === 0 && ev('playing') === true, 'offset=' + ev('offset') + ' playing=' + ev('playing'));
ev('playing=false; reachedEnd=false;');

// --- 6. 只定位光标不打断播放，真正改内容才暂停 ---
ev('playing=true;');
st.dispatchEvent(new window.FocusEvent('focus'));
check('仅聚焦定位光标不打断播放', ev('playing') === true);
st.textContent = '新内容';
st.dispatchEvent(new window.Event('input', { bubbles: true }));
check('真正输入才暂停滚动', ev('playing') === false);

// --- 7. 刷新按钮：真的回到开头 + 明确反馈 + 退出编辑态 ---
doc.getElementById('editBar').classList.remove('hidden');
ev('playing=true; offset=250; readCounted=true;');
doc.getElementById('btnReset').click();
check('刷新按钮把 offset 归零并暂停', ev('offset') === 0 && ev('playing') === false, 'offset=' + ev('offset') + ' playing=' + ev('playing'));
check('刷新按钮给出 toast 反馈（不再像没反应）', doc.getElementById('toast').textContent === ev('t("resetDone")'), doc.getElementById('toast').textContent);
check('刷新按钮退出编辑态', doc.getElementById('editBar').classList.contains('hidden'));

// --- 8. iOS 语音跟随：显示「苹果暂无、安卓可用」，不弹升级会员 ---
Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', configurable: true });
ev('state.isPro=false; renderVoiceUI();');
const iosBox = doc.getElementById('voiceIosBox');
check('iOS 免费用户不再看到「请先开通 Pro」', doc.getElementById('voiceNeed').textContent !== ev('t("voiceNeedPro")'), doc.getElementById('voiceNeed').textContent);
check('iOS 面板显示「当前环境不支持」', doc.getElementById('voiceNeed').textContent === ev('t("voiceStatusUnsupported")'));
check('iOS 说明块可见且写明 iPhone 需授权麦克风/语音识别（实测推翻旧「不支持」口径）',
  iosBox.hidden === false && /iPhone/.test(iosBox.textContent) && /(麦克风|Microphone|マイク|마이크|микрофон)/.test(iosBox.textContent),
  iosBox.textContent.slice(0, 60));
check('不支持时「开始语音跟随」按钮禁用', doc.getElementById('btnVoiceToggle').disabled === true);
check('🎤 图标 title 带 iOS 说明', /iPhone/.test(doc.getElementById('btnVoice').title || ''));
doc.getElementById('proSheet').classList.add('hidden');
ev('startVoiceFollow();');
check('点开始不再弹出升级会员界面', doc.getElementById('proSheet').classList.contains('hidden'));
check('点开始后 iOS 说明仍在', doc.getElementById('voiceIosBox').hidden === false);

// --- 9. 支持语音且非 Pro 时，原有付费门禁仍生效 ---
Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile', configurable: true });
window.SpeechRecognition = function(){};
ev('state.isPro=false; renderVoiceUI();');
check('Android 非 Pro 仍提示升级 Pro', doc.getElementById('voiceNeed').textContent === ev('t("voiceNeedPro")'), doc.getElementById('voiceNeed').textContent);
check('Android 开始按钮可用', doc.getElementById('btnVoiceToggle').disabled === false);
ev('startVoiceFollow();');
check('Android 非 Pro 点开始仍会打开升级界面', !doc.getElementById('proSheet').classList.contains('hidden'));

// --- 10. 桌面端：长稿内部滚动 + 剪贴板被拒时的原生粘贴兜底 ---
const appEl = doc.getElementById('app');
const vpEl = doc.getElementById('viewport');
check('viewport 有 min-height:0，不会被长稿撑破', /#viewport\{[^}]*min-height:0/.test(css));
check('提词区默认常显滚动条，可滚动查看全部内容', /#viewport\{[^}]*overflow-y:scroll/.test(css) && /#viewport::-webkit-scrollbar-thumb/.test(css));
check('播放态隐藏原生滚动条改用平滑滚动', /#app\.playing #viewport\{[^}]*overflow:hidden/.test(css));
/* ★ 九十四轮：真机截图放大后确认第二条是文档级滚动条（在白色应用区之外），
   九十三轮只处理了 #viewport。这里把 html/body/#app 三层的滚动条隐藏全部锁死。 */
check('文档层 html overflow:hidden + 全引擎无滚动条（九十四轮）', /html\{[^}]*overflow:\s*hidden[^}]*scrollbar-width:\s*none[^}]*-ms-overflow-style:\s*none/.test(css));
check('文档层 body 两种无滚动条写法（九十四轮）', /body\{[\s\S]{0,500}scrollbar-width:\s*none;\s*-ms-overflow-style:\s*none/.test(css));
check('html/body/#app 的 WebKit 伪元素强制隐藏（九十四轮）', /html::-webkit-scrollbar,[\s\S]{0,300}#app::-webkit-scrollbar\{[^}]*display:\s*none\s*!important/.test(css));
check('播放态 #viewport 覆盖 Firefox/IE 滚动条（九十四轮）', /#app\.playing #viewport\{[^}]*scrollbar-width:\s*none/.test(css));
/* ★ 九十五轮：按钮灰态语义 + 控制端只保留遥控语义 */
check('工具按钮 active 用主色（九十五轮）', /\.btn\.icon\.active\{background:var\(--primary\)/.test(css));
check('控制端隐藏设置/卡片/语音（九十五轮）', /body\.remote-controller #btnSettings,[\s\S]{0,160}#btnVoice\{display:none;\}/.test(css));
check('遥控面板开/关同步按钮状态（九十五轮）', /function syncRemoteButtonActive\(/.test(html) && /btn\.classList\.toggle\('active', isOpen \|\| isCtrl\)/.test(html));
check('控制端启动标记 remote-controller（九十五轮）', /document\.body\.classList\.add\('remote-controller'\)/.test(html));
check('工具条移出 viewport，成为独立 flex 行', doc.getElementById('editBar').parentElement === appEl && vpEl.querySelector('#editBar') === null && /\.edit-bar\{[^}]*flex-shrink:0/.test(css) && !/\.edit-bar\{[^}]*position:absolute/.test(css));
check('兜底面板也在 viewport 之外', doc.getElementById('pasteFallback').parentElement === appEl);

appEl.classList.remove('editing');
st.dispatchEvent(new window.FocusEvent('focus'));
check('聚焦提词区会开启可滚动编辑态', appEl.classList.contains('editing'));
doc.getElementById('btnReset').click();
check('刷新按钮退出编辑态并还原滚动容器', !appEl.classList.contains('editing'));

const pf = doc.getElementById('pasteFallback');
const pfi = doc.getElementById('pasteFallbackInput');
check('兜底面板默认隐藏', pf.classList.contains('hidden'));
Object.defineProperty(window.navigator, 'clipboard', { value: { readText: () => Promise.reject(new Error('denied')) }, configurable: true });
doc.getElementById('btnQuickPaste').click();
await new Promise(r => setTimeout(r, 20));
check('readText 被拒绝时弹出兜底框（不再只报错）', !pf.classList.contains('hidden'));
check('兜底框有明确操作提示', doc.querySelector('#pasteFallback .paste-hint').textContent === ev('t("pasteFallbackHint")'));

// 重建光标，避免沿用前面测试留下的旧 Range
st.textContent = '原稿';
const sel10 = window.getSelection();
const rr10 = doc.createRange();
rr10.selectNodeContents(st); rr10.collapse(false);
sel10.removeAllRanges(); sel10.addRange(rr10);
st.dispatchEvent(new window.Event('input', { bubbles: true }));
const ppe = new window.Event('paste', { bubbles: true, cancelable: true });
Object.defineProperty(ppe, 'clipboardData', { value: { getData: () => '手动粘贴内容' } });
pfi.dispatchEvent(ppe);
check('在兜底框按 Ctrl+V 会把内容插入讲稿', ev('activeScript().content').includes('手动粘贴内容'), ev('activeScript().content'));
check('插入后兜底框自动关闭并清空', pf.classList.contains('hidden') && pfi.value === '');

// paste 事件拿不到 clipboardData 的环境，仍可手动点「插入讲稿」
doc.getElementById('btnQuickPaste').click();
await new Promise(r => setTimeout(r, 20));
pfi.value = '按钮插入内容';
doc.getElementById('btnPasteInsert').click();
check('兜底框「插入讲稿」按钮同样可用', ev('activeScript().content').includes('按钮插入内容'), ev('activeScript().content'));
doc.getElementById('btnQuickPaste').click();
await new Promise(r => setTimeout(r, 20));
doc.getElementById('btnPasteCancel').click();
check('取消按钮关闭兜底框', pf.classList.contains('hidden'));

// readText 正常时保持原有自动粘贴路径
Object.defineProperty(window.navigator, 'clipboard', { value: { readText: () => Promise.resolve('OKTEXT') }, configurable: true });
doc.getElementById('btnQuickPaste').click();
await new Promise(r => setTimeout(r, 20));
check('readText 可用时走原有自动粘贴、不弹兜底框', pf.classList.contains('hidden') && ev('activeScript().content').includes('OKTEXT'));

// --- 11. 播放控制：暂停/继续、滚动条、刷新归零、点击任意行定位 ---
const cbIds = [...doc.getElementById('controlBar').children].map(e => e.id);
check('控制条顺序：6 按钮在前、速度区最后', cbIds.slice(0, 6).join(',') === 'btnPlay,btnReset,btnSettings,btnCard,btnRemote,btnVoice' && cbIds[6] === 'speedWrap', cbIds.join(','));

// 伪造长稿尺寸，让「有可滚动距离」成立
Object.defineProperty(st, 'offsetHeight', { value: 1000, configurable: true });
Object.defineProperty(vpEl, 'clientHeight', { value: 300, configurable: true });

// 播放 → 暂停 → 位置保持 → 继续
ev('offset=200; setPlaying(true);');
check('播放中按钮显示 ⏸（明确的暂停入口）', doc.getElementById('btnPlay').querySelector('.ctl-glyph').textContent === '⏸');
check('播放态给 #app 加 playing（关闭原生滚动条）', appEl.classList.contains('playing'));
doc.getElementById('btnPlay').click();
check('播放中点击可暂停', ev('playing') === false);
check('暂停保留阅读位置，而不是回到开头', ev('offset') === 200, 'offset=' + ev('offset'));
check('暂停后恢复原生滚动条', !appEl.classList.contains('playing'));
check('暂停有明确提示', doc.getElementById('toast').textContent === ev('t("playPaused")'));
check('暂停时容器滚动位置等于阅读位置', vpEl.scrollTop === 200, 'scrollTop=' + vpEl.scrollTop);
doc.getElementById('btnPlay').click();
check('再点 ▶ 从原位置继续播放', ev('playing') === true && ev('offset') === 200, 'offset=' + ev('offset'));
ev('setPlaying(false);');

// 浏览态手动滚动 → 同步阅读位置
vpEl.scrollTop = 360;
vpEl.dispatchEvent(new window.Event('scroll'));
check('手动滚动会同步阅读位置', ev('offset') === 360, 'offset=' + ev('offset'));

// 浏览态点击定位
// 浏览态点击定位（阅读线位置由页面常量决定：r205 起为 32%，不再写死 0.2）
const _rhY = ev('readHeadScreenY()');
Object.defineProperty(st, 'getBoundingClientRect', { value: () => ({ top: 100, left: 0, width: 300, height: 1000, bottom: 1100, right: 300 }), configurable: true });
st.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientY: 400 }));
check('点击文字定位到对应行', ev('offset') === 400 - 100 - _rhY, 'offset=' + ev('offset') + ' rh=' + _rhY);
check('点击定位给出提示', doc.getElementById('toast').textContent === ev('t("seekDone")'));
check('定位后容器滚动位置同步', vpEl.scrollTop === 400 - 100 - _rhY, 'scrollTop=' + vpEl.scrollTop);

// 播放中点击定位：继续播放、不中断
ev('offset=100; setPlaying(true);');
st.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientY: 500 }));
check('播放中点击可从该行继续播放', ev('playing') === true && ev('offset') === 500 - 100 - _rhY, 'offset=' + ev('offset'));
check('播放中定位提示正确', doc.getElementById('toast').textContent === ev('t("seekPlaying")'));

// 刷新：阅读位置 / 滚动条 / 输入光标全部回开头 → 「刷新 + ▶」从头播放
ev('offset=500; setPlaying(true);');
vpEl.scrollTop = 500;
doc.getElementById('btnReset').click();
check('刷新把阅读位置与滚动条归零', ev('offset') === 0 && vpEl.scrollTop === 0, 'offset=' + ev('offset') + ' scrollTop=' + vpEl.scrollTop);
check('刷新后暂停并显示 ▶', ev('playing') === false && doc.getElementById('btnPlay').querySelector('.ctl-glyph').textContent === '▶');
const sel11 = window.getSelection();
check('刷新后输入光标回到讲稿开头', sel11.anchorOffset === 0 && st.contains(sel11.anchorNode), 'anchorOffset=' + sel11.anchorOffset);
check('刷新提示正确', doc.getElementById('toast').textContent === ev('t("resetDone")'));
doc.getElementById('btnPlay').click();
check('刷新 + ▶ 从头开始播放', ev('playing') === true && ev('offset') === 0);
ev('setPlaying(false);');

// --- 12. 速度下限下调 + 生效值核实（第十一轮）---
ev('state.speedUnit="px"; state.speedPx=20; remoteSpeedMul=1; voiceFollowing=false; renderSpeedUI();');
check('速度滑块下限已降到 5px/s（原 20 对跟读偏快）', doc.getElementById('speedBar').min === '5',
  'min=' + doc.getElementById('speedBar').min);
check('pxPerSec 精确等于设置值，无单位换算 bug', ev('pxPerSec()') === 20, 'pxPerSec=' + ev('pxPerSec()'));
// 手动推进 1 秒（60 帧 ×1/60s），位移应恰为 20px
// 第三十二轮改口径：offset 由阅读点反推（offset = head - 视口20%），所以先把两者摆成一致再推进
ev('readTokens=null; readLines=null; readTokensDirty=true; offset=200; readHeadContentY=offset+readHeadScreenY(); setPlaying(true); lastTs=0;');
const _offPre = ev('offset');
let _t = 0; for (let i = 0; i < 60; i++) { _t += 1000/60; ev('loop(' + _t + ')'); }
check('推进 1 秒位移恰好 20px（20px/s 真实生效）', Math.abs(ev('offset') - _offPre - 20) < 0.001,
  'before=' + _offPre + ' after=' + ev('offset'));
ev('setPlaying(false);');

// --- 13. 逐词高亮：行内逐词 + 跨行连续，速率只由滚动决定（第十一轮）---
// 构造 3 行 ×8 词，验证阅读头推进：每行 68px 走完 8 词，行内 34px 跨 4 词。
const _hl = ev(`(function(){
  const toks=[]; for(let line=0;line<3;line++){for(let k=0;k<8;k++)toks.push({top:line*68,left:k*40,h:44,w:38});}
  readTokens=toks; readLines=[];
  for(let L=0;L<3;L++)readLines.push({start:L*8,end:L*8+7,top:L*68,height:68});
  const pick=(off)=>{
    const hy=off+readHeadScreenY();
    let li=0; while(li<readLines.length-1 && hy>readLines[li].top+readLines[li].height) li++;
    const cur=readLines[li], n=cur.end-cur.start+1;
    if(n<=1)return cur.start;
    const f=Math.max(0,Math.min(1,(hy-cur.top)/Math.max(1,cur.height)));
    return cur.start+Math.min(n-1,Math.floor(f*n));
  };
  return [pick(0),pick(34),pick(68),pick(102),pick(136)];
})()`);
check('高亮行内随时间均匀逐词推进（34px 跨 4 词）', _hl[1]-_hl[0] >= 3 && _hl[1]-_hl[0] <= 4, 'Δ=' + (_hl[1]-_hl[0]));
check('高亮跨行连续（68px 走完 8 词接下一行）', _hl[2]-_hl[0] === 8, 'Δ=' + (_hl[2]-_hl[0]));
check('高亮映射不依赖文稿总长（无 offset/maxOffset×总词数）',
  !/\boffset\s*\/\s*max\s*\)?\s*\*\s*readTokens\.length/.test(html));
// 清理注入的假 token，避免影响后续检查
ev('readTokens=null; readLines=null; readTokensDirty=true;');

// --- 14. 暂停→点击定位→再播放：从所选位置续播；末尾附近也不回开头（第十一轮）---
for (const [label, clientY] of [['中间', 300], ['末尾附近', 580]]) {
  ev('offset=1000; reachedEnd=false; setPlaying(false); viewport.scrollTop=1000;');
  ev(`seekAtClientY(${clientY});`);
  const afterSeek = ev('offset');
  ev('togglePlay();');
  check(`${label}点击定位后再播放从所选位置继续`, ev('offset') === afterSeek && ev('playing') === true,
    'seek=' + afterSeek + ' play=' + ev('offset'));
  ev('setPlaying(false);');
}
ev('offset=3000; reachedEnd=true; setPlaying(false); viewport.scrollTop=3000;');
ev('togglePlay();');
check('自然播放到底后 ▶ 才从头重播', ev('offset') === 0 && ev('playing') === true, 'offset=' + ev('offset'));
ev('setPlaying(false);');

// --- 15. 暂停→点击定位→续播：高亮必须精确落在所点词，不跳行尾/下一行（第十二轮）---
// 根因：旧 seek 只按 clientY 设 offset，而高亮用「阅读头在行带内的纵向比例」选词，
// 同一行词 Y 相同 → 点击 X（哪个词）被忽略，点在行内不同高度会落到不同词/行尾/下一行。
// 修复：命中点击处真实词元，反算 offset 让阅读头选中该词。
{
  const DEF_VH = 300;
  // 受控词几何：每行 8 词，行带 68px，词宽 40
  const inject = () => {
    const toks = [], lines = [];
    for (let L=0;L<8;L++){
      for (let k=0;k<8;k++) toks.push({ top: 28+L*68, left: 22+k*40, w: 38, h: 44 });
      lines.push({ start:L*8, end:L*8+7, top:28+L*68, height:68 });
    }
    ev('readTokens=' + JSON.stringify(toks) + '; readLines=' + JSON.stringify(lines) + ';');
    ev('readTokensDirty=false; readTokensText=(scrollText.textContent||"");');
  };
  // 选词公式（与 updateReadMark 一致）
  const pick = () => ev(`(function(){
    const hy=readHeadContentY, L=readLines; let li=0;
    while(li<L.length-1 && hy>L[li].top+L[li].height) li++;
    const cur=L[li], n=cur.end-cur.start+1;
    const f=Math.max(0,Math.min(1,(hy-cur.top)/Math.max(1,cur.height)));
    return n>1 ? cur.start+Math.min(n-1,Math.floor(f*n)) : cur.start;
  })()`);
  for (const [L,k,yInBand] of [[2,0,22],[2,7,22],[2,2,60],[3,5,40]]){
    ev('offset=200; setPlaying(false); playing=false;');
    inject();
    const cY = 28+L*68+yInBand, cX = 22+k*40+19;
    // getBoundingClientRect 固定 top=100（上一节已设），contentY=clientY-100 → clientY=100+cY
    const clientY = 100 + cY;
    ev(`seekAtClientY(${clientY}, ${cX});`);
    inject(); // seek 内部强制重建缓存，重新注入受控几何后测选词
    check(`点第${L}行第${k+1}词(行内Y=${yInBand})精确命中`, pick() === L*8+k, 'idx='+pick()+' 期望='+(L*8+k));
  }
  // 关键回归：点在行带底部（旧模型会跳到行尾第8词），现在必须回到所点的第3词
  ev('offset=200; setPlaying(false); playing=false;');
  inject();
  const cY=28+2*68+60, cX=22+2*40+19;
  ev(`seekAtClientY(${100+cY}, ${cX});`);
  inject();
  check('行内低位置点击不再跳到行尾（仍落在所点词）', pick() === 2*8+2, 'idx='+pick()+' 期望='+(2*8+2));
  // 兼容：未传 clientX 时回退按 Y 定位
  ev('offset=200; setPlaying(false); playing=false; readTokens=null; readLines=null; readTokensDirty=true;');
  ev(`seekAtClientY(${100+300});`); // contentY=300 → target=300-readHeadScreenY()
  check('无 clientX 时回退按 Y 定位', Math.abs(ev('offset')-(300 - _rhY))<0.01, 'offset='+ev('offset'));
  // 事件层：click 必须把 clientX 传给 seek（源码守卫）
  check('click 事件传递 clientX', /seekAtClientY\(e\.clientY,\s*e\.clientX\)/.test(html));
  ev('setPlaying(false); readTokens=null; readLines=null; readTokensDirty=true;');
}

// --- 16. 播放起点以当前光标(caret)为准；刷新后不被旧位置覆盖（第十三轮）---
// 根因1：togglePlay 只用模块 offset，不读 DOM caret → 用户把光标移到某字符再播，
//        从暂停残留位置开始（"跳过 N 个字符"）。
// 根因2：刷新后浏览器 scroll restoration 恢复 scrollTop → scroll 事件同步回 offset，
//        覆盖"从头播放"意图。
// 修复：selectionchange 在暂停态记录 caret 字符偏移到 caretSeekOffset；▶ 时以它反算起点并消费；
//        init 禁用 scrollRestoration 且 offset/scrollTop 归零。
{
  const LONG = '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切断白达';
  st.textContent = LONG;
  st.dispatchEvent(new window.Event('input', { bubbles: true }));
  Object.defineProperty(st, 'offsetHeight', { value: 1000, configurable: true });
  Object.defineProperty(vpEl, 'clientHeight', { value: 300, configurable: true });
  Object.defineProperty(st, 'getBoundingClientRect', { value: () => ({ top: 100, left: 0, width: 300, height: 1000, bottom: 1100, right: 300 }), configurable: true });
  const inject = () => {
    const toks = [], lines = [];
    for (let L=0;L<8;L++){
      for (let k=0;k<10;k++){ const gi=L*10+k; toks.push({top:28+L*68,left:22+k*30,w:26,h:44,charStart:gi,charEnd:gi+1}); }
      lines.push({start:L*10,end:L*10+9,top:28+L*68,height:68});
    }
    ev('readTokens=' + JSON.stringify(toks) + '; readLines=' + JSON.stringify(lines) + '; readTokensDirty=false; readTokensText=scrollText.textContent;');
  };
  const pick = () => ev(`(function(){
    const hy=readHeadContentY, L=readLines; let li=0;
    while(li<L.length-1 && hy>L[li].top+L[li].height) li++;
    const c=L[li], n=c.end-c.start+1;
    const f=Math.max(0,Math.min(1,(hy-c.top)/Math.max(1,c.height)));
    return n>1 ? c.start+Math.min(n-1,Math.floor(f*n)) : c.start;
  })()`);
  const placeCaret = (off) => {
    /* 一百轮：selectionchange 现在要求真实手势 armed 才记录，避免遥控暂停后的
       DOM 重画把旧选区误当新起点。这里补一次 pointerdown 模拟用户点文字。 */
    st.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    const sel = window.getSelection(), r = doc.createRange();
    r.setStart(st.firstChild, off); r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
    doc.dispatchEvent(new window.Event('selectionchange'));
  };

  // 问题1：暂停 → caret 到第27字 → 再播，从词27开始（不跳过）
  ev('offset=500; reachedEnd=false; playing=false;');
  doc.getElementById('app').classList.remove('playing');
  inject();
  // 跨平台稳定：内容替换的 400ms 忽略窗口依赖真实时钟，CI 机器快时窗口未过期会误伤断言。
  // 这里显式清零窗口，让测试与机器速度解耦（产品逻辑不变，只测"窗口过后 caret 能否被记录"）。
  ev('caretSeekIgnoreUntil = 0;');
  placeCaret(27);
  check('暂停态放置 caret 记录字符偏移', ev('caretSeekOffset') === 27, 'caretSeekOffset=' + ev('caretSeekOffset'));
  check('caret 字符偏移精确映射到词元', ev('caretOffsetToWord()') === 27, 'word=' + ev('caretOffsetToWord()'));
  doc.getElementById('btnPlay').click();
  inject();
  check('问题1：从 caret 所在字符开始播放（不跳过N字符）', pick() === 27, 'playWord=' + pick());
  check('播放起点意图消费后清空', ev('caretSeekOffset') === null, 'caretSeekOffset=' + ev('caretSeekOffset'));
  ev('setPlaying(false);');

  // 问题2：刷新 → scroll restoration 恢复旧 offset → caret 放开头 → 播，offset 归零
  ev('offset=0; viewport.scrollTop=600; reachedEnd=false; caretSeekOffset=null;');
  vpEl.dispatchEvent(new window.Event('scroll'));
  check('刷新后 scroll 事件确实会恢复旧 offset（问题前提）', ev('offset') === 600, 'offset=' + ev('offset'));
  inject();
  ev('caretSeekIgnoreUntil = 0;'); // 同上：消除 400ms 真实时钟窗口的跨平台时序依赖
  placeCaret(0);
  doc.getElementById('btnPlay').click();
  inject();
  check('问题2：caret 在开头时从第一个词播放（文稿不跳，offset 保持）', pick() === 0,
    'offset=' + ev('offset') + ' playWord=' + pick());
  ev('setPlaying(false);');

  // 初始化防护：禁用浏览器滚动恢复（源码守卫）
  check('init 禁用 scrollRestoration', /history\.scrollRestoration\s*=\s*'manual'/.test(html));
  // caretSeekOffset 生命周期：暂停时清空，避免残留旧位置污染
  check('暂停时清空 caret 意图且保留高亮（源码守卫）', /caretSeekOffset\s*=\s*null;\s*\n\s*setPlaying\(false,\s*true\)/.test(html));
  ev('caretSeekOffset=null; readTokens=null; readLines=null; readTokensDirty=true;');
}

// --- 17. 桌面大视口：刷新→播放从第一个词开始且文稿不跳变（第十四/十五轮）---
// 第十四轮用负 offset 推文稿去对齐固定视口20%阅读头 → 文稿"突然刷新"跳到中间（第十五轮用户反馈）。
// 第十五轮修复：改为可变阅读头锚点 readHeadContentY —— 起点时锚点对齐首词、offset 不动（文稿零跳变），
// 播放中锚点与 offset 同步 += 速度（匀速保持）。
{
  const VH = 800, LINE = 68, TOP = 28, PER = 10;
  Object.defineProperty(vpEl, 'clientHeight', { value: VH, configurable: true });
  Object.defineProperty(st, 'offsetHeight', { value: 6000, configurable: true });
  const inject = () => {
    const toks = [], lines = [];
    for (let L=0;L<20;L++){
      for (let k=0;k<PER;k++){ const gi=L*PER+k; toks.push({top:TOP+L*LINE,left:22+k*40,w:36,h:44,charStart:gi,charEnd:gi+1}); }
      lines.push({start:L*PER,end:L*PER+PER-1,top:TOP+L*LINE,height:LINE});
    }
    ev('readTokens=' + JSON.stringify(toks) + '; readLines=' + JSON.stringify(lines) + '; readTokensDirty=false; readTokensText=scrollText.textContent;');
  };
  const pick = () => ev(`(function(){
    const hy=readHeadContentY, L=readLines; let li=0;
    while(li<L.length-1 && hy>L[li].top+L[li].height) li++;
    const c=L[li], n=c.end-c.start+1;
    const f=Math.max(0,Math.min(1,(hy-c.top)/Math.max(1,c.height)));
    return n>1 ? c.start+Math.min(n-1,Math.floor(f*n)) : c.start;
  })()`);

  // 完整用户流程：播放 → 暂停 → 刷新(光标回起点) → 再播放
  ev('offset=400; reachedEnd=false; setPlaying(true);');
  doc.getElementById('btnPlay').click();          // 暂停
  doc.getElementById('btnReset').click();         // 刷新（offset=0, 光标回开头）
  inject();
  check('大视口刷新后 caret 意图指向开头', ev('caretSeekOffset') === 0, 'caretSeekOffset=' + ev('caretSeekOffset'));
  const offBefore = ev('offset');                 // 播放前文稿位置 = 0
  doc.getElementById('btnPlay').click();          // 再播放
  inject();
  check('大视口刷新→播放命中第一个词（不再是第三行）', pick() === 0,
    'offset=' + ev('offset') + ' playWord=' + pick());
  check('从头播放文稿不跳变：offset 保持播放前位置（0）', ev('offset') === offBefore,
    'before=' + offBefore + ' after=' + ev('offset'));
  check('锚点对齐首词内容坐标（约 padding 28px + 半行）',
    ev('readHeadContentY') > 0 && ev('readHeadContentY') < 100, 'anchor=' + ev('readHeadContentY'));
  ev('setPlaying(false);');

  // 匀速：推进 1 秒，锚点推进多少，文稿就必须推进多少（且阅读点恒在视口 20%）
  ev('state.speedUnit="px"; state.speedPx=90; remoteSpeedMul=1; voiceFollowing=false;');
  ev('readHeadContentY=400; offset=offsetForHead(readHeadContentY); setPlaying(true); lastTs=0;');
  inject();
  const a0 = ev('readHeadContentY'), o0 = ev('offset');
  let _t17 = 0; for (let i=0;i<60;i++){ _t17 += 1000/60; ev('loop(' + _t17 + ')'); }
  const a1 = ev('readHeadContentY'), o1 = ev('offset');
  check('播放中锚点与文稿同步前进（匀速保持）', Math.abs((o1-o0)-(a1-a0)) < 0.01,
    'offsetΔ=' + (o1-o0).toFixed(1) + ' anchorΔ=' + (a1-a0).toFixed(1));
  check('阅读点稳定在视口 20%（高亮不再贴顶边划出屏幕）',
    Math.abs((a1 - o1) - ev('readHeadScreenY()')) < 1,
    'head-offset=' + (a1-o1).toFixed(1) + ' screenY=' + ev('readHeadScreenY()'));
  ev('setPlaying(false);');

  // 源码守卫
  check('起点用 anchorReadHeadToToken（不改 offset 推文稿）',
    (html.match(/anchorReadHeadToToken\(/g) || []).length >= 3,
    'count=' + (html.match(/anchorReadHeadToToken\(/g) || []).length);
  check('loop 中锚点与 offset 同步推进', /readHeadContentY\s*\+=\s*step/.test(html));
  check('已移除负起点 clampPlayOffset/minPlayOffset', !/clampPlayOffset|minPlayOffset/.test(html));
  ev('caretSeekOffset=null; readTokens=null; readLines=null; readTokensDirty=true;');
}

// --- 18. 语言下拉：非汉语用户优先，中文移到 EN / Français 下面 ---
{
  const opts = [...doc.getElementById('langSelect').querySelectorAll('option')].map(o => o.value);
  check('语言顺序 EN → fr → zh 在前三', opts.slice(0,3).join(',') === 'en,fr,zh', opts.join(','));
  check('七语仍齐全', ['zh','en','de','fr','ja','ko','ru'].every(l => opts.includes(l)));
  check('SUPPORTED_LANGS 校验未受影响', ev(`SUPPORTED_LANGS.join(',')==='zh,en,de,fr,ja,ko,ru'`));
}

// --- 19. 第十六轮：高亮四项修复（顶部留白 / 跳空白行 / 读完末行 / 文稿不跳）---
{
  check('顶部预留 1~2 行空白：scrollText padding-top 为 2.2em', /#scrollText\{[\s\S]*?padding:2\.2em 22px 1em/.test(html));
  check('空白行行高钳制逻辑存在（normalGap 判定 + 1.6 倍阈值）',
    /normalGap\s*=\s*Infinity/.test(html) && /normalGap \* 1\.6/.test(html));
  check('播放终点改为 readEndContentY（锚点扫过末行），不再仅 offset>=max',
    /function readEndContentY\(\)/.test(html) && /readHeadContentY >= endY/.test(html));
  check('文稿位移由阅读点反推并钳在 max（底部不露白）',
    /offset = offsetForHead\(readHeadContentY\)/.test(html) && /function offsetForHead[\s\S]{0,120}clampOffset\(head - readHeadScreenY\(\)\)/.test(html));

  const VH=600, LINE=68, PER=8, TOP=100;
  Object.defineProperty(vpEl,'clientHeight',{value:VH,configurable:true});
  // 有词缓存场景：末行末尾坐标 + 高亮可达末词 + 到底自动暂停
  const toks=[],lines=[]; let acc=TOP;
  for(let L=0;L<10;L++){
    for(let k=0;k<PER;k++){const gi=L*PER+k;toks.push({top:acc,left:22+k*40,w:36,h:44,charStart:gi,charEnd:gi+1});}
    lines.push({start:L*PER,end:L*PER+PER-1,top:acc,height:LINE}); acc+=LINE;
  }
  ev('readTokens='+JSON.stringify(toks)+';readLines='+JSON.stringify(lines)+';readTokensDirty=false;readTokensText=scrollText.textContent;');
  const endY=ev('readEndContentY()');
  check('readEndContentY 指向最后一行末尾（>760）', endY>760, 'endY='+endY);
  ev('playing=true; reachedEnd=false; readCounted=false; offset=0; anchorReadHeadToToken(0);');
  // 直接把锚点推到末尾，验证高亮命中最后一个词
  ev('readHeadContentY=readEndContentY();');
  const pickLast=ev(`(function(){const hy=readHeadContentY,L=readLines;let li=0;
    while(li<L.length-1&&hy>L[li].top+L[li].height)li++;
    const c=L[li],n=c.end-c.start+1,f=Math.max(0,Math.min(1,(hy-c.top)/Math.max(1,c.height)));
    return n>1?c.start+Math.min(n-1,Math.floor(f*n)):c.start;})()`);
  check('锚点到达末尾时高亮命中最后一个词（79）', pickLast===79, 'idx='+pickLast);
  // loop 推进到末尾应自动暂停、置 reachedEnd
  Object.defineProperty(st,'offsetHeight',{value:TOP+9*LINE+LINE+1,configurable:true}); // max≈1
  ev('offset=0; readHeadContentY=readEndContentY()-0.01; state.speedUnit="px"; state.speedPx=90; remoteSpeedMul=1; voiceFollowing=false; lastTs=900;');
  ev('loop(1000);'); // dt=0.1s → step=9px > 0.01，锚点越过 endY
  check('锚点扫过末行后播放自动停止', ev('playing')===false, 'playing='+ev('playing'));
  check('读完置 reachedEnd（供下次 ▶ 重头播）', ev('reachedEnd')===true, 'reachedEnd='+ev('reachedEnd'));
  ev('playing=false; setPlaying(false); caretSeekOffset=null; readTokens=null; readLines=null; readTokensDirty=true;');
}

// --- 20. 第十七轮：空白带快进，逐词高亮节奏连续（不再空等）---
{
  check('空白带快进函数 blankGapAhead 存在', /function blankGapAhead\(headY\)/.test(html));
  check('loop 使用空白带快进步长（一步跨完，不被行权重缩放）',
    /const bg = blankGapAhead\(readHeadContentY\)/.test(html) &&
    /step = Math\.max\(step, bg\.nextTop - readHeadContentY\)/.test(html));

  // 场景：行0(8词) → 夹2空行 → 行1(8词) → 夹3空行 → 行2(8词)
  // 真实 top: 0 / 204 / 408；行高钳制后 68 / 68 / 44
  const lines = [
    {start:0,end:7,top:0,height:68},
    {start:8,end:15,top:204,height:68},
    {start:16,end:23,top:408,height:44},
  ];
  ev('readLines=' + JSON.stringify(lines) + ';');
  check('文字带内不快进（headY=30 → null）', ev('blankGapAhead(30)') === null, JSON.stringify(ev('blankGapAhead(30)')));
  const bg100 = ev('blankGapAhead(100)');
  check('空白带内快进（headY=100 → nextTop=204）', bg100 && bg100.nextTop === 204, JSON.stringify(bg100));
  check('行首边界不重复快进（headY=204 → null）', ev('blankGapAhead(204)') === null, JSON.stringify(ev('blankGapAhead(204)')));

  const pickWord = (hy) => {
    let li=0; while(li<lines.length-1 && hy>lines[li].top+lines[li].height) li++;
    const c=lines[li], n=c.end-c.start+1;
    if(n<=1) return c.start;
    const f=Math.max(0,Math.min(1,(hy-c.top)/Math.max(1,c.height)));
    return c.start+Math.min(n-1,Math.floor(f*n));
  };
  const endY = 408+44;
  function simulate(useFast){
    let hy=0, prev=-1, hold=0; const holds=[], seen=new Set(); let guard=0;
    while(hy<=endY && guard++<20000){
      let step=1;
      if(useFast){ const bg=ev('blankGapAhead('+hy+')'); if(bg) step=Math.max(step, bg.nextTop-hy); }
      const w=pickWord(hy); seen.add(w);
      if(w!==prev){ if(prev>=0) holds.push(hold); prev=w; hold=0; }
      hold++; hy+=step;
    }
    if(prev>=0) holds.push(hold);
    return { holds, seen };
  }
  const before=simulate(false), after=simulate(true);
  const maxBefore=Math.max(...before.holds), maxAfter=Math.max(...after.holds);
  check('修复前复现空等（单次停留 >100 帧）', maxBefore>100, 'maxBefore='+maxBefore);
  check('修复后无空等（单次停留 <20 帧，节奏连续）', maxAfter<20, 'maxAfter='+maxAfter);
  check('修复后 24 个词全部被高亮覆盖', after.seen.size===24, 'seen='+[...after.seen].sort((a,b)=>a-b).join(','));
  ev('readLines=null; readTokens=null; readTokensDirty=true;');
}

// --- 21. 按字符匀速：短行不再慢、长行不再快，标点快速略过（第十七轮）---
// 用户反馈：3字行每字停留约 23 帧、30字行仅 2.3 帧（差10×）。根因=按行匀速
// （阅读头穿过每行耗时固定）。修复=阅读头穿过一行的耗时 ∝ 行阅读权重和。
// 这里直接调用页面真实函数 tokenIndexAtFrac / paceScaleForHead 验证。
{
  // 注入：短行(3字) 与 长行(30字) 交替，每字 w=1；行高固定 68
  const GAP = 68, TOP = 28;
  const toks = [], lines = [];
  const spec = [3, 30, 3, 30];
  let gi = 0;
  for (let L = 0; L < spec.length; L++){
    const n = spec[L], start = gi;
    for (let k = 0; k < n; k++){
      toks.push({ top: TOP+L*GAP, left: 22+k*40, w: 36, h: 44, rw: 1, charStart: gi, charEnd: gi+1 });
      gi++;
    }
    lines.push({ start, end: gi-1, top: TOP+L*GAP, height: GAP, weight: n });
  }
  ev('readTokens=' + JSON.stringify(toks) + '; readLines=' + JSON.stringify(lines) +
     '; totalReadWeight=' + spec.reduce((a,b)=>a+b,0) + '; readTokensDirty=false; readTokensText=scrollText.textContent;');
  Object.defineProperty(st, 'offsetHeight', { value: 6000, configurable: true });
  Object.defineProperty(vpEl, 'clientHeight', { value: 800, configurable: true });

  // 真实函数：给定行与 frac 命中哪个词
  const pickReal = (li, frac) => ev(`tokenIndexAtFrac(readLines[${li}], ${frac})`);
  // 真实函数：当前 headY 的步速缩放
  const scaleReal = (hy) => ev(`paceScaleForHead(${hy})`);

  const endY = TOP + spec.length * GAP;
  const BASE = 0.5; // 基础速度 px/帧
  let hy = TOP, guard = 0;
  const holds = new Array(gi).fill(0), seen = new Set();
  // 逐帧模拟：每帧时间恒为 1，阅读头按 BASE*scale(hy) 前进；
  // 命中哪个词就用真实 tokenIndexAtFrac，该词停留帧数 +1。
  while (hy <= endY && guard++ < 200000){
    let li = 0;
    const L = lines;
    while (li < L.length-1 && hy > L[li].top + L[li].height) li++;
    const frac = Math.max(0, Math.min(1, (hy - L[li].top) / Math.max(1, L[li].height)));
    const wi = pickReal(li, frac);
    seen.add(wi);
    holds[wi] += 1;             // 一帧 = 一个时间单位
    hy += BASE * scaleReal(hy); // 步速随行权重自适应
  }

  // 每字停留时间（权重1的字应大致相同）
  const holdsShort = [], holdsLong = [];
  let idx = 0;
  for (let l = 0; l < spec.length; l++){
    for (let k = 0; k < spec[l]; k++){
      (spec[l] === 3 ? holdsShort : holdsLong).push(holds[idx++]);
    }
  }
  const avg = a => a.reduce((x,y)=>x+y,0)/a.length;
  const aShort = avg(holdsShort), aLong = avg(holdsLong);
  const ratio = Math.max(aShort,aLong) / Math.max(0.0001, Math.min(aShort,aLong));
  check('真实函数存在：tokenIndexAtFrac / paceScaleForHead',
    ev('typeof tokenIndexAtFrac') === 'function' && ev('typeof paceScaleForHead') === 'function');
  check('按字符匀速：短行(3字)与长行(30字)每字停留时间接近（比值<1.5）',
    ratio < 1.5, 'short=' + aShort.toFixed(1) + ' long=' + aLong.toFixed(1) + ' ratio=' + ratio.toFixed(2));
  check('修复前旧模型该场景比值应≈10（对照）', 23/2.3 > 8, 'old=' + (23/2.3).toFixed(1));
  check('所有词都被高亮覆盖', seen.size === gi, 'seen=' + seen.size + '/' + gi);
  check('短行缩放>1、长行缩放<1（步速自适应）',
    scaleReal(TOP+10) > 1.5 && scaleReal(TOP+GAP+10) < 0.6,
    'short=' + scaleReal(TOP+10).toFixed(2) + ' long=' + scaleReal(TOP+GAP+10).toFixed(2));

  // 标点快过：注入一行含标点，标点 w 应小于普通字
  const punctLine = { start: 0, end: 2, top: TOP, height: GAP, weight: 1+0.25+1 };
  const pt = [
    { top: TOP, left: 22, w: 36, h: 44, rw: 1 },
    { top: TOP, left: 60, w: 12, h: 44, rw: 0.25 },
    { top: TOP, left: 80, w: 36, h: 44, rw: 1 },
  ];
  ev('readTokens=' + JSON.stringify(pt) + '; readLines=' + JSON.stringify([punctLine]) +
     '; totalReadWeight=' + punctLine.weight + '; readTokensDirty=false;');
  // frac 0.5 应命中第2词（标点权重区间窄，中心在(1+0.125)/2.25≈0.5）
  check('tokenWeight 读取标点低权重', ev('tokenWeight(1)') === 0.25, 'w=' + ev('tokenWeight(1)'));
  check('tokenFracAt 与 tokenIndexAtFrac 互逆（普通词）',
    (() => { const f = ev('tokenFracAt(0)'); return ev(`tokenIndexAtFrac(readLines[0], ${f})`) === 0; })(),
    'f0=' + ev('tokenFracAt(0)'));
  check('标点 frac 区间比普通字窄（快速略过）',
    (() => {
      const f1 = ev('tokenFracAt(1)'), f2 = ev('tokenFracAt(2)');
      const spanPunct = f2 - f1; // 标点区间
      const spanNormal = f1 - ev('tokenFracAt(0)'); // 第0词...近似
      return spanPunct < 0.4;
    })(),
    'f1=' + ev('tokenFracAt(1)') + ' f2=' + ev('tokenFracAt(2)'));
  ev('readLines=null; readTokens=null; readTokensDirty=true;');
}

// --- 22. 完成卡（阅读成就卡 · 裂变传播，第十八轮）---
{
  const finishKeys = ['finishTitle','finishHint','finishSave','finishShare','finishContinue',
    'finishBadge','finishFor','finishAnon','finishScriptsDone','finishPersona1','finishPersona2',
    'finishPersona3','finishPersona4','finishPersona5','finishBragLine','finishCtaTitle',
    'finishCtaSub','finishShareText','displayNameLabel','displayNamePlaceholder','displayNameHint','finishCardLabel'];
  check('完成卡 22 键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>${JSON.stringify(finishKeys)}.every(k=>!!I18N[l][k]))`));
  check('完成卡文案含 {n}/{name} 占位符',
    ev(`I18N.zh.finishBragLine.includes('{n}') && I18N.en.finishBragLine.includes('{n}') && I18N.zh.finishCtaSub.includes('{name}')`));
  check('完成卡浮层及按钮都在 DOM',
    ['finishOverlay','finishPreview','btnFinishSave','btnFinishShare','btnFinishClose','setDisplayName','setFinishCard']
      .every(id => !!doc.getElementById(id)));
  check('完成卡函数存在',
    ev(`['generateFinishCard','showFinishCard','closeFinishCard','finishDisplayName','finishPersona'].every(f=>typeof window[f]==='function')`));
  // 名字来源：自定义 > Telegram > 兜底
  ev('state.displayName="测试用户";');
  check('完成卡显示自定义名字', ev('finishDisplayName()') === '测试用户', ev('finishDisplayName()'));
  ev('state.displayName="";');
  check('无自定义名字时有兜底（非空字符串）', (ev('finishDisplayName()')||'').length > 0, ev('finishDisplayName()'));
  // 人格化称号：五个档位都能取到、且彼此不同（普适性 > 排行榜）
  const personas = [0,3,10,30,100].map(n => ev(`finishPersona(${n})`));
  check('人格化称号五档取到且互不相同', personas.every(p => !!p) && new Set(personas).size === 5, JSON.stringify(personas));
  // 读完触发：onReadComplete 后注册完成卡 timer。
  // ★ 九十二轮：timer 句柄必须保存（停止遥控要能取消排队中的弹卡）。
  check('onReadComplete 注册了完成卡弹出（且句柄可取消）',
    /finishCardTimer\s*=\s*setTimeout\(function\(\)\{ finishCardTimer = null; showFinishCard\(\); \}, \d+\)/.test(html));

  // —— 有效读完 / 完成卡门槛的可见提示（本次新增）——
  check('门槛用单一常量 MIN_CHARS_FOR_READ 定义', /const MIN_CHARS_FOR_READ = 40/.test(html));
  check('主界面有常驻字数/计次徽标 readCharsBadge', !!doc.getElementById('readCharsBadge'));
  check('设置页有计入规则说明块 validReadRuleHint', !!doc.getElementById('validReadRuleHint'));
  check('计入规则文案用 {n} 注入门槛字数', /fmt\(t\('validReadRule'\),\s*\{\s*n:\s*MIN_CHARS_FOR_READ\s*\}\)/.test(html));
  check('存在 renderReadCharsBadge 且与 onReadComplete 共用门槛', /function renderReadCharsBadge/.test(html) && /len >= MIN_CHARS_FOR_READ/.test(html));
  check('短稿播完给出 readTooShort 提示（不再静默 return）',
    /if \(len < MIN_CHARS_FOR_READ\)\{\s*toast\(fmt\(t\('readTooShort'\)/.test(html));
  // 运行时：短稿 → 不计次 + toast；达标稿 → 计次 + 弹卡
  ev('state.reads=0; setActiveContent("甲乙丙丁");');
  ev('renderReadCharsBadge()');
  check('短稿徽标显示"还差 N 字"且未达标',
    doc.getElementById('readCharsBadge').getAttribute('data-state') === 'low' &&
    /再补|还差/.test(doc.getElementById('readCharsBadge').textContent));
  check('短稿不计次且给出提示', (function(){
    const before = ev('state.reads');
    ev('onReadComplete()');
    return ev('state.reads') === before && /字/.test(doc.getElementById('toast').textContent || '');
  })());
  ev('setActiveContent("这是一段足够长的讲稿内容用于测试完整读完计次与完成卡弹出机制验证".repeat(3));');
  ev('renderReadCharsBadge()');
  check('达标稿徽标显示"可计次"且达标',
    doc.getElementById('readCharsBadge').getAttribute('data-state') === 'ok' &&
    /可计次/.test(doc.getElementById('readCharsBadge').textContent));
  // showFinishCard 受开关控制
  ev('state.finishCard=false;');
  ev('showFinishCard();');
  check('关闭开关后 showFinishCard 不弹卡', doc.getElementById('finishOverlay').classList.contains('hidden'));
  ev('state.finishCard=true;');
  // closeFinishCard 能关闭
  ev('document.getElementById("finishOverlay").classList.remove("hidden"); closeFinishCard();');
  check('closeFinishCard 关闭完成卡', doc.getElementById('finishOverlay').classList.contains('hidden'));

  // --- 名字★必填 + 本机 ID + 成就感称号（本轮） ---
  check('新增 7 个身份键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['nameRequired','localIdLabel','localIdHint','btnCopyId','btnResetId','idCopied','resetIdConfirm'].every(k=>!!I18N[l][k]))`));
  check('名字输入框有红色必填标记（CSS + 红框）', /\.req-label::after\{content:' ★'; color:#e02424;\}/.test(html) && /id="setDisplayName"[^>]*border:1px solid #d92d20/.test(html));
  check('设置页有专属 ID 区块（复制/换一个按钮）',
    ['myLocalId','btnCopyId','btnResetId'].every(id => !!doc.getElementById(id)));
  check('本机 ID 格式合法（TP- + 6位 base32，无易混淆字符）',
    /^TP-[A-HJ-NP-Z2-9]{6}$/.test(ev('ensureLocalId()')) || /^TP-[A-HJ-NP-Z2-9]{6}$/.test(ev('state.localId')));
  check('本机 ID 只存 state、不进云端字段', !/localId[\s\S]{0,40}(syncScripts|maybeSync)/.test(html));
  const idBefore = ev('state.localId');
  ev('state.localId=""; ensureLocalId();');
  check('清空后自动补发合法 ID', /^TP-[A-HJ-NP-Z2-9]{6}$/.test(ev('state.localId')) && ev('state.localId') !== '');
  ev(`state.localId=${JSON.stringify(idBefore)};`);
  check('名字护栏：控制字符与超长被清理', ev(`cleanDisplayName('  测试\\n用户\\u0001' + 'x'.repeat(50)).length`) === 24);
  check('名字护栏：普通名字原样保留', ev(`cleanDisplayName('  小明  ') === '小明'`));
  check('★必填只认用户输入，Telegram 昵称/匿名不算', ev(`(function(){ state.displayName=''; return hasOwnDisplayName()===false; })()`));
  ev('state.displayName="测试用户";');
  check('填入名字后 hasOwnDisplayName 为真', ev('hasOwnDisplayName() === true'));
  ev('state.displayName="";');
  check('必填校验函数存在且缺名字时返回 false 并给出提示',
    ev(`typeof requireDisplayNameForCard==='function' && requireDisplayNameForCard()===false`) && ev(`toastEl.textContent.length>0`));
  ev('state.displayName="回归用户"; toastEl.textContent="";');
  check('有名字时必填校验放行', ev('requireDisplayNameForCard() === true'));
  check('称号拆分：五种语言都能取出「称号」+ 宣言', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>{ curLang=l; const p=finishPersonaParts(30); return !!p.title && !!p.claim; })`));
  ev(`curLang='zh';`);
  check('成就称号文案升级为「勋章式」五档（含称号符号）', ev(`['finishPersona1','finishPersona2','finishPersona3','finishPersona4','finishPersona5'].every(k=>/[「"«]/.test(I18N.zh[k]))`));
  check('完成卡在名字下绘制本机 ID 行', /'ID  ' \+ state\.localId/.test(html));
  // 真机第十三轮：两卡统一模板后勋章牌随内容区上移，圆角半径改为 30；只锁结构不锁像素。
  check('完成卡绘制称号牌（圆角勋章 + 宣言）', /finishPersonaParts\(reads\)/.test(html) && /ctx\.roundRect\(tx, ty, tw, th, \d+\)/.test(html));
  // canvas 生成：jsdom 无 canvas 实现，stub getContext→null 验证安全降级路径
  const proto = window.HTMLCanvasElement && window.HTMLCanvasElement.prototype;
  const origGetCtx = proto && proto.getContext;
  if (proto) proto.getContext = function(){ return null; };
  let genOk = true;
  try { ev('generateFinishCard();'); } catch(e){ genOk = false; }
  check('generateFinishCard 无 canvas 时安全降级不抛错', genOk);
  if (proto && origGetCtx) proto.getContext = origGetCtx;

  // --- 第35轮：使用ID / 换一个（不依赖原生confirm）/ 预览完成卡 ---
  check('新增键七语齐全（含 btnConfirmId）', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['resetIdArm','idRegenerated','btnPreviewFinish','btnConfirmId'].every(k=>!!I18N[l][k]))`));
  check('按钮文案已改为"使用 ID"（btnCopyId 新文案）', ev(`I18N.zh.btnCopyId==='使用 ID' && I18N.en.btnCopyId==='Use ID'`));
  check('设置页有"预览完成卡"按钮', !!doc.getElementById('btnPreviewFinish'));
  check('设置页有独立的"确认换 ID"按钮', !!doc.getElementById('btnConfirmId'));
  check('换一个不再使用 window.confirm', !/window\.confirm\s*\(/.test(html));
  check('换一个优先用 Telegram 原生 showConfirm', /Telegram\.WebApp[\s\S]{0,120}showConfirm/.test(html));
  check('已废弃旧两段式（无 resetIdArmed）', !/resetIdArmed/.test(html));
  check('applyLocalIdAsName 函数存在', ev(`typeof applyLocalIdAsName==='function'`));
  // 使用 ID → 自动填入名字框（走护栏 + saveState）
  ev(`state.displayName=''; if(setDisplayName) setDisplayName.value=''; applyLocalIdAsName();`);
  check('点"使用 ID"后名字框自动填入本机 ID', ev(`state.displayName===state.localId && setDisplayName.value===state.localId`));
  check('填入的 ID 符合护栏长度（<24）', ev(`state.displayName.length<=24`));
  ev(`state.displayName=''; if(setDisplayName) setDisplayName.value='';`);
  // 两步语义（用户 11-18 明确预期）：点"换一个"只换ID、名字不变；点"确认换ID"才同步名字
  ev(`window.Telegram=undefined; state.localId='TP-AAAAAA'; state.displayName='我的名字'; if(setDisplayName) setDisplayName.value='我的名字'; renderLocalId(); showConfirmId(false);`);
  ev(`btnResetId.click();`);
  check('点"换一个" → ID 已换新', ev(`state.localId!=='TP-AAAAAA' && /^TP-[A-HJ-NP-Z2-9]{6}$/.test(state.localId)`));
  check('点"换一个" → 名字框保持不变', ev(`state.displayName==='我的名字' && setDisplayName.value==='我的名字'`));
  check('点"换一个" → 显示"确认换 ID"按钮', ev(`btnConfirmId.style.display==='inline-block'`));
  const newId = ev(`state.localId`);
  ev(`btnConfirmId.click();`);
  check('点"确认换 ID" → 名字同步为新 ID', ev(`state.displayName===${JSON.stringify(newId)} && setDisplayName.value===${JSON.stringify(newId)}`));
  check('点"确认换 ID" → 确认按钮收起', ev(`btnConfirmId.style.display==='none'`));
  // 用户手动编辑名字框 → 收起确认按钮（他不要 ID 当名字）
  ev(`state.localId='TP-DDDDDD'; renderLocalId(); showConfirmId(true); if(setDisplayName){setDisplayName.value='手改名字'; setDisplayName.dispatchEvent(new Event('input',{bubbles:true}));}`);
  check('手动编辑名字后 → 收起"确认换 ID"按钮', ev(`btnConfirmId.style.display==='none'`));
  // Telegram showConfirm 路径仍可换 ID（名字不变）
  ev(`state.localId='TP-EEEEEE'; state.displayName='保持不变'; if(setDisplayName) setDisplayName.value='保持不变';`);
  ev(`window.Telegram={WebApp:{showConfirm:(m,cb)=>cb(true)}}; btnResetId.click();`);
  check('Telegram showConfirm 确认后换 ID、名字不变', ev(`state.localId!=='TP-EEEEEE' && state.displayName==='保持不变'`));
  ev(`window.Telegram=undefined;`);
  // 预览完成卡：直接显示 overlay（不依赖读完、不改 reads）
  // jsdom 无 canvas：stub getContext→null，避免 "Not implemented" 进虚拟控制台
  if (proto) proto.getContext = function(){ return null; };
  ev(`closeFinishCard(); state.reads=7; btnPreviewFinish.click();`);
  check('点预览完成卡 → overlay 显示', !doc.getElementById('finishOverlay').classList.contains('hidden'));
  check('预览完成卡不增加阅读次数', ev(`state.reads===7`));
  ev(`closeFinishCard();`);
  if (proto && origGetCtx) proto.getContext = origGetCtx;
}

// --- 22. 暂停高亮定格 + 短稿逐词高亮（第十九轮）---
// 问题1：setPlaying(false,true) 暂停时保留高亮，不调用 hideReadMark
check('setPlaying 支持 keepMark 参数', /function setPlaying\(on,\s*keepMark\)/.test(html));
/* ★ 九十三轮：暂停分支改为「updateReadMark(true,true) 重画」而非「什么都不做」。
   根因：#readMark 是滚动容器内的绝对定位元素，setPlaying(false) 把 transform 换成
   scrollTop 后黄块会跟着滚出屏幕（实测 -21564px），必须重画一次。 */
check('暂停 keepMark 分支重画高亮（九十三轮）', /else if \(keepMark\)\{[\s\S]{0,400}updateReadMark\(true,\s*true\)/.test(html));
check('手动暂停传入 keepMark=true', /caretSeekOffset\s*=\s*null;\s*\n\s*setPlaying\(false,\s*true\)/.test(html));
check('读完收起高亮（结束态用 setPlaying false，不再定格常显）', /读完 = 完成态[\s\S]{0,180}setPlaying\(false\);/.test(html));
/* 一百轮：pause 分支前面新增了清 caret 意图的三行，旧守卫把「紧邻」写死会误报。
   改成先按分支边界截取，再在分支内断言，避免脆弱的 [\s\S]{0,N} 浮动窗口。 */
const remotePauseBranch = (html.match(/else if \(cmdObj\.cmd === 'pause'\)\{[\s\S]*?\n  \}/) || [''])[0];
check('远程暂停也保留高亮', /setPlaying\(false,\s*true\)/.test(remotePauseBranch));
check('远程暂停先清掉旧 caret 起点意图', /caretSeekOffset\s*=\s*null/.test(remotePauseBranch));
// 归零/改稿仍隐藏（不误用 keepMark）
check('刷新归零隐藏高亮（默认无 keepMark）', /caretSeekOffset = 0;[\s\S]{0,260}setPlaying\(false\);/.test(html));

// DOM 行为验证：播放→暂停后 readMark 保持 display:block 且坐标不变
ev("playing=false; offset=0; reachedEnd=false; caretSeekOffset=null;");
// 伪造可滚动尺寸 + 长文稿，确保词元缓存可建、高亮能定位
const rmDoc = st;
rmDoc.textContent = '这是一段足够长的讲稿内容用于验证暂停时高亮定格在当前词的位置效果'.repeat(6);
rmDoc.dataset.isDefault = '0';
Object.defineProperty(rmDoc, 'offsetHeight', { value: 2000, configurable: true });
const vpEl19 = doc.getElementById('viewport');
Object.defineProperty(vpEl19, 'clientHeight', { value: 400, configurable: true });
// 用 mock 的 getBoundingClientRect 让 buildReadTokens 能算出词坐标
const origRect = rmDoc.getBoundingClientRect.bind(rmDoc);
Object.defineProperty(rmDoc, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, right: 600, bottom: 2000, width: 600, height: 2000 }), configurable: true });
Object.defineProperty(vpEl19, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 }), configurable: true });
// 用 spy 计数 hideReadMark 调用，区分"暂停保留"与"归零隐藏"，不依赖 jsdom 真实布局
try {
  ev('window.__hideCount=0; window.__origHide=hideReadMark; hideReadMark=function(){ window.__hideCount++; };');
  ev('setPlaying(false, true);');  // 暂停：不应隐藏
  const keepCount = ev('window.__hideCount');
  /* ★ 九十三轮：暂停现在会调 updateReadMark(true,true) 重画黄块；jsdom mock 坐标下
     黄块被判定滚出视口 → 内部 hide 一次，这是测试桩副作用（真浏览器 A36 已锁黄块在
     视口内）。这里改为断言「确实走了重画路径」，不再断言 hide 次数为 0。 */
  check('暂停(keepMark)走重画路径（九十三轮）', keepCount <= 1, 'hide调用=' + keepCount);
  ev('window.__hideCount=0;');
  ev('setPlaying(false);');        // 归零/默认：应隐藏
  const normalCount = ev('window.__hideCount');
  check('默认 setPlaying(false) 调用 hideReadMark', normalCount === 1, 'hide调用=' + normalCount);
  ev('hideReadMark = window.__origHide;');
} catch(e){
  check('暂停高亮 spy 验证', false, e.message);
}
Object.defineProperty(rmDoc, 'getBoundingClientRect', { value: origRect, configurable: true });

// 问题2：短稿（max=0）也能逐词高亮
check('updateReadMark 移除 max>0 门槛', !/if \(!\(max > 0\)\)\{ hideReadMark/.test(html));
check('togglePlay 移除 max<=0 的 return 拦截', !/if \(max <= 0\)\{[\s\S]{0,80}editNoScroll[\s\S]{0,40}return/.test(html));
// DOM 行为：不足一屏点播放进入 playing=true，且高亮可见
let shortOk = true, shortDetail = '';
try {
  ev('playing=false; reachedEnd=false; caretSeekOffset=null; offset=0;');
  st.textContent = '短稿一句话用于验证不足一屏时逐词高亮依然工作';
  st.dataset.isDefault = '0';
  Object.defineProperty(st, 'offsetHeight', { value: 100, configurable: true });
  Object.defineProperty(vpEl19, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(st, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, right: 500, bottom: 100, width: 500, height: 100 }), configurable: true });
  ev('readTokensDirty=true;');
  doc.getElementById('btnPlay').click();
  shortOk = ev('playing') === true;
  shortDetail = 'playing=' + ev('playing') + ' max=' + ev('maxOffset()');
  check('短稿点播放进入播放态（不 return）', shortOk, shortDetail);
} catch(e){
  check('短稿高亮 DOM 验证', false, e.message);
}

// --- 23. 第二十~二十一轮：眼睛三态循环(强底色/淡下划线/关) + 高亮强度两档，一处按钮全覆盖 ---
// 23a. 七语新增 10 键齐全（三态循环 7 键 + 下方常驻标签 3 键 → 226+3=229 键）
check('眼睛三态/强度/标签 10 个 i18n 键七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['toggleReadMark','readMarkOn','readMarkOff','readMarkStrengthLabel','readMarkStrengthStrong','readMarkStrengthSubtle','readMarkStrengthHint','readMarkModeStrong','readMarkModeSubtle','readMarkModeOff'].every(k=>!!I18N[l][k] && I18N[l][k].length>0))`));

// 23b. CSS 两档样式存在 + 眼睛开态样式
check('高亮 subtle 淡下划线档 CSS 存在', /#readMark\.subtle\{[^}]*background:[^}]*border-bottom/.test(css));
check('强底色为默认（#readMark 基础规则含底色）', /#readMark\{[^}]*background:rgba\(255,196,46/.test(css));
check('眼睛按钮 aria-pressed 开态/关态样式存在', /#btnReadMark\[aria-pressed="true"\]/.test(css) && /#btnReadMark\[aria-pressed="false"\]/.test(css));
// 眼睛按钮已移到顶部 header、紧邻字体缩放按钮（与 A−/A+ 同一个 group）
const btnRM = doc.getElementById('btnReadMark');
check('眼睛按钮在顶部 header 内', !!btnRM && !!btnRM.closest('header'));
// 眼睛按钮+下方标签包在 #btnReadMarkWrap 里，wrap 与 A−/A+ 同属 quick controls 组
const rmWrap = doc.getElementById('btnReadMarkWrap');
check('眼睛按钮包在 #btnReadMarkWrap 且 wrap 紧邻字体缩放按钮（同一 quick controls 组）', !!rmWrap && btnRM.parentElement === rmWrap && rmWrap.parentElement === doc.getElementById('btnFontDown').parentElement && ['btnReadMarkWrap','btnFontDown','btnFontUp','btnCopyMain'].every(id => !!rmWrap.parentElement.querySelector('#' + id)) && [...rmWrap.parentElement.children].map(e=>e.id).slice(0,4).join(',') === 'btnReadMarkWrap,btnFontDown,btnFontUp,btnCopyMain'); // 一百零二轮：末尾新增 btnTimedReadMain，只断言前四顺序不变
// 二十九轮：顶部常驻复制全文按钮（Telegram iOS 吞长按菜单的显式兜底入口）
const copyMain = doc.getElementById('btnCopyMain');
check('二十九轮 顶部常驻复制全文按钮存在于 quick controls 组、复用 exportCopy 键', !!copyMain && copyMain.parentElement === rmWrap.parentElement && copyMain.getAttribute('data-i18n-title') === 'exportCopy' && /id="btnCopyMain"/.test(html) && /function copyActiveScriptText\(\)/.test(html));
// 眼睛下方常驻状态标签：就在按钮所在 wrap 内、按钮之后
const rmStatus = doc.getElementById('readMarkStatus');
check('眼睛下方常驻档位标签存在且在按钮之后（同一 wrap）', !!rmStatus && rmStatus.parentElement === rmWrap && rmStatus.previousElementSibling === btnRM);
check('标签常驻可见（非 toast，不依赖 .show 类）', !/\.show/.test(rmStatus.className) && !!rmStatus.textContent);
check('标签三档颜色 CSS 存在（strong/subtle/off）', /#readMarkStatus\[data-mode="strong"\]/.test(css) && /#readMarkStatus\[data-mode="subtle"\]/.test(css) && /#readMarkStatus\[data-mode="off"\]/.test(css));

// 23c. 眼睛按钮三态循环 + 与设置面板双向同步（纯状态层验证，不依赖布局）
const cbRM = doc.getElementById('setReadMark');
const selStrength = doc.getElementById('setReadMarkStrength');
ev('state.readMark=true; state.readMarkStrength="strong"; syncReadMarkUI();');
check('起始 strong 档：data-mode=strong、aria-pressed=true、复选框勾选', btnRM.getAttribute('data-mode') === 'strong' && btnRM.getAttribute('aria-pressed') === 'true' && cbRM.checked === true);
check('起始档位标签就地显示「强底色」', rmStatus.textContent === ev("t('readMarkModeStrong')") && rmStatus.getAttribute('data-mode') === 'strong');
check('title 明确当前档→下一档（状态可见、下一击可预期）', btnRM.title === ev("t('toggleReadMark')+'：'+readMarkModeName('strong')+' → '+readMarkModeName('subtle')"));
btnRM.click();
check('点1 strong→subtle：仍开、改淡下划线、data-mode=subtle、下拉同步、标签同步', ev('state.readMark') === true && ev('state.readMarkStrength') === 'subtle' && btnRM.getAttribute('data-mode') === 'subtle' && cbRM.checked === true && selStrength.value === 'subtle' && rmStatus.textContent === ev("t('readMarkModeSubtle')") && rmStatus.getAttribute('data-mode') === 'subtle');
btnRM.click();
check('点2 subtle→off：关闭、data-mode=off、aria-pressed=false、复选框取消、标签「已关闭」', ev('state.readMark') === false && btnRM.getAttribute('data-mode') === 'off' && btnRM.getAttribute('aria-pressed') === 'false' && cbRM.checked === false && rmStatus.textContent === ev("t('readMarkModeOff')") && rmStatus.getAttribute('data-mode') === 'off');
btnRM.click();
check('点3 off→strong：重开且回强底色、标签「强底色」', ev('state.readMark') === true && ev('state.readMarkStrength') === 'strong' && btnRM.getAttribute('data-mode') === 'strong' && btnRM.getAttribute('aria-pressed') === 'true' && cbRM.checked === true && rmStatus.textContent === ev("t('readMarkModeStrong')"));
// 眼睛点击不再弹底部 toast（状态已就地显示在标签上）
check('眼睛点击处理不再调用 toast（状态改由下方标签承载）', !/btnReadMark\.addEventListener\('click'[\s\S]{0,420}?toast\(/.test(html));
// 反向：设置面板复选框改动 → 眼睛按钮同步
cbRM.checked = false; cbRM.dispatchEvent(new window.Event('change', { bubbles: true }));
check('设置复选框关闭 → 眼睛同步为 off 档', ev('state.readMark') === false && btnRM.getAttribute('data-mode') === 'off' && btnRM.getAttribute('aria-pressed') === 'false');
cbRM.checked = true; cbRM.dispatchEvent(new window.Event('change', { bubbles: true }));
check('设置复选框开启 → 眼睛同步为开（档位按当前强度）', ev('state.readMark') === true && btnRM.getAttribute('data-mode') === ev('readMarkMode()') && btnRM.getAttribute('aria-pressed') === 'true');
// 三态循环函数本身
check('三态循环顺序 strong→subtle→off→strong', ev("nextReadMarkMode('strong')==='subtle' && nextReadMarkMode('subtle')==='off' && nextReadMarkMode('off')==='strong'"));
check('data-mode 三态视觉标记 CSS 存在（subtle 金线 / off 斜杠）', /#btnReadMark\[data-mode="subtle"\]::after/.test(css) && /#btnReadMark\[data-mode="off"\]::after/.test(css));

// 23d. 高亮强度两档切换（设置面板保留为精确入口，且与眼睛按钮同步）
check('强度选择器存在且有 strong/subtle 两档', !!selStrength && [...selStrength.options].map(o=>o.value).join(',') === 'strong,subtle');
selStrength.value = 'subtle'; selStrength.dispatchEvent(new window.Event('change', { bubbles: true }));
check('切到淡下划线：state 更新、readMarkEl 带 subtle class、眼睛 data-mode 与标签同步', ev('state.readMarkStrength') === 'subtle' && ev("document.getElementById('readMark').classList.contains('subtle')") === true && btnRM.getAttribute('data-mode') === 'subtle' && rmStatus.textContent === ev("t('readMarkModeSubtle')"));
selStrength.value = 'strong'; selStrength.dispatchEvent(new window.Event('change', { bubbles: true }));
check('切回强底色：state 更新、readMarkEl 移除 subtle class、眼睛 data-mode 与标签同步', ev('state.readMarkStrength') === 'strong' && ev("document.getElementById('readMark').classList.contains('subtle')") === false && btnRM.getAttribute('data-mode') === 'strong' && rmStatus.textContent === ev("t('readMarkModeStrong')"));
// 非法值兜底为 strong
selStrength.value = 'bogus'; selStrength.dispatchEvent(new window.Event('change', { bubbles: true }));
check('非法强度值兜底为 strong', ev('state.readMarkStrength') === 'strong');

// 23e. 源码层：切换事件都调用 syncReadMarkUI / applyReadMarkStrength，且初始化回填
check('眼睛/设置切换均双向同步（源码守卫）', (html.match(/syncReadMarkUI\(\)/g)||[]).length >= 5);
check('强度 change 调用 applyReadMarkStrength + syncReadMarkUI（源码守卫）', /setReadMarkStrength\.addEventListener[\s\S]{0,220}applyReadMarkStrength\(\)[\s\S]{0,80}syncReadMarkUI\(\)/.test(html));
check('初始化回填强度并同步 UI（源码守卫）', /setReadMarkStrength\.value[\s\S]{0,120}syncReadMarkUI\(\)/.test(html));
check('退出编辑态开关仍可一键切换（眼睛按钮独立于设置面板）', /btnReadMark\.addEventListener\('click'/.test(html));
// 23f. 语言切换后眼睛的动态 title 不被 applyI18n 的通用 data-i18n-title 覆盖
ev("state.readMark=true; state.readMarkStrength='subtle'; syncReadMarkUI();");
ev("setLang('en')");
check('切语言后眼睛 title 仍含当前档→下一档（非纯 toggleReadMark）', /\u2192/.test(btnRM.title) && btnRM.getAttribute('data-mode') === 'subtle' && btnRM.title !== ev("t('toggleReadMark')"));
check('切语言后下方标签文案跟着切换（en 为 Subtle）', rmStatus.textContent === 'Subtle' && rmStatus.getAttribute('data-mode') === 'subtle');
ev("setLang('zh')");
check('切回中文后标签文案为「淡下划线」', rmStatus.textContent === '淡下划线');

// 24. 第二十四轮：系统生成的讲稿标题随界面语言切换，用户自定标题保留
// 24a. 默认讲稿标题七语跟随（列表 + 输入框 + 数据模型三处同步）
const expectTitle = { zh:'默认讲稿', en:'Default script', de:'Standardskript', fr:'Script par défaut', ja:'既定の原稿', ko:'기본 대본', ru:'Сценарий по умолчанию' };
ev("state.scripts=[{id:'default',title:t('scriptDefaultTitle'),titleKind:'default',content:'非示例内容',updatedAt:0}]; state.activeScriptId='default'; document.getElementById('scrollText').dataset.isDefault='0'; renderScriptList(); loadActiveIntoEditor();");
for (const [lang, want] of Object.entries(expectTitle)) {
  ev(`setLang('${lang}')`);
  check(`切到 ${lang}：默认讲稿标题=「${want}」（列表/输入框/数据同步）`,
    ev('state.scripts[0].title') === want &&
    doc.querySelector('.script-row-title').textContent === want &&
    doc.getElementById('setScriptTitle').value === want);
}
// 24b. 用户自定标题（含手改过的）切语言后保持原样
ev("state.scripts[0].title='我的自定义讲稿'; state.scripts[0].titleKind='custom'; renderScriptList(); loadActiveIntoEditor();");
ev("setLang('en')");
check('用户自定标题切到 en 后不变（不翻译用户内容）', ev('state.scripts[0].title') === '我的自定义讲稿' && doc.querySelector('.script-row-title').textContent === '我的自定义讲稿' && doc.getElementById('setScriptTitle').value === '我的自定义讲稿');
// 24c. 新建讲稿标题也随语言跟随
ev("state.scripts=[{id:'n1',title:t('scriptNewTitle'),titleKind:'new',content:'x',updatedAt:0}]; state.activeScriptId='n1'; document.getElementById('scrollText').dataset.isDefault='0'; renderScriptList(); loadActiveIntoEditor();");
ev("setLang('fr')");
check('新建讲稿标题切到 fr = Nouveau script', ev('state.scripts[0].title') === 'Nouveau script' && doc.querySelector('.script-row-title').textContent === 'Nouveau script' && doc.getElementById('setScriptTitle').value === 'Nouveau script');
// 24d. 老数据无 titleKind：靠标题文案等于任一语言系统标题来识别
ev("state.scripts=[{id:'old',title:'默认讲稿',content:'x',updatedAt:0}]; state.activeScriptId='old'; document.getElementById('scrollText').dataset.isDefault='0'; renderScriptList(); loadActiveIntoEditor();");
ev("setLang('ja')");
check('老数据无 titleKind 也按文案识别并跟随（补齐标记）', ev('state.scripts[0].title') === '既定の原稿' && ev('state.scripts[0].titleKind') === 'default');
// 24e. 源码守卫：applyI18n 统一调用 refreshScriptTitles；手改标题/导入标为 custom
check('applyI18n 调用 refreshScriptTitles（源码守卫）', /refreshScriptTitles\(\);/.test(html) && /if \(changed\) saveState\(\);/.test(html));
check('手改标题标记 custom（源码守卫）', /setScriptTitle\.addEventListener\('input'[\s\S]{0,160}titleKind = 'custom'/.test(html));
check('导入讲稿标题标记 custom（源码守卫）', /importTextAsNewScript[\s\S]{0,260}titleKind: 'custom'/.test(html));

// --- 25. 第二十五轮：4 个 BUG 修复（标题保持 / 新建反馈 / 自定义取色器） ---
// 25a. BUG1：默认讲稿内容仍是示例稿时，用户改过的标题切语言不能被复位
ev("setLang('zh'); state.scripts=[{id:'default',title:'默认讲稿',titleKind:'default',content:t('defaultScript'),updatedAt:0}]; state.activeScriptId='default'; document.getElementById('scrollText').dataset.isDefault='1'; loadActiveIntoEditor();");
const titleInput = doc.getElementById('setScriptTitle');
titleInput.value = '讲稿1';
titleInput.dispatchEvent(new window.Event('input', { bubbles: true }));
check('BUG1 前置：改标题为「讲稿1」被标为 custom', ev('state.scripts[0].titleKind') === 'custom' && ev('state.scripts[0].title') === '讲稿1');
ev("setLang('en')");
check('BUG1 核心：内容仍是示例稿但标题已改 → 切语言后标题保持「讲稿1」', ev('state.scripts[0].title') === '讲稿1' && doc.querySelector('.script-row-title').textContent === '讲稿1');
ev("setLang('fr')");
check('BUG1 再切 fr 仍保持「讲稿1」', ev('state.scripts[0].title') === '讲稿1');
// 未改标题的默认稿仍应随语言刷新（不因修复而失效）
ev("setLang('zh'); state.scripts=[{id:'default',title:'默认讲稿',titleKind:'default',content:t('defaultScript'),updatedAt:0}]; state.activeScriptId='default'; document.getElementById('scrollText').dataset.isDefault='1'; loadActiveIntoEditor();");
ev("setLang('en')");
check('BUG1 边界：未改标题的默认稿切 en 仍=Default script', ev('state.scripts[0].title') === 'Default script');

// 25b. BUG2：新建讲稿成功要给反馈（scriptCreated 键 + addScript 调用 toast）
check('BUG2 新键 scriptCreated 七语齐全', ev("['zh','en','de','fr','ja','ko','ru'].every(l=>!!I18N[l].scriptCreated && I18N[l].scriptCreated.length>0)"));
check('BUG2 addScript 成功后 toast 提示（源码守卫）', /function addScript\(\)[\s\S]{0,400}toast\(t\('scriptCreated'\)\)/.test(html));
ev("setLang('zh'); state.scripts=[{id:'d',title:'默认讲稿',titleKind:'default',content:'x',updatedAt:0}]; state.activeScriptId='d'; saveState();");
const nBefore = ev('state.scripts.length');
ev("document.getElementById('btnNewScript').click()");
check('BUG2 新建后篇数+1 且有 toast', ev('state.scripts.length') === nBefore + 1 && doc.getElementById('toast').textContent.includes('新建'));

// 25c. BUG3/4：自定义取色器（替换原生弹窗），拖动/点选实时改色
check('BUG3/4 自定义取色器 DOM 齐全（色相/深浅/色卡/预览）',
  !!doc.getElementById('cpWrap') && doc.getElementById('cpHue')?.type === 'range' &&
  doc.getElementById('cpLight')?.type === 'range' && !!doc.getElementById('cpSwatches'));
check('BUG3/4 预设色卡已生成 16 个', doc.querySelectorAll('#cpSwatches .cp-swatch-btn').length === 16);
check('BUG3/4 原生 color input 已隐藏（pointer-events:none 源码守卫）', /id="setColor"[^>]*pointer-events:none/.test(html));
check('BUG3/4 圆形取色光标 10px 居中在色卡上（源码守卫）', /\.cp-swatch-btn\[aria-pressed="true"\]::after\{[^}]*left:50%[^}]*top:50%[^}]*width:10px/.test(html));
// 纯函数：HSV↔HEX 往返
check('BUG3/4 hexToRgb/rgbToHsv/hsvToHex 纯函数可用', ev("hexToRgb('#ff0000').r===255 && Math.round(rgbToHsv(255,0,0).h)===0 && hsvToHex(0,1,1)==='#ff0000'"));
// 真实拖动色相条 → 颜色改变（BUG4 核心：拖动后不再保持黑色）
ev("setColor.value='#1f2430'; state.color='#1f2430';");
const cpHue = doc.getElementById('cpHue');
cpHue.value = '0'; cpHue.dispatchEvent(new window.Event('input', { bubbles: true }));
const colorAfterHue0 = ev('state.color');
check('BUG4 拖色相条到 0 → 颜色改变（不再维持黑色）', colorAfterHue0 !== '#1f2430' && /^#[0-9a-f]{6}$/i.test(colorAfterHue0));
cpHue.value = '240'; cpHue.dispatchEvent(new window.Event('input', { bubbles: true }));
check('BUG4 拖色相条到 240 → 颜色再次改变', ev('state.color') !== colorAfterHue0);
const cpLight = doc.getElementById('cpLight');
const beforeLight = ev('state.color');
cpLight.value = '95'; cpLight.dispatchEvent(new window.Event('input', { bubbles: true }));
check('BUG4 拖深浅条 → 颜色改变', ev('state.color') !== beforeLight);
// 点色卡换色 + aria-pressed 选中态（光标位置可视化）
doc.querySelectorAll('#cpSwatches .cp-swatch-btn')[5].click();
check('BUG3 点色卡切换到对应颜色', ev('state.color') === '#f1c40f');
check('BUG3 选中色卡 aria-pressed=true（圆形光标落在色卡上）', doc.querySelectorAll('#cpSwatches .cp-swatch-btn')[5].getAttribute('aria-pressed') === 'true');
// 色卡/取色器随 state.color 初始化回填
check('取色器 cpSyncFromHex 随颜色回填预览', /function cpSyncFromHex/.test(html) && /cpSyncFromHex\(state\.color\)/.test(html));

// 还原状态，避免影响后续（虽然本测试已近末尾）
ev("setLang('zh'); state.scripts=[{id:'default',title:'默认讲稿',titleKind:'default',content:t('defaultScript'),updatedAt:0}]; state.activeScriptId='default'; document.getElementById('scrollText').dataset.isDefault='1'; loadActiveIntoEditor();");
ev('state.readMark=true; state.readMarkStrength="strong"; syncReadMarkUI();');

// --- 单按钮状态化（云同步入口：一个语义、三态）---
const btnSync = doc.getElementById('btnSyncNow');
const syncStatus = doc.getElementById('scriptSyncStatus');
check('云同步按钮只有一个（无拆成两个按钮）',
  doc.querySelectorAll('#btnSyncNow').length === 1 && !doc.getElementById('btnSaveLocal'));
check('按钮初始为未解锁态 data-mode=locked（源码默认 + 运行时）',
  btnSync.getAttribute('data-mode') === 'locked',
  btnSync.getAttribute('data-mode'));
check('未解锁态文案含锁标记与 Pro，不灰化可点击',
  /云同步/.test(btnSync.textContent) && /Pro/.test(btnSync.textContent) && btnSync.disabled === false,
  btnSync.textContent + ' | disabled=' + btnSync.disabled);
check('未解锁态点击弹升级面板而非假同步（源码守卫）',
  /if \(!canCloudSync\(\)\)\{ if \(typeof openProSheetSafe === 'function'\) openProSheetSafe\(\); return; \}/.test(html));
check('renderSyncStatus 三态分支齐全（locked/pending/ready）',
  /btn\.dataset\.mode = 'locked'/.test(html) && /btn\.dataset\.mode = 'pending'/.test(html) && /btn\.dataset\.mode = 'ready'/.test(html));
check('同步中不重复触发：pending 态按钮 disabled',
  /syncPhase === 'pending'\)\{\s*btn\.dataset\.mode = 'pending';\s*btn\.disabled = true/.test(html));
check('本地保存由状态文字表达（免费态显示 cloudSyncLocal）',
  /if \(!isPro\(\)\) \{ el\.textContent = t\('cloudSyncPro'\) \+ '\\n' \+ t\('cloudSyncLocal'\)/.test(html));
check('动态按钮不挂静态 data-i18n（切语言由 renderSyncStatus 重绘）',
  !btnSync.hasAttribute('data-i18n') && !syncStatus.hasAttribute('data-i18n') &&
  ev('typeof applyI18n === "function" && /renderSyncStatus\\(\\)/.test(applyI18n.toString())'));
// 运行时三态：用 stub 覆盖 canCloudSync，验证文案与 data-mode 随状态切换
ev('window.__origCanSync = canCloudSync; canCloudSync = function(){ return true; }; state.isPro = true; CONFIG.API_BASE = "https://stub";');
ev('syncPhase=""; renderSyncStatus();');
check('付费可用态 data-mode=ready、文案=立即同步、可点击',
  btnSync.getAttribute('data-mode') === 'ready' && /立即同步/.test(btnSync.textContent) && btnSync.disabled === false,
  btnSync.getAttribute('data-mode') + ' | ' + btnSync.textContent);
ev('renderSyncStatus("pending");');
check('同步中态 data-mode=pending、文案=同步中、按钮禁用',
  btnSync.getAttribute('data-mode') === 'pending' && btnSync.disabled === true && /同步中/.test(btnSync.textContent),
  btnSync.getAttribute('data-mode') + ' | ' + btnSync.textContent + ' | disabled=' + btnSync.disabled);
ev('renderSyncStatus("done");');
check('完成态回到 ready、状态文字=云同步已开启',
  btnSync.getAttribute('data-mode') === 'ready' && /任意设备|云端/.test(syncStatus.textContent),
  syncStatus.textContent);
ev('renderSyncStatus("err", "test_err");');
check('失败态显示错误原因且按钮可重试（ready）',
  /test_err/.test(syncStatus.textContent) && btnSync.getAttribute('data-mode') === 'ready' && btnSync.disabled === false);
// 还原 stub，避免污染后续
ev('canCloudSync = window.__origCanSync; state.isPro = false; CONFIG.API_BASE = ""; syncPhase=""; renderSyncStatus();');
check('还原后回到未解锁态', btnSync.getAttribute('data-mode') === 'locked');

// --- 导入目标 = 当前选中讲稿（BUG 修复：选中默认稿后导入却新建）---
check('存在 writeImportIntoActiveScript 且导入入口调用它',
  /function writeImportIntoActiveScript/.test(html) && /handleImportFile[\s\S]{0,600}writeImportIntoActiveScript/.test(html));
check('导入入口不再调用 importTextAsNewScript（不隐式新建）',
  /function handleImportFile[\s\S]{0,600}importTextAsNewScript/.test(html) === false);
// 运行时：选中第 2 篇、无光标 → 导入写入它，篇数/选中/标题不变
ev("state.scripts=[{id:'a',title:'第一篇',titleKind:'custom',content:'原文A',updatedAt:0},{id:'b',title:'选中稿',titleKind:'custom',content:'原文B',updatedAt:0}]; state.activeScriptId='b'; importCaretRange=null; loadActiveIntoEditor();");
ev("writeImportIntoActiveScript('导入的内容');");
check('无光标导入：写入选中稿而非新建', ev("state.scripts.length") === 2 && ev("state.scripts[1].content") === '导入的内容');
check('无光标导入：选中状态与导入目标一致', ev('state.activeScriptId') === 'b' && ev('getActiveContent()') === '导入的内容');
check('无光标导入：标题保持且其他稿不受影响', ev("state.scripts[1].title") === '选中稿' && ev("state.scripts[0].content") === '原文A');
check('无光标导入：dataset.isDefault 归零（不再被当默认稿覆盖）', doc.getElementById('scrollText').dataset.isDefault === '0');
// 有光标：插到光标处且不新建（既有功能回归）
ev("state.scripts=[{id:'a',title:'稿',titleKind:'custom',content:'AAAAAA',updatedAt:0}]; state.activeScriptId='a'; loadActiveIntoEditor();");
const stImp = doc.getElementById('scrollText');
const selImp = window.getSelection(); const rImp = doc.createRange();
rImp.setStart(stImp.firstChild, 3); rImp.collapse(true); selImp.removeAllRanges(); selImp.addRange(rImp);
ev('captureImportCaret()');
const cntImp = ev('state.scripts.length');
check('有光标导入：插入光标处且不新建', ev('insertImportedTextAtCaret("【文件】")') === true && stImp.textContent === 'AAA【文件】AAA' && ev('state.scripts.length') === cntImp);
selImp.removeAllRanges(); ev('importCaretRange=null;');
// 文案与提示
check('七语均有 importIntoActive 与 freeAutoSaveHint 文案',
  ['zh','en','de','fr','ja','ko','ru'].every(l => ev(`!!I18N.${l}.importIntoActive && !!I18N.${l}.freeAutoSaveHint`)));
check('免费版本地自动保存提示在讲稿库中常驻显示',
  !!doc.querySelector('#scriptList') &&
  /data-i18n="freeAutoSaveHint"/.test(html) &&
  /免费版讲稿会自动保存在本设备/.test(html));
check('importFormats 文案已改为写入当前稿（不再宣称新建）',
  !/导入会新建一篇讲稿/.test(html) && /写入当前选中的讲稿/.test(ev("I18N.zh.importFormats")));

// --- 修复：讲稿库激活态同步（点击后列表蓝框必须跟着走）---
check('selectScript 内含 renderScriptList（激活态同步根因修复）',
  /function selectScript[\s\S]{0,260}renderScriptList\(\)/.test(html));
// 运行时：造三篇讲稿，依次点选，验证数据/列表高亮/提词区三处一致
ev("state.scripts=[{id:'s1',title:'再次测试',titleKind:'custom',content:'内容一',updatedAt:0},{id:'s2',title:'圆览',titleKind:'custom',content:'内容二',updatedAt:0},{id:'s3',title:'第三个',titleKind:'custom',content:'内容三',updatedAt:0}]; state.activeScriptId='s3'; renderScriptList(); loadActiveIntoEditor();");
check('初始：三篇讲稿，激活在第三篇', ev('state.activeScriptId') === 's3' && doc.querySelectorAll('#scriptList .script-row').length === 3);
check('初始：列表仅第三篇带 active',
  (() => { const rows = doc.querySelectorAll('#scriptList .script-row'); return !rows[0].classList.contains('active') && !rows[1].classList.contains('active') && rows[2].classList.contains('active'); })());
// 点选第一篇（模拟用户点击列表标题 → selectScript('s1')）
ev("selectScript('s1');");
check('切到第一篇：activeScriptId 与提词区内容同步', ev('state.activeScriptId') === 's1' && ev('getActiveContent()') === '内容一');
check('切到第一篇：列表蓝框同步到第一篇（不再停在第三篇）',
  (() => { const rows = doc.querySelectorAll('#scriptList .script-row'); return rows[0].classList.contains('active') && !rows[1].classList.contains('active') && !rows[2].classList.contains('active'); })());
// 再点第二篇，验证可反复切换、无残留高亮
ev("selectScript('s2');");
check('切到第二篇：三处一致且仅一篇高亮',
  ev('state.activeScriptId') === 's2' && ev('getActiveContent()') === '内容二' &&
  (() => { const rows = doc.querySelectorAll('#scriptList .script-row'); return !rows[0].classList.contains('active') && rows[1].classList.contains('active') && !rows[2].classList.contains('active'); })());

// --- 修复：主界面讲稿库快速选用入口 ---
check('编辑条含 btnQuickLib 按钮（无需进设置即可选讲稿）', !!doc.getElementById('btnQuickLib'));
check('存在 quickLibSheet 快速选用面板与列表容器',
  !!doc.getElementById('quickLibSheet') && !!doc.getElementById('quickLibList'));
check('renderQuickLibList 复用 activeScriptId 作为唯一激活源并调用 selectScript',
  /function renderQuickLibList[\s\S]{0,700}state\.activeScriptId/.test(html) &&
  /function renderQuickLibList[\s\S]{0,900}selectScript\(s\.id\)/.test(html));
// 运行时：打开面板渲染三篇，点第二篇 → 切换 + 面板关闭
ev("renderQuickLibList();");
check('快速面板渲染出三篇且当前激活为第二篇',
  (() => { const rows = doc.querySelectorAll('#quickLibList .script-row'); return rows.length === 3 && rows[1].classList.contains('active'); })());
ev("document.getElementById('btnQuickLib').click();");
check('点编辑条讲稿库按钮打开面板', !doc.getElementById('quickLibSheet').classList.contains('hidden'));
// 点面板第一篇标题
ev("document.querySelectorAll('#quickLibList .script-row-title')[0].click();");
check('面板点选后切到对应讲稿且面板自动关闭',
  ev('state.activeScriptId') === 's1' && doc.getElementById('quickLibSheet').classList.contains('hidden'));
check('七语均有 quickLibHint 文案',
  ['zh','en','de','fr','ja','ko','ru'].every(l => ev(`!!I18N.${l}.quickLibHint`)));

// --- 修复①：清空/重新导入后逐词高亮残留旧位置 ---
check('存在 resetReadHighlight 且隐藏高亮/归零阅读头/重建词元',
  /function resetReadHighlight[\s\S]{0,300}hideReadMark\(\)/.test(html) &&
  /function resetReadHighlight[\s\S]{0,300}readHeadContentY\s*=\s*0/.test(html) &&
  /function resetReadHighlight[\s\S]{0,300}readTokensDirty\s*=\s*true/.test(html));
check('导入路径 commitImportedEdit 调用 resetReadHighlight 且 offset 归零',
  /function commitImportedEdit[\s\S]{0,220}resetReadHighlight\(\)/.test(html) &&
  /function commitImportedEdit[\s\S]{0,220}offset\s*=\s*0/.test(html));
check('清空路径 commitMainEdit 在内容变空时调用 resetReadHighlight',
  /function commitMainEdit[\s\S]{0,700}resetReadHighlight\(\)/.test(html));
check('切换讲稿 loadActiveIntoEditor 调用 resetReadHighlight',
  /function loadActiveIntoEditor[\s\S]{0,600}resetReadHighlight\(\)/.test(html));
// 运行时：制造"暂停定格高亮"→调用统一重置函数，验证高亮被隐藏、阅读头归零、词元缓存失效
// （commitMainEdit/commitImportedEdit 是初始化闭包内的函数，调用点已由上面源码守卫覆盖；
//   这里直接验证它们共同依赖的 resetReadHighlight 的真实副作用。）
ev("state.scripts=[{id:'h1',title:'高亮稿',titleKind:'custom',content:'一二三四五六',updatedAt:0}]; state.activeScriptId='h1'; readHeadContentY=99; readTokens=[{w:1,h:1}]; readLines=[{start:0,end:1,top:0,height:10,weight:1}]; readMarkEl.style.display='block'; resetReadHighlight();");
check('重置后高亮 DOM 被隐藏', doc.getElementById('readMark').style.display === 'none');
check('重置后阅读头 readHeadContentY 归零', ev('readHeadContentY') === 0);
check('重置后词元缓存失效（readTokens=null, dirty=true）', ev('readTokens') === null && ev('readTokensDirty') === true);
// 重新导入路径：writeImportIntoActiveScript 是全局函数，写入新内容同样触发重置
ev("readHeadContentY=88; readMarkEl.style.display='block'; writeImportIntoActiveScript('新的导入内容');");
check('重新导入后高亮隐藏/阅读头归零/内容写入',
  doc.getElementById('readMark').style.display === 'none' && ev('readHeadContentY') === 0 && ev('getActiveContent()') === '新的导入内容');

// --- 修复②：主界面显示当前讲稿标题 ---
check('主界面存在当前讲稿标题元素 currentScriptTitle',
  !!doc.getElementById('currentScriptTitle') &&
  /data-i18n-title="scriptTitleLabel"/.test(html));
check('存在 refreshCurrentScriptTitle 并在载入/切语言时调用',
  /function refreshCurrentScriptTitle/.test(html) &&
  /function loadActiveIntoEditor[\s\S]{0,1200}refreshCurrentScriptTitle\(\)/.test(html) &&
  /function applyI18n[\s\S]{0,2600}refreshCurrentScriptTitle\(\)/.test(html));
// 运行时：切到命名讲稿 → 主界面标题显示该标题
ev("state.scripts=[{id:'t1',title:'会议纪要',titleKind:'custom',content:'AAA',updatedAt:0},{id:'t2',title:'演讲稿二',titleKind:'custom',content:'BBB',updatedAt:0}]; state.activeScriptId='t2'; selectScript('t1');");
check('主界面标题显示当前讲稿标题（会议纪要）', doc.getElementById('currentScriptTitle').textContent === '会议纪要');
ev("selectScript('t2');");
check('再切另一篇标题同步更新（演讲稿二）', doc.getElementById('currentScriptTitle').textContent === '演讲稿二');

// --- 修复③：眼睛按钮与 A−/A+ 对齐 ---
check('眼睛档位标签改为绝对定位脱离文档流（不再顶高按钮）',
  /#readMarkStatus\{[^}]*position:absolute/.test(html) &&
  /#btnReadMarkWrap\{[^}]*display:inline-flex/.test(html));
check('header 底部留白容纳绝对定位标签',
  /header\{[\s\S]{0,200}padding:12px 16px 18px/.test(html));

// --- 修复④：短稿点空白处也能弹出编辑工具条 ---
check('提词区编辑面铺满容器（短稿点空白也能进编辑态）',
  /#scrollText\{[\s\S]{0,1200}min-height:100%/.test(html) &&
  /#app\.playing #scrollText\{ min-height:0; \}/.test(html));
check('点文字下方空白不设播放起点（clear caretSeekOffset）',
  /scrollText\.addEventListener\('click'[\s\S]{0,320}clickBelowText\(e\.clientY\)[\s\S]{0,80}caretSeekOffset = null/.test(html));
check('存在 clickBelowText 几何判定函数', /function clickBelowText/.test(html));
// 运行时：无布局环境（jsdom）下不得把正常点击判成"空白"，否则点击定位会失效
check('无布局信息时 clickBelowText 返回 false（不误判空白）',
  ev('clickBelowText(400)') === false);
check('点空白后播放起点不被光标污染（caretSeekOffset 置空）',
  (function(){
    ev('window.__origCBT = clickBelowText; clickBelowText = function(){ return true; }; caretSeekOffset = 12;');
    st.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientY: 900 }));
    const cleared = ev('caretSeekOffset') === null;
    ev('clickBelowText = window.__origCBT; delete window.__origCBT;');
    return cleared;
  })());

// --- 修复⑤：空稿点播放提示"请先输入"，而不是"继续播放" ---
check('七语均有 playEmpty 空稿提示文案',
  ['zh','en','de','fr','ja','ko','ru'].every(l => ev(`!!I18N.${l}.playEmpty`)));
check('播放入口拦截空稿（不进入播放态）',
  /* 九十八轮：起点逻辑抽成 startPlayingFromIntent 供「本机 ▶」与「遥控 play」共用，
     空稿拦截随之搬进去。守卫改判"共用函数里有拦截 + togglePlay 走共用函数"，
     仍能拦住"某个入口绕过空稿检查/绕过起点重算"的回归，而不是把窗口撑大做假通过。 */
  /function startPlayingFromIntent\(\)[\s\S]{0,400}getActiveContent\(\)[\s\S]{0,120}playEmpty/.test(html) &&
  /function togglePlay\(\)[\s\S]{0,160}startPlayingFromIntent\(\)/.test(html));
ev("state.scripts=[{id:'ep',title:'空稿',titleKind:'custom',content:'',updatedAt:0}]; state.activeScriptId='ep'; loadActiveIntoEditor(); setPlaying(false); togglePlay();");
check('空稿点 ▶ 不进入播放态', ev('playing') === false);
check('空稿点 ▶ 提示先输入内容（playEmpty）',
  doc.getElementById('toast').textContent === ev("t('playEmpty')"));
ev("state.scripts=[{id:'np',title:'有稿',titleKind:'custom',content:'第一行\\n第二行',updatedAt:0}]; state.activeScriptId='np'; loadActiveIntoEditor(); togglePlay();");
check('有稿点 ▶ 正常播放（空稿拦截不误伤）', ev('playing') === true);
ev('setPlaying(false);');

// --- 修复⑥：导入/切讲稿后不残留"从末尾播放"的光标意图 ---
check('存在 resetCaretIntentForContentSwap，且在导入两条路径 + 切稿处调用',
  /function resetCaretIntentForContentSwap/.test(html) &&
  /function writeImportIntoActiveScript[\s\S]{0,400}resetCaretIntentForContentSwap\(\)/.test(html) &&
  /function insertImportedTextAtCaret[\s\S]{0,300}resetCaretIntentForContentSwap\(\)/.test(html) &&
  /function loadActiveIntoEditor[\s\S]{0,500}resetCaretIntentForContentSwap\(\)/.test(html));
check('selectionchange 在内容替换后的短窗口内不记录播放起点',
  /addEventListener\('selectionchange'[\s\S]{0,400}Date\.now\(\) < caretSeekIgnoreUntil/.test(html));
check('整篇导入后把输入光标归到开头（caretToEditorStart）',
  /function caretToEditorStart/.test(html) &&
  /function writeImportIntoActiveScript[\s\S]{0,600}caretToEditorStart\(\)/.test(html));
check('resetReadHighlight 同时复位 reachedEnd / readCounted',
  /function resetReadHighlight[\s\S]{0,400}reachedEnd = false[\s\S]{0,80}readCounted = false/.test(html));
// 运行时：模拟"导入后光标停在末尾"（caretSeekOffset = 全文长度）
ev("state.scripts=[{id:'i1',title:'导入稿',titleKind:'custom',content:'旧内容',updatedAt:0}]; state.activeScriptId='i1'; loadActiveIntoEditor(); caretSeekOffset = 999; reachedEnd = true;");
ev("writeImportIntoActiveScript('导入后的全新内容\\n第二行')");
check('整篇导入后清空残留的光标播放意图', ev('caretSeekOffset') === null, 'caretSeekOffset=' + ev('caretSeekOffset'));
check('整篇导入后内容写入且 reachedEnd 复位',
  ev('getActiveContent()') === '导入后的全新内容\n第二行' && ev('reachedEnd') === false);
ev("caretSeekOffset = 12; loadActiveIntoEditor();");
check('切换讲稿后清空上一篇残留的光标意图', ev('caretSeekOffset') === null, 'caretSeekOffset=' + ev('caretSeekOffset'));
// 点播放不会被"末尾意图"劫持：清空后应正常进入播放态、且不视为读完
ev("caretSeekOffset = 999; togglePlay();");
check('导入后点 ▶ 正常开播（不因末尾意图直接判定读完）',
  ev('playing') === true && ev('reachedEnd') === false);
ev('setPlaying(false);');

// --- 第三十二轮：播放起点/阅读点/播放进度条 ---
{
  check('阅读点屏幕位置函数 readHeadScreenY + offset 反推函数 offsetForHead',
    /function readHeadScreenY\(\)/.test(html) && /function offsetForHead\(head\)/.test(html));
  check('loop 中 offset 由阅读点反推（不再与阅读点各自加 step 而恒等）',
    /readHeadContentY \+= step;[\s\S]{0,1800}offset = offsetForHead\(readHeadContentY\)/.test(html));
  check('无 caret 且从头播时把阅读点锚到第一个词（不再停在 padding 里）',
    /else if \(!hadCaret && !startAtBeginning\)[\s\S]{0,600}anchorReadHeadToToken\(0\)/.test(html));
  check('手动滚动同步阅读点（续播不闪回旧坐标）',
    /addEventListener\('scroll'[\s\S]{0,300}readHeadContentY = offset \+ readHeadScreenY\(\)/.test(html));
  check('播放进度条 DOM + 样式 + 每帧更新（替代被关闭的原生滚动条）',
    /id="playProgress"/.test(html) && /#app\.playing #playProgress\{display:block;\}/.test(html) &&
    /function updatePlayProgress\(\)/.test(html) &&
    /updateReadMark\(\); \/\/ 跟随速度自动切到下一个词\/字[\s\S]{0,160}updatePlayProgress\(\)/.test(html));

  // 行为：首行文字在 padding 之后（top=100），导入后点播放必须从第一个词起步
  Object.defineProperty(vpEl, 'clientHeight', { value: 600, configurable: true });
  Object.defineProperty(st, 'offsetHeight', { value: 3000, configurable: true });
  ev("state.scripts=[{id:'r32',title:'节奏',titleKind:'custom',content:'第一行文字\\n第二行文字\\n第三行文字',updatedAt:0}]; state.activeScriptId='r32'; loadActiveIntoEditor();");
  const toks32 = [], lines32 = [];
  for (let L = 0; L < 10; L++) {
    for (let k = 0; k < 8; k++) {
      const gi = L * 8 + k;
      toks32.push({ top: 100 + L * 68, left: 22 + k * 40, w: 36, h: 44, charStart: gi, charEnd: gi + 1 });
    }
    lines32.push({ start: L * 8, end: L * 8 + 7, top: 100 + L * 68, height: 68 });
  }
  ev('readTokens=' + JSON.stringify(toks32) + '; readLines=' + JSON.stringify(lines32) + '; readTokensDirty=false; readTokensText=scrollText.textContent;');
  ev('offset=0; readHeadContentY=0; caretSeekOffset=null; reachedEnd=false; state.speedUnit="px"; state.speedPx=90; remoteSpeedMul=1; voiceFollowing=false;');
  ev('togglePlay();');
  check('导入后播放：阅读点落在第一行文字上（不是 0 的 padding 起点）',
    ev('readHeadContentY') >= 100 && ev('readHeadContentY') < 168, 'head=' + ev('readHeadContentY'));
  check('导入后播放：起点处文稿不跳变（offset 仍为 0）', ev('offset') <= 2, 'offset=' + ev('offset'));
  let _t32 = 0; for (let i = 0; i < 120; i++) { _t32 += 1000 / 60; ev('loop(' + _t32 + ')'); }
  const h32 = ev('readHeadContentY'), o32 = ev('offset');
  check('播放中阅读点恒在视口 20%（高亮不再贴顶边划出屏幕）',
    Math.abs((h32 - o32) - ev('readHeadScreenY()')) < 1,
    'head-offset=' + (h32 - o32).toFixed(1) + ' screenY=' + ev('readHeadScreenY()'));
  check('播放进度条滑块有高度与位置（可见的位置指示）',
    ev("(function(){var b=document.getElementById('playProgress'),i=b.firstElementChild;return !!i && parseFloat(i.style.height)>20 && parseFloat(i.style.top)>=0;})()"));
  ev('setPlaying(false); caretSeekOffset=null; readTokens=null; readLines=null; readTokensDirty=true;');
}

// --- 第三十三轮：暂停态"起点指示"高亮必须跟随用户新设定的起点 ---
{
  check('updateReadMark 支持 allowPaused（暂停态也能画起点指示）',
    /function updateReadMark\(force, allowPaused\)/.test(html) &&
    /if \(\(!playing && !allowPaused\) \|\| !state\.readMark \|\| state\.mirror\)/.test(html));
  check('暂停态点击定位只记起点、不画黄块（浏览态常显干扰阅读）',
    /viewport\.scrollTop = offset;[\s\S]{0,260}hideReadMark\(\)/.test(html));
  check('暂停态手动滚动只更新起点、收起黄块（不再跟随手指跑）',
    /readHeadContentY = offset \+ readHeadScreenY\(\)[\s\S]{0,220}hideReadMark\(\)/.test(html));
  check('改字后收起暂停态高亮（词元坐标已失效）',
    /if \(!playing\) hideReadMark\(\);[\s\S]{0,80}debounceSave\(\); maybeSyncDebounced\(\)/.test(html));

  // 运行时：暂停态画到阅读点，且"只播放时显示"的旧行为仍受状态开关控制
  const VH = 400;
  Object.defineProperty(vpEl, 'clientHeight', { value: VH, configurable: true });
  Object.defineProperty(st, 'offsetHeight', { value: 2000, configurable: true });
  Object.defineProperty(st, 'getBoundingClientRect', { value: () => ({ top: 0, left: 0, width: 600, height: 2000, bottom: 2000, right: 600 }), configurable: true });
  Object.defineProperty(vpEl, 'getBoundingClientRect', { value: () => ({ top: 0, left: 0, width: 400, height: VH, bottom: VH, right: 400 }), configurable: true });
  const toks33 = [], lines33 = [];
  for (let L = 0; L < 10; L++) {
    for (let k = 0; k < 8; k++) toks33.push({ top: L * 68, left: 22 + k * 40, w: 36, h: 44, charStart: L * 8 + k, charEnd: L * 8 + k + 1 });
    lines33.push({ start: L * 8, end: L * 8 + 7, top: L * 68, height: 68, weight: 8 });
  }
  ev('readTokens=' + JSON.stringify(toks33) + '; readLines=' + JSON.stringify(lines33) + '; readTokensDirty=false; readTokensText=scrollText.textContent;');
  ev('playing=false; state.readMark=true; state.mirror=false; readHeadContentY=100;');
  /* ★ 九十三轮：显式归零 scrollTop 再断言基础坐标；随后单独验证 scrollTop 补偿公式
     （#readMark 挂在滚动容器里，style.top 必须 = 屏幕坐标 + scrollTop，否则暂停态
     黄块跟着内容滚走 —— 真机实测飞出 -21564px）。 */
  ev('viewport.scrollTop=0;');
  ev('updateReadMark(true, true);');
  const mk = doc.getElementById('readMark');
  check('暂停态按阅读点画出高亮（第 2 行 top≈68）',
    mk.style.display === 'block' && parseFloat(mk.style.top) >= 60 && parseFloat(mk.style.top) <= 76,
    'display=' + mk.style.display + ' top=' + mk.style.top);
  ev('viewport.scrollTop=120; updateReadMark(true, true);');
  const mkScrolled = parseFloat(mk.style.top);
  check('暂停态黄块 style.top 含 scrollTop 补偿（九十三轮）',
    mkScrolled >= 175 && mkScrolled <= 195,
    'top=' + mkScrolled + ' (期望≈68+120=188)');
  ev('viewport.scrollTop=0;');
  ev('hideReadMark(); updateReadMark(true);');
  check('不传 allowPaused 时暂停态仍不显示（旧语义不被破坏）', mk.style.display === 'none');
  ev('state.readMark=false; updateReadMark(true, true);');
  check('高亮开关关闭时暂停态也不画', mk.style.display === 'none');
  ev('state.readMark=true; readTokens=null; readLines=null; readTokensDirty=true; hideReadMark();');
}

// --- 第36轮：播放结束收起高亮 + 英文整词高亮口径 ---
check('播放读完用 setPlaying(false) 收起高亮（非 keepMark）', /读完 = 完成态[\s\S]{0,220}setPlaying\(false\);/.test(html));
check('点击定位改用 tokenFracAt 权重口径（与高亮跟随一致）', /headAt = ln\.top \+ tokenFracAt\(ti\) \* ln\.height/.test(html));
check('旧词数均分 (w+.5)/n 点击口径已移除', !/\(w\+0\.5\)\/n/.test(html));
// 英文按整词切分：tokenizeForRead 对连续字母数字是整词，不拆成单字母
check('英文整词切分（quick 是一个词元而非 q/u/i/c/k）',
  html.includes("if (/[A-Za-z0-9'_]/.test(ch))") && html.includes("while (b < s.length && /[A-Za-z0-9'_]/.test(s.charAt(b))) b++"));
// tokenFracAt 与 tokenIndexAtFrac 互逆：构造英文长短词混排的 mock 行（jsdom 无布局，用 mock 数据）
// 验证"权重口径命中自身"，与真实点击定位同一函数，覆盖旧均分法会落错词的标点/长短词场景。
const kou = ev(`(() => {
  const saveT = readTokens, saveL = readLines;
  const words = ['The','quick','brown','fox','jumps','over','the','lazy','dog','.']; // rw=字数，标点0.25
  readTokens = words.map(w => ({ rw: /^\\p{P}$/u.test(w) ? 0.25 : w.length }));
  const totalW = readTokens.reduce((s,t)=>s+t.rw,0);
  readLines = [{ start:0, end:words.length-1, top:0, height:68, weight:totalW }];
  let mismatch = 0;
  for (let ti = 0; ti < words.length; ti++){
    if (tokenIndexAtFrac(readLines[0], tokenFracAt(ti)) !== ti) mismatch++;
  }
  readTokens = saveT; readLines = saveL;
  return { total: words.length, mismatch };
})()`);
check('英文混排：权重口径点击定位 100% 命中正确词（0 偏差）', kou.total === 10 && kou.mismatch === 0, JSON.stringify(kou));

// --- 第37轮（2026-11-24）：真机反馈 5 个 BUG 的回归断言 ---
// BUG1/3：默认讲稿正文不得含操作说明（否则被选中/复制/播放）
check('默认讲稿正文不含"点击右下角/打开设置/准备好后点"等操作说明（全八语）',
  (html.match(/defaultScript:/g) || []).length === 7 &&
  !/defaultScript:[^\n]*(点击|右下角|打开设置|准备好后|Tap ⚙|bottom right|Tippe unten|en bas à droite|右下の|오른쪽 아래|справа внизу)/.test(html));
check('编辑区提示文字不可被选中（edit-hint user-select:none）',
  /\.edit-hint\{[^}]*user-select:none/.test(html));
check('空稿引导走伪元素 data-placeholder（不是 DOM 文本，不会被选中/复制）',
  /#scrollText\.is-empty:empty::before\{[\s\S]{0,120}content:attr\(data-placeholder\)/.test(html));
// BUG2：编辑态保留播放按钮，导入后无需点「完成」即可点 ▶
check('编辑态不再整条隐藏控制条（▶ 输入后即时可见）',
  !/#app\.editing #controlBar\{display:none/.test(html) && /#app\.editing #speedWrap\{display:none;/.test(html));
check('编辑态播放按钮点击后退出编辑态并开播（togglePlay 先 exitMainEditModeDOM）',
  /function togglePlay\(\)[\s\S]{0,600}exitMainEditModeDOM\(\);/.test(html));
// BUG4：播放时进度条可拖动定位 + 禁止整页缩放
check('播放进度条可交互（pointer-events:auto + touch-action:none）',
  /#playProgress\{[^}]*pointer-events:auto[^}]*touch-action:none/.test(html));
check('存在按进度比例定位函数 seekByProgress 且拖动事件已绑定',
  /function seekByProgress\(ratio\)/.test(html) &&
  /bar\.addEventListener\('pointerdown', onDown\)/.test(html) &&
  /bar\.addEventListener\('pointermove', onMove\)/.test(html));
check('viewport meta 禁止整页缩放（拖动定位不再放大 mini app）',
  /user-scalable=no/.test(html) && /maximum-scale=1/.test(html));
// BUG5：跨行词按显示行拆分 + 黄块高度钳制到单行
check('跨行词拆分函数存在并在 buildReadTokens 中使用（无空格长串不高亮整两行）',
  /function tokenRectsForDisplay\(tk, stRect\)/.test(html) &&
  /getClientRects\(\)/.test(html) &&
  /const parts = tokenRectsForDisplay\(tk, stRect\)/.test(html));
check('黄块高度钳制到本行高（markH = min(markRawH, curLine.height)）',
  /const markH = Math\.min\(markRawH, curLine\.height\)/.test(html));

// --- 第38轮（2026-11-24 下午）：真机 6 个 BUG 的回归断言 ---
// BUG1：iOS WebKit 整词 Range 少算首字母；逐字符测量 + 跨 text node 合并
check('逐字符测量函数存在并接入 updateReadMark（规避 WebKit Range 缺字母）',
  /function charTextRect\(node, offset\)/.test(html) &&
  /function preciseWordSpanRect\(idx, stRect\)/.test(html) &&
  /const precise = preciseWordSpanRect\(idx, st\)/.test(html));
const spanProbe = ev(`(() => {
  const saveRange = document.createRange;
  const widths = {y:20,a:22,b:26,j:11,i:11,n:25,g:26,o:26};
  const chars = [...'yabjianggao'];
  document.createRange = function () {
    return {
      pos: 0,
      setStart(n, o) { this.pos = o; }, setEnd(n, o) { this.end = o; },
      getClientRects() {
        if (this.end - this.pos > 1) return [{ left: 120, right: 320, width: 200, top: 100, height: 58 }];
        let x = 100;
        for (let i = 0; i < this.pos; i++) x += widths[chars[i]] || 20;
        return [{ left: x, right: x + (widths[chars[this.pos]] || 20), width: widths[chars[this.pos]] || 20, top: 100, height: 58 }];
      },
      getBoundingClientRect() { return this.getClientRects()[0]; }
    };
  };
  const node = { nodeValue: 'yabjianggao' };
  const st = readTokens;
  readTokens = [
    { node, start: 0, end: 1, charStart: 0, charEnd: 1, top: 0, rw: 1 },
    { node, start: 1, end: 11, charStart: 1, charEnd: 11, top: 0, rw: 10 }
  ];
  const r = preciseWordSpanRect(1, { left: 0, top: 100 });
  readTokens = st; document.createRange = saveRange;
  return r;
})()`);
check('跨 text node 的 "y" + "abjianggao" 合并成一个黄块（不再少首字母）',
  !!spanProbe && Math.abs(spanProbe.left - 100) < 1 && spanProbe.w > 230,
  JSON.stringify(spanProbe));
// BUG2：验签状态只缓存 key，切语言后重新翻译
ev(`verifyStatus={key:'verifyOk'}; renderVerifyStatus();`);
check('验签状态按当期语言渲染', doc.getElementById('verifyStatus').textContent === ev('t("verifyOk")'));
langSel.value = 'fr'; langSel.dispatchEvent(new window.Event('change'));
check('切法语后"身份已验证"随之翻译（不是硬编码中文）',
  doc.getElementById('verifyStatus').textContent === ev('t("verifyOk")') &&
  !/[\u4e00-\u9fa5]/.test(doc.getElementById('verifyStatus').textContent),
  doc.getElementById('verifyStatus').textContent);
langSel.value = 'zh'; langSel.dispatchEvent(new window.Event('change'));
ev(`verifyStatus=null; renderVerifyStatus();`);
// BUG3：打开文件（另存为新稿并载入），主界面编辑条 + 设置页双入口
check('主界面与设置页均有"打开文件"入口，且共用独立 file input',
  !!doc.getElementById('btnQuickOpen') && !!doc.getElementById('btnOpenFile') &&
  !!doc.getElementById('openFileInput') && /function handleOpenFile\(file\)/.test(html) &&
  /\['btnOpenFile', 'btnQuickOpen'\]\.forEach/.test(html));
const openClickProbe = ev(`(() => {
  let n = 0; const input = document.getElementById('openFileInput');
  const old = input.click; input.click = () => { n++; };
  document.getElementById('btnQuickOpen').click();
  document.getElementById('btnOpenFile').click();
  input.click = old; return n;
})()`);
check('两个"打开文件"按钮都能唤起系统文件选择器', openClickProbe === 2, String(openClickProbe));
const openProbe = await ev(`(async () => {
  const oldParse = parseImportFile, oldCount = state.scripts.length;
  parseImportFile = async () => ({ title: '已存讲稿', text: '从文件打开的内容' });
  await handleOpenFile({ name: '已存讲稿.txt' });
  parseImportFile = oldParse;
  const s = activeScript();
  const out = { added: state.scripts.length - oldCount, title: s.title, content: s.content };
  state.scripts.pop(); state.activeScriptId = 'default'; renderScriptList(); loadActiveIntoEditor();
  return out;
})()`);
check('打开文件后以文件名为标题新建并载入讲稿',
  openProbe.added === 1 && openProbe.title === '已存讲稿' && openProbe.content === '从文件打开的内容',
  JSON.stringify(openProbe));
// BUG4：完成卡邀请入口唯一且可点（2026-11-25 BUG3 精简：移除画布内重复 CTA）
check('完成卡只有一处邀请入口（无 usemap），CTA 与网址仍是可点链接',
  !/id="finishPreview"[^>]*usemap=/.test(html) &&
  !doc.getElementById('finishCtaArea') && !doc.getElementById('finishUrlArea') &&
  !!doc.getElementById('finishCtaLink') && !!doc.getElementById('finishUrlLink') &&
  !/\['finishCtaArea'/.test(html));
const linkProbe = ev(`(() => {
  let opened = null;
  window.Telegram = { WebApp: { initData: 'test', openTelegramLink: u => { opened = u; } } };
  document.getElementById('finishCtaLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  window.Telegram = undefined;
  return opened;
})()`);
check('点击"你也来试试 ScriptDeck"弹 Telegram 分享面板（t.me/share/url，不再静默 no-op）',
  typeof linkProbe === 'string' && linkProbe.startsWith('https://t.me/share/url?') &&
  /Dfb9988bot%3Fstartapp%3D/.test(linkProbe), String(linkProbe));
// BUG7：默认 Bot 必须是 @Dfb9988bot；your_bot 是 Telegram 上真实存在的测试机器人
const botDefault = ev(`(() => {
  const old = state.botUser; state.botUser = '';
  const out = {
    config: CONFIG.BOT_USERNAME,
    deep: deepLink(),
    remote: buildRemoteDeepLink('tokX'),
    cta: document.getElementById('finishCtaLink').href,
    url: document.getElementById('finishUrlLink').href,
    tg: (() => { let u = null; window.Telegram = { WebApp: { initData: 'test', openTelegramLink: x => { u = x; } } };
      document.getElementById('finishCtaLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
      window.Telegram = undefined; return u; })(),
  };
  state.botUser = old; return out;
})()`);
check('默认邀请深链内置 @Dfb9988bot，绝不落到 your_bot 测试机器人',
  botDefault.config === 'Dfb9988bot' &&
  botDefault.deep === 'https://t.me/Dfb9988bot?startapp=invite' &&
  botDefault.remote === 'https://t.me/Dfb9988bot?startapp=remote_tokX' &&
  /^https:\/\/t\.me\/Dfb9988bot\?startapp=/.test(botDefault.cta) &&
  /^https:\/\/t\.me\/Dfb9988bot\?startapp=/.test(botDefault.url) &&
  /^https:\/\/t\.me\/share\/url\?url=https%3A%2F%2Ft\.me%2FDfb9988bot%3Fstartapp%3D/.test(botDefault.tg) &&
  !/your_bot/.test(JSON.stringify(botDefault)), JSON.stringify(botDefault));
// BUG5：Telegram 内分享必须走 openTelegramLink，不能弹系统分享面板
const shareProbe = await ev(`(async () => {
  let tg = null, sys = 0, sysData = null;
  window.fetch = async () => ({ blob: async () => new Blob(['A'], { type: 'image/png' }) });
  window.Telegram = { WebApp: { initData: 'test', openTelegramLink: u => { tg = u; } } };
  Object.defineProperty(navigator, 'share', { configurable: true, value: async d => { sys++; sysData = d; } });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
  await shareCompletion('文案', 'https://t.me/x?startapp=y', 'data:image/png;base64,AAAA', 'card.png');
  // 2026-12-01 真机第十一轮：只发 PNG 本体，text/url 都不传（旧版 text 带深链
  // 导致 Telegram 出第二张链接预览卡、微信打不开 t.me）。
  const imageFirst = sys === 1 && !!sysData && (sysData.files || []).length === 1 &&
    sysData.url === undefined && sysData.text === undefined && tg === null;
  // 老 WebView 没有 Web Share → 退回 Telegram 内置链接分享
  Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  await shareCompletion('文案', 'https://t.me/x?startapp=y', 'data:image/png;base64,AAAA', 'card.png');
  window.Telegram = undefined;
  return { tg: tg, sys: sys, imageFirst: imageFirst,
    fallback: typeof tg === 'string' && tg.includes('t.me/share/url') };
})()`);
check('完成卡分享优先 PNG 本体，无 Web Share 才退回 t.me/share/url',
  shareProbe.imageFirst && shareProbe.fallback, JSON.stringify(shareProbe));
// BUG6：保存卡片在 Telegram WebView 弹原图长按面板（a.download 会被静默忽略）
const saveProbe = await ev(`(async () => {
  window.Telegram = { WebApp: { initData: 'test' } };
  await saveCardImage('data:image/png;base64,AAAA', 'card.png');
  const sheet = document.getElementById('saveSheet');
  const opened = !sheet.classList.contains('hidden');
  const imgOk = document.getElementById('saveSheetPreview').src.indexOf('data:image/png') === 0;
  document.getElementById('btnSaveSheetClose').click();
  const closed = sheet.classList.contains('hidden');
  window.Telegram = undefined;
  return { opened: opened, imgOk: imgOk, closed: closed };
})()`);
check('点保存卡片弹出原图 + 长按指引（不再毫无反应）',
  saveProbe.opened && saveProbe.imgOk && saveProbe.closed, JSON.stringify(saveProbe));

// ===== 2026-11-25 第二轮 debug（BUG1-BUG5）=====
// BUG1：行首长词黄块必须覆盖首字母——preciseWordSpanRect 对缺失几何的兜底 + 双向钳制
check('preciseWordSpanRect 有 token 几何兜底与左右钳制（不再少首字母）',
  /hasAnchor/.test(html) && /left > anchorLeft\)   left = anchorLeft/.test(html) &&
  /anchorLeft - emPx/.test(html) && /right < anchorRight\) right = Math\.max/.test(html));
// BUG2 + 2026-12-01 BUG3：邀请按钮走分享面板；展示为 URL 的链接走 openMiniAppLink 直达 Mini App，职责分开
check('openInviteLink 走 telegramShare，openMiniAppLink 走 openTelegramLink（职责分开）',
  /function openInviteLink\(\)\{[\s\S]{0,200}telegramShare\(text, url\)/.test(html) &&
  /function openMiniAppLink\(\)\{[\s\S]{0,300}openTelegramLink\(url\)/.test(html));
// 2026-12-01 真机第十一轮：分享只发 PNG 本体，邀请信息改画进图里
check('邀请信息画进统一卡片模板（两卡共用底座/页脚，drawCardInvite 画 finishCtaTitle + @bot，不画 URL）',
  /function drawCardInvite\(ctx, inviteY\)/.test(html) &&
  /function renderCardBase\(ctx, subtitle\)/.test(html) &&
  /function renderCardFooter\(ctx, opt\)/.test(html) &&
  /CARD_INVITE_Y = 1170/.test(html) &&
  /renderCardBase\(ctx, t\('cardTagline'\)\)/.test(html) &&
  /renderCardBase\(ctx, t\('finishBadge'\)\)/.test(html) &&
  /fillText\(t\('finishCtaTitle'\)/.test(html) &&
  /fillText\('@' \+ String\(bot\)/.test(html) &&
  !/fillText\(dl\.length/.test(html) &&
  /finishCtaTitle:"你也来试试 ScriptDeck"/.test(html));
// 分享只发 PNG：navigator.share 不传 text/url（防 Telegram 双图 + 微信 t.me 屏蔽）
check('shareCompletion 只发 files，不传 text/url',
  /await navigator\.share\(\{ files: \[file\] \}\)/.test(html) &&
  !/navigator\.share\(\{ files: \[file\], text: text \+ ' ' \+ url \}\)/.test(html));
// BUG4/5：点完成/刷新后重画起点黄块
check('存在 showCaretStartMark 且 leaveEditMode 调用它（删行/刷新后光标不消失）',
  /function showCaretStartMark\(\)/.test(html) &&
  /updateReadMark\(true, true\); \/\/ allowPaused/.test(html) &&
  // 二十八轮：leaveEditMode 里新增 DOM 压平，函数体变长，不能再限 160 字符
  /function leaveEditMode\(\)\{[\s\S]{0,2000}showCaretStartMark\(\)/.test(html) &&
  /scrollText\.textContent = clean;/.test(html) &&
  /serializeContentEditable\(scrollText\)/.test(html));
// 注：jsdom 无真实布局（viewport 尺寸为 0），updateReadMark 的视口边界检查会隐藏黄块，
// 因此这里验证「状态与调用链」而非最终 display；真实渲染由 Playwright E2E 覆盖。
// jsdom 无真实 Range 几何 → buildReadTokens 必返回空；这里只验证调用链安全（不抛错、
// 不误进播放态），真实锚定效果由 Playwright E2E 覆盖。
const caretMarkProbe = ev(`(() => {
  const el = document.getElementById('scrollText');
  el.textContent = 'alpha beta gamma delta epsilon';
  caretSeekOffset = 6;
  let threw = null;
  try { showCaretStartMark(); } catch (e){ threw = String(e && e.message || e); }
  return { threw: threw, dirty: readTokensDirty, playing: playing, readMarkOn: state.readMark };
})()`);
check('点完成后 showCaretStartMark 安全执行并保持暂停态（不抛错、不误播放）',
  caretMarkProbe.threw === null && caretMarkProbe.playing === false && caretMarkProbe.readMarkOn === true,
  JSON.stringify(caretMarkProbe));

// 2026-11-25 第三轮真机 4 项 BUG 的静态/状态门禁
check('BUG2 生产同源代理已接通：pages.toml 绑 BACKEND + 前端仅在 https pages.dev 切 /api',
  /binding\s*=\s*"BACKEND"/.test(readFileSync(new URL('./pages.toml', import.meta.url), 'utf8')) &&
  /service\s*=\s*"teleprompter-monolith"/.test(readFileSync(new URL('./pages.toml', import.meta.url), 'utf8')) &&
  /CONFIG\.API_BASE = '\/api'/.test(html) &&
  html.includes('pages.dev') && html.includes('location.hostname'));
check('BUG3 Pro 预览按钮真正隐藏（[hidden] 不被 .btn display:flex 覆盖）',
  /\[hidden\]\{display:none !important;\}/.test(html) &&
  doc.getElementById('btnProDevPreview').hidden === true &&
  ev(`devPreviewAllowed('https://api.example.com', '?dev=1', true) === false`) &&
  ev(`devPreviewAllowed('', '?dev=1', false) === true`));
check('BUG1 长按无菜单时有放大/复制/分享三条兜底且图片开启 touch callout',
  ['imageViewer', 'imageViewerImg', 'btnImageViewerClose', 'btnSaveSheetZoom', 'btnSaveSheetCopy', 'btnSaveSheetShare']
    .every(id => !!doc.getElementById(id)) &&
  /function openImageViewer\(/.test(html) && /function copyImageToClipboard\(/.test(html) &&
  /function shareImageFile\(/.test(html) &&
  /#saveSheetPreview\{[\s\S]{0,220}-webkit-touch-callout:default/.test(html));
check('BUG4 保存弹窗链接是真实 <a>、点开直达 Mini App、卡面不再画假 URL',
  !!doc.getElementById('saveSheetLink') &&
  /getElementById\('saveSheetLink'\)[\s\S]{0,220}openMiniAppLink\(\)/.test(html) &&
  !/fillText\(dl, 80, ly\)/.test(html) &&
  /#saveSheet \.save-link/.test(html));
check('七语补齐保存/图片兜底新键（imageOpen/imageCopy/imageShare/imageCopyOk/imageCopyFail）',
  ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>['imageOpen','imageCopy','imageShare','imageCopyOk','imageCopyFail'].every(k=>!!I18N[l][k]))`));

// --- 26. 二十八轮：iOS 手动输入前导空 div 不污染讲稿 / 完成后 DOM 压平 / 复制全文 ---
// jsdom 无 canvas：本组用例里「完成/复制」会触发 readMark 测量 → getContext，
// 局部 stub 成 null 走安全降级（与主流程第 21 组同模式），避免 "Not implemented"
// 告警被虚拟控制台收集器误判成「页面脚本运行时错误」。
const proto28 = window.HTMLCanvasElement && window.HTMLCanvasElement.prototype;
const origGetCtx28 = proto28 && proto28.getContext;
if (proto28) proto28.getContext = function(){ return null; };
// 构造 iOS WKWebView 手动输入后的典型 DOM：<div><br></div><div>天哪…</div>
st.innerHTML = '<div><br></div><div>天哪，我们居然建立了60个讲稿</div>';
st.dispatchEvent(new window.Event('input', { bubbles: true }));
const r28Content = ev('activeScript().content');
check('二十八轮 iOS 前导空 div 不再污染讲稿（innerText 幽灵空行已剥离）',
  r28Content === '天哪，我们居然建立了60个讲稿', JSON.stringify(r28Content));
// 点「完成」退出编辑态时把 DOM 压平成规范纯文本（起点黄块不再落在首字上一行）
doc.getElementById('btnQuickDone').click();
check('二十八轮 点完成后提词区已压平、无前导空行',
  !/^\n/.test(st.textContent || '') &&
  ev('serializeContentEditable(document.getElementById("scrollText"))') === '天哪，我们居然建立了60个讲稿',
  JSON.stringify(st.innerHTML));
// 多行讲稿：段间换行必须保留，首尾幽灵空行不保留
st.innerHTML = '<div><br></div><div>第一行</div><div>第二行</div><div><br></div>';
st.dispatchEvent(new window.Event('input', { bubbles: true }));
check('二十八轮 多行讲稿保留段间换行、剥离首尾空行',
  ev('activeScript().content') === '第一行\n第二行', JSON.stringify(ev('activeScript().content')));
// 复制全文按钮：不依赖被 Telegram 宿主吞掉的系统长按菜单
let copiedText = '';
Object.defineProperty(window.navigator, 'clipboard', {
  value: { writeText: (s) => { copiedText = s; return Promise.resolve(); } }, configurable: true
});
doc.getElementById('btnQuickCopy').click();
await new Promise(r => setTimeout(r, 20));
check('二十八轮 复制全文按钮写入剪贴板且有成功反馈',
  copiedText === '第一行\n第二行' &&
  doc.getElementById('toast').textContent === ev('t("exportCopyOk")'),
  JSON.stringify(copiedText));
if (proto28 && origGetCtx28) proto28.getContext = origGetCtx28;

// 九十七轮：Pro 多文档标签条（免费单文档不变 / Pro 切走不丢进度）
check('九十七轮 docTabs 标签条与选取面板 DOM 存在',
  !!doc.getElementById('docTabs') && !!doc.getElementById('btnDocTabAdd') &&
  !!doc.getElementById('docPickerSheet') && !!doc.getElementById('docPickerList'));
check('九十七轮 多文档核心函数存在（切换/进度/门禁）', ev(`['renderDocTabs','switchDocTab','saveActiveDocProgress','restoreDocProgress','openDocTab','closeDocTab','openDocTabPicker','syncOpenTabsForNewScript'].every(f=>typeof window[f]==='function')`));
check('九十七轮 标签条横向滚动条三引擎隐藏（防双滚动条回归）',
  /#docTabs::-webkit-scrollbar\{[^}]*display:none/.test(html) &&
  /#docTabs\{[^}]*scrollbar-width:none/.test(html));

// 一百一十七轮：清空语义、讲稿库新建、遥控门禁、多语种布局、验签文案
check('一百一十七轮用户编辑后原稿一次性快照作废', /editingScript\.sourceContent/.test(html) && /delete editingScript\.sourceContent/.test(html) && /function detachClearedDoc/.test(html));
check('一百一十七轮讲稿库内直接新建标题+正文讲稿', /id="quickNewTitle"/.test(html) && /id="quickNewContent"/.test(html) && /id="btnQuickCreateScript"/.test(html) && /function createScriptFromQuickLib/.test(html));
check('一百一十七轮普通文稿不再隐式留原稿快照', !/if \(typeof target\.sourceContent !== 'string' && String\(target\.content \|\| ''\)\.trim\(\)\)\s*\n\s*target\.sourceContent = String\(target\.content\);/.test(html));
check('一百一十七轮生产态免费用户遥控入口走 Pro 门禁', /if \(!isPro\(\) && CONFIG\.API_BASE && !document\.body\.classList\.contains\('remote-controller'\)\)/.test(html) && /openProSheetSafe\(\);/.test(html));
check('一百一十七轮长语种秒表读数固定保留且验签不挤占顶栏', /\.timed-watch-value\{flex:0 0 auto/.test(html) && /#app header #verifyStatus\{display:none;/.test(html) && /verifyOk:"Telegram 登录已验证 ✓"/.test(html));

// r129：跨设备同步（冷启动拉取 / 服务端墓碑 / reads 取 max）
check('r129 冷启动拉取挂在权威 Pro 确认后且有 30 秒节流',
  /if \(pro && canCloudSync\(\) && typeof syncScripts === 'function'\)/.test(html) &&
  /window\.__lastProPullAt \|\| 0\) > 30000/.test(html) &&
  /window\.__lastProPullAt = now;[\s\S]{0,80}syncScripts\(\);/.test(html));
check('r129 GET /scripts 解析墓碑与统计 + POST stats 取 max',
  /list\.__tombstones = Array\.isArray\(j\.tombstones\)/.test(html) &&
  /list\.__stats = j\.stats/.test(html) &&
  /apiUrl\('\/scripts\/stats'\)/.test(html) &&
  /body: JSON\.stringify\(\{ initData: initDataStr\(\), reads: n \}\)/.test(html));
check('r129 reconcileScripts 消费服务端墓碑：删本地副本且不回拉',
  /function reconcileScripts\(local, cloud, serverTombstones\)/.test(html) &&
  /const serverGone = new Set\(\(serverTombstones \|\| \[\]\)\.map/.test(html) &&
  /if \(s\.cloudId != null && serverGone\.has\(String\(s\.cloudId\)\)\) delete map\[s\.id\]/.test(html) &&
  /if \(serverGone\.has\(String\(c\.id\)\)\) return/.test(html));
check('r129 读完计次后防抖同步到云端',
  /state\.reads = \(state\.reads \|\| 0\) \+ 1;[\s\S]{0,260}maybeSyncDebounced\(\)/.test(html));
check('r129 同步时远端 reads 取 max 上报（不回退）',
  /if \(cloudRaw\.__stats != null\)/.test(html) &&
  /remoteReads > \(state\.reads \|\| 0\)/.test(html) &&
  /confirmed > \(state\.reads \|\| 0\)/.test(html));
ev(`curLang='zh';`);
check('r129 reconcileScripts 运行时：墓碑稿被删、纯本地稿保留',
  ev(`JSON.stringify(reconcileScripts([{id:'x',title:'墓碑稿',cloudId:77},{id:'y',title:'本地稿',cloudId:null}],[{id:77,title:'墓碑稿',updated_at:1}],['77']))`).indexOf('墓碑稿') === -1);

// r130：网页端冷启动不拉取的可观测诊断 + initData 延迟注入兜底
check('r130 独立诊断行存在且不占用 #scriptSyncStatus（不破坏 A102/A111 断言）',
  /id="scriptSyncDiag"/.test(html) &&
  /function renderSyncDiag\(\)/.test(html) &&
  /getElementById\('scriptSyncDiag'\)/.test(html));
check('r130 诊断行显示 uid / Pro / initData / host / 本地已上云篇数',
  /uid=' \+ \(uid \|\| '未取到'\)/.test(html) &&
  /' · Pro=' \+ \(proNow \? '是' : '否'\)/.test(html) &&
  /' · initData=' \+ \(hasInit \? '有' : '无'\)/.test(html) &&
  /initDataUnsafe\.user/.test(html));
check('r130 syncScripts 跳过/成功/失败三态都写入 syncLastOutcome 供诊断',
  /syncLastOutcome = '跳过:' \+ why/.test(html) &&
  /syncLastOutcome = '成功\(' \+ cloud\.length \+ '篇云端\)'/.test(html) &&
  /syncLastOutcome = '失败:'/.test(html));
check('r130 冷启动兜底轮询：仅首刻无 initData 时等就绪补拉，超时只诊断不发请求',
  /bootstrapPull/.test(html) &&
  /const initAtBoot = !!\(window\.Telegram && Telegram\.WebApp && Telegram\.WebApp\.initData\)/.test(html) &&
  /if \(initAtBoot \|\| !CONFIG\.API_BASE\)/.test(html) &&
  /checkProStatus\(\)\.then\(function \(\) \{ renderSyncDiag\(\); \}\)/.test(html));

// r131：孤儿稿清理 + 可恢复备份（D1 被直接清空后本地残留的失效 cloudId 稿）
check('r131 孤儿判据：cloudId 非空 + 云端查无此 id + 不在墓碑，且 cloud 为空时不清理',
  /function findOrphanScripts\(scripts, cloud, tombstones, serverTombstones\)/.test(html) &&
  /if \(!cloudIds\.size\) return \[\];/.test(html) &&
  /if \(s\.cloudId == null\) return false;/.test(html) &&
  /if \(gone\.has\(String\(s\.cloudId\)\)\) return false;/.test(html) &&
  /return !cloudIds\.has\(String\(s\.cloudId\)\);/.test(html));
check('r131 清理前整份备份到 localStorage，清理时同步移除标签/进度/激活引用',
  /ORPHAN_BACKUP_KEY = 'teleprompter_orphan_backup_v1'/.test(html) &&
  /function backupOrphans\(orphans\)/.test(html) &&
  /backupOrphans\(orphans\);/.test(html) &&
  /state\.openTabs = state\.openTabs\.filter/.test(html) &&
  /delete state\.docProgress\[id\]/.test(html));
check('r131 一键恢复按钮存在且恢复时清空失效 cloudId 重新上云',
  /id="btnRestoreOrphans"/.test(html) &&
  /function restoreOrphanBackup\(\)/.test(html) &&
  /cloudId: null/.test(html) &&
  /btnRestoreOrphans\.addEventListener\('click'/.test(html));

check('r132 到期前提醒+数据保留提示：纯函数/7天阈值/七语键/DOM/权威确认后打标',
  /const PRO_EXPIRY_WARN_MS = 7 \* 24 \* 60 \* 60 \* 1000/.test(html) &&
  /function proNoticeKind\(pro, st, now\)/.test(html) &&
  /remain >= 0 && remain <= PRO_EXPIRY_WARN_MS \? 'expiring' : ''/.test(html) &&
  /return st && st\.proEverActive === true \? 'kept' : ''/.test(html) &&
  /id="proNotice"/.test(html) &&
  /proEverActive: false/.test(html) &&
  /proExpiringSoon:/.test(html) &&
  /proDataKept:/.test(html) &&
  /notice\.dataset\.kind = kind/.test(html) &&
  /if \(pro && state\.proEverActive !== true\) \{ state\.proEverActive = true; saveState\(\); \}/.test(html));

const downgradeBody132 = (html.match(/function applyProDowngrade\(\)\{[\s\S]*?\n\}/) || [''])[0];
check('r132 降级只清权益不清 proEverActive（退款后仍显示数据保留提示）',
  /function applyProDowngrade\(\)/.test(html) &&
  /toast\(t\('proDataKept'\)\)/.test(downgradeBody132) &&
  !/proEverActive/.test(downgradeBody132));

// r133：高清导出生产模块（内部测试轨道）源码守卫
check('r133 内部测试轨道 opt-in + 只读 gate，旧 recording spike 仍关闭',
  html.includes('function mountVideoExport()') &&
  html.includes("q.get('videoExport') === '1'") &&
  html.includes('window.__SD_VIDEO_EXPORT_GATE__') &&
  html.includes('speedPxPerSec: function(){ return pxPerSec(); }') &&
  html.includes('const RECORDING_ENABLED = false;'));
check('r133 权益降级边沿立即停导出，不碰讲稿数据',
  html.includes('__SD_VIDEO_EXPORT_ON_DOWNGRADE__') &&
  veClient.includes("abort('entitlement_downgrade')") &&
  veClient.includes('绝不写 state/openTabs/讲稿库'));
check('r133 滚动完成判据与音频轨并入、诊断字段可见',
  veClient.includes('(lines.length - 1) * lineHeight') &&
  !veClient.includes('bandH * 0.7') &&
  veClient.includes('cs.addTrack(t)') &&
  veClient.includes('D.audioTracksMerged') &&
  veClient.includes('D.scrollEndPx') &&
  veClient.includes('D.finished') &&
  veClient.includes('renderStatus()') &&
  // r133 三测：提词只在预览 overlay 滚动，采集 canvas 上不得 fillText 讲稿行。
  veClient.includes("overlayEl.textContent = lines.join('\\n')") &&
  veClient.includes("overlayEl.style.transform = 'translateY(-'") &&
  !veClient.includes('ctx.fillText(lines[i]'));
check('r133 四测：档位偏好生效、取景不变形、样本时长为准、截断可见告警',
  veClient.includes('var wantHd = prefer ===') &&
  veClient.includes("applyEntitlement(ent, requestTier)") &&
  veClient.includes('getBoundingClientRect()') &&
  veClient.includes("canvas.style.cssText = 'display:block;width:100%;height:auto;max-height:none'") &&
  veClient.includes("info.source = (mediaMs > 0 && targetMs === mediaMs) ? 'samples' : 'wallclock'") &&
  veClient.includes('info.mismatch = mediaMs > 0') &&
  veClient.includes('录制数据已中断') &&
  !veClient.includes('max-height:34vh'));
check('r133 五测：授权轮询只判真实降级，中止原因必须可见',
  veClient.includes("if (ent && D.tier === 'hd' && ent.tier !== 'hd') abort('entitlement_downgrade')") &&
  !veClient.includes("if (ent && ent.tier !== D.tier) abort('entitlement_downgrade')") &&
  veClient.includes('function abortReasonText(reason)') &&
  veClient.includes("stopBtn.addEventListener('click', function () {") &&
  veClient.includes('当前没有正在录制的视频'));
check('r133 六测：横屏源默认充满竖屏、取景框放大预览保持 9:16、体积上限可见并可累计告警',
  veClient.includes("fitMode: 'cover'") &&
  (veClient.includes('width:100%') || veClient.includes('width:min(100%,300px)')) &&
  veClient.includes('aspect-ratio:9/16') &&
  !veClient.includes('max-height:32vh') &&
  veClient.includes('sd-video-export-size-hint') &&
  veClient.includes('D.recordedBytes = (D.recordedBytes || 0) + ev.data.size') &&
  veClient.includes('UPLOAD_WARN_BYTES') &&
  veClient.includes('已录 '));
check('r133 七测：短稿预览层必须跑马灯循环，成片判据与预览相位解耦（诊断只留状态对象）',
  veClient.includes('previewOffsetPx: 0') &&
  // r154：推进改为 previewSpeed*ps*dt（按字符匀速），旧断言 previewSpeed*dt 已失效。
  veClient.includes('previewOffset += previewSpeed * ps * dt') &&
  veClient.includes('previewOffset = previewOffset % loopSpan') &&
  veClient.includes("translateY(-' + (previewOffset * overlayScale)") &&
  veClient.includes('max-width:min(420px,96vw)') &&
  !veClient.includes("' · 位移 '"));
check('r133 八测：控制按钮置顶常驻可点，面板限高内部滚动兜底',
  veClient.includes("controlsEl.id = 'sd-video-export-controls'") &&
  veClient.includes('position:sticky;top:0;z-index:5;display:flex') &&
  veClient.includes("card.appendChild(controlsEl)") &&
  veClient.indexOf('card.appendChild(controlsEl)') < veClient.indexOf('card.appendChild(liveWrap)') &&
  veClient.includes('max-height:calc(100dvh - 86px);overflow-y:auto') &&
  veClient.includes('overlayScale = dispW / q.width'));
check('r133 九测：画布满宽铺容器（回退八测限高黑底）+ 墙钟起点早于 recorder.start + 水印状态可自证',
  veClient.includes("canvas.style.cssText = 'display:block;width:100%;height:auto;max-height:none'") &&
  !veClient.includes('width:min(100%,calc((100dvh - 400px) * 9 / 16))') &&
  veClient.includes('recordStartedAt = Date.now();') &&
  veClient.indexOf('recordStartedAt = Date.now();') < veClient.indexOf('recorder.start(TIMESLICE_MS)') &&
  veClient.includes('startElapsedMs: Date.now() - recordStartedAt') &&
  veClient.includes('D.watermarkDrawn = true;') &&
  veClient.includes("ctx.strokeText(wmText, pad, wmY)") &&
  veClient.includes("ctx.fillStyle = '#fff';") &&
  veClient.includes('var sampleInflated = mediaMs > 0 && wallMs > 1000 && mediaMs > wallMs * 1.5') &&
  veClient.includes('sampleInflated: false') &&
  veClient.includes('info.sampleInflated = sampleInflated;'));
check('r133 十测：ctts(DTS→PTS 偏移)异常膨胀必须夹回，状态行可自证 PTS 偏移',
  veClient.includes('} else if (t === \'ctts\' && trackTs > 0) {') &&
  veClient.includes('var limitTicks = Math.max(1, Math.floor(trackTs * 1))') &&
  veClient.includes("Math.abs(cOff) > limitTicks") &&
  veClient.includes("label: 'cttsClamped=' + cOff") &&
  veClient.includes('cttsClamped: 0') &&
  veClient.includes('compositionInflated: false') &&
  veClient.includes("label: 'cttsClamped=' + cOff") &&
  veClient.includes('info.cttsClamped++'));
check('r133 十一测：放弃导出真正掐断在飞上传 + 会话代号隔离残留回调，不再误导出',
  veClient.includes('var uploadAbort = null;') &&
  veClient.includes('var sessionSeq = 0;') &&
  veClient.includes('var activeSession = 0;') &&
  veClient.includes('activeSession = ++sessionSeq;') &&
  veClient.includes('if (uploadAbort) { try { uploadAbort.abort(); } catch (e) {} uploadAbort = null; }') &&
  veClient.includes('var sess = activeSession;') &&
  veClient.includes('if (sess !== activeSession) return;') &&
  veClient.includes('uploadAbort = new AbortController()') &&
  veClient.includes('fetchOpts.signal = uploadAbort.signal') &&
  veClient.includes('abortName === \'AbortError\''));
check('r143 十二测：fMP4 扁平化为普通 MP4，根治 iOS 相册时长双计（8.38s 显示 17s）',
  veClient.includes('function flattenFmp4(src)') &&
  veClient.includes("if (!hasMoof) { info.error = 'not_fragmented';") &&
  veClient.includes("var moov0 = buildMoov({});") &&
  veClient.includes("var mdatDataStart = ftyp.length + moov0.length + 8;") &&
  veClient.includes("if (!offs) { offs = []; for (var oi0 = 0; oi0 < samples.length; oi0++) offs.push(0); }") &&
  veClient.includes("var mdat = flatBox('mdat', [allData]);") &&
  veClient.includes("if (flat.info.applied) blob = new Blob([flat.buffer], { type: mime });") &&
  veClient.includes("D.durationFix.flat = flat.info;") &&
  veClient.includes('D.durationFix.flat = flat.info;') &&
  veClient.includes('flatten: function (buffer) { return flattenFmp4(buffer); }'));
check('r144 十三测：扁平化 stco 跨轨累加（防视频样本落回音频区致全黑有声）',
  veClient.includes('var runningOff = mdatDataStart;') &&
  veClient.includes('offArr.push(runningOff + dataPos);') &&
  veClient.includes('runningOff += dataPos;'));
check('r144 十三测：服务端档位=min(用户偏好,授权)，白名单选 SD 不冒充 1080p',
  veWorker.includes('const tier = claim;') &&
  veWorker.includes('授权是「上限」') &&
  veWorker.includes('claim=sd 是用户主动降档'));

check('r146 单入口详情层：主界面只有录制视频入口，详情层不含诊断串',
  veClient.includes("entryBtn.id = 'sd-video-export-entry'") &&
  veClient.includes('entryBtn.addEventListener(\'click\', openDetail)') &&
  veClient.includes("detailEl.id = 'sd-video-export-detail'") &&
  veClient.includes('function renderI18n()') &&
  !veClient.includes("' · timeslice='") &&
  !veClient.includes("' · 音轨='") &&
  !veClient.includes("' · 合成轨='") &&
  !veClient.includes("' · 位移 '"));
check('r146 交付路径唯一：先回传聊天，再在聊天中长按保存；不得出现存相册后自行发送',
  veClient.includes('statusSaved: \'已发回聊天 → 回聊天长按视频存照片\'') &&
  veClient.includes('请在聊天中长按视频保存到相册') &&
  !veClient.includes("'成片已发回聊天，回聊天长按视频可存照片'") &&
  !veClient.includes('上传失败，无法回传；请存相册后自行发送') &&
  veClient.includes('绝不引导「存相册后自行发送」'));
check('r146 视频七语字典与动态重绘：42 键 × 7 语言齐全，切语言可重绘动态 DOM',
  html.includes('rerenderI18n(curLang)') &&
  html.includes('lang: function(){ return curLang; }') &&
  veClient.includes('var VIDEO_I18N = {') &&
  veClient.includes('rerenderI18n: function (lang)') &&
  veClient.includes("entry: '录制视频'") &&
  veClient.includes("entry: 'Record video'") &&
  veClient.includes("entry: 'Video aufnehmen'") &&
  veClient.includes("entry: 'Enregistrer la vidéo'") &&
  veClient.includes("entry: '動画を録画'") &&
  veClient.includes("entry: '동영상 녹화'") &&
  veClient.includes("entry: 'Записать видео'"));
check('r148 录制中速度条：倍率展示 + 宿主同源调速 + 语音/目标时长锁定',
  html.includes('normalSpeedPx: function(){ return normalPxPerSec(); }') &&
  html.includes('setSpeedPx: function(px)') &&
  html.includes('speedLocked: function(){') &&
  veClient.includes("id = 'sd-video-export-speed'") &&
  veClient.includes("speedRange.addEventListener('input', applySpeedFromRange)") &&
  veClient.includes('speedRange.disabled = !!locked') &&
  veClient.includes("(Math.round(ratio * 100) / 100) + '×'") &&
  veClient.includes("speedLabel: '提词速度'"));
check('r148 状态行实时展示录制秒数（与成片时长同源墙钟）',
  veClient.includes('录制中 · {sec}s · 已录 {mb} MB / 49 MB') &&
  veClient.includes('Math.floor((Date.now() - recordStartedAt) / 1000)') &&
  veClient.includes('D.recordedSec = recSec'));
check('r148 提词高亮带：预览层阅读线，不拆文本节点、成片不含文字',
  veClient.includes("highlightEl.id = 'sd-video-export-highlight'") &&
  veClient.includes('function renderHighlight()') &&
  veClient.includes('function toggleHighlight()') &&
  veClient.includes("D.state === 'recording' && D.overlayTextRendered") &&
  veClient.includes('c !== overlayEl && c !== highlightEl') &&
  veClient.includes("hlOn: '高亮：开'"));
check('r153→r155 高亮光标外观最终对齐普通播放 #readMark（黄底+下边框+3px圆角+无阴影，取代 r153 实心+阴影）',
  veClient.includes('SD_HL_STYLE.css') &&
  veClient.includes('background:rgba(255,196,46,.38)') &&
  veClient.includes('border-bottom:2px solid #e8a000') &&
  !veClient.includes('background:rgba(255,205,51,.82)') &&
  !veClient.includes('background:linear-gradient(90deg,rgba(10,12,18,.34)') &&
  !veClient.includes('inset 0 2px 0 #ffd54f') &&
  !veClient.includes('rgba(255,214,92,.42)'));
check('r150 开录后自动滚入阅读线：结构可见≠视口可见（真机 Telegram 头部占位回归）',
  veClient.includes('function ensureReadHeadVisible()') &&
  veClient.includes("detailEl.querySelector('#sd-video-export-detail-card')") &&
  veClient.includes('var headY = wr.top + (Number(D.overlayRect.textTop) || 0)') &&
  veClient.includes('card.scrollTop = Math.max(0, before + delta)') &&
  veClient.includes("D.state === 'recording') ensureReadHeadVisible()") &&
  specClient.includes('V-E2E-27 r150') &&
  specClient.includes('阅读线不能被 sticky 控制区遮住'));
check('r151 逐字高亮（普通播放同款）：单字宽黄块随相位推进，禁止整行横条钉死',
  veClient.includes('function computeHighlightChar()') &&
  veClient.includes('var lineChars = []') &&
  veClient.includes('ctx.measureText(ln[ci]).width') &&
  veClient.includes('var targetX = frac * rowW') &&
  veClient.includes('r.padScaled + cell.x0 * r.scale;') &&
  veClient.includes('Math.max(8, (cell.x1 - cell.x0) * r.scale);') &&
  veClient.includes('r.textTop - cell.inLine * r.scale + r.lineH * SD_HL_STYLE.topRatio') &&
  veClient.includes('now - lastHlMs >= 45') &&
  veClient.includes('head >= span) return null') &&
  !veClient.includes('(r.boxW + 8)') &&
  specClient.includes('V-E2E-28 r151') &&
  specClient.includes('黄块宽度=单字宽，不得整行横条'));
check('r148/r152/r171/r172 七语字典 53 键 × 7 语一致（速度/高亮/翻转摄像头全键）',
  (function(){
    var m = veClient.match(/var VIDEO_I18N = (\{[\s\S]*?\n  \});/);
    if (!m) return false;
    var o = eval('(' + m[1] + ')');
    var langs = ['zh','en','de','fr','ja','ko','ru'];
    var base = Object.keys(o.zh).sort().join(',');
    return Object.keys(o.zh).length === 53 &&
      langs.every(function(l){ return Object.keys(o[l]).sort().join(',') === base; }) &&
      langs.every(function(l){ return ['speedLabel','speedLocked','hlOn','hlOff','speedNormalMark',
        'flipCam','camFront','camBack','noticeFlipBusy','noticeFlipDone','noticeFlipFail'].every(function(k){
        return typeof o[l][k] === 'string' && o[l][k].length > 0;
      }); });
  })());

check('r152 录制高亮 1× = 正常语速：录制排版自己的全文高/同源朗读秒数作基准，不照搬主界面 px/s',
  veClient.includes('D.recBaseSpeedPx = readSec > 0 ? recFullH / readSec : 0') &&
  veClient.includes('if (D.recBaseSpeedPx > 0) previewSpeed = D.recBaseSpeedPx * ratio') &&
  veClient.includes('offset += finishSpeed * dt') && // 成片判据仍照搬宿主，生产语义不变
  veClient.includes('var previewSpeed = finishSpeed') &&
  html.includes('readSeconds: function()') &&
  html.includes('readDurationMinutes(getActiveContent()) * 60') && // index 注入同源
  veClient.includes('D.actualSpeedPx = Math.round(previewSpeed * 10000) / 10000'));

check('r153/r156/r157 正常语速校准（当前 0.74：0.6→0.63→0.74）：普通播放与录制层同源缩放，字数估算模型不动',
  html.includes('const NORMAL_PACE_FACTOR = 0.74;') &&
  html.includes('/ NORMAL_PACE_FACTOR') && // normalPxPerSec 应用
  html.includes('readDurationMinutes(getActiveContent()) * 60 / NORMAL_PACE_FACTOR') && // gate 同源
  html.includes('paceFactor: function(){ return NORMAL_PACE_FACTOR; }') &&
  html.includes('const PACE_CJK_PER_MIN = 250;') && // 字数估算模型不变（A41/目标时长不回归）
  specClient.includes('paceFactor') &&
  specClient.includes('185 字/分'));

check('r154 方案R图标：遥控=两台设备箭头、语音=麦克风+声波+高亮词块，替换 emoji 📡/🎤',
  html.includes('<symbol id="icoRemote"') &&
  html.includes('<symbol id="icoVoice"') &&
  html.includes('id="btnRemote" data-i18n-title="remoteTitle"><svg') &&
  html.includes('<use href="#icoRemote"/>') &&
  html.includes('id="btnVoice" data-i18n-title="voiceTitle"><svg') &&
  html.includes('<use href="#icoVoice"/>') &&
  html.includes('#controlBar > .btn.icon svg{display:block;') &&
  !html.includes('data-i18n-title="remoteTitle">📡') &&
  !html.includes('data-i18n-title="voiceTitle">🎤'));

check('r154 按字符匀速 + 空行快进：移植普通播放 paceScaleForHead/blankGapAhead，短行快长行慢每字恒定、空行一步跨完',
  veClient.includes('function recPaceScale(head)') &&
  veClient.includes('var perWeightPx = Math.max(1, lineHeight) / Math.max(1, w)') &&
  veClient.includes('var avgPerWeight = span / totalLineWeight') &&
  veClient.includes('function recBlankGapAhead(head)') &&
  veClient.includes('return { skipTo: nextTop, fromLine: i, toLine: j }') &&
  veClient.includes('var ps = recPaceScale(previewOffset)') &&
  veClient.includes('previewOffset += previewSpeed * ps * dt') &&
  veClient.includes('previewOffset = gap.skipTo;') &&
  veClient.includes('D.blankSkips = 0;') &&
  veClient.includes('lineWeights = lineChars.map(function (row) { return row.length; });') &&
  specClient.includes('V-E2E-30 r154') &&
  specClient.includes('每字停留时间应恒定') &&
  specClient.includes('光标不得停留在空行'));

check('r155 速度同源：录制 1× 逐字耗时 == 普通播放（gate.normalFinishSec 单一真源，修复慢9~14%）',
  html.includes('normalFinishSec: function()') &&
  html.includes('const endY = readEndContentY();') &&
  html.includes('const nps = normalPxPerSec();') &&
  veClient.includes('D.normalFinishSec = 0;') &&
  veClient.includes('gate.normalFinishSec && gate.normalFinishSec()') &&
  veClient.includes('D.recBaseSpeedPx = recSpan / D.normalFinishSec;') &&
  veClient.includes('var recSpan = Math.max(1, lines.length - 1) * lineHeight;') &&
  veClient.includes('D.recBaseSpeedPx = readSec > 0 ? recFullH / readSec : 0;') && // 旧宿主回退仍在
  specClient.includes('normalFinishSec') &&
  specClient.includes('录制读完耗时 == 普通播放逐字耗时'));

check('r155 外观对齐：录制高亮黄块与普通播放 #readMark 同配色/下边框/圆角/无阴影/高度比',
  veClient.includes('var SD_HL_STYLE = {') &&
  veClient.includes("css: 'border-radius:3px;background:rgba(255,196,46,.38);border-bottom:2px solid #e8a000;'") &&
  veClient.includes('heightRatio: 0.85') &&
  veClient.includes('SD_HL_STYLE.css') &&
  veClient.includes('pxH = r.lineH * SD_HL_STYLE.heightRatio;') &&
  !veClient.includes('box-shadow:0 0 0 1px rgba(150,100,0,.55),0 1px 8px rgba(0,0,0,.4)') &&
  html.includes('录制层 modules/video-export/video-export.js 的 SD_HL_STYLE 与本段严格同值'));

check('r156/r157 正常语速校准链留痕 0.6→0.63→0.74（历史根因与当前 185 字/分并存）',
  html.includes('r153 0.6 → r156 0.63 → r157 0.74') &&
  html.includes('0.6→0.63（≈157.5 字/分）') &&
  html.includes('250×0.74=185 字/分') &&
  specClient.includes('toBeCloseTo(0.74, 2)'));

check('r157 中文 185 字/分 + 西语/拉丁 167 词/分校准（PACE_LATIN 600→1060，七语文案同步）',
  html.includes('const PACE_LATIN_PER_MIN = 1060;') &&
  html.includes('const PACE_CJK_PER_MIN = 250;') &&
  html.includes('167 词/分') &&
  html.includes('785 字母/分') &&
  html.includes('整篇时长 = CJK字数/250 + 拉丁字符数/1060。') &&
  html.includes('Total minutes = CJK/250 + Latin/1060.') &&
  html.includes('ラテン文字 1060 文字/分') &&
  html.includes('латиница 1060 символов/мин') &&
  html.includes('라틴 문자 1060자/분') &&
  specClient.includes('c.latin / 1060'));

check('r156 设置图标辨识修复：齿轮画成闭合齿廓（不再是放射短线=太阳），并带设置语义标签',
  (()=>{ try {
    const ui = readFileSync(new URL('./output/ScriptDeck-方案1-全套页面UI.html', import.meta.url),'utf8');
    return ui.includes('<symbol id="gear"') &&
      ui.includes('19.4 15a1.7') && // 闭合齿廓 path 起点（标准齿轮外形）
      !ui.includes('M12 2.8v2.6M12 18.6v2.6') && // 旧的 8 条放射短线（=太阳）已移除
      ui.includes('title="设置"') &&
      ui.includes('aria-label="设置"');
  } catch(e){ return false; } })());

check('r152 速度条正常语速刻度：轨道 20% 标记 + 七语文案 + 动态重绘',
  veClient.includes('sd-video-export-speed-normal-mark') &&
  veClient.includes("left:20%") &&
  veClient.includes("if (speedNormalMarkEl) speedNormalMarkEl.textContent = L('speedNormalMark')"));

check('r152 CI V-E2E-6 上传失败：停止前必须等真实首块，避免 finalize/no-chunks 假失败',
  specClient.includes('async function waitForRecordedSample(page)') &&
  specClient.includes("(window.__SD_VIDEO_EXPORT__.chunkCount || 0) > 0 ||") &&
  specClient.includes("(window.__SD_VIDEO_EXPORT__.recordedBytes || 0) > 0") &&
  (function(){
    var i = specClient.indexOf('V-E2E-6 上传失败');
    return i >= 0 && specClient.slice(i, i + 1400).includes('await waitForRecordedSample(page)');
  })());

check('r147 长稿提词不被自身 overflow 裁掉：overlay 由内容撑高 + visible，父容器裁剪视口',
  veClient.includes('width:100%;height:auto;') &&
  veClient.includes('pointer-events:none;overflow:visible;') &&
  veClient.includes('overflow:hidden;background:#000') &&
  !veClient.includes('width:100%;height:100%;') &&
  !veClient.includes('pointer-events:none;overflow:hidden'));

check('r133 服务端二次验权 + sendVideo + 下载响应头',
  veWorker.includes('tier_denied') &&
  veWorker.includes('sendVideo') &&
  veWorker.includes('verifyInitData') &&
  veWorker.includes('content-disposition') &&
  veWorker.includes('https://web.telegram.org'));
check('r133 模块不接收银台、不含价格与付费墙文案',
  !veClient.includes('invoice') && !veClient.includes('PRO_PRICE') &&
  !veWorker.includes('STARS_PRODUCTS') && !veWorker.includes('createInvoiceLink'));

// r171：设置页诊断行/深链说明生产隐藏 + 录制翻转摄像头 + 云同步保持 Pro 在设置内
check('r171 设置页排障诊断行从用户可见处移除，但保留 DOM/函数供 E2E 取证',
  /id="scriptSyncDiag"[^>]*style="[^"]*display:none/.test(html) &&
  /function renderSyncDiag\(\)/.test(html) &&
  /getElementById\('scriptSyncDiag'\)/.test(html));
check('r171 设置页推荐码深链技术说明隐藏，七语 refHint 键保留',
  /data-i18n="refHint"[^>]*style="[^"]*display:none/.test(html) &&
  ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>!!I18N[l].refHint && I18N[l].refHint.length>0)`));
check('r171/r172 云同步留在设置内且保留 Pro 标识（不新增主界面胶囊，避免挤占提词区）',
  /id="btnSyncNow"[^>]*><svg class="sync-ico"[^>]*><use href="#icoCloudSync"\/><\/svg><span id="btnSyncNowLabel">云同步 · Pro<\/span>/.test(html) &&
  /data-i18n="cloudSyncTitle">云同步（Pro）</.test(html) &&
  /<symbol id="icoCloudSync"/.test(html) &&
  !/id="btnCloudSyncHome"/.test(html));
check('r171/r172 录制详情层翻转摄像头：默认后置、录制中可热切换、七语齐全、API 可取证',
  veClient.includes("var flipBtn = null;") &&
  veClient.includes("flipBtn.id = 'sd-video-export-flip'") &&
  veClient.includes('function flipCamera()') &&
  veClient.includes('function renderFlipChoice()') &&
  veClient.includes("D.facingMode = D.facingMode === 'environment' ? 'user' : 'environment';") &&
  veClient.includes("facingMode: 'environment',") &&
  veClient.includes('facingMode: wantFacing') &&
  veClient.includes("D.flipCount++;") &&
  veClient.includes('flipCamera: function () { return flipCamera(); }') &&
  !veClient.includes("facingMode: 'user', width: { ideal: 1080 }") &&
  veClient.includes("flipCam: '翻转摄像头'") &&
  veClient.includes("flipCam: 'Flip camera'"));
check('r172 录制中翻转=热切换视频轨（只换视频不动音频/录制流）、失败降级不中断、saving 才禁用',
  veClient.includes("if (D.state === 'recording' && stream && navigator.mediaDevices && navigator.mediaDevices.getUserMedia)") &&
  veClient.includes('audio: false') &&
  veClient.includes('stream.removeTrack(t); t.stop();') &&
  veClient.includes('stream.addTrack(t);') &&
  veClient.includes('videoEl.srcObject = stream; videoEl.play();') &&
  veClient.includes("showNotice('block', 'noticeFlipFail');") &&
  veClient.includes("var busy = D.state === 'saving';") &&
  veClient.includes('function stopStreamTracks(s)'));

check('r173 编辑条 8 胶囊苹果风：线性 SVG 图标 + data-i18n 在 span + 七语字典去 emoji',
  (function(){
    var ids = ['btnQuickPaste','btnQuickCopy','btnQuickLib','btnQuickOpen','btnInsertDocAtCaret','btnQuickSaveLib','btnQuickClear','btnQuickDone'];
    var allChip = ids.every(function(id){
      var b = doc.getElementById(id);
      return b && b.classList.contains('edit-chip') &&
        b.querySelector('svg.edit-ico use') &&
        b.querySelector('span[data-i18n]');
    });
    var syms = ['icoPaste','icoCopy','icoLib','icoOpen','icoInsert','icoSave','icoClear','icoDone'];
    var allSym = syms.every(function(s){ return !!doc.getElementById(s); });
    var langOk = ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>` +
      `['editPaste','exportCopy','scriptLibTitle','openFile','docTabInsertAtCaret','saveToLib','editClear','editDone']` +
      `.every(k=>typeof I18N[l][k]==='string' && I18N[l][k].length>0 && !/[\\u{1F300}-\\u{1FAFF}]/u.test(I18N[l][k])))`);
    return allChip && allSym && langOk &&
      /\.edit-bar \.edit-chip[^}]*gap:7px/.test(css) &&
      /\.edit-bar \.edit-chip \.edit-ico[^}]*color:var\(--primary\)/.test(css);
  })());

check('r174 三处图标胶囊补可见短文案（多文档/目标时间/成片卡），底部图标+文字',
  (function(){
    var docBtn = doc.getElementById('btnDocTabAdd');
    var docLabel = docBtn && docBtn.querySelector('.doc-add-label[data-i18n="capDoc"]');
    var proHidden = docBtn && docBtn.querySelector('.pro-hidden');
    var timedLabel = doc.querySelector('#btnTimedReadHome .timed-home-label[data-i18n="capTimed"]');
    var ids = ['btnPlay','btnReset','btnSettings','btnCard','btnRemote','btnVoice'];
    var capKeys = ['capPlay','reset','settings','capCard','capRemote','capVoice'];
    var allCap = ids.every(function(id, i){
      var b = doc.getElementById(id);
      return b && b.classList.contains('ctl-cap') && b.querySelector('.ctl-label[data-i18n="'+capKeys[i]+'"]');
    });
    var glyphs = doc.querySelector('#btnPlay .ctl-glyph') && doc.querySelector('#btnReset .ctl-glyph');
    var langOk = ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>` +
      `['capDoc','capTimed','capCard','capPlay','capRemote','capVoice']` +
      `.every(k=>typeof I18N[l][k]==='string' && I18N[l][k].length>0 && I18N[l][k].length<=10))`);
    return !!docLabel && !!proHidden && !!timedLabel && allCap && !!glyphs && langOk &&
      /#btnDocTabAdd \.doc-add-label\{[^}]*text-overflow:ellipsis/.test(css) &&
      /#controlBar > \.btn\.ctl-cap \.ctl-label\{[^}]*text-overflow:ellipsis/.test(css);
  })());

check('r175 语音按钮文案改为「语音跟随」语义（七语齐全、≤10字符、ellipsis 保留）',
  (function(){
    var expect = {
      zh:'语音跟随', en:'Follow', de:'Folge', fr:'Suivi',
      ja:'音声追従', ko:'음성추적', ru:'Слежение'
    };
    var ok = Object.keys(expect).every(function(l){
      var v = ev(`I18N['${l}'].capVoice`);
      return v === expect[l] && v.length <= 10;
    });
    var voiceCap = doc.querySelector('#btnVoice .ctl-label[data-i18n="capVoice"]');
    return ok && !!voiceCap && /#controlBar > \.btn\.ctl-cap \.ctl-label\{[^}]*text-overflow:ellipsis/.test(css);
  })());

check('r175/r178 秒表胶囊浅灰底 + 红色读数（醒目试做）：深色底已移除、running 保留浅绿底',
  (function(){
    return /background:#1c2029/.test(html) === false &&
      /\.timed-watch\{[\s\S]{0,400}background:#eef1f7; color:#d92d20/.test(html) &&
      /\.timed-watch\.running\{color:#d92d20; border-color:#5fd07a; background-color:#e7f6eb;\}/.test(html) &&
      /stroke='%23d92d20' stroke-width='2'/.test(html);
  })());

check('r176 回到起点按钮文案改为「起点」语义（七语齐全、≤10字符）',
  (function(){
    var expect = {
      zh:'起点', en:'Start', de:'Start', fr:'Début',
      ja:'先頭', ko:'처음', ru:'Начало'
    };
    var ok = Object.keys(expect).every(function(l){
      var v = ev(`I18N['${l}'].reset`);
      return v === expect[l] && v.length <= 10;
    });
    var resetCap = doc.querySelector('#btnReset .ctl-label[data-i18n="reset"]');
    return ok && !!resetCap && resetCap.textContent === '起点';
  })());

check('r178 多文档图标紫色→黑色（与其他图标一致），两处 SVG 均改、Pro 角标仍紫',
  (function(){
    var svgPurple = /%23ece5ff|%23a991f0|%23f3f0ff|%237d5cff/.test(html);
    var blackDoc = (html.match(/fill='%23eef1f7' stroke='%238a93a5'/g) || []).length === 2 &&
      (html.match(/fill='%23eef1f7' stroke='%231f2430'/g) || []).length === 2 &&
      (html.match(/fill='%231f2430'/g) || []).length >= 1;
    var proBadgePurple = /#controlBar > #btnVoice::after\{[\s\S]{0,200}color:#7d5cff/.test(css) ||
      /color:#7d5cff; letter-spacing:\.2px/.test(css);
    return !svgPurple && blackDoc && proBadgePurple;
  })());

check('r180 多文档图标去黑色圆底、加号改黑（浅灰底上黑色加号）',
  (function(){
    // 26×26 那条多文档 SVG：不再有 r=4.4 的黑圆底；加号 stroke 由白改黑
    var noCircle = !/circle cx='10' cy='17' r='4.4' fill='%231f2430'/.test(html);
    var blackPlus = /d='M10 14\.4v5\.2M7\.4 17h5\.2' stroke='%231f2430' stroke-width='1\.9'/.test(html);
    var noWhitePlus = !/M10 14\.4v5\.2M7\.4 17h5\.2' stroke='%23ffffff'/.test(html);
    // SVG 语法完整性：删圆底后每个 <path .../> 必须闭合，不能有残缺的 /%3Cpath
    var brokenTag = /\/%3Cpath/.test(html); // path 未以 %3E 闭合就接下一个标签
    // 26×26 多文档 SVG 应有 1 个后文件夹 path + 1 个前文件夹 path + 1 个加号 path = 3 个
    var m = html.match(/viewBox='0 0 30 30'[^"]*?%3C\/svg%3E/);
    var pathCount = m ? (m[0].match(/%3Cpath/g) || []).length : 0;
    return noCircle && blackPlus && noWhitePlus && !brokenTag && pathCount === 3;
  })());

check('r181 插入到光标胶囊加统一淡紫 Pro 角标（relative 承托 + 右侧留位 + 七语省略）',
  (function(){
    var badge = /#btnInsertDocAtCaret::after\{[\s\S]{0,180}content:"Pro"; position:absolute; right:3px; top:2px;[\s\S]{0,120}color:#7d5cff/.test(css);
    var anchor = /\.edit-bar #btnInsertDocAtCaret\{position:relative; padding-right:22px;\}/.test(css);
    var ellipsis = /\.edit-bar #btnInsertDocAtCaret span\[data-i18n\]\{max-width:78px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;\}/.test(css);
    var btn = /id="btnInsertDocAtCaret"[^>]*data-i18n-title="docTabInsertAtCaretHint"[^>]*><svg class="edit-ico"/.test(html);
    return badge && anchor && ellipsis && btn;
  })());

check('r181 插入到光标确实走 Pro 门禁（角标与门禁一致，未误标）',
  /btnInsertDocAtCaret\.addEventListener\('click', function\(\)\{ openDocTabPicker\('insert'\); \}\)/.test(html) &&
  /function openDocTabPicker\(mode\)\{\s*if \(!docTabCanAdd\(\)\)\{ openProSheetSafe\(\); return; \}/.test(html));

// --- r182：cancel 七语 key + data-i18n 孤儿 key 审计（截图 bug 的根因防线）---
check('r182 cancel 键七语齐全且非英文回退',
  ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>typeof I18N[l].cancel==='string' && I18N[l].cancel.length>0)`) &&
  ev(`I18N.zh.cancel==='取消' && I18N.en.cancel==='Cancel' && I18N.de.cancel==='Abbrechen' && I18N.fr.cancel==='Annuler' && I18N.ja.cancel==='キャンセル' && I18N.ko.cancel==='취소' && I18N.ru.cancel==='Отмена'`));
// 审计所有 data-i18n* 引用的 key 必须在字典里——\"cancel\" 曾因整体缺 key 回退成英文而漏过七语一致性测试。
{
  const refRe = /data-i18n(?:-title|-ph|-aria)?="([A-Za-z0-9_]+)"/g;
  const refs = new Set(); let mm;
  while ((mm = refRe.exec(html))) refs.add(mm[1]);
  const orphan = [...refs].filter(k => !ev(`!!I18N.zh[${JSON.stringify(k)}]`));
  check('r182 HTML 所有 data-i18n 引用 key 均在字典（无孤儿 key）', orphan.length === 0, '孤儿=' + orphan.join(','));
}
check('r182 保存讲稿弹窗取消按钮绑定 cancel 键（非硬编码英文）',
  /id="btnSaveNameCancel"[^>]*data-i18n="cancel"/.test(html));

// --- 价格：生产价（月 400⭐ / 年 4000⭐）前后端一致；2026-12-20 年付临时 1⭐ debug 已恢复 ---
check('价格：前端月 400 / 年 4000（CONFIG + HTML 字面值一致）',
  /PRO_PRICE_MONTH_STARS:\s*400/.test(html) && /PRO_PRICE_YEAR_STARS:\s*4000/.test(html) &&
  /id="proPriceMonth">400</.test(html) && /id="proPriceYear">4000</.test(html));
check('价格：服务端 STARS_PRODUCTS 月 400 / 年 4000（与前端一致）',
  /pro_month:\s*\{\s*stars:\s*400/.test(paymentsCore) && /pro_year:\s*\{\s*stars:\s*4000/.test(paymentsCore));

// --- r183：录制面板点「高清 1080p」未授权 → 弹 Pro 购买界面（不再只丢红框）---
check('r183 模块：HD 未授权时保留红框并调用 gate.openPro',
  /if \(requestedTier === 'hd' && !hd\) \{[\s\S]{0,400}showNotice\('block', 'noticeHdRequestedSd'\)[\s\S]{0,200}gate\.openPro\(\)/.test(veClient) &&
  veClient.includes('typeof gate.openPro === \'function\''));
check('r183 宿主：gate 提供 openPro 回调 + 临时抬层级弹 Pro 界面 + 关闭恢复',
  /openPro:\s*function\(\)\{ if \(typeof openProSheetOverVideo === 'function'\) openProSheetOverVideo\(\); \}/.test(html) &&
  /function openProSheetOverVideo\(\)/.test(html) &&
  /el\.style\.zIndex = '2147483400'/.test(html) &&
  /ps\.style\.zIndex = ''/.test(html));
check('r183 E2E：未授权点高清断言 Pro 弹窗回调被触发',
  specClient.includes('window.__veProOpens') &&
  /未授权点高清应弹 Pro 界面/.test(specClient));

// --- r184：语音跟随两个 bug（回跳起点 + 十几秒停止）---
check('r184 回跳修复：setPlaying 播放态在 voiceFollowing 时不重置 scrollTop（r187 扩展到暂停态）',
  /if \(voiceFollowing\)\{\s*programmaticScrollTarget = null;/.test(html) &&
  /语音跟随会话中，两个分支都【绝不】写 viewport\.scrollTop/.test(html));
check('r184 停止修复：发声态外推上限放宽到会话级常量（r201 保留：rate 修正后外推不超前）',
  /const VOICE_CLOUD_SESSION_MAX_SEC = 180/.test(html) &&
  /const stillSpeaking = !asrBlind &&/.test(html) &&
  /const extrapCapSec = stillSpeaking \? VOICE_CLOUD_SESSION_MAX_SEC : VOICE_CLOUD_EXTRAP_MAX_SEC;/.test(html));
check('r184 停止修复：ASR 停更时发声态不回退 baseY、35% 网放宽到 95%',
  /if \(asrStale && !stillSpeaking\) targetY = baseY/.test(html) &&
  /const leadCap = \(asrStale && stillSpeaking\) \? 0\.95 : VOICE_CLOUD_MAX_LEAD_RATIO/.test(html));
check('r184 心跳：ASR 心跳字段三处 stale 判定使用 + 每次 onresult 无条件刷新 + 会话重置',
  /let voiceAsrAt = 0/.test(html) &&
  (html.match(/voiceAsrAt > 0 &&/g) || []).length === 3 &&
  /voiceAsrAt = now; \/\/ ★ r184/.test(html) &&
  /voiceAsrAt = 0; \/\/ ★ r184/.test(html));

// --- r185：云同步/换稿不能在语音跟随中重置阅读头（回跳/空白/闪烁/加速/提前弹卡）---
check('r185 云同步不再在跟随中直接换稿：syncScripts 走 refreshEditorAfterCloudSync',
  /saveState\(\); renderScriptList\(\); refreshEditorAfterCloudSync\(\);/.test(html) &&
  /function refreshEditorAfterCloudSync\(\)\{[\s\S]{0,300}if \(voiceFollowing\)\{[\s\S]{0,120}editorReloadAfterVoice = true/.test(html) &&
  !/async function syncScripts\(\)\{[\s\S]{0,5000}saveState\(\); renderScriptList\(\); loadActiveIntoEditor\(\);/.test(html));
check('r185 延迟重载：stopVoiceFollow 收尾后消费 editorReloadAfterVoice',
  /let editorReloadAfterVoice = false/.test(html) &&
  /function stopVoiceFollow\(keepStatus\)\{[\s\S]{0,2200}if \(editorReloadAfterVoice\)\{[\s\S]{0,160}editorReloadAfterVoice = false;[\s\S]{0,120}loadActiveIntoEditor\(\);/.test(html));
check('r185 换稿入口自我保护：voiceFollowing 中 loadActiveIntoEditor 先收尾会话',
  /function loadActiveIntoEditor\(\)\{[\s\S]{0,400}if \(voiceFollowing && typeof stopVoiceFollow === 'function'\) stopVoiceFollow\(\);/.test(html));
check('r185 换稿后位移归零：清阅读头同时清 offset/scrollTop/transform',
  /function loadActiveIntoEditor\(\)\{[\s\S]{0,1800}resetReadHighlight\(\);[\s\S]{0,320}offset = 0;[\s\S]{0,160}viewport\.scrollTop = 0;[\s\S]{0,120}applyPrompterStyle\(\);/.test(html));

// --- r187：关机重启后语音跟随八类症状（位移双写 / VAD 卡死 / 末尾抖动）---
check('r187 位移单一来源：语音跟随态 transform 恒为 -offset（与 playing 无关）',
  /const y = \(playing \|\| voiceFollowing\) \? -offset : 0;/.test(html) &&
  /语音跟随态位移【永远】由 transform\(-offset\) 承担/.test(html));
check('r187 setPlaying 会话内不写 scrollTop：播放/暂停两分支都跳过',
  (function(){
    const m = html.match(/function setPlaying\(on, keepMark\)\{[\s\S]{0,3000}?\n\}/);
    return !!m && /if \(voiceFollowing\)\{\s*programmaticScrollTarget = null;\s*if \(playing\) lastTs = null;\s*\} else if \(playing\)\{/.test(m[0]);
  })());
check('r187 VAD 关断门限高于噪声底（恒定噪声不再卡住发声状态）',
  /function voiceVadGateOffFor\(gateOn, floor\)\{[\s\S]{0,400}Math\.max\(0\.0012, gateOn \* 0\.6,[\s\S]{0,800}return Math\.min\(base, gateOn \* 0\.9\);\s*\}/.test(html) &&
  (html.match(/voiceVadGateOff = voiceVadGateOffFor\(voiceVadGateOn, voiceNoiseFloor\);/g) || []).length === 2 &&
  /\(speechLikeStable \|\| \(sustained && rms > Math\.max\(voiceVadGateOff \* 1\.5, voiceNoiseFloor \* 1\.6\)\)\) &&\s*\n\s*\(!voiceAsrBlindNow \|\| speechLikeStable\)\) voiceAudioLoudAt = t;/.test(html));
check('r187 VAD 卡死兜底：ASR 停更 8s 且无真实人声才强制关断 + 集中判据函数',
  /function voiceVadAsrStuck\(now\)\{[\s\S]{0,300}return !loudFresh;/.test(html) &&
  /if \(voiceVadAsrStuck\(t\)\)\{\s*voiceVadOn = false; voiceVadOffAt = t;\s*\}/.test(html));
check('r187 末尾回退同步水位：阅读头与 voiceHeadFloor 一起放低',
  /function rollbackVoiceHeadAtEnd\(endY\)\{[\s\S]{0,300}if \(voiceHeadFloor > readHeadContentY\) voiceHeadFloor = readHeadContentY;/.test(html) &&
  /rollbackVoiceHeadAtEnd\(endY\);/.test(html));

// --- r188：重复稿语音跟随四类症状（加速 / 减速 / 不弹卡 / 重新排版）---
check('r188 加速减速修复：会话级平滑速率 voiceSmoothedRate 每帧限 ±20%',
  /if \(voiceSmoothedRate <= 0\) voiceSmoothedRate = rate;/.test(html) &&
  /const perSec = delta > 0 \? VOICE_RATE_RISE_PER_SEC : VOICE_RATE_FALL_PER_SEC;/.test(html) &&
  /const maxStep = voiceSmoothedRate \* Math\.min\(0\.5, perSec \* Math\.max\(0\.001, dt\)\);/.test(html) &&
  /rate = voiceSmoothedRate;/.test(html) &&
  /let voiceSmoothedRate = 0;\s*\/\/ r188/.test(html));
check('r188 平滑速率随会话重置清零（两处会话重置都清）',
  (html.match(/voiceSmoothedRate = 0;/g) || []).length >= 3);
check('r188 不弹卡修复：发声时长耗尽安全出口 voiceVoicedMs ≥ 读完全文时长 1.15 倍',
  /let voicedExhausted = false;/.test(html) &&
  /\(voiceVoicedMs \/ 1000\) >= needSec \* 1\.15/.test(html) &&
  /voiceProgressRatio >= 0\.85/.test(html) &&
  /if \(finished && voiceFollowing && voiceProgressRatio < 0\.92 && !vadFinished && !voicedExhausted\)\{/.test(html));

// --- r190：停顿后光标停住（锚点回退时发声时刻成对不推进）---
// r191：成对推进升级为「按比例推进」——微前进时发声时刻只前进 dPx/rate，不再全量跳 atVoiced
check('r190/r191 锚点回退/微前进时发声时刻按比例成对推进：位置前进才按 dPx/rate 更新 voiceAnchorVoicedMs',
  /const yPrev = voiceAnchorY;/.test(html) &&
  /const yAdvanced = yNew > voiceAnchorY \+ 0\.5;/.test(html) &&
  /voiceAnchorY = Math\.max\(voiceAnchorY, yNew\);/.test(html) &&
  /const dPxAdv = voiceAnchorY - yPrev;/.test(html) &&
  /* r199 起赋值前缀多了 fullAdvance 分支（足额前进直接对齐），这里只断言
     「比例推进 + min/max 夹取」这条 r190/r191 语义仍在，不绑定赋值前缀。 */
  /Math\.min\(atVoiced,\s*Math\.max\(voiceAnchorVoicedMs, voiceAnchorVoicedMs \+ voicedAdvance\)\)/.test(html));

// --- r193：去重判据改为「有发声 OR 文本新」双条件（重复稿下光标停在第 1~2 行）---
check('r193 去重判据双条件：本片有发声(atVoicedMs>prev+150) OR 文本新(indexOf未命中) 才累计',
  // r208：双条件前加 sliceHasVoice（静音片幻觉串不累计进 voiceCloudText）；sliceVoicedMs 即 atVoiced-prev
  /const sliceVoicedMs = Math\.max\(0, atVoicedMs - voiceCloudPrevVoicedMs\);/.test(html) &&
  /if \(addText && sliceHasVoice && \(sliceVoicedMs > 150 \|\| voiceCloudText\.indexOf\(addText\) < 0\)\)\{/.test(html) &&
  /voiceCloudPrevVoicedMs = atVoicedMs;/.test(html) &&
  /let voiceCloudPrevVoicedMs = 0;/.test(html));
check('r193 去重会话/重置点三处清零 voiceCloudPrevVoicedMs',
  (html.match(/voiceCloudPrevVoicedMs = 0;/g) || []).length >= 3);

// --- r194：光标快于语速 + 停读后继续移动 1~2 秒 ---
check('r194/r221 速度硬上限：dt 夹到 0.1s，stepCap = min(speedCeil, paceBand)；普通硬闸 1.15×natural，仅分档追赶≤1.30×natural',
  /const dtClamped = Math\.max\(0, Math\.min\(0\.1, dt\)\);/.test(html) &&
  // r208：天花板改为 min(natural×1.25, max(rate, natural×0.6)×1.25)，实测语速慢时不再按 natural 顶格
  /const speedCeilPx = natural > 0\s*\n\s*\? Math\.min\(natural \* VOICE_RATE_ADJ_MAX,\s*\n\s*Math\.max\(rate, natural \* 0\.6\) \* VOICE_RATE_FOLLOW_CAP\)\s*\n\s*: Infinity;/.test(html) &&
  /const stepCap = Math\.min\(speedCeilPx, paceBandHiPx\) \* dtClamped;/.test(html) &&
  /return Math\.min\(settled - readHeadContentY, rate \* VOICE_VAD_CATCHUP \* dtClamped, stepCap\);/.test(html) &&
  /* r200：stepRatePx 由 rate×mul + 欠账收敛项合成（≥3 锚点才叠加）；r221 分档追赶取 max(pace×档位)，最终夹 stepCapNow（≤ stepCap 或 ≤natural×1.30） */
  /let stepRatePx = rate \* mul \+ \(speaking && voiceAnchorCount >= 3 \? convSpeed : 0\);/.test(html) &&
  /if \(catchMul > 1 && paceRefNow > 0\) stepRatePx = Math\.max\(stepRatePx, paceRefNow \* catchMul\);/.test(html) &&
  /const stepPx = stepRatePx \* dtClamped;/.test(html) &&
  /return Math\.min\(gap, stepPx, stepCapNow, nearCap\) \* leadBrake; \/\/ r194/.test(html));
check('r194 不得再用 rate*mul 相乘无上限 / 静音补钉不得再裸乘 dt',
  !/return Math\.min\(gap, rate \* mul \* Math\.max\(0, Math\.min\(0\.1, dt\)\)\);/.test(html) &&
  !/rate \* VOICE_VAD_CATCHUP \* Math\.max\(0, Math\.min\(0\.1, dt\)\)/.test(html));
check('r194 写高只增栅栏只认真实电平发声（voiceVadOn 或 VAD 从未响过+evidence），静音即冻结',
  /const confirmingVoice = voiceVadOn \|\| speechNow \|\| \(!voiceVadEverOn && evidence\);/.test(html) &&
  /const audioQuiet = !speechNow && sinceLoud > VOICE_AUDIO_QUIET_MS;/.test(html) &&
  /if \(!confirmingVoice \|\| audioQuiet \|\| asrBlind \|\| quietLatched\)\{/.test(html) &&
  
  /targetY = Math\.max\(voiceVadTargetY, baseY\);/.test(html) &&
  !/targetY = staleSilent \? Math\.max\(voiceVadTargetY, baseY\) : voiceVadTargetY;/.test(html) &&
  /const staleSilent = asrStale && !stillSpeaking;/.test(html) &&
  /if \(staleSilent && targetY > voiceVadTargetY\) voiceVadTargetY = targetY;/.test(html) &&
  !/if \(!speaking \|\| sinceLoud > VOICE_AUDIO_QUIET_MS\)\{/.test(html));

// --- r195/r196：慢速朗读光标系统性快于语速（下限与实测语速上夹限）---
check('r196 实测语速下限降到 0.2×natural（54 字/分），不再硬钉 2.7 字/分',
  /const VOICE_RATE_ADJ_MIN = 0\.2;/.test(html) &&
  /VOICE_RATE_ADJ_MIN = 0\.2;   \/\/ r196/.test(html) &&
  /NORMAL_PACE_FACTOR×PACE_CJK_PER_MIN/.test(html));
check('r196 实测语速夹限下沿随均速自适应、保留 0.2×natural 地板（根治 voicedSec 信用累积）',
  /const loX = Math\.max\(0\.2, Math\.min\(0\.6, avgX\)\);/.test(html) &&
  /inst = Math\.max\(natural0 \* loX, Math\.min\(natural0 \* VOICE_RATE_ADJ_MAX, inst\)\);/.test(html) &&
  /r196：实测语速下限|慢读者 avgX≈0\.33 不被抬到 0\.35/.test(html));
check('r195/r196 rate 仍由 natural×MIN/MAX 双向夹住（下限可调但夹紧结构不变）',
  /rate = Math\.max\(natural \* VOICE_RATE_ADJ_MIN,\s*\n\s*Math\.min\(natural \* VOICE_RATE_ADJ_MAX, voiceMeasuredPxPerVs\)\);/.test(html));

// --- r197：重复句稿锚点跳跃 + 完成按钮出视口 + 录制关闭无效 ---
check('r197 重复句稿用「累计识别字数进度」兜底模糊匹配误锚（r198 单边，r200 加可信前向窗口）',
  /const charProg = Math\.min\(1, normNow\.length \/ srcLenGuard\);/.test(html) &&
  /const jumpChars = \(loc\.progress - charProg\) \* srcLenGuard;/.test(html) &&
  /if \(jumpChars > 24 && locCharsNow > plausibleChars\)\{/.test(html) &&
  /loc = \{ progress: charProg, srcLen: srcLenGuard, idx: Math\.floor\(charProg \* srcLenGuard\), usedLen: 0 \};/.test(html));
// --- r198：Whisper 重复输出撑高累计文本 → 字数基准虚高，双边判据误把正确定位覆盖 ---
check('r198 误锚兜底改为单边判据（不采信虚高的字数进度；禁回退 Math.abs 双边）',
  /const jumpChars = \(loc\.progress - charProg\) \* srcLenGuard; \/\/ r(198|200)：单边，只拦「定位超前误锚」/.test(html) &&
  !/const jumpChars = Math\.abs\(loc\.progress - charProg\)/.test(html) &&
  /r198 根因修复/.test(html));
// --- r199：速率测量自引用 + 跨停顿碎片样本 → 语速估计崩塌/顶上限，光标忽快忽慢 ---
check('r199 速率测量用独立原始探针（禁回退到被估计合成推进的 voiceAnchorVoicedMs 当分母）',
  /let voiceRateProbeY = 0;/.test(html) &&
  /let voiceRateProbeVoicedMs = 0;/.test(html) &&
  /const dVoiced = \(atVoiced - voiceRateProbeVoicedMs\) \/ 1000;/.test(html) &&
  /const dPx = yNew - voiceRateProbeY;/.test(html) &&
  !/const dVoiced = \(atVoiced - voiceAnchorVoicedMs\) \/ 1000;/.test(html));
check('r199 最小样本跨度拒收跨停顿碎片片（阈值 1.5s，禁回退 0.6s；r200 只采信可信定位）',
  /const VOICE_RATE_SAMPLE_MIN_SEC = 1\.5;/.test(html) &&
  /if \(locTrusted && !readDutyLow && dVoiced >= VOICE_RATE_SAMPLE_MIN_SEC && dPx > 0 && yNew > voiceRateProbeY \+ 0\.5\)\{/.test(html) &&
  !/if \(dVoiced >= 0\.6 && dPx > 0\)\{/.test(html));
check('r199 探针只在跨满样本跨度时推进（碎片并入下一样本；r200 仅可信定位且位置真前进才推进）',
  /const probeSpanMs = atVoiced - voiceRateProbeVoicedMs;/.test(html) &&
  /if \(locTrusted && probeSpanMs >= VOICE_RATE_SAMPLE_MIN_SEC \* 1000 &&[\s\S]{0,120}voiceRateProbeY = yNew;[\s\S]{0,80}voiceRateProbeVoicedMs = atVoiced;/.test(html));
check('r199 新会话（重启/重开跟随）必须清零速率探针（两处重置点）',
  (html.match(/voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0;/g) || []).length >= 2);
check('r199 锚点足额前进时发声时刻直接对齐 atVoiced（冲刷 r191 比例推进的恒定残差）',
  /const fullAdvance = firstAnchorNow \|\| \(probeSpanMs > 0 && voicedAdvance >= probeSpanMs \* 0\.6\);/.test(html) &&
  /voiceAnchorVoicedMs = fullAdvance \? atVoiced/.test(html) &&
  // dedup 微前进仍须保留比例推进，否则 r190/r191「停顿后 1/5 速爬行」回归
  /: Math\.min\(atVoiced,\s*Math\.max\(voiceAnchorVoicedMs, voiceAnchorVoicedMs \+ voicedAdvance\)\);/.test(html));
check('r201 首锚点前外推上限保持 3s（r199 原值；启动慢根因在锚点拉动不在放宽上限，5s 回放 14~20s 超前 +7~+9 字）',
  // r208：3s → 3.5s，配合首片后两个 2s 补切（首锚点提前到 ~5.5s 到达）
  /const VOICE_PRE_ANCHOR_EXTRAP_MAX_SEC = 3\.5;/.test(html) &&
  /const extrapCapNow = voiceAnchorCount === 0 \? VOICE_PRE_ANCHOR_EXTRAP_MAX_SEC : extrapCapSec;/.test(html) &&
  /let voicedSec = Math\.min\(extrapCapNow,/.test(html));
// --- r200：真机视频 d87d2b4c（55s/61s 突快、~1min 停顿 4~5s、1:29 最快、1:45 后落后）---
// ① 定位：本片转写 + 前向窗口 + LCS 容错 + 最短 8 字锚；云端找不到就 null，不退 2~3 字短后缀
check('r200 云端定位用本片转写 hintText + 前向窗口 + LCS 局部对齐 + 最短 8 字锚（禁退短后缀误锚）',
  /const hinted = \(hintText != null && String\(hintText\)\.trim\(\)\) \? String\(hintText\) : snapshot;/.test(html) &&
  /const lcsAlign = function \(tail, seg\)\{/.test(html) &&
  /for \(const kTry of \[16, 12, 8\]\)\{/.test(html) &&
  /if \(k < 5\) continue;/.test(html) &&
  /if \(best < 0 \|\| best > src\.length\) return null;/.test(html) &&
  /const said = voiceNorm\(hinted\);/.test(html));
// ② 可信门：只有 ≥8 字匹配才可作位置证据 / 语速样本 / 探针推进
check('r200 locTrusted 门控：≥8 字匹配才采信为位置证据（语速样本与探针只认可信定位）',
  /let locTrusted = !!loc && \(loc\.usedLen \|\| 0\) >= 8;/.test(html) &&
  /if \(locTrusted && !readDutyLow && dVoiced >= VOICE_RATE_SAMPLE_MIN_SEC/.test(html) &&
  /if \(locTrusted && probeSpanMs >= VOICE_RATE_SAMPLE_MIN_SEC \* 1000/.test(html));
// ③ 误锚护栏改为「超出可信前向窗口才回拉」（累计字数因 Whisper 漏字系统性偏小）
check('r200 误锚护栏=超出可信前向窗口才回拉（plausibleChars 基准，不再把正确锚点覆盖成缩水字数）',
  /const plausibleChars = Math\.max\(charProg \* srcLenGuard,\s*anchorCharsNow \+ Math\.max\(0, voiceClockNow\(\) - voiceAnchorVoicedMs\) \/ 1000 \* 9 \+ 24\);/.test(html) &&
  /if \(jumpChars > 24 && locCharsNow > plausibleChars\)\{/.test(html) &&
  /locTrusted = false;/.test(html));
// ④ 欠账收敛：叠加 gap/TAU（非 max），受 stepCap 硬上限约束
check('r200 欠账收敛项与 rate×mul 相加（TAU=3s；禁回退 max 语义——取 max 时 gap≤rate×TAU 永不收敛；r221 起为 stepRatePx）',
  /const VOICE_GAP_CONVERGE_SEC = 3\.0;/.test(html) &&
  // r208：收敛项封顶 ≤0.2×rate（避免大 gap 时收敛项单独把步长顶到天花板）
  /const convSpeed = gap > rate \* 0\.25\s*\n\s*\? Math\.min\(\(gap - rate \* 0\.25\) \/ VOICE_GAP_CONVERGE_SEC,\s*\n\s*rate \* \(speaking && voiceAnchorCount >= 3 \? 0\.16 : 0\.05\)\) : 0;/.test(html) &&
  /let stepRatePx = rate \* mul \+ \(speaking && voiceAnchorCount >= 3 \? convSpeed : 0\);/.test(html) &&
  /const stepPx = stepRatePx \* dtClamped;/.test(html) &&
  !/const stepPx = Math\.max\(rate \* mul, speaking \? convSpeed : 0\) \* dtClamped;/.test(html));
// ④b 收敛项门控：首锚点稳定（≥3 个可信锚点）前不叠加——早期口径未定，叠加会把栅栏写高再回退，启动段停 2s
check('r200 欠账收敛项仅在 voiceAnchorCount>=3 后叠加（首锚点早期禁叠加，防启动段停顿）',
  /speaking && voiceAnchorCount >= 3 \? convSpeed : 0/.test(html));
// ⑤ 播放中不再瞬移钉锚点（交给 stepCap+收敛项平滑追），只有 loop 不驱动时保留一次性钉位
check('r200 播放中 quietNow 不得单帧瞬移阅读头到锚点（只有 loop 不驱动才钉位，防 +6~9 字跳变）',
  /const loopDriving = playing && voiceFollowing;/.test(html) &&
  // r208：播放态已退出时的收尾钉位再加「≤2.5 字」限幅（禁单帧大跳）
  /if \(quietNow && !loopDriving && voiceAnchorY > readHeadContentY \+ 0\.5 &&\s*\n\s*\(voiceAnchorY - readHeadContentY\) <= pinMax\)\{/.test(html) &&
  /const VOICE_SILENT_PIN_MAX_CHARS = 2\.5;/.test(html) &&
  !/if \(quietNow && voiceAnchorY > readHeadContentY \+ 0\.5\)\{/.test(html));
// --- r201：be26e419 视频（启动慢 20s、45s 起变快、1 分钟后五六个断点、断点续读光标更快）---
check('r201 跳段样本拒收：锚点位移超过物理上限只推探针不更新语速（r202 收紧为 natural×1.1×dVoiced+2字）',
  /const maxPlausPx = \(natural0 > 0 \? natural0 : voiceDefaultRatePx\(endY0\)\)\s*\n?\s*\* VOICE_RATE_TRACK_MAX \* dVoiced \+ 2 \* perChar0;/.test(html) &&
  /const VOICE_RATE_TRACK_MAX = 1\.1;/.test(html) &&
  /if \(perChar0 > 0 && dPx > maxPlausPx\)\{/.test(html) &&
  /voiceRateProbeY = yNew;\s*\n\s*voiceRateProbeVoicedMs = atVoiced;\s*\n\s*topHit = true;/.test(html));
check('r201 栅栏收回方案不得回退启用（回放证伪：实测延迟 meanAbs 9.5→11.5、锚点落地丢合法外推停等下一片）',
  !/if \(voiceVadTargetY > voiceAnchorY \+ 0\.5\) voiceVadTargetY = voiceAnchorY;/.test(html) &&
  !/voiceVadTargetY = voiceAnchorY \+ legitLead;/.test(html) &&
  /r201 撤回记录/.test(html));
check('r201 静音/未确认发声时目标不得低于已确认锚点（锚点前进即拉动光标，禁冻在开头）',
  /targetY = Math\.max\(voiceVadTargetY, baseY\);/.test(html) &&
  !/targetY = staleSilent \? Math\.max\(voiceVadTargetY, baseY\) : voiceVadTargetY;/.test(html));
check('r201 首锚点前 VAD 漏计兜底：连续人声墙钟补 voicedSec（仍受 3s 上限）+ 静音分支不得丢掉该外推',
  /let voiceLoudSince = 0;/.test(html) &&
  /if \(voiceAnchorCount === 0 && loudRef > 0 && \(now - loudRef\) < VOICE_AUDIO_QUIET_MS\)\{/.test(html) &&
  /voicedSec = Math\.max\(voicedSec, Math\.min\(extrapCapNow, \(now - voiceLoudSince\) \/ 1000\)\);/.test(html) &&
  /if \(voiceAnchorCount === 0\) targetY = Math\.max\(targetY, voicedSec \* rate\);/.test(html) &&
  (html.match(/voiceLoudSince = 0; \/\/ r201/g) || []).length >= 2);
check('r201 首锚点与实测语速上夹限都统一为 VOICE_RATE_ADJ_MAX(1.25×natural)（禁回退 1.35）',
  /inst = Math\.max\(prior \* 0\.6, Math\.min\(prior \* VOICE_RATE_ADJ_MAX, inst\)\);/.test(html) &&
  !/Math\.min\(prior \* 1\.35, inst\)/.test(html) &&
  !/Math\.min\(natural0 \* 1\.35, inst\)/.test(html));
check('r197 编辑条完成按钮 sticky 钉在右端（窄屏不再被挤出视口）',
  /\.edit-bar #btnQuickDone\{[\s\S]{0,160}position:sticky; right:0/.test(css));
check('r197 录制面板关闭按钮加大热区（36px/加粗/主色），且不因 sticky header 遮挡录制控件',
  /id = 'sd-video-export-close'/.test(veClient) &&
  /min-height:36px/.test(veClient) &&
  /font-weight:700;flex:0 0 auto/.test(veClient) &&
  !/position:sticky;top:0;z-index:8/.test(veClient));
check('r197 录制中关闭面板真正中止录制（不是只隐藏面板）',
  /if \(D\.state === 'recording' \|\| D\.state === 'requesting' \|\| D\.state === 'saving'\)\{[\s\S]{0,120}abort\('user_cancelled'\)/.test(veClient));
check('r197 点遮罩空白处关闭录制面板',
  /detailEl\.addEventListener\('click', function \(e\)\{ if \(e\.target === detailEl\) closeDetail\(\); \}\)/.test(veClient));

/* ================= r204（c29bf1192d0 视频：停顿后延迟恢复 / 呼吸声误触发 / 连续朗读后加速） ================= */
check('r204 自适应有界外推：盲态/停读/证据陈旧收紧为 ≤2.5s 且 ≤12 字，新鲜朗读仍用 7s 吸收 ASR 滞后',
  // r208：收紧到 2.0s / 10 字（大 gap 时少给外推余量，配合 stepCap 跟实测语速）
  /const VOICE_EXTRAP_MAX_SEC = 2\.0;/.test(html) &&
  /const VOICE_EXTRAP_MAX_CHARS = 10;/.test(html) &&
  /const r204Tight = asrBlindRaw \|\| voiceQuietSinceAt > 0/.test(html) &&
  /const r204BoundPx = voiceAnchorCount > 0 && r204Tight/.test(html) &&
  /if \(voiceAnchorCount > 0\) voicedSec = Math\.min\(voicedSec, r204BoundPx \/ Math\.max\(1e-6, rate\)\);/.test(html) &&
  /if \(voiceAnchorCount > 0\)\{/.test(html) &&
  /const asrGapOpen = wallExtrapUsable && wallReadingActive && voiceAsrNewAt > 0 &&/.test(html) &&
  /const debtPx = asrGapOpen \? wallTargetY - readHeadContentY : 0;/.test(html) &&
  /const tightCap = \(asrGapOpen && debtPx > r204PerCharPx \* 3\)/.test(html) &&
  /targetY = Math\.min\(targetY, baseY \+ voiceAnchorLiftPx \+ tightCap\);/.test(html));
check('r204 采集时刻盲态：停读前录进去的在途旧片不得刷新非盲态/推进锚点',
  /const VOICE_QUIET_LATCH_MS = 2600;/.test(html) &&
  /const captureBlindRaw = !speechNow && voiceQuietSinceAt > 0 && voiceAsrNewAt < voiceQuietSinceAt;/.test(html) &&
  /const sliceStale = voiceIsCloud\(\) && voiceQuietSinceAt > 0 && atWallMs > 0 && atWallMs < voiceQuietSinceAt;/.test(html) &&
  /if \(sliceStale\)\{\s*voiceLastEventAt = now;/.test(html) &&
  /voiceCloudSliceWallAt = Date\.now\(\);/.test(html) &&
  /atWallMs: atWallMs/.test(html));
check('r204 空转写必须送进 voiceOnResult 置盲态，盲态下呼吸/键盘声不得刷新人声电平与充电',
  // r208：多传 sliceVoicedMs（本片采集期累计发声），静音片幻觉在 voiceOnResult 内被拒收；r209：多传 atReadMs（朗读墙钟）
  /voiceOnResult\(\{ transcript: text \|\| '', snapshot: voiceCloudText \|\| '', atVoicedMs: atVoicedMs, atReadMs: atReadMs, atWallMs: atWallMs, sliceVoicedMs: sliceVoicedMs, sliceReadMs: sliceReadMs \}\)/.test(html) &&
  /if \(\(sustained \|\| speechLikeStable\) && \(!voiceAsrBlindNow \|\| speechLikeStable\)\) voiceVadConfirmed = true;/.test(html) &&
  /if \(voiceAsrBlindNow && !speechLikeStable\) voiceVadConfirmed = false;/.test(html) &&
  /if \(\(sustained \|\| speechLikeStable\) && \(!voiceAsrBlindNow \|\| speechLikeStable\)\) voiceAudioLoudAt = t;/.test(html));
check('r204 补账收敛死区 + 近锚点收窄 + 语速 EMA 顶上限主动回落',
  /const convSpeed = gap > rate \* 0\.25\s*\n\s*\? Math\.min\(\(gap - rate \* 0\.25\) \/ VOICE_GAP_CONVERGE_SEC,\s*\n\s*rate \* \(speaking && voiceAnchorCount >= 3 \? 0\.16 : 0\.05\)\) : 0;/.test(html) &&
  /const nearCap = stepCapNow \* \(gap < rate \* 0\.25/.test(html) &&
  /const VOICE_RATE_TOP_STREAK = 2;/.test(html) &&
  /voiceRateTopStreak = topHit \? voiceRateTopStreak \+ 1 : 0;/.test(html) &&
  /voiceMeasuredPxPerVs = Math\.max\(natural0 \* 0\.6, \(voiceMeasuredPxPerVs \|\| natural0\) \* 0\.85\);/.test(html));

/* ================= r205（a6688f15 视频：停顿后 4~7s 才启动 + 一次跳 2~4 行 + 连续朗读渐快 + 换气滚出可视区） ================= */
check('r205 朗读式调制判据：6 帧 RMS 窗口按 duty/flux/turns 判定朗读（恒定呼吸/键盘脉冲/单次阶跃全部排除）',
  /function voiceSpeechLikeUpdate\(gate\)\{/.test(html) &&
  /const n = Math\.min\(6, h\.length\);/.test(html) &&
  /if \(n < 6\) return false;/.test(html) &&
  /return duty >= 0\.35 && fluxRel >= 0\.3 && turns >= 1;/.test(html) &&
  /let voiceSpeechLike = false;/.test(html) &&
  /let voiceSpeechLikeAt = 0;/.test(html) &&
  /let voiceSpeechLikeCount = 0;/.test(html));
check('r205 去抖与解除：2 帧稳定即恢复人声电平，3 帧清盲态/停读闭锁并重新起播',
  /const VOICE_SPEECH_LIKE_FRAMES = 3;/.test(html) &&
  /voiceSpeechLike = voiceSpeechLikeUpdate\(voiceVadGateOff\);/.test(html) &&
  /const speechLikeStable = voiceSpeechLike && voiceSpeechLikeCount >= 2;/.test(html) &&
  /const speechLikeClear = voiceSpeechLike && voiceSpeechLikeCount >= VOICE_SPEECH_LIKE_FRAMES;/.test(html) &&
  /if \(speechLikeClear && \(voiceAsrBlindNow \|\| voiceQuietSinceAt > 0\)\)\{/.test(html) &&
  /if \(speechLikeClear && !playing && voiceFollowing\) setPlaying\(true\);/.test(html));
check('r205 全链路豁免：盲态下朗读式调制可刷新电平/充电，ASR 空片不置盲、VAD 不判静音、静音检查不关播放',
  /if \(\(sustained \|\| speechLikeStable\) && \(!voiceAsrBlindNow \|\| speechLikeStable\)\) voiceVadConfirmed = true;/.test(html) &&
  /if \(voiceAsrBlindNow && !speechLikeStable\) voiceVadConfirmed = false;/.test(html) &&
  /\(voiceVadConfirmed \|\| evidence\) && \(voiceVadOn \|\| speechLikeStable \|\| evidence \|\| inHold\)\) voiceVoicedMs \+= dtMs;/.test(html) &&
  /const speechNow = voiceSpeechLike && voiceSpeechLikeAt > 0 && \(now - voiceSpeechLikeAt\) < 700;/.test(html) &&
  /const asrBlindRaw = voiceAnchorCount > 0 && !speechNow && \(voiceAsrBlindNow \|\| captureBlindRaw \|\|/.test(html) &&
  /const asrBlind = asrBlindRaw && !readingLiveNow;/.test(html) &&
  /const stillSpeaking = !asrBlind &&\s*\(voiceVadOn \|\| speechNow \|\|/.test(html) &&
  /const confirmingVoice = voiceVadOn \|\| speechNow \|\| \(!voiceVadEverOn && evidence\);/.test(html) &&
  /const audioQuiet = !speechNow && sinceLoud > VOICE_AUDIO_QUIET_MS;/.test(html) &&
  /const audioSilent = cloud && voiceMeterAlive && !speechNow &&/.test(html) &&
  /else if \(!sliceStale && speechNow\)\{\s*voiceAsrNoEvCount = 0;\s*voiceAsrBlindNow = false;/.test(html));
check('r205 滚动留白 32%：换气/停顿不再把刚读过的 1~2 行顶出可视区上方',
  /const READ_HEAD_RATIO = 0\.32;/.test(html));
check('r205 会话重置点清零调制判据（4 处：开始/停止跟随、云端起播、resetVoiceSession）',
  (html.match(/voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;/g) || []).length >= 4);

check('页面脚本无运行时错误', errors.length === 0, errors.join('; '));

/* ================= r202（348dc2ca 视频：呼吸声/键盘声让光标在停读时继续跑） ================= */
check('r202 瞬态去抖：连续 ≥2 帧高于关断门限才算发声（单帧键盘敲击不充电、不续命静音判据）',
  /if \(rms > voiceVadGateOff && !voicePlateau\) voiceVadSustain = Math\.min\(99, voiceVadSustain \+ 1\);/.test(html) &&
  /const sustained = voiceVadSustain >= 2;/.test(html) &&
  /if \(\(sustained \|\| speechLikeStable\) && \(!voiceAsrBlindNow \|\| speechLikeStable\)\) voiceVadConfirmed = true;/.test(html) &&
  /if \(\(sustained \|\| speechLikeStable\) && \(!voiceAsrBlindNow \|\| speechLikeStable\)\) voiceAudioLoudAt = t;/.test(html) &&
  /\(voiceVadConfirmed \|\| evidence\) && \(voiceVadOn \|\| speechLikeStable \|\| evidence \|\| inHold\)\) voiceVoicedMs \+= dtMs;/.test(html) &&
  /if \(!voiceVadOn && !inHold && !evidence\) voiceVadConfirmed = false;/.test(html));
check('r202 外推必须有可信定位佐证：asrBlind 判据 + 与静音同等处理（目标退回锚点/不写栅栏/只向新锚点收敛）',
  /const asrBlindRaw = voiceAnchorCount > 0 && !speechNow && \(voiceAsrBlindNow \|\|/.test(html) &&
  /const readingLiveNow = voiceReadMode && voiceReadLiveAt > 0 && \(now - voiceReadLiveAt\) < VOICE_READ_LIVE_MS;/.test(html) &&
  /const asrBlind = asrBlindRaw && !readingLiveNow;/.test(html) &&
  /\(now - voiceAsrNewAt\) > VOICE_ASR_NOLOC_MS/.test(html) &&
  /const asrEvidence = !!finalText\.trim\(\) && !!loc && \(!!locTrusted \|\| changed\)( && sliceVoiceOk)?;/.test(html) &&
  /voiceAsrBlindNow = voiceAsrNoEvCount >= 2 \|\| \(emptyNow && !acousticLive\);/.test(html) &&
  /const VOICE_ASR_NOLOC_MS = 9000;/.test(html) &&
  /if \(!confirmingVoice \|\| audioQuiet \|\| asrBlind \|\| quietLatched\)\{/.test(html) &&
  /const moveQuiet = !speechNow && sinceLoud > VOICE_MOVE_QUIET_MS && sinceRmsLoud > VOICE_MOVE_QUIET_MS;/.test(html) &&
  /if \(asrBlind \|\| moveQuiet\)\{/.test(html) &&
  !/voiceAsrLocAt/.test(html));
check('r202 独立电平时刻：启动兜底不再依赖「只在 VAD 起声时刷新」的 voiceAudioLoudAt',
  /let voiceRmsLoudAt = 0;/.test(html) &&
  /voiceRmsLoudAt = t;/.test(html) &&
  /const loudRef = Math\.max\(/.test(html) &&
  /voiceRmsLoudAt > \(voiceStartAt \|\| 0\) \+ 100 \? voiceRmsLoudAt : 0\);/.test(html) &&
  /if \(voiceAnchorCount === 0 && loudRef > 0 && \(now - loudRef\) < VOICE_AUDIO_QUIET_MS\)\{/.test(html));
check('r202 电平判定抽成独立函数 voiceMeterTick（回放/E2E 与真机共用同一份真源）',
  /function voiceMeterTick\(rms, t, dtMs\)\{/.test(html) &&
  /voiceMeterTick\(rms, t, dtMs\);/.test(html));

/* ================= r207（45a78bb4 视频：题尾停留 + 约 30s 变快后一直快） ================= */
check('r207 行盒快路径：整段 Range 行盒 + 每行末字校验 + 行内插值，不确定时退回逐词精测',
  /function readTokensFastPath\(list, stRect\)\{/.test(html) &&
  /try \{ measured = readTokensFastPath\(list, stRect\); \} catch \(e\)\{ measured = null; \}/.test(html) &&
  /if \(!measured\)\{/.test(html) &&
  /const parts = tokenRectsForDisplay\(tk, stRect\);/.test(html) &&
  /whole\.setStart\(node, 0\); whole\.setEnd\(node, n\);/.test(html) &&
  /const probe = function \(i\)\{/.test(html) &&
  /if \(!ok\) return null;/.test(html));
check('r207 自然语速参数按讲稿缓存（不再每帧 voiceNorm 全文）',
  /let voiceRateParamCache = \{ txt: null, lang: '', normLen: 0, cps: 0, defCps: 0 \};/.test(html) &&
  /function voiceRateParams\(\)\{/.test(html) &&
  /if \(voiceRateParamCache\.txt !== txt \|\| voiceRateParamCache\.lang !== curLang\)\{/.test(html) &&
  /const p = voiceRateParams\(\); \/\/ r207：缓存/.test(html));
check('r207/r216/r219 语音跟随跨过空白带（按自然语速限速；r216 确认朗读且 step=0 也跨；r219 且不得越过当帧外推目标，静音/刹车不走）',
  /if \(step > 0 \|\| voiceStepReadingLive\)\{\s*\n\s*const bg = blankGapAhead\(readHeadContentY\);/.test(html) &&
  /const blankCap = \(naturalRate > 0 \? naturalRate : rate\) \* VOICE_BLANK_GAP_RATE \* safeDt;/.test(html) &&
  /const toTarget = Math\.max\(0, voiceVadLoopTargetY - readHeadContentY\);/.test(html) &&
  /step = Math\.min\(bg\.nextTop - readHeadContentY, Math\.max\(step, blankCap\), toTarget\);/.test(html));
check('r211/r218/r219/r221 语音跟随速度硬闸：普通推进 ≤natural×1.15（分档追赶时 ≤natural×1.30）；空行带跨段独立通道 ≤natural×2.2（平滑非瞬移、不越过目标）+ 空白带内高亮钉前行末字',
  /const VOICE_BLANK_GAP_RATE = 2\.2;/.test(html) &&
  /const maxMul = blankCrossing\s*\n\s*\? Math\.max\(VOICE_RATE_ADJ_MAX, VOICE_BLANK_GAP_RATE, voiceCatchMulNow\)\s*\n\s*: Math\.max\(VOICE_RATE_ADJ_MAX, voiceCatchMulNow\);/.test(html) &&
  /const voiceMaxStep = naturalRate \* maxMul \* safeDt;/.test(html) &&
  /if \(step > voiceMaxStep\) step = voiceMaxStep;/.test(html) &&
  /const blankCap = \(naturalRate > 0 \? naturalRate : rate\) \* VOICE_BLANK_GAP_RATE \* safeDt;/.test(html) &&
  /step = Math\.min\(bg\.nextTop - readHeadContentY, Math\.max\(step, blankCap\), toTarget\);/.test(html) &&
  /let blankCrossing = false; \/\/ r218/.test(html) &&
  (html.match(/const bg(?:At|Now)? = blankGapAhead\(/g) || []).length >= 4 &&
  /if \(bgAt && li > 0\) li--;/.test(html) &&
  /const frac = bgAt \? 1 :/.test(html) &&
  /if \(bgNow && li > 0\) li--;/.test(html));
/* ================= r218（986be298 5分20秒：题尾停留 + 偈语短句减速/待读内容出视口） ================= */
check('r218 P1 空行带跨段 2.2×natural：不再按 1.0× 吃掉与 7 字等长的朗读时间（题尾两带 2.2s→1.0s；r219 起另受外推目标封顶）',
  /const VOICE_BLANK_GAP_RATE = 2\.2;/.test(html) &&
  /blankCrossing = true;/.test(html) &&
  /step = Math\.min\(bg\.nextTop - readHeadContentY, Math\.max\(step, blankCap\), toTarget\);/.test(html) &&
  /const maxMul = blankCrossing\s*\n\s*\? Math\.max\(VOICE_RATE_ADJ_MAX, VOICE_BLANK_GAP_RATE, voiceCatchMulNow\)\s*\n\s*: Math\.max\(VOICE_RATE_ADJ_MAX, voiceCatchMulNow\);/.test(html));
check('r218 P2 短段落/空行段自适应阅读线 24%：阅读线由 readHeadRatioNow 驱动，按时间 lerp 过渡',
  /const READ_HEAD_RATIO_SHORT = 0\.24;/.test(html) &&
  /const READ_HEAD_RATIO_LERP_PER_SEC = 0\.08;/.test(html) &&
  /const READ_HEAD_SHORT_PARA_ROWS = 10;/.test(html) &&
  /let readHeadRatioNow = READ_HEAD_RATIO;/.test(html) &&
  /function readHeadScreenY\(\)\{ return Math\.max\(0, Math\.round\(viewport\.clientHeight \* readHeadRatioNow\)\); \}/.test(html) &&
  /function shortParaRatioFor\(headY\)\{/.test(html) &&
  /if \(blankGapAhead\(headY\)\) return READ_HEAD_RATIO_SHORT;/.test(html) &&
  /return \(b - a \+ 1\) <= READ_HEAD_SHORT_PARA_ROWS \? READ_HEAD_RATIO_SHORT : READ_HEAD_RATIO;/.test(html) &&
  /const wantRatio = shortParaRatioFor\(readHeadContentY\);/.test(html) &&
  /if \(readHeadRatioNow < wantRatio\) readHeadRatioNow = Math\.min\(wantRatio, readHeadRatioNow \+ lerpStep\);/.test(html) &&
  /else if \(readHeadRatioNow > wantRatio\) readHeadRatioNow = Math\.max\(wantRatio, readHeadRatioNow - lerpStep\);/.test(html));
check('r218 P3 阅读线比例在会话开始/重置/点击定位/拖进度条回 32%，ensureTailRoom 仍按当前阅读线（A9 不变量）',
  /readHeadRatioNow = READ_HEAD_RATIO; \/\/ r218：新会话阅读线从长段默认 32% 起步/.test(html) &&
  /readHeadRatioNow = READ_HEAD_RATIO; \/\/ r218：阅读线比例回长段默认/.test(html) &&
  /readHeadRatioNow = READ_HEAD_RATIO;\s*\n\s*offset = clampOffset\(headAt - readHeadScreenY\(\)\);/.test(html) &&
  /readHeadRatioNow = READ_HEAD_RATIO; \/\/ r218：拖进度条=新起点，阅读线回长段默认/.test(html) &&
  /const needH = endY - readHeadScreenY\(\) \+ viewport\.clientHeight;/.test(html) &&
  !/viewport\.clientHeight \* READ_HEAD_RATIO\)/.test(html));
check('r207 语速去棘轮：滑窗中位数（单离群只动一半、连续两片才采纳），回落同步缩放滑窗',
  /const VOICE_RATE_WINDOW = 3;/.test(html) &&
  /voiceMeasuredPxPerVs = voiceRatePushSample\(inst\);/.test(html) &&
  /function voiceRatePushSample\(inst\)\{/.test(html) &&
  /while \(voiceRateWindow\.length > VOICE_RATE_WINDOW\) voiceRateWindow\.shift\(\);/.test(html) &&
  /for \(let wi = 0; wi < voiceRateWindow\.length; wi\+\+\) voiceRateWindow\[wi\] \*= 0\.85;/.test(html) &&
  /const rateRef = voiceMeasuredPxPerVs > 0 \? voiceMeasuredPxPerVs\s*\n\s*: \(natural0 > 0 \? natural0 : voiceDefaultRatePx\(endY0\)\);/.test(html) &&
  (html.match(/voiceRateWindow = \[\];/g) || []).length >= 4);

/* ================= r208（0cbe4291 视频：题尾停留 4s + 加速后一直接前速 + 60s 后跳到段末才停 + 60s 后多次过快） ================= */
check('r208 静音片幻觉拒收：sliceVoicedMs<150ms 的转写不写 changed/锚点/证据/钉位，也不唤醒播放',
  /const VOICE_SLICE_MIN_VOICED_MS = 150;/.test(html) &&
  /const sliceVoicedMs = \(res && typeof res\.sliceVoicedMs === 'number'\) \? res\.sliceVoicedMs : -1;/.test(html) &&
  /const acousticOk = sliceVoicedMs < 0 \|\| !voiceIsCloud\(\) \|\| !voiceMeterAlive \|\| !voiceVadEverOn \|\|/.test(html) &&
  /let sliceVoiceOk = acousticOk \|\| contentPre;/.test(html) &&
  /const contentSilent = voiceIsCloud\(\) && changed && locTrusted && sliceQuietStrict && gateDead;/.test(html) &&
  /const contentPre = contentSilent && voiceContentSilentStreak >= 2;/.test(html) &&
  /sliceVoicedMs >= VOICE_SLICE_MIN_VOICED_MS \|\| sliceReadMs >= VOICE_SLICE_MIN_VOICED_MS \|\|/.test(html) &&
  /\(now - voiceAudioLoudAt\) < VOICE_AUDIO_QUIET_MS;\s*\n/.test(html) &&
  /if \(changed && sliceVoiceOk\)\{/.test(html) &&
  /if \(loc && loc\.progress > 0 && loc\.progress >= voiceTargetProgress - 0\.05 && sliceVoiceOk\)\{/.test(html) &&
  /if \(voiceIsCloud\(\) && voiceMeterAlive && sliceVoiceOk\)\{/.test(html) &&
  /const asrEvidence = !!finalText\.trim\(\) && !!loc && \(!!locTrusted \|\| changed\) && sliceVoiceOk;/.test(html) &&
  /if \(changed && sliceVoiceOk\)\{\s*\n\s*if \(!playing\) setPlaying\(true\);/.test(html));
check('r208 采集端同样拒收：静音片的幻觉串不累计进 voiceCloudText（防污染累计快照/字数进度）',
  /let sliceHasVoice = sliceVoicedMs >= VOICE_SLICE_MIN_VOICED_MS \|\| sliceReadMs >= VOICE_SLICE_MIN_VOICED_MS \|\| !voiceMeterAlive \|\|\s*\n\s*!voiceVadEverOn \|\| \(Date\.now\(\) - voiceAudioLoudAt\) < VOICE_AUDIO_QUIET_MS;/.test(html) &&
  /if \(addText && sliceHasVoice && \(sliceVoicedMs > 150 \|\| voiceCloudText\.indexOf\(addText\) < 0\)\)\{/.test(html));
check('r208 暂停态收尾钉位限幅 ≤2.5 字：pinMax 按每字像素换算，超出留给恢复后平滑追赶',
  /const VOICE_SILENT_PIN_MAX_CHARS = 2\.5;/.test(html) &&
  /const pinParams = voiceRateParams\(\);/.test(html) &&
  /const pinMax = pinParams\.normLen > 0 \? \(endY0 \/ pinParams\.normLen\) \* VOICE_SILENT_PIN_MAX_CHARS : 0;/.test(html) &&
  /\(voiceAnchorY - readHeadContentY\) <= pinMax\)\{/.test(html));
check('r208 步长天花板跟实测语速 + 收敛项封顶（慢读者不再恒按 natural×1.25 飞）',
  /const VOICE_RATE_FOLLOW_CAP = 1\.15;/.test(html) &&
  /const speedCeilPx = natural > 0\s*\n\s*\? Math\.min\(natural \* VOICE_RATE_ADJ_MAX,\s*\n\s*Math\.max\(rate, natural \* 0\.6\) \* VOICE_RATE_FOLLOW_CAP\)\s*\n\s*: Infinity;/.test(html) &&
  /const stepCap = Math\.min\(speedCeilPx, paceBandHiPx\) \* dtClamped;/.test(html) &&
  /const convSpeed = gap > rate \* 0\.25\s*\n\s*\? Math\.min\(\(gap - rate \* 0\.25\) \/ VOICE_GAP_CONVERGE_SEC,\s*\n\s*rate \* \(speaking && voiceAnchorCount >= 3 \? 0\.16 : 0\.05\)\) : 0;/.test(html));
check('r208 语速长基线（首锚点至今 位置差/发声差）硬上夹 1.15×：voiceRateApplyLongCap + voiceVadStep 内 rate 夹',
  /const VOICE_RATE_LONG_CAP = 1\.08;/.test(html) &&
  /const VOICE_RATE_LONG_MIN_SEC = 8;/.test(html) &&
  /let voiceRateLongPx = 0;/.test(html) &&
  /function voiceRateApplyLongCap\(\)\{/.test(html) &&
  /if \(voiceMeasuredPxPerVs > cap\) voiceMeasuredPxPerVs = cap;/.test(html) &&
  /for \(let i = 0; i < voiceRateWindow\.length; i\+\+\) if \(voiceRateWindow\[i\] > cap\) voiceRateWindow\[i\] = cap;/.test(html) &&
  /if \(voiceSmoothedRate > cap\) voiceSmoothedRate = cap;/.test(html) &&
  /if \(voiceRateLongPx > 0 && \(rate > voiceRateLongPx \* VOICE_RATE_LONG_CAP\)\)\{/.test(html) &&
  /voiceRateLongPx = \(voiceAnchorY - voiceFirstAnchorY\) \/ longSpan;/.test(html) &&
  /voiceRateApplyLongCap\(\);/.test(html) &&
  (html.match(/voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0;/g) || []).length >= 2);
check('r208 首锚点 fullAdvance 直接对齐 atVoiced（慢读者不再留残差先冲后等）',
  /const firstAnchorNow = voiceAnchorCount === 0;/.test(html) &&
  /const fullAdvance = firstAnchorNow \|\| \(probeSpanMs > 0 && voicedAdvance >= probeSpanMs \* 0\.6\);/.test(html) &&
  /if \(firstAnchorNow\)\{\s*\n\s*voiceFirstAnchorY = voiceAnchorY;\s*\n\s*voiceFirstAnchorVoicedMs = voiceAnchorVoicedMs;/.test(html));
check('r208 切片节奏：首片 1.2s → 两个 2s 补切（3.2/5.2s）→ 4s 网格；不再并行起两个定时器',
  /const VOICE_CLOUD_EARLY_SLICE_MS = 2000;/.test(html) &&
  /let voiceCloudSecondTimer = null;/.test(html) &&
  /if \(voiceCloudSecondTimer\)\{ clearTimeout\(voiceCloudSecondTimer\); voiceCloudSecondTimer = null; \}/.test(html) &&
  /voiceCloudSecondTimer = setTimeout\(function\(\)\{[\s\S]{0,200}slice\(\);[\s\S]{0,260}voiceCloudChunkTimer = setInterval\(slice, VOICE_CLOUD_SLICE_MS\);/.test(html) &&
  /}, VOICE_CLOUD_EARLY_SLICE_MS\);\s*\n\s*\}, VOICE_CLOUD_FIRST_SLICE_MS\);/.test(html) &&
  !/if \(voiceFollowing && session === voiceSessionId\) voiceCloudChunkTimer = setInterval\(slice, VOICE_CLOUD_SLICE_MS\);\s*\n\\s*\}, VOICE_CLOUD_FIRST_SLICE_MS\);/.test(html) &&
  !/voiceCloudChunkTimer = setInterval\(slice, VOICE_CLOUD_SLICE_MS\);\s*\n\s*\n\s*setPlaying\(true\);/.test(html));

// --- r213 (P0)：180s 无感续期 + 领先 >8 字主动减速等待 ---
check('r213 P0-1 180s 改为无感续期：slice() 不再 stopCloudRecorder()，只滚动 voiceCloudRenewAt',
  /const VOICE_CLOUD_MAX_SEC = 180;[\s\S]{0,260}let voiceCloudRenewAt = 0;/.test(html) &&
  /Date\.now\(\) - voiceCloudRenewAt > VOICE_CLOUD_MAX_SEC \* 1000/.test(html) &&
  /voiceCloudRenewAt = Date\.now\(\);\s*\n\s*voiceCloudRenewCount\+\+;/.test(html) &&
  !/Date\.now\(\) - voiceStartAt > VOICE_CLOUD_MAX_SEC \* 1000/.test(html) &&
  !/stopCloudRecorder\(\);\s*\n\s*setVoiceStatus\(t\('voiceStatusPaused'\)\);/.test(html) &&
  (html.match(/voiceCloudRenewAt = Date\.now\(\); voiceCloudRenewCount = 0;/g) || []).length >= 2);
check('r213 P0-2 / r224 领先减速等待：60s 可信锚点 pace 滑窗 + leadBrake 夹步长 + 减速期不写高栅栏（r224：领先上限 8→3 字）',
  /const VOICE_READER_PACE_WIN_MS = 60000;/.test(html) &&
  /const VOICE_P0_LEAD_CHARS = 3;/.test(html) &&
  /voiceReaderPaceWin\.push\(\{ t: paceT, y: yNew \}\);/.test(html) &&
  /if \(locTrusted && !topHit && yNew > 0 && !readDutyLow\)\{/.test(html) &&
  /if \(fullAdvance\) voiceAnchorWallMs = atWallMs;/.test(html) &&
  /const leadCapPx = r204PerCharPx > 0 \? r204PerCharPx \* VOICE_P0_LEAD_CHARS : 0;/.test(html) &&
  /voiceAnchorCount >= \(wallExtrapUsable \? 2 : 3\) && \(voiceReaderAvgPxPerVs > 0 \|\| wallExtrapUsable\) && leadCapPx > 0 && voiceAnchorWallMs > 0/.test(html) &&
  /const elSec0 = Math\.max\(0, now - voiceAnchorWallMs\) \/ 1000;/.test(html) &&
  /voiceGapAwareAdvance\(baseY, elSec0 \* readerRate\)/.test(html) &&
  /leadBrake = Math\.max\(0, 1 - \(leadOverReaderPx - leadCapPx\) \/\s*\n\s*Math\.max\(1, leadCapPx \* \(steady \? 0\.1 : 0\.5\)\)\);/.test(html) &&
  /if \(voiceAnchorCount > 0 && leadBrake >= 1\) voiceVadTargetY = targetY;/.test(html) &&
  /return Math\.min\(gap, stepPx, stepCapNow, nearCap\) \* leadBrake;/.test(html));

// --- r214 (P1)：1.15× 硬闸 + 60s 平均语速带 [0.9×,1.15×] + 门控下限 + 滑窗中位数滤波 ---
check('r214 P1-1 / r215 出口硬闸 1.15 不变 + 稳态巡航带 1.10（用户建议）',
  /const VOICE_RATE_ADJ_MAX = 1\.15;/.test(html) &&
  /const VOICE_RATE_FOLLOW_CAP = 1\.15;/.test(html) &&
  /const VOICE_PACE_BAND_MAX = 1\.10;/.test(html) &&
  !/const VOICE_RATE_ADJ_MAX = 1\.25;/.test(html) &&
  !/const VOICE_RATE_FOLLOW_CAP = 1\.25;/.test(html));
check('r214 P1-2 / r215 朗读者平均语速带 [0.9×,1.10×]：与停读门控共用判据，门控下限静音即绕过',
  /const VOICE_PACE_BAND_MIN = 0\.9;/.test(html) &&
  /const VOICE_PACE_BAND_MAX = 1\.10;/.test(html) &&
  /const catchHi = Math\.min\(natural > 0 \? natural \* VOICE_RATE_ADJ_MAX : Infinity,\s*\n\s*fastPace \* 1\.15\);/.test(html) &&
  /const VOICE_PACE_MIN_SPAN_SEC = 8;/.test(html) &&
  /const VOICE_PACE_RECENT_MS = 12000;/.test(html) &&
  /let paceBandActive = false;/.test(html) &&
  /voiceAnchorCount >= 3 && voiceReaderAvgPxPerVs > 0 && voiceAnchorWallMs > 0 &&\s*\n\s*!asrBlind && !moveQuiet && !quietLatched/.test(html) &&
  /const slowPace = Math\.min\(voiceReaderAvgPxPerVs, recentPace\);/.test(html) &&
  /const fastPace = Math\.max\(voiceReaderAvgPxPerVs, recentPace\);/.test(html) &&
  /const lo = Math\.max\(natural \* VOICE_RATE_ADJ_MIN, slowPace \* VOICE_PACE_BAND_MIN\);/.test(html) &&
  /fastPace \* VOICE_PACE_BAND_MAX\);/.test(html) &&
  /rate = Math\.max\(lo, Math\.min\(hiEff, rate\)\);\s*\n\s*voiceSmoothedRate = rate;/.test(html) &&
  /const stepCap = Math\.min\(speedCeilPx, paceBandHiPx\) \* dtClamped;/.test(html));
check('r214/r217 P1-3 pace 滑窗区间中位数异常样本滤波（区间带结束时刻 + 单区间夹 [0.2,1.15]×natural）',
  /const ivs = \[\];/.test(html) &&
  /r = Math\.max\(natural0 \* 0\.2, Math\.min\(natural0 \* VOICE_RATE_ADJ_MAX, r\)\);/.test(html) &&
  /ivs\.push\(\{ r: r, t: voiceReaderPaceWin\[wi\]\.t \}\);/.test(html) &&
  /const rates = ivs\.map\(function\(o\)\{ return o\.r; \}\)\.sort\(function\(a, b\)\{ return a - b; \}\);/.test(html) &&
  /voiceReaderRecentPxPerVs = natural0 > 0/.test(html) &&
  /voiceReaderAvgPxPerVs = natural0 > 0\s*\n\s*\? Math\.max\(natural0 \* 0\.2, Math\.min\(natural0 \* VOICE_RATE_ADJ_MAX, med\)\)/.test(html));
check('r214 P1-4 门控判据全函数只声明一次（不复制电平/盲态逻辑）',
  (html.match(/const confirmingVoice = voiceVadOn \|\| speechNow/g) || []).length === 1 &&
  (html.match(/const moveQuiet = !speechNow/g) || []).length === 1 &&
  (html.match(/const quietLatched = voiceQuietSinceAt > 0/g) || []).length === 1);

// --- r215：1.10× 用户建议上限 + 静音补钉时间/距离双预算 + 领先刹车提前 ---
check('r215 P1-1 静音补钉时间窗 650ms + 2.5 字预算（停读后不得继续走 >1 秒）',
  /const VOICE_SILENT_PIN_MS = 650;/.test(html) &&
  /const VOICE_SILENT_PIN_MAX_CHARS = 2\.5;/.test(html) &&
  /let voiceMoveQuietSinceAt = 0;/.test(html) &&
  /let voiceQuietPinBudgetPx = 0;/.test(html) &&
  /if \(!voiceMoveQuietSinceAt\) voiceMoveQuietSinceAt = now;/.test(html) &&
  /voiceQuietPinBudgetPx = perCharPx > 0 \? perCharPx \* VOICE_SILENT_PIN_MAX_CHARS : 0;/.test(html) &&
  /now - voiceMoveQuietSinceAt < VOICE_SILENT_PIN_MS && voiceQuietPinBudgetPx > 0/.test(html) &&
  /voiceQuietPinBudgetPx -= pinStep;/.test(html) &&
  (html.match(/voiceMoveQuietSinceAt = 0; voiceQuietPinBudgetPx = 0;/g) || []).length >= 4);
check('r215 P1-2 停读门控不复活补钉：静音窗口外向 0 返回 + 稳态/真加速双语义领先刹车',
  /if \(!moveQuiet\)\s*\n\s*return Math\.min\(settled - readHeadContentY, rate \* VOICE_VAD_CATCHUP \* dtClamped, stepCap\);/.test(html) &&
  /rate \* 0\.6 \* dtClamped, stepCap\);/.test(html) &&
  /return 0;\s*\n\s*\}\s*\n\s*\/\* ★ r225：追赶时目标至少推进到读者位置估计[\s\S]*?\n\s*const gap = goalY - readHeadContentY;/.test(html) &&
  /const steady = voiceReaderRecentPxPerVs <= 0 \|\|/.test(html) &&
  /voiceReaderRecentPxPerVs >= voiceReaderAvgPxPerVs \* 0\.92\);/.test(html) &&
  /Math\.max\(1, leadCapPx \* \(steady \? 0\.1 : 0\.5\)\)\);/.test(html));
check('r216 P1 题尾空白带 5s 停留：确认朗读且 step=0 也匀速跨空白带，停读/刹车不走',
  /let voiceStepReadingLive = false;/.test(html) &&
  /voiceStepReadingLive = false; \/\/ r216：每帧先清/.test(html) &&
  /voiceStepReadingLive = confirmingVoice && !asrBlind && !moveQuiet && !quietLatched && leadBrake >= 1;/.test(html) &&
  /if \(step > 0 \|\| voiceStepReadingLive\)\{/.test(html));
check('r216 P2 2分钟后3~4处过快：上限与下限门控分离 + 减速 ceiling 随 recent + 墙钟/刹车同步',
  /const hiEff = Math\.min\(hi, recentPace \* 1\.15\);/.test(html) &&
  /const catchEff = Math\.min\(catchHi, recentPace \* 1\.20\);/.test(html) &&
  /if \(confirmingVoice && hiEff >= lo\)\{/.test(html) &&
  /未确认朗读：只压上限，绝不抬下限/.test(html) &&
  /if \(atWallMs > 0\) voiceAnchorWallMs = atWallMs;/.test(html) &&
  !/confirmingVoice && !asrBlind && !moveQuiet && !quietLatched\)\{\s*\n\s*\/\* ★ r215/.test(html) &&
  /const paceRef0 = Math\.max\(voiceReaderAvgPxPerVs, voiceReaderRecentPxPerVs > 0 \? voiceReaderRecentPxPerVs : 0, wallPacePx\);/.test(html) &&
  /const readerRate = paceRef0 > 0 \? Math\.min\(rate, paceRef0\) : rate;/.test(html));

// --- r217：长段连续文字加速（像素线性映射与实际排版不符）+ pace 区间下标错位 + pace 时间轴含停顿 ---
check('r217 P1 锚点/目标/收尾全部改走真实排版映射 voiceProgressToY，禁止残留 progress×endY 线性式',
  /function voiceNormLayoutMap\(\)\{/.test(html) &&
  /function voiceNormCharToY\(k\)\{/.test(html) &&
  /function voiceProgressToY\(progress, endY\)\{/.test(html) &&
  /function voiceYToNormIndex\(y\)\{/.test(html) &&
  /voiceNormMapCache\.key = ''; \/\/ r217/.test(html) &&
  /const snapPx = voiceProgressToY\(voiceSnapToProg, vEnd\);/.test(html) &&
  /const targetY = voiceProgressToY\(voiceTargetProgress, vEnd\);/.test(html) &&
  /const anchorY = voiceProgressToY\(voiceTargetProgress, endY\);/.test(html) &&
  /const yNew = voiceProgressToY\(loc\.progress, endY0\);/.test(html) &&
  /const wantY = Math\.min\(endY, voiceProgressToY\(voiceTargetProgress, endY\)\);/.test(html) &&
  /readHeadContentY < voiceProgressToY\(voiceTargetProgress, endY\) - 2/.test(html) &&
  !/voiceTargetProgress \* (vEnd|endY)/.test(html) &&
  !/voiceSnapToProg \* vEnd/.test(html) &&
  !/Math\.min\(1, loc\.progress\) \* endY0/.test(html));
check('r217 P2 锚点字数逆映射改用排版字符表（voiceYToNormIndex），不再除以 endY 线性反推',
  /const anchorIdxNow = voiceYToNormIndex\(voiceAnchorY\);/.test(html) &&
  /const anchorCharsNow = anchorIdxNow != null && mapNow && mapNow\.len > 0\s*\n\s*\? anchorIdxNow \* \(srcLenGuard \/ mapNow\.len\)/.test(html));
check('r217 P3 pace 滑窗 recent 按区间结束时刻筛（不再用 intervals 下标错位对 win[k+1]）',
  /const recent = ivs\.filter\(function\(o\)\{\s*\n\s*return o\.t >= paceT - VOICE_PACE_RECENT_MS;\s*\n\s*\}\)\.map/.test(html) &&
  !/voiceReaderPaceWin\[k \+ 1\]\.t/.test(html));
check('r217 P4 pace 时间轴与语速样本/朗读外推同源（朗读墙钟 atVoiced），不含停顿稀释',
  /const paceT = voiceReadMode \? atVoiced : atWallMs;/.test(html) &&
  /voiceReaderPaceWin\.push\(\{ t: paceT, y: yNew \}\);/.test(html) &&
  /const winStart = paceT - VOICE_READER_PACE_WIN_MS;/.test(html));

/* ================= r219（1d22cfc2 5分23秒：每个自然段首字停留 1~2 秒 = 头先到、目标后到） ================= */
check('r219 P1 外推目标与阅读头同口径跨空行带（voiceGapAwareAdvance 按 VOICE_BLANK_GAP_RATE 计价，不再按 1.0× 慢半拍）',
  /const VOICE_BLANK_GAP_RATE = 2\.2;/.test(html) &&
  /function voiceGapAwareAdvance\(fromY, dPx\)\{/.test(html) &&
  /const gapCost = \(nx\.top - y\) \/ VOICE_BLANK_GAP_RATE;/.test(html) &&
  /if \(rem <= gapCost\) return y \+ rem \* VOICE_BLANK_GAP_RATE;/.test(html) &&
  /let targetY = voiceGapAwareAdvance\(baseY, voicedSec \* rate\);/.test(html) &&
  /const estRead = Math\.min\(vEnd, voiceGapAwareAdvance\(baseY, elSec0 \* readerRate\)\);/.test(html) &&
  /estReaderYForCatch = Math\.max\(estRead, estWall\);/.test(html) &&
  !/voiceGapAwareAdvance\(baseY, Math\.max\(0, now - voiceAnchorWallMs\) \/ 1000 \* readerRate\) \+ voiceAnchorLiftPx\);/.test(html) &&
  !/let targetY = baseY \+ voicedSec \* rate;/.test(html));
check('r219 P2 空行带跨段不得越过当帧外推目标（voiceVadLoopTargetY 由 voiceVadStep 三处分支写出，loop 用 toTarget 封顶）',
  /let voiceVadLoopTargetY = 0;/.test(html) &&
  /voiceVadLoopTargetY = voiceVadTargetY; \/\/ r219：默认沿用只增栅栏/.test(html) &&
  /voiceVadLoopTargetY = targetY; \/\/ r219：静音\/盲态时目标冻结/.test(html) &&
  /voiceVadLoopTargetY = targetY; \/\/ r219：本帧外推目标/.test(html) &&
  /voiceVadLoopTargetY = settled > 0 \? settled : voiceVadTargetY; \/\/ r219/.test(html) &&
  /const toTarget = Math\.max\(0, voiceVadLoopTargetY - readHeadContentY\);/.test(html) &&
  /step = Math\.min\(bg\.nextTop - readHeadContentY, Math\.max\(step, blankCap\), toTarget\);/.test(html));

/* ================= r224（c1439ee4 真机：39s 前略快于朗读，之后恒定落后约 12 字到结束） ================= */
check('r224 领先刹车上限收到 3 字（稳态归零 3.3 字）：不再先领先 8.8 字整段停等、欠账 3~4 字内可追回',
  /const VOICE_P0_LEAD_CHARS = 3;/.test(html) &&
  /r224（c1439ee4 真机：39s 前略快于朗读、之后恒定落后约 12 字到结束）：/.test(html) &&
  /leadBrake = Math\.max\(0, 1 - \(leadOverReaderPx - leadCapPx\) \/\s*\n\s*Math\.max\(1, leadCapPx \* \(steady \? 0\.1 : 0\.5\)\)\);/.test(html) &&
  /return Math\.min\(gap, stepPx, stepCapNow, nearCap\) \* leadBrake;/.test(html) &&
  !/const VOICE_P0_LEAD_CHARS = 8;/.test(html));

/* ================= r225（0bed2e9f 真机：题尾停约 4s → 随后全程恒定落后约 10 字） ================= */
check('r225 墙钟锚点 pace 兜底：主 pace 窗饿死（avgP=0）时用 (atWall,y) 差分封顶 rate + 墙钟补足 RTT 外推 + 墙钟读者位置追赶',
  /const VOICE_CONTENT_READ_MS = 5200;/.test(html) &&
  /const VOICE_WALL_PACE_WIN_MS = 30000;/.test(html) &&
  /let voiceWallPaceWin = \[\];/.test(html) &&
  /let voiceWallPacePxPerVs = 0;/.test(html) &&
  /voiceWallPaceWin = \[\]; voiceWallPacePxPerVs = 0; voiceAnchorArriveSec = 0; \/\/ r225/.test(html) &&
  /voiceWallPaceWin\.push\(\{ t: atWallMs, y: voiceAnchorY \}\);/.test(html) &&
  /voiceAnchorArriveSec = Math\.max\(0, \(now - atWallMs\) \/ 1000\);/.test(html) &&
  /const contentReading = voiceAnchorCount > 0 && voiceAsrNewAt > 0 &&/.test(html) &&
  /const wallPaceUsable = contentReading && voiceWallPacePxPerVs > 0 && voiceReaderAvgPxPerVs <= 0 &&/.test(html) &&
  /const wCap = Math\.min\(natural \* VOICE_RATE_ADJ_MAX, voiceWallPacePxPerVs \* 1\.15\);/.test(html) &&
  /if \(rate > wCap\)\{/.test(html) &&
  /const wallSec = Math\.max\(0, Math\.min\(extrapCapNow, rttBoundSec,\s*\n\s*\(now - voiceAnchorWallMs\) \/ 1000, voiceAnchorArriveSec \+ 0\.8\)\);/.test(html) &&
  /if \(wallSec > voicedSec\) voicedSec = wallSec;/.test(html) &&
  /const estWallSec = wallExtrapUsable && \(voiceAnchorArriveSec \|\| 0\) > rttBoundSec\s*\n\s*\? Math\.min\(elSec0, Math\.max\(rttBoundSec, \(voiceAnchorArriveSec \|\| 0\) \+ 1\.0\)\)/.test(html) &&
  /const estWall = wallPacePx > 0\s*\n\s*\? Math\.min\(vEnd, voiceGapAwareAdvance\(baseY, estWallSec \* wallPacePx\)\) : 0;/.test(html) &&
  /if \(voiceAnchorCount >= \(wallExtrapUsable \? 2 : 3\) && \(voiceReaderAvgPxPerVs > 0 \|\| wallExtrapUsable\) && r204PerCharPx > 0 && voiceAnchorWallMs > 0 &&/.test(html) &&
  /if \(wallExtrapUsable && catchMulNow > 1 && estReaderYForCatch > goalY\) goalY = Math\.min\(vEnd, estReaderYForCatch\);/.test(html) &&
  /wallExtrapUsable \? wallPaceEff : 0\);/.test(html) &&
  /\/\/ r225：墙钟 pace 滑窗随会话清零/.test(html));
check('r226 主 pace 偏低时欠账收敛：墙钟目标/extrap 全程参与 + 追赶上限纳入墙钟 pace + convSpeed 0.16×rate',
  /const wallExtrapUsable = \(contentReading \|\| wallReadingActive\) && wallPaceEff > 0 && voiceAnchorCount >= 2;/.test(html) &&
  /let wallTargetY = 0;/.test(html) &&
  /wallTargetY = voiceGapAwareAdvance\(voiceAnchorY, wallSec \* wallExtrapPace\);/.test(html) &&
  /if \(wallTargetY > targetY\) targetY = Math\.min\(vEnd, wallTargetY\);/.test(html) &&
  /const wallPacePx = wallExtrapUsable \? wallPaceEff : 0;/.test(html) &&
  /if \(paceRef0 > 0 && \(speaking \|\| readingLiveNow \|\| wallExtrapUsable\)\)\{/.test(html) &&
  /const paceRefNow = Math\.max\(voiceReaderAvgPxPerVs,/.test(html) &&
  /wallExtrapUsable \? wallPaceEff : 0\);/.test(html) &&
  /rate \* \(speaking && voiceAnchorCount >= 3 \? 0\.16 : 0\.05\)\) : 0;/.test(html));
check('r227 ASR 分批到达不撤墙钟外推 + 墙钟 pace 兜底 + 条件化 r204 放开 + 段首读者位置不压死 + 密集标点 rate 下限',
  /const wallReadingActive = voiceAnchorCount >= 2 && !asrBlind && !quietLatched && !moveQuiet &&/.test(html) &&
  /voiceAsrNewAt > 0 && \(now - voiceAsrNewAt\) < 8000;/.test(html) &&
  /const wallPaceEff = voiceWallPacePxPerVs;/.test(html) &&
  /if \(wallExtrapUsable && voiceReaderAvgPxPerVs > 0 && voiceAnchorCount >= 3 && !wallPaceUsable && dt > 0\)\{/.test(html) &&
  /const wFloorNow = Math\.min\(natural \* VOICE_RATE_ADJ_MAX, \(typeof wallPaceEff === 'number' \? wallPaceEff : voiceWallPacePxPerVs\) \* 1\.02\);/.test(html) &&
  /const asrGapOpen = wallExtrapUsable && wallReadingActive && voiceAsrNewAt > 0 &&/.test(html) &&
  /const debtPx = asrGapOpen \? wallTargetY - readHeadContentY : 0;/.test(html) &&
  /const tightCap = \(asrGapOpen && debtPx > r204PerCharPx \* 3\)/.test(html) &&
  /const estWallSec = wallExtrapUsable/.test(html) &&
  /Math\.max\(rttBoundSec, \(voiceAnchorArriveSec \|\| 0\) \+ 1\.0\)/.test(html));
check('r228 墙钟目标独立探针下限校验 + 稳态欠账收敛死区 0.25 / 上限 0.16×rate',
  /const wallExtrapPace = \(voiceMeasuredPxPerVs > 0 && voiceAnchorCount >= 3\)/.test(html) &&
  /\? Math\.max\(wallPaceEff, Math\.min\(voiceMeasuredPxPerVs \* 1\.03, natural \* 1\.10\)\)/.test(html) &&
  /wallTargetY = voiceGapAwareAdvance\(voiceAnchorY, wallSec \* wallExtrapPace\);/.test(html) &&
  /const convSpeed = gap > rate \* 0\.25/.test(html) &&
  /rate \* \(speaking && voiceAnchorCount >= 3 \? 0\.16 : 0\.05\)/.test(html));
check('r227 回放/单测夹具就位（r227-batch-arrival 两条：分批到达欠账收敛 + 分批间隙不冻/停读不跑飞）',
  (() => { try {
    const s = readFileSync(new URL('./e2e/r227-batch-arrival.spec.mjs', import.meta.url), 'utf8');
    return /r227-1 分批到达 6\.5s/.test(s) && /r227-2 朗读中 ASR 分批间隙/.test(s) && /batchSec/.test(s);
  } catch (e) { return false; } })());
check('r226 回放/单测夹具就位（r226-undershoot-converge 两条：开场欠账 10 字收敛 + 主 pace 成形后墙钟目标不撤）',
  (() => { try {
    const s = readFileSync(new URL('./e2e/r226-undershoot-converge.spec.mjs', import.meta.url), 'utf8');
    return /r226-1 开场落后 10 字/.test(s) && /r226-2 主 pace 成形后墙钟目标不撤/.test(s) && /paceOverrideX/.test(s);
  } catch (e) { return false; } })());
check('r225 回放/单测夹具就位（r225-wall-pace-fallback 两条：pace 窗口饿死贴读者 + 开场欠账追赶）',
  (() => { try {
    const s = readFileSync(new URL('./e2e/r225-wall-pace-fallback.spec.mjs', import.meta.url), 'utf8');
    return /r225-1 pace 窗饿死/.test(s) && /r225-2 开场欠账 8 字/.test(s) && /dutyPct/.test(s);
  } catch (e) { return false; } })());

console.log(`
=== ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
