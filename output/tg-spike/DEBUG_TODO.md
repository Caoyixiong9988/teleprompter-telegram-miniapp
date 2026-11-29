# Telegram Mini App spike — 今晚/明天真机 debug 清单

> 由 `node tools/tg-spike.mjs` 生成于 2026-11-29T08:13:35.553Z
> 本地结论：stub 核心流程 全过；file:// 打开 成功；真 SDK 加载失败（网络或 CSP）；pages.dev 未检查（需设 SPIKE_PAGES_URL）

## 一、必须先做的真机验证（本地无法替代）

> **支付路线现状（2026-11-29 更新）**：Apple 账户审核已通过（用户提供截图），此前挡住「生产自购」的 App Store 付款面板现在可用。官方测试服免费 Stars 已被锁（GitHub issue #29956：官方回复 "test server aint to get free stars / people abused free stars and they locked it"），所以 **不要照抄上线清单阶段 5 的「用测试 Stars」那行**——那条已过时。当前唯一能端到端跑通的路：生产 bot + 你本人真实小额自购 400⭐ 月付 → 立刻在 `/admin` 全额退款。注意 bot 收到的 Stars 进 bot 余额、不能转回个人账号自循环；频繁自购自退可能被限制。实测结束确认生产 token 已恢复（`BOT_API_TEST` 已删）。

- [ ] 在 Telegram 里打开 Bot（@Dfb9988bot）→ 点 WebApp 按钮；记录是否白屏/卡在加载。
- [ ] 打开后检查 `Telegram.WebApp.initData` 是否非空、`initDataUnsafe.user` 是否有值。
- [ ] 检查 `CONFIG.API_BASE`：pages.dev 下应为 `/api`；file/localhost 下为空。
- [ ] 粘贴一段 ≥40 字的讲稿 → 点播放 → 确认文字滚动、高亮推进、读完计次 +1。
- [ ] 暂停 → 重置 → 确认光标回开头且高亮清除（对应 B8/B9）。
- [ ] 切七语、刷新 → 语言保持（对应 B3）。
- [ ] 完成卡：点 🎴 生成 1080×1350 PNG → 长按保存（Telegram 内 a.download 无效）。
- [ ] Apple 账户审核已通过（截图）→ 重试 400⭐ 内购：下单 → 支付 → 到账 → 退款 → 权益撤销。

## 二、若本地 spike 失败，按此顺序 debug

1. stub 模式核心流程未全过 → 看 `report.json` 的 `modes[stub].core.steps` 与 `diag.pageErrors`，先修纯前端 bug。
2. file 模式 SDK 加载失败 → 本地网络问题，属预期；**真机 Telegram 由客户端注入 SDK，不依赖 telegram.org 网络**。
   **踩坑（本次 spike 实测）**：index.html 第 12 行同步 `<script src=telegram.org/js/telegram-web-app.js>`，
   本地网络不通时该请求长期 pending → 阻塞整个 HTML 解析，出现「title 有但 body 空、#btnPlay 不存在」。
   用 `waitUntil:"commit"` 只能拿到 head，仍无 DOM；正确做法是对 SDK 请求设 3 秒超时后 abort，让页面继续解析。
   E2E 套件用 `page.route(...).abort()` 一直绕开了这个路径，所以从没暴露过。**真机不受影响**，但本地/弱网调试必须知道。
3. file 模式页面打不开（非 SDK 原因）→ 看 `diag.consoleErrors`，通常是脚本语法或 DOM id 变更。
4. pages 模式 apiBase 不为 `/api` → 域名不匹配（注入条件要求 `https://` + hostname 以 `.pages.dev` 结尾）。

## 三、Telegram 约束（本地替身测不出，真机必看）

- WebView 内 `a.download` 被忽略 → 保存成片卡必须走「显示原图 + 长按」。
- 真 SDK 由 Telegram 客户端注入；本地 file:// 加载 `telegram.org/js/telegram-web-app.js` 失败不代表 Mini App 坏了。
- `initData` 是验签/云同步/遥控/支付的身份凭据，必须由 Telegram 客户端提供；本地替身只是假值。
- 国内网络到 `*.workers.dev` 常不通，生产用 pages.dev 同源 `/api` 代理（由 `CONFIG.API_BASE` 注入）。
- 语音跟随在 iOS WKWebView 不支持 Web Speech API（Play/iOS 线同样要面对）。

## 四、可复用经验（供 Google Play APP 参考）

- 真浏览器 + 替身注入 > 纯 jsdom：能覆盖 canvas 真绘制、Web Share、DOM 事件链。
- 替身必须 `page.route` abort 真 SDK，否则 CI 有外网时真 SDK 覆盖替身导致假失败（本 spike 故意反着跑，专门验 SDK 路径）。
- 核心流程要用页面自身函数（`togglePlay`/`onReadComplete`）+ 真实 DOM 事件，不另写一套状态模拟。
- 把「能不能打开」和「核心流程对不对」拆成两层诊断；前者看 console/requestfailed，后者看步骤结果。
