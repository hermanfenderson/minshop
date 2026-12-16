import { EDITION_PREFIX } from '../products/sort.ts';
import type { StorefrontLink } from './models';

/**
 * The collection's two shelves (owner, 2026-12-16): the same top-level categories, read as
 * editions of the festival (newest first, the logo last) and as types of item. A store with no
 * edition category has no shelves, and its pages stay as they were.
 *
 * Pure: links in, links out. The free donation has its own place on the «Support» page and is
 * never a shelf.
 */
export interface ShelfLink extends StorefrontLink {
  current: boolean;
}
export interface Shelf {
  key: 'edition' | 'kind';
  /** «All»: the whole collection; current when no link of this shelf is. */
  all: ShelfLink;
  links: ShelfLink[];
}

const NOT_A_SHELF = /\/categories\/gratitude$/;
const edition = (href: string): string | null =>
  new RegExp(`/categories/${EDITION_PREFIX}(\\d{4}|logo)$`).exec(href)?.[1] ?? null;
const rank = (href: string): number => (edition(href) === 'logo' ? 0 : Number(edition(href)));

export function buildShelves(
  categories: StorefrontLink[],
  allHref: string,
  currentHref: string | null = null,
): Shelf[] {
  const links = categories.filter((c) => !NOT_A_SHELF.test(c.href));
  const editions = links.filter((c) => edition(c.href)).sort((a, b) => rank(b.href) - rank(a.href));
  if (editions.length === 0) return [];
  const kinds = links.filter((c) => !edition(c.href));
  const shelf = (key: Shelf['key'], of: StorefrontLink[]): Shelf => {
    const marked = of.map((c) => ({ ...c, current: c.href === currentHref }));
    return {
      key,
      all: { text: '', href: allHref, current: !marked.some((c) => c.current) },
      links: marked,
    };
  };
  return [shelf('edition', editions), shelf('kind', kinds)].filter((s) => s.links.length > 0);
}
