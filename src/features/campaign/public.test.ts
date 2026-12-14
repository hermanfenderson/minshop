import { describe, expect, it } from 'vitest';
import { campaignJson, CAMPAIGN_JSON_SCHEMA, type CampaignJsonInput } from './public';
import type { CampaignVoucherFact } from './stats';

const fact = (over: Partial<CampaignVoucherFact> = {}): CampaignVoucherFact => ({
  levelProductId: 10,
  audience: 'individual',
  qualifyingCents: 3000,
  orderTotalCents: 3000,
  refundedCents: 0,
  voided: false,
  recovered: false,
  wallHidden: false,
  wallName: 'Ada L',
  createdAt: '2027-01-10 10:00:00',
  ...over,
});

const input = (over: Partial<CampaignJsonInput> = {}): CampaignJsonInput => ({
  campaign: {
    slug: 'campaign-2027',
    starts_at: '2026-12-18T00:00:00+01:00',
    ends_at: '2027-02-28T23:59:59+01:00',
    goal_cents: 3_000_000,
    goal_public: 0,
    video_url: 'https://www.youtube-nocookie.com/embed/x',
    texts: JSON.stringify({
      en: { name: 'Campaign 2027', intro: 'Why', funds: 'Where', invite: 'checkout only', companyNote: 'private', pageUrl: 'https://monopolele.com/2027/campaign/' },
      it: { name: 'Campagna 2027', intro: '  ', pageUrl: 'https://monopolele.com/it/2027/campaign/' },
    }),
    milestones: JSON.stringify([{ amountCents: 5000, text: { en: 'Sound', it: 'Audio' } }]),
  },
  currency: 'eur',
  levels: [
    { productId: 11, audience: 'individual', thresholdCents: 10000 },
    { productId: 20, audience: 'company', thresholdCents: 25000 },
    { productId: 10, audience: 'individual', thresholdCents: 3000 },
  ],
  levelNames: new Map<number, Record<string, string>>([
    [10, { '*': 'Friend', it: 'Amico' }],
    [11, { '*': 'Supporter' }],
    [20, { '*': 'Neighbour company', it: 'Impresa vicina' }],
  ]),
  offers: new Map<number, { publicId: string | null; slug: string; available: boolean; gives: Record<string, string[]> }>([
    [10, { publicId: 'prod_friend00001', slug: 'friend', available: true, gives: { en: ['Donor pin'], it: ['Spilletta'] } }],
    [11, { publicId: 'prod_support0001', slug: 'supporter', available: false, gives: {} }],
  ]),
  facts: [fact(), fact({ levelProductId: 20, audience: 'company', qualifyingCents: 25000, orderTotalCents: 25000, wallName: 'ACME' })],
  sourceLocale: 'en',
  now: new Date('2027-01-10T10:00:00Z'),
  ...over,
});

describe('campaignJson', () => {
  it('is null before the campaign opens: its texts and goal may be drafts', () => {
    expect(campaignJson(input({ now: new Date('2026-12-01T10:00:00Z') }))).toBeNull();
  });

  it('describes an open campaign with its numbers, levels and wall', () => {
    const json = campaignJson(input())!;
    expect(json.schema).toBe(CAMPAIGN_JSON_SCHEMA);
    expect(json.status).toBe('open');
    expect(json.daysLeft).toBe(50);
    expect(json.raisedCents).toBe(28000);
    expect(json.donors).toBe(2);
    expect(json.milestones).toEqual([{ amountCents: 5000, text: { en: 'Sound', it: 'Audio' }, reached: true }]);
    expect(json.levels.map((l) => [l.audience, l.thresholdCents, l.name])).toEqual([
      ['individual', 3000, { en: 'Friend', it: 'Amico' }],
      ['individual', 10000, { en: 'Supporter' }],
      ['company', 25000, { en: 'Neighbour company', it: 'Impresa vicina' }],
    ]);
    expect(json.levels[0]).toMatchObject({ productId: 'prod_friend00001', slug: 'friend', available: true, gives: { it: ['Spilletta'] } });
    expect(json.levels[1].available).toBe(false); // inactive product
    expect(json.levels[2]).toMatchObject({ productId: null, available: false }); // no offer known
    expect(json.wall.individuals).toEqual([{ thresholdCents: 3000, level: { en: 'Friend', it: 'Amico' }, names: ['Ada L'] }]);
    expect(json.wall.companies[0].names).toEqual(['ACME']);
  });

  it('publishes only the public texts, and the goal only when made public', () => {
    const json = campaignJson(input())!;
    expect(json.name).toEqual({ en: 'Campaign 2027', it: 'Campagna 2027' });
    expect(json.intro).toEqual({ en: 'Why' });
    expect(json.pageUrl).toEqual({ en: 'https://monopolele.com/2027/campaign/', it: 'https://monopolele.com/it/2027/campaign/' });
    expect(JSON.stringify(json)).not.toContain('checkout only');
    expect(JSON.stringify(json)).not.toContain('private');
    expect(json.goal).toBeNull();
    expect(JSON.stringify(json)).not.toContain('3000000');
    const open = campaignJson(input({ campaign: { ...input().campaign, goal_public: 1 } }))!;
    expect(open.goal).toEqual({ cents: 3_000_000, percent: 0 });
  });

  it('a closed campaign keeps its final numbers and wall, with no days left', () => {
    const json = campaignJson(input({ now: new Date('2027-06-01T10:00:00Z') }))!;
    expect(json.status).toBe('closed');
    expect(json.daysLeft).toBe(0);
    expect(json.raisedCents).toBe(28000);
    expect(json.wall.individuals[0].names).toEqual(['Ada L']);
    expect(json.levels.some((l) => l.available)).toBe(false);
  });
});
