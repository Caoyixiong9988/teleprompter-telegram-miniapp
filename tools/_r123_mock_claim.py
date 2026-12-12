import io

# test-payments.mjs variant: no else on changes=0
p = 'p3-payments/test-payments.mjs'
s = io.open(p, encoding='utf-8').read()
old = """    } else if (sql.includes("UPDATE payments_stars SET status = 'refunded'")) {
      const row = payments.get(p[0]);
      if (row) { row.status = 'refunded'; r.changes = 1; }
"""
new = """    } else if (sql.includes("UPDATE payments_stars SET status = 'refunding'")) {
      // r123: 自动退款原子占位，仅 completed → refunding 抢到才算成功
      const row = payments.get(String(p[0]));
      if (row && row.status === 'completed') { row.status = 'refunding'; r.changes = 1; }
      else { r.changes = 0; }
    } else if (sql.includes("UPDATE payments_stars SET status = 'completed'")) {
      // r123: Bot API 失败归还占位
      const row = payments.get(String(p[0]));
      if (row && row.status === 'refunding') { row.status = 'completed'; r.changes = 1; }
      else { r.changes = 0; }
    } else if (sql.includes("UPDATE payments_stars SET status = 'refunded'")) {
      const row = payments.get(p[0]);
      if (row) { row.status = 'refunded'; r.changes = 1; }
"""
assert old in s, p
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('patched', p)

# test-refund.mjs variant: else { r.changes = 0; }
p = 'p3-payments/test-refund.mjs'
s = io.open(p, encoding='utf-8').read()
old = """    } else if (sql.includes("UPDATE payments_stars SET status = 'refunded'")) {
      const row = payments.get(p[0]);
      if (row) { row.status = 'refunded'; r.changes = 1; } else { r.changes = 0; }
"""
new = """    } else if (sql.includes("UPDATE payments_stars SET status = 'refunding'")) {
      // r123: 自动退款原子占位，仅 completed → refunding 抢到才算成功
      const row = payments.get(String(p[0]));
      if (row && row.status === 'completed') { row.status = 'refunding'; r.changes = 1; }
      else { r.changes = 0; }
    } else if (sql.includes("UPDATE payments_stars SET status = 'completed'")) {
      // r123: Bot API 失败归还占位
      const row = payments.get(String(p[0]));
      if (row && row.status === 'refunding') { row.status = 'completed'; r.changes = 1; }
      else { r.changes = 0; }
    } else if (sql.includes("UPDATE payments_stars SET status = 'refunded'")) {
      const row = payments.get(p[0]);
      if (row) { row.status = 'refunded'; r.changes = 1; } else { r.changes = 0; }
"""
assert old in s, p
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('patched', p)
