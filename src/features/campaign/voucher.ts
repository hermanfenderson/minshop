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
  /** For company vouchers: what happens next (campaign text `companyNote`). */
  note: string | null;
  /** A company's voucher: the thank-you list speaks to «you» plural (vi, not ti). */
  company: boolean;
}

export function voucherView(
  row: { code: string; level_name: string; entitlements: string; voided_at: string | null; audience?: string },
  locale: string,
  deliveries: ReadonlyArray<{ item: number; delivered_at: string }> = [],
  imageUrl: string | null = null,
  note: string | null = null,
): VoucherView {
  const delivered = new Map(deliveries.map((d) => [d.item, d.delivered_at]));
  const items = (pickLocalized<string[]>(row.entitlements, locale) ?? []).filter((t) => typeof t === 'string');
  return {
    code: row.code,
    levelName: pickLocalized<string>(row.level_name, locale) ?? '',
    items: items.map((text, i) => ({ text, deliveredAt: delivered.get(i) ?? null })),
    voided: Boolean(row.voided_at),
    imageUrl,
    note: note || null,
    company: row.audience === 'company',
  };
}

/**
 * The note a voucher carries: company vouchers only (owner, 2026-12-11: the
 * company is told it will be contacted for the window sticker and the banner
 * kit). `texts` is the campaign's JSON {locale: {companyNote, ...}}; the
 * donor's language first, then any language that has one.
 */
export function voucherNote(audience: string, texts: string | null | undefined, locale: string): string | null {
  if (audience !== 'company') return null;
  try {
    const map = JSON.parse(texts ?? '{}') as Record<string, Record<string, string> | undefined>;
    const pick = (code: string) => map?.[code]?.companyNote?.trim() || null;
    return pick(locale) ?? Object.keys(map ?? {}).map(pick).find(Boolean) ?? null;
  } catch {
    return null;
  }
}
