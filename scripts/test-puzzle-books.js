// Puzzle Books: 6 books $14.99, 2 trilogies $34.99, Coming soon without Stripe links,
// guest direct PDF blocked, download only after ownership.
// Usage: node scripts/test-puzzle-books.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const EXPECTED = [
  ['puzzle-carnival', 'Grades 4 to 6', 'primi-puzzle-carnival.pdf'],
  ['puzzle-space-station', 'Grades 4 to 6', 'primi-puzzle-space-station.pdf'],
  ['puzzle-explorers-island', 'Grades 4 to 6', 'primi-puzzle-explorers-island.pdf'],
  ['puzzle-detective-agency', 'Grades 7 to 8', 'primi-puzzle-detective-agency.pdf'],
  ['puzzle-dragon-kingdom', 'Grades 7 to 8', 'primi-puzzle-dragon-kingdom.pdf'],
  ['puzzle-inventors-lab', 'Grades 7 to 8', 'primi-puzzle-inventors-lab.pdf'],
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
  assert(shop.includes('Why Story Puzzles Work for Contest Prep'), 'story puzzle prep heading');
  assert(shop.includes('Beats Worksheet Burnout:</strong> Keeps kids practicing willingly between mock tests.'), 'story puzzle burnout bullet');
  assert(shop.includes('Trains &ldquo;Unstuck&rdquo; Thinking:</strong> Builds the creative shortcuts needed for hard AMC #15 to #25 problems.'), 'story puzzle unstuck bullet');
  assert(shop.includes('Zero Spoilers:</strong> Built-in hints let kids solve tough problems themselves.'), 'story puzzle spoilers bullet');
  assert(shop.indexOf('Why Story Puzzles Work for Contest Prep') < shop.indexOf('id="puzzle-grid"'), 'story puzzle prep section above book grid');
  assert(read('public/styles.css').includes('.puzzle-why-list'), 'story puzzle prep styles');
  assert(shop.includes('20261221-herofix1'), 'cache bust');
  const gradeCopyFiles = [
    'public/app.js', 'public/shop.html', 'public/faq.html', 'public/portal.html',
    'public/puzzle-book.html', 'data/shop-products.json', 'data/puzzle-books.json',
    'data/shop-payment-links.example.json',
  ];
  for (const file of gradeCopyFiles) {
    const copy = read(file);
    assert(!copy.includes('Grades 3 to 5'), file + ' no old Grades 3 to 5 puzzle label');
    assert(!copy.includes('Grades 6 to 8'), file + ' no old Grades 6 to 8 puzzle label');
  }
  for (const copy of [shop, read('public/faq.html')]) {
    assert(copy.includes('Grades 4 to 6'), 'Grades 4 to 6 prep copy');
    assert(copy.includes('Grades 7 to 8'), 'Grades 7 to 8 prep copy');
  }
  const trilogies = products.filter((p) => p.category === 'puzzle-book-bundle');
  assert.deepEqual(trilogies.map((p) => [p.id, p.title, p.level, p.priceCents]), [
    ['puzzle-grades-3-5-trilogy', 'Grades 4 to 6 Puzzle Trilogy (Books 1 to 3)', 'Grades 4 to 6', 3499],
    ['puzzle-grades-6-8-trilogy', 'Grades 7 to 8 Puzzle Trilogy (Books 1 to 3)', 'Grades 7 to 8', 3499],
  ], 'trilogy display grades renamed, product IDs and prices preserved');
  const app = read('public/app.js');
  for (const [id] of EXPECTED) assert(app.includes(id), 'fallback ' + id);
  assert(app.includes('puzzle-grades-3-5-trilogy') && app.includes('puzzle-grades-6-8-trilogy'), 'fallback trilogies');
  assert(app.includes('Duplicate owned book: 120 XP back'), 'duplicate value copy');
  assert(app.includes("p.category === 'puzzle-book'"), 'puzzle card render');
  assert(app.includes("'#puzzle-books'"), 'puzzle hash route');
  const example = read('data/shop-payment-links.example.json');
  for (const [id] of EXPECTED) assert(example.includes('"' + id + '"'), 'stripe key ' + id);
  assert(example.includes('"puzzle-grades-3-5-trilogy"'), 'stripe key grades 4 to 6 trilogy');
  assert(example.includes('"puzzle-grades-6-8-trilogy"'), 'stripe key grades 7 to 8 trilogy');
  const interactive = JSON.parse(read('data/puzzle-books.json')).books;
  const embeddedDiagrams = JSON.parse(read('data/puzzle-diagrams.json'));
  assert.equal(embeddedDiagrams.format, 'png-base64', 'embedded diagram format');
  const crypto = require('crypto');
  const starMap = { Easy: 3, Medium: 4, Hard: 5, Legendary: 6 };
  const REMOVED_DIAGRAMS = new Set(['puzzle-carnival:18','puzzle-space-station:1','puzzle-space-station:6','puzzle-space-station:9','puzzle-detective-agency:5','puzzle-detective-agency:9','puzzle-detective-agency:11','puzzle-detective-agency:14','puzzle-detective-agency:19','puzzle-dragon-kingdom:5','puzzle-dragon-kingdom:16','puzzle-inventors-lab:2','puzzle-inventors-lab:3','puzzle-inventors-lab:20']);
  let diagramCount = 0;
  for (const bk of interactive) {
    assert.equal(bk.puzzles.length, 20, bk.id + ' interactive puzzles');
    for (const pz of bk.puzzles) {
      assert.equal(pz.maxStars, starMap[pz.difficulty], bk.id + ' puzzle ' + pz.n + ' difficulty stars');
      assert(pz.hint.startsWith('First step:'), bk.id + ' puzzle ' + pz.n + ' hint is a first step');
      assert(!pz.hint.includes('?'), bk.id + ' puzzle ' + pz.n + ' hint has no placeholder question marks');
      assert(pz.hint.length >= 40 && pz.hint.length <= 320, bk.id + ' puzzle ' + pz.n + ' hint length');
      assert(!('diagram' in pz), bk.id + ' puzzle ' + pz.n + ' no text diagram substitute');
      if (REMOVED_DIAGRAMS.has(bk.id + ':' + pz.n)) {
        assert.equal(pz.diagramImage, null, bk.id + ' puzzle ' + pz.n + ' unnecessary diagram removed');
        assert(!embeddedDiagrams.diagrams[bk.id][String(pz.n)], bk.id + ' puzzle ' + pz.n + ' removed diagram not embedded');
        continue;
      }
      assert.equal(pz.diagramImage, bk.id + '/' + String(pz.n).padStart(2, '0') + '.png', bk.id + ' puzzle ' + pz.n + ' diagram mapping');
      const entry = embeddedDiagrams.diagrams[bk.id][String(pz.n)];
      assert(entry && typeof entry.base64 === 'string', bk.id + ' puzzle ' + pz.n + ' embedded diagram');
      const img = Buffer.from(entry.base64, 'base64');
      assert.equal(img.length, entry.bytes, bk.id + ' puzzle ' + pz.n + ' embedded byte count');
      assert.equal(crypto.createHash('sha256').update(img).digest('hex'), entry.sha256,
        bk.id + ' puzzle ' + pz.n + ' embedded sha256');
      assert(img.length > 1000 && img[0] === 0x89 && img[1] === 0x50, bk.id + ' puzzle ' + pz.n + ' PNG diagram');
      diagramCount++;
    }
  }
  assert.equal(diagramCount, 106, '106 kept diagrams after removing 14 unnecessary');
  assert(fs.statSync(path.join(root, 'data/puzzle-diagrams.json')).size < 5 * 1024 * 1024,
    'one embedded diagram file under 5 MiB');
  // Rule cards are display-only: Goal / Allowed moves / Win condition must
  // reconstruct the exact mission, numbered rules, and question for all 120.
  const readerHtml = read('public/puzzle-book.html');
  const fnStart = readerHtml.indexOf('function shortLines');
  const fnEnd = readerHtml.indexOf('function guideHtml');
  assert(fnStart >= 0 && fnEnd > fnStart, 'reader rule-card functions');
  const esc = (s) => String(s);
  const { shortLines, parseRules } = new Function('esc', readerHtml.slice(fnStart, fnEnd) + ';return {shortLines,parseRules};')(esc);
  const linesText = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  let ruleCardCount = 0;
  for (const bk of interactive) {
    for (const pz of bk.puzzles) {
      assert.equal(linesText(shortLines(pz.mission)), pz.mission, bk.id + ' puzzle ' + pz.n + ' exact Goal');
      assert.equal(linesText(shortLines(pz.question)), pz.question, bk.id + ' puzzle ' + pz.n + ' exact Win condition');
      const rules = parseRules(pz.rules);
      assert(rules.length >= 2 && rules.length <= 5, bk.id + ' puzzle ' + pz.n + ' numbered rule cards');
      assert.deepEqual(rules.map((r) => r.n), rules.map((_, i) => i + 1), bk.id + ' puzzle ' + pz.n + ' rule numbering');
      assert.equal(rules.map((r) => r.n + '. ' + linesText(shortLines(r.text))).join(' '), pz.rules,
        bk.id + ' puzzle ' + pz.n + ' exact rules in cards');
      ruleCardCount += rules.length;
    }
  }
  assert.equal(ruleCardCount, 372, '372 top-level rule cards across 120 puzzles');
  const madame = interactive[0].puzzles[19];
  assert.equal(parseRules(madame.rules).length, 3, 'Madame Zara nested steps stay in rule 3');
  assert(parseRules(madame.rules)[2].text.includes('1. Think of any number.'), 'Madame Zara nested step 1 preserved');
  for (const needle of ['>Goal</h3>', '>Allowed moves</h3>', '>Win condition</h3>', 'pb-rule-card', 'pb-rule-num', 'Follow each numbered rule.']) {
    assert(readerHtml.includes(needle), 'reader rule cards ' + needle);
  }
  assert(!readerHtml.includes('<h3>Rules</h3><p>'), 'no old rules paragraph');
  const server = read('server.js');
  assert(server.includes('puzzle-trilogy-amount-mismatch'), 'trilogy amount check');
  assert(server.includes('duplicateBooks.length * 120'), 'duplicate XP value');
  assert(server.includes("session.id + ':puzzle-duplicate'"), 'duplicate XP idempotent by session');
  assert(server.includes("'puzzle-diagrams.json'"), 'server reads one embedded diagram file');
  assert(!server.includes("'data', 'puzzle-diagrams'"), 'server does not need 120 diagram PNG uploads');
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
      assert.equal(b.files.length, 0, b.id + ' exposes no downloadable files');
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
      if (bk.id === 'puzzle-space-station') assert(!('diagramUrl' in out.book.puzzles[0]), bk.id + ' puzzle 1 unnecessary diagram removed');
      else assert(out.book.puzzles[0].diagramUrl.endsWith('/diagram/1'), bk.id + ' puzzle 1 diagram url');
      assert.equal(out.book.puzzles[1].locked, true, bk.id + ' puzzle 2 locked payload');
      assert(!('story' in out.book.puzzles[1]) && !('rules' in out.book.puzzles[1]) && !('diagramUrl' in out.book.puzzles[1]), bk.id + ' locked content hidden');
      assert(out.book.puzzles.every((pz) => pz.difficulty && pz.maxStars >= 3 && pz.maxStars <= 6), bk.id + ' difficulty stars in payload');
      const diagram = await fetch('http://127.0.0.1:3252/api/puzzle-books/' + bk.id + '/diagram/1');
      if (bk.id === 'puzzle-space-station') {
        assert.equal(diagram.status, 404, bk.id + ' removed puzzle 1 diagram not served');
      } else {
        assert.equal(diagram.status, 200, bk.id + ' puzzle 1 diagram served');
        assert((diagram.headers.get('content-type') || '').includes('image/png'), bk.id + ' diagram png');
        const expectedDiagram = Buffer.from(
          JSON.parse(read('data/puzzle-diagrams.json')).diagrams[bk.id]['1'].base64, 'base64');
        assert(Buffer.from(await diagram.arrayBuffer()).equals(expectedDiagram),
          bk.id + ' diagram endpoint exact embedded PNG bytes');
      }
      const lockedDiagram = await fetch('http://127.0.0.1:3252/api/puzzle-books/' + bk.id + '/diagram/2');
      assert.equal(lockedDiagram.status, 403, bk.id + ' puzzle 2 diagram locked');
    }
    const reader = read('public/puzzle-book.html');
    for (const needle of ['story map', 'Check answer', 'Hint', 'Show solution', 'confetti', 'Prime reward', 'No download', 'Diagram', 'diagramUrl', 'pb-difficulty', 'up to ', 'totalMaxStars', 'earnedStars', 'migrateLegacy']) assert(reader.includes(needle), 'reader ' + needle);
    assert(!reader.includes('Picture clues') && !reader.includes('pb-clues'), 'no text picture-clue substitute');
    assert(read('public/app.js').includes('Try Puzzle 1 free'), 'shop free preview');
    assert(read('public/app.js').includes('p.owned || isTrilogy ? action'), 'trilogy has no Try Puzzle 1, individual books keep it');
    assert(reader.includes('.pb-hero>*:not(.pb-sound){position:relative;z-index:1}'), 'hero title above shine');
    assert(!reader.includes('linear-gradient(115deg,transparent'), 'no transparent-black shine band over hero title');
    assert(read('public/shop.html').includes('No download. Try Puzzle 1 free'), 'shop interactive copy');
    const dl = await fetch('http://127.0.0.1:3252/api/shop/puzzle-carnival/download');
    assert(dl.status === 401 || dl.status === 403, 'guest download blocked');
    const tdl = await fetch('http://127.0.0.1:3252/api/shop/puzzle-grades-3-5-trilogy/download?file=book-1');
    assert(tdl.status === 401 || tdl.status === 403, 'guest trilogy download blocked');
  } finally {
    child.kill();
  }
  
// No mascot guard (puzzle): mascot, coach card, speech bubble, and tap handler all removed.
{
  const reader2 = read('public/puzzle-book.html');
  assert(!/primo/i.test(reader2), 'puzzle reader must contain no mascot');
  assert(!reader2.includes('pb-coach') && !reader2.includes('pb-speech'), 'puzzle coach/speech must be gone');
  assert(reader2.includes('confetti') && reader2.includes('pbSound'), 'puzzle animations/sounds kept');
  // First-correct stars permanent: no reattempt, no upgrade, review only.
  for (const needle of ['solvedCurrent=earnedStars(n)>0', 'if(checking||solvedCurrent||progress[current]>0)return', 'if(progress[current]>0)return progress[current]', 'stars are locked forever', 'Review the solution only', 'Review solution', 'Already solved', 'Solved ✓', 'function lockSolved()']) {
    assert(reader2.includes(needle), 'puzzle star-lock guard missing ' + needle);
  }
  assert(!reader2.includes('progress[current]<stars'), 'puzzle stars must never upgrade');
}

console.log('test-puzzle-books: all checks passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
