import { describe, expect, it } from 'vitest';
import { buildShelves } from './shelves';

const link = (slug: string) => ({ text: slug, href: `/it/support/categories/${slug}` });
const all = '/it/support/products';

describe('buildShelves', () => {
  const categories = ['gratitude', 'monopolele-2022', 'shirts', 'monopolele-logo', 'monopolele-2026', 'mugs'].map(link);

  it('reads editions newest first with the logo last, and the rest as types', () => {
    const [editions, kinds] = buildShelves(categories, all);
    expect(editions.links.map((l) => l.text)).toEqual(['monopolele-2026', 'monopolele-2022', 'monopolele-logo']);
    expect(kinds.links.map((l) => l.text)).toEqual(['shirts', 'mugs']);
  });

  it('marks «all» on the whole collection and the category on its own page', () => {
    expect(buildShelves(categories, all).every((s) => s.all.current)).toBe(true);
    const [editions, kinds] = buildShelves(categories, all, link('shirts').href);
    expect(editions.all.current).toBe(true);
    expect(kinds.all.current).toBe(false);
    expect(kinds.links.find((l) => l.current)?.text).toBe('shirts');
    expect(kinds.all.href).toBe(all);
  });

  it('gives no shelves to a store without editions', () => {
    expect(buildShelves([link('shirts'), link('mugs')], all)).toEqual([]);
  });
});
