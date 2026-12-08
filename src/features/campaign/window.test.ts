import { describe, expect, it } from 'vitest';
import { campaignPhase, daysLeft, goalPercent, milestonesWithStatus } from './window';

const start = '2026-12-18T00:00:00+01:00';
const end = '2027-02-28T23:59:59+01:00';

describe('campaignPhase', () => {
  it('upcoming, open, closed by instant', () => {
    expect(campaignPhase(start, end, new Date('2026-12-17T22:59:59Z'))).toBe('upcoming');
    expect(campaignPhase(start, end, new Date('2026-12-17T23:00:00Z'))).toBe('open');
    expect(campaignPhase(start, end, new Date('2027-02-28T22:59:59Z'))).toBe('open');
    expect(campaignPhase(start, end, new Date('2027-02-28T23:00:00Z'))).toBe('closed');
  });

  it('bad dates never open a campaign', () => {
    expect(campaignPhase('nope', end, new Date('2027-01-01T00:00:00Z'))).toBe('upcoming');
  });
});

describe('progress', () => {
  it('days left round up and stop at zero', () => {
    expect(daysLeft(end, new Date('2027-02-28T12:00:00Z'))).toBe(1);
    expect(daysLeft(end, new Date('2027-03-02T00:00:00Z'))).toBe(0);
  });

  it('percentage only with a goal', () => {
    expect(goalPercent(1500, 3000)).toBe(50);
    expect(goalPercent(3300, 3000)).toBe(110);
    expect(goalPercent(100, null)).toBeNull();
  });

  it('milestones sorted, with reached flags', () => {
    const m = milestonesWithStatus(
      [
        { amountCents: 500000, text: 'b' },
        { amountCents: 100000, text: 'a' },
      ],
      200000,
    );
    expect(m.map((x) => [x.text, x.reached])).toEqual([
      ['a', true],
      ['b', false],
    ]);
  });
});
