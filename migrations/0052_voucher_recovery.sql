-- 0052: vouchers recovered from donations made before a campaign opened (R13).
--
-- Mauro, 2026-12-10: whoever gave the free donation (Gratitude) at or above a
-- level's threshold before the campaign started gets that level's voucher too,
-- so their pin is waiting at the festival. Issued by hand from Admin → Campaign,
-- never by settlement. recovered = 1 marks them: they are on the pin list and
-- the voucher desk, but they do NOT count towards the campaign's total or donor
-- count, and they are not on the wall (nobody opted in for a wall that did not
-- exist yet).

ALTER TABLE vouchers ADD COLUMN recovered INTEGER NOT NULL DEFAULT 0;
