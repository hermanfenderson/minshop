import { describe, expect, it } from 'vitest';
import type { Order } from '../orders/db';
import { campaignVoucherEmail, orderConfirmationEmail, orderNotificationEmail } from './orderConfirmation';
import { enI18n } from '../../i18n/index.ts';


const order = (overrides: Partial<Order> = {}): Order =>
  ({
    id: 105,
    public_id: 'ord_zdpyy315je',
    provider_session_id: 'demo_session',
    email: 'buyer@example.com',
    amount_total_cents: 100,
    shipping_cents: 0,
    shipping_label: null,
    shipping_weight_grams: null,
    discount_cents: 0,
    tax_cents: 0,
    currency: 'usd',
    status: 'paid',
    payment_method: 'demo',
    provider_payment_id: null,
    provider_refunded_cents: 0,
    external_refunded_cents: 0,
    refund_review_reason: null,
    refund_reviewed_at: null,
    refund_reviewed_by: null,
    refunded_cents: 0,
    fulfillment_status: 'unfulfilled',
    tracking_carrier: null,
    tracking_number: null,
    tracking_url: null,
    fulfilled_at: null,
    label_url: null,
    delivery_method: null,
    ship_address: null,
    created_at: '2026-07-28 00:00:00',
    ...overrides,
  });

describe('orderNotificationEmail', () => {
  it('shows the sequential order number and public ID in the owner subject and message', () => {
    const message = orderNotificationEmail(
      order(),
      [],
      'owner@example.com',
      'https://demo.minshop.dev',
      'Minshop',
    );

    // ASCII hyphen: keeps the header out of RFC 2047 encoded-words in raw logs.
    expect(message.subject).toBe('New Minshop order #105 - ord_zdpyy315je');
    for (const body of [message.text, message.html]) {
      expect(body.toLowerCase()).toContain('order #105');
      expect(body).toContain('ord_zdpyy315je');
    }
    expect(message.html).toContain('/admin/orders/ord_zdpyy315je');
  });

  it('does not render null when a legacy order has no public ID', () => {
    const message = orderNotificationEmail(
      order({ public_id: null }),
      [],
      'owner@example.com',
      'https://demo.minshop.dev',
      'Minshop',
    );

    expect(message.subject).toBe('New Minshop order #105');
    expect(message.text).toContain('Public ID: —');
    expect(message.html).not.toContain('null');
  });
});

describe('orderConfirmationEmail voucher (R13)', () => {
  const voucher = {
    code: 'AC34-7FGH',
    levelName: 'Amico',
    items: [{ text: 'Spilletta', deliveredAt: null }],
    voided: false,
    imageUrl: 'https://shop.example/images/v.png',
    note: null as string | null,
    company: false,
  };
  const send = (v: typeof voucher | null) =>
    orderConfirmationEmail(order(), [], 'https://shop.example', 'Shop', 'original', null, undefined, v);

  it('carries the code, the level, the entitlements and the picture', () => {
    const msg = send(voucher);
    expect(msg.text).toContain('AC34-7FGH');
    expect(msg.text).toContain('- Spilletta');
    expect(msg.html).toContain('AC34-7FGH');
    expect(msg.html).toContain('https://shop.example/images/v.png');
  });

  it('leaves a voided voucher, and no voucher, out', () => {
    expect(send({ ...voucher, voided: true }).text).not.toContain('AC34-7FGH');
    expect(send(null).html).not.toContain('AC34');
  });

  it("adds a company voucher's note, escaped", () => {
    const msg = send({ ...voucher, company: true, note: 'We will contact you <soon> for the window sticker.' });
    expect(msg.text).toContain('We will contact you <soon> for the window sticker.');
    expect(msg.html).toContain('We will contact you &lt;soon&gt; for the window sticker.');
    expect(send(voucher).html).not.toContain('white-space:pre-line');
  });

  it('sends a recovered voucher on its own, with the order link', () => {
    const msg = campaignVoucherEmail(order(), voucher, 'Shop', 'https://shop.example/order/otk_x', enI18n);
    expect(msg.to).toBe(order().email);
    expect(msg.subject).toBe('Your voucher from Shop');
    expect(msg.text).toContain('before our campaign opened');
    expect(msg.text).toContain('AC34-7FGH');
    expect(msg.html).toContain('https://shop.example/order/otk_x');
    expect(msg.html).toContain('https://shop.example/images/v.png');
  });
});
