# Telegram Mini App 录制导出 spike — 结论

> 由 `node tools/tg-recording-spike.mjs` 生成于 2026-11-29T16:10:18.388Z；浏览器为 Chromium + 假摄像头/麦克风（本地能力探针，非真机结论）。

## 五问结论

1. **Q1 抓流**：能。约束 `getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:720}},audio:true})` 实测 拿到 1 条视频轨 + 1 条音频轨，settings={"aspectRatio":1.7777777777777777,"deviceId":"2768e672205c9529d1bcb676632120816802326552e836858c8149879374dc4f","exposureMode":"manual","exposureTime":50,"focusDistance":50,"focusMode":"manual","frameRate":20,"groupId":"d233679220fbbf7e19bf7c176aaae3190c03ed503b5519b5693cd392809c1a2b","height":720,"resizeMode":"none","screenPixelRatio":1,"width":1280}。Android Telegram WebView 真机另需验证。
2. **Q2 成片不含文字**：是（结构性成立）。canvas 尺寸 1080×1920；`textDrawn=false`；录制状态 saved，blob 141530 bytes / video/mp4。MediaRecorder 录的是 `canvas.captureStream()`，canvas 上下文只画相机帧、从不写文字，提词文字只在上层 DOM → 成片不含文字。
3. **Q3 抢麦**：模块未干预语音跟随。语音替身 start 1→1、stop 0→0；模块既不静默关闭也不强开，真机抢麦现象需 Telegram WebView 实测。
4. **Q4 交付**：`downloadFile`（Mini Apps v8.0+）只接受公网 HTTPS URL，本地 blob 无法直存相册；需先把 MP4 上传到公网 HTTPS 再调 SDK，且服务端要带 `Content-Disposition: attachment; filename=""` 与 `Access-Control-Allow-Origin: https://web.telegram.org`。bot 回传走 `sendVideo` multipart 上传（上限 50MB；URL 方式 20MB；bot 下载 20MB）。spike 阶段只探测两条路径，不接后端、不上传、不收费。SDK 调用记录：[{"name":"downloadFile","args":["{\"url\":\"https://example.com/clip.mp4\",\"file_name\":\"clip.mp4\"}"]},{"name":"downloadFile","args":["{\"url\":\"blob:https://example.com/abc\",\"file_name\":\"clip.mp4\"}"]}]。
5. **Q5 iOS WKWebView**：**未知/需真机**。本机无 iOS 真机，桌面 WebKit 不等价于 WKWebView，不能写成「支持」。

## 模块化隔离结论

- flag 打开且能力正常：录制 UI 注入=true，核心提词 9/9（与基线 9/9 一致）。
- flag 关闭：模块脚本根本不加载，主页面与基线完全一致；`npm run spike:tg` 回归 9/9 通过。
- flag 打开但能力检测失败：模块静默退出，不注册 UI/事件、不报错；`SPIKE_CAPFAIL=1 npm run spike:tg` 回归 9/9 通过。
- 卸载路径：删除 `modules/recording/`，把 index.html 中 `RECORDING_ENABLED` 恢复为 `false`（本仓已为 false），无需其他改动。

- 悬浮能力在 Telegram 线永久放弃：Mini App 拿不到系统级悬浮窗、不能后台运行；本 spike 不含悬浮代码、不做悬浮章节。
- 本线 spike 全免费、不引用任何其他产品线的宪法例外；不接收银台、不设 Pro 闸门。
