import io
p = 'p3-payments/test-refund.mjs'
s = io.open(p, encoding='utf-8').read()

addition = r'''

// ═══ 一百二十二轮：反馈工单（B）+ 客服回复（C）══════════════════

function getAdmin(url, secret = ADMIN_SECRET) {
  return worker.fetch(new Request('https://x' + url, {
    headers: { 'x-admin-secret': secret },
  }), envForAdmin);
}
let envForAdmin = null;

function postAdmin(path, body, secret = ADMIN_SECRET) {
  return worker.fetch(new Request('https://x' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-secret': secret },
    body: JSON.stringify(body),
  }), envForAdmin);
}

test('22) /admin/reports 门禁、过滤、分页与字段完整', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  assert.equal((await worker.fetch(new Request('https://x/admin/reports'), envForAdmin)).status, 403);
  assert.equal((await getAdmin('/admin/reports?status=bogus')).status, 400);

  db.setReport(1, { type: 'feedback', detail: '第一条', user_id: '9283848039', status: 'pending', created_at: 1000 });
  db.setReport(2, { type: 'abuse', detail: '第二条', user_id: null, status: 'resolved', created_at: 2000 });
  db.setReport(3, { type: 'feedback', detail: '第三条', user_id: '11111', status: 'pending', created_at: 3000 });

  const all = await (await getAdmin('/admin/reports')).json();
  assert.equal(all.ok, true);
  assert.equal(all.total, 3);
  assert.equal(all.items.length, 3);
  assert.equal(all.items[0].id, 3, '按创建时间倒序');
  assert.equal(all.items[0].userId, '11111');
  assert.equal(all.items[2].userId, '', '匿名反馈 userId 为空字符串，不是 NULL');

  const pending = await (await getAdmin('/admin/reports?status=pending&limit=1&offset=0')).json();
  assert.equal(pending.total, 2);
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].detail, '第三条');
  const page2 = await (await getAdmin('/admin/reports?status=pending&limit=1&offset=1')).json();
  assert.equal(page2.items[0].detail, '第一条');

  const page = await (await getAdmin('/admin')).text().catch(() => '');
  envForAdmin = null;
});

test('23) /admin/reports/status 门禁、参数校验与状态流转', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  db.setReport(1, { status: 'pending', user_id: '9283848039' });

  assert.equal((await postAdmin('/admin/reports/status', { id: 1, status: 'reviewed' }, 'bad-secret')).status, 403);
  let r = await postAdmin('/admin/reports/status', { id: 0, status: 'reviewed' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_id');
  r = await postAdmin('/admin/reports/status', { id: 1, status: 'bogus' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_status');
  r = await postAdmin('/admin/reports/status', { id: 999, status: 'reviewed' });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'report_not_found');
  assert.equal(db.report(1).status, 'pending', '所有拒绝路径不得改状态');

  r = await postAdmin('/admin/reports/status', { id: 1, status: 'reviewed' });
  assert.equal(r.status, 200);
  assert.equal(db.report(1).status, 'reviewed');
  envForAdmin = null;
});

test('24) /admin/reply 必须 Bot 成功才标 resolved；失败保留状态', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  resetApi();
  db.setReport(1, { status: 'pending', user_id: '9283848039' });
  db.setReport(2, { status: 'pending', user_id: null });

  assert.equal((await postAdmin('/admin/reply', { reportId: 1, text: '已收到', confirm: true }, 'bad-secret')).status, 403);
  let r = await postAdmin('/admin/reply', { reportId: 1, text: '   ', confirm: true });
  assert.equal((await r.json()).error, 'invalid_text');
  r = await postAdmin('/admin/reply', { reportId: 1, text: '已收到' });
  assert.equal((await r.json()).error, 'confirm_required');
  r = await postAdmin('/admin/reply', { reportId: 1, text: '已收到', confirm: true });
  assert.equal((await r.json()).error, 'invalid_user_id', '过长文本与非法 userId 都要拒绝');
  r = await postAdmin('/admin/reply', { reportId: 2, text: '已收到', confirm: true });
  assert.equal((await r.json()).error, 'report_has_no_user');

  replyApiResponse = { ok: false, description: 'chat_not_found' };
  r = await postAdmin('/admin/reply', { reportId: 1, text: '已收到', confirm: true });
  assert.equal(r.status, 502);
  assert.equal((await r.json()).error, 'send_failed');
  assert.equal(db.report(1).status, 'pending', '发送失败绝不标 resolved');

  replyApiResponse = { ok: true, result: { message_id: 9001 } };
  r = await postAdmin('/admin/reply', { reportId: 1, text: '已收到反馈', confirm: true });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.userId, '9283848039');
  assert.equal(d.resolved, true);
  assert.equal(d.messageId, 9001);
  assert.equal(db.report(1).status, 'resolved');
  assert.equal(replyApiCalls.length, 2, '失败与成功各调用一次 sendMessage');
  assert.equal(replyApiCalls[1].body.chat_id, 9283848039);
  assert.equal(replyApiCalls[1].body.text, '已收到反馈');
  envForAdmin = null;
});

test('25) /admin 页面含反馈工单表、状态按钮、回复按钮与 /api 前缀兼容', async () => {
  const db = makeRefundDB();
  envForAdmin = envWith(db);
  db.setReport(1, { status: 'pending', user_id: '9283848039' });
  const html = await (await getAdmin('/admin')).text();
  assert.ok(html.includes('id="reportTable"') && html.includes('用户反馈 / 举报工单'));
  assert.ok(html.includes('button class="rst"') && html.includes('button class="rpl"'));
  assert.ok(html.includes('/admin/reports/status') && html.includes('/admin/reply'));
  assert.ok(html.includes("var API = location.pathname.indexOf('/api/') === 0 ? '/api' : ''"),
    '后台按钮必须兼容 Pages /api/admin 入口');
  assert.equal((await worker.fetch(new Request('https://x/admin/reports'), envForAdmin)).status, 403);
  envForAdmin = null;
});
'''

assert "一百二十二轮" not in s
s = s + addition
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('appended r122 tests')
