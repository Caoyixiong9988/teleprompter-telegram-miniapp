/* ============================================================
   ScriptDeck Telegram Mini App —— 录制导出 spike 隔离模块
   ------------------------------------------------------------
   设计纪律（务必保持）：
   1. 本文件完全自包含，不依赖、不修改 index.html 的任何全局变量/函数/DOM。
   2. 仅由 index.html 里一个 feature flag 挂载点按需注入；flag=false 时本文件根本不加载。
   3. 能力检测不通过 → 静默 return：不注册 UI、不注册事件、不抛错、不写 console.error。
   4. 所有运行时失败（权限拒绝/流中断/上传失败/bot 回传失败）在本模块内捕获并转成状态，
      不向上抛，不阻断阅读引擎 / 讲稿库 / 播放 / 计次 / 七语 / 完成卡。
   5. 卸载路径：删掉 modules/recording/ + 关掉 index.html 的 RECORDING_ENABLED，
     主程序无需任何改动即可回到基线。
   6. 九十六轮修订：标清带水印为免费基础能力；高清 + 去水印是宪法 §2「去水印高清」
      早已承诺的 Pro 权益（不是新增付费墙）。门禁只由宿主注入的只读 __SD_RECORDING_GATE__
      提供，服务端 checkProStatus 为唯一真相；本模块不含支付逻辑，门禁失败一律降级标清，
      绝不抛错、绝不阻断阅读引擎。
   ============================================================ */
(function () {
  'use strict';

  var NS = '__SD_RECORDING_SPIKE__';

  // 诊断对象：只读快照，供 tools/tg-recording-spike.mjs 采集；不参与主流程。
  function diag() {
    return {
      moduleLoaded: true,
      capability: null,          // { ok:boolean, reasons:string[] }
      state: 'unavailable',      // unavailable | requesting | preview | recording | saving | saved | error
      detail: null,
      lastError: null,           // { stage, message } —— 只记录，不对外抛
      tracks: null,              // { video, audio, settings }
      canvas: null,              // { width, height, textDrawn:false }
      recorder: null,            // { mimeType, videoBitsPerSecond, supportedTypes }
      quality: null,             // { tier, width, height, bitrate, watermark } —— 当前导出档位（免费 sd / Pro hd）
      blob: null,                // { type, size }
      delivery: null,            // downloadFile / bot 回传两条路径的探测结论
      voiceFollow: null          // 语音跟随共存观察（本模块绝不干预）
    };
  }

  var D = diag();
  try { window[NS] = D; } catch (e) { /* 极端 CSP：连挂诊断都失败也静默 */ }

  // ---- 能力检测：任一不满足即自检失败，静默退出 ----
  function detectCapability() {
    var reasons = [];
    try {
      if (!window.isSecureContext) reasons.push('isSecureContext=false');
    } catch (e) { reasons.push('isSecureContext unavailable'); }
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        reasons.push('getUserMedia unavailable');
      }
    } catch (e) { reasons.push('mediaDevices read failed'); }
    try {
      if (typeof window.MediaRecorder !== 'function') reasons.push('MediaRecorder unavailable');
    } catch (e) { reasons.push('MediaRecorder read failed'); }
    return { ok: reasons.length === 0, reasons: reasons };
  }

  D.capability = detectCapability();
  if (!D.capability.ok) return; // 静默：不注册 UI、不注册事件、不报错

  // ---- 能力已具备：以下全部包在 try 里，任何失败都不外泄 ----
  var stream = null;
  var recorder = null;
  var chunks = [];
  var raf = 0;
  var canvas = null;
  var ctx = null;
  var videoEl = null;

  var CONSTRAINTS = {
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: true
  };
  // 默认档 = 免费标清带水印。Pro 高清档由宿主 __SD_RECORDING_GATE__.quality() 回传；
  // 门禁函数缺失 / 抛错 / 返回非法值一律降级到标清，绝不阻断阅读引擎。
  var DEFAULT_QUALITY = { tier: 'sd', width: 720, height: 1280, bitrate: 2000000, fps: 30, watermark: true, hiRes: false };
  function currentQuality() {
    try {
      var gate = window.__SD_RECORDING_GATE__;
      if (!gate || typeof gate.quality !== 'function') return DEFAULT_QUALITY;
      var q = gate.quality();
      if (!q || !q.width || !q.height || !q.bitrate) return DEFAULT_QUALITY;
      return {
        tier: q.tier === 'hd' ? 'hd' : 'sd',
        width: q.width, height: q.height, bitrate: q.bitrate,
        fps: q.fps || 30, watermark: q.watermark !== false, hiRes: !!q.hiRes
      };
    } catch (e) { setError('quality-gate', e); return DEFAULT_QUALITY; }
  }

  function setState(s, detail) {
    D.state = s;
    if (detail !== undefined) D.detail = detail;
    if (statusEl) statusEl.textContent = '录制 spike：' + s + (detail ? ' · ' + detail : '');
  }

  function setError(stage, err) {
    D.lastError = { stage: stage, message: String((err && err.message) || err || 'unknown') };
    setState('error', stage);
    // 绝不 throw；只更新模块内部状态。
  }

  function stopAllTracks() {
    if (!stream) return;
    try { stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
  }

  function pickMimeType() {
    var candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    var supported = [];
    for (var i = 0; i < candidates.length; i++) {
      try { if (window.MediaRecorder.isTypeSupported(candidates[i])) supported.push(candidates[i]); } catch (e) {}
    }
    return { chosen: supported[0] || '', supported: supported };
  }

  // ---- 注入 UI：只有一个入口按钮 + 状态行 + 预览区 ----
  var root = null;
  var btn = null;
  var statusEl = null;
  var preview = null;

  function buildUI() {
    if (document.getElementById('sd-recording-spike-root')) return; // 防重复注入
    root = document.createElement('div');
    root.id = 'sd-recording-spike-root';
    root.setAttribute('data-sd-recording-spike', '1');
    root.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483000;' +
      'max-width:min(340px,92vw);padding:8px 10px;border-radius:10px;' +
      'background:rgba(18,20,26,.92);color:#fff;font:12px/1.5 system-ui,sans-serif;' +
      'box-shadow:0 4px 18px rgba(0,0,0,.35)';

    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'sd-recording-spike-btn';
    btn.textContent = '录制 spike';
    btn.setAttribute('aria-label', '录制 spike（实验模块）');
    btn.style.cssText = 'display:block;width:100%;padding:6px 10px;border:1px solid #5b8def;' +
      'border-radius:6px;background:#1b3b6f;color:#fff;cursor:pointer';

    statusEl = document.createElement('div');
    statusEl.id = 'sd-recording-spike-status';
    statusEl.textContent = '录制 spike：unavailable';
    statusEl.style.cssText = 'margin-top:6px;opacity:.85';

    preview = document.createElement('video');
    preview.id = 'sd-recording-spike-preview';
    preview.setAttribute('playsinline', '');
    preview.controls = true;
    preview.style.cssText = 'display:none;width:100%;max-height:46vh;margin-top:8px;border-radius:6px;background:#000';

    root.appendChild(btn);
    root.appendChild(statusEl);
    root.appendChild(preview);
    (document.body || document.documentElement).appendChild(root);

    btn.addEventListener('click', onButtonClick);
    setState('idle');
  }

  function onButtonClick() {
    try {
      if (D.state === 'recording' || D.state === 'saving') return;
      if (D.state === 'saved' || D.state === 'preview' || D.state === 'error') {
        resetSession();
      }
      beginPreview();
    } catch (e) { setError('ui-click', e); }
  }

  function resetSession() {
    try {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch (e) {} }
      recorder = null;
      chunks = [];
      stopAllTracks();
      stream = null;
      if (preview) { preview.pause(); preview.removeAttribute('src'); preview.style.display = 'none'; preview.load(); }
    } catch (e) { setError('reset', e); }
  }

  async function beginPreview() {
    try {
      setState('requesting');
      stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
      var vTracks = stream.getVideoTracks();
      var aTracks = stream.getAudioTracks();
      D.tracks = {
        video: vTracks.length,
        audio: aTracks.length,
        settings: (vTracks[0] && typeof vTracks[0].getSettings === 'function') ? vTracks[0].getSettings() : null
      };
      videoEl = document.createElement('video');
      videoEl.muted = true;
      videoEl.setAttribute('playsinline', '');
      videoEl.srcObject = stream;
      try { await videoEl.play(); } catch (e) { /* 自动播放被拒不影响录制 */ }
      setState('preview');
      startRecording();
    } catch (e) {
      setError('getUserMedia', e); // 权限拒绝等：内部消化
    }
  }

  function startRecording() {
    try {
      var q = currentQuality();
      D.quality = q; // 只读快照，供 spike 工具核对免费/Pro 两档输出参数
      var OUT_W = q.width, OUT_H = q.height, BITRATE = q.bitrate;
      canvas = document.createElement('canvas');
      canvas.width = OUT_W;
      canvas.height = OUT_H;
      ctx = canvas.getContext('2d');
      D.canvas = { width: OUT_W, height: OUT_H, textDrawn: false };

      // canvas 只画相机帧；提词文字始终在上层 DOM，绝不写入 canvas。
      // 免费档额外画 ScriptDeck 水印（Pro 去水印）；水印失败不影响录制。
      function drawFrame() {
        try {
          if (videoEl && videoEl.videoWidth && ctx) ctx.drawImage(videoEl, 0, 0, OUT_W, OUT_H);
          if (q.watermark && ctx) {
            try {
              ctx.font = 'bold ' + Math.max(20, Math.round(OUT_W / 30)) + 'px system-ui, sans-serif';
              ctx.fillStyle = 'rgba(255,255,255,0.72)';
              ctx.fillText('ScriptDeck', OUT_W - OUT_W / 4, OUT_H - 40);
              D.canvas.textDrawn = true;
            } catch (e) { /* 水印失败不阻断录制 */ }
          }
        } catch (e) { setError('drawFrame', e); return; }
        raf = requestAnimationFrame(drawFrame);
      }
      drawFrame();

      var mime = pickMimeType();
      var options = { videoBitsPerSecond: BITRATE };
      if (mime.chosen) options.mimeType = mime.chosen;
      D.recorder = {
        mimeType: mime.chosen || '(browser default)',
        videoBitsPerSecond: BITRATE,
        supportedTypes: mime.supported
      };
      recorder = new window.MediaRecorder(canvas.captureStream(30), options);
      chunks = [];
      recorder.ondataavailable = function (ev) {
        try { if (ev && ev.data && ev.data.size > 0) chunks.push(ev.data); } catch (e) {}
      };
      recorder.onerror = function (ev) { setError('recorder', ev && ev.error); };
      recorder.onstop = function () { finalize(); };
      recorder.start(250);
      setState('recording');
    } catch (e) { setError('startRecording', e); }
  }

  function stopRecording() {
    try {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      setState('saving');
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      else finalize();
    } catch (e) { setError('stopRecording', e); }
  }

  function finalize() {
    try {
      stopAllTracks();
      if (!chunks.length) { setError('finalize', 'no data chunks'); return; }
      var blob = new Blob(chunks, { type: D.recorder && D.recorder.mimeType !== '(browser default)'
        ? D.recorder.mimeType.split(';')[0] : 'video/webm' });
      D.blob = { type: blob.type, size: blob.size };
      if (preview) {
        try { preview.src = URL.createObjectURL(blob); preview.style.display = 'block'; } catch (e) {}
      }
      setState('saved');
    } catch (e) { setError('finalize', e); }
  }

  // ---- 成片交付：两条路径的探测（spike 只验证，不自动上传） ----
  function probeDelivery() {
    var tg = window.Telegram && window.Telegram.WebApp;
    var hasDownloadFile = !!(tg && typeof tg.downloadFile === 'function');
    var apiBase = null;
    try { apiBase = (window.CONFIG && window.CONFIG.API_BASE) || ''; } catch (e) {}
    D.delivery = {
      sdkDownloadFile: {
        available: hasDownloadFile,
        sdkVersion: (tg && tg.version) || null,
        acceptsLocalBlob: false,       // 只接受公网 HTTPS URL
        note: 'downloadFile 只接受公网 HTTPS URL；本地 blob 必须先上传到公网，不能直接存相册'
      },
      botReturn: {
        apiBaseConfigured: !!apiBase,
        note: 'bot 回传 MP4 需要后端接口 + Bot API sendVideo（multipart 上限 50MB，URL 方式 20MB）'
      },
      voiceFollow: {
        webSpeechAvailable: !!(window.SpeechRecognition || window.webkitSpeechRecognition),
        note: '语音跟随保持开启；录制模块不调用 recognition.start/stop，抢麦现象只观察不静默关闭'
      }
    };
    return D.delivery;
  }

  // ---- 对外只暴露只读诊断与显式动作（不挂任何全局函数到主流程） ----
  var api = {
    getState: function () { return D; },
    start: function () { try { onButtonClick(); } catch (e) { setError('api-start', e); } },
    stop: function () { try { stopRecording(); } catch (e) { setError('api-stop', e); } },
    reset: function () { try { resetSession(); } catch (e) { setError('api-reset', e); } },
    probeDelivery: function () { try { return probeDelivery(); } catch (e) { setError('probeDelivery', e); return null; } }
  };
  try { window.__SD_RECORDING_SPIKE_API__ = api; } catch (e) {}

  try { buildUI(); } catch (e) { setError('buildUI', e); }
})();
