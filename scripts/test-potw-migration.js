// test-potw-migration.js — regression test for the Dec 18, 2026
// one-time POTW Week 2-5 seed-text migration and the Dec 19, 2026
// January-launch shift in db.js.
//
// A throwaway database is pre-filled with stale Week 2-5 rows on
// their old December/Jan 4 dates, whose stored correct_answer
// deliberately differs from the seed files. Booting
// (db.ensureReady) must move them to Jan 4, Jan 11, Jan 18, and
// Jan 25, 2027, copy the corrected title, image, prompt, options
// and solution from scripts/seed-potw-week-*.js, preserve every
// stored answer, insert any missing row, move sponsor claims with
// their weeks, and set both one-time markers. A second boot must
// then leave a later organizer edit untouched.
//
// Usage: node scripts/test-potw-migration.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const MARKER = 'potw_seed_text_20261218';
const LAUNCH_MARKER = 'potw_january_launch_20261219';
const OLD_WEEK_BY_LAUNCH_WEEK = {
  '2027-01-04': '2026-12-14',
  '2027-01-11': '2026-12-21',
  '2027-01-18': '2026-12-28',
  '2027-01-25': '2027-01-04',
};
const seedProblems = [2, 3, 4, 5].flatMap(
  (week) => require(path.join(root, 'scripts', 'seed-potw-week-' + week)).PROBLEMS
);
assert.equal(seedProblems.length, 8, 'expected 8 Week 2-5 seed rows');

function boot(dbPath) {
  const result = spawnSync(
    process.execPath,
    ['-e', "require('./db').ensureReady().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); })"],
    {
      cwd: root,
      env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '' },
      encoding: 'utf8',
      timeout: 120000,
    }
  );
  assert.equal(result.status, 0, 'boot failed:\n' + result.stdout + result.stderr);
  return result.stdout + result.stderr;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'potw-migration-'));
  const dbPath = path.join(dir, 'test.db');
  const { createClient } = require('@libsql/client');
  const client = createClient({ url: 'file:' + dbPath });
  try {
    // Pre-migration shape: settings + per-division potw_problems with
    // stale text. The last seed row is left out entirely so the
    // migration has to insert it. Stored answers are flipped away
    // from the seed answer on purpose.
    await client.execute('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
    await client.execute(`CREATE TABLE potw_problems (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_start TEXT NOT NULL,
      division TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_answer TEXT NOT NULL,
      solution TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (week_start, division)
    )`);
    await client.execute(`CREATE TABLE potw_sponsors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_start TEXT NOT NULL,
      display_name TEXT NOT NULL,
      email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      stripe_session_id TEXT,
      needs_attention INTEGER NOT NULL DEFAULT 0,
      attention_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      paid_at TEXT,
      paid_order INTEGER
    )`);
    for (const oldWeek of Object.values(OLD_WEEK_BY_LAUNCH_WEEK)) {
      await client.execute({
        sql: "INSERT INTO potw_sponsors (week_start, display_name, email, status) VALUES (?, 'Launch Sponsor', 'sponsor@example.com', 'paid')",
        args: [oldWeek],
      });
    }
    const storedAnswers = new Map();
    for (const p of seedProblems.slice(0, -1)) {
      const flipped = p.correctAnswer === 'A' ? 'B' : 'A';
      storedAnswers.set(p.weekStart + '|' + p.division, flipped);
      await client.execute({
        sql: 'INSERT INTO potw_problems (week_start, division, title, image, prompt, options_json, correct_answer, solution) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        args: [OLD_WEEK_BY_LAUNCH_WEEK[p.weekStart], p.division, 'Stale title', '/stale.png', 'Stale prompt ?? / old text', '["1","2"]', flipped, 'Stale solution'],
      });
    }
    client.close();

    const firstBoot = boot(dbPath);
    assert.match(firstBoot, /Moved Problem of the Week launch to January 2027/);
    assert.match(firstBoot, /Updated POTW Weeks 2-5 to the corrected seed text/);

    const check = createClient({ url: 'file:' + dbPath });
    try {
      const marker = await check.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: [MARKER],
      });
      assert.equal(marker.rows.length, 1, 'one-time marker was not set');
      const launchMarker = await check.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: [LAUNCH_MARKER],
      });
      assert.equal(launchMarker.rows.length, 1, 'January launch marker was not set');
      const oldRows = await check.execute(
        "SELECT week_start FROM potw_problems WHERE week_start IN ('2026-12-14', '2026-12-21', '2026-12-28')"
      );
      assert.equal(oldRows.rows.length, 0, 'December POTW rows must move to January');
      const sponsorWeeks = await check.execute('SELECT week_start FROM potw_sponsors ORDER BY week_start');
      assert.deepEqual(
        sponsorWeeks.rows.map((row) => row.week_start),
        ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'],
        'sponsor claims must move with their weeks'
      );
      for (const p of seedProblems) {
        const rows = await check.execute({
          sql: 'SELECT * FROM potw_problems WHERE week_start = ? AND division = ?',
          args: [p.weekStart, p.division],
        });
        assert.equal(rows.rows.length, 1, 'missing row ' + p.weekStart + ' ' + p.division);
        const row = rows.rows[0];
        assert.equal(row.title, p.title || '', 'title not updated for ' + p.weekStart);
        assert.equal(row.image, p.image || '', 'image not updated for ' + p.weekStart);
        assert.equal(row.prompt, p.prompt, 'prompt not updated for ' + p.weekStart);
        assert.equal(row.options_json, JSON.stringify(p.options), 'options not updated for ' + p.weekStart);
        assert.equal(row.solution, p.solution, 'solution not updated for ' + p.weekStart);
        const expectedAnswer = storedAnswers.get(p.weekStart + '|' + p.division) || p.correctAnswer;
        assert.equal(
          row.correct_answer,
          expectedAnswer,
          'stored answer must be preserved for ' + p.weekStart + ' ' + p.division
        );
      }
      // A later organizer edit must survive the next boot: the
      // migration is one-time, guarded by the marker.
      await check.execute({
        sql: "UPDATE potw_problems SET prompt = 'Organizer edit after migration' WHERE week_start = ? AND division = ?",
        args: [seedProblems[0].weekStart, seedProblems[0].division],
      });
    } finally {
      check.close();
    }

    const secondBoot = boot(dbPath);
    assert.doesNotMatch(secondBoot, /Updated POTW Weeks 2-5/);
    const verify = createClient({ url: 'file:' + dbPath });
    try {
      const rows = await verify.execute({
        sql: 'SELECT prompt FROM potw_problems WHERE week_start = ? AND division = ?',
        args: [seedProblems[0].weekStart, seedProblems[0].division],
      });
      assert.equal(rows.rows[0].prompt, 'Organizer edit after migration');
    } finally {
      verify.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('POTW migration tests passed (January launch shift, text updated, answers preserved, markers one-time).');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
