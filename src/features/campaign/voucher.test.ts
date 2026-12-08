import { describe, expect, it } from 'vitest';
import { voucherView } from './voucher';

const row = {
  code: 'K7M4-9XWD',
  level_name: '{"*":"Friend","it":"Amico"}',
  entitlements: '{"en":["Donor pin","Name on the wall"],"it":["Spilletta","Nome sul muro"]}',
  voided_at: null,
};

describe('voucherView', () => {
  it('picks the locale, marks deliveries by index', () => {
    const v = voucherView(row, 'it', [{ item: 1, delivered_at: '2027-05-28 18:00:00' }], 'https://x/pins.png');
    expect(v).toEqual({
      code: 'K7M4-9XWD',
      levelName: 'Amico',
      items: [
        { text: 'Spilletta', deliveredAt: null },
        { text: 'Nome sul muro', deliveredAt: '2027-05-28 18:00:00' },
      ],
      voided: false,
      imageUrl: 'https://x/pins.png',
    });
  });

  it('falls back to the source name and the first list', () => {
    const v = voucherView({ ...row, entitlements: '{"en":["Donor pin"]}', voided_at: '2027-01-01' }, 'de');
    expect(v.levelName).toBe('Friend');
    expect(v.items.map((i) => i.text)).toEqual(['Donor pin']);
    expect(v.voided).toBe(true);
  });

  it('survives broken JSON', () => {
    expect(voucherView({ ...row, level_name: 'x', entitlements: '{' }, 'it')).toMatchObject({ levelName: '', items: [] });
  });
});
