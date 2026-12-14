# HD 录制 + 提词 spike —— 可复现验证报告

> **实验性 · 未上线 · 内部轨道**。隔离目录 `spike/hd-record/`，不改动生产 `index.html`。
> 日期：2026-12-11（代码层）· **2026-12-14 真机回填见下方「§真机实测」**。
> 结论一句话（**2026-12-14 21:00 最终**）：代码层闭环 **10/10**；闸门 1 PASS（摄像头可调）、闸门 2 **PASS（第三次真机坐实：文字滚到 180px 读完、音视频双轨、到片尾不冻结）**、闸门 3 需补后端（iOS 本地 blob 存不下，`downloadFile` 只收公网 HTTPS）。**Spike 测试完成，决策 = 可以实现但要补后端；1080p 高清档本次未勾内部开关，仍待生产模块真机补测。**详见 `GO-NOGO.md` 末尾「第三次真机回填」。
> 机器结果：`spike/hd-record/report.json`（`deviceClass = emulated (NOT a real Telegram WebView)`）。
> **只想快速做「加不加」决定？先看同目录 `GO-NOGO.md`（30 分钟三闸门决策卡），本文件是完整证据与逐步清单。**

---

## ✅ 真机实测回填（2026-12-14，iPhone OS 18_7 + Telegram iOS）

> 设备：iPhone OS 18_7 1（KHTML like Gecko）Mobile/15E148，Telegram Mini App，host `teleprompter-hd-spike.pages.dev`，`https` + `isSecureContext=true`。
> 以下是**真实用户实测**，不是模拟；证据为用户发回的多张真机截图。

### A. 权限与流 —— ✅ 真机 PASS
- 授权弹窗（"MyHDSpikeBot 请求访问你的摄像头和麦克风"）点「允许」后：`状态 preview · 拿到 1 视频轨 / 1 音频轨`，能看到本人影像。
- 能力探测：`getUserMedia=function`、`MediaRecorder=function`、`captureStream=true`、`hasWebCodecs=true`。
- **这推翻了桌面 WebKit 的"探测不到"结论**：桌面 WebKit ≠ iOS WKWebView，iOS 真机 WKWebView 完整暴露摄像头/录制 API。

### C. 提词入画 —— ✅ 真机 PASS（关键闭环已坐实）
- 录 35 秒成片能播（进度条 00:36），白色提词字「大家好，欢迎来到今天的分享…」清楚叠在摄像头画面上、随文字自动换行滚动，`SD · spike（未上线）` 水印在。
- 下述三个"看似异常"经代码核对**均非 bug**：
  1. **开摄像头时画布黑屏**：canvas 只在点「② 开始录制」后才绘制摄像头帧，`preview` 态黑屏属预期；先前看到影像是因为已进入 `recording` 态。
  2. **成片无声**：`canvas.captureStream()` 只含视频轨，未并入 getUserMedia 的音频轨 → 成片必然无声，是 spike 代码缺口非设备问题。**已修**：`startRecording()` 里 `cs.addTrack(audioTrack)`，代码层自检新增断言、9/9 通过。**修复后声音尚待真机复测。**
  3. **重置后画面不消失**：`reset()` 已清 stream/recorder/blob 引用（诊断正确），但 canvas 是持久位图、不主动擦除就留最后一帧，不影响验证。
- WebKit Bug 315091（录 >20 秒画面冻结）：**35 秒录制未复现冻结**，`start(1000)` timeslice 规避在 iOS 真机有效。

### D. 交付闭环 —— ⚠️ 需补后端（非技术否决）
- 点「④ 下载成片」：无存储位置菜单、不落相册/文件 App，而是内联播放最后一帧。
- 根因：iOS Mini App（WKWebView）不支持 `<a download>` 保存本地 blob，与 §3D 预判一致。
- 可行路径（均需后端）：bot `sendVideo` 把成片发回聊天让用户存照片；或上传公网 HTTPS 后 `Telegram.WebApp.downloadFile(url)`（带正确响应头）。

### 总结论（更新）
从"部分可行、决定性未知在真机"升级为：**技术闭环在 iOS 真机成立**（摄像头 + 提词入画 + 成片生成全 PASS）。唯一缺口是交付后端，属工程投入而非技术风险。**建议：值得做**，下一步补交付后端 + 真机复测修复后的声音，再决定是否接内部轨道。全程不接收银台、不收费。

### ⚠️ 2026-12-14 晚复核：上面「文字随换行滚动」是误判，闸门 2 改判修后待验
用户第二次真机录 19.6 秒（用户自备第二台设备拍屏，mp4 含现场音）。逐帧抽帧 0.5/4/8/12/16/19.2s：**文字块位置六帧完全相同**（摄像头画面在变，所以不是整片冻结）。根因 `end = max(0, contentH - bandH*0.7)`：竖屏 `bandH=538px`、默认稿 4 行 `contentH=180px` → `end=0` → 第一帧 offset 被 clamp 到 0，永不滚动。已修为 `(lines-1)*lineH` + `end>0` 才 clamp；代码层新增 `scrollEndPx>0 && offsetPx>0 && finished===false` 断言；9/9→10/10。**修复后尚未真机复测，闸门 2 不能算 PASS。** 另外该 mp4 是拍屏录像、不是导出成片，其音轨不能作为"导出片有声"的证据；"画面后期卡住"也需通过单独播放导出片才能判定是否 WebKit 冻结。复测步骤见 `GO-NOGO.md` 末尾。

---

## 0. 测试纪律与边界（先读）

- **本机没有真机、没有 Telegram 客户端**：运行的是 Windows 上的桌面 Chromium（`--use-fake-device-for-media-stream` 假摄像头）+ 桌面 Playwright WebKit。
- **桌面 WebKit ≠ iOS WKWebView**：本报告的 WebKit 结果只能说明"桌面 WebKit 内核探测不到 getUserMedia/MediaRecorder"，既不能证明 iOS 能用，也不能证明 iOS 不能用。
- 因此下文每个问题都拆成两栏：**代码层已验证**（本报告能给证据）与**待真机验证**（必须用户照清单做才能定论）。
- 本 spike **不新增付费墙、不接收银台、不用 Stars**。页面里的 `Entitlements.enabled` 只是内部轨道档位开关（默认 `false`=标清），与 Pro/Stars/400⭐ 无关。
- 悬浮提词已于 §8.75 永久放弃；本 spike **不含悬浮代码、不开悬浮章节**。否掉悬浮 ≠ 否掉录制。

---

## 1. 环境

| 项 | 值 |
|---|---|
| 运行机 | Windows（WorkBuddy 本机），Node v22.23.4 |
| 浏览器（代码层） | Playwright Chromium（假摄像头/假麦克风，1280×720@20fps）、Playwright WebKit 桌面版 |
| 真机 | **无**（未提供 iPhone/Android + Telegram 客户端） |
| Telegram 版本 | **无**（未接入） |
| 复现命令 | `CODEBUDDY_SAFE_DELETE_ENABLED=0 node spike/hd-record/verify-code-level.mjs` |
| 手工页面 | 起任意静态服务器托管 `spike/hd-record/index.html`（`http://localhost` 属安全上下文），浏览器打开按 1→4 步点 |

> ⚠️ 真机复测环境（机型/iOS 版本/Telegram 版本）**留空**，见第 7 节清单，由用户填写。

---

## 2. 代码层验证结果（8/8 通过，非真机）

| # | 检查 | 预期 | 实际（report.json） |
|---|---|---|---|
| 1 | 速度模型同源口径自测 | 5 向量全过 | 全过：250字/60px→10px/s；中英混合→15；短稿→20；1.2×→12；CPM→150 |
| 2 | 四类失败错误名分类齐全 | 4/4 | 4/4 + 别名（PermissionDeniedError 等） |
| 3 | getUserMedia 拿流（假设备） | ≥1 视频轨 | 1 视频轨 + 1 音频轨，settings width=1280 height=720 frameRate=20 |
| 4 | 提词文字写入 canvas | textDrawn=true | true（lines=2） |
| 5 | canvas 尺寸 | ≥720×1280 竖屏 | 720×1280；高清档 1080×1920（代码可选，未真机测） |
| 6 | MediaRecorder 成片 | blob >1000B | video/mp4，321169 B，timeslice=1000ms |
| 7 | 提词文字进画面（像素采样） | 白字占比 >0.2% | 3.45%（2382/69120 采样点）——与旧版 `textDrawn=false` 的关键差别 |
| 8 | WebKit 桌面能力探测 | 完成探测 | gum=missing / MediaRecorder=undefined / captureStream=false / WebCodecs=false（桌面 WebKit，见边界说明） |

附：Chromium 假设备下 MIME 支持 `mp4 avc1.42E01E+mp4a.40.2`、`video/mp4`、`webm vp9+opus`、`webm vp8+opus`、`video/webm` 全 true。

---

## 3. 逐条回答 A–E

### A. 权限与流

**代码层（已验证）**：在安全上下文（`isSecureContext=true`）里，`navigator.mediaDevices.getUserMedia` 存在且能拿到 MediaStream（Chromium 假设备：1 视频 + 1 音频轨）。错误名分类已覆盖 `NotAllowedError / NotFoundError / NotReadableError / TypeError: getUserMedia is not a function`（含别名）。桌面 WebKit 探测到 `getUserMedia=missing`，说明宿主不暴露 API 时页面会走分类路径而非崩溃——但这是**桌面**结果。

**待真机（未验证）**：
- Telegram iOS（WKWebView）能否弹出授权、拿到流 —— **未知**。WKWebView 是否把 `getUserMedia` 暴露给 Mini App 取决于 Telegram 客户端内 WebView 的配置；桌面 WebKit 探测不到 ≠ iOS 一定没有，也 ≠ 有。
- Telegram Android 内置浏览器（Chromium 内核）能否拿到流 —— **未知**（本项目语音 ASR 已有反例：Android 内置浏览器构造子在但无结果，说明宿主裁剪能力，摄像头需单独确认）。
- 失败时实际错误名 —— 需真机触发（拒绝授权/无摄像头/占用）后读 `report.json` 等价字段 `D.gumError.name`。
- **HTTPS + 白名单**：`getUserMedia` 规范要求安全上下文（HTTPS 或 localhost）；公网部署必须 HTTPS。Telegram Mini App 的域名白名单是 BotFather 配置的 Web App URL 域，与"摄像头权限白名单"是两回事——摄像头授权由 OS + Telegram 客户端弹窗决定，白名单只决定页面能否在 Telegram 内打开。**真机需验证：非 https 的 Web App URL 是否直接被 Telegram 拒绝加载。**

### B. 高清（1080p / MIME / iOS 备选）

**代码层（已验证）**：
- 约束 `width/height: {ideal:1280/720}` 在假设备拿到 1280×720；1080p 走 `ideal` 不强制，设备支持才给（代码高清档 canvas 1080×1920，已在代码层可选，`Entitlements.enabled` 打开后生效，未真机测）。
- MIME 候选与探测逻辑正确；Chromium 假设备五种候选全支持，选中 `mp4 avc1.42E01E+mp4a.40.2`。
- 已内置 **timeslice=1000ms**（`MediaRecorder.start(1000)`）：外部证据 WebKit Bug 315091 记录 iOS 26/27 Safari 上 mp4 不传 timeslice 会在 13–16s 后视频轨冻结、音频继续；`start(1000)` 在 iPhone/iPad/Mac 上验证可规避（WebM 不受影响）。
- 桌面 WebKit 探测 WebCodecs=false、MediaRecorder=undefined → 若宿主真没有 MediaRecorder，备选方案需要在真机确认。

**待真机（未验证）**：
- 能否稳定拿到 1280×720 及以上（至少 720p）——iOS/Android 各测一次，读 `D.stream.settings`。
- iOS WKWebView 上 MediaRecorder 是否可用 —— **外部证据相互矛盾**：CSDN 问答称 iOS 16–17 WKWebView 未启用 MediaRecorder；WebKit Bug 315091 又显示 iOS 26/27 Safari 上 mp4 录制"能用但有冻结 bug"。二者环境不同（WKWebView vs Safari），**只能真机定论**。
- 若 iOS WKWebView 无 MediaRecorder，备选（按优先级）：① 逐帧 `canvas.toBlob` + WebCodecs `VideoEncoder`（需真机确认 WebCodecs 是否在 WKWebView 暴露）；② 传帧到 Worker 编码（OffscreenCanvas，仍需 Worker 内有编码器）；③ 传帧到服务端 ffmpeg 合成（最稳但要后端+流量费）；④ Play Android 原生线 / iOS 原生线（AVFoundation），不走 WebView。

### C. 提词入画（关键闭环）

**代码层（已验证，这是本次相对旧 spike 的增量）**：
- 旧 `modules/recording/recording.js` 只 `drawImage(video)`、`textDrawn=false`，**成片不含文字**（§8.77）。本 spike 改为逐帧 `drawImage(video) + fillText` 写进 canvas，再 `canvas.captureStream(30)` + MediaRecorder 录制；像素采样白字占比 3.45% → **文字真的进了画面**。
- **速度口径一致**：不另起时间轴。直接复用生产同源常量 `PACE_CJK_PER_MIN=250 / PACE_LATIN_PER_MIN=600`、`countReadUnits`、`normalPxPerSec`（= 全文像素高度 ÷ 朗读秒数）、`pxPerSec`（base × 倍率）、CPM 换算。5 向量自测证明口径一致；合成时 `offset += effectivePxPerSec × dt`，与生产阅读头 offset 语义相同。
- **横竖屏**：代码用 `orient` 切换 canvas 1080×1920 ↔ 1920×1080；代码层测了竖屏 720×1280，横屏待真机看排版。
- **长文本分页**：`wrapText()` 按 canvas 宽度换行，`contentHeightPx = lines × lineHeight`，滚动窗口 `scrollWindowPx`，读完置 `finished` —— 逻辑闭环，真机长稿验证待做。
- **文字可读性**：半透明底板 `rgba(0,0,0,0.55)` + 白字 + 6px 黑阴影，字体随画幅宽度缩放（`0.042×width`）。真机强光/缩放场景待看。

**待真机**：真实摄像头帧 + 文字的实时合成帧率（是否掉帧）、横屏排版、长稿滚动是否卡在窗口、字体在目标画幅的可读性。

### D. 交付闭环

**代码层（已探测，未接后端）**：
- `Telegram.WebApp.downloadFile` 只接受公网 HTTPS URL，本地 blob 存不进相册——local blob 调用会被拒。需先把成片上传公网 HTTPS，并带 `Content-Disposition: attachment` + `Access-Control-Allow-Origin: https://web.telegram.org`。
- bot `sendVideo` 回传：multipart 上限 50MB，URL 方式 20MB，bot 下载 20MB。
- 本 spike 未上传、未收费，只给路径。

**待真机 / 缺口清单**：
| 平台 | 可行路径 | 缺口 |
|---|---|---|
| iOS 相册 | bot `sendVideo` 把成片发到与机器人的聊天，用户手动"存储到照片" | 需后端上传 + Bot API；Mini App 内无直接写相册 API |
| iOS 文件 App | `downloadFile(httpsUrl)` 落到 Files；或原生桥（UIDocumentInteractionController） | 公网 HTTPS + 正确响应头；原生桥要 iOS 原生线 |
| Android | blob→`<a download>` 或 Telegram `downloadFile`；系统分享 intent | 真机确认 Telegram 内置浏览器是否允许下载/分享 |
| 通用 | 公网对象存储 + CDN 中转 | 后端接口、鉴权、大小限制、隐私合规（人脸出镜） |

### E. 总结论

**部分可行（Partial）。**
- ✅ 代码层最小闭环成立：摄像头抓取 → 提词逐帧合成入画（速度口径与生产一致）→ MediaRecorder 成片 → 下载入口。8/8 通过且有像素级证据。
- ❓ **决定性未知全部在真机**：A（iOS/Android 能否调摄像头）、B（720p+ 与 iOS MediaRecorder）、D（成片能否存下/分享）。这三项本机无设备、无法验证，不能写成"可行"。
- **是否值得继续投入：值得，但只值得做一次廉价真机探针，不值得现在铺交付后端。** 理由：代码层已把最难的"提词入画 + 速度同源"打通（这是自研增量），剩下的成败系于一个二元问题——Telegram WebView 是否给摄像头。建议按第 7 节先跑 30 分钟真机探针：iOS 拿到流 → 继续做交付闭环；iOS 拿不到 → 立即止损，转 Play Android 原生线 / iOS 原生线 / 第二台设备遥控（§8.75 替代路径），不要在 WebView 上继续投入。

---

## 4. 失败证据（代码层，供对照）

- 桌面 WebKit 能力探测（`report.json → webkit.capability`）：`getUserMedia=missing`、`MediaRecorder=undefined`、`captureStream=false`、`WebCodecs=false`、五种 MIME 全 false。**再次强调这是桌面 WebKit，不是 iOS WKWebView**，只用来证明"宿主不暴露 API 时分类路径不崩"。
- 无真机截图/日志：本机无 Telegram 客户端，A/B/D 的真机证据字段留空，待第 7 节填写。

## 5. 与生产隔离的证明

- 生产 `index.html` 未被本 spike 修改（脚本只起本地 HTTP 服务托管 `spike/hd-record/index.html`）。
- 卸载：直接删 `spike/hd-record/` 目录即可，主程序零改动。
- 无悬浮代码、无付费墙、无收银台、无 Stars。

## 6. 复现步骤（代码层）

```bash
cd C:/Users/maste/WorkBuddy/2026-10-31-05-47-23
CODEBUDDY_SAFE_DELETE_ENABLED=0 node spike/hd-record/verify-code-level.mjs
# 看输出 8/8 PASS，细节在 spike/hd-record/report.json
```

手工看合成效果：用任意静态服务器托管 `spike/hd-record/index.html`，浏览器打开 → 点"运行能力探测" → "① 开摄像头" → "② 开始录制" → 等 3 秒 → "③ 停止并生成" → "④ 下载成片"，播放成片确认文字在画面里。

---

## 7. 真机复测清单（用户照做，逐项回填）

> 环境填写：机型 __________ · iOS/Android 版本 __________ · Telegram 版本 __________ · Web App URL（https）__________

| # | 操作 | 预期 | 实际（回填） | 对应问题 |
|---|---|---|---|---|
| 1 | 在 Telegram 内打开 spike 页（先确认 Web App URL 是 https 且已配 BotFather 白名单） | 页面打开，"能力探测"显示安全上下文=是、getUserMedia=function | | A |
| 2 | 点"运行能力探测"，记录 capability 全文 | MediaRecorder/captureStream/MIME 真机值 | | A/B |
| 3 | 点"① 开摄像头"，看系统是否弹授权、屏幕顶部是否出现摄像头指示点 | 弹授权；允许后状态=preview，视频轨≥1 | | A |
| 4 | 若失败，记录 `D.gumError.name` 与中文含义 | 具体错误名（NotAllowedError 等） | | A |
| 5 | 开摄像头后读 `D.stream.settings.width/height/frameRate` | ≥1280×720（至少 720p） | | B |
| 6 | 把档位切"高清"（真机探针可临时在控制台 `__HD_SPIKE_API__.setEntitlements(true)`）后开录 20 秒 | 成片 1080p 且不冻结（timeslice=1000 生效） | | B |
| 7 | 若第 2 步 MediaRecorder=undefined：测 WebCodecs（`typeof VideoEncoder`）与 Worker 内 OffscreenCanvas | 至少一条备选编码路径可用 | | B |
| 8 | 录 3 秒后停止，点"④ 下载成片"，播放 | 文字在画面里、滚动速度正常 | | C |
| 9 | 横屏录制一段 + 粘一段长稿（>500 字）录 10 秒 | 横屏排版正常、长稿不卡在窗口、能读到末尾 | | C |
| 10 | iOS：把成片通过 bot `sendVideo` 发到聊天，长按存照片；试 `downloadFile(公网URL)` 落文件 App | 相册/文件 App 可见 | | D |
| 11 | Android：点下载 / 系统分享 intent | 本地保存或分享成功 | | D |

> 回填后把 `report.json` 里 `deviceClass` 改成真机值（如 `iOS 17.x / Telegram 10.x / iPhone 15`），并把真机 `capability` 附在报告第 4 节，才算把"待验证"翻成"已验证"。
