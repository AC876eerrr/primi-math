// db.js — async data layer over @libsql/client (SQLite dialect).
// Uses remote Turso when TURSO_DATABASE_URL (+ optional TURSO_AUTH_TOKEN) is
// set; otherwise falls back to a local SQLite file (local dev).
// Tables: settings, users, contest_entries, problems, test_sessions,
// cheat_events, mock_tests, mock_problems, mock_purchases, mock_sessions,
// potw_problems, potw_submissions, potw_champions, sessions.
// Accounts live in `users` FOREVER — the monthly rollover never touches
// them. The per-month contest roster is `contest_entries` (one row per
// user per contest); rollover wipes contest_entries, problems,
// test_sessions and cheat_events only. Mock purchases are keyed by
// username and also survive rollover.
// All queries are parameterized. SQL is plain SQLite — identical on Turso.
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');
const schedule = require('./schedule');

let client = null;
let ready = false;
let backendLabel = 'uninitialized';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
  // ---- Permanent student accounts (Nov 30, 2026) ----
  // `users` is the account: one row per student, kept forever. The
  // monthly rollover NEVER deletes from this table, so a student who
  // registered for January can still log in after rollover to February,
  // with their mock purchases intact. Replaces the old `signups` table,
  // which held accounts and the roster in one table and was wiped every
  // rollover. Two emails are collected at signup (both required, and
  // they may be identical): parent_email (password resets go here) and
  // student_email (registration confirmations go here).
  // birthdate is required at signup and checked server-side against the
  // grade (age on contest day must match the grade within about a year).
  // school is required free text ("Homeschool" is fine) and is shown on
  // the public standings. parent_email_confirmed is 0 until the parent
  // clicks the confirmation link in the email we send at signup.
  // Grade can never be changed after signup — there is no update path.
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    student_name TEXT NOT NULL,
    grade INTEGER NOT NULL,
    division TEXT,
    parent_email TEXT NOT NULL DEFAULT '',
    student_email TEXT NOT NULL DEFAULT '',
    birthdate TEXT NOT NULL DEFAULT '',
    school TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    parent_email_confirmed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- Per-month contest roster (Nov 30, 2026) ----
  // One row per user per contest (contest_key is the contest date,
  // e.g. '2027-02-20'). Registering for a contest creates a row here;
  // rollover deletes ALL rows here and nothing else about the student.
  // The organizer roster reads from this table.
  // grade_verified: 1 once Anderson has seen grade proof (teacher email,
  // report card or school ID) for this student for this contest.
  // audit_flagged: 1 when Anderson flags the student for a random audit;
  // a flagged student needs grade proof before any top-3 certificate
  // publishes, same as an unverified top-3 student.
  `CREATE TABLE IF NOT EXISTS contest_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contest_key TEXT NOT NULL,
    grade_verified INTEGER NOT NULL DEFAULT 0,
    audit_flagged INTEGER NOT NULL DEFAULT 0,
    grade_proof_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, contest_key)
  )`,
  // ---- One-time email tokens (parent confirmation + password reset) ----
  // Only the sha256 hash is stored; the raw token travels in the email
  // link. A token is single-use and expires (24h for parent confirmation,
  // 1h for password reset). purpose is 'parent-confirm' or 'password-reset'.
  `CREATE TABLE IF NOT EXISTS email_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- Contest reminders (Dec 7, 2026) ----
  // "Remind me" signups: a parent email, no account needed. One row
  // per email (UNIQUE), so re-submitting updates the division instead
  // of creating a duplicate. The sent-at flags are per contest cycle:
  // each reminder type may be sent at most once per contest, and the
  // rollover (scripts/rollover.js advanceContest) clears both flags so
  // the next contest cycle can send each type once again. Rows are
  // NEVER wiped by rollover: subscribers stay subscribed across
  // contests until they unsubscribe. unsubscribe_token_hash holds the
  // sha256 of the per-email unsubscribe token, same pattern as
  // email_tokens; the raw token is generated at send time (the email
  // is sent later by the organizer, so the token cannot be created
  // at signup time) and stored only as a hash.
  `CREATE TABLE IF NOT EXISTS contest_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    division TEXT,
    unsubscribe_token_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    reg_reminder_sent_at TEXT,
    contest_week_reminder_sent_at TEXT,
    unsubscribed_at TEXT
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
    diagram TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (division, problem_number)
  )`,
  // signup_id references users(id) — the permanent account. A test
  // session belongs to the current contest only; rollover deletes it.
  `CREATE TABLE IF NOT EXISTS test_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    submitted_at TEXT,
    answers_json TEXT NOT NULL DEFAULT '{}',
    answer_times_json TEXT NOT NULL DEFAULT '{}',
    flags_json TEXT NOT NULL DEFAULT '{}',
    score INTEGER,
    elapsed_seconds INTEGER,
    prize_disqualified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- Mock tests (paid practice; NOT part of the free monthly contest) ----
  // Mock tests live in data files (data/mock-tests/division-N.json) and are
  // loaded into these tables at boot, mirroring the January contest seed.
  // They are intentionally separate from the contest tables: the monthly
  // rollover wipes problems/test_sessions/contest_entries but NEVER touches
  // these tables or users, so a paid purchase survives rollover and the
  // buyer can still log in to use it. Purchases and sessions are keyed
  // by username (unique, stable) with signup_id (a users.id) kept for
  // reference.
  // 20 mock tests: 10 per division (division-1 = grades 3-5,
  // division-2 = grades 6-8), ids d1-m1..d1-m10, d2-m1..d2-m10.
  // The $25 division bundles ("bundle-d1" = all 10 Division 1 tests,
  // "bundle-d2" = all 10 Division 2 tests) are NOT rows here — they are
  // recorded in mock_purchases only (see recordBundlePurchase).
  `CREATE TABLE IF NOT EXISTS mock_tests (
    version TEXT NOT NULL DEFAULT '2026-12',
    id TEXT NOT NULL,
    division TEXT NOT NULL,
    test_number INTEGER NOT NULL,
    title TEXT NOT NULL,
    price_cents INTEGER NOT NULL DEFAULT 299,
    PRIMARY KEY (version, id)
  )`,
  `CREATE TABLE IF NOT EXISTS mock_problems (
    version TEXT NOT NULL DEFAULT '2026-12',
    mock_test_id TEXT NOT NULL,
    problem_number INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    working TEXT NOT NULL DEFAULT '',
    diagram TEXT NOT NULL DEFAULT '',
    hint TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (version, mock_test_id, problem_number)
  )`,
  `CREATE TABLE IF NOT EXISTS mock_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    mock_test_id TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '2026-12',
    status TEXT NOT NULL DEFAULT 'purchased',
    stripe_payment_link TEXT NOT NULL DEFAULT '',
    purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (username, mock_test_id, version)
  )`,
  // ---- Detailed Score Reports (contest $4.99 per report; mock included free) ----
  // One purchase covers ONE test: one contest attempt or one mock
  // attempt. report_key is 'contest-2027-02-20' for a contest report
  // or 'mock-d1-m1-2027-02-a42' for mock attempt 42. Purchases are
  // recorded ONLY by the Stripe webhook (POST /api/stripe/webhook),
  // exactly like mock purchases; the confirm endpoint is check-only.
  // Rollover never touches this table: a bought report stays readable.
  `CREATE TABLE IF NOT EXISTS report_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    report_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'purchased',
    stripe_payment_link TEXT NOT NULL DEFAULT '',
    purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (username, report_key)
  )`,
  // ---- Shop purchases (paid PDFs: drill packs, Chronos Vault, posters) ----
  // One purchase covers ONE product, forever: shop files never expire and
  // no version applies. Purchases are recorded ONLY by the Stripe webhook
  // (POST /api/stripe/webhook), exactly like mock purchases; the confirm
  // endpoint is check-only. Rollover never touches this table: a bought
  // file stays downloadable.
  `CREATE TABLE IF NOT EXISTS shop_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    product_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'purchased',
    stripe_payment_link TEXT NOT NULL DEFAULT '',
    purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (username, product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS mock_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    mock_test_id TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '2026-12',
    started_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    submitted_at TEXT,
    answers_json TEXT NOT NULL DEFAULT '{}',
    answer_times_json TEXT NOT NULL DEFAULT '{}',
    flags_json TEXT NOT NULL DEFAULT '{}',
    score INTEGER,
    elapsed_seconds INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mock_sessions_user_test ON mock_sessions(username, mock_test_id)`,
  // ---- Problem of the Week (Dec 7, 2026) ----
  // One multiple-choice problem per week (Monday 00:00 Chicago start),
  // 10 XP per correct answer. XP is computed as SUM(xp_earned) over
  // potw_submissions, never a denormalized counter. Rollover NEVER
  // touches these tables: weekly history and XP survive quarters.
  `CREATE TABLE IF NOT EXISTS potw_problems (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    week_start TEXT NOT NULL UNIQUE,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    solution TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS potw_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    problem_id INTEGER NOT NULL REFERENCES potw_problems(id),
    answer TEXT NOT NULL,
    correct INTEGER NOT NULL DEFAULT 0,
    xp_earned INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, problem_id)
  )`,
  // ---- Problem of the Week champions (Dec 7, 2026) ----
  // One published champion per calendar year, crowned by the organizer
  // only (never automatic). Rollover NEVER touches this table.
  `CREATE TABLE IF NOT EXISTS potw_champions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL,
    total_xp INTEGER NOT NULL,
    published INTEGER NOT NULL DEFAULT 1,
    published_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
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

// ---- Problem of the Week, week 1 seed (Dec 7, 2026) ----
// LaTeX backslashes are escaped here (\\frac) so the stored text holds
// single backslashes (\\frac in source -> \frac in the database).
// Seeded idempotently in ensureReady() via INSERT OR IGNORE on the
// UNIQUE week_start. Correct answer is C.
const POTW_WEEK_1 = {
  weekStart: '2026-12-07',
  prompt:
    "There is a lamp at each of the 12 hour marks of a circular clock face with radius $1$. A firefly starts at the 12 o'clock lamp and lights it. It then hops clockwise $1$ hour mark and lights the lamp where it lands. Next it hops $2$ marks, then $3$, then $4$, and so on forever. Each hop is one mark longer than the last, and every lamp it lands on is lit. Lamps stay lit once they're on. Eventually the lit lamps are the vertices of a convex polygon. What is the area of that polygon?",
  options: [
    '$\\frac{5}{2}$',
    '$\\frac{3\\sqrt{3}}{2}$',
    '$1 + \\sqrt{3}$',
    '$2 + \\frac{\\sqrt{3}}{2}$',
    '$3$',
  ],
  correctAnswer: 'C',
  solution: [
    '<b>Where the firefly lands.</b> After $n$ hops the firefly has moved $1 + 2 + \\cdots + n = \\frac{n(n+1)}{2}$ marks, so the lit lamps are the triangular numbers, read mod $12$.',
    '<b>The pattern repeats.</b> $T(n+24) - T(n) = 24n + 300$, and both $24n$ and $300$ are multiples of $12$, so $T(n+24)$ is congruent to $T(n)$ mod $12$. Checking $n = 0$ to $23$ is enough. The landing spots are $0, 1, 3, 6, 10, 3, 9, 4, 0, 9, 7, 6, 6, 7, 9, 0, 4, 9, 3, 10, 6, 3, 1, 0$.',
    '<b>Which lamps light up.</b> The lit lamps are $12, 1, 3, 4, 6, 7, 9, 10$. The lamps that never light are $2, 5, 8, 11$, one in each quarter of the clock.',
    '<b>The area.</b> The regular $12$-gon with radius $1$ has area $12 \\cdot \\frac{1}{2} \\cdot \\sin 30^\\circ = 3$. Our octagon is that $12$-gon with four thin triangles cut off, one at each unlit lamp. Each cut-off triangle has two sides equal to the $12$-gon\'s side $s$ with a $150^\\circ$ angle between them, so its area is $\\frac{1}{2} s^2 \\sin 150^\\circ = \\frac{s^2}{4}$. By the law of cosines, $s^2 = 2 - 2\\cos 30^\\circ = 2 - \\sqrt{3}$, so each triangle has area $\\frac{2 - \\sqrt{3}}{4}$. All four together have area $2 - \\sqrt{3}$.',
    'Area $= 3 - (2 - \\sqrt{3}) = 1 + \\sqrt{3}$. Answer (C).',
  ].join('\n\n'),
};

// ---- mock catalog versions (Dec 2026) ----
// One mock set per contest: "2026-12" is the December 2026 set,
// "2027-02" the February 2027 set (sold from Feb 21, 2027, the day after
// the Feb 20 contest), and so on. The version id is the year-month of
// the contest just held. data/mock-tests/current-version.json names the
// version currently for sale; the catalog files live in
// data/mock-tests/<version>/division-N.json. No em/en dashes in any
// user-visible string built here.
const DEFAULT_MOCK_VERSION = '2026-12';
const MOCK_VERSION_FILE = path.join(__dirname, 'data', 'mock-tests', 'current-version.json');
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let cachedMockVersion = null;
function readCurrentMockVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(MOCK_VERSION_FILE, 'utf8'));
    const v = String((raw && raw.version) || '').trim();
    if (/^\d{4}-\d{2}$/.test(v)) return v;
  } catch (_) { /* missing or unreadable marker: fall through to default */ }
  return DEFAULT_MOCK_VERSION;
}
function getCurrentMockVersion() {
  if (!cachedMockVersion) cachedMockVersion = readCurrentMockVersion();
  return cachedMockVersion;
}
function versionMonth(version) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(version || ''));
  if (!m) return String(version || '');
  const month = Number(m[2]);
  if (month < 1 || month > 12) return String(version);
  return MONTH_NAMES[month - 1] + ' ' + m[1];
}
function versionLabel(version) {
  return versionMonth(version) + ' set';
}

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
    // --- Dec 7, 2026: seed Problem of the Week, week 1 ---
    // INSERT OR IGNORE on the UNIQUE week_start: idempotent, the
    // first run inserts the week 1 problem and later runs change
    // nothing. Later weeks are added the same way (one row per week).
    await client.execute({
      sql: 'INSERT OR IGNORE INTO potw_problems (week_start, prompt, options_json, correct_answer, solution) VALUES (?, ?, ?, ?, ?)',
      args: [POTW_WEEK_1.weekStart, POTW_WEEK_1.prompt, JSON.stringify(POTW_WEEK_1.options), POTW_WEEK_1.correctAnswer, POTW_WEEK_1.solution],
    });
    // --- Dec 2, 2026 backfill: mock access expiry needs purchased_at. ---
    // Rows with no usable purchased_at get today, so their expiry is 1
    // month (single test) or 6 months (bundle) from the day this code
    // first runs. The column default is datetime('now'), so in practice
    // this only catches legacy rows written before the column existed.
    await client.execute(
      "UPDATE mock_purchases SET purchased_at = datetime('now') WHERE purchased_at IS NULL OR purchased_at = ''"
    );
    // --- Nov 29, 2026 migration: per-grade (6 divisions) -> 2 divisions ---
    // Old tables keyed by grade cannot hold division data, so they are
    // dropped and recreated empty from the new SCHEMA above; the server
    // boot seed (server.js) then reloads them from the division files.
    async function tableColumns(name) {
      try {
        const r = await client.execute(`PRAGMA table_info(${name})`);
        return r.rows.map((row) => row.name);
      } catch (_) {
        return [];
      }
    }
    // Seed default settings (INSERT OR IGNORE keeps existing values).
    await client.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('contest_key', '2027-02-20'), ('announcement', ''), ('results_published', '0')"
    );
    // --- Dec 3, 2026 migration: monthly contests -> quarterly, Jan 16 cancelled ---
    // Contests are now one per quarter (3rd Saturday of February, August,
    // November only). The January 16, 2027 contest is cancelled; the first
    // contest is now February 20, 2027. The live DB still has
    // contest_key '2027-01-16' and its problems table holds the January
    // problems Anderson edited himself in the organizer, which are now
    // the February contest problems. If the key stayed '2027-01-16',
    // the rollover on Jan 17 would fire and DELETE those problems.
    // So move the key to '2027-02-20' here, before any rollover check
    // can run. This migration wipes NOTHING: problems, entries, sessions
    // and users are untouched. Idempotent: after the first run the key
    // is already '2027-02-20', so the UPDATE changes 0 rows.
    const moved = await client.execute(
      "UPDATE settings SET value = '2027-02-20' WHERE key = 'contest_key' AND value = '2027-01-16'"
    );
    const movedCount = Number((moved && (moved.rowsAffected ?? moved.changes)) || 0);
    if (movedCount) console.log('Moved contest_key 2027-01-16 -> 2027-02-20 (January contest cancelled, problems kept).');
    // --- Dec 3, 2026 migration (evening fix): move contest ENTRIES too ---
    // The key migration above moved the contest date, but the roster rows
    // (contest_entries) still said '2027-01-16', so the organizer roster
    // (which reads entries for the current key) showed 0 students — Ethan
    // Wang and every other January registrant vanished from the list even
    // though their accounts were never deleted. Move those rows to
    // '2027-02-20' so January registrants are now February registrants.
    // Idempotent: after the first run no rows are left on '2027-01-16'.
    const movedEntries = await client.execute(
      "UPDATE contest_entries SET contest_key = '2027-02-20' WHERE contest_key = '2027-01-16'"
    );
    const movedEntriesCount = Number((movedEntries && (movedEntries.rowsAffected ?? movedEntries.changes)) || 0);
    if (movedEntriesCount) console.log(`Moved ${movedEntriesCount} contest ${movedEntriesCount === 1 ? 'entry' : 'entries'} 2027-01-16 -> 2027-02-20 (January registrants now February registrants).`);
    // --- Dec 3, 2026 migration (evening fix 3): rebuild test_sessions FK ---
    // ROOT CAUSE of the "no such table: main.signups" delete failures.
    // The live test_sessions table was created when `signups` was the
    // users table, so its signup_id FK points to signups(id). The signups
    // table was dropped Nov 30, but CREATE TABLE IF NOT EXISTS never
    // updated the old definition. Every DELETE FROM test_sessions (in
    // deleteUserAccount and in the test-account cleanup) then throws
    // "no such table: main.signups" on live Turso — which is why Anderson
    // could not remove test accounts himself and why both cleanup
    // attempts were skipped. Rebuild the table with the FK pointing to
    // users(id), preserving any rows. Idempotent: after the first run
    // the FK already points to users, so this is a no-op. Runs BEFORE
    // the test-account cleanup below, so the cleanup's test_sessions
    // DELETE works.
    try {
      const ts = await client.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='test_sessions'"
      );
      const tsSql = (ts.rows[0] && ts.rows[0].sql) || '';
      if (tsSql.includes('REFERENCES signups')) {
        await client.execute(
          `CREATE TABLE test_sessions_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            signup_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            started_at TEXT NOT NULL,
            ends_at TEXT NOT NULL,
            submitted_at TEXT,
            answers_json TEXT NOT NULL DEFAULT '{}',
            score INTEGER,
            elapsed_seconds INTEGER,
            prize_disqualified INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          )`
        );
        await client.execute(
          'INSERT INTO test_sessions_new (id, signup_id, started_at, ends_at, submitted_at, answers_json, score, elapsed_seconds, prize_disqualified, created_at) SELECT id, signup_id, started_at, ends_at, submitted_at, answers_json, score, elapsed_seconds, prize_disqualified, created_at FROM test_sessions'
        );
        await client.execute('DROP TABLE test_sessions');
        await client.execute('ALTER TABLE test_sessions_new RENAME TO test_sessions');
        console.log('Rebuilt test_sessions with FK to users(id) (was signups(id)).');
      }
    } catch (e) {
      console.error('test_sessions FK rebuild skipped (site still boots):', e.message);
    }
    // --- Dec 3, 2026 migration (evening fix 2): delete test accounts ---
    // Anderson asked to delete all test accounts, keeping only the two
    // real students (Evelyn Cheng and Ethan Wang). The organizer "Delete
    // account" button currently errors on live (signups-table bug), so
    // this one-time boot migration removes the 5 known test accounts via
    // the existing deleteUserAccount (full cleanup: roster entries, mock
    // sessions/purchases, cheat events, tokens, test sessions).
    // Idempotent: after the first run the usernames are gone, so
    // findUserByUsername returns null. Only these exact usernames are
    // touched; Evelyn Cheng and Ethan Wang are never deleted here.
    const TEST_USERNAMES = ['test_kid', 'live_test', 'sg_test', 'sg_test2', 'sg_test3'];
    // Wrapped in try/catch: a cleanup failure must never break boot.
    // (Dec 3, 9:00 PM: this migration threw on live and took the whole
    // DB down — "no such table: main.signups" — so boot must continue
    // even if a test account cannot be deleted.)
    // NOTE (Dec 3, 9:11 PM): the first version used deleteUserAccount
    // (which runs a client.batch transaction) and it threw the same
    // "no such table: main.signups" error on live Turso, so the cleanup
    // was skipped and the test accounts stayed. This version deletes
    // with plain single statements (no batch) so each step is isolated
    // and a failure names the exact table.
    try {
      for (const uname of TEST_USERNAMES) {
        const tu = await findUserByUsername(uname);
        if (!tu) continue;
        const uid = tu.id;
        await client.execute({ sql: 'DELETE FROM cheat_events WHERE signup_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM test_sessions WHERE signup_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM mock_sessions WHERE signup_id = ? OR username = ?', args: [uid, uname] });
        await client.execute({ sql: 'DELETE FROM mock_purchases WHERE signup_id = ? OR username = ?', args: [uid, uname] });
        await client.execute({ sql: 'DELETE FROM email_tokens WHERE user_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM contest_entries WHERE user_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [uid] });
        console.log(`Deleted test account '${uname}' (Anderson cleanup).`);
      }
    } catch (e) {
      console.error('Test-account cleanup skipped (site still boots):', e.message);
    }
    // --- Dec 3, 2026 migration: users gain country + state ---
    // Signup now asks for country and state instead of a student email.
    // Idempotent: after the first run both columns exist, so this is a
    // no-op. Existing users keep student_email as-is; new users get ''.
    const userCols = await tableColumns('users');
    if (userCols.length && !userCols.includes('country')) {
      await client.execute("ALTER TABLE users ADD COLUMN country TEXT NOT NULL DEFAULT ''");
    }
    if (userCols.length && !userCols.includes('state')) {
      await client.execute("ALTER TABLE users ADD COLUMN state TEXT NOT NULL DEFAULT ''");
    }
    // --- Nov 30, 2026 migration: signups -> users + contest_entries ---
    // The old `signups` table held accounts AND the roster in one table
    // and was wiped at every rollover, so students lost their logins.
    // Migrate each row into the permanent `users` table (the single old
    // email becomes parent_email; student_email starts empty for those
    // legacy rows) and give each migrated user a contest entry for the
    // current contest, then drop the old table. Idempotent: after the
    // first run there is no `signups` table left, so this is a no-op.
    // Wrapped in try/catch (Dec 3, 2026): on live Turso the
    // PRAGMA table_info check can report the table as present even when
    // it is gone, so the INSERT below throws "no such table: main.signups"
    // and must never break boot.
    try {
      const signupCols = await tableColumns('signups');
      if (signupCols.length) {
        const divisionExpr = signupCols.includes('division')
          ? 'division'
          : "CASE WHEN grade <= 5 THEN 'division-1' ELSE 'division-2' END";
        await client.execute(
          `INSERT OR IGNORE INTO users (username, password_hash, student_name, grade, division, parent_email, student_email, created_at)
           SELECT username, password_hash, student_name, grade, ${divisionExpr}, email, '', created_at FROM signups`
        );
        const contestKey = await getContestKey();
        await client.execute(
          `INSERT OR IGNORE INTO contest_entries (user_id, contest_key)
           SELECT u.id, ? FROM users u JOIN signups s ON s.username = u.username`,
          [contestKey]
        );
        await client.execute('DROP TABLE signups');
        console.log('Migrated signups -> users + contest_entries.');
      }
    } catch (e) {
      console.error('Signups migration skipped (site still boots):', e.message);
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
    // --- Dec 2026 migration: mock catalog versioning ---
    // mock_tests / mock_problems gain a version column and a composite
    // PK (version, id) / (version, mock_test_id, problem_number);
    // mock_purchases gains version with UNIQUE (username, mock_test_id,
    // version) so the same test can be bought again in a new version;
    // mock_sessions gains version via a plain ALTER. Existing rows are
    // all the December 2026 set. Idempotent: after the first run the
    // version column exists, so this is a no-op.
    const mockTestCols = await tableColumns('mock_tests');
    if (mockTestCols.length && !mockTestCols.includes('version')) {
      await client.execute(`CREATE TABLE mock_tests_new (
        version TEXT NOT NULL DEFAULT '2026-12',
        id TEXT NOT NULL,
        division TEXT NOT NULL,
        test_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        price_cents INTEGER NOT NULL DEFAULT 299,
        PRIMARY KEY (version, id)
      )`);
      await client.execute(`INSERT INTO mock_tests_new (version, id, division, test_number, title, price_cents)
        SELECT '2026-12', id, division, test_number, title, price_cents FROM mock_tests`);
      await client.execute('DROP TABLE mock_tests');
      await client.execute('ALTER TABLE mock_tests_new RENAME TO mock_tests');
    }
    const mockProblemCols = await tableColumns('mock_problems');
    if (mockProblemCols.length && !mockProblemCols.includes('version')) {
      await client.execute(`CREATE TABLE mock_problems_new (
        version TEXT NOT NULL DEFAULT '2026-12',
        mock_test_id TEXT NOT NULL,
        problem_number INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        options_json TEXT NOT NULL,
        correct_answer TEXT NOT NULL,
        working TEXT NOT NULL DEFAULT '',
        diagram TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (version, mock_test_id, problem_number)
      )`);
      await client.execute(`INSERT INTO mock_problems_new (version, mock_test_id, problem_number, prompt, options_json, correct_answer, working, diagram)
        SELECT '2026-12', mock_test_id, problem_number, prompt, options_json, correct_answer, working, COALESCE(diagram, '') FROM mock_problems`);
      await client.execute('DROP TABLE mock_problems');
      await client.execute('ALTER TABLE mock_problems_new RENAME TO mock_problems');
    }
    const mockPurchaseCols = await tableColumns('mock_purchases');
    if (mockPurchaseCols.length && !mockPurchaseCols.includes('version')) {
      await client.execute(`CREATE TABLE mock_purchases_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signup_id INTEGER,
        username TEXT NOT NULL,
        mock_test_id TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '2026-12',
        status TEXT NOT NULL DEFAULT 'purchased',
        stripe_payment_link TEXT NOT NULL DEFAULT '',
        purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (username, mock_test_id, version)
      )`);
      await client.execute(`INSERT INTO mock_purchases_new (id, signup_id, username, mock_test_id, version, status, stripe_payment_link, purchased_at)
        SELECT id, signup_id, username, mock_test_id, '2026-12', status, stripe_payment_link, purchased_at FROM mock_purchases`);
      await client.execute('DROP TABLE mock_purchases');
      await client.execute('ALTER TABLE mock_purchases_new RENAME TO mock_purchases');
    }
    const mockSessionCols = await tableColumns('mock_sessions');
    if (mockSessionCols.length && !mockSessionCols.includes('version')) {
      await client.execute("ALTER TABLE mock_sessions ADD COLUMN version TEXT NOT NULL DEFAULT '2026-12'");
    }
    // --- Dec 3, 2026 migration: legacy 2026-11 mock catalog for pre-publish attempts ---
    // The Dec 2 live publish (Dec 2, 10:21 PM CST) replaced the December
    // mock catalog with a much harder rewrite, but the versioning
    // migration above backfilled every existing mock_sessions row to
    // version '2026-12'. So an attempt taken on the OLD catalog before
    // the publish is labeled 2026-12 while its answers belong to the old
    // problems, and the review endpoint grades those answers against
    // the new problems (a student who scored 11/15 sees all 15 missed).
    // Fix: keep the old catalog as a legacy version the shop never
    // sells (data/mock-tests/2026-11/), and remap only the submitted
    // sessions from before the publish to that version. Purchases are
    // deliberately NOT remapped: a bought test upgrades to the new
    // version on retake, which is the standing rule.
    // Cutoff is the live publish instant in UTC, because submitted_at
    // is stored with datetime('now') (UTC): Dec 2, 10:21 PM CST is
    // Dec 3, 04:21 UTC. Unsubmitted sessions (submitted_at NULL) are
    // untouched: the comparison is false for NULL, and any pre-publish
    // in-progress session expired with its 30-minute window long ago.
    // Idempotent: after the first run the 2026-11 rows exist (so the
    // load is skipped) and no session matches the remap (so the UPDATE
    // changes 0 rows). The boot reload only ever touches the current
    // version, so it can never delete these legacy rows.
    try {
      const legacyDir = path.join(__dirname, 'data', 'mock-tests', '2026-11');
      if (fs.existsSync(path.join(legacyDir, 'division-1.json')) && fs.existsSync(path.join(legacyDir, 'division-2.json'))) {
        const legacyTests = await getOne('SELECT COUNT(*) AS n FROM mock_tests WHERE version = ?', ['2026-11']);
        const legacyProblems = await getOne('SELECT COUNT(*) AS n FROM mock_problems WHERE version = ?', ['2026-11']);
        if (Number((legacyTests && legacyTests.n) || 0) !== 20 || Number((legacyProblems && legacyProblems.n) || 0) !== 300) {
          // Lazy require: seed-mock-tests requires this module, so it
          // can only be loaded once this file has finished loading.
          // Reuses the version-scoped loader (validates both files,
          // then replaces only 2026-11 rows).
          const { loadAllMockFiles } = require('./scripts/seed-mock-tests');
          const result = await loadAllMockFiles(legacyDir, '2026-11');
          console.log(`Loaded legacy mock catalog: ${result.loaded} mock problems across ${result.tests} mock tests (version ${result.version}).`);
        }
        const remapped = await client.execute(
          "UPDATE mock_sessions SET version = '2026-11' WHERE version = '2026-12' AND submitted_at IS NOT NULL AND submitted_at < '2026-12-03 04:21:00'"
        );
        const changed = Number((remapped && (remapped.rowsAffected ?? remapped.changes)) || 0);
        if (changed) console.log(`Remapped ${changed} pre-publish mock session(s) to legacy version 2026-11.`);
      } else {
        console.error('Legacy mock catalog files missing (data/mock-tests/2026-11/); pre-publish mock reviews stay on the new catalog.');
      }
    } catch (e) {
      // A legacy-catalog failure must never break boot: the current
      // catalog and the shop still work, only old reviews stay wrong.
      console.error('Legacy mock catalog migration skipped:', e.message);
    }
    // --- Dec 4, 2026 migration: problem diagrams ---
    // Problems can carry a figure (an image path under /diagrams/, e.g.
    // "/diagrams/set1-q2-grid-5x5.png"). The problems and mock_problems
    // tables gain a diagram column; the site renders the image under the
    // prompt when it is set. Idempotent: after the first run both columns
    // exist. Problems without a figure keep diagram empty.
    const problemCols2 = await tableColumns('problems');
    if (problemCols2.length && !problemCols2.includes('diagram')) {
      await client.execute("ALTER TABLE problems ADD COLUMN diagram TEXT NOT NULL DEFAULT ''");
    }
    const mockProblemCols2 = await tableColumns('mock_problems');
    if (mockProblemCols2.length && !mockProblemCols2.includes('diagram')) {
      await client.execute("ALTER TABLE mock_problems ADD COLUMN diagram TEXT NOT NULL DEFAULT ''");
    }
    // --- Dec 6, 2026 migration: mock problem hints and topics ---
    // Each 2027-02 mock problem carries a one-line hint (a nudge, never
    // the answer) and a topic label ("Bucket: Specific skill", e.g.
    // "Geometry: 3D Geometry"). mock_problems gains hint and topic
    // columns, same pattern as the diagram migration above: add only if
    // missing. Idempotent: after the first run both columns exist.
    // Problems without a hint/topic keep both empty (2026-12 rows are
    // never backfilled).
    const mockProblemCols3 = await tableColumns('mock_problems');
    if (mockProblemCols3.length && !mockProblemCols3.includes('hint')) {
      await client.execute("ALTER TABLE mock_problems ADD COLUMN hint TEXT NOT NULL DEFAULT ''");
    }
    if (mockProblemCols3.length && !mockProblemCols3.includes('topic')) {
      await client.execute("ALTER TABLE mock_problems ADD COLUMN topic TEXT NOT NULL DEFAULT ''");
    }
    // --- Dec 7, 2026 migration: question flags on test and mock sessions ---
    // test_sessions and mock_sessions gain flags_json (same pattern as
    // answers_json): keys 1-15 with boolean values, persisted next to
    // answers so the two can never disagree. Idempotent: after the
    // first run both columns exist. Old sessions keep '{}'.
    const testSessionCols = await tableColumns('test_sessions');
    if (testSessionCols.length && !testSessionCols.includes('flags_json')) {
      await client.execute("ALTER TABLE test_sessions ADD COLUMN flags_json TEXT NOT NULL DEFAULT '{}'");
    }
    const mockSessionCols2 = await tableColumns('mock_sessions');
    if (mockSessionCols2.length && !mockSessionCols2.includes('flags_json')) {
      await client.execute("ALTER TABLE mock_sessions ADD COLUMN flags_json TEXT NOT NULL DEFAULT '{}'");
    }
    // --- Dec 4, 2026 migration: load February 2027 Set 1 contest problems ---
    // Anderson approved loading Set 1 (from the Dec 4 PDFs:
    // Division1_AMC8_Sets.pdf + Division2_AMC10-AIME_Sets.pdf,
    // verified 480/480 vs the key) as the February 20, 2027 contest,
    // replacing the January set he edited himself in the organizer.
    // Runs ONLY when LOAD_FEBRUARY_2027_SET1=1 is set as an env var
    // (set on the LIVE Render service only, never staging), so staging
    // boots skip it and staging contest data is untouched. Before
    // replacing, the current problems rows are preserved in
    // problems_backup_2027_01 in the database itself (plus the file
    // backup taken Dec 3 in the workspace). Idempotent: after the
    // first run the problems table already holds Set 1 (checked by
    // the Division 1 Q1 prompt), so this is a no-op. Wrapped in
    // try/catch: a load failure must never break boot.
    try {
      if (String(process.env.LOAD_FEBRUARY_2027_SET1 || '').trim() === '1') {
        const febFile = path.join(__dirname, 'data', 'problems-2027-02.json');
        if (fs.existsSync(febFile)) {
          const febData = JSON.parse(fs.readFileSync(febFile, 'utf8'));
          const febD1Q1 = febData && febData.divisions && febData.divisions['division-1'] && febData.divisions['division-1'].problems && febData.divisions['division-1'].problems[0] && febData.divisions['division-1'].problems[0].prompt;
          const curD1Q1 = await getOne("SELECT prompt FROM problems WHERE division = 'division-1' AND problem_number = 1");
          const alreadyLoaded = curD1Q1 && curD1Q1.prompt === febD1Q1;
          if (!alreadyLoaded) {
            await client.execute(`CREATE TABLE IF NOT EXISTS problems_backup_2027_01 (
              division TEXT NOT NULL,
              problem_number INTEGER NOT NULL,
              prompt TEXT NOT NULL,
              options_json TEXT NOT NULL,
              correct_answer TEXT NOT NULL,
              diagram TEXT NOT NULL DEFAULT '',
              backed_up_at TEXT NOT NULL DEFAULT (datetime('now')),
              PRIMARY KEY (division, problem_number)
            )`);
            const backupCount = await getOne('SELECT COUNT(*) AS n FROM problems_backup_2027_01');
            if (Number((backupCount && backupCount.n) || 0) === 0) {
              await client.execute('INSERT INTO problems_backup_2027_01 (division, problem_number, prompt, options_json, correct_answer, diagram) SELECT division, problem_number, prompt, options_json, correct_answer, diagram FROM problems');
              const kept = await getOne('SELECT COUNT(*) AS n FROM problems_backup_2027_01');
              console.log(`Backed up ${Number((kept && kept.n) || 0)} current February problems to problems_backup_2027_01.`);
            }
            // Lazy require: seed-problems requires this module, so it
            // can only be loaded once this file has finished loading.
            const { loadProblemData } = require('./scripts/seed-problems');
            const result = await loadProblemData(febData);
            console.log(`Loaded February 2027 Set 1: ${result.loaded} problems for contest ${result.contestDate}.`);
          }
        } else {
          console.error('February Set 1 load skipped: data/problems-2027-02.json missing.');
        }
      }
    } catch (e) {
      console.error('February Set 1 load skipped (site still boots):', e.message);
    }
    // --- Dec 3, 2026 migration: per-question answer times for score reports ---
    // Sessions store only a TOTAL elapsed time, so a report cannot say
    // how long a student spent on each question. From now on the
    // answers endpoints record the first time each question is answered
    // (answer_times_json: {questionNumber: ISO timestamp}); the report
    // derives per-question durations from those timestamps. Sessions
    // recorded before this change keep answer_times_json empty and the
    // report shows total time only, never invented per-question times.
    // Idempotent: after the first run both columns exist.
    const testSessionCols3 = await tableColumns('test_sessions');
    if (testSessionCols3.length && !testSessionCols3.includes('answer_times_json')) {
      await client.execute("ALTER TABLE test_sessions ADD COLUMN answer_times_json TEXT NOT NULL DEFAULT '{}'");
    }
    const mockSessionCols3 = await tableColumns('mock_sessions');
    if (mockSessionCols3.length && !mockSessionCols3.includes('answer_times_json')) {
      await client.execute("ALTER TABLE mock_sessions ADD COLUMN answer_times_json TEXT NOT NULL DEFAULT '{}'");
    }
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
  if (!client) throw new Error('Database not initialized. Call ensureReady() first');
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
  return (await getSetting('contest_key')) || '2027-02-20';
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
  { id: 'bundle-d1', division: 'division-1', title: 'Division 1 Bundle: all 10 mock tests', testCount: 10 },
  { id: 'bundle-d2', division: 'division-2', title: 'Division 2 Bundle: all 10 mock tests', testCount: 10 },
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

// ---- users (permanent accounts) + contest_entries (per-month roster) ----
// A user is created once and kept forever. Registering for a contest
// adds a contest_entries row for that contest's date; rollover deletes
// the entry rows only. `signup_id` columns elsewhere (test_sessions,
// cheat_events, mock_purchases, mock_sessions) hold a users.id.
async function createUser(studentName, grade, division, parentEmail, birthdate, school, country, state, username, passwordHash) {
  const info = await run(
    'INSERT INTO users (student_name, grade, division, parent_email, student_email, birthdate, school, country, state, username, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [studentName, grade, division || divisionForGrade(grade), parentEmail, '', birthdate, school, country, state, username, passwordHash]
  );
  return findUserById(Number(info.lastInsertRowid));
}
async function findUserById(id) {
  return (await getOne('SELECT * FROM users WHERE id = ?', [id])) || null;
}
async function findUserByUsername(username) {
  return (await getOne('SELECT * FROM users WHERE username = ?', [username])) || null;
}
// Register a user for a contest (idempotent — registering twice is a no-op).
async function registerForContest(userId, contestKey) {
  await run(
    'INSERT OR IGNORE INTO contest_entries (user_id, contest_key) VALUES (?, ?)',
    [userId, contestKey]
  );
  return isRegisteredForContest(userId, contestKey);
}
async function isRegisteredForContest(userId, contestKey) {
  const row = await getOne(
    'SELECT id FROM contest_entries WHERE user_id = ? AND contest_key = ?',
    [userId, contestKey]
  );
  return !!row;
}
// The organizer roster for one contest: the users registered for it,
// newest first, with each entry's registration time.
async function getContestEntries(contestKey) {
  return getAll(
    `SELECT u.*, e.created_at AS registered_at,
            e.grade_verified AS gradeVerified, e.audit_flagged AS auditFlagged,
            e.grade_proof_note AS proofNote
     FROM contest_entries e
     JOIN users u ON u.id = e.user_id
     WHERE e.contest_key = ?
     ORDER BY e.created_at DESC, e.id DESC`,
    [contestKey]
  );
}
async function countEntriesByGrade(contestKey) {
  const rows = await getAll(
    `SELECT u.grade, COUNT(*) AS n FROM contest_entries e
     JOIN users u ON u.id = e.user_id WHERE e.contest_key = ? GROUP BY u.grade ORDER BY u.grade ASC`,
    [contestKey]
  );
  const counts = {};
  for (let g = 3; g <= 8; g++) counts[g] = 0;
  for (const r of rows) counts[r.grade] = Number(r.n);
  return counts;
}
async function countEntriesByDivision(contestKey) {
  const rows = await getAll(
    `SELECT u.division, u.grade, COUNT(*) AS n FROM contest_entries e
     JOIN users u ON u.id = e.user_id WHERE e.contest_key = ? GROUP BY u.division, u.grade`,
    [contestKey]
  );
  const counts = { 'division-1': 0, 'division-2': 0 };
  for (const r of rows) {
    const d = r.division || divisionForGrade(r.grade);
    if (d === 'division-1' || d === 'division-2') counts[d] = Number(r.n);
  }
  return counts;
}
// Remove a student from one contest's roster (organizer "Remove").
// Deletes their test session and cheat events for that contest and
// their entry row. The ACCOUNT and mock purchases are untouched — the
// student can still log in and can re-register for a later contest.
async function removeFromContest(userId, contestKey) {
  await run('DELETE FROM cheat_events WHERE signup_id = ?', [userId]);
  await run('DELETE FROM test_sessions WHERE signup_id = ?', [userId]);
  await run('DELETE FROM contest_entries WHERE user_id = ? AND contest_key = ?', [userId, contestKey]);
}

// Delete a student ACCOUNT entirely (organizer "Delete account").
// Unlike removeFromContest (roster-only), this removes the user row and
// every row that references the account, so the username frees up and
// the student can no longer log in or re-register for a contest.
// Mock purchases/sessions and POTW submissions are keyed by username (no FK), so they are
// cleaned by username as well as by signup_id. Runs as one transaction
// (batch) so a failure deletes nothing halfway. Returns the deleted
// account's id/username, or null when no such user exists. A stale
// login session for the deleted user becomes inert on its own:
// currentUser looks the id up in users and finds nothing.
async function deleteUserAccount(userId) {
  const user = await findUserById(userId);
  if (!user) return null;
  await batch([
    { sql: 'DELETE FROM cheat_events WHERE signup_id = ?', args: [userId] },
    { sql: 'DELETE FROM test_sessions WHERE signup_id = ?', args: [userId] },
    { sql: 'DELETE FROM mock_sessions WHERE signup_id = ? OR username = ?', args: [userId, user.username] },
    { sql: 'DELETE FROM mock_purchases WHERE signup_id = ? OR username = ?', args: [userId, user.username] },
    { sql: 'DELETE FROM report_purchases WHERE signup_id = ? OR username = ?', args: [userId, user.username] },
    { sql: 'DELETE FROM shop_purchases WHERE signup_id = ? OR username = ?', args: [userId, user.username] },

    { sql: 'DELETE FROM potw_submissions WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM email_tokens WHERE user_id = ?', args: [userId] },
    { sql: 'DELETE FROM contest_entries WHERE user_id = ?', args: [userId] },
    { sql: 'DELETE FROM users WHERE id = ?', args: [userId] },
  ]);
  return { id: user.id, username: user.username };
}

// ---- grade verification + audits (per contest entry) ----
async function setGradeVerified(userId, contestKey, verified, note) {
  await run(
    'UPDATE contest_entries SET grade_verified = ?, grade_proof_note = ? WHERE user_id = ? AND contest_key = ?',
    [verified ? 1 : 0, note || '', userId, contestKey]
  );
}
async function setAuditFlagged(userId, contestKey, flagged) {
  await run(
    'UPDATE contest_entries SET audit_flagged = ? WHERE user_id = ? AND contest_key = ?',
    [flagged ? 1 : 0, userId, contestKey]
  );
}
async function getEntryVerification(userId, contestKey) {
  const row = await getOne(
    'SELECT grade_verified AS gradeVerified, audit_flagged AS auditFlagged, grade_proof_note AS proofNote FROM contest_entries WHERE user_id = ? AND contest_key = ?',
    [userId, contestKey]
  );
  return row || { gradeVerified: 0, auditFlagged: 0, proofNote: '' };
}

// ---- one-time email tokens ----
const crypto = require('crypto');
function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}
// Create a token for a purpose; returns the RAW token (only the hash is
// stored). Old unused tokens for the same user+purpose are deleted first.
async function createEmailToken(userId, purpose, ttlHours) {
  const raw = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + (ttlHours || 24) * 60 * 60 * 1000).toISOString();
  await run('DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL', [userId, purpose]);
  await run(
    'INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?)',
    [userId, purpose, hashToken(raw), expiresAt]
  );
  return raw;
}
// Verify + consume a token. Returns the user_id, or null when the token
// is unknown, expired, already used, or for the wrong purpose.
async function consumeEmailToken(rawToken, purpose) {
  const row = await getOne(
    'SELECT * FROM email_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL',
    [hashToken(rawToken), purpose]
  );
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  await run("UPDATE email_tokens SET used_at = datetime('now') WHERE id = ?", [row.id]);
  return row.user_id;
}
async function setParentEmailConfirmed(userId) {
  await run('UPDATE users SET parent_email_confirmed = 1 WHERE id = ?', [userId]);
}
async function setPasswordHash(userId, passwordHash) {
  await run('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, userId]);
}
async function findUserByParentEmail(email) {
  return (await getOne('SELECT * FROM users WHERE LOWER(parent_email) = LOWER(?) ORDER BY id DESC LIMIT 1', [email])) || null;
}

// ---- contest reminders ("Remind me", Dec 7, 2026) ----
// Dedupe by email: re-submitting updates the division and, if the
// address had unsubscribed, re-activates it, because re-submitting
// is a fresh explicit opt-in. Never creates a duplicate row.
async function upsertReminder(email, division) {
  const div = division === 'division-1' || division === 'division-2' ? division : null;
  await run(
    `INSERT INTO contest_reminders (email, division) VALUES (?, ?)
     ON CONFLICT(email) DO UPDATE SET
       division = excluded.division,
       unsubscribed_at = NULL`,
    [email, div]
  );
  return getOne('SELECT * FROM contest_reminders WHERE email = ?', [email]);
}
async function getActiveReminders() {
  return getAll(
    "SELECT id, email, division FROM contest_reminders WHERE unsubscribed_at IS NULL ORDER BY created_at ASC"
  );
}
async function getReminderStats() {
  const total = await getOne('SELECT COUNT(*) AS n FROM contest_reminders');
  const active = await getOne("SELECT COUNT(*) AS n FROM contest_reminders WHERE unsubscribed_at IS NULL");
  const byDiv = await getAll(
    "SELECT division, COUNT(*) AS n FROM contest_reminders WHERE unsubscribed_at IS NULL GROUP BY division"
  );
  const regSent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE reg_reminder_sent_at IS NOT NULL');
  const weekSent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE contest_week_reminder_sent_at IS NOT NULL');
  const byDivision = { 'division-1': 0, 'division-2': 0, unsure: 0 };
  for (const r of byDiv) {
    if (r.division === 'division-1') byDivision['division-1'] = Number(r.n);
    else if (r.division === 'division-2') byDivision['division-2'] = Number(r.n);
    else byDivision.unsure += Number(r.n);
  }
  return {
    total: Number((total && total.n) || 0),
    active: Number((active && active.n) || 0),
    byDivision,
    registrationSent: Number((regSent && regSent.n) || 0) > 0,
    contestWeekSent: Number((weekSent && weekSent.n) || 0) > 0,
  };
}
// True once any row carries a sent-at flag for this reminder type, so
// a second send for the same contest cycle is rejected even if new
// subscribers signed up after the first send.
const REMINDER_SENT_COLUMNS = {
  registration: 'reg_reminder_sent_at',
  'contest-week': 'contest_week_reminder_sent_at',
};
async function reminderAlreadySent(type) {
  const col = REMINDER_SENT_COLUMNS[type];
  if (!col) return false;
  const row = await getOne(`SELECT COUNT(*) AS n FROM contest_reminders WHERE ${col} IS NOT NULL`);
  return Number((row && row.n) || 0) > 0;
}
async function markReminderSent(email, type) {
  const col = REMINDER_SENT_COLUMNS[type];
  if (!col) return;
  await run(`UPDATE contest_reminders SET ${col} = datetime('now') WHERE email = ?`, [email]);
}
// Generate a fresh unsubscribe token for one subscriber at send time
// and store only its sha256 hash. Returns the RAW token for the link.
async function createReminderUnsubscribeToken(email) {
  const raw = crypto.randomBytes(32).toString('hex');
  await run('UPDATE contest_reminders SET unsubscribe_token_hash = ? WHERE email = ?', [hashToken(raw), email]);
  return raw;
}
// Unsubscribe by token. Idempotent: clicking again after unsubscribing
// still reports success. Returns the row, or null for an unknown token.
async function unsubscribeReminder(rawToken) {
  const row = await getOne(
    'SELECT * FROM contest_reminders WHERE unsubscribe_token_hash = ?',
    [hashToken(rawToken)]
  );
  if (!row) return null;
  const already = Boolean(row.unsubscribed_at);
  if (!already) {
    await run("UPDATE contest_reminders SET unsubscribed_at = datetime('now') WHERE id = ?", [row.id]);
  }
  return { email: row.email, already };
}

// ---- problems (per division: division-1 / division-2, 15 each) ----
async function countProblems() {
  const row = await getOne('SELECT COUNT(*) AS n FROM problems');
  return Number((row && row.n) || 0);
}
async function getProblemsByDivision(division) {
  return getAll(
    'SELECT division, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer, diagram FROM problems WHERE division = ? ORDER BY problem_number ASC',
    [division]
  );
}
async function getAllProblems() {
  return getAll(
    'SELECT division, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer, diagram FROM problems ORDER BY division ASC, problem_number ASC'
  );
}
async function upsertProblem(division, problemNumber, prompt, options, correctAnswer, diagram) {
  await run(
    `INSERT INTO problems (division, problem_number, prompt, options_json, correct_answer, diagram)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(division, problem_number) DO UPDATE SET
       prompt = excluded.prompt,
       options_json = excluded.options_json,
       correct_answer = excluded.correct_answer,
       diagram = excluded.diagram`,
    [division, problemNumber, prompt, JSON.stringify(options), correctAnswer, diagram || '']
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
// One combined writer for answers + flags: the save endpoints send
// {answers, flags} in one body, so both land in one call and can
// never disagree. Flags are keys 1-15 with boolean values.
async function updateSessionAnswersAndFlags(sessionId, answersJson, flagsJson) {
  await run('UPDATE test_sessions SET answers_json = ?, flags_json = ? WHERE id = ?', [answersJson, flagsJson, sessionId]);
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
async function countMockTests(version) {
  if (version) {
    const row = await getOne('SELECT COUNT(*) AS n FROM mock_tests WHERE version = ?', [version]);
    return Number((row && row.n) || 0);
  }
  const row = await getOne('SELECT COUNT(*) AS n FROM mock_tests');
  return Number((row && row.n) || 0);
}
async function upsertMockTest(id, division, testNumber, title, priceCents, version) {
  const v = version || getCurrentMockVersion();
  await run(
    `INSERT INTO mock_tests (version, id, division, test_number, title, price_cents)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(version, id) DO UPDATE SET
       division = excluded.division,
       test_number = excluded.test_number,
       title = excluded.title,
       price_cents = excluded.price_cents`,
    [v, id, division, testNumber, title, priceCents]
  );
}
async function upsertMockProblem(mockTestId, problemNumber, prompt, options, correctAnswer, working, version, diagram, hint, topic) {
  const v = version || getCurrentMockVersion();
  await run(
    `INSERT INTO mock_problems (version, mock_test_id, problem_number, prompt, options_json, correct_answer, working, diagram, hint, topic)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(version, mock_test_id, problem_number) DO UPDATE SET
       prompt = excluded.prompt,
       options_json = excluded.options_json,
       correct_answer = excluded.correct_answer,
       working = excluded.working,
       diagram = excluded.diagram,
       hint = excluded.hint,
       topic = excluded.topic`,
    [v, mockTestId, problemNumber, prompt, JSON.stringify(options), correctAnswer, working || '', diagram || '', hint || '', topic || '']
  );
}
async function getAllMockTests(version) {
  const v = version || getCurrentMockVersion();
  return getAll('SELECT version, id, division, test_number AS testNumber, title, price_cents AS priceCents FROM mock_tests WHERE version = ? ORDER BY division ASC, test_number ASC', [v]);
}
async function findMockTest(id, version) {
  const v = version || getCurrentMockVersion();
  return (await getOne('SELECT version, id, division, test_number AS testNumber, title, price_cents AS priceCents FROM mock_tests WHERE version = ? AND id = ?', [v, id])) || null;
}
async function getMockProblems(mockTestId, version) {
  const v = version || getCurrentMockVersion();
  return getAll(
    'SELECT version, mock_test_id AS mockTestId, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer, working, diagram, hint, topic FROM mock_problems WHERE mock_test_id = ? AND version = ? ORDER BY problem_number ASC',
    [mockTestId, v]
  );
}
async function findMockPurchase(username, mockTestId, version) {
  if (version) {
    return (await getOne('SELECT * FROM mock_purchases WHERE username = ? AND mock_test_id = ? AND version = ?', [username, mockTestId, version])) || null;
  }
  return (await getOne('SELECT * FROM mock_purchases WHERE username = ? AND mock_test_id = ? ORDER BY purchased_at DESC, id DESC LIMIT 1', [username, mockTestId])) || null;
}
async function getMockPurchasesByUsername(username) {
  return getAll('SELECT * FROM mock_purchases WHERE username = ? ORDER BY purchased_at ASC, id ASC', [username]);
}
// ---- Shop purchases (paid PDFs; Dec 2026) ----
// One row per (username, product_id). Permanent ownership: no version,
// no expiry. Recorded ONLY by the Stripe webhook.
async function findShopPurchase(username, productId) {
  return (await getOne('SELECT * FROM shop_purchases WHERE username = ? AND product_id = ?', [username, productId])) || null;
}
async function hasShopPurchase(username, productId) {
  return !!(await findShopPurchase(username, productId));
}
async function getShopPurchasesByUsername(username) {
  return getAll('SELECT * FROM shop_purchases WHERE username = ? ORDER BY purchased_at ASC, id ASC', [username]);
}
async function recordShopPurchase(signupId, username, productId, stripePaymentLink) {
  await run(
    `INSERT INTO shop_purchases (signup_id, username, product_id, stripe_payment_link)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(username, product_id) DO NOTHING`,
    [signupId || null, username, productId, stripePaymentLink || '']
  );
  return findShopPurchase(username, productId);
}
async function recordMockPurchase(signupId, username, mockTestId, stripePaymentLink, version) {
  const v = version || getCurrentMockVersion();
  await run(
    `INSERT INTO mock_purchases (signup_id, username, mock_test_id, version, stripe_payment_link)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(username, mock_test_id, version) DO NOTHING`,
    [signupId || null, username, mockTestId, v, stripePaymentLink || '']
  );
  return findMockPurchase(username, mockTestId, v);
}
// Bundle purchase: records the bundle row AND one purchase row per mock
// test in that bundle's division (10), so a bundle buyer owns every test
// in the division individually. Idempotent: re-confirming (e.g.
// refreshing the success page) records nothing new. A Division 1 bundle
// never grants Division 2 tests, and vice versa. All rows carry the
// given version (default: the version currently for sale).
async function recordBundlePurchase(signupId, username, bundleId, stripePaymentLink, version) {
  const v = version || getCurrentMockVersion();
  const bundle = bundleForId(bundleId);
  if (!bundle) throw new Error('Unknown bundle: ' + bundleId);
  await recordMockPurchase(signupId, username, bundle.id, stripePaymentLink || '', v);
  const tests = (await getAllMockTests(v)).filter((t) => t.division === bundle.division);
  // If this version's catalog is not loaded yet (e.g. a bundle bought
  // before the new version's files land), expand from the current
  // catalog instead: test ids are the same in every version.
  const expandFrom = tests.length ? tests : (await getAllMockTests()).filter((t) => t.division === bundle.division);
  for (const t of expandFrom) {
    await recordMockPurchase(signupId, username, t.id, stripePaymentLink || '', v);
  }
  return findMockPurchase(username, bundle.id, v);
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
async function hasBundlePurchaseVersion(username, division, version) {
  const v = version || getCurrentMockVersion();
  const id = bundleIdForDivision(division);
  return id ? !!(await findMockPurchase(username, id, v)) : false;
}
// ---- mock access expiry (Dec 2, 2026) ----
// A single mock purchase gives 1 month of access from the moment that
// specific test was bought; a bundle purchase gives 6 months from
// purchase. Bundles record a bundle row ('bundle-d1'/'bundle-d2') AND
// one row per test in the division, so a test's expiry is the LATER of
// (its own row + 1 month) and (its division bundle row + 6 months, when
// a bundle is owned). purchased_at is recorded by the Stripe webhook
// grant path (recordMockPurchase / recordBundlePurchase insert without
// naming purchased_at, so the column default datetime('now') applies);
// ensureReady() backfills any row with no usable value to today.
// Expiry is about access TIME, not catalog content: the monthly mock
// refresh replacing the catalog never expires a bought test early.
function parsePurchaseAt(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const ms = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? new Date(ms) : null;
}
function addMonths(date, months) {
  const d = new Date(date.getTime());
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}
function isoDateOnly(date) {
  return date.toISOString().slice(0, 10);
}
// { expiresAt (YYYY-MM-DD), accessType ('single'|'bundle'), expiresAtMs }
// or null when the student owns the test but no usable purchase date
// exists (callers fail open in that case). Null also when the test id
// is unknown.
async function mockAccessExpiry(username, mockTestId) {
  const versions = await getOwnedMockVersions(username, mockTestId);
  let best = null;
  for (const v of versions) {
    if (v.expiresAtMs != null && (!best || v.expiresAtMs >= best.expiresAtMs)) best = v;
  }
  if (!best) return null;
  return { expiresAt: best.expiresAt, accessType: best.accessType, expiresAtMs: best.expiresAtMs };
}
// A test's division, from any version's catalog row (the division
// never changes between versions), falling back to the test id prefix
// (d1-* = Division 1, d2-* = Division 2) when no catalog row exists
// yet for that version.
async function mockTestDivision(mockTestId) {
  const row = await getOne('SELECT division FROM mock_tests WHERE id = ? ORDER BY version DESC LIMIT 1', [mockTestId]);
  if (row) return row.division;
  const m = /^d([12])-m\d+$/.exec(String(mockTestId || ''));
  return m ? (m[1] === '1' ? 'division-1' : 'division-2') : null;
}
// Same as mockAccessExpiry, but only purchases of one version count.
async function mockAccessExpiryForVersion(username, mockTestId, version) {
  const v = version || getCurrentMockVersion();
  const division = await mockTestDivision(mockTestId);
  if (!division) return null;
  const purchases = await getAll(
    'SELECT * FROM mock_purchases WHERE username = ? AND version = ?',
    [username, v]
  );
  const byId = new Map(purchases.map((p) => [p.mock_test_id, p]));
  let best = null;
  const single = byId.get(mockTestId);
  const singleAt = single ? parsePurchaseAt(single.purchased_at) : null;
  if (singleAt) best = { expiresAtMs: addMonths(singleAt, 1).getTime(), accessType: 'single' };
  const bundleId = bundleIdForDivision(division);
  const bundle = bundleId ? byId.get(bundleId) : null;
  const bundleAt = bundle ? parsePurchaseAt(bundle.purchased_at) : null;
  if (bundleAt) {
    const bundleMs = addMonths(bundleAt, 6).getTime();
    if (!best || bundleMs >= best.expiresAtMs) best = { expiresAtMs: bundleMs, accessType: 'bundle' };
  }
  if (!best) return null;
  return {
    expiresAt: isoDateOnly(new Date(best.expiresAtMs)),
    accessType: best.accessType,
    expiresAtMs: best.expiresAtMs,
  };
}
// Bundle expiry as a YYYY-MM-DD date, or null when the bundle is not
// owned or has no usable purchase date. Across versions, the latest
// expiry wins.
async function mockBundleExpiry(username, bundleId) {
  const versions = await getOwnedBundleVersions(username, bundleId);
  let best = null;
  for (const v of versions) {
    if (v.expiresAt != null && (!best || v.expiresAtMs >= best.expiresAtMs)) best = v;
  }
  return best ? best.expiresAt : null;
}
async function mockBundleExpiryForVersion(username, bundleId, version) {
  const v = version || getCurrentMockVersion();
  const row = await findMockPurchase(username, bundleId, v);
  if (!row) return null;
  const at = parsePurchaseAt(row.purchased_at);
  if (!at) return null;
  return isoDateOnly(addMonths(at, 6));
}
// Every version of this test the student owns, with that version's
// access expiry (null expiry when no usable purchase date exists).
// Sorted by version ascending.
async function getOwnedMockVersions(username, mockTestId) {
  const division = await mockTestDivision(mockTestId);
  if (!division) return [];
  const bundleId = bundleIdForDivision(division);
  const rows = await getAll(
    'SELECT DISTINCT version FROM mock_purchases WHERE username = ? AND (mock_test_id = ? OR mock_test_id = ?)',
    [username, mockTestId, bundleId || '']
  );
  const out = [];
  for (const r of rows) {
    if (!(await ownsMockTestVersion(username, mockTestId, r.version))) continue;
    const access = await mockAccessExpiryForVersion(username, mockTestId, r.version);
    out.push({
      version: r.version,
      expiresAt: access ? access.expiresAt : null,
      accessType: access ? access.accessType : null,
      expiresAtMs: access ? access.expiresAtMs : null,
    });
  }
  out.sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
  return out;
}
// Every version of this bundle the student owns, with that version's
// bundle expiry. Sorted by version ascending.
async function getOwnedBundleVersions(username, bundleId) {
  const rows = await getAll(
    'SELECT DISTINCT version FROM mock_purchases WHERE username = ? AND mock_test_id = ?',
    [username, bundleId]
  );
  const out = [];
  for (const r of rows) {
    const expiresAt = await mockBundleExpiryForVersion(username, bundleId, r.version);
    out.push({
      version: r.version,
      expiresAt,
      expiresAtMs: expiresAt ? Date.parse(expiresAt + 'T00:00:00Z') : null,
    });
  }
  out.sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
  return out;
}
// The purchase that decides which version a student takes when they
// start a test: among the single and bundle purchase rows for the test,
// the one with the latest expiry that is still valid. Returns
// { version, expiresAt, expiresAtMs, accessType, valid: true }.
// When purchases exist but all are expired, returns the latest-expired
// one with valid: false (callers show its expiry). When the purchases
// exist but no usable purchase date exists, fails open with valid: true
// and the latest owned version. Null when no purchase rows exist.
async function mockPurchaseVersion(username, mockTestId) {
  const versions = await getOwnedMockVersions(username, mockTestId);
  if (!versions.length) return null;
  const withExpiry = versions.filter((v) => v.expiresAtMs != null);
  if (!withExpiry.length) {
    const latest = versions[versions.length - 1];
    return { version: latest.version, expiresAt: null, expiresAtMs: null, accessType: latest.accessType || 'single', valid: true };
  }
  const now = Date.now();
  const valid = withExpiry.filter((v) => v.expiresAtMs > now);
  if (valid.length) {
    const best = valid.reduce((a, b) => (b.expiresAtMs >= a.expiresAtMs ? b : a));
    return { version: best.version, expiresAt: best.expiresAt, expiresAtMs: best.expiresAtMs, accessType: best.accessType, valid: true };
  }
  const latestExpired = withExpiry.reduce((a, b) => (b.expiresAtMs >= a.expiresAtMs ? b : a));
  return { version: latestExpired.version, expiresAt: latestExpired.expiresAt, expiresAtMs: latestExpired.expiresAtMs, accessType: latestExpired.accessType, valid: false };
}
// True when the student owns this test outright or via its division's bundle.
async function ownsMockTest(username, mockTestId) {
  if (await findMockPurchase(username, mockTestId)) return true;
  const division = await mockTestDivision(mockTestId);
  if (!division) return false;
  return hasBundlePurchase(username, division);
}
async function ownsMockTestVersion(username, mockTestId, version) {
  const v = version || getCurrentMockVersion();
  if (await findMockPurchase(username, mockTestId, v)) return true;
  const division = await mockTestDivision(mockTestId);
  if (!division) return false;
  return hasBundlePurchaseVersion(username, division, v);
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
async function createMockSession(signupId, username, mockTestId, startedAt, endsAt, version) {
  const v = version || getCurrentMockVersion();
  const info = await run(
    'INSERT INTO mock_sessions (signup_id, username, mock_test_id, version, started_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)',
    [signupId || null, username, mockTestId, v, startedAt, endsAt]
  );
  return findMockSessionById(Number(info.lastInsertRowid));
}
async function updateMockSessionAnswers(sessionId, answersJson) {
  await run('UPDATE mock_sessions SET answers_json = ? WHERE id = ?', [answersJson, sessionId]);
}
// Combined writer for mock answers + flags (see updateSessionAnswersAndFlags).
async function updateMockSessionAnswersAndFlags(sessionId, answersJson, flagsJson) {
  await run('UPDATE mock_sessions SET answers_json = ?, flags_json = ? WHERE id = ?', [answersJson, flagsJson, sessionId]);
}
async function submitMockSession(sessionId, answersJson, score, elapsedSeconds) {
  await run(
    "UPDATE mock_sessions SET answers_json = ?, score = ?, elapsed_seconds = ?, submitted_at = datetime('now') WHERE id = ?",
    [answersJson, score, elapsedSeconds, sessionId]
  );
  return findMockSessionById(sessionId);
}
async function getMockAttempts(username, mockTestId, version) {
  if (version) {
    return getAll(
      "SELECT id, version, submitted_at AS submittedAt, score, elapsed_seconds AS elapsedSeconds FROM mock_sessions WHERE username = ? AND mock_test_id = ? AND version = ? AND submitted_at IS NOT NULL ORDER BY id DESC",
      [username, mockTestId, version]
    );
  }
  return getAll(
    "SELECT id, version, submitted_at AS submittedAt, score, elapsed_seconds AS elapsedSeconds FROM mock_sessions WHERE username = ? AND mock_test_id = ? AND submitted_at IS NOT NULL ORDER BY id DESC",
    [username, mockTestId]
  );
}

// ---- Problem of the Week (Dec 7, 2026) ----
// XP is only for Problem of the Week: 10 XP per correct weekly
// problem, computed as SUM(xp_earned) over potw_submissions. No
// denormalized counter on users, so nothing can drift.
async function getPotwProblemForWeek(weekStart) {
  return (await getOne('SELECT * FROM potw_problems WHERE week_start = ?', [weekStart])) || null;
}
async function getPotwProblemById(id) {
  return (await getOne('SELECT * FROM potw_problems WHERE id = ?', [id])) || null;
}
async function getPotwProblemWeeks() {
  const rows = await getAll('SELECT week_start AS weekStart FROM potw_problems ORDER BY week_start ASC');
  return rows.map((r) => r.weekStart);
}
async function insertPotwSubmission(username, problemId, answer, correct, xpEarned) {
  const info = await run(
    'INSERT INTO potw_submissions (username, problem_id, answer, correct, xp_earned) VALUES (?, ?, ?, ?, ?)',
    [username, problemId, answer, correct ? 1 : 0, xpEarned]
  );
  return getOne('SELECT * FROM potw_submissions WHERE id = ?', [Number(info.lastInsertRowid)]);
}
async function getPotwSubmission(username, problemId) {
  return (await getOne('SELECT * FROM potw_submissions WHERE username = ? AND problem_id = ?', [username, problemId])) || null;
}
// All-time board: total XP DESC, ties broken by earliest first
// correct submission (early solvers outrank late ones on equal XP).
async function getPotwLeaderboard(limit) {
  const n = Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)));
  return getAll(
    `SELECT username,
            SUM(xp_earned) AS totalXp,
            SUM(correct) AS problemsCorrect,
            MIN(CASE WHEN correct = 1 THEN submitted_at END) AS firstCorrectAt
     FROM potw_submissions
     GROUP BY username
     ORDER BY totalXp DESC, firstCorrectAt ASC NULLS LAST
     LIMIT ?`,
    [n]
  );
}
// This week's board: correct first (10 XP), then earliest submission.
async function getPotwWeekLeaderboard(problemId, limit) {
  const n = Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)));
  return getAll(
    `SELECT username, xp_earned AS xpEarned, correct, submitted_at AS submittedAt
     FROM potw_submissions
     WHERE problem_id = ?
     ORDER BY xpEarned DESC, submittedAt ASC
     LIMIT ?`,
    [problemId, n]
  );
}
async function getUserPotwXp(username) {
  const row = await getOne(
    'SELECT COALESCE(SUM(xp_earned), 0) AS totalXp, COALESCE(SUM(correct), 0) AS problemsCorrect FROM potw_submissions WHERE username = ?',
    [username]
  );
  return {
    totalXp: Number((row && row.totalXp) || 0),
    problemsCorrect: Number((row && row.problemsCorrect) || 0),
  };
}
// The student's all-time rank (1-based), even outside the top 20:
// 1 + the number of students strictly ahead on total XP, or tied on
// XP with an earlier first correct submission. Null when the student
// has never submitted a weekly problem.
async function getPotwUserRank(username) {
  const mine = await getOne(
    `SELECT COUNT(*) AS submissions,
            COALESCE(SUM(xp_earned), 0) AS totalXp,
            COALESCE(SUM(correct), 0) AS problemsCorrect,
            MIN(CASE WHEN correct = 1 THEN submitted_at END) AS firstCorrectAt
     FROM potw_submissions WHERE username = ?`,
    [username]
  );
  if (!mine || Number(mine.submissions) === 0) return null;
  const totalXp = Number(mine.totalXp);
  const firstCorrectAt = mine.firstCorrectAt || null;
  const ahead = await getOne(
    `SELECT COUNT(*) AS n FROM (
       SELECT username FROM potw_submissions GROUP BY username
       HAVING SUM(xp_earned) > ?
          OR (SUM(xp_earned) = ? AND ? IS NOT NULL
              AND MIN(CASE WHEN correct = 1 THEN submitted_at END) IS NOT NULL
              AND MIN(CASE WHEN correct = 1 THEN submitted_at END) < ?)
     )`,
    [totalXp, totalXp, firstCorrectAt, firstCorrectAt]
  );
  return {
    rank: Number((ahead && ahead.n) || 0) + 1,
    totalXp,
    problemsCorrect: Number(mine.problemsCorrect),
  };
}

// ---- Problem of the Week champions (Dec 7, 2026) ----
// One champion per calendar year, crowned by the organizer only, never
// automatic. A year counts by the week_start year of its problems.
// Top student for a year: total XP DESC, ties broken by earliest first
// correct submission. weeks is the number of weekly problems the
// student answered correctly that year.
async function getPotwYearTop(year) {
  const row = await getOne(
    `SELECT s.username,
            SUM(s.xp_earned) AS totalXp,
            SUM(s.correct) AS weeks,
            MIN(CASE WHEN s.correct = 1 THEN s.submitted_at END) AS firstCorrectAt
     FROM potw_submissions s
     JOIN potw_problems p ON p.id = s.problem_id
     WHERE substr(p.week_start, 1, 4) = ?
     GROUP BY s.username
     ORDER BY totalXp DESC, firstCorrectAt ASC NULLS LAST
     LIMIT 1`,
    [String(year)]
  );
  if (!row) return null;
  return {
    username: row.username,
    totalXp: Number(row.totalXp),
    weeks: Number(row.weeks),
  };
}
// Top students for a calendar year, same ordering as getPotwYearTop.
async function getPotwYearLeaders(year, limit) {
  const n = Math.max(1, Math.min(100, Math.floor(Number(limit) || 10)));
  const rows = await getAll(
    `SELECT s.username,
            SUM(s.xp_earned) AS totalXp,
            SUM(s.correct) AS weeks,
            MIN(CASE WHEN s.correct = 1 THEN s.submitted_at END) AS firstCorrectAt
     FROM potw_submissions s
     JOIN potw_problems p ON p.id = s.problem_id
     WHERE substr(p.week_start, 1, 4) = ?
     GROUP BY s.username
     ORDER BY totalXp DESC, firstCorrectAt ASC NULLS LAST
     LIMIT ?`,
    [String(year), n]
  );
  return rows.map((r) => ({
    username: r.username,
    totalXp: Number(r.totalXp),
    weeks: Number(r.weeks),
  }));
}
// Top students for the current calendar year (Chicago "today", so the
// year flips on the same clock the weekly rotation uses).
async function getPotwCurrentYearLeaders(limit) {
  const year = schedule.today().slice(0, 4);
  return getPotwYearLeaders(year, limit);
}
async function getPotwPublishedChampions() {
  const rows = await getAll(
    `SELECT year, username, total_xp AS totalXp, published_at AS publishedAt
     FROM potw_champions WHERE published = 1 ORDER BY year DESC`
  );
  return rows.map((r) => ({
    year: r.year,
    username: r.username,
    totalXp: Number(r.totalXp),
    publishedAt: r.publishedAt,
  }));
}
// Publish (or replace) the champion row for a year. Crowning is an
// organizer action only; this helper only writes the row.
async function upsertPotwChampion(year, username, totalXp) {
  await run(
    `INSERT INTO potw_champions (year, username, total_xp, published) VALUES (?, ?, ?, 1)
     ON CONFLICT(year) DO UPDATE SET username = excluded.username, total_xp = excluded.total_xp, published = 1, published_at = datetime('now')`,
    [String(year), username, totalXp]
  );
  return getOne('SELECT * FROM potw_champions WHERE year = ?', [String(year)]);
}
// The latest published championship for a user, if any.
async function getPotwChampionForUser(username) {
  const row = await getOne(
    `SELECT year, username, total_xp AS totalXp, published_at AS publishedAt
     FROM potw_champions WHERE username = ? AND published = 1 ORDER BY year DESC LIMIT 1`,
    [username]
  );
  if (!row) return null;
  return {
    year: row.year,
    username: row.username,
    totalXp: Number(row.totalXp),
    publishedAt: row.publishedAt,
  };
}

// ---- Detailed Score Report purchases (contest $4.99 per report; Dec 2026) ----
// One purchase covers ONE test (one contest attempt or one mock
// attempt). report_key is 'contest-2027-02-20' or
// 'mock-d1-m1-2027-02-a42'. Recorded ONLY by the Stripe webhook.
// Mock reports are included free with the mock test and never need a
// row here; the contest flow is the only writer.
async function recordReportPurchase(signupId, username, reportKey, stripePaymentLink) {
  await run(
    `INSERT INTO report_purchases (signup_id, username, report_key, stripe_payment_link)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(username, report_key) DO UPDATE SET status = 'purchased', purchased_at = datetime('now')`,
    [signupId || null, username, reportKey, stripePaymentLink || '']
  );
  return findReportPurchase(username, reportKey);
}
async function findReportPurchase(username, reportKey) {
  return (await getOne('SELECT * FROM report_purchases WHERE username = ? AND report_key = ?', [username, reportKey])) || null;
}
async function hasReportPurchase(username, reportKey) {
  const row = await findReportPurchase(username, reportKey);
  return !!(row && row.status === 'purchased');
}

// Per-question answer times (first time each question was answered),
// recorded by the answers endpoints so score reports can show real
// per-question durations. Only sets timestamps for questions that do
// not have one yet; changing an answer does not move its timestamp.
async function updateSessionAnswerTimes(sessionId, timesJson) {
  await run('UPDATE test_sessions SET answer_times_json = ? WHERE id = ?', [timesJson, sessionId]);
}
async function updateMockSessionAnswerTimes(sessionId, timesJson) {
  await run('UPDATE mock_sessions SET answer_times_json = ? WHERE id = ?', [timesJson, sessionId]);
}

// All submitted contest sessions in one division (for report rank,
// percentile and division averages). answers_json is included so the
// per-topic division averages are computed from real answers.
async function getSubmittedContestSessions(division) {
  return getAll(
    `SELECT t.id, t.score, t.elapsed_seconds AS elapsedSeconds, t.answers_json AS answersJson
     FROM test_sessions t
     JOIN users s ON s.id = t.signup_id
     WHERE t.submitted_at IS NOT NULL
       AND (s.division = ? OR (s.division IS NULL AND
            CASE WHEN s.grade <= 5 THEN 'division-1' ELSE 'division-2' END = ?))`,
    [division, division]
  );
}
// All submitted sessions for one mock test + version (same purpose).
async function getSubmittedMockSessions(mockTestId, version) {
  return getAll(
    `SELECT id, username, score, elapsed_seconds AS elapsedSeconds, answers_json AS answersJson
     FROM mock_sessions WHERE mock_test_id = ? AND version = ? AND submitted_at IS NOT NULL`,
    [mockTestId, version]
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
  createUser,
  findUserById,
  findUserByUsername,
  registerForContest,
  isRegisteredForContest,
  getContestEntries,
  countEntriesByGrade,
  countEntriesByDivision,
  removeFromContest,
  deleteUserAccount,
  setGradeVerified,
  setAuditFlagged,
  getEntryVerification,
  createEmailToken,
  consumeEmailToken,
  upsertReminder,
  getActiveReminders,
  getReminderStats,
  reminderAlreadySent,
  markReminderSent,
  createReminderUnsubscribeToken,
  unsubscribeReminder,
  setParentEmailConfirmed,
  setPasswordHash,
  findUserByParentEmail,
  countProblems,
  getProblemsByDivision,
  getAllProblems,
  upsertProblem,
  deleteProblem,
  getCurrentMockVersion,
  versionLabel,
  versionMonth,
  DEFAULT_MOCK_VERSION,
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
  findShopPurchase,
  hasShopPurchase,
  getShopPurchasesByUsername,
  recordShopPurchase,
  hasBundlePurchase,
  hasBundlePurchaseVersion,
  mockAccessExpiry,
  mockAccessExpiryForVersion,
  mockBundleExpiry,
  mockBundleExpiryForVersion,
  mockPurchaseVersion,
  getOwnedMockVersions,
  getOwnedBundleVersions,
  ownsMockTest,
  ownsMockTestVersion,
  getOwnedMockTestIds,
  findMockSession,
  findMockSessionById,
  createMockSession,
  updateMockSessionAnswers,
  updateMockSessionAnswersAndFlags,
  submitMockSession,
  getMockAttempts,
  recordReportPurchase,
  findReportPurchase,
  hasReportPurchase,
  updateSessionAnswerTimes,
  updateMockSessionAnswerTimes,
  getSubmittedContestSessions,
  getSubmittedMockSessions,
  findSessionBySignup,
  createTestSession,
  updateSessionAnswers,
  updateSessionAnswersAndFlags,
  submitSession,
  disqualifySession,
  countCheatEvents,
  logCheatEvent,
  getPotwProblemForWeek,
  getPotwProblemById,
  getPotwProblemWeeks,
  insertPotwSubmission,
  getPotwSubmission,
  getPotwLeaderboard,
  getPotwWeekLeaderboard,
  getUserPotwXp,
  getPotwUserRank,
  getPotwYearTop,
  getPotwYearLeaders,
  getPotwCurrentYearLeaders,
  getPotwPublishedChampions,
  upsertPotwChampion,
  getPotwChampionForUser,
  getSession,
  setSession,
  touchSession,
  destroySession,
  clearExpiredSessions,
};
{ sql: 'DELETE FROM potw_submissions WHERE username = ?', args: 
