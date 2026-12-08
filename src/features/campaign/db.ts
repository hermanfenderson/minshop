// Explicit .ts imports: the D1 integration suite loads this module under plain Node.
import type { D1Database } from '@cloudflare/workers-types';
import { readStoredDonor } from '../benefit/donor.ts';
import { findFreeDonationProduct } from '../benefit/freeDonation.ts';
import {
  generateVoucherCode,
  levelFor,
  netQualifyingCents,
  qualify,
  type Audience,
  type CampaignLevel,
  type QualifyingLine,
} from './levels.ts';
import { campaignPhase } from './window.ts';

/**
 * Crowdfunding (R13) storage: campaigns, their levels, and the voucher an order
 * earns. Issuing follows the receipts' rules: safe on every settlement path and
 * every redelivery (one voucher per order, by a UNIQUE order_id), and it never
 * throws into settlement — dispatchVoucher swallows and logs.
 */

export interface CampaignRow {
  id: number;
  slug: string;
  category_id: number;
  starts_at: string;
  ends_at: string;
  goal_cents: number | null;
  goal_public: number;
  excess_counts: number;
  video_url: string | null;
  texts: string;
  milestones: string;
  desk_pin_hash: string | null;
  voucher_image_key: string | null;
}

export interface VoucherRow {
  id: number;
  code: string;
  order_id: number;
  campaign_id: number;
  level_product_id: number | null;
  audience: Audience;
  source: 'level' | 'excess';
  qualifying_cents: number;
  /** JSON {locale: name}, "*" = the source-language name. */
  level_name: string;
  /** JSON {locale: string[]}. */
  entitlements: string;
  voided_at: string | null;
  created_at: string;
}

/** Locale → text maps as stored; "*" holds the source-language value. */
export type Localized<T> = Record<string, T>;

export function pickLocalized<T>(json: string | null | undefined, locale: string): T | null {
  try {
    const map = JSON.parse(json ?? '{}') as Localized<T>;
    if (!map || typeof map !== 'object') return null;
    return map[locale] ?? map['*'] ?? Object.values(map)[0] ?? null;
  } catch {
    return null;
  }
}

// D1's datetime('now') is "YYYY-MM-DD HH:MM:SS" in UTC, without a zone.
function sqlInstant(value: string): Date {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`);
}

export async function listCampaigns(db: D1Database): Promise<CampaignRow[]> {
  const { results } = await db.prepare('SELECT * FROM campaigns ORDER BY starts_at DESC, id DESC').all<CampaignRow>();
  return results ?? [];
}

export async function getCampaignBySlug(db: D1Database, slug: string): Promise<CampaignRow | null> {
  return db.prepare('SELECT * FROM campaigns WHERE slug = ?').bind(slug).first<CampaignRow>();
}

/** The campaign open at `at` (at most one by design; the latest start wins). */
export function campaignOpenAt(campaigns: readonly CampaignRow[], at: Date): CampaignRow | null {
  return (
    [...campaigns]
      .filter((c) => campaignPhase(c.starts_at, c.ends_at, at) === 'open')
      .sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at))[0] ?? null
  );
}

export async function getOpenCampaign(db: D1Database, now: Date = new Date()): Promise<CampaignRow | null> {
  return campaignOpenAt(await listCampaigns(db), now);
}

/** A campaign's levels: the active products of its category with a level row. */
export async function getCampaignLevels(db: D1Database, campaign: Pick<CampaignRow, 'category_id'>): Promise<CampaignLevel[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id AS product_id, cl.audience, p.price_cents
         FROM campaign_levels cl
         JOIN products p ON p.id = cl.product_id
         JOIN product_categories pc ON pc.product_id = p.id AND pc.category_id = ?
        ORDER BY cl.audience, p.price_cents`,
    )
    .bind(campaign.category_id)
    .all<{ product_id: number; audience: Audience; price_cents: number }>();
  return (results ?? []).map((r) => ({ productId: r.product_id, audience: r.audience, thresholdCents: r.price_cents }));
}

/** Every product that is a level of any campaign (the catalog hides them among the perks). */
export async function levelProductIds(db: D1Database): Promise<Set<number>> {
  const { results } = await db.prepare('SELECT product_id FROM campaign_levels').all<{ product_id: number }>();
  return new Set((results ?? []).map((r) => r.product_id));
}

export async function getVoucherForOrder(db: D1Database, orderId: number): Promise<VoucherRow | null> {
  return db.prepare('SELECT * FROM vouchers WHERE order_id = ?').bind(orderId).first<VoucherRow>();
}

interface VoucherOrder {
  id: number;
  created_at: string;
  donor: string | null;
  amount_total_cents: number;
  refunded_cents: number;
}

async function levelSnapshot(db: D1Database, productId: number) {
  const product = await db
    .prepare(
      `SELECT p.name, cl.entitlements FROM products p
         LEFT JOIN campaign_levels cl ON cl.product_id = p.id WHERE p.id = ?`,
    )
    .bind(productId)
    .first<{ name: string; entitlements: string | null }>();
  const { results } = await db
    .prepare('SELECT locale, name FROM product_translations WHERE product_id = ? AND name IS NOT NULL AND name <> ?')
    .bind(productId, '')
    .all<{ locale: string; name: string }>();
  const names: Localized<string> = { '*': product?.name ?? '' };
  for (const r of results ?? []) names[r.locale] = r.name;
  return { levelName: JSON.stringify(names), entitlements: product?.entitlements || '{}' };
}

/**
 * The voucher an order earns, issued once. Returns the existing one on every
 * later call, null when the order reaches no level of any campaign.
 */
export async function issueVoucher(db: D1Database, orderId: number): Promise<VoucherRow | null> {
  const existing = await getVoucherForOrder(db, orderId);
  if (existing) return existing;

  const order = await db
    .prepare('SELECT id, created_at, donor, amount_total_cents, refunded_cents FROM orders WHERE id = ?')
    .bind(orderId)
    .first<VoucherOrder>();
  if (!order) return null;
  const campaigns = await listCampaigns(db);
  if (campaigns.length === 0) return null;

  const { results: items } = await db
    .prepare('SELECT product_id, price_cents, min_price_cents, quantity FROM order_items WHERE order_id = ? ORDER BY id')
    .bind(orderId)
    .all<{ product_id: number | null; price_cents: number; min_price_cents: number | null; quantity: number }>();
  const lines: QualifyingLine[] = (items ?? []).map((i) => ({
    productId: i.product_id,
    priceCents: i.price_cents,
    minPriceCents: i.min_price_cents,
    quantity: i.quantity,
  }));

  // A level bought names its own campaign, whenever it was paid (a manual
  // payment can be recorded late); otherwise the campaign open when the order
  // was placed decides whether the excess counts.
  let campaign: CampaignRow | null = null;
  let levels: CampaignLevel[] = [];
  for (const c of campaigns) {
    const cLevels = await getCampaignLevels(db, c);
    if (lines.some((l) => cLevels.some((lv) => lv.productId === l.productId))) {
      campaign = c;
      levels = cLevels;
      break;
    }
  }
  if (!campaign) {
    campaign = campaignOpenAt(campaigns, sqlInstant(order.created_at));
    if (!campaign) return null;
    levels = await getCampaignLevels(db, campaign);
  }

  const donor = readStoredDonor(order.donor);
  const free = await findFreeDonationProduct(db);
  const q = qualify(lines, {
    levels,
    freeDonationProductId: free?.id ?? null,
    audience: donor?.kind === 'company' ? 'company' : 'individual',
    excessCounts: campaign.excess_counts === 1,
  });
  if (!q) return null;

  const snap = await levelSnapshot(db, q.level.productId);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await db
        .prepare(
          `INSERT INTO vouchers (code, order_id, campaign_id, level_product_id, audience, source,
                                 qualifying_cents, level_name, entitlements)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(order_id) DO NOTHING`,
        )
        .bind(
          generateVoucherCode(),
          orderId,
          campaign.id,
          q.level.productId,
          q.level.audience,
          q.source,
          q.qualifyingCents,
          snap.levelName,
          snap.entitlements,
        )
        .run();
      break;
    } catch (err) {
      // Only a code collision is worth another draw.
      if (attempt < 4 && /UNIQUE/i.test(String((err as Error)?.message)) && /code/.test(String((err as Error)?.message))) continue;
      throw err;
    }
  }
  return getVoucherForOrder(db, orderId);
}

/**
 * After a refund (or a cancelled one): void the voucher while what the order
 * still gives no longer reaches any level of its audience, restore it otherwise.
 */
export async function refreshVoucher(db: D1Database, orderId: number): Promise<void> {
  const voucher = await getVoucherForOrder(db, orderId);
  if (!voucher) return;
  const order = await db
    .prepare('SELECT amount_total_cents, refunded_cents FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ amount_total_cents: number; refunded_cents: number }>();
  if (!order) return;
  const campaign = await db.prepare('SELECT category_id FROM campaigns WHERE id = ?').bind(voucher.campaign_id).first<{ category_id: number }>();
  const levels = campaign ? await getCampaignLevels(db, campaign) : [];
  const net = netQualifyingCents(voucher.qualifying_cents, order.amount_total_cents, order.refunded_cents);
  const valid = levelFor(levels, voucher.audience, net) !== null;
  if (valid && voucher.voided_at) {
    await db.prepare('UPDATE vouchers SET voided_at = NULL WHERE id = ?').bind(voucher.id).run();
  } else if (!valid && !voucher.voided_at) {
    await db.prepare("UPDATE vouchers SET voided_at = datetime('now') WHERE id = ?").bind(voucher.id).run();
  }
}

/** Settlement and refund paths: issue or refresh, never throw. */
export async function dispatchVoucher(db: D1Database, orderId: number): Promise<void> {
  try {
    const voucher = await issueVoucher(db, orderId);
    if (voucher) await refreshVoucher(db, orderId);
  } catch (err) {
    console.error(`Voucher issuing failed for order ${orderId}:`, err);
  }
}
