import { rootHref, type Href } from '../../i18n/urls';
import type { D1Database } from '@cloudflare/workers-types';
import { benefitMessageFor, type StoreSettings } from '../settings/db';
import { benefitRules } from '../benefit/mode';
import { amountInputStep, amountInputValue } from '../benefit/amount';
import { getProductBySlug, listProductImages, type Product } from '../products/db';
import { listVariants, listExtras } from '../products/variants';
import { axisField, translatedAxes, variantAxes } from '../products/variantAxes';
import { categoriesForProduct, relatedProducts } from '../categories/db';
import { getRelatedStored, storeRelatedIds } from '../search';
import { enabledMethods } from '../payments';
import { markdownExcerpt, renderMarkdown } from '../pages/markdown.ts';
import { productImageSources, productImageUrl, type ImageDelivery } from '../products/image';
import { sellableStock, stockState } from '../products/stock';
import { catalogPath } from '../settings/home';
import { formatMoney, toMajorUnits, currencyDecimals } from '../../money';
import { requirePublicId } from '../catalog/serialize';
import { buildProductCard } from './productCard';
import { loadTranslations, translatedLocalesByRow } from '../translations/db';
import { languageSettings } from '../i18n/settings';
import { translated, translatedAll } from '../translations/content';
import type {
  ProductDetailModel,
  ProductPurchaseModel,
  ProductSeoModel,
  StorefrontGalleryImage,
  StorefrontImage,
} from './models';

/**
 * The product-detail loader.
 *
 * This route was the densest in the storefront: parallel graph reads, a
 * background backfill, cache tagging, variant and extra availability, gallery
 * derivation, SEO, runtime payment toggles, and two different purchase forms.
 * All of it lives here, so the template receives three finished models and
 * decides only composition.
 *
 * The route keeps what is not presentation: the 404, the metadata tags, the
 * JSON-LD script, and cache tagging.
 */

const RELATED_TARGET = 4;
const HERO_SIZES = '(min-width: 768px) 528px, calc(100vw - 48px)';
const THUMBNAIL_SIZES = '64px';
const RELATED_CARD_SIZES = '(min-width: 1024px) 252px, calc(50vw - 36px)';

export type LoadedProductDetail =
  | { status: 'not_found' }
  | {
      status: 'ok';
      model: ProductDetailModel;
      seo: ProductSeoModel;
      purchase: ProductPurchaseModel;
      /** Cache tags for the response; the route attaches them. */
      cacheTagIds: (string | null)[];
      /** Set when the semantic-neighbour column was empty and should be
       *  backfilled after the response is sent. */
      backfillRelated: (() => Promise<void>) | null;
    };

export interface ProductDetailOptions {
  slug: string | undefined;
  /** A campaign is open: a quick donation goes through the cart page (see
   *  ProductPurchaseModel.buyNowViaCart). */
  campaignOpen?: boolean;
  searchParams: URLSearchParams;
  settings: StoreSettings | undefined;
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
  currency: string;
  /** Intl locale tag prices are formatted in (the store's: `i18n.intl`).
   *  Defaults to en-US, the pre-i18n output. */
  intl?: string;
  /** Absolute origin for SEO URLs. */
  origin: string;
  /** Logical path → public URL. Root by default. */
  href?: Href;
  /** The language of the content translations to read; null/omitted = source text. */
  contentLocale?: string | null;
}

function heroImage(
  product: Product,
  options: ProductDetailOptions,
): StorefrontImage {
  const sources = productImageSources(product.image_key, {
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    usage: 'detail',
    sizes: HERO_SIZES,
  });
  return {
    src: sources.src,
    ...(sources.srcset ? { srcset: sources.srcset } : {}),
    ...(sources.sizes ? { sizes: sources.sizes } : {}),
    alt: product.name,
    // The product hero is the page's LCP candidate.
    priority: true,
  };
}

export async function loadProductDetail(
  db: D1Database,
  options: ProductDetailOptions,
): Promise<LoadedProductDetail> {
  const source = options.slug ? await getProductBySlug(db, options.slug) : null;
  if (!source) return { status: 'not_found' };

  // Independent once the product is known. Run together so an uncached render
  // pays one concurrent wait instead of a serial chain.
  // Which languages this product is a real translation in — only a store with
  // more than one language asks.
  const multilingual = languageSettings(options.settings).enabledLocales.length > 1;
  const [sourceCategories, storedRelated, sourceVariants, sourceExtras, sourceGallery, coverage] = await Promise.all([
    categoriesForProduct(db, source.id),
    getRelatedStored(source, RELATED_TARGET),
    listVariants(db, source.id),
    listExtras(db, source.id),
    listProductImages(db, source.id),
    multilingual ? translatedLocalesByRow(db, 'product', [source]) : Promise.resolve(new Map<number, string[]>()),
  ]);
  const translatedInto = coverage.get(source.id) ?? [];

  const semantic = storedRelated ?? [];
  let sourceRelated = semantic;
  if (sourceRelated.length < RELATED_TARGET) {
    const seen = new Set(sourceRelated.map((p) => p.id));
    const byCategory = await relatedProducts(db, source.id, RELATED_TARGET + semantic.length);
    sourceRelated = [...sourceRelated, ...byCategory.filter((p) => !seen.has(p.id))].slice(0, RELATED_TARGET);
  }

  // Everything the page shows, in the visitor's language: one batched read,
  // field-by-field fallback to the source text. Prices, stock and slugs are
  // the rows' own whatever the language.
  const tr = await loadTranslations(db, options.contentLocale ?? null, {
    product: [source.id, ...sourceRelated.map((p) => p.id)],
    variant: sourceVariants.map((v) => v.id),
    extra: sourceExtras.map((e) => e.id),
    image: sourceGallery.map((g) => g.id),
    category: sourceCategories.map((c) => c.id),
  });
  const product = translated(tr, 'product', source);
  const related = translatedAll(tr, 'product', sourceRelated);
  const variants = translatedAll(tr, 'variant', sourceVariants);
  // Benefit Mode: every price is a minimum, and the one amount is the whole
  // contribution, so add-ons (a price delta on top) are not offered.
  const benefit = benefitRules(options.settings, options.currency);
  const extras = benefit ? [] : translatedAll(tr, 'extra', sourceExtras);
  const gallery = translatedAll(tr, 'image', sourceGallery);
  const categories = translatedAll(tr, 'category', sourceCategories);

  const hasVariants = variants.length > 0;
  const state = stockState(sellableStock(source, source.stock));
  // With variants the inventory unit is the variant, so availability comes from
  // them; otherwise from the product's own stock.
  const soldOut = hasVariants ? variants.every((v) => sellableStock(source, v.stock) <= 0) : state === 'out';

  const variantPrices = variants.map((v) => v.price_cents);
  const displayPriceCents = hasVariants ? Math.min(...variantPrices) : product.price_cents;
  // A minimum contribution reads "from …" like a price range does.
  const priceVaries = Boolean(benefit) || (hasVariants && Math.min(...variantPrices) !== Math.max(...variantPrices));

  // A variant's linked image reaches the markup as the gallery anchor — a pimg_
  // public ID, never the row FK and never the storage key. The old image_key
  // fallback published R2 object names into DOM ids and data-image-id, which is
  // the same boundary violation as leaking a row ID: a public page should say
  // nothing about how the store names its objects.
  const galleryAnchor = (imageId: number | null): string => {
    const image = imageId == null ? undefined : gallery.find((g) => g.id === imageId);
    return image ? requirePublicId(image.public_id, image.id, 'product image') : '';
  };
  const firstInStockIndex = variants.findIndex((v) => sellableStock(source, v.stock) > 0);
  // Axes are read from the SOURCE labels, which the cart resolves against; a
  // translation only renames what the selectors show.
  const axes = variantAxes(source.variant_label, sourceVariants.map((v) => v.label));
  const shownAxes = axes ? translatedAxes(axes, product.variant_label, variants.map((v) => v.label)) : null;

  const images: StorefrontGalleryImage[] = gallery.map((image, index) => {
    const hero = productImageSources(image.image_key, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'detail',
      sizes: HERO_SIZES,
    });
    const thumbnail = productImageSources(image.image_key, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'thumbnail',
      sizes: THUMBNAIL_SIZES,
    });
    return {
      anchor: requirePublicId(image.public_id, image.id, 'product image'),
      // The first frame is what a shopper sees before scrolling, so it is the
      // page's LCP candidate. Saying so on the model keeps the rendered
      // attributes and the fade decision from drifting apart.
      hero: { ...hero, alt: image.alt || product.name, priority: index === 0 },
      thumbnail: { ...thumbnail, alt: '', priority: false },
    };
  });

  const offered = options.settings ? enabledMethods(options.settings) : [];
  const canCheckout = offered.length > 0;
  const cartEnabled = options.settings?.cartEnabled ?? true;
  const buyNowEnabled = options.settings?.buyNowEnabled ?? true;

  const href = options.href ?? rootHref;
  const imagePath = productImageUrl(product.image_key, options.imageBaseUrl);
  const productLd = {
    '@type': 'Product',
    name: product.name,
    // Structured data wants prose, not Markdown syntax characters.
    ...(product.description ? { description: markdownExcerpt(product.description, 5000) } : {}),
    image: new URL(imagePath, options.origin).href,
    offers: {
      '@type': 'Offer',
      // The SAME currency the page displays. These previously disagreed: the
      // header formatted in the store currency while JSON-LD and the live-price
      // script announced the product row's, so a legacy row advertised one
      // currency and rendered another, and picking a variant switched between
      // them mid-page.
      price: toMajorUnits(displayPriceCents, options.currency).toFixed(
        currencyDecimals(options.currency),
      ),
      priceCurrency: options.currency.toUpperCase(),
      // Benefit Mode: the price is the least a supporter may give.
      ...(benefit
        ? {
            priceSpecification: {
              '@type': 'PriceSpecification',
              minPrice: toMajorUnits(displayPriceCents, options.currency).toFixed(currencyDecimals(options.currency)),
              priceCurrency: options.currency.toUpperCase(),
            },
          }
        : {}),
      availability: soldOut ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
    },
  };

  return {
    status: 'ok',
    cacheTagIds: [product.public_id, ...related.map((candidate) => candidate.public_id)],
    backfillRelated:
      storedRelated === null ? () => storeRelatedIds(product.id, RELATED_TARGET) : null,
    seo: {
      title: product.name,
      // Meta/og description: plain text, truncated on a word boundary.
      description: product.description ? markdownExcerpt(product.description, 160) : null,
      imagePath,
      product: productLd,
      translatedInto,
      category: categories[0] ? { name: categories[0].name, slug: categories[0].slug } : null,
    },
    model: {
      id: requirePublicId(product.public_id, product.id, 'product'),
      name: product.name,
      description: product.description,
      descriptionHtml: product.description
        ? renderMarkdown(product.description, { baseUrl: options.imageBaseUrl, href })
        : null,
      formattedPrice: formatMoney(displayPriceCents, options.currency, options.intl),
      priceCents: product.price_cents,
      currency: options.currency,
      priceVaries,
      soldOut,
      // Deliberately never shown for a product with variants: the product-level
      // count means nothing when the variant is the inventory unit.
      lowStock: !hasVariants && state === 'low',
      digitalDelivery: Boolean(product.file_key),
      categories: categories.map((category) => ({
        text: category.name,
        href: href(`/categories/${category.slug}`),
      })),
      images,
      heroImage: heroImage(product, options),
      related: related.map((candidate) =>
        buildProductCard(candidate, {
          href,
          baseUrl: options.imageBaseUrl,
          delivery: options.delivery,
          currency: options.currency,
          intl: options.intl,
          minimumContribution: Boolean(benefit),
          sizes: RELATED_CARD_SIZES,
        }),
      ),
      backHref: href(catalogPath(options.settings?.homePage)),
      error: options.searchParams.get('error'),
    },
    purchase: {
      productId: requirePublicId(product.public_id, product.id, 'product'),
      cartAction: href('/api/cart'),
      expressAction: href('/express'),
      buyNowViaCart: Boolean(benefit) && cartEnabled && options.campaignOpen === true,
      hasOptions: hasVariants || extras.length > 0 || Boolean(benefit),
      soldOut,
      showAddToCart: cartEnabled,
      // Buy now is express (it skips the cart), so it survives the cart being
      // switched off — but not the absence of any rail that can take money.
      showBuyNow: buyNowEnabled && canCheckout,
      variantLabel: product.variant_label,
      axes: axes
        ? axes.names.map((name, axis) => ({
            name: shownAxes!.names[axis],
            field: axisField(axis),
            values: axes.values[axis].map((_, index) => {
              const rows = axes.combos.flatMap((combo, row) => (combo[axis] === index ? [row] : []));
              return {
                index,
                label: shownAxes!.values[axis][index],
                soldOut: rows.every((row) => sellableStock(source, variants[row].stock) <= 0),
                defaultSelected: firstInStockIndex !== -1 && axes.combos[firstInStockIndex][axis] === index,
              };
            }),
          }))
        : null,
      variants: variants.map((variant, index) => ({
        id: requirePublicId(variant.public_id, variant.id, 'variant'),
        label: variant.label,
        formattedPrice: formatMoney(variant.price_cents, options.currency, options.intl),
        priceCents: variant.price_cents,
        soldOut: sellableStock(source, variant.stock) <= 0,
        defaultSelected: index === firstInStockIndex,
        imageAnchor: galleryAnchor(variant.image_id),
        options: axes ? axes.combos[index] : [],
      })),
      extras: extras.map((extra) => ({
        id: requirePublicId(extra.public_id, extra.id, 'extra'),
        label: extra.label,
        formattedPriceDelta: formatMoney(extra.price_delta_cents, options.currency, options.intl),
        priceDeltaCents: extra.price_delta_cents,
      })),
      contribution: benefit
        ? (() => {
            const minimum = firstInStockIndex !== -1 ? variants[firstInStockIndex].price_cents : displayPriceCents;
            return {
              field: 'amount' as const,
              value: amountInputValue(minimum, options.currency),
              min: amountInputValue(minimum, options.currency),
              max: amountInputValue(benefit.capCents, options.currency),
              step: amountInputStep(options.currency),
              formattedMinimum: formatMoney(minimum, options.currency, options.intl),
              encouragement: benefitMessageFor(options.settings, options.contentLocale ?? null),
            };
          })()
        : null,
    },
  };
}
