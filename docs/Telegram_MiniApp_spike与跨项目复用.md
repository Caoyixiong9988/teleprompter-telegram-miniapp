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
