import io

# ---- 手册 §8.69 ----
p = 'docs/Playwright测试矩阵与执行手册.md'
s = io.open(p, encoding='utf-8').read()

manual = r'''### 8.69 第九十三轮：播放双滚动条 / 暂停黄块飞屏 / 点击定位被旧 caret 覆盖 —— 滚动容器内绝对定位元素的坐标系（2026-12-08）

**现象**（iPhone 真机，遥控播放，151 字稿）：
1. 播放时右侧出现**两条**滚动条：一条蓝色进度条（`#playProgress`）+ 一条灰色原生滚动条。
2. 暂停后黄色高亮块与文字行**错位**，停在错误位置。
3. 暂停后在提词区点击任意位置，内容**自动复位到开头字符**，再点 ▶ 从开头播。

**根因（逐条实测取证）**：
1. **双滚动条 = iOS 触控滚动层独立存在**。Chromium 实测播放态 `overflowY:hidden`、`scrollbar 宽 0`，只有进度条一条——不复现。WKWebView 的 `-webkit-overflow-scrolling:touch` 会单独生成一层触控滚动视图，`overflow:hidden` 关得掉桌面滚动条、关不掉这层原生 indicator，于是与 `#playProgress` 并存。**教训：iOS 专属滚动条问题在 Chromium 上是假阴性**，必须用源码规则断言兜底。
2. **暂停黄块飞屏 = 滚动容器内绝对定位元素被 scrollTop 二次搬运**。诊断脚本实测：播放态黄块距阅读线 `-44px`（正常），暂停态变 **`-21564px`**（差一个 offset≈21520）。`setPlaying(false)` 把文稿位移从 `transform:-offset` 换成 `scrollTop=offset`，而 `#readMark` 是 `#viewport`(position:relative,可滚) 的绝对定位子元素，会随 `scrollTop` 一起滚走；旧代码暂停时"无需重画"的假设（"视觉位置不变"）在坐标系切换后不成立。
3. **点击后复位开头 = 两套起点意图未互斥**。真机时序：手指点 contenteditable → 先触发 `selectionchange`（WKWebView 上光标常塌缩到文本开头，写入 `caretSeekOffset≈0`）→ `seekAtClientY` 按坐标算出正确起点 → 用户点 ▶ → `togglePlay` 的 `hadCaret` 分支用那个旧 `caret=0` 覆盖显式起点。诊断实测：显式定位 head=34707，但同一时刻 caret 被写成 0。

**修法**：
1. 播放态加 `#app.playing #viewport{-webkit-overflow-scrolling:auto}` + `#app.playing #viewport::-webkit-scrollbar{-/track/-thumb}{display:none;width:0;height:0}`，显式拆掉触控滚动层与原生 indicator，只留蓝色进度条。
2. `updateReadMark` 拆两个坐标：`screenTop = st.top + markTop - vp.top`（屏幕坐标，用于"滚出视口"判定）；`style.top = screenTop + viewport.scrollTop`（内容坐标，供绝对定位在滚动容器里使用）。`setPlaying(false,keepMark)` 暂停时新增 `updateReadMark(true,true)` 重画一次，黄块定格在正确词上。
3. `seekAtClientY` 显式定位后 `caretSeekOffset=null` 且 `caretSeekIgnoreUntil=Date.now()+600`，让"点击坐标定位"与"caret 意图"互斥；click 之后迟到的 `selectionchange` 被忽略窗挡住。键盘方向键移动光标（不点坐标）路径不受影响。

**通用判据**：
- **滚动容器内的绝对定位元素，其 `top` 是内容坐标**：`getBoundingClientRect()` 给的是已扣 scrollTop 的屏幕坐标，直接赋给 `style.top` 会在 scrollTop≠0 时被二次搬运。判定/赋值必须用同源坐标，或显式 `+scrollTop` 换算。
- **位移机制切换（transform ↔ scrollTop）时必须重画所有依赖坐标的浮层**，"视觉位置不变所以不用重画"只有在整套元素共用同一坐标系时才成立。
- **一个交互产生两套意图源（坐标点击 vs 光标 caret）时，必须定义优先级并互斥**，否则后消费的旧意图会覆盖新意图；"用户刚做的显式操作"优先级最高，并开时间窗挡住迟到的异步事件。
- **平台专属 UI 缺陷在别的引擎上可能是假阴性**：Chromium 测不到 WKWebView 的触控滚动层，需用 CSS 源码断言（规则存在性）补 E2E 的盲区。

**Play / iOS 线复用点**：① 原生壳的浮层（进度指示/跟读高亮）凡是落在 `UIScrollView` 里，都要按内容坐标定位、滚动时重算；② iOS 的双击/点击定位同样会触发 `selectionChange`，原生实现里"点击定位"与"光标位置"也要显式去重，避免从旧位置续播；③ 播放态隐藏原生滚动指示时，Android 与 iOS 机制不同（一个 overflow、一个触控层），两端都要各自验证。
'''

anchor = '**Play / iOS 线复用点**：① 原生壳里所有延迟弹窗/结算卡都要能被"停止/退出"取消；② 跨设备控制界面显示速度/进度时，从被控端回传实际值，控制端只发相对指令；③ 遥控轮询间隔按"用户可感知延迟 < 500ms"设定，心跳频率独立调节，别把两者绑死。\n\n---\n'
assert anchor in s, 'manual anchor not found'
s = s.replace(anchor, anchor + '\n' + manual, 1)
io.open(p, 'w', encoding='utf-8').write(s)
print('manual appended')

# ---- CHANGELOG ----
p = 'CHANGELOG.md'
s = io.open(p, encoding='utf-8').read()
entry = '''## 2026-12-08 · fix — 第九十三轮：播放双滚动条 / 暂停黄块飞屏 / 点击定位复位开头

- **改了什么**：播放态显式隐藏 iOS 触控滚动层与原生滚动条伪元素（只留蓝色进度条）；`readMark` 坐标拆屏幕/内容两套并在暂停时重画黄块；`seekAtClientY` 显式定位后清 `caretSeekOffset` + 600ms 忽略窗。
- **为什么**：iPhone 真机截图反馈三问题。实测根因分别是 WKWebView 触控滚动层不受 overflow:hidden 影响、绝对定位黄块被 scrollTop 二次搬运（暂停后距阅读线从 -44px 变 -21564px）、selectionchange 的旧 caret 覆盖显式点击起点。
- **怎么验证**：单测 180/180；i18n 65/65；iOS 门禁 393/393（新增 scrollTop 补偿断言）；E2E Chromium 106/106 + WebKit 106/106（新增 A35/A36/A37，A22 旧断言改为验证黄块重画后落视口内）。诊断脚本 `tools/diag-r93*.mjs` 取证。
- **涉及文件**：`index.html`、`e2e/a-layer.spec.mjs`、`verify-ios-editor.mjs`、`docs/Playwright测试矩阵与执行手册.md`。

'''
marker = '## 2026-12-08 · fix — 第九十二轮'
assert marker in s, 'changelog anchor not found'
s = s.replace(marker, entry + marker, 1)
io.open(p, 'w', encoding='utf-8').write(s)
print('changelog appended')
