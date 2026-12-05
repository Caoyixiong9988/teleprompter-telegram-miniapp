/**
 * asr.js — 云端语音转写（C 方案，仅 Telegram Mini App）
 *
 * 背景：Telegram iOS 内置浏览器是 WKWebView，没有 Web Speech API
 * （Safari iOS 至今不支持 SpeechRecognition），但 iOS 14.2+ 已开放
 * WKWebView 的 getUserMedia —— 可以录音，只是不能本地识别。
 * 本模块接收前端 MediaRecorder 录出的音频分片（base64），交给 Workers AI
 * 的 Whisper large-v3-turbo 转写，返回文本；前端把文本喂给 voiceOnResult
 * 的锚定链路，复用已有的进度/语速/完成判定。
 *
 * 设计约束（数据/隐私/成本）：
 *   - 必须 initData 验签：只服务 Telegram Mini App 真实用户，防刷 AI 额度
 *   - 单片音频上限 320KB base64（约 10 秒 16kHz 单声道 opus），总时长上限由前端控制
 *   - 每用户每分钟最多 20 次转写（前端 1.2s 首片 + 4s 常规片 ≈ 15 片/分钟，留余量），超出 429
 *   - 不落盘、不缓存音频；转写结果只回传当次请求
 */

import { verifyInitData, getUserIdFromInitData } from './verify.js';

const MAX_AUDIO_B64 = 340 * 1024;     // base64 字符数上限
const RATE_WINDOW_MS = 60 * 1000;
/* ★ 2026-12-03 真机第二十轮：原值 12 与前端切片节奏不匹配 —— 首片 1.2s +
   常规 4s 意味着 60s 内约 15 片（12/60s 在第 48 秒就撞限流），且滑动窗口跨多次
   测试累积，用户第二三次刚开始即 429 → 前端旧版把单片失败当会话失败，直接踢回
   「未开始」菜单（真机录屏 72s 的「云端语音连接失败」）。这里放宽到 20 留 1.3× 余量，
   前端同时改为「可恢复失败不打断会话」双保险。 */
const RATE_MAX = 20;                   // 每窗口最多请求数（对齐 4s 切片 ≈ 15 片/分钟）
/* ★ 2026-12-05 真机第三十三轮（第一次启动仍慢）：
   诊断行实测「首片 1372ms → 锚点 2741ms」，Whisper 往返约 1.37 秒，且**只有第一次**这么慢
   —— 首次请求要付 Cloudflare Worker isolate 冷启动 + Workers AI Whisper 模型加载的代价，
   第二次起同一 isolate 与模型都是热的。
   前端在打开语音面板时就发一个 warm 请求把这层冷启动代价提前付掉；warm 走【独立配额】，
   绝不占用正常转写的 20 次/60s 额度（否则预热会把真实切片挤进 429）。 */
const WARM_MAX = 6;                    // 预热请求独立配额（每窗口）
const WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';

// 进程内滑动窗口限流（Worker 单实例有效；跨实例为软限制，足以防误刷）
const rateBuckets = new Map();
function rateCheck(key, now, max = RATE_MAX) {
  const arr = (rateBuckets.get(key) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (arr.length >= max) {
    rateBuckets.set(key, arr);
    return false;
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) rateBuckets.delete(k);
  }
  return true;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' }
  });
}

/** 把 base64 音频解码为 ArrayBuffer（兼容无 atob 的 Workers 环境） */
function decodeBase64(b64) {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  throw new Error('base64_unavailable');
}

/**
 * 处理 /asr 请求。
 * POST body: { initData, audio: "<base64 opus/webm/wav>", lang?: "zh" }
 * 返回: { ok, text, lang }
 */
export async function handleAsr(request, env) {
  if (request.method !== 'POST') return json({ ok: false, reason: 'method_not_post' }, 405);
  if (!env || !env.AI) return json({ ok: false, reason: 'ai_not_configured' }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, reason: 'bad_body' }, 400); }

  const initData = typeof body.initData === 'string' ? body.initData : '';
  const audio = typeof body.audio === 'string' ? body.audio : '';
  const lang = typeof body.lang === 'string' ? body.lang.slice(0, 16) : '';
  /* ★ 三十三轮：warm 请求只为把 isolate + Whisper 模型跑热，文本一律丢弃不外泄。
     仍然必须验签 + 限流（独立配额），否则匿名可借 warm 无限刷 AI 额度。 */
  const warm = body.warm === true;

  if (!initData) return json({ ok: false, reason: 'initData_required' }, 401);
  if (!audio) return json({ ok: false, reason: 'audio_required' }, 400);
  if (audio.length > MAX_AUDIO_B64) return json({ ok: false, reason: 'audio_too_large' }, 413);

  // 验签：失败一律拒绝，杜绝匿名刷 AI 额度
  let v;
  try { v = await verifyInitData(initData, env.BOT_TOKEN); }
  catch { v = { valid: false }; }
  if (!v.valid) return json({ ok: false, reason: 'invalid_init_data' }, 403);

  const uid = getUserIdFromInitData(initData) || 'anon';
  // warm 走独立桶：预热绝不能把真实切片的额度挤掉
  const bucket = warm ? 'warm:' + uid : uid;
  if (!rateCheck(bucket, Date.now(), warm ? WARM_MAX : RATE_MAX)) {
    return json({ ok: false, reason: 'rate_limited' }, 429);
  }

  // 解码后交给 Whisper。Whisper 接受 base64 字符串（AI binding 约定），
  // 这里仍解码一次做长度/格式基本校验，避免无效 payload 消耗 neurons。
  let bytes;
  try { bytes = decodeBase64(audio); }
  catch { return json({ ok: false, reason: 'bad_audio_encoding' }, 400); }
  if (!bytes || bytes.byteLength < 100) return json({ ok: false, reason: 'audio_too_short' }, 400);

  try {
    const input = { audio };
    if (lang) input.language = lang;
    const result = await env.AI.run(WHISPER_MODEL, input);
    if (warm) return json({ ok: true, warm: true, text: '', lang: '' });
    const text = String((result && (result.text || result.transcription)) || '').trim();
    const detected = String((result && result.transcription_info && result.transcription_info.language) || lang || '');
    return json({ ok: true, text, lang: detected });
  } catch (e) {
    if (warm) return json({ ok: true, warm: true, text: '', lang: '' });
    return json({ ok: false, reason: 'asr_failed', detail: String((e && e.message) || e).slice(0, 200) }, 502);
  }
}

export const _internal = { rateCheck, decodeBase64, MAX_AUDIO_B64, WHISPER_MODEL, RATE_MAX, WARM_MAX, RATE_WINDOW_MS };
