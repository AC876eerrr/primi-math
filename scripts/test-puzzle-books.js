// Puzzle Books: 6 books $14.99, 2 trilogies $34.99, Coming soon without Stripe links,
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
  assert(shop.includes('20261220-puzzleplay1'), 'cache bust');
  const app = read('public/app.js');
  for (const [id] of EXPECTED) assert(app.includes(id), 'fallback ' + id);
  assert(app.includes('puzzle-grades-3-5-trilogy') && app.includes('puzzle-grades-6-8-trilogy'), 'fallback trilogies');
  assert(app.includes('Duplicate owned book: 120 XP back'), 'duplicate value copy');
  assert(app.includes("p.category === 'puzzle-book'"), 'puzzle card render');
  assert(app.includes("'#puzzle-books'"), 'puzzle hash route');
  const example = read('data/shop-payment-links.example.json');
  for (const [id] of EXPECTED) assert(example.includes('"' + id + '"'), 'stripe key ' + id);
  assert(example.includes('"puzzle-grades-3-5-trilogy"'), 'stripe key grades 3 to 5 trilogy');
  assert(example.includes('"puzzle-grades-6-8-trilogy"'), 'stripe key grades 6 to 8 trilogy');
  const server = read('server.js');
  assert(server.includes('puzzle-trilogy-amount-mismatch'), 'trilogy amount check');
  assert(server.includes('duplicateBooks.length * 120'), 'duplicate XP value');
  assert(server.includes("session.id + ':puzzle-duplicate'"), 'duplicate XP idempotent by session');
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
    const trilogies = data.products.filter((p) => p.category === 'puzzle-book-bundle');
    assert.equal(trilogies.length, 2, 'guest catalog 2 puzzle trilogies');
    for (const b of trilogies) {
      assert.equal(b.priceCents, 3499, b.id + ' price');
      assert.equal(b.paymentReady, false, b.id + ' coming soon without link');
      assert.equal(b.owned, false, b.id + ' not owned as guest');
      assert.equal(b.files.length, 3, b.id + ' 3 interactive books');
      assert.equal(b.bundleProductIds.length, 3, b.id + ' grants 3 books');
    }
    for (const b of books) {
      assert.equal(b.priceCents, 1499, b.id + ' price');
      assert.equal(b.paymentReady, false, b.id + ' coming soon without link');
      assert.equal(b.owned, false, b.id + ' not owned as guest');
    }
    for (const [, , file] of EXPECTED) {
      const r = await fetch('http://127.0.0.1:3252/shop-files/' + file);
      assert.equal(r.status, 403, file + ' guest direct blocked');
    }

    // Interactive reader: guest preview Puzzle 1 only, answers server-side.
    const dataBooks = JSON.parse(read('data/puzzle-books.json')).books;
    assert.equal(dataBooks.length, 6, '6 interactive books data');
    for (const bk of dataBooks) {
      assert.equal(bk.puzzles.length, 20, bk.id + ' 20 puzzles');
      for (const pz of bk.puzzles) assert(pz.title && pz.question && pz.hint && pz.answer && pz.solution, bk.id + ' puzzle ' + pz.n + ' complete');
      const r = await fetch('http://127.0.0.1:3252/api/puzzle-books/' + bk.id);
      const out = await r.json();
      assert.equal(out.book.owned, false, bk.id + ' guest not owned');
      assert.equal(out.book.puzzles.length, 20, bk.id + ' map titles');
      assert(!JSON.stringify(out).includes('"answer"'), bk.id + ' no answers leaked');
      const p1 = bk.puzzles[0];
      const chk = await (await fetch('http://127.0.0.1:3252/api/puzzle-books/' + bk.id + '/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n: 1, answer: p1.answer }) })).json();
      assert.equal(chk.correct, true, bk.id + ' puzzle 1 answer verifies');
      const locked = await fetch('http://127.0.0.1:3252/api/puzzle-books/' + bk.id + '/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n: 2, answer: bk.puzzles[1].answer }) });
      assert.equal(locked.status, 403, bk.id + ' puzzle 2 locked for guest');
    }
    const reader = read('public/puzzle-book.html');
    for (const needle of ['story map', 'Check answer', 'Hint', 'Show solution', 'confetti', 'Prime reward', 'No download']) assert(reader.includes(needle), 'reader ' + needle);
    assert(read('public/app.js').includes('Try Puzzle 1 free'), 'shop free preview');
    assert(read('public/shop.html').includes('No download. Try Puzzle 1 free'), 'shop interactive copy');
    const dl = await fetch('http://127.0.0.1:3252/api/shop/puzzle-carnival/download');
    assert(dl.status === 401 || dl.status === 403, 'guest download blocked');
    const tdl = await fetch('http://127.0.0.1:3252/api/shop/puzzle-grades-3-5-trilogy/download?file=book-1');
    assert(tdl.status === 401 || tdl.status === 403, 'guest trilogy download blocked');
  } finally {
    child.kill();
  }
  console.log('test-puzzle-books: all checks passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
