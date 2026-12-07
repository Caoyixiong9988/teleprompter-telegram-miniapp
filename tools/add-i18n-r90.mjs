// 九十轮：批量补 7 语言 i18n 键 + 更新 remoteTokenHint
import fs from 'fs';
const p = 'index.html';
let s = fs.readFileSync(p, 'utf8');

const packs = {
  zh: {
    q: '"',
    keys: {
      remoteLive: '遥控进行中 · 另一台设备正在控制本机',
      remotePeerOnline: '播放端在线',
      remotePeerOffline: '播放端离线 · 指令不会被执行',
      remotePeerPlaying: ' · 播放中',
      remotePeerPaused: ' · 已暂停',
      remotePeerOfflineWarn: '播放端不在线，指令暂时没人执行',
      remoteNoSession: '当前没有遥控会话',
      remoteStopped: '遥控已停止',
    },
    hint: '复制上面的链接，在另一台设备的浏览器里打开即可遥控本机。',
  },
  en: {
    q: '"',
    keys: {
      remoteLive: 'Remote active · another device controls this prompter',
      remotePeerOnline: 'Player online',
      remotePeerOffline: 'Player offline · commands will not run',
      remotePeerPlaying: ' · playing',
      remotePeerPaused: ' · paused',
      remotePeerOfflineWarn: 'The player is offline, so the command was not applied',
      remoteNoSession: 'No remote session',
      remoteStopped: 'Remote stopped',
    },
    hint: 'Copy the link above and open it in a browser on the other device to control this prompter.',
  },
  de: {
    q: "'",
    keys: {
      remoteLive: 'Fernsteuerung aktiv · ein anderes Gerät steuert diese Vorlesung',
      remotePeerOnline: 'Abspielender online',
      remotePeerOffline: 'Abspielender offline · Befehle werden nicht ausgeführt',
      remotePeerPlaying: ' · spielt',
      remotePeerPaused: ' · pausiert',
      remotePeerOfflineWarn: 'Der Abspielende ist offline, der Befehl wurde nicht ausgeführt',
      remoteNoSession: 'Keine Fernsteuerungssitzung',
      remoteStopped: 'Fernsteuerung beendet',
    },
    hint: 'Kopiere den Link oben und öffne ihn im Browser des anderen Geräts, um diese Vorlesung zu steuern.',
  },
  fr: {
    q: '"',
    keys: {
      remoteLive: 'Télécommande active · un autre appareil pilote cette lecture',
      remotePeerOnline: 'Lecteur en ligne',
      remotePeerOffline: 'Lecteur hors ligne · les commandes ne seront pas exécutées',
      remotePeerPlaying: ' · en lecture',
      remotePeerPaused: ' · en pause',
      remotePeerOfflineWarn: "Le lecteur est hors ligne, la commande n'a pas été appliquée",
      remoteNoSession: 'Aucune session de télécommande',
      remoteStopped: 'Télécommande arrêtée',
    },
    hint: "Copiez le lien ci-dessus et ouvrez-le dans le navigateur de l'autre appareil pour piloter cette lecture.",
  },
  ja: {
    q: '"',
    keys: {
      remoteLive: 'リモート稼働中・別の端末が本機を操作しています',
      remotePeerOnline: '再生側がオンライン',
      remotePeerOffline: '再生側がオフライン・コマンドは実行されません',
      remotePeerPlaying: '・再生中',
      remotePeerPaused: '・一時停止中',
      remotePeerOfflineWarn: '再生側がオフラインのため、コマンドは実行されていません',
      remoteNoSession: 'リモートセッションがありません',
      remoteStopped: 'リモートを停止しました',
    },
    hint: '上のリンクをコピーして、別の端末のブラウザで開くと本機を操作できます。',
  },
  ko: {
    q: '"',
    keys: {
      remoteLive: '원격 활성 · 다른 기기가 본 기기를 조종 중',
      remotePeerOnline: '재생 기기 온라인',
      remotePeerOffline: '재생 기기 오프라인 · 명령이 실행되지 않습니다',
      remotePeerPlaying: ' · 재생 중',
      remotePeerPaused: ' · 일시정지',
      remotePeerOfflineWarn: '재생 기기가 오프라인이라 명령이 실행되지 않았습니다',
      remoteNoSession: '원격 세션이 없습니다',
      remoteStopped: '원격을 중지했습니다',
    },
    hint: '위 링크를 복사해 다른 기기의 브라우저에서 열면 본 기기를 조종할 수 있습니다.',
  },
  ru: {
    q: '"',
    keys: {
      remoteLive: 'Удалённое активно · другое устройство управляет этой подсказкой',
      remotePeerOnline: 'Проигрыватель в сети',
      remotePeerOffline: 'Проигрыватель не в сети · команды не выполняются',
      remotePeerPlaying: ' · воспроизведение',
      remotePeerPaused: ' · пауза',
      remotePeerOfflineWarn: 'Проигрыватель не в сети, команда не выполнена',
      remoteNoSession: 'Нет сеанса удалённого управления',
      remoteStopped: 'Удалённое управление остановлено',
    },
    hint: 'Скопируйте ссылку выше и откройте её в браузере другого устройства, чтобы управлять этой подсказкой.',
  },
};

// 按 remoteStopSent 行定位（每种语言一处），在其后插入新键
const anchorRe = /^(\s*)remoteStopSent:(['"])(.*?)\2,\s*$/gm;
let count = 0;
s = s.replace(anchorRe, (m, indent, q2) => {
  const pack = Object.values(packs)[count] || null;
  count++;
  const lines = Object.entries(pack.keys).map(([k, v]) => `${indent}${k}:${pack.q}${v}${pack.q},`);
  return m + '\n' + lines.join('\n');
});
if (count !== 7) { console.error('锚点数异常', count); process.exit(1); }

// 更新 remoteTokenHint（按出现顺序对应 7 语言）
let h = 0;
const order = ['zh', 'en', 'de', 'fr', 'ja', 'ko', 'ru'];
s = s.replace(/^(\s*)remoteTokenHint:(['"])(.*?)\2,\s*$/gm, (m, indent, q2) => {
  const pack = packs[order[h]]; h++;
  return `${indent}remoteTokenHint:${q2}${pack.hint}${q2},`;
});
if (h !== 7) { console.error('hint 数异常', h); process.exit(1); }

fs.writeFileSync(p, s);
console.log('done: 插入', count, '组；hint', h, '组');
