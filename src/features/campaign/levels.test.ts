import { describe, expect, it } from 'vitest';
import {
  cartInvite,
  chooserSteps,
  excessCents,
  generateVoucherCode,
  levelFor,
  levelProblem,
  netQualifyingCents,
  normalizeVoucherCode,
  qualify,
  recoveredLevel,
  voucherStillValid,
  type CampaignLevel,
  type QualifyOptions,
} from './levels';

// Monopolele 2027: individuals 30 / 100 / 250 €, companies 250 / 500 / 1,000 €.
const levels: CampaignLevel[] = [
  { productId: 1, audience: 'individual', thresholdCents: 3000 },
  { productId: 2, audience: 'individual', thresholdCents: 10000 },
  { productId: 3, audience: 'individual', thresholdCents: 25000 },
  { productId: 11, audience: 'company', thresholdCents: 25000 },
  { productId: 12, audience: 'company', thresholdCents: 50000 },
  { productId: 13, audience: 'company', thresholdCents: 100000 },
];
const GRATITUDE = 99;
const opts = (over: Partial<QualifyOptions> = {}): QualifyOptions => ({
  levels,
  freeDonationProductId: GRATITUDE,
  audience: 'individual',
  excessCounts: true,
  ...over,
});
const tee = (price: number, min = 2500, quantity = 1) => ({ productId: 50, priceCents: price, minPriceCents: min, quantity });

describe('levelFor', () => {
  it('picks the highest threshold reached, for the audience only', () => {
    expect(levelFor(levels, 'individual', 2999)).toBeNull();
    expect(levelFor(levels, 'individual', 3000)?.productId).toBe(1);
    expect(levelFor(levels, 'individual', 99999)?.productId).toBe(3);
    expect(levelFor(levels, 'company', 30000)?.productId).toBe(11);
    expect(levelFor(levels, 'company', 10000)).toBeNull();
  });
});

describe('qualify', () => {
  it('a level product names the level and counts what was paid for it', () => {
    const q = qualify([{ productId: 2, priceCents: 15000, minPriceCents: 10000, quantity: 1 }, tee(2500)], opts());
    expect(q).toEqual({ source: 'level', level: levels[1], qualifyingCents: 15000 });
  });

  it('a level counts even when the excess rule is off', () => {
    const q = qualify([{ productId: 1, priceCents: 3000, minPriceCents: 3000, quantity: 1 }], opts({ excessCounts: false }));
    expect(q?.source).toBe('level');
  });

  it('the excess above the perks reaches a level: 25 € tee paid 55 € → Friend', () => {
    expect(qualify([tee(5500)], opts())).toEqual({ source: 'excess', level: levels[0], qualifyingCents: 3000 });
  });

  it('the free donation counts in full, added to the perks excess', () => {
    const lines = [tee(4000), { productId: GRATITUDE, priceCents: 9000, minPriceCents: 100, quantity: 1 }];
    expect(qualify(lines, opts())).toMatchObject({ source: 'excess', level: { productId: 2 }, qualifyingCents: 10500 });
  });

  it('nothing below the lowest threshold, nothing for standard lines', () => {
    expect(qualify([tee(5000)], opts())).toBeNull();
    expect(qualify([{ productId: 7, priceCents: 90000, minPriceCents: null, quantity: 1 }], opts())).toBeNull();
  });

  it('a company reaches the company levels through the excess', () => {
    const big = [{ productId: GRATITUDE, priceCents: 60000, minPriceCents: 100, quantity: 1 }];
    expect(qualify(big, opts({ audience: 'company' }))?.level.productId).toBe(12);
    expect(qualify(big, opts())?.level.productId).toBe(3);
  });

  it('no excess level when the campaign turns the rule off', () => {
    expect(qualify([tee(9000)], opts({ excessCounts: false }))).toBeNull();
  });

  it('quantity multiplies the excess', () => {
    expect(excessCents([tee(4000, 2500, 2)], null)).toBe(3000);
  });
});

describe('refunds', () => {
  it('spread in proportion over the order', () => {
    expect(netQualifyingCents(3000, 3000, 0)).toBe(3000);
    expect(netQualifyingCents(3000, 6000, 3000)).toBe(1500);
    expect(netQualifyingCents(3000, 3000, 3000)).toBe(0);
    expect(netQualifyingCents(3000, 0, 0)).toBe(0);
  });

  it('a voucher survives while some level is still reached', () => {
    expect(voucherStillValid(levels, 'individual', 3000)).toBe(true);
    expect(voucherStillValid(levels, 'individual', 1500)).toBe(false);
  });
});

describe('voucher codes', () => {
  it('two groups of four from the unambiguous alphabet', () => {
    for (let i = 0; i < 50; i++) expect(generateVoucherCode()).toMatch(/^[34679ACDEFGHJKMNPQRTUVWXY]{4}-[34679ACDEFGHJKMNPQRTUVWXY]{4}$/);
  });

  it('accepts a code however it was typed', () => {
    expect(normalizeVoucherCode(' k7m4 - 9xwd ')).toBe('K7M4-9XWD');
    expect(normalizeVoucherCode('K7M49XWD')).toBe('K7M4-9XWD');
    expect(normalizeVoucherCode('K7M4-9XW')).toBeNull();
    expect(normalizeVoucherCode('K0M4-9XWD')).toBeNull();
  });
});

describe('levelProblem', () => {
  const audiences = new Map<number, 'individual' | 'company'>([
    [1, 'individual'],
    [2, 'company'],
  ]);
  const line = (productId: number, quantity = 1) => ({ productId, quantity });

  it('ignores baskets with no level', () => {
    expect(levelProblem([line(9, 3)], audiences, 'person')).toBeNull();
  });
  it('allows one level that matches the donor', () => {
    expect(levelProblem([line(1), line(9)], audiences, 'person')).toBeNull();
    expect(levelProblem([line(2)], audiences, 'company')).toBeNull();
  });
  it('refuses two levels, or two units of one', () => {
    expect(levelProblem([line(1), line(2)], audiences, 'company')).toBe('several');
    expect(levelProblem([line(1, 2)], audiences, 'person')).toBe('several');
  });
  it('keeps company levels for companies and individual levels for persons', () => {
    expect(levelProblem([line(2)], audiences, 'person')).toBe('company-only');
    expect(levelProblem([line(1)], audiences, 'company')).toBe('person-only');
  });
});

describe('recoveredLevel (free donations made before the campaign)', () => {
  const FREE = GRATITUDE;
  const gift = (cents: number) => ({ productId: FREE, priceCents: cents, minPriceCents: 100, quantity: 1 });
  const perk = { productId: 50, priceCents: 9000, minPriceCents: 2500, quantity: 1 };

  it('gives the level the free donation reaches', () => {
    expect(recoveredLevel([gift(3000)], FREE, levels, 'individual', 3000, 0)?.level.thresholdCents).toBe(3000);
    expect(recoveredLevel([gift(12000)], FREE, levels, 'individual', 12000, 0)?.level.thresholdCents).toBe(10000);
    expect(recoveredLevel([gift(2900)], FREE, levels, 'individual', 2900, 0)).toBeNull();
  });

  it('ignores the excess over perks: only the free donation is recovered', () => {
    expect(recoveredLevel([perk, gift(1000)], FREE, levels, 'individual', 10000, 0)).toBeNull();
  });

  it('decides on what remains after refunds, keeping the gross as qualifying', () => {
    const r = recoveredLevel([gift(4000)], FREE, levels, 'individual', 4000, 500);
    expect(r).toMatchObject({ qualifyingCents: 4000, netCents: 3500 });
    expect(recoveredLevel([gift(4000)], FREE, levels, 'individual', 4000, 2000)).toBeNull();
  });

  it('needs a free donation product', () => {
    expect(recoveredLevel([gift(5000)], null, levels, 'individual', 5000, 0)).toBeNull();
  });
});

describe('cartInvite', () => {
  const free = (cents: number) => ({ productId: GRATITUDE, priceCents: cents, minPriceCents: 100, quantity: 1 });

  it('offers the first level, full, when the free donation is below it', () => {
    expect(cartInvite([free(1000)], opts())).toEqual({ kind: 'missing', level: levels[0], missingCents: 2000, amountCents: 3000 });
    expect(cartInvite([tee(2500)], opts())).toEqual({ kind: 'missing', level: levels[0], missingCents: 3000, amountCents: 3000 });
    // What was given above a perk's minimum does not shorten the way: the level is full.
    expect(cartInvite([tee(3500), free(500)], opts())).toEqual({ kind: 'missing', level: levels[0], missingCents: 2500, amountCents: 3000 });
  });

  it('turns a free donation that reaches a level into that level, at the same amount', () => {
    expect(cartInvite([free(4500)], opts())).toEqual({ kind: 'reached', level: levels[0], amountCents: 4500 });
    expect(cartInvite([tee(2500), free(12000)], opts())).toEqual({ kind: 'reached', level: levels[1], amountCents: 12000 });
  });

  it('names the level the excess alone reaches, with nothing to swap', () => {
    expect(cartInvite([tee(6000), free(500)], opts())).toEqual({ kind: 'excess', level: levels[0] });
    expect(cartInvite([tee(6000), free(500)], opts({ excessCounts: false }))?.kind).toBe('missing');
  });

  it('is silent with a level in the basket or without levels for the audience', () => {
    expect(cartInvite([{ productId: 1, priceCents: 3000, minPriceCents: 3000, quantity: 1 }, free(1000)], opts())).toBeNull();
    expect(cartInvite([free(1000)], opts({ levels: levels.filter((l) => l.audience === 'company') }))).toBeNull();
  });
});

describe('chooserSteps', () => {
  it('runs from the first threshold to twice the last, through every threshold', () => {
    expect(chooserSteps([3000, 10000, 25000], 100, 1000000)).toEqual([3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 30000, 40000, 50000]);
  });
  it('keeps an odd threshold and stops at the cap', () => {
    expect(chooserSteps([3500, 10000], 100, 12000)).toEqual([3500, 4000, 5000, 7500, 10000]);
    expect(chooserSteps([], 100, 12000)).toEqual([]);
  });
});
