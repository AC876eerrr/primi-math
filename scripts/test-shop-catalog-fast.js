// Public shop catalogs: guest endpoints fast, static client fallback,
// timeouts, retry, and guest XP/bundles/supporters loading.
// Usage: node scripts/test-shop-catalog-fast.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function staticChecks() {
  const app = read('public/app.js');
  const server = read('server.js');
  const sessionStore = read('session-store.js');
  const shop = read('public/shop.html');
  for (const text of [
    'fallbackMockCatalog', 'fallbackShopCatalog', 'fallbackXpDeals',
    'fallbackBundles', 'catalogRetryHtml', 'AbortController',
    "api('/api/mock-tests', { timeoutMs: 6000 })",
    "api('/api/shop', { timeoutMs: 6000 })",
    "api('/api/xp/deals', { timeoutMs: 6000 })",
    "api('/api/bundles', { timeoutMs: 6000 })",
    "api('/api/xp/supporters-wall', { timeoutMs: 6000 })",
  ]) assert(app.includes(text), 'client ' + text);
  assert(app.indexOf('loadXpDeals();') < app.indexOf('await restorePortalSession();'),
    'guest catalogs start before session restore');
  for (const text of ['catalogDb', 'currentUserOptional', 'staticMockTests']) {
    assert(server.includes(text), 'server ' + text);
  }
  assert(!server.includes("await seedMocksIfNeeded();\n      const version = db.getCurrentMockVersion();"),
    'mock catalog does not seed per request');
  assert(sessionStore.includes('setTimeout(() => finish(null, null), 1500)'),
    'session get timeout');
  assert(shop.includes('20261220-buyreturn1'), 'cache bust');
}

async function timedJson(url) {
  const start = Date.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  const data = await res.json();
  return { status: res.status, data, ms: Date.now() - start };
}

async function main() {
  staticChecks();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopfast-'));
  const port = 3247;
  const env = {
    ...process.env,
    PORT: String(port),
    DB_PATH: path.join(dir, 'test.db'),
    BASE_URL: 'http://127.0.0.1:' + port,
    SESSION_SECRET: 'shopfast-test-secret',
  };
  delete env.TURSO_DATABASE_URL;
  delete env.TURSO_AUTH_TOKEN;
  delete env.TEST_SITE_MODE;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  try {
    const base = 'http://127.0.0.1:' + port;
    let up = false;
    for (let i = 0; i < 80 && !up; i++) {
      try { up = (await fetch(base + '/api/health')).ok; } catch (_) {}
      if (!up) await new Promise((r) => setTimeout(r, 250));
    }
    assert(up, 'server starts: ' + logs.slice(-500));
    const checks = [
      ['/api/shop', (d) => d.products.length === 10],
      ['/api/mock-tests', (d) => d.tests.length === 20 && d.bundles.length === 2],
      ['/api/xp/deals', (d) => d.deals.length === 5 && d.signedIn === false],
      ['/api/bundles', (d) => d.bundles.length === 12 && d.signedIn === false],
      ['/api/xp/supporters-wall', (d) => Array.isArray(d.supporters)],
    ];
    for (const [route, ok] of checks) {
      const out = await timedJson(base + route);
      console.log(route, out.status, out.ms + 'ms');
      assert.strictEqual(out.status, 200, route);
      assert(out.data.ok && ok(out.data), route + ' shape');
      assert(out.ms < 3000, route + ' under 3s, got ' + out.ms);
    }
    console.log('shop catalog fast tests passed');
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
