## 2026-12-30（r211）fix/voice — 段落空白带单帧瞬移绕过速度上限（1 秒位移 10 字 → 4.5 字）

真机视频 `4abd330d0f2735c21374b22e85c7e553.mp4`（关机重启后复测 r210 线上版，138.97s）。取证报告见 `output/r211-问题清单-空白带瞬移与速度上限.md`；算法完整源码见 `output/光标移动速度算法完整源代码-r211.txt`。

**取证**：140 帧原生 544×960 + 68~118s 5fps 细粒度（0.2s）+ 16kHz RMS + 本地 Whisper 全局对齐逐秒真值（`r211-truth-curve.json`）。实测：① 74~76s 是 72.3~76.2s 静音（3.8s）后的正常恢复，76→77s 5.07 字/秒（临界）；② 真正 >5 字/秒的两次在 **88.8→89.8s（82px≈10.0 字）** 与 **105.4→106.4s（74px≈9.0 字）**，0.2s 内单一突变 52px / 50px；③ 全片同类突变共 4 处（59 / 89 / 106 / 136s），逐帧比对照认全部是**段落换行处的空白带**（如「终而复始。」→「尔时世尊告文殊师」、「大众默然而听。」→「善男子，无上法」），相邻两帧高亮只前进 1 个字。

**根因**：`loop()` 语音跟随分支里 `step = voiceVadStep(safeDt, vEnd)` 已严格夹 `stepCap = natural×1.25 ≤ 5.625 字/秒`，但下游 `blankGapAhead()` 在 `step > 0` 时用 `step = Math.max(step, bg.nextTop − readHeadContentY)` **一步跨完 50~82px（≈6~10 字距）空白带**，直接覆写并绕过 `voiceVadStep` 的全部速度上限。r207 引入这一步跨完是为了避免「按像素匀速扫空白带 1.7~4s、高亮抢先跳到下一行行首」，但把「不留停顿」用「瞬移」实现，就成了 r194/r208/r210 限速体系之外的唯一漏洞，表现为段落处 1 秒移动超过 5 个字。

**修法（index.html）**：
- 新增 `VOICE_BLANK_GAP_RATE = 1.0`：语音跟随的空白带跨段步长改为 `min(bg.nextTop − readHeadContentY, max(step, naturalRate × 1.0 × safeDt))`，与下一行 top 精确衔接、不越过；跨段速度 ≤4.5 字/秒（自然语速）。
- `loop()` 语音跟随出口新增全程序速度硬闸 `if (naturalRate > 0) step = Math.min(step, naturalRate × VOICE_RATE_ADJ_MAX × safeDt)`，任何下游分支不得再突破 natural×1.25。
- `updateReadMark()` / `headTokenIndex()` 在空白带内把行索引回退一行、`frac=1`，高亮钉在前行末字，文稿与高亮同步平滑跨段（消除 r207 的「高亮抢先跳行」）。
- 手动播放与精准计时路径保留原一步跨完，不受影响。

**效果（5fps 实测曲线换算）**：1 秒峰值位移 82px（10.0 字）→ 37px（4.5 字）；0.2s 峰值 52px（6.3 字）→ 7.4px（0.9 字）。

**用例与回归**：新增 `e2e/r211-blank-gap-speed.spec.mjs` 2 条（空白带内高亮钉前行末字；真实 loop 跨空白带单帧/1s 位移硬闸）；`r207-2` 更新为 r211 平滑跨段语义；守卫 `verify-ios-editor.mjs` 589 通过 / 0 失败（新增 r211 断言）；`test_i18n_real.mjs` 65/65、`npm test` 223/223、全量 chromium E2E 全绿。

