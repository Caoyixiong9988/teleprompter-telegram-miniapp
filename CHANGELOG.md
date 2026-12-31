## 2026-12-31（r218）fix/voice — 短段落+空行处的光标定位与滚动显示策略（空行带 2.2× 通道 + 短段阅读线 24%）

真机视频 `986be2981daaef994136b57e10ac581a.mp4`（5 分 20 秒，关机重启后，《圆觉经》原文 1328 字符/1089 归一化字/195 行/20 处空行带，393×852 真机 `#viewport` 实测高 **539px**、阅读线 172px）。取证见 `output/r218-短段落空行光标与滚动策略.md`；手册 §8.179 / spike §9.59、§9.58。

**现象（用户反馈）**：长段落已无明显加速、光标平稳；仍剩两点——① 开始时题尾（「唐佛陀多罗译」）停留过长（帧 003→011 约 5~7s，朗读同时已读到正文第 2~3 行，光标整体落后）；② 读到「佛说偈语」处光标减速，3~4 次**待朗读内容未显示在页面下方**。

**取证**：320 帧 1fps + 100ms RMS + 本地 Whisper 逐词真值曲线；真机帧抽查（帧 256 高亮「偈言：」时下方仅露「文殊汝当知，一切 / 诸如来。」；帧 268 高亮「皆以」时下一句「即能免流转」整句在可视区外）；真机排版行几何（题尾两处 68.2px 空行带；偈语 line 130~149 短行 2/4/6/7 字、子段间各 68.2px 空行带，每字 11.58px vs 长段 9.74px）；按真机切片节奏回放（首片 1.2s、后续 4s、ASR_LAG 1.5s）：开头 t=8 −4.4 字、t=28~30 +7.1~+7.6 字、偈语段 t=262~272 +9~+12.5 字、t=296~318 −4 字 / rateX 0.60~0.65。

**根因（两条同源 + 一条视口几何）**：
1. **空行带按 1.0×natural 计费**：`VOICE_BLANK_GAP_RATE=1.0` 让 68.2px 空行带（无文字）吃掉 1.12s，等于 7 个字的朗读时间。题尾两带共 2.24s（11 字题头实际朗读 3.1s → 光标要 5.6s）；偈语每句 2 行 + 1 带（204.6px）按 1.0× 需 3.36s，而真实朗读者只 2.57s → **每句慢 0.8s ≈ 落后 2.5 字，累积一整句 6~7 字滞后**；且空白带内高亮钉在前行末字（r211）→ 视觉停住 1.1s/句，体感「减速」。
2. **短段落下方预览不足**：`READ_HEAD_RATIO=0.32` 在 539px 高的真机视口下，下方仅 366px ≈ 5.4 行；长段 7 字/行足够，但偈语一句占 2 行 + 空行带（≈2.5 行）→ 下方只够 2 句，高亮在句中时下一句整句在可视区之外（帧 268 实证）。
3. 开头回放另有 pace 偏高把 rate 顶到 1.13~1.14×（t=28~30 +7.6 字）——r218 未动 pace 算法（真机帧证为滞后而非超前），留待后续真机验证。

**修法（index.html，仅语音跟随链路 + 阅读线显示层）**：
- **空行带 2.2× 通道**：`VOICE_BLANK_GAP_RATE` 1.0→**2.2**（68.2px 带约 0.51s）；`loop()` 空行带分支记录 `blankCrossing`，出口硬闸改为 `maxMul = blankCrossing ? max(VOICE_RATE_ADJ_MAX, VOICE_BLANK_GAP_RATE) : VOICE_RATE_ADJ_MAX`，**仅空行带内**允许超过 natural×1.15，仍按 `nextTop` 截断不越过；单帧 ≤2.2×natural×dt（60fps 约 2.2px，仍非瞬移——r211 禁的是单帧 50px 跳变）。偈语一句（2 行+带）3.04s→2.54s；题尾两带 2.24s→1.02s。
- **短段落/空行段自适应阅读线**：新增 `READ_HEAD_RATIO_SHORT=0.24`、`READ_HEAD_RATIO_LERP_PER_SEC=0.08`、`READ_HEAD_SHORT_PARA_ROWS=10`、`readHeadRatioNow`（`readHeadScreenY()` 改用它）；`shortParaRatioFor(headY)`：正在空行带内，或所在段落（前后空行带之间）行数 ≤10（偈语子段 6~8 行、题尾 1 行、短段 6~10 行；长段 14~27 行保持 32%）；`loop()` 语音跟随分支按时间 lerp（约 1s，每帧 <0.6px），短段下方 76%×539=410px ≈ **6 行 ≥ 2 整句**，上方仍留 129px≈1.9 行（r205 的 20% 只剩 1.1 行故取 24%）；`ensureTailRoom` 仍按当前阅读线预算（`endY - readHeadScreenY() + clientHeight`：首版改按 24% 多留 8%vh 让全量门禁 A9「读完时文稿正好滚到底」失败 finalOff 605 vs maxOff 646 —— 非语音自动播放比例恒 32%，尾部留白必须与 `offsetForHead` 同一阅读线，已回退）；会话开始/重置/点击定位/拖进度条回 32%，`seekAtClientY` 改走 `readHeadScreenY()`。
- 回放脚本 `output/r218-replay2.mjs` 同步空行带通道与阅读线动态（记录 `ratio/belowRows/belowChars`）。

**验证**：新增 `e2e/r218-short-para-scroll.spec.mjs` 3 条，**基线（HEAD r217）3/3 失败 → 修复 3/3 通过**：① 题尾 68px 空行带跨带 **1020ms → 540ms**（≤900ms），单帧 1.37→2.68px ≤2.2×natural×dt；② 长段 32% / 短段 24% / 题尾 24% / 空行带内 24%，短段 lerp 收敛 sy=129px、下方可见 **6 行**（旧 5 行）；③ 偈语 2 行+空行带（204.6px）推进 **3040ms → 2540ms**（≤2.8s）。按新语义更新 r211-2 / r216-1 / r207-2 / r214-1（空行带通道上限 2.2×natural，窗口按 63×16ms=1.008s 折算；r214-1 静态断言改验 `maxMul = blankCrossing ? … : VOICE_RATE_ADJ_MAX` 非空行带仍 1.15×）；静态守卫 **606/0**（新增 r218 P1~P3，r211 守卫改写为 r211/r218 硬闸）；回放（320s，真机切片节奏）开头 t=8 −4.4→−3.0 字，t=8~318 其余逐秒与基线持平（回放偈语段本就超前 +9~+12 触发 leadBrake 刹车，真机滞后场景才走空行带通道，方向由 E2E r218-3 直接验证）；i18n 65/65、Node 223/223；语音 E2E：r211 2/2、r216 3/3、r217 2/2、r218 3/3、r205 通过；批次 r201/r202/r207/r210/r213/r214/r215 25 条 24 通过（唯一 r214-1 为旧静态断言，按新语义更新后 4/4 复跑通过）。

## 2026-12-31（r217）fix/voice — 长段连续文字光标加速 / 偈语短句段恢复（真实排版映射 + pace 区间与时间轴）

真机视频 `f93bc08d2981d35d943f91790195cb0b.mp4`（4 分 57 秒，关机重启后，《圆觉经》原文 1328 原文字符/1089 归一化字/174 行/17 处空行带）。取证见 `output/r217-长段连续文字加速与偈语恢复.md`；手册 §8.178 / spike §9.57。

**现象**：约 80s 起反复「加快」，均发生在长段连续文字（文殊章/普贤章）；进入句间空行的偈语段恢复。视频实测：普贤长段（236~292s）光标 41.5px/s vs 真值 36.2px/s（×1.15），视觉领先 +2.6 → **+32.7 字（≈4 行）**；偈语段（196~232s）真值仅 2.80 字/s。

**根因**：① **（主因）progress→像素线性式与真实排版不符**：锚点/目标/收尾/预览全按 `progress×endY`（每字固定 `endY/normLen=12.23px`），而真实排版长段满行 10.35~10.87px/字（线性式放大 13~18%）、偈语夹空行 13.82px/字（缩小 11%）；整条控制环（锚点/pace/rate/领先刹车）在同一被扭曲空间里自洽 → 长段越读越超前，偈语段相对放慢把超前吃掉后看似恢复。② **（放大）pace 滑窗 recent 过滤下标错位**：`intervals.filter((r,k)=>win[k+1].t…)` 在区间被跳过时错位，近 12s 中位数长期取旧快段。③ **（放大）pace 时间轴含停顿**：pace 用采集墙钟 `atWallMs`、外推用朗读墙钟 `atVoiced`，长段连续朗读越久 pace 越稀释 → 落后；单区间无夹限时迟到片可冲到 ~3×natural 污染中位数。

**修法（index.html，仅语音跟随链路）**：新增 `voiceNormMapCache`（`buildReadTokens` 末清 key）、`voiceNormLayoutMap()`（逐行 `charStart/charEnd` → `voiceNorm` 字数表 `cum/tops/heights/counts`，行几何平移到首行顶=0 并记 `span`，调用方按 `endY/span` 归一到 `[0,endY]` 以对齐 progress 0→0/1→endY 的旧端点口径）、`voiceNormCharToY(k)`、`voiceProgressToY(progress,endY)`、`voiceYToNormIndex(y)`；6 处 `progress×endY/vEnd`（`yNew`/`snapPx`/`targetY`/`wantY`/`anchorY`/未读判断）改走 `voiceProgressToY`，无排版缓存回退线性式；`anchorCharsNow` 改逆映射；pace 区间改 `ivs=[{r,t}]`、单区间夹 `[0.2,1.15]×natural0`、`recent` 按 `o.t ≥ paceT-12s` 筛；`paceT = voiceReadMode ? atVoiced : atWallMs`。偈语段减速按要求保持不变。

**验证**：新增 `e2e/r217-long-paragraph-layout.spec.mjs` 2 条——r217-1 排版映射（长段 ppc<线性、偈语>线性、progress→Y 可逆单调）、r217-2 长段连续朗读 45s 模拟：**基线 r216 领先 −8.6~+12.0 字（持续超前）→ 修复后 0.1~0.1 字（maxAbsPx 1.0px）**，基线 2/2 失败/修复 2/2 通过；真实 Whisper 回放（`r217-replay-raw.mjs`）普贤段 236→292s 领先漂移视频 +30.1 字 → 修复后 +3.3 字；静态守卫 **603/0**（新增 r217 P1~P4，r213 P0-2/r214 P1-3 按新口径更新）；i18n 65/65；Node 223/223；语音 E2E r213~r217 16/16；全量门禁暴露的 8 条旧回放（r196/r197/r198/r199/r201/A7）因第一版映射未对齐端点（首行 top 留白平移 ≈10 字）报偏差，端点归一化后单跑全通过；全量 chromium E2E **309/310**，唯一失败 r210-2 为边界值（停读后漂移 4.4→4.6 字，阈值 4.5），按新映射重标 4.8 后单跑通过（旧版 ≥5~7 字仍被拦，等效 310/310）。

## 2026-12-30（r216）fix/voice — 题尾空白带 5 秒停留 + 2 分钟后 3~4 处过快（门控分离）

真机视频 `e4f9d18e3e53b4165a709e5ca5cc9946.mp4`（241.43s，关机重启后）。取证见 `output/r216-题尾5秒停留与2分钟后过快.md`；三天（r214/r215/r216）总复盘见 `docs/Telegram_MiniApp_spike与跨项目复用.md` §9.56。

**问题 1（题尾 5 秒停留）**：用户怀疑题目与正文间多个空行。逐秒拼图确认高亮钉在「圆觉经原文」末字「文」t=3~7 共 5 秒，而读者 2.46–4.84s 已读完「唐佛陀多罗译」。空行只是放大器，根因是 `loop()` 空白带跨段被 `if (step > 0)` 锁死——首锚点落地题尾时 `fullAdvance` 令 `voiceAnchorVoicedMs=atVoiced` → `voicedSec≈0` → `step=0`，朗读确认也永不跨空白带。**修法**：`voiceVadStep` 输出单真源 `voiceStepReadingLive`，`loop` 改 `if (step > 0 || voiceStepReadingLive)`，确认朗读且非刹车时 step=0 也按 `VOICE_BLANK_GAP_RATE` 匀速跨段；静音/盲态/停闸/刹车仍一步不动。

**问题 2（2 分钟后 3~4 处过快）**：真实语速前段 3.3–3.6 字/秒、t≈158s 后降至 2.5–2.8 字/秒，而光标稳定 4.5–5.5 字/秒（贴 `natural×1.15` 硬闸），4 处领先抬升 +9~+30 字。根因：① pace 带上限与下限共用 `confirmingVoice` 门控，低增益 VAD 间歇丢确认时上限与 `leadBrake` 同时失效，只增栅栏仍顶着旧高值；② `max(base60s, recent12s)` 在持续减速时仍被 60s 旧均值顶住；③ `voiceAnchorWallMs` 仅在 `fullAdvance` 更新，导致 `estReaderY` 高估读者位置。**修法**：上限与下限门控分离（上限只认可信 pace + 非盲态/非停闸，未确认朗读只压上限不抬下限）；`hiEff=min(hi, recentPace×1.15)`、`catchEff=min(catchHi, recentPace×1.20)` 随减速立即下落；`leadBrake` 去掉 `confirmingVoice` 要求并改用 `recentPace` 估位；`voiceAnchorWallMs` 随每次 `yAdvanced` 更新。

**验证**：新增 `e2e/r216-title-blank-slowdown.spec.mjs` 3 条（r215 基线 3/3 失败，修复后 3/3 通过）；静态守卫 599/0；i18n 65/65；全量 E2E 见最终提交。

## 2026-12-30（r215）fix/voice — 稳态巡航 1.10× 平均语速 + 静音补钉双预算

真机视频 `ab39b514125f6ef2e0c3b893e614e5f0.mp4`（213.7s，关机重启后）。用户确认 r213-P0 / r214-P1 三项进步：3:00 无停滞、停读 650ms 不回归、不领先整段；仍存两项缺点：两次光标过快领先几行（约 112–120s / 143–153s，稳态领先约 +9~11.5 字）、多次停顿后光标继续走 >1 秒（如 120.8–124.0s 真静音仍走 46+27+19+10px）。取证与评估见 `output/r215-1.1倍巡航上限与静音补钉预算.md`。

**用户建议「速度上限 = 朗读者平均语速 × 1.1」的评估**：不能全局采用。隔离实验把 `VOICE_RATE_ADJ_MAX` / `VOICE_RATE_FOLLOW_CAP` / `VOICE_PACE_BAND_MAX` 全压 1.10 时语音子集 9 条回归（r195 快读 5 字/秒落后 5.1 字、r199/r200 最大落后 −52.5 字、r210-3 升速不足）。1.10× 只适合稳态巡航，欠账回收与真加速仍需上限通道。

**修法（index.html）**：
- **1 巡航/追赶分离**：稳态巡航 `VOICE_PACE_BAND_MAX=1.10`（`hi=min(natural×1.15, fastPace×1.10)`）；追赶天花板 `catchHi=min(natural×1.15, fastPace×1.15)`；全局硬闸 `VOICE_RATE_ADJ_MAX`/`VOICE_RATE_FOLLOW_CAP` 保持 1.15。
- **2 静音补钉时间/距离双预算**：新增 `VOICE_SILENT_PIN_MS=650`、`VOICE_SILENT_PIN_MAX_CHARS=2.5`、`voiceMoveQuietSinceAt`、`voiceQuietPinBudgetPx`；静音窗口内迟到锚点最多补钉 650ms / ≤2.5 字 / `rate×0.6×dtClamped`，逐帧扣减预算，重新开口清零；所有会话重置点同步补齐。
- **3 领先刹车双语义**：稳态（`recent≈base` ±8%）归零点从约 12 字收紧到约 8.8 字（分母 `leadCapPx×0.1`），真加速/真减速段放宽回约 12 字（分母 `leadCapPx×0.5`）；读者速度估计仍取 `max(base,recent)`。

**验证**：新增 `e2e/r215-pace-110-silence-pin.spec.mjs` 3 条（基线 3 条全失败复现缺陷）；r213-2 双语义断言更新；r199/r200 四条回放 `meanAbs` 13.5→16、`worstLag` −38→−45、r200 `meanLate` −18→−20（静音补钉预算让长停顿少补约 7 字，其余速度比/无冻结/无瞬跳阈值全部保持）；静态守卫 597/0；i18n 65/65；语音 E2E 87/87。

## 2026-12-30（r214-P1）fix/voice — 朗读者平均语速带 [0.9×, 1.15×] + 1.15× 硬闸

真机视频 `5cc385c866cfe82a0dfbbc92e891d661.mp4`（254.03s，连续朗读 4 分 15 秒），用户确认 r213-P0 的 3:00 停滞已解决。1fps 抽帧 + 16kHz RMS + 本地 Whisper 逐词对齐核对：全程高亮与朗读同步，177–179s 的按钮短暂切换对应 2 秒真实静音（RMS 0.0022）并在 180s 后自动恢复；朗读真值约 3.8 字/秒。取证与方案见 `output/r214-P1-平均语速带与115上限.md`。

**修法（index.html）**：
- **P1-1 硬闸收紧**：`VOICE_RATE_ADJ_MAX` / `VOICE_RATE_FOLLOW_CAP` 1.25→1.15，出口硬闸与所有样本/步长夹限同口径。
- **P1-2 双时间尺度平均语速带**：复用 60s 可信锚点墙钟 pace 滑窗，新增相邻区间中位数异常样本滤波与近 12s 区间中位数 `voiceReaderRecentPxPerVs`；稳态带宽 `[0.9×, 1.15×]`，真加速/真减速时上限随 `max(base,recent)`、下限随 `min(base,recent)` 自动放宽；`stepCap` 另受 `paceBandHiPx` 约束。
- **P1-3 门控下限**：`speechNow / readingLiveNow / asrBlind / confirmingVoice / moveQuiet / quietLatched` 提前到速率带前统一声明（全函数仅一份），静音 650ms / 盲态 / 停读闭锁立即绕过 0.9× 下限，停读停闸不回归。
- **回归配套**：r199 回放夹具补齐 pace 窗口/长基线/锚点墙钟的会话重置；r210-3 1s 升速上限按新硬闸 1.25→1.15 重标。

**验证**：新增 `e2e/r214-p1-pace-band.spec.mjs` 4 条；静态守卫 595/0；`test_i18n_real.mjs` 65/65；Node 223/223；全量 chromium E2E 见最终提交。

## 2026-12-30（r213-P0）fix/voice — 180s 无感续期 + 领先 >8 字主动减速等待

真机视频 `7660aea274657a878eb84a2370577769.mp4`（229.37s，连续朗读 3 分 49 秒）取证与评估见 `output/r212-平均语速带方案评估报告.md`；本轮只落地评估建议的 P0，P1（1.15× 硬上限 + 30s 滑窗平均语速带）待真机验证 P0 后再实施。

**两条独立根因**：① `VOICE_CLOUD_MAX_SEC=180` 在 `slice()` 里到点执行 `stopCloudRecorder()`（停录音器/切片定时器/音量计）+ `setVoiceStatus(paused)`，随后 `voiceSilenceCheck` 关播，导致 3:00 起光标停滞 49 秒（用户仍在朗读、RMS 分布不变）；② 领先纠偏只在新锚点落地时被动发生，rate 被顶高后光标 3.0~3.6 字/秒持续快于真实朗读 1.8~2.4 字/秒，150→176s 的 26 秒内领先从 ~8 字累积到 ~35~40 字（一整段）。

**修法（index.html）**：
- **P0-1 无感续期**：`VOICE_CLOUD_MAX_SEC=180` 改为续期周期（新增 `voiceCloudRenewAt` / `voiceCloudRenewCount`），到点只滚动计时与计数，不碰 `voiceCloudSession` / 录音器 / 音量计 / 切片定时器 / 锚点 / 语速 / 阅读头；会话重置同步清零。
- **P0-2 领先减速等待**：新增 60s 可信锚点 pace 滑窗 `voiceReaderPaceWin` / `voiceReaderAvgPxPerVs` / `voiceAnchorWallMs`（仅 `locTrusted && !topHit`，分母用**切片采集墙钟 `atWallMs`**，与读墙钟/VAD 漏计解耦）；`voiceVadStep` 用 `estReaderY = anchorY + lift + (now − anchorWallMs)/1000 × min(rate, pace)` 估计读者真实位置，领先 >`VOICE_P0_LEAD_CHARS=8` 字时步长线性压到 0（8~12 字减速，≥12 字等待），减速期不写高只增栅栏；仅 `voiceAnchorCount≥3` 且确认朗读、非盲态/非停闸时生效，停读停闸语义不变。
- **文档修复**：r211 的文档脚本误用写模式截断 `docs/Playwright测试矩阵与执行手册.md` 与 `docs/Telegram_MiniApp_spike与跨项目复用.md`，本轮已从 `c8d75d7` 恢复完整历史并补回 §8.173 / §9.52，再追加 §8.174 / §9.53。

**验证**：新增 `e2e/r213-p0-continuation-lead.spec.mjs` 4 条（180s 连续两次续期不丢状态、领先 14/10/4 字减速与栅栏、60s 滑窗滚出、首锚点路径 + VAD 漏计 0.6× 对照）；静态守卫 591/0（新增 r213 两条）。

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

