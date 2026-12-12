-- 0054: the festival map of companies that supported a campaign (R13, Mauro
-- 2026-12-12). A company asks to be on it at checkout (the order's donor
-- snapshot keeps the place and website); the admin confirms the point here
-- before the public campaign JSON shows it, or hides it. One row per voucher.

CREATE TABLE IF NOT EXISTS campaign_map_points (
  voucher_id    INTEGER PRIMARY KEY REFERENCES vouchers(id) ON DELETE CASCADE,
  lat           REAL    NOT NULL,
  lng           REAL    NOT NULL,
  -- The address as shown on the map (the donor's, possibly tidied by the admin).
  address       TEXT    NOT NULL,
  hidden        INTEGER NOT NULL DEFAULT 0,
  confirmed_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
