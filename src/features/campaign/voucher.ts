/**
 * Crowdfunding (R13): what a voucher shows, the same on the order page, in the
 * email and on the desk. Pure: the caller passes the stored row, the delivery
 * marks and the picture's URL.
 */
import { pickLocalized } from './db.ts';

export interface VoucherView {
  code: string;
  levelName: string;
  items: Array<{ text: string; deliveredAt: string | null }>;
  voided: boolean;
  imageUrl: string | null;
}

export function voucherView(
  row: { code: string; level_name: string; entitlements: string; voided_at: string | null },
  locale: string,
  deliveries: ReadonlyArray<{ item: number; delivered_at: string }> = [],
  imageUrl: string | null = null,
): VoucherView {
  const delivered = new Map(deliveries.map((d) => [d.item, d.delivered_at]));
  const items = (pickLocalized<string[]>(row.entitlements, locale) ?? []).filter((t) => typeof t === 'string');
  return {
    code: row.code,
    levelName: pickLocalized<string>(row.level_name, locale) ?? '',
    items: items.map((text, i) => ({ text, deliveredAt: delivered.get(i) ?? null })),
    voided: Boolean(row.voided_at),
    imageUrl,
  };
}
