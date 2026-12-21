// Free signup Challenge Sampler: guest blocked, signed-in claim is
// idempotent, interactive only with no PDF download.
// Usage: node scripts/test-free-drill.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function staticChecks() {
  const products = JSON.parse(read('data/shop-products.json')).products;
  const free = products.find((p) => p.id === 'free-challenge-sampler');
  assert(free, 'free sampler in catalog');
  assert.equal(free.category, 'free-drill');
  assert.equal(free.freeSignup, true);
  assert.equal(free.priceCents, 0);
  assert.equal(products.filter((p) => p.category === 'drill' && !p.retired).length, 8,
    'still exactly 8 paid drill packs');
  assert.deepEqual(free.files, [], 'sampler exposes no PDF file');
  assert(!/PDF|download/i.test(free.description.replace('No download','')), 'sampler copy has no PDF offer');
  const index = read('public/index.html');
  assert(index.includes('Free mock + free drill when you sign up.'), 'homepage banner');
  assert(index.includes('40-problem Challenge Sampler'), 'homepage sampler copy');
  const app = read('public/app.js');
  for (const text of ['Claim free drill', 'Sign in to claim free', 'data-portal-shop-claim',
    "'Free with signup'", '20261221-drillfix']) {
    assert(app.includes(text) || read('public/shop.html').includes(text), 'client ' + text);
  }
  const server = read('server.js');
  assert(server.includes("'/api/shop/:id/claim'"), 'claim endpoint');
  assert(server.includes("'free-signup'"), 'claim recorded as free signup');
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-drill-'));
  const dbPath = path.join(dir, 'test.db');
  const port = 3251;
  process.env.DB_PATH = dbPath;
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  const db = require('../db');
  await db.ensureReady();
  const bcrypt = require('bcryptjs');
  await db.createUser(
    'Free Kid', 6, 'division-1', 'parent@example.com', '2015-01-01',
    'Test School', 'USA', 'TX', 'free_kid', await bcrypt.hash('pass1234', 4)
  );
  const env = {
    ...process.env,
    DB_PATH: dbPath, PORT: String(port), BASE_URL: 'http://localhost:' + port,
    SESSION_SECRET: 'free-drill-test-secret',
  };
  delete env.TURSO_DATABASE_URL;
  delete env.TURSO_AUTH_TOKEN;
  delete env.TEST_SITE_MODE;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = 'http://localhost:' + port;
  const id = 'free-challenge-sampler';
  try {
    await waitFor(base + '/health');
    const guest = cookieJar();
    let r = await jsonFetch(guest, base + '/api/shop');
    const listed = r.data.products.find((p) => p.id === id);
    assert(listed && listed.freeSignup && listed.priceCents === 0 && !listed.owned,
      'guest sees free sampler unowned');
    r = await jsonFetch(guest, base + '/api/shop/' + id + '/claim', { method: 'POST', body: '{}' });
    assert.equal(r.status, 401, 'guest claim blocked');
    let res = await guest.fetch(base + '/api/shop/' + id + '/download?file=pack');
    assert.equal(res.status, 401, 'guest download blocked');
    res = await guest.fetch(base + '/shop-files/primi-challenge-sampler-free-drill.pdf');
    assert.equal(res.status, 404, 'guest direct PDF not exposed');

    const jar = cookieJar();
    r = await jsonFetch(jar, base + '/api/portal/login', {
      method: 'POST', body: JSON.stringify({ username: 'free_kid', password: 'pass1234' }),
    });
    assert.equal(r.status, 200, 'login: ' + log.slice(-300));
    res = await jar.fetch(base + '/shop-files/primi-challenge-sampler-free-drill.pdf');
    assert.equal(res.status, 404, 'signed-in direct PDF not exposed before claim');
    r = await jsonFetch(jar, base + '/api/shop/' + id + '/claim', { method: 'POST', body: '{}' });
    assert.equal(r.status, 200);
    assert.equal(r.data.owned, true);
    assert.equal(r.data.alreadyOwned, false, 'first claim grants');
    r = await jsonFetch(jar, base + '/api/shop/' + id + '/claim', { method: 'POST', body: '{}' });
    assert.equal(r.status, 200);
    assert.equal(r.data.owned, true);
    assert.equal(r.data.alreadyOwned, true, 'second claim idempotent');
    const rows = await db.getShopPurchasesByUsername('free_kid');
    assert.equal(rows.filter((x) => x.product_id === id).length, 1, 'one ownership row');
    r = await jsonFetch(jar, base + '/api/shop/mine');
    const mine = r.data.products.find((p) => p.id === id);
    assert(mine, 'portal shop items list includes sampler');
    assert.deepEqual(mine.files, [], 'sampler mine files empty');
    res = await jar.fetch(base + '/api/shop/' + id + '/download?file=pack');
    assert.equal(res.status, 403, 'download blocked after claim, interactive only');
    res = await jar.fetch(base + '/shop-files/primi-challenge-sampler-free-drill.pdf');
    assert.equal(res.status, 404, 'direct PDF not exposed after claim');
    console.log('free drill tests passed');
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
