// Guard: puzzle set extends POTW one week past 2028-01-31 to
// Monday 2028-02-07, both divisions, verified answers.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'potw2028-'));
process.env.DB_PATH = path.join(dir, 'test.db');
delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;
(async () => {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'data/potw-puzzle-year.json'), 'utf8'));
  assert.equal(data.weekCount, 54);
  assert.equal(data.weeks.length, 54);
  assert.equal(data.weeks[52].weekStart, '2028-01-31');
  const w = data.weeks[53];
  assert.equal(w.weekStart, '2028-02-07');
  assert.equal(w.division1.title, 'The Sledding Hill');
  assert.equal(w.division2.title, 'The Snowball League');
  assert.equal(w.division1.answer, 42);
  assert.equal(w.division2.answer, 15);
  assert(w.division1.choices.includes('42'));
  assert(w.division2.choices.includes('15'));
  assert.equal(new Set(w.division1.choices).size, 5);
  assert.equal(new Set(w.division2.choices).size, 5);
  for (const f of ['public/diagrams/potw-d1-w54.svg', 'public/diagrams/potw-d2-w54.svg']) {
    assert(fs.statSync(path.join(root, f)).size > 1000, f);
  }
  const db = require('../db');
  await db.ensureReady();
  const d1 = await db.getPotwProblemForWeek('2028-02-07', 'division-1');
  const d2 = await db.getPotwProblemForWeek('2028-02-07', 'division-2');
  assert(d1 && d2, 'both 2028-02-07 rows seeded');
  assert.equal(JSON.parse(d1.options_json)['ABCDE'.indexOf(d1.correct_answer)], '42');
  assert.equal(JSON.parse(d2.options_json)['ABCDE'.indexOf(d2.correct_answer)], '15');
  assert.equal(d1.image, '/diagrams/potw-d1-w54.svg');
  assert.equal(d2.image, '/diagrams/potw-d2-w54.svg');
  console.log('PASS test-potw-2028-02-07');
})().catch((e) => { console.error(e); process.exit(1); });
