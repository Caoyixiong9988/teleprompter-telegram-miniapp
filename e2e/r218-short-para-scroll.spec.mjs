// r218：真机 986be298（5分20秒，关机重启后）短段落+空行处的光标定位与滚动显示策略
//   ① 题尾停留 5~7s：空行带无文字却按 1.0×natural 吃掉与 7 字等长的朗读时间（题尾两带 2.2s、
//      偈语短句每句一带）→ r218 改为 2.2×natural 平滑跨过（每帧 ≤2.2px，非瞬移），硬闸只在
//      空行带内按 VOICE_BLANK_GAP_RATE 放宽。
//   ② 偈语短句段减速/滞后：同上根因（每句 2 行 + 68px 空行带被按 1.0× 计费）→ 跨带提速后
//      一句（2 行+带）推进耗时回到 ≈ 真实朗读时长。
//   ③ 待朗读内容出视口：393×852 真机 #viewport 仅 539px，32% 阅读线下方只剩 366px≈5.4 行，
//      偈语一句 2 行+空行带占 ~2.5 行 → 下方只见 2 句。r218 短段落/空行段（段落 ≤10 行或正在
//      空行带内）阅读线收到 24%（下方 410px≈6 行 ≥2 整句，上方仍留 1.9 行），长段保持 32%。
import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HTML = pathToFileURL(path.resolve(process.env.R218_HTML || 'index.html')).href;
const SCRIPT = "圆觉经原文\n\n唐佛陀多罗译\n\n如是我闻，一时婆伽婆，入于神通大光明藏，三昧正受，一切如来光严住持，是诸众生，清净觉地，身心寂灭，平等本际，圆满十方，不二随顺，于不二境，现诸净土，与大菩萨摩诃萨十万人俱，其名曰，文殊师利菩萨，普贤菩萨，普眼菩萨，金刚藏菩萨，弥勒菩萨，清净慧菩萨，威德自在菩萨，辩音菩萨，净诸业障菩萨，普觉菩萨，圆觉菩萨，贤善首菩萨等，而为上首，与诸眷属，皆入三昧，同住如来平等法会。\n\n于是文殊师利菩萨，在大众中，即从座起，顶礼佛足，右绕三匝，长跪叉手，而白佛言：大悲世尊，愿为此会诸来法众，说于如来本起清净，因地法行，及说菩萨于大乘中，发清净心，远离诸病，能使未来末世众生求大乘者，不堕邪见。\n\n作是语已，五体投地，如是三请，终而复始。\n\n尔时世尊告文殊师利菩萨言：善哉善哉，善男子，汝等乃能为诸菩萨，咨询如来因地法行，及为末世一切众生求大乘者，得正住持，不堕邪见，汝今谛听，当为汝说。\n\n时文殊师利菩萨奉教欢喜，及诸大众默然而听。\n\n善男子，无上法王，有大陀罗尼门，名为圆觉，流出一切清净真如，菩提涅槃及波罗蜜，教授菩萨，一切如来本起因地，皆依圆照清净觉相，永断无明，方成佛道。\n\n云何无明？\n\n善男子，一切众生从无始来，种种颠倒，犹如迷人，四方易处，妄认四大为自身相，六尘缘影为自心相，譬彼病目，见空中华及第二月。\n\n善男子，空实无华，病者妄执，由妄执故，非唯惑此虚空自性，亦复迷彼实华生处，由此妄有轮转生死，故名无明。\n\n善男子，此无明者，非实有体，如梦中人，梦时非无，及至于醒，了无所得。如众空华，灭于虚空，不可言说，有定灭处，何以故？无生处故。一切众生于无生中，妄见生灭，是故说名轮转生死。\n\n善男子，如来因地修圆觉者，知是空华，即无轮转，亦无身心受彼生死，非作故无，本性无故。彼知觉者，犹如虚空，知虚空者，即空华相，亦不可说无知觉性，有无俱遣，是则名为净觉随顺。何以故？虚空性故，常不动故，如来藏中无起灭故，无知见故，如法界性，究竟圆满遍十方故，是则名为因地法行。\n\n菩萨因此于大乘中，发清净心，末世众生，依此修行，不堕邪见，尔时世尊欲重宣此义，而说偈言：\n\n文殊汝当知，一切诸如来。从于本因地，皆以智慧觉。了达于无明，知彼如空华，即能免流转，又如梦中人，醒时不可得。\n\n觉者如虚空，平等不动转，觉遍十方界，即得成佛道，众幻灭无处，成道亦无得，本性圆满故。\n\n菩萨于此中，能发菩提心。\n\n末世诸众生，修此免邪见。\n\n于是普贤菩萨在大众中，即从座起，顶礼佛足，右绕三匝，长跪叉手而白佛言：大悲世尊，愿为此会诸菩萨众，及为末世一切众生，修大乘者，闻此圆觉清净境界，云何修行。\n\n世尊，若彼众生知如幻者，身心亦幻，云何以幻还修于幻，若诸幻性一切尽灭，则无有心，谁为修行，云何复说修行如幻。若诸众生，本不修行，于生死中常居幻化，曾不了知如幻境界，令妄想心云何解脱，愿为末世一切众生，作何方便渐次修习，令诸众生永离诸幻。作是语已，五体投地，如是三请，终而复始。\n\n尔时世尊告普贤菩萨言：善哉善哉，善男子，汝等乃能为诸菩萨及末世众生，修习菩萨如幻三昧，方便渐次，令诸众生得离诸幻，汝今谛听，当为汝说。时普贤菩萨奉教欢喜，及诸大众默然而听。";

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
    state.scripts = [{ id: 'r218', title: '圆觉经原文', content: SCRIPT, updatedAt: Date.now() }];
    state.activeScriptId = 'r218';
    loadActiveIntoEditor(); buildReadTokens();
    window.__T = 1000000;
    const realNow = Date.now;
    window.__restoreNow = () => { Date.now = realNow; };
    Date.now = () => window.__T;
    voiceFollowing = true; setVoiceFollowingView(true);
    voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
    voiceVadOn = false; voiceVadEverOn = true; voiceVadOffAt = 0;
    voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = 0; voiceAnchorCount = 0; voiceAnchorY = 0; voiceVadTargetY = 0;
    voiceAudioLoudAt = 0; voiceVadEvidenceAt = 0; voiceAsrAt = window.__T;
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
    try { cancelAnimationFrame(rafId); } catch (e){}
    window.__endY = readEndContentY();
    window.__natural = voiceNaturalRatePx(window.__endY);
  }, SCRIPT);
}

/* 让夹具进入「确认朗读、锚点在前方」的稳定态（类似 r211-2/r216-1） */
async function armReading(page, { anchorY, headY }){
  return page.evaluate(({ anchorY, headY }) => {
    const T = Date.now();
    voiceVadOn = true; voiceVadEverOn = true;
    voiceAnchorCount = 1; voiceAnchorY = anchorY; voiceAnchorVoicedMs = 0; voiceAnchorWallMs = T;
    voiceVoicedMs = 30000; voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0; voiceRateWindow = [];
    voiceAudioLoudAt = T; voiceRmsLoudAt = T; voiceVadEvidenceAt = T; voiceVadOffAt = 0;
    voiceAsrNewAt = T; voiceAsrAt = T; voiceAsrBlindNow = false; voiceQuietSinceAt = 0;
    voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
    voiceReadActiveAt = T; voiceReadLiveAt = T; voiceReadMs = 30000;
    voiceVadTargetY = anchorY; voiceHeadFloor = headY; voicePlanTargetY = null;
    readHeadContentY = headY;
    playing = true; lastTs = null;
    return { natural: window.__natural, vh: viewport.clientHeight, screenY: readHeadScreenY() };
  }, { anchorY, headY });
}

/* 每帧 20ms 驱动真实 loop（Date.now 与 ts 同步递增，VAD/读墙钟持续刷新） */
async function drive(page, ms, maxMs){
  return page.evaluate(({ ms, maxMs }) => {
    const T0 = Date.now();
    const FRAME = 20;
    const out = { frames: 0, head0: readHeadContentY, maxFrame: 0, tCross0: -1, headAtCross: null };
    for (let i = 1; i <= ms / FRAME; i++){
      const T = T0 + i * FRAME;
      window.__T = T; Date.now = () => T;
      voiceVadOn = true; voiceAudioLoudAt = T; voiceRmsLoudAt = T; voiceVadEvidenceAt = T;
      voiceSpeechLike = true; voiceSpeechLikeAt = T; voiceSpeechLikeCount = 3;
      voiceReadActiveAt = T; voiceReadLiveAt = T; voiceVoicedMs += FRAME; voiceReadMs += FRAME;
      const before = readHeadContentY;
      loop(i * FRAME);
      try { cancelAnimationFrame(rafId); } catch (e){}
      const d = readHeadContentY - before;
      if (d > out.maxFrame) out.maxFrame = d;
      out.frames = i;
      if (out.tCross0 < 0 && maxMs && readHeadContentY >= maxMs - 0.5){
        out.tCross0 = i * FRAME; out.headAtCross = readHeadContentY;
        break; // 到达目标行首即停（其后继续前进属正常朗读，不用于越界断言）
      }
    }
    out.head1 = readHeadContentY;
    return out;
  }, { ms, maxMs });
}

test('r218-1 空行带跨段 2.2×natural：题尾 68px 空行带 ≤0.9s 跨完（旧 1.0× 需 ~1.0s），单帧平滑非瞬移', async ({ page }) => {
  await boot(page);
  const info = await page.evaluate(() => {
    const L = readLines;
    for (let i = 0; i + 1 < L.length; i++){
      const be = L[i].top + L[i].height;
      if (L[i + 1].top - be > 40) return { i, bandEnd: be, nextTop: L[i + 1].top, h: L[i].height };
    }
    return null;
  });
  expect(info, '讲稿应含题尾空行带').toBeTruthy();
  expect(info.nextTop - info.bandEnd, '题尾空行带约 68px').toBeGreaterThan(50);
  const a = await armReading(page, { anchorY: info.nextTop + 400, headY: info.bandEnd - 0.2 });
  const r = await drive(page, 3000, info.nextTop);
  console.log('r218-1', JSON.stringify({ ...info, ...a, ...r }));
  expect(r.tCross0, `空行带 ${(info.nextTop - info.bandEnd).toFixed(1)}px 必须 ≤0.9s 跨完（r218 2.2×；旧 1.0× 约 1.0s）`)
    .toBeGreaterThan(0);
  expect(r.tCross0, '跨带耗时 ≤900ms').toBeLessThanOrEqual(900);
  expect(r.maxFrame, '单帧位移不得超过空行带通道上限 natural×2.2×dt（平滑非瞬移）')
    .toBeLessThanOrEqual(a.natural * 2.2 * 0.0205 + 0.35);
  expect(r.headAtCross, '到达下一行行首时不得越过（跨带步长按 nextTop 截断）')
    .toBeLessThanOrEqual(info.nextTop + 1);
  expect(r.headAtCross, '必须已到达下一行行首').toBeGreaterThanOrEqual(info.nextTop - 0.5);
});

test('r218-2 短段落/空行段自适应阅读线 24%：长段保持 32%，下方可见行数 ≥6（旧固定 32% 仅 5 行）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const probe = (name, y) => {
      let ratio = null;
      try { ratio = shortParaRatioFor(y); } catch (e){ ratio = null; }
      let li = 0;
      while (li < readLines.length - 1 && y > readLines[li].top + readLines[li].height) li++;
      return { name, y: +y.toFixed(1), li, ratio };
    };
    const L = readLines;
    // 找长段（段落行数 > 12）与偈语句首（含「文殊汝当知」的行）
    const gapBefore = (i) => i > 0 && (L[i].top - (L[i-1].top + Math.max(1, L[i-1].height))) > Math.max(1, L[i-1].height) * 0.5;
    let longHead = null, shortHead = null;
    let a = 0;
    for (let i = 0; i < L.length; i++){
      if (i === 0 || gapBefore(i)) a = i;
      let b = i; while (b < L.length - 1 && !gapBefore(b + 1)) b++;
      const rows = b - a + 1;
      if (rows >= 14 && longHead == null) longHead = L[Math.min(b, a + 4)].top + 10;
      if (rows <= 10 && rows >= 2 && shortHead == null && a >= 4) shortHead = L[a + 1].top + 10;
    }
    // 标题/题尾空行段
    const titleY = L[0].top + 10;
    const bandY = (function(){ for (let i = 0; i + 1 < L.length; i++){ const be = L[i].top + L[i].height; if (L[i+1].top - be > 40) return be + 5; } return null; })();
    const out = {
      long: probe('long', longHead), short: probe('short', shortHead),
      title: probe('title', titleY), band: bandY == null ? null : probe('band', bandY),
      c24: null, c32: null, vh: viewport.clientHeight,
    };
    try { out.c24 = READ_HEAD_RATIO_SHORT; out.c32 = READ_HEAD_RATIO; } catch (e){}
    return out;
  });
  console.log('r218-2', JSON.stringify(r));
  expect(r.c24, 'READ_HEAD_RATIO_SHORT 必须为 0.24').toBe(0.24);
  expect(r.c32, '长段 READ_HEAD_RATIO 必须保持 0.32').toBe(0.32);
  expect(r.long.ratio, '长段连续文字保持 32% 阅读线').toBe(0.32);
  expect(r.short.ratio, '短段落（≤10 行）阅读线收到 24%').toBe(0.24);
  expect(r.title.ratio, '标题/题尾（短段）阅读线 24%').toBe(0.24);
  expect(r.band.ratio, '空行带内阅读线 24%').toBe(0.24);

  // 行为：进入短段后 readHeadRatioNow 收敛到 0.24，下方可见行数比长段多
  const beh = await page.evaluate(async (shortY) => {
    try { if (typeof shortParaRatioFor !== 'function') return { ok: false, reason: 'no shortParaRatioFor' }; } catch (e){ return { ok: false, reason: 'err' }; }
    const L = readLines, vh = viewport.clientHeight;
    const belowRowsAt = (y) => {
      const sy = readHeadScreenY();
      const bottom = y + (vh - sy);
      let n = 0;
      for (let i = 0; i < L.length; i++){
        const ln = L[i];
        if (ln.top + ln.height <= y + 1) continue;
        if (ln.top >= bottom - 1) break;
        n++;
      }
      return { rows: n, sy, ratio: +readHeadRatioNow.toFixed(3) };
    };
    // 入短段：head 置短段，lerp 直到收敛（1.5s，不移动 head）
    readHeadContentY = shortY; voiceHeadFloor = shortY; readHeadRatioNow = READ_HEAD_RATIO;
    for (let i = 0; i < 200; i++){
      const want = shortParaRatioFor(readHeadContentY);
      const st = READ_HEAD_RATIO_LERP_PER_SEC * 0.02;
      if (readHeadRatioNow < want) readHeadRatioNow = Math.min(want, readHeadRatioNow + st);
      else if (readHeadRatioNow > want) readHeadRatioNow = Math.max(want, readHeadRatioNow - st);
    }
    const inShort = belowRowsAt(readHeadContentY);
    return { ok: true, inShort, vh };
  }, r.short.y);
  console.log('r218-2 beh', JSON.stringify(beh));
  expect(beh.ok, 'shortParaRatioFor / readHeadRatioNow 必须可用').toBe(true);
  expect(beh.inShort.ratio, '短段 lerp 收敛到 0.24').toBeCloseTo(0.24, 2);
  expect(beh.inShort.sy, '阅读线像素 = round(vh×0.24)').toBe(Math.round(beh.vh * 0.24));
  expect(beh.inShort.rows, '短段下方至少可见 6 行文字（旧 32% 仅 5 行，下一句常整句出视口）').toBeGreaterThanOrEqual(6);
});

test('r218-3 偈语短句段（2 行 + 空行带）真实 loop 推进 ≤2.8s/句（旧 1.0× 跨带需 ≈3.0s，滞后一整句）', async ({ page }) => {
  await boot(page);
  const info = await page.evaluate(() => {
    const L = readLines;
    const gi = [];
    for (let i = 0; i + 1 < L.length; i++){
      const be = L[i].top + L[i].height;
      if (L[i + 1].top - be > 40) gi.push(i);
    }
    // 偈语区：开头连续多处空行带（题尾两处之后，间隔 ≤3 行的密集带）
    let target = -1;
    for (let k = 0; k + 1 < gi.length; k++){
      if (gi[k] >= 8 && gi[k + 1] - gi[k] <= 3 && gi[k + 2] != null && gi[k + 2] - gi[k + 1] <= 4){ target = gi[k]; break; }
    }
    if (target < 0) return null;
    const i = target; // 这一行之后是 68px 空行带，下一行是偈语下一句首行
    const startLine = Math.max(0, i - 1); // 从带前一行行首开始（2 行 + 带）
    return { i, startLine, headY: L[startLine].top + 1, endY: L[i + 1].top + 1,
      dist: +(L[i + 1].top + 1 - (L[startLine].top + 1)).toFixed(1),
      gap: +(L[i + 1].top - (L[i].top + L[i].height)).toFixed(1) };
  });
  expect(info, '讲稿应含偈语短句密集空行带').toBeTruthy();
  const a = await armReading(page, { anchorY: info.endY + 600, headY: info.headY });
  const r = await drive(page, 5000, info.endY);
  console.log('r218-3', JSON.stringify({ ...info, ...a, ...r }));
  expect(r.tCross0, '应跨到下一句行首').toBeGreaterThan(0);
  expect(r.tCross0, `2 行 + ${info.gap}px 空行带（${info.dist}px）推进须 ≤2.8s（r218 跨带 2.2×；旧 1.0× ≈3.0s）`)
    .toBeLessThanOrEqual(2800);
  expect(r.maxFrame, '单帧位移不得超过空行带通道上限').toBeLessThanOrEqual(a.natural * 2.2 * 0.0205 + 0.35);
});
