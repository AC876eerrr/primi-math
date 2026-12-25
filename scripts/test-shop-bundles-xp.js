// Shop bundles: main, subject Power, Prime Infinity, seasonal.
// Usage: node scripts/test-shop-bundles-xp.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const BUNDLES = [
  ['bundle-starter', 999], ['bundle-practice', 1999], ['bundle-champion', 3499],
  ['bundle-cosmetic', 1499], ['bundle-algebra', 1299], ['bundle-geometry', 1299],
  ['bundle-number-theory', 1299], ['bundle-counting', 1299],
  ['bundle-prime-infinity', 9999], ['bundle-christmas', 1299],
  ['bundle-pi-day', 999], ['bundle-new-year', 1499],
];

function staticChecks() {
  const server = read('server.js');
  const shop = read('public/shop.html');
  const app = read('public/app.js');
  const faq = read('public/faq.html');
  const email = read('lib/email.js');
  const checklist = read('docs/bundle-stripe-checklist.md');
  for (const [id, cents] of BUNDLES) {
    assert(server.includes(`id: '${id}'`) && server.includes(`priceCents: ${cents}`), 'catalog ' + id);
    assert(checklist.includes('`' + id + '`'), 'checklist ' + id);
    assert(checklist.includes('shop-success.html?product=' + id + '&session_id={CHECKOUT_SESSION_ID}'), 'success URL ' + id);
  }
  for (const text of ['Bundles', 'Starter Bundle', 'one per student', 'credits wait below']) {
    assert(shop.includes(text) || server.includes(text), 'copy ' + text);
  }
  assert(shop.includes('id="panel-bundles"'), 'bundles tab panel');
  // Pi Day: badge + 250 XP + 1 mystery box, same pattern as the
  // other seasonal bundles. No puzzle pack anywhere in bundle copy.
  assert(server.includes("includes: ['Pi Day badge', '250 XP', '1 mystery box']"), 'pi day includes');
  assert(server.includes("grants: { xp: 250, mysteryBoxes: 1, cosmetics: ['seasonal-badge:pi-day'] }"), 'pi day grant');
  assert(app.includes("['bundle-pi-day', 'Pi Day Bundle', '$9.99', ['Pi Day badge', '250 XP', '1 mystery box']]"), 'pi day fallback');
  assert(faq.includes('Pi Day $9.99 (Pi Day badge, 250 XP, 1 mystery box)'), 'pi day faq');
  assert(checklist.includes('Pi Day Bundle contents: Pi Day badge, 250 XP, and 1 mystery box'), 'pi day docs');
  for (const src of [server, app, shop, faq, email]) {
    assert(!src.includes('1 printable puzzle pack credit'), 'no pi puzzle pack copy');
  }
}

async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start');
}
function cookieJar() {
  const jar = new Map();
  return {
    async fetch(url, options = {}) {
      const headers = { ...(options.headers || {}) };
      if (jar.size) headers.cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ');
      const res = await fetch(url, { ...options, headers, redirect: 'manual' });
      const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
      for (const line of set) {
        const pair = String(line).split(';')[0];
        const eq = pair.indexOf('=');
        if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      return res;
    },
  };
}
async function jsonFetch(jar, url, options = {}) {
  const res = await jar.fetch(url, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  return { status: res.status, data: await res.json() };
}

async function main() {
  staticChecks();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundles-'));
  const dbPath = path.join(dir, 'test.db');
  const captureFile = path.join(dir, 'mail.jsonl');
  const port = 3241;
  process.env.DB_PATH = dbPath;
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  const db = require('../db');
  await db.ensureReady();
  const bcrypt = require('bcryptjs');
  const user = await db.createUser(
    'Bundle Kid', 6, 'division-1', 'parent@example.com', '2015-01-01',
    'Test School', 'USA', 'TX', 'bundle_kid', await bcrypt.hash('pass1234', 4)
  );
  await db.registerForContest(user.id, '2027-02-27'); // 20 earned XP
  // Pre-own username color so Cosmetic Bundle duplicate refunds.
  await db.redeemXpCosmetic('bundle_kid',
    { id: 'username-color:ocean', category: 'username-color', cost: 0 }, 'test');
  // Legacy Pi Day buyer: unused puzzle credit from before Dec 20.
  await db.recordBundlePurchaseRow('bundle_kid', 'bundle-pi-day', '2026', 'cs_test_legacy_pi');
  await db.grantBundleCredit('bundle_kid', 'puzzle', 'cs_test_legacy_pi', 1);
  // Fresh Pi Day buyer for the new mystery-box grant.
  await db.createUser(
    'Pi Kid', 6, 'division-1', 'parent2@example.com', '2015-01-01',
    'Test School', 'USA', 'TX', 'pi_kid', await bcrypt.hash('pass1234', 4)
  );

  const env = {
    ...process.env,
    DB_PATH: dbPath, PORT: String(port), BASE_URL: 'http://localhost:' + port,
    ORGANIZER_PASSWORD: 'org-pass',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_bundles',
    SHOP_PAYMENT_LINKS_JSON: JSON.stringify({
      'bundle-starter': 'https://buy.stripe.com/test_starter',
      'bundle-prime-infinity': 'https://buy.stripe.com/test_infinity',
      // Render live keys wired Dec 19, 2026 use -power spellings.
      'bundle-algebra-power': 'https://buy.stripe.com/test_algebra_power',
      'bundle-geometry-power': 'https://buy.stripe.com/test_geometry_power',
      'bundle-number-theory-power': 'https://buy.stripe.com/test_number_theory_power',
      'bundle-counting-power': 'https://buy.stripe.com/test_counting_power',
    }),
    EMAIL_CAPTURE_FILE: captureFile,
  };
  delete env.TURSO_DATABASE_URL;
  delete env.TURSO_AUTH_TOKEN;
  delete env.TEST_SITE_MODE;
  delete env.SENDGRID_API_KEY;
  delete env.GMAIL_USER;
  delete env.GMAIL_APP_PASSWORD;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = 'http://localhost:' + port;
  try {
    await waitFor(base + '/health');
    const jar = cookieJar();
    let r = await jsonFetch(jar, base + '/api/bundles');
    assert.equal(r.data.signedIn, false);
    assert.equal(r.data.bundles.length, 12, '12 bundles');
    const byId = Object.fromEntries(r.data.bundles.map((b) => [b.id, b]));
    for (const [id, cents] of BUNDLES) assert.equal(byId[id].priceCents, cents, 'price ' + id);
    assert.equal(byId['bundle-starter'].paymentReady, true);
    for (const id of ['bundle-algebra', 'bundle-geometry', 'bundle-number-theory', 'bundle-counting']) {
      assert.equal(byId[id].paymentReady, true, '-power env key connects ' + id);
    }
    assert.equal(byId['bundle-practice'].paymentReady, false, 'missing link coming soon');
    assert.equal(byId['bundle-prime-infinity'].chooseDivision, true);
    assert.equal(byId['bundle-prime-infinity'].chooseDrillLevel, true);
    r = await jsonFetch(jar, base + '/api/bundles/bundle-starter/buy', { method: 'POST', body: '{}' });
    assert.equal(r.status, 401, 'buy requires sign-in');
    r = await jsonFetch(jar, base + '/api/portal/login', {
      method: 'POST', body: JSON.stringify({ username: 'bundle_kid', password: 'pass1234' }),
    });
    assert.equal(r.status, 200, 'login');
    r = await jsonFetch(jar, base + '/api/bundles/bundle-practice/buy', { method: 'POST', body: '{}' });
    assert.equal(r.status, 503, 'missing link coming soon');
    assert.match(r.data.error, /Coming soon/);
    // Pi Day bundle out of season in December: blocked before Stripe.
    r = await jsonFetch(jar, base + '/api/bundles/bundle-pi-day/buy', { method: 'POST', body: '{}' });
    assert.equal(r.status, 400, 'seasonal lock');
    assert.match(r.data.error, /March 1 to March 31/);
    // Prime Infinity requires choices.
    r = await jsonFetch(jar, base + '/api/bundles/bundle-prime-infinity/buy', { method: 'POST', body: '{}' });
    assert.equal(r.status, 400, 'choices required');
    r = await jsonFetch(jar, base + '/api/bundles/bundle-prime-infinity/buy', {
      method: 'POST', body: JSON.stringify({ division: 'division-2', drillLevel: 'AMC 10' }),
    });
    assert.equal(r.status, 200);
    assert.ok(decodeURIComponent(r.data.redirectUrl).includes('client_reference_id=bundle_kid|division-2|AMC10'),
      'choices carried to Stripe');
    r = await jsonFetch(jar, base + '/api/bundles/bundle-starter/buy', { method: 'POST', body: '{}' });
    assert.ok(r.data.redirectUrl.includes('client_reference_id=bundle_kid'), 'username carried');
    r = await jsonFetch(jar, base + '/api/bundles/bundle-algebra/buy', { method: 'POST', body: '{}' });
    assert.equal(r.status, 200, 'canonical subject buy uses -power link');
    assert.ok(r.data.redirectUrl.startsWith('https://buy.stripe.com/test_algebra_power?'), 'algebra power redirect');
    r = await jsonFetch(jar, base + '/api/bundles/bundle-geometry-power/buy', { method: 'POST', body: '{}' });
    assert.equal(r.status, 200, 'alias subject buy accepted');
    assert.equal(r.data.bundleId, 'bundle-geometry', 'alias canonicalized');

    const stripe = require('stripe')('sk_test_webhook_verify_only');
    async function webhook(session) {
      const payload = JSON.stringify({
        id: 'evt_' + session.id, type: 'checkout.session.completed',
        data: { object: session },
      });
      const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_bundles' });
      const res = await fetch(base + '/api/stripe/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': signature },
        body: payload,
      });
      return { status: res.status, data: await res.json() };
    }
    const starter = {
      id: 'cs_test_starter', client_reference_id: 'bundle_kid',
      success_url: base + '/shop-success.html?product=bundle-starter&session_id={CHECKOUT_SESSION_ID}',
      payment_status: 'paid', amount_total: 999, currency: 'usd',
    };
    r = await webhook({ ...starter, id: 'cs_test_wrong', amount_total: 100 });
    assert.equal(r.data.ignored, 'bundle-amount-mismatch', 'wrong price grants nothing');
    r = await webhook(starter);
    assert.equal(r.data.bundleGranted, true, 'starter granted');
    r = await webhook(starter);
    assert.equal(r.data.bundleGranted, false, 'webhook retry idempotent');
    r = await jsonFetch(jar, base + '/api/bundles/bundle-starter/confirm', {
      method: 'POST', body: JSON.stringify({ sessionId: starter.id }),
    });
    assert.equal(r.data.granted, true, 'confirm sees grant');
    r = await jsonFetch(jar, base + '/api/bundles/bundle-starter/buy', { method: 'POST', body: '{}' });
    assert.equal(r.data.owned, true, 'one per student');
    r = await jsonFetch(jar, base + '/api/xp/profile');
    assert.equal(r.data.lifetimeXp, 20, 'bundle XP excluded from lifetime');
    assert.equal(r.data.purchasedXp, 100, 'starter 100 XP once');
    assert.ok(r.data.themes.some((t) => t.unlocked && t.id !== 'lime'), 'theme unlocked');
    const mocks = await db.getMockPurchasesByUsername('bundle_kid');
    const d1Mocks = mocks.filter((m) => /^d1-m\d+$/.test(m.mock_test_id));
    assert.equal(d1Mocks.length, 2, 'next 2 unowned division mocks');

    // Practice + Champion + Cosmetic + Algebra via webhook directly
    // (links missing only blocks checkout redirect, not grants).
    async function grant(id, cents, ref) {
      const out = await webhook({
        id: 'cs_test_' + id, client_reference_id: ref || 'bundle_kid',
        success_url: base + '/shop-success.html?product=' + id + '&session_id={CHECKOUT_SESSION_ID}',
        payment_status: 'paid', amount_total: cents, currency: 'usd',
      });
      assert.equal(out.data.bundleGranted, true, 'grant ' + id);
      return out;
    }
    await grant('bundle-practice', 1999);
    await grant('bundle-champion', 3499);
    await grant('bundle-cosmetic', 1499);
    await grant('bundle-algebra', 1299);
    // Live Stripe success URL carries the -power product key.
    await grant('bundle-counting-power', 1299);
    r = await jsonFetch(jar, base + '/api/bundles/bundle-counting-power/confirm', {
      method: 'POST', body: JSON.stringify({ sessionId: 'cs_test_bundle-counting-power' }),
    });
    assert.equal(r.data.bundleId, 'bundle-counting', 'confirm alias canonicalized');
    assert.equal(r.data.granted, true, 'confirm sees -power webhook grant');
    r = await jsonFetch(jar, base + '/api/bundles');
    assert.deepEqual(r.data.credits, { drill: 3, report: 1, puzzle: 0 },
      'practice 1 + champion 2 drill credits, 1 report credit');
    // Legacy unused Pi Day puzzle credit converted to 1 mystery box.
    assert.equal((r.data.convertedMysteryBoxes || []).length, 1, 'legacy pi credit converted');
    assert.ok(r.data.convertedMysteryBoxes[0].itemId, 'converted mystery item');
    r = await jsonFetch(jar, base + '/api/bundles');
    assert.equal((r.data.convertedMysteryBoxes || []).length, 0, 'conversion happens once');
    assert.equal(r.data.credits.puzzle, 0, 'legacy puzzle credit claimed');
    assert.equal(r.data.bundles.find((b) => b.id === 'bundle-champion').owned, true);
    const shop = await db.getShopPurchasesByUsername('bundle_kid');
    assert.ok(shop.some((x) => x.product_id === 'drill-amc8-algebra'),
      'algebra drill matches Division 1 AMC 8');
    r = await jsonFetch(jar, base + '/api/xp/profile');
    // 100 starter + 250 practice + 500 champion + 500 cosmetic
    // + 30 duplicate username color + mystery duplicate 0 or 20
    // + 150 algebra + 180 algebra mock shortfall (Champion already
    // granted all 10) + 150 counting + 180 counting mock shortfall
    // = 2130 or 2150 purchased XP.
    assert.ok([2040, 2060, 2080].includes(r.data.purchasedXp), 'purchased XP total ' + r.data.purchasedXp);
    assert.ok(r.data.cosmetics.items.some((c) => c.id === 'avatar-frame:prime-ring' && c.owned), 'avatar frame granted');

    // Drill credit redeem: owned pack rejected, choice granted once.
    r = await jsonFetch(jar, base + '/api/bundles/credits/drill/redeem', {
      method: 'POST', body: JSON.stringify({ productId: 'drill-amc8-algebra' }),
    });
    assert.equal(r.status, 400, 'owned pack rejected for credit');
    r = await jsonFetch(jar, base + '/api/bundles/credits/drill/redeem', {
      method: 'POST', body: JSON.stringify({ productId: 'drill-amc8-geometry-v2' }),
    });
    assert.equal(r.status, 200, 'drill credit redeemed');
    r = await jsonFetch(jar, base + '/api/bundles');
    assert.equal(r.data.credits.drill, 2, 'one drill credit spent');

    // Prime Infinity with chosen Division 2 + AMC 10.
    r = await webhook({
      id: 'cs_test_infinity', client_reference_id: 'bundle_kid|division-2|AMC10',
      success_url: base + '/shop-success.html?product=bundle-prime-infinity&session_id={CHECKOUT_SESSION_ID}',
      payment_status: 'paid', amount_total: 9999, currency: 'usd',
    });
    assert.equal(r.data.bundleGranted, true, 'infinity granted');
    const mocks2 = await db.getMockPurchasesByUsername('bundle_kid');
    assert.ok(mocks2.some((m) => m.mock_test_id === 'bundle-d2'), 'chosen division bundle row');
    assert.equal(mocks2.filter((m) => /^d2-m\d+$/.test(m.mock_test_id)).length, 10, 'all 10 chosen division mocks');
    const shop2 = await db.getShopPurchasesByUsername('bundle_kid');
    for (const id of ['drill-amc10-algebra', 'drill-amc10-geometry-v2',
      'drill-amc10-number-theory', 'drill-amc10-counting-probability']) {
      assert.ok(shop2.some((x) => x.product_id === id), 'infinity drill ' + id);
    }
    r = await jsonFetch(jar, base + '/api/xp/profile');
    assert.ok(r.data.purchasedXp >= 2040 + 2500, 'infinity 2500 XP added');
    for (const item of ['username-color:ocean', 'avatar-frame:prime-ring',
      'profile-banner:prime-spiral', 'certificate-frame:gold-foil']) {
      assert.ok(r.data.cosmetics.items.some((c) => c.id === item && c.owned), 'cosmetics pack ' + item);
    }
    // Invalid choice webhook grants nothing.
    r = await webhook({
      id: 'cs_test_infinity_bad', client_reference_id: 'bundle_kid|division-9|AMC99',
      success_url: base + '/shop-success.html?product=bundle-prime-infinity&session_id={CHECKOUT_SESSION_ID}',
      payment_status: 'paid', amount_total: 9999, currency: 'usd',
    });
    assert.equal(r.data.ignored, 'bundle-invalid-choice');

    // New Pi Day grant: badge + 250 XP + 1 mystery box, no puzzle credit.
    await grant('bundle-pi-day', 999, 'pi_kid');
    const piJar = cookieJar();
    r = await jsonFetch(piJar, base + '/api/portal/login', {
      method: 'POST', body: JSON.stringify({ username: 'pi_kid', password: 'pass1234' }),
    });
    assert.equal(r.status, 200, 'pi kid login');
    r = await jsonFetch(piJar, base + '/api/bundles');
    const piBundle = r.data.bundles.find((b) => b.id === 'bundle-pi-day');
    assert.deepEqual(piBundle.includes, ['Pi Day badge', '250 XP', '1 mystery box'], 'pi day shop includes');
    assert.equal(piBundle.priceCents, 999, 'pi day price unchanged');
    assert.equal(r.data.credits.puzzle, 0, 'new pi grant has no puzzle credit');
    assert.equal((r.data.convertedMysteryBoxes || []).length, 0, 'new pi grant needs no conversion');
    r = await jsonFetch(piJar, base + '/api/xp/profile');
    assert.ok(r.data.cosmetics.items.some((c) => c.id === 'seasonal-badge:pi-day' && c.owned), 'pi badge granted');
    assert.ok([250, 270].includes(r.data.purchasedXp), 'pi 250 XP plus possible mystery duplicate ' + r.data.purchasedXp);
    assert.ok(r.data.cosmetics.items.some((c) => c.owned && c.mysteryOnly), 'pi mystery cosmetic granted');

    const mail = fs.readFileSync(captureFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
    assert.ok(mail.some((m) => /Starter Bundle/.test(m.subject)), 'parent bundle receipt');
    assert.ok(mail.every((m) => ['parent@example.com', 'parent2@example.com'].includes(m.to[0])), 'receipts to parent');
    assert.ok(mail.some((m) => /Pi Day Bundle/.test(m.subject) && /1 mystery box/.test(m.text || '')), 'pi receipt lists mystery box');
    console.log('shop bundles tests passed');
  } catch (e) {
    console.error(log.slice(-3000));
    throw e;
  } finally {
    child.kill('SIGTERM');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
