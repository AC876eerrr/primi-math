// seed-mock-tests.js — load data/mock-tests/<version>/division-N.json
// (the 20 paid mock tests: 10 tests x 15 problems per division,
// 2 divisions) into the mock_tests and mock_problems tables for that
// version. The version comes from data/mock-tests/current-version.json
// unless given on the command line.
// Usage: npm run seed:mocks   (or: node scripts/seed-mock-tests.js)
//        node scripts/seed-mock-tests.js [dir] [version]
// The replace is scoped to one version only: rows of other versions
// are never touched. Mock tests are NEVER wiped by rollover
// (see scripts/rollover.js).
//
// File format (Nov 29, 2026 — per division, NOT per grade):
//   {"division": "division-1", "grades": [4,5,6],
//    "tests": [{"testNumber": 1, "title": "Division 1 Mock Test 1",
//               "problems": [15 entries with working]}]}
// The 2027-02 files also carry a "hint" (one-line nudge, never the
// answer) and a "topic" ("Bucket: Specific skill") per problem, plus a
// "workingDiagram" (an SVG string) on geometry workings; the seed
// requires hint and topic non-empty for 2027-02 and passes all three
// through to mock_problems. Older versions (2026-12) have neither.
// Test ids: d1-m1 … d1-m10, d2-m1 … d2-m10. Notation is real Unicode
// superscripts/subscripts, never caret form. Problem text is never
// changed here.
const fs = require('fs');
const path = require('path');
const db = require('../db');

const MOCK_DIR = path.join(__dirname, '..', 'data', 'mock-tests');
const MOCK_PRICE_CENTS = 299;
const DIVISION_FILES = ['division-1.json', 'division-2.json'];
const DIVISION_GRADES = { 'division-1': [4, 5, 6], 'division-2': [7, 8] };
const CURRENT_VERSION_FILE = path.join(MOCK_DIR, 'current-version.json');
const DEFAULT_VERSION = '2026-12';

// The version currently for sale, from data/mock-tests/current-version.json
// ({"version": "2026-12"}). Defaults to 2026-12 when the marker is
// missing or unreadable.
function readCurrentVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(CURRENT_VERSION_FILE, 'utf8'));
    const v = String((raw && raw.version) || '').trim();
    if (/^\d{4}-\d{2}[a-z]?$/.test(v)) return v;
  } catch (_) { /* fall through to default */ }
  return DEFAULT_VERSION;
}

function mockTestId(division, testNumber) {
  const n = division === 'division-1' ? 1 : division === 'division-2' ? 2 : null;
  if (n === null) throw new Error(`Unknown division: ${division}`);
  return `d${n}-m${testNumber}`;
}

// Validate one parsed division file. Returns { ok, error }.
// `version` is the catalog version being loaded: for 2027-02 every
// problem must also carry a non-empty hint and topic (2026-12 and
// older versions have neither and are not backfilled).
function validateMockFile(data, version) {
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
      if (!Array.isArray(p.options) || (version === '2027-02b' ? p.options.length !== 5 : ![4,5].includes(p.options.length))) {
        return { ok: false, error: `${division} test ${num} problem ${pn} must have 4 or 5 options during transition, target 5 real options.` };
      }
      const optSet = new Set();
      for (const o of p.options) {
        if (typeof o !== 'string' || !o.trim()) {
          return { ok: false, error: `${division} test ${num} problem ${pn} has an empty option.` };
        }
        optSet.add(o.trim());
      }
      if (optSet.size !== p.options.length) {
        return { ok: false, error: `${division} test ${num} problem ${pn} has duplicate options.` };
      }
      if (!p.options.includes(p.correctAnswer)) {
        return { ok: false, error: `${division} test ${num} problem ${pn}: correctAnswer is not one of the options.` };
      }
      if (typeof p.working !== 'string' || !p.working.trim()) {
        return { ok: false, error: `${division} test ${num} problem ${pn} is missing a working.` };
      }
      // 2027-02 only: every problem must carry a hint (one-line nudge,
      // never the answer) and a topic ("Bucket: Specific skill").
      if (version === '2027-02' || version === '2027-02b') {
        if (typeof p.hint !== 'string' || !p.hint.trim()) {
          return { ok: false, error: `${division} test ${num} problem ${pn} is missing a hint.` };
        }
        if (typeof p.topic !== 'string' || !p.topic.trim()) {
          return { ok: false, error: `${division} test ${num} problem ${pn} is missing a topic.` };
        }
      }
      total++;
    }
  }
  if (total !== 150) return { ok: false, error: `${division}: expected 150 problems, found ${total}.` };
  return { ok: true };
}

// Insert/upsert every test and problem in a validated division file,
// scoped to one catalog version.
async function loadMockData(data, version) {
  const v = version || readCurrentVersion();
  const check = validateMockFile(data, v);
  if (!check.ok) throw new Error(check.error);
  const division = String(data.division);
  let loaded = 0;
  for (const t of data.tests) {
    const id = mockTestId(division, Number(t.testNumber));
    await db.upsertMockTest(id, division, Number(t.testNumber), String(t.title).trim(), MOCK_PRICE_CENTS, v);
    for (const p of t.problems) {
      await db.upsertMockProblem(id, Number(p.problemNumber), p.prompt, p.options, p.correctAnswer, p.working, v, p.diagram || '', p.hint || '', p.topic || '', p.workingDiagram || '');
      loaded++;
    }
  }
  return { loaded, division, version: v };
}

// Load both division files for one version. All-or-nothing per file
// (each file is validated before any of its rows are written). The
// replace is scoped to that version only: stale rows of OTHER versions
// are never touched, so a refresh never wipes a version students own.
// `dir` may be the base mock-tests dir (then the <version> subfolder is
// used) or a version folder itself.
async function loadAllMockFiles(dir, version) {
  const v = version || readCurrentVersion();
  let loadDir = dir;
  const base = path.basename(path.resolve(dir));
  if (base !== v && !fs.existsSync(path.join(dir, 'division-1.json')) && fs.existsSync(path.join(dir, v, 'division-1.json'))) {
    loadDir = path.join(dir, v);
  }
  const files = fs.readdirSync(loadDir).filter((f) => DIVISION_FILES.includes(f)).sort();
  if (files.length !== 2) {
    throw new Error(`Expected 2 mock division files in ${loadDir} (${DIVISION_FILES.join(', ')}), found ${files.length} (${files.join(', ') || 'none'}).`);
  }
  const parsed = files.map((f) => JSON.parse(fs.readFileSync(path.join(loadDir, f), 'utf8')));
  for (const data of parsed) {
    const check = validateMockFile(data, v);
    if (!check.ok) throw new Error(check.error);
  }
  await db.run('DELETE FROM mock_problems WHERE version = ?', [v]);
  await db.run('DELETE FROM mock_tests WHERE version = ?', [v]);
  let total = 0;
  for (const data of parsed) {
    const result = await loadMockData(data, v);
    console.log(`  ${result.division}: ${result.loaded} problems (10 mock tests).`);
    total += result.loaded;
  }
  return { loaded: total, tests: 20, version: v, dir: loadDir };
}

async function main() {
  const dirArg = process.argv[2];
  const versionArg = process.argv[3];
  const dir = dirArg || MOCK_DIR;
  // With no args, read the marker and load the current version folder.
  // An explicit version folder as dir implies its version.
  let version = versionArg || null;
  if (!version && dirArg) {
    const base = path.basename(path.resolve(dirArg));
    if (/^\d{4}-\d{2}[a-z]?$/.test(base)) version = base;
  }
  if (!version) version = readCurrentVersion();
  await db.ensureReady();
  const result = await loadAllMockFiles(dir, version);
  console.log(`Seeded ${result.loaded} mock problems across ${result.tests} mock tests (version ${result.version}) from ${result.dir}.`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Mock seed failed:', e.message);
    process.exit(1);
  });
}

module.exports = { validateMockFile, loadMockData, loadAllMockFiles, MOCK_DIR, MOCK_PRICE_CENTS, mockTestId, DIVISION_FILES, readCurrentVersion, DEFAULT_VERSION };
