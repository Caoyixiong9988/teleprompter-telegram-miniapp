import io
p = 'p7-compliance/test-http-endpoints.mjs'
s = io.open(p, encoding='utf-8').read()

addition = r'''

// ═══ 一百二十二轮：反馈带合法 initData → reports.user_id 非空 ═══
test('B12) /compliance/report 带合法 initData 时 user_id 落库（客服可定位收件人）', async () => {
  // 用与 shared/verify.js 相同的 HMAC 规则构造合法 initData
  const enc = new TextEncoder();
  const token = 'TEST_BOT_TOKEN:abc';
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: 9283848039, first_name: 'Tester' }),
  });
  const keys = Array.from(params.keys()).sort();
  const check = keys.map((k) => k + '=' + params.get(k)).join('\n');
  const secretKey = await crypto.subtle.importKey('raw', enc.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = new Uint8Array(await crypto.subtle.sign('HMAC', secretKey, enc.encode(token)));
  const signKey = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', signKey, enc.encode(check)));
  const hash = Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
  params.set('hash', hash);
  const initData = params.toString();

  const DB2 = makeReportsDB();
  const ENV2 = { DB: DB2, BOT_TOKEN: token, ADMIN_SECRET: 'test-admin' };
  const r = await worker.fetch(new Request(BASE + '/compliance/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'feedback', detail: '真机反馈', initData }),
  }), ENV2, {});
  assert.equal(r.status, 200);
  const row = DB2._rows[DB2._rows.length - 1];
  const paramsRow = row.params;
  assert.equal(paramsRow[0], 'feedback');
  assert.equal(paramsRow[2], '真机反馈');
  assert.equal(paramsRow[3], '9283848039', '合法 initData 必须落 user_id，否则客服无法回复');
  assert.equal(paramsRow[4], 'pending');
});
'''

assert 'B12)' not in s
s = s + addition
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('appended B12')
