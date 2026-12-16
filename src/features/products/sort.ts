import { enI18n, type I18n } from '../../i18n/translator.ts';

// Whitelisted sort columns. The query param `sort` maps to a fixed column name
// here, so user input is never interpolated into SQL.
const COLUMNS: Record<string, string> = {
  newest: 'created_at',
  created: 'created_at',
  name: 'name',
  price: 'price_cents',
  stock: 'stock',
  sold: 'sold', // aggregate alias from listAllProducts (units sold, paid orders)
  active: 'active',
  id: 'id',
};

/**
 * The collection's two shelves (owner, 2026-12-16). An «edition» is a category whose slug is
 * `<EDITION_PREFIX><year>` or `<EDITION_PREFIX>logo`; every other category is a kind of item.
 * Both are fixed SQL over the row `p` of products — nothing from the request reaches them.
 * The logo counts as the oldest edition; an item filed under none sorts after all of them.
 */
export const EDITION_PREFIX = 'monopolele-';
const SHELF = (where: string, value: string) =>
  `(SELECT ${value} FROM product_categories sc JOIN categories c ON c.id = sc.category_id WHERE sc.product_id = p.id AND c.slug ${where} '${EDITION_PREFIX}*')`;
const EDITION = SHELF(
  'GLOB',
  `MAX(CASE WHEN c.slug = '${EDITION_PREFIX}logo' THEN 1 ELSE CAST(substr(c.slug, ${EDITION_PREFIX.length + 1}) AS INTEGER) END)`,
);
const KIND = `COALESCE(${SHELF('NOT GLOB', 'MIN(c.id)')}, 1000000)`;

/** Build a safe `ORDER BY` clause from query params (whitelisted col + direction). */
export function orderByClause(
  sort: string | null,
  dir: string | null,
  fallback: { col: string; dir: 'ASC' | 'DESC' } = { col: 'created_at', dir: 'DESC' },
): string {
  if (sort === 'edition' || sort === 'kind') {
    const d = dir?.toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    // Within an edition, by kind; within a kind, newest edition first.
    return sort === 'edition'
      ? `${EDITION} ${d}, ${KIND} ASC, p.id ASC`
      : `${KIND} ${d}, ${EDITION} DESC, p.id ASC`;
  }
  const col = (sort && COLUMNS[sort]) || fallback.col;
  const d =
    dir?.toLowerCase() === 'asc' ? 'ASC' : dir?.toLowerCase() === 'desc' ? 'DESC' : fallback.dir;
  const collate = col === 'name' ? ' COLLATE NOCASE' : ''; // case-insensitive name sort
  // Tiebreak on the unique id (same direction) so equal values still sort
  // deterministically AND flip with direction — e.g. products seeded with the same
  // created_at would otherwise look identical for "Newest" ascending vs descending.
  const tiebreak = col === 'id' ? '' : `, id ${d}`;
  return `${col}${collate} ${d}${tiebreak}`;
}

/**
 * Preset storefront sort options (rendered as links). One entry per field — `dir`
 * is the DEFAULT direction applied when you first pick that field; clicking an
 * already-active field toggles it (the arrow flips), so a field never appears twice.
 * Labels are in `i18n`'s language (the storefront passes the store translator).
 */
export function storeSorts(
  i18n: I18n = enI18n,
): { sort: string; dir: 'asc' | 'desc'; label: string }[] {
  // By name or by date of entry says nothing in a collection filed by edition (owner, 2026-12-16).
  return [
    { sort: 'edition', dir: 'desc', label: i18n.t('catalog.sort.edition') },
    { sort: 'kind', dir: 'asc', label: i18n.t('catalog.sort.kind') },
    { sort: 'price', dir: 'asc', label: i18n.t('catalog.sort.price') },
  ];
}

/** The sort options with English labels. Prefer storeSorts(i18n) for display. */
export const STORE_SORTS = storeSorts();

export type StoreSort = 'edition' | 'kind' | 'price';

export interface StoreSortQuery {
  sort: StoreSort;
  dir: 'asc' | 'desc';
}

/**
 * Canonical storefront sorting. Admin-only columns such as stock/sold stay
 * unavailable on public pages, and equivalent invalid/default query strings
 * collapse to one edge-cache key.
 */
export function parseStoreSortQuery(
  sort: string | null,
  dir: string | null,
): StoreSortQuery {
  const normalizedSort: StoreSort =
    sort === 'price' || sort === 'kind' || sort === 'edition' ? sort : 'edition';
  const normalizedDir = dir?.toLowerCase() === 'asc' ? 'asc' : 'desc';
  return { sort: normalizedSort, dir: normalizedDir };
}
