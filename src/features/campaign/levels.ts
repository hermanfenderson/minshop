/**
 * Crowdfunding (R13): which level an order reaches, and what it gives the
 * campaign. Pure, so settlement, the cart's invite and the tests read the rule
 * the same way. Money is integer minor units throughout.
 *
 * - Everything an order gives the campaign is ALWAYS summed (owner,
 *   2026-12-14): the level lines, the whole free donation and, when the excess
 *   rule is on, what was given above the perks' minimums.
 * - An order with a level product reaches the highest level of that audience
 *   the sum reaches, never below the one bought ('level'): Roadie 30 € plus a
 *   70 € free donation is a 100 € gift, i.e. the 100 € level.
 * - An order without one may still reach a level through the excess rule
 *   (owner, 2026-12-08): the same sum, without a level line, counts as the
 *   highest level whose threshold it meets. A 25 € perk paid 55 € gives 30 € →
 *   the 30 € level.
 */

export type Audience = 'individual' | 'company';

export interface CampaignLevel {
  productId: number;
  audience: Audience;
  /** The level's threshold: the product's minimum donation. */
  thresholdCents: number;
}

export interface QualifyingLine {
  productId: number | null;
  /** What the donor paid per unit. */
  priceCents: number;
  /** The minimum per unit in Benefit Mode; null for a standard line. */
  minPriceCents: number | null;
  quantity: number;
}

export interface Qualification {
  source: 'level' | 'excess';
  level: CampaignLevel;
  /** What the order gives the campaign, before refunds. */
  qualifyingCents: number;
}

export interface QualifyOptions {
  levels: readonly CampaignLevel[];
  /** The shop's free donation product (Gratitude), which counts in full. */
  freeDonationProductId: number | null;
  /** Who is donating: a company reaches the company levels through the excess. */
  audience: Audience;
  /** Whether the excess rule applies to this campaign. */
  excessCounts: boolean;
}

/** The highest level of `audience` whose threshold `cents` reaches, or null. */
export function levelFor(levels: readonly CampaignLevel[], audience: Audience, cents: number): CampaignLevel | null {
  let best: CampaignLevel | null = null;
  for (const level of levels) {
    if (level.audience !== audience || level.thresholdCents > cents) continue;
    if (!best || level.thresholdCents > best.thresholdCents) best = level;
  }
  return best;
}

/** What an order's non-level lines give above their minimums (the excess). */
export function excessCents(lines: readonly QualifyingLine[], freeDonationProductId: number | null): number {
  let total = 0;
  for (const line of lines) {
    const qty = Math.max(0, line.quantity);
    if (freeDonationProductId !== null && line.productId === freeDonationProductId) {
      total += line.priceCents * qty;
    } else if (line.minPriceCents !== null) {
      total += Math.max(0, line.priceCents - line.minPriceCents) * qty;
    }
  }
  return total;
}

/** The whole free donation in `lines`. */
export function freeDonationCents(lines: readonly QualifyingLine[], freeDonationProductId: number | null): number {
  if (freeDonationProductId === null) return 0;
  return excessCents(lines.filter((l) => l.productId === freeDonationProductId), freeDonationProductId);
}

export function qualify(lines: readonly QualifyingLine[], opts: QualifyOptions): Qualification | null {
  const byProduct = new Map(opts.levels.map((l) => [l.productId, l]));
  const levelLines = lines.filter((l) => l.productId !== null && byProduct.has(l.productId));
  const free = freeDonationCents(lines, opts.freeDonationProductId);
  const others = lines.filter((l) => !levelLines.includes(l));
  if (levelLines.length > 0) {
    // One level per order is the cart's rule; should two ever arrive, the
    // highest threshold is the one bought and every level line still counts.
    const bought = levelLines
      .map((l) => byProduct.get(l.productId as number) as CampaignLevel)
      .reduce((a, b) => (b.thresholdCents > a.thresholdCents ? b : a));
    const paid = levelLines.reduce((sum, l) => sum + l.priceCents * Math.max(0, l.quantity), 0);
    const above = excessCents(others, opts.freeDonationProductId) - free;
    const qualifyingCents = paid + free + (opts.excessCounts ? above : 0);
    const reached = levelFor(opts.levels, bought.audience, qualifyingCents);
    const level = reached && reached.thresholdCents > bought.thresholdCents ? reached : bought;
    return { source: 'level', level, qualifyingCents };
  }
  if (!opts.excessCounts) return null;
  const excess = excessCents(lines, opts.freeDonationProductId);
  const level = levelFor(opts.levels, opts.audience, excess);
  return level ? { source: 'excess', level, qualifyingCents: excess } : null;
}

/**
 * The basket's one level line once everything is summed (owner, 2026-12-14):
 * the free donation joins it and the level's PRODUCT is the highest one of the
 * same audience that amount reaches, so the basket always shows the level the
 * order will earn. `available` are the levels that can be bought now. Null =
 * nothing to change (or the sum would pass the cap: the lines stay apart and
 * settlement still sums them).
 */
export function settledLevelLine(
  bought: CampaignLevel,
  levelCents: number,
  freeCents: number,
  available: readonly CampaignLevel[],
  capCents: number,
): { level: CampaignLevel; amountCents: number } | null {
  const amountCents = levelCents + freeCents;
  if (amountCents > capCents) return null;
  const reached = levelFor(available, bought.audience, amountCents);
  const level = reached && reached.thresholdCents > bought.thresholdCents ? reached : bought;
  if (level.productId === bought.productId && freeCents === 0) return null;
  return { level, amountCents };
}

/**
 * The cart's invite (owner, 2026-12-14): while a campaign is open, a basket
 * without a level is told where it stands, on the same sum settlement uses.
 * - 'reached': the sum already reaches `level`. `swapCents` is set when the
 *   free donation alone is that level: it can then become the level's product
 *   at the same amount, so the basket shows it (the total does not change).
 *   Otherwise the order earns the level as it stands, nothing to swap.
 * - 'missing': `missingCents` more reach the first level. With nothing given
 *   above a perk's minimum the level's product takes the free donation's place
 *   at its threshold (`via: 'level'`); otherwise the free donation is raised by
 *   what is missing (`via: 'free'`, `freeCents` = its new amount) and the excess
 *   rule does the rest — never a proposal that costs more than it needs to.
 * Null when the basket holds a level or the campaign has none for the audience.
 */
export type CartInvite =
  | { kind: 'reached'; level: CampaignLevel; swapCents: number | null }
  | { kind: 'missing'; level: CampaignLevel; missingCents: number; via: 'level' }
  | { kind: 'missing'; level: CampaignLevel; missingCents: number; via: 'free'; freeCents: number };

export function cartInvite(lines: readonly QualifyingLine[], opts: QualifyOptions): CartInvite | null {
  const levelIds = new Set(opts.levels.map((l) => l.productId));
  if (lines.some((l) => l.productId !== null && levelIds.has(l.productId))) return null;
  const lowest = opts.levels
    .filter((l) => l.audience === opts.audience)
    .reduce<CampaignLevel | null>((a, b) => (!a || b.thresholdCents < a.thresholdCents ? b : a), null);
  if (!lowest) return null;
  const free = freeDonationCents(lines, opts.freeDonationProductId);
  const above = opts.excessCounts ? excessCents(lines, opts.freeDonationProductId) - free : 0;
  // Without the excess rule a free donation earns nothing by itself: only its
  // swap for the level's product does.
  const reached = levelFor(opts.levels, opts.audience, opts.excessCounts ? free + above : free);
  if (reached) {
    const byFree = levelFor(opts.levels, opts.audience, free);
    return { kind: 'reached', level: reached, swapCents: byFree?.productId === reached.productId ? free : null };
  }
  const missingCents = lowest.thresholdCents - free - above;
  return above > 0
    ? { kind: 'missing', level: lowest, missingCents, via: 'free', freeCents: free + missingCents }
    : { kind: 'missing', level: lowest, missingCents, via: 'level' };
}

/**
 * The amounts the cart's level chooser steps through with its slider: round
 * figures from the first threshold to twice the last (so the top level can be
 * exceeded too), plus every threshold, never above the cap. Minor units.
 */
const ROUND_STEPS = [10, 20, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000];

export function chooserSteps(thresholdsCents: readonly number[], unitsPerMajor: number, capCents: number): number[] {
  if (thresholdsCents.length === 0) return [];
  const min = Math.min(...thresholdsCents);
  const top = Math.max(...thresholdsCents);
  const upTo = Math.min(capCents, Math.max(top * 2, min * 4));
  const round = ROUND_STEPS.map((v) => v * unitsPerMajor).filter((v) => v >= min && v <= upTo);
  return [...new Set([...round, ...thresholdsCents.filter((v) => v <= capCents)])].sort((a, b) => a - b);
}

/**
 * What a qualification still gives after refunds (owner, 2026-12-14): these are
 * donations, and a refund is foreseen only for physical goods, on their
 * minimum value. So a refund is taken from the part of the order that is NOT
 * the campaign's (the perks' minimums, shipping) and leaves the campaign's
 * part whole; only a refund larger than that part (a full refund, a
 * chargeback) takes the rest from the campaign.
 */
export function netQualifyingCents(qualifyingCents: number, orderTotalCents: number, refundedCents: number): number {
  if (orderTotalCents <= 0) return 0;
  const outside = Math.max(0, orderTotalCents - qualifyingCents);
  const beyond = Math.max(0, Math.max(0, refundedCents) - outside);
  return Math.max(0, qualifyingCents - beyond);
}

/**
 * Whether a voucher survives the order's refunds: what remains still reaches
 * some level of its audience. (The voucher keeps the level it was issued with;
 * a partial refund does not rename what the donor holds.)
 */
export function voucherStillValid(
  levels: readonly CampaignLevel[],
  audience: Audience,
  netCents: number,
): boolean {
  return levelFor(levels, audience, netCents) !== null;
}

/**
 * Recovery (owner, 2026-12-10): a free donation made BEFORE the campaign opened
 * still earns the level its amount reaches, so the donor's pin is waiting at
 * the festival. Only the free donation lines count (not the excess over perks),
 * and what counts is what remains after refunds. `qualifyingCents` is the gross
 * free donation, as for every voucher.
 */
export function recoveredLevel(
  lines: readonly QualifyingLine[],
  freeDonationProductId: number | null,
  levels: readonly CampaignLevel[],
  audience: Audience,
  orderTotalCents: number,
  refundedCents: number,
): { level: CampaignLevel; qualifyingCents: number; netCents: number } | null {
  if (freeDonationProductId === null) return null;
  const gift = excessCents(
    lines.filter((l) => l.productId === freeDonationProductId),
    freeDonationProductId,
  );
  const netCents = netQualifyingCents(gift, orderTotalCents, refundedCents);
  const level = levelFor(levels, audience, netCents);
  return level ? { level, qualifyingCents: gift, netCents } : null;
}

// Voucher codes are read aloud and typed on a phone at the festival: no 0/O,
// 1/I/L, 5/S, 2/Z, 8/B. Eight characters in two groups (XXXX-XXXX) give about
// 10^11 codes; uniqueness is the table's, a collision is simply retried.
export const VOUCHER_ALPHABET = '34679ACDEFGHJKMNPQRTUVWXY';

export function generateVoucherCode(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const chars: string[] = [];
  // Rejection sampling keeps every character equally likely.
  const limit = 256 - (256 % VOUCHER_ALPHABET.length);
  while (chars.length < 8) {
    for (const byte of random(16)) {
      if (byte >= limit) continue;
      chars.push(VOUCHER_ALPHABET[byte % VOUCHER_ALPHABET.length]);
      if (chars.length === 8) break;
    }
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/** A code as typed (any case, spaces, a missing or extra dash) → canonical, or null. */
export function normalizeVoucherCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (raw.length !== 8) return null;
  for (const ch of raw) if (!VOUCHER_ALPHABET.includes(ch)) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Why a basket's campaign levels cannot go to checkout, if they cannot. */
export type LevelProblem = 'several' | 'company-only' | 'person-only';

/**
 * A basket holds at most ONE campaign level (one voucher per order), and a
 * level's audience must match the donor: company levels are for companies,
 * individual levels for persons. Lines with no level are not this rule's
 * business. `audiences` maps each level product to its audience.
 */
export function levelProblem(
  lines: ReadonlyArray<{ productId: number; quantity: number }>,
  audiences: ReadonlyMap<number, Audience>,
  donorKind: 'person' | 'company',
): LevelProblem | null {
  const levels = lines.filter((l) => audiences.has(l.productId));
  if (levels.length === 0) return null;
  if (levels.length > 1 || levels[0].quantity > 1) return 'several';
  const audience = audiences.get(levels[0].productId);
  if (audience === 'company' && donorKind !== 'company') return 'company-only';
  if (audience === 'individual' && donorKind === 'company') return 'person-only';
  return null;
}
