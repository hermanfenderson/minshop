-- 0055: a photo for a point of the supporters' map (Mauro, 2026-12-13: a marker
-- opens a small card with the donation level, a photo and a link). Usage of a
-- media row by image_key, like campaigns.voucher_image_key: removing the photo
-- clears the association only; the media delete guard refuses while it is set.
ALTER TABLE campaign_map_points ADD COLUMN photo_key TEXT;
