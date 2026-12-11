-- 第一百一十一轮：订单身份 + 退款申请对账迁移（生产 D1 幂等执行）
-- 老表缺列，schema.sql 的 CREATE TABLE IF NOT EXISTS 不会补列，必须显式 ALTER。
-- 只在缺列时执行；重复执行前三条会因列已存在而报错，本脚本按一次性迁移使用。

ALTER TABLE payments_stars ADD COLUMN product_id TEXT;
ALTER TABLE payments_stars ADD COLUMN expires_at INTEGER;

ALTER TABLE refunds ADD COLUMN product_id TEXT;
ALTER TABLE refunds ADD COLUMN payment_created_at INTEGER;
ALTER TABLE refunds ADD COLUMN order_short TEXT;
ALTER TABLE refunds ADD COLUMN source TEXT NOT NULL DEFAULT 'admin';

UPDATE payments_stars
SET product_id = (
      SELECT p.product_id FROM users_pro p
      WHERE p.charge_id = payments_stars.tg_payment_charge_id
    ),
    expires_at = (
      SELECT p.expires_at FROM users_pro p
      WHERE p.charge_id = payments_stars.tg_payment_charge_id
    )
WHERE EXISTS (
  SELECT 1 FROM users_pro p WHERE p.charge_id = payments_stars.tg_payment_charge_id
);

CREATE TABLE IF NOT EXISTS refund_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT    NOT NULL,
  charge_id  TEXT    NOT NULL,
  product_id TEXT,
  source     TEXT    NOT NULL DEFAULT 'bot',
  status     TEXT    NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refund_requests_user ON refund_requests(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_refund_requests_charge ON refund_requests(charge_id);
