import io

p = 'index.html'
s = io.open(p, encoding='utf-8').read()
repls = [
    ("proRefundGuide:'已打开与机器人的聊天，请发送 /paysupport 提交退款申请'",
     "proRefundGuide:'已打开与机器人的聊天，请发送 /paysupport 提交退款申请（提交申请不等于退款：Stars 暂未退回，Pro 仍有效；管理员执行后才会到账）'"),
    ("proRefundGuide:'Bot chat opened. Send /paysupport to request a full Stars refund.'",
     "proRefundGuide:'Bot chat opened. Send /paysupport to request a refund. NOTE: this only submits a request - Stars are NOT returned yet and Pro stays active until an admin processes it.'"),
    ("proRefundGuide:'Bot-Chat geoeffnet. Sende /paysupport, um eine volle Stars-Erstattung zu beantragen.'",
     "proRefundGuide:'Bot-Chat geoeffnet. Sende /paysupport. Hinweis: dies ist nur ein Antrag - Stars wurden noch nicht erstattet, Pro bleibt aktiv.'"),
    ("proRefundGuide:'Chat du bot ouvert. Envoyez /paysupport pour demander le remboursement integral des Stars.'",
     "proRefundGuide:'Chat du bot ouvert. Envoyez /paysupport. Attention: simple demande - Stars non encore rembourses, Pro reste actif.'"),
    ("proRefundGuide:'ボットとのチャットを開きました。/paysupport を送信して返金を申請してください。'",
     "proRefundGuide:'ボットとのチャットを開きました。/paysupport を送信してください。注意：これは申請のみで、Stars はまだ返金されず Pro は有効です。'"),
    ("proRefundGuide:'봇 채팅을 열었습니다. /paysupport 를 보내 Star 전액 환불을 신청하세요.'",
     "proRefundGuide:'봇 채팅을 열었습니다. /paysupport 를 보내세요. 주의: 신청일 뿐이며 Stars는 아직 환불되지 않았고 Pro는 계속 유효합니다.'"),
    ("proRefundGuide:'Открыт чат с ботом. Отправьте /paysupport, чтобы запросить полный возврат Stars.'",
     "proRefundGuide:'Открыт чат с ботом. Отправьте /paysupport. Внимание: это только запрос - Stars ещё не возвращены, Pro остаётся активным.'"),
]
for old, new in repls:
    assert old in s, 'not found: ' + old[:60]
    s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('i18n proRefundGuide updated in 7 languages')
