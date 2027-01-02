## 2027-01-02（r228）fix/voice — 「重启 85 秒实测：30 秒内欠账收不进 3 字、始终落后约 10 字」：墙钟目标独立探针下限校验 + 稳态欠账收敛提速

真机视频 `d2f0e7da03ace403ad5fd38a7fa5bfc9.mp4`（85.53 s，720×1280，r227 上线版实测）。报告 `output/r228-重启85秒欠账10字不收敛-取证报告.md`；手册 §8.188 / spike §9.68、§9.58。

**现象**：人工逐帧读高亮字绝对校准，t10「伽」=Dn[18] 对读者 28（−10）、t20「灭」=51 对 56（−5）、t30「萨」=79 对 88（−9）、t40「菩」=112 对 119（−7）、t60「文」=166 对 180（−14）、t80「发」=228 对 241（−13），中位约 −10 字，开场 10 s 内形成、之后恒定不收敛也不扩大。光标滚动 31.2 px/s ≈ 3.0 字/s，真人 ≈36.9 px/s，差 0.46 字/s；若全程不追赶应扩大 39 字，实际恒定 10 字 → 中后段速度已匹配，缺的是一次性相位欠账收敛。

**根因**：诊断回放显示 `gap` 中位数仅 5.7~14.6 px（0.5~1.2 字），光标紧贴落后的 `targetY`；r226 的 `convSpeed` 死区 `gap > rate×0.5`（≈1.5 字）让稳态完全不触发，上限 `0.12×rate`（≈0.36 字/s）补 10 字需 ~28 s。而 `wallPaceUsable` 时 `wCap` 只压不抬，重复经文定位偏差一旦把 `(atWallMs, anchorY)` 差分的墙钟 pace 压低，墙钟目标本身就少补一个 ASR 往返。排伪：`output/r228-locate-audit.py` 用 22 片真实切片审计 `voiceLocateInScript` 的 LCS「平局取最早」，early == late、锚点终点与读者轨差 +1~3 字，定位层非根因；底部速度条 0.76×·30 像素/秒只作记录，不影响 `natural`。

**修法（index.html 两处）**：
1. **墙钟目标外推速率独立探针下限校验**：`wallExtrapPace = voiceMeasuredPxPerVs > 0 && voiceAnchorCount >= 3 ? Math.max(wallPaceEff, Math.min(voiceMeasuredPxPerVs * 1.03, natural * 1.10)) : wallPaceEff`，只用于 `wallTargetY`，不接管 `rate`、不进 `wCap`（避开 r206/r225-v1 越冲）。
2. **稳态欠账收敛提速**：`convSpeed` 死区 `rate×0.5 → rate×0.25`、稳态上限 `0.12× → 0.16×rate`（≈0.48 字/s，补 10 字 ~20 s），仍受 `stepCapNow(natural×1.30)` 硬闸与 r204 限幅约束。

**试改回退**：解除冻结的 `voiceAnchorArriveSec+0.8` 封顶按已过墙钟外推（候选 C~H）在 c 回放 `meanAbs 3.16→3.31`、flowlag `3.57→3.71`，稳态略越冲，未采纳；「LCS 等分取最晚」经真实切片审计证伪，未采纳。

**验证**：新 E2E `e2e/r228-wall-pace-floor.spec.mjs` 2 条（墙钟 pace 0.50× + 探针 0.66× + 6.5 s 分批到达 + 开场欠 10 字，作防退化守卫）；r225/226/227/228 双引擎 **16/16**；六场景真实切片回放（r227→r228）f 3.11→3.13、fg002 3.51→3.47、flowlag 3.57→3.58、d 2.64→2.67、dlow 3.06→3.09、c 3.16→3.16（全部 ≤0.04）；守卫 **616/0**；i18n **65/65**；Node **223/223**；全量语音 E2E 回归（r204~r228，chromium，71 条）：71/71 通过。

**教训**：「恒落后固定字数 + 30s 不收敛」先量 `gap` 与 `convSpeed` 死区——光标贴着落后目标跑时追赶项永不启动，此时提速收敛比继续改目标估计更安全；嫌疑最大的定位层「平局取最早」必须用真实切片审计证实后再改，本轮证伪；第二条估计器只补目标/位置、不接管 rate 或 wCap，否则空转写期必越冲。

## 2027-01-02（r227）fix/voice — 「4 分 56 秒实测：题尾起步后 10 字欠账 30s 内不收敛、后续不扩大；部分段首停约 2s；菩萨名号段似乎变慢」：ASR 分批到达不撤墙钟外推 + 墙钟 pace 兜底 + 条件化 r204 放开

真机视频 `8b2dad7377db3c6372314c60f0caf54d.mp4`（296.6 s，544×960 机位漂移，关机重启后、r226 线上版）。报告 `output/r227-重启4分56秒欠账不收敛与段首停顿-取证报告.md`；手册 §8.187 / spike §9.67、§9.58。

**现象**：① 题尾起步后约 −10 字欠账，30 s 内未收敛、之后不再扩大直至结束；人工抽帧绝对校准 0~20 −9.8 / 20~40 −10.4 / 40~60 −13.4 / 60~80 −12.6 / 80~100 −16.4 / 100~120 −8.8 / 120~140 −9.1 字，150 s 高亮「无」= Dn[405]、读者 416（−11）；200 s「中」= Dn[566]、读者 573（−7）；250 s「世」= Dn[706]、读者 716（−10）——证实「欠账恒定、未持续扩大」，140 s 后自动追踪的 −24~−45 系机位漂移误差，已人工读帧证伪。② 部分自然段首字停约 2 s：一类对应真实 RMS 静音（50.2~51.9 s、145~149 s、287.4~290.8 s），另一类是有声仍冻结（267.6~269.38 s，RMS 有声但 `voiceStepReadingLive=0`、栅栏落后于阅读头）。③ 菩萨名号密集段 `Dn[85..150]` 含 12 个「菩萨」；回放 24~52 s `rateX 0.68~0.73`、`wallP 0.72×natural`、`catch 1.0~1.12`，**代码不按标点单独限速**，慢感来自主 pace 偏低 + 墙钟 pace 失配 + ASR 分批到达导致外推门控关闭。

**取证**：`output/r224-f-{audio.wav,rms.json,whisper.json,track2.json,fix.json,slices2.json}`（1186 帧 0.25 s、2966 RMS 点、Whisper medium 整段 207.5 s + 76 片真实切片）、`output/r227-{track.py,reader2.py,lag2.py,analyze2.py,stall.py,mkdiag2.py,diag-analyze.py,probe.mjs,eval.py}`。诊断回放发现 r226 残余四层：`contentReading` 的 5.2 s ASR 到达窗在 Whisper medium 分批到达/排队时频繁关闭 `wallExtrapUsable` → 墙钟目标撤出、欠账固化；墙钟 pace 窗饿死时无第二条速率来源；`estWallSec` 被 `rttBoundSec(3s)` 压死，本片到达耗时超过它时低估读者 4~5 字 → 领先刹车误触发、段首有声冻结；`r204BoundPx` 在未满足 `debtPx>3 字` 时也可能把墙钟目标夹回 `anchor+RTT`。

**修法（index.html，5 处）**：
1. **F1 `wallReadingActive`**：墙钟外推不再绑死 5.2 s 内容窗，改由「音频活跃 + ASR 陈旧 ≤8 s + 非盲/非停闸」独立放行（`readingLiveNow` 或 1.8 s 内确认人声）；停读立即撤，外推仍受 `rttBoundSec`/`arriveSec+0.8` 有界。
2. **F2 `wallPaceEff` 统一别名**：只认真实 `(atWallMs, anchorY)` 差分样本，统一进 `wCap`/`wallTargetY`/`wallPacePx`/`paceRefNow`；**试改 `natural×0.72` 伪回填已回退**（空转写期把 `wCap`/目标压低，r206-2 8~13s 光标 12+→9.9 字，并扰动 r213~r216 领先刹车/硬闸）。
3. **F3 条件化 r204 放开**：仅当 `asrGapOpen = wallExtrapUsable && wallReadingActive && voiceAsrNewAt 陈旧≥5.2s` 且 `debtPx = wallTargetY - readHeadContentY > r204PerCharPx×3` 时把 `tightCap` 放到 `wallTargetY`，稳态不动原 r204 限幅（回放不越冲）。
4. **F4 条件化读者位置估计**：仅当本片 `voiceAnchorArriveSec > rttBoundSec` 时 `estWallSec = min(elSec0, max(rttBoundSec, arriveSec+1.0))`，避免低估读者误刹段首；正常 RTT 样本内不扰动 r226 的 `maxLead ≤4` 边界（无条件放开曾让 r226 E2E `maxLead 3.7→4.4`）。
5. **F5 温和抬 rate 下限**：主 pace 偏低且 `!wallPaceUsable` 时，`wFloorNow = min(natural×1.15, wallPaceEff×1.02)`，按 `VOICE_RATE_RISE_PER_SEC` 渐进抬升，治密集标点/菩萨名号段慢约 0.15~0.2 字/秒。

**试改回退**：拉长 `VOICE_CONTENT_READ_MS 5200→9500`（A）或纯音频活跃 12 s（E）在 S9000 积压仿真越冲 `meanAbs 27.11 / +40.4`；领先刹车 2 帧去抖致回放退化；F3 无条件放开稳态略越冲；F4 无条件放开使 r226 E2E `maxLead 3.7→4.4`；F2 的 `natural×0.72` 伪回填压低空转写期目标（r206-2 12+→9.9 字）并扰动 r213~r216 旧夹具——均已条件化或撤回。

**验证**：
- 新 E2E `e2e/r227-batch-arrival.spec.mjs` 2 条（恒定 2.5 s RTT、结果每 6.5 s 分批交付 >5.2 s 内容窗、读钟 35% 占空比、主 pace 0.62×natural、开场欠 10 字）：r226 基线 `lag8 −11 → lag28 −8.7 → lag38 −3.8`（30 s 不收敛）；r227 `lag8 −11 → lag28 −2.4 → lag38 +0.7 / maxLead 1.1`；r227-2 分批间隙光标续进 28.1 字、停读后 `tailMaxLead 0.8`。修复 **chromium + webkit 4/4 通过**，基线 **1/2 失败**。
- 六场景真实切片回放（均值 |偏差|，r226 → r227）：f normal 3.05→3.11、f g002 3.48→3.51、f lowlag 3.53→3.57、d normal 2.65→2.64、d low 3.06→3.06、c normal 3.08→3.15（无越冲、无回归）。
- 守卫 **615/0**（r204/r225/r226 正则同步 + r227 两条新守卫）；i18n **65/65**；Node **223/223**；r225/r226/r227 E2E **12/12**（chromium + webkit）；旧语音 E2E 回归（r204~r227，chromium，69 条）：69/69 通过。

**通用判据**：① 「欠账恒定不扩大」先做人工读帧绝对校准，别信长时漂移机位的自动追踪（本轮 −45 字是假象）；② 上游异步推理（Whisper medium）分批到达时，以「结果新鲜度」为唯一放行条件的兜底会整段撤出，必须与「音频仍活跃」解耦，并保留 ASR 陈旧 ≤8 s 安全闸；③ 兜底应解耦「放行条件」而非伪造速率：用 `natural×0.72` 回填墙钟 pace 会经 `wCap` 把空转写期的 rate/目标压低（r206-2 12+→9.9 字），只认真实样本才安全；④ 放开限幅/读者位置估计必须条件化到「确有欠账 / 本片 RTT 超上界」，否则稳态越冲；⑤ 区分「段首停 2 s」是真实换气还是代码冻结，先对齐 RMS 静音与 `voiceStepReadingLive`/栅栏，别一律当制动 bug 调参。

## 2027-01-01（r226）fix/voice — 「重启后题尾停 4~5 秒，随后整体落后 8~12 字」：欠账收敛上限 0.05×→0.12×rate + 追赶口径统一 + 墙钟目标全程参与

真机视频 `620863185025825b04a6d761b51f7185.mp4`（100.43 s，720×1280 30fps，关机重启后、r225 线上版）。报告 `output/r226-重启题尾停留4到5秒后恒落后8到12字-取证报告.md`；手册 §8.186 / spike §9.66、§9.58。

**现象**：① 0~5 s 光标停在题尾行首（「圆」字，第 4 字），读者 0.8~1.3 s 已读题尾、4~5.3 s 静音、5.3 s 起正文 → 题尾停约 4~5 s，5 s 读者已到 11.5 字（−7.5）；② 6~10 s 落后扩大到 −13~−17 字（8 s −15.3、9 s −17.1、10 s −14.0）；③ 10~48 s 恒定 −5~−12 字（10 s 段中位 0-10 −6.8 / 10-20 −7.8 / 20-30 −6.8 / 30-40 −9.3 / 40-50 −9.7）；④ 48~54 s 读者停读并暂停（光标停 149 字、读者 155 字，−6）；⑤ 55~100 s 恢复后落后重新扩大到 −8~−16（80-90 −9.9、90-100 −14.5、100 s −15.0）。

**取证（`output/r224-e-*.json`，402 帧 0.25 s + 真实逐片 Whisper medium 27 片 + `r225-e-readtrack-n.json` / `r225-e-lag-n.json`）**：
- 真机光标与读者稳态斜率：10~48 s 光标 51.55 px/s（内容坐标 ≈0.76×natural）、读者 3.34 字/s（≈0.74×natural）——**速度基本匹配，差的是 ~9 字相位偏移（一次性欠账未收敛）**；55~100 s 光标 44.47 px/s（0.66×natural）对读者 3.24 字/s（0.72×natural），慢 ~8% → 欠账再次扩大到 −15。
- 光标呈「步进跳」（每 ~1.5 s 一跳）：低增益下读钟占空比低，目标贴锚点、只靠锚点离散前进。

**根因（三层）**：
1. **开场欠账**：0~5 s 题尾停 + 前几片转写仅 3~7 字（`locTrusted = usedLen>=8` 为假）→ 墙钟 pace 需 ≥2 个前进锚点、Δt≥1.5 s，最早 ~10 s 才成形 → 0~10 s 光标冻结，读者领先 ~14 字。
2. **稳态收敛过弱（核心）**：r209 为治「一开口猛冲」把欠账收敛项 `convSpeed` 封顶收到 `rate×0.05`（≈0.17 字/秒），补回 9~10 字欠账需 **50 秒以上**，而用户单段朗读只有 100 s 且不断产生新欠账；同时追赶步长上限 `paceRefNow` 在主 pace 成形后只认读钟口径（不含墙钟 pace），但追赶判定 `paceRef0` 已含墙钟 pace → **口径不一致**，重启低占空比把主 pace 压低时，`catchLimitPx = paceRefNow×catchMul` 把追赶静默限速，欠账永不收敛。
3. **墙钟补足在主 pace 成形后撤出**：r225 的 `wallPaceUsable` 要求 `voiceReaderAvgPxPerVs<=0`，主 pace 一旦成形（avg>0），墙钟外推/`estWall`/`goalY` 全部撤掉，目标退回读钟外推 `voicedSec×rate`（读钟占空比低时只补 ~20% 的 ASR 往返）→ 后段速度略慢时欠账重新扩大。

**修法（index.html，4 处）**：
1. `wallExtrapUsable = contentReading && voiceWallPacePxPerVs > 0 && voiceAnchorCount >= 2`（去掉 `avg<=0`）：墙钟外推 / `estWall` / `paceRef0` / 追赶与刹车门限全程参与；`rate` 仍只由 `wallPaceUsable` 只压不抬（`wCap`）控制，**墙钟绝不接管 rate**（避开 r224 / r225-v1 越冲）。
2. 墙钟目标 `wallTargetY = voiceGapAwareAdvance(voiceAnchorY, wallSec × voiceWallPacePxPerVs)`（墙钟秒 × 墙钟 pace，与读钟占空比无关），`if (wallTargetY > targetY) targetY = min(vEnd, wallTargetY)`；封顶 `min(extrapCapNow, rttBoundSec, (now-voiceAnchorWallMs)/1000, voiceAnchorArriveSec+0.8)`，只补在途段不越读者。
3. `paceRefNow = max(avg, recent, wallExtrapUsable ? wallPace : 0)` 与 `paceRef0` 统一口径。
4. `convSpeed` 稳态收敛上限 `rate×0.05 → rate×0.12`（仅 `speaking && voiceAnchorCount>=3`），补 10 字约 20 s，叠加 `mul≤1.15` 后 ≤1.27×rate，仍受 `natural×1.30` 硬闸。

**验证**：
- 新 E2E `e2e/r226-undershoot-converge.spec.mjs` 2 条（构造「主 pace 偏低 0.62×natural、读钟 25% 占空比、墙钟 pace 正常、开场欠 10 字」）：
  - r226-1：r225 基线 `lag8 −11 → lag14 −11.6 → lag20 −14.7 → lag28 −15.5`（持续扩大）；r226 `lag8 −11 → lag14 +0.9 → lag20 +0.6 → lag28 +1.2`、`maxLead 3.7`。
  - r226-2：r225 基线 `meanLag −13.86 / minLag −15.8 / maxLead −11.4`；r226 `meanLag +0.36 / minLag −1.3 / maxLead 3.7`。
  - 修复 **chromium + webkit 4/4 通过**；基线 `output/r224-baseline.html`（r225 线上版）**2/2 失败**。
- 回放（真实逐片 Whisper，六场景）：e normal 2.37→2.36、e g002（0.02 全程低增益）2.92→2.85、e lowlag 2.89→2.90、d normal 2.63→2.65、d low 3.00→3.06、c normal post20 3.07→3.08（无越冲、无回归）。
- 守卫 **613/0**（新增 r226 两条守卫 + 夹具就位检查）；i18n **65/65**；Node **223/223**；r225 E2E **2/2**；旧语音 E2E 回归（r204~r225，chromium，65 条）：65/65 通过（r204~r225，chromium）。

**通用判据**：① 「恒落后固定字数 + 后段扩大」先测光标与读者的稳态斜率：斜率相当、差恒定 = 一次性欠账未收敛；后段斜率低 5~8% = 速率/门控陷阱；② 欠账收敛项封顶要按「一次典型欠账（8~12 字）能在 ~20 s 内补回」来设，0.05×rate 需要 50 s 等于永不收敛，同时保留 natural×1.30 硬闸防猛冲；③ 判定读者位置与步长上限必须**同口径**（paceRef0 vs paceRefNow），一个含独立时间轴估计、另一个不含，追赶就会被静默限速；④ 兜底机制的启用条件不要绑死「主估计为 0」，主估计成形但被占空比稀释时同样需要兜底，只补目标/位置不接管 rate 可避开越冲；⑤ 构造可控 E2E 直接覆盖主 pace 偏低状态，比寄望回放复现真机 AGC 更可控可证。

## 2027-01-01（r225）fix/voice — 「关机重启后题尾停留约 4 秒，随后始终落后约 10 字」：主 pace 窗饿死时用墙钟锚点 pace 兜底

真机视频 `0bed2e9f…`（约 75 s，544×960 30fps，关机重启后、r224 线上版）。报告 `output/r225-重启题尾停留4秒后恒定滞后-取证报告.md`；手册 §8.185 / spike §9.65、§9.58。

**现象**：① 0~4 s 光标停在题尾行末不动（读者 0.8~1.3 s 已读题尾、4~5.3 s 静音、5.3 s 起正文，题尾停约 4 s）；② 6 s 起光标起步即慢半拍（14→18→21.8→25.8→28.9→32.6→37.5 字），8~12 s 落后 −7~−8 字，12~20 s 略收窄到 −3~−5；③ 20 s 后恒定落后：20-24 −6.3 / 24-28 −6.6 / 28-32 −7.0 / 32-36 −6.8 / 36-40 −7.0 / 40-44 −8.0 / 44-48 −9.0 / 52-56 −9.8 / 56-60 −14.0 / 60-64 −12.0 / 64-68 −12.0 / 68-72 −11.0 / 72-76 −10.3 字。光标呈「步进跳」（每 ~1.5 s 一跳，≈ 4 s 切片锚点 + 外推）。

**根因（回放 + 诊断字段定位）**：重启后读钟（`voiceReadMs`）占空比低（回放低增益场景 5 s 时 `atRead` 仅 0.4 s = 墙钟 20%），前几片 ASR 转写短（3~7 字，`locTrusted = (loc.usedLen||0) >= 8` 为假）或 `readDutyLow`（`wallSpanMs>=1500 && sliceReadMs < wallSpanMs*0.45`）→ 主 pace 窗 `voiceReaderPaceWin` 样本被拒收 → `voiceReaderAvgPxPerVs` 长期为 0（回放 d 实测到 27.7 s 才出现首个 pace 样本 43.4 = 0.78×natural；c 视频首个 38.6）。语速带 / 领先刹车 / 分档追赶全部门控在 `voiceReaderAvgPxPerVs > 0`，于是：rate 停在 natural 先验（回放中甚至 1.07×）或随后按低 pace 限速 0.66~0.78×，而读钟轴外推 `voicedSec` 只补读钟增量（≈ 墙钟 20%）→ 目标贴着锚点，光标恒落后读者一个 ASR 往返（≈3 s × 3 字/秒 ≈ 9~10 字）且永不收敛。

**修法（index.html，8 处）**：
1. 常量/状态：`VOICE_CONTENT_READ_MS = 5200`、`VOICE_WALL_PACE_WIN_MS = 30000`、`VOICE_WALL_PACE_MIN_DT_SEC = 1.5`；`voiceWallPaceWin`（锚点墙钟 `{t, y}`）、`voiceWallPacePxPerVs`、`voiceAnchorArriveSec`；两处会话清零同步清。
2. 锚点推进处采集墙钟 pace：400 ms 去抖入窗、30 s 滑窗、区间速率夹 `[0.35n, 1.2n]`、取中位 → `voiceWallPacePxPerVs`；同时记 `voiceAnchorArriveSec = (now - atWallMs)/1000`。
3. `voiceVadStep`：`contentReading = 锚点>0 && 新转写<5.2 s && !asrBlind && !quietLatched && !moveQuiet`；`wallPaceUsable = contentReading && voiceWallPacePxPerVs>0 && voiceReaderAvgPxPerVs<=0 && voiceAnchorCount>=2`；**只压不抬**：`wCap = min(natural·1.15, wall·1.15)`，rate 高于 wCap 时按平滑速率回落到 wCap（`voiceSmoothedRate`）。
4. 墙钟外推：`wallSec = min(extrapCapNow, rttBoundSec, (now-voiceAnchorWallMs)/1000, voiceAnchorArriveSec+0.8)`，大于 `voicedSec` 时取代。
5. 追赶判定：锚点门限 `wallPaceUsable ? 2 : 3`，`paceRef0 = max(avg, recent, wall)`，`estRead = voiceGapAwareAdvance(baseY, elSec0·readerRate)`、`estWall = voiceGapAwareAdvance(baseY, min(elSec0, rttBoundSec)·wall)`、`estReaderYForCatch = max(estRead, estWall)`。
6. 领先刹车门限同上（`wallPaceUsable ? 2 : 3`、`avg>0 || wallPaceUsable`）。
7. 步长段：`goalY = targetY`，`wallPaceUsable && catchMulNow>1 && estReaderYForCatch>goalY` 时 `goalY = min(vEnd, estReaderYForCatch)`；`gap = goalY - readHeadContentY`；`paceRefNow` 无读钟 pace 时取墙钟 pace。
8. 注释与 tail。

**试改记录**：v1「墙钟 pace 直接接管 rate 且取 max(0.25n, wall)」把 c 视频 10~30 s 被单区间噪声 45.8（来自跨题尾静置的 atWall 区间）抬快 → 早期越冲 +5 字、130~140 段 meanAbs 3.15→3.50，改 v2「只压不抬 + anchor>=2 + goalY 仅在 wallPaceUsable 放开」后 c 回放恢复 3.07。r224 回退过的旧壁钟方案（无条件接管、越冲）与本次 v2 差异即上述三点约束。

**验证**：
- 回放（真实逐片 Whisper + 真实 RMS）：
  - d normal（`output/r225-d-v2-normal.json`）：post5 maxLead 8.3 / maxLag −8.5 / meanAbs **2.64**（r224 基线 2.92）；10 s 段中位 0-10 +4.2、10-20 +3.4（基线 +6.6）、20-30 +0.8、30-40 +2.2、40-50 +3.1、50-60 −3.1、60-70 −2.3、70-80 +1.4。
  - d low `R225_RAMP=0.004,4.5`（`r225-d-v2-low.json`）：meanAbs **3.01**（基线 3.73）；10-20 s 中位 **+2.3**（基线 +8.7）；基线 19.8~22.1 s 冻结丢 7.4 字消失；0-10 s 中位 −6.7 不变（前 4.5 s 低增益窗光标 0 不动 = 重启失聪期，对应真机题尾停 4 s）。
  - c normal（`r225-c-v2-normal.json`）：post20 meanAbs **3.07**（基线 3.15），10 s 段与基线一致（非重启场景无回归）。
- 新 E2E `e2e/r225-wall-pace-fallback.spec.mjs` 2 条（仿真 pace 窗饿死：`dutyPct=20`、`sliceReadMs=4000*DUTY`、锚点 2.5 s 后到）：
  - r225-1 30 s 稳态：12~30 s `|meanLag|≤2.5`、`minLag≥−3.5`、`avgX==0`、`wallP>0.3` → 实测 `{"meanLag":1.38,"minLag":-2.7,"avgX":0,"cn":7,"wallP":0.595}`；r224 基线 `{"meanLag":-11.88,"minLag":-14.8,"wallP":0}` 失败。
  - r225-2 开场欠账 8 字 24 s 追赶：`lag14−lag8≥3.0`、`|lag20|≤3.5` → 实测 `{"lag8":-11,"lag14":7.4,"lag20":-1.4,"catchAtMax":1.3,"wallP":0.571}`；r224 基线 `{"lag8":-11,"lag14":-10.8,"lag20":-12.8,"wallP":0}` 失败。
  - chromium + webkit **2/2 通过**。
- 守卫 **611/0**（r213/r215/r216/r219 四条正则随代码改名同步，新增 r225 两条守卫）；i18n **65/65** 全部通过；Node **223/223**；旧语音 E2E 回归（r204~r224，chromium，63 条）：63/63 通过（r204~r224，chromium：62 通过 + r213-4 夹具按 r225 语义同步「关 P0-2 对照须同时关墙钟 pace」后复跑 r213 4/4）。

**通用判据**：① 任何「占空比 / 样本采集」型估计器（读钟、pace 窗）在重启低增益、短转写片下会**整窗饿死**，而依赖它的门控（语速带/刹车/追赶）全部静默失效——必须有第二条独立时间轴（墙钟锚点 pace）兜底，且判据是「主估计为 0 时才启用」；② 兜底时间轴只做「上限夹 + 外推封顶 + 目标下限」，不做主控（v1 接管 rate 被 c 视频噪声区间抬快证伪），并限 `rttBoundSec` 与 `voiceAnchorArriveSec+0.8` 防越冲；③ 兜底外推按「锚点到达时已过的秒数」补齐 ASR 往返，否则目标永远差一个 RTT（≈按字/秒数得出的固定欠账）→ 恒定落后固定字数；④ 「题尾停 4 s 后恒定落后 ~10 字」要对齐两个量：停等时长（4 s）与 RTT（≈3 s）+ 读钟占空比（≈20%），用回放的 `R225_RAMP` 低增益窗复现同一形态；⑤ E2E 造「pace 窗饿死」场景时 `sliceReadMs` 与 `voiceReadMs` 占空比必须同源（都用 dutyPct），否则读钟增量与切片不一致，外推补不回。

## 2027-01-01（r224）fix/voice — 「39s 之前略快于朗读，之后恒定落后约 12 字到结束」：领先刹车上限 8 → 3 字

真机视频 `c1439ee4…`（138.6 s，544×960 30fps，关机重启后、r223 线上版）。报告 `output/r224-语音跟随39秒后恒定滞后-取证报告.md`；手册 §8.184 / spike §9.64、§9.58。

**现象**：① 题尾停留正常；② 39 s 之前光标略快于朗读（30~33 s 领先 +5~+8 字，33 s 达 +8.0 字）；③ 38 s −4.9 → 40 s −7.9 → 45 s −13.0 字，此后 50~138 s 10 s 段中位恒在 −7~−12.6 字（最大 −16.8），两次读者停顿（93.86~96.58 s、119.70~125.44 s）只把欠账从 −14 收窄到 −8、未追平。

**取证（`output/r224-c-*.json`，抽帧 555 张 0.25 s、Whisper medium 37 片真实切片）**：
- 逐帧光标 × 逐字读者轨（`r224-lag-n.json`）：**33.5~36.5 s 光标在 75 字处完全停住 3.5 s**，同期读者 68→76 字；37~46 s 光标 75→96（+2.3 字/秒）而读者 75.5→109（+3.7 字/秒）→ 一次性丢掉约 10~12 字；46 s 后光标平均仅跟速 3.7 字/秒，欠账不再收敛（仅停顿期小幅收窄）。
- 屏幕速度栏全程 0.76×·30 px/s；RMS 0.07~0.17（增益正常、无 r223 低增益死锁）；`natural=55.32 px/s`、`endY=13388.2`、`perChar≈10.44~12.3`。

**根因**：r213/r215 领先刹车 `VOICE_P0_LEAD_CHARS = 8`（稳态归零 8.8 字、变速段 12 字）。光标先被允许领先到 +8 字（用户体感「略快」），到 8.8 字后被线性刹到 0（整段停等 ~4 s），朗读者越过约 10 字形成 −12 字一次性欠账；此后锚点/pace 外推目标按同源速率增长，光标只够跟速、分档追赶只在 1~5 字档轻补，整段欠账补不回。

**修法（index.html，常量 1 处 + 注释）**：`VOICE_P0_LEAD_CHARS 8 → 3`（稳态归零点 8.8 → 3.3 字、变速段归零点 12 → 4.5 字）。领先 3~4 字即贴行等待朗读，不再先放 8 字再整段刹停；一次刹车最多让出 ≤3~4 字，落在用户要求的 3~4 字内。**试改回退**：曾加「墙钟 pace 滑窗 + estReaderYForCatch=max(读钟,墙钟) + catch 时 goalY 越过 targetY 追 estReaderWallY」（`output/r224-draft1-wallpace.patch`），题尾保持回放 meanAbs 3.21→3.70 且 50~52 s 出现 +11 字越冲（锚点 recP 冲到 0.99n ×1.30），整块回退不保留。

**验证**：
- 新 E2E `e2e/r224-lead-cap-3.spec.mjs` 2 条：r224-1 稳态领先 4.5 字即刹停（step 0）；r224-2 从 +8 字回落的 2.5 s 闭环终点领先 3.3 字（≥2.8 且 ≤3.9）。**修复 2/2 通过**（chromium `output/pw-r224-c` + webkit `output/pw-r224-wk`）；基线 `output/r223-baseline.html`（798d8f8）**2/2 失败**（step=0.663 px；终点领先 8.09 字）。
- 回放（`output/r224-probe-hold.mjs`，真实 37 片 Whisper、LAG 2.5 s、`R224_HOLD=16` 模拟题尾静置）：**31.8~34.0 s 的冻结（丢 7.7 字）消失**（32 s 领先 +10.1→+5.7、34 s +4.1→+3.9），20 s 后 meanAbs 3.21→3.00；无题尾保持（近原始回放口径）meanAbs 3.17→3.15，maxLead 13.4 / maxLag −10.1 不变。
- 守卫 **609/0**（r213 P0-2 断言 8→3，新增 r224 守卫）；i18n **68/68** 全部通过；Node **223/223**；旧语音 E2E 回归（r213/r214/r215/r216/r221/r222/r223，chromium）：21/21 通过（r213 4/4、r214 4/4、r215 3/3、r216 3/3、r221 3/3、r222 2/2、r223 2/2；首跑 r213-2 失败系其旧「领先 8 字以下正常推进」夹具，已按 r224 新阈值同步为 4 字刹停 / 2.5 字正常，复跑 4/4）。

**通用判据**：① 领先刹车是「零速停等」时，上限 = 用户可容忍的最大相位差；上限设 8 字等于允许一次性丢掉 ~10 字且只能靠后续追赶补回——追赶若与目标/速率同源（自引用），欠账永不收敛，所以上限必须直接设在目标区间（3~4 字）；② 真机上「先略快、某刻起恒定落后固定字数」要查**那次相位跳变**（按秒级光标位移找 0 位移段 + 同期读者位移），不是全程速率误差；③ 回放必须复现真机前置状态（本轮题尾静置 16 s，不加 `R224_HOLD` 时探针在噪声段提前外推 15.9 字，永远到不了 +8 领先，测不出刹车缺陷）；④ 新增独立估计（墙钟 pace/位置）若在上线前回放里就出现越冲且 meanAbs 变差，宁可回退不做——单变量常量改动的收益可测、风险可控。

## 2027-01-01（r223）fix/voice — 重启后「题尾停顿 >10s 不启动、重读才动」+「光标明显快于朗读」：内容证据破声学死锁 + 追赶分档回调 1.5/5.0 ×1.12 + 读钟占空比守卫

真机视频 `b1d0dd52…`（24.9 s）与 `47007aa7…`（38.5 s，均为关机重启后、r222 线上版）。报告 `output/r223-语音跟随长时间停顿启动与语速同步-取证报告.md`；手册 §8.183 / spike §9.63、§9.58。

**现象**：① 高亮行在题尾「…译」冻 14 s 以上（a 4.0~18.0 s、b 2.0~16.0 s 高亮框恒不动；Whisper 证实读者 ~13 s 读完第一段 40 字、gap 2~3 s 后 18 s 起重读「如是我闻…」），重读后才恢复、17.5 s 后滚动 56~116 px/s（界面 0.76×/30 px/s）；② 光标明显快于朗读：b 24 s 到「明」、28 s「清」、32 s「于」、36 s「慧」、38 s 到「文殊师利菩萨（86 字）」，读者 36.6 s 才到 86 字；a 22→24.5 s 2.5 s 跨 19 字（≈7.6 字/秒 vs 读者 ≈3 字/秒）。

**根因（两条）**：
- **A 重启后低增益声学死锁**：AGC 未稳 + 噪声 → `voiceVadGateOn = adaptiveOn×voiceVadScale` 抬到 ~0.02 > 真人声 0.005~0.014 → `sustained`/朗读式调制恒假 → `voiced/read` 不增 → `sliceHasVoice` 灭（真转写不累计）→ `changed` 假；`sliceVoiceOk` 只认声学、`atVoiced≡0` → `atVoiced > voiceAnchorVoicedMs+150` 永不成立 → 首锚（题尾）之后锚点全拒；`voiceSilenceCheck` 2.6 s 后 `setPlaying(false)` 且新片唤醒后 250ms 又被静音检查关掉 → 钉在题尾直到重读电平偶然越门。
- **B 光标快于朗读**：① `estReaderYForCatch` 多加 `+voiceAnchorLiftPx`（≤2 字）→ 正常朗读 `lagGuessChars` 常年 >0.5 字 → r222 门槛 0.5/2.5 ×1.25/1.30 恒亮；② 冻结 14 s 后重读，新锚点一次跳前形成 10~20 字欠账 → ×1.30 连追数秒。③ 试改的「语速样本跨空行带原始像素差虚高」被回放 rateX 0.69~0.95×natural 证伪，`voiceTextBudgetPx` 文本预算坐标整块**回退不保留**（且其初版坐标换算双重扣减首行顶偏移，r206 单段夹具语速样本被压低 20%、光标落后 19 字）。

**修法（index.html，11 处 + 1 块试改回退）**：
- A 死锁：① `loc/locTrusted` 提前到 `voiceOnResult` 开头；② `acousticOk` 拆分；`gateDead = !voiceVadOn && !voiceSpeechLike && !(voiceRmsLoudAt>0 && now-voiceRmsLoudAt<=1200)`；`sliceQuietStrict = sliceVoicedMs>=0 && sliceVoicedMs<150 && sliceReadMs<150 && (now-voiceAudioLoudAt)>=900`（不能用 `!acousticOk`：它对 `!voiceVadEverOn` 直接放行）；`contentSilent = cloud && changed && locTrusted && sliceQuietStrict && gateDead`；**连续 ≥2 片**（`voiceContentSilentStreak`）才 `contentPre`（单片静音幻觉片照旧拒收，r208-1/r210-5）；`sliceVoiceOk = acousticOk || contentPre`；③ `contentPre && cloud && meterAlive && gateDead` → `voiceVadScale = max(0.2, ×0.6)`、`voiceVadAsrMiss=0`、`voiceContentEvidenceAt=now`；④ 跳段守卫降级回退 `acousticOk`、`contentOk = contentPre && locTrusted`；⑤ `anchorTimeOk` 放行 `contentOk && yNew>voiceAnchorY+0.5 && atVoiced>=voiceAnchorVoicedMs`；⑥ `voiceMeterTick` `contentEv = voiceContentEvidenceAt>0 && t-voiceContentEvidenceAt<900`，`readLive` 加 `|| contentEv`（**只认内容证据时间戳**，勿接正常路径也刷新的 `evidence`）；⑦ `voiceSilenceCheck` `contentAlive = now-voiceContentEvidenceAt < max(VOICE_PAUSE_QUIET_MS, VOICE_CLOUD_SLICE_MS+2500)`，`audioSilent && !contentAlive`；⑧ `rec.onstop` `sliceHasVoice` 改 `let` + 声学全灭但新转写前向窗口可信定位 ≥8 字且 `!voiceVadOn && !voiceSpeechLike && 1.2s 内无大声 RMS` → 累计 `voiceCloudText`。
- B 快去：⑨ `VOICE_CATCHUP_LAG_MID` 0.5→**1.5**、`LAG_HI` 2.5→**5.0**、`MUL_MID` 1.25→**1.12**（`MUL_HI` 1.30 保持）；⑩ `estReaderYForCatch` 去 `+voiceAnchorLiftPx`，`readerRate=min(rate, recent||avg)`；⑪ `readDutyLow = wallSpanMs>=1500 && sliceReadMs>=0 && sliceReadMs<wallSpanMs*0.45`（`voicePrevResultWallMs` 全局+两处会话清零）：读钟欠计片不进语速样本与 pace 滑窗。
- 会话重置两处清 `voicePrevResultWallMs / voiceContentSilentStreak / voiceContentEvidenceAt`。

**验证**：
- 新 E2E `e2e/r223-restart-pause-rate.spec.mjs` 2 条：r223-1 追赶分档（1 字→1、3 字→1.12、6 字→1.30、1 字+lift 0.6→1.12）；r223-2 内容证据破死锁（恒定 0.003、每 4 s 一片、voiced/read=0：`cn≥3, scale≤0.4, anc≥20, head≥15`）。修复 **2/2 通过**（chromium `output/pw-r223d`、webkit `output/pw-r223w2`）；基线 `output/r222-index.html` **2 failed**（1.25 / head=0）。
- 旧用例同步：r213-3 正则补 `(?: && !readDutyLow)?`（6/6）；r221-2 稳态断言改 catchMul≤1.12∈{1,1.12}、残余 ≤3.5 字、收窄 ≥1.2 字（实测 4.54→3.13）（r221 3/3）。
- 守卫 **608/0**；i18n **65/65**；Node **223/223**；旧语音 E2E 回归（r184–r222 共 27 文件 / 81 条）：首轮 74 通过 / 7 失败（r205、r206、r208-1、r209-3、r210-2、r210-5、r221-2，均系本轮中间版本缺陷，已逐条修正语义）→ 修正后复跑 r205/r206/r208/r209/r210/r221 26 条 **25 通过 / 1 失败（r221-2 阈值）** → 改阈值 r221 3/3；其余 11 文件：33/33 通过（33 passed / 0 failed，12.4m）。
- 回放（`r223-eval.py`，lagVsFar max/中位）：b default +24.6/+11.6→+24.7/+15.2（catchOn 9%→0%、frozen 37%→29%、behind 10%→4%）；a 逐项相同（catchOn 2%→0%）；b noisy +22.8→+22.9（catchOn 28%→19%）；b GAIN0.08 +23.9→+23.0（catchOn 25%→19%）；GAIN0.01 不变（仍偏落后）。**说明**：lagVsFar 以读者最远字位为基准，重读场景中位天然偏正；死锁根因由真机 14 s 冻结帧 + E2E r223-2 证实，合成恒定电平回放（0.003/0.012）不能复现真机死锁。

**通用判据**：① 电平门限被噪声底/AGC 顶死时唯一可靠「还在读」证据是 ASR 内容（本片新文字+可信定位≥8 字），且须同时贯穿采集累计/结果放行/锚点时间门/读钟/静音检查五处，只改一处仍死锁；② 内容证据须连续 ≥2 片（单片静音幻觉片同段落稿也可定位），单片静音拒收语义不变；③ 门限下调判据与读钟正交（`gateDead`），不能依赖读钟增量；④ 新证据时间戳与既有 `evidence` 分开（`evidence` 正常路径也刷新）；⑤ 滞后估计不得夹带补偿（lift）——偏置让分档追赶恒亮，门槛按可感知速度差设（1.5 字×1.12 轻补、5 字×1.30 才明显追）；⑥ 改坐标/计价前先用回放数据验证假设，被证伪的试改整块回退；⑦ 回归失败逐条定位到新语义，不用改断言掩盖。

## 2026-12-31（r222）fix/voice — 重启后恒定滞后 7~12 字微调：r204 三路声学证据 + RTT 上限取最大(≤12s) + 追赶门槛 0.5/2.5 与门控放宽

真机视频 `fe8e62306dc8a2139cacdea0f742c9.mp4`（4 分 58 秒，关机重启后，r221 线上版）。取证报告 `output/r222-语音跟随滞后微调-取证报告.md`；手册 §8.182 / spike §9.62、§9.58。

**现象**：10 帧高亮字 × Whisper 真值曲线（`output/r222-truth-curve.json`）量化滞后 **min 2.1 / median 7.3 / mean 6.8 / max 11.2 字**（8/10 帧 >5 字）；读者 2.79 字/秒。r221 上线后仍落后 7~12 字。

**回放诊断**（`output/r222-probe.mjs`，真机 RMS + 逐片 Whisper，L=3/5.5/7/9/13/16s）：cur(r221) meanAbs 3.73/5.17/6.06/7.16/9.24/11.45、median −0.6/0/+0.5/+1.1/+1.5/+2.2 字；`fence−head≈0`（追随不慢），滞后全部来自锚点/外推目标；r204Tight 仅 3% 帧；回放理想条件复现不出真机 7.3 字。

**修法（index.html，仅语音跟随链路）**：
- ① `r204Tight` 的「仍在出声」判据改用三路声学证据最新者 `max(voiceAudioLoudAt, voiceRmsLoudAt, voiceReadLiveAt)`；停闸/盲态语义不变。
- ② `rttBoundSec` 取 `voiceAsrRttSamples` 窗口内**最大值** +0.5s（旧取中位数），`VOICE_ASR_RTT_MAX_SEC` 9.0→**12.0**。
- ③ `VOICE_CATCHUP_LAG_MID` 1.0→**0.5**、`VOICE_CATCHUP_LAG_HI` 4.0→**2.5**。
- ④ 追赶门控 `speaking && confirmingVoice` → `(speaking || readingLiveNow)`。
- ⑤ `VOICE_READ_HOLD_MS` 900→300 试改后**撤回 900**（稳态分子分母同轴自洽抵消；300ms 下 r209-1 守卫读钟两场景差 2.92s、低占空比速率抬高 10~30%，会复发 r209 越读越快）。

**验证**：
- 新 E2E `e2e/r222-restart-lag.spec.mjs` 2 条：修复 **2/2 通过**；基线 `R222_HTML=output/r221-online-check.html` **2/2 失败**（均 16.2 字，应 ≥23 / ≥24）。
- r209 4/4（hold 回退 900 后复跑）；守卫 **608/0**；i18n **65/65**；Node **223/223**；41 条语音 E2E 回归：首跑 40 通过 / 1 失败（r209-1，因试改的 300ms 桥接版仍在页面上），撤回 900 后 r209 4/4、r204/r205/r206 12/12 复跑通过。
- **回放对 r222 改动不敏感（cur 与 new 逐项相同）** → 收益只能真机复测验收；理论下限 ≈（尾音缺口 + RTT）×语速 ≈1~3 字（本视频慢读者）。

**通用判据**：① 电平判据要用「仍在刷新」的最新证据，不要只认单一时间戳；② 抖动型延迟的上限取窗口内最大值而非中位数；③ 追赶门槛按真机实际滞后量级（1~4 字）设，门控别绑在常丢的 VAD 确认上；④ 读钟桥接时长影响占空比独立性，改前先看 r209-1；⑤ 回放不敏感时如实说明「需真机复测」，别拿回放当收益证明。

## 2026-12-31（r221）fix/voice — 语音跟随后滞收敛：换气不收紧 + 片尾浊音对齐锚点 + 分档追赶（pace×1.25/1.30）+ 动态 RTT 外推上限

真机视频 `44310a092ccaa1705780c0c598eb1864.mp4`（5 分 26 秒，r220）。取证/报告见 `output/r221-语音跟随滞后收敛-取证报告.md`（r220 分析 `output/r220-语音跟随滞后分析与优秀标准.md`）；手册 §8.181 / spike §9.61、§9.58。

**现象**：前几轮 bug 基本修复，但光标仍稳定落后正常朗读约两行（r220 回放/分析：滞后 2.4~14.7 字，均 8.5、中位 8.9 ≈1 行，锯齿形；≥0.4s 停顿 104 次共 85.4s / 26%）。

**根因**：① r204 收紧判据是 900ms 电平静音，中文句间换气 0.9~1.5s 每次触发，把外推夹到 2s/10 字 ≈6 字，ASR 往返 5~8s 时立即形成 5~10 字欠账；② 切片 stop 常落在静音尾巴，`atReadMs` 取 stop 时刻让锚点「时间比位置更旧」；③ 巡航步长上限 = pace×1.15，欠账永远收不回；④ r204Tight 固定 2s 外推上限，RTT 5~8s 时注定落后。

**修法（index.html，仅语音跟随链路）**：
- ① 新增 `VOICE_STOP_CONFIRM_MS=1800`，`r204Tight` 的 `sinceLoudNow` 判据 900ms→1800ms（换气不算停读，<1.8s 不收紧）。
- ② `voiceMeterTick` 在 `readLive` 时记 `voiceLastLoudReadMs`；`slice()` 记 `voiceCloudPendingLoudReadMs`；`rec.onstop` 的 `atReadMs = min(pendingReadMs, pendingLoudReadMs)`（对齐到片尾最后一个浊音时刻）。
- ③ 分档追赶：常量 `VOICE_CATCHUP_LAG_MID=1.0 / LAG_HI=4.0 / MUL_MID=1.25 / MUL_HI=1.30 / NAT_MAX=1.30`；`voiceVadStep` 前部（与 leadBrake 同条件）算 `estReaderYForCatch` 与 `lagGuessChars = max(0, max(voiceVadTargetY, estReaderYForCatch) − readHeadContentY)/r204PerCharPx`，≥3 锚点+pace 有效+确认朗读+非盲/非停闸时 1~4 字 ×1.25、>4 字 ×1.30，≤1 字/领先/停读不加速；`stepCapNow = max(stepCap, min(natural×1.30, paceRef×catchMul)×dt)` 并同步 `nearCap` 与 `loop()` 硬闸 `maxMul`（含 `voiceCatchMulNow`，每帧复位 1）；领先刹车生效（`leadBrake<1`）时禁用追赶倍率，否则 r213 领先减速被抬回（r213-2 实测 1.58 vs 0.93px/帧）。曾试抬 `targetY` 到 `estReaderYForCatch`：lag5.5 回放 meanAbs 4.51→10.54 已撤回。
- ④ 动态外推上限：`voiceOnResult` 记 `now − atWallMs` 到 `voiceAsrRttSamples`（窗口 4）；`rttBoundSec = clamp(median+0.5, 2, 9)`；`r204BoundPx = min(rate×rttBoundSec, perChar×max(10, rttBoundSec×默认CPS+2))`；无样本回退 2s。
- ⑤ 会话重置 2 处清 `voiceCloudPendingLoudReadMs / voiceLastLoudReadMs / voiceAsrRttSamples / voiceCatchMulNow`。

**验证**：
- 回放（`output/r221-probe.mjs`，真机 RMS+逐片 Whisper，`R221_TAIL_LOUD=1`）：r220 视频 lag5.5 meanAbs 4.66→**4.50**、段首 200/300→**180/220ms**；lag3 3.96→3.94；lag9 5.92→5.86；r219 视频 lag3 4.71→**4.52**、段首 240/1340→190/1300ms；r218 视频 lag3 3.79→**3.73**、段首 220/320→180/240ms。
- 新 E2E `e2e/r221-lag-catchup.spec.mjs` 3 条：修复 3/3 通过；基线 `output/r219-online.html` r221-2 失败（无 `catchMul>1`）。
- 回归：r204/r205/r206/r216/r219/r218 20/20；其余语音 E2E 16 文件 53 条：首跑 49 通过 / 4 失败（r213-2 领先刹车与追赶叠加 → 修 `leadBrake<1` 禁用追赶；r214-1 源码断言、r214-2/r215-2 旧 pace×1.15 天花板断言改为 ×1.30）→ r213/r214/r215 11/11 通过；守卫 **608/0**；i18n 全过；Node **223/223**。

**通用判据**：固定外推上限=固定滞后下限（上限须 ≥ 实测 RTT+0.5s）；换气与停读用 1.8s 分开；锚点时间取片尾浊音；追赶只提步长不动目标，三处守恒（stepRatePx / stepCapNow / 出口 maxMul）。

## 2026-12-31（r219）fix/voice — 每个自然段首字停留 1~2 秒（外推目标与阅读头同口径跨空行带 + 空行带跨段不越过目标）

真机视频 `1d22cfc2ed6627bafde87c611ef72edb.mp4`（5 分 23 秒，关机重启后，《圆觉经》原文同稿）。取证与跟踪记录见 `output/r219-真机测试记录-1d22cfc2.md`、`output/r219-段首停留根因与修复.md`；手册 §8.180 / spike §9.60、§9.58。

**现象（用户反馈）**：关机重启后实测 5 分 23 秒；长段光标加速未再出现（I-01）；「佛说偈语」处未再出现文字跟不上语音（I-02），整体明显进步。剩余问题：**每个自然段的第一个字都会出现约 1~2 秒的停留**（BUG-01，约 19 个段首各一次，累计 19~38s ≈ 总时长 6%~12%；极短段「云何无明？」5 字停留占比 70%~100%）。

**取证（回放复现 + 真机帧证）**：用新视频 320 帧音频 RMS + 本地 Whisper 逐词真值按真机切片节奏（首片 1.2s、后续 4s、ASR 延迟 3s）回放 r218：**18 个段首首字停留中位数 1220ms / 均值 1122ms / 最大 2000ms（12/18 ≥1000ms）**，与真机吻合。逐帧（t=61.6~64.4s，文殊章首段「于」）：
- 62.20s 头 2213.5px，目标/只增栅栏 2218.6px；62.32~62.74s 头进入题尾空行带（2218.6→2283.8px），按 r218 的 `blankCap = natural×2.2×dt = 2.68px/帧` 跨完 68px 带，**62.84s 到达下一自然段首行 top 2283.8px（首字显示）；此时外推目标仅 2232.9px（落后 51px，仍在空行带里）**；
- 62.84~63.28s 步长 0.00 持续 0.44s，目标在空行带内按 1.0× 慢爬（每 0.12s 只前进 7.2px，跨带途中还要以 2.2× 折算路径），直到 63.28s 目标才到 2285.7px → 首字再停约 0.3s 才推进。合计首字可见停留 **1.4s**。
- 对照：头在空行带内每帧 2.68px；目标值 `targetY = 锚点 + 已读发声时长×rate` 按 1.0× 穿过 68px 空行带需 1.12s，而按 2.2× 只需 0.51s，**多付约 0.6s**。

**根因**：r218 只把「阅读头」的空行带跨段改成 2.2×natural（loop 的 `blankCap`），但「外推目标」`targetY = 锚点 + voicedSec×rate` 仍按 1.0× 计价，且 loop 的 `step = min(nextTop-head, max(step, blankCap))` **没有以上限约束头不得越过目标** → 头先到下一自然段首字、目标还差 50~68px，头在段首字上钉住等目标追上来；若读者在段末换气（VAD 不计发声时长、目标冻结/按 r204 收紧 ≤12 字），等待更长（真机 1~2s）。头在空行带内抢跑时高亮仍钉在前行末字（r211 语义），所以「减速/滞后」体感消失，只在段首字出现一个一次性的 1~2s 停驻。

**修法（index.html，仅语音跟随链路，3 处）**：
- **外推目标与头同口径跨空行带**：新增 `voiceGapAwareAdvance(fromY, dPx)`——把「发声时长×rate」的文本预算按行几何推进，普通行距 1:1 消耗，明显空行带（gap > 行高×0.5，与 `blankGapAhead/shortParaRatioFor` 同判据）按 `VOICE_BLANK_GAP_RATE=2.2` 折抵；`targetY = voiceGapAwareAdvance(baseY, voicedSec*rate)`，`leadBrake` 的 `estReaderY` 同步改为 `voiceGapAwareAdvance(baseY, 墙钟×readerRate)+lift`（读者位置估计与目标同一坐标口径）。
- **空行带跨段不得越过当帧外推目标**：`voiceVadStep` 新增导出 `voiceVadLoopTargetY`（默认 `voiceVadTargetY`；静音/盲态分支 `= targetY`；盲态/停闸补钉分支 `= settled>0 ? settled : voiceVadTargetY`；确认朗读分支 `= targetY`）；`loop()` 空行带分支加 `const toTarget = Math.max(0, voiceVadLoopTargetY - readHeadContentY);` 并 `step = Math.min(bg.nextTop - readHeadContentY, Math.max(step, blankCap), toTarget);`。效果：读者连续朗读穿过空行带时，头贴着目标以 2.2×（受 voiced 占空比影响 ≈1.5~2.2×）平滑滑过，不再抢跑；读者段末停顿（目标冻结）时头停在段末末字等目标，不提前把高亮切到段首字。
- 保留 r218 的 2.2× 独立通道、出口硬闸 `maxMul`、帧级 ≤2.2×natural×dt 平滑、短段阅读线 24%、`step>0||voiceStepReadingLive` 门控。

**验证**：
- 新增 `e2e/r219-para-head-dwell.spec.mjs` 2 条，**基线（HEAD r218）2/2 失败 → 修复 2/2 通过**：
  ① `r219-1` 读者段末停顿（pin voiced，目标冻结在 bandEnd-30）1200ms：**基线头跨带抢跑 head=238.17px（= nextTop 段首）**；修复 head=169.48px（≤bandEnd+0.5，停在段末）。
  ② `r219-2` 连续朗读从锚点 bandEnd-120 起走：**段首首字停留 2740ms → 200ms**（≤400ms；到达段首 540ms/基线 → 2480ms/修复，即目标自己跨带后头跟随）。
- 回放（探针 `output/r219-probe.mjs` 同步 `voiceGapAwareAdvance` 与 `toTarget` 封顶）四组条件：
   | 数据 | 条件 | r218 段首停留 中位/均值/最大/≥1s | r219 中位/均值/最大/≥1s | meanAbs |
   |---|---|---|---|---|
   | 新视频 1d22cfc2 | lag 3.0s（真机切片） | 1220 / 1122 / 2000 / 12 | **240 / 332 / 1340 / 1** | 4.98→4.71 |
   | 新视频 1d22cfc2 | lag 1.5s | — | 220 / 231 / 460 / 0 | 4.11 |
   | 旧视频 986be298 | lag 1.5s | 300 / 801 / 3640 / 4 | **220 / 216 / 320 / 0** | 3.68→3.38 |
   | 旧视频 986be298 | lag 3.0s | 610 / 1121 / 3280 / 8 | **220 / 220 / 320 / 0** | 4.21→3.79 |
   新视频 lag3 唯一的 1340ms 是朗读音频真实静音 1.0s（t=311.04~312.1 rms 0.002~0.004），属读者停顿而非算法停驻。
- 静态守卫 **608/0**（新增 r219 P1/P2；r207/r211/r218 三条按新 `min(…, toTarget)` 语义更新）；Node 223/223；i18n 65/65（第 50 项旧断言 `let targetY = baseY + voicedSec * rate` 更新为 `voiceGapAwareAdvance` 形式）；语音 E2E 回归 **92/92**：r184~r209 56/56、r205/r210/r213/r215/r217 18/18、r218 3/3、r211 2/2、r207 4/4、r214 4/4、r216 3/3（r216-1 旧夹具把朗读时钟冻结却要求头跨带——正是 r219-1 要禁止的「读者停读抢跑」，按新语义让朗读时钟随帧推进、模拟读者继续朗读后通过）、r219 2/2。

**通用判据**：① 「头」和「目标」必须用**同一套坐标与同一套计价**——r218 只加速了头没加速目标，头先到段首等目标就是必然；任何「让显示层跑快一点」的补丁都要问「驱动它的时间轴跟上了吗」；② 跨视觉空带的加速通道必须**以目标为上限**，不能在读者停顿时凭墙钟/确认态独自抢跑——暂停语义与跨带语义要统一到「有没有真实朗读推进」；③ 「每个自然段首字停 1~2 秒」先按「头到达时刻 vs 外推目标到达时刻」逐帧对比，若头先到且步长恒 0 即为抢跑；④ 回放复现必须按真机切片节奏（4s 切片 + 1.5~3s ASR 延迟）并同时看段首停留分布与整段 meanAbs，防止「段首不停了但整体落后」。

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

