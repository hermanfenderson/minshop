// Explicit .ts imports: the D1 integration suite loads this module under plain Node.
import type { D1Database } from '@cloudflare/workers-types';
import { readStoredDonor } from '../benefit/donor.ts';
import { findFreeDonationProduct } from '../benefit/freeDonation.ts';
import {
  generateVoucherCode,
  levelFor,
  netQualifyingCents,
  qualify,
  recoveredLevel,
  type Audience,
  type CampaignLevel,
  type QualifyingLine,
} from './levels.ts';
import { campaignPhase } from './window.ts';
import { queueNotification } from '../email/outboxStore.ts';
import type { CampaignVoucherFact, MapPointFact } from './stats.ts';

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
  /** 1 = issued by hand for a free donation made before the campaign opened. */
  recovered: number;
  /** 1 = taken off the donor wall by the admin. */
  wall_hidden: number;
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
  /** When the donor went to pay (0056); null = unknown, use created_at. */
  checkout_at: string | null;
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

/** Write an order's voucher once (ON CONFLICT on order_id), snapshotting its level. */
async function insertVoucher(
  db: D1Database,
  orderId: number,
  campaignId: number,
  level: CampaignLevel,
  source: 'level' | 'excess',
  qualifyingCents: number,
  recovered: boolean,
): Promise<boolean> {
  const snap = await levelSnapshot(db, level.productId);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const result = await db
        .prepare(
          `INSERT INTO vouchers (code, order_id, campaign_id, level_product_id, audience, source,
                                 qualifying_cents, level_name, entitlements, recovered)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(order_id) DO NOTHING`,
        )
        .bind(
          generateVoucherCode(),
          orderId,
          campaignId,
          level.productId,
          level.audience,
          source,
          qualifyingCents,
          snap.levelName,
          snap.entitlements,
          recovered ? 1 : 0,
        )
        .run();
      return (result.meta?.changes ?? 0) > 0;
    } catch (err) {
      // Only a code collision is worth another draw.
      if (attempt < 4 && /UNIQUE/i.test(String((err as Error)?.message)) && /code/.test(String((err as Error)?.message))) continue;
      throw err;
    }
  }
  return false;
}

/**
 * The voucher an order earns, issued once. Returns the existing one on every
 * later call, null when the order reaches no level of any campaign.
 */
export async function issueVoucher(db: D1Database, orderId: number): Promise<VoucherRow | null> {
  const existing = await getVoucherForOrder(db, orderId);
  if (existing) return existing;

  const order = await db
    .prepare('SELECT id, created_at, checkout_at, donor, amount_total_cents, refunded_cents FROM orders WHERE id = ?')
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
    // The moment of checkout decides (owner, 2026-12-14), not the settlement: a
    // payment started before the closing and settled after it still counts.
    campaign = campaignOpenAt(campaigns, sqlInstant(order.checkout_at ?? order.created_at));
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

  await insertVoucher(db, orderId, campaign.id, q.level, q.source, q.qualifyingCents, false);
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
  // The threshold is the one the voucher was issued at (owner, 2026-12-14): an
  // order no refund has touched keeps its voucher even if a level's minimum
  // was raised since; after a refund, today's levels decide.
  const valid = net >= voucher.qualifying_cents || levelFor(levels, voucher.audience, net) !== null;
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

// ── Recovery: free donations made before the campaign opened ───────────────

export interface RecoveryCandidate {
  orderId: number;
  publicId: string | null;
  createdAt: string;
  email: string | null;
  donorName: string | null;
  /** The free donation, before refunds. */
  giftCents: number;
  /** What remains after refunds: decides the level. */
  netCents: number;
  level: CampaignLevel;
}

/**
 * Orders that gave the free donation at or above a level's threshold before
 * `campaign` opened (and after the previous campaign closed, so a donation is
 * never recovered into two editions), with no voucher yet. Oldest first.
 */
export async function listRecoveryCandidates(db: D1Database, campaign: CampaignRow): Promise<RecoveryCandidate[]> {
  const free = await findFreeDonationProduct(db);
  if (!free) return [];
  const levels = await getCampaignLevels(db, campaign);
  if (levels.length === 0) return [];
  const opens = Date.parse(campaign.starts_at);
  const previousEnd = (await listCampaigns(db))
    .filter((c) => c.id !== campaign.id && Date.parse(c.ends_at) <= opens)
    .reduce((latest, c) => Math.max(latest, Date.parse(c.ends_at)), -Infinity);

  const { results: orders } = await db
    .prepare(
      `SELECT o.id, o.public_id, o.created_at, o.email, o.donor, o.amount_total_cents, o.refunded_cents
         FROM orders o
        WHERE NOT EXISTS (SELECT 1 FROM vouchers v WHERE v.order_id = o.id)
          AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.product_id = ?)
        ORDER BY o.created_at, o.id`,
    )
    .bind(free.id)
    .all<VoucherOrder & { public_id: string | null; email: string | null }>();

  const candidates: RecoveryCandidate[] = [];
  for (const order of orders ?? []) {
    const at = sqlInstant(order.created_at).getTime();
    if (!(at < opens && at > previousEnd)) continue;
    const { results: items } = await db
      .prepare('SELECT product_id, price_cents, min_price_cents, quantity FROM order_items WHERE order_id = ?')
      .bind(order.id)
      .all<{ product_id: number | null; price_cents: number; min_price_cents: number | null; quantity: number }>();
    const donor = readStoredDonor(order.donor);
    const r = recoveredLevel(
      (items ?? []).map((i) => ({ productId: i.product_id, priceCents: i.price_cents, minPriceCents: i.min_price_cents, quantity: i.quantity })),
      free.id,
      levels,
      donor?.kind === 'company' ? 'company' : 'individual',
      order.amount_total_cents,
      order.refunded_cents,
    );
    if (!r) continue;
    candidates.push({
      orderId: order.id,
      publicId: order.public_id,
      createdAt: order.created_at,
      email: order.email,
      donorName: donor?.name ?? null,
      giftCents: r.qualifyingCents,
      netCents: r.netCents,
      level: r.level,
    });
  }
  return candidates;
}

/**
 * Issue the recovered vouchers for the chosen orders, re-checked against the
 * candidates (a stale form never issues one that no longer qualifies), and
 * queue each donor's voucher email (owner, 2026-12-11: everyone gets theirs).
 * Safe to repeat: an order with a voucher is no longer a candidate, and the
 * outbox row is keyed by order and kind. Returns the orders issued, for the
 * caller to deliver their email now rather than at the next sweep.
 */
export async function recoverVouchers(db: D1Database, campaign: CampaignRow, orderIds: readonly number[]): Promise<number[]> {
  const wanted = new Set(orderIds);
  const issued: number[] = [];
  for (const c of await listRecoveryCandidates(db, campaign)) {
    if (!wanted.has(c.orderId)) continue;
    if (!(await insertVoucher(db, c.orderId, campaign.id, c.level, 'excess', c.giftCents, true))) continue;
    if (c.email) await queueNotification(db, c.orderId, 'campaign-voucher');
    issued.push(c.orderId);
  }
  return issued;
}

// ── Admin writes ─────────────────────────────────────────────────────────────

export interface CampaignFields {
  slug: string;
  categoryId: number;
  startsAt: string;
  endsAt: string;
  goalCents: number | null;
  goalPublic: boolean;
  excessCounts: boolean;
  videoUrl: string | null;
  /** JSON {locale: {name, intro, funds, invite}}. */
  texts: string;
  /** JSON [{amountCents, text: {locale: string}}]. */
  milestones: string;
}

/** Create (id null) or update a campaign; returns its id. */
export async function saveCampaign(db: D1Database, id: number | null, f: CampaignFields): Promise<number> {
  const values = [
    f.slug,
    f.categoryId,
    f.startsAt,
    f.endsAt,
    f.goalCents,
    f.goalPublic ? 1 : 0,
    f.excessCounts ? 1 : 0,
    f.videoUrl,
    f.texts,
    f.milestones,
  ];
  if (id === null) {
    const row = await db
      .prepare(
        `INSERT INTO campaigns (slug, category_id, starts_at, ends_at, goal_cents, goal_public, excess_counts, video_url, texts, milestones)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(...values)
      .first<{ id: number }>();
    return row!.id;
  }
  await db
    .prepare(
      `UPDATE campaigns SET slug = ?, category_id = ?, starts_at = ?, ends_at = ?, goal_cents = ?, goal_public = ?,
              excess_counts = ?, video_url = ?, texts = ?, milestones = ?, updated_at = datetime('now')
        WHERE id = ?`,
    )
    .bind(...values, id)
    .run();
  return id;
}

/**
 * The voucher picture: a USAGE of a Media row (invariant 10), written in one
 * guarded statement so it can never point at a file being deleted. An empty
 * key clears it. Returns false when the key names no media.
 */
export async function setCampaignVoucherImage(db: D1Database, id: number, imageKey: string): Promise<boolean> {
  if (!imageKey) {
    await db.prepare('UPDATE campaigns SET voucher_image_key = NULL WHERE id = ?').bind(id).run();
    return true;
  }
  const result = await db
    .prepare(
      `UPDATE campaigns SET voucher_image_key = (SELECT m.image_key FROM media m WHERE m.image_key = ?2)
        WHERE id = ?1 AND EXISTS (SELECT 1 FROM media m WHERE m.image_key = ?2)`,
    )
    .bind(id, imageKey)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function setCampaignDeskPinHash(db: D1Database, id: number, hash: string | null): Promise<void> {
  await db.prepare('UPDATE campaigns SET desk_pin_hash = ? WHERE id = ?').bind(hash, id).run();
}

export interface LevelRow {
  product_id: number;
  audience: Audience;
  entitlements: string;
}

export async function listLevelRows(db: D1Database): Promise<Map<number, LevelRow>> {
  const { results } = await db.prepare('SELECT product_id, audience, entitlements FROM campaign_levels').all<LevelRow>();
  return new Map((results ?? []).map((r) => [r.product_id, r]));
}

/** Make a product a level (audience set) or not (null), with its entitlements. */
export async function saveLevel(
  db: D1Database,
  productId: number,
  audience: Audience | null,
  entitlements: Localized<string[]>,
): Promise<void> {
  if (audience === null) {
    await db.prepare('DELETE FROM campaign_levels WHERE product_id = ?').bind(productId).run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO campaign_levels (product_id, audience, entitlements) VALUES (?, ?, ?)
       ON CONFLICT(product_id) DO UPDATE SET audience = excluded.audience, entitlements = excluded.entitlements`,
    )
    .bind(productId, audience, JSON.stringify(entitlements))
    .run();
}

export async function listVoucherDeliveries(db: D1Database, voucherId: number) {
  const { results } = await db
    .prepare('SELECT item, delivered_at, delivered_by FROM voucher_deliveries WHERE voucher_id = ? ORDER BY item')
    .bind(voucherId)
    .all<{ item: number; delivered_at: string; delivered_by: 'admin' | 'desk' }>();
  return results ?? [];
}

/** An order's voucher with its deliveries and its campaign's picture key, or null. */
export async function loadOrderVoucher(db: D1Database, orderId: number) {
  const voucher = await getVoucherForOrder(db, orderId);
  if (!voucher) return null;
  const [deliveries, campaign] = await Promise.all([
    listVoucherDeliveries(db, voucher.id),
    db
      .prepare('SELECT voucher_image_key, texts FROM campaigns WHERE id = ?')
      .bind(voucher.campaign_id)
      .first<{ voucher_image_key: string | null; texts: string }>(),
  ]);
  return { voucher, deliveries, imageKey: campaign?.voucher_image_key ?? null, texts: campaign?.texts ?? '{}' };
}

/** Every level product with its audience, for the one-level-per-order rule. */
export async function levelAudiences(db: D1Database): Promise<Map<number, Audience>> {
  const { results } = await db
    .prepare('SELECT product_id, audience FROM campaign_levels')
    .all<{ product_id: number; audience: Audience }>();
  return new Map((results ?? []).map((r) => [r.product_id, r.audience]));
}

/**
 * Whether these products may be bought now: a campaign level is on sale only
 * while its campaign is open (before it starts and after it closes the level
 * would be paid for a campaign that cannot take it). Other products: always.
 */
export async function levelsOnSale(db: D1Database, productIds: readonly number[], now: Date = new Date()): Promise<boolean> {
  const every = await levelAudiences(db);
  const wanted = productIds.filter((id) => every.has(id));
  if (wanted.length === 0) return true;
  const open = await getOpenCampaign(db, now);
  if (!open) return false;
  const onSale = new Set((await getCampaignLevels(db, open)).map((l) => l.productId));
  return wanted.every((id) => onSale.has(id));
}

/** Whether this basket reaches a level of the open campaign, as a person or as a company. */
export async function basketReachesLevel(db: D1Database, lines: readonly QualifyingLine[]): Promise<boolean> {
  const campaign = lines.length > 0 ? await getOpenCampaign(db) : null;
  if (!campaign) return false;
  const levels = await getCampaignLevels(db, campaign);
  const free = await findFreeDonationProduct(db);
  return (['individual', 'company'] as const).some((audience) =>
    qualify(lines, { levels, freeDonationProductId: free?.id ?? null, audience, excessCounts: campaign.excess_counts === 1 }),
  );
}

/** The public ids of every level product (cart lines are keyed by them). */
export async function levelPublicIds(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT p.public_id FROM campaign_levels cl JOIN products p ON p.id = cl.product_id WHERE p.public_id IS NOT NULL')
    .all<{ public_id: string }>();
  return (results ?? []).map((r) => r.public_id);
}

// ── Counter and wall ─────────────────────────────────────────────────────────

/** The name a donor asked to show on the wall, or null (not listed). */
export function wallNameOf(donorJson: string | null): string | null {
  const donor = readStoredDonor(donorJson);
  if (!donor?.listed) return null;
  return (donor.kind === 'company' ? donor.displayName || donor.name : donor.displayName)?.trim() || null;
}

/** The confirmed map point of a company that asked for one, or null. */
export function mapPointOf(
  donorJson: string | null,
  point: { map_lat: number | null; map_lng: number | null; map_address: string | null; map_hidden: number | null; map_photo?: string | null },
): MapPointFact | null {
  const donor = readStoredDonor(donorJson);
  if (donor?.kind !== 'company' || !donor.place || point.map_lat === null || point.map_lng === null) return null;
  return {
    // The public name: the one the company chose for the list, else its legal name.
    name: donor.displayName?.trim() || donor.name,
    address: point.map_address || donor.place.address,
    website: donor.place.website,
    lat: point.map_lat,
    lng: point.map_lng,
    hidden: point.map_hidden === 1,
    photoKey: point.map_photo || null,
  };
}

/** Every voucher of a campaign with what the counter and the wall need. */
export async function campaignVoucherFacts(db: D1Database, campaignId: number): Promise<CampaignVoucherFact[]> {
  const { results } = await db
    .prepare(
      `SELECT v.level_product_id, v.audience, v.qualifying_cents, v.voided_at, v.recovered, v.wall_hidden,
              v.created_at, o.amount_total_cents, o.refunded_cents, o.donor,
              mp.lat AS map_lat, mp.lng AS map_lng, mp.address AS map_address, mp.hidden AS map_hidden, mp.photo_key AS map_photo
         FROM vouchers v JOIN orders o ON o.id = v.order_id
         LEFT JOIN campaign_map_points mp ON mp.voucher_id = v.id
        WHERE v.campaign_id = ?
        ORDER BY v.created_at, v.id`,
    )
    .bind(campaignId)
    .all<{
      level_product_id: number | null;
      audience: Audience;
      qualifying_cents: number;
      voided_at: string | null;
      recovered: number;
      wall_hidden: number;
      created_at: string;
      amount_total_cents: number;
      refunded_cents: number;
      donor: string | null;
      map_lat: number | null;
      map_lng: number | null;
      map_address: string | null;
      map_hidden: number | null;
    }>();
  return (results ?? []).map((r) => ({
    levelProductId: r.level_product_id,
    audience: r.audience,
    qualifyingCents: r.qualifying_cents,
    orderTotalCents: r.amount_total_cents,
    refundedCents: r.refunded_cents,
    voided: Boolean(r.voided_at),
    recovered: r.recovered === 1,
    wallHidden: r.wall_hidden === 1,
    wallName: wallNameOf(r.donor),
    createdAt: r.created_at,
    mapPoint: mapPointOf(r.donor, r),
  }));
}

/** Level products' names per locale ("*" = the source name), for the public JSON. */
export async function levelNameMaps(db: D1Database, productIds: readonly number[]): Promise<Map<number, Localized<string>>> {
  const out = new Map<number, Localized<string>>();
  if (productIds.length === 0) return out;
  const marks = productIds.map(() => '?').join(', ');
  const { results: names } = await db
    .prepare(`SELECT id, name FROM products WHERE id IN (${marks})`)
    .bind(...productIds)
    .all<{ id: number; name: string }>();
  for (const r of names ?? []) out.set(r.id, { '*': r.name });
  const { results: tr } = await db
    .prepare(`SELECT product_id, locale, name FROM product_translations WHERE product_id IN (${marks}) AND name IS NOT NULL AND name <> ''`)
    .bind(...productIds)
    .all<{ product_id: number; locale: string; name: string }>();
  for (const r of tr ?? []) {
    const map = out.get(r.product_id);
    if (map) map[r.locale] = r.name;
  }
  return out;
}

/** What the site needs to offer a level: its public id, slug, whether it can be
 *  bought now, and what it gives per locale (the voucher's list). */
export interface LevelOffer {
  publicId: string | null;
  slug: string;
  available: boolean;
  gives: Localized<string[]>;
}

export async function levelOffers(db: D1Database, productIds: readonly number[]): Promise<Map<number, LevelOffer>> {
  const out = new Map<number, LevelOffer>();
  if (productIds.length === 0) return out;
  const marks = productIds.map(() => '?').join(', ');
  const { results } = await db
    .prepare(
      `SELECT p.id, p.public_id, p.slug, p.active, cl.entitlements
         FROM products p LEFT JOIN campaign_levels cl ON cl.product_id = p.id
        WHERE p.id IN (${marks})`,
    )
    .bind(...productIds)
    .all<{ id: number; public_id: string | null; slug: string; active: number; entitlements: string | null }>();
  for (const r of results ?? []) {
    let gives: Localized<string[]> = {};
    try {
      const parsed = JSON.parse(r.entitlements || '{}');
      if (parsed && typeof parsed === 'object') gives = parsed;
    } catch {
      /* none */
    }
    out.set(r.id, { publicId: r.public_id, slug: r.slug, available: r.active === 1, gives });
  }
  return out;
}

/** Take a voucher's name off the wall, or put it back. */
export async function setWallHidden(db: D1Database, voucherId: number, hidden: boolean): Promise<void> {
  await db.prepare('UPDATE vouchers SET wall_hidden = ? WHERE id = ?').bind(hidden ? 1 : 0, voucherId).run();
}

// ── Supporters' map (R13, Mauro 2026-12-12) ─────────────────────────────────

/** A company that asked to be on the map, with the point the admin confirmed, if any. */
export interface MapRequest {
  voucherId: number;
  orderId: number;
  orderPublicId: string | null;
  name: string;
  requestedAddress: string;
  website: string | null;
  point: { lat: number; lng: number; address: string; hidden: boolean; photoKey: string | null } | null;
}

/** Every valid company donation of a campaign that asked for the map, newest first. */
export async function listMapRequests(db: D1Database, campaignId: number): Promise<MapRequest[]> {
  const { results } = await db
    .prepare(
      `SELECT v.id AS voucher_id, o.id AS order_id, o.public_id, o.donor,
              mp.lat, mp.lng, mp.address, mp.hidden, mp.photo_key
         FROM vouchers v JOIN orders o ON o.id = v.order_id
         LEFT JOIN campaign_map_points mp ON mp.voucher_id = v.id
        WHERE v.campaign_id = ? AND v.audience = 'company' AND v.voided_at IS NULL AND v.recovered = 0
        ORDER BY v.created_at DESC, v.id DESC`,
    )
    .bind(campaignId)
    .all<{ voucher_id: number; order_id: number; public_id: string | null; donor: string | null; lat: number | null; lng: number | null; address: string | null; hidden: number | null; photo_key: string | null }>();
  const out: MapRequest[] = [];
  for (const r of results ?? []) {
    const donor = readStoredDonor(r.donor);
    if (donor?.kind !== 'company' || !donor.place) continue;
    out.push({
      voucherId: r.voucher_id,
      orderId: r.order_id,
      orderPublicId: r.public_id,
      name: donor.name,
      requestedAddress: donor.place.address,
      website: donor.place.website,
      point: r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng, address: r.address ?? donor.place.address, hidden: r.hidden === 1, photoKey: r.photo_key } : null,
    });
  }
  return out;
}

/** Confirm (or move) a company's point on the map. */
export async function saveMapPoint(db: D1Database, voucherId: number, point: { lat: number; lng: number; address: string }): Promise<void> {
  await db
    .prepare(
      `INSERT INTO campaign_map_points (voucher_id, lat, lng, address) VALUES (?, ?, ?, ?)
       ON CONFLICT(voucher_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, address = excluded.address, confirmed_at = datetime('now')`,
    )
    .bind(voucherId, point.lat, point.lng, point.address)
    .run();
}

/**
 * The photo of a confirmed point, by media key, in one guarded statement (like the
 * voucher picture) so it can never point at a file being deleted. An empty key
 * clears it. False when the point is not confirmed or the key names no media.
 */
export async function setMapPhoto(db: D1Database, voucherId: number, imageKey: string): Promise<boolean> {
  if (!imageKey) {
    await db.prepare('UPDATE campaign_map_points SET photo_key = NULL WHERE voucher_id = ?').bind(voucherId).run();
    return true;
  }
  const result = await db
    .prepare(
      `UPDATE campaign_map_points SET photo_key = (SELECT m.image_key FROM media m WHERE m.image_key = ?2)
        WHERE voucher_id = ?1 AND EXISTS (SELECT 1 FROM media m WHERE m.image_key = ?2)`,
    )
    .bind(voucherId, imageKey)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Take a company off the map, or put it back (the point is kept). */
export async function setMapHidden(db: D1Database, voucherId: number, hidden: boolean): Promise<void> {
  await db.prepare('UPDATE campaign_map_points SET hidden = ? WHERE voucher_id = ?').bind(hidden ? 1 : 0, voucherId).run();
}
