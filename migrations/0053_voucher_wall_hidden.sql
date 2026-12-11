-- 0053: the admin can take a name off a campaign's donor wall (R13) without
-- touching the voucher or the donor's consent stored on the order.

ALTER TABLE vouchers ADD COLUMN wall_hidden INTEGER NOT NULL DEFAULT 0;
