/**
 * Crowdfunding (R13): a campaign's dates and progress, pure. Dates are stored
 * as ISO instants with their offset, so "open" never depends on where the
 * Worker runs.
 */

export type CampaignPhase = 'upcoming' | 'open' | 'closed';

export function campaignPhase(startsAt: string, endsAt: string, now: Date = new Date()): CampaignPhase {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  const t = now.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || t < start) return 'upcoming';
  return t <= end ? 'open' : 'closed';
}

/** Whole days left until closing, rounded up; 0 once closed or on the last instant. */
export function daysLeft(endsAt: string, now: Date = new Date()): number {
  const end = Date.parse(endsAt);
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, Math.ceil((end - now.getTime()) / 86_400_000));
}

/** Percentage of the goal, whole number, capped at nothing (110 % is news). */
export function goalPercent(raisedCents: number, goalCents: number | null): number | null {
  if (!goalCents || goalCents <= 0) return null;
  return Math.floor((Math.max(0, raisedCents) * 100) / goalCents);
}

export interface Milestone<T = unknown> {
  amountCents: number;
  text: T;
}

/** Milestones in ascending order, each with whether the total has reached it. */
export function milestonesWithStatus<T>(milestones: readonly Milestone<T>[], raisedCents: number) {
  return [...milestones]
    .filter((m) => Number.isInteger(m.amountCents) && m.amountCents > 0)
    .sort((a, b) => a.amountCents - b.amountCents)
    .map((m) => ({ ...m, reached: raisedCents >= m.amountCents }));
}
