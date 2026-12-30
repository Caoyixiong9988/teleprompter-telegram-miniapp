import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r200：云端语音定位误锚 + 欠账不收敛（重启后突快/停顿/变慢） =================
   真机视频：d87d2b4c156982fe8bd347691c078eb8.mp4（162s，圆觉经 13958 字，iPhone 关机重启后）。
   用户实测：① 55s / 61s 光标突然变快，89s 左右达到几乎最快；② 60s 左右停顿 4~5 秒；
             ③ 105s 后变慢、落后正常语速很多。

   取证（真机音轨逐 20ms RMS + 真实逐片 Whisper + 真实函数回放，对齐 AudioTranscribe 真值时间轴）：
   根因链（三条，缺一条就复发）：
   ① 定位层误锚：旧版云端定位拿【累计快照尾巴】16 字做锚，快照里混着 Whisper 幻觉串
      （「请不吝点赞订阅转发打赏支持明镜与点点栏目」/「优优独播剧场」）与历史切片；
      匹配失败后退到 2~3 字短后缀，「菩萨/善男子」在经文里反复出现 → indexOf 命中几十字前
      的旧位置 → 锚点不前进/倒退（89s 那一片只前进 6 字、真值前进 19 字）。
      假锚点喂给 r199 独立探针 → measX 从 0.97 崩到 0.55 → rate 塌陷 → 90~100s 光标几乎冻住
      （落后真值 49 字）；103s 好锚点到达时整批欠账倾泻 → 「突然变快／几乎最快」。
   ② 欠账不收敛：voiceVadStep 中 gap > rate×2 且光标在锚点之前时 mul=1.0、步长 = rate×dt，
      而 targetY 也按 rate 增长 → gap 永不收敛。一次误锚留下的 20~45 字欠账会永久保留
      （回放 52~96s 恒落后 30~45 字、105~163s 恒落后 20~30 字 = 「变慢、落后很多」）。
   ③ 播放中静音瞬移：quietNow 分支单帧把 head 钉到锚点 → 80.46s/89.43s 单帧 +6~9 字跳变。

   修法：
   ① voiceLocateInScript 云端分支改用【本片转写 hintText】，限制在「上次确认位置附近前向窗口」
      内按 16/12/8 字长分级、LCS 局部对齐（容忍 Whisper 漏字），最短锚 8 字，找不到返回 null；
   ② 实时实测语速样本改为可信定位门控（locTrusted = usedLen ≥ 8 且不被 plausibleChars 护栏回拉），
      探针同样只在可信样本上推进；rate 地板从 0.35 放到 0.2（真慢读不塌）；
   ③ voiceVadStep 叠加欠账指数收敛项 gap/VOICE_GAP_CONVERGE_SEC(3s)，且只在 ≥3 个可信锚点后
      生效（首锚点早期口径未定，叠加会写高栅栏再回退导致启动段停顿），仍受 stepCap=natural×1.25 硬上限；
   ④ quietNow 瞬移只在 loop 不驱动时保留，播放中交给 stepCap+收敛项平滑追。

   同口径实测对照（真实回放：真实 RMS + 真实逐片 Whisper 文本/延迟）：
     指标                            r199 基线        r200
     平均|偏差|（字）                17.6            6.6
     最大|偏差|（字）                49.1@100s       25.1@81s
     rateX 区间                      0.48~1.25       0.60~1.22
     冻结 4s 段                      142~150s        无
     2s 速度比 max                   4.89@103s       2.30@32s
     5s 速度比 max                   5.77@121s       3.23@121s
     |误差| p50/p90                  15.7 / 31.9     4.4 / 16.7 */

const PAGE_URL = pathToFileURL(path.resolve(process.env.R200_HTML || 'index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const SUTRA = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说时文殊师利菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中华及第二月';

// 与 r199 同一真实朗读时间轴（AudioTranscribe 逐句对齐讲稿，含两次长停顿）
const SCHEDULE = [
  [7.12, 15.67, 0, 19], [15.67, 21.61, 19, 37], [21.61, 28.15, 37, 57],
  [28.15, 33.79, 57, 81], [33.79, 37.71, 81, 94], [38.41, 40.45, 94, 103],
  [40.45, 43.77, 103, 119], [44.35, 46.81, 119, 127], [46.81, 50.77, 127, 145],
  [50.77, 53.37, 145, 153], [53.89, 56.17, 153, 165], [56.17, 58.99, 165, 177],
  [58.99, 66.58, 177, 209], [67.12, 68.26, 209, 213],
  [72.92, 79.03, 213, 257], [79.37, 84.98, 257, 292],
  [88.66, 90.85, 292, 312], [90.85, 93.43, 312, 320],
  [93.43, 98.83, 320, 346], [98.83, 102.01, 346, 356], [102.01, 106.65, 356, 374],
  [107.47, 111.07, 374, 388], [111.07, 117.25, 388, 404], [117.25, 122.65, 404, 421],
  [122.65, 125.13, 421, 429], [126.07, 130.27, 429, 441], [130.27, 133.0, 441, 449],
  [135.34, 139.12, 449, 462],
];

const HALLUCINATIONS = [
  '请不吝点赞订阅转发打赏支持明镜与点点栏目',
  '优优独播剧场——YoYo Television Series Exclusive',
  '请不吝点赞订阅转发打赏支持明净与点点栏目',
];

async function boot(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  await context.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
  const page = await context.newPage();
  await page.goto(PAGE_URL);
  await page.waitForTimeout(200);
  return { context, page };
}

/* 真实函数回放：真实朗读时间轴 + 真实 VAD 占空比 + 4s 切片 2s 延迟的 ASR 到达。
   hallucinate=true 时模拟真机 Whisper 幻觉：累计快照末尾拼幻觉串（转写 hint 仍是本片文本）。 */
async function replay(page, { totalMs = 145000, schedule = SCHEDULE, hallucinate = false, constCps = null } = {}) {
  return page.evaluate(({ SUTRA, schedule, hallucinate, totalMs, constCps, HALLUCINATIONS }) => {
    let script = SUTRA;
    while (script.length < 13958) script += SUTRA;
    script = script.slice(0, 13958);
    curLang = 'zh';
    state.scripts = [{ id: 'r200e2e', title: '圆觉经', content: script, updatedAt: Date.now() }];
    state.activeScriptId = 'r200e2e';
    loadActiveIntoEditor(); buildReadTokens();
    let mockNow = 1000000; const realNow = Date.now; Date.now = () => mockNow;
    const endY = readEndContentY();
    const norm = voiceNorm(script);
    const srcLen = norm.length;
    const perCharPx = endY / srcLen;
    const natural = voiceNaturalRatePx(endY);
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = false;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = mockNow; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = mockNow;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0.002;
    state.speedPx = natural;

    const FRAME = 16.7, METER_TICK = 120, ASR_GAP = 4000, ASR_LAG = 2000, HOLD = 320;
    function trueCharsAt(sec) {
      if (constCps != null) return constCps * sec;
      let last = 0;
      for (const [a, b, ca, cb] of schedule) {
        if (sec < a) return last;
        if (sec <= b) return ca + (cb - ca) * ((sec - a) / (b - a));
        last = cb;
      }
      return last;
    }
    function speakingAt(sec) {
      if (constCps != null) return true;
      for (const [a, b] of schedule) if (sec >= a && sec <= b) return true;
      return false;
    }
    let meterAcc = 0, nextAsr = ASR_GAP, sentChars = 0, cloudAccum = '';
    const pending = []; const samples = []; const t0 = mockNow;
    let sliceNo = 0;
    while (mockNow - t0 < totalMs) {
      const sec = (mockNow - t0) / 1000;
      const step = voiceVadStep(FRAME / 1000, endY);
      readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
      voiceHeadFloor = readHeadContentY;
      meterAcc += FRAME;
      if (meterAcc >= METER_TICK) {
        meterAcc -= METER_TICK;
        const sp = speakingAt(sec) && !((sec % 2.2) < 0.15);
        if (sp) {
          if (!voiceVadOn) { voiceVadOn = true; voiceVadEverOn = true; }
          voiceAudioLoudAt = mockNow;
        } else if (voiceVadOn) { voiceVadOn = false; voiceVadOffAt = mockNow; }
        const inHold = voiceVadOffAt > 0 && (mockNow - voiceVadOffAt) < HOLD;
        if (voiceVadOn || inHold) voiceVoicedMs += METER_TICK;
      }
      if (sec * 1000 >= nextAsr) {
        pending.push({ dueAt: nextAsr + ASR_LAG, endChars: Math.floor(trueCharsAt(nextAsr / 1000)), atVoicedMs: voiceVoicedMs });
        nextAsr += ASR_GAP;
      }
      while (pending.length && pending[0].dueAt <= sec * 1000) {
        const p = pending.shift();
        if (p.endChars > sentChars) {
          const newText = norm.slice(sentChars, p.endChars);
          sentChars = p.endChars;
          cloudAccum = norm.slice(0, p.endChars);
          if (hallucinate && (sliceNo % 3 === 1)) {
            cloudAccum = cloudAccum + HALLUCINATIONS[sliceNo % HALLUCINATIONS.length];
          }
          sliceNo++;
          voiceOnResult({ transcript: newText, snapshot: cloudAccum, atVoicedMs: p.atVoicedMs });
          voiceAsrAt = mockNow;
        }
      }
      mockNow += FRAME;
      if (samples.length === 0 || mockNow - t0 >= samples[samples.length - 1].tMs + 1000) {
        const tc = trueCharsAt((mockNow - t0) / 1000);
        samples.push({
          tMs: mockNow - t0, t: Math.round((mockNow - t0) / 1000),
          trueChars: +tc.toFixed(1),
          headChars: +(readHeadContentY / perCharPx).toFixed(1),
          leadChars: +((readHeadContentY / perCharPx) - tc).toFixed(1),
          speaking: speakingAt((mockNow - t0) / 1000),
          rateX: +((voiceSmoothedRate || 0) / natural).toFixed(3),
        });
      }
    }
    Date.now = realNow;
    return { samples, isCloud: voiceIsCloud(), natural, perCharPx, naturalCps: natural / perCharPx };
  }, { SUTRA, schedule, hallucinate, totalMs, constCps, HALLUCINATIONS });
}

function speedRatios(samples, fromSec, win) {
  const byT = new Map(samples.map(s => [s.t, s]));
  const out = [];
  for (const b of samples) {
    if (b.t < fromSec) continue;
    const a = byT.get(b.t - win);
    if (!a) continue;
    const dh = b.headChars - a.headChars, dt = b.trueChars - a.trueChars;
    if (dt > 0.5) out.push({ t: b.t, ratio: dh / dt });
  }
  return out;
}
function at(samples, t) {
  return samples.reduce((best, s) => Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best, samples[0]);
}

test.describe('r200 云端语音定位误锚 + 欠账不收敛', () => {
  test('定位层：本片转写 hint + 前向窗口 + LCS 对齐，幻觉快照不再把锚点带偏（最短 8 字，找不到返回 null）', async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const out = await page.evaluate(({ SUTRA, HALLUCINATIONS }) => {
        let script = SUTRA; while (script.length < 13958) script += SUTRA; script = script.slice(0, 13958);
        curLang = 'zh';
        state.scripts = [{ id: 'r200loc', title: '圆觉经', content: script, updatedAt: Date.now() }];
        state.activeScriptId = 'r200loc';
        loadActiveIntoEditor(); buildReadTokens();
        voiceVoicedMs = 8000; voiceAnchorVoicedMs = 0;
        const norm = voiceNorm(script);
        const res = {};
        // a) 快照尾部混入 Whisper 幻觉串：hint（本片转写）仍应锚到真实位置 232
        voiceCloudAnchorIdx = 200;
        res.halluc = voiceLocateInScript(norm.slice(0, 232) + HALLUCINATIONS[0], norm.slice(200, 232));
        res.hallucTruth = 232;
        // b) 重复输出（dupe）快照：hint 是干净本片文本 → 仍精确落在 140
        voiceCloudAnchorIdx = 104;
        res.dupe = voiceLocateInScript(norm.slice(0, 140) + norm.slice(104, 128), norm.slice(104, 140));
        res.dupeTruth = 140;
        // c) Whisper 漏字（错字）容忍：本片文本缺 2 字仍能靠 LCS 锚定
        voiceCloudAnchorIdx = 300;
        const hintDrop = norm.slice(300, 332);
        const corrupted = hintDrop.slice(0, 20) + hintDrop.slice(22); // 尾锚窗口内挖掉 2 字
        res.drop = voiceLocateInScript(norm.slice(0, 332), corrupted);
        res.dropTruth = 332;
        // d) 不在讲稿里的文本：返回 null，绝不拿错位置充数
        voiceCloudAnchorIdx = 400;
        res.none = voiceLocateInScript(norm.slice(0, 450), '这是一段完全不在讲稿里的文字内容啊');
        // e) r193 重复稿（「云同步1」×400）末尾：循环上界必须覆盖到末尾（原 to-k 会漏末尾）
        const rep = '云同步1'.repeat(400);
        state.scripts = [{ id: 'r200rep', title: '重复', content: rep, updatedAt: Date.now() }];
        state.activeScriptId = 'r200rep';
        loadActiveIntoEditor(); buildReadTokens();
        const rnorm = voiceNorm(rep);
        voiceCloudAnchorIdx = rnorm.length - 24; voiceVoicedMs = 6000; voiceAnchorVoicedMs = 0;
        res.rep = voiceLocateInScript(rnorm, rnorm.slice(-20));
        res.repLen = rnorm.length;
        res.srcBase = 'ok:' + (norm.length > 0);
        return res;
      }, { SUTRA, HALLUCINATIONS });
      expect(out.halluc, '幻觉快照下仍应定位成功').not.toBeNull();
      const pct = (loc) => loc.progress * loc.srcLen;
      expect(Math.abs(pct(out.halluc) - out.hallucTruth), `幻觉快照锚点 ${pct(out.halluc)} 应≈${out.hallucTruth}`).toBeLessThanOrEqual(6);
      expect(out.halluc.usedLen, '短后缀（<8 字）不得作为可信锚').toBeGreaterThanOrEqual(8);
      expect(out.dupe, 'dupe 快照下应定位成功').not.toBeNull();
      expect(Math.abs(pct(out.dupe) - out.dupeTruth), `dupe 锚点 ${pct(out.dupe)} 应≈${out.dupeTruth}`).toBeLessThanOrEqual(6);
      expect(out.drop, '漏 2 字仍应定位成功').not.toBeNull();
      expect(Math.abs(pct(out.drop) - out.dropTruth), `漏字锚点 ${pct(out.drop)} 应≈${out.dropTruth}`).toBeLessThanOrEqual(8);
      expect(out.none, '讲稿里没有的文本必须返回 null，不得退回短后缀误锚').toBeNull();
      expect(out.rep, '重复稿末尾必须仍能定位').not.toBeNull();
      expect(out.rep.progress, `重复稿末尾 progress ${out.rep.progress} 应 ≥0.97`).toBeGreaterThanOrEqual(0.97);
    } finally { await context.close(); }
  });

  test('回放层：长时朗读不再冻结/倾泻，欠账收敛且速度比/误差有界', async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const r = await replay(page, { totalMs: 145000 });
      expect(r.isCloud, '夹具必须走云端路径').toBe(true);
      const rs5 = speedRatios(r.samples, 20, 5).filter(x => x.t <= 138);
      const rs2 = speedRatios(r.samples, 20, 2).filter(x => x.t <= 138);
      const max5 = Math.max(...rs5.map(x => x.ratio));
      const min5 = Math.min(...rs5.map(x => x.ratio));
      const max2 = Math.max(...rs2.map(x => x.ratio));
      expect(max5, `5s 最大速度比 ${max5.toFixed(2)} 应 ≤2.4`).toBeLessThanOrEqual(2.4);
      expect(min5, `5s 最小速度比 ${min5.toFixed(2)} 应 ≥0.42`).toBeGreaterThanOrEqual(0.42);
      expect(max2, `2s 最大速度比 ${max2.toFixed(2)} 应 ≤3.2（r199 基线 4.89）`).toBeLessThanOrEqual(3.2);
      const late = r.samples.filter(s => s.t >= 20);
      const worstLag = Math.min(...late.map(s => s.leadChars));
      // r209 重新标定（-24 → -29）：追赶倍率收紧（ANCHOR 1.5→1.15、VAD 1.15→1.08、收敛项 0.2→0.05）后
      // 快读段欠账回收略慢（r208 -22.2 → r209 -27.5），换朗读中无 1.35~1.7× 冲段。
      // r210 再标定（-29 → -38）：同 r199（长基线夹限 1.08 / 升速 0.35 / 锚点追赶 1.12 → 欠账回收更慢 -35.8）
      /* r215 再标定（-38 → -45）：同 r199（静音补钉 650ms/2.5 字预算，
         长停顿期有意少补 ~7 字；速度比与 meanAbs 阈值不变）。 */
      expect(worstLag, `最大落后 ${worstLag} 字应 ≥-45（r214 -35.8；静音补钉预算 -43.1）`).toBeGreaterThanOrEqual(-45);
      const meanAbs = late.reduce((a, s) => a + Math.abs(s.leadChars), 0) / late.length;
      /* r208 重新标定（5.0 → 6.5）：与 r199 clean 同一份回放夹具。r208 步长天花板改为
         跟实测语速 max(rate, natural×0.6)×1.25（不再恒为 5.625 字/秒）→ 7~9 字/秒快读段
         的欠账回收变慢：meanAbs r207 4.49 → r208 6.13。这是 r208 有意取舍（光标不得比
         语速快 1.75×）；本用例其余断言（速度比 max5 2.04≤2.4 / min5 0.54≥0.42 / max2≤3.2、
         worstLag −22.2≥−24、rateX∈[0.55,1.25]、无冻结、105~140 meanLate −2.2≥−12）全部保持。 */
      // r209：追赶倍率收紧（ANCHOR 1.5→1.15、VAD 1.15→1.08、收敛项 0.2×→0.05×rate）后，旧夹具
      // （不传 atReadMs，仍走 voiced 时间轴）欠账回收变慢：meanAbs 6.13 → 8.4；口径同 r199。
      // r210 再标定（9.5 → 13.5）：同 r199（放慢升速/长基线夹限/滞后补偿封顶 → 快读段欠账回收更慢 8.4 → 12.6）
      // r215 再标定（13.5 → 16）：同 r199 clean（静音补钉 650ms/2.5 字双预算 → 长停顿少补约 7 字）。
      expect(meanAbs, `平均|偏差| ${meanAbs.toFixed(1)} 字应 ≤16（r215 静音补钉预算口径）`).toBeLessThanOrEqual(16);
      // 速率必须始终有界（不得塌陷到 0.45 后一次性顶到 1.25）
      const badRate = r.samples.filter(s => s.t >= 20 && s.t <= 138 && (s.rateX < 0.55 || s.rateX > 1.26));
      expect(badRate.map(s => `${s.t}:${s.rateX}`).join(','), 'rateX 必须在 [0.55,1.25] 内').toBe('');
      // 朗读中不得出现 4s 级冻结（真实推进 >6 字而光标 <1 字）
      for (let t = 20; t <= 130; t += 5) {
        const a = at(r.samples, t), b = at(r.samples, t + 5);
        const dTrue = b.trueChars - a.trueChars, dHead = b.headChars - a.headChars;
        if (dTrue > 6) expect(dHead, `${t}~${t + 5}s 冻结：真实推进 ${dTrue.toFixed(1)} 字，光标仅 ${dHead.toFixed(1)} 字`).toBeGreaterThan(0.8);
      }
      // 欠账收敛：中段/后段不得长期恒定落后（r199 基线 52~96s 恒落后 30~45 字、105~163s 恒落后 20~30 字）
      const meanLate = r.samples.filter(s => s.t >= 105 && s.t <= 140).reduce((a, s) => a + s.leadChars, 0) / r.samples.filter(s => s.t >= 105 && s.t <= 140).length;
      // r210 再标定（-12 → -18）：r210 放慢升速/收紧语速上夹/锚点追赶 1.12 后，末段欠账回收更慢（-14.7），
      // 仍远好于旧版恒 -20~-30；
      // r215 再标定（-18 → -20）：同上（静音补钉双预算让长停顿少补约 7 字，末段欠账回收变慢 −14.7 → −19.2）。
      expect(meanLate, `105~140s 平均偏差 ${meanLate.toFixed(1)} 字应 ≥-20（r215 静音补钉预算口径；旧版恒 -20~-30）`).toBeGreaterThanOrEqual(-20);
    } finally { await context.close(); }
  });

  test('Whisper 幻觉快照注入：锚点不被带偏，速度比/误差与干净回放同档', async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const r = await replay(page, { totalMs: 145000, hallucinate: true });
      expect(r.isCloud).toBe(true);
      const rs5 = speedRatios(r.samples, 20, 5).filter(x => x.t <= 138);
      const max5 = Math.max(...rs5.map(x => x.ratio));
      const min5 = Math.min(...rs5.map(x => x.ratio));
      expect(max5, `幻觉注入 5s 最大速度比 ${max5.toFixed(2)} 应 ≤2.4`).toBeLessThanOrEqual(2.4);
      expect(min5, `幻觉注入 5s 最小速度比 ${min5.toFixed(2)} 应 ≥0.42`).toBeGreaterThanOrEqual(0.42);
      const late = r.samples.filter(s => s.t >= 20);
      const worstLag = Math.min(...late.map(s => s.leadChars));
      // r209 重新标定（-24 → -29）：同上（追赶倍率收紧；r208 -22.2 → r209 -27.5）。
      expect(worstLag, `幻觉注入最大落后 ${worstLag} 字应 ≥-45（r215 静音补钉预算口径同 clean）`).toBeGreaterThanOrEqual(-45);
      const meanAbs = late.reduce((a, s) => a + Math.abs(s.leadChars), 0) / late.length;
      // r209 再标定（6.5 → 9.5）：与「回放层」同因（追赶倍率收紧 → 欠账回收更慢），
      // 幻觉注入 r209 实测 8.4（与干净回放同档），其余断言（max5 / min5 / worstLag / 瞬移 cap）不变。
      // r210 再标定（9.5 → 13.5）：口径同「回放层」（r210 12.6 与干净回放同档）
      // r215 再标定（13.5 → 16）：同「回放层」（静音补钉双预算）。
      expect(meanAbs, `幻觉注入平均|偏差| ${meanAbs.toFixed(1)} 字应 ≤16（r215 静音补钉预算口径）`).toBeLessThanOrEqual(16);
      // 静音段播放中不得单帧瞬移（r200：quietNow 只在 loop 不驱动时钉位）
      const jumpCap = r.naturalCps * 1.3 + 0.3;
      const jumps = [];
      for (let i = 1; i < r.samples.length; i++) {
        const dh = r.samples[i].headChars - r.samples[i - 1].headChars;
        if (dh > jumpCap) jumps.push(`${r.samples[i].t}:+${dh.toFixed(1)}`);
      }
      expect(jumps.join(','), `1s 步进不得超过 ${jumpCap.toFixed(1)} 字（natural×1.25 硬上限）`).toBe('');
    } finally { await context.close(); }
  });
});
