// Guard: every diagram in drills, puzzle books, mocks, SPECIAL,
// official contest, and Problem of the Week must actually load.
// Dec 22, 2026: free drill Problem 38 (plus AMC 10 Geometry 30/39/48)
// showed no diagram because Dec 21 redraws replaced the PNG bytes in
// data/drill-diagrams.json without updating bytes/sha256/width/height,
// and the server 404s any diagram whose metadata does not match.
// This test replicates the server validation for base64 PNGs and
// checks every other diagram reference format the site uses.
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
let checked = 0;

function checkPngEntry(entry, where, withDims) {
  assert(entry && typeof entry.base64 === 'string', where + ' entry has base64');
  const png = Buffer.from(entry.base64, 'base64');
  assert.equal(png.toString('base64'), entry.base64, where + ' base64 canonical');
  assert.equal(png.length, entry.bytes, where + ' bytes match actual PNG');
  assert.equal(crypto.createHash('sha256').update(png).digest('hex'), entry.sha256,
    where + ' sha256 matches actual PNG');
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    where + ' PNG signature');
  if (withDims) {
    assert.equal(png.readUInt32BE(16), entry.width, where + ' width matches IHDR');
    assert.equal(png.readUInt32BE(20), entry.height, where + ' height matches IHDR');
  }
  checked += 1;
}

// Drills: hasDiagram flag <-> entry, metadata exact (server 404s otherwise).
{
  const packs = readJson('data/drill-packs.json').packs;
  const diagrams = readJson('data/drill-diagrams.json').diagrams;
  for (const pack of Object.values(packs)) {
    for (const p of pack.problems) {
      const entry = (diagrams[pack.id] || {})[String(p.n)];
      assert.equal(Boolean(entry), Boolean(p.hasDiagram),
        pack.id + ' #' + p.n + ' diagram entry matches hasDiagram');
      if (entry) checkPngEntry(entry, pack.id + ' #' + p.n, true);
    }
  }
}

// Puzzle books: diagramImage flag <-> entry, metadata exact.
{
  const books = readJson('data/puzzle-books.json').books;
  const diagrams = readJson('data/puzzle-diagrams.json').diagrams;
  for (const book of books) {
    for (const pz of book.puzzles) {
      const entry = (diagrams[book.id] || {})[String(pz.n)];
      assert.equal(Boolean(entry), Boolean(pz.diagramImage),
        book.id + ' #' + pz.n + ' diagram entry matches diagramImage');
      if (entry) checkPngEntry(entry, book.id + ' #' + pz.n, false);
    }
  }
}

// Inline SVG diagrams: prompt diagram is a data URI (img src),
// working diagram is raw SVG markup (sanitized inline HTML).
function checkInlineSvg(value, field, where) {
  const s = String(value || '').trim();
  if (!s) return;
  let svg = s;
  if (field === 'diagram') {
    assert(s.startsWith('data:image/svg+xml;utf8,'), where + ' diagram is svg data URI');
    assert(!s.includes('#'), where + ' diagram data URI has no raw # (would truncate)');
    svg = decodeURIComponent(s.slice('data:image/svg+xml;utf8,'.length));
  } else {
    assert(svg.startsWith('<svg') && svg.endsWith('</svg>'), where + ' workingDiagram is one svg element');
    const lower = svg.toLowerCase();
    assert(!lower.includes('<script') && !lower.includes('javascript:') && !/ on\w+\s*=/.test(lower),
      where + ' workingDiagram passes sanitizer');
    assert(!/<(iframe|foreignobject|object|embed|link|meta|form|input|audio|video|image|animate|set|use|a|style)[\s/>]/.test(lower),
      where + ' workingDiagram has no blocked tags');
  }
  assert(/<svg[\s>]/.test(svg) && svg.includes('viewBox='), where + ' ' + field + ' svg has viewBox');
  assert(svg.trimEnd().endsWith('</svg>'), where + ' ' + field + ' svg closes');
  checked += 1;
}

function checkProblemSet(problems, label) {
  problems.forEach((p, i) => {
    checkInlineSvg(p.diagram, 'diagram', label + ' Q' + (i + 1));
    checkInlineSvg(p.workingDiagram, 'workingDiagram', label + ' Q' + (i + 1));
    assert.equal(Boolean(p.diagram), Boolean(p.workingDiagram),
      label + ' Q' + (i + 1) + ' diagram and workingDiagram come as a pair');
  });
}

{
  const version = readJson('data/mock-tests/current-version.json').version;
  for (const div of [1, 2]) {
    const mock = readJson('data/mock-tests/' + version + '/division-' + div + '.json');
    mock.tests.forEach((t, ti) => checkProblemSet(t.problems, 'mock D' + div + ' set ' + (ti + 1)));
    const special = readJson('data/mock-tests/special/division-' + div + '.json');
    special.tests.forEach((t) => checkProblemSet(t.problems, 'SPECIAL D' + div));
  }
  const official = readJson('data/problems-2027-02.json');
  for (const [div, v] of Object.entries(official.divisions)) {
    checkProblemSet(v.problems, 'official ' + div);
  }
}

// Problem of the Week: every image path exists under public/ and is a
// valid SVG (year file) or PNG (January seed scripts).
function checkPublicImage(rel, where) {
  const file = path.join(ROOT, 'public', rel.replace(/^\//, ''));
  assert(fs.existsSync(file), where + ' image exists: ' + rel);
  const data = fs.readFileSync(file);
  assert(data.length > 0, where + ' image non-empty: ' + rel);
  if (rel.endsWith('.svg')) {
    const text = data.toString('utf8');
    assert(text.includes('<svg') && text.includes('viewBox=') && text.trimEnd().endsWith('</svg>'),
      where + ' svg valid shell: ' + rel);
  } else if (rel.endsWith('.png')) {
    assert.deepEqual([...data.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], where + ' png signature: ' + rel);
  }
  checked += 1;
}

{
  const year = readJson('data/potw-puzzle-year.json');
  for (const week of year.weeks) {
    for (const div of ['division1', 'division2']) {
      const p = week[div];
      if (p && p.image) checkPublicImage(p.image, 'POTW ' + week.weekStart + ' ' + div);
    }
  }
  for (const week of [2, 3, 4, 5]) {
    const seed = require(path.join(ROOT, 'scripts', 'seed-potw-week-' + week)).PROBLEMS;
    for (const p of seed) {
      if (p.image) checkPublicImage(p.image, 'POTW January ' + p.title);
    }
  }
}

console.log('test-all-diagrams: all checks passed (' + checked + ' diagrams)');
