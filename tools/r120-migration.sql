-- r120：后台「手动调整订购期限」审计表（幂等，可重复执行）
-- 生产执行：
--   CLOUDFLARE_API_TOKEN="$(cat /c/Users/maste/.workbuddy/cf-api-token.txt)" \
--     ./node_modules/.bin/wrangler.cmd d1 execute teleprompter-credits --remote --file=./tools/r120-migration.sql
CREATE TABLE IF NOT EXISTS subscription_adjustments (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         TEXT    NOT NULL,
  charge_id       TEXT,
  product_id      TEXT,
  old_expires_at  INTEGER,
  new_expires_at  INTEGER NOT NULL,
  reason          TEXT    NOT NULL,
  actor           TEXT    NOT NULL DEFAULT 'admin',
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sub_adjustments_user ON subscription_adjustments(user_id, id DESC);
