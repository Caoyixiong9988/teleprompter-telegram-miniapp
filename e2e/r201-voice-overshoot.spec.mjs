import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/* ================= r201：断点续读跳段把语速顶高 + 启动段被只增栅栏钉死 =================
   真机视频：be26e41952532ec393d231acb6960ad8.mp4（138s，圆觉经 509 字，iPhone 关机重启后）。
   用户实测：① 开始朗读启动慢，约 20 秒后才跟上；② 45 秒左右开始变快；
             ③ 1 分钟后快到来不及读，四五处断点（文字过去了还没读），从断点续读光标每次
                都比语速快很多，共五六次。

   取证（139 帧逐 2 秒高亮字符 + 16k WAV 真实 RMS + Cloudflare Whisper 逐片真实文本/延迟
   + AudioTranscribe 真值时间轴 + 真实函数回放）：
   - 启动：帧 2~10s 高亮一直停在「原文」(第 3 字)，真值 10s 已到 28 字；首锚点 13.4s 才落到 28 字。
     根因：重启后麦克风 AGC 未稳 → VAD 几乎不计 voicing（voiceVoicedMs≈0）→ confirmingVoice
     恒假走静音分支，而旧静音分支只认 voiceVadTargetY（只在 confirmingVoice 时写）→ 锚点已确认
     到 28 字，目标仍是 0，光标冻在开头十几秒。
   - 变快/断点：45s 后高亮每 2s 只前进 1 字却持续超前真值 +6~+16 字（46s +6、70s +15、96s +16），
     用户被迫停读→从断点续读会跳过被光标越过的一段；锚点一次性跨过没读的字、dVoiced 只算发声
     时间（不含停顿）→ 语速样本 dPx/dVoiced 顶到上限 → 语速被钉高 → 断点越来越密。

   修法（本用例锁死）：
   ① voiceVadStep 静音/未确认发声分支：targetY = max(voiceVadTargetY, baseY)——锚点一前进，
      目标至少跟到锚点（不外推、不写高栅栏），光标按 stepCap 平滑追平；
   ② voiceOnResult 语速样本：单样本位移 > natural×1.25×dVoiced + 8 字 视为跳段，
      只推探针基线、不更新 voiceMeasuredPxPerVs；
   ③ 首锚点与实测语速上夹统一 VOICE_RATE_ADJ_MAX(1.25×natural)。
   已回放证伪并撤回：把只增栅栏收回锚点/收回「锚点+合法外推量」（实测延迟配置
   meanAbs 9.5→11.5、maxErr 29→36@107s，锚点常晚于阅读头，收栅栏=丢合法外推）。 */

const PAGE_URL = pathToFileURL(path.resolve(process.env.R201_HTML || 'index.html')).href;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const SUTRA = '如是我闻一时婆伽婆入于神通大光明藏三昧正受一切如来光严住持是诸众生清净觉地身心寂灭平等本际圆满十方不二随顺于不二境现诸净土与大菩萨摩诃萨十万人俱其名曰文殊师利菩萨普贤菩萨普眼菩萨金刚藏菩萨弥勒菩萨清净慧菩萨威德自在菩萨辩音菩萨净诸业障菩萨普觉菩萨圆觉菩萨贤善首菩萨等而为上首与诸眷属皆入三昧同住如来平等法会于是文殊师利菩萨在大众中即从座起顶礼佛足右绕三匝长跪叉手而白佛言大悲世尊愿为此会诸来法众说于如来本起清净因地法行及说菩萨于大乘中发清净心远离诸病能使未来末世众生求大乘者不堕邪见作是语已五体投地如是三请终而复始尔时世尊告文殊师利菩萨言善哉善哉善男子汝等乃能为诸菩萨咨询如来因地法行及为末世一切众生求大乘者得正住持不堕邪见汝今谛听当为汝说时文殊师利菩萨奉教欢喜及诸大众默然而听善男子无上法王有大陀罗尼门名曰圆觉流出一切清净真如菩提涅槃及波罗蜜教授菩萨一切如来本起因地皆依圆照清净觉相永断无明方成佛道云何无明善男子一切众生从无始来种种颠倒犹如迷人四方易处';

async function boot(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, userAgent: IPHONE_UA });
  await context.addInitScript(() => { window.Telegram = { WebApp: { initData: 'test', platform: 'ios' } }; });
  const page = await context.newPage();
  await page.goto(PAGE_URL);
  await page.waitForTimeout(200);
  return { context, page };
}

test.describe('r201 跳段样本不入语速 + 启动段锚点拉动', () => {
  test('断点续读跳 20 字：语速样本被拒收（只推探针），rate 不被顶高', async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const out = await page.evaluate(({ SUTRA }) => {
        let script = SUTRA;
        curLang = 'zh';
        state.scripts = [{ id: 'r201a', title: '圆觉经', content: script, updatedAt: Date.now() }];
        state.activeScriptId = 'r201a';
        loadActiveIntoEditor(); buildReadTokens();
        let mockNow = 1000000; const realNow = Date.now; Date.now = () => mockNow;
        const endY = readEndContentY();
        const norm = voiceNorm(script);
        // 会话初值（与真机跟随启动后一致）
        voiceFollowing = true; setVoiceFollowingView(true);
        voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
        voiceHasResult = false; voiceLastNorm = ''; voiceCloudText = '';
        voiceVoicedMs = 4000; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0;
        voiceAnchorY = 0; voiceVadTargetY = 0; voiceCloudAnchorIdx = 0; voiceCloudPrevVoicedMs = 0;
        voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0;
        voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0;
        voiceAsrAt = mockNow; voiceAudioLoudAt = mockNow; voiceVadEvidenceAt = 0;
        readHeadContentY = 0; voiceHeadFloor = 0;
        const natural = voiceNaturalRatePx(endY);
        // ① 首个可信锚点：已读前 20 字，对应发声 2.0s
        voiceOnResult({ transcript: norm.slice(0, 20), snapshot: norm.slice(0, 20), atVoicedMs: 2000 });
        const m1 = voiceMeasuredPxPerVs;
        const y1 = voiceAnchorY;
        const probe1 = voiceRateProbeVoicedMs;
        // ② 断点后续读：1.6s 发声里位置跳 20 字（跳过被光标越过的段落）
        //    dPx=20 字 > 物理上限 natural×1.25×1.6 + 8 字 (=17 字)，但 ≤ 24 字不被误锚护栏拦
        mockNow += 1600;
        voiceVoicedMs = 3600;
        voiceOnResult({ transcript: norm.slice(24, 40), snapshot: norm.slice(0, 40), atVoicedMs: 3600 });
        const m2 = voiceMeasuredPxPerVs;
        const y2 = voiceAnchorY;
        const probe2 = voiceRateProbeVoicedMs;
        // ③ 正常样本：再过 2.4s 位置前进 10 字（物理合理）→ 应被采信
        mockNow += 2400;
        voiceVoicedMs = 6000;
        voiceOnResult({ transcript: norm.slice(40, 52), snapshot: norm.slice(0, 52), atVoicedMs: 6000 });
        const m3 = voiceMeasuredPxPerVs;
        Date.now = realNow;
        return { m1, m2, m3, y1, y2, probe1, probe2, natural, perCharPx: endY / norm.length, anchorChars2: y2 / (endY / norm.length) };
      }, { SUTRA });
      expect(out.y2, '跳段锚点应落在第 40 字附近').toBeGreaterThan(out.y1);
      expect(Math.abs(out.probe2 - 3600), '跳段样本只推进探针基线').toBeLessThanOrEqual(1);
      expect(Math.abs(out.m2 - out.m1), `跳段样本不得改语速：m1=${out.m1.toFixed(1)} m2=${out.m2.toFixed(1)}`).toBeLessThan(1e-6);
      expect(out.m2 / out.natural, '跳段后语速不得被顶到 >1.25×natural').toBeLessThanOrEqual(1.25);
      expect(out.m3, '随后的物理合理样本仍应被采信（语速有更新）').not.toBeCloseTo(out.m2, 6);
    } finally { await context.close(); }
  });

  test('启动：VAD 漏检 + 首锚点 13.4s 才落 28 字，锚点落地后光标必须跟上去（不再冻在开头）', async ({ browser }) => {
    const { context, page } = await boot(browser);
    try {
      const out = await page.evaluate(({ SUTRA }) => {
        curLang = 'zh';
        state.scripts = [{ id: 'r201b', title: '圆觉经', content: SUTRA, updatedAt: Date.now() }];
        state.activeScriptId = 'r201b';
        loadActiveIntoEditor(); buildReadTokens();
        let mockNow = 1000000; const realNow = Date.now; Date.now = () => mockNow;
        const endY = readEndContentY();
        const norm = voiceNorm(SUTRA);
        const perCharPx = endY / norm.length;
        voiceFollowing = true; setVoiceFollowingView(true);
        voiceMeterAlive = true; voiceAudioMeterReady = true; voiceMeterReady = true;
        voiceHasResult = false; voiceLastNorm = '';
        // 真机重启后 AGC 未稳：VAD 一直没响，voicing 不累计
        voiceVadOn = false; voiceVadEverOn = false;
        voiceVoicedMs = 0; voiceAnchorVoicedMs = 0; voiceAnchorCount = 0;
        voiceAnchorY = 0; voiceVadTargetY = 0; voiceCloudAnchorIdx = 0;
        voiceMeasuredPxPerVs = 0; voiceSmoothedRate = 0;
        voiceRateProbeY = 0; voiceRateProbeVoicedMs = 0;
        voiceAudioLoudAt = mockNow; voiceVadEvidenceAt = 0; voiceVadOffAt = 0; voiceAsrAt = mockNow;
        readHeadContentY = 0; voiceHeadFloor = 0;
        state.speedPx = voiceNaturalRatePx(endY);
        const FRAME = 16.7;
        const t0 = mockNow;
        let sent = false;
        const marks = {};
        while (mockNow - t0 < 22000) {
          const sec = (mockNow - t0) / 1000;
          // 唯一一片 ASR：13.4s 到达，锚点 28 字（对应 atVoicedMs=0：之前一直没累计发声）
          if (!sent && sec >= 13.4) {
            sent = true;
            voiceOnResult({ transcript: norm.slice(0, 28), snapshot: norm.slice(0, 28), atVoicedMs: 0 });
            voiceAsrAt = mockNow;
          }
          // 真机重启后 AGC 底噪常高于「loud」门限（每 ~300ms 刷新一次电平），但低于 VAD 门限：
          // voiceAudioLoudAt 一直很新 → 静音补钉分支永不触发（旧版就靠它把光标钉在开头）
          if (sec * 1000 % 300 < FRAME) voiceAudioLoudAt = mockNow;
          const step = voiceVadStep(FRAME / 1000, endY);
          readHeadContentY = Math.max(readHeadContentY + step, voiceHeadFloor);
          voiceHeadFloor = readHeadContentY;
          mockNow += FRAME;
          for (const m of [10, 14, 16, 18, 20, 22]) {
            if (marks[m] == null && sec + FRAME / 1000 >= m) marks[m] = +(readHeadContentY / perCharPx).toFixed(1);
          }
        }
        Date.now = realNow;
        return { marks, anchorChars: 28 };
      }, { SUTRA });
      const at = (s) => out.marks[s];
      expect(at(10), `10s（首锚点前，VAD 漏检但有连续人声电平）光标 ${at(10)} 字应 ≥8（旧版恒 0~3）`).toBeGreaterThanOrEqual(8);
      expect(at(10), `10s 光标 ${at(10)} 字不得越过首锚点前 3s 外推上限(≈13.5 字)`).toBeLessThanOrEqual(16);
      expect(at(16), `16s 光标 ${at(16)} 字应 ≥22（13.4s 锚点 28 字，按 1.25×natural 追平）`).toBeGreaterThanOrEqual(22);
      expect(at(20), `20s 光标 ${at(20)} 字应 ≥26`).toBeGreaterThanOrEqual(26);
      expect(at(20), '追平不得越过锚点太多（不外推超锚点）').toBeLessThanOrEqual(30);
    } finally { await context.close(); }
  });
});
