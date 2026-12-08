-- 0051: crowdfunding campaigns (docs/ROADMAP_BENEFIT_MODE.md, R13).
--
-- campaigns — one row per edition. At most one is open at a time (by its dates);
--   closed ones stay readable for good: their page, counter and wall are the
--   year's archive. `texts` is JSON per locale ({"en": {"name", "intro", ...}});
--   `milestones` is JSON [{"amountCents", "text": {"en", "it"}}]. The goal is
--   optional and stays private until goal_public = 1. desk_pin_hash is the PBKDF2
--   hash of the voucher desk's PIN (features/auth/password.ts), never the PIN.
--   voucher_image_key is the picture every voucher shows (Monopolele: the mockup
--   of the two donor pins); a usage of a Media row, like a product image.
-- campaign_levels — which products of the campaign's category are levels, and
--   for whom: 'individual' or 'company' (separate products, owner 2026-12-08).
--   The threshold is the product's own minimum price. `entitlements` is JSON per
--   locale: the list the level's voucher shows ({"en": ["Donor pin", ...]}).
-- vouchers — one per order that reached a level, bought ('level') or through
--   the excess over the perks' minimums ('excess'). Level name and entitlements
--   are a snapshot taken at issue, so editing a level later never rewrites a
--   voucher already in a donor's hands. qualifying_cents is what the order gives
--   the campaign before refunds. voided_at is set when refunds leave the order
--   below the lowest threshold.
-- voucher_deliveries — each entitlement handed over, by its index in the
--   snapshot, with when and from where ('admin' or the PIN 'desk').

CREATE TABLE IF NOT EXISTS campaigns (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  slug           TEXT    NOT NULL UNIQUE,
  category_id    INTEGER NOT NULL REFERENCES categories(id),
  starts_at      TEXT    NOT NULL,
  ends_at        TEXT    NOT NULL,
  goal_cents     INTEGER,
  goal_public    INTEGER NOT NULL DEFAULT 0,
  excess_counts  INTEGER NOT NULL DEFAULT 1,
  video_url      TEXT,
  texts          TEXT    NOT NULL DEFAULT '{}',
  milestones     TEXT    NOT NULL DEFAULT '[]',
  desk_pin_hash  TEXT,
  voucher_image_key TEXT,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS campaign_levels (
  product_id    INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  audience      TEXT    NOT NULL DEFAULT 'individual' CHECK (audience IN ('individual', 'company')),
  entitlements  TEXT    NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS vouchers (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  code              TEXT    NOT NULL UNIQUE,
  order_id          INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  campaign_id       INTEGER NOT NULL REFERENCES campaigns(id),
  level_product_id  INTEGER REFERENCES products(id),
  audience          TEXT    NOT NULL CHECK (audience IN ('individual', 'company')),
  source            TEXT    NOT NULL CHECK (source IN ('level', 'excess')),
  qualifying_cents  INTEGER NOT NULL,
  level_name        TEXT    NOT NULL DEFAULT '{}',
  entitlements      TEXT    NOT NULL DEFAULT '{}',
  voided_at         TEXT,
  created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vouchers_campaign ON vouchers(campaign_id, created_at);

CREATE TABLE IF NOT EXISTS voucher_deliveries (
  voucher_id    INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  item          INTEGER NOT NULL,
  delivered_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  delivered_by  TEXT    NOT NULL CHECK (delivered_by IN ('admin', 'desk')),
  PRIMARY KEY (voucher_id, item)
);
