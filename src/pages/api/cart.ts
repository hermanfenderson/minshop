import { readForm } from '../../features/http/form';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { readCart, writeCart, CART_QTY_MAX } from '../../features/cart/cart';
import { cartKey, lineUnitPriceCents, parseCartKey } from '../../features/cart/key';
import { getProductByPublicId, type Product } from '../../features/products/db';
import { listVariants, getExtrasByPublicIds, type ProductVariant } from '../../features/products/variants';
import { parsePublicId } from '../../features/ids/publicId.ts';
import { getStoreSettings } from '../../features/settings/db';
import { translatedPurchase, translatedVariantLabel } from '../../features/translations/db';
import { chosenVariantPublicId } from '../../features/products/variantAxes';
import { purchaseLineName } from '../../features/cart/lineName';
import { benefitRules, isSingleUnitContribution } from '../../features/benefit/mode';
import { readContribution } from '../../features/benefit/amount';
import { contributionError } from '../../features/benefit/messages';
import { getConfig } from '../../config';
import { getCampaignLevels, getOpenCampaign, levelAudiences, levelOffers, levelPublicIds, levelsOnSale } from '../../features/campaign/db';
import { settledLevelLine } from '../../features/campaign/levels';
import { findFreeDonationProduct } from '../../features/benefit/freeDonation';

export const prerender = false;

// POST /api/cart — add / update / remove a line, then back to the cart.
// Lines are keyed by product[:variant][#extras] public-ID tuples. `add` resolves
// the chosen variant + extras (validated against D1); `update`/`remove` act on
// the line key. Numeric row IDs are never accepted.
export const POST: APIRoute = async ({ request, cookies, url, redirect, locals }) => {
  const { t } = locals.i18n;
  const form = await readForm(request);
  const action = String(form.get('_action'));
  const cart = readCart(cookies);
  const partial = request.headers.get('x-partial') === '1';
  const settings = await getStoreSettings(env.DB);
  // Cart switched off in Settings → browse-only; refuse all cart mutations.
  if (!settings.cartEnabled) {
    return partial ? new Response(null, { status: 204 }) : redirect(locals.urls.home(), 303);
  }
  // Set by `settle` when a free donation joined the level: the cart then says so.
  let summed = false;
  const done = () =>
    partial
      ? new Response(null, { status: 204 })
      : redirect(summed ? locals.urls.href('/cart?summed=1') : locals.urls.cart(), 303);
  const currency = getConfig().currency;
  const benefit = benefitRules(settings, currency);

  /**
   * Benefit Mode: the supporter's amount for one unit of this line, checked
   * against the current minimum, or the refusal to show them.
   */
  const chosenAmount = async (
    product: Product,
    variant: ProductVariant | null,
  ): Promise<{ ok: true; cents: number } | { ok: false; message: string }> => {
    const minimumCents = lineUnitPriceCents(product.price_cents, variant, []);
    const raw = form.get('amount');
    // No field (an old page, a crafted post) means the minimum, never a guess.
    const result = raw == null ? { ok: true as const, cents: minimumCents } : readContribution(String(raw), currency, minimumCents, benefit!.capCents);
    if (result.ok) return result;
    const shown = await translatedPurchase(env.DB, locals.contentLocale, product, variant, []);
    return {
      ok: false,
      message: contributionError(locals.i18n, result.problem, {
        name: purchaseLineName(shown.product, shown.variant, []),
        minimumCents,
        capCents: benefit!.capCents,
        currency,
      }),
    };
  };

  /**
   * Crowdfunding (R13; owner, 2026-12-14): everything given to the campaign is
   * summed, and the basket shows it. With a level in the basket the free
   * donation joins its line, and the line's product becomes the level that
   * amount reaches — so Roadie 30 € plus 70 € free reads «Fonico, 100 €», which
   * is what the order earns (`qualify` sums the same way at settlement).
   */
  const settle = async () => {
    const campaign = benefit ? await getOpenCampaign(env.DB) : null;
    if (!campaign) return;
    const levels = await getCampaignLevels(env.DB, campaign);
    const offers = await levelOffers(env.DB, levels.map((l) => l.productId));
    const byPublicId = new Map(levels.flatMap((l) => {
      const publicId = offers.get(l.productId)?.publicId;
      return publicId ? [[publicId, l] as const] : [];
    }));
    const free = await findFreeDonationProduct(env.DB);
    let heldKey: string | null = null;
    const freeKeys: string[] = [];
    let freeCents = 0;
    for (const key of Object.keys(cart)) {
      const parsed = parseCartKey(key);
      if (!parsed) continue;
      if (byPublicId.has(parsed.productPublicId)) {
        if (heldKey) return; // two levels: not a basket this rule settles
        heldKey = key;
      } else if (free?.public_id && parsed.productPublicId === free.public_id) {
        freeKeys.push(key);
        freeCents += (parsed.amountCents ?? free.price_cents) * cart[key];
      }
    }
    const held = heldKey ? parseCartKey(heldKey) : null;
    if (!heldKey || !held) return;
    const bought = byPublicId.get(held.productPublicId)!;
    const available = levels.filter((l) => offers.get(l.productId)?.available);
    const next = settledLevelLine(bought, held.amountCents ?? bought.thresholdCents, freeCents, available, benefit!.capCents);
    const publicId = next ? offers.get(next.level.productId)?.publicId : null;
    if (!next || !publicId) return;
    delete cart[heldKey];
    for (const key of freeKeys) delete cart[key];
    cart[cartKey(publicId, null, [], next.amountCents)] = 1;
    summed = freeCents > 0;
  };

  // ── amount (Benefit Mode): change the contribution of one line ───────────────
  if (action === 'amount' && benefit) {
    const key = String(form.get('key') ?? '');
    const parsed = parseCartKey(key);
    const qty = cart[key];
    const product = parsed && qty ? await getProductByPublicId(env.DB, parsed.productPublicId) : null;
    if (!parsed || !product || !product.active || !product.public_id) return done();
    const variant = parsed.variantPublicId
      ? ((await listVariants(env.DB, product.id)).find((v) => v.public_id === parsed.variantPublicId) ?? null)
      : null;
    if (parsed.variantPublicId && !variant) return done();
    const amount = await chosenAmount(product, variant);
    if (!amount.ok) {
      return partial
        ? new Response(null, { status: 204 })
        : redirect(locals.urls.href(`/cart?error=${encodeURIComponent(amount.message)}`), 303);
    }
    delete cart[key];
    const next = cartKey(product.public_id, parsed.variantPublicId, [], amount.cents);
    cart[next] = Math.min((cart[next] ?? 0) + qty, isSingleUnitContribution(product) ? 1 : CART_QTY_MAX);
    await settle();
    writeCart(cookies, cart, url.protocol === 'https:');
    return done();
  }

  // ── update / remove: operate on the exact line key ──────────────────────────
  if (action === 'update' || action === 'remove') {
    const key = String(form.get('key') ?? '');
    if (parseCartKey(key)) {
      if (action === 'remove') {
        delete cart[key];
      } else {
        const qty = Number(form.get('qty'));
        if (Number.isInteger(qty) && qty > 0) cart[key] = Math.min(qty, CART_QTY_MAX);
        else delete cart[key];
        // A single-unit contribution stays one unit; its amount is what changes.
        const pid = parseCartKey(key)?.productPublicId;
        if (benefit && pid && cart[key] > 1) {
          const product = await getProductByPublicId(env.DB, pid);
          if (product && isSingleUnitContribution(product)) cart[key] = 1;
        }
      }
    }
    writeCart(cookies, cart, url.protocol === 'https:');
    return done();
  }

  // ── add: product + (required) variant + (optional) extras ───────────────────
  const productPublicId = parsePublicId(form.get('product_id'), 'product');
  const product = productPublicId ? await getProductByPublicId(env.DB, productPublicId) : null;
  if (!product || !product.active || !product.public_id) return done();

  // Variant is required when the product has any.
  const variants = await listVariants(env.DB, product.id);
  let variantPublicId: string | null = null;
  if (variants.length > 0) {
    // variant_id, or — from the multi-axis selector without JavaScript — the
    // option_<i> fields.
    const wanted = chosenVariantPublicId(
      variants,
      product.variant_label,
      parsePublicId(form.get('variant_id'), 'variant'),
      (field) => form.get(field),
    );
    const chosen = wanted ? variants.find((v) => v.public_id === wanted) : undefined;
    if (!chosen) {
      if (partial) return new Response(null, { status: 204 });
      const label =
        (await translatedVariantLabel(env.DB, locals.contentLocale, product)) || t('cart.error.variantFallback');
      return redirect(
        locals.urls.href(`/products/${product.slug}?error=${encodeURIComponent(t('cart.error.chooseVariant', { label }))}`),
        303,
      );
    }
    variantPublicId = chosen.public_id;
  }

  if (benefit) {
    const variant = variantPublicId ? (variants.find((v) => v.public_id === variantPublicId) ?? null) : null;
    const amount = await chosenAmount(product, variant);
    if (!amount.ok) {
      if (partial) return new Response(null, { status: 204 });
      return redirect(
        locals.urls.href(`/products/${product.slug}?error=${encodeURIComponent(amount.message)}`),
        303,
      );
    }
    const key = cartKey(product.public_id, variantPublicId, [], amount.cents);
    // Crowdfunding (R13): one campaign level per order — a new level replaces
    // the one already in the basket (checkout enforces it too).
    const levels = await levelAudiences(env.DB);
    if (!(await levelsOnSale(env.DB, [product.id]))) {
      if (partial) return new Response(null, { status: 204 });
      return redirect(locals.urls.href(`/products/${product.slug}?error=${encodeURIComponent(t('benefit.error.levelClosed'))}`), 303);
    }
    if (levels.has(product.id)) {
      const levelIds = new Set(await levelPublicIds(env.DB));
      for (const existing of Object.keys(cart)) {
        const pid = parseCartKey(existing)?.productPublicId;
        if (pid && pid !== product.public_id && levelIds.has(pid)) delete cart[existing];
      }
      // The cart's invite (owner, 2026-12-14): the level takes the place of
      // the free donation, which leaves the basket.
      if (form.get('replace_free') === '1') {
        const free = await findFreeDonationProduct(env.DB);
        for (const existing of Object.keys(cart)) {
          if (free?.public_id && parseCartKey(existing)?.productPublicId === free.public_id) delete cart[existing];
        }
      }
    }
    if (isSingleUnitContribution(product)) {
      // One line, one unit: a new amount replaces the earlier one.
      for (const existing of Object.keys(cart)) {
        if (parseCartKey(existing)?.productPublicId === product.public_id) delete cart[existing];
      }
      cart[key] = 1;
    } else {
      cart[key] = Math.min((cart[key] ?? 0) + 1, CART_QTY_MAX);
    }
    await settle();
    writeCart(cookies, cart, url.protocol === 'https:');
    return done();
  }

  // Extras: keep only valid, active ones that belong to the product.
  const wantExtras = form
    .getAll('extra')
    .map((v) => parsePublicId(v, 'extra'))
    .filter((v): v is string => v !== null);
  const extras = wantExtras.length
    ? await getExtrasByPublicIds(env.DB, product.id, wantExtras)
    : [];

  const key = cartKey(
    product.public_id,
    variantPublicId,
    extras.flatMap((e) => (e.public_id ? [e.public_id] : [])),
  );
  cart[key] = Math.min((cart[key] ?? 0) + 1, CART_QTY_MAX);

  writeCart(cookies, cart, url.protocol === 'https:');
  return done();
};
