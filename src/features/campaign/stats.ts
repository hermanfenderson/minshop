/**
 * Crowdfunding (R13): the counter and the donor wall, computed from the
 * campaign's vouchers. Pure, so the campaign page, the JSON for the website and
 * the admin preview read the same numbers.
 *
 * - Total raised: what every campaign voucher's order still gives after
 *   refunds (a voided voucher may still leave money behind). Recovered
 *   vouchers (donations made before the campaign opened) never count.
 * - Donors: vouchers still valid, recovered ones excluded.
 * - Wall: donors who asked to be listed, in two groups (persons, companies),
 *   highest level first, in order of arrival inside a level. No amounts.
 */
import { netQualifyingCents, type Audience } from './levels.ts';

export interface CampaignVoucherFact {
  levelProductId: number | null;
  audience: Audience;
  qualifyingCents: number;
  orderTotalCents: number;
  refundedCents: number;
  voided: boolean;
  recovered: boolean;
  /** Removed from the wall by the admin. */
  wallHidden: boolean;
  /** The donor's consent to be listed, and the name to show (null = not listed). */
  wallName: string | null;
  createdAt: string;
  /** A company that asked to be on the supporters' map, with the point the admin
   *  confirmed (null: not asked, or not confirmed yet). */
  mapPoint?: MapPointFact | null;
}

export interface MapPointFact {
  name: string;
  address: string;
  website: string | null;
  lat: number;
  lng: number;
  hidden: boolean;
  /** Media key of the photo the admin chose for the point (null: none). */
  photoKey?: string | null;
}

export interface MapPoint {
  name: string;
  address: string;
  website: string | null;
  lat: number;
  lng: number;
  /** The donation's level (its product), for the marker's card; the public JSON names it. */
  levelProductId: number | null;
  photoKey: string | null;
}

/**
 * The supporters' map (Mauro, 2026-12-12): every company that asked for it, once
 * the admin confirmed the point, from valid donations only (as the wall), not
 * hidden. Ordered by name; one point per company and address.
 */
export function supporterMap(facts: readonly CampaignVoucherFact[]): MapPoint[] {
  const seen = new Map<string, MapPoint>();
  const prevCents = new Map<string, number>();
  for (const f of facts) {
    const p = f.mapPoint;
    if (!p || p.hidden || f.recovered || f.voided || f.audience !== 'company') continue;
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const key = `${p.name.toLowerCase()}|${p.address.toLowerCase()}`;
    // The highest level wins when a company gave more than once at the same address.
    const prev = seen.get(key);
    if (!prev || f.qualifyingCents > (prevCents.get(key) ?? 0)) {
      seen.set(key, { name: p.name, address: p.address, website: p.website, lat: p.lat, lng: p.lng,
        levelProductId: f.levelProductId, photoKey: p.photoKey ?? prev?.photoKey ?? null });
      prevCents.set(key, f.qualifyingCents);
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface CampaignTotals {
  raisedCents: number;
  donors: number;
}

export function campaignTotals(facts: readonly CampaignVoucherFact[]): CampaignTotals {
  let raisedCents = 0;
  let donors = 0;
  for (const f of facts) {
    if (f.recovered) continue;
    raisedCents += netQualifyingCents(f.qualifyingCents, f.orderTotalCents, f.refundedCents);
    if (!f.voided) donors++;
  }
  return { raisedCents, donors };
}

export interface WallLevel {
  levelProductId: number;
  thresholdCents: number;
  names: string[];
}

export interface DonorWall {
  individuals: WallLevel[];
  companies: WallLevel[];
}

/**
 * The wall: valid, listed, not hidden, not recovered (nobody opted in to a wall
 * that did not exist yet). `thresholds` maps each level product to its
 * threshold, which orders the tiers.
 */
export function donorWall(facts: readonly CampaignVoucherFact[], thresholds: ReadonlyMap<number, number>): DonorWall {
  const groups: Record<Audience, Map<number, { at: string; name: string }[]>> = {
    individual: new Map(),
    company: new Map(),
  };
  for (const f of facts) {
    const name = f.wallName?.trim();
    if (f.recovered || f.voided || f.wallHidden || !name || f.levelProductId === null) continue;
    const tier = groups[f.audience].get(f.levelProductId) ?? [];
    tier.push({ at: f.createdAt, name });
    groups[f.audience].set(f.levelProductId, tier);
  }
  const ordered = (group: Map<number, { at: string; name: string }[]>): WallLevel[] =>
    [...group.entries()]
      .map(([levelProductId, entries]) => ({
        levelProductId,
        thresholdCents: thresholds.get(levelProductId) ?? 0,
        names: entries.sort((a, b) => a.at.localeCompare(b.at)).map((e) => e.name),
      }))
      .sort((a, b) => b.thresholdCents - a.thresholdCents);
  return { individuals: ordered(groups.individual), companies: ordered(groups.company) };
}
