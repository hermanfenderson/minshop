import { describe, expect, it } from 'vitest';
import { campaignTotals, donorWall, type CampaignVoucherFact } from './stats';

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
