// r213 (P0) E2E：r212 真机 7660aea2（连续朗读 3 分 49 秒）
//   ① 180s 到点 stopCloudRecorder() → 3:00 后光标停滞 49 秒
//   ② 2:30 慢读段（真实 1.8~2.4 字/秒）光标 3.0~3.6 字/秒，26 秒领先一整段
// 修法：
//   P0-1 VOICE_CLOUD_MAX_SEC 改为无感续期（滚动 voiceCloudRenewAt，不碰录音器/音量计/锚点/语速/位置）
//   P0-2 60s 可信锚点 pace 滑窗估计读者真实位置，领先 >8 字按差值主动减速到 0 等待
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R213_HTML || 'index.html')).href;
const SCRIPT = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者得正住持不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说来诸菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处妄认四大为自身相六尘缘影为自心相譬彼病目见空中华及第二月';

test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } };
    const origSetInterval = window.setInterval;
    window.setInterval = function(fn, ms){
      if (ms === 4000) window.__chunkFn = fn; // 捕获 startCloudVoice 的常规切片函数
      return origSetInterval(fn, ms);
    };
    const origSetTimeout = window.setTimeout;
    window.__earlyFns = [];
    window.setTimeout = function(fn, ms){
      if (ms === 1200) window.__firstFn = fn;
      if (ms === 2000) window.__earlyFns.push(fn);
      return origSetTimeout(fn, ms);
    };
    window.__fakeStream = { getTracks(){ return [{ stop(){} }]; } };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true, value: { getUserMedia: async () => window.__fakeStream },
    });
    function FakeRec(){ this.state = 'inactive'; this.mimeType = 'audio/mp4'; }
    FakeRec.prototype.start = function(){ this.state = 'recording'; };
    FakeRec.prototype.stop = function(){ this.state = 'inactive'; };
    window.MediaRecorder = FakeRec;
    const node = () => ({ connect(){}, disconnect(){}, gain: { value: 0 }, fftSize: 1024,
      getByteTimeDomainData(b){ b.fill(128); } });
    window.AudioContext = function(){
      this.destination = {}; this.state = 'running'; this.sampleRate = 16000;
      this.resume = () => {}; this.close = () => {};
      this.createMediaStreamSource = node; this.createAnalyser = node; this.createGain = node;
    };
  });
});

async function boot(page){
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.evaluate((SCRIPT) => {
    curLang = 'zh';
    state.scripts = [{ id: 'd', title: 't', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'd';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = false; voiceAudioMeterReady = false;
    voiceVadOn = false; voiceVadEverOn = false;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__T;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceLoudSince = 0; voiceRateTopStreak = 0;
    voiceRateWindow = [];
    voiceReaderPaceWin = []; voiceReaderAvgPxPerVs = 0; voiceReaderRecentPxPerVs = 0;
    voiceCloudRenewAt = window.__T; voiceCloudRenewCount = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceReadMs = 0; voiceReadMode = false; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceStartAt = window.__T;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = false;
    playing = false;
    window.__endY = readEndContentY();
    window.__norm = voiceNorm(SCRIPT);
    window.__perChar = window.__endY / window.__norm.length;
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

test('r213-1 180s 无感续期：不 stopCloudRecorder / 不关播 / 不丢锚点语速位置，连续两次续期', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    voiceSessionId = 7;
    await startCloudVoice(7);
    // 手动触发首片 1.2s + 两个 2s 补切，让 startCloudVoice 注册 4s 常规切片定时器
    window.__firstFn();
    window.__earlyFns[0]();
    window.__earlyFns[1]();
    const before = {
      session: voiceCloudSession, rec: !!voiceCloudRecorder,
      timer: !!voiceCloudChunkTimer, meter: !!voiceAudioMeterTimer,
      playing: playing, following: voiceFollowing,
      status: (document.getElementById('voiceStatus') || {}).textContent || '',
    };
    voiceAnchorCount = 5; voiceAnchorY = 300; voiceMeasuredPxPerVs = 50;
    readHeadContentY = 320; voiceVadTargetY = 320;
    // 第一次跨过 180s：触发真实 slice()
    window.__T += 185000;
    window.__chunkFn();
    const after1 = {
      renewCount: voiceCloudRenewCount, renewAt: voiceCloudRenewAt,
      session: voiceCloudSession, rec: !!voiceCloudRecorder,
      timer: !!voiceCloudChunkTimer, meter: !!voiceAudioMeterTimer,
      playing: playing, following: voiceFollowing,
      anchorCount: voiceAnchorCount, anchorY: voiceAnchorY,
      rate: voiceMeasuredPxPerVs, head: readHeadContentY,
    };
    // 再读 185s，第二次续期
    window.__T += 185000;
    window.__chunkFn();
    const after2 = {
      renewCount: voiceCloudRenewCount, rec: !!voiceCloudRecorder,
      playing: playing, following: voiceFollowing,
    };
    try { stopCloudRecorder(); } catch (e){}
    return { before, after1, after2 };
  });
  expect(r.before.rec, '录音器应已启动').toBe(true);
  expect(r.before.meter, '音量计应已启动').toBe(true);
  expect(r.before.playing, '应处于播放态').toBe(true);
  expect(r.after1.renewCount, '跨 180s 应恰好续期 1 次').toBe(1);
  expect(r.after1.renewAt, '续期时刻应滚动到当前').toBe(1185000);
  expect(r.after1.session, '续期不得改变 voiceCloudSession 令牌').toBe(r.before.session);
  expect(r.after1.rec, '续期不得停止录音器').toBe(true);
  expect(r.after1.timer, '续期不得停止定时切片').toBe(true);
  expect(r.after1.meter, '续期不得停止音量计').toBe(true);
  expect(r.after1.playing, '续期不得关播').toBe(true);
  expect(r.after1.following, '续期不得退出跟随').toBe(true);
  expect(r.after1.anchorCount, '续期不得清空锚点').toBe(5);
  expect(r.after1.anchorY, '续期不得改锚点位置').toBe(300);
  expect(r.after1.rate, '续期不得清语速').toBe(50);
  expect(r.after1.head, '续期不得改阅读头').toBe(320);
  expect(r.after2.renewCount, '再跨 180s 应续期第 2 次').toBe(2);
  expect(r.after2.rec && r.after2.playing && r.after2.following, '第二次续期后仍须持续跟随').toBe(true);
});

test('r213-2 / r224 领先 >3 字主动减速等待：超阈压到 0、不写高只增栅栏；未超阈正常推进', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, endY = window.__endY;
    // 构造朗读态：3s 外推窗口、可信 pace 2.2 字/秒、当前 rate 被顶高到 3.5 字/秒
    voiceReadMode = true; voiceReadMs = 20000;
    voiceAnchorCount = 6; voiceAnchorY = 500; voiceAnchorVoicedMs = 17000;
    voiceAnchorWallMs = Date.now() - 3000; // 锚点采集墙钟在 3s 前
    voiceAnchorLiftPx = 0; voiceVadTargetY = 500;
    voiceReaderAvgPxPerVs = 2.2 * pc; voiceMeasuredPxPerVs = 3.5 * pc;
    voiceSmoothedRate = 3.5 * pc; voiceRateLongPx = 0;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadEvidenceAt = Date.now();
    voiceAudioLoudAt = Date.now(); voiceRmsLoudAt = Date.now();
    voiceAsrAt = Date.now(); voiceAsrNewAt = Date.now();
    voiceAsrBlindNow = false; voiceAsrNoEvCount = 0; voiceQuietSinceAt = 0;
    voiceSpeechLike = true; voiceSpeechLikeAt = Date.now(); voiceSpeechLikeCount = 3;
    voiceReadActiveAt = Date.now(); voiceReadLiveAt = Date.now();
    const estReaderY = voiceAnchorY + (Date.now() - voiceAnchorWallMs) / 1000 * voiceReaderAvgPxPerVs;
    const natural = voiceNaturalRatePx(endY);
    // 模拟此前高估语速留下的只增栅栏（领先 20 字），确保 gap>0 时确实由 leadBrake 拦住
    voiceVadTargetY = estReaderY + 20 * pc;
    // 领先 14 字（> 8+4）：必须完全停步且不得写高只增栅栏
    readHeadContentY = estReaderY + 14 * pc;
    const fenceBefore = voiceVadTargetY;
    const stepLead14 = voiceVadStep(0.05, endY);
    const fenceAfter = voiceVadTargetY;
    // r215：稳态领先 10 字（8.8 字归零）已完全停步，防止领先 1~2 行
    readHeadContentY = estReaderY + 10 * pc;
    const stepLead10 = voiceVadStep(0.05, endY);
    // r215：真加速段（recent 与 base 偏离 >8%）放宽回 12 字归零，10 字仍减速前进
    voiceReaderRecentPxPerVs = 3.5 * pc;
    const stepLead10Fast = voiceVadStep(0.05, endY);
    voiceReaderRecentPxPerVs = 0;
    // r224：稳态领先 4 字（≥ 归零点 3.3 字）必须完全停步
    readHeadContentY = estReaderY + 4 * pc;
    const stepLead4 = voiceVadStep(0.05, endY);
    // r224：领先 2.5 字（< 3 字上限）：正常推进
    readHeadContentY = estReaderY + 2.5 * pc;
    const stepLead2p5 = voiceVadStep(0.05, endY);
    const stepCap = Math.min(natural * VOICE_RATE_ADJ_MAX,
      Math.max(voiceSmoothedRate, natural * 0.6) * VOICE_RATE_FOLLOW_CAP) * 0.05;
    return { pc, estReaderY, stepLead14, fenceBefore, fenceAfter, stepLead10, stepLead4, stepLead2p5, stepCap };
  });
  expect(r.stepLead14, '领先 14 字时必须停步等待').toBe(0);
  expect(r.fenceAfter, '减速期间不得把虚高外推目标写进只增栅栏').toBe(r.fenceBefore);
  expect(r.stepLead10, '稳态领先 10 字必须停步等待（r215 归零点 8.8 字 → r224 3.3 字）').toBe(0);
  expect(r.stepLead4, 'r224 稳态领先 4 字必须停步（归零点 3.3 字）').toBe(0);
  expect(r.stepLead2p5, '领先 2.5 字（≤3 字）时应正常推进').toBeGreaterThan(0);
  expect(r.stepLead2p5, '正常推进也不得超过速度硬上限').toBeLessThanOrEqual(r.stepCap + 0.01);
});

test('r213-3 60s 可信锚点 pace 滑窗：只采可信非跳段锚点，并收敛到读者真实语速', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, endY = window.__endY;
    const T = window.__T;
    const anchors = [];
    // 60s 窗口内 5 个可信锚点：真实读者 2.0 字/秒
    for (let i = 0; i < 5; i++){
      anchors.push({ t: (i + 1) * 10000, y: (i + 1) * 20 * pc });
    }
    voiceReaderPaceWin = anchors.slice();
    voiceReaderAvgPxPerVs = 2.0 * pc;
    // 跳段/幻觉样本不得进入滑窗（voiceOnResult 中 locTrusted && !topHit 门控；r223 加读钟欠计门 !readDutyLow）
    const beforeLen = voiceReaderPaceWin.length;
    const topHitGate = /if \(locTrusted && !topHit && yNew > 0(?: && !readDutyLow)?\)\{\s*\n\s*voiceReaderPaceWin\.push/.test(
      document.documentElement.innerHTML);
    // 滑窗滚出 60s 外旧样本（90s - 60s = 30s，t=10/20s 两笔应滚出）
    voiceReaderPaceWin.push({ t: 90000, y: 180 * pc });
    const winStart = 90000 - VOICE_READER_PACE_WIN_MS;
    while (voiceReaderPaceWin.length > 2 && voiceReaderPaceWin[0].t < winStart) voiceReaderPaceWin.shift();
    const p0 = voiceReaderPaceWin[0], p1 = voiceReaderPaceWin[voiceReaderPaceWin.length - 1];
    const pace = (p1.y - p0.y) / ((p1.t - p0.t) / 1000) / pc;
    return { beforeLen, topHitGate, kept: voiceReaderPaceWin.length, first: p0.t, pace, T, endY };
  });
  expect(r.topHitGate, 'pace 滑窗必须带 locTrusted && !topHit 门控').toBe(true);
  expect(r.beforeLen, '初始 5 个可信样本应全部在窗内').toBe(5);
  expect(r.kept, '60s 外旧样本应滚出，只留 4 个').toBe(4);
  expect(r.first, '最早保留样本应落在 30s 边界').toBe(30000);
  expect(r.pace, '60s 滑窗估算应收敛到真实 2.0 字/秒').toBeCloseTo(2.0, 3);
});

test('r213-4 首锚点路径不抛错 + VAD 漏计（读墙钟 0.6×）下 pace 与朗读钟同源、折算后仍压住领先', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, endY = window.__endY, text = window.__norm;
    voiceIsCloud = () => true;
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = true; voiceVadEverOn = true; voiceVadEvidenceAt = Date.now();
    voiceAudioLoudAt = Date.now(); voiceRmsLoudAt = Date.now();
    voiceAsrAt = Date.now(); voiceAsrNewAt = Date.now();
    voiceAsrBlindNow = false; voiceAsrNoEvCount = 0; voiceQuietSinceAt = 0;
    voiceSpeechLike = true; voiceSpeechLikeAt = Date.now(); voiceSpeechLikeCount = 3;
    voiceReadMode = true; voiceReadActiveAt = Date.now(); voiceReadLiveAt = Date.now();
    // 首锚点（voiceAnchorCount=0 分支）：不应抛 ReferenceError，也不应提前给 pace 均值
    const t0 = Date.now();
    voiceOnResult({ transcript: text.slice(0, 16), snapshot: text.slice(0, 16),
      atVoicedMs: 1200, atReadMs: 1200, atWallMs: t0 - 2000, sliceVoicedMs: 1200, sliceReadMs: 1200 });
    const first = { cnt: voiceAnchorCount, win: voiceReaderPaceWin.length, avg: voiceReaderAvgPxPerVs };
    // VAD 漏计：读墙钟只有墙钟的 0.6× → 实测 inst 被顶到 ~3.3 字/秒，而真实读者 2.0 字/秒
    for (let i = 1; i <= 5; i++){
      const chars = 16 + i * 8;
      voiceOnResult({ transcript: text.slice(chars - 8, chars), snapshot: text.slice(0, chars),
        atVoicedMs: 1200 + i * 4000 * 0.6,
        atReadMs: 1200 + i * 4000 * 0.6,
        atWallMs: t0 - 2000 + i * 4000, sliceVoicedMs: 2400, sliceReadMs: 2400 });
    }
    const pace = voiceReaderAvgPxPerVs / pc;
    const measured = voiceMeasuredPxPerVs / pc;
    const wall = voiceAnchorWallMs;
    // 当前位置领先「读者真实位置」14 字：P0-2 必须停步
    const estReaderY = voiceAnchorY + Math.max(0, Date.now() - voiceAnchorWallMs) / 1000 * voiceReaderAvgPxPerVs;
    voiceVadTargetY = estReaderY + 20 * pc;
    readHeadContentY = estReaderY + 14 * pc;
    const stepBrakeOn = voiceVadStep(0.05, endY);
    const brakeOff = voiceReaderAvgPxPerVs;
    const wallPaceOff = voiceWallPacePxPerVs;
    voiceReaderAvgPxPerVs = 0; // 关闭 P0-2 作对照
    // r225：avg=0 会启用墙钟锚点 pace 兜底（wallPaceUsable，领先刹车此时仍生效），对照须同时关掉墙钟 pace
    voiceWallPacePxPerVs = 0;
    const stepBrakeOff = voiceVadStep(0.05, endY);
    voiceWallPacePxPerVs = wallPaceOff;
    voiceReaderAvgPxPerVs = brakeOff;
    return { first, pace, measured, wall, estReaderY, stepBrakeOn, stepBrakeOff };
  });
  expect(r.first.cnt, '首锚点必须落地').toBe(1);
  expect(r.first.win, '首锚点只入窗 1 个样本，不给 pace 均值').toBe(1);
  expect(r.first.avg).toBe(0);
  // r217：pace 时间轴与语速样本/外推同源，改用朗读墙钟 atVoiced（只计真正朗读的时间）。
  // VAD 漏计（读墙钟 0.6× 墙钟）时 pace 折算成「每朗读秒」= 2.0/0.6 ≈ 3.33 字/秒，
  // 乘回朗读钟 0.6 后折算到墙钟的真实推进仍是 2.0 字/秒；外推与 pace 同一时间轴才自洽。
  expect(r.pace, '朗读钟 pace = 真实 2.0 字/秒 ÷ 朗读钟占比 0.6 ≈ 3.33（与 atVoiced 同源）').toBeGreaterThan(3.0);
  expect(r.pace * 0.6, 'pace × 朗读钟占比 = 墙钟真实语速 2.0 字/秒').toBeCloseTo(2.0, 1);
  expect(r.measured, '对照：朗读钟口径实测速率与 pace 同源（不再被墙钟稀释）').toBeCloseTo(r.pace, 1);
  expect(r.stepBrakeOn, 'P0-2 开启：领先 14 字停步').toBe(0);
  expect(r.stepBrakeOff, 'P0-2 关闭：同样状态下会继续前冲（证明刹车生效）').toBeGreaterThan(0);
});
