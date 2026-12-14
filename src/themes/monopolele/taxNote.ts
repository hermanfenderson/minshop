/**
 * STORE-OWNED. The tax treatment of donations to Associazione Voltare Pagina
 * ETS, said where a donation is chosen and for whom it applies (owner,
 * 2026-12-14): a person's campaign level says the persons' rule, a company
 * level the companies' one, and the pages anyone may donate from (the
 * catalogue, a perk, the freewill donation) both. The same words as the
 * campaign page of the website.
 */
export type TaxAudience = 'person' | 'company' | 'both';

const NOTE = {
  it: {
    person: 'Per chi paga le tasse in Italia le donazioni sono detraibili al 30% (fino a 30.000 € l’anno) o, in alternativa, deducibili fino al 10% del reddito complessivo.',
    company: 'Per le imprese le donazioni sono deducibili nel limite del 10% del reddito complessivo dichiarato.',
  },
  en: {
    person: 'If you pay taxes in Italy, donations give you a 30% tax credit (up to €30,000 a year) or, alternatively, a deduction of up to 10% of your total income.',
    company: 'For companies that pay taxes in Italy, donations are deductible up to 10% of declared total income.',
  },
} as const;

export function taxNote(locale: string, audience: TaxAudience = 'both'): string {
  const note = NOTE[locale === 'it' ? 'it' : 'en'];
  return audience === 'both' ? `${note.person} ${note.company}` : note[audience];
}

/**
 * Whom a product page speaks to: the campaign's levels are for persons or for
 * companies (a company level says so in its name); everything else is open to both.
 */
export function taxAudienceOf(name: string, categoryHrefs: readonly string[]): TaxAudience {
  if (!categoryHrefs.some((href) => /\/categories\/campa(?:gna|ign)-/.test(href))) return 'both';
  return /compan|aziend|impres/i.test(name) ? 'company' : 'person';
}
