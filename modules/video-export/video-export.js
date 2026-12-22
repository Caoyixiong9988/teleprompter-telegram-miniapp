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
  14. r146：交付交互只有一条路径——成片先经 bot 回传聊天，用户在聊天中长按
      视频存相册。Mini App 内不能直存相册，也绝不引导「存相册后自行发送」。
      UI 收敛为单一「录制视频」入口 + 详情弹层；详情层只放录制必需信息，
      诊断字段只留在 __SD_VIDEO_EXPORT__ 状态对象与开发者测试里。
  15. r146：视频模块所有用户可见文案走内置七语字典（zh/en/de/fr/ja/ko/ru），
      优先用宿主 gate.lang() 当前语言，语言切换后通过 rerenderI18n() 重绘。
   ============================================================ */
(function () {
  'use strict';

  var STATE_KEY = '__SD_VIDEO_EXPORT__';
  var API_KEY = '__SD_VIDEO_EXPORT_API__';
  var DOWNGRADE_HOOK = '__SD_VIDEO_EXPORT_ON_DOWNGRADE__';
  var MAX_UPLOAD_BYTES = 49 * 1024 * 1024; // Telegram multipart 50MB 上限，留 1MB 余量
  var UPLOAD_WARN_BYTES = 40 * 1024 * 1024; // 40MB 起主动告警，别等上传失败（§8.121）
  var TIMESLICE_MS = 1000;                 // WebKit Bug 315091 规避：必须给 timeslice

  /* r155：高亮黄块样式单一来源——与主界面 #readMark 视觉参数严格一致。
   * 主界面：background:rgba(255,196,46,.38); border-bottom:2px solid #e8a000;
   *         border-radius:3px; 无 box-shadow。录制层复用同一串，用户所见即同一光标。 */
  var SD_HL_STYLE = {
    css: 'border-radius:3px;background:rgba(255,196,46,.38);border-bottom:2px solid #e8a000;',
    // 高度系数：r155 实测普通播放 markH/lineH = 58/68.19 ≈ 0.85；严格同值。
    heightRatio: 0.85,
    // 垂直位置：普通播放黄块 top=字顶、高=字高（黄块顶与字顶齐平）。
    // 录制层 readHead 行锚点在行顶，故黄块顶略上移 0.02 行高即可视觉齐平字顶。
    topRatio: -0.02
  };

  // r146：模块自带七语文案。宿主 gate.lang() 提供当前界面语言（缺省 zh），
  // applyI18n() 切语言后调用 API.rerenderI18n() 立即重绘用户可见文案。
  // 诊断字段不进字典——它们只属于 __SD_VIDEO_EXPORT__ / E2E，不属于用户。
  var VIDEO_I18N = {
    zh: {
      entry: '录制视频', detailTitle: '录制视频',
      detailHint: '成片会先发回聊天；请在聊天中长按视频保存到相册。录制中可随时拖动速度条调整提词速度。',
      tierLabel: '画质', tierSd: '标清 720p · 水印', tierHd: '高清 1080p · 无水印',
      fitCover: '满屏（裁切）', fitContain: '完整（留边）',
      sizeHint: '上限 49 MB · 建议单次 ≤15 秒',
      btnStart: '开始录制', btnStop: '停止并回传聊天', btnCancel: '放弃本次', btnClose: '关闭',
      statusChecking: '正在校验画质权限…',
      statusSaving: '上传中 {s}s，请勿关闭',
      statusSaved: '已发回聊天 → 回聊天长按视频存照片',
      statusReady: '成片已生成',
      statusRecording: '录制中 · {sec}s · 已录 {mb} MB / 49 MB',
      statusSizeWarn: ' · ⚠ 接近上限，请尽快停止',
      statusSilent: ' · ⚠ 录制数据已停顿 {s}s，请停止后重录',
      statusError: '失败 @ {stage}：{msg}',
      noticeFitCover: '取景：满屏（横屏源等比裁切）',
      noticeFitContain: '取景：完整画面（可能留黑边）',
      noticeTierGranted: '已授权高清 1080p（无水印）',
      noticeTierDenied: '高清未授权：仅可使用标清 720p（带水印）',
      noticeTierCheckFailed: '画质校验失败：按标清 720p 处理',
      noticeTierBusy: '录制/上传中不能切换画质',
      noticeHdRequestedSd: '已请求高清但未授权：将按标清 720p 导出',
      noticeHdOk: '高清 1080p（无水印）已授权',
      noticeSdOk: '标清 720p（带水印）可用',
      noticeDowngradeForced: '服务端未授权高清：已降为标清带水印',
      toastDowngrade: '未授权高清，已降为标清',
      abortDowngrade: '档位授权已降低，本次录制已停止（讲稿未改动）；可重新点「录制视频」',
      abortCancelled: '已放弃本次录制（讲稿未改动）；可重新点「录制视频」',
      abortGeneric: '录制已中止：{reason}（讲稿未改动）；可重新点「录制视频」',
      abortRetry: '可重新点「录制视频」',
      stopNoRecording: '当前没有正在录制的视频：请先点「开始录制」',
      stopSaving: '成片正在回传，请稍候…',
      silentNotice: '录制数据已中断：请停止后重录，单次建议 ≤15 秒',
      sizeWarnNotice: '已超过 40 MB，接近 49 MB 上限：请尽快停止',
      sizeLimitNotice: '已达 49 MB 上限，正在自动停止；请重录并缩短时长',
      uploadOversize: '成片 {mb} MB 超过 49 MB 上限，无法回传；请重录并缩短到 15 秒以内',
      speedLabel: '提词速度',
      speedLocked: '语音跟随/目标时长模式：速度由该模式决定，暂不可手动调节',
      speedNormalMark: '1× = 正常语速',
      hlOn: '高亮：开', hlOff: '高亮：关',
      flipCam: '翻转摄像头', camFront: '前置', camBack: '后置',
      noticeFlipBusy: '录制/上传中不能切换摄像头', noticeFlipDone: '已切换到{cam}摄像头',
      noticeFlipFail: '切换摄像头失败，已保持原镜头继续录制'
    },
    en: {
      entry: 'Record video', detailTitle: 'Record video',
      detailHint: 'The finished video is sent back to the chat first; long-press it there to save to Photos. Drag the speed slider any time during recording to adjust the prompt speed.',
      tierLabel: 'Quality', tierSd: 'SD 720p · watermark', tierHd: 'HD 1080p · no watermark',
      fitCover: 'Fill (crop)', fitContain: 'Full frame (letterbox)',
      sizeHint: '49 MB limit · keep each clip ≤15 s',
      btnStart: 'Start recording', btnStop: 'Stop & send to chat', btnCancel: 'Discard', btnClose: 'Close',
      statusChecking: 'Checking quality access…',
      statusSaving: 'Uploading {s}s — keep the app open',
      statusSaved: 'Sent to chat → long-press the video there to save',
      statusReady: 'Video ready',
      statusRecording: 'Recording · {sec}s · {mb} MB / 49 MB',
      statusSizeWarn: ' · ⚠ near the limit, stop soon',
      statusSilent: ' · ⚠ data paused for {s}s — stop and re-record',
      statusError: 'Failed @ {stage}: {msg}',
      noticeFitCover: 'Framing: fill (landscape source cropped)',
      noticeFitContain: 'Framing: full frame (may show bars)',
      noticeTierGranted: 'HD 1080p authorized (no watermark)',
      noticeTierDenied: 'HD not authorized: SD 720p with watermark only',
      noticeTierCheckFailed: 'Quality check failed: using SD 720p',
      noticeTierBusy: 'Cannot change quality while recording or uploading',
      noticeHdRequestedSd: 'HD requested but not authorized: exporting SD 720p',
      noticeHdOk: 'HD 1080p (no watermark) authorized',
      noticeSdOk: 'SD 720p (with watermark) available',
      noticeDowngradeForced: 'Server did not authorize HD: downgraded to SD with watermark',
      toastDowngrade: 'HD not authorized, using SD',
      abortDowngrade: 'Quality access was reduced; recording stopped (script unchanged)',
      abortCancelled: 'Recording discarded (script unchanged)',
      abortGeneric: 'Recording stopped: {reason} (script unchanged)',
      abortRetry: 'Tap "Record video" to try again',
      stopNoRecording: 'No recording in progress: tap "Start recording" first',
      stopSaving: 'Sending the video, please wait…',
      silentNotice: 'Recording data stopped: please stop and re-record, keep clips ≤15 s',
      sizeWarnNotice: 'Over 40 MB, near the 49 MB limit: stop soon',
      sizeLimitNotice: 'Reached the 49 MB limit and stopping automatically; record a shorter clip',
      uploadOversize: 'Video {mb} MB exceeds the 49 MB limit; re-record a clip under 15 s',
      speedLabel: 'Prompt speed',
      speedLocked: 'Voice-follow / timed mode: speed is controlled by that mode',
      speedNormalMark: '1× = normal speed',
      hlOn: 'Highlight: on', hlOff: 'Highlight: off',
      flipCam: 'Flip camera', camFront: 'Front', camBack: 'Back',
      noticeFlipBusy: 'Cannot switch camera while recording or uploading', noticeFlipDone: 'Switched to {cam} camera',
      noticeFlipFail: 'Camera switch failed; kept the original lens and continued recording'
    },
    de: {
      entry: 'Video aufnehmen', detailTitle: 'Video aufnehmen',
      detailHint: 'Das fertige Video wird zuerst in den Chat gesendet; dort lange antippen, um es in Fotos zu speichern. Ziehen Sie während der Aufnahme jederzeit am Geschwindigkeitsregler, um die Textgeschwindigkeit anzupassen.',
      tierLabel: 'Qualität', tierSd: 'SD 720p · Wasserzeichen', tierHd: 'HD 1080p · kein Wasserzeichen',
      fitCover: 'Füllen (zuschneiden)', fitContain: 'Ganzes Bild (mit Rändern)',
      sizeHint: 'Limit 49 MB · Clip maximal ≤15 s',
      btnStart: 'Aufnahme starten', btnStop: 'Stoppen & in Chat senden', btnCancel: 'Verwerfen', btnClose: 'Schließen',
      statusChecking: 'Qualitätsberechtigung wird geprüft…',
      statusSaving: 'Upload {s}s — App nicht schließen',
      statusSaved: 'In den Chat gesendet → dort lange antippen zum Speichern',
      statusReady: 'Video fertig',
      statusRecording: 'Aufnahme läuft · {sec}s · {mb} MB / 49 MB',
      statusSizeWarn: ' · ⚠ Grenze erreicht, bitte bald stoppen',
      statusSilent: ' · ⚠ Daten für {s}s unterbrochen — stoppen und neu aufnehmen',
      statusError: 'Fehler @ {stage}: {msg}',
      noticeFitCover: 'Bildausschnitt: füllen (Querformat zugeschnitten)',
      noticeFitContain: 'Bildausschnitt: ganzes Bild (evtl. schwarze Ränder)',
      noticeTierGranted: 'HD 1080p freigegeben (kein Wasserzeichen)',
      noticeTierDenied: 'HD nicht freigegeben: nur SD 720p mit Wasserzeichen',
      noticeTierCheckFailed: 'Qualitätsprüfung fehlgeschlagen: SD 720p wird verwendet',
      noticeTierBusy: 'Qualität während Aufnahme/Upload nicht änderbar',
      noticeHdRequestedSd: 'HD angefordert, aber nicht freigegeben: Export in SD 720p',
      noticeHdOk: 'HD 1080p (kein Wasserzeichen) freigegeben',
      noticeSdOk: 'SD 720p (mit Wasserzeichen) verfügbar',
      noticeDowngradeForced: 'Server hat HD nicht freigegeben: auf SD mit Wasserzeichen reduziert',
      toastDowngrade: 'HD nicht freigegeben, SD wird verwendet',
      abortDowngrade: 'Qualitätsberechtigung reduziert; Aufnahme gestoppt (Skript unverändert)',
      abortCancelled: 'Aufnahme verworfen (Skript unverändert)',
      abortGeneric: 'Aufnahme gestoppt: {reason} (Skript unverändert)',
      abortRetry: 'Erneut „Video aufnehmen“ antippen',
      stopNoRecording: 'Keine Aufnahme läuft: zuerst „Aufnahme starten“ antippen',
      stopSaving: 'Video wird gesendet, bitte warten…',
      silentNotice: 'Aufnahmedaten unterbrochen: bitte stoppen und neu aufnehmen, maximal 15 s',
      sizeWarnNotice: 'Über 40 MB, nahe am 49 MB-Limit: bitte bald stoppen',
      sizeLimitNotice: '49 MB-Limit erreicht, automatischer Stopp; kürzer aufnehmen',
      uploadOversize: 'Video {mb} MB überschreitet 49 MB; kürzer als 15 s neu aufnehmen',
      speedLabel: 'Textgeschwindigkeit',
      speedLocked: 'Sprachfolge-/Zeitmodus: Geschwindigkeit wird von diesem Modus bestimmt',
      speedNormalMark: '1× = Normaltempo',
      hlOn: 'Hervorhebung: an', hlOff: 'Hervorhebung: aus',
      flipCam: 'Kamera wechseln', camFront: 'Front', camBack: 'Rück',
      noticeFlipBusy: 'Kamera während Aufnahme/Upload nicht wechselbar', noticeFlipDone: 'Zur {cam}-Kamera gewechselt',
      noticeFlipFail: 'Kamerawechsel fehlgeschlagen; Originalobjektiv bleibt aktiv'
    },
    fr: {
      entry: 'Enregistrer la vidéo', detailTitle: 'Enregistrer la vidéo',
      detailHint: 'La vidéo finale est d’abord renvoyée dans le chat ; appuyez longuement dessus pour l’enregistrer dans Photos. Faites glisser le curseur de vitesse à tout moment pendant l’enregistrement pour ajuster la vitesse du texte.',
      tierLabel: 'Qualité', tierSd: 'SD 720p · filigrane', tierHd: 'HD 1080p · sans filigrane',
      fitCover: 'Plein écran (recadrage)', fitContain: 'Image entière (bordures)',
      sizeHint: 'Limite 49 Mo · vidéo ≤15 s recommandée',
      btnStart: 'Démarrer l’enregistrement', btnStop: 'Arrêter et envoyer au chat', btnCancel: 'Abandonner', btnClose: 'Fermer',
      statusChecking: 'Vérification des droits de qualité…',
      statusSaving: 'Envoi {s}s — ne fermez pas l’application',
      statusSaved: 'Envoyé dans le chat → appui long sur la vidéo pour l’enregistrer',
      statusReady: 'Vidéo prête',
      statusRecording: 'Enregistrement · {sec}s · {mb} Mo / 49 Mo',
      statusSizeWarn: ' · ⚠ proche de la limite, arrêtez bientôt',
      statusSilent: ' · ⚠ données en pause depuis {s}s — arrêtez et recommencez',
      statusError: 'Échec @ {stage} : {msg}',
      noticeFitCover: 'Cadrage : plein écran (source paysagée recadrée)',
      noticeFitContain: 'Cadrage : image entière (bordures possibles)',
      noticeTierGranted: 'HD 1080p autorisé (sans filigrane)',
      noticeTierDenied: 'HD non autorisé : seulement SD 720p avec filigrane',
      noticeTierCheckFailed: 'Vérification qualité échouée : SD 720p utilisé',
      noticeTierBusy: 'Qualité non modifiable pendant l’enregistrement ou l’envoi',
      noticeHdRequestedSd: 'HD demandé mais non autorisé : export SD 720p',
      noticeHdOk: 'HD 1080p (sans filigrane) autorisé',
      noticeSdOk: 'SD 720p (avec filigrane) disponible',
      noticeDowngradeForced: 'Serveur refuse HD : passage en SD avec filigrane',
      toastDowngrade: 'HD non autorisé, SD utilisé',
      abortDowngrade: 'Droits de qualité réduits ; enregistrement arrêté (texte inchangé)',
      abortCancelled: 'Enregistrement abandonné (texte inchangé)',
      abortGeneric: 'Enregistrement arrêté : {reason} (texte inchangé)',
      abortRetry: 'Réappuyez sur « Enregistrer la vidéo »',
      stopNoRecording: 'Aucun enregistrement en cours : appuyez d’abord sur « Démarrer »',
      stopSaving: 'Vidéo en cours d’envoi, veuillez patienter…',
      silentNotice: 'Données interrompues : arrêtez et recommencez, vidéo ≤15 s',
      sizeWarnNotice: 'Plus de 40 Mo, proche de la limite 49 Mo : arrêtez bientôt',
      sizeLimitNotice: 'Limite 49 Mo atteinte, arrêt automatique ; enregistrez plus court',
      uploadOversize: 'Vidéo de {mb} Mo dépasse 49 Mo ; réenregistrez moins de 15 s',
      speedLabel: 'Vitesse du texte',
      speedLocked: 'Mode suivi vocal / durée cible : vitesse définie par ce mode',
      speedNormalMark: '1× = vitesse normale',
      hlOn: 'Surlignage : activé', hlOff: 'Surlignage : désactivé',
      flipCam: 'Changer de caméra', camFront: 'Avant', camBack: 'Arrière',
      noticeFlipBusy: 'Caméra non modifiable pendant l’enregistrement ou l’envoi', noticeFlipDone: 'Caméra {cam} activée',
      noticeFlipFail: 'Bascule impossible ; objectif initial conservé, enregistrement poursuivi'
    },
    ja: {
      entry: '動画を録画', detailTitle: '動画を録画',
      detailHint: '完成した動画はまずチャットに送信されます。チャットで動画を長押しして写真に保存してください。録画中は速度スライダーをいつでも動かして提詞の速度を調整できます。',
      tierLabel: '画質', tierSd: '標準 720p · 透かし', tierHd: '高画質 1080p · 透かしなし',
      fitCover: '全体表示（トリミング）', fitContain: '全体（余白あり）',
      sizeHint: '上限 49 MB · 1 回 ≤15 秒を推奨',
      btnStart: '録画開始', btnStop: '停止してチャットへ送信', btnCancel: '破棄', btnClose: '閉じる',
      statusChecking: '画質権限を確認中…',
      statusSaving: 'アップロード中 {s}s — アプリを閉じないでください',
      statusSaved: 'チャットに送信しました → 動画を長押しして保存',
      statusReady: '動画が完成しました',
      statusRecording: '録画中 · {sec}s · {mb} MB / 49 MB',
      statusSizeWarn: ' · ⚠ 上限に近づいています。早めに停止してください',
      statusSilent: ' · ⚠ データが {s}s 止まっています。停止して再録画してください',
      statusError: '失敗 @ {stage}：{msg}',
      noticeFitCover: '構図：全体表示（横長映像をトリミング）',
      noticeFitContain: '構図：全体（黒帯が出る場合があります）',
      noticeTierGranted: '高画質 1080p が許可されています（透かしなし）',
      noticeTierDenied: '高画質は未承認：標準 720p（透かしあり）のみ利用できます',
      noticeTierCheckFailed: '画質確認に失敗：標準 720p で処理します',
      noticeTierBusy: '録画・アップロード中は画質を変更できません',
      noticeHdRequestedSd: '高画質を要求しましたが未承認のため標準 720p で書き出します',
      noticeHdOk: '高画質 1080p（透かしなし）が許可されています',
      noticeSdOk: '標準 720p（透かしあり）を利用できます',
      noticeDowngradeForced: 'サーバーが高画質を許可しませんでした：透かし付き標準画質に変更',
      toastDowngrade: '高画質未承認のため標準画質に変更',
      abortDowngrade: '画質権限が下がり録画を停止しました（原稿は変更なし）；もう一度「動画を録画」を押してください',
      abortCancelled: '録画を破棄しました（原稿は変更なし）；もう一度「動画を録画」を押してください',
      abortGeneric: '録画が停止しました：{reason}（原稿は変更なし）；もう一度「動画を録画」を押してください',
      abortRetry: '「動画を録画」をもう一度タップしてください',
      stopNoRecording: '録画中ではありません。先に「録画開始」をタップしてください',
      stopSaving: '動画を送信中です。お待ちください…',
      silentNotice: '録画データが途切れました。停止して再録画してください（≤15 秒）',
      sizeWarnNotice: '40 MB を超え、49 MB 上限に近づいています。早めに停止してください',
      sizeLimitNotice: '49 MB 上限に達したため自動停止します。短く録画し直してください',
      uploadOversize: '動画 {mb} MB が 49 MB 上限を超過しています。15 秒以内で再録画してください',
      speedLabel: '提詞速度',
      speedLocked: '音声追従／目標時間モード：速度はそのモードで決まります',
      speedNormalMark: '1× = 通常速度',
      hlOn: 'ハイライト：オン', hlOff: 'ハイライト：オフ',
      flipCam: 'カメラを切り替え', camFront: '前面', camBack: '背面',
      noticeFlipBusy: '録画・アップロード中はカメラを切り替えられません', noticeFlipDone: '{cam}カメラに切り替えました',
      noticeFlipFail: 'カメラ切替に失敗しました。元のレンズで録画を続けます'
    },
    ko: {
      entry: '동영상 녹화', detailTitle: '동영상 녹화',
      detailHint: '완성된 영상은 먼저 채팅으로 전송됩니다. 채팅에서 동영상을 길게 눌러 사진에 저장하세요. 녹화 중 속도 슬라이더를 언제든 움직여 대본 속도를 조절할 수 있습니다.',
      tierLabel: '화질', tierSd: '표준 720p · 워터마크', tierHd: '고화질 1080p · 워터마크 없음',
      fitCover: '화면 채우기(자르기)', fitContain: '전체 화면(여백 있음)',
      sizeHint: '상한 49 MB · 1회 ≤15초 권장',
      btnStart: '녹화 시작', btnStop: '중지하고 채팅으로 보내기', btnCancel: '취소', btnClose: '닫기',
      statusChecking: '화질 권한 확인 중…',
      statusSaving: '업로드 중 {s}s — 앱을 닫지 마세요',
      statusSaved: '채팅으로 보냈습니다 → 채팅에서 동영상을 길게 눌러 저장',
      statusReady: '동영상 준비 완료',
      statusRecording: '녹화 중 · {sec}s · {mb} MB / 49 MB',
      statusSizeWarn: ' · ⚠ 한도에 가깝습니다.빨리 중지하세요',
      statusSilent: ' · ⚠ 데이터가 {s}s 멈췄습니다 — 중지 후 다시 녹화하세요',
      statusError: '실패 @ {stage}: {msg}',
      noticeFitCover: '화각: 화면 채우기(가로 소스 자르기)',
      noticeFitContain: '화면: 전체 화면(검은 여백 가능)',
      noticeTierGranted: '고화질 1080p 권한 있음(워터마크 없음)',
      noticeTierDenied: '고화질 미승인: 표준 720p(워터마크)만 사용 가능',
      noticeTierCheckFailed: '화질 확인 실패: 표준 720p로 처리합니다',
      noticeTierBusy: '녹화/업로드 중에는 화질을 바꿀 수 없습니다',
      noticeHdRequestedSd: '고화질 요청했으나 미승인: 표준 720p로 내보냅니다',
      noticeHdOk: '고화질 1080p(워터마크 없음) 승인됨',
      noticeSdOk: '표준 720p(워터마크 있음) 사용 가능',
      noticeDowngradeForced: '서버가 고화질을 승인하지 않아 표준 화질로 낮췄습니다',
      toastDowngrade: '고화질 미승인, 표준 화질 사용',
      abortDowngrade: '화질 권한이 낮아져 녹화를 중지했습니다(대본은 변경되지 않음) - "동영상 녹화"를 다시 누르세요',
      abortCancelled: '녹화를 취소했습니다(대본은 변경되지 않음) - "동영상 녹화"를 다시 누르세요',
      abortGeneric: '녹화가 중지되었습니다: {reason} (대본은 변경되지 않음) - "동영상 녹화"를 다시 누르세요',
      abortRetry: '"동영상 녹화"를 다시 눌러 주세요',
      stopNoRecording: '녹화 중이 아닙니다. 먼저 "녹화 시작"을 누르세요',
      stopSaving: '동영상을 전송 중입니다. 잠시 기다려 주세요…',
      silentNotice: '녹화 데이터가 끊겼습니다. 중지 후 다시 녹화하세요(≤15초)',
      sizeWarnNotice: '40 MB를 넘어 49 MB 한도에 가깝습니다. 빨리 중지하세요',
      sizeLimitNotice: '49 MB 한도에 도달해 자동 중지합니다. 더 짧게 녹화하세요',
      uploadOversize: '동영상 {mb} MB가 49 MB 한도를 넘었습니다. 15초 이내로 다시 녹화하세요',
      speedLabel: '대본 속도',
      speedLocked: '음성 추적/목표 시간 모드: 속도는 해당 모드에서 결정됩니다',
      speedNormalMark: '1× = 보통 속도',
      hlOn: '강조: 켜짐', hlOff: '강조: 꺼짐',
      flipCam: '카메라 전환', camFront: '전면', camBack: '후면',
      noticeFlipBusy: '녹화/업로드 중에는 카메라를 바꿀 수 없습니다', noticeFlipDone: '{cam} 카메라로 전환했습니다',
      noticeFlipFail: '카메라 전환 실패. 기존 렌즈로 녹화를 계속합니다'
    },
    ru: {
      entry: 'Записать видео', detailTitle: 'Записать видео',
      detailHint: 'Готовое видео сначала отправляется в чат; нажмите на него долго в чате, чтобы сохранить в «Фото». Во время записи можно в любое время двигать ползунок скорости, чтобы настроить скорость текста.',
      tierLabel: 'Качество', tierSd: 'SD 720p · водяной знак', tierHd: 'HD 1080p · без водяного знака',
      fitCover: 'Заполнить (обрезать)', fitContain: 'Целый кадр (поля)',
      sizeHint: 'Лимит 49 МБ · ролик до 15 с',
      btnStart: 'Начать запись', btnStop: 'Остановить и отправить в чат', btnCancel: 'Отменить', btnClose: 'Закрыть',
      statusChecking: 'Проверка доступа к качеству…',
      statusSaving: 'Загрузка {s}s — не закрывайте приложение',
      statusSaved: 'Отправлено в чат → долго нажмите на видео, чтобы сохранить',
      statusReady: 'Видео готово',
      statusRecording: 'Запись · {sec}s · {mb} МБ / 49 МБ',
      statusSizeWarn: ' · ⚠приближаемся к лимиту, остановитесь',
      statusSilent: ' · ⚠ данные отсутствуют {s}s — остановите и запишите заново',
      statusError: 'Ошибка @ {stage}: {msg}',
      noticeFitCover: 'Кадр: заполнить (горизонтальный источник обрезан)',
      noticeFitContain: 'Кадр: целый (возможны поля)',
      noticeTierGranted: 'HD 1080p разрешён (без водяного знака)',
      noticeTierDenied: 'HD недоступен: только SD 720p с водяным знаком',
      noticeTierCheckFailed: 'Проверка качества не удалась: используется SD 720p',
      noticeTierBusy: 'Нельзя менять качество во время записи или загрузки',
      noticeHdRequestedSd: 'HD запрошен, но не разрешён: экспорт в SD 720p',
      noticeHdOk: 'HD 1080p (без водяного знака) разрешён',
      noticeSdOk: 'SD 720p (с водяным знаком) доступен',
      noticeDowngradeForced: 'Сервер не разрешил HD: переключено на SD с водяным знаком',
      toastDowngrade: 'HD не разрешён, используется SD',
      abortDowngrade: 'Права на качество снижены; запись остановлена (сценарий не изменён); нажмите «Записать видео» снова',
      abortCancelled: 'Запись отменена (сценарий не изменён); нажмите «Записать видео» снова',
      abortGeneric: 'Запись остановлена: {reason} (сценарий не изменён); нажмите «Записать видео» снова',
      abortRetry: 'Нажмите «Записать видео» снова',
      stopNoRecording: 'Запись не идёт: сначала нажмите «Начать запись»',
      stopSaving: 'Видео отправляется, подождите…',
      silentNotice: 'Запись прервалась: остановитесь и запишите заново (до 15 с)',
      sizeWarnNotice: 'Более 40 МБ, близко к лимиту 49 МБ: остановитесь',
      sizeLimitNotice: 'Достигнут лимит 49 МБ, автоматическая остановка; запишите короче',
      uploadOversize: 'Видео {mb} МБ превышает лимит 49 МБ; запишите ролик короче 15 с',
      speedLabel: 'Скорость текста',
      speedLocked: 'Режим голосового слежения / целевого времени: скорость задаётся этим режимом',
      speedNormalMark: '1× = нормальная скорость',
      hlOn: 'Подсветка: вкл.', hlOff: 'Подсветка: выкл.',
      flipCam: 'Переключить камеру', camFront: 'Фронтальная', camBack: 'Задняя',
      noticeFlipBusy: 'Нельзя сменить камеру во время записи или загрузки', noticeFlipDone: 'Переключено на {cam} камеру',
      noticeFlipFail: 'Не удалось сменить камеру; запись продолжается с прежней камерой'
    }
  };
  function L(key, vars) {
    var dict = VIDEO_I18N[currentLang] || VIDEO_I18N.zh;
    var text = dict[key] || VIDEO_I18N.zh[key] || key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        text = text.split('{' + k + '}').join(String(vars[k]));
      });
    }
    return text;
  }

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
      // r171：摄像头朝向——默认后置 environment（用户真机反馈：拍他人/场景是更常用形态）。
      // flipCount 记录切换次数、lastVideoFacingMode 记录实际取流朝向，供 E2E 取证。
      facingMode: 'environment',
      flipCount: 0,
      lastVideoFacingMode: '',
      overlayRect: null,
      inputVideoSize: '',
      recordedBytes: 0,
      recordedSec: 0,
      speedRatio: 1,
      speedLocked: false,
      normalSpeedPx: 0,
      // r152：录制层自己的 1× 基准（录制排版全文高/朗读秒数）+ 实际驱动 px/s。
      // 光标逐字节奏由它决定，必须与普通播放同源；诊断对象自证，不再照搬主界面绝对 px/s。
      readSeconds: 0,
      // r155：普通播放同源读完秒（gate.normalFinishSec），用于校准逐字耗时一致。
      normalFinishSec: 0,
      recBaseSpeedPx: 0,
      actualSpeedPx: 0,
      // r154：按字符匀速——当前行权重缩放因子 / 空行快进次数 / 当前行字数 / 总字数。
      // 自证「短行不慢、长行不快、空行不占时间」，不再匀速扫 lineHeight。
      paceScale: 1,
      blankSkips: 0,
      lineWeight: 0,
      totalLineWeight: 0,
      highlightEnabled: true,
      highlightVisible: false,
      // r151：逐字高亮——按滚动相位当前落在阅读线的字符信息（诊断+E2E 自证）。
      highlightChar: null,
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

  var currentLang = 'zh';
  try {
    if (gate && typeof gate.lang === 'function') currentLang = String(gate.lang() || 'zh');
  } catch (e) {}
  if (!VIDEO_I18N[currentLang]) currentLang = 'zh';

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
  var tierLabelEl = null;
  var tierSdBtn = null;
  var tierHdBtn = null;
  var fitBtn = null;
  var noticeEl = null;
  var sizeHintEl = null;
  var controlsEl = null;
  var root = null;
  var entryBtn = null;
  var detailEl = null;
  var detailTitleEl = null;
  var detailHintEl = null;
  var closeBtn = null;
  var startBtn = null;
  var stopBtn = null;
  var cancelBtn = null;
  // r148：录制中速度条 / 高亮开关 / 高亮带
  var speedRow = null;
  var speedRange = null;
  var speedLabelEl = null;
  var speedValueEl = null;
  var speedNormalMarkEl = null;
  var hlBtn = null;
  var highlightEl = null;
  // r171：摄像头翻转按钮（详情层控制区，录制中禁用）
  var flipBtn = null;
  var lastFrameMs = 0;
  var lastStatusMs = 0;
  var lastHlMs = 0;
  var offset = 0;
  var previewOffset = 0;   // 预览层滚动相位：不 clamp、短稿循环，与成片判据解耦
  var previewLoops = 0;
  var lines = [];
  var lineHeight = 0;
  // r151：逐字高亮——每行字符的 [x0,x1] 逻辑坐标表 + 上一次高亮字键（离散切换）。
  // 用 canvas measureText 算宽度，不依赖 DOM Range：WKWebView 整词 Range 少算首字母的
  // 老坑（主界面 preciseWordSpanRect 就是为了绕它）在这里从源头规避。
  var lineChars = [];
  // r154：按字符匀速推进（对齐普通播放 paceScaleForHead / blankGapAhead）。
  // 每行字数权重 + 全文总权重：短行权重大→快速掠过、长行权重小→放慢，
  // 让每个字停留时间恒定（不受每行字数影响）；空行走廊一步跨完不空等。
  var lineWeights = [];
  var totalLineWeight = 0;
  var lastHlKey = '';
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
    if (r === 'entitlement_downgrade') return L('abortDowngrade');
    if (r === 'user_cancelled') return L('abortCancelled');
    return L('abortGeneric', { reason: r });
  }

  // r146：用户可见状态行只写「正在做什么 / 失败原因 / 成功后去哪找」。
  // 位移/终点/timeslice/音轨/合成轨/水印/扁平化等诊断串只留在 __SD_VIDEO_EXPORT__
  // 状态对象里供 E2E 与开发者取证，不再占用 Mini App 详情层空间。
  function stateText() {
    if (D.state === 'idle' && D.lastError && D.lastError.stage === 'abort') {
      return abortReasonText(D.lastError.message);
    }
    if (D.state === 'saving') return L('statusSaving', { s: uploadWaitSec });
    if (D.state === 'saved') return L('statusSaved');
    if (D.state === 'error') {
      var le = D.lastError || {};
      return L('statusError', { stage: le.stage || '?', msg: le.message || 'unknown' });
    }
    if (D.state === 'checking' || D.state === 'requesting') return L('statusChecking');
    if (D.state === 'recording') {
      // r148：体积旁展示实时录制秒数，与成片时长同源（墙钟 recordStartedAt）。
      var recSec = recordStartedAt ? Math.max(0, Math.floor((Date.now() - recordStartedAt) / 1000)) : 0;
      D.recordedSec = recSec;
      return L('statusRecording', { sec: recSec, mb: (D.recordedBytes / 1048576).toFixed(1) }) +
        (D.sizeWarned ? L('statusSizeWarn') : '') +
        (D.recorderSilentMs > 4000
          ? L('statusSilent', { s: Math.round(D.recorderSilentMs / 1000) }) : '');
    }
    if (D.state === 'ready') return L('statusReady');
    return D.state;
  }

  function renderStatus() {
    if (statusEl) statusEl.textContent = stateText();
    // r148：高亮显隐+定位统一由 renderHighlight 处理，stop/abort 不必各自处理。
    renderHighlight();
    // r171：状态变化时同步翻转按钮禁用态（录制/上传中不可切摄像头）。
    renderFlipChoice();
  }

  function renderI18n() {
    var c = VIDEO_I18N[currentLang] || VIDEO_I18N.zh;
    // r166：可见文字用 CSS 藏成纯图标，但 textContent 仍写七语（E2E 断言照过）；
    // 可访问名用 aria-label/title 同步，保证纯图标按钮对屏幕阅读器/axe 仍可读。
    if (entryBtn) {
      entryBtn.textContent = L('entry');
      entryBtn.setAttribute('aria-label', L('entry'));
      entryBtn.title = L('entry');
    }
    if (detailTitleEl) detailTitleEl.textContent = L('detailTitle');
    if (detailHintEl) detailHintEl.textContent = L('detailHint');
    if (tierLabelEl) tierLabelEl.textContent = L('tierLabel') + '：';
    if (tierSdBtn) tierSdBtn.textContent = L('tierSd');
    if (tierHdBtn) tierHdBtn.textContent = L('tierHd');
    if (sizeHintEl) sizeHintEl.textContent = L('sizeHint');
    if (startBtn) startBtn.textContent = L('btnStart');
    if (stopBtn) stopBtn.textContent = L('btnStop');
    if (cancelBtn) cancelBtn.textContent = L('btnCancel');
    if (closeBtn) closeBtn.textContent = L('btnClose');
    if (speedRange) speedRange.setAttribute('aria-label', L('speedLabel'));
    if (speedNormalMarkEl) speedNormalMarkEl.textContent = L('speedNormalMark');
    if (hlBtn) hlBtn.textContent = D.highlightEnabled ? L('hlOn') : L('hlOff');
    // r171：翻转按钮文案 = 动作名 + 当前朝向；aria-label 同步纯文本，屏幕阅读器可读。
    if (flipBtn) {
      var camName = D.facingMode === 'environment' ? L('camBack') : L('camFront');
      flipBtn.textContent = L('flipCam') + ' · ' + camName;
      flipBtn.setAttribute('aria-label', L('flipCam') + ' · ' + camName);
      flipBtn.title = L('flipCam');
    }
    // 通知/授权提示是动态生成的：只重绘仍可见的那一条，避免把成功提示刷成授权提示。
    if (noticeEl && noticeEl.style.display !== 'none' && noticeEl.dataset.i18nKey) {
      var vars = {};
      try { vars = JSON.parse(noticeEl.dataset.i18nVars || '{}'); } catch (e) {}
      noticeEl.textContent = L(noticeEl.dataset.i18nKey, vars);
    }
    renderFitChoice();
    renderSpeedUI();
    renderStatus();
    void c;
  }

  // r148：速度条读当前宿主倍率（与 renderSpeedUI 同源），语音跟随/目标时长模式禁用。
  function renderSpeedUI() {
    if (!speedRange) return;
    var ratio = 1, locked = false, normal = 0;
    try { if (gate.speedRatio) ratio = Number(gate.speedRatio()) || 1; } catch (e) {}
    try { if (gate.speedLocked) locked = !!gate.speedLocked(); } catch (e) {}
    try { if (gate.normalSpeedPx) normal = Number(gate.normalSpeedPx()) || 0; } catch (e) {}
    D.speedRatio = ratio;
    D.speedLocked = locked;
    D.normalSpeedPx = normal;
    speedRange.disabled = !!locked;
    speedRange.style.opacity = locked ? '0.5' : '1';
    var v = Math.max(0.25, Math.min(4, ratio));
    if (document.activeElement !== speedRange) speedRange.value = String(v);
    if (speedValueEl) {
      speedValueEl.textContent = (Math.round(ratio * 100) / 100) + '×' +
        (locked ? ' 🔒' : '');
    }
    if (speedLabelEl) speedLabelEl.textContent = locked ? L('speedLocked') : L('speedLabel');
    D.highlightEnabled = !!D.highlightEnabled;
  }

  function applySpeedFromRange() {
    if (!speedRange || speedRange.disabled) return;
    var ratio = Number(speedRange.value) || 1;
    try {
      if (gate.setSpeedPx && gate.normalSpeedPx) {
        var normal = Number(gate.normalSpeedPx()) || 90;
        gate.setSpeedPx(ratio * normal);
      }
    } catch (e) {}
    D.speedRatio = ratio;
    if (speedValueEl) speedValueEl.textContent = (Math.round(ratio * 100) / 100) + '×';
    renderStatus();
  }

  function toggleHighlight() {
    D.highlightEnabled = !D.highlightEnabled;
    renderHighlight();
    if (hlBtn) hlBtn.textContent = D.highlightEnabled ? L('hlOn') : L('hlOff');
  }

  /* r171：翻转摄像头——默认后置 environment（用户真机反馈「拍他人/场景」更常用）。
   * r172：录制中也可以翻转。关键认知：MediaRecorder 录的是 canvas.captureStream()，
   * 摄像头 stream 只是 drawFrame 每帧喂给 canvas 的输入，换镜头不必重建录制流——
   * 只替换 stream 里的「视频轨」，音频轨早就 addTrack 进 compositeStream 且继续工作，
   * 所以既不会中断录制、也不会丢音频或造成片段拼接错误。iOS 上 getUserMedia 换源
   * 会短暂取帧空档（下一帧用新轨补全），比不让翻转的体验好得多。
   * 保存/上传中（saving）不换：此时录制流已停，换轨无意义且可能与 finalize 清理打架。
   * 失败降级：新轨拿不到就保持原镜头继续录，提示 noticeFlipFail，绝不中断录制。
   * 注意：E2E 假摄像头不报告 facingMode 也不 overconstraint，切换只改约束偏好。 */
  function flipCamera() {
    if (D.state === 'saving') {
      showNotice('block', 'noticeFlipBusy');
      return D.facingMode;
    }
    D.facingMode = D.facingMode === 'environment' ? 'user' : 'environment';
    D.flipCount++;
    var camName = D.facingMode === 'environment' ? L('camBack') : L('camFront');
    if (D.state === 'recording' && stream && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      // 录制中热切换：只换视频轨，音频轨与 compositeStream/MediaRecorder 保持不动。
      var wantFacing = D.facingMode;
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: wantFacing, width: { ideal: 1080 }, height: { ideal: 1920 } },
        audio: false
      }).then(function (newStream) {
        if (D.state !== 'recording' || !stream) { stopStreamTracks(newStream); return; }
        var oldVideo = stream.getVideoTracks() || [];
        oldVideo.forEach(function (t) { try { stream.removeTrack(t); t.stop(); } catch (e) {} });
        (newStream.getVideoTracks() || []).forEach(function (t) { try { stream.addTrack(t); } catch (e) {} });
        // videoEl.srcObject 仍指向同一个 stream，drawFrame 下一帧自动用新轨；部分内核需重绑触发换轨。
        if (videoEl) { try { videoEl.srcObject = stream; videoEl.play(); } catch (e) {} }
        D.lastVideoFacingMode = wantFacing;
        showNotice('ok', 'noticeFlipDone', { cam: camName });
      }).catch(function () {
        // 取流失败：朝向标记回退到实际仍在用的旧镜头，flipCount 保留（用户确实点过）。
        D.facingMode = wantFacing === 'environment' ? 'user' : 'environment';
        D.lastVideoFacingMode = D.facingMode;
        showNotice('block', 'noticeFlipFail');
      });
    } else {
      showNotice('ok', 'noticeFlipDone', { cam: camName });
    }
    renderFlipChoice();
    return D.facingMode;
  }
  function stopStreamTracks(s) {
    if (!s) return;
    try { s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
  }

  function renderFlipChoice() {
    if (!flipBtn) return;
    // r172：录制中允许热切换，只有 saving（录制流已停）时禁用。
    var busy = D.state === 'saving';
    flipBtn.disabled = busy;
    flipBtn.style.opacity = busy ? '0.5' : '1';
    var camName = D.facingMode === 'environment' ? L('camBack') : L('camFront');
    flipBtn.textContent = L('flipCam') + ' · ' + camName;
    flipBtn.setAttribute('aria-label', L('flipCam') + ' · ' + camName);
    flipBtn.setAttribute('aria-pressed', D.facingMode === 'environment' ? 'true' : 'false');
  }

  // 高亮带是预览层的固定阅读线：文字从它下方滚入、上方滚出，当前行被照亮。
  // 只在预览层绘制，成片（canvas 采集）始终不含提词文字，不影响交付物。
  // r150：高亮带位置本身没错，错的是它落在可视区之外（真机 Telegram 头部占位 +
  // 9:16 满宽画布高度 > 一屏）。结构/样式断言全绿也测不出来，必须把「阅读线在视口内」
  // 当成一等公民：开录后主动滚动详情面板，把 62% 阅读线送到控制区下方。
  function ensureReadHeadVisible() {
    try {
      var card = detailEl ? detailEl.querySelector('#sd-video-export-detail-card') : null;
      if (!card || !liveWrap || !D.overlayRect) return false;
      var wr = liveWrap.getBoundingClientRect();
      var cr = card.getBoundingClientRect();
      if (!wr.height || !cr.height) return false;
      var ctrl = document.getElementById('sd-video-export-controls');
      var ctr = ctrl ? ctrl.getBoundingClientRect() : null;
      var safeTop = cr.top + (ctr && ctr.height ? ctr.height + 16 : 40);
      var headY = wr.top + (Number(D.overlayRect.textTop) || 0);
      var wantY = Math.max(safeTop + 40, cr.top + cr.height * 0.55);
      var delta = headY - wantY;
      var before = card.scrollTop;
      // 二次校验可能因滚动已到上限而「算得出 delta 却滚不动」，不能把首帧
      // 已完成的位移覆盖成 false；记录累计是否曾移动过。
      var previouslyMoved = !!(D.readHeadScroll && D.readHeadScroll.moved);
      if (Math.abs(delta) < 2) {
        // 首帧后的二次校验不能把「已经滚过一次」的事实覆盖成 moved:false。
        if (!D.readHeadScroll) D.readHeadScroll = { moved: false, delta: delta, before: before, after: before };
        else D.readHeadScroll.delta = delta;
        return false;
      }
      card.scrollTop = Math.max(0, before + delta);
      D.readHeadScroll = {
        moved: previouslyMoved || Math.abs(card.scrollTop - before) > 1,
        delta: delta, before: before, after: card.scrollTop,
        headY: headY, wantY: wantY,
      };
      return !!D.readHeadScroll.moved;
    } catch (e) {
      setError('ensureReadHeadVisible', e);
      return false;
    }
  }

  /* r154：按字符匀速的步速缩放因子——移植主界面 paceScaleForHead()。
   * 旧版 previewOffset 匀速扫 lineHeight，行耗时 ∝ 行字数，于是短行每字慢、
   * 长行每字快（用户实测：短标题慢、佛经长行快）。这里让行耗时 ∝ 该行字数：
   * perWeightPx = 行高/本行字数；avgPerWeight = 全行程/全文总字数；
   * norm = perWeightPx/avgPerWeight —— 短行字数少→norm>1（快过），长行→norm<1（放慢），
   * 每字停留时间恒定。全文总时长与匀速模型相同（归一化不改变整体手感，只重分行内节奏）。 */
  function recPaceScale(head) {
    if (!lineChars.length || !(totalLineWeight > 0)) return 1;
    var span = D.scrollEndPx || 0;
    if (!(span > 0)) return 1;
    var li = 0;
    while (li < lineChars.length - 1 && head > li * lineHeight + lineHeight) li++;
    var row = lineChars[li];
    // 空行不参与匀速计算（由 recBlankGapAhead 一步跨完）；若 head 恰落空行边界，
    // 回退到最近的有字行权重，避免 w=1 让 norm 冲到 clamp 上限的瞬时尖峰。
    if (!row || !row.length) {
      var k = li - 1;
      while (k > 0 && (!lineChars[k] || !lineChars[k].length)) k--;
      row = lineChars[k];
    }
    var w = row && row.length ? row.length : 1;
    var perWeightPx = Math.max(1, lineHeight) / Math.max(1, w);
    var avgPerWeight = span / totalLineWeight;
    var norm = perWeightPx / avgPerWeight;
    return Math.max(0.15, Math.min(8, norm));
  }

  /* r154：空行快进——移植主界面 blankGapAhead()。
   * 讲稿里标题与正文之间夹空行时，旧版光标匀速扫过空行的整段 lineHeight，
   * 用户感觉「光标在空行上也移动下来」。这里检测当前行到下一有字行之间的空白带，
   * 一步跨完（无文字区快速掠过、用户无感），逐字节奏因此连续。 */
  function recBlankGapAhead(head) {
    if (lineChars.length < 2) return null;
    for (var i = 0; i < lineChars.length - 1; i++) {
      if (lineChars[i] && lineChars[i].length) continue; // 只处理空行
      var bandEnd = (i + 1) * lineHeight;                // 空行区间 [i*lineHeight, bandEnd)
      var j = i + 1;
      while (j < lineChars.length && (!lineChars[j] || !lineChars[j].length)) j++;
      if (j >= lineChars.length) continue;               // 尾部全空：交给循环逻辑
      var nextTop = j * lineHeight;
      if (head >= i * lineHeight - 0.5 && head < bandEnd) {
        return { skipTo: nextTop, fromLine: i, toLine: j };
      }
    }
    return null;
  }

  /**
   * r151：逐字高亮——复刻主界面 readMark 的语义：黄块贴合「当前该读的那个字」，
   * 按滚动相位逐字推进，而不是 100% 宽的横条钉死在阅读线让整行字穿过它。
   *
   * 关键几何（全部 canvas 逻辑坐标，最后乘 overlayScale 得屏幕 px）：
   *  - 文字块顶在 textTop（画布 62% 阅读线），transform = translateY(-previewOffset*scale)
   *  - 屏幕上的「当前阅读头内容 y」= previewOffset（因为块顶随滚动上移 previewOffset）
   *  - 当前行 = floor(previewOffset / lineHeight)，行内按字符宽度找到落在头上的字
   * 字符宽度表 lineChars 由 measureText 预计算，规避 WKWebView DOM Range 少算首字母。
   */
  function computeHighlightChar() {
    if (!lineChars.length || !lineHeight) return null;
    var head = Math.max(0, Number(D.previewOffsetPx) || 0);
    var span = lineChars.length * lineHeight;
    // 尾部缓冲（所有行已滚过阅读线）无字可读：隐藏黄块，不把相位回绕到首行造成错位。
    if (span <= 0 || head >= span) return null;
    var li = Math.min(lineChars.length - 1, Math.floor(head / lineHeight));
    var row = lineChars[li];
    if (!row || !row.length) return null;
    var inLine = head - li * lineHeight;              // 行内垂直进度 0~lineHeight
    var frac = Math.max(0, Math.min(1, inLine / Math.max(1, lineHeight)));
    var rowW = row[row.length - 1].x1;                // 该行横向总宽
    var targetX = frac * rowW;                        // 进度映射到行宽 → 逐字横向推进
    var ci = 0;
    for (var k = 0; k < row.length; k++) {
      if (targetX >= row[k].x0 && targetX < row[k].x1) { ci = k; break; }
      if (targetX >= row[k].x1) ci = k;
    }
    var cell = row[ci];
    return { line: li, ch: ci, x0: cell.x0, x1: cell.x1,
      text: cell.text, inLine: inLine, frac: frac };
  }

  function renderHighlight() {
    // 用 querySelectorAll 覆盖全部同名节点：避免页面里残留旧实例时，
    // 闭包 highlightEl 与 DOM 中 getElementById 命中的节点不一致（实测踩坑：双节点）。
    var els = document.querySelectorAll('#sd-video-export-highlight');
    if (!els || !els.length) return;
    var on = !!D.highlightEnabled && D.state === 'recording' && D.overlayTextRendered;
    var r = D.overlayRect || {};
    var cell = on ? computeHighlightChar() : null;
    D.highlightChar = cell;
    var key = cell ? (cell.line + ':' + cell.ch) : '';
    var pxTop = 0, pxLeft = 0, pxW = 0, pxH = 0;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (on && cell && Number.isFinite(r.textTop) && Number.isFinite(r.lineH)) {
        try {
          // 单字宽黄块：left 随当前字的 x0 逐字推进，宽度=单字 x1-x0。
          // top 跟随当前行实际屏幕位置（行随相位上滚 inLine*scale）——否则文字滚走、
          // 黄块钉死原地，正是用户说的「框不动、字穿过」。换行时 inLine 归 0 自然回到阅读线。
          // r155：几何对齐普通播放——高度贴字高(0.78行高)、黄块底边压字底，
          // 左右不再额外 +2/+4 外扩（主界面黄块宽=字测量宽，不多包白边）。
          pxLeft = r.padScaled + cell.x0 * r.scale;
          pxW = Math.max(8, (cell.x1 - cell.x0) * r.scale);
          pxH = r.lineH * SD_HL_STYLE.heightRatio;
          pxTop = r.textTop - cell.inLine * r.scale + r.lineH * SD_HL_STYLE.topRatio;
          el.style.left = pxLeft + 'px';
          el.style.width = pxW + 'px';
          el.style.top = pxTop + 'px';
          el.style.height = pxH + 'px';
          D.highlightRect = { left: pxLeft, top: pxTop, width: pxW, height: pxH };
        } catch (e) {}
      }
      el.style.display = on ? 'block' : 'none';
    }
    lastHlKey = key;
    D.highlightVisible = on && !!cell;
  }

  function openDetail() {
    if (!detailEl) return;
    detailEl.style.display = 'flex';
    try { document.body.style.overflow = 'hidden'; } catch (e) {}
    renderI18n();
  }

  function closeDetail() {
    if (!detailEl) return;
    /* ★ r197：真机「录制视频被启动后点关闭关不掉」——旧版 closeDetail 只隐藏面板，
       正在进行的录制/上传完全不受影响，用户看到摄像头还在亮、状态还在走，
       反复点关闭没用。关闭 = 用户要退出这个功能，录制中必须真正中止（走 abort
       统一停流 + 作废会话代号 + 掐断在飞 fetch），idle 时只隐藏面板。 */
    if (D.state === 'recording' || D.state === 'requesting' || D.state === 'saving'){
      try { abort('user_cancelled'); } catch (e) {}
    }
    detailEl.style.display = 'none';
    try { document.body.style.overflow = ''; } catch (e) {}
  }

  function buildUI() {
    if (document.getElementById('sd-video-export-root')) return;

    // 主界面只留一个入口按钮。详情层承载全部录制控件，避免三按钮常驻挤占提词区。
    root = document.createElement('div');
    root.id = 'sd-video-export-root';
    root.setAttribute('data-sd-video-export', '1');
    // r166 走查：入口从 body 浮层挪进 #speedWrap 右端（flex 子元素），
    // 不再是 #controlBar 的直接子元素——守卫锁死的「6 按钮 + speedWrap 顺序」原样不动。
    // root 退成纯包装壳（无定位/背景/阴影），宽度由按钮决定。
    // max-width / max-height+overflow-y 两项保留 r133 守卫依赖的声明串（面板限高内部滚动
    // 的历史门禁）：入口缩成 34px 后它们不触发，但在浮层回退或内容增多时仍能兜底，不削弱守卫。
    root.style.cssText = 'grid-area:1/3/3/4;align-self:center;' +
      'max-width:min(420px,96vw);max-height:calc(100dvh - 86px);overflow-y:auto;' +
      'overscroll-behavior:auto;padding:0;margin:0;border-radius:0;' +
      'background:transparent;color:inherit;font:inherit;box-shadow:none;';

    entryBtn = document.createElement('button');
    entryBtn.type = 'button';
    entryBtn.id = 'sd-video-export-entry';
    // r166 走查：按设计稿「红色 = 录制（摄像机图标）」，去掉可见的四个字，只留一颗
    // 红色 #ff3b30 摄像机图标（带镜头圆点，与设计稿 #cam 符号同形）。
    // 关键：textContent 仍由 renderI18n 写七语文案（E2E 的 toHaveText / entryText 断言照过），
    // 仅用 CSS font-size:0 + color:transparent 把可见文字藏起来；无障碍名由 aria-label/title
    // 承载并在 renderI18n 里同步七语。图标用 background-image（内联 SVG），不插 DOM 子节点，
    // 守卫的 entryBtn.id / click 绑定 / 七语 entry: 常量全部保留。
    var camIcon = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%23ff3b30' stroke-width='2.1' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2.5' y='7' width='13' height='10' rx='3'/%3E%3Cpath d='M15.5 10.5l5.5-3v9l-5.5-3z'/%3E%3Ccircle cx='9' cy='12' r='2.1'/%3E%3C/svg%3E\")";
    // r167：胶囊放大到 58×46（比六颗功能键 54×47 略大一圈），图标同步放大到 24px。
    entryBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;' +
      'width:58px;height:46px;padding:0;border:1px solid var(--line);border-radius:13px;' +
      'font-size:0;color:transparent;cursor:pointer;background-color:#eef1f7;' +
      'background-image:' + camIcon + ';background-repeat:no-repeat;background-position:center;';
    entryBtn.addEventListener('click', openDetail);
    root.appendChild(entryBtn);

    detailEl = document.createElement('div');
    detailEl.id = 'sd-video-export-detail';
    detailEl.style.cssText = 'display:none;position:fixed;inset:0;z-index:2147483300;' +
      'align-items:flex-end;justify-content:center;background:rgba(0,0,0,.62);' +
      'font:12px/1.5 system-ui,sans-serif;color:#fff';

    var card = document.createElement('div');
    card.id = 'sd-video-export-detail-card';
    card.style.cssText = 'width:100%;max-width:min(480px,100vw);max-height:92dvh;overflow-y:auto;' +
      'overscroll-behavior:contain;background:rgba(16,18,24,.98);border-radius:20px 20px 0 0;' +
      'padding:10px 12px 14px;box-shadow:0 -6px 24px rgba(0,0,0,.5)';

    var header = document.createElement('div');
    /* ★ r197：真机「录制面板打开后点关闭关不掉」——关闭按钮加大热区 + 关闭即中止录制
       + 点遮罩空白处关闭（见 closeDetail / detailEl click）。
       注意：header 不能做 sticky——card 是滚动容器，sticky header 会与同样 sticky 的
       controlsEl（top:0）重叠，盖住「开始录制/停止」按钮（V-E2E-17 实测被遮挡）。 */
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;' +
      'padding:2px 0 6px';
    detailTitleEl = document.createElement('div');
    detailTitleEl.id = 'sd-video-export-detail-title';
    detailTitleEl.style.cssText = 'font-weight:700;font-size:15px';
    closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'sd-video-export-close';
    closeBtn.style.cssText = 'padding:8px 14px;min-height:36px;border:1px solid #5b8def;border-radius:8px;' +
      'background:#1b3b6f;color:#fff;cursor:pointer;font-size:13px;font-weight:700;flex:0 0 auto';
    closeBtn.addEventListener('click', closeDetail);
    header.appendChild(detailTitleEl);
    header.appendChild(closeBtn);
    card.appendChild(header);

    detailHintEl = document.createElement('div');
    detailHintEl.id = 'sd-video-export-detail-hint';
    detailHintEl.style.cssText = 'margin-top:6px;color:#cfe0ff;font-size:11px;line-height:1.55';
    card.appendChild(detailHintEl);

    // 控制区置顶 sticky：录制开始后停止/放弃始终可达，不被画布挤出。
    controlsEl = document.createElement('div');
    controlsEl.id = 'sd-video-export-controls';
    controlsEl.style.cssText = 'position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;' +
      'gap:5px;margin:6px -2px 4px;padding:4px 2px 5px;' +
      'background:rgba(16,18,24,.97);border-bottom:1px solid rgba(91,141,239,.35)';

    startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.id = 'sd-video-export-start';
    stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.id = 'sd-video-export-stop';
    cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'sd-video-export-cancel';
    [startBtn, stopBtn, cancelBtn].forEach(function (b) {
      b.style.cssText = 'margin:0;flex:1 1 auto;white-space:nowrap;padding:6px 8px;' +
        'border:1px solid #5b8def;border-radius:9px;background:#1b3b6f;color:#fff;cursor:pointer';
    });
    // 停止按钮不 disabled：无录制时给可见提示，不在 WKWebView 上静默无反应。
    stopBtn.style.opacity = '0.55';
    cancelBtn.disabled = true;
    controlsEl.appendChild(startBtn);
    controlsEl.appendChild(stopBtn);
    controlsEl.appendChild(cancelBtn);

    // r148：速度条 + 高亮开关放进 sticky 控制区，录制中始终可达。
    speedRow = document.createElement('div');
    speedRow.id = 'sd-video-export-speed-row';
    speedRow.style.cssText = 'flex:1 1 100%;display:flex;align-items:center;gap:6px;' +
      'margin-top:2px;font-size:11px;color:#cfe0ff';
    speedLabelEl = document.createElement('span');
    speedLabelEl.id = 'sd-video-export-speed-label';
    // r152：速度条外包一层 relative 容器，在正常语速 1× 刻度处（min0.25~max4 的 20%）
    // 画一条醒目标记 + 文案，让"当前是不是正常语速"一眼可见，不必猜倍率含义。
    var speedTrack = document.createElement('div');
    speedTrack.id = 'sd-video-export-speed-track';
    speedTrack.style.cssText = 'position:relative;flex:1 1 auto;min-width:80px;padding-top:12px';
    speedRange = document.createElement('input');
    speedRange.type = 'range';
    speedRange.id = 'sd-video-export-speed';
    speedRange.min = '0.25'; speedRange.max = '4'; speedRange.step = '0.05'; speedRange.value = '1';
    speedRange.style.cssText = 'width:100%;min-width:60px;accent-color:#5b8def;margin:0';
    speedRange.setAttribute('aria-label', 'prompt speed');
    speedTrack.appendChild(speedRange);
    speedNormalMarkEl = document.createElement('span');
    speedNormalMarkEl.id = 'sd-video-export-speed-normal-mark';
    speedNormalMarkEl.style.cssText = 'position:absolute;left:20%;top:0;transform:translateX(-50%);' +
      'white-space:nowrap;font-size:10px;line-height:1;color:#ffd54f;pointer-events:none';
    speedTrack.appendChild(speedNormalMarkEl);
    speedValueEl = document.createElement('span');
    speedValueEl.id = 'sd-video-export-speed-value';
    speedValueEl.style.cssText = 'min-width:38px;text-align:right;font-variant-numeric:tabular-nums;color:#fff';
    speedRow.appendChild(speedLabelEl);
    speedRow.appendChild(speedTrack);
    speedRow.appendChild(speedValueEl);
    controlsEl.appendChild(speedRow);

    hlBtn = document.createElement('button');
    hlBtn.type = 'button';
    hlBtn.id = 'sd-video-export-highlight-btn';
    hlBtn.style.cssText = 'flex:1 1 auto;margin:0;padding:6px 8px;white-space:nowrap;' +
      'border:1px solid #5b8def;border-radius:9px;background:#12213a;color:#9fb8dd;cursor:pointer';
    hlBtn.addEventListener('click', toggleHighlight);
    controlsEl.appendChild(hlBtn);

    // r171：翻转摄像头按钮——与高亮开关同排，录制中禁用（renderFlipChoice 控状态）。
    flipBtn = document.createElement('button');
    flipBtn.type = 'button';
    flipBtn.id = 'sd-video-export-flip';
    flipBtn.style.cssText = 'flex:1 1 auto;margin:0;padding:6px 8px;white-space:nowrap;' +
      'border:1px solid #5b8def;border-radius:9px;background:#12213a;color:#9fb8dd;cursor:pointer';
    flipBtn.addEventListener('click', flipCamera);
    controlsEl.appendChild(flipBtn);

    card.appendChild(controlsEl);

    statusEl = document.createElement('div');
    statusEl.id = 'sd-video-export-status';
    statusEl.style.cssText = 'font-variant-numeric:tabular-nums;opacity:.95;white-space:pre-wrap';
    card.appendChild(statusEl);

    // 体积/时长上限是发送成败的硬约束，详情层必须常驻可见。
    sizeHintEl = document.createElement('div');
    sizeHintEl.id = 'sd-video-export-size-hint';
    sizeHintEl.style.cssText = 'margin-top:5px;padding:4px 7px;border-radius:7px;' +
      'background:rgba(60,52,20,.85);border:1px solid #9a8038;color:#f2dfa8;font-size:11px;line-height:1.45';
    card.appendChild(sizeHintEl);

    // 档位选择只表达用户偏好，最终档位由服务端 entitlement 裁定。
    tierRow = document.createElement('div');
    tierRow.id = 'sd-video-export-tier';
    tierRow.style.cssText = 'margin-top:6px';
    tierLabelEl = document.createElement('span');
    tierLabelEl.style.cssText = 'opacity:.85';
    tierSdBtn = document.createElement('button');
    tierSdBtn.type = 'button';
    tierSdBtn.id = 'sd-video-export-tier-sd';
    tierHdBtn = document.createElement('button');
    tierHdBtn.type = 'button';
    tierHdBtn.id = 'sd-video-export-tier-hd';
    [tierSdBtn, tierHdBtn].forEach(function (b) {
      b.style.cssText = 'margin:0 4px 0 0;padding:4px 7px;border:1px solid #5b8def;' +
        'border-radius:7px;background:#12213a;color:#9fb8dd;cursor:pointer;font-size:11px';
    });
    tierRow.appendChild(tierLabelEl);
    tierRow.appendChild(tierSdBtn);
    tierRow.appendChild(tierHdBtn);
    card.appendChild(tierRow);

    var fitRow = document.createElement('div');
    fitRow.id = 'sd-video-export-fit-row';
    fitRow.style.cssText = 'margin-top:6px';
    fitBtn = document.createElement('button');
    fitBtn.type = 'button';
    fitBtn.id = 'sd-video-export-fit';
    fitBtn.style.cssText = 'padding:4px 7px;border:1px solid #5b8def;border-radius:7px;' +
      'background:#12213a;color:#9fb8dd;cursor:pointer;font-size:11px';
    fitRow.appendChild(fitBtn);
    card.appendChild(fitRow);

    noticeEl = document.createElement('div');
    noticeEl.id = 'sd-video-export-notice';
    noticeEl.style.cssText = 'display:none;margin-top:6px;padding:5px 7px;border-radius:7px;' +
      'font-size:11px;line-height:1.5';
    card.appendChild(noticeEl);

    // 录制取景与成片预览：canvas 满宽 + height:auto 保持 9:16 物理比例。
    liveWrap = document.createElement('div');
    liveWrap.id = 'sd-video-export-live';
    liveWrap.style.cssText = 'position:relative;display:none;margin-top:8px;width:100%;' +
      'border-radius:9px;overflow:hidden;background:#000';
    overlayEl = document.createElement('div');
    overlayEl.id = 'sd-video-export-overlay';
    // r147 长稿修复：overlay 自身绝不能 height:100%+overflow:hidden——那会把超出一屏的
    // 文字（长稿 99%）裁出渲染树，translateY 推不动被裁掉的行。视口裁剪交给父容器
    // liveWrap（它已 overflow:hidden），overlay 高度由内容撑开，所有行始终在渲染树里。
    overlayEl.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:auto;' +
      'display:none;pointer-events:none;overflow:visible;color:#fff;font-family:system-ui,sans-serif;' +
      'font-weight:600;white-space:pre;text-shadow:0 1px 3px #000,0 0 6px #000;will-change:transform;z-index:2';
    liveWrap.appendChild(overlayEl);

    // r148：高亮带在 overlay 之下、canvas 之上（canvas auto, 高亮 z-index 1, overlay z-index 2），
    // 固定落在阅读头行，文字滚过时被照亮；不拆文本节点，长稿用例结构不变。
    highlightEl = document.createElement('div');
    highlightEl.id = 'sd-video-export-highlight';
    /* ★ r155：外观与普通播放 #readMark 严格一致（用户：「黄色光标外观还是和普通播放不一样」）。
     * 主界面 #readMark = 半透明黄底 rgba(255,196,46,.38) + 2px 下边框 #e8a000
     * + border-radius:3px、无阴影、高度贴合字高。r153 曾按反馈改实心黄底+双层阴影+4px
     * 圆角，形态就与主界面分叉了。这里恢复同一套参数，视觉语言完全对齐。
     * 样式值集中在 SD_HL_STYLE 单一来源，主界面也在 index.html 同步同值，避免再漂移。 */
    highlightEl.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:0;' +
      'display:none;pointer-events:none;' + SD_HL_STYLE.css + 'z-index:1;';
    liveWrap.appendChild(highlightEl);
    card.appendChild(liveWrap);

    previewEl = document.createElement('video');
    previewEl.id = 'sd-video-export-preview';
    previewEl.setAttribute('playsinline', '');
    previewEl.controls = true;
    previewEl.style.cssText = 'display:none;width:100%;height:auto;aspect-ratio:9/16;' +
      'object-fit:contain;margin-top:8px;border-radius:9px;background:#000';
    card.appendChild(previewEl);

    detailEl.appendChild(card);
    /* ★ r197：点遮罩空白处关闭面板（含录制中止），给「关闭」多一条可达路径。
       只在 e.target === detailEl 时触发，点卡片内部任何控件都不误关。 */
    detailEl.addEventListener('click', function (e){ if (e.target === detailEl) closeDetail(); });
    // r166：入口挂进速度行右端（#speedWrap 内部），不是 #controlBar 的直接子元素，
    // 因此守卫锁死的「6 按钮 + speedWrap」DOM 顺序完全不变。speedWrap 缺失时回退 body。
    var speedHost = document.getElementById('speedWrap');
    (speedHost || document.body || document.documentElement).appendChild(root);
    (document.body || document.documentElement).appendChild(detailEl);

    startBtn.addEventListener('click', function () { startFlow(requestedTier); });
    stopBtn.addEventListener('click', function () {
      if (D.state !== 'recording' || !recorder || recorder.state === 'inactive') {
        showNotice('block', D.state === 'saving' ? 'stopSaving' : 'stopNoRecording');
        return;
      }
      stopFlow(true);
    });
    cancelBtn.addEventListener('click', function () { abort('user_cancelled'); });
    tierSdBtn.addEventListener('click', function () { chooseTier('sd'); });
    tierHdBtn.addEventListener('click', function () { chooseTier('hd'); });
    fitBtn.addEventListener('click', function () {
      D.fitMode = D.fitMode === 'cover' ? 'contain' : 'cover';
      renderFitChoice();
      showNotice('ok', D.fitMode === 'contain' ? 'noticeFitContain' : 'noticeFitCover');
    });
    // r148：拖动速度条 = 设宿主同源速度（倍率 × 正常语速基准），录制中即时生效。
    speedRange.addEventListener('input', applySpeedFromRange);
    speedRange.addEventListener('change', applySpeedFromRange);

    renderI18n();
    renderTierChoice();
    renderFlipChoice();
    initTierChoice();
  }

  function showNotice(kind, key, vars) {
    if (!noticeEl) return;
    noticeEl.style.display = 'block';
    noticeEl.dataset.i18nKey = key || '';
    noticeEl.dataset.i18nVars = JSON.stringify(vars || {});
    noticeEl.textContent = key ? L(key, vars) : '';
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
    if (noticeEl) {
      noticeEl.style.display = 'none';
      noticeEl.textContent = '';
      noticeEl.dataset.i18nKey = '';
      noticeEl.dataset.i18nVars = '{}';
    }
  }

  function renderFitChoice() {
    if (!fitBtn) return;
    fitBtn.textContent = D.fitMode === 'cover' ? L('fitCover') : L('fitContain');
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


  /** 打开面板即按服务端权威档位初始化选中状态，并把授权/未授权原因写在可见处。 */
  function initTierChoice() {
    fetchEntitlement().then(function (ent) {
      var hd = !!(ent && ent.tier === 'hd');
      requestedTier = hd ? 'hd' : 'sd';
      D.entitlementTier = ent ? ent.tier : 'unknown';
      renderTierChoice();
      showNotice(hd ? 'ok' : 'block', hd ? 'noticeTierGranted' : 'noticeTierDenied');
    }).catch(function () {
      D.entitlementTier = 'unknown';
      renderTierChoice();
      showNotice('block', 'noticeTierCheckFailed');
    });
  }

  /** 用户点档位按钮只改偏好；真正能否升档由 startFlow→fetchEntitlement 二次裁定。 */
  function chooseTier(tier) {
    if (D.state === 'recording' || D.state === 'saving') {
      showNotice('block', 'noticeTierBusy');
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
        // r183：保留红色降级告知（仍按 720p 导出），同时弹 Pro 购买界面引导升级，
        // 不再只丢一个孤零零的红色消息框。gate.openPro 由宿主提供，测试替身可为 spy。
        showNotice('block', 'noticeHdRequestedSd');
        try { if (typeof gate.openPro === 'function') gate.openPro(); } catch (e) {}
      } else if (requestedTier === 'hd') {
        showNotice('ok', 'noticeHdOk');
      } else {
        showNotice('ok', 'noticeSdOk');
      }
    }).catch(function () {
      D.state = 'idle';
      renderStatus();
      showNotice('block', 'noticeTierCheckFailed');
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
          if (c !== overlayEl && c !== highlightEl && c.parentNode === liveWrap) liveWrap.removeChild(c);
        });
      } catch (e) {}
    }
    if (overlayEl) {
      try { overlayEl.style.display = 'none'; overlayEl.textContent = ''; overlayEl.style.transform = ''; } catch (e) {}
    }
    // r148：停止/放弃后收起高亮带，清掉录制秒数。
    if (highlightEl) { try { highlightEl.style.display = 'none'; } catch (e) {} }
    D.highlightVisible = false;
    D.recordedSec = 0;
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
    var r = String(reason || 'aborted');
    var key = r === 'entitlement_downgrade' ? 'abortDowngrade'
      : (r === 'user_cancelled' ? 'abortCancelled' : 'abortGeneric');
    showNotice('block', key, { reason: r });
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
          if (c !== overlayEl && c !== highlightEl && c.parentNode === liveWrap) liveWrap.removeChild(c);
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
    // r151：预计算每行每个字符的 [x0,x1]（canvas 逻辑 px），供逐字高亮查表定位。
    // 与 overlay DOM 同一字体栈/字重/字号（600 system-ui），保证字符 x 与渲染对齐。
    lineChars = lines.map(function (ln) {
      var row = [], x = 0;
      for (var ci = 0; ci < ln.length; ci++) {
        var cw = 0;
        try { cw = ctx.measureText(ln[ci]).width; } catch (e) { cw = fontSize * 0.6; }
        if (!(cw > 0)) cw = fontSize * 0.6;
        row.push({ x0: x, x1: x + cw, text: ln[ci] });
        x += cw;
      }
      return row;
    });
    // r154：每行字数权重（空行=0）——供 recPaceScale 按字符匀速缩放。
    lineWeights = lineChars.map(function (row) { return row.length; });
    totalLineWeight = lineWeights.reduce(function (a, b) { return a + b; }, 0);
    D.totalLineWeight = totalLineWeight;
    D.blankSkips = 0;
    // r152：录制层高亮逐字节奏必须用「录制排版自己的 1× 基准」。
    // 根因：旧版直接照搬 gate.speedPxPerSec()（主界面排版算出的绝对 px/s），
    // 但录制画布字号/行宽/每行字数与主界面完全不同（720p 每行约 22 字），
    // 于是同一 px/s 下每个字停留时间只有正常的 1/4~1/5，光标快很多。
    // 修法：1× 基准 = 录制排版全文高 ÷ 同源朗读秒数（PACE 250/600，与主界面一致）；
    // 实际速度 = 基准 × 宿主真实倍率。这样 1× 时一个字占 60/250=0.24s，与普通播放一致。
    var readSec = 0;
    try { readSec = Number(gate.readSeconds && gate.readSeconds()) || 0; } catch (e) {}
    var recFullH = Math.max(1, lines.length) * lineHeight;
    D.readSeconds = Math.round(readSec * 100) / 100;
    /* ★ r155：1× 基准速度必须与普通播放「逐字耗时」严格同源。
     * 旧版 recFullH/readSec 的 finishSec=(行数-1)/行数×readSec，而普通播放
     * finishSec=endY/normalPx=endY×readSec/offsetHeight（含 padding/tailRoom）。
     * 两者天然差 9~14%（用户实测「录制光标比正常语速慢约20%」）。
     * 修法：用 gate.normalFinishSec()（主界面真实读完秒）作唯一真源，录制层
     * 「读完 span」的耗时 = span/recBaseSpeedPx，令两者相等 →
     *   recBaseSpeedPx = span / normalFinishSec
     * 这样两种排版下每字耗时一致，字号/PACE 系数变化只在一处校准。
     * 契约：span 用 (行数-1)行高（与 D.scrollEndPx 同源，避免尾部多算一行）。 */
    var recSpan = Math.max(1, lines.length - 1) * lineHeight;
    D.normalFinishSec = 0;
    try { D.normalFinishSec = Math.max(0, Number(gate.normalFinishSec && gate.normalFinishSec()) || 0); } catch (e) {}
    if (D.normalFinishSec > 0) {
      D.recBaseSpeedPx = recSpan / D.normalFinishSec;
    } else {
      // 宿主未提供同源耗时（旧版宿主/测试替身）：回退旧口径，保证不回归。
      D.recBaseSpeedPx = readSec > 0 ? recFullH / readSec : 0;
    }
    lastHlKey = '';
    D.highlightChar = null;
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
      canvasHeight: dispH, textTop: overlayTop,
      // r148：高亮带定位参数（存进诊断对象，renderHighlight 自算，不依赖 start 局部变量）
      padScaled: pad * overlayScale, lineH: Math.max(14, lineHeight * overlayScale),
      boxW: (q.width - pad * 2) * overlayScale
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
    // r148：高亮带定位由 renderHighlight() 统一从 D.overlayRect 读取（见下）。
    // r150：阅读线固定在画布 62% 处；真机 Telegram 头部把面板整体下推，
    // 该点会落到可视区之外——DOM 在位、样式醒目、诊断 highlightVisible=true，
    // 用户却完全看不到。开录时把面板滚到阅读线，让它稳定落在控制区下方。
    ensureReadHeadVisible();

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
        // r152：拆成两个速度，各司其职——
        //  ① finishSpeed：成片判据(offset/finished)，保持生产语义照搬 gate.speedPxPerSec()，
        //     决定"视频录到哪算读完"，绝不能被归一化改动影响（短稿仍按原时长读完）。
        //  ② previewSpeed：预览滚动 + 逐字高亮节奏，用录制排版自己的全文高/同源朗读秒数
        //     作 1× 基准再乘宿主倍率；旧版照搬主界面绝对 px/s 导致光标比正常语速快数倍。
        // 倍率/语音跟随/目标时长仍全部来自宿主 gate，不另起时间轴。
        var finishSpeed = 0;
        try { finishSpeed = Math.max(0, Number(gate.speedPxPerSec()) || 0); } catch (e) { finishSpeed = 0; }
        var previewSpeed = finishSpeed;
        try {
          var ratio = Number(gate.speedRatio && gate.speedRatio()) || 1;
          if (D.recBaseSpeedPx > 0) previewSpeed = D.recBaseSpeedPx * ratio;
        } catch (e) {}
        D.actualSpeedPx = Math.round(previewSpeed * 10000) / 10000;
        if (!D.finished) {
          offset += finishSpeed * dt;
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
        if (previewSpeed > 0 && D.overlayTextRendered) {
          var loopSpan = D.scrollEndPx + (D.lineHeightPx || lineHeight) * 3;
          if (loopSpan <= 0) loopSpan = Math.max(1, lineHeight || 41) * 3;
          // r154：按字符匀速——短行快过、长行放慢，每字停留时间恒定。
          // 与普通播放 paceScaleForHead 同源；空行走廊一步跨完不空等。
          var ps = recPaceScale(previewOffset);
          D.paceScale = Math.round(ps * 1000) / 1000;
          D.lineWeight = (lineChars[Math.min(lineChars.length - 1,
            Math.floor(previewOffset / Math.max(1, lineHeight)))] || []).length;
          previewOffset += previewSpeed * ps * dt;
          var gap = recBlankGapAhead(previewOffset);
          if (gap) {
            previewOffset = gap.skipTo;
            D.blankSkips++;
          }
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
        // r151：高亮是单字块、随滚动相位逐字推进，必须每帧重算（22fps 节流对齐主界面
        // updateReadMark）。只在开录时调一次会让黄块钉死第一个字=用户说的「不工作」。
        if (D.highlightEnabled && now - lastHlMs >= 45) {
          lastHlMs = now;
          renderHighlight();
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
    lastHlMs = 0;
    drawFrame(performance.now());
    // Telegram 头部/面板可能在首帧后才完成布局，再校验一次阅读线是否仍在视口内。
    try {
      requestAnimationFrame(function () {
        if (D.state === 'recording') ensureReadHeadVisible();
      });
    } catch (e) {}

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
    D.recordedSec = 0;
    D.durationFix = null;
    D.state = 'recording';
    if (startBtn) startBtn.disabled = true;
    if (stopBtn) { stopBtn.disabled = false; stopBtn.style.opacity = '1'; }
    if (cancelBtn) cancelBtn.disabled = false;
    renderHighlight();
    renderSpeedUI();
    renderStatus();
  }

  function startFlow(requestTier) {
    if (D.state === 'recording' || D.state === 'saving') return Promise.resolve();
    clearSession();
    requestedTier = requestTier || 'auto';
    setState('requesting');
    // getUserMedia 必须先于任何 await，iOS WKWebView 才认这是用户手势。
    // 竖屏成片就该用竖屏取景源；drawCover() 再做等比裁切，避免拉伸变形。
    // r171：朝向取当前 D.facingMode（默认后置 environment），用户可在详情层翻转。
    var wantFacing = D.facingMode === 'user' ? 'user' : 'environment';
    D.lastVideoFacingMode = wantFacing;
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: wantFacing, width: { ideal: 1080 }, height: { ideal: 1920 } },
      audio: true
    }).then(function (s) {
      stream = s;
      var v = stream.getVideoTracks() || [];
      D.inputTracks = { video: v.length, audio: (stream.getAudioTracks() || []).length };
      return fetchEntitlement();
    }).then(function (ent) {
      var q = applyEntitlement(ent, requestTier);
      if (requestedTier === 'hd' && q.tier !== 'hd') {
        showNotice('block', 'noticeDowngradeForced');
        try { if (typeof gate.toast === 'function') gate.toast(L('toastDowngrade')); } catch (e) {}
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
          if (c !== overlayEl && c !== highlightEl && c.parentNode === liveWrap) liveWrap.removeChild(c);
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
      setError('upload', L('uploadOversize', { mb: (blob.size / 1048576).toFixed(1) }));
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
      try { if (typeof gate.toast === 'function') gate.toast(L('statusSaved')); } catch (e) {}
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
      showNotice('block', 'silentNotice');
    }
    // §8.121：体积逼近上限主动告警——别等上传失败才让用户知道发不出去。
    if (!D.sizeWarned && D.recordedBytes >= UPLOAD_WARN_BYTES) {
      D.sizeWarned = true;
      showNotice('block', 'sizeWarnNotice');
    }
    var remain = MAX_UPLOAD_BYTES - (D.recordedBytes || 0);
    if (remain <= 0) {
      showNotice('block', 'sizeLimitNotice');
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
    flatten: function (buffer) { return flattenFmp4(buffer); },
    // r146：宿主 applyI18n() 切语言后调用；E2E 也可直接切语种验证七语覆盖。
    rerenderI18n: function (lang) {
      if (lang && VIDEO_I18N[lang]) currentLang = lang;
      renderI18n();
      return currentLang;
    },
    lang: function () { return currentLang; },
    openDetail: function () { openDetail(); },
    closeDetail: function () { closeDetail(); },
    // r148：供 E2E/真机自证三功能状态。
    setSpeedRatio: function (r) {
      if (!speedRange) return null;
      speedRange.value = String(r);
      applySpeedFromRange();
      return D.speedRatio;
    },
    toggleHighlight: function () { toggleHighlight(); return D.highlightEnabled; },
    // r171：翻转摄像头——返回切换后的朝向，供 E2E 断言。
    flipCamera: function () { return flipCamera(); },
    facingMode: function () { return D.facingMode; },
    highlightChar: function () { return computeHighlightChar(); },
    renderHighlight: function () { renderHighlight(); return D.highlightChar; },
    renderSpeedUI: function () { renderSpeedUI(); return D.speedRatio; },
    ensureReadHeadVisible: function () { return ensureReadHeadVisible(); }
  };
  try { window[API_KEY] = api; } catch (e) {}

  try { buildUI(); } catch (e) { setError('buildUI', e); }
})();
