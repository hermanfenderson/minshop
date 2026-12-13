import { describe, expect, it } from 'vitest';
import { campaignTotals, donorWall, supporterMap, type CampaignVoucherFact } from './stats';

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

describe('campaignTotals', () => {
  it('adds what each order still gives, and counts valid donors', () => {
    expect(
      campaignTotals([
        fact(),
        fact({ qualifyingCents: 3000, orderTotalCents: 5500 }), // perk excess: only the campaign's part
        fact({ qualifyingCents: 4000, orderTotalCents: 4000, refundedCents: 3000, voided: true }), // 10 € left
      ]),
    ).toEqual({ raisedCents: 7000, donors: 2 });
  });

  it('never counts recovered vouchers', () => {
    expect(campaignTotals([fact({ recovered: true }), fact()])).toEqual({ raisedCents: 3000, donors: 1 });
  });
});

describe('donorWall', () => {
  const thresholds = new Map([
    [10, 3000],
    [11, 10000],
    [20, 25000],
  ]);

  it('groups persons and companies, highest level first, in order of arrival', () => {
    const wall = donorWall(
      [
        fact({ wallName: 'Second', createdAt: '2027-01-11 10:00:00' }),
        fact({ wallName: 'First', createdAt: '2027-01-10 10:00:00' }),
        fact({ levelProductId: 11, wallName: 'Big' }),
        fact({ levelProductId: 20, audience: 'company', wallName: 'ACME' }),
      ],
      thresholds,
    );
    expect(wall.individuals).toEqual([
      { levelProductId: 11, thresholdCents: 10000, names: ['Big'] },
      { levelProductId: 10, thresholdCents: 3000, names: ['First', 'Second'] },
    ]);
    expect(wall.companies).toEqual([{ levelProductId: 20, thresholdCents: 25000, names: ['ACME'] }]);
  });

  it('leaves out the unlisted, the hidden, the voided and the recovered', () => {
    const wall = donorWall(
      [
        fact({ wallName: null }),
        fact({ wallName: '   ' }),
        fact({ wallHidden: true }),
        fact({ voided: true }),
        fact({ recovered: true }),
      ],
      thresholds,
    );
    expect(wall).toEqual({ individuals: [], companies: [] });
  });
});

describe('supporterMap', () => {
  const point = (name: string, over: Partial<NonNullable<CampaignVoucherFact['mapPoint']>> = {}) => ({
    name, address: 'Via Roma 1, Monopoli', website: null, lat: 40.95, lng: 17.3, hidden: false, ...over,
  });
  it('shows confirmed companies from valid donations, once each, by name, without amounts', () => {
    const map = supporterMap([
      fact({ audience: 'company', mapPoint: point('Zeta') }),
      fact({ audience: 'company', mapPoint: point('Alfa') }),
      fact({ audience: 'company', mapPoint: point('Alfa') }),
      fact({ audience: 'company', mapPoint: point('Hidden', { hidden: true }) }),
      fact({ audience: 'company', voided: true, mapPoint: point('Voided') }),
      fact({ audience: 'company', recovered: true, mapPoint: point('Recovered') }),
      fact({ audience: 'company', mapPoint: null }),
      fact({ audience: 'individual', mapPoint: point('Person') }),
    ]);
    expect(map.map((p) => p.name)).toEqual(['Alfa', 'Zeta']);
    expect(Object.keys(map[0])).toEqual(['name', 'address', 'website', 'lat', 'lng', 'levelProductId', 'photoKey']);
  });
  it('keeps the highest level when a company gave more than once, and the photo', () => {
    const map = supporterMap([
      fact({ audience: 'company', levelProductId: 1, qualifyingCents: 25000, mapPoint: point('Bar', { photoKey: 'media/bar.webp' }) }),
      fact({ audience: 'company', levelProductId: 2, qualifyingCents: 50000, mapPoint: point('Bar') }),
    ]);
    expect(map).toHaveLength(1);
    expect(map[0].levelProductId).toBe(2);
    expect(map[0].photoKey).toBe('media/bar.webp');
  });
});
