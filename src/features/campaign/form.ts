/**
 * Admin → Campaign (R13): parsing what the form sends, pure. Dates are typed as
 * days in the store's time zone (a campaign opens at 00:00 of its first day and
 * closes at 23:59:59 of its last) and stored as instants with their offset.
 */
import { toMinorUnits } from '../../money.ts';
import type { Milestone } from './window.ts';
import type { Localized } from './db.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC offset of `timeZone` at `at`, in minutes east of UTC. */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');

/** A wall-clock day and time in `timeZone` → ISO instant with that zone's offset. */
export function zonedInstant(day: string, time: string, timeZone: string): string | null {
  if (!DAY.test(day) || !/^\d{2}:\d{2}:\d{2}$/.test(time)) return null;
  const naive = Date.parse(`${day}T${time}Z`);
  if (!Number.isFinite(naive)) return null;
  // Two passes settle the offset across a DST change on that very day.
  let offset = offsetMinutes(new Date(naive), timeZone);
  offset = offsetMinutes(new Date(naive - offset * 60_000), timeZone);
  const sign = offset >= 0 ? '+' : '-';
  return `${day}T${time}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

/** An instant → the day it falls on in `timeZone` (for the date inputs). */
export function localDayOf(instant: string, timeZone: string): string {
  const t = Date.parse(instant);
  if (!Number.isFinite(t)) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
}

/** A URL slug: lower case letters, digits and single dashes. */
export function normalizeCampaignSlug(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** "15000", "15.000", "15,000.50", "15000,50" → minor units; null if not a positive amount. */
export function parseAmount(input: string, currency: string): number | null {
  const raw = input.trim().replace(/\s|€/g, '');
  if (!raw) return null;
  // The last separator followed by 1–2 digits is the decimal one; others group thousands.
  const m = raw.match(/^(.*?)([.,](\d{1,2}))?$/);
  const whole = (m?.[1] ?? '').replace(/[.,]/g, '');
  if (!/^\d+$/.test(whole)) return null;
  const major = Number(`${whole}.${m?.[3] ?? '0'}`);
  const cents = toMinorUnits(major, currency);
  return cents > 0 ? cents : null;
}

/** One entitlement per line, blank lines dropped, at most 12 of 120 characters. */
export function parseLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 12);
}

/**
 * Milestones as typed: one per line, "amount | text in the first language |
 * text in the second…", in the order of `locales`. A missing text falls back to
 * the first language's.
 */
export function parseMilestones(
  text: string,
  locales: readonly string[],
  currency: string,
): { milestones: Milestone<Localized<string>>[]; bad: string[] } {
  const milestones: Milestone<Localized<string>>[] = [];
  const bad: string[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [amount, ...texts] = line.split('|').map((p) => p.trim());
    const cents = parseAmount(amount, currency);
    if (cents === null || !texts[0]) {
      bad.push(line);
      continue;
    }
    const localized: Localized<string> = {};
    locales.forEach((code, i) => (localized[code] = (texts[i] || texts[0]).slice(0, 200)));
    milestones.push({ amountCents: cents, text: localized });
  }
  milestones.sort((a, b) => a.amountCents - b.amountCents);
  return { milestones, bad };
}

export function formatMilestones(
  milestones: readonly Milestone<Localized<string>>[],
  locales: readonly string[],
  formatMajor: (cents: number) => string,
): string {
  return milestones.map((m) => [formatMajor(m.amountCents), ...locales.map((c) => m.text[c] ?? '')].join(' | ')).join('\n');
}

/** The voucher desk's PIN: 4 to 8 digits. */
export function validDeskPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}
