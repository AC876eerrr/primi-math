// No standalone XP buying; profile cosmetics and 13 earned-XP badge tiers.
// Usage: node scripts/test-xp-buy-cosmetics-badges.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function staticChecks() {
  const server = read('server.js');
  const shop = read('public/shop.html');
  const portal = read('public/portal.html');
  const faq = read('public/faq.html');
  for (const text of ['Buy XP', '/api/xp/deals', 'xpPurchaseEmail']) {
    assert(!server.includes(text) && !shop.includes(text) && !faq.includes(text), 'standalone XP buying removed: ' + text);
  }
  for (const text of ['180 XP (worth $8.97)', '120 XP (worth $5.98)', '60 XP (worth $2.99)', 'one drill pack (worth $4.99)']) {
    assert(shop.includes(text), 'prize worth copy ' + text);
  }
  for (const text of ['Username color 30 XP', 'Avatar frame 45 XP', 'Profile banner 60 XP',
    'Competition certificate frame 75 XP', 'never changes contest score',
    'Earned XP unlocks badges', 'Prime Infinity at 10,000 XP']) {
    assert(shop.includes(text), 'shop copy ' + text);
  }
  assert(portal.includes('id="portal-profile-card"'), 'portal profile card');
  assert(portal.includes('id="portal-badge-progress"'), 'portal badge progress');
  const tiers = [
    [25, 'Prime Starter'], [50, 'Prime Explorer'], [100, 'Twin Prime'],
    [150, 'Prime Builder'], [250, 'Prime Champion'], [400, 'Prime Master'],
    [500, 'Prime Legend'], [750, 'Prime Titan'], [1000, 'Prime Grandmaster'],
    [1500, 'Prime Sage'], [2500, 'Prime Mythic'], [5000, 'Prime Eternal'],
    [10000, 'Prime Infinity'],
  ];
  for (const [threshold, name] of tiers) {
    assert(server.includes(`[${threshold}, '`) && server.includes(`'${name}'`), 'badge ' + name);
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-no-buy-'));
  const dbPath = path.join(dir, 'test.db');
  const captureFile = path.join(dir, 'mail.jsonl');
  const port = 3237;
  process.env.DB_PATH = dbPath;
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  const db = require('../db');
  await db.ensureReady();
  const bcrypt = require('bcryptjs');
  const user = await db.createUser(
    'XP Kid', 6, 'division-1', 'parent@example.com', '2015-01-01',
    'Test School', 'USA', 'TX', 'xp_kid', await bcrypt.hash('pass1234', 4)
  );
  await db.registerForContest(user.id, '2027-02-20'); // 20 earned XP

  const env = {
    ...process.env,
    DB_PATH: dbPath, PORT: String(port), BASE_URL: 'http://localhost:' + port,
    ORGANIZER_PASSWORD: 'org-pass', STRIPE_WEBHOOK_SECRET: 'whsec_test_xp',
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
    let r = await jsonFetch(jar, base + '/api/xp/deals');
    assert.equal(r.status, 404, 'standalone XP deals route deleted');
    r = await jsonFetch(jar, base + '/api/portal/login', {
      method: 'POST', body: JSON.stringify({ username: 'xp_kid', password: 'pass1234' }),
    });
    assert.equal(r.status, 200, 'login');
    r = await jsonFetch(jar, base + '/api/xp/deals/xp-100/buy', { method: 'POST', body: '{}' });
    assert.equal(r.status, 404, 'standalone XP buy route deleted');
    // Existing bundle/legacy spendable XP remains usable; seed it
    // directly because there is no standalone purchase path anymore.
    await db.recordXpPurchase(user, 'bundle-test-seed', 100, 'cs_test_bundle_seed');
    r = await jsonFetch(jar, base + '/api/xp/profile');
    assert.equal(r.data.lifetimeXp, 20, 'bundle XP excluded from lifetime');
    assert.equal(r.data.purchasedXp, 100);
    assert.equal(r.data.spendableXp, 120, 'bundle XP spendable');
    assert.equal(r.data.badges.length, 13, '13 badge tiers');
    assert.equal(r.data.badges[12].name, 'Prime Infinity');
    assert.equal(r.data.badges[12].threshold, 10000);
    assert.equal(r.data.badgeProgress.nextBadge.name, 'Prime Starter');
    assert.equal(r.data.badgeProgress.nextBadge.xpRemaining, 5, 'badge progress earned only');
    assert(!fs.existsSync(captureFile), 'no XP purchase receipt email');

    // Cosmetics: redeem, already owned, equip, unequip, insufficient.
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/redeem', {
      method: 'POST', body: JSON.stringify({ itemId: 'profile-banner:aurora' }),
    });
    assert.equal(r.status, 200, 'redeem banner');
    assert.equal(r.data.spendableXp, 60);
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/redeem', {
      method: 'POST', body: JSON.stringify({ itemId: 'profile-banner:aurora' }),
    });
    assert.equal(r.data.alreadyOwned, true);
    assert.equal(r.data.spendableXp, 60, 'already owned spends nothing');
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/equip', {
      method: 'POST', body: JSON.stringify({ category: 'profile-banner', itemId: 'profile-banner:aurora' }),
    });
    assert.equal(r.data.cosmetics.equipped['profile-banner'], 'profile-banner:aurora');
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/equip', {
      method: 'POST', body: JSON.stringify({ category: 'certificate-frame', itemId: 'certificate-frame:gold-foil' }),
    });
    assert.equal(r.status, 400, 'cannot equip unowned');
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/redeem', {
      method: 'POST', body: JSON.stringify({ itemId: 'certificate-frame:gold-foil' }),
    });
    assert.equal(r.status, 400, 'insufficient XP for pet');
    assert.match(r.data.error, /60 spendable XP/);
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/equip', {
      method: 'POST', body: JSON.stringify({ category: 'profile-banner', itemId: '' }),
    });
    assert.equal(r.data.cosmetics.equipped['profile-banner'], undefined, 'unequip works');

    // Organizer grant support deducts XP and records ownership.
    const org = cookieJar();
    r = await jsonFetch(org, base + '/api/organizer/login', {
      method: 'POST', body: JSON.stringify({ password: 'org-pass' }),
    });
    assert.equal(r.status, 200, 'organizer login');
    r = await jsonFetch(org, base + '/api/organizer/xp-grant', {
      method: 'POST',
      body: JSON.stringify({ username: 'xp_kid', kind: 'cosmetic', cosmeticId: 'username-color:ocean', note: 'test' }),
    });
    assert.equal(r.status, 200, 'organizer cosmetic grant');
    assert.equal(r.data.spendableXp, 30);
    assert.ok(r.data.cosmetics.items.find((c) => c.id === 'username-color:ocean').owned);
    r = await jsonFetch(org, base + '/api/organizer/xp-student?username=xp_kid');
    assert.equal(r.data.purchasedXp, 100, 'organizer sees purchased XP');
    assert.ok(r.data.awards.some((a) => a.kind === 'xp-purchase'), 'organizer sees purchase ledger');
  } catch (e) {
    e.message += '\nServer log:\n' + log.slice(-4000);
    throw e;
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('no XP buying, cosmetics, and badge tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
