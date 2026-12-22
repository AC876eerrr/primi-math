// Guard: Dec 21, 2026 puzzle set extends POTW one week past
// 2028-01-24 to Monday 2028-01-31, both divisions, verified answers.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'potw2028-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';
(async () => {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'data/potw-puzzle-year.json'), 'utf8'));
  assert.equal(data.weekCount, 53);
  assert.equal(data.weeks.length, 53);
  assert.equal(data.weeks[51].weekStart, '2028-01-24');
  const w = data.weeks[52];
  assert.equal(w.weekStart, '2028-01-31');
  assert.equal(w.division1.title, "Grandma's Secret Scarf");
  assert.equal(w.division2.title, "The Snowplow's Cocoa Stops");
  assert.equal(w.division1.answer, 29);
  assert.equal(w.division2.answer, 75);
  assert(w.division1.choices.includes('29'));
  assert(w.division2.choices.includes('75'));
  assert.equal(new Set(w.division1.choices).size, 5);
  assert.equal(new Set(w.division2.choices).size, 5);
  for (const f of ['public/diagrams/potw-d1-w53.svg', 'public/diagrams/potw-d2-w53.svg']) {
    assert(fs.statSync(path.join(root, f)).size > 1000, f);
  }
  const db = require('../db');
  await db.ensureReady();
  const d1 = await db.getPotwProblemForWeek('2028-01-31', 'division-1');
  const d2 = await db.getPotwProblemForWeek('2028-01-31', 'division-2');
  assert(d1 && d2, 'both 2028-01-31 rows seeded');
  assert.equal(JSON.parse(d1.options_json)['ABCDE'.indexOf(d1.correct_answer)], '29');
  assert.equal(JSON.parse(d2.options_json)['ABCDE'.indexOf(d2.correct_answer)], '75');
  assert.equal(d1.image, '/diagrams/potw-d1-w53.svg');
  assert.equal(d2.image, '/diagrams/potw-d2-w53.svg');
  console.log('PASS test-potw-2028-01-31');
})().catch((e) => { console.error(e); process.exit(1); });
