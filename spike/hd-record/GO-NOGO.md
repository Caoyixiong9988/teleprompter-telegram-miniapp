# 视频功能 Go / No-Go 决策卡（30 分钟真机定生死）

> 实验性 · 未上线。只读这张卡即可做决定；详细证据见 `REPORT.md`。
> **不需要做满 11 步**——按下面的闸门顺序，不过就停，能省 80% 的时间。

---

## 第 0 步：让 Telegram 能打开 spike 页（唯一的前置，约 5 分钟）

spike 现在是本地文件，Telegram 里打不开。二选一：

- **A（推荐，不碰生产）**：把 `spike/hd-record/index.html` 单独传到一个公网 HTTPS 地址（新开一个 Cloudflare Pages 项目，只放这一个文件）。
  - ✅ **已部署（2026-12-14）**：独立项目 `teleprompter-hd-spike`，公网地址
    **https://teleprompter-hd-spike.pages.dev**（部署版本 `https://a2a49588.teleprompter-hd-spike.pages.dev`）。
    只含单个 `index.html`，无生产代码；生产项目 `teleprompter` 未改动。直接拿这个地址填 BotFather 即可。
  - 重新部署命令（如需更新 spike）：
    `cd output/hd-spike-deploy && cp ../../spike/hd-record/index.html . && npx wrangler pages deploy . --project-name teleprompter-hd-spike --branch main`（需先 export CLOUDFLARE_API_TOKEN）。
- **B（更快但动生产）**：把该文件作为 `/hd-spike/index.html` 加进现有 Pages 的 `dist/`，重新部署 `teleprompter` 项目。

然后 **不要改生产 bot 的 Web App URL**（会影响真实用户）。用 @BotFather 新建一个测试 bot：`/newbot` → `/newapp` → Web App URL 填上面的 spike 地址 → 把测试 bot 的 Mini App 在 iPhone 上打开。
（生产 bot 的 Web App URL 保持指向生产 index.html，互不干扰。）

---

## 闸门 1 · 摄像头能不能调？（**否决项**，约 10 分钟）

在测试 bot 的 Mini App 里：点「运行能力探测」→ 点「① 开摄像头」。

| 看到什么 | 判定 | 立即动作 |
|---|---|---|
| 弹系统授权，允许后状态变 `preview`，视频轨≥1 | **PASS** → 进闸门 2 | 继续 |
| `getUserMedia=missing`，状态 `error :: TypeError` | **FAIL** | 停。WebView 内核没暴露 API → 转 Play Android 原生线 |
| 错误 `NotAllowedError` | 不算 FAIL | 去 iOS 设置 → Telegram → 开相机权限，重试一次；仍拒绝才判 FAIL |
| `NotFoundError` / `NotReadableError` | 环境 | 换一台有摄像头/没被占用的设备再测一次 |

**这一关是生死线**：iOS WKWebView 拿不到摄像头流，整个"WebView 内录制"方案就不成立，后面不用测。

---

## 闸门 2 · 能不能录出可用的成片？（约 10 分钟）

点「② 开始录制」→ 等 5 秒 →「③ 停止并生成」→「④ 下载成片」→ 播放。

| 看什么 | 判定 | 备注 |
|---|---|---|
| 成片播得出、画面里有白色提词字、文字在滚动 | **PASS** → 进闸门 3 | 代码层已 8/8 证过，真机主要看帧率和清晰度 |
| 成片黑屏/无文字 | FAIL | 记下 `composite.textDrawn`，回传给开发 |
| 录 >20 秒后画面冻结、声音还在 | 已知坑 | 报告 WebKit Bug 315091；`start(1000)` timeslice 已内置，若仍冻结需真机确认 |
| 只有 720p，够不够？ | 产品判断 | 需求是"至少 1280×720"，720p 即达标；1080p 勾「内部测试开关」再录一次 |

---

## 闸门 3 · 成片能不能交付到用户手里？（约 10 分钟，**最容易被忽略**）

这是"能不能上线"的真正瓶颈——录出来存不下 = 功能没用。

| 平台 | 怎么测 | PASS 标准 |
|---|---|---|
| iOS | 录完让测试 bot 用 `sendVideo` 把成片发回聊天，长按视频看能否「存储到照片」 | 相册里能看到视频 |
| iOS | 把成片传公网 HTTPS，调 `Telegram.WebApp.downloadFile(url)` | 文件 App 里能看到 |
| Android | 点「④ 下载成片」/ 系统分享 | 本地存下或分享出去 |

**没有后端上传接口时这一关必然 FAIL**——这不算技术否決，只是"还缺一个后端"。缺口清单见 `REPORT.md` §3D。

---

## 决策表（填完就下结论）

| 闸门 1 摄像头 | 闸门 2 成片 | 闸门 3 交付 | 结论 |
|---|---|---|---|
| FAIL | — | — | **不加**。转 Play Android 原生线 / 第二台设备遥控（悬浮路线已永久放弃，§8.75） |
| PASS | FAIL | — | **暂不加**。先修清晰度/编码，成本可控再评估 |
| PASS | PASS | FAIL | **可以实现，但要补后端**（上传 + bot sendVideo）。值得做，因为代码层已通 |
| PASS | PASS | PASS | **可以加**。按内部轨道先上，Pro 门禁只锁高清去水印（宪法 §2 已承诺） |

---

## ✅ 真机实测回填（2026-12-14，iPhone OS 18_7 + Telegram iOS）

**结论：PASS + PASS + 需补后端 → 决策表第 3 行「可以实现，但要补后端」，值得做。**

| 闸门 | 实机结果 | 证据 |
|---|---|---|
| 闸门 1 摄像头 | ✅ **PASS** | 授权弹窗点允许后状态 `preview · 拿到 1 视频轨 / 1 音频轨`，能看到本人影像；`getUserMedia=function`、`MediaRecorder=function`、`captureStream=true`、`isSecureContext=true`、`protocol=https`、`host=teleprompter-hd-spike.pages.dev` |
| 闸门 2 成片 | ✅ **PASS** | 录 35 秒成片能播（进度条 00:36），白色提词字清楚叠在摄像头画面上、随文字换行滚动，`SD · spike（未上线）` 水印在；**WebKit Bug 315091 冻结未复现**（`start(1000)` 规避有效）。当时成片**无声**——根因是 spike 只用了 `canvas.captureStream()` 未并入音频轨，非设备问题，已修（见下） |
| 闸门 3 交付 | ⚠️ **需补后端** | 点「④ 下载成片」无存储位置菜单、不落相册/文件 App，而是内联播放 last frame——iOS Mini App（WKWebView）不支持 `<a download>` 本地 blob 保存，属 `REPORT.md` §3D 预判。需后端上传公网 HTTPS + bot `sendVideo` / `downloadFile(httpsUrl)` |

**测试中发现并已修复**：成片无声。修法 `cs.addTrack(audioTrack)` 把 getUserMedia 音频轨并入合成流（`index.html` `startRecording()`），代码层自检新增「音频轨并入合成流」断言，9/9 通过。**此修复尚未真机复测声音**——下次真机录一段需确认成片有声音。

**"开摄像头黑屏"不是 bug**：spike 页的 canvas 只在点「② 开始录制」后才绘制摄像头帧，`preview` 态画布是黑的属预期；上次看到影像是因为已进入 `recording` 态。

**"重置后画面不消失"不是 bug**：`reset()` 清了 stream/recorder/blob 引用（诊断正确），但 canvas 是持久位图，不主动擦除就留最后一帧，不影响验证。

---

## 提交给开发的证据（每次测试都存这几样）

1. 闸门 1 的 capability 全文（页面「运行能力探测」后下方 JSON）——含机型/iOS/Telegram 版本。
2. 失败时 `D.gumError.name`（状态行或 `diag` 面板里的错误名）。
3. 闸门 2 的成片文件 + `D.composite.textDrawn` / `D.stream.settings`。
4. 闸门 3 能否存下的截图。

> 把上面 4 样贴回来，就能把 `REPORT.md` 里的「待真机验证」翻成「已验证」，再决定要不要恢复 Pro 门禁并接收银台。**测试全程不接收银台、不收费。**

---

## ⚠️ 第二次真机复核（2026-12-14 晚）：闸门 2 从 PASS 改判「修后再验」

用户又录了 19.6 秒，反馈「有声音，但画面不流畅、后期卡住不动，文字没有滚动」。逐帧抽帧结论：

- **声音**：用户确认现场有声音；但发来的 mp4 是**第二台设备拍摄真机屏幕**的录像（画面里能看到握持的手和 Telegram 顶栏），其音轨是现场声，**不能证明导出成片有声**。上一轮 `cs.addTrack(audioTrack)` 的修复仍需单独播放导出片确认。
- **文字不滚：确认真 bug，已修**。根因是完成判据 `end = max(0, contentH - bandH*0.7)`：竖屏视窗高 538px、默认稿仅 4 行 180px → `end=0` → 第一帧就把 offset 钉死。已改为 `(lines-1)*lineH`，新增 `scrollEndPx` 诊断，代码层 10/10（新增"offset 实际推进"断言）。
- **画面卡住：未定性**。逐帧看摄像头画面在变、文字块位置不变，所以"卡住"要么是导出片视频轨冻结（WebKit bug 315091），要么是拍摄设备本身掉帧。需按下表重测一次才能定论。

### 30 秒复测（修后必做，做完才算 spike 收尾）

1. 重新部署的 spike 页（同一地址）里**不要改讲稿**，点「① 开摄像头」→「② 开始录制」→ 录 **25 秒**（故意跨过 13–16s 冻结窗口）→「③ 停止并生成」。
2. 看手机屏幕上的提词文字：应从第一行逐行向上移动，25 秒时能看到末尾几行。
3. **截图发我（不用写代码、不用敲控制台）**：页面「3 · 录制 + 提词合成」面板里，黑色画布**上方**有一行浅灰小字，录制时每秒自动刷新，长这样：
   `位移 32px / 终点 135px · 滚动中 · timeslice=1000ms · 音轨=1`
   - 这就是 `D.composite.scrollEndPx / offsetPx / finished` + `D.recorder.timesliceMs` 的可视化，**直接手机截图发我即可**。
   - 画布**下方**还有一段更全的 JSON 诊断（`composite` / `recorder` 全文），一并截到更好。
   - 录制中和停止后都会自动刷新（本轮补的缺口）；若看到「尚未开始录制」说明没录上，重录一次。
4. **把导出成片单独播放**（不要拍屏幕）：确认 ① 有声音 ② 文字在动 ③ 到最后不冻结。`timeslice=1000ms` 已在第 3 步状态行里直接可见，无需另外取。
5. 三项都 OK → 闸门 2 才算真 PASS，再进闸门 3（后端交付）。**在此之前不要开工生产模块，否则会把错误判据带进生产。**

---

## ✅ 第三次真机回填（2026-12-14 20:54–20:57）：闸门 2 正式 PASS，spike 收尾

用户按新状态行录了两段（20:54 / 20:57），回传 5 张真机截图。**决策卡三闸门最终结论：1 PASS / 2 PASS / 3 需补后端 → 第 3 行「可以实现，但要补后端」，Spike 测试到此完成，可以开工生产模块。**

| 证据（截图原文） | 判读 |
|---|---|
| `位移 180.21px / 终点 180px · 已读完 · timeslice=1000ms · 音轨=1`（20:54）；`位移 180.2px / 终点 180px · 已读完`（20:57） | **文字修复真机生效**：offset 从 0 走到 180.21px 才 `已读完`，不再是旧版恒 0；多行稿读完自然停，符合预期，不是 bug |
| 用户口述「文字大概率太短虽然动了，但是到后面就不需要继续滚动了」 | 语义正确：稿读完就停；想验证持续滚动需粘 >500 字长稿，属可选验证非阻塞 |
| 用户口述「我的影像到片尾未出现冻结」 | **WebKit Bug 315091 未复现**，`start(1000)` 规避在 iOS 真机持续有效；两次录制到片尾都正常 |
| `captureStreamTracks: 2`、`audioTracksMerged: 1`、`errors: []`、`blob type=video/mp4 size=29058667 / 20625012` | 音视频双轨都在、成片 20–29MB 非空、零错误；上一轮无声修复真机坐实 |
| `sdkDownloadFile.available=false`、`acceptsLocalBlob=false`、note「downloadFile 只接受公网 HTTPS URL；本地 blob 必须先上传到公网，不能直接存相册」、headersNeeded=`Content-Disposition: attachment` + `Access-Control-Allow-Origin: https://web.telegram.org` | 闸门 3 缺口**再次真机复现**，与 §3D 预判完全一致；不是技术否决，是缺后端上传 + bot sendVideo |
| 档位下拉「高清 1080p 无水印」灰色不可选，内部测试开关未勾选 | **预期行为**：`syncHdFlag()` 规定必须先勾「内部测试开关」才解禁高清；本轮未测高清档，1080p 仍属待验证（生产模块 Pro 档必须真机补测） |
| `stream.settings`: width=1280 height=720 frameRate=30 facingMode=user | 720p@30fps 摄像头流达标（≥720p 需求） |

**剩余待验证（不阻塞开工，列给今晚 Pro 门禁模块）**：① 勾内部开关后 1080p 无水印档真机录一段；② 后端交付（upload + bot sendVideo）做完后测「发回聊天→长按存照片」；③ 长稿 >500 字持续滚动。全程不接收银台、不收费。
