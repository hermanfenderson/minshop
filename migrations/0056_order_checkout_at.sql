-- 0056_order_checkout_at — the moment the donor went to pay.
--
-- orders.created_at is the settlement instant (orders are paid-only). For a
-- campaign that closes, what counts is when the donor checked out: a payment
-- started before the closing and settled after it (a slow hosted page, a bank
-- debit) still belongs to the campaign. Copied from the checkout reservation
-- in the settlement batch; NULL for orders without one (manual payments, rows
-- from before this migration), which fall back to created_at.

ALTER TABLE orders ADD COLUMN checkout_at TEXT;
