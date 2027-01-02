# Telegram Mini App spike 与跨项目复用经验

> 日期：2026-11-29 · 状态：**spike 已跑通，真机待验证**
> 可运行脚本：`npm run spike:tg`（`tools/tg-spike.mjs`）· 机器结果：`output/tg-spike/report.json` · 真机清单：`output/tg-spike/DEBUG_TODO.md`
> 用途：回答「Mini App 能不能打开 + 核心提词流程能不能跑通」，并把踩坑与约束沉淀给 Google Play Android 线复用。
> 口径纪律：Stars / 400⭐ / Pro 只属 Telegram 线；本 spike 不涉及 Play / iOS 支付。

---

## 1. spike 是什么、这次为什么做

spike = 技术探针：一段跑完即可丢弃的最小验证代码，只回答「能不能做」，不进产品代码、不写产品测试。本次写成了可重复运行的脚本（留在 `tools/`，但它不是门禁、不改变产品），因为要反复对照三种加载模式。

与既有 E2E 的分工：

| 层 | 做法 | 回答的问题 |
|---|---|---|
| 单测（`npm test`） | 假 D1 / stub Bot API | 逻辑对不对 |
| E2E（`e2e/*.spec.mjs`） | **注入 Telegram 替身 + `page.route` abort 真 SDK** | 各功能分支对不对 |
| **本 spike** | 真浏览器、**故意不 abort 真 SDK**（改成 3 秒超时 abort） + 替身对照 | Mini App 在 SDK 加载路径下能不能打开、核心流程能不能跑 |

E2E 一直 abort 真 SDK，所以从没覆盖过「SDK 脚本加载失败/阻塞」这条真实路径——这正是 spike 的增量价值。

---

## 2. 本次跑通的结论（2026-11-29）

两种本地模式均 **打开成功 + 核心流程 9/9 全过 + 0 页面错误**：

| 模式 | 含义 | 结果 |
|---|---|---|
| `file` | `file://` 打开 index.html，真 SDK 标签加载失败 | 页面可用，核心提词 9/9 |
| `stub` | 注入 `Telegram.WebApp` 替身（initData 133 字符） | 页面可用，核心提词 9/9，Telegram API 被正确调用 |
| `pages` | `https://<PAGES_URL>` + 真 SDK | **未跑**：需设 `SPIKE_PAGES_URL`，且本机到 pages.dev 未必可达 |

核心流程 9 步（全部真断言，不用假阳性）：DOM 就绪 → `CONFIG` 可读 → 注入 84 字讲稿（`getActiveContent()` 校验）→ 播放按钮可用 → `togglePlay()` 后 `playing===true` → 阅读推进 → `onReadComplete()` 计次 +1 → `resetScroll()` 归零暂停 → 七语切换 en 且 localStorage 保持。

**关键事实：SDK 加载失败时页面仍可用。** 说明降级路径成立——真机 Telegram 由客户端注入 SDK，比本地更稳。

---

## 3. 踩坑记录（本次实测，值得单独记住）

### 3.1 同步 SDK 脚本会阻塞整页解析（最值得记的一条）

`index.html` 第 12 行：

```html
<script src="https://telegram.org/js/telegram-web-app.js"></script>
```

本地网络不通时该请求长期 pending，导致：

- `page.goto(..., { waitUntil: 'domcontentloaded' })` **20 秒超时**；
- 改用 `waitUntil: 'commit'` 后能拿到 `document.title`，但 **body 是空的、`#btnPlay` 不存在**——看起来像「应用坏了」，其实是 HTML 解析被同步脚本卡住；
- 正确做法：对 SDK 请求设 3 秒超时主动 `abort()`，让解析继续。E2E 用 `page.route(...).abort()` 一直绕开，所以从没暴露。

**真机不受影响**（客户端注入 SDK，不走 telegram.org 网络），但本地/弱网调试必须知道这个现象，否则会误判成产品 bug。

### 3.2 假阳性：步骤标 OK 但什么都没测到

第一版 spike 得到 9/9 全过，但细看 detail 发现：

- `editor: false`（真实 id 是 `#scrollText`，不是 `#editor`）；
- 讲稿 `chars: 0`（没写进 `activeScript`）；
- `playing: false`（空稿被 `togglePlay` 拦截，但断言只检查函数存在）。

**教训**：spike/测试的「通过」必须断言真实副作用（讲稿长度、状态变量、DOM class），不能只断言函数存在或没抛异常。已全部改成真断言。

### 3.3 短稿 `maxOffset()===0` 不是 bug

84 字讲稿不足一屏，offset 恒为 0，但逐词高亮照常推进——代码注释里明确写了这个设计（旧版「max<=0 直接 return」会关掉整个功能，已修）。别把 `max:0` 误判成滚动失效。

---

## 4. Telegram 约束（本地替身测不出，真机必看）

1. **真 SDK 由客户端注入**：本地 `telegram.org` 加载失败 ≠ Mini App 坏了。
2. **`initData` 是身份凭据**：验签、云同步、遥控、支付都靠它；替身只是假值，真机必须非空且验签通过（右上角「身份已验证 ✓」）。
3. **WebView 内 `a.download` 被忽略**：保存 1080×1350 完成卡必须走「显示原图 + 长按保存」。
4. **`CONFIG.API_BASE` 双模式**：本地 `''`；仅 `https://` + hostname 以 `.pages.dev` 结尾时注入 `/api`（同源代理，绕开国内到 `*.workers.dev` 不通）。
5. **iOS WKWebView 不支持 Web Speech API**：语音跟随在 iOS 上不可用（显示「苹果暂无/安卓可用」），Play/iOS 线同样要面对。
6. **支付沙盒不免费**：官方测试服免费 Stars 已被锁（issue #29956 官方回复 "people abused free stars and they locked it"）。Apple 账户审核 2026-11-29 已通过 → 「生产自购 + 立即退款」路线现在可走；不要照抄上线清单阶段 5 的「用测试 Stars」。
7. **生产 token 不能长时间停在测试环境**：实测结束立即删 `BOT_API_TEST`、恢复生产 `BOT_TOKEN`，否则真实用户验签全挂。

---

## 5. 对 Google Play Android 线的可复用映射

| Telegram spike 经验 | Play 线怎么用 |
|---|---|
| 真浏览器 + 替身注入 > 纯 jsdom | Play 版 `tools/smoke.mjs` 已用 jsdom；建议保留一个真浏览器冒烟层验证 canvas/Web Share/DOM 事件链 |
| SDK / 外部脚本必须 `page.route` 拦截，否则 CI 外网覆盖替身 | Play 版无 Telegram SDK，但**任何 CDN 脚本（Google Identity / Play Billing）同理**：测试时 abort，只留替身 |
| 同步外链脚本会阻塞解析 | Play 版是 Kotlin WebView 加载本地 assets，无此问题；但 iOS/网页托管若引外部 SDK 要警惕 |
| 「能否打开」与「流程对不对」拆两层诊断 | Play 版三段式（`check`→`smoke`→`verify`）可直接加一层「壳能否打开 WebView + 桥是否注入」 |
| 断言真实副作用，不只断言函数存在 | 直接复用到 Play 的 `smoke.mjs` 断言风格（三态分享、计次、光标意图） |
| 支付沙盒先亲眼看到余额/支付面板 | Play 内部测试轨道 + 测试购买同理；别假设 Telegram 测试服的经验能平移 |
| 平台差异（语音跟随 iOS 不可用）写进产品文案 | Play/iOS 线冻结功能清单时必须按平台分档，不写「全平台一致」承诺 |

---

## 6. 今晚/明天真机 debug 顺序

1. 打开 Bot `@Dfb9988bot` → WebApp 按钮 → 是否白屏、`initData` 是否非空、验签是否通过。
2. 核心提词：≥40 字讲稿 → 播放滚动/逐词高亮 → 计次 +1 → 暂停/重置 → 七语切换刷新保持。
3. 完成卡：点 🎴 → 生成 1080×1350 PNG → 长按保存。
4. 支付（Apple 审核已过）：生产 bot + 真实 400⭐ 月付 → 收银台 → webhook → `pro-status` 解锁 → `/admin` 退款 → 权益撤销 → 恢复生产 token。
5. 任一失败：先看 `output/tg-spike/report.json` 判断本地是否复现；本地不复现则查真机专属约束（§4）。

> 详细逐项打勾见 `output/tg-spike/DEBUG_TODO.md`（由脚本生成，重跑会更新）。

---

## 7. 相关文档

- `docs/Playwright测试矩阵与执行手册.md` §8：跨项目 debug 经验主基地（本文件是其 spike 专题补充）。
- `【上线清单】从账号到真机收银台_2026-11-15.md` 阶段 5–6：真机全链路清单（注意「测试 Stars」行已过时，以本文 §4.6 为准）。
- `ScriptDeck-Play/VIDEO_RECORDING_DESIGN.md` v1.0：Play 线视频录制立项（本 spike 的可复用经验输入方）。

---

## 8. 录制导出 spike（2026-11-30）— 隔离模块 + 五问结论

> 可运行脚本：`npm run spike:recording`（`tools/tg-recording-spike.mjs`）；机器结果 `output/tg-recording-spike/report.json`，人读结论 `output/tg-recording-spike/CONCLUSION.md`。
> **口径先行**：这是「能不能做」的真浏览器探针，**全免费、不接收银台、不设任何 Pro 闸门**；与核心提词完全隔离。本任务阶段不产品化。

### 8.1 五问结论（Chromium + 假摄像头/麦克风实测，非真机结论）

| # | 问题 | 结论 | 证据 |
|---|---|---|---|
| Q1 | `getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:720}},audio:true})` 能否拿到流 | **能（浏览器层）**：1 视频轨 + 1 音频轨，settings 1280×720；`fake_device_0` | `report.json.questions.Q1`。真 Telegram WebView 另需真机验 |
| Q2 | 提词文字叠在上层 DOM、canvas 只画相机帧，成片是否含文字 | **不含（结构性成立）**：canvas 1080×1920 只 `drawImage(video)`，从不 `fillText/strokeText`；文字只在上层 DOM，MediaRecorder 录 `canvas.captureStream()` | `textDrawn=false`、成片 blob `video/mp4` 136 KB、state `saved` |
| Q3 | 语音跟随与 MediaRecorder 抢麦 | **模块不干预**：语音替身 start 1→1、stop 0→0，录制全程未调用 `stop()`；既不静默关闭也不强开 | `report.json.questions.Q3`。真机抢麦现象仍待 Telegram WebView 实听 |
| Q4 | 成片交付两条路 | **`downloadFile`（v8.0+）只接受公网 HTTPS URL，本地 blob 无法直存相册**；须先上传到公网再调 SDK，服务端需带 `Content-Disposition: attachment; filename=""` + `Access-Control-Allow-Origin: https://web.telegram.org`。**bot 回传**走 `sendVideo` multipart（上限 50 MB；URL 方式 20 MB；bot 下载 20 MB） | `report.json.questions.Q4`。spike 只探测，不接后端、不上传 |
| Q5 | iOS WKWebView 放行 `getUserMedia`？ | **未知 / 需真机**。本机无 iOS 真机，桌面 WebKit 不等价于 WKWebView，不能写成「支持」 | `report.json.questions.Q5` |

- 录制参数沿用「抓流 → 画进 1080×1920 canvas → MediaRecorder 4 Mbps（H.264/MP4 优先，回落 WebM）」；免费 1080p，4K 不硬承诺（能力检测支持才开，本 spike 未实现 4K）；**无水印**（v1/v1.1 一律不设水印闸门）。
- 语音跟随默认保持开启；真机若抢麦失效只降级提示，绝不静默关闭任一消费者。

### 8.2 模块化隔离经验（本任务核心）

1. **一处挂载点**：`index.html` 末尾只有 `mountRecordingSpike()`，`RECORDING_ENABLED = false` 硬编码默认关。**不写录制逻辑进主文件**。
2. **独立文件**：全部逻辑在 `modules/recording/recording.js`（单文件 IIFE，不依赖/不修改任何主流程全局、函数、DOM）。
3. **双重闸门**：flag 关 → 脚本根本不加载；flag 开 → 模块自身再做能力检测（`isSecureContext` / `navigator.mediaDevices.getUserMedia` / `MediaRecorder`），任一不满足即静默 `return`（不注册 UI、不注册事件、不报错）。
4. **失败内吞**：权限拒绝 / 流中断 / 上传失败 / bot 回传失败全部转成本模块状态 `lastError`，不向上抛，不阻断阅读引擎 / 讲稿库 / 播放 / 计次 / 七语 / 完成卡。
5. **卸载路径（完全回退）**：删掉 `modules/recording/` + 把 `index.html` 的 `RECORDING_ENABLED` 确认为 `false`（本仓已是 false）→ 主程序无需任何其他改动回到基线。
6. **可测**：`tg-spike.mjs` 新增 `SPIKE_PAGE`（临时 flag 开启副本）与 `SPIKE_CAPFAIL=1`（能力缺失替身）两个 env，临时副本跑完即删、产品文件从未改动。

### 8.3 Telegram 权限边界（本地替身测不出，真机必看）

- **摄像头/麦克风**：Mini App 内 `getUserMedia` 是否弹授权、Android WebView 是否放行 camera，必须真机验证；浏览器层「能拿到流」不等于真机能。
- **交付**：WebView 内 `a.download` 被忽略（完成卡同理）；`downloadFile` 只吃公网 HTTPS URL，无本地 blob 直存相册——成片要落地必须有公网中转或 bot 回传，这是**成本项**（服务器/带宽/Bot API 上限）。
- **后台**：Mini App 不能后台运行、拿不到系统级悬浮窗（见 §8.5）。
- **iOS**：WKWebView 是否放行 `getUserMedia` 未知；Web Speech API 在 iOS 不支持（见 §4.5）。

### 8.4 回归验证（门禁全绿才推送）

- 模块关闭：`npm run spike:tg` → file/stub 两模式核心提词 **9/9**，与基线一致；`recordingUi=false`。
- 模块开启 + 能力检测失败：`SPIKE_CAPFAIL=1 npm run spike:tg` → **9/9**，`recordingUi=false`（模块自检失败、零 UI 零事件）。
- 模块开启 + 能力正常：`npm run spike:recording` → 核心 **9/9**，录制 UI 注入成功，Q1–Q4 探针全通过。
- 全量门禁：`npm test` 168/168、`verify-ios-editor.mjs` 386/386、`test_i18n_real.mjs` 全通过、Chromium E2E 37/37、WebKit E2E 37/37（A 层 + B 层 + 无障碍三层）。

### 8.5 明确放弃项与口径边界（供 Play / iOS 线参考）

- **悬浮提词在 Telegram 线永久放弃**：Mini App 拿不到系统级悬浮窗、不能后台运行；本线不做悬浮、不写悬浮代码、不设悬浮功能章节。Play Android 原生线不受此限（系统 `SYSTEM_ALERT_WINDOW` 另立项）。
- **本线 spike 不引用 Play 宪法例外 3**：该例外按产品线审批、只属 Google Play 录制立项；Telegram 线录制是全免费 spike，不新增权限声明、不收费、不设 Pro 闸门，不需要任何例外背书，也不把它当免责依据或先例（本文件仅此否定性标注，不展开其内容；本线留痕见 `CHANGELOG.md` 对应一句话）。
- **Stars / 400⭐ / Pro 只属 Telegram 线**，但收银台未跑通前 `Entitlements.enabled=false`、全功能免费；本 spike 不新增任何 Pro 专享入口、不启动收费。
- **跨线复用建议**：Play / iOS 线可复用 §8.1 的 Q1/Q2/Q4 技术结论与 §8.2 的隔离模式（能力检测 + feature flag + 失败内吞 + 可卸载），但各自权限、交付、结算路径要按本平台重测，不照抄。

### 8.6 真机待验清单（本地无法替代）

- [ ] Android Telegram WebView：打开带 flag 的测试页 → 点录制入口 → 是否弹出相机/麦克风授权、`getUserMedia` 是否拿到流。
- [ ] 边录边开语音跟随：成片有声 + 识别跟得上；若抢麦失效，是否只降级提示而未静默关闭。
- [ ] 逐帧看成片：提词文字确实不在画面里（Q2 的浏览器结构结论真机再确认）。
- [ ] 交付二选一实测：上传公网 HTTPS 后 `downloadFile` 能否存相册（含服务端两个响应头）；或 bot `sendVideo` 回传 MP4 是否收到、大小是否触及 50 MB 上限。
- [ ] iOS WKWebView：Q5 从「未知」改为实测结论（放行/拒绝/需原生壳）。
- [ ] 默认关闭态真机：flag=false 时页面与基线逐项一致，录制入口完全不可见。

## 9. 高清视频导出「转正」方案（2026-12-16 决策，待价格口径确认后执行）

> 本节是**方案留档，不是已执行**。用户 2026-12-16 决策：功能转正为正式功能，但**保留内测入口**。当前代码未改，线上仍是 r144 内测态（Worker `de17d0a0` / Pages `c6069e00`）。下文所有改动均待价格/发布口径确认后才动。

### 9.1 现状与红线

- **现状**：`index.html` 末尾 `mountVideoExport()` 靠三条隐藏开关挂载模块——`?videoExport=1`、`startapp=videoExport`（bot 深链）、`window.__SD_VIDEO_EXPORT_FORCE__`（测试注入），并用 `localStorage.sd_video_export_enabled` 记住。普通用户从默认入口**看不到**录制导出功能。
- **红线（全程不变）**：不改价格、不接收银台、不改 Play 仓。月付 1⭐ / 年付 4000⭐ 测试价原样保留；购买流程沿用主产品现有 Pro 面板，本模块不新增支付入口。
- **状态说明**：§8.5 写于 spike 早期（"不设 Pro 闸门、全功能免费"），那是当时的**历史状态**；r133～r144 期间已按红线补上服务端权威门禁（`/video/entitlement` + `users_pro`），本节描述的是当前及转正后的状态，不改写历史段落。

### 9.2 关键结论：授权层已为转正铺好路，红线可守住

这是转正能否落地成败的关键，已逐行核对源码：

| 判定点 | 实现 | 转正含义 |
|---|---|---|
| Pro 来源 | `video-worker.js:resolveTier()` 读 `users_pro.expires_at > Date.now()` | 与提词器主产品 `isPro()` **同源同表**，无需新建权益体系 |
| 退款对账 | `resolveTier()` 先 `reconcileExternalRefunds()` 再读 D1 | 与外部退款状态一致，转正后不会误授权 |
| HD 授权 | `hd = pro || internal` | Pro 用户自动拿 1080p 无水印；免费用户 720p 带水印 |
| 内测白名单 | `INTERNAL_VIDEO_HD_USERS` 是独立支线，`internalTest = internal && !pro` | 与 Pro 正交，**保留内测入口不会影响正式门禁** |
| 档位语义 | `applyEntitlement()`：授权是上限，最终档位 = `min(用户偏好, 授权)` | Pro 用户可主动降 720p；免费用户申请 HD 被服务端 403 拦截 |
| 客户端 gate | `mountVideoExport()` 只注入只读 gate，不暴露 `state/isPro` | 客户端无法伪造 Pro，档位由服务端权威裁定 |

**结论**：转正不需要新建任何付费/授权代码——Pro 判定现成、白名单独立、服务端门禁已生效。三条红线都能守住。

### 9.3 转正要做的三件事（具体落点，均未执行）

1. **入口正式化**
   - 文件：`index.html` 的 `mountVideoExport()`（约 12650–12695 行）。
   - 当前 `on` 仅由三条内测开关决定，普通用户看不到模块。
   - 转正改法：给 `on` 增加一个**正式可见分支**（例如模块默认挂载 + 正式 UI 按钮控制显隐），同时**原样保留** `?videoExport=1`、`startapp=videoExport`、`__SD_VIDEO_EXPORT_FORCE__` 三条内测后门（用户已明确要保留）。
   - 在提词器面板加一个正式入口按钮，位置建议贴近现有录制/导出控件区，按 `isPro()` 状态显示"录制导出"或引导升级；升级引导**复用主产品 Pro 面板**，不新建支付 UI。
2. **文案去 spike 化**
   - 面板标题"高清视频导出（内部测试轨道）"→"高清视频导出"。
   - 状态行里的内部术语（`timeslice=`、`合成轨=`、`源=`、`已校正·时间轴重建`等 debug 字段）保留为可折叠诊断信息，默认视图只展示档位/时长/大小三类用户可懂信息。
   - **保留**合规硬提示：49MB 上限、水印说明、建议时长——这些是用户教育，不是 spike 痕迹。
3. **门禁软化（内测开关降级为后门）**
   - `?videoExport=1` 从"唯一开关"降级为"内测后门"，正式入口走 Pro 判定。
   - 服务端 `/video/entitlement` 保持权威地位不变；客户端 gate 继续保持只读、不暴露 `isPro`。
   - 越权（免费用户从正式入口申请 HD）继续 403 拦截、不落库、不调 Bot API——这条已有 V-E2E 与 Worker 单测守卫，转正不得削弱。

### 9.4 分阶段执行建议

- **阶段 A（当前，零风险）**：本节方案 + §8.129 测试矩阵落库；不改任何产品代码；内测入口保持可用。**本次交付即到这一步。**
- **阶段 B（待价格/发布口径确认后）**：改 UI 入口、去 spike 文案、软化门禁 → 跑全量门禁 → 部署 Pages + Worker → 推 Gitee/GitHub。触发条件见 §9.5。

### 9.5 执行前需用户拍板的口径（阻断项）

1. **价格是否定稿**：正式入口一旦放出，免费用户看到水印、Pro 用户无水印的差异化会直接面对真实用户。红线是"不改价格"，若价格口径未定，正式入口放出可能引发困惑。
2. **正式入口位置**：提词器面板内哪个控件旁、是否需要在设置页加开关。
3. **49MB 限制的产品口径**：当前定位 ≤15 秒短片，49MB 远不是瓶颈（15 秒 1080p 约 10MB）。**交付交互只有一条路径：成片先经 bot 回传聊天，用户在聊天中长按视频保存到相册**；"超出部分引导存相册后自行发送"不在产品范围内，任何界面/文档/测试都不得出现该能力描述或暗示。

以上三项任一未定，阶段 B 不启动。

### 9.6 转正测试矩阵（阶段 B 执行）

详见 `docs/Playwright测试矩阵与执行手册.md` §8.129。关键增量：

- **入口可见性**：默认入口下普通用户能看到正式按钮；内测深链 `?videoExport=1` / `startapp=videoExport` 仍可用（回归保护）。
- **门禁不回退**：免费用户从正式入口申请 HD → 403；Pro 用户 → HD 无水印；Pro 用户主动降档 → 720p 带水印；白名单用户 → HD 且标记 internalTest。
- **文案合规**：正式视图无"内部测试轨道/spike"字样；49MB 与水印提示仍在。
- **不碰红线**：无新增支付入口、价格文案未变、Play 仓无改动（静态守卫）。
- **全量回归**：Node / Worker 单测 / iOS 守卫 / i18n / Chromium 全量 / 视频专项全绿，与 r144 基线一致。

### 9.7 回滚预案

- 正式入口用 feature flag（如 `VIDEO_EXPORT_PUBLIC`）控制显隐，出问题可一键关回"仅内测入口"态，服务端门禁与已发布成片不受影响。
- 服务端 `/video/*` 接口与 D1 表结构不改，回滚只动前端入口与文案，不影响历史交付数据。

### 9.8 附：49MB 上限的现实意义（用户问题1的结论留档）

- **49MB 只限制"经 bot 回传聊天"这条通道**，不限制导出本身。
- 按 r145 两条真机成片实测码率：1080p 5.48Mbps → 49MB 约 **75 秒**；720p 3.73Mbps → 约 **110 秒**；设定码率（1080p 3Mbps / 720p 2Mbps）下可达 137 / 206 秒。
- 当前 spike 定位 ≤15 秒短片（1080p 15 秒约 10MB），49MB **不是瓶颈**，"建议≤15秒"才是产品定位上限。
- **交付交互唯一口径（本轮定稿，替代早期"存相册后自行发送"设想）**：成片先回传聊天 → 用户在聊天中长按视频保存到相册。"额外生成一份本地文件让用户自己再发一遍"不属于产品范围：Mini App 内无法直存相册、用户不会二次操作、且与测试流程（先回传后长按）不一致。任何界面/文档/测试都不得再出现该引导。
- 若未来真的要延长可录时长，唯一在范围内的手段是**压实测码率到设定值**（现超近一倍，收益翻倍、成本最低）；自建 Bot API server（可到 2GB）需另立产品决策，不属于当前 spike。
- Telegram Bot API 硬限制核对（2026-12-16）：multipart 上传 50MB、URL 方式 20MB、`file_id` 转发不限大小（但须先上传成功）、自建 server 2GB。

### 9.9 r146 UI/i18n 落地记录（本轮实际改动，非阶段 B 正式入口）
- **范围**：只改视频模块 UI 与文案，不动价格、不接收银台、不改 Play 仓；内测入口（`?videoExport=1`、`startapp=videoExport`、白名单 uid）原样保留。
- **界面**：主界面收敛为单一 `#sd-video-export-entry`「录制视频」，点击弹 `#sd-video-export-detail` 详情层；详情层只留档位、取景、体积上限、状态、取景画面、成片预览与开始/停止/放弃控件。旧三按钮 id 仍在详情层内，录制/F2P 链路零改动。
- **交付口径落实**：成功文案与 toast 统一为「已发回聊天 → 回聊天长按视频存照片」；越界引导（存相册后自行发送）在产品代码与用户可见文案中彻底移除，仅在文档里作为「明确不做」留档。
- **诊断下沉**：位移/终点/timeslice/音轨/合成轨/水印/扁平化/CTTS 等从用户状态行移除，继续保留在 `__SD_VIDEO_EXPORT__` 诊断对象与 E2E 中；用户状态行只讲录制进度、上传进度、成功去向、失败原因。
- **i18n**：模块内 `VIDEO_I18N` 七语字典 42 键；`applyI18n()` 末尾调 `__SD_VIDEO_EXPORT_API__.rerenderI18n(curLang)` 重绘动态 DOM；宿主 gate 新增 `lang()`/`translate()`，只读不暴露业务状态。
- **验证**：Node 223/223、iOS 守卫 475/475、i18n 全过、Chromium 全量 208/208（视频专项 24/24，新增 V-E2E-24）。部署与推送见 CHANGELOG r146 / `.workbuddy/memory/2026-12-15.md`。

### 9.10 r147 两件事：速度用法说明 + 长稿提词裁剪修复

- **速度用法口径（用户问「录制时能否设定提词速度」后的决定）**：录制中的提词速度本就来自主界面同源 `pxPerSec()`，用户选「只补用法说明、不加调速控件」。因此只在详情层说明行 `detailHint` 七语末尾各追加一句「录制速度沿用主界面设定；如需调整，请先在提词主界面设好速度再开始录制」。不改 gate、不加控件、不动滚动逻辑；键数仍 42、键集七语一致。
- **长稿裁剪 bug（用户真机重大反馈）**：长稿录制时台词只显开头几段、后面 99% 不滚。浏览器实测根因是 overlay 元素 `height:100%`+`overflow:hidden` 把超出一屏的行裁出渲染树（`clientHeight=651` vs `scrollHeight=10839`），`translateY` 移动整个被裁盒子故末尾行永不可达。修为 overlay `height:auto`+`overflow:visible`、视口裁剪交给父容器 `liveWrap`；复验末尾行可被推入视口。详见手册 §8.131。
- **验证**：Node 223/223、iOS 守卫 477/477、i18n 全过、Chromium 全量 209/209（视频专项 25/25，新增 V-E2E-25 长稿）。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；内测入口保留。本轮纯前端改动，Worker 不重新部署。

### 9.11 r148 录制中三功能：速度条倍率 / 实时秒数 / 提词高亮

- **触发**：用户长视频（1.5 分钟 / 42MB）验收正常，提出三项体验增强——录制时随时调速并显示「正常语速的几倍」、视频大小旁显示秒数、加提词高亮。
- **实现**：
  - **速度条**：详情层 sticky 控制区加滑块（0.25×–4×），宿主 gate 暴露 `normalSpeedPx()/speedRatio()/setSpeedPx()/speedLocked()`，滑块值 = 倍率 × 正常语速基准，复用主界面 `setSpeedVal()` 同源调速，录制中即时生效；语音跟随/目标时长模式 `speedLocked()` 为真时禁用滑块 + 七语提示。倍率标签与宿主 `renderSpeedUI` 同一口径（不含遥控倍率）。
  - **实时秒数**：状态行 `statusRecording` 加 `{sec}` = 墙钟 `(Date.now()-recordStartedAt)/1000`，与成片时长同源，不新增计时器。
  - **提词高亮**：预览层加固定阅读线高亮带（半透明 gradient），不拆 overlay 文本节点、成片不含文字；可用开关按钮切换，状态驱动显隐与定位。
- **i18n**：视频字典 42→46 键（+speedLabel/speedLocked/hlOn/hlOff），七语键集一致、无串语言；切语言经 `rerenderI18n` 动态重绘速度条标签与高亮按钮。
- **踩坑与判据**：高亮按钮与高亮带撞用同一 id 造成「定位代码执行了但节点没变」，改为 `-btn` 后缀；显隐与定位收敛到 `renderHighlight()` 单一入口、几何参数存 `D.overlayRect`。详见手册 §8.132。
- **验证**：Node 223、iOS 守卫 480、i18n 全过、视频专项 26（新增 V-E2E-26）、Chromium 全量 210。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；内测入口保留。纯前端改动，Worker 不重新部署。


### 9.12 r149 高亮带真机不可见：视觉对比度修复（不新增功能）

- **触发**：用户真机反馈「高亮光标不工作」，同时确认速度条与录制秒数正常；随附 6.7 秒拍屏视频里「高亮：开」、3.5×、秒数都在，唯独看不到高亮带。
- **定性**：拍屏预览层问题，不在成片、不在状态机。诊断对象与 DOM 几何全部正确，是 r148 的淡黄半透明带叠在浅色摄像头背景上肉眼不可见。
- **改动**：只改 `modules/video-export/video-export.js` 高亮带 CSS——深色半透明底托住白字 + 亮黄上下边框 + 左侧竖条；不改开关逻辑、不改几何计算、不改 i18n、不改 Worker。
- **验证**：真实页面录制探针截图对比可见；E2E 补 computed-style 对比度断言；iOS 守卫 481、Node 223、i18n 全过、视频专项 26、Chromium 全量 210（首轮 A15 语音巡航时序抖动 1 项失败，单项重跑 4/4 全绿，与本次改动无关）。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；内测入口保留；Worker 无改动不重部署。跨项目判据见手册 §8.133。



### 9.13 r150 高亮真机仍不可见：把阅读线滚进可视区（视口坐标 ≠ 元素坐标）

- **触发**：r149 修复对比度后用户复测仍看不到高亮，附新拍屏视频与截图；速度条、秒数均正常。
- **定性**：不是颜色不够、不是状态机没跑，是**画布 62% 阅读线落在可见面板之外**——9:16 满宽画布高约 651px，Telegram 头部下推面板，阅读线 y≈764px 超出 690px 视口。r149 探针截的是整个 `liveWrap` 元素（Playwright 自动滚入视口），恰好绕开了真实可见区。
- **改动**：`modules/video-export/video-export.js` 新增 `ensureReadHeadVisible()`，开录后把详情面板滚到阅读线位于 sticky 控制区下方、面板约 55% 高处；首帧后再校验一次，`D.readHeadScroll` 记录滚动自证。高亮几何、颜色、开关、成片、i18n、Worker 全部未改。
- **验证**：390×690 复现脚本由 `highlightVisibleInViewport=false`（y=764）变为 `true`（y=425）；新增 V-E2E-27 锁死视口可见性与控制区遮挡；守卫 482、Node 223、i18n 全过；V-E2E-8 补「等真实 MediaRecorder 样本再停止 + poll uploads」修 CI 竞态。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；内测入口保留；Worker 无改动不重部署。跨项目判据见手册 §8.134。


### 9.14 r151 高亮改为普通播放同款（逐字推进）

- **触发**：r150 修复可视区后，用户真机反馈「高亮是中间不动的黄框、台词从框里穿过向上移动」，要明确「和普通播放一样，一个字一个字按定好的速度移动」。
- **定性**：不是没跑、不是看不见、不是不在视口，是**行为语义**与参考实现不一致——录制层用整行横条钉 62%，主界面用单字块随阅读头逐字推进。
- **改动**：仅 `modules/video-export/video-export.js`——`measureText` 预计算每行字符 x 表；`computeHighlightChar()` 按滚动相位选当前字；黄块改为单字宽、left 随 x0、top 随当前行；`drawFrame` 45ms 节流重算；诊断新增 `highlightChar/highlightRect`；`renderHighlight()` 逐字定位。成片（本就不含提词文字）、档位/验权、速度条、秒数、i18n、Worker 全部未改。
- **验证**：真实页面探针三帧命中不同字、黄块宽 19.25px（整行 329px）、截图可见单字小块；新增 V-E2E-28 锁死单字宽与逐字切换；守卫 483、Node 223、i18n 全过、视频专项 28/28。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；内测入口保留；Worker 无改动不重部署。跨项目判据见手册 §8.135。


### 9.15 r152 高亮光标快于正常语速：倍率的排版归一化

- **触发**：r151 形态改对后，用户真机按 1× 正常语速录制，反馈「高亮和普通播放还是不一样」「光标明显快很多」，要求在速度条标出正常语速。
- **定性**：不是没跑/看不见/不在视口/语义错，是**速率标定错**——录制层照搬主界面绝对 px/s 却用自己的排版，1× 时每字停留只有正常的 1/4~1/5。
- **改动**：`index.html` gate 新增 `readSeconds()`（复用主界面 `readDurationMinutes`，PACE 250/600 单一来源）；`video-export.js` 开录算 `recBaseSpeedPx=录制全文高/朗读秒数`，`drawFrame` 拆 `finishSpeed`（成片判据照搬宿主，语义不变）与 `previewSpeed`（基准×倍率，驱动预览+高亮）；速度条 20% 处加「1× = 正常语速」黄色刻度标记 + 七语 `speedNormalMark`（字典 46→47 键）。
- **验证**：1× 实测 4.33 字/秒 vs 4.17 期望（250 字/分）；V-E2E-16 成片判据不受影响；V-E2E-29 锁死基准公式、速率区间、刻度标记与七语重绘；守卫 485、Node 223、i18n 全过、视频专项 29/29。跨项目判据见手册 §8.136。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；内测入口保留；Worker 无改动不重部署。


### 9.16 r152 CI 收尾：上传失败用例的首块采样竞态

- **触发**：r152 推送后 GitHub Actions run `50009716426` 失败，注解显示 V-E2E-6 期望 `upload`、实际 `finalize`。
- **定性**：测试竞态，不是产品缺陷；V-E2E-6 停止过早，慢机首块未到，`finalize/no-chunks` 抢在上传前结束流程。与 r150 修过的 V-E2E-8 同类，但当时漏扫。
- **改动**：`e2e/video-export.spec.mjs` 抽出 `waitForRecordedSample(page)`，V-E2E-6 与 V-E2E-8 共用；`verify-ios-editor.mjs` 增守卫（485→486）。产品代码、Worker、档位/价格/收银台/Play 仓均未改，无需新增部署产物。
- **验证**：V-E2E-6/V-E2E-8 目标复跑 2/2；逐项独立进程完整复跑 29/29；Node 223、守卫 486 全绿；跨项目判据见手册 §8.137。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；内测入口保留；Worker 未改不重部署。

### 9.17 r153 实心黄光标 + 正常语速 0.6 校准

- **触发**：用户真机测试 r152 后反馈——高亮「还是黄色的框」要实心黄底；按正常语速录但光标偏快，实测自己语速约为产品基准的 0.6 倍（拍屏视频佐证：滑块被手动拉到 0.6×）。
- **改动**：① 录制层高亮从「深色底 + inset 黄边」改为**实心黄底** `rgba(255,205,51,.82)`，去掉所有 inset 描边与渐变深色底，白字仍清晰。② 引入 `NORMAL_PACE_FACTOR=0.6`，只缩放速度基准：`normalPxPerSec()` 与 `gate.readSeconds()` 秒数同除 0.6，普通播放与录制层同步变慢，保持 r152「两者逐字节奏一致」契约；字数估算模型（250 字/分）不动，A41/目标时长无回归。③ `bootVideo()` 测试速度从硬编码 40px 改为 `normal×2.66` 的倍率语义，避免基准变化引发时长断言漂移。
- **验证**：视觉探针确认实心黄底（`bgImage=none`、无 inset）、单字宽 20.9px 贴合当前字；`paceFactor=0.6`；V-E2E-1/16/26/28/29 全过；29 项视频专项逐项独立进程完整复跑 29/29；Node 223、守卫 487 全绿。跨项目判据见手册 §8.138。
- **红线不变**：未改价格、未接收银台、未改 Play 仓；Worker 无需改动；内测入口保留。


### 9.18 r154 逐字高亮按字符匀速 + 空行快进 + 方案R图标

- **触发**：用户真机反馈三光标问题（短行慢/空行也走/长行偏快）+ 遥控与语音图标不直观。
- **定性**：录制层按像素匀速推进，缺普通播放早已有的 paceScaleForHead/blankGapAhead；三个症状同源。
- **改动**：移植 `recPaceScale` + `recBlankGapAhead` 到录制层预览推进（成片判据不动）；新增 4 个诊断字段；遥控/语音图标改方案 R SVG（两台设备 / 麦克风+声波+高亮词块），替换 emoji。
- **验证**：探针证实按字数反比缩放（每字停留恒定）、空行命中 0 次、1×=163 字/分；V-E2E-30 新增；V-E2E-1~30 全过；Node 223、守卫 489。
- **红线**：价格、收银台、Play 仓、Telegram 内测入口全部未动。


### 9.19 r155 录制高亮与普通播放严格同源（速度单一真源 + 外观单一来源）

- **触发**：用户真机反馈——光标基本解决但外观与普通播放不同、按正常语速录制光标慢约 20%。
- **定性**：探针量化录制 0.360 秒/字 vs 普通播放 0.317 秒/字（慢 13.5%），根因是两条链路各算速度基准、分母口径不同（普通含 padding/tailRoom、录制用 (行数-1)/行数），且外观参数各写各的。
- **改动**：gate 暴露 `normalFinishSec()`（普通播放真实读完秒）作单一真源，录制层 `recBaseSpeedPx=span/normalFinishSec`；录制高亮抽 `SD_HL_STYLE` 与主界面 `#readMark` 同配色/圆角/无阴影/高度比 0.85，去掉外扩与阴影；E2E 加同源与外观断言；守卫 +2。
- **验证**：每字耗时比 1.135→1.000、外观四项 computed style 完全相同；V-E2E-1~30 全过、Node 14、守卫 491。
- **红线**：价格、收银台、Play 仓、Telegram 内测入口全部未动；录制成片判据、MP4 修复逻辑未动。



### 9.20 真机拍屏视频复核语速与图标辨识（2026-12-18）

- **场景**：r155 把录制光标与普通播放逐字节奏锁定到 1.000 后，用户用真机拍屏视频再对比，反馈 1× 仍慢约 5%，且未认出设计稿里的设置图标。
- **关键区分**：r155 修的是**同源性**（两条链路一致），r156 修的是**绝对基准**（一致但整体偏慢）。两者正交——不要因为「上次刚修过速度」就拒绝再调基准。
- **取证**：拍屏视频高亮被微信 HEVC 转码洗淡、语音转写 3×900s 超时，改用「算法链路 + 探针绝对字/分」定量。系数 0.6→0.63，150→157.5 字/分（+5%），落在成人 150~200 区间。
- **图标**：设计稿 `#gear` 旧画法（中心圆+8 放射短线）在 19px 下退化为太阳；改闭合齿廓 path + `title/aria-label=设置`。真实产品 `#btnSettings` 用 `⚙` 字符，本就清晰。
- **复用**：语速校准改单一常量并让所有消费者（普通播放/录制/刻度）共用；图标缩略辨识靠闭合轮廓而非细线；转写服务不可用要及时换取证路径。


### 9.21 r157：中文 185 字/分 + 西语 167 词/分双重校准（2026-12-18）

- **背景**：视频转正后用户在录制中调速度条，确认 1× 应为 185 字/分；同时要求按权威语速修正西语/拉丁语速。
- **冲突处理**：用户口头「1.35 倍」相对当前 157.5 实为 213 字/分，与 185 矛盾；以明确的 185 字/分为准（权威讲课 150~200 区间上沿），倍率冲突写入 index.html 注释留痕。
- **改动**：`index.html` 的 `NORMAL_PACE_FACTOR` 0.63→0.74、`PACE_LATIN_PER_MIN` 600→1060；七语 `timedCountRule`/`timedReadHint` 文案同步。录制模块零改动——它经 gate 的 `paceFactor()/readSeconds()` 取同源基准，自动跟随。
- **权威依据**：汉语讲课 150~200 字/分（教育部语用资料）、通用演讲 180~220；西语母语 167 词/分（BizzyLingo 4200 视频实测中位）、平均词长 4.7 字母（Trinity/arxiv）→ 785 字母/分 → 名义 1060。
- **验证**：探针实测中文 185.0 字/分、西语 166.9 词/分、录制/普通播放每字耗时比 1.000；V-E2E 30/30、Node 14、守卫 494。
- **可复用**：多语速产品要建立「体感系数（全局标量）× 语种基准（按各自计数单位）」两层模型；任何跨语种数字对比先归一到同一单位。


### 9.22 r171：设置页去技术化 + 录制翻转摄像头 + Pro 胶囊归属决策（2026-12-19）

- **触发**：用户真机截图反馈四件事——①云同步功能胶囊要不要上主界面；②设置页「诊断：uid=…/Pro/initData/host/本地稿数」两行是写程序排障用的，不要露给用户；③「分享卡片会带上 ?startapp=推荐码 深链」这段没用也要去掉；④录制视频只能拍手机屏幕方向，缺翻转到背面摄像头。
- **决策①（云同步归属）**：**留在设置里，不新增主界面胶囊**。判据：云同步是低频设置型操作（一次性开启 + 手动同步），非提词时高频动作；主界面顶部三控件（多文档/目标时长/秒表）+ 底部六按钮 + 录制胶囊已近饱和，再加会挤占提词区、破坏 A105 长语种秒表布局；设置里已有完整 Pro 标识（label/按钮/说明三处）。**可复用原则：产品功能上主界面的门槛是「提词过程中高频触达」，低频设置项即便带 Pro 也不上主界面。**
- **决策②③（去技术化）**：采用「视觉隐藏模式」——保留 DOM 节点与数据流，仅 `display:none` 从用户可见处移除。`#scriptSyncDiag` 仍由 `renderSyncDiag()` 写 textContent（verify-ios-editor 的 r130 守卫与 A113/A114 靠它取证），`refHint` 七语键保留（键集一致性测试依赖）。**可复用原则：排障行/技术说明「对用户隐藏」≠「从代码删除」；测试取证链与 i18n 键集要留，只摘掉可见性。**
- **决策④（翻转摄像头）**：详情层控制区加翻转按钮，默认 **后置 environment**（用户认为拍他人/场景更常用）；录制/上传中禁用切换（中途 getUserMedia 换源会让 MediaRecorder 画面跳变、与已录片段拼接出错）；`startFlow` 用 `D.facingMode` 取流并写 `lastVideoFacingMode`；`flipCount` 供 E2E 取证；七语新增 5 键（52 键 × 7 语）。真机若不支持某朝向，浏览器按可用镜头回退，不阻塞录制。
- **验证**：守卫 498/498（新增 r171 四项 + 字典 47→52 键）、Node 223/223、i18n 65/65、视频 E2E 31/31（新增 V-E2E-31）、A 层 171/171（新增 A116）、无障碍 3/3、核心流程 10/10。A15 一次时基抖动（40.8px vs 阈值 39.6）单跑 4/4 过，与本次无关。
- **红线**：价格、收银台、Play 仓、Telegram 内测入口全部未动；Worker 无需改动。

- **部署排障（r171 踩坑，务必复用）**：Pages 部署目录 `output/pages-deploy/dist/` 里视频模块的真实加载路径是 **`modules/video-export/video-export.js`（子目录）**，不是 `modules/video-export.js`（根）。本次先改了后者，wrangler 报 `already uploaded` 但线上模块一直是 r166 旧版（135294 字节 vs 新 140351）。**判据：①部署后必须直连 `https://<域>/modules/video-export/video-export.js` 核对字节数/哈希与本地一致；②`already uploaded` 是内容哈希去重的正常提示，不等于部署失败，但也不保证你改的那个副本被引用——要确认改的是页面实际加载的路径；③用真实浏览器 `waitForFunction(() => !!window.__SD_VIDEO_EXPORT_API__)` 再做 DOM 断言（hasFlip/facingMode），curl 可能因 SPA fallback 把 index.html 当模块返回，不足为凭；④网络不稳时 curl 分段/超时会产生假哈希，改用稳定重试 + 浏览器双验证。**


### 9.23 r172：CI 时序修复 + 录制中热切换摄像头 + 云同步图标化 + Pro 标注决策（2026-12-19）

- **触发**：用户四问——①GitHub Test gate 工作流失败；②为什么录制过程中不能翻转摄像头；③设置页云同步按钮能否做成与主界面同款图标、填充色一致；④Pro 功能用「Pro」文字还是锁头图标标注更好。
- **①CI 失败根因（高价值排障）**：GitHub Actions 的 A68「切语言后速度白点与正常语速刻度重合」稳定红，本地 5/5 过。错误 `Math.abs(tick-expect) < 0.01` 实际 0.524（百分点）。根因：`normalPxPerSec()` 依赖 `scrollText.offsetHeight`；`applyI18n()` 中部的 `rescaleSpeedForContentChange()` 算刻度时，提词区高度还没算最终态——此后 `refreshCurrentScriptTitle`/`renderReadCharsBadge`/`renderVerifyStatus` 等还会改上方文案，令高度再变。本地字体度量下两次高度相同，CI（Ubuntu）+ 时序下差 0.5%，tick 停在中间布局。**修复：在 applyI18n 末尾（所有 DOM 更新完成后）再调一次 `renderSpeedUI()`，只重绘 UI 不改速度状态，让 tick 对齐最终布局。** **可复用原则：依赖 offsetHeight/布局度量的计算，必须在同一次 DOM 变更「全部完成后」再取值；中部算、尾部还在改 DOM = CI 与本地分叉的经典来源。**
- **②录制中翻转（认知修正）**：r171 禁用录制中翻转的理由（换源会破坏成片拼接）是**错的**——MediaRecorder 录的是 `canvas.captureStream()`，摄像头 stream 只是 `drawFrame` 每帧喂给 canvas 的输入；换镜头不必重建录制流。**r172 改为热切换：只替换 `stream` 的视频轨（removeTrack+stop 旧、addTrack 新），音频轨早已 addTrack 进 compositeStream 不动，MediaRecorder 不中断。** 失败降级：新轨拿不到就保持原镜头继续录并提示，绝不中断；saving 态（录制流已停）仍禁用。七语新增 `noticeFlipFail`（52→53 键）。**可复用原则：当录制/编码管线与输入源解耦（canvas 中转），换输入源≠换录制流，不要过早禁用。**
- **③云同步图标化**：设置页 `#btnSyncNow` 从 emoji 🔒 改为主界面同款线性 SVG symbol `#icoCloudSync`（云朵+环流箭头，`stroke=currentColor`），填充色仍 #eef1f7 与主界面胶囊一致。三态只改 `#btnSyncNowLabel` 的 span 文案，`renderSyncStatus` 不再写 `btn.textContent`（否则清掉 SVG）；`btn.textContent` 仍含 Pro 供取证。
- **④Pro 标注决策（搜索结论）**：Lazyweb 2026-07 对 809 App 调研——Pro/Premium 文字徽标 22% > 解锁 CTA 20% > 锁头图标 12%。业界共识：图标是辅助线索，首次出现处应配文字；锁头有歧义（隐私/加密/禁用）；WCAG 不靠颜色/图标单独表意。**结论：维持「Pro 文字为主、图标为辅」，当前主界面紫角标 + 云同步 Pro 字样已是此组合，不切换成锁头。**
- **验证**：守卫 499/499（字典 52→53 键 + r172 三项）、Node 223/223、i18n 65/65、视频 E2E 31/31（V-E2E-31 改录制中可热切换）、A 层 172→173（新增 A117 图标）、无障碍 3/3、核心流程 10/10。**CI 复验通过**：推送后 GitHub Actions run `50463889243`（head `7b37f5f7`）`completed success`，A68 转绿、annotations 404（无失败注解）——确认 applyI18n 末尾补重绘的修复在 CI Ubuntu 环境生效。
- **部署**：Pages 专属域 `02cd46ff` 已上线，浏览器验证云同步 SVG 图标（`#icoCloudSync`）、翻转按钮、模块加载全部正确；生产域 `teleprompter-49y.pages.dev` 浏览器确认新图标上线。Gitee/GitHub master 均 `7b37f5f7`。
- **红线**：价格、收银台、Play 仓、Telegram 内测入口全部未动；Worker 无需改动。

### 9.24 r173-r181：苹果风 UI 走查收尾 + 插入到光标 Pro 角标 + 双远端同推部署（2026-12-20）

- **触发**：用户按真机路径逐页走查 UI，要求苹果风、每段先看对比页确认再提交/推送/部署；最后问「打开文件也是 Pro 吗」，并要给「插入到光标」加统一 Pro 字样。
- **①Pro 门禁核实（先查文档再答，避免误标）**：查 CHANGELOG 九十七轮 + 功能清单 §1.2 + 功能走查清单 A4 + 源码调用链确认——「打开文件」`#btnQuickOpen → pickOpenFile() → handleOpenFile()` 全链路无 `isPro()`，免费可用（仅免费 3 篇额度约束）；「存到讲稿库」同理免费；只有「插入到光标」`#btnInsertDocAtCaret → openDocTabPicker('insert') → docTabCanAdd()=isPro()` 属 Pro。**可复用原则：给功能打付费标记前必须追调用链确认门禁，功能名字面不能当真源；「同时打开多篇」才是 Pro，单文档提词是免费核心动作。**
- **②苹果风走查 9 轮（视觉可搬骨架不能换）**：r173 编辑条 8 胶囊 SVG 线性图标 + `data-i18n` 文字移到 span；r174 图标补可见短文案（多文档/目标时间/成片卡）；r175 语音→「语音跟随」+ 秒表浅灰底；r176 起点；r177 对比页还原真实 SVG 不用 emoji；r178 多文档图标黑 + 秒表红字；r179 Pro 统一淡紫 `Pro`（`#7d5cff` 9px 右上角）；r180 多文档加号去圆底改黑；r181「插入到光标」补 Pro 角标。**通用纪律见手册 §8.143**：span 化保 SVG、七语 ellipsis + title 保留全文、`font-size:0` 视觉隐藏保留 textContent、角标 CSS `::after` + `position:relative` 承托、对比页必须取产品真实 `<symbol>` path。
- **验证**：守卫 508/508（新增 r181 角标样式 + 门禁一致性两条）、Playwright E2E chromium 218/218（V-E2E-1 假摄像头 `Could not start video source` 偶发失败，单跑重过，与 CSS 改动无关）、Node 223/223、i18n 65/65。全程只改 CSS/SVG/span/文案，DOM id / i18n 机制 / 事件 / 门禁 / 按钮顺序零改动。
- **部署与双远端**：提交 `30e55c1`；`git push github master` + `git push origin master`（Gitee）双远端同推，pre-push 用 `SKIP_E2E=1 NODE_OPTIONS=""` 过门禁，三端 HEAD 均 `30e55c15c5f175e055079ed625c863c6329e2bd6` 一致。Pages 部署目录是 `output/pages-deploy/dist/`（非仓库根 `dist/`），先 `cp index.html` 同步并核对 md5，再 `wrangler pages deploy dist --project-name teleprompter --branch main`；专属域 `29af0988.teleprompter-49y.pages.dev`，`deployment list` 首行 `Production/main = 30e55c1` 确认上线。部署目录踩坑详见手册 §8.144。
- **红线**：价格、收银台、Play 仓、Telegram 内测入口、Worker 全部未动。

### 9.25 补记 r158-r170：设计稿脱节教训 → 走查法确立 → 逐功能落地产品代码（2026-12-18~19）

> 补记说明：2026-12-20 检查发现 spike §9 从 9.21（r157，12-18）直接跳到 9.22（r171，12-19），中间 r158-r170 未入册，本条按时间补记。通用判据已提炼进手册 §8.145。

- **r158-r162（设计稿阶段，仅 `output/ScriptDeck-方案1-全套页面UI.html`，未改产品代码）**：从 6 点微调扩到 17 屏，最后按真实程序纠偏。核心教训——**凭想象补功能页必脱节**：r160 凭空画「权限引导页 1-2-3 步」，用户一眼识破「我们没做过这功能」；真实程序摄像头被拒只在详情层状态行显示 `失败 @ getUserMedia`，无独立引导页。r162 定「方案 A = 照抄真实形态」，以真实程序为唯一基准重建图标映射（底栏 9 图标→真实 6 按钮、删虚构的 cam/docs/timer）。**可复用：设计稿每个「缺页」必须先 grep 真实代码确认存在再画，画不出实现的页面一律据实画成程序当前表现。** 踩坑：手机 mock 固定 482px 会让录制层 body 被 dock 裁掉（秒表/速度条看不见），加高到 560px + 逐屏截图验收；双行化底栏溢出 50-70px，回单行 6 按钮清零。
- **r163（首次把设计稿视觉落进产品代码）**：核实真实录制层是 `video-export.js` 的深色取景层，设计稿③屏是浅色苹果风——**主题不可照搬**（白字提词 + 半透明黄块靠深底才可见，照搬浅色会让高亮失效，呼应手册 §8.133）。故试点只做深色主题内圆润化：10 处 border-radius、零 id/i18n/颜色改动，git diff 10 增 10 删。验收：守卫 494、E2E 30/30；**WebKit 21 项失败=环境缺假摄像头**（playwright.config 注明仅 chromium 带 `--use-fake-device-for-media-stream`），`git stash` 回退对照证明基线同样失败、与改动无关。结论：纯圆角最低风险但收益肉眼近乎不可见，试点价值在验证「骨架不动测试全绿」的方法。
- **r164（走查法确立）**：用户提出「按每个按钮功能走查，走到哪一步就在不改代码下重设计那一步」。评估后确立三纪律：①「走查覆盖全部 ≠ 完成全部 UI」——防御性状态（权限拒绝/上传失败/门禁缺失）正常路径走不到，须补异常态清单，反之 r160 凭空补页也是坑；②「只改当前页」在 CSS 变量层做不到真隔离（`--primary`/`--line` 全局生效）；③真机反馈不能放最后。产出 `output/功能走查清单.md`（按操作路径 A 主路径七步 / B Pro 五步 / C 录制两步，每步五栏：触发 id / 新页还是状态 / 图标真实形态 / 苹果风改造点 / 红线），附 17 屏对应表。A1 首步把底栏 ⚙/🎴 换自画 SVG（新增 symbol icoSettings/icoCard，stroke=currentColor 跟 active 态变白），id/data-i18n-title/顺序/事件全不动。**踩坑**：切 HEAD 版本截图脚本因依赖新 symbol 报错中断 `&&` 链，index.html 停在改前版本——靠事先 `cp` 备份恢复；`grep -c` 返回 0 会让 `&&` 链短路掩盖真实状态。
- **r165-r170（逐功能落地产品代码，每段先看对比页确认再部署）**：r165 主界面 5 项（录制入口/功能按钮视觉分组/多文档图标/秒表/目标时长）；r166 录制入口去字改红色摄像机 + 挪进速度行；r167 录制胶囊放大 + 速度数值下移；r168 顶部三控件一排 + 多文档重叠文件夹图标 + Pro 角标统一；r169 目标时长胶囊拉长 96px + 三控件全图标化（data-clock 显示纯数字，七语正则通用）；r170 两胶囊填充色统一浅灰 + 多文档补 Pro 角标。全部纯外观，未动 DOM id / i18n / 事件 / 门禁 / 按钮顺序 / 价格 / 收银台 / Play 仓。**关键 debug 判据（完整版见手册 §8.145）**：①硬颜色断言是红线（A21/A39/A40 锁死 `--primary` 与遥控按钮颜色），Pro 分组用伪元素分隔线 + 角标而非覆盖背景色；②浅底蓝字预跑对比度（#2f6fed 4.09:1 失败 → #1a4fc4 6.39:1）；③`background` 简写会清空 `background-image`，图标处改 `background-color`；④藏字用 `font-size:0` 而非删 `textContent`（E2E + 无障碍双依赖），纯图标按钮补 `aria-label` 七语；⑤守卫靠「声明串存在」判定，改 CSS 前先 grep 依赖串别 weaken 守卫；⑥探针必须完整复刻测试环境（`state.isPro=true` 而非只 remove class），否则 A105 假溢出；⑦块级 flex 容器包进 flex wrapper 后要 `flex:1 1 auto; min-width:0`；⑧CSS 覆盖规则放老规则之后，守卫锁死行不能改就在其后追加新逻辑；⑨按最坏情况压测（10 小时 600:00、长语种）。
- **部署节奏**：r163-r170 每段先出对比页给用户确认，确认后才同步 `output/pages-deploy/dist/` 并部署（专属域随版本变化，生产域 `teleprompter-49y.pages.dev` 逐次核对哈希与本地一致）。期间的 A 层 npx Segmentation fault（环境级浏览器崩溃，重跑 171/171 全绿）、假摄像头偶发失败（单跑重过）均判为环境抖动、与改动无关。此阶段改动长期未提交 git，直到 r180 后才首次完整提交 `87a000a`、r181 后双远端同推部署（见 §9.24）。
- **红线**：价格、收银台、Play 仓、Telegram 内测入口、Worker 全部未动；改动仅限 CSS/SVG/文案。

### 9.26 r184：语音跟随「回跳起点 + 十几秒停住」双 BUG debug（2026-12-21）

- **项目线**：用户给出 Telegram iOS 真机拍屏（24.13s HEVC）和稳定复现稿（「云同步1」×8）。逐帧确认 12.8s 文稿弹回顶部、13.6s 又滚回、14s 后彻底停止。核心不是 ASR 识别错，而是「状态机把识别停更误判成用户停读」叠加「播放态重置滚动」。
- **两个根因一句话**：①`setPlaying(true)` 无条件 `viewport.scrollTop=0`，VAD/ASR 反复触发时把手指预览位置清零；②重复稿被去重后 `voiceLastResultAt` 停更，旧逻辑据此回退锚点、7s 外推封顶、35% 安全网三锁合一，光标永久冻结。
- **修法一句话**：语音跟随态不动 `scrollTop`；新增 `voiceAsrAt` 心跳（每次 onresult 都刷新，含去重片），stale 时若仍在发声就继续按发声时长外推（会话级 180s 上限 + 95% 安全网），一旦静音立刻恢复原 7s + 35% 语义。
- **证据链**：Edge 抽帧（Chromium 不支持 hvc1）、Node MP4 box 解析、Playwright 状态回放、静态守卫 4 条新契约、两条 r184 行为级 E2E、改写 A16 陈旧锚点用例为「静音回退 / 发声继续」双断言。完整根因、修复与 Play 预防检查项见手册 §8.147。
- **对 Google Play 版的复用提醒**：Play 端若自研语音跟随，别把「文本变化时间戳」当识别链路心跳；滚动容器与跟随 transform 要分成两层，任何播放态重置都不能越界；回归矩阵必须包含重复稿场景。此 bug 由真机重复稿触发，普通短稿单测完全测不到，Google Play 上线前应把该场景写进验收清单。
- **红线**：本轮只改 `index.html` 语音跟随逻辑与测试/文档，未动价格、收银台、Worker、视频导出模块、Pro 门禁、DOM id/i18n/按钮顺序；Telegram 内测入口保持不变。

### 9.27 r185：冷启动云同步在语音跟随中换稿——两段视频六类症状同源（2026-12-20）

- **项目线**：用户在 r184 修复后又给两段视频。第一段跟随到 13~15 行突然停住、没读完就进结束流程；第二段是 iPhone 重启后首次使用语音跟随，同时出现不再跟随、光标回起点、排版变化、光标闪烁、空白区、自行加速六类症状。逐帧与状态回放后确认不是六个 bug，而是**同一个后台同步副作用**。
- **触发链**：冷启动 → `checkProStatus()` 确认服务端权威 Pro → 自动 `syncScripts()` → 末尾无条件 `loadActiveIntoEditor()` → `resetReadHighlight()` 清掉阅读头/水位/词元/计数，但保留 offset/transform/外推目标 → 文稿被 transform 推出视口（空白）、光标回起点、从 0 追旧目标（加速）、词元重建（排版变化/闪烁）、计数重置且目标仍在文末（提前弹卡）。
- **修法**：`syncScripts()` 改走 `refreshEditorAfterCloudSync()`；跟随中只设 `editorReloadAfterVoice`，`stopVoiceFollow()` 收尾后再重载；`loadActiveIntoEditor()` 自我保护，跟随中先停会话，换稿后 offset/scrollTop/transform 一起归零。
- **证据链**：Edge 抽帧（hvc1 需 Edge）、Node MP4 box 解析、状态回放脚本 `output/r185-replay.cjs`（同步前后 head 1509→0、target/offset/transform 保留）、静态守卫 4 条新契约、E2E 两条新用例。完整根因与 Play 预防检查项见手册 §8.148。
- **对 Google Play 版的复用提醒**：账号同步、断网重连、后台恢复、定时拉取都属于「后台数据更新」。这类回调触及正在被会话驱动的 UI 时，必须「会话中只记账、会话后刷新」；任何重置阅读位置的函数都要把阅读头、水位、词元、offset、transform、目标、计数当成一组原子状态，缺一项就会复现类似的空白/回跳/加速。
- **红线**：只改 `index.html`（同步刷新路径 + 换稿保护）、静态守卫、E2E 与文档；价格、收银台、Worker、视频导出模块、Pro 门禁、DOM id/i18n/按钮顺序、Telegram 内测入口均未改。

### 9.28 r186：GitHub Test gate 假红——行为测试绑了完整云同步链路（2026-12-20）

- **项目线**：r185 双推后 GitHub Test gate 失败，邮件截图只有「Test gate / test Failed」。GitHub API 查到 run `50592659900` 对应 `6ac40d9`；唯一红例是 `r185-voice-sync.spec.mjs` 的 `pendingReload` 期望 true 实得 false。先加 `waitSyncIdle()` 等并发锁后，新 run `50596184559` 仍在同一断言失败。
- **判据**：`pendingReload` 之外的阅读头/水位/词元/transform/following/playing 全过，说明 r185 产品修复没回归。问题在测试把「同步回写后的刷新契约」和完整 `syncScripts()` 绑在一起：CI 下 Pro 权威态、initData、网络 stub、并发锁任一变化都会让 `syncScripts()` 早退或异常，不执行 `refreshEditorAfterCloudSync()`。
- **修法**：只改 E2E。直接调用 `refreshEditorAfterCloudSync()` 驱动被测契约；`syncScripts()` 是否正确调用该 helper 交给 `verify-ios-editor.mjs` 的 r185 静态守卫。保留 `waitSyncIdle()` 作为启动跟随前的稳定性保护。
- **验证与复用**：本地针对性 6/6、全量门禁通过（守卫 524/524、E2E 222/222、Node 223/223、Worker smoke 18/18、i18n 65/65）；提交 `9e9f7ba` 双推后 GitHub Actions run `50599873243` 已 success，本地/GitHub/Gitee HEAD 三端一致。之后文档提交 `ee7e50f` 又遇 run `50601781758` 假红：同一用例的 `floor` 断言实得 0，因夹具依赖 rAF 抬高水位而未显式设置；提交 `2ca07d5` 显式 `voiceHeadFloor = readHeadContentY` 后 run `50604373751` success。跨项目判据见手册 §8.149：行为测试只驱动被测契约本身，夹具必须显式建立全部被测状态，网络、账号、并发锁等外部环节分别用静态守卫或独立用例覆盖。
- **红线**：本轮不改产品代码、不动价格/收银台/Worker/视频导出/Pro 门禁/DOM id/i18n/按钮顺序/Telegram 内测入口；只修测试稳定性与跨项目文档。

### 9.29 r187：关机重启后八类症状——三条独立破坏链，不是 r185 没修干净（2026-12-20）

- **项目线**：r185 修完云同步换稿后，用户又给视频 `1f04b772…mp4`（65.5s、207 字重复稿）。关机重启后首次跟随同时出现加速、光标消失、空白、有字无光标、停读仍前进、排版突变、文字上移无光标、末尾跳位弹卡八类症状。逐帧取证与状态回放后确认是**三条独立链叠加**，不是同一个副作用。
- **三条链**：①`setPlaying()` 暂停分支仍写 `scrollTop`，`applyPrompterStyle()` 暂停时把 transform 归零；`voiceSilenceCheck` 与 VAD/ASR 反复切播放态 → `scrollTop=offset` 与 `transform=-offset` 同时存在 → 文稿被推离视口。②VAD 关断门限低于重启后 AGC 重收敛的噪声底，VAD 卡在发声态，`voiceVoicedMs` 持续充电，撞上 r184 为重复稿放宽的 95% 外推上限 → 加速与提前弹卡。③末尾残留保护只回退阅读头、不回退单向水位栅栏 → 下一帧被拉回，形成跳位。
- **修法**：位移改成会话内单一真源（transform 恒为 -offset、setPlaying 两分支都不碰 scrollTop）；VAD 关断门限抽成 `voiceVadGateOffFor()` 并显式高于噪声底，新增 ASR 停更 8s 强制关断；末尾回退抽成 `rollbackVoiceHeadAtEnd()`，阅读头和水位成对更新。
- **证据链**：Edge 抽帧 + 分段拼图（`output/r187-montage-range.cjs`）、行为回放 `output/r187-replay.cjs`（修复前双写 600+600、噪声下 voicedMs 12000、末尾 1864↔1863 震荡；修复后位移恒 -600、voicedMs 0、水位同步）、静态守卫 529/529、新增 `e2e/r187-voice-stability.spec.mjs` 4 条（`--repeat-each=3` 12/12）；全量门禁 Node 223/223、i18n 65/65、Worker smoke 18/18、E2E 226/226 全绿。
- **对 Google Play 版的复用提醒**：①同一位移不要两套坐标系都写，尤其播放/暂停这种高频切换入口要集中约束；②VAD 关断门限必须高于噪声底，并为「识别长期无结果」设硬兜底，否则设备重启后 AGC 重收敛会制造无穷外推；③单向水位栅栏与阅读头是成对状态，任何回退都要同步放低水位；④回归矩阵要同时覆盖「播放态反复切换 + 恒定噪声 + 末尾进度未达门槛」，单独测任一项都发现不了本轮 bug。
- **红线**：只改 `index.html` 位移/播放态切换、VAD 门限与末尾回退，以及守卫/E2E/i18n 契约/文档；价格、收银台、Worker、视频导出、Pro 门禁、DOM id/i18n/按钮顺序、Telegram 内测入口均未改。

### 9.30 r188：重复稿四类症状——加速/减速是速率 EMA 抖动，不弹卡是完成判定缺时间轴出口（2026-12-20）

- **项目线**：r187 修完位移双写后，用户又给视频 `fac9ccf17…mp4`（89.4s、207 字重复稿「云同步1」×52）。这次症状换了一批：①朗读中间光标加速；②朗读中间光标减速；③读完不弹完成卡；④中途重新排版。逐帧取证确认这不是 r187 的位移双写复发，而是**速率抖动 + 完成判定缺发声时长出口**两条新链。
- **两条链**：①`voiceVadStep()` 的 `rate` 来自实测语速 EMA `voiceMeasuredPxPerVs`；重复稿下 `voiceLocateInScript` 模糊匹配时而锚到下一组「云同步1」（`dPx>0` 冲高 inst）、时而停同组（`dPx=0`），EMA 在 natural×1.0~1.25 摆动，叠加 1.5 倍锚点追赶 → 光标忽快忽慢，`offset`/`transform` 位移随之抖动 → 文稿滚动速度不均，视觉「重新排版」。②完成判定 `asrReadEnd`(progress≥0.92) 与 `vadFinished`(head≥endY-0.5) 在重复稿下双双失灵：`voiceCloudAnchorIdx` 单调推进的 progress 卡在 0.85~0.92，`voiceAnchorY` 到不了 endY，`targetY` 被 `baseY+leadCap` 钳住 → 光标停末尾附近却不弹卡。
- **修法**：①会话级平滑速率 `voiceSmoothedRate`，每帧最多向目标 rate 挪 ±20%，随会话重置清零；②「发声时长耗尽」安全出口：`voiceVoicedMs ≥ (endY/naturalRate)×1.15` 且 progress≥0.85 即判读完，不再要求静音 1.2s。
- **证据链**：Node MP4 box 解析 + Edge 抽帧（30s 稀疏/33s 变密/89s 无卡片）+ 锚定语速纯逻辑模拟 `output/r188-anchor-sim.cjs`（rate 21.6↔27px/s 摆动 ±25%）；静态守卫 532/532（新增 3 条 r188 契约）；新增 `e2e/r188-voice-pacing.spec.mjs` 4 条；i18n 65/65（round25 完成判定断言随 `!voicedExhausted` 语义更新）。
- **对 Google Play 版的复用提醒**：①驱动光标的速率若来自实测语速 EMA，重复/同义反复文本会让锚点位移 `dPx` 在 0 与大步间交替、EMA 摆动叠加追赶倍率必然忽快忽慢——加会话级平滑或直接以自然语速为锚做有界微调；②「读完」判定不能只依赖 ASR 文字进度或光标像素位置（重复稿下都会卡），必须有一条基于发声时长耗尽的时间轴出口，门限 >1.0 留尾音余量；③「重新排版/排版突变」先分清是「真布局参数变了」还是「位移/滚动速度变了导致视觉密度变化」，后者查驱动位移的速率是否抖动，别误入字号/测量/补白的排查盲区。
- **红线**：只改 `index.html` 的 `voiceVadStep` 速率平滑与 `loop` 完成判定，以及守卫/E2E/i18n 契约/文档；价格、收银台、Worker、视频导出、Pro 门禁、DOM id/i18n/按钮顺序、Telegram 内测入口均未改。

### 9.31 r189：中途突然停止——r187 的 VAD 卡死兜底把「ASR 停更」误当成「VAD 卡死」（2026-12-21）

- **项目线**：r188 修完加速/减速/不弹卡后，用户又给视频 `b88a18f3…mp4`（33.2s、重复稿「云同步1」×52）。这次是**中途突然停止**：约 15 行处光标冻住不再前进，用户仍在朗读。逐帧 + 行为级回放确认根因不在速率/完成判定，而在 r187 自己埋下的兜底。
- **链**：r187 为防「噪声把 VAD 卡死在发声态」加了 `voiceVadAsrStuck()`——判据是「ASR 停更 8 秒仍报在发声」。但「ASR 停更」≠「VAD 卡死」：ASR 停更也可能是网络抖动 / Whisper 去重 / 服务端限流，此时用户声带仍在振动、电平是真实人声。误关断连锁：`voiceVadOn=false` → `stillSpeaking=false` → `extrapCapSec` 从会话级 180 退回 `VOICE_CLOUD_EXTRAP_MAX_SEC(7)` → `voicedSec` 封顶 7s → `targetY=baseY+7×rate` 冻住 → 光标停在 progress≈0.3（约 15 行）。
- **修法**：`voiceVadAsrStuck()` 增加「真实人声豁免」——只有 ASR 停更【且】最近 900ms 内没有「明显高于噪声底」的电平（`voiceAudioLoudAt` 陈旧）才判卡死关断。真噪声卡死时电平≈噪声底、`voiceAudioLoudAt` 必然陈旧；真人声时它每帧刷新、永不触发。
- **证据链**：MP4 box 解析 + Edge 抽帧（6s→22s 光标逐帧前进、24s 起冻住）+ 行为级回放 `output/r189-replay3.cjs`（修复前 head 从 batch7 冻结在 856px，修复后持续 574→1219px 推进）；静态守卫 532/532（r187 VAD 卡死守卫语义更新）；新增 `e2e/r189-voice-stop.spec.mjs` 3 条；i18n 65/65。
- **对 Google Play 版的复用提醒**：①任何「兜底/看门狗」都要在误杀和漏杀间权衡——用「A 停更」当「B 卡死」的判据时，A 停更必须能排除「B 仍在正常工作的证据」，否则网络抖动就会误关 B；②「卡死」判据要双条件：主信号（ASR）停更 + 备信号（电平）也静默，二者同时成立才是真卡死；③单条件兜底看似安全，真实网络环境必然误伤——回归矩阵必须包含「ASR 断流但用户仍在发声」这一侧，不能只测「噪声卡死」一侧；④中途冻结类 bug 优先查「外推封顶/栅栏」层，看是不是某个安全网把推进钳住了（本例 `extrapCapSec` 从 180 退回 7s），而不是直接怀疑语速公式。
- **红线**：只改 `index.html` 的 `voiceVadAsrStuck` 判据与守卫/E2E/文档；价格、收银台、Worker、视频导出、Pro 门禁、DOM id/i18n/按钮顺序、Telegram 内测入口均未改。

### 9.32 r190：停顿后光标停住——锚点回退时发声时刻被错误推进，位置与时间轴成对状态脱节（2026-12-21）

- **项目线**：r189 修完「ASR 停更误关 VAD」后，用户又给视频 `e5a09905…mp4`（31.2s、重复稿「云同步1」×52）。这次是**停顿后停住**：朗读中途有一次停顿，重新开口后光标停在约第 7 行不再前进。逐帧确认光标在 15~19s 间反复回退震荡（第 1 行↔第 2 行），23s 起彻底停住。
- **链**：`voiceAnchorVoicedMs = atVoiced` 无条件更新。重复稿下 Whisper 去重/错字把 `progress` 钉在同一位，`voiceAnchorY` 被 `Math.max` 保护不后退（正确），但 `voiceAnchorVoicedMs` 仍被推到最新发声时刻 → `voiceVadStep` 里 `voicedSec = (voiceVoicedMs - voiceAnchorVoicedMs)/1000` 恒为 0 → `targetY = baseY + 0×rate = voiceAnchorY`，光标被永久钉在锚点。停顿是触发点：停顿前锚点正常前进（位置与发声时刻同步），停顿后重新开口 ASR 去重导致锚点回退，发声时刻被错误推进就把外推掐死。注释（二十二轮）写「位置不动、只推进发声时刻即可：外推仍会继续」——意图与实现相反。
- **修法**：位置与发声时刻成对推进。只有 `yNew > voiceAnchorY + 0.5`（锚点位置真正前进）才更新 `voiceAnchorVoicedMs`；回退时两者都保持旧值，外推按「旧锚点发声时刻」继续正确推进。`voiceAnchorY = Math.max(...)` 仍保留。
- **证据链**：MP4 box 解析（duration 31167ms）+ Edge 每 1s 密集抽帧 + 行为级回放 `output/r190-replay2.cjs`（修复前 `voiceAnchorVoicedMs` 从 8000 推到 16000、head 冻结 287px）与 `output/r190-verify-fix.cjs`（修复后 head 持续 448→610px）；静态守卫 533/533；新增 `e2e/r190-voice-pause.spec.mjs` 2 条；i18n 65/65。
- **对 Google Play 版的复用提醒**：①「位置」与「发声时刻」这类成对状态，任何「只增不减」栅栏都必须成对施加——只保护位置不保护发声时刻，回退场景下两者脱节就会让「位置 - 发声时刻」的差恒为 0，外推/速率计算被静默掐死；②重复稿/同义反复文本是「锚点回退」高发场景，凡涉及「按锚点位移 ÷ 发声时长」算速度的模型，回归矩阵必须包含「停顿 + 重复稿锚点回退」组合，单测正常文本或单测停顿都漏掉；③注释写的设计意图必须与实现一致——本例注释说「外推仍会继续」但实现把外推掐死了；④「中途停止 + 之前有个停顿」是强信号：先查「停顿期间/之后」某个状态量（发声时长、锚点时刻、外推基准）是否被错误推进或冻结，再查语速公式。
- **红线**：只改 `index.html` 的 `voiceAnchorVoicedMs` 更新条件与守卫/i18n 契约/E2E/文档；价格、收银台、Worker、视频导出、Pro 门禁、DOM id/i18n/按钮顺序、Telegram 内测入口均未改。

### 9.33 r191：停顿后恢复光标 1/5 速——锚点「微前进」时发声时刻被全量推进，成对推进还需「按比例」（2026-12-21）

- **项目线**：r190 修完「回退时不推进发声时刻」后，用户又给视频 `1713978b…mp4`（48.9s、重复稿「云同步1」×52）。这次是**停顿后恢复但慢 1/5 速**：①某一处光标停顿；②停顿约 6/7 秒后光标开始移动，速度只有正常的 1/5。整段 48.9s 里 207 字稿只滚到第 2~3 行。
- **链**：r190 的「成对推进」只防了「回退」（`yNew <= voiceAnchorY` 不更新发声时刻），没防「微前进」。重复稿去重让 `progress` 每片只前进 1~2px，越过 0.5px 阈值仍算 `yAdvanced=true`，于是 `voiceAnchorVoicedMs = atVoiced` 把发声时刻【全量】推到「切片结束的累计发声时长」，而位置只动 1px → `voicedSec` 变负 clamp 0 → 外推被反复掐死，光标只能靠「每片 1px」的锚点微前进爬行，实际速度 ≈ natural 的 1/5。
- **修法**：发声时刻只前进「位置前进量对应的发声时长」= `dPxAdv / rate`（`rateRef` 取实测语速，缺省自然语速），最多到 `atVoiced`。位置真前进自然逼近 atVoiced；微前进时发声时刻也只微前进，`voicedSec` 不再被清 0。
- **证据链**：MP4 box 解析（`ftyp`/`hvc1` → Edge 解码）+ 每 1s 密集抽帧 `output/r191-extract-frames.cjs`（锁定「10~26s 停顿 + 26~48s 慢速」）+ 行为级回放 `output/r191-replay2.cjs`（修复前 `voiceAnchorVoicedMs` 从 8000 跳到 18000/22000/26000、head 冻结 456px）与 `output/r191-verify-fix.cjs`（修复后只按 dPx/rate≈25ms 微推进、head 以 natural 40px/s 持续 626→787→942px）；静态守卫 533/533；新增 `e2e/r191-voice-pause.spec.mjs` 1 条；i18n 65/65。
- **对 Google Play 版的复用提醒**：①**成对状态的推进必须按同一量纲成比例**——不能一个按物理量（像素）前进、另一个按墙钟/切片时长全量跳，两者量纲脱节才让「位置-发声时刻」差被打成负；②**「回退」和「微前进」是两个不同陷阱**：r190 防了回退，但「前进 1px」仍触发全量跳——阈值保护（0.5px）拦不住「假前进」，必须用「前进量对应的时长」换算，而不是「是否前进」的布尔判断；③**重复稿是「微前进」高发场景**：去重让 progress 每片只 +1~2px，`dPx/dVoiced` 被压成极小值，任何依赖「锚点位移 ÷ 发声时长」的速度模型都会被拖慢；④**「速度只有 1/N」先查外推是否被反复清零**——本例不是 rate 变小（rate 被 `VOICE_RATE_ADJ_MIN=1.0` 保护），而是 `voicedSec` 被锚点微前进反复清零；⑤**行为级回放要复刻真实累计语义**——r190 验证脚本里 `voiceVoicedMs = atVoiced` 掩盖了「VAD 电平累计」与「切片 atVoicedMs」的时间轴脱节，本次回放改回真实累计语义才复现。
- **红线**：只改 `index.html` 的 `voiceAnchorVoicedMs` 更新逻辑（成对推进 → 按比例推进）与守卫/i18n 契约/E2E/文档；价格、收银台、Worker、视频导出、Pro 门禁、DOM id/i18n/按钮顺序、Telegram 内测入口均未改。

### 9.34 r192：停顿后移动两行停止——根因是 r191 修复「只提交未部署」（2026-12-21）

- **项目线**：r191 修完「按比例成对推进」后，用户又给视频 `9e1513589e4a8a8f36a977737a768049.mp4`（40.4s、重复稿「云同步1」×52）。这次是**停顿 2/3 秒后恢复、移动两行就停止**：整段 40.4s 光标始终在第 1~2 行徘徊，从未超过第 2 行。
- **链**：不是代码 bug，是**部署遗漏**。r191 修复提交了 git（7c94965）但从未执行 `wrangler pages deploy`，线上 Production/main 一直停在 r190（cdc2329），用户真机测的是 r190 旧版。铁证：deployment list 里 7c94965 此前不存在；本地 index.html 含 `dPxAdv/rateRef` 但 `output/pages-deploy/dist/index.html`（旧）不含该标记、仍是 r190 的 `if(yAdvanced) voiceAnchorVoicedMs=atVoiced`；行为级回放 r192-verify-short-pause.cjs 证明 r191 代码对「短停顿 2.5s + 恢复」head 持续 615→1309 不停止。
- **修法**：`cp index.html output/pages-deploy/dist/index.html`（SHA-256 8368b8db… 与本地一致）→ `wrangler pages deploy dist --project-name teleprompter --branch main` → 专属域 e7dd03a9.teleprompter-49y.pages.dev，deployment list 首行=7c94965；curl 线上 869271 字节含 `dPxAdv/rateRef`、SHA-256 与本地一致。
- **对 Google Play 版的复用提醒**：①**「提交 git」≠「已上线」**——修复类 bug 的完成判据必须包含「部署 + 线上核验」，不能停在「代码提交、测试全绿」；②**线上核验可靠判据是 `deployment list` 的 Production/main 首行 commit 是否等于本次 commit**，配合线上 curl 特征字符串/全字节哈希比对，比死等全字节下载（跨境常超时）可靠；③**收尾清单固定**：改代码 → 守卫/i18n/E2E → 提交+双推 → `cp index.html output/pages-deploy/dist/index.html` → `wrangler pages deploy` → `deployment list` 首行=本次 commit → 线上 curl 特征/哈希比对，缺一步都算未完成；④**用户反复报「同一类症状」时先怀疑「上次修复是否真上线」再怀疑代码**——r190/r191/r192 三轮连续报「停顿后停住/慢速/停止」，前两轮是真 bug、第三轮是部署遗漏，方向完全不同。

### 9.35 r193：停顿后移动两行停止四次复现终根治——去重判据按「文本 indexOf」误伤重复稿（2026-12-21）

- **项目线**：r190/r191/r192 之后第四次复现同一症状（视频 `268923ebab785f8c1ca4bea596cf3391.mp4`，35.1s、重复稿「云同步1」×52）。整段 35.1s 光标始终在第 1~2 行徘徊，从未超过第 2 行。
- **链（前三次都没摸到的真根因，在去重判据、不在推进方式）**：`index.html` onstop 回调的十七轮去重判据 `if (addText && voiceCloudText.indexOf(addText) < 0)` 用「文本字符串是否已在累计文本里」判定重复。重复稿下每片 ASR 识别出的「云同步1」字符串上都已存在 → 全部丢弃 → voiceCloudText（snapshot）永远冻结在开头 → voiceLocateInScript 尾部 anchor 永远是开头几个字 → progress 恒 0.077 → voiceAnchorY≈144px 永不前进 → voiceAnchorVoicedMs 也不推进（r190/r191 的成对/按比例推进因锚点不动而无从生效）→ leadCap=0.35 把 targetY 钉死在 144+652=796px（约第 6 行）→ 光标到 796px 后停住。
- **修法**：去重判据改为「本片有真实发声 OR 文本新」的双条件——新增 `voiceCloudPrevVoicedMs`，判据 `if (addText && (atVoicedMs > voiceCloudPrevVoicedMs + 150 || voiceCloudText.indexOf(addText) < 0))`，每片结束更新 `voiceCloudPrevVoicedMs = atVoicedMs`，三处重置点清零。双条件：①有发声无条件累计（重复稿 52 片全收）；②无发声但文本新也累计（兼容无 VAD 降级）；只有「无发声且文本重复」才丢（静音片重复输出）。回放验证 head 单调到 1864px=endY。
- **对 Google Play / iOS 版的复用提醒**：①**去重判据必须基于「本片是否新增信息」的物理事实，不能用「字符串是否已出现」**——重复内容（重复稿/歌词/口诀/经文）下字符串判据必然误伤全部合法新增；②**「内容重复」与「是否真的发声」是两件事，要 OR 组合而非二选一**：静音片重复输出=无发声+文本重复（丢），重复稿合法新增=有发声+文本重复（收），无 VAD 但读到新内容=无发声+文本新（收）；③**连续多轮修同一症状却每次只改「推进方式/部署」，要怀疑根因在上游数据生成环节**——本例前三轮都改 voiceAnchorVoicedMs 推进，但锚点数据（voiceCloudText）就没正确累计，推进再对也无米下锅；④**改去重判据要跑全套既有 E2E 而非只跑新增用例**——单条件（只按发声时长）会误伤「mock 不模拟发声」的既有 ASR 用例，双条件 OR 才同时兼容真机与测试；⑤三平台共用同一份 voiceCloudText 累计逻辑，此修复同步生效。

### 9.36 r194：光标快于语速 + 停读后继续移动 1~2 秒——倍率相乘超速、hold 尾音写高只增栅栏（2026-12-21）

- **项目线**：视频 `9b262ca4e89b3135fb6a44a5055051fa.mp4`（86.6s、avc1、佛经长稿）。r193 上线后「停顿后停止」基本解决，新发现两个现象：光标有时明显快于语速；朗读人停后光标仍继续快速移动 1~2 秒。像素追踪高亮框受拍屏角度/反光干扰失败，改用行为级回放（真实 `voiceVadStep` + mock Date.now + 60fps + 120ms 电平累计）拿到确定性数值。
- **链一（超速）**：`rate * mul * dt` 中 `rate` 已被实测语速顶到 natural×1.25，ASR 突发积压触发 `anchorAhead` 时 `mul=1.5`，相乘 1.875×natural（回放实测 87.2px/s vs natural 46.5px/s）。曾怀疑「迟到 ASR 定位超前」，回放证明正常重叠只超前约 1.4%，排除。
- **链二（停后继续走）**：写高只增栅栏 `voiceVadTargetY` 判据是 `speaking`，它包含 320ms hold 尾音窗口；停读后 hold 仍给 `voiceVoicedMs` 充电 → voicedSec 增长 → 外推虚高目标写进只增栅栏，叠加迟到 ASR evidence 窗口，实测停读 2s 多走 1.5 字。
- **修法**：① `dtClamped` + `stepCap = natural * VOICE_RATE_ADJ_MAX * dtClamped`，发声追赶/静音补钉两处都夹上限；②栅栏写高只认 `confirmingVoice = voiceVadOn || (!voiceVadEverOn && evidence)` 且 `sinceLoud <= VOICE_AUDIO_QUIET_MS`，否则冻结；hold 退回只做发声时长累计。回放验证速度 1.87×→1.25×，停读 2s 多走 1.5 字→0.4 字，恢复朗读继续前进 569px。
- **对 Google Play / iOS 版的复用提醒**：①**多个倍率同源时取上限不要相乘**——实测语速与追赶倍率来自同一段发声，相乘会叠出没设计过的速度；所有自适应/追赶路径都要有对物理基准的绝对硬上限；②**hold/尾音窗口只能防断档，不能当「仍在发声」的证据**——确认真实发声要用实时电平，或 VAD 从未响过时的 ASR 兜底；③**只增栅栏的写入条件必须比读取条件更严**，写高就回不去，宁可漏写不错写；④**「光标动得快/停不下来」优先做行为级回放而非像素追踪**——拍屏角度、反光、压缩会造成颜色检测假阳性；⑤**收紧判据要同步升级旧契约断言**，不要让测试把代码拽回旧语义；⑥三平台共用同一份 `voiceVadStep`，此修复同步生效。

### 9.37 r195：慢速朗读光标快于语速 35 秒后明显——语速下限硬钉 270 字/分（2026-12-22）

- **项目线**：用户复测 r194 后反馈「快于语速还会发生，尤其 35 秒后」，同一段 86.6s 佛经长稿视频（13967 字）。抽帧：10s 开头、35s 约 100 字、65s 约 230 字，高亮持续超前。
- **链**：`VOICE_RATE_ADJ_MIN=1.0` 把 rate 硬钉在 ≥natural=4.5 字/秒（270 字/分），而速度条 1×=185 字/分、用户实际读佛经约 3 字/秒（180 字/分）→ 光标系统性快 46%，偏差随时长累积，35 秒后肉眼可见 2~3 行。r194 只加 1.25× 上限没动下限，故依旧。
- **取证**：86 秒行为级回放（`output/r194-long.cjs`，mock 时钟 + 60fps + 真实 `voiceVadStep`，3 字/秒用户 + 每 4s ASR 一片）。修复前 head 稳定领先 5~9 字、rateX 全程 1.0；下限临时改 0.6 后偏差收敛到 -0.4 字、rateX=0.67（真实语速/natural）。**前几轮漏检原因**：r194 回放用 cps=4.5 恰好等于 natural，夹具与基准同值造成假阴性。
- **修法**：下限 1.0 → 0.6（162 字/分），上限仍 1.25×；i18n 第 44/53 项断言同步更新。验证：3 字/秒 35~70 秒偏差 ≤0.5 字，5 字/秒偏差 ≤1 字；守卫 540/540，r195 E2E 2 条，语音回归 9 条，全套门禁全绿。
- **对 Google Play / iOS 版的复用提醒**：①**「速度不对」先查上下限绝对值是否与产品其他基准一致**——语音跟随 270 字/分 vs 速度条 185 字/分并存时，下限会把慢速用户整段拉快；②**行为回放的用户语速不能取等于实现基准的值**，必须覆盖慢于/等于/快于基准三档，同值夹具会掩盖整类偏差；③**「N 秒后才明显」通常是累积偏差而非突变**，稳态速度差几十秒后就是几行，别只测前 10 秒；④**加上限时别忘了下限**——只修相乘超速会漏掉反向的下限偏差；⑤三平台共用同一份语速常量，此修正同步生效。

### 9.38 r196：长时间朗读光标越跑越快——实测语速下夹限破坏锚点时间轴自校正（2026-12-22）

- **项目线**：用户新真机视频 85.7s 佛经长稿，35~40s 正常、1 分钟后光标明显快于朗读。抽帧：35s 约 65 字、80s 约 300 字，中后段速度从 2 字/秒爬到 4 字/秒。
- **链**：`voiceMeasuredPxPerVs` 下夹限 `natural*0.5` 把慢稿实测抬到 ≥2.25 字/秒 → 锚点发声时刻按 `dPx/rateRef` 推进不足 → `voicedSec` 信用每片残留、持续累积（12.7s）→ `targetY=baseY+voicedSec×rate` 越跑越前；同时 `VOICE_RATE_ADJ_MIN=0.6×natural`（2.7 字/秒）仍高于真实 1.5~2 字/秒。r195 只降了后者、没碰前者。
- **取证**：`output/r196-long-real.cjs` 直接调用真实 `voiceOnResult` + `voiceVadStep`（不复刻），1600 个互异汉字保证尾锚唯一，mock 时钟 60fps 跑 85 秒，覆盖 1.5/2/3/4.5/6 字/秒。修复前 2 字/秒 lead +7.8→+30.8 字、rateX 恒 0.6。隔离实验证明两处夹限缺一不可：只降①仍恒快 32%，只降②仍领先 24 字。
- **修法**：`VOICE_RATE_ADJ_MIN` 0.6→0.2；实测语速下夹限 `natural*0.5`→`natural*0.2`；上限 1.25× 不变。验证：1.5/2/3/4.5 字/秒 35/60/80 秒偏差均 ≤1 字；守卫 541/541；`e2e/r196-voice-drift.spec.mjs` 2 条；语音回归 11 条；全套门禁全绿。
- **对 Google Play / iOS 版的复用提醒**：①**反馈环里的夹限会破坏自校正**——看似只限速的下夹限，实际让「锚点发声时刻按位移推进」的闭环每片残留误差，长时间累积成肉眼可见的超前；②**「N 秒后才明显」先查单调增长的差值/信用/欠账状态**，不要只盯瞬时速度；③**回放语速必须覆盖低于夹限的档位**，只测等于/高于基准会漏掉整类 bug；④**回放要调用真实入口函数**，复刻实现会与代码分叉，本轮改真实 `voiceOnResult` 后才确认夹具可信；⑤**长稿夹具的 16 字尾锚必须唯一**，否则定位误锚制造假的锚点跳跃；⑥三平台共用同一份语音跟随实现，此修复同步生效。

### 9.39 r197：重复句稿光标越跑越快 + 按钮错乱——夹具的"唯一性简化"恰是 bug 触发条件（2026-12-22）

- **项目线**：Telegram Mini App 提词器，语音跟随（云端 Whisper）+ 录制导出。两份真机视频：`065c7bd8…mp4`（89.9s，r196 后仍 1 分钟快于朗读）、`ea4d40f8…mp4`（111.7s，按钮错乱）。
- **链1（光标超前）**：`voiceLocateInScript` 尾部 16 字模糊匹配（容忍 25%）在佛经重复句（「善哉善哉」×N）下把本片新增 8 字的快照锚到下一段重复句开头（读 12 字 → `loc.idx=88`）；`voiceCloudAnchorIdx` 单调只增 → 每片提前一整段 → 95 秒领先 326 字、rate 钉死 1.25×。r194~r196 回放全用互异汉字保证尾锚唯一，把这类误锚当夹具噪声避开了——r196 手册还写"尾锚必须唯一否则误锚"，而真机佛经就是重复句。
- **链2（按钮错乱）**：编辑条 8 胶囊横向滚动，窄屏下「完成」被挤到 x≈881px（视口 390）完全点不到 → 误触语音跟随/录制入口；录制面板 header 非 sticky，关闭按钮滚出视口，且 `closeDetail()` 只隐藏面板不中止录制 → "关不掉"。
- **修法**：①`voiceOnResult` 用累计识别字数进度兜底模糊匹配（偏离 >24 字即改用字数进度）；②`#btnQuickDone` sticky 钉右端；③录制面板 关闭按钮加大热区 + `closeDetail()` 在录制中走 `abort('user_cancelled')` 真中止 + 点遮罩可关。
- **验证**：重复稿 95 秒偏差 +326 → -0.3 字；互异字稿 1.5~4.5 字/秒 ≤1 字；完成按钮 x 881.6 → 292 且命中自身；录制关闭 display=none；守卫 546/546；`e2e/r197-voice-repeat.spec.mjs` 3 条；语音回归 r190~r197；全套门禁全绿。
- **对 Google Play / iOS 版的复用提醒**：①**夹具为稳定做的简化（唯一尾锚/均匀语速/理想 VAD）可能正是真机 bug 的触发条件**——必须至少留一组"反简化"用例覆盖重复/不均匀形态，别把测试假设当产品前提；②**模糊匹配在重复内容上必然锚到下一段**，单调只增的锚点一旦跳错就永久污染，要有独立于匹配结果的物理护栏（本例：已识别字数进度）；③**"已读字数"比"文本匹配位置"更可靠**——ASR 只漏字不会凭空造字，字数进度单调且抗重复；④**横滚容器里的主操作按钮必须 sticky**，否则窄屏被挤出视口，表现为"点了没反应/误触其它按钮"，排查要用 `getBoundingClientRect` + `elementFromPoint` 而非只看 DOM；⑤**"关闭面板"不等于"中止功能"**——含摄像头/上传/异步任务的面板，关闭必须真停流+作废会话+掐断请求，只改 `display:none` 会被当成关不掉；⑥三平台共用语音跟随与录制模块，此修复同步生效。


### 9.40 r198：设备重启后长稿重复输出光标两次加速——护栏的字数基准被 ASR 重复输出撑高（2026-12-22）

- **项目线**：Telegram Mini App 提词器，语音跟随（云端 Whisper）。真机视频 `f85a29e85583044f22f3ebc0af34926a.mp4`（约 100s，13957 字佛经重复稿，iPhone 关机重启后重测）：约 1 分钟与 1:25 两次光标加速。r197 刚修重复句稿越跑越快，重启后复发。
- **根因**：r197 的误锚兜底 `charProg = normNow.length/srcLenGuard` 用 `Math.abs(loc.progress - charProg) > 24` 双向偏离都回拉，假设「累计识别文本长度 = 真实朗读字数」。真机 Whisper 在长佛经稿上会**重复输出**同一句，`voiceCloudText` 被撑高 → `charProg` 虚高；此时 loc 定位本身正确，却被虚高字数进度覆盖 → 锚点推到朗读位置之后、越跑越快。重启后 ASR 状态重置、重复输出模式变化，触发条件重新成立。
- **对照实验定位**（`output/r198-diagnose.cjs` 等）：干净 snapshot（MODE A）与每片重复输出 60%（MODE B）对跑。原版 MODE B 45s +58 字、85s +105 字、rateX 两次顶 1.25×（两次加速）；禁用兜底 → MODE B 回正 −4.3 字但 MODE A 误锚复发 +264 字（兜底不能删）；min/物理进度两方案各坏一场景。关键洞察：两场景可用**方向**区分——误锚是 loc 超前 charProg（正偏离），重复输出是 loc 落后（负偏离），`Math.abs` 抹掉方向才互相伤害。
- **修法**：`jumpChars = Math.abs(loc.progress - charProg)` → `(loc.progress - charProg)` 单边判据，只在 loc 超前 24 字时回拉，loc 落后时保留正确定位。一处字符级改动 + 注释。
- **验证**：MODE A ≤3.5 字（r197 不回归）、MODE B 稳定 −4.3 字不加速、rateX 稳态 0.56；守卫 547/547（禁回退 abs）；`e2e/r198-voice-repeat-output.spec.mjs` 2 条；语音回归 r190~r198；全套门禁全绿。
- **对 Google Play / iOS 版的复用提醒**：①**双向偏离判据（abs）在"两个候选各自会在不同场景失效"时是陷阱**——按方向拆成单边，只拦已知出错那一侧；②**护栏的输入也可能被污染**——用"累计文本长度"当前进基准，必须问它在异常输入（重复输出/幻觉）下是否仍可信；③**"重启后复发"常是新会话里触发条件重新成立**，先查触发条件而非持久化状态；④**对照实验（分别禁用/替换候选）是定位"两个候选谁错"的最快路径**，胜过读代码猜测；⑤**行为回放要覆盖护栏自身的失效场景**——r197 E2E 用干净 snapshot，恰是 charProg 可信场景，天然漏测重复输出；⑥三平台共用语音跟随模块，此修复同步生效。

### 9.41 r199：重启后长时朗读速度往复波动——速率测量的自引用环与跨停顿碎片样本（2026-12-22）

- **场景**：Telegram Mini App 语音跟随，圆觉经 13958 字长稿，iPhone 关机重启后连续朗读 >2 分钟。用户体感「先慢 → 约 1 分钟突然快 → 又慢 → 约 1 分半再快」。
- **与 r198 的区别**：r198 是**单调超前**（护栏基准被 ASR 重复输出撑高），r199 是**往复振荡**（速率估计本身在 0.55↔1.25 之间摆动）。两者根因不同层：r198 在「定位护栏」，r199 在「速率测量」。
- **根因**：`inst = dPx / dVoiced` 的分母 `atVoiced - voiceAnchorVoicedMs` 中，`voiceAnchorVoicedMs` 由上一轮估计按 `dPxAdv/rateRef` 合成推进 → **自引用环**。跨停顿的 ASR 片只新增 1 字却带 0.8s 分母 → inst 崩到 0.28×natural → EMA 0.88→0.55，光标 2.5 字/秒而用户 7.2 字/秒 → 欠账 28 字 → 积压锚点到达后 EMA 顶 1.25 上限 → 停读时倾泻 = 「突然加速」。
- **修法（三层）**：① **测量层**独立原始探针（`voiceRateProbeY / voiceRateProbeVoicedMs`，只存相邻两片 ASR 的原始位置与原始音频发声时刻）+ 最小样本跨度 1.5s 拒收碎片 + 探针只在跨满跨度时推进 + 两处新会话重置清零；② **锚点层**位置足额前进（≥应有量 60%）时 `voiceAnchorVoicedMs` 直接对齐 `atVoiced`，冲刷比例推进残差（dedup 微前进仍按比例，保 r190/r191）；③ **启动层**首锚点前外推上限单独收到 3s，防自然语速先验把光标顶到 +20 字后被只增栅栏钉死。保留 r194 硬上限与 r198 单边判据不变。
- **跨项目可复用的五条方法论**：
  1. **音频转录做 ground truth**：语音跟随类「快/慢」主观反馈，先用 ASR 转录拿到逐段时间戳，与讲稿对齐成「真实位置-时间」曲线，再与 UI 高亮位置相减 → 客观偏差曲线；转录还自动暴露停顿边界（本例 4.66s / 3.68s 两次），而用户的「加速」体感几乎总发生在停顿边界。
  2. **测量基准不得自引用**：凡 `估计 = f(上一轮估计合成的量)` 都是潜在振荡器。修法是给测量单独留一份**原始**基准，与驱动/外推用的合成量解耦。
  3. **拆环之后要补回「原来靠 bug 维持的不变量」**：本例解耦测量后，比例推进残差失去了「估计偏低时被意外冲刷」的隐性自愈，稳态下永不冲刷 → 恒定超前 5~6 字，直接让上一轮 r196/r197 的三条守卫回归。**改测量层必须同时审查依赖该测量的所有下游不变量**，否则修 A 引入 B。
  4. **坏样本要拒收不要平滑**：滑动窗口平均虽能压掉尖峰，但会钝化真实变化并制造反向误差（本例 8s 窗口引入 +25 字持续超前）。正确做法是设最小样本跨度，碎片拒收、估计保持上一个好值。
  5. **「启动段慢」先查先验自由奔跑**：首个真实锚点到达前，系统只能按先验速率外推。先验高于真实语速时会冲高，而「只增栅栏 / 单调 head」会把虚高位置锁死，导致随后长时间冻结——表象是「慢」，病因是「先冲太高」。修法是给**先验阶段**单独设紧外推上限，而不是调低先验速率（那会害了快用户）。
- **度量口径**：体感速度比用 **3~5s 滑动窗口**；1s 窗口会把 ASR 每 4s 批量落锚的固有粒度误报成加速。回归阈值须严于修复前实测值，确保回退必失败。本轮最终对照（原版→最终）：clean 5s [0.22,3.25]→[0.49,2.38]、最大落后 −28.6→−19.4、平均|偏差| 5.7→3.7、t=75 倍率 0.55→0.88、启动段最大|偏差| 15.2→8.0；dupe 5s [0.03,1.97]→[0.57,1.62]、平均|偏差| 10.4→7.9。
- **Android / iOS 落地注意**：Google Play 与 iOS 共用同一份 H5 与 `voiceOnResult`，本修复自动生效；iOS 若改用原生 SFSpeechRecognizer 分段回调，同样会产生跨停顿碎片，最小样本跨度、原始探针、足额对齐与先验阶段紧上限四条判据需照搬到原生桥接层。

### 9.42 r200：重启后 55s/61s 突快、60s 停顿 4~5 秒、105s 后变慢落后——云端定位误锚 + 欠账永不收敛（2026-12-22）

- **场景**：同一 13958 字长稿、iPhone 重启后朗读 162s，真机视频 `d87d2b4c156982fe8bd347691c078eb8.mp4`。三条体感同源：55s/61s 突快、89s 近最快（误锚塌 rate + 好锚点倾泻）；60s 停顿 4~5 秒（90~100s 冻结）；105s 后变慢落后（欠账不收敛）。
- **真实回放基线方法**：音轨逐 20ms RMS + 临时 Cloudflare Pages AI 探针逐片 Whisper 转写（41 片真实文本与延迟，含幻觉串与 31s 长延迟）+ AudioTranscribe 逐句真值 + 真实函数逐帧回放。**先跑 HEAD 基线留改前数字**（平均|偏差| 17.6 / 最大 49.1 / 冻结 142~150s / 5s 速度比 max 5.77 / 2s max 4.89），修完同口径对照（6.6 / 25.1 / 无冻结 / 3.23 / 2.30）。
- **根因**：① 云端定位用累计快照尾巴（混历史切片+Whisper 幻觉串），失败退 2~3 字短后缀 → 命中重复经文旧位置 → 锚点不前进/倒退，r199 探针据此测出假低速 → rate 塌陷；② `voiceVadStep` 长欠账时步长与目标同速增长，gap 守恒（20~45 字恒定落后）；③ `quietNow` 单帧瞬移钉锚点。
- **修法**：本片转写 `hintText` + 前向窗口 + LCS 局部对齐 + 最短 8 字锚 + 无锚返回空；`locTrusted` 门控样本/探针 + `loX` 夹限；`gap/3s` 收敛项**相加**且 `anchorCount>=3` 才生效，受 1.25× 硬上限约束；播放中禁单帧瞬移。
- **跨项目可复用**：
  1. **ASR 定位只用「本次新转写」**，不要用累计快照；累计文本在长时朗读必然混入历史与幻觉。
  2. **重复语料里宁可不锚也不要短锚**（<8 字无区分度），返回空让外推继续。
  3. **「持续落后」是收敛项缺失**：步长与目标同速时 gap 恒定；`gap/TAU` 必须相加进步长、再由同一硬上限封顶。
  4. **任何推进增强都要门控启动期**：早期口径未定，激进推进会把只增栅栏写高、回退即停顿（靠旧夹具抓回归）。
  5. **可回放的物理量驱动测试**（真实 RMS + 真实转写文本 + 真实延迟）比合成夹具可信，能直接复现用户描述的时间点。
### 9.43 r201：开机重启后启动慢 20 秒、45s 起越来越快、断点续读光标更快（2026-12-23）

- **根因**：① 重启后 AGC 未稳 → VAD 漏计 voicing（9s 只计 0.7s）→ 首锚点前 `voicedSec≈0` 且静音分支把先验外推覆写成 0 → 光标冻在「原文」十几秒（真机 2~10s 第 3 字 vs 真值 28 字）；② 断点续读跳段（6 处各 15~17 字）让 `dPx/dVoiced` 顶上限 → 语速钉高 → 越跑越前（46s +6 / 70s +15 / 96s +16 字）。
- **修法**：首锚点前「连续人声墙钟」兜底并保留静音分支下的外推（仍受 3s 上限）+ 静音分支 `targetY = max(voiceVadTargetY, baseY)` 由锚点拉动 + 跳段样本拒收（`natural×1.25×dVoiced + 8字`，只推探针）+ 夹限统一 1.25×natural。栅栏收回两版经回放证伪撤回。
- **关键数字**：lat0.6 档 meanAbs 8.6→8.5、冻结 5~13s→无、rateX 0.70~1.25→0.70~1.16；实测延迟档 9.4→10.8（跳段拒收成本），两档无冻结。
- **可复用教训**：回放夹具的事件模型（并发/排队）本身必须按真机校准，否则「补丁无效」是假象；自适应 VAD 的任何时间轴都要有墙钟兜底；静音分支不能把已算好的先验外推覆写掉；被数据证伪的方案要在代码里留撤回记录。

### 9.44 r202（2026-12-23）云端语音跟随：非朗读声与「还在不在读」的判别

iOS Mini App 的云端语音跟随里，「用户还在不在朗读」不能用电平判：真机实测停读后的呼吸声/键盘声 RMS 0.13~0.15，比朗读本身 0.09~0.13 还响。可复用的判别链：

1. **电平只用于起声，不用于停读判定**。起声要即时（单帧跳变即可），但「充电时间轴」与「刷新静音判据」必须要求持续性（≥2 帧），否则键盘敲击这类瞬态会让时间轴一直涨。
2. **停读判定用 ASR 内容**：本片转写为空 → 立刻停；非空但定位不到讲稿（幻觉/无关内容）→ 连续 2 片才停；有证据即恢复。判据必须落在**本片转写**上，不能落在「累计快照能否定位」上（快照不变时永远能定位）。
3. **盲态要同时停止充电**，否则重新开口时 `voicedSec` 会瞬间变成十几秒，目标直冲领先上限。
4. **语速样本要拒收跳段**：断点续读会让锚点一次性跨过没读的那十几字（真值排程实测 7 处各 11~19 字），`位移/发声时长` 被顶到上限。拒收阈值要比跟随上限更严（1.1×natural + 2 字，而不是 1.25× + 8 字）。
5. **离线回放要调用真机同一份函数**，不要复制判定逻辑 —— 复制会导致回放与真机不一致，进而把回放假象当成真机症状（r201 踩过）。

### 9.45 r204（2026-12-24）云端语音跟随：有界外推 + 采集时刻盲态

r202 用「本片转写」判停读后，真机仍残留三类问题：停读后静音中光标走 13~12 字、续读冻结 4~5s、127s 后连续朗读持续超前 8~20 字。可复用的判别与约束链：

1. **外推相对最新锚点自适应有界**：盲态/停读/静音/证据陈旧时收紧为 `≤2.5s 发声且 ≤12 字`，主动朗读且证据新鲜时保留 7s 吸收 ASR 切片+推理滞后；两者都不再退回「全文 35% / 会话 180s」这类在长稿上失效的兜底。硬压 2.5s 经全量回放证伪（快速朗读落后 18 字、补账速度比 4.76）。「连续朗读 >4s」是放大器而非充分条件，触发需要叠加长停顿信用与 ASR 锚点滞后。
2. **空转写必须进入结果处理**：Whisper 返回空串也是一条「没在朗读」的证据，不能 `if (text)` 跳过；累计快照不变时不会污染锚点/语速。
3. **盲态按音频采集时刻判，不按结果到达时刻判**：切片结束时记录 `atWallMs`（与 `atVoicedMs` 成对），确认停读（≥2.6s）记 `voiceQuietSinceAt`；`atWallMs < voiceQuietSinceAt` 的在途旧片只可用于累计文本、不能刷新「还在读」或推进外推时间轴。异步 ASR 系统中，任何「仍在活动」的证据都必须带采集时刻标签。
4. **盲态冻结人声电平与只增栅栏**：持续呼吸声能过任何电平去抖，只有 ASR 内容能证伪；盲态下不刷新 `loudAt`、不充电、不写高只增栅栏，才不会在续读时因 `gap<=0` 冻结数秒。
5. **补账收敛加死区、语速 EMA 顶高主动回落**：`gap/TAU` 收敛项在 `gap ≤ 1s 行程` 时归零，近锚点线性收窄步长；连续 2 片顶上限/跳段拒收后 EMA 向 `natural×0.85` 回落，避免「加速后不减速」平台。

### 9.46 r205（2026-12-24）云端语音跟随：朗读式语音调制判据解除停读闭锁

r204 用「采集时刻盲态」压住了呼吸/键盘声，但代价是停读闭锁同时挡住真声电平 → 续读要等下一片 ASR（4s 切片 + 2~5s 推理）才解冻，且播放态已被静音检查关掉，锚点到达时一帧瞬移 2~4 行。可复用的判别链：

1. **「还在不在读」不能只靠 ASR 内容，也不能只靠电平幅度**：停顿后续读必须立即恢复，而呼吸声（恒定 0.14）与键盘声（稀疏脉冲）必须仍被挡住。可迁移的判据是**短窗调制特征**：720ms 内 RMS 的 `duty`（高于关断门限占比 ≥0.35）+ `fluxRel`（相邻相对起伏 ≥0.3）+ `turns`（方向反转 ≥1）。恒定电平 flux=0、单次阶跃 turns=0、稀疏脉冲 duty 不够，全部排除；真朗读 99% 帧满足。窗口必须凑满 6 帧（≈720ms），否则 0.45s 周期的键盘脉冲会有 0.4 占比被误判。
2. **两级去抖**：2 帧（≈240ms）恢复电平刷新与充电（保证续读即时），3 帧（≈360ms）才解除盲态/停读闭锁并重新起播（避免单次呼吸起伏误触）。
3. **同一豁免要在整条链路一致**：`voiceMeterTick`（电平/充电/清闭锁+起播）、`voiceOnResult`（不置盲、不丢片）、`voiceVadStep`（asrBlind/stillSpeaking/speaking/confirmingVoice/audioQuiet 全豁免）、`voiceSilenceCheck`（不关播放）。漏掉任一环都会回到「等 ASR」或「一帧瞬移」。
4. **自适应噪声底在音节化人声上会自抬**：朗读波谷会拉高 EMA 底噪 → `gateOff` 高于人声谷值 → `sustained` 断续、`audioQuiet` 误判、光标中段冻结等锚点（体感「越来越快」）。调制判据稳定时直接参与电平刷新与充电，绕开自抬门限。
5. **阅读线留白是滚动体验的一部分**：20% 阅读线在高亮行上方只留约 1 行，任何较大位移都会把已读行顶出视口；32% 留 2~3 行，换气/停顿后仍看得到上下文。

### 9.47 r206（2026-12-25）云端语音跟随：低增益判假 / 恒定高电平 / 被证伪的两种「硬夹」

r205 的调制判据在关机重启后的真机仍有两类失败：起始停在题尾 4~5s、朗读 1 分钟后多次领先 3~4 行。四条可迁移的结论：

1. **调制判据的占空门限不能用绝对门限**：`duty` 若以被噪声底抬高的 `gateOff` 计，AGC 未稳的低增益人声（0.01~0.03）会被判假；而盲态下「充电/解冻」只认调制成立 → 判假即冻结。改为相对门限 `min(gate, 噪声底×1.5, 均值×0.6)`：低增益朗读判真，恒定噪声（fluxRel≈0）与稀疏键盘脉冲（duty 不足）仍判假。
2. **把噪声底上夹/把滞回夹紧，会同时失去「挡恒定高电平」的能力**：必须补一条与幅度无关的判据 —— 短窗（≈960ms/8 帧）平稳性（极差 ≤ 均值×12%）且均值明显高于门限带（>0.06）即「平稳高电平不是朗读」，不起声、不续命、不充电。阈值要留出测试/降级语义的余量（恒定 0.04 量级仍按门限带处理）。
3. **不要用「速率硬夹」或「领先字数硬上限」治超速**：稳态速率上夹 1.0×natural 会把快读者（1.11×）卡死；领先硬上限会把停顿后的合法追赶一起卡死（r194/r205 三条用例直接红）。正解是让时间轴（voicedMs）计全、让实测语速自然回落到真实值，并用 r204 的「顶上限回落」处理残余样本。
4. **盲态不能因为「环境够响」而解除**：`asrBlind` 的定义已含 `!speechNow`，再放行 `voiceVadOn` 等于取消盲态（A16 二十一轮 target 100→568）。盲态只由调制证据（speechNow）或新 ASR 证据解除。

### 9.48 r207（2026-12-27）题尾停留 + 约 30s 后「一旦变快就一直快」：建词元阻塞 / 空白带 / 语速棘轮

真机 `45a78bb4…mp4`（118.83s，关机重启复测 r206 版）。三条独立链共用「内容坐标 → 字位 → 速率」换算：

1. **建词元是同步主线程风暴**：13872 token × (Range.getClientRects + getBoundingClientRect) ≈ 2.8 万次几何测量，13887 字桌面 1584ms、iPhone 推算 4.8~7.9s → 阻塞首片切片与电平采样，就是「开口后题尾停 2~4s」。行盒快路径（整段 Range 行盒 + 全角等宽行按行宽/字宽 + 每行末字 probe 校验 + 行内插值 + 不确定退回）降到 147.5ms。
2. **语音分支没接 `blankGapAhead`**：空白带 93px 按像素匀速空扫 1.7~4s；手动播放早已一步跨完，语音分支漏了。
3. **语速棘轮**：EMA 0.55 单样本 + `maxPlausPx` 容差放行菩萨名单式 +13~18 字偏移 + 回落需连续 2 片顶上限（回放从未达到）。改滑窗中位数（W=3）。
4. **反面教材**：把 `voicedAdvance` 的参照从实测语速改 natural0 想「切断自引用」——慢读者立刻崩（r196 35s 领先 30.6 字，10 条 E2E 红），撤回。**可以改的是估计器的抗离群，不是时间基准的物理一致性。**
5. 每帧 `voiceNorm(全文)` 1.89ms → 缓存 0.056ms。

可复用到 Google Play 安卓线：① 长文本逐字 Range 测量必须批量化/行盒化；② 语音驱动的空白跳转/换行要两条播放分支都接；③ 语速/滚动速率这类在线估计，单样本权重、离群容差、回落迟滞三者要一起审，否则必成棘轮。

### 9.49 r208（2026-12-27）题尾停 4 秒 / 加速后按前速 / 60s 后跳段末才暂停 / 多次过快

真机 `0cbe4291…mp4`（116.6s，复测 r207）。四条现象归结为三条链，均可跨端复用：

1. **「首片太短 → 首锚不存在」是流式 ASR 的结构问题，不是预滚参数问题**：首片 1.2s 常只转出 2~5 字（低于最小锚长），预滚上限一到就干等下一个 4s 片（到达 ~7.5~8.2s）→ 用户看到「题尾停 4 秒」。正解是把第一片切小（1.2s 后两个 2s 补切，之后回 4s 网格；注意请求预算）并把预滚帽接上首个可定位片到达时刻；首锚点时间轴直接对齐 atVoiced，别按先验比例推进（慢读者残差会变成「先冲后停」）。
2. **速度天花板必须跟「当前实测语速」，不能跟固定常数**：固定 natural×1.25 对慢读者是 1.75×；但天花板只能认【当前窗口实测语速】——试过用会话长基线当地板救欠账，t04 回放 100s 后又回到 4.7~4.8 字/秒（长基线被前段快读/幻觉抬高）。**长基线只适合做上夹（防连续偏高片棘轮），不适合做下托。** 欠账回收变慢（r199/r200 夹具 meanAbs 4.49→6.13）是这个取舍的真实代价，测试阈值要随之重标而不是偷偷放松其它边界。
3. **静音片的 Whisper 幻觉可以「可定位」**：2s/4s 短片常吐「字幕志愿者 / 优优独播剧场 / 经文续写」甚至命中讲稿的经文串；只要采集窗口内累计发声 <150ms 就应在整条链路拒收（不写锚点/进度/证据、不唤醒暂停态、不拼进累计快照），且暂停态的收尾钉位必须有上限（无上限单帧钉到 anchorY 就是「跳到段末才暂停」）。「采集期发声量」比「转写是否像经文」更可靠。

可复用到 Google Play 安卓线：① 流式 ASR 的切片切分点直接影响首屏体感，首片要小；② 语音跟随的速率估计分层——上夹用累计基线，天花板/外推用当前实测，二者别混用；③ 静音幻觉要在「采集期是否有声」这一层拦截，而不是在文本相似度层。

### 9.50 r209（2026-12-27）重启后持续过快 / 换段落一开口走完一大段 / 速度以上一次为基准递推

真机 `d7eeba00…mp4`（重启后复测 r208）。两条链，均可跨端复用：

1. **语音速率的分母不能用「VAD 判发声的累计时长」**：重启后 AGC/门限漂移，同一段朗读的 VAD 占空比只有 0.72~0.80（20ms RMS 实测）；`Δ位置/Δvoiced` 被放大 1.25~1.4×，滑窗中位数只会锁住高样本，叠追赶倍率后最高 1.7×。正解是**朗读墙钟**：只在确证朗读时按真实墙钟累计，字间短停顿用固定桥接（900ms）、桥接只由真实声学帧刷新（不认调制残留窗/hold），真停读即停计；语言/ASR 证据只作 VAD 整场失效时的兜底。时间轴读数统一走一个 `clockNow()`，基准日（`atReadMs`）随切片回传，旧夹具不传则保持旧语义。
2. **「换段落先冻、一开口猛追」是旁路收紧条没有「朗读仍在持续」豁免**：`ASR 证据陈旧` 12s 条在换段后的 1~2 片空串/幻觉期间触发，把外推压到 2s/10 字冻在锚点，下一片真锚点再按步长天花板追。加 `!speechNow` 即可；并核查「确证朗读」类豁免是否为死代码（`voiceVadConfirmed` 在盲态每帧被清零 → 依赖它的豁免永不生效）。

可复用要点：① 所有以「事件持续时间」为分母的估计器，分母时钟必须与目标量同源（墙钟 vs 门限事件）；② 追赶倍率、收敛项分三层设帽，并确保叠加后仍 ≤ 语速×1.25；③ 豁免条上线前先验证其依赖状态在该场景下真能为真（是否死代码）。


### 9.51 r210（2026-12-27）起始长停 / 1 分钟后 3 次加速 / 停读后漂移：三条可跨端复用的规律

真机 `a360b8ef…mp4`（重启后复测 r209）。三条链互相独立，均可复用：

1. **「证据缺失即冻结」的旁路必须给「更原始的信号仍确认事件在持续」让路**。空转写/定位缺失是低层证据（4s+往返才更新），电平/朗读墙钟是高频信号（120ms）；用低频信号冻结高频控制，就会出现「起始空片把光标钉 6 秒」。做法：抽象出 `readingLiveNow`（读墙钟最近 N ms 仍在累计）作为豁免条件，同时把盲态判据本身挂上 `acousticLive`；切片口径也要双轨（`sliceVoicedMs` OR `sliceReadMs`），否则门限漂移时有效结果被整片丢弃。
2. **补偿量不能用「已被补偿过的状态」当基准**。r210 的锚点滞后补偿第一版以目标栅栏为基准，结果 `lift_new = (目标线+lift_old) − 新锚点线 ≈ lift_old`，成了棘轮（慢读者稳态恒超前 3.7 字）。正解是以「更新前的自然外推线 vs 更新后的自然外推线」之差为落差，锚点准确时天然为 0。同一规律也适用于平滑/限速：限速只该限「测量值的变化」，首次测量要直接接管，否则先验会按限速慢慢泄放成固定偏差。
3. **停读后的漂移要数「几条尾桥叠加」而不是怀疑栅栏写高**。读墙钟桥接 900ms + 调制窗 700ms + 电平静音窗 900ms 串联 ≈ 0.9~1.5s，足够多走 3~7 字；另设「运动停闸」用更高频的电平戳（每帧 `voiceRmsLoudAt`）与更短的 650ms 阈值先停步，再让停读期只接受「静音后新锚点」的补钉。注意别为了减尾桥去裁读墙钟的未兑现尾桥：那会让低占空比场景每轮少计 0.1~0.2s，系统性慢 10~15%。

可复用要点：① 每条冻结/回退支路都要问「它的输入更新频率够不够」；② 一切补偿、限速、平滑都要有「零输入→零输出」的性质，避免自引用棘轮；③ 停读位移 = 各尾窗之和，按链路逐层收紧比调大单一阈值有效；④ 阈值重标要区分「算法变稳的代价」与「真回归」——本例 r199/r200 欠账回收变慢属于前者（worstLag −29→−38），r196 稳态偏移必须归零（不放松）。

### 9.52 r211（2026-12-30）跨项目复用：滚动速度的「最后一道闸门」与空白带三选一

真机 `4abd330d0f2735c21374b22e85c7e553.mp4` 复盘（详见手册 §8.173）：r210 已把语速平滑、长基线、追赶倍率、停读运动全部收紧，但段落处仍 1 秒窜 10 字——因为 `loop()` 在 `voiceVadStep()` 之后还有一句 `blankGapAhead()` 一步跨完 50~82px 空白带，绕过了 `stepCap`。

1. **速度上限必须放在推进管线的最终出口**：中间函数的 `stepCap` 只约束它自己；任何下游 `Math.max(step, …)` 或瞬移赋值都能把上限作废。通用做法：在真正写 `readHeadContentY += step` 前按自然语速再夹一次。
2. **空白带只有三种处理**：瞬移（快但视觉突变）、匀速空扫（慢且高亮抢先）、按自然语速平滑跨过 + 高亮钉前行末字（r211 采用）。选择第三种时，高亮定位与 step 必须共享同一行几何，否则高亮先于文字跳行。
3. **「字位对齐正常」不等于「视觉速度正常」**：取证时既要看高亮字符在讲稿中的索引（本例段落两端只差 1 字），也要看屏幕滚动像素/秒（本例 82px/s ≈10 字距）。只对齐字符会完全漏掉本 bug。
4. **算法源码交付形态**：`output/光标移动速度算法完整源代码-r211.txt` 把常量、状态、电平时钟、核心步进、锚点估计、主循环出口、高亮定位按执行链路汇成一份带行号的纯文本，便于跨项目直接移植与逐行审阅。


### 9.53 r213-P0（2026-12-30）跨项目复用：会话续期不做「到点终止」，领先闭环不做「自引用基准」

r212 三分半真机复盘（详见手册 §8.174）：3:00 后停滞 49 秒不是速度算错，而是 `VOICE_CLOUD_MAX_SEC=180` 主动停掉录音器；2:30 领先一整段则是「rate 偏高 + 只在新锚点落地时被动纠偏」的必然累积。

1. **额度/成本上限的实现位置决定用户体验**：上限若绑在「停止采集」，用户读到第 180 秒必然断崖；若绑在「滚动续期记账」，同样控成本却完全无感。先问「这个上限是在保护什么」，再选实现层。
2. **闭环纠偏的观测基准必须与误差源正交**：本例 rate 虚高来自读墙钟被 VAD/AGC 漏计压小； pace 若也用读墙钟作分母，会与 rate 同向虚高，刹车失效。改用切片采集墙钟 `atWallMs` 后，即使读墙钟只有 0.6×，pace 仍准确收敛到读者真实 2.0 字/秒。
3. **只增栅栏是长时纠偏的隐藏棘轮**：减速等待期间若继续把虚高外推目标写进只增栅栏，刹车一解除就会再冲一遍；纠偏期必须同时冻结只增写入。
4. **先区分「会话终止」与「速度失配」再谈带宽**：用户报「3 分钟后不动」时，优先查定时器/会话上限/播放态开关，而不是继续收紧速度带；两症状同屏出现时往往是两条独立根因。


### 9.54 r214-P1（2026-12-30）跨项目复用：平均语速带要做成「稳态窄、突变宽」

r213-P0 真机 4:15（5cc385c8）确认 3:00 续期与领先等待生效后，P1 落地 1.15× 硬闸 + 朗读者平均语速带 [0.9×, 1.15×]（详见手册 §8.175）。

1. **单一长窗双向硬夹不可用**：60s 平均既会拖住真加速，也会在真减速时把 rate 顶高（首次回归中 r199/r200 四条回放 5s 速度比同时 6.86）。可复用形态是双时间尺度：上限 `1.15 × max(长窗, 短窗)`、下限 `0.9 × min(长窗, 短窗)`——稳态时退化为提案的窄带，突变时自动放宽让实测速率先走。
2. **异常样本滤波放在窗内而不是只在入口**：单靠入口的跳段拒收挡不住「仍在物理上限内但偏高」的错锚区间；对滑窗相邻区间速率取中位数，可让单个离群区间不影响均值。
3. **下限是安全最高的一个约束**：平均语速下限在「非朗读声比朗读还响」的环境（r202）下会直接复活停读漂移，必须与 `moveQuiet(650ms)` / `quietLatched` / `asrBlind` 串联门控，且这些判据全函数只能有一份真源（r201 曾因回放复制逻辑与真机分叉而误判方向）。
4. **新会话状态要进重置清单**：pace 窗口与短窗均值加入后，必须同步进所有会话重置点与回放夹具，否则「重启后新会话」会继承上一段朗读的平均语速。


### 9.55 r215（2026-12-30）跨项目复用：把「巡航上限」与「追赶上限」分开，静音补钉要带预算

用户提出「光标速度上限 = 朗读者平均语速 × 1.1」，真机 `ab39b514`（213.7s）取证与评估见手册 §8.176 / `output/r215-1.1倍巡航上限与静音补钉预算.md`。

1. **单一速度上限无法同时满足稳态不超前与欠账能回收**：全局压到 1.10× 直接让快读 5 字/秒落后 5.1 字、长时回放最大落后 −52.5 字。可复用形态是把参数拆成 `cruiseCap`（稳态 1.10×pace）与 `catchupCap`（追赶 1.15×pace），共享同一个自然语速硬闸；用户提的倍率应落在 `cruiseCap` 上。
2. **静音期消费迟到锚点必须给双重预算**：只限时间不限距离，一个大锚点仍能瞬间走几行；只限距离不限时间，连续小锚点仍能持续漂移。`650ms × 2.5 字 × 0.6×rate` 三者取小、逐帧扣减、重新开口清零，是「停读后不越 1 秒」的最小闭环。
3. **刹车归零点要随变速状态自适应**：稳态用窄归零区（约 8.8 字）严控领先 1~2 行；真加速/真减速段用宽归零区（约 12 字）避免把实际变速误判为领先而刹死。
4. **有意留出滞后时重标的是误差阈值而不是速度阈值**：静音补钉预算让长停顿少补约 7 字，可以重标 `meanAbs`/`worstLag`/`meanLate`；但「1 秒位移上限」「无冻结」「无瞬跳」这些安全阈值一寸不让。


### 9.56 r216（2026-12-30）三天 debug 总复盘：r214 / r215 / r216 的闭环方法论

三天连续用关机重启后的真机视频（r214 `5cc385c8` 4:15、r215 `ab39b514` 3:33、r216 `e4f9d18e` 4:01）逐轮逼近语音跟随的长期同步问题，每轮都先取证再改算法，最终形成六条可跨项目复用的判据。

1. **上限必须拆成「巡航」与「追赶」两个语义，且上下限的门控要分开**（r214→r215→r216）：
   - r214 把出口硬闸收到 1.15× 并加平均语速带 `[0.9×,1.15×]`；
   - r215 采纳用户「1.1×」建议时证明**全局压到 1.10× 会让快读落后 5.1 字、长时回放最大落后 −52.5 字**，于是拆成稳态巡航 `1.10×pace` + 追赶天花板 `1.15×pace`；
   - r216 进一步证明**上限与下限不能共用 `confirmingVoice` 门控**：低增益 VAD 间歇丢确认时，上限与领先刹车一起失效，只增栅栏却保留着旧高值 → 光标按硬闸跑 1.15×natural。上限只认「可信 pace + 非盲态/非停闸」，下限才认「确认朗读」。
2. **持续减速必须让上限跟近窗立即下落，而真加速不能被 60s 旧均值拖住**：`hi = min(natural×1.15, 1.10×max(base,recent), 1.15×recent)`——加速段 `recent≥base` 时后两项取 `1.10×recent` 不变，减速段 `recent<base` 时 `1.15×recent` 立即压低天花板；刹车估位同口径改用 `recentPace`。
3. **任何「静音/空白带期间允许少量运动」的分支都要同时有时间预算和距离预算**：
   - r215 静音补钉 `650ms × 2.5 字 × 0.6×rate`，逐帧扣减、开口清零，解决「停顿后继续走 >1 秒」；
   - r216 空白带跨段原本被 `if (step>0)` 锁死，首锚点落地 `voicedSec≈0` 时 `step=0`，即使读者已在读下一行也永远不跨空白带 → 题尾钉住 5 秒。改为确认朗读且非刹车时 `step=0` 也按 `VOICE_BLANK_GAP_RATE` 匀速跨段，静音/刹车仍一步不动。两条链路共用「运动必须带预算 + 明确门控」的原则。
4. **只增栅栏是长时纠偏中最危险的隐藏状态**：r213 领先减速期冻结栅栏写入；r216 上限门控分离后，非确认朗读态仍须用 pace 上限压住 `stepCap`，否则只增栅栏会把旧高目标永久顶着光标跑。
5. **时间基准必须与误差源正交，且每次位置前进都要同步更新**：pace 用切片采集墙钟 `atWallMs`（避开 VAD 漏计）；`voiceAnchorWallMs` 必须随**每次** `yAdvanced` 更新，只在 `fullAdvance` 更新会让领先刹车按旧墙钟高估读者位置而失效。
6. **取证方法固定为四件套 + 一次基线反证**：1fps 抽帧红字色度互相关（扣相机抖动）+ 16kHz RMS（真实静音/语速）+ 本地 Whisper `medium/int8` 逐词转写 + pypinyin/NW 全局对齐；每次结论都用「真机曲线 + 真实函数回放 + 基线 E2E 3/3 失败 → 修复后 3/3 通过」闭环。注意 Whisper 长段词时戳会线性插值失真（r216 的「曰」字 3.28s 造成 17 字对齐缺口），判读领先必须结合目视高亮拼图，不可只信单一曲线。

**跨项目结论**：长时跟读/字幕同步的稳定形态 = 可信锚点墙钟 pace（长/短双窗中位数滤波） + 巡航/追赶分离的上限 + 门控下限 + 只减速不加速的领先刹车 + 静音补钉与空白带跨段双重预算 + 全会话重置清单。任何单一参数（固定硬闸、每 2–3 分钟重估、无预算补钉）在 3 分钟以上真机朗读中均会复发。

### 9.57 r217（2026-12-31）「进度×总长」的线性坐标咒：长段连续文字加速与偈语段恢复

真机 `f93bc08d`（4:57，关机重启后，《圆觉经》原文）用户描述：1:20 起反复加速，**加速只在长段连续文字**，**恢复只在句间空行的短句偈语段**。取证（1fps 抽帧 + RMS + 本地 Whisper 真值曲线 + 讲稿真实排版行几何）定位到的不是某个阈值调错，而是**整条控制环用错了坐标系**：

1. **线性换算在非均匀排版里必偏**：锚点、语速、pace、领先刹车、预览全部按 `progress×endY`（每字固定 `endY/normLen`）算像素，但真实排版长段每字 10.35~10.87px（<12.23，线性式放大 13~18%）、偈语夹空行每字 13.82px（>12.23，缩小 11%）。结果同一份朗读在长段被换算成更快的布局速度，锚点越推越前（普贤章 56s 内 +33 字≈4 行），偈语段相对放慢把超前吃掉后「看似恢复」。**判据：只要「字数比例×总像素」的换算和真实行高/空行不一致，所有基于它的"平均语速/刹车"都在错误空间里自洽，现象是某类段落系统性漂移**。修法：`voiceNormLayoutMap` 逐行建字数表 → `voiceNormCharToY/voiceProgressToY/voiceYToNormIndex` 统一到真实排版像素，6 处调用全替换；无排版缓存回退线性式保夹具兼容。
2. **滑窗区间不能用下标筛**：`intervals` 只收满足条件的区间，`voiceReaderPaceWin[k+1]` 的下标 `k` 在前段被跳过时错位 → 近 12s 中位数取到旧快段。**区间必须自带结束时刻，过滤按字段**。
3. **pace 的分母要和外推的时长同源**：pace 用含停顿的采集墙钟、外推用只计朗读的 `atVoiced`，长段越读 pace 越稀释、rate 越低 → 落后；改 `paceT = voiceReadMode ? atVoiced : atWallMs`。

**验证方法论**：理想锚点回放（`r217-replay-perfect.mjs`）+ 真实 Whisper 回放（`r217-replay-raw.mjs`）双跑；E2E 用「长段+偈语+长段」混合讲稿模拟 45s 连续朗读，**基线 r216 领先 −8.6~+12.0 字（持续超前）→ 修复后 0.1~0.1 字**；真实回放普贤段领先漂移视频 +30.1 字 → 修复后 +3.3 字。第一版映射忘对齐端点（首行 top≈102px 留白未归零）导致全链路平移约 10 字，全量门禁 8 条旧回放（r196/r197/r198/r199/r201/A7）报偏差；改为「平移首行顶=0 + `raw×endY/span`」对齐 progress 0→0、1→endY 后全部恢复。回放里剩余负偏移来自夹具固定 4s ASR 延迟（≈−18 字基线）与真值曲线帧跳变（t=181 +19 字），读回放必须扣掉这些常数，否则会把夹层误差当回归。

**跨项目结论**：同步/跟随类功能的坐标空间必须先统一（真实排版像素或真实时间，不能一层线性近似、一层真实值混用），且新坐标空间必须对齐旧空间的首尾端点与单位；比例进度在行高不均的排版（标题、空行、短句）里是最常见的隐性失真。替代方案「关掉逐字只留行/页」不解决坐标错误，只是掩盖，先修坐标。

### 9.58 2026-12-29~31 三天跨项目总表：从空白带瞬移到真实排版坐标

三天实际有工作记录的是 12-30（五轮：r211、r213-P0、r214-P1、r215、r216）与 12-31（r217）；12-29 无新 debug 记录。七轮都在「语音跟随长时朗读」同一条链路上，每轮独立小节见 §9.52~§9.57、手册 §8.173~§8.178，此处汇总成一张跨项目检索表。

| 日期 | 轮次 | 真机视频 | 用户现象 | 根因（一句） | 跨项目原则 |
|---|---|---|---|---|---|
| 12-30 | r211 | `4abd330d…` | 段落处 1 秒窜 10 字 | `loop()` 空白带 `Math.max` 一步跨完，绕过 `stepCap` | 速度上限放**最终出口**；「不留停顿」≠「瞬移」，可用自然语速跨段 + 高亮钉前行末字 |
| 12-30 | r213-P0 | `7660aea2…`（229.37s） | 3:00 光标钉住 49s；2:30 领先一整段 | 180s 上限停掉录音器 + 领先纠偏只在新锚点被动发生 | 额度上限用**滚动续期**，绝不以停采集实现；闭环观测基准须与误差源正交 |
| 12-30 | r214-P1 | `5cc385c8…`（254.03s） | P0 过关后仍慢漂 | 1.25× 出口太松；单一 60s 窗双向硬夹 | 平均语速带做**双时间尺度**：稳态窄、突变宽；下限绑「确认在朗读」门控 |
| 12-30 | r215 | `ab39b514…`（213.7s） | 稳态领先 1~2 行；静音后仍走 >1s | 巡航 1.15× 余量 + 静音补钉无预算 | 拆 `cruiseCap`(1.10×) 与 `catchupCap`(1.15×)；静音补钉要**时间+距离双预算** |
| 12-30 | r216 | `e4f9d18e…`（241.43s） | 题尾停 5s；2min 后 3~4 处过快 | 跨空白带锁在 `step>0`；上下限共用门控 + 旧均值顶高上限 | 上限常驻、下限绑朗读；持续减速用近窗立即压上限；锚点墙钟随每次前进同步 |
| 12-31 | r217 | `f93bc08d…`（297s） | 长段连续文字加速、偈语短句恢复 | `progress×endY` 线性式与真实排版不符（长段 ×1.13~1.18、偈语 ×0.89）；pace 区间下标错位 + 时间轴含停顿 | **坐标空间必须统一**；新区间坐标对齐旧端点 0→0、1→endY；区间过滤按时间戳不按下标 |
| 12-31 | r218 | `986be298…`（320s） | 题尾停 5~7s；偈语段减速、待读内容出视口 | 空行带按 1.0× 计字数时间（题尾两带 2.2s、偈语每句一带）+ 32% 阅读线在 539px 视口下方只够 2 句 | 空行带按**视觉当量**计价（独立通道 2.2×，出口硬闸只在该通道放宽）；短段落/空行段阅读线收到 24%，下方 ≥2 整句 |
| 12-31 | r219 | `1d22cfc2…`（323s） | 每个自然段首字停 1~2 秒 | 头按 2.2× 跨空行带先到段首，外推目标仍按 1.0× 计价落后 50~68px（且跨带不封顶 → 头抢跑） | 「头」与「目标」同一坐标同一计价；跨带加速通道要以目标为上限，停顿时不抢跑 |
| 12-31 | r221 | `44310a09…`（326s） | 光标稳定落后正常朗读约两行（均 8.5 字） | 900ms 换气=静音收紧 2s/10 字；锚点 atReadMs 落在静音尾巴；巡航 1.15× 欠账不收敛；固定 2s 外推上限 < RTT | 换气(<1.8s)与停读分开；锚点时间取片尾浊音；追赶分档 1.25/1.30 只提步长（三处守恒）；外推上限 = 实测 RTT 中位数 + 0.5s |
| 12-31 | r222 | `fe8e6230…`（298s） | 关机重启后恒定落后 7~12 字（中位 7.3 / 均 6.8 / max 11.2，读者 2.79 字/秒） | 重启后 AGC 未稳 → `voiceAudioLoudAt` 稀疏 → r204Tight 常真把外推夹短；RTT 抖动时上限取中位数；追赶门槛 1.0/4.0 在 1~4 字区不触发且门控绑 VAD 确认 | 停读判据取三路声学证据最新；RTT 上限取窗口最大 +0.5s 夹 12s；追赶门槛 0.5/2.5、门控 `speaking\|\|readingLiveNow`；读钟桥接 300 试改被 r209-1 证伪撤回 900 |
| 01-01 | r223 | `b1d0dd52…`（24.9s）+ `47007aa7…`（38.5s） | 题尾停 >10s 不启动、重读才动；光标明显快于朗读 | 重启后低增益门限顶死 → 声学读钟/锚点/采集全灭的死锁；r222 追赶 0.5/2.5×1.25 恒亮 + 冻结后重读欠账集中补 | ASR 内容证据（连续≥2 片）须贯通采集/放行/锚点门/读钟/静音检查五处，门限下调判据与读钟正交 `gateDead`；新证据时间戳独立；滞后估计不夹带 lift；分档门槛按可感知速度差设 |
| 01-01 | r224 | `c1439ee4…`（138.6s） | 39s 前略快于朗读，之后恒定落后约 12 字到结束 | r213/r215 领先刹车上限 8 字：先放领先到 +8、到 8.8 字整段停等 3.5s，读者越过 10 字成一次性欠账；目标/追赶同源只够跟速补不回 | 领先刹车零速停等时上限直接设在目标相位差（8→3 字，归零 3.3/4.5 字）；「先略快后恒定落后」先找相位跳变；回放须还原前置静置状态；墙钟 pace 试改回放越冲已回退 |
| 01-01 | r225 | `0bed2e9f…`（~75s） | 重启后题尾停约 4s，随后始终落后约 10 字（20s 后恒定 −6~−14 字） | 重启读钟占空比 ~20% + 前几片转写 3~7 字 / readDutyLow → 主 pace 窗全拒、`voiceReaderAvgPxPerVs` 长期 0 → 语速带/刹车/追赶门控失效 + 读钟外推只补 20% 墙钟 → 恒差一个 ASR 往返 ~9~10 字 | 墙钟锚点 pace 兜底（只压不抬 wCap=min(n·1.15, wall·1.15)）+ 墙钟外推 `min(extrapCap, rttBound, 已过墙钟, arriveSec+0.8)` + 追赶/刹车门限 `wallPaceUsable?2:3` + goalY 放到 estReader；v1 接管 rate 被 c 噪声抬快已改 v2 |
| 01-01 | r226 | `62086318…`（100.43s） | 重启后题尾停 4~5s，随后整体落后 8~12 字，后段扩大到 −15 | r209 欠账收敛封顶 0.05×rate（补 9 字需 50s）+ 追赶步长上限 paceRefNow 不含墙钟 pace（与 paceRef0 口径不一致）+ r225 墙钟补足绑死 avg<=0 | 收敛上限 0.05×→0.12×rate（自然×1.30 硬闸）+ paceRefNow 与 paceRef0 统一含墙钟 pace + wallExtrapUsable 全程参与、wallTargetY 按墙钟秒×墙钟 pace 补 RTT（rate 仍只压不抬） |

| 01-02 | r227 | `8b2dad73…`（296.6s） | 题尾起步后 10 字欠账 30s 内不收敛、后续不扩大；段首停约 2s；菩萨名号段似乎变慢 | r226 contentReading 5.2s 窗在 Whisper medium 分批到达时关闭 wallExtrapUsable → 墙钟目标撤出；墙钟 pace 窗饿死无兜底；estWallSec 被 rttBoundSec 压死误刹段首 | F1 wallReadingActive（音频活跃+ASR陈旧≤8s 并联放行）+ F2 wallPaceEff 统一别名（natural×0.72 伪回填试改回退）+ F3 条件化 r204 放开（asrGapOpen 且 debtPx>3字）+ F4 条件化 estWallSec（arriveSec>rttBoundSec）+ F5 温和抬 rate 下限 |

| 01-02 | r228 | `d2f0e7da…`（85.5s） | 30s 内欠账收不进 3 字、始终落后约 10 字 | gap 仅 0.5~1.2 字，光标贴落后目标使 convSpeed 死区不触发；wallPace 偏低时目标少补一个 ASR 往返（定位层平局最早已证伪） | wallExtrapPace 独立探针下限校验（只补目标不接管 rate/wCap）+ convSpeed 死区 0.5→0.25×rate、上限 0.12×→0.16×rate |

**三天一条线**：r211 修「出口漏闸」→ r213 修「会话终止 + 闭环缺位」→ r214/r215/r216 修「速率估计的统计形态（带形态/巡航追赶/门控）」→ r217 修「投影坐标空间」→ r218 修「空行带按视觉当量计价 + 短段阅读线」→ r219 修「外推目标与头同口径跨带、跨带不越过目标」→ r221 修「时间预算四处固定：换气不收紧、锚点对齐片尾浊音、分档追赶、外推上限随实测 RTT 动态」→ r222 修「欠账被夹住的三类真机条件：电平判据单点稀疏、RTT 上限取中位、追赶门槛/门控过严」。 → r223 修「重启后低增益声学死锁（内容证据连续≥2 片贯通五处 + 门限下调判据与读钟正交）与光标快于朗读（追赶分档回调 1.5/5.0 ×1.12/1.30 + 滞后估计去 lift + 读钟占空比守卫）」。任一环缺位都会在另一种讲稿结构（段落空白带、短句偈语）或更长时长（3 分钟以上）下复发；排障时先定位「错在哪一层」，再改该层参数，不要在错误层里调阈值（见 §9.56 第 6 条取证四件套）。 → r224 修「领先刹车归零上限 8→3 字（停等丢字改为贴行 3~4 字内，回退越冲的墙钟 pace 试改）」。 → r225 修「主 pace 窗饿死时墙钟锚点 pace 兜底（只压不抬 + 墙钟外推补 RTT + estWall 追赶/刹车）」。 → r226 修「欠账收敛 0.05×→0.12×rate + 追赶口径统一 + 墙钟目标全程参与（主 pace 偏低时恒落后 8~12 字收敛）」。 → r227 修「ASR 分批到达不撤墙钟外推 + 墙钟 pace 兜底 + 条件化 r204/estWallSec 放开 + 温和抬 rate 下限（10 字欠账 30s 内收敛、段首有声不误冻、密集标点段不慢）」。 → r228 修「墙钟目标独立探针下限校验 + 稳态欠账收敛死区/上限（85s 恒落后 10 字、gap 死区不触发）」。
### 9.59 2026-12-31 r218 短段落+空行处：空行带按视觉当量计价 + 短段自适应阅读线

**真机**：`986be298…`（5 分 20 秒，关机重启后）。用户反馈：长段平稳，但题尾停 5~7s、偈语段减速且 3~4 次待读内容不在下方。

**跨项目原则（四条）**：
1. **空行带按「视觉空带当量」计价，不按字数时间**：空行带没有字，按 1.0×natural 计价等于把 68px 空带算成 7 个字时间，题尾两带 2.2s、偈语每句一带 → 系统性滞后一整句 + 视觉停顿。改为独立通道 2.2×natural（≈0.5s/68px），同时在**出口硬闸**只对空行带内放宽（`blankCrossing ? max(1.15, 2.2) : 1.15`），保留帧级平滑上限与 `nextTop` 截断——「平滑快跨」与 r211 禁止的「单帧瞬移」是两回事。
2. **短段落预览行数必须按真机视口高度算**：393×852 的 `#viewport` 实际只有 539px（顶栏/底栏在外），32% 阅读线下方 366px≈5.4 行；长段 7 字/行够用，短句+空行（每句 2 行+带≈2.5 行）只够 2 句 → 下一句整句出视口。判据：下方 ≥2 整句（≥6 行）、上方仍留 ≈2 行（24%，r205 已证伪 20%）。
3. **动态显示参数要平滑且有复位点**：阅读线用时间 lerp（≈1s）、会话开始/重置/点击定位/拖进度条统一回默认；**改了阅读线比例不要连带改尾部留白预算**——`ensureTailRoom` 必须与 `offsetForHead` 用同一阅读线，否则非语音自动播放读完不足底（A9 失败）。
4. **回放方向可能与真机相反**：回放真值来自 Whisper 逐词时间，本例回放偈语段超前（leadBrake 生效所以空行带通道不触发），真机帧证滞后——方向性结论用真机帧 + 定向 E2E 夹具（直接测跨带耗时 1020→540ms、2 行+带 3040→2540ms）验证。

**数字**：题尾 68px 空行带跨带 1020ms→540ms；偈语 204.6px（2 行+带）3040ms→2540ms（真实朗读 2.57s）；短段下方可见 5→6 行（sy 172→129px）；守卫 606/0；r218 E2E 3 条基线 3/3 失败→修复 3/3 通过。手册 §8.179。

### 9.60 2026-12-31 r219 段首停 1~2 秒：外推目标与阅读头同口径跨空行带 + 跨带不越过目标

**真机**：`1d22cfc2…`（5 分 23 秒，关机重启后）。I-01/I-02 已改善；BUG-01 每自然段首字停留 1~2 秒（回放 r218：中位 1220ms、最大 2000ms、12/18 ≥1s，与真机吻合）。

**根因（一句话）**：r218 只让头按 2.2× 跨空行带，外推目标仍按 1.0× 计空行带（多付 ~0.6s），且跨带 `step` 不以上限约束目标 → 头先到段首字、目标落后 50~68px，头在段首字步长 0 等目标。

**跨项目原则（四条）**：
1. **「显示头」与「驱动目标」共享坐标、共享空行带计价**：只给显示层加速的补丁必然在下一段首/下一台阶出现「头等目标」；改跨带计价要同时改 `targetY` 与 `estReaderY`（领先刹车估位）。
2. **任何「加速/跨段」通道以目标为上限**：`step = min(nextTop-head, max(step, blankCap), toTarget)`；读者停顿时目标冻结，头不得凭确认态/墙钟抢跑。
3. **段首停留先逐帧比到达时刻**：头到达段首时刻 < 目标到达时刻且步长恒 0 = 抢跑；若目标在空行带内以 1.0× 慢爬即计价不一致。
4. **验收看分布 + 整体**：段首停留中位/≥1s 计数 + meanAbs 同时看；回放需按真机切片节奏（4s 切片、1.5~3s ASR 延迟）跑多组；真实静音（rms<0.01 持续 ≥1s）造成的停留不算缺陷。

**数字**：新视频 lag3 段首停留中位 1220→240ms、均值 1122→332ms、最大 2000→1340ms（唯一 ≥1s 为真实静音 1.0s）、≥1s 12→1，meanAbs 4.98→4.71；旧视频 lag1.5 300/801/3640/4 → 220/216/320/0，meanAbs 3.68→3.38；新视频 lag1.5 220/231/460/0；旧视频 lag3 220/220/320/0。E2E r219 2 条：基线 2/2 失败（头抢跑 238.17px；段首停留 2740ms）→ 修复 2/2 通过（头停 169.48px；停留 200ms）。守卫 608/0；Node 223/223；i18n 65/65；语音 E2E 92/92（r184~r209 56 + r205/r210/r213/r215/r217 18 + r218/r211/r216/r207/r214 16 + r219 2）。手册 §8.180。

### 9.61 2026-12-31 r221 稳态滞后收敛：换气不收紧 + 片尾浊音对齐锚点 + 分档追赶 + 动态 RTT 外推上限

**真机**：`44310a09…`（5 分 26 秒）。前几轮修完后光标仍稳定落后约两行（滞后 2.4~14.7 字、均 8.5、锯齿形；停顿 26%）。

**根因（一句话）**：固定时间预算的四个漏洞叠成固定欠账——900ms 换气即收紧到 2s/10 字、`atReadMs` 落在静音尾巴、巡航仅 1.15× 无法收敛、RTT 5~8s 时 2s 上限注定落后。

**跨项目原则（五条）**：
1. **外推上限必须是「实测往返延迟的函数」**：固定 2s 上限在 RTT 5~8s 的网络/排队下 = 固定落后 5~10 字；取最近 4 片 `now − atWallMs` 中位数 + 0.5s，夹 [2,9]s，无样本才回退 2s。
2. **「换气」与「停读」分开计时**：<1.8s 电平静音是朗读的一部分；900ms 判停读会把中文句间换气每次都按事故处理（收紧+冻结）。
3. **锚点时间戳对齐「片尾最后一个浊音时刻」**：切片 stop 常在静音尾巴触发，取 stop 时刻 = 锚点时间比位置更旧；记 `voiceLastLoudReadMs` 随片带走，`atReadMs=min(pendingRead, pendingLoudRead)`。
4. **追赶只提步长、绝不动目标**：按滞后分档 pace×1.25（1~4 字）/×1.30（>4 字）、绝对上限 ≤ natural×1.30、单帧平滑、领先/停读不加速；抬 targetY 会把只增栅栏写高（回放 4.5→10.5 字）。新通道必须三处守恒：`stepRatePx`、`stepCapNow`（含 nearCap）、loop 出口硬闸 `maxMul`。
5. **夹具时间语义要与真机一致**：`atReadMs` 按真实时刻取最近朗读采样；`Math.round(t)` 查表在 16.7ms 帧步长下几乎必 miss，回退到到达时刻会静默改变锚点语义并掩盖/伪造效果。

**数字**：r220 视频 lag5.5 meanAbs 4.66→4.50、段首 200/300→180/220ms；lag3 3.96→3.94；lag9 5.92→5.86；r219 视频 lag3 4.71→4.52、段首 240/1340→190/1300ms；r218 视频 lag3 3.79→3.73、段首 220/320→180/240ms。E2E r221 3 条：修复 3/3 通过、基线 r219 在 r221-2 失败（无 catchMul>1）。守卫 608/0；Node 223/223；i18n 全过；旧语音 E2E 20/20 + 53 条（首跑 49/4：r213-2 暴露领先刹车被追赶叠加 → `leadBrake<1` 禁用追赶；r214/r215 三条旧 ×1.15 天花板断言更新 ×1.30，重跑 r213/r214/r215 11/11）。手册 §8.181。

### 9.62 2026-12-31 r222 重启后恒定滞后 7~12 字：三路声学证据 + RTT 上限取最大 + 追赶门槛 0.5/2.5

**真机**：`fe8e6230…`（4 分 58 秒，关机重启后，r221 线上）。10 帧人工核对高亮字 × Whisper 真值（`r222-truth-curve.json`）：滞后 **min 2.1 / median 7.3 / mean 6.8 / max 11.2 字**（+9.5/+6.8/+8.5/+6.1/+7.8/+2.1/+3.3/+11.2/+7.7/+5.0）；读者 2.79 字/秒。

**回放**（`r222-probe.mjs`，L=3/5.5/7/9/13/16s）：r221 cur meanAbs 3.73/5.17/6.06/7.16/9.24/11.45、median −0.6/0/+0.5/+1.1/+1.5/+2.2；`fence−head≈0`、滞后全在 `truth−fence`；r204Tight 3% 帧；回放理想条件复现不出真机 7.3 字。**r222 new 与 cur 回放逐项相同（对改动不敏感）→ 收益待真机复测。**

**修法（4 处）**：① `lastLoudAny = max(voiceAudioLoudAt, voiceRmsLoudAt, voiceReadLiveAt)` 作 r204Tight 的停读判据；② `rttBoundSec` 取窗口内最大值 +0.5s、`VOICE_ASR_RTT_MAX_SEC` 9→12；③ `VOICE_CATCHUP_LAG_MID/HI` 1.0/4.0→0.5/2.5；④ 追赶门控 `speaking||readingLiveNow`。⑤ `VOICE_READ_HOLD_MS` 900→300 **撤回**（稳态自洽抵消；r209-1 守卫 2.92 s 失败、低占空比速率抬高 10~30%）。

**跨项目原则（六条）**：
1. 停读判据要取多路电平证据的**最新**时间戳（重启后 AGC 未稳时 `audioLoudAt` 可稀疏数秒）。
2. 抖动延迟的外推上限取窗口**最大值**（夹上界 12s），取中位数会在当前排队片必被夹短。
3. 追赶门槛按真机滞后量级设（1~4 字区必须有中档），门控别绑在低增益下常丢的 VAD 确认上。
4. 改读钟桥接会动 r209 占空比独立性，先跑 r209-1 再决定。
5. 回放对改动不敏感 ≠ 改动无效：要如实标注「需真机复测」，不可用回放充当收益证明。
6. 「3~4 字」只是六维优秀标准的同步延迟门槛（必要非充分）；理论下限 =（尾音缺口 + RTT）×语速，需同时报告读者语速。

**数字**：E2E `r222-restart-lag` 2 条修复 2/2、基线 r221 2/2 失败（均 16.2 字）；r209 4/4；守卫 608/0；i18n 65/65；Node 223/223；41 条语音 E2E 首跑 40/1（唯一失败 r209-1 系试改 300ms 桥接仍在页面上；撤回 900 后 r209 4/4、r204/r205/r206 12/12 复跑通过）。

**互链**：r211~r222 总表见 §9.58；前一轮 r221 见 §9.61；手册 §8.182。

### 9.63 2027-01-01 r223 重启后低增益「停顿 >10s 不启动」+「光标快于朗读」：内容证据破死锁 + 追赶分档回调

**真机**：`b1d0dd52…`（24.9 s）与 `47007aa7…`（38.5 s），均关机重启后。① 高亮行在题尾「…译」冻 14 s 以上（a 4.0~18.0 s、b 2.0~16.0 s 高亮框恒不动），Whisper 逐字证实读者 ~13 s 已读完第一段 40 字、gap 2~3 s 后 18 s 重读「如是我闻…」，重读才恢复；② 光标明显快于朗读（b 17.5 s 后 56~116 px/s vs 界面 0.76×/30 px/s；b 38 s 到 86 字而读者 36.6 s 才到 86 字；a 22→24.5 s 2.5 s 跨 19 字）。

**根因（两句话）**：A = 重启后低增益/噪声把 VAD 门限顶到 0.02（> 真人声 0.005~0.014）→ 声学读钟与采集端 `sliceHasVoice` 全灭 → 真转写既不累计也不放行、`atVoiced` 停摆 → 锚点全拒、静音检查 2.6 s 后关播放态且新片唤醒即被再关 → 光标钉在题尾；B = 滞后估计多夹带 lift（≤2 字）使 r222 的 0.5/2.5 字 ×1.25/1.30 追赶恒亮，且冻结 14 s 后重读一次性形成 10~20 字欠账被 ×1.30 连追。

**跨项目原则（七条）**：
1. **电平不可靠时，ASR 内容（本片新文字 + 前向窗口可信定位 ≥8 字）是唯一「还在读」证据，且必须五处同改**：采集端 `sliceHasVoice` 累计、结果端 `sliceVoiceOk = acousticOk || contentPre`、锚点时间门 `anchorTimeOk`、读钟 `contentEv`、静音检查 `audioSilent && !contentAlive`。只改一处仍是死锁（本轮首版漏静音检查与 streak，r205/r206/r209-3/r210-2 当场暴露）。
2. **内容证据须连续 ≥2 片**：单片「声学全灭但转写可定位」在单段稿里就是静音幻觉片（r208-1/r210-5 反例），连续 ≥2 片 + `gateDead`（VAD/调制都不成立、1.2 s 内无大声 RMS）才认真人声；`sliceQuietStrict` 不能用 `!acousticOk`（它对 `!voiceVadEverOn` 直接放行，而死锁恰发生在 VAD 从没响过的重启场景）。
3. **门限下调判据要与读钟正交**：旧条件「读钟/发声增量 <150 ms」会被内容证据窗口自己推过去 → `gateDead`，每片可定位新内容 ×0.6（地板 0.2）把门限压回真人声之下。
4. **新证据时间戳必须独立**：`evidence`（`voiceVadEvidenceAt`）正常路径 10227 行也刷新，接进 `readLive` 会把停读后读钟多推 900ms（r205 +0.47s、r209-3 1.67>1.2s、r210-2 +2.27s）；用只由 contentPre 写的 `voiceContentEvidenceAt`。
5. **滞后估计里不许夹带补偿**：`estReaderYForCatch` 的 `+voiceAnchorLiftPx` 是给目标外推连续性的，加到读者位置估计上 = 把滞后重复计一次 → 正常朗读也触发追赶；分档门槛按「可感知速度差」设：1.5 字/×1.12 轻补、5 字/×1.30 才明显追。
6. **改坐标/计价前先用回放数据验证假设**：本轮「语速样本跨空行带原始像素差虚高 20~80%」被回放 rateX 0.69~0.95×natural 证伪（从未顶到 1.15×）；试改的 `voiceTextBudgetPx` 初版坐标换算把首行顶偏移扣两次（单段稿预算 ≈ y−104）→ r206 单段夹具语速样本被压低、光标落后 19 字 → 整块回退。
7. **读钟占空比守卫**：`sliceReadMs < 0.45×wallSpanMs`（跨度 ≥1.5 s）的片，Δ位置/Δ读钟 被虚高数倍，不进语速样本与 pace 滑窗。

**数字**：E2E `r223-restart-pause-rate` 2 条修复 2/2（chromium+webkit），基线 r222 2/2 失败（1.25 / head=0）；r213 6/6、r221 3/3；守卫 608/0；i18n 65/65；Node 223/223；旧语音 E2E 回归（r184–r222 共 27 文件/81 条）：首轮 74/7（均为中间版本缺陷）→ 修正后复跑 r205/r206/r208/r209/r210/r221 26 条 25/1（r221-2 阈值）→ 3/3；其余 11 文件：33/33 通过（33 passed / 0 failed，12.4m）。回放 catchOn：b default 9%→0%、noisy 28%→19%、GAIN0.08 25%→19%；b default 中位 lagVsFar +11.6→+15.2（重读场景基准天然偏正，见 §9.63 第 6 条说明）。手册 §8.183。

**互链**：r211~r223 总表见 §9.58；前一轮 r222 见 §9.62；手册 §8.183。

### 9.64 2027-01-01 r224 「39s 前略快于朗读、之后恒定落后约 12 字到结束」：领先刹车归零上限 8 → 3 字

**真机**：`c1439ee4…`（138.6 s，544×960 30fps，关机重启后、r223 线上版）。题尾正常；30~33 s 领先 +5~+8（33 s +8.0），38 s −4.9 → 40 s −7.9 → 45 s −13.0，50~138 s 10 s 段中位 −7.0~−12.6（最大 −16.8）；两次读者停顿（93.86~96.58 / 119.70~125.44 s）只把 −14 收窄到 −8，未追平。RMS 0.07~0.17、速度栏恒 0.76×·30 px/s。

**根因（一句话）**：r213/r215 领先刹车 `VOICE_P0_LEAD_CHARS=8` 允许光标先领先到 +8 字、到 8.8 字才线性刹到 0——真机 33.5~36.5 s 在 75 字处停等 3.5 s，读者越过 10 字成一次性欠账；之后锚点/pace 同源外推只够跟速，分档追赶轻补补不回。

**修法**：`VOICE_P0_LEAD_CHARS 8 → 3`（稳态归零点 3.3 字、变速段 4.5 字），index.html 常量 1 处 + 守卫 r213 断言 8→3 + 新增 r224 守卫。**试改回退**：墙钟 pace 滑窗 + `estReaderYForCatch=max(读钟,墙钟)` + catch 时 `goalY` 越过 `targetY`（`output/r224-draft1-wallpace.patch`）题尾保持回放 meanAbs 3.21→3.70、50~52 s +11.3 字越冲，整块回退。

**跨项目原则（五条）**：
1. 领先刹车是「零速停等」时，上限 = 允许的最大相位差；设 8 字等于允许一次性丢 ~10 字且只能靠同源追赶补（永不收敛）→ 上限直接设在 3~4 字目标区间。
2. 「先略快、某刻起恒定落后固定字数」先找**相位跳变**（光标 0 位移段 vs 同期读者位移），别先归因全程速率误差；跳变前后斜率相同 = 一次性丢失。
3. 回放要还原真机前置状态：本轮真机题尾静置 16 s，探针需 `R224_HOLD=16` 才复现 31.8~34.0 s 冻结（否则噪声段提前外推 15.9 字，永远不到 +8 领先）。
4. 新独立估计器（墙钟 pace）先过「不越冲、meanAbs 不升」两关；不过就整块回退，不因理论优雅保留。
5. 构造领先阈值单测：只增栅栏 `voiceVadTargetY` 必须高于 head 使 `gap>0.5`，否则 `gap<=0.5` 早退把 leadBrake 效果掩盖成 0。

**数字**：E2E `r224-lead-cap-3` 修复 2/2（chromium+webkit），基线 `output/r223-baseline.html` 2/2 失败（step 0.663px / 终点领先 8.09 字）；守卫 609/0；i18n 68/68；Node 223/223；回放 `R224_HOLD=16` 真实切片 meanAbs 3.21→3.00、冻结（+10.1→+5.7 / +4.1→+3.9）消失；旧语音 E2E 回归：21/21 通过（r213 4/4、r214 4/4、r215 3/3、r216 3/3、r221 3/3、r222 2/2、r223 2/2；首跑 r213-2 失败系其旧「领先 8 字以下正常推进」夹具，已按 r224 新阈值同步为 4 字刹停 / 2.5 字正常，复跑 4/4）。手册 §8.184。

**互链**：r211~r224 总表见 §9.58；前一轮 r223 见 §9.63；手册 §8.184。

### 9.65 2027-01-01 r225 「关机重启后题尾停留约 4 秒，随后始终落后约 10 字」：主 pace 窗饿死 → 墙钟锚点 pace 兜底（只压不抬）

**真机**：`0bed2e9f…`（约 75 s，关机重启后、r224 线上版）。0~4 s 光标停题尾（读者 0.8~1.3 s 读题尾、4~5.3 s 静音、5.3 s 起正文）；6 s 起步 14→18→21.8→25.8→28.9→32.6→37.5 字；8~12 s −7~−8、12~20 s −3~−5；20 s 后恒定 20-24 −6.3 / 24-28 −6.6 / 28-32 −7.0 / 32-36 −6.8 / 36-40 −7.0 / 40-44 −8.0 / 44-48 −9.0 / 52-56 −9.8 / 56-60 −14.0 / 60-64 −12.0 / 64-68 −12.0 / 68-72 −11.0 / 72-76 −10.3；光标每 ~1.5 s 步进跳。

**根因（一句话）**：重启后读钟占空比低（回放 5 s 时 atRead 0.4 s = 墙钟 20%）+ 前几片转写 3~7 字（`locTrusted` 需 `usedLen>=8`）/ `readDutyLow`（sliceReadMs < wallSpanMs×0.45）→ `voiceReaderPaceWin` 全拒 → `voiceReaderAvgPxPerVs` 长期 0（d 回放 27.7 s 才首个样本 43.4）→ 语速带/刹车/追赶全部门控失效、rate 停先验或按低 pace 限速、读钟外推只补 20% 墙钟 → 恒差一个 ASR 往返 ≈ 9~10 字。

**修法**：新增墙钟锚点 pace（`voiceWallPaceWin` 400 ms 去抖/30 s 窗/区间夹 `[0.35n,1.2n]`/中位）+ `voiceAnchorArriveSec`；`wallPaceUsable = contentReading && wallPacePxPerVs>0 && voiceReaderAvgPxPerVs<=0 && voiceAnchorCount>=2`；**只压不抬** `wCap=min(n·1.15, wall·1.15)`；墙钟外推 `min(extrapCapNow, rttBoundSec, (now-anchorWallMs)/1000, arriveSec+0.8)`；追赶/刹车门限 `wallPaceUsable?2:3`、`paceRef0=max(avg,recent,wall)`、`estReaderYForCatch=max(estRead,estWall)`；`goalY` 在 `wallPaceUsable && catchMulNow>1` 放到 `estReaderYForCatch`。v1（接管 rate 取 max）被 c 回放证伪（噪声区间 45.8 抬快 +5 字、130~140 meanAbs 3.15→3.50）已改 v2。

**跨项目原则（五条）**：
1. 依赖占空比/样本采集的估计器（读钟、pace 窗）在重启低增益、短转写片下会整窗饿死，挂在它上面的门控全部静默失效 → 必须有第二条独立时间轴兜底，判据「主估计为 0 才启用」。
2. 兜底轴只做「上限夹 + 外推封顶 + 目标下限」，不做主控；封顶 `rttBoundSec` 与 `arriveSec+0.8` 防越冲。
3. 兜底外推必须按「锚点到达时已过秒数」补一个 ASR 往返，否则恒差一个 RTT = 固定字数欠账 → 恒定落后固定字数。
4. 「题尾停 4 s 后恒定落后 ~10 字」对齐三个量：停等时长、RTT≈3 s、读钟占空比≈20%；回放用 `R225_RAMP=g0,rs` 低增益窗复现。
5. E2E 造 pace 窗饿死时 `sliceReadMs` 与 `voiceReadMs` 同源 dutyPct，否则读钟增量与切片不一致，外推补不回。

**数字**：E2E `r225-wall-pace-fallback` 修复 2/2（chromium+webkit）—— r225-1 `meanLag 1.38 / minLag −2.7 / avgX 0 / wallP 0.595`，r225-2 `lag8 −11 / lag14 7.4 / lag20 −1.4 / catchAtMax 1.3 / wallP 0.571`；基线 `output/r224-baseline.html` 2/2 失败（r225-1 meanLag −11.88 / wallP 0；r225-2 lag20 −12.8 / wallP 0）。回放：d normal 2.92→2.64（10-20 s 中位 +6.6→+3.4）、d low 3.73→3.01（10-20 s 中位 +8.7→+2.3、19.8~22.1 s 冻结丢 7.4 字消失）、c normal 3.15→3.07。守卫 611/0；i18n 65/65；Node 223/223；旧语音 E2E 回归：63/63 通过（r204~r224，chromium：62 通过 + r213-4 夹具按 r225 语义同步「关 P0-2 对照须同时关墙钟 pace」后复跑 r213 4/4）。手册 §8.185。

### 9.66 2027-01-01 r226 「重启后题尾停 4~5 秒，随后整体落后 8~12 字」：欠账收敛 0.05×→0.12×rate + 追赶口径统一 + 墙钟目标全程参与

**真机**：`62086318…`（100.43 s，720×1280 30fps，关机重启后、r225 线上版）。0~5 s 光标停题尾（读者已到 11.5 字），6~10 s −13~−17，10~48 s 恒 −5~−12，48~54 s 停读暂停（−6），55~100 s 再扩大到 −8~−16。10~48 s 光标 51.55 px/s（0.76×natural）对读者 3.34 字/s（0.74×natural）——速度匹配，差 ~9 字相位；55~100 s 慢 ~8%。

**根因（一句话）**：r209 把欠账收敛封顶收到 `rate×0.05`（≈0.17 字/秒，补 9 字要 50 s）+ 追赶步长上限 `paceRefNow` 在主 pace 成形后不含墙钟 pace（与 `paceRef0` 口径不一致，静默限速）+ r225 墙钟补足绑死 `avg<=0`（主 pace 一成形就撤，目标退回读钟轴只补 20% RTT）→ 开场 10~14 字欠账永不收敛且后段再扩大。

**修法**：`wallExtrapUsable` 去掉 `avg<=0`（墙钟外推/`estWall`/`paceRef0`/追赶与刹车门限全程参与，`rate` 仍只由 `wallPaceUsable` 只压不抬）；`wallTargetY = voiceGapAwareAdvance(voiceAnchorY, wallSec × voiceWallPacePxPerVs)` 封顶 `min(extrapCap, rttBound, 已过墙钟, arriveSec+0.8)`；`paceRefNow` 与 `paceRef0` 统一含墙钟 pace；`convSpeed` 上限 0.05×→0.12×rate（`speaking && anchor>=3`，仍受 natural×1.30 硬闸）。

**跨项目原则（五条）**：
1. 「恒落后固定字数 + 后段扩大」先量稳态斜率：斜率相当、差恒定 = 一次性欠账未收敛；后段斜率低 5~8% = 速率/门控陷阱。
2. 收敛项封顶按「一次典型欠账 8~12 字能在 ~20 s 内补回」设，0.05×rate 需 50 s 等于永不收敛；同时留 natural×1.30 硬闸防猛冲。
3. 判定读者位置与步长上限必须同口径（paceRef0 vs paceRefNow），一边含独立时间轴估计另一边不含就会静默限速。
4. 兜底启用条件别绑死「主估计为 0」：主估计成形但被占空比稀释时仍需兜底；只补目标/位置不接管 rate 可避越冲。
5. 可控 E2E 直接覆盖主 pace 偏低状态，比寄望回放复现真机 AGC 更可控可证。

**数字**：E2E `r226-undershoot-converge` 修复 2/2（chromium+webkit 4/4）—— r226-1 基线 `lag8 −11 → lag28 −15.5`、r226 `lag8 −11 → lag20 +0.6 / lag28 +1.2 / maxLead 3.7`；r226-2 基线 `meanLag −13.86 / minLag −15.8`、r226 `meanLag +0.36 / minLag −1.3 / maxLead 3.7`。回放六场景无回归（e normal 2.37→2.36、e g002 2.92→2.85、d normal 2.63→2.65、d low 3.00→3.06、c normal 3.07→3.08）。守卫 613/0；i18n 65/65；Node 223/223；r225 E2E 2/2；旧语音 E2E 回归：65/65 通过（r204~r225，chromium）。手册 §8.186。

### 9.67 2027-01-02 r227 「4 分 56 秒实测：10 字欠账 30s 内不收敛、段首停约 2s、菩萨名号段似乎变慢」：ASR 分批到达不撤墙钟外推 + 墙钟 pace 兜底 + 条件化放开

**真机**：`8b2dad7377db3c6372314c60f0caf54d.mp4`（296.6 s，544×960 漂移机位，关机重启后、r226 线上版）。题尾起步后 ~10 字欠账 30 s 不收敛、之后不扩大；人工读帧绝对校准 150/200/250 s 分别为 −11 / −7 / −10 字（140 s 后自动追踪 −24~−45 系机位漂移假象）。段首约 2 s 停 = 真实 RMS 静音（50.2~51.9 / 145~149 / 287.4~290.8 s）+ 代码冻结（267.6~269.38 s 有声仍 `voiceStepReadingLive=0`）；菩萨名号段 `Dn[85..150]` 12 个「菩萨」，回放 `rateX 0.68~0.73`、`wallP 0.72×natural`，非按标点单独限速。

**根因（一句话）**：r226 的 `contentReading` 绑死 5.2 s ASR 结果新鲜度，Whisper medium 分批到达/排队时频繁关闭 `wallExtrapUsable` → 墙钟目标撤出、10 字欠账固化；墙钟 pace 窗饿死无第二条速率来源；`estWallSec` 被 `rttBoundSec(3s)` 压死，本片到达耗时超上界时低估读者 4~5 字 → 段首有声误刹；`r204BoundPx` 也可能把墙钟目标夹回 `anchor+RTT`。

**修法**：F1 `wallReadingActive`（音频活跃 + ASR 陈旧 ≤8 s + 非盲/非停闸，并联 `contentReading` 放行墙钟外推）；F2 `wallPaceEff`（真实墙钟 pace 统一别名；`natural×0.72` 伪回填试改已回退，空转写期压低 `wCap`/目标致 r206-2 12+→9.9 字）；F3 条件化 r204 放开（仅 `asrGapOpen` 且 `debtPx > 3 字`）；F4 条件化 `estWallSec`（仅 `arriveSec > rttBoundSec`）；F5 温和抬 rate 下限到 `min(natural×1.15, wallPaceEff×1.02)`。

**跨项目原则（五条）**：
1. 「欠账恒定不扩大」先做人工读帧绝对校准，别信长时漂移机位的自动追踪。
2. 上游异步推理分批到达时，仅以「结果新鲜度」放行的兜底会整段撤出；必须与「音频仍活跃」解耦，并保留 ASR 陈旧 ≤8 s 安全闸。
3. 兜底应解耦「放行条件」而非伪造速率：用 `natural×0.72` 回填墙钟 pace 会经 `wCap` 把空转写期的 rate/目标压低（r206-2 12+→9.9 字）并扰动领先刹车，只认真实 `(atWallMs, anchorY)` 差分样本才安全。
4. 放开限幅/读者位置估计必须条件化到「确有欠账 / 本片 RTT 超上界」，否则稳态越冲（F4 无条件让 r226 E2E `maxLead 3.7→4.4`）。
5. 「段首停 2 s」先对齐 RMS 静音与 `voiceStepReadingLive`/栅栏，区分真实换气与代码冻结；密集标点慢感先量 pace 与分批到达，别按标点单独限速。

**数字**：E2E `r227-batch-arrival` 修复 2/2（chromium+webkit 4/4）—— r226 基线 `lag8 −11 → lag28 −8.7 → lag38 −3.8`（30 s 不收敛），r227 `lag8 −11 → lag28 −2.4 → lag38 +0.7 / maxLead 1.1`；r227-2 分批间隙续进 28.1 字、停读后 `tailMaxLead 0.8`；基线 1/2 失败。六场景回放（r226→r227）：f 3.05→3.11、fg002 3.48→3.51、flowlag 3.53→3.57、d 2.65→2.64、dlow 3.06→3.06、c 3.08→3.15。守卫 615/0；i18n 65/65；Node 223/223；r225/r226/r227 双引擎 12/12；旧语音 E2E 回归（r204~r227，chromium，69 条）：69/69 通过。手册 §8.187。

### 9.68 2027-01-02 r228 「重启 85 秒实测：30s 内欠账收不进 3 字、始终落后约 10 字」：墙钟目标独立探针下限校验 + 稳态收敛提速

**现象**：人工读帧 t10 −10、t20 −5、t30 −9、t40 −7、t60 −14、t80 −13（中位 −10 字），开场 10s 内形成后恒定；光标 31.2 px/s ≈ 3.0 字/s vs 真人 36.9 px/s 差 0.46 字/s，但 85s 未扩大 39 字 → 中后段速度已匹配，缺一次性相位欠账收敛。

**根因**：诊断回放 `gap` 仅 0.5~1.2 字，光标紧贴落后目标；`convSpeed` 死区 `gap > rate×0.5`（≈1.5 字）使稳态不触发，上限 `0.12×rate` 补 10 字需 ~28s；`wallPaceUsable` 的 `wCap` 只压不抬，重复经文定位偏差压低墙钟 pace 时目标少补一个 ASR 往返。定位层「平局取最早」经 22 片真实切片审计证伪（early == late、终点差 +1~3 字）。

**修法**：① `wallExtrapPace = max(wallPaceEff, min(voiceMeasuredPxPerVs×1.03, natural×1.10))` 只用于 `wallTargetY`，不接管 `rate`、不进 `wCap`；② `convSpeed` 死区 `0.5→0.25×rate`、上限 `0.12×→0.16×rate`（补 10 字 ~20s），仍受 `stepCapNow` 与 r204 限幅。

**验证**：新 E2E `e2e/r228-wall-pace-floor.spec.mjs` 2 条；r225/226/227/228 双引擎 16/16；六场景回放全部 ≤0.04；守卫 616/0；i18n 65/65；Node 223/223；全量语音 E2E（r204~r228，chromium，71 条）：71/71 通过。

**通用判据**：恒落后固定字数先量 `gap` 与收敛死区，光标贴着落后目标跑时追赶项永不启动；嫌疑最大的定位层必须用真实切片审计证实后再改；第二条估计器只补目标/位置不接管 rate 或 wCap。

**互链**：手册 §8.188、总表 §9.58；前一轮 r227 见 §9.67。
