import { describe, expect, it } from 'vitest';
import {
  formatMilestones,
  localDayOf,
  normalizeCampaignSlug,
  parseAmount,
  parseLines,
  parseMilestones,
  validDeskPin,
  zonedInstant,
} from './form';
import { campaignPhase } from './window';

describe('dates in the store time zone', () => {
  it('Rome in winter and summer', () => {
    expect(zonedInstant('2026-12-18', '00:00:00', 'Europe/Rome')).toBe('2026-12-18T00:00:00+01:00');
    expect(zonedInstant('2027-05-30', '23:59:59', 'Europe/Rome')).toBe('2027-05-30T23:59:59+02:00');
  });

  it('west of UTC and on a DST day', () => {
    expect(zonedInstant('2027-01-10', '12:00:00', 'America/New_York')).toBe('2027-01-10T12:00:00-05:00');
    expect(zonedInstant('2027-03-28', '23:59:59', 'Europe/Rome')).toBe('2027-03-28T23:59:59+02:00');
  });

  it('round-trips to the date inputs and opens on time', () => {
    const start = zonedInstant('2026-12-18', '00:00:00', 'Europe/Rome')!;
    expect(localDayOf(start, 'Europe/Rome')).toBe('2026-12-18');
    expect(campaignPhase(start, '2027-01-01T00:00:00+01:00', new Date('2026-12-17T23:30:00Z'))).toBe('open');
  });

  it('rejects malformed input', () => {
    expect(zonedInstant('18/12/2026', '00:00:00', 'Europe/Rome')).toBeNull();
    expect(localDayOf('nope', 'Europe/Rome')).toBe('');
  });
});

describe('fields', () => {
  it('slugs', () => {
    expect(normalizeCampaignSlug(' Campagna 2027! ')).toBe('campagna-2027');
    expect(normalizeCampaignSlug('Città--più')).toBe('citta-piu');
  });

  it('amounts in either notation', () => {
    expect(parseAmount('15000', 'EUR')).toBe(1500000);
    expect(parseAmount('15.000', 'EUR')).toBe(1500000);
    expect(parseAmount('15,000.50', 'EUR')).toBe(1500050);
    expect(parseAmount('15000,5', 'EUR')).toBe(1500050);
    expect(parseAmount('€ 30', 'EUR')).toBe(3000);
    expect(parseAmount('', 'EUR')).toBeNull();
    expect(parseAmount('0', 'EUR')).toBeNull();
    expect(parseAmount('abc', 'EUR')).toBeNull();
  });

  it('entitlements, one per line', () => {
    expect(parseLines('Spilla\n\n  Foto con un artista  \n')).toEqual(['Spilla', 'Foto con un artista']);
  });

  it('PIN', () => {
    expect(validDeskPin('2027')).toBe(true);
    expect(validDeskPin('123')).toBe(false);
    expect(validDeskPin('12a4')).toBe(false);
  });
});

describe('milestones', () => {
  it('parse, sort, fall back to the first language, report bad lines', () => {
    const { milestones, bad } = parseMilestones('5000 | Il palco | The stage\n1000 | Le spille\nnope\n2000 |', ['it', 'en'], 'EUR');
    expect(milestones).toEqual([
      { amountCents: 100000, text: { it: 'Le spille', en: 'Le spille' } },
      { amountCents: 500000, text: { it: 'Il palco', en: 'The stage' } },
    ]);
    expect(bad).toEqual(['nope', '2000 |']);
  });

  it('format back for the textarea', () => {
    const { milestones } = parseMilestones('1000 | A | B', ['it', 'en'], 'EUR');
    expect(formatMilestones(milestones, ['it', 'en'], (c) => String(c / 100))).toBe('1000 | A | B');
  });
});
