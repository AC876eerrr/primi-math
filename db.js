// db.js — async data layer over @libsql/client (SQLite dialect).
// Uses remote Turso when TURSO_DATABASE_URL (+ optional TURSO_AUTH_TOKEN) is
// set; otherwise falls back to a local SQLite file (local dev).
// Tables: settings, signups, problems, test_sessions, cheat_events, sessions.
// All queries are parameterized. SQL is plain SQLite — identical on Turso.
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

let client = null;
let ready = false;
let backendLabel = 'uninitialized';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS signups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_name TEXT NOT NULL,
    grade INTEGER NOT NULL,
    division TEXT,
    email TEXT NOT NULL DEFAULT '',
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // Contest problems are PER DIVISION (2 divisions x 15 problems):
  // division-1 = grades 3-5, division-2 = grades 6-8. Uniqueness is on
  // (division, problem_number). The old per-grade table (grade 3-8) was
  // superseded Nov 29, 2026; ensureReady() drops and recreates it.
  `CREATE TABLE IF NOT EXISTS problems (
    division TEXT NOT NULL,
    problem_number INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    PRIMARY KEY (division, problem_number)
  )`,
  `CREATE TABLE IF NOT EXISTS test_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER UNIQUE NOT NULL REFERENCES signups(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    submitted_at TEXT,
    answers_json TEXT NOT NULL DEFAULT '{}',
    score INTEGER,
    elapsed_seconds INTEGER,
    prize_disqualified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- Mock tests (paid practice; NOT part of the free monthly contest) ----
  // Mock tests live in data files (data/mock-tests/division-N.json) and are
  // loaded into these tables at boot, mirroring the January contest seed.
  // They are intentionally separate from the contest tables: the monthly
  // rollover wipes problems/test_sessions/signups but NEVER touches these
  // tables, so a paid purchase survives rollover. Purchases and sessions
  // are keyed by username (unique, stable across re-registration) with
  // signup_id kept for reference.
  // 20 mock tests: 10 per division (division-1 = grades 3-5,
  // division-2 = grades 6-8), ids d1-m1..d1-m10, d2-m1..d2-m10.
  // The $25 division bundles ("bundle-d1" = all 10 Division 1 tests,
  // "bundle-d2" = all 10 Division 2 tests) are NOT rows here — they are
  // recorded in mock_purchases only (see recordBundlePurchase).
  `CREATE TABLE IF NOT EXISTS mock_tests (
    id TEXT PRIMARY KEY,
    division TEXT NOT NULL,
    test_number INTEGER NOT NULL,
    title TEXT NOT NULL,
    price_cents INTEGER NOT NULL DEFAULT 299
  )`,
  `CREATE TABLE IF NOT EXISTS mock_problems (
    mock_test_id TEXT NOT NULL,
    problem_number INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    working TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (mock_test_id, problem_number)
  )`,
  `CREATE TABLE IF NOT EXISTS mock_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    mock_test_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'purchased',
    stripe_payment_link TEXT NOT NULL DEFAULT '',
    purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (username, mock_test_id)
  )`,
  `CREATE TABLE IF NOT EXISTS mock_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    mock_test_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    submitted_at TEXT,
    answers_json TEXT NOT NULL DEFAULT '{}',
    score INTEGER,
    elapsed_seconds INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mock_sessions_user_test ON mock_sessions(username, mock_test_id)`,
  `CREATE TABLE IF NOT EXISTS cheat_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER,
    signup_id INTEGER,
    event_type TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cheat_session ON cheat_events(session_id)`,
  `CREATE INDEX IF NOT EXISTS idx_cheat_signup ON cheat_events(signup_id)`,
  // express-session storage (survives restarts and deploys)
  `CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expired INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired)`,
];

function resolveConfig() {
  const tursoUrl = (process.env.TURSO_DATABASE_URL || '').trim();
  if (tursoUrl) {
    return {
      url: tursoUrl,
      authToken: (process.env.TURSO_AUTH_TOKEN || '').trim() || undefined,
      remote: true,
      label: 'Turso (remote)',
    };
  }
  const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'app.db');
  const resolved = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  return { url: 'file:' + resolved, remote: false, label: 'local file (' + resolved + ')' };
}

// Idempotent: safe to call again after a failure (used by the boot retry loop).
async function ensureReady() {
  if (ready) return client;
  if (!client) {
    const cfg = resolveConfig();
    backendLabel = cfg.label;
    // Construction is lazy — never throws for bad URLs; failures surface on execute().
    client = createClient({ url: cfg.url, authToken: cfg.authToken });
  }
  try {
    if (!resolveConfig().remote) {
      try { await client.execute('PRAGMA foreign_keys = ON'); } catch (_) { /* best effort */ }
    }
    for (const stmt of SCHEMA) {
      await client.execute(stmt);
    }
    // --- Nov 29, 2026 migration: per-grade (6 divisions) -> 2 divisions ---
    // Old tables keyed by grade cannot hold division data, so they are
    // dropped and recreated empty from the new SCHEMA above; the server
    // boot seed (server.js) then reloads them from the division files.
    // signups keeps its rows: division is added and backfilled from grade.
    async function tableColumns(name) {
      try {
        const r = await client.execute(`PRAGMA table_info(${name})`);
        return r.rows.map((row) => row.name);
      } catch (_) {
        return [];
      }
    }
    const signupCols = await tableColumns('signups');
    if (signupCols.length && !signupCols.includes('division')) {
      await client.execute('ALTER TABLE signups ADD COLUMN division TEXT');
      await client.execute(
        "UPDATE signups SET division = CASE WHEN grade <= 5 THEN 'division-1' ELSE 'division-2' END WHERE division IS NULL OR division = ''"
      );
    }
    const problemCols = await tableColumns('problems');
    if (problemCols.length && !problemCols.includes('division')) {
      await client.execute('DROP TABLE problems');
      await client.execute(SCHEMA.find((s) => s.includes('CREATE TABLE IF NOT EXISTS problems')));
    }
    const mockCols = await tableColumns('mock_tests');
    if (mockCols.length && !mockCols.includes('division')) {
      await client.execute('DROP TABLE mock_tests');
      await client.execute('DROP TABLE IF EXISTS mock_problems');
      await client.execute(SCHEMA.find((s) => s.includes('CREATE TABLE IF NOT EXISTS mock_tests')));
      await client.execute(SCHEMA.find((s) => s.includes('CREATE TABLE IF NOT EXISTS mock_problems')));
    }
    // Seed default settings (INSERT OR IGNORE keeps existing values).
    await client.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('contest_key', '2027-01-16'), ('announcement', ''), ('results_published', '0')"
    );
    ready = true;
    console.log(`Database ready — ${backendLabel}`);
  } catch (e) {
    ready = false;
    console.error(`Database unavailable (${backendLabel}): ${e.message}`);
    throw e;
  }
  return client;
}

function isReady() { return ready; }
function getClient() {
  if (!client) throw new Error('Database not initialized — call ensureReady() first');
  return client;
}
function describeBackend() { return backendLabel; }

// ---- low-level helpers ----
async function getOne(sql, args) {
  const r = await getClient().execute({ sql, args: args || [] });
  return r.rows[0] || null;
}
async function getAll(sql, args) {
  const r = await getClient().execute({ sql, args: args || [] });
  return r.rows;
}
async function run(sql, args) {
  const r = await getClient().execute({ sql, args: args || [] });
  return r;
}
// Run several statements atomically (one transaction on both local and Turso).
async function batch(statements) {
  return getClient().batch(statements);
}

// ---- settings ----
async function getSetting(key) {
  const row = await getOne('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? row.value : null;
}
async function setSetting(key, value) {
  await run(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value]
  );
}
async function getContestKey() {
  return (await getSetting('contest_key')) || '2027-01-16';
}

// ---- divisions ----
// Division 1 = grades 3-5, Division 2 = grades 6-8 (Nov 29, 2026).
const DIVISIONS = [
  { id: 'division-1', grades: [3, 4, 5], label: 'Division 1' },
  { id: 'division-2', grades: [6, 7, 8], label: 'Division 2' },
];
// Two $25 bundles, one per division: each grants all 10 mock tests in
// that division only (Nov 29, 2026 — Anderson: $25 for 10 tests).
const BUNDLES = [
  { id: 'bundle-d1', division: 'division-1', title: 'Division 1 Bundle — all 10 mock tests', testCount: 10 },
  { id: 'bundle-d2', division: 'division-2', title: 'Division 2 Bundle — all 10 mock tests', testCount: 10 },
];
const BUNDLE_PRICE_CENTS = 2500;
function isBundleId(id) {
  return BUNDLES.some((b) => b.id === id);
}
function bundleForId(id) {
  return BUNDLES.find((b) => b.id === id) || null;
}
function bundleIdForDivision(division) {
  const b = BUNDLES.find((x) => x.division === division);
  return b ? b.id : null;
}
function divisionForGrade(grade) {
  return Number(grade) <= 5 ? 'division-1' : 'division-2';
}
function divisionGrades(division) {
  const d = DIVISIONS.find((x) => x.id === division);
  return d ? d.grades.slice() : [];
}

// ---- signups ----
async function createSignup(studentName, grade, division, email, username, passwordHash) {
  const info = await run(
    'INSERT INTO signups (student_name, grade, division, email, username, password_hash) VALUES (?, ?, ?, ?, ?, ?)',
    [studentName, grade, division || divisionForGrade(grade), email, username, passwordHash]
  );
  return findSignupById(Number(info.lastInsertRowid));
}
async function findSignupById(id) {
  return (await getOne('SELECT * FROM signups WHERE id = ?', [id])) || null;
}
async function findSignupByUsername(username) {
  return (await getOne('SELECT * FROM signups WHERE username = ?', [username])) || null;
}
async function countSignupsByGrade() {
  const rows = await getAll('SELECT grade, COUNT(*) AS n FROM signups GROUP BY grade ORDER BY grade ASC');
  const counts = {};
  for (let g = 3; g <= 8; g++) counts[g] = 0;
  for (const r of rows) counts[r.grade] = Number(r.n);
  return counts;
}
async function countSignupsByDivision() {
  const legacy = await getOne("SELECT COUNT(*) AS n FROM signups WHERE division IS NULL OR division = ''");
  if (Number((legacy && legacy.n) || 0) > 0) {
    // Safety net for pre-migration rows: derive divisions from grade.
    const byGrade = await countSignupsByGrade();
    return {
      'division-1': (byGrade[3] || 0) + (byGrade[4] || 0) + (byGrade[5] || 0),
      'division-2': (byGrade[6] || 0) + (byGrade[7] || 0) + (byGrade[8] || 0),
    };
  }
  const rows = await getAll('SELECT division, COUNT(*) AS n FROM signups GROUP BY division');
  const counts = { 'division-1': 0, 'division-2': 0 };
  for (const r of rows) {
    if (r.division === 'division-1' || r.division === 'division-2') counts[r.division] = Number(r.n);
  }
  return counts;
}
async function deleteSignup(id) {
  // Explicit deletes (do not rely on FK cascades — Turso/local may differ).
  await run('DELETE FROM cheat_events WHERE signup_id = ?', [id]);
  await run('DELETE FROM test_sessions WHERE signup_id = ?', [id]);
  await run('DELETE FROM signups WHERE id = ?', [id]);
}

// ---- problems (per division: division-1 / division-2, 15 each) ----
async function countProblems() {
  const row = await getOne('SELECT COUNT(*) AS n FROM problems');
  return Number((row && row.n) || 0);
}
async function getProblemsByDivision(division) {
  return getAll(
    'SELECT division, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer FROM problems WHERE division = ? ORDER BY problem_number ASC',
    [division]
  );
}
async function getAllProblems() {
  return getAll(
    'SELECT division, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer FROM problems ORDER BY division ASC, problem_number ASC'
  );
}
async function upsertProblem(division, problemNumber, prompt, options, correctAnswer) {
  await run(
    `INSERT INTO problems (division, problem_number, prompt, options_json, correct_answer)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(division, problem_number) DO UPDATE SET
       prompt = excluded.prompt,
       options_json = excluded.options_json,
       correct_answer = excluded.correct_answer`,
    [division, problemNumber, prompt, JSON.stringify(options), correctAnswer]
  );
}
async function deleteProblem(division, problemNumber) {
  await run('DELETE FROM problems WHERE division = ? AND problem_number = ?', [division, problemNumber]);
}

// ---- test sessions ----
async function findSessionBySignup(signupId) {
  return (await getOne('SELECT * FROM test_sessions WHERE signup_id = ?', [signupId])) || null;
}
async function createTestSession(signupId, startedAt, endsAt) {
  const info = await run(
    'INSERT INTO test_sessions (signup_id, started_at, ends_at) VALUES (?, ?, ?)',
    [signupId, startedAt, endsAt]
  );
  return getOne('SELECT * FROM test_sessions WHERE id = ?', [Number(info.lastInsertRowid)]);
}
async function updateSessionAnswers(sessionId, answersJson) {
  await run('UPDATE test_sessions SET answers_json = ? WHERE id = ?', [answersJson, sessionId]);
}
async function submitSession(sessionId, answersJson, score, elapsedSeconds) {
  await run(
    "UPDATE test_sessions SET answers_json = ?, score = ?, elapsed_seconds = ?, submitted_at = datetime('now') WHERE id = ?",
    [answersJson, score, elapsedSeconds, sessionId]
  );
  return getOne('SELECT * FROM test_sessions WHERE id = ?', [sessionId]);
}
async function disqualifySession(sessionId) {
  await run('UPDATE test_sessions SET prize_disqualified = 1 WHERE id = ?', [sessionId]);
}
async function countCheatEvents(sessionId) {
  const row = await getOne('SELECT COUNT(*) AS n FROM cheat_events WHERE session_id = ?', [sessionId]);
  return Number((row && row.n) || 0);
}
async function logCheatEvent(sessionId, signupId, eventType, detail) {
  await run(
    'INSERT INTO cheat_events (session_id, signup_id, event_type, detail) VALUES (?, ?, ?, ?)',
    [sessionId, signupId, eventType, detail || '']
  );
}

// ---- mock tests ----
async function countMockTests() {
  const row = await getOne('SELECT COUNT(*) AS n FROM mock_tests');
  return Number((row && row.n) || 0);
}
async function upsertMockTest(id, division, testNumber, title, priceCents) {
  await run(
    `INSERT INTO mock_tests (id, division, test_number, title, price_cents)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       division = excluded.division,
       test_number = excluded.test_number,
       title = excluded.title,
       price_cents = excluded.price_cents`,
    [id, division, testNumber, title, priceCents]
  );
}
async function upsertMockProblem(mockTestId, problemNumber, prompt, options, correctAnswer, working) {
  await run(
    `INSERT INTO mock_problems (mock_test_id, problem_number, prompt, options_json, correct_answer, working)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(mock_test_id, problem_number) DO UPDATE SET
       prompt = excluded.prompt,
       options_json = excluded.options_json,
       correct_answer = excluded.correct_answer,
       working = excluded.working`,
    [mockTestId, problemNumber, prompt, JSON.stringify(options), correctAnswer, working || '']
  );
}
async function getAllMockTests() {
  return getAll('SELECT id, division, test_number AS testNumber, title, price_cents AS priceCents FROM mock_tests ORDER BY division ASC, test_number ASC');
}
async function findMockTest(id) {
  return (await getOne('SELECT id, division, test_number AS testNumber, title, price_cents AS priceCents FROM mock_tests WHERE id = ?', [id])) || null;
}
async function getMockProblems(mockTestId) {
  return getAll(
    'SELECT mock_test_id AS mockTestId, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer, working FROM mock_problems WHERE mock_test_id = ? ORDER BY problem_number ASC',
    [mockTestId]
  );
}
async function findMockPurchase(username, mockTestId) {
  return (await getOne('SELECT * FROM mock_purchases WHERE username = ? AND mock_test_id = ?', [username, mockTestId])) || null;
}
async function getMockPurchasesByUsername(username) {
  return getAll('SELECT * FROM mock_purchases WHERE username = ? ORDER BY purchased_at ASC, id ASC', [username]);
}
async function recordMockPurchase(signupId, username, mockTestId, stripePaymentLink) {
  await run(
    `INSERT INTO mock_purchases (signup_id, username, mock_test_id, stripe_payment_link)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(username, mock_test_id) DO NOTHING`,
    [signupId || null, username, mockTestId, stripePaymentLink || '']
  );
  return findMockPurchase(username, mockTestId);
}
// Bundle purchase: records the bundle row AND one purchase row per mock
// test in that bundle's division (10), so a bundle buyer owns every test
// in the division individually. Idempotent: re-confirming (e.g.
// refreshing the success page) records nothing new. A Division 1 bundle
// never grants Division 2 tests, and vice versa.
async function recordBundlePurchase(signupId, username, bundleId, stripePaymentLink) {
  const bundle = bundleForId(bundleId);
  if (!bundle) throw new Error('Unknown bundle: ' + bundleId);
  await recordMockPurchase(signupId, username, bundle.id, stripePaymentLink || '');
  const tests = (await getAllMockTests()).filter((t) => t.division === bundle.division);
  for (const t of tests) {
    await recordMockPurchase(signupId, username, t.id, stripePaymentLink || '');
  }
  return findMockPurchase(username, bundle.id);
}
async function hasBundlePurchase(username, division) {
  if (division) {
    const id = bundleIdForDivision(division);
    return id ? !!(await findMockPurchase(username, id)) : false;
  }
  for (const b of BUNDLES) {
    if (await findMockPurchase(username, b.id)) return true;
  }
  return false;
}
// True when the student owns this test outright or via its division's bundle.
async function ownsMockTest(username, mockTestId) {
  if (await findMockPurchase(username, mockTestId)) return true;
  const test = await findMockTest(mockTestId);
  if (!test) return false;
  return hasBundlePurchase(username, test.division);
}
// Every mock test id the student owns (each bundle expands to its
// division's 10 tests only).
async function getOwnedMockTestIds(username) {
  const purchases = await getMockPurchasesByUsername(username);
  const owned = new Set(purchases.map((p) => p.mock_test_id));
  const allTests = await getAllMockTests();
  for (const b of BUNDLES) {
    if (owned.has(b.id)) {
      for (const t of allTests) {
        if (t.division === b.division) owned.add(t.id);
      }
    }
  }
  for (const b of BUNDLES) owned.delete(b.id);
  return [...owned];
}
async function findMockSession(username, mockTestId, onlyInProgress) {
  const sql = onlyInProgress
    ? 'SELECT * FROM mock_sessions WHERE username = ? AND mock_test_id = ? AND submitted_at IS NULL ORDER BY id DESC LIMIT 1'
    : 'SELECT * FROM mock_sessions WHERE username = ? AND mock_test_id = ? ORDER BY id DESC LIMIT 1';
  return (await getOne(sql, [username, mockTestId])) || null;
}
async function findMockSessionById(id) {
  return (await getOne('SELECT * FROM mock_sessions WHERE id = ?', [id])) || null;
}
async function createMockSession(signupId, username, mockTestId, startedAt, endsAt) {
  const info = await run(
    'INSERT INTO mock_sessions (signup_id, username, mock_test_id, started_at, ends_at) VALUES (?, ?, ?, ?, ?)',
    [signupId || null, username, mockTestId, startedAt, endsAt]
  );
  return findMockSessionById(Number(info.lastInsertRowid));
}
async function updateMockSessionAnswers(sessionId, answersJson) {
  await run('UPDATE mock_sessions SET answers_json = ? WHERE id = ?', [answersJson, sessionId]);
}
async function submitMockSession(sessionId, answersJson, score, elapsedSeconds) {
  await run(
    "UPDATE mock_sessions SET answers_json = ?, score = ?, elapsed_seconds = ?, submitted_at = datetime('now') WHERE id = ?",
    [answersJson, score, elapsedSeconds, sessionId]
  );
  return findMockSessionById(sessionId);
}
async function getMockAttempts(username, mockTestId) {
  return getAll(
    "SELECT id, submitted_at AS submittedAt, score, elapsed_seconds AS elapsedSeconds FROM mock_sessions WHERE username = ? AND mock_test_id = ? AND submitted_at IS NOT NULL ORDER BY id DESC",
    [username, mockTestId]
  );
}

// ---- sessions (used by the express-session store) ----
async function getSession(sid) {
  const row = await getOne('SELECT sess FROM sessions WHERE sid = ? AND expired > ?', [sid, Date.now()]);
  return row ? row.sess : null;
}
async function setSession(sid, sessJson, expiredMs) {
  await run(
    `INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)
     ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired`,
    [sid, sessJson, expiredMs]
  );
}
async function touchSession(sid, expiredMs) {
  await run('UPDATE sessions SET expired = ? WHERE sid = ?', [expiredMs, sid]);
}
async function destroySession(sid) {
  await run('DELETE FROM sessions WHERE sid = ?', [sid]);
}
async function clearExpiredSessions() {
  await run('DELETE FROM sessions WHERE expired <= ?', [Date.now()]);
}

module.exports = {
  ensureReady,
  isReady,
  getClient,
  describeBackend,
  getOne,
  getAll,
  run,
  batch,
  getSetting,
  setSetting,
  getContestKey,
  DIVISIONS,
  BUNDLES,
  isBundleId,
  bundleForId,
  bundleIdForDivision,
  BUNDLE_PRICE_CENTS,
  divisionForGrade,
  divisionGrades,
  createSignup,
  findSignupById,
  findSignupByUsername,
  countSignupsByGrade,
  countSignupsByDivision,
  deleteSignup,
  countProblems,
  getProblemsByDivision,
  getAllProblems,
  upsertProblem,
  deleteProblem,
  countMockTests,
  upsertMockTest,
  upsertMockProblem,
  getAllMockTests,
  findMockTest,
  getMockProblems,
  findMockPurchase,
  getMockPurchasesByUsername,
  recordMockPurchase,
  recordBundlePurchase,
  hasBundlePurchase,
  ownsMockTest,
  getOwnedMockTestIds,
  findMockSession,
  findMockSessionById,
  createMockSession,
  updateMockSessionAnswers,
  submitMockSession,
  getMockAttempts,
  findSessionBySignup,
  createTestSession,
  updateSessionAnswers,
  submitSession,
  disqualifySession,
  countCheatEvents,
  logCheatEvent,
  getSession,
  setSession,
  touchSession,
  destroySession,
  clearExpiredSessions,
};
