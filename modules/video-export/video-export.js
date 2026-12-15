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
   ============================================================ */
(function () {
  'use strict';

  var STATE_KEY = '__SD_VIDEO_EXPORT__';
  var API_KEY = '__SD_VIDEO_EXPORT_API__';
  var DOWNGRADE_HOOK = '__SD_VIDEO_EXPORT_ON_DOWNGRADE__';
  var MAX_UPLOAD_BYTES = 49 * 1024 * 1024; // Telegram multipart 50MB 上限，留 1MB 余量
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
      lines: 0,
      lineHeightPx: 0,
      promptTextDrawn: false,
      watermarkDrawn: false,
      timesliceMs: TIMESLICE_MS,
      audioTracksMerged: 0,
      captureStreamTracks: 0,
      recorderMime: '',
      blob: { type: '', size: 0 },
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
  var uploadTimer = 0;
  var uploadWaitSec = 0;
  var statusEl = null;
  var tierRow = null;
  var tierSdBtn = null;
  var tierHdBtn = null;
  var noticeEl = null;
  var root = null;
  var startBtn = null;
  var stopBtn = null;
  var cancelBtn = null;
  var lastFrameMs = 0;
  var lastStatusMs = 0;
  var offset = 0;
  var lines = [];
  var lineHeight = 0;
  var requestedTier = 'auto';
  var pendingDeliver = false;
  var currentQuality = null;
  var recordStartedAt = 0;
  var recordStoppedAt = 0;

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

  // 状态行必须把「正在做什么 / 失败原因 / 成功后去哪找」写成一句人话，
  // 不能只给一个 saving 英文词让用户干等猜（§8.114 诊断要实时可见）。
  function stateText() {
    if (D.state === 'saving') {
      return '上传中 ' + uploadWaitSec + 's（大文件约需 40-90 秒，请勿关闭）';
    }
    if (D.state === 'saved') {
      return '已发回聊天 → 回聊天长按视频存照片（不自动进相册）';
    }
    if (D.state === 'error') {
      var le = D.lastError || {};
      return '失败 @ ' + (le.stage || '?') + '：' + (le.message || 'unknown');
    }
    if (D.state === 'checking') return '校验档位权限…';
    if (D.state === 'recording') return '录制中';
    if (D.state === 'ready') return '成片已生成（未回传）';
    return D.state;
  }

  function renderStatus() {
    if (!statusEl) return;
    var tierText = D.tier === 'hd' ? 'HD 1080x1920' : 'SD 720x1280';
    var moving = D.finished ? '已读完' : '滚动中';
    statusEl.textContent = tierText +
      ' · 位移 ' + Number(D.offsetPx || 0).toFixed(2) + 'px' +
      ' / 终点 ' + Number(D.scrollEndPx || 0).toFixed(2) + 'px' +
      ' · ' + moving +
      ' · timeslice=' + D.timesliceMs + 'ms' +
      ' · 音轨=' + D.audioTracksMerged +
      ' · 合成轨=' + D.captureStreamTracks +
      (D.durationFix ? ' · 时长=' + (D.durationFix.durationMs / 1000).toFixed(1) + 's' +
        (D.durationFix.applied ? '(已校正)' : '(原始)') : '') +
      ' · ' + stateText();
  }

  function buildUI() {
    if (document.getElementById('sd-video-export-root')) return;
    root = document.createElement('div');
    root.id = 'sd-video-export-root';
    root.setAttribute('data-sd-video-export', '1');
    root.style.cssText = 'position:fixed;left:10px;bottom:76px;z-index:2147483200;' +
      'max-width:min(360px,94vw);padding:8px 10px;border-radius:10px;' +
      'background:rgba(16,18,24,.94);color:#fff;font:12px/1.5 system-ui,sans-serif;' +
      'box-shadow:0 4px 18px rgba(0,0,0,.4)';

    var title = document.createElement('div');
    title.textContent = '高清视频导出（内部测试轨道）';
    title.style.cssText = 'font-weight:600;margin-bottom:6px';

    statusEl = document.createElement('div');
    statusEl.id = 'sd-video-export-status';
    statusEl.style.cssText = 'font-variant-numeric:tabular-nums;opacity:.92;white-space:pre-wrap';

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
    stopBtn.disabled = true;
    cancelBtn.disabled = true;

    // 录制中实时取景：合成 canvas 直接显示（captureStream 与是否在 DOM 无关）。
    // 不显示时用户以为「没在录」，spike 与本次真机都踩过这个坑。
    liveWrap = document.createElement('div');
    liveWrap.id = 'sd-video-export-live';
    liveWrap.style.cssText = 'display:none;margin-top:8px;border-radius:6px;overflow:hidden;background:#000';

    previewEl = document.createElement('video');
    previewEl.id = 'sd-video-export-preview';
    previewEl.setAttribute('playsinline', '');
    previewEl.controls = true;
    previewEl.style.cssText = 'display:none;width:100%;max-height:32vh;margin-top:8px;border-radius:6px;background:#000';

    root.appendChild(title);
    root.appendChild(statusEl);
    root.appendChild(tierRow);
    root.appendChild(noticeEl);
    root.appendChild(startBtn);
    root.appendChild(stopBtn);
    root.appendChild(cancelBtn);
    root.appendChild(liveWrap);
    root.appendChild(previewEl);
    (document.body || document.documentElement).appendChild(root);

    startBtn.addEventListener('click', function () { startFlow(requestedTier); });
    stopBtn.addEventListener('click', function () { stopFlow(true); });
    cancelBtn.addEventListener('click', function () { abort('user_cancelled'); });
    renderStatus();
    renderTierChoice();
    initTierChoice();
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

  /** 服务端权威档位：ent 说 hd 才 hd，本地 gate 只作展示参考，绝不参与升档。 */
  function applyEntitlement(ent) {
    var q;
    // 服务端明确授权 hd → 用高清；其余（无凭据 / 拒绝 / 本地缓存过期）一律标清。
    if (ent && ent.tier === 'hd') {
      q = {
        tier: 'hd', width: 1080, height: 1920, bitrate: 4000000, fps: 30,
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
    lines = [];
    lineHeight = 0;
    pendingDeliver = false;
    D.offsetPx = 0;
    D.scrollEndPx = 0;
    D.finished = false;
    D.lines = 0;
    D.lineHeightPx = 0;
    D.promptTextDrawn = false;
    D.watermarkDrawn = false;
    D.audioTracksMerged = 0;
    D.captureStreamTracks = 0;
    D.blob = { type: '', size: 0 };
    D.delivery = null;
    if (previewEl) {
      try { previewEl.pause(); previewEl.removeAttribute('src'); previewEl.style.display = 'none'; previewEl.load(); } catch (e) {}
    }
    if (liveWrap) {
      try { liveWrap.style.display = 'none'; liveWrap.innerHTML = ''; } catch (e) {}
    }
    if (uploadTimer) { clearInterval(uploadTimer); uploadTimer = 0; }
    uploadWaitSec = 0;
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
  }

  /** 降级/取消：立即停掉正在跑的导出，绝不写 state/openTabs/讲稿库。 */
  function abort(reason) {
    clearSession();
    D.state = 'idle';
    D.lastError = { stage: 'abort', message: String(reason || 'aborted') };
    renderStatus();
    if (statusEl) statusEl.textContent += ' · 讲稿未改动';
  }

  // ---- MP4 时长元数据修复（iOS Safari 真机专属坑）----
  // Safari 的 MediaRecorder 边录边写 mp4，moov 里的 duration 被写成不可靠的
  // 绝对时间戳；微信/图库/Telegram 读到 1988:xx:xx 直接拒绝分享。
  // 这里按真实墙钟录制时长重写 mvhd/tkhd/mdhd 的 duration 字段。
  // 纯 DataView 实现，不引外部依赖；解析失败原样返回，绝不破坏成片。
  var MP4_CONTAINERS = {
    moov: 1, trak: 1, mdia: 1, edts: 1, dinf: 1, minf: 1,
    stbl: 1, mvex: 1, moof: 1, traf: 1, udta: 1
  };

  function walkMp4Boxes(dv, start, end, cb, depth) {
    depth = depth || 0;
    if (depth > 12) return;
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
        size = Number(dv.getBigUint64(p + 8, false));
        header = 16;
      } else if (size32 === 0) {
        size = end - p;
      }
      if (size < header || p + size > end) return;
      var payload = p + header;
      var bodyEnd = p + size;
      cb(type, payload, bodyEnd);
      if (MP4_CONTAINERS[type]) walkMp4Boxes(dv, payload, bodyEnd, cb, depth + 1);
      p += size;
    }
  }

  function fixMp4Duration(buffer, durationMs) {
    var info = { applied: false, boxes: [], error: null, durationMs: Math.round(durationMs) };
    if (!buffer || typeof ArrayBuffer === 'undefined' || !(buffer instanceof ArrayBuffer) ||
        !isFinite(durationMs) || durationMs <= 0) {
      info.error = 'bad_input';
      return { buffer: buffer, info: info };
    }
    try {
      var dv = new DataView(buffer);
      var bufLen = buffer.byteLength;
      var movieTs = 1000;

      // pass 1：先取 movie timescale（tkhd 的 duration 用它）。
      walkMp4Boxes(dv, 0, bufLen, function (type, payload, bodyEnd) {
        if (type !== 'mvhd') return;
        var v = dv.getUint8(payload);
        if (v !== 0 && v !== 1) return;
        var tsOff = v === 1 ? payload + 20 : payload + 12;
        var tsBytes = v === 1 ? 8 : 4;
        if (tsOff + tsBytes > bodyEnd) return;
        var ts = v === 1 ? Number(dv.getBigUint64(tsOff, false)) : dv.getUint32(tsOff, false);
        if (ts > 0) movieTs = ts;
      }, 0);

      // pass 2：收集 mvhd/mdhd/tkhd 的 duration 位置。
      var patches = [];
      walkMp4Boxes(dv, 0, bufLen, function (type, payload, bodyEnd) {
        var v = dv.getUint8(payload);
        if (v !== 0 && v !== 1) return;
        if (type === 'mvhd' || type === 'mdhd') {
          var tsOff2 = v === 1 ? payload + 20 : payload + 12;
          var duOff2 = v === 1 ? payload + 24 : payload + 16;
          var duBytes2 = v === 1 ? 8 : 4;
          if (duOff2 + duBytes2 > bodyEnd) return;
          var ts2 = v === 1 ? Number(dv.getBigUint64(tsOff2, false)) : dv.getUint32(tsOff2, false);
          if (!(ts2 > 0)) return;
          patches.push({ off: duOff2, bytes: duBytes2, val: Math.round(durationMs / 1000 * ts2), name: type });
        } else if (type === 'tkhd') {
          var duOff3 = v === 1 ? payload + 28 : payload + 20;
          var duBytes3 = v === 1 ? 8 : 4;
          if (duOff3 + duBytes3 > bodyEnd) return;
          patches.push({ off: duOff3, bytes: duBytes3, val: Math.round(durationMs / 1000 * movieTs), name: type });
        }
      }, 0);

      if (!patches.length) {
        info.error = 'no_duration_box';
        return { buffer: buffer, info: info };
      }
      patches.forEach(function (pt) {
        var val = Math.max(0, pt.val);
        if (pt.bytes === 4) dv.setUint32(pt.off, Math.min(0xFFFFFFFF, val), false);
        else if (typeof BigInt === 'function') dv.setBigUint64(pt.off, BigInt(val), false);
        info.boxes.push(pt.name + '=' + val);
      });
      info.applied = true;
    } catch (e) {
      info.error = String((e && e.message) || e);
    }
    return { buffer: buffer, info: info };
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

  function startRecording(q) {
    currentQuality = q;
    canvas = document.createElement('canvas');
    canvas.width = q.width;
    canvas.height = q.height;
    canvas.style.cssText = 'display:block;width:100%;height:auto;max-height:34vh';
    ctx = canvas.getContext('2d');
    D.quality = q;
    if (liveWrap) {
      try { liveWrap.innerHTML = ''; liveWrap.appendChild(canvas); liveWrap.style.display = 'block'; } catch (e) {}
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
    D.finished = false;
    D.promptTextDrawn = false;
    D.watermarkDrawn = false;

    videoEl = document.createElement('video');
    videoEl.muted = true;
    videoEl.setAttribute('playsinline', '');
    videoEl.srcObject = stream;
    try { videoEl.play(); } catch (e) {}

    var readHeadY = Math.round(q.height * 0.62);
    var pad = Math.round(q.width * 0.05);

    function drawFrame(ts) {
      try {
        var now = Number(ts) || performance.now();
        var dt = lastFrameMs ? Math.min(0.5, Math.max(0, (now - lastFrameMs) / 1000)) : 0;
        lastFrameMs = now;
        if (!D.finished) {
          // 速度来自生产同源函数，不另起时间轴。
          var speed = 0;
          try { speed = Math.max(0, Number(gate.speedPxPerSec()) || 0); } catch (e) { speed = 0; }
          offset += speed * dt;
          if (D.scrollEndPx > 0 && offset >= D.scrollEndPx) {
            offset = D.scrollEndPx;
            D.finished = true;
          }
        }
        D.offsetPx = Math.round(offset * 100) / 100;

        if (videoEl.videoWidth) ctx.drawImage(videoEl, 0, 0, q.width, q.height);
        else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, q.width, q.height); }

        ctx.fillStyle = 'rgba(0,0,0,.55)';
        ctx.fillRect(0, readHeadY - lineHeight, q.width, lineHeight * 2.2);
        ctx.font = '600 ' + fontSize + 'px system-ui, sans-serif';
        ctx.fillStyle = '#fff';
        ctx.shadowColor = '#000';
        ctx.shadowBlur = 6;
        for (var i = 0; i < lines.length; i++) {
          var y = readHeadY - offset + i * lineHeight;
          if (y < -lineHeight || y > q.height + lineHeight) continue;
          ctx.fillText(lines[i], pad, y);
          D.promptTextDrawn = true;
        }
        ctx.shadowBlur = 0;

        if (q.watermark) {
          ctx.font = 'bold ' + Math.max(20, Math.round(q.width / 28)) + 'px system-ui, sans-serif';
          ctx.fillStyle = 'rgba(255,255,255,.78)';
          ctx.fillText('ScriptDeck · SD', pad, q.height - Math.round(q.height * 0.03));
          D.watermarkDrawn = true;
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
      try { if (ev && ev.data && ev.data.size > 0) chunks.push(ev.data); } catch (e) {}
    };
    recorder.onerror = function (ev) { setError('recorder', ev && ev.error); };
    recorder.onstop = finalize;
    recorder.start(TIMESLICE_MS);
    recordStartedAt = Date.now();
    recordStoppedAt = 0;
    D.durationFix = null;
    D.state = 'recording';
    if (startBtn) startBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;
    if (cancelBtn) cancelBtn.disabled = false;
    renderStatus();
  }

  function startFlow(requestTier) {
    if (D.state === 'recording' || D.state === 'saving') return Promise.resolve();
    clearSession();
    requestedTier = requestTier || 'auto';
    setState('requesting');
    // getUserMedia 必须先于任何 await，iOS WKWebView 才认这是用户手势。
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: true
    }).then(function (s) {
      stream = s;
      var v = stream.getVideoTracks() || [];
      D.inputTracks = { video: v.length, audio: (stream.getAudioTracks() || []).length };
      return fetchEntitlement();
    }).then(function (ent) {
      var q = applyEntitlement(ent);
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
    pendingDeliver = !!deliver;
    setState('saving');
    try { recorder.stop(); } catch (e) { setError('stopFlow', e); }
  }

  async function finalize() {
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
        D.durationFix = fixed.info;
        if (fixed.info.applied) blob = new Blob([fixed.buffer], { type: mime });
      } catch (e) {
        D.durationFix = { applied: false, error: String((e && e.message) || e) };
      }
    }
    D.blob = { type: blob.type, size: blob.size };
    if (liveWrap) {
      try { liveWrap.style.display = 'none'; liveWrap.innerHTML = ''; } catch (e) {}
    }
    if (previewEl) {
      try { previewEl.src = URL.createObjectURL(blob); previewEl.style.display = 'block'; } catch (e) {}
    }
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = false;
    if (!pendingDeliver) { setState('ready'); return; }
    deliverVideo(blob);
  }

  function deliverVideo(blob) {
    if (blob.size > MAX_UPLOAD_BYTES) {
      setError('upload', 'file too large: ' + blob.size + 'B > ' + MAX_UPLOAD_BYTES + 'B');
      return Promise.resolve();
    }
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
    return fetch(gate.apiUrl('/video/send'), { method: 'POST', body: fd }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; });
    }).then(function (out) {
      if (uploadTimer) { clearInterval(uploadTimer); uploadTimer = 0; }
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
      setError('upload', e);
    });
  }

  // 服务端权威降级：宿主 applyProDowngrade 立即回调，本模块马上停；轮询作兜底。
  try {
    window[DOWNGRADE_HOOK] = function () {
      if (D.state === 'recording' || D.state === 'saving') abort('entitlement_downgrade');
    };
  } catch (e) {}

  setInterval(function () {
    if (D.state !== 'recording') return;
    fetchEntitlement().then(function (ent) {
      if (ent && ent.tier !== D.tier) abort('entitlement_downgrade');
    });
  }, 5000);

  var api = {
    diag: function () { return D; },
    start: function (tier) { return startFlow(tier || 'auto'); },
    stop: function () { stopFlow(true); },
    cancel: function () { abort('user_cancelled'); },
    requestTier: function (tier) { requestedTier = tier === 'hd' ? 'hd' : 'sd'; return requestedTier; },
    entitlement: function () { return fetchEntitlement(); },
    fixDuration: function (buffer, ms) { return fixMp4Duration(buffer, ms); }
  };
  try { window[API_KEY] = api; } catch (e) {}

  try { buildUI(); } catch (e) { setError('buildUI', e); }
})();
