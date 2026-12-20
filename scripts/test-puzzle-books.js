// Puzzle Books: 6 books $14.99, Coming soon without Stripe links,
// guest direct PDF blocked, download only after ownership.
// Usage: node scripts/test-puzzle-books.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const EXPECTED = [
  ['puzzle-carnival', 'Grades 3 to 5', 'primi-puzzle-carnival.pdf'],
  ['puzzle-space-station', 'Grades 3 to 5', 'primi-puzzle-space-station.pdf'],
  ['puzzle-explorers-island', 'Grades 3 to 5', 'primi-puzzle-explorers-island.pdf'],
  ['puzzle-detective-agency', 'Grades 6 to 8', 'primi-puzzle-detective-agency.pdf'],
  ['puzzle-dragon-kingdom', 'Grades 6 to 8', 'primi-puzzle-dragon-kingdom.pdf'],
  ['puzzle-inventors-lab', 'Grades 6 to 8', 'primi-puzzle-inventors-lab.pdf'],
];
function staticChecks() {
  const products = JSON.parse(read('data/shop-products.json')).products;
  const books = products.filter((p) => p.category === 'puzzle-book');
  assert.equal(books.length, 6, 'exactly 6 puzzle books');
  for (const [id, level, file] of EXPECTED) {
    const p = books.find((x) => x.id === id);
    assert(p, id + ' in catalog');
    assert.equal(p.priceCents, 1499, id + ' $14.99');
    assert.equal(p.level, level, id + ' level');
    assert.equal(p.files[0].file, file, id + ' file');
    assert(fs.existsSync(path.join(root, 'public/shop-files', file)), id + ' PDF exists');
  }
  assert.equal(products.filter((p) => p.category === 'drill' && !p.retired).length, 8,
    'still exactly 8 paid drill packs');
  const shop = read('public/shop.html');
  assert(shop.includes('data-shop-tab="puzzle-books"'), 'Puzzle Books tab');
  assert(shop.includes('id="panel-puzzle-books"'), 'Puzzle Books panel');
  assert(shop.includes('$14.99 each'), 'puzzle price copy');
  assert(shop.includes('20261220-puzzlebooks1'), 'cache bust');
  const app = read('public/app.js');
  for (const [id] of EXPECTED) assert(app.includes(id), 'fallback ' + id);
  assert(app.includes("p.category === 'puzzle-book'"), 'puzzle card render');
  assert(app.includes("'#puzzle-books'"), 'puzzle hash route');
  const example = read('data/shop-payment-links.example.json');
  for (const [id] of EXPECTED) assert(example.includes('"' + id + '"'), 'stripe key ' + id);
}
async function main() {
  staticChecks();
  // Live guest checks against a local server with no Stripe links:
  // catalog lists books paymentReady false, direct PDF 403, buy 503
  // is covered by the shared shop buy path (login required first).
  const { spawn } = require('child_process');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puzzle-books-'));
  const env = { ...process.env, PORT: '3252', DB_PATH: path.join(dir, 'test.db') };
  delete env.TURSO_DATABASE_URL; delete env.TURSO_AUTH_TOKEN; delete env.SHOP_PAYMENT_LINKS_JSON;
  const child = spawn('node', ['server.js'], { cwd: root, env, stdio: 'ignore' });
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) {
      try { const r = await fetch('http://127.0.0.1:3252/api/health'); up = r.ok; } catch (_) {}
      if (!up) await new Promise((r) => setTimeout(r, 250));
    }
    assert(up, 'server started');
    const data = await (await fetch('http://127.0.0.1:3252/api/shop')).json();
    const books = data.products.filter((p) => p.category === 'puzzle-book');
    assert.equal(books.length, 6, 'guest catalog 6 puzzle books');
    for (const b of books) {
      assert.equal(b.priceCents, 1499, b.id + ' price');
      assert.equal(b.paymentReady, false, b.id + ' coming soon without link');
      assert.equal(b.owned, false, b.id + ' not owned as guest');
    }
    for (const [, , file] of EXPECTED) {
      const r = await fetch('http://127.0.0.1:3252/shop-files/' + file);
      assert.equal(r.status, 403, file + ' guest direct blocked');
    }
    const dl = await fetch('http://127.0.0.1:3252/api/shop/puzzle-carnival/download');
    assert(dl.status === 401 || dl.status === 403, 'guest download blocked');
  } finally {
    child.kill();
  }
  console.log('test-puzzle-books: all checks passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
