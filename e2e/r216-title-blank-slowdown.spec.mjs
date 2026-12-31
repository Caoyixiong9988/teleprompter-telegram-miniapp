// r216：真机 e4f9d18e（4分01秒，关机重启后）
//   ① 题尾停留 5 秒：首锚点落地使 voicedSec≈0 → step=0，blankGapAhead 因 `if (step>0)` 永不跨空白带
//   ② 2 分钟后 3~4 处过快：confirmingVoice 间歇丢确认时 pace 带与 leadBrake 同时失效，
//      只增栅栏与 rate 仍按上一段快读顶在 natural×1.15；持续减速时 60s 旧均值继续顶高上限
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R216_HTML || 'index.html')).href;
const SCRIPT = '圆觉经原文\n\n\n唐佛陀多罗译\n\n\n如是我闻，一时婆伽婆，入于神通大光明藏，三昧正受，一切如来光严住持，是诸众生，清净觉地，身心寂灭，平等本际，圆满十方，不二随顺，于不二境，现诸净土，与大菩萨摩诃萨十万人俱，其名曰，文殊师利菩萨，普贤菩萨，普眼菩萨，金刚藏菩萨，弥勒菩萨，清净慧菩萨，威德自在菩萨，辩音菩萨，净诸业障菩萨，普觉菩萨，圆觉菩萨，贤善首菩萨等，而为上首，与诸眷属，皆入三昧，同住如来平等法会。';

test.use({
  viewport: { width: 393, height: 852 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
});

async function boot(page){
  await page.goto(HTML);
  await page.waitForTimeout(150);
  await page.evaluate((SCRIPT) => {
    curLang = 'zh';
    state.scripts = [{ id: 'r216', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r216';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = true;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = window.__T;
    voiceCloudAnchorIdx = 0; voiceTargetProgress = 0; voiceProgressRatio = 0;
    voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceCloudText = ''; voiceCloudPrevVoicedMs = 0;
    voiceRateLongPx = 0; voiceFirstAnchorY = -1; voiceFirstAnchorVoicedMs = 0; voiceAnchorLiftPx = 0;
    voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0; voiceRateTopStreak = 0;
    voiceRateWindow = []; voiceReaderPaceWin = []; voiceReaderAvgPxPerVs = 0; voiceReaderRecentPxPerVs = 0;
    voiceCloudRenewAt = window.__T; voiceCloudRenewCount = 0;
    voiceRmsLoudAt = 0; voiceVadSustain = 0; voiceVadConfirmed = false;
    voiceAsrNewAt = 0; voiceAsrNoEvCount = 0; voiceAsrBlindNow = false;
    voiceQuietSinceAt = 0; voiceCloudSliceWallAt = 0;
    voiceSpeechLike = false; voiceSpeechLikeAt = 0; voiceSpeechLikeCount = 0;
    voiceReadMs = 0; voiceReadMode = true; voiceReadActiveAt = 0; voiceCloudPendingReadMs = 0;
    voiceReadRealAt = 0; voiceReadRealMs = 0; voiceReadLiveAt = 0; voiceCloudPrevReadMs = 0;
    voiceStartAt = window.__T;
    voiceMoveQuietSinceAt = 0; voiceQuietPinBudgetPx = 0; voiceStepReadingLive = false;
    readHeadContentY = 0; voiceHeadFloor = 0;
    voiceVadGateOn = 0.005; voiceVadGateOff = 0.003; voiceNoiseFloor = 0; voiceRmsHistory = []; voiceVadScale = 1;
    voiceMeterLastAt = 0; voiceVadAsrMiss = 0; voiceRmsPrev = 0;
    voiceMissCount = 0; voiceLastNorm = ''; voiceLastUnits = 0; voiceLastResultAt = 0;
    voiceAnchorUpdatedAt = 0; voicePlanTargetY = null; voiceHasResult = true;
    playing = false; lastTs = null;
    window.__endY = readEndContentY();
    window.__perChar = window.__endY / voiceNorm(SCRIPT).length;
    window.__norm = voiceNorm(SCRIPT);
    window.__natural = voiceNaturalRatePx(window.__endY);
    window.__lines = readLines.map(l => ({ top: l.top, height: l.height }));
  }, SCRIPT);
}

test('r216-1 题尾空白带：首锚点使 step=0 时仍匀速跨过多空行，不再钉住 5 秒；静音不跨', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, T = Date.now();
    // 首锚点落在「圆觉经原文」末字后（line0 的 bandEnd），voiceAnchorVoicedMs 对齐到 atVoiced
    // → voicedSec≈0 → targetY≈anchorY → voiceVadStep 返回 0（r216 前的病灶）
    const startY = readLines[0].top + readLines[0].height;
    voiceAnchorCount = 1; voiceAnchorY = startY; voiceAnchorVoicedMs = 4000;
    voiceAnchorWallMs = T; voiceVadTargetY = startY;
    voiceVoicedMs = 4000; voiceMeasuredPxPerVs = 3.3 * pc; voiceSmoothedRate = 3.3 * pc;
    voiceAudioLoudAt = T; voiceRmsLoudAt = T; voiceVadOn = true; voiceVadEverOn = true;
    voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
    voiceReadActiveAt = T; voiceReadLiveAt = T; voiceAsrAt = T; voiceAsrNewAt = T;
    voiceReadMs = 4000; // r219：朗读时钟与 voiceAnchorVoicedMs 同起点（voicedSec 从 0 起随朗读前进）
    readHeadContentY = startY; voiceHeadFloor = startY; playing = true;
    const bg = blankGapAhead(readHeadContentY);
    let maxStep = 0, crossedAt = null;
    for (let i = 1; i <= 150; i++){ // 150 帧 × 20ms = 3s
      Date.now = () => T + i * 20;
      voiceAudioLoudAt = T + i * 20; voiceRmsLoudAt = T + i * 20;
      voiceVoicedMs = 4000 + i * 20; voiceReadLiveAt = T + i * 20;
      /* r219：空行带跨段以上限约束「不得超过当帧外推目标」——本用例同时推进朗读时钟，
         模拟读者继续朗读（voicedSec 从 0 增长、目标按 2.2× 同口径跨带），头贴目标跨过带；
         若朗读时钟冻结（读者停读）按 r219 语义头停在段末不抢跑（见 r219-1）。 */
      voiceReadMs = 4000 + i * 20;
      const before = readHeadContentY;
      loop(i * 20);
      maxStep = Math.max(maxStep, readHeadContentY - before);
      if (bg && crossedAt == null && readHeadContentY >= bg.nextTop - 0.5) crossedAt = i * 20;
    }
    // 静音对照：重置到空白带前、静音 2s，光标一步不动
    Date.now = () => T;
    readHeadContentY = startY; voiceHeadFloor = startY;
    voiceVadOn = false; voiceAudioLoudAt = T - 3000; voiceRmsLoudAt = T - 3000;
    voiceSpeechLike = false; voiceReadLiveAt = 0; voiceAsrBlindNow = true;
    voiceQuietSinceAt = 0; voiceAsrNewAt = 0;
    const quietStart = readHeadContentY;
    for (let i = 1; i <= 100; i++){ Date.now = () => T + i * 20; loop(i * 20); }
    return { bg, startY, crossedAt, maxStep, after3s: readHeadContentY - startY,
      quietMove: readHeadContentY - quietStart, perChar: pc, natural: window.__natural };
  });
  expect(r.bg, '题尾应存在空白带').toBeTruthy();
  expect(r.crossedAt, '确认朗读时 3s 内必须跨过题尾空白带（旧版钉住 5s）').toBeLessThanOrEqual(3000);
  // r218：空行带跨段速率由 1.0× 提到 2.2×natural（平滑跨过），硬闸上限同步为 natural×2.2
  expect(r.maxStep, '单帧位移不得超过空行带跨段上限 natural×2.2×dt')
    .toBeLessThanOrEqual(r.natural * Math.max(1.15, 2.2) * 0.021 + 0.5);
});

test('r216-2 上限与下限门控分离：VAD 丢确认时仍压住旧高栅栏，减速 ceilings 随近 12s 下落', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, T = Date.now();
    voiceAnchorCount = 6; voiceAnchorY = 600; voiceAnchorVoicedMs = 15000; voiceAnchorWallMs = T - 1000;
    voiceAnchorLiftPx = 0; voiceVadTargetY = 100000; // 旧高栅栏
    voiceMeasuredPxPerVs = 5.0 * pc; voiceSmoothedRate = 5.0 * pc; voiceRateLongPx = 0;
    // 60s 旧均值仍 3.5（早先快读），近 12s 已降到 2.5（真减速）
    voiceReaderAvgPxPerVs = 3.5 * pc; voiceReaderRecentPxPerVs = 2.5 * pc;
    // VAD 低增益丢确认：confirmingVoice=false，但人声电平/读墙钟并非静音停闸
    voiceVadOn = false; voiceVadEverOn = true; voiceSpeechLike = false; voiceSpeechLikeAt = 0;
    voiceReadLiveAt = 0; voiceVadEvidenceAt = 0; voiceVadOffAt = 0;
    voiceAudioLoudAt = T - 300; voiceRmsLoudAt = T - 300;
    voiceAsrAt = T; voiceAsrNewAt = T; voiceAsrBlindNow = false; voiceQuietSinceAt = 0;
    readHeadContentY = 600; voiceHeadFloor = 600;
    // voiceVadStep 会让 rate 受 hiEff 压低；用同样输入测步长
    const step = voiceVadStep(0.02, window.__endY);
    return { rateX: voiceSmoothedRate / window.__natural, step, perChar: pc,
      natural: window.__natural, recentX: 2.5 * pc / window.__natural };
  });
  // 减速上限 recentPace×1.15；加速段不受影响（recent≥base 时 fastPace×1.10 更紧）
  expect(r.rateX, 'VAD 丢确认时上限仍须压到近 12s 语速×1.15 以内')
    .toBeLessThanOrEqual(r.recentX * 1.15 + 0.01);
  expect(r.step / 0.02, '步长受 pace 上限约束，不得贴 natural×1.15 硬闸')
    .toBeLessThanOrEqual(r.recentX * 1.20 * r.natural + 0.5);
});

test('r216-3 领先刹车不依赖 confirmingVoice + 锚点墙钟随每次位置前进更新', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const pc = window.__perChar, T = Date.now();
    voiceAnchorCount = 6; voiceAnchorY = 600; voiceAnchorVoicedMs = 15000; voiceAnchorWallMs = T - 1000;
    voiceAnchorLiftPx = 0; voiceVadTargetY = 100000;
    voiceMeasuredPxPerVs = 2.5 * pc; voiceSmoothedRate = 2.5 * pc; voiceRateLongPx = 0;
    voiceReaderAvgPxPerVs = 2.5 * pc; voiceReaderRecentPxPerVs = 2.5 * pc;
    voiceVadOn = false; voiceVadEverOn = true; voiceSpeechLike = false; voiceSpeechLikeAt = 0;
    voiceReadLiveAt = 0; voiceVadEvidenceAt = 0;
    voiceAudioLoudAt = T - 300; voiceRmsLoudAt = T - 300;
    voiceAsrAt = T; voiceAsrNewAt = T; voiceQuietSinceAt = 0;
    // 光标领先估计读者 10 字（>8 字归零点 8.8）→ 刹车应压到 0 或接近 0
    readHeadContentY = 600 + 2.5 * pc + 10 * pc;
    voiceHeadFloor = readHeadContentY;
    const brakeStep = voiceVadStep(0.02, window.__endY);
    // 锚点墙钟：非 fullAdvance（微前进）时也必须随 yAdvanced 更新
    const oldWall = voiceAnchorWallMs;
    voiceAnchorVoicedMs = T - 1000; voiceAnchorWallMs = oldWall;
    voiceCloudAnchorIdx = 55; voiceTargetProgress = 0.3;
    voiceRateProbeY = voiceAnchorY; voiceRateProbeVoicedMs = T - 10000;
    voiceMeasuredPxPerVs = 0.5 * pc; // 让 voicedAdvance 远小于 probeSpan → fullAdvance=false
    const hint = '际圆满十方不二随顺于不二境现诸净土与大菩萨';
    voiceCloudText = window.__norm.slice(0, 76);
    voiceOnResult({ transcript: hint, snapshot: voiceCloudText,
      atVoicedMs: T - 200, atReadMs: T - 200, atWallMs: T - 200, sliceVoicedMs: 3000, sliceReadMs: 4000 });
    return { brakeStep, wallUpdated: voiceAnchorWallMs === T - 200, oldWall };
  });
  expect(r.brakeStep, 'VAD 丢确认时领先刹车仍应把步长压到 0').toBeLessThanOrEqual(0.05);
  expect(r.wallUpdated, '锚点位置前进时 voiceAnchorWallMs 必须同步更新').toBe(true);
});
