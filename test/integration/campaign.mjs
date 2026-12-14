import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import {
  dispatchVoucher,
  getOpenCampaign,
  getVoucherForOrder,
  issueVoucher,
  listRecoveryCandidates,
  recoverVouchers,
} from '../../src/features/campaign/db.ts';
import { findFreeDonationProduct } from '../../src/features/benefit/freeDonation.ts';

// Crowdfunding vouchers (R13) against a real D1 and the real 0051 migration:
// a level bought, the excess over a perk, the free donation, a company, an
// order outside the campaign, idempotent redelivery, a refund that voids, and
// the recovery of free donations made before the campaign opened (0052).
const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

try {
  const db = await mf.getD1Database('DB');
  // exec() runs one statement per line: fold each into one.
  const exec = (sql) => db.exec(sql.replace(/\s+/g, ' '));
  for (const sql of [
    `CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price_cents INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
       public_id TEXT, track_inventory INTEGER NOT NULL DEFAULT 1, requires_shipping INTEGER NOT NULL DEFAULT 1, file_key TEXT)`,
    'CREATE TABLE product_variants (id INTEGER PRIMARY KEY, product_id INTEGER)',
    'CREATE TABLE product_translations (product_id INTEGER, locale TEXT, name TEXT, PRIMARY KEY (product_id, locale))',
    'CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT, slug TEXT)',
    'CREATE TABLE product_categories (product_id INTEGER, category_id INTEGER, PRIMARY KEY (product_id, category_id))',
    `CREATE TABLE orders (id INTEGER PRIMARY KEY, public_id TEXT, email TEXT, created_at TEXT NOT NULL, donor TEXT, checkout_at TEXT,
       amount_total_cents INTEGER NOT NULL, refunded_cents INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER, product_id INTEGER, name TEXT,
       price_cents INTEGER, quantity INTEGER, min_price_cents INTEGER)`,
    `CREATE TABLE order_notifications (order_id INTEGER NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
       attempts INTEGER NOT NULL DEFAULT 0, lease_expires_at TEXT, last_error TEXT,
       created_at TEXT NOT NULL DEFAULT (datetime('now')), sent_at TEXT, PRIMARY KEY (order_id, kind))`,
  ]) {
    await exec(sql);
  }
  for (const file of ['0051_campaigns.sql', '0052_voucher_recovery.sql']) {
    const migration = readFileSync(new URL(`../../migrations/${file}`, import.meta.url), 'utf8')
      .split('\n')
      .map((line) => line.replace(/--.*$/, ''))
      .join('\n');
    for (const statement of migration.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
      await exec(statement);
    }
  }

  // Gratitude (id 1) comes first, as on the real shop; then a perk, then the
  // levels — single-unit contributions too, which must never be taken for the
  // free donation.
  await exec(`INSERT INTO products (id, name, price_cents, public_id, track_inventory, requires_shipping) VALUES
    (1, 'Gratitude', 100, 'prod_g', 0, 0), (2, 'T-shirt', 2500, 'prod_t', 0, 1),
    (10, 'Friend', 3000, 'prod_f', 0, 0), (11, 'Supporter', 10000, 'prod_s', 0, 0), (12, 'Patron', 25000, 'prod_p', 0, 0),
    (20, 'Company bronze', 25000, 'prod_cb', 0, 0), (21, 'Company silver', 50000, 'prod_cs', 0, 0)`);
  await exec("INSERT INTO product_translations VALUES (10, 'it', 'Amico')");
  await exec("INSERT INTO categories VALUES (5, 'Campaign 2027', 'campaign-2027')");
  await exec('INSERT INTO product_categories VALUES (10, 5), (11, 5), (12, 5), (20, 5), (21, 5)');
  await exec(`INSERT INTO campaign_levels (product_id, audience, entitlements) VALUES
    (10, 'individual', '{"en":["Donor pin"],"it":["Spilla del donatore"]}'),
    (11, 'individual', '{"en":["Donor pin","Photo with an artist"]}'),
    (12, 'individual', '{}'), (20, 'company', '{}'), (21, 'company', '{}')`);
  await exec(`INSERT INTO campaigns (id, slug, category_id, starts_at, ends_at) VALUES
    (1, 'campaign-2027', 5, '2026-12-18T00:00:00+01:00', '2027-02-28T23:59:59+01:00')`);

  assert.equal((await findFreeDonationProduct(db)).id, 1, 'Gratitude stays the free donation');
  await exec('DELETE FROM products WHERE id = 1');
  assert.equal(await findFreeDonationProduct(db), null, 'a level is never the free donation');
  await exec("INSERT INTO products (id, name, price_cents, public_id, track_inventory, requires_shipping) VALUES (1, 'Gratitude', 100, 'prod_g', 0, 0)");

  assert.equal((await getOpenCampaign(db, new Date('2027-01-10T10:00:00Z'))).slug, 'campaign-2027');
  assert.equal(await getOpenCampaign(db, new Date('2026-12-01T10:00:00Z')), null);

  const person = JSON.stringify({ kind: 'person', name: 'Ada L' });
  const company = JSON.stringify({ kind: 'company', name: 'ACME' });
  const order = async (id, createdAt, total, items, donor = person) => {
    await db.prepare('INSERT INTO orders (id, created_at, donor, amount_total_cents) VALUES (?, ?, ?, ?)').bind(id, createdAt, donor, total).run();
    for (const [productId, price, min, qty = 1] of items) {
      await db.prepare('INSERT INTO order_items (order_id, product_id, name, price_cents, quantity, min_price_cents) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, productId, 'x', price, qty, min).run();
    }
  };
  const IN = '2027-01-10 10:00:00';

  // A level bought: its name and entitlements are snapshotted.
  await order(100, IN, 4000, [[10, 4000, 3000]]);
  const v100 = await issueVoucher(db, 100);
  assert.equal(v100.source, 'level');
  assert.equal(v100.qualifying_cents, 4000);
  assert.match(v100.code, /^[34679ACDEFGHJKMNPQRTUVWXY]{4}-[34679ACDEFGHJKMNPQRTUVWXY]{4}$/);
  assert.deepEqual(JSON.parse(v100.level_name), { '*': 'Friend', it: 'Amico' });
  assert.deepEqual(JSON.parse(v100.entitlements).it, ['Spilla del donatore']);
  // Redelivery and a racing cron: the same voucher, never a second one.
  await Promise.all([issueVoucher(db, 100), issueVoucher(db, 100), dispatchVoucher(db, 100)]);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM vouchers').first()).n, 1);
  assert.equal((await getVoucherForOrder(db, 100)).code, v100.code);

  // A 25 € perk paid 55 €: 30 € above the minimum → Friend through the excess.
  await order(101, IN, 5500, [[2, 5500, 2500]]);
  const v101 = await issueVoucher(db, 101);
  assert.equal(v101.source, 'excess');
  assert.equal(v101.level_product_id, 10);
  assert.equal(v101.qualifying_cents, 3000);

  // Gratitude counts in full: 120 € → Supporter.
  await order(102, IN, 12000, [[1, 12000, 100]]);
  assert.equal((await issueVoucher(db, 102)).level_product_id, 11);

  // A company giving 600 € through Gratitude reaches the company silver level.
  await order(103, IN, 60000, [[1, 60000, 100]], company);
  const v103 = await issueVoucher(db, 103);
  assert.equal(v103.audience, 'company');
  assert.equal(v103.level_product_id, 21);

  // Below every threshold, and outside the campaign's dates: nothing.
  await order(104, IN, 4500, [[2, 4500, 2500]]);
  assert.equal(await issueVoucher(db, 104), null);
  await order(105, '2026-11-01 10:00:00', 9000, [[1, 9000, 100]]);
  assert.equal(await issueVoucher(db, 105), null);
  // A level recorded by hand after the campaign closed still earns its voucher.
  await order(106, '2027-04-01 10:00:00', 25000, [[12, 25000, 25000]]);
  assert.equal((await issueVoucher(db, 106)).level_product_id, 12);

  // Refunds: half of order 101 leaves 15 € → voided; undone → restored.
  await exec('UPDATE orders SET refunded_cents = 2750 WHERE id = 101');
  await dispatchVoucher(db, 101);
  assert.ok((await getVoucherForOrder(db, 101)).voided_at, 'voided below the lowest threshold');
  await exec('UPDATE orders SET refunded_cents = 0 WHERE id = 101');
  await dispatchVoucher(db, 101);
  assert.equal((await getVoucherForOrder(db, 101)).voided_at, null, 'restored when the refund is voided');
  // A small partial refund keeps the voucher and its level.
  await exec('UPDATE orders SET refunded_cents = 500 WHERE id = 100');
  await dispatchVoucher(db, 100);
  assert.equal((await getVoucherForOrder(db, 100)).voided_at, null);

  // Recovery: free donations made before the campaign opened. Order 105 (90 €,
  // Nov 2026) was skipped by settlement; recovery offers it as Friend.
  await order(107, '2026-10-01 10:00:00', 2500, [[1, 2500, 100]]); // below 30 €
  await order(108, '2026-10-02 10:00:00', 8000, [[2, 8000, 2500]]); // perk excess only
  await order(109, '2026-10-03 10:00:00', 4000, [[1, 4000, 100]]);
  await exec('UPDATE orders SET refunded_cents = 2000 WHERE id = 109'); // 20 € left
  await order(110, '2026-12-17 22:00:00', 3000, [[1, 3000, 100]]); // the evening before it opens
  await exec("UPDATE orders SET email = 'ada@example.com' WHERE id = 105");
  const campaign = await getOpenCampaign(db, new Date('2027-01-10T10:00:00Z'));
  const candidates = await listRecoveryCandidates(db, campaign);
  assert.deepEqual(candidates.map((c) => [c.orderId, c.level.productId]), [[105, 10], [110, 10]]);
  assert.deepEqual(await recoverVouchers(db, campaign, [105]), [105], 'only the ticked order');
  assert.deepEqual(
    (await db.prepare('SELECT order_id, kind, state FROM order_notifications').all()).results,
    [{ order_id: 105, kind: 'campaign-voucher', state: 'pending' }],
    'the voucher email is queued',
  );
  const v105 = await getVoucherForOrder(db, 105);
  assert.equal(v105.recovered, 1);
  assert.equal(v105.source, 'excess');
  assert.equal(v105.qualifying_cents, 9000);
  assert.deepEqual((await listRecoveryCandidates(db, campaign)).map((c) => c.orderId), [110], 'a recovered order leaves the list');
  assert.deepEqual(await recoverVouchers(db, campaign, [105, 109]), [], 'repeating, or a non-candidate, issues nothing');
  assert.deepEqual(await recoverVouchers(db, campaign, [110]), [110]);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM order_notifications').first()).n, 1, 'no address, no email queued');
  assert.equal((await issueVoucher(db, 105)).code, v105.code, 'settlement keeps the recovered voucher');
  assert.equal((await getVoucherForOrder(db, 100)).recovered, 0, 'campaign vouchers are not recovered ones');

  console.log('campaign integration: ok');
} finally {
  await mf.dispose();
}
