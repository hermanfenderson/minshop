import type { Message } from '../../format.ts';

export const catalog = {
  // Catalog list defaults (src/features/products/ProductList.astro).
  'catalog.list.eyebrow': 'Shop',
  'catalog.list.heading': 'All products',

  // Storefront sort options (src/features/products/sort.ts).
  'catalog.sort.newest': 'Newest',
  'catalog.sort.price': 'Price',
  'catalog.sort.name': 'Name',
  'catalog.sort.edition': 'Edition',
  'catalog.sort.kind': 'Type',
  'catalog.shelf.edition': 'Edition',
  'catalog.shelf.edition.all': 'All',
  'catalog.shelf.kind': 'Type',
  'catalog.shelf.kind.all': 'All',
} satisfies Record<`catalog.${string}`, Message>;
