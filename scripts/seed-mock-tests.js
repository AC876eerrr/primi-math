// seed-mock-tests.js — load data/mock-tests/division-N.json (the 20 paid
// mock tests: 10 tests x 15 problems per division, 2 divisions) into the
// mock_tests and mock_problems tables.
// Usage: npm run seed:mocks   (or: node scripts/seed-mock-tests.js)
// Replaces the mock catalog (safe to run more than once; stale per-grade
// test ids are removed). Also exports validateMockFile / loadMockData for
// server.js boot seeding. Mock tests are NEVER wiped by rollover
// (see scripts/rollover.js).
//
// File format (Nov 29, 2026 — per division, NOT per grade):
//   {"division": "division-1", "grades": [3,4,5],
//    "tests": [{"testNumber": 1, "title": "Division 1 Mock Test 1",
//               "problems": [15 entries with working]}]}
// Test ids: d1-m1 … d1-m10, d2-m1 … d2-m10. Notation is real Unicode
// superscripts/subscripts, never caret form. Problem text is never
// changed here.
const fs = require('fs');
const path = require('path');
const db = require('../db');

const MOCK_DIR = path.join(__dirname, '..', 'data', 'mock-tests');
const MOCK_PRICE_CENTS = 299;
const DIVISION_FILES = ['division-1.json', 'division-2.json'];
const DIVISION_GRADES = { 'division-1': [3, 4, 5], 'division-2': [6, 7, 8] };

function mockTestId(division, testNumber) {
  const n = division === 'division-1' ? 1 : division === 'division-2' ? 2 : null;
  if (n === null) throw new Error(`Unknown division: ${division}`);
  return `d${n}-m${testNumber}`;
}

// Validate one parsed division file. Returns { ok, error }.
function validateMockFile(data) {
  if (!data || typeof data !== 'object') return { ok: false, error: 'Mock file is not a JSON object.' };
  const division = String(data.division || '');
  if (division !== 'division-1' && division !== 'division-2') {
    return { ok: false, error: `Invalid division in mock file: ${JSON.stringify(data.division)}.` };
  }
  if (JSON.stringify(data.grades || null) !== JSON.stringify(DIVISION_GRADES[division])) {
    return { ok: false, error: `${division}: expected grades ${JSON.stringify(DIVISION_GRADES[division])}, found ${JSON.stringify(data.grades)}.` };
  }
  if (!Array.isArray(data.tests) || data.tests.length !== 10) {
    return { ok: false, error: `${division}: expected 10 mock tests, found ${(data.tests || []).length}.` };
  }
  const seenTests = new Set();
  let total = 0;
  for (const t of data.tests) {
    if (!t || typeof t !== 'object') return { ok: false, error: `${division}: a test entry is not an object.` };
    const num = Number(t.testNumber);
    if (!Number.isInteger(num) || num < 1 || num > 10) {
      return { ok: false, error: `${division}: invalid testNumber ${JSON.stringify(t.testNumber)}.` };
    }
    if (seenTests.has(num)) return { ok: false, error: `${division}: duplicate mock test ${num}.` };
    seenTests.add(num);
    if (typeof t.title !== 'string' || !t.title.trim()) {
      return { ok: false, error: `${division} test ${num}: missing title.` };
    }
    if (!Array.isArray(t.problems) || t.problems.length !== 15) {
      return { ok: false, error: `${division} test ${num}: expected 15 problems, found ${(t.problems || []).length}.` };
    }
    const seenNums = new Set();
    for (const p of t.problems) {
      if (!p || typeof p !== 'object') return { ok: false, error: `${division} test ${num}: a problem entry is not an object.` };
      const pn = Number(p.problemNumber);
      if (!Number.isInteger(pn) || pn < 1 || pn > 15) {
        return { ok: false, error: `${division} test ${num}: invalid problemNumber ${JSON.stringify(p.problemNumber)}.` };
      }
      if (seenNums.has(pn)) return { ok: false, error: `${division} test ${num}: duplicate problem ${pn}.` };
      seenNums.add(pn);
      if (!p.prompt || typeof p.prompt !== 'string' || !p.prompt.trim()) {
        return { ok: false, error: `${division} test ${num} problem ${pn} has an empty prompt.` };
      }
      if (!Array.isArray(p.options) || p.options.length !== 4) {
        return { ok: false, error: `${division} test ${num} problem ${pn} must have exactly 4 options.` };
      }
      const optSet = new Set();
      for (const o of p.options) {
        if (typeof o !== 'string' || !o.trim()) {
          return { ok: false, error: `${division} test ${num} problem ${pn} has an empty option.` };
        }
        optSet.add(o.trim());
      }
      if (optSet.size !== 4) {
        return { ok: false, error: `${division} test ${num} problem ${pn} has duplicate options.` };
      }
      if (!p.options.includes(p.correctAnswer)) {
        return { ok: false, error: `${division} test ${num} problem ${pn}: correctAnswer is not one of the options.` };
      }
      if (typeof p.working !== 'string' || !p.working.trim()) {
        return { ok: false, error: `${division} test ${num} problem ${pn} is missing a working.` };
      }
      total++;
    }
  }
  if (total !== 150) return { ok: false, error: `${division}: expected 150 problems, found ${total}.` };
  return { ok: true };
}

// Insert/upsert every test and problem in a validated division file.
async function loadMockData(data) {
  const check = validateMockFile(data);
  if (!check.ok) throw new Error(check.error);
  const division = String(data.division);
  let loaded = 0;
  for (const t of data.tests) {
    const id = mockTestId(division, Number(t.testNumber));
    await db.upsertMockTest(id, division, Number(t.testNumber), String(t.title).trim(), MOCK_PRICE_CENTS);
    for (const p of t.problems) {
      await db.upsertMockProblem(id, Number(p.problemNumber), p.prompt, p.options, p.correctAnswer, p.working);
      loaded++;
    }
  }
  return { loaded, division };
}

// Load both division files. All-or-nothing per file (each file is
// validated before any of its rows are written). The catalog is replaced:
// stale test rows (e.g. the old per-grade g3-m1 … g8-m8 ids) are removed
// first, so the served shop is exactly the 20 division tests.
async function loadAllMockFiles(dir) {
  const files = fs.readdirSync(dir).filter((f) => DIVISION_FILES.includes(f)).sort();
  if (files.length !== 2) {
    throw new Error(`Expected 2 mock division files in ${dir} (${DIVISION_FILES.join(', ')}), found ${files.length} (${files.join(', ') || 'none'}).`);
  }
  const parsed = files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  for (const data of parsed) {
    const check = validateMockFile(data);
    if (!check.ok) throw new Error(check.error);
  }
  await db.run('DELETE FROM mock_problems', []);
  await db.run('DELETE FROM mock_tests', []);
  let total = 0;
  for (const data of parsed) {
    const result = await loadMockData(data);
    console.log(`  ${result.division}: ${result.loaded} problems (10 mock tests).`);
    total += result.loaded;
  }
  return { loaded: total, tests: 20 };
}

async function main() {
  const dir = process.argv[2] || MOCK_DIR;
  await db.ensureReady();
  const result = await loadAllMockFiles(dir);
  console.log(`Seeded ${result.loaded} mock problems across ${result.tests} mock tests from ${dir}.`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Mock seed failed:', e.message);
    process.exit(1);
  });
}

module.exports = { validateMockFile, loadMockData, loadAllMockFiles, MOCK_DIR, MOCK_PRICE_CENTS, mockTestId, DIVISION_FILES };
