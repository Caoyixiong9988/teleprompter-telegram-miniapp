import json
import re
from pathlib import Path

p = Path('index.html')
s = p.read_text(encoding='utf-8', newline='')
nl = '\r\n' if '\r\n' in s else '\n'

translations = [
    ('zh', '订阅成功', '你的 {plan} 已生效，Pro 权益现已解锁。', '有效期至 {date}。', '开始使用',
     '当前已解锁 Pro。若要更换套餐，请先申请退款退订现有套餐，再购买其它套餐。'),
    ('en', 'Subscription active', 'Your {plan} is now active and Pro benefits are unlocked.', 'Valid until {date}.', 'Start using',
     'Pro is already active. To switch plans, refund your current subscription first, then buy another plan.'),
    ('de', 'Abonnement aktiv', 'Dein {plan} ist jetzt aktiv und die Pro-Vorteile sind freigeschaltet.', 'Gültig bis {date}.', 'Loslegen',
     'Pro ist bereits aktiv. Um den Tarif zu wechseln, lasse dir zuerst das aktuelle Abonnement erstatten und kaufe danach einen anderen Tarif.'),
    ('fr', 'Abonnement activé', 'Votre {plan} est actif et les avantages Pro sont débloqués.', "Valable jusqu'au {date}.", 'Commencer',
     "Pro est déjà actif. Pour changer de formule, demandez d'abord le remboursement de votre abonnement actuel, puis achetez une autre formule."),
    ('ja', '購入完了', '{plan} が有効になり、Pro 特典が解除されました。', '有効期限は {date} です。', '使い始める',
     'Pro は既に有効です。プランを変更するには、現在のサブスクリプションを返金してから別のプランを購入してください。'),
    ('ko', '구독 완료', '{plan} 이(가) 활성화되어 Pro 혜택이 열렸습니다.', '유효 기간은 {date} 입니다.', '시작하기',
     'Pro가 이미 활성화되어 있습니다. 요금제를 변경하려면 현재 구독을 환불한 뒤 다른 요금제를 구매하세요.'),
    ('ru', 'Подписка активна', 'Ваш {plan} активирован, преимущества Pro разблокированы.', 'Действует до {date}.', 'Начать',
     'Pro уже активен. Чтобы сменить тариф, сначала оформите возврат текущей подписки, затем купите другой тариф.'),
]

pat = re.compile(r'(?m)^(\s*)paySuccess:.*$')
matches = list(pat.finditer(s))
assert len(matches) == 7, 'expected 7 paySuccess lines, got %d' % len(matches)

inserts = []
for m, (lang, title, body, expiry, ok, hint) in zip(matches, translations):
    indent = m.group(1)
    q = lambda v: json.dumps(v, ensure_ascii=False)
    keys = [
        ('paySuccessTitle', title),
        ('paySuccessBody', body),
        ('paySuccessExpiry', expiry),
        ('paySuccessOk', ok),
        ('proSwitchPlanHint', hint),
    ]
    inserts.append(nl + nl.join(indent + k + ':' + q(v) + ',' for k, v in keys))

out = []
last = 0
for m, ins in zip(matches, inserts):
    eol = s.find(nl, m.end())
    if eol < 0:
        eol = len(s)
    out.append(s[last:eol])
    out.append(ins)
    last = eol
out.append(s[last:])
p.write_text(''.join(out), encoding='utf-8', newline='')
print('inserted %d language blocks' % len(matches))
