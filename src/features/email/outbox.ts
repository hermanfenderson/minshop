import type { D1Database } from '@cloudflare/workers-types';
import {
  NOTIFICATION_KINDS,
  claimNotification as claim,
  markNotificationSent as markSent,
  markNotificationSkipped as markSkipped,
  markNotificationFailed as markFailed,
  listUndeliveredKinds,
  isGuestLinkReissueKind,
  reissueGeneration,
  type NotificationKind,
  CHECKOUT_NOTIFICATION_KINDS,
  claimCheckoutNotification,
  markCheckoutNotificationSent,
  markCheckoutNotificationSkipped,
  markCheckoutNotificationFailed,
  listUndeliveredCheckoutKinds,
  type CheckoutNotificationKind,
  packageShippedId,
} from './outboxStore';

export { NOTIFICATION_KINDS, type NotificationKind } from './outboxStore';
import { getConfig } from '../../config';
import { getSetting, setSetting, getStoreSettings, type StoreSettings } from '../settings/db';
import { getOrder, listOrderItemsWithImages } from '../orders/db';
import { getEmailProvider } from './index';
import { campaignVoucherEmail, orderConfirmationEmail, orderNotificationEmail, orderShippedEmail, packageShippedEmail } from './orderConfirmation';
import { listPackages, loadPackableLines, packedQuantities, waitingLines } from '../fulfillment/packages';
import { guestLinkReissueEmail } from './guestLinkReissue';
import { guestOrderPath, getGuestAccess, sweepAbandonedGuestAccess } from '../orders/guestAccess.ts';
import { emailLanguage } from '../i18n/email';
import { orderLocale } from '../i18n/order';
import { languageSettings } from '../i18n/settings';
import { shouldSendCustomerOrderEmail } from './orderPolicy';
import { getUnpaidCheckout } from '../orders/unpaidCheckouts';
import { paymentFailedCustomerEmail, paymentFailedOwnerEmail } from './paymentFailed';
import { withMount } from '../../deployment';
import { loadOrderVoucher } from '../campaign/db';
import { voucherNote, voucherView, type VoucherView } from '../campaign/voucher';
import { mediaUrl } from '../media/url';

/**
 * Transactional-email outbox (see migration 0032). recordPaidOrder commits one
 * row per email in the same batch as the order; this module is everything that
 * happens to a row afterwards: claim → build → send → mark.
 *
 * Delivery is at-least-once by choice — a row is marked 'sent' only after the
 * send succeeds, so a crash in between can duplicate (Resend's idempotency key
 * absorbs that for 24h; the Cloudflare binding has no equivalent). The claim
 * is a conditional UPDATE, so the concurrent deliverers — settlement itself,
 * a webhook redelivery, the piggyback sweep — cannot double-send a live row.
 *
 * The state-machine SQL itself lives in outboxStore.ts, dependency-free so the
 * reservations integration script exercises it against a real D1.
 */

/** Rows younger than this are left to their own settlement's deliverer. */
const SWEEP_MIN_AGE_SECONDS = 120;
/** Stale rows recovered per sweep. Small on purpose: the sweep piggybacks on
 *  live settlements, and one slow backlog must not snowball into them. */
const SWEEP_BATCH = 3;

/**
 * Remember the origin this store is served from.
 *
 * The scheduled sweep has no request to read an origin off, but emails contain
 * customer-facing order links, so it cannot be guessed — a wrong one ships dead
 * links in real mail. Rather than add a deploy-time field (which this project
 * deliberately avoids: a free-form URL is exactly the typo a wizard would have
 * caught), the origin is learned from live traffic and reused by the cron.
 *
 * Written only when it actually changes, so the common case costs one read.
 */
export async function rememberStoreUrl(db: D1Database, origin: string): Promise<void> {
  if (!/^https?:\/\//.test(origin)) return;
  try {
    if ((await getSetting(db, 'store_url')) === origin) return;
    await setSetting(db, 'store_url', origin);
  } catch (err) {
    // Never let bookkeeping break a delivery.
    console.error('Recording store_url failed:', err);
  }
}

/**
 * Deliver whatever undelivered notifications an order still has. Safe to call
 * from anywhere, any number of times — the claim makes repeats no-ops. This is
 * what closes the old redelivery gap: a webhook retry that finds the order
 * already recorded calls this instead of returning with the emails unsent.
 */
export async function deliverOrderNotifications(
  db: D1Database,
  orderId: number,
  origin: string,
  settings?: StoreSettings,
): Promise<void> {
  // Settings resolve once per delivery pass, at send time — a store that
  // enabled email after the order was placed still gets the sends.
  const s = settings ?? (await getStoreSettings(db));
  // This call always has a real request origin behind it; the cron does not.
  await rememberStoreUrl(db, origin);
  let order: Awaited<ReturnType<typeof getOrder>> | undefined;
  let items: Awaited<ReturnType<typeof listOrderItemsWithImages>> | undefined;

  // The order's own undelivered rows, not the fixed kind list: reissue rows
  // carry versioned kinds (guest-link-reissue:<generation>) that a fixed list
  // could never enumerate. The claim below still gates every one of them.
  const undelivered = await listUndeliveredKinds(db, orderId);
  const kinds = undelivered.filter(
    (k): k is NotificationKind =>
      (NOTIFICATION_KINDS as readonly string[]).includes(k) ||
      isGuestLinkReissueKind(k) ||
      packageShippedId(k) !== null,
  );

  for (const kind of kinds) {
    const attempts = await claim(db, orderId, kind);
    if (attempts == null) continue;
    try {
      const emailer = await getEmailProvider(s);
      if (!emailer) {
        if (isGuestLinkReissueKind(kind)) {
          // A reissue already killed the old links — its email is a CREDENTIAL
          // delivery, so a temporarily unconfigured provider is a retryable
          // failure (sweep picks it up), never a terminal skip. Reissue also
          // refuses up front when email is off, so this is the rare race.
          await markFailed(db, orderId, kind, attempts, 'Email provider unavailable');
          continue;
        }
        // Email is off for this store: not-applicable, not a failure.
        await markSkipped(db, orderId, kind, attempts);
        continue;
      }
      order ??= await getOrder(db, orderId);
      if (!order) {
        // Row without an order should be impossible (same-batch insert);
        // treat as terminal rather than retrying forever.
        await markFailed(db, orderId, kind, attempts, 'Order row not found', true);
        continue;
      }
      const notifyTo = s.emailNotifyTo || getConfig().email.notifyTo;
      const storeName = s.storeName || getConfig().storeName;
      // Customer mail speaks the language stored on the order — not the admin's,
      // not the store default, and not that of whichever request delivers it.
      // Its links carry the same language (and the mount).
      const customer = emailLanguage(s, orderLocale(order.locale), origin);
      const orderLink = async () => {
        const path = await guestOrderPath(db, order!.public_id);
        return path ? customer.urls.absolute(path) : null;
      };

      // Guest-link reissue: a stale event — one whose generation no longer
      // matches order_guest_access.generation because a newer reissue already
      // replaced that token — is SKIPPED, never sent: emailing it would hand
      // the customer a link the newer reissue already invalidated.
      if (isGuestLinkReissueKind(kind)) {
        const access = order.public_id ? await getGuestAccess(db, order.public_id) : null;
        const applicable =
          Boolean(order.email) &&
          shouldSendCustomerOrderEmail(order.payment_method) &&
          access !== null &&
          access.generation === reissueGeneration(kind);
        if (!applicable) {
          await markSkipped(db, orderId, kind, attempts);
          continue;
        }
        // Customer email is an allowlisted token position (the ONLY delivery
        // path for a reissued credential — admin output never shows it).
        const msg = guestLinkReissueEmail(
          order,
          storeName,
          customer.urls.absolute(`/order/${access.access_token}`),
          customer.i18n,
        );
        await emailer.send({ ...msg, idempotencyKey: `${kind}/${order.public_id ?? orderId}` });
        await markSent(db, orderId, kind, attempts);
        continue;
      }

      // One package of the order left (migration 0049): what it holds, its
      // tracking, and what is still to come. A package removed meanwhile (the
      // admin marked the order unshipped) is skipped, not sent.
      const shipmentId = packageShippedId(kind);
      if (shipmentId !== null) {
        const packages = await listPackages(db, orderId);
        const pkg = packages.find((p) => p.id === shipmentId);
        const applicable = Boolean(order.email) && shouldSendCustomerOrderEmail(order.payment_method) && Boolean(pkg);
        if (!applicable) {
          await markSkipped(db, orderId, kind, attempts);
          continue;
        }
        const waiting = waitingLines(await loadPackableLines(db, orderId), await packedQuantities(db, orderId)).map(
          (l) => ({ name: l.name, quantity: l.quantity - l.packed }),
        );
        const msg = packageShippedEmail(
          order,
          { carrier: pkg!.carrier, trackingNumber: pkg!.tracking_number, trackingUrl: pkg!.tracking_url, items: pkg!.items },
          waiting,
          packages.filter((p) => p.id <= shipmentId).length,
          storeName,
          await orderLink(),
          customer.i18n,
        );
        await emailer.send({ ...msg, idempotencyKey: `${kind}/${order.public_id ?? orderId}` });
        await markSent(db, orderId, kind, attempts);
        continue;
      }

      // Crowdfunding (R13): the voucher alone, for an order that got it after
      // its receipt (a recovered earlier donation). Skipped when there is no
      // address or the voucher is gone or void: never mail a dead code.
      if (kind === 'campaign-voucher') {
        const voucher = Boolean(order.email) && shouldSendCustomerOrderEmail(order.payment_method)
          ? await orderVoucher(db, orderId, customer.locale, origin)
          : null;
        if (!voucher || voucher.voided) {
          await markSkipped(db, orderId, kind, attempts);
          continue;
        }
        const msg = campaignVoucherEmail(order, voucher, storeName, await orderLink(), customer.i18n);
        await emailer.send({ ...msg, idempotencyKey: `${kind}/${order.public_id ?? orderId}` });
        await markSent(db, orderId, kind, attempts);
        continue;
      }

      // Shipped notice: queued at fulfillment (label purchase or manual). An
      // order that got UNfulfilled before delivery is skipped, not sent — the
      // promise it makes ("on its way") would be false.
      if (kind === 'order-shipped') {
        const applicable =
          Boolean(order.email) &&
          shouldSendCustomerOrderEmail(order.payment_method) &&
          order.fulfillment_status === 'fulfilled';
        if (!applicable) {
          await markSkipped(db, orderId, kind, attempts);
          continue;
        }
        const msg = orderShippedEmail(order, storeName, await orderLink(), customer.i18n);
        await emailer.send({ ...msg, idempotencyKey: `${kind}/${order.public_id ?? orderId}` });
        await markSent(db, orderId, kind, attempts);
        continue;
      }

      const applicable =
        kind === 'customer-receipt'
          ? Boolean(order.email) && shouldSendCustomerOrderEmail(order.payment_method)
          : Boolean(notifyTo);
      if (!applicable) {
        await markSkipped(db, orderId, kind, attempts);
        continue;
      }
      items ??= await listOrderItemsWithImages(db, orderId);
      const msg =
        kind === 'customer-receipt'
          ? orderConfirmationEmail(
              order,
              items,
              origin,
              storeName,
              s.imageDelivery,
              // Tokenized guest link — customer email is an allowlisted token
              // position. The owner notification links to admin instead.
              await orderLink(),
              customer.i18n,
              await orderVoucher(db, orderId, customer.locale, origin),
            )
          : // The owner reads it in the admin's language.
            orderNotificationEmail(order, items, notifyTo!, origin, storeName, s.imageDelivery,
              emailLanguage(s, languageSettings(s).adminLocale, origin).i18n);
      // Keyed on public_id, not the row id: D1 ids restart per store, so two
      // stores sharing one Resend account would both mint customer-receipt/1 —
      // and Resend 409s a reused key with a different payload, walking the
      // second store's row to 'dead'. public_id is globally random; the id
      // fallback is only for pre-0005 legacy rows without one.
      await emailer.send({ ...msg, idempotencyKey: `${kind}/${order.public_id ?? orderId}` });
      await markSent(db, orderId, kind, attempts);
    } catch (err) {
      console.error(`Order notification ${kind}/${order?.public_id ?? '(unresolved order)'} failed:`, err);
      await markFailed(db, orderId, kind, attempts, err);
    }
  }
}

/**
 * Deliver a checkout's undelivered failed-payment notices (checkout outbox,
 * migration 0042). Same claim → build → send → mark cycle as the order
 * outbox, keyed by the reservation because no order exists.
 */
export async function deliverCheckoutNotifications(
  db: D1Database,
  reservationId: string,
  origin: string,
  settings?: StoreSettings,
): Promise<void> {
  const s = settings ?? (await getStoreSettings(db));
  await rememberStoreUrl(db, origin);
  const kinds = (await listUndeliveredCheckoutKinds(db, reservationId)).filter(
    (k): k is CheckoutNotificationKind => (CHECKOUT_NOTIFICATION_KINDS as readonly string[]).includes(k),
  );
  let checkout: Awaited<ReturnType<typeof getUnpaidCheckout>> | undefined;

  for (const kind of kinds) {
    const attempts = await claimCheckoutNotification(db, reservationId, kind);
    if (attempts == null) continue;
    try {
      const emailer = await getEmailProvider(s);
      if (!emailer) {
        await markCheckoutNotificationSkipped(db, reservationId, kind, attempts);
        continue;
      }
      checkout ??= await getUnpaidCheckout(db, reservationId);
      if (!checkout) {
        await markCheckoutNotificationFailed(db, reservationId, kind, attempts, 'Reservation not found', true);
        continue;
      }
      const storeName = s.storeName || getConfig().storeName;
      const failed = {
        items: checkout.items.map((i) => ({ name: i.name, quantity: i.quantity, priceCents: i.priceCents })),
        amountCents: checkout.amountCents,
        currency: checkout.currency ?? getConfig().currency,
      };
      let msg;
      if (kind === 'payment-failed-customer') {
        if (!checkout.email) {
          await markCheckoutNotificationSkipped(db, reservationId, kind, attempts);
          continue;
        }
        // The buyer's checkout language, and a link back to the shop in it.
        const customer = emailLanguage(s, orderLocale(checkout.locale), origin);
        msg = paymentFailedCustomerEmail(checkout.email, failed, storeName, customer.urls.absolute('/'), customer.i18n);
      } else {
        const notifyTo = s.emailNotifyTo || getConfig().email.notifyTo;
        if (!notifyTo) {
          await markCheckoutNotificationSkipped(db, reservationId, kind, attempts);
          continue;
        }
        msg = paymentFailedOwnerEmail(
          notifyTo,
          checkout.email,
          failed,
          storeName,
          origin + withMount('/admin/orders/unpaid'),
          emailLanguage(s, languageSettings(s).adminLocale, origin).i18n,
        );
      }
      // The reservation's public ID is globally random, like an order's.
      await emailer.send({ ...msg, idempotencyKey: `${kind}/${reservationId}` });
      await markCheckoutNotificationSent(db, reservationId, kind, attempts);
    } catch (err) {
      console.error(`Checkout notification ${kind}/${reservationId} failed:`, err);
      await markCheckoutNotificationFailed(db, reservationId, kind, attempts, err);
    }
  }
}

/**
 * Recover a few stale rows: expired-lease claims from dead deliverers, and
 * pending rows old enough that their own settlement clearly isn't coming back
 * for them. Piggybacks on live settlements (no cron in the Astro worker yet),
 * so it is deliberately tiny — a backlog drains a little on every sale.
 */
export async function sweepStaleNotifications(db: D1Database, origin: string): Promise<void> {
  // Piggyback the guest-credential reconciliation here too: same cadence and
  // the same bounded-work philosophy. Reached both from live settlements and
  // from the scheduled handler (src/worker.ts).
  try {
    await sweepAbandonedGuestAccess(db);
  } catch (err) {
    console.error('Guest-access sweep failed:', err);
  }
  const { results } = await db
    .prepare(
      `SELECT DISTINCT order_id FROM order_notifications
        WHERE (state = 'pending' AND created_at < datetime('now', '-${SWEEP_MIN_AGE_SECONDS} seconds'))
           OR (state = 'processing' AND lease_expires_at < datetime('now'))
        ORDER BY created_at
        LIMIT ${SWEEP_BATCH}`,
    )
    .all<{ order_id: number }>();
  for (const row of results ?? []) {
    await deliverOrderNotifications(db, row.order_id, origin);
  }
  // The checkout outbox drains on the same cadence.
  const { results: checkouts } = await db
    .prepare(
      `SELECT DISTINCT reservation_id FROM checkout_notifications
        WHERE (state = 'pending' AND created_at < datetime('now', '-${SWEEP_MIN_AGE_SECONDS} seconds'))
           OR (state = 'processing' AND lease_expires_at < datetime('now'))
        ORDER BY created_at
        LIMIT ${SWEEP_BATCH}`,
    )
    .all<{ reservation_id: string }>();
  for (const row of checkouts ?? []) {
    await deliverCheckoutNotifications(db, row.reservation_id, origin);
  }
}

/**
 * Crowdfunding (R13): the voucher for the receipt email, in the customer's
 * language, its picture as an absolute URL (mail clients have no origin).
 * A failed lookup sends the receipt without it rather than holding it back.
 */
async function orderVoucher(db: D1Database, orderId: number, locale: string, origin: string): Promise<VoucherView | null> {
  try {
    const data = await loadOrderVoucher(db, orderId);
    if (!data) return null;
    const img = data.imageKey ? new URL(mediaUrl(data.imageKey, getConfig().images.baseUrl), origin).toString() : null;
    return voucherView(data.voucher, locale, data.deliveries, img, voucherNote(data.voucher.audience, data.texts, locale));
  } catch {
    return null;
  }
}
