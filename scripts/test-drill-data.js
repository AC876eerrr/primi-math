// Interactive drill data: 9 packs (free sampler 40 + 8 drills x 50 = 440
// problems) built by scripts/build-drill-data.py into data/drill-packs.json,
// with diagram crops in data/drill-diagrams.json. Static checks only; the
// server/client wiring is covered by its own tests.
// Usage: node scripts/test-drill-data.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));

const EXPECTED = {
  'free-challenge-sampler': 40,
  'drill-amc8-number-theory-v2': 50,
  'drill-amc8-counting-probability': 50,
  'drill-amc8-algebra': 50,
  'drill-amc8-geometry-v2': 50,
  'drill-amc10-number-theory': 50,
  'drill-amc10-counting-probability': 50,
  'drill-amc10-algebra': 50,
  'drill-amc10-geometry-v2': 50,
};
// Unique problem diagrams. The TeX sources have 81 \fig occurrences, but 35
// repeat inside solution restatements of the same problem.
const EXPECTED_DIAGRAMS = {
  'free-challenge-sampler': 7,
  'drill-amc8-counting-probability': 4,
  'drill-amc8-geometry-v2': 15,
  'drill-amc10-counting-probability': 3,
  'drill-amc10-geometry-v2': 17,
};
const RAW_TEX = [/\\prob(?![a-zA-Z])/, /\\sol(?![a-zA-Z])/, /\\fig(?![a-zA-Z])/,
  /tikz/i, /\\par(?![a-zA-Z])/, /\\item(?![a-zA-Z])/, /\\textbf/, /\\emph/,
  /\\ans(?![a-zA-Z])/, /\\begin\{enumerate/, /\\vspace/, /\\needspace/,
  /\\hint(?![a-zA-Z])/, /\\closehint/];

function main() {
  const packsDoc = readJson('data/drill-packs.json');
  const diagramsDoc = readJson('data/drill-diagrams.json');
  const packs = packsDoc.packs;
  const diagrams = diagramsDoc.diagrams;
  assert(packs && typeof packs === 'object', 'drill-packs.json has packs');
  assert(diagrams && typeof diagrams === 'object', 'drill-diagrams.json has diagrams');
  assert.equal(diagramsDoc.format, 'png-base64', 'diagram format png-base64');
  assert.deepEqual(Object.keys(packs).sort(), Object.keys(EXPECTED).sort(),
    'exactly the 9 expected pack ids');
  assert.deepEqual(Object.keys(diagrams).sort(), Object.keys(EXPECTED).sort(),
    'diagram file keyed by the same 9 pack ids');

  // Pack ids must be real, non-retired shop products.
  const products = readJson('data/shop-products.json').products;
  for (const id of Object.keys(EXPECTED)) {
    const p = products.find((x) => x.id === id);
    assert(p, id + ' in shop catalog');
    assert(!p.retired, id + ' not retired');
  }

  let totalProblems = 0;
  let totalDiagrams = 0;
  for (const [id, count] of Object.entries(EXPECTED)) {
    const pack = packs[id];
    assert.equal(pack.id, id, id + ' pack id');
    assert.equal(pack.problemCount, count, id + ' problemCount');
    assert.equal(pack.problems.length, count, id + ' has ' + count + ' problems');
    assert(pack.title && pack.level && pack.subject, id + ' title/level/subject');

    const packDiagrams = diagrams[id] || {};
    const expectedDiagrams = EXPECTED_DIAGRAMS[id] || 0;
    assert.equal(Object.keys(packDiagrams).length, expectedDiagrams,
      id + ' diagram count ' + expectedDiagrams);
    totalDiagrams += Object.keys(packDiagrams).length;

    pack.problems.forEach((p, i) => {
      const where = id + ' #' + (i + 1);
      assert.equal(p.n, i + 1, where + ' n in sequence');
      for (const field of ['difficulty', 'level', 'subject', 'prompt', 'hint',
        'answer', 'answerText', 'solution']) {
        assert(typeof p[field] === 'string' && p[field].trim().length > 0,
          where + ' ' + field + ' nonempty');
      }
      assert.equal(typeof p.hasDiagram, 'boolean', where + ' hasDiagram boolean');
      if (id === 'free-challenge-sampler') {
        assert(/^(AMC 8|AMC 10) · (Number Theory|Counting & Probability|Algebra|Geometry)$/
          .test(p.difficulty), where + ' sampler section band: ' + p.difficulty);
      } else {
        assert(['Easy', 'Medium', 'Hard'].includes(p.difficulty),
          where + ' difficulty band: ' + p.difficulty);
      }
      assert(/^\$.+\$$/s.test(p.answer), where + ' answer is $LaTeX$: ' + p.answer);
      for (const field of ['prompt', 'hint', 'solution', 'answer', 'answerText']) {
        for (const raw of RAW_TEX) {
          assert(!raw.test(p[field]), where + ' ' + field + ' has no raw ' + raw);
        }
      }
      for (const field of ['prompt', 'hint', 'solution']) {
        const dollars = p[field].replace(/\\\$/g, '').split('$').length - 1;
        assert.equal(dollars % 2, 0, where + ' ' + field + ' balanced $ math');
      }
      // Diagram entries match hasDiagram exactly, both ways.
      const entry = packDiagrams[String(p.n)];
      assert.equal(Boolean(entry), p.hasDiagram,
        where + ' diagram entry matches hasDiagram=' + p.hasDiagram);
      if (entry) {
        const png = Buffer.from(entry.base64, 'base64');
        assert.equal(png.length, entry.bytes, where + ' diagram bytes');
        assert.equal(crypto.createHash('sha256').update(png).digest('hex'),
          entry.sha256, where + ' diagram sha256');
        assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a',
          where + ' diagram is a PNG');
        assert.equal(png.readUInt32BE(16), entry.width, where + ' diagram width');
        assert.equal(png.readUInt32BE(20), entry.height, where + ' diagram height');
        assert(entry.width >= 80 && entry.height >= 40,
          where + ' diagram not degenerate: ' + entry.width + 'x' + entry.height);
      }
    });
    totalProblems += count;
  }
  assert.equal(totalProblems, 440, '440 problems total');
  assert.equal(totalDiagrams, 46, '46 unique diagrams total');
  console.log('test-drill-data: all checks passed (9 packs, 440 problems, 46 diagrams)');
}
main();
