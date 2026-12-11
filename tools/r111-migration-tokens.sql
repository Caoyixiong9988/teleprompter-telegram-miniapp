-- 第一百一十一轮补迁移：退款深链短 token（ Telegram start 参数 ≤64 字符）
CREATE TABLE IF NOT EXISTS refund_link_tokens (
  token      TEXT    PRIMARY KEY,
  user_id    TEXT    NOT NULL,
  charge_id  TEXT    NOT NULL,
  product_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refund_link_tokens_user ON refund_link_tokens(user_id, charge_id);
