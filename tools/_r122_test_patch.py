import io
p = 'p3-payments/test-refund.mjs'
s = io.open(p, encoding='utf-8').read()

old = """let refundApiCalls = [];
let refundApiResponse = { ok: true, result: true };
let refundApiThrows = false;
"""
new = """let refundApiCalls = [];
let refundApiResponse = { ok: true, result: true };
let refundApiThrows = false;
let replyApiCalls = [];
let replyApiResponse = { ok: true, result: { message_id: 9001 } };
let replyApiThrows = false;
"""
assert old in s
s = s.replace(old, new)

old = """    if (typeof url === 'string' && url.includes('createInvoiceLink')) {
      return { ok: true, json: async () => ({ ok: true, result: 'https://t.me/invoice/FAKE' }) };
    }
"""
new = """    if (typeof url === 'string' && url.includes('createInvoiceLink')) {
      return { ok: true, json: async () => ({ ok: true, result: 'https://t.me/invoice/FAKE' }) };
    }
    if (typeof url === 'string' && url.includes('sendMessage')) {
      replyApiCalls.push({ url, body: JSON.parse(opts.body) });
      if (replyApiThrows) throw new Error('send network down');
      return { ok: true, json: async () => replyApiResponse };
    }
"""
assert old in s
s = s.replace(old, new)

old = """function resetApi() {
  refundApiCalls = [];
  refundApiResponse = { ok: true, result: true };
  refundApiThrows = false;
}
"""
new = """function resetApi() {
  refundApiCalls = [];
  refundApiResponse = { ok: true, result: true };
  refundApiThrows = false;
  replyApiCalls = [];
  replyApiResponse = { ok: true, result: { message_id: 9001 } };
  replyApiThrows = false;
}
"""
assert old in s
s = s.replace(old, new)

old = """  const adjustments = [];       // r120：期限调整审计
  const ledger = [];
"""
new = """  const adjustments = [];       // r120：期限调整审计
  const reports = new Map();    // r122：反馈工单
  const ledger = [];
"""
assert old in s
s = s.replace(old, new)

old = """    } else if (sql.includes('INSERT INTO subscription_adjustments')) {"""
new = """    } else if (sql.includes('INSERT INTO reports')) {
      const [type, targetId, detail, userId, status, createdAt] = p;
      const id = reports.size + 1;
      reports.set(id, { id, type, target_id: targetId, detail, user_id: userId,
        status: status || 'pending', created_at: createdAt });
      r.changes = 1;
    } else if (sql.includes('UPDATE reports SET status')) {
      const [status, id] = p;
      const row = reports.get(Number(id));
      if (row) { row.status = status; r.changes = 1; } else { r.changes = 0; }
    } else if (sql.includes('INSERT INTO subscription_adjustments')) {"""
assert old in s
s = s.replace(old, new)

old = """    } else if (sql.includes('FROM subscription_adjustments')) {"""
new = """    } else if (sql.includes('FROM reports WHERE id')) {
      const row = reports.get(Number(p[0]));
      r.row = row ? { ...row } : null;
    } else if (sql.includes('COUNT(*) AS c FROM reports')) {
      const status = p[0] || '';
      r.row = { c: [...reports.values()].filter((x) => !status || x.status === status).length };
    } else if (sql.includes('FROM reports')) {
      const status = p[0] || '';
      const limit = p[p.length - 2];
      const offset = p[p.length - 1];
      r.results = [...reports.values()].filter((x) => !status || x.status === status)
        .sort((a, b) => b.created_at - a.created_at || b.id - a.id)
        .slice(offset, offset + limit);
    } else if (sql.includes('FROM subscription_adjustments')) {"""
assert old in s
s = s.replace(old, new)

old = """      pro: structuredClone(pro), refunds: structuredClone(refunds),
      adjustments: structuredClone(adjustments),
"""
new = """      pro: structuredClone(pro), refunds: structuredClone(refunds),
      adjustments: structuredClone(adjustments), reports: structuredClone(reports),
"""
assert old in s
s = s.replace(old, new)

old = """    payments.clear(); users.clear(); pro.clear(); refunds.clear(); adjustments.length = 0; ledger.length = 0;
"""
new = """    payments.clear(); users.clear(); pro.clear(); refunds.clear(); adjustments.length = 0; ledger.length = 0; reports.clear();
"""
assert old in s
s = s.replace(old, new)

old = """    for (const [k, v] of s.refunds) refunds.set(k, v);
    for (const v of s.ledger) ledger.push(v);
"""
new = """    for (const [k, v] of s.refunds) refunds.set(k, v);
    for (const [k, v] of s.reports) reports.set(k, v);
    for (const v of s.ledger) ledger.push(v);
"""
assert old in s
s = s.replace(old, new)

old = """    adjustments: () => structuredClone(adjustments),
  };
"""
new = """    adjustments: () => structuredClone(adjustments),
    report: (id) => reports.get(Number(id)) || null,
    setReport: (id, row) => { reports.set(Number(id), { id: Number(id), type: 'feedback',
      target_id: null, detail: '测试反馈', user_id: null, status: 'pending',
      created_at: Date.now(), ...row }); },
  };
"""
assert old in s
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('test-refund mock patched')
