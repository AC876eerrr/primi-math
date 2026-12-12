// grant-drill-v2.js — give every buyer of the three retired v1 drill
// packs the matching v2 edition free (Anderson's decision, Dec 11, 2026).
//
// Three packs were reissued as v2 editions because one problem in each
// duplicated another problem:
//   drill-amc8-number-theory -> drill-amc8-number-theory-v2
//   drill-amc8-geometry      -> drill-amc8-geometry-v2
//   drill-amc10-geometry     -> drill-amc10-geometry-v2
// The v1 catalog entries are retired (hidden from the shop, not
// buyable) but stay in data/shop-products.json so existing buyers keep
// their v1 downloads. This script adds a NEW shop_purchases row for
// the v2 product id to each v1 buyer who does not already own v2. It
// never edits or deletes v1 rows, so purchase history stays intact.
// Grant rows carry status 'purchased' (so ownership checks treat them
// exactly like a purchase) and stripe_payment_link
// 'grant:drill-v2-free-update' to record where the grant came from.
//
// Usage (from the repo root, with the same DB env as server.js:
// TURSO_DATABASE_URL + TURSO_AUTH_TOKEN for the live database, or
// DB_PATH for a local file):
//   node scripts/grant-drill-v2.js            (dry run: lists every v1
//                                              purchase and who would
//                                              be granted v2; writes
//                                              nothing)
//   node scripts/grant-drill-v2.js --apply    (inserts the v2 grants)
//
// Idempotent: running --apply again grants nothing new (buyers who
// already own v2 are skipped, and the insert itself is
// ON CONFLICT(username, product_id) DO NOTHING).
const db = require('../db');

const APPLY = process.argv.includes('--apply');
const GRANT_SOURCE = 'grant:drill-v2-free-update';
const PAIRS = [
  ['drill-amc8-number-theory', 'drill-amc8-number-theory-v2'],
  ['drill-amc8-geometry', 'drill-amc8-geometry-v2'],
  ['drill-amc10-geometry', 'drill-amc10-geometry-v2'],
];

async function main() {
  await db.ensureReady();
  console.log(`Database: ${db.describeBackend()}`);
  console.log(APPLY ? 'Mode: --apply (grants will be inserted)' : 'Mode: dry run (nothing will be written)');

  let totalV1 = 0;
  let totalGranted = 0;
  let totalSkipped = 0;

  for (const [v1Id, v2Id] of PAIRS) {
    const v1Rows = await db.getAll(
      'SELECT id, signup_id, username, product_id, status, purchased_at FROM shop_purchases WHERE product_id = ? ORDER BY purchased_at ASC, id ASC',
      [v1Id]
    );
    console.log(`\n${v1Id} -> ${v2Id}: ${v1Rows.length} v1 purchase(s)`);
    for (const row of v1Rows) {
      totalV1 += 1;
      console.log(`  v1 buyer: ${row.username} (signup_id ${row.signup_id == null ? 'null' : row.signup_id}, purchased_at ${row.purchased_at}, status ${row.status})`);
      const existing = await db.getAll(
        'SELECT id, purchased_at FROM shop_purchases WHERE username = ? AND product_id = ?',
        [row.username, v2Id]
      );
      if (existing.length) {
        totalSkipped += 1;
        console.log(`    already owns ${v2Id} (row ${existing[0].id}, purchased_at ${existing[0].purchased_at}) — skipped`);
        continue;
      }
      if (!APPLY) {
        console.log(`    would grant ${v2Id} to ${row.username}`);
        totalGranted += 1;
        continue;
      }
      const result = await db.run(
        `INSERT INTO shop_purchases (signup_id, username, product_id, status, stripe_payment_link)
         VALUES (?, ?, ?, 'purchased', ?)
         ON CONFLICT(username, product_id) DO NOTHING`,
        [row.signup_id == null ? null : row.signup_id, row.username, v2Id, GRANT_SOURCE]
      );
      if (Number(result.rowsAffected) > 0) {
        totalGranted += 1;
        console.log(`    granted ${v2Id} to ${row.username}`);
      } else {
        totalSkipped += 1;
        console.log(`    ${row.username} already owned ${v2Id} at insert time — skipped`);
      }
    }
  }

  console.log(`\nSummary: ${totalV1} v1 purchase(s) across the three packs; `
    + (APPLY
      ? `${totalGranted} v2 grant(s) inserted, ${totalSkipped} already owned.`
      : `${totalGranted} v2 grant(s) would be inserted, ${totalSkipped} already owned.`));
  if (!APPLY) console.log('DRY RUN — nothing was changed. Re-run with --apply to insert the grants.');
}

main().catch((e) => {
  console.error('Grant failed:', e.message);
  process.exit(1);
});
