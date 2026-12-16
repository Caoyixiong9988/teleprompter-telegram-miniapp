/* ============================================================
   ScriptDeck Telegram Mini App —— 高清视频导出生产模块（内部测试轨道）
   ------------------------------------------------------------
   纪律：
   1. IIFE 自包含，不写 index.html 的任何业务变量；宿主只通过
      __SD_VIDEO_EXPORT_GATE__ 注入只读能力（档位/速度/正文/initData/API）。
   2. 只有 URL ?videoExport=1 或 localStorage.sd_video_export_enabled=1
      或测试注入 __SD_VIDEO_EXPORT_FORCE__ 时才挂载 UI，普通用户零感知。
   3. 速度来自生产同源 pxPerSec()；本模块不另起时间轴。
   4. 滚动完成判据 = (lines-1)*lineH，end>0 才允许 clamp。
   5. canvas.captureStream() 无音频轨，必须 addTrack(getUserMedia 音频轨)。
   6. 档位由服务端 /video/entitlement 权威裁定；本地 gate 只能降档不能升档。
      服务端 /video/send 二次验权；降级时立即中止导出且绝不碰讲稿数据。
      轮询只防「真实降级」：仅当前档位是 hd 且服务端不再授权 hd 才中止；
      授权 hd 而用户主动选 sd 是合法状态，禁止用 ent.tier !== D.tier 误杀（§8.120）。
   7. ★ 提词文字只在面板的「假悬浮」预览层给说话人看，绝不 fillText 进
      captureStream 的采集 canvas——成片只有影像（+ 免费档水印），这是提词器
      的基本语义，不是「文字入画」。spike 里文字入画只是证明绘制循环在跑。
   8. MP4 时长修复必须改整条时间轴（trun/stts → tfdt → mvhd/tkhd/mdhd/mehd），
      只改 moov 头字段会被 ffprobe/Telegram/微信按样本时长继续读成 1988 小时。
   9. 用户点的档位偏好必须真正参与 applyEntitlement：服务端授权只决定上限，
      授权 HD 也允许主动选 SD；忽略偏好会让白名单用户永远录 1080p、没有水印。
  10. 时长以「媒体样本」为准、墙钟只做一致性检查。iOS 26/27 MediaRecorder
      会静默中途停止（WebKit 299164/315091），把墙钟写进头就是 34s→17s
      的假时长；不一致必须在状态行显式告警，不许假装已校正。
  11. 取景预览必须保持物理比例：canvas 只设 width:100%;height:auto，
      假悬浮坐标从 canvas.getBoundingClientRect() 反推，别拿 1920 原始高
      乘一个猜测比例再塞进被 max-height 压扁的容器（文字会被裁到框外）。
  12. 六测：iOS 前置摄像头给的是横屏源（videoWidth>videoHeight），必须用 cover
      等比裁切成竖屏成片，否则 contain 会得到「中间横带 + 上下黑边、人脸不全」。
      成片预览框也要固定 9:16，禁止 max-height 把它压成扁框（§8.121）。
  13. 上传上限 49MB（Telegram Bot API multipart 50MB 留余量）必须在面板可见，
      录制中实时估算体积累计，逼近上限主动告警，不能等上传失败才说（§8.121）。
   ============================================================ */
(function () {
  'use strict';

  var STATE_KEY = '__SD_VIDEO_EXPORT__';
  var API_KEY = '__SD_VIDEO_EXPORT_API__';
  var DOWNGRADE_HOOK = '__SD_VIDEO_EXPORT_ON_DOWNGRADE__';
  var MAX_UPLOAD_BYTES = 49 * 1024 * 1024; // Telegram multipart 50MB 上限，留 1MB 余量
  var UPLOAD_WARN_BYTES = 40 * 1024 * 1024; // 40MB 起主动告警，别等上传失败（§8.121）
  var TIMESLICE_MS = 1000;                 // WebKit Bug 315091 规避：必须给 timeslice

  function makeDiag(extra) {
    var d = {
      moduleLoaded: true,
      enabled: false,
      capability: null,
      state: 'unavailable',
      tier: 'sd',
      entitlementTier: 'unknown',
      authoritative: false,
      quality: null,
      offsetPx: 0,
      scrollEndPx: 0,
      finished: false,
      // 七测：预览层独立滚动相位。短稿 (lines-1)*lineH 只有几十 px，58px/s 下
      // 1~2s 就 finished 并钉死，预览台词从此不动=用户看到的「台词不滚」。
      // 成片判据(offset/finished/scrollEndPx)保持生产语义不变；预览层改跑马灯，
      // 到达终点后回 0 循环，保证录制全程可见滚动。
      previewOffsetPx: 0,
      previewLoops: 0,
      lines: 0,
      lineHeightPx: 0,
      promptTextDrawn: false,
      overlayTextRendered: false,
      captureTextDrawn: false,
      watermarkDrawn: false,
      timesliceMs: TIMESLICE_MS,
      preferredTier: 'auto',
      fitMode: 'cover',   // 六测：默认充满竖屏，杜绝横屏源 contain 造成的中间横带
      overlayRect: null,
      inputVideoSize: '',
      recordedBytes: 0,
      sizeWarned: false,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      chunkCount: 0,
      recorderSilentMs: 0,
      audioTracksMerged: 0,
      captureStreamTracks: 0,
      recorderMime: '',
      blob: { type: '', size: 0 },
      wallClock: null,
      durationFix: null,
      delivery: null,
      lastError: null
    };
    if (extra) Object.keys(extra).forEach(function (k) { d[k] = extra[k]; });
    return d;
  }

  var D = makeDiag();
  try { window[STATE_KEY] = D; } catch (e) {}

  // ---- 内部测试轨道开关：不接收银台、不改价格、不碰支付 ----
  var optedIn = false;
  try {
    var q = new URLSearchParams(location.search);
    optedIn = window.__SD_VIDEO_EXPORT_FORCE__ === true ||
      q.get('videoExport') === '1' ||
      localStorage.getItem('sd_video_export_enabled') === '1';
    if (q.get('videoExport') === '1') localStorage.setItem('sd_video_export_enabled', '1');
  } catch (e) {}
  if (!optedIn) {
    D.lastError = { stage: 'optIn', message: 'internal test switch off' };
    return;
  }
  D.enabled = true;

  var gate = window.__SD_VIDEO_EXPORT_GATE__;
  if (!gate || typeof gate.quality !== 'function' || typeof gate.speedPxPerSec !== 'function' ||
      typeof gate.content !== 'function' || typeof gate.apiUrl !== 'function') {
    D.lastError = { stage: 'gate', message: 'host gate missing' };
    return;
  }

  function detectCapability() {
    var reasons = [];
    try { if (!window.isSecureContext) reasons.push('isSecureContext=false'); } catch (e) {}
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        reasons.push('getUserMedia unavailable');
      }
    } catch (e) { reasons.push('mediaDevices read failed'); }
    try { if (typeof window.MediaRecorder !== 'function') reasons.push('MediaRecorder unavailable'); } catch (e) {}
    try {
      if (!HTMLCanvasElement.prototype.captureStream) reasons.push('captureStream unavailable');
    } catch (e) {}
    return { ok: reasons.length === 0, reasons: reasons };
  }

  D.capability = detectCapability();
  if (!D.capability.ok) {
    D.lastError = { stage: 'capability', message: D.capability.reasons.join(', ') };
    return;
  }

  // ---- 运行时状态（全部模块私有）----
  var stream = null;
  var compositeStream = null;
  var recorder = null;
  var chunks = [];
  var raf = 0;
  var canvas = null;
  var ctx = null;
  var videoEl = null;
  var previewEl = null;
  var liveWrap = null;
  var overlayEl = null;      // 「假悬浮」提词层：只在面板预览，不进 captureStream
  var overlayScale = 1;
  var uploadTimer = 0;
  var uploadWaitSec = 0;
  var uploadAbort = null;    // r142 十一测：本次上传的 AbortController，放弃时真正掐断在飞 fetch
  var sessionSeq = 0;        // r142 十一测：会话代号，旧 finalize/fetch 回调据此识别并丢弃，防状态污染
  var activeSession = 0;
  var statusEl = null;
  var tierRow = null;
  var tierSdBtn = null;
  var tierHdBtn = null;
  var fitBtn = null;
  var noticeEl = null;
  var sizeHintEl = null;
  var controlsEl = null;
  var root = null;
  var startBtn = null;
  var stopBtn = null;
  var cancelBtn = null;
  var lastFrameMs = 0;
  var lastStatusMs = 0;
  var offset = 0;
  var previewOffset = 0;   // 预览层滚动相位：不 clamp、短稿循环，与成片判据解耦
  var previewLoops = 0;
  var lines = [];
  var lineHeight = 0;
  var requestedTier = 'auto';
  var pendingDeliver = false;
  var currentQuality = null;
  var recordStartedAt = 0;
  var recordStoppedAt = 0;
  var lastChunkAt = 0;
  var warnedSilent = false;

  var SD_QUALITY = {
    tier: 'sd', width: 720, height: 1280, bitrate: 2000000, fps: 30,
    watermark: true, hiRes: false
  };

  function setState(s, detail) {
    D.state = s;
    if (detail) D.lastError = { stage: s, message: String(detail) };
    renderStatus();
  }

  function setError(stage, err) {
    var msg = String((err && err.message) || err || 'unknown');
    D.lastError = { stage: stage, message: msg };
    D.state = 'error';
    renderStatus();
  }

  function abortReasonText(reason) {
    var r = String(reason || 'aborted');
    if (r === 'entitlement_downgrade') return '档位授权已降低，本次导出已停止（讲稿未改动）';
    if (r === 'user_cancelled') return '已放弃本次导出（讲稿未改动）';
    return '录制已中止：' + r + '（讲稿未改动）';
  }

  // 状态行必须把「正在做什么 / 失败原因 / 成功后去哪找」写成一句人话，
  // 不能只给一个 saving 英文词让用户干等猜（§8.114 诊断要实时可见）。
  function stateText() {
    // §8.120：abort 后不能只留一句 idle——用户会以为「没反应」，必须写清原因。
    if (D.state === 'idle' && D.lastError && D.lastError.stage === 'abort') {
      return abortReasonText(D.lastError.message);
    }
    if (D.state === 'saving') {
      return '上传中 ' + uploadWaitSec + 's（大文件约需 40-90 秒，请勿关闭；成片无提词文字）';
    }
    if (D.state === 'saved') {
      return '已发回聊天 → 回聊天长按视频存照片（不自动进相册）';
    }
    if (D.state === 'error') {
      var le = D.lastError || {};
      return '失败 @ ' + (le.stage || '?') + '：' + (le.message || 'unknown');
    }
    if (D.state === 'checking') return '校验档位权限…';
    if (D.state === 'recording') {
      return '录制中 · 已录 ' + (D.recordedBytes / 1048576).toFixed(1) + ' MB / 49 MB（提词只在面板预览）' +
        (D.sizeWarned ? ' · ⚠ 接近体积上限，请尽快点停止' : '') +
        (D.recorderSilentMs > 4000
          ? ' · ⚠ 录制数据已停 ' + Math.round(D.recorderSilentMs / 1000) + 's（iOS 截断，请停止后重录≤15s）'
          : '');
    }
    if (D.state === 'ready') return '成片已生成（仅影像，无提词文字）';
    return D.state;
  }

  function renderStatus() {
    if (!statusEl) return;
    var tierText = D.tier === 'hd' ? 'HD 1080x1920' : 'SD 720x1280';
    // 七测：finished 只表示「成片判据走完」，预览层是跑马灯会继续滚。
    // 不能只写「已读完」让用户以为台词停了；把预览相位也写进状态行。
    var moving = D.finished ? '讲稿读完·预览循环' : '滚动中';
    statusEl.textContent = tierText +
      ' · 位移 ' + Number(D.offsetPx || 0).toFixed(2) + 'px' +
      ' / 终点 ' + Number(D.scrollEndPx || 0).toFixed(2) + 'px' +
      ' · 预览 ' + Number(D.previewOffsetPx || 0).toFixed(1) + 'px' +
      (D.previewLoops ? '(循环' + D.previewLoops + ')' : '') +
      ' · ' + moving +
      ' · timeslice=' + D.timesliceMs + 'ms' +
      ' · 音轨=' + D.audioTracksMerged +
      ' · 合成轨=' + D.captureStreamTracks +
      ' · 取景=' + (D.fitMode === 'cover' ? '充满(裁切)' : '完整(不裁切)') +
      ' · 水印=' + (D.watermarkDrawn ? '已烧入' : (D.quality && D.quality.watermark ? '待绘制' : '无(HD)')) +
      (D.inputVideoSize ? ' · 源=' + D.inputVideoSize : '') +
      (D.durationFix ? ' · 时长=' + (D.durationFix.durationMs / 1000).toFixed(1) + 's' +
        (D.durationFix.source === 'samples' ? '(按样本校正)' : '(按墙钟)') +
        (D.durationFix.mismatch
          ? ' ⚠媒体' + (D.durationFix.mediaDurationMs / 1000).toFixed(1) + 's≠墙钟' +
            (D.durationFix.wallClockMs / 1000).toFixed(1) + 's（' +
            (D.durationFix.sampleInflated ? '样本膨胀，已按实际墙钟写时长' : 'iOS 截断，建议重录≤15s') + '）'
          : (D.durationFix.applied
            ? '(已校正·时间轴重建' + (D.durationFix.trunClamped ? '/坏样本' + D.durationFix.trunClamped : '') +
              (D.durationFix.cttsClamped ? '/PTS偏移' + D.durationFix.cttsClamped : '') + ')'
            : '')) + (D.durationFix.flat
            ? (D.durationFix.flat.applied
              ? ' · 已扁平化(普通MP4·相册不双计' + D.durationFix.flat.samples + '帧)'
              : ' · 扁平化跳过(' + (D.durationFix.flat.error || 'n/a') + ')')
            : '') + (D.durationFix.cttsClamped
            ? ' ⚠PTS偏移异常已夹回' + D.durationFix.cttsClamped + '处（播放器原显示约2倍时长）'
            : '') : '') +
      ' · ' + stateText();
  }

  function buildUI() {
    if (document.getElementById('sd-video-export-root')) return;
    root = document.createElement('div');
    root.id = 'sd-video-export-root';
    root.setAttribute('data-sd-video-export', '1');
    // r139 八测：面板整体必须能塞进 Telegram Mini App 可视区。画布按视口限高后
    // 仍可能因状态行/提示换行变高；max-height + overflow 让顶部控制区始终可达，
    // 不再出现「录制区域全屏但按钮被挤出屏幕、无法停止回传」。
    // 用 dvh 而不是 vh：WKWebView 的 vh 可能大于可视区，导致面板底部被裁。
    root.style.cssText = 'position:fixed;left:10px;bottom:76px;z-index:2147483200;' +
      'max-width:min(420px,96vw);max-height:calc(100dvh - 86px);overflow-y:auto;' +
      'overscroll-behavior:contain;padding:8px 10px;border-radius:10px;' +
      'background:rgba(16,18,24,.94);color:#fff;font:12px/1.5 system-ui,sans-serif;' +
      'box-shadow:0 4px 18px rgba(0,0,0,.4)';

    var title = document.createElement('div');
    title.textContent = '高清视频导出（内部测试轨道）';
    title.style.cssText = 'font-weight:600;margin-bottom:6px';

    statusEl = document.createElement('div');
    statusEl.id = 'sd-video-export-status';
    statusEl.style.cssText = 'font-variant-numeric:tabular-nums;opacity:.92;white-space:pre-wrap';

    // §8.121：体积/时长上限必须常驻可见，别等上传失败才报——客户会因为
    // 「莫名其妙发不出去」给差评。这里先说清 49MB / 建议≤15s 两条硬约束。
    sizeHintEl = document.createElement('div');
    sizeHintEl.id = 'sd-video-export-size-hint';
    sizeHintEl.textContent = '上限 49 MB（Telegram 发送限制）· 建议单次 ≤15 秒，避免过长发不出去';
    sizeHintEl.style.cssText = 'margin-top:5px;padding:4px 7px;border-radius:5px;' +
      'background:rgba(60,52,20,.85);border:1px solid #9a8038;color:#f2dfa8;font-size:11px;line-height:1.45';

    // 档位选择：只作「用户偏好」，最终档位仍由服务端 entitlement 裁定，不能升档。
    tierRow = document.createElement('div');
    tierRow.id = 'sd-video-export-tier';
    tierRow.style.cssText = 'margin-top:6px';
    var tierLabel = document.createElement('span');
    tierLabel.textContent = '档位：';
    tierLabel.style.cssText = 'opacity:.85';
    tierSdBtn = document.createElement('button');
    tierSdBtn.type = 'button';
    tierSdBtn.id = 'sd-video-export-tier-sd';
    tierSdBtn.textContent = '标清 720p（水印）';
    tierHdBtn = document.createElement('button');
    tierHdBtn.type = 'button';
    tierHdBtn.id = 'sd-video-export-tier-hd';
    tierHdBtn.textContent = '高清 1080p（无水印）';
    [tierSdBtn, tierHdBtn].forEach(function (b) {
      b.style.cssText = 'margin:0 4px 0 0;padding:4px 7px;border:1px solid #5b8def;' +
        'border-radius:5px;background:#12213a;color:#9fb8dd;cursor:pointer;font-size:11px';
    });
    tierRow.appendChild(tierLabel);
    tierRow.appendChild(tierSdBtn);
    tierRow.appendChild(tierHdBtn);

    // 取景比例开关：横屏摄像头源被 center-crop 到竖屏会放大人脸，
    // 用户必须能在「完整人像（不裁切）」与「充满画面（裁切）」之间切换。
    var fitRow = document.createElement('div');
    fitRow.id = 'sd-video-export-fit-row';
    fitRow.style.cssText = 'margin-top:6px';
    fitBtn = document.createElement('button');
    fitBtn.type = 'button';
    fitBtn.id = 'sd-video-export-fit';
    fitBtn.style.cssText = 'padding:4px 7px;border:1px solid #5b8def;border-radius:5px;' +
      'background:#12213a;color:#9fb8dd;cursor:pointer;font-size:11px';
    fitBtn.addEventListener('click', function () {
      D.fitMode = D.fitMode === 'cover' ? 'contain' : 'cover';
      renderFitChoice();
      renderStatus();
      showNotice('ok', D.fitMode === 'contain'
        ? '取景：完整画面（横屏源上下留黑边，人脸完整）'
        : '取景：充满竖屏（横屏源等比裁切，脸大而完整、无黑边）');
    });
    fitRow.appendChild(fitBtn);

    noticeEl = document.createElement('div');
    noticeEl.id = 'sd-video-export-notice';
    noticeEl.style.cssText = 'display:none;margin-top:6px;padding:5px 7px;border-radius:5px;' +
      'font-size:11px;line-height:1.5';
    tierSdBtn.addEventListener('click', function () { chooseTier('sd'); });
    tierHdBtn.addEventListener('click', function () { chooseTier('hd'); });

    startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.id = 'sd-video-export-start';
    startBtn.textContent = '录制并导出';
    stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.id = 'sd-video-export-stop';
    stopBtn.textContent = '停止并回传聊天';
    cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'sd-video-export-cancel';
    cancelBtn.textContent = '放弃本次导出';
    [startBtn, stopBtn, cancelBtn].forEach(function (b) {
      b.style.cssText = 'display:inline-block;margin:6px 6px 0 0;padding:5px 9px;' +
        'border:1px solid #5b8def;border-radius:6px;background:#1b3b6f;color:#fff;cursor:pointer';
    });
    // 停止按钮保持可点：无录制时给出「请先录制」提示，而不是 WKWebView 上静默无反应。
    stopBtn.disabled = false;
    stopBtn.style.opacity = '0.55';
    cancelBtn.disabled = true;

    // r139 八测：控制区置顶并做成一行紧凑胶囊，确保录制开始后「停止并回传聊天」
    // 与「放弃本次导出」永远在面板最上方，一眼可见、可直接点，不会被画布挤出。
    controlsEl = document.createElement('div');
    controlsEl.id = 'sd-video-export-controls';
    controlsEl.style.cssText = 'position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;' +
      'gap:5px;margin:-4px -2px 6px;padding:4px 2px 5px;' +
      'background:rgba(16,18,24,.97);border-bottom:1px solid rgba(91,141,239,.35)';

    // 录制中实时取景：采集 canvas 直接显示（captureStream 与是否在 DOM 无关）。
    // 不显示时用户以为「没在录」，spike 与本次真机都踩过这个坑。
    liveWrap = document.createElement('div');
    liveWrap.id = 'sd-video-export-live';
    // 九测：八测给 canvas 加 max-height 让它在 100dvh-400px 处收窄到约 233px，
    // 但容器仍是面板满宽 420px → 右半边一大块纯黑底，正是真机截图「画面只占左半」。
    // 正确解法：canvas 恢复满宽（height:auto 自然 9:16，物理比例不变），溢出交给
    // 面板自身 overflow-y:auto + 控制区 sticky 兜底（八测已验证按钮常驻可点）。
    liveWrap.style.cssText = 'position:relative;display:none;margin-top:8px;width:100%;' +
      'border-radius:6px;overflow:hidden;background:#000';

    // ★ 提词「假悬浮」预览层：DOM 文字盖在取景画面上，只给说话人看。
    // 采集 canvas 上只有摄像头影像（+ 免费档水印），所以成片不会烧进文字。
    overlayEl = document.createElement('div');
    overlayEl.id = 'sd-video-export-overlay';
    overlayEl.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;' +
      'display:none;pointer-events:none;overflow:hidden;color:#fff;font-family:system-ui,sans-serif;' +
      'font-weight:600;white-space:pre;text-shadow:0 1px 3px #000,0 0 6px #000;will-change:transform;z-index:2';

    previewEl = document.createElement('video');
    previewEl.id = 'sd-video-export-preview';
    previewEl.setAttribute('playsinline', '');
    previewEl.controls = true;
    // 六测：旧版用 32vh 限高把 9:16 竖屏成片压成扁横条，用户以为「拍成了横屏」。
    // 固定 aspect-ratio:9/16 + width 约束，height:auto 保持竖屏比例，不再压扁。
    previewEl.style.cssText = 'display:none;width:100%;height:auto;aspect-ratio:9/16;' +
      'object-fit:contain;margin-top:8px;border-radius:6px;background:#000';

    // r139 八测：控制区移到最前面且 sticky，录制中也不会被画布/提示挤出。
    controlsEl.appendChild(startBtn);
    controlsEl.appendChild(stopBtn);
    controlsEl.appendChild(cancelBtn);
    [startBtn, stopBtn, cancelBtn].forEach(function (b) {
      b.style.margin = '0';
      b.style.flex = '1 1 auto';
      b.style.whiteSpace = 'nowrap';
    });
    root.appendChild(controlsEl);
    root.appendChild(title);
    root.appendChild(statusEl);
    root.appendChild(sizeHintEl);
    root.appendChild(tierRow);
    root.appendChild(fitRow);
    root.appendChild(noticeEl);
    root.appendChild(liveWrap);
    liveWrap.appendChild(overlayEl);
    root.appendChild(previewEl);
    (document.body || document.documentElement).appendChild(root);

    startBtn.addEventListener('click', function () { startFlow(requestedTier); });
    // §8.120：录制已中止后 stop 按钮是 disabled，但原生 WKWebView 上用户
    // 仍会点它并得到「完全没反应」的体验；这里给一句可见提示而不是静默 return。
    stopBtn.addEventListener('click', function () {
      if (D.state !== 'recording' || !recorder || recorder.state === 'inactive') {
        showNotice('block', D.state === 'saving'
          ? '成片正在上传，请稍候…'
          : '当前没有正在录制的视频：请先点「录制并导出」，再点停止');
        return;
      }
      stopFlow(true);
    });
    cancelBtn.addEventListener('click', function () { abort('user_cancelled'); });
    renderStatus();
    renderTierChoice();
    renderFitChoice();
    initTierChoice();
  }

  function renderFitChoice() {
    if (!fitBtn) return;
    fitBtn.textContent = D.fitMode === 'cover'
      ? '取景：充满竖屏（横屏源已裁切）' : '取景：完整画面（可能留黑边）';
    fitBtn.style.background = D.fitMode === 'cover' ? '#1b3b6f' : '#12213a';
    fitBtn.style.color = D.fitMode === 'cover' ? '#fff' : '#9fb8dd';
    fitBtn.setAttribute('aria-pressed', D.fitMode === 'cover' ? 'true' : 'false');
  }

  function renderTierChoice() {
    if (!tierSdBtn || !tierHdBtn) return;
    [[tierSdBtn, 'sd'], [tierHdBtn, 'hd']].forEach(function (pair) {
      var on = requestedTier === pair[1];
      pair[0].style.background = on ? '#1b3b6f' : '#12213a';
      pair[0].style.color = on ? '#fff' : '#9fb8dd';
      pair[0].setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function showNotice(kind, text) {
    if (!noticeEl) return;
    noticeEl.style.display = 'block';
    noticeEl.textContent = text;
    if (kind === 'block') {
      noticeEl.style.background = 'rgba(120,36,36,.9)';
      noticeEl.style.border = '1px solid #d97070';
      noticeEl.style.color = '#ffd9d9';
    } else {
      noticeEl.style.background = 'rgba(30,80,52,.9)';
      noticeEl.style.border = '1px solid #5fa878';
      noticeEl.style.color = '#d6f2df';
    }
  }

  function hideNotice() {
    if (noticeEl) { noticeEl.style.display = 'none'; noticeEl.textContent = ''; }
  }

  /** 打开面板即按服务端权威档位初始化选中状态，并把授权/未授权原因写在可见处。 */
  function initTierChoice() {
    fetchEntitlement().then(function (ent) {
      var hd = !!(ent && ent.tier === 'hd');
      requestedTier = hd ? 'hd' : 'sd';
      D.entitlementTier = ent ? ent.tier : 'unknown';
      renderTierChoice();
      if (hd) {
        showNotice('ok', '服务端已授权 1080p 无水印（内部测试轨道，不收费）');
      } else {
        showNotice('block', '1080p 未授权：仅 720p 标清带水印可用（Pro 或内部白名单才可解锁高清）');
      }
    }).catch(function () {
      D.entitlementTier = 'unknown';
      renderTierChoice();
      showNotice('block', '服务端档位校验失败，按标清带水印处理');
    });
  }

  /** 用户点档位按钮只改偏好；真正能否升档由 startFlow→fetchEntitlement 二次裁定。 */
  function chooseTier(tier) {
    if (D.state === 'recording' || D.state === 'saving') {
      showNotice('block', '录制/上传中不能切换档位，请先停止或放弃');
      return;
    }
    requestedTier = tier === 'hd' ? 'hd' : 'sd';
    renderTierChoice();
    setState('checking');
    fetchEntitlement().then(function (ent) {
      var hd = !!(ent && ent.tier === 'hd');
      D.entitlementTier = ent ? ent.tier : 'unknown';
      D.state = 'idle';
      renderStatus();
      if (requestedTier === 'hd' && !hd) {
        showNotice('block', '已请求 1080p，但服务端未授权：将按 720p 标清带水印导出（Pro 或内部白名单才可解锁高清）');
      } else if (requestedTier === 'hd') {
        showNotice('ok', '1080p 无水印已授权（内部测试轨道，不收费）');
      } else {
        showNotice('ok', '720p 标清带水印 · 免费可用');
      }
    }).catch(function () {
      D.state = 'idle';
      renderStatus();
      showNotice('block', '档位校验失败：按 720p 标清带水印处理');
    });
  }

  function pickMimeType() {
    var candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm'
    ];
    var supported = [];
    for (var i = 0; i < candidates.length; i++) {
      try { if (window.MediaRecorder.isTypeSupported(candidates[i])) supported.push(candidates[i]); } catch (e) {}
    }
    return { chosen: supported[0] || '', supported: supported };
  }

  /** 服务端授权只决定「上限」；用户主动选 SD 时即使授权 HD 也必须走标清带水印。 */
  function applyEntitlement(ent, prefer) {
    var q;
    D.preferredTier = prefer || 'auto';
    // 升档必须服务端授权；降档是用户权利，不需要服务端同意。
    var wantHd = prefer === 'hd' || (prefer !== 'sd' && !!(ent && ent.tier === 'hd'));
    if (wantHd && ent && ent.tier === 'hd') {
      q = {
        // 3Mbps 足够 1080p 竖屏人像；真实机卡顿的主因是 MP4 时间戳回绕，
        // 降码率只是顺带减轻上传/解码压力，并不改变分辨率与水印策略。
        tier: 'hd', width: 1080, height: 1920, bitrate: 3000000, fps: 30,
        watermark: false, hiRes: true
      };
    } else {
      q = {
        tier: 'sd', width: SD_QUALITY.width, height: SD_QUALITY.height,
        bitrate: SD_QUALITY.bitrate, fps: SD_QUALITY.fps,
        watermark: true, hiRes: false
      };
    }
    D.authoritative = !!(ent && typeof ent.tier === 'string');
    D.tier = q.tier;
    D.quality = q;
    return q;
  }

  function fetchEntitlement() {
    var initData = '';
    try { initData = gate.initData() || ''; } catch (e) {}
    if (!initData) return Promise.resolve(null);
    var url = gate.apiUrl('/video/entitlement?initData=' + encodeURIComponent(initData));
    return fetch(url).then(function (r) {
      if (!r || !r.ok) return null;
      return r.json();
    }).then(function (j) {
      if (!j || !j.tier || (j.tier !== 'hd' && j.tier !== 'sd')) return null;
      return j;
    }).catch(function () { return null; });
  }

  function stopAllTracks() {
    [stream, compositeStream].forEach(function (s) {
      if (!s) return;
      try { s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
    });
  }

  function clearSession() {
    // r142 十一测：作废当前会话代号，让在飞的 finalize(await) / fetch 回调
    // 一旦发现代号不匹配就自行放弃写状态，避免「放弃后又冒出 saved / 状态打架」。
    activeSession = ++sessionSeq;
    // r142：真正掐断在飞的 /video/send 上传——只清 uploadTimer 不够，
    // fetch 请求一旦发出就会跑完并把状态写成 saved，导致「放弃失效、视频照样导出」。
    if (uploadAbort) { try { uploadAbort.abort(); } catch (e) {} uploadAbort = null; }
    if (raf) { try { cancelAnimationFrame(raf); } catch (e) {} raf = 0; }
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.onstop = null; recorder.ondataavailable = null; recorder.onerror = null; recorder.stop(); } catch (e) {}
    }
    recorder = null;
    chunks = [];
    stopAllTracks();
    stream = null;
    compositeStream = null;
    videoEl = null;
    canvas = null;
    ctx = null;
    offset = 0;
    previewOffset = 0;
    previewLoops = 0;
    lines = [];
    lineHeight = 0;
    pendingDeliver = false;
    D.offsetPx = 0;
    D.previewOffsetPx = 0;
    D.previewLoops = 0;
    D.scrollEndPx = 0;
    D.finished = false;
    D.lines = 0;
    D.lineHeightPx = 0;
    D.promptTextDrawn = false;
    D.overlayTextRendered = false;
    D.overlayRect = null;
    D.captureTextDrawn = false;
    D.watermarkDrawn = false;
    D.audioTracksMerged = 0;
    D.captureStreamTracks = 0;
    D.recordedBytes = 0;
    D.sizeWarned = false;
    D.inputVideoSize = '';
    D.blob = { type: '', size: 0 };
    D.delivery = null;
    if (previewEl) {
      try { previewEl.pause(); previewEl.removeAttribute('src'); previewEl.style.display = 'none'; previewEl.load(); } catch (e) {}
    }
    if (liveWrap) {
      try { liveWrap.style.display = 'none'; } catch (e) {}
      // 只清采集 canvas，保留 overlayEl 节点供下一次录制复用，避免重复创建。
      try {
        Array.prototype.slice.call(liveWrap.children).forEach(function (c) {
          if (c !== overlayEl && c.parentNode === liveWrap) liveWrap.removeChild(c);
        });
      } catch (e) {}
    }
    if (overlayEl) {
      try { overlayEl.style.display = 'none'; overlayEl.textContent = ''; overlayEl.style.transform = ''; } catch (e) {}
    }
    if (uploadTimer) { clearInterval(uploadTimer); uploadTimer = 0; }
    uploadWaitSec = 0;
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) { stopBtn.disabled = false; stopBtn.style.opacity = '0.55'; }
    if (cancelBtn) cancelBtn.disabled = true;
  }

  /** 降级/取消：立即停掉正在跑的导出，绝不写 state/openTabs/讲稿库。 */
  function abort(reason) {
    clearSession();
    D.state = 'idle';
    D.lastError = { stage: 'abort', message: String(reason || 'aborted') };
    renderStatus();
    var text = abortReasonText(reason) + '；可重新点「录制并导出」';
    if (statusEl) statusEl.textContent += ' · ' + text;
    showNotice('block', text);
  }

  // ---- MP4 时间轴修复（iOS Safari WebKit Bug 328645 专属坑）----
  // 真机 1988 小时不是「绝对时间戳写在 moov」，而是 Safari MediaRecorder 偶发把
  // 视频样本的 DTS 倒退 1 tick 写成 uint32 0xFFFFFFFF：
  //   2^32 / 600(timescale) ≈ 7,158,279s ≈ 1988h（两次回绕就 ≈3976h）。
  // 只重写 mvhd/tkhd/mdhd 会让状态行显示「已校正」但 Telegram/微信/ffprobe
  // 仍按 trun/stts 的坏样本时长算总长，必须整条时间轴一起修：
  //   trun/stts 夹回 1 tick → 按轨道重算 tfdt → 重写 moov 头与 mehd/elst/sidx。
  // 纯 DataView 原地写，不改结构长度；解析失败原样返回，绝不破坏成片。
  var MP4_CONTAINERS = {
    moov: 1, trak: 1, mdia: 1, edts: 1, dinf: 1, minf: 1,
    stbl: 1, mvex: 1, moof: 1, traf: 1, udta: 1
  };
  var BIG_ZERO = (typeof BigInt === 'function') ? BigInt(0) : 0;

  function toBig(v) {
    if (typeof BigInt === 'function') return BigInt(v);
    return Number(v);
  }
  function addBig(a, b) { return a + b; }
  function readBig(dv, off, bytes) {
    if (bytes === 8) {
      if (typeof dv.getBigUint64 === 'function') return dv.getBigUint64(off, false);
      return toBig(dv.getUint32(off, false)) * toBig(4294967296) + toBig(dv.getUint32(off + 4, false));
    }
    return toBig(dv.getUint32(off, false));
  }
  function writeBig(dv, off, bytes, v) {
    if (bytes === 8) {
      if (typeof dv.setBigUint64 === 'function') { dv.setBigUint64(off, v, false); return; }
      var n = Number(v);
      dv.setUint32(off, Math.floor(n / 4294967296), false);
      dv.setUint32(off + 4, n >>> 0, false);
      return;
    }
    dv.setUint32(off, Math.min(0xFFFFFFFF, Number(v)), false);
  }
  function isBadSampleDuration(d, timescale) {
    if (!(d > 0)) return false;
    if (d >= 0xFFFFFF00) return true;                 // uint32 回绕的典型值
    return d > Math.max(1, Math.floor(timescale * 5)); // 单样本 >5 秒必异常
  }

  function walkMp4Boxes(dv, start, end, cb, depth) {
    depth = depth || 0;
    if (depth > 16) return;
    var p = start;
    while (p + 8 <= end) {
      var size32 = dv.getUint32(p, false);
      var type = String.fromCharCode(
        dv.getUint8(p + 4), dv.getUint8(p + 5), dv.getUint8(p + 6), dv.getUint8(p + 7)
      );
      var header = 8;
      var size = size32;
      if (size32 === 1) {
        if (p + 16 > end) return;
        size = Number(readBig(dv, p + 8, 8));
        header = 16;
      } else if (size32 === 0) {
        size = end - p;
      }
      if (size < header || p + size > end) return;
      var payload = p + header;
      var bodyEnd = p + size;
      cb(type, p, payload, bodyEnd, depth);
      if (MP4_CONTAINERS[type]) walkMp4Boxes(dv, payload, bodyEnd, cb, depth + 1);
      p += size;
    }
  }

  function fixMp4Duration(buffer, durationMs) {
    var wallMs = Math.max(0, Math.round(durationMs || 0));
    var info = {
      applied: false, boxes: [], error: null, durationMs: wallMs,
      movieTimescale: 1000, trunClamped: 0, sttsClamped: 0, tfdtRebased: 0,
      elstNormalized: 0, sidxRebased: 0, cttsClamped: 0,
      wallClockMs: wallMs, mediaDurationMs: 0, mismatch: false, source: 'wallclock',
      sampleInflated: false, compositionInflated: false
    };
    if (!buffer || typeof ArrayBuffer === 'undefined' || !(buffer instanceof ArrayBuffer) ||
        !isFinite(durationMs) || durationMs <= 0) {
      info.error = 'bad_input';
      return { buffer: buffer, info: info };
    }
    try {
      var dv = new DataView(buffer);
      var bufLen = buffer.byteLength;
      var movieTs = 1000;
      var patches = [];        // 值已确定的字节补丁
      var headerDesc = [];    // 依赖最终 targetMs 的头字段，最后统一生成
      var tracks = {};         // trackId -> { timescale, sttsTicks }
      var fragmentTicks = {};  // trackId -> 分片累计 tick
      var trexDefaults = {};
      var running = {};
      var moov = null;

      walkMp4Boxes(dv, 0, bufLen, function (type, boxStart, payload, end) {
        if (type === 'moov' && !moov) moov = { start: payload, end: end };
      }, 0);
      if (!moov) {
        info.error = 'no_moov';
        return { buffer: buffer, info: info };
      }

      // pass 1：读 timescale、夹回坏样本，并登记需要按最终时长重写的头字段。
      walkMp4Boxes(dv, moov.start, moov.end, function (type, boxStart, p, end) {
        if (type === 'mvhd') {
          var v = dv.getUint8(p);
          if (v !== 0 && v !== 1) return;
          var tsOff = p + (v === 1 ? 20 : 12);
          var nb = v === 1 ? 8 : 4;
          if (tsOff + nb > end) return;
          var ts = v === 1 ? Number(readBig(dv, tsOff, nb)) : dv.getUint32(tsOff, false);
          if (ts > 0) movieTs = ts;
          var duOff = p + (v === 1 ? 24 : 16);
          if (duOff + nb <= end) headerDesc.push({ off: duOff, bytes: nb, kind: 'movie', label: 'mvhd=' });
        } else if (type === 'mehd') {
          var vm = dv.getUint8(p);
          if (vm !== 0 && vm !== 1) return;
          var nb2 = vm === 1 ? 8 : 4;
          if (p + 4 + nb2 <= end) headerDesc.push({ off: p + 4, bytes: nb2, kind: 'movie', label: 'mehd=' });
        } else if (type === 'sidx') {
          var vs = dv.getUint8(p);
          if (vs !== 0 && vs !== 1) return;
          var nbs = vs === 1 ? 8 : 4;
          if (p + 12 + nbs <= end) {
            patches.push({ off: p + 12, bytes: nbs, val: BIG_ZERO, label: 'sidxEarliest=0' });
            info.sidxRebased++;
          }
        } else if (type === 'trex') {
          var tid0 = dv.getUint32(p + 4, false);
          if (tid0 && p + 16 <= end) trexDefaults[tid0] = dv.getUint32(p + 12, false);
        } else if (type === 'trak') {
          var trackId = 0;
          var trackTs = 0;
          var sttsTicks = BIG_ZERO;
          walkMp4Boxes(dv, p, end, function (t, b2, p2, e2) {
            if (t === 'tkhd') {
              var vt = dv.getUint8(p2);
              if (vt !== 0 && vt !== 1) return;
              var idOff = p2 + (vt === 1 ? 20 : 12);
              if (idOff + 4 <= e2) trackId = dv.getUint32(idOff, false);
              var tdu = p2 + (vt === 1 ? 28 : 20);
              var tn = vt === 1 ? 8 : 4;
              if (tdu + tn <= e2) headerDesc.push({ off: tdu, bytes: tn, kind: 'movie', label: 'tkhd=' });
            } else if (t === 'mdhd') {
              var vd = dv.getUint8(p2);
              if (vd !== 0 && vd !== 1) return;
              var dn = vd === 1 ? 8 : 4;
              var dto = p2 + (vd === 1 ? 20 : 12);
              if (dto + dn <= e2) {
                var dts = vd === 1 ? Number(readBig(dv, dto, dn)) : dv.getUint32(dto, false);
                if (dts > 0) {
                  trackTs = dts;
                  headerDesc.push({ off: dto + dn, bytes: dn, kind: 'track', ts: dts, label: 'mdhd=' });
                }
              }
            } else if (t === 'stts' && trackTs > 0) {
              var cnt = dv.getUint32(p2 + 4, false);
              var q = p2 + 8;
              for (var i = 0; i < Math.min(cnt, 200000) && q + 8 <= e2; i++) {
                var n = dv.getUint32(q, false);
                var delta = dv.getUint32(q + 4, false);
                var effective = delta;
                if (isBadSampleDuration(delta, trackTs)) {
                  patches.push({ off: q + 4, bytes: 4, val: toBig(1), label: 'sttsClamped=' + delta });
                  info.sttsClamped++;
                  effective = 1;
                }
                sttsTicks = addBig(sttsTicks, toBig(n) * toBig(effective));
                q += 8;
              }
            } else if (t === 'elst') {
              var ve = dv.getUint8(p2);
              if (ve !== 0 && ve !== 1) return;
              var entryBytes = ve === 1 ? 20 : 12;
              var fieldBytes = ve === 1 ? 8 : 4;
              var ec = dv.getUint32(p2 + 4, false);
              var eq = p2 + 8;
              for (var k = 0; k < Math.min(ec, 64) && eq + entryBytes <= e2; k++) {
                if (k === 0) headerDesc.push({ off: eq, bytes: fieldBytes, kind: 'movie', label: 'elstSeg=' });
                else patches.push({ off: eq, bytes: fieldBytes, val: BIG_ZERO, label: 'elstSeg=0' });
                patches.push({ off: eq + fieldBytes, bytes: fieldBytes, val: BIG_ZERO, label: 'elstMedia=0' });
                info.elstNormalized++;
                eq += entryBytes;
              }
            } else if (t === 'ctts' && trackTs > 0) {
              // 十测：DTS 媒体时长被写对(14s)，但 ctts(DTS→PTS 偏移)被 iOS 写成异常
              // 累积值，播放器按 PTS=DTS+offset 呈现时得到 ~2 倍(28s)。修复函数
              // 只改头与 stts，从不碰 ctts——必须把单帧偏移夹回合理范围。
              // 正常 B 帧重排 offset ≤ 几帧；这里阈值取 1 秒，超过即视为异常膨胀。
              var vc = dv.getUint8(p2);
              if (vc !== 0 && vc !== 1) return;
              var cc = dv.getUint32(p2 + 4, false);
              var cq = p2 + 8;
              var limitTicks = Math.max(1, Math.floor(trackTs * 1)); // 1 秒
              for (var ci = 0; ci < Math.min(cc, 200000) && cq + 8 <= e2; ci++) {
                var cCount = dv.getUint32(cq, false);
                // version0 的 sample_offset 是 signed int32，version1 才是 uint32。
                // 用有符号值取幅值，避免正常负偏移(0xFFFFFFxx)被误判成巨大异常。
                var cOff = vc === 1 ? dv.getUint32(cq + 4, false) : dv.getInt32(cq + 4, false);
                if (Math.abs(cOff) > limitTicks) {
                  patches.push({ off: cq + 4, bytes: 4, val: BIG_ZERO, label: 'cttsClamped=' + cOff });
                  info.cttsClamped++;
                }
                cq += 8;
              }
            }
          }, 0);
          if (trackId) tracks[trackId] = { timescale: trackTs || movieTs, sttsTicks: sttsTicks };
        }
      }, 0);

      // pass 2：分片轨——夹回 trun 坏样本，按轨道从 0 重算 tfdt，并累计真实样本时长。
      walkMp4Boxes(dv, 0, bufLen, function (type, boxStart, p, end) {
        if (type !== 'moof') return;
        walkMp4Boxes(dv, p, end, function (t2, b2, p2, e2) {
          if (t2 !== 'traf') return;
          var tid = 0;
          var defaultDur = 0;
          var tfdtPatch = null;
          var runs = [];
          walkMp4Boxes(dv, p2, e2, function (t3, b3, p3, e3) {
            if (t3 === 'tfhd') {
              var fl = dv.getUint32(p3, false) & 0xffffff;
              tid = dv.getUint32(p3 + 4, false);
              var dOff = p3 + 8 + ((fl & 0x1) ? 8 : 0) + ((fl & 0x2) ? 4 : 0);
              if ((fl & 0x8) && dOff + 4 <= e3) {
                var dd = dv.getUint32(dOff, false);
                var tsD = (tracks[tid] && tracks[tid].timescale) || movieTs;
                if (isBadSampleDuration(dd, tsD)) {
                  patches.push({ off: dOff, bytes: 4, val: toBig(1), label: 'tfhdDefaultClamped=' + dd });
                  defaultDur = 1;
                  info.trunClamped++;
                } else defaultDur = dd;
              }
            } else if (t3 === 'tfdt') {
              var vf = dv.getUint8(p3);
              if (vf !== 0 && vf !== 1) return;
              var nf = vf === 1 ? 8 : 4;
              if (p3 + 4 + nf <= e3) tfdtPatch = { off: p3 + 4, bytes: nf };
            } else if (t3 === 'trun') {
              var fl2 = dv.getUint32(p3, false) & 0xffffff;
              var count = dv.getUint32(p3 + 4, false);
              var q2 = p3 + 8;
              if (fl2 & 0x1) q2 += 4;
              if (fl2 & 0x4) q2 += 4;
              var hasDur = !!(fl2 & 0x100);
              var tsR = (tracks[tid] && tracks[tid].timescale) || movieTs;
              var durs = [];
              for (var i2 = 0; i2 < Math.min(count, 200000); i2++) {
                if (hasDur) {
                  if (q2 + 4 > e3) break;
                  var d2 = dv.getUint32(q2, false);
                  if (isBadSampleDuration(d2, tsR)) {
                    patches.push({ off: q2, bytes: 4, val: toBig(1), label: 'trunClamped=' + d2 });
                    durs.push(1);
                    info.trunClamped++;
                  } else durs.push(d2);
                  q2 += 4;
                } else durs.push(defaultDur || trexDefaults[tid] || 1);
                if (fl2 & 0x200) q2 += 4;
                if (fl2 & 0x400) q2 += 4;
                if (fl2 & 0x800) q2 += 4;
              }
              runs.push({ durs: durs });
            }
          }, 0);
          if (!tid) tid = 1;
          var fragTicks = BIG_ZERO;
          runs.forEach(function (r) {
            r.durs.forEach(function (d) { fragTicks = addBig(fragTicks, toBig(d)); });
          });
          var startTick = running[tid] || BIG_ZERO;
          if (tfdtPatch) {
            patches.push({ off: tfdtPatch.off, bytes: tfdtPatch.bytes, val: startTick, label: 'tfdtRebase=' + startTick.toString() });
            info.tfdtRebased++;
          }
          running[tid] = addBig(startTick, fragTicks);
          fragmentTicks[tid] = addBig(fragmentTicks[tid] || BIG_ZERO, fragTicks);
        }, 0);
      }, 0);

      // ★ 目标时长取「媒体样本」而不是墙钟：iOS 26/27 MediaRecorder 中途静默
      // 停止时墙钟 34s、样本 17s，写墙钟会得到「发送时 34s、收到 17s」的假时长。
      // 样本极短（<墙钟 15%，如只有几帧的测试夹具）视为样本不可信，回退墙钟。
      var mediaMs = 0;
      Object.keys(tracks).forEach(function (id) {
        var t = tracks[id];
        if (!(t.timescale > 0)) return;
        var ticks = t.sttsTicks > (fragmentTicks[id] || BIG_ZERO) ? t.sttsTicks : (fragmentTicks[id] || BIG_ZERO);
        if (ticks > 0) mediaMs = Math.max(mediaMs, Number(ticks) / t.timescale * 1000);
      });
      info.mediaDurationMs = Math.round(mediaMs);
      info.mismatch = mediaMs > 0 && wallMs > 0 && Math.abs(wallMs - mediaMs) / wallMs > 0.1;
      // 九测：真机「录 9.5s、成片 19s」——媒体样本被 iOS timeslice 写膨胀到墙钟的
      // ~2 倍。旧逻辑 mediaMs 永远优先，把错误时长当"样本事实"写进头。
      // 判据：样本比墙钟长 50% 以上且墙钟可信（>1s）→ 视为样本 delta 膨胀，
      // 按墙钟写头并显式标记 sampleInflated；样本短于墙钟仍是 iOS 截断、按样本。
      var sampleInflated = mediaMs > 0 && wallMs > 1000 && mediaMs > wallMs * 1.5;
      info.sampleInflated = sampleInflated;
      var targetMs = mediaMs > 0 && (!wallMs || mediaMs >= wallMs * 0.15)
        ? (sampleInflated ? wallMs : mediaMs)
        : wallMs;
      info.source = (mediaMs > 0 && targetMs === mediaMs) ? 'samples' : 'wallclock';
      info.durationMs = Math.round(targetMs);

      headerDesc.forEach(function (h) {
        var ts2 = h.kind === 'track' ? h.ts : movieTs;
        var ticks2 = Math.max(0, Math.round(targetMs / 1000 * ts2));
        patches.push({ off: h.off, bytes: h.bytes, val: toBig(ticks2), label: h.label + ticks2 });
      });

      if (!patches.length) {
        info.error = 'no_time_field';
        return { buffer: buffer, info: info };
      }
      patches.forEach(function (pt) {
        if (pt.bytes === 8) writeBig(dv, pt.off, 8, pt.val);
        else dv.setUint32(pt.off, Math.min(0xFFFFFFFF, Number(pt.val)), false);
        if (info.boxes.length < 60) info.boxes.push(pt.label);
      });
      info.applied = true;
      info.movieTimescale = movieTs;
    } catch (e) {
      info.error = String((e && e.message) || e);
    }
    return { buffer: buffer, info: info };
  }

  // r143 十二测：把 iOS MediaRecorder 产出的 fMP4（moof+mdat 交错）扁平化为
  // 普通 MP4（单一 moov 样本表 + 单一 mdat）。根因：iOS 相册/AVPlayer 对 fMP4
  // 有时长双计 bug——容器头 8.38s + 分片累计 8.38s 被相加显示成 ~17s。普通 MP4
  // 只有 stts/stsz/stco 样本表，无 moof，任何播放器都按单一时长读，根治双计。
  var FLAT_CONTAINERS = {
    moov:1, trak:1, mdia:1, minf:1, stbl:1, edts:1, mvex:1,
    moof:1, traf:1, dinf:1, udta:1
  };
  function flatParseBoxes(dv, start, end) {
    var list = [], p = start;
    while (p + 8 <= end) {
      var sz = dv.getUint32(p, false);
      var type = String.fromCharCode(dv.getUint8(p + 4), dv.getUint8(p + 5),
        dv.getUint8(p + 6), dv.getUint8(p + 7));
      var hdr = 8;
      if (sz === 1) { if (p + 16 > end) break; sz = Number(readBig(dv, p + 8, 8)); hdr = 16; }
      else if (sz === 0) sz = end - p;
      if (sz < hdr || p + sz > end) break;
      list.push({ type: type, start: p, payload: p + hdr, end: p + sz, size: sz });
      p += sz;
    }
    return list;
  }
  function flatWalk(dv, bx, depth) {
    depth = depth || 0;
    var out = [];
    if (depth > 10) return out;
    var kids = flatParseBoxes(dv, bx.payload, bx.end);
    for (var i = 0; i < kids.length; i++) {
      out.push(kids[i]);
      if (FLAT_CONTAINERS[kids[i].type]) out = out.concat(flatWalk(dv, kids[i], depth + 1));
    }
    return out;
  }
  function flatBox(type, payloads) {
    var size = 8, i, j;
    for (i = 0; i < payloads.length; i++) size += payloads[i].length;
    var b = new Uint8Array(size);
    var bd = new DataView(b.buffer);
    bd.setUint32(0, size, false);
    for (i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
    var off = 8;
    for (i = 0; i < payloads.length; i++) {
      for (j = 0; j < payloads[i].length; j++) b[off + j] = payloads[i][j];
      off += payloads[i].length;
    }
    return b;
  }
  function flatU32(v) {
    var b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, false); return b;
  }
  function flatFull(type, version, flags, payloads) {
    var h = new Uint8Array(4);
    h[0] = version; h[1] = (flags >>> 16) & 255; h[2] = (flags >>> 8) & 255; h[3] = flags & 255;
    return flatBox(type, [h].concat(payloads));
  }
  function flattenFmp4(src) {
    var info = { applied: false, error: null, tracks: 0, samples: 0, srcBytes: src ? src.byteLength : 0, outBytes: 0 };
    if (!src || typeof ArrayBuffer !== 'undefined' && !(src instanceof ArrayBuffer)) {
      info.error = 'bad_input'; return { buffer: src, info: info };
    }
    try {
      var dv = new DataView(src);
      var top = flatParseBoxes(dv, 0, src.byteLength);
      var ftypBox = null, moovBox = null;
      for (var t = 0; t < top.length; t++) {
        if (top[t].type === 'ftyp' && !ftypBox) ftypBox = top[t];
        if (top[t].type === 'moov' && !moovBox) moovBox = top[t];
      }
      if (!ftypBox || !moovBox) { info.error = 'no_ftyp_moov'; return { buffer: src, info: info }; }
      var hasMoof = false;
      for (var m = 0; m < top.length; m++) if (top[m].type === 'moof') { hasMoof = true; break; }
      if (!hasMoof) { info.error = 'not_fragmented'; return { buffer: src, info: info }; }

      var moovKids = flatWalk(dv, moovBox);
      var mvhd = null, traks = [], trex = {};
      for (var k = 0; k < moovKids.length; k++) {
        var kb = moovKids[k];
        if (kb.type === 'mvhd' && !mvhd) mvhd = kb;
        else if (kb.type === 'trak') traks.push(kb);
        else if (kb.type === 'trex') {
          var tid = dv.getUint32(kb.payload + 4, false);
          trex[tid] = { dur: dv.getUint32(kb.payload + 12, false), size: dv.getUint32(kb.payload + 16, false), flags: dv.getUint32(kb.payload + 20, false) };
        }
      }
      if (!mvhd || !traks.length) { info.error = 'no_mvhd_trak'; return { buffer: src, info: info }; }

      var tracks = {};
      for (var a = 0; a < traks.length; a++) {
        var kids = flatWalk(dv, traks[a]);
        var el = {};
        for (var q = 0; q < kids.length; q++) el[kids[q].type] = kids[q];
        if (!el.tkhd || !el.mdhd || !el.hdlr || !el.stsd || !el.dinf) continue;
        var vt = dv.getUint8(el.tkhd.payload);
        var id = dv.getUint32(el.tkhd.payload + (vt === 1 ? 20 : 12), false);
        var mdv = dv.getUint8(el.mdhd.payload);
        var ts = mdv === 1 ? Number(readBig(dv, el.mdhd.payload + 20, 8)) : dv.getUint32(el.mdhd.payload + 12, false);
        function sliceBox(bx) { return new Uint8Array(src, bx.start, bx.size); }
        tracks[id] = {
          id: id, ts: ts, samples: [],
          tkhd: sliceBox(el.tkhd), mdhd: sliceBox(el.mdhd), hdlr: sliceBox(el.hdlr),
          stsd: sliceBox(el.stsd), dinf: sliceBox(el.dinf),
          mediaHdr: el.vmhd ? sliceBox(el.vmhd) : (el.smhd ? sliceBox(el.smhd) : new Uint8Array(0))
        };
      }

      var moofs = [];
      for (var z = 0; z < top.length; z++) if (top[z].type === 'moof') moofs.push(top[z]);
      for (var f = 0; f < moofs.length; f++) {
        var moof = moofs[f];
        var trafs = [];
        var moofKids = flatParseBoxes(dv, moof.payload, moof.end);
        for (var tk = 0; tk < moofKids.length; tk++) if (moofKids[tk].type === 'traf') trafs.push(moofKids[tk]);
        for (var r = 0; r < trafs.length; r++) {
          var tkKids = flatParseBoxes(dv, trafs[r].payload, trafs[r].end);
          var tfhd = null, truns = [];
          for (var tn = 0; tn < tkKids.length; tn++) {
            if (tkKids[tn].type === 'tfhd' && !tfhd) tfhd = tkKids[tn];
            else if (tkKids[tn].type === 'trun') truns.push(tkKids[tn]);
          }
          if (!tfhd) continue;
          var fl = dv.getUint32(tfhd.payload, false) & 0xffffff;
          var tid2 = dv.getUint32(tfhd.payload + 4, false);
          var q2 = tfhd.payload + 8, baseOff = null, defDur = null, defSize = null, defFlags = null;
          if (fl & 0x1) { baseOff = Number(readBig(dv, q2, 8)); q2 += 8; }
          if (fl & 0x2) q2 += 4;
          if (fl & 0x8) { defDur = dv.getUint32(q2, false); q2 += 4; }
          if (fl & 0x10) { defSize = dv.getUint32(q2, false); q2 += 4; }
          if (fl & 0x20) { defFlags = dv.getUint32(q2, false); q2 += 4; }
          var dd = trex[tid2] || {};
          var base = baseOff !== null ? baseOff : moof.start;
          var dDur = defDur !== null ? defDur : (dd.dur || 1);
          var dSize = defSize !== null ? defSize : (dd.size || 0);
          var dFlags = defFlags !== null ? defFlags : (dd.flags || 0);
          var tr = tracks[tid2];
          if (!tr) continue;
          for (var u = 0; u < truns.length; u++) {
            var fl2 = dv.getUint32(truns[u].payload, false) & 0xffffff;
            var cnt = dv.getUint32(truns[u].payload + 4, false);
            var rr = truns[u].payload + 8, dataOff = 0, firstFlags = null;
            if (fl2 & 0x1) { dataOff = dv.getInt32(rr, false); rr += 4; }
            if (fl2 & 0x4) { firstFlags = dv.getUint32(rr, false); rr += 4; }
            var hasDur = !!(fl2 & 0x100), hasSize = !!(fl2 & 0x200),
              hasFlags = !!(fl2 & 0x400), hasCto = !!(fl2 & 0x800);
            var absOff = base + dataOff;
            for (var s = 0; s < cnt; s++) {
              var dur = hasDur ? dv.getUint32(rr, false) : dDur; if (hasDur) rr += 4;
              var size = hasSize ? dv.getUint32(rr, false) : dSize; if (hasSize) rr += 4;
              var flags = hasFlags ? dv.getUint32(rr, false) : (s === 0 && firstFlags !== null ? firstFlags : dFlags); if (hasFlags) rr += 4;
              if (hasCto) rr += 4;
              if (size > 0 && absOff >= 0 && absOff + size <= src.byteLength) {
                tr.samples.push({ offset: absOff, size: size, dur: dur, flags: flags });
              }
              absOff += size;
            }
          }
        }
      }

      var active = [], tidx;
      for (tidx in tracks) if (tracks[tidx].samples.length) active.push(tracks[tidx]);
      if (!active.length) { info.error = 'no_samples'; return { buffer: src, info: info }; }

      var mvhdNew = new Uint8Array(src, mvhd.start, mvhd.size);
      function buildMoov(offsetMap) {
        var newTraks = [];
        for (var ai = 0; ai < active.length; ai++) {
          var tr2 = active[ai], samples = tr2.samples;
          var sttsEntries = [];
          for (var si = 0; si < samples.length; si++) {
            var last = sttsEntries[sttsEntries.length - 1];
            if (last && last.dur === samples[si].dur) last.count++;
            else sttsEntries.push({ count: 1, dur: samples[si].dur });
          }
          var sttsPayload = [flatU32(sttsEntries.length)];
          for (var ei = 0; ei < sttsEntries.length; ei++) {
            sttsPayload.push(flatU32(sttsEntries[ei].count), flatU32(sttsEntries[ei].dur));
          }
          var stts = flatFull('stts', 0, 0, sttsPayload);
          var sync = [];
          for (var yi = 0; yi < samples.length; yi++) {
            if (!(samples[yi].flags & 0x10000)) sync.push(yi + 1);
          }
          var stblParts = [tr2.stsd, stts];
          if (sync.length && sync.length < samples.length) {
            var stssPayload = [flatU32(sync.length)];
            for (var gi = 0; gi < sync.length; gi++) stssPayload.push(flatU32(sync[gi]));
            stblParts.push(flatFull('stss', 0, 0, stssPayload));
          }
          stblParts.push(flatFull('stsc', 0, 0, [flatU32(1), flatU32(1), flatU32(1), flatU32(1)]));
          var stszPayload = [flatU32(0), flatU32(samples.length)];
          for (var zi = 0; zi < samples.length; zi++) stszPayload.push(flatU32(samples[zi].size));
          stblParts.push(flatFull('stsz', 0, 0, stszPayload));
          // 第一遍 buildMoov({}) 只量长度：stco 必须写入等长占位，
          // 否则 moov0 偏短、mdatDataStart 算错，所有样本偏移整体错位。
          var offs = offsetMap[tr2.id];
          if (!offs) { offs = []; for (var oi0 = 0; oi0 < samples.length; oi0++) offs.push(0); }
          var stcoPayload = [flatU32(samples.length)];
          for (var oi = 0; oi < offs.length; oi++) stcoPayload.push(flatU32(offs[oi]));
          stblParts.push(flatFull('stco', 0, 0, stcoPayload));
          var stbl = flatBox('stbl', stblParts);
          var minf = flatBox('minf', [tr2.mediaHdr, tr2.dinf, stbl]);
          var mdia = flatBox('mdia', [tr2.mdhd, tr2.hdlr, minf]);
          newTraks.push(flatBox('trak', [tr2.tkhd, mdia]));
        }
        return flatBox('moov', [mvhdNew].concat(newTraks));
      }

      var ftyp = new Uint8Array(src, ftypBox.start, ftypBox.size);
      var moov0 = buildMoov({});
      var mdatDataStart = ftyp.length + moov0.length + 8;
      var offsetMap = {}, sampleCount = 0, allLen = 0;
      // ★ stco 是相对整个 mdat 的绝对偏移：必须跨轨累加。
      // 之前每条轨都从 dataPos=0 起算，第二条轨(视频)的偏移落回音频数据上，
      // H.264 解码失败 → 成片全黑只有声音，玩家也只能算出 0:02。
      var runningOff = mdatDataStart;
      for (var oi2 = 0; oi2 < active.length; oi2++) {
        var tr3 = active[oi2], dataPos = 0, offArr = [];
        for (var sj = 0; sj < tr3.samples.length; sj++) {
          offArr.push(runningOff + dataPos);
          dataPos += tr3.samples[sj].size;
        }
        offsetMap[tr3.id] = offArr;
        allLen += dataPos;
        runningOff += dataPos;
        sampleCount += tr3.samples.length;
      }
      var moov = buildMoov(offsetMap);
      var allData = new Uint8Array(allLen);
      var dp = 0;
      for (var ad = 0; ad < active.length; ad++) {
        var smp = active[ad].samples;
        for (var sd = 0; sd < smp.length; sd++) {
          allData.set(new Uint8Array(src, smp[sd].offset, smp[sd].size), dp);
          dp += smp[sd].size;
        }
      }
      var mdat = flatBox('mdat', [allData]);
      var out = new Uint8Array(ftyp.length + moov.length + mdat.length);
      out.set(ftyp, 0);
      out.set(moov, ftyp.length);
      out.set(mdat, ftyp.length + moov.length);
      info.applied = true;
      info.tracks = active.length;
      info.samples = sampleCount;
      info.outBytes = out.length;
      return { buffer: out.buffer, info: info };
    } catch (e) {
      info.error = String((e && e.message) || e);
      return { buffer: src, info: info };
    }
  }

  function wrapLines(text, maxWidth) {
    var out = [];
    String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (para) {
      if (!para) { out.push(''); return; }
      var line = '';
      for (var i = 0; i < para.length; i++) {
        var next = line + para[i];
        var w = 0;
        try { w = ctx.measureText(next).width; } catch (e) { w = next.length * 12; }
        if (w > maxWidth && line) { out.push(line); line = para[i]; }
        else line = next;
      }
      out.push(line);
    });
    while (out.length && !out[out.length - 1]) out.pop();
    return out;
  }

  /**
   * 六测核心：iOS 前置摄像头给的是横屏源（videoWidth>videoHeight），
   * 旧版 contain 把横屏源缩成「中间一条横带 + 上下纯黑」，脸只剩上半截。
   * 现在默认 cover：等比裁切成 9:16 竖屏充满画布，无黑边、脸完整。
   * 横屏源裁切时取「中间偏上」区域，避免把额头/头顶切掉（自拍人脸在上半部）。
   * contain 保留为「完整人像（可能黑边）」，供用户切换。
   */
  /** 纯几何：给定源/画布尺寸与模式，返回目标绘制矩形，供 E2E 验证横屏源裁切铺满。 */
  function sampleFitRect(vw, vh, w, h, fit) {
    if (!(vw > 0) || !(vh > 0)) return null;
    var dstAspect = w / h;
    if (fit !== 'cover') {
      var scale = Math.min(w / vw, h / vh);
      var dw = vw * scale;
      var dh = vh * scale;
      return { mode: 'contain', dx: (w - dw) / 2, dy: (h - dh) / 2, dw: dw, dh: dh,
        fills: Math.abs(dw - w) < 1 && Math.abs(dh - h) < 1 };
    }
    return { mode: 'cover', dx: 0, dy: 0, dw: w, dh: h, fills: true,
      srcAspect: vw / vh, dstAspect: dstAspect };
  }

  function drawCover(video, w, h, fit) {
    var vw = video.videoWidth || 0;
    var vh = video.videoHeight || 0;
    D.inputVideoSize = vw + 'x' + vh;
    if (!vw || !vh) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      return;
    }
    var srcAspect = vw / vh;
    var dstAspect = w / h;
    if (fit !== 'cover') {
      var scale = Math.min(w / vw, h / vh);
      var dw = Math.round(vw * scale);
      var dh = Math.round(vh * scale);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      try {
        ctx.drawImage(video, 0, 0, vw, vh,
          Math.round((w - dw) / 2), Math.round((h - dh) / 2), dw, dh);
      } catch (e) {}
      return;
    }
    var sw, sh, sx, sy;
    if (srcAspect > dstAspect) {
      // 横屏源（iOS 前置常见）：裁成竖屏 9:16。水平居中，垂直从偏上取，
      // 让人脸（通常在上半部）完整落在画面内，而不是被中心裁掉额头。
      sh = vh; sw = vh * dstAspect; sx = (vw - sw) / 2; sy = 0;
    } else {
      sw = vw; sh = vw / dstAspect; sx = 0; sy = (vh - sh) * 0.25;
    }
    try { ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h); }
    catch (e) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); }
  }

  function startRecording(q) {
    currentQuality = q;
    // 这是「采集 canvas」：captureStream 只从这里取画面。
    // 提词文字绝不画到它上面，否则就变成把字幕烧进成片，违背提词器语义。
    canvas = document.createElement('canvas');
    canvas.id = 'sd-video-export-capture';
    canvas.width = q.width;
    canvas.height = q.height;
    // 九测：回退八测的 max-height 限高（它让画布只有约 233px 宽、容器仍是 420px
    // 满宽，右半变成纯黑底）。恢复满宽 + height:auto，canvas 固有 720x1280 自然是
    // 9:16、不拉伸不留边；高度溢出由面板 overflow-y:auto 消化，控制区 sticky 常驻。
    canvas.style.cssText = 'display:block;width:100%;height:auto;max-height:none';
    ctx = canvas.getContext('2d');
    D.quality = q;
    if (liveWrap) {
      try {
        Array.prototype.slice.call(liveWrap.children).forEach(function (c) {
          if (c !== overlayEl && c.parentNode === liveWrap) liveWrap.removeChild(c);
        });
        liveWrap.appendChild(canvas);
        if (overlayEl && overlayEl.parentNode !== liveWrap) liveWrap.appendChild(overlayEl);
        liveWrap.style.display = 'block';
      } catch (e) {}
    }

    var fontSize = Math.max(28, Math.round(q.width * 0.042));
    lineHeight = Math.round(fontSize * 1.35);
    ctx.font = '600 ' + fontSize + 'px system-ui, sans-serif';
    lines = wrapLines(gate.content(), q.width - fontSize * 2);
    // ★ §8.114：完成判据与阅读头同源 = 最后一行抵达阅读头。
    // 禁止 contentH - bandH*0.7；end<=0 时不允许 clamp。
    var end = lines.length > 1 ? (lines.length - 1) * lineHeight : 0;
    D.scrollEndPx = end;
    D.lines = lines.length;
    D.lineHeightPx = lineHeight;
    offset = 0;
    D.offsetPx = 0;
    previewOffset = 0;
    previewLoops = 0;
    D.previewOffsetPx = 0;
    D.previewLoops = 0;
    D.finished = false;
    D.promptTextDrawn = false;
    D.overlayTextRendered = false;
    D.overlayRect = null;
    D.captureTextDrawn = false;
    D.watermarkDrawn = false;

    var readHeadY = Math.round(q.height * 0.62);
    var pad = Math.round(q.width * 0.05);

    // 假悬浮预览：坐标必须来自 canvas 实际渲染矩形，不能拿 1920 原始高
    // 乘猜测比例；否则 top 会落到被裁掉的容器外，用户「看不到提词」。
    var cvRect = canvas.getBoundingClientRect();
    var wrapRect = liveWrap ? liveWrap.getBoundingClientRect() : { top: 0, left: 0 };
    // 九测：canvas 恢复满宽 + height:auto，cvRect 就是真实画面矩形（占满容器）。
    // overlay 坐标继续从实测矩形反推，不拿原始像素高乘猜测比例。
    var dispW = cvRect.width || (liveWrap && liveWrap.clientWidth) || q.width;
    var dispH = cvRect.height || dispW * q.height / q.width;
    overlayScale = dispW / q.width;
    var canvasTop = Math.max(0, (cvRect.top || 0) - (wrapRect.top || 0));
    var overlayTop = canvasTop + readHeadY * overlayScale;
    D.overlayRect = {
      scale: overlayScale, canvasTop: canvasTop,
      canvasHeight: dispH, textTop: overlayTop
    };
    if (overlayEl) {
      try {
        overlayEl.textContent = lines.join('\n');
        overlayEl.style.display = 'block';
        overlayEl.style.left = (pad * overlayScale) + 'px';
        overlayEl.style.top = overlayTop + 'px';
        overlayEl.style.width = ((q.width - pad * 2) * overlayScale) + 'px';
        overlayEl.style.fontSize = Math.max(11, fontSize * overlayScale) + 'px';
        overlayEl.style.lineHeight = Math.max(14, lineHeight * overlayScale) + 'px';
        overlayEl.style.transform = 'translateY(0px)';
        D.overlayTextRendered = true;
        D.promptTextDrawn = true;
      } catch (e) {}
    }

    videoEl = document.createElement('video');
    videoEl.muted = true;
    videoEl.setAttribute('playsinline', '');
    videoEl.srcObject = stream;
    try { videoEl.play(); } catch (e) {}

    function drawFrame(ts) {
      try {
        var now = Number(ts) || performance.now();
        var dt = lastFrameMs ? Math.min(0.5, Math.max(0, (now - lastFrameMs) / 1000)) : 0;
        lastFrameMs = now;
        // 速度来自生产同源函数，不另起时间轴。成片判据(offset/finished)与
        // 预览滚动(previewOffset)共用同一个 speed，只有「是否 clamp」不同。
        var speed = 0;
        try { speed = Math.max(0, Number(gate.speedPxPerSec()) || 0); } catch (e) { speed = 0; }
        if (!D.finished) {
          offset += speed * dt;
          if (D.scrollEndPx > 0 && offset >= D.scrollEndPx) {
            offset = D.scrollEndPx;
            D.finished = true;
          }
        }
        D.offsetPx = Math.round(offset * 100) / 100;

        // 七测：预览层跑马灯。短稿终点只有几十 px（(lines-1)*lineH），原实现
        // 到点即钉死，录制后半段台词完全静止=用户说的「未见台词滚动」。
        // 预览相位不 clamp：累加到「终点 + 一屏缓冲」后回 0 循环，录制全程
        // 台词持续可见地滚动；成片不带文字，故不影响交付物，只改用户所见的预览。
        if (speed > 0 && D.overlayTextRendered) {
          var loopSpan = D.scrollEndPx + (D.lineHeightPx || lineHeight) * 3;
          if (loopSpan <= 0) loopSpan = Math.max(1, lineHeight || 41) * 3;
          previewOffset += speed * dt;
          if (previewOffset >= loopSpan) {
            // 可能一帧跨多个周期（大 dt），用取模保持稳定。
            previewLoops += Math.floor(previewOffset / loopSpan);
            previewOffset = previewOffset % loopSpan;
          }
        }
        D.previewOffsetPx = Math.round(previewOffset * 100) / 100;
        D.previewLoops = previewLoops;

        // 采集 canvas 只画影像；免费档水印属于交付物，仍烧进成片。
        drawCover(videoEl, q.width, q.height, D.fitMode);
        if (q.watermark) {
          // 九测：旧水印 26px / .78 白，经微信/Telegram 重编码压到 544 宽后
          // 约 20px、浅色画面上几乎看不见，被误判成「成片没有水印」。
          // 放大字号 + 黑色描边 + 深色底条，压缩后仍清晰可辨。
          var wmSize = Math.max(30, Math.round(q.width / 20));
          var wmText = 'ScriptDeck · SD';
          var wmY = q.height - Math.round(q.height * 0.05);
          ctx.font = 'bold ' + wmSize + 'px system-ui, sans-serif';
          ctx.textBaseline = 'alphabetic';
          var wmW = 0;
          try { wmW = ctx.measureText(wmText).width; } catch (e) { wmW = wmText.length * wmSize * 0.55; }
          ctx.fillStyle = 'rgba(0,0,0,.42)';
          ctx.fillRect(Math.max(0, pad - 8), wmY - wmSize, wmW + 16, wmSize + 14);
          ctx.lineWidth = Math.max(2, Math.round(wmSize / 9));
          ctx.strokeStyle = 'rgba(0,0,0,.9)';
          ctx.strokeText(wmText, pad, wmY);
          ctx.fillStyle = '#fff';
          ctx.fillText(wmText, pad, wmY);
          D.watermarkDrawn = true;
        }

        // 提词只在预览层滚动；成片里没有文字（这就是"假悬浮"）。
        // 用 previewOffset（跑马灯相位）而非 offset（成片判据），短稿也能全程滚动。
        if (overlayEl && D.overlayTextRendered) {
          overlayEl.style.transform = 'translateY(-' + (previewOffset * overlayScale).toFixed(2) + 'px)';
        }
        if (now - lastStatusMs >= 1000) { lastStatusMs = now; renderStatus(); }
      } catch (e) {
        setError('drawFrame', e);
        return;
      }
      raf = requestAnimationFrame(drawFrame);
    }
    lastFrameMs = 0;
    lastStatusMs = 0;
    drawFrame(performance.now());

    var mime = pickMimeType();
    var cs = canvas.captureStream(q.fps || 30);
    compositeStream = cs;
    var audioTracks = stream.getAudioTracks() || [];
    var merged = 0;
    audioTracks.forEach(function (t) {
      try { cs.addTrack(t); merged++; } catch (e) {}
    });
    D.audioTracksMerged = merged;
    D.captureStreamTracks = (cs.getVideoTracks() || []).length + (cs.getAudioTracks() || []).length;

    var options = { videoBitsPerSecond: q.bitrate };
    if (mime.chosen) options.mimeType = mime.chosen;
    recorder = new window.MediaRecorder(cs, options);
    D.recorderMime = mime.chosen || '(browser default)';
    chunks = [];
    recorder.ondataavailable = function (ev) {
      try {
        if (ev && ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
          D.chunkCount++;
          D.recordedBytes = (D.recordedBytes || 0) + ev.data.size;
          lastChunkAt = Date.now();
          D.recorderSilentMs = 0;
          warnedSilent = false;
        }
      } catch (e) {}
    };
    recorder.onerror = function (ev) { setError('recorder', ev && ev.error); };
    recorder.onstop = finalize;
    // 九测：墙钟起点必须在 recorder.start() 之前。iOS WKWebView 上 start() 可能
    // 阻塞若干秒等首帧/编码器就绪，媒体样本可能已从首帧计时；旧代码在 start()
    // 之后才记起点，墙钟被系统性截短（真机显示 9.5s、成片 19s 的同源症状）。
    // 起点提前后墙钟只会 ≥ 媒体时长，fixMp4Duration 按样本为准的语义不变。
    recordStartedAt = Date.now();
    recorder.start(TIMESLICE_MS);
    recordStoppedAt = 0;
    try {
      D.wallClock = { startedAt: recordStartedAt, startElapsedMs: Date.now() - recordStartedAt };
    } catch (e) {}
    lastChunkAt = Date.now();
    warnedSilent = false;
    D.chunkCount = 0;
    D.recorderSilentMs = 0;
    D.recordedBytes = 0;
    D.sizeWarned = false;
    D.durationFix = null;
    D.state = 'recording';
    if (startBtn) startBtn.disabled = true;
    if (stopBtn) { stopBtn.disabled = false; stopBtn.style.opacity = '1'; }
    if (cancelBtn) cancelBtn.disabled = false;
    renderStatus();
  }

  function startFlow(requestTier) {
    if (D.state === 'recording' || D.state === 'saving') return Promise.resolve();
    clearSession();
    requestedTier = requestTier || 'auto';
    setState('requesting');
    // getUserMedia 必须先于任何 await，iOS WKWebView 才认这是用户手势。
    // 竖屏成片就该用竖屏取景源；drawCover() 再做等比裁切，避免拉伸变形。
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1080 }, height: { ideal: 1920 } },
      audio: true
    }).then(function (s) {
      stream = s;
      var v = stream.getVideoTracks() || [];
      D.inputTracks = { video: v.length, audio: (stream.getAudioTracks() || []).length };
      return fetchEntitlement();
    }).then(function (ent) {
      var q = applyEntitlement(ent, requestTier);
      if (requestedTier === 'hd' && q.tier !== 'hd') {
        showNotice('block', '服务端二次验权拒绝 1080p：已强制降为 720p 标清带水印，讲稿未改动');
        try { if (typeof gate.toast === 'function') gate.toast('服务端未授权高清，已降为标清带水印'); } catch (e) {}
      } else {
        hideNotice();
      }
      startRecording(q);
    }).catch(function (e) { setError('getUserMedia', e); });
  }

  function stopFlow(deliver) {
    if (!recorder || recorder.state === 'inactive') return;
    recordStoppedAt = Date.now();
    try {
      if (D.wallClock) D.wallClock.stoppedAt = recordStoppedAt;
    } catch (e) {}
    pendingDeliver = !!deliver;
    setState('saving');
    try { recorder.stop(); } catch (e) { setError('stopFlow', e); }
  }

  async function finalize() {
    // r142 十一测：捕获会话代号；await fixMp4Duration 期间用户点了放弃，
    // clearSession 会作废代号，恢复执行时必须直接退出，不再生成成片/上传。
    var sess = activeSession;
    if (raf) { try { cancelAnimationFrame(raf); } catch (e) {} raf = 0; }
    stopAllTracks();
    if (!chunks.length) { setError('finalize', 'no chunks'); return; }
    var mime = D.recorderMime && D.recorderMime !== '(browser default)'
      ? String(D.recorderMime).split(';')[0] : 'video/webm';
    var blob = new Blob(chunks, { type: mime });

    // iOS Safari 的 mp4 duration 元数据是绝对时间戳（真机读到 1988h 无法分享），
    // 按真实墙钟录制时长重写 mvhd/tkhd/mdhd；非 mp4 原样保留。
    if (mime.indexOf('mp4') !== -1 && recordStartedAt && recordStoppedAt > recordStartedAt) {
      try {
        var fixed = fixMp4Duration(await blob.arrayBuffer(), recordStoppedAt - recordStartedAt);
        if (sess !== activeSession) return; // 放弃发生在 await 期间：丢弃整个 finalize
        D.durationFix = fixed.info;
        if (fixed.info.applied) blob = new Blob([fixed.buffer], { type: mime });
        // r143 十二测：扁平化 fMP4 -> 普通 MP4，根治 iOS 相册时长双计
        // （8.38s 成片在相册显示 17s = 容器头 + 分片累计被相加）。
        // 扁平化失败时保留修正后的 fMP4，不影响既有交付，只是相册仍可能双计。
        try {
          var flat = flattenFmp4(await blob.arrayBuffer());
          if (sess !== activeSession) return;
          D.durationFix.flat = flat.info;
          if (flat.info.applied) blob = new Blob([flat.buffer], { type: mime });
        } catch (e2) {
          if (sess !== activeSession) return;
          D.durationFix.flat = { applied: false, error: String((e2 && e2.message) || e2) };
        }
      } catch (e) {
        if (sess !== activeSession) return;
        D.durationFix = { applied: false, error: String((e && e.message) || e) };
      }
    }
    if (sess !== activeSession) return; // 非 mp4 路径同样要挡住放弃后的残留 finalize
    D.blob = { type: blob.type, size: blob.size };
    if (liveWrap) {
      try { liveWrap.style.display = 'none'; } catch (e) {}
      try {
        Array.prototype.slice.call(liveWrap.children).forEach(function (c) {
          if (c !== overlayEl && c.parentNode === liveWrap) liveWrap.removeChild(c);
        });
      } catch (e) {}
    }
    if (overlayEl) {
      try { overlayEl.style.display = 'none'; } catch (e) {}
    }
    if (previewEl) {
      try { previewEl.src = URL.createObjectURL(blob); previewEl.style.display = 'block'; } catch (e) {}
    }
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) { stopBtn.disabled = false; stopBtn.style.opacity = '0.55'; }
    if (cancelBtn) cancelBtn.disabled = false;
    if (!pendingDeliver) { setState('ready'); return; }
    deliverVideo(blob);
  }

  function deliverVideo(blob) {
    if (blob.size > MAX_UPLOAD_BYTES) {
      setError('upload', '成片 ' + (blob.size / 1048576).toFixed(1) +
        ' MB 超过 49 MB 发送上限，无法回传；请重录并缩短时长（建议≤15秒）');
      return Promise.resolve();
    }
    var sess = activeSession; // r142：本次上传代号，回调里核对，放弃后不再写状态
    uploadWaitSec = 0;
    if (uploadTimer) clearInterval(uploadTimer);
    uploadTimer = setInterval(function () {
      uploadWaitSec++;
      if (D.state === 'saving') renderStatus();
    }, 1000);
    var ext = blob.type.indexOf('mp4') !== -1 ? 'mp4' : 'webm';
    var fd = new FormData();
    var initData = '';
    try { initData = gate.initData() || ''; } catch (e) {}
    fd.append('initData', initData);
    fd.append('tier', D.tier);
    fd.append('video', blob, 'scriptdeck-' + Date.now() + '.' + ext);
    // r142 十一测：AbortController 让「放弃本次导出」能真正掐断在飞上传，
    // 不再只清 UI 计时器；clearSession() 会调用 uploadAbort.abort()。
    if (typeof AbortController === 'function') {
      uploadAbort = new AbortController();
    } else {
      uploadAbort = null;
    }
    var fetchOpts = { method: 'POST', body: fd };
    if (uploadAbort) fetchOpts.signal = uploadAbort.signal;
    return fetch(gate.apiUrl('/video/send'), fetchOpts).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; });
    }).then(function (out) {
      if (uploadTimer) { clearInterval(uploadTimer); uploadTimer = 0; }
      uploadAbort = null;
      if (sess !== activeSession) return; // 已放弃或已开新会话：丢弃这次上传结果
      if (!out.ok || !out.body || !out.body.ok) {
        throw new Error((out.body && (out.body.error || out.body.description)) || ('http_' + out.status));
      }
      D.delivery = {
        savedToChat: true,
        fileId: out.body.fileId || '',
        downloadUrl: out.body.downloadUrl || '',
        bytes: blob.size,
        tier: D.tier
      };
      setState('saved');
      try { if (typeof gate.toast === 'function') gate.toast('成片已发回聊天，回聊天长按视频可存照片'); } catch (e) {}
    }).catch(function (e) {
      if (uploadTimer) { clearInterval(uploadTimer); uploadTimer = 0; }
      uploadAbort = null;
      var abortName = (e && e.name) || '';
      // 被放弃导致的 abort 错误：吞掉，不弹失败；会话代号不匹配同样丢弃。
      if (sess !== activeSession || abortName === 'AbortError') return;
      setError('upload', e);
    });
  }

  // 服务端权威降级：宿主 applyProDowngrade 立即回调，本模块马上停；轮询作兜底。
  // §8.120：免费 SD 不依赖 Pro，宿主 Pro 变化时不该打断合法标清录制。
  try {
    window[DOWNGRADE_HOOK] = function () {
      if (D.tier === 'hd' && (D.state === 'recording' || D.state === 'saving')) {
        abort('entitlement_downgrade');
      }
    };
  } catch (e) {}

  // iOS MediaRecorder 静默截断看门狗：timeslice 数据 4 秒不再到达就显式告警，
  // 不再让用户录满 34 秒才发现只有 17 秒媒体。
  setInterval(function () {
    if (D.state !== 'recording' || !lastChunkAt) return;
    var silent = Date.now() - lastChunkAt;
    D.recorderSilentMs = silent;
    if (silent > 4000 && !warnedSilent) {
      warnedSilent = true;
      showNotice('block', '录制数据已中断（iOS MediaRecorder 截断）：请点「停止并回传聊天」后重录，单次建议≤15秒');
    }
    // §8.121：体积逼近上限主动告警——别等上传失败才让用户知道发不出去。
    if (!D.sizeWarned && D.recordedBytes >= UPLOAD_WARN_BYTES) {
      D.sizeWarned = true;
      showNotice('block', '视频已超过 40 MB，接近 49 MB 发送上限：请尽快点「停止并回传聊天」，否则可能无法发送');
    }
    var remain = MAX_UPLOAD_BYTES - (D.recordedBytes || 0);
    if (remain <= 0) {
      showNotice('block', '已到 49 MB 发送上限，正在自动停止；请重录并缩短时长（建议≤15秒）');
      try { stopFlow(true); } catch (e) {}
    }
    renderStatus();
  }, 1000);

  /**
   * 轮询只防「真实降级」：当前实际档位是 hd、服务端不再授权 hd 才中止。
   * ★ §8.120：上一版用 ent.tier !== D.tier 判定，白名单用户在服务端仍是 hd、
   * 自己主动选了 SD 时被误判成降级，录制 1~2 秒后画面/提词消失且停止无响应。
   * 授权高于实际档位是合法状态；网络抖动返回 null 也不降级。
   */
  function pollEntitlement() {
    if (D.state !== 'recording') return Promise.resolve(null);
    return fetchEntitlement().then(function (ent) {
      if (ent && D.tier === 'hd' && ent.tier !== 'hd') abort('entitlement_downgrade');
      return ent;
    });
  }

  setInterval(function () { pollEntitlement(); }, 5000);

  var api = {
    diag: function () { return D; },
    start: function (tier) { return startFlow(tier || 'auto'); },
    stop: function () { stopFlow(true); },
    cancel: function () { abort('user_cancelled'); },
    requestTier: function (tier) { requestedTier = tier === 'hd' ? 'hd' : 'sd'; return requestedTier; },
    setFitMode: function (m) {
      D.fitMode = m === 'cover' ? 'cover' : 'contain';
      renderFitChoice(); renderStatus();
      return D.fitMode;
    },
    entitlement: function () { return fetchEntitlement(); },
    pollEntitlement: function () { return pollEntitlement(); },
    sampleFit: function (vw, vh, w, h, fit) { return sampleFitRect(vw, vh, w, h, fit); },
    fixDuration: function (buffer, ms) { return fixMp4Duration(buffer, ms); },
    flatten: function (buffer) { return flattenFmp4(buffer); }
  };
  try { window[API_KEY] = api; } catch (e) {}

  try { buildUI(); } catch (e) { setError('buildUI', e); }
})();
