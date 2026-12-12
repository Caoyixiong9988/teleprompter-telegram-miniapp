import io

# ---- verify-ios-editor.mjs guards ----
p = 'verify-ios-editor.mjs'
s = io.open(p, encoding='utf-8').read()
old = """check('一百一十六轮免费态目标时长恒 0：冷启动清值、降级清值、UI 不显示稿件估算值', /if \\(!isPro\\(\\)\\) state\\.timedPace = \\{ enabled: false, minutes: 0, multiplier: 1 \\}/.test(html) && /if \\(typeof disableTimedPace === 'function'\\) disableTimedPace\\(\\);/.test(html) && /if \\(homeDur\\) homeDur\\.textContent = !pro \\? zero/.test(html));"""
new = """check('一百一十六轮免费态目标时长恒 0：冷启动清值、降级清值、UI 不显示稿件估算值', /if \\(!isPro\\(\\)\\) state\\.timedPace = \\{ enabled: false, minutes: 0, multiplier: 1 \\}/.test(html) && /if \\(typeof disableTimedPace === 'function'\\) disableTimedPace\\(\\);/.test(html) && /if \\(homeDur\\) homeDur\\.textContent = targetOn \\? targetText : zero/.test(html));
check('一百二十三轮目标时长槽位只显示显式设定：未设定恒 0，正文变化不改目标', /if \\(summary\\) summary\\.textContent = targetOn \\? targetText : zero/.test(html) && /mainBtn\\.title = t\\('timedReadTitle'\\) \\+ ' · ' \\+ \\(targetOn \\? targetText : zero\\)/.test(html) && /if \\(homeDur\\) homeDur\\.textContent = targetOn \\? targetText : zero/.test(html));"""
assert old in s
s = s.replace(old, new)

old = """check('一百二十一轮退款引导七语显式声明「申请≠退款、Stars 未退回」', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>/未退回|暂未退回|NOT returned|not been|noch nicht|non encore|まだ返金されず|아직 환불되지|ещё не возвращены/.test(I18N[l].proRefundGuide))`));"""
new = """check('一百二十三轮退款引导七语显式声明「自动审核、立即退款、立即关 Pro」', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>/自动审核|自动批准|approved automatically|automatisch genehmigt|approbation automatique|自動承認|자동 승인|одобряется автоматически/.test(I18N[l].proRefundGuide) && /立即|immediately|sofort|immédiatement|即時|즉시|сразу/.test(I18N[l].proRefundGuide))`));"""
assert old in s
s = s.replace(old, new)

old = """check('一百一十轮退款真按钮与到期日期入 UI', /id="btnProRefund"[^>]*data-i18n="proRefundCta"/.test(html)"""
new = """check('一百二十三轮免费态 Pro 面板显示「未解锁 Pro 会员」七语齐全', ev(`['zh','en','de','fr','ja','ko','ru'].every(l=>/未解锁|locked|gesperrt|verrouillé|未解除|잠김|не активирована/.test(I18N[l].proStatusOff))`));
check('一百一十轮退款真按钮与到期日期入 UI', /id="btnProRefund"[^>]*data-i18n="proRefundCta"/.test(html)"""
assert old in s
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('guards patched')

# ---- e2e: A101 estimate assertion ----
p = 'e2e/a-layer.spec.mjs'
s = io.open(p, encoding='utf-8').read()
old = """  expect(downgraded.before, '前置对照：Pro 未启用目标时仍展示稿件估算值').not.toBe(zero);"""
new = """  expect(downgraded.before, 'r123：Pro 未启用目标时也只显示 0，不把稿件估算冒充目标').toBe(zero);"""
assert old in s
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('e2e patched')
