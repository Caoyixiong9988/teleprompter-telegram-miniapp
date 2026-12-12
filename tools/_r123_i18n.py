import io

p = 'index.html'
s = io.open(p, encoding='utf-8').read()

# r123: 自动审核退款——所有用户可见文案改为「点一次即退、Stars 立即退回、Pro 立即关闭」。
repls = {
    # zh
    "proStatusOff:\"当前为免费版\"": "proStatusOff:\"未解锁 Pro 会员\"",
    "proRefund:'14 天无理由退款：购买后 14 天内可申请全额退还 Stars。'": "proRefund:'14 天无理由退款：购买后 14 天内点击「立即退款」即自动审核，Stars 当场退回、Pro 立即关闭。'",
    "proRefundCta:'申请退款（14 天内）'": "proRefundCta:'立即退款（14 天内）'",
    "proRefundGuide:'已打开与机器人的聊天，请发送 /paysupport 提交退款申请（提交申请不等于退款：Stars 暂未退回，Pro 仍有效；管理员执行后才会到账）'": "proRefundGuide:'已打开与机器人的聊天，请点击机器人发来的退款按钮（或发送 /paysupport_<订单>）：系统自动审核并立即退还 Stars、关闭 Pro，无需人工审核。'",
    "timedReadHint:\"按目标时长精准计算滚动速度，让整篇讲稿恰好在设定时间内读完；等效速度仅供参考，语音跟随时不生效。\"": "timedReadHint:\"目标时长仅在你点「按目标时长播放」后生效；未设定时显示 0，且不会随正文变化。下方「当前讲稿估算」按 250 字/分（中韩）+ 600 字符/分（拉丁）估算，仅供参考。\"",
    # en
    'proStatusOff:"Free version"': 'proStatusOff:"Pro membership locked"',
    "proRefund:'14-day refund: request a full Stars refund within 14 days of purchase, no reason needed.'": "proRefund:'14-day refund: tap Refund within 14 days of purchase and it is approved automatically - Stars are returned and Pro closes immediately.'",
    "proRefundCta:'Request a refund (within 14 days)'": "proRefundCta:'Refund now (within 14 days)'",
    "proRefundGuide:'Bot chat opened. Send /paysupport to request a refund. NOTE: this only submits a request - Stars are NOT returned yet and Pro stays active until an admin processes it.'": "proRefundGuide:'Bot chat opened. Tap the refund button (or send /paysupport_<order>): it is approved automatically, Stars are returned and Pro closes immediately - no manual review.'",
    'timedReadHint:"Precisely calculates the scroll speed so the whole script finishes exactly at the target time; equivalent speed is indicative only, inactive during voice follow."': 'timedReadHint:"The target applies only after you tap Play at target time. Unset shows 0 and never changes with the text. The Script estimate below uses 250 CJK units/min + 600 Latin chars/min and is indicative only."',
    # de
    "proStatusOff:'Aktuell Gratisversion'": "proStatusOff:'Pro-Mitgliedschaft gesperrt'",
    "proRefund:'14 Tage ohne Begründung: Innerhalb von 14 Tagen nach dem Kauf kannst du alle Stars zurückerstatten lassen.'": "proRefund:'14 Tage ohne Begründung: Innerhalb von 14 Tagen auf Erstatten tippen – automatisch genehmigt, Stars sofort zurück, Pro sofort geschlossen.'",
    "proRefundCta:'Erstattung beantragen (innerhalb 14 Tage)'": "proRefundCta:'Jetzt erstatten (innerhalb 14 Tage)'",
    "proRefundGuide:'Bot-Chat geoeffnet. Sende /paysupport. Hinweis: dies ist nur ein Antrag - Stars wurden noch nicht erstattet, Pro bleibt aktiv.'": "proRefundGuide:'Bot-Chat geöffnet. Tippe auf den Erstattungs-Button (oder sende /paysupport_<Auftrag>): automatisch genehmigt, Stars sofort zurück, Pro sofort geschlossen - keine manuelle Prüfung.'",
    # fr
    "proStatusOff:'Version gratuite actuelle'": "proStatusOff:'Abonnement Pro verrouillé'",
    "proRefund:'14 jours sans justification : dans les 14 jours suivant l’achat, vous pouvez demander le remboursement intégral des Stars.'": "proRefund:'14 jours sans justification : dans les 14 jours, touchez Rembourser – approbation automatique, Stars rendus et Pro fermé immédiatement.'",
    "proRefundCta:'Demander un remboursement (14 jours)'": "proRefundCta:'Rembourser maintenant (14 jours)'",
    "proRefundGuide:'Chat du bot ouvert. Envoyez /paysupport. Attention: simple demande - Stars non encore rembourses, Pro reste actif.'": "proRefundGuide:'Chat du bot ouvert. Touchez le bouton de remboursement (ou envoyez /paysupport_<commande>) : approbation automatique, Stars rendus et Pro fermé immédiatement, sans validation manuelle.'",
    # ja
    'proStatusOff:"無料版"': 'proStatusOff:"Pro 会員は未解除"',
    "proRefund:'14 日間返金保証：購入から 14 日以内であれば理由を問わず全額返金を申請できます。'": "proRefund:'14 日間返金保証：購入から 14 日以内に「返金する」を押すと自動承認され、Stars が即時返金され Pro も即時停止します。'",
    "proRefundCta:'返金を申請する（14日以内）'": "proRefundCta:'今すぐ返金（14日以内）'",
    "proRefundGuide:'ボットとのチャットを開きました。/paysupport を送信してください。注意：これは申請のみで、Stars はまだ返金されず Pro は有効です。'": "proRefundGuide:'ボットのチャットを開きました。返金ボタンを押す（または /paysupport_<注文> を送信）と自動承認され、Stars が即時返金され Pro も即時停止します。手動審査は不要です。'",
    # ko
    'proStatusOff:"무료 버전"': 'proStatusOff:"Pro 멤버십 잠김"',
    "proRefund:'14일 환불 보장: 구매 후 14일 이내에 이유 없이 전액 환불을 요청할 수 있습니다.'": "proRefund:'14일 환불 보장: 구매 후 14일 이내에 환불 버튼을 누르면 자동 승인되어 Stars가 즉시 반환되고 Pro도 즉시 종료됩니다.'",
    "proRefundCta:'환불 신청(14일 이내)'": "proRefundCta:'지금 환불(14일 이내)'",
    "proRefundGuide:'봇 채팅을 열었습니다. /paysupport 를 보내세요. 주의: 신청일 뿐이며 Stars는 아직 환불되지 않았고 Pro는 계속 유효합니다.'": "proRefundGuide:'봇 채팅을 열었습니다. 환불 버튼을 누르거나 /paysupport_<주문> 를 보내면 자동 승인되어 Stars가 즉시 반환되고 Pro도 즉시 종료됩니다. 수동 심사는 필요 없습니다.'",
    # ru
    'proStatusOff:"Бесплатная версия"': 'proStatusOff:"Подписка Pro не активирована"',
    "proRefund:'Возврат в течение 14 дней: полный возврат Stars по запросу, без объяснения причин.'": "proRefund:'Возврат в течение 14 дней: нажмите «Вернуть» — запрос одобряется автоматически, Stars возвращаются и Pro закрывается сразу.'",
    "proRefundCta:'Запросить возврат (в течение 14 дней)'": "proRefundCta:'Вернуть сейчас (14 дней)'",
    "proRefundGuide:'Открыт чат с ботом. Отправьте /paysupport. Внимание: это только запрос - Stars ещё не возвращены, Pro остаётся активным.'": "proRefundGuide:'Открыт чат с ботом. Нажмите кнопку возврата или отправьте /paysupport_<заказ>: запрос одобряется автоматически, Stars возвращаются и Pro закрывается сразу, без ручной проверки.'",
}
for a, b in repls.items():
    assert a in s, 'not found: ' + a[:70]
    s = s.replace(a, b)

# 免责声明里的「申请全额退款」同步为自动退款（仅 zh/en 两行的长串）
s = s.replace('购买后 14 天内可通过 /paysupport 申请全额退款，无需说明理由；同一账号反复申请的可不予受理。',
              '购买后 14 天内可通过 /paysupport 一键自动全额退款，无需说明理由；Stars 当场退回、Pro 立即关闭；重复申请同一订单不予受理。')
s = s.replace('You can request a full refund via /paysupport within 14 days of purchase, no reason needed; repeated requests from the same account may be declined.',
              'You can get a full automatic refund via /paysupport within 14 days of purchase, no reason needed; Stars are returned and Pro closes immediately; repeat requests for the same order are declined.')

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('r123 i18n applied:', len(repls), 'replacements')
