// End-to-end local unsubscribe test. Uses a temp DB and capture mail
// only: no real email is sent and no live database is touched.
// Run: node scripts/test-email-unsubscribe.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createClient } = require('@libsql/client');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'primi-unsubscribe-'));
const dbPath = path.join(tmp, 'test.db');
const port = 18765;
process.env.DB_PATH = dbPath;
process.env.PORT = String(port);
process.env.BASE_URL = 'https://primimath.com';
delete process.env.TEST_SITE_MODE;
delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.SENDGRID_API_KEY;
delete process.env.GMAIL_USER;
delete process.env.GMAIL_APP_PASSWORD;
delete process.env.EMAIL_CAPTURE_FILE;

async function waitForServer(child) {
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) throw new Error('server exited early: ' + child.exitCode);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/reminders/unsubscribe?token=invalid-token`);
      if (r.status === 400) return r;
    } catch (_) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('server did not start');
}

(async () => {
  // Pre-seed a legacy reminder unsubscribe before boot so the
  // email_suppressions backfill migration is exercised.
  const seed = createClient({ url: 'file:' + dbPath });
  await seed.execute(`CREATE TABLE contest_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, division TEXT,
    unsubscribe_token_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    reg_reminder_sent_at TEXT, contest_week_reminder_sent_at TEXT, unsubscribed_at TEXT)`);
  await seed.execute({
    sql: "INSERT INTO contest_reminders (email, division, unsubscribed_at) VALUES (?, 'division-1', datetime('now'))",
    args: ['legacy@example.com'],
  });
  seed.close();

  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d; });
  child.stderr.on('data', (d) => { serverLog += d; });
  try {
    const invalid = await waitForServer(child);
    const invalidBody = await invalid.text();
    assert(invalidBody.includes('That unsubscribe link is not valid.'));
    assert(invalidBody.includes('contest emails'));
    console.log('ok invalid token page is clear');

    const db = require('../db');
    const email = require('../lib/email');
    await db.ensureReady();
    assert.strictEqual(await db.isContestEmailSuppressed('legacy@example.com'), true);
    console.log('ok legacy reminder unsubscribe backfilled to suppression');

    const contest = '2027-02-27';
    const both = await db.createUser('Both Sample', 6, 'division-1', 'both@example.com', '2014-01-01', 'Sample', 'USA', 'TX', 'both_sample', 'hash');
    const registeredOnly = await db.createUser('Registered Sample', 7, 'division-2', 'registered@example.com', '2013-01-01', 'Sample', 'USA', 'TX', 'registered_sample', 'hash');
    const legacy = await db.createUser('Legacy Sample', 6, 'division-1', 'legacy@example.com', '2014-01-01', 'Sample', 'USA', 'TX', 'legacy_sample', 'hash');
    await db.registerForContest(both.id, contest);
    await db.registerForContest(registeredOnly.id, contest);
    await db.registerForContest(legacy.id, contest);
    await db.upsertReminder('both@example.com', 'division-1');
    await db.upsertReminder('reminder@example.com', 'division-2');

    let active = (await db.getActiveReminders()).map((r) => r.email);
    let registered = (await db.getRegisteredParentEmails(contest)).map((r) => r.email);
    assert(active.includes('both@example.com') && active.includes('reminder@example.com'));
    assert(registered.includes('both@example.com') && registered.includes('registered@example.com'));
    assert(!registered.includes('legacy@example.com'), 'legacy suppressed parent excluded from results');
    console.log('ok initial reminder/results recipient lists');

    // Registered-only parent gets a working token and unsubscribe link.
    const registeredToken = await db.createReminderUnsubscribeToken('registered@example.com');
    const results = email.resultsEmail({
      contestDateLong: 'Saturday, February 27, 2027',
      nextContestDateLong: 'Saturday, May 15, 2027',
      divisions: [{ label: 'Division 1 (grades 4 to 6)', top3: [{ place: 1, username: 'primekid', grade: 6 }] }],
      raffleWinner: 'raffle_kid (grade 5)',
      unsubscribeUrl: 'https://primimath.com/api/reminders/unsubscribe?token=' + registeredToken,
    });
    assert(results.text.includes(registeredToken) && results.html.includes(registeredToken));
    assert(results.html.includes('Division 1 (grades 4 to 6) podium'));
    assert(results.html.includes('Prizes, XP, and certificates'));
    let click = await fetch(`http://127.0.0.1:${port}/api/reminders/unsubscribe?token=${registeredToken}`);
    assert.strictEqual(click.status, 200);
    assert((await click.text()).includes('contest emails'));
    click = await fetch(`http://127.0.0.1:${port}/api/reminders/unsubscribe?token=${registeredToken}`);
    assert.strictEqual(click.status, 200, 'used valid link is idempotent');
    registered = (await db.getRegisteredParentEmails(contest)).map((r) => r.email);
    assert(!registered.includes('registered@example.com'));
    console.log('ok registered-only unsubscribe works and used link stays clear');

    // Parent who is both registered and subscribed: one click stops both.
    const bothToken = await db.createReminderUnsubscribeToken('both@example.com');
    const reminder = email.reminderEmail({
      type: 'contest-week', divisionLabel: 'Division 1 (grades 4 to 6)',
      contestDateLong: 'Saturday, February 27, 2027',
      nextContestDateLong: 'Saturday, May 15, 2027',
      registrationOpensLong: 'Sunday, February 28, 2027',
      unsubscribeUrl: 'https://primimath.com/api/reminders/unsubscribe?token=' + bothToken,
    });
    assert(reminder.text.includes('contest emails'));
    click = await fetch(`http://127.0.0.1:${port}/api/reminders/unsubscribe?token=${bothToken}`);
    assert.strictEqual(click.status, 200);
    active = (await db.getActiveReminders()).map((r) => r.email);
    registered = (await db.getRegisteredParentEmails(contest)).map((r) => r.email);
    assert(!active.includes('both@example.com'), 'both excluded from reminders');
    assert(!registered.includes('both@example.com'), 'both excluded from results');
    assert(active.includes('reminder@example.com'));
    console.log('ok both registered+subscriber excluded from reminder and results');

    // Transactional mail is not suppressed: builders + capture send.
    email.clearOutbox();
    const transactional = [
      email.parentConfirmationEmail({ studentName: 'Both Sample', confirmUrl: 'https://primimath.com/confirm?token=sample' }),
      email.registrationDetailsEmail({ studentName: 'Both Sample', grade: 6, divisionLabel: 'Division 1 (grades 4 to 6)', username: 'both_sample', contestDate: contest, contestDateLong: 'Saturday, February 27, 2027' }),
      email.forgotUsernameEmail({ studentName: 'Both Sample', username: 'both_sample' }),
      email.passwordResetEmail({ studentName: 'Both Sample', resetUrl: 'https://primimath.com/reset?token=sample' }),
      email.bundlePurchaseEmail({ studentName: 'Both Sample', username: 'both_sample', bundleName: 'Starter Bundle', priceLabel: '$9.99', includes: ['2 mock tests'] }),
    ];
    for (const built of transactional) {
      assert(!built.html.includes('NaN') && !built.html.includes('undefined'), built.subject);
      const sent = await email.sendMail({ to: 'both@example.com', ...built });
      assert.strictEqual(sent.captured, true);
    }
    assert.strictEqual(email.getOutbox().length, 5);
    console.log('ok transactional confirmation/registration/username/password/bundle still allowed');

    // Re-subscribe through the real endpoint reactivates both lists.
    const resub = await fetch(`http://127.0.0.1:${port}/api/reminders/subscribe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'both@example.com', division: 'division-1' }),
    });
    assert.strictEqual(resub.status, 200);
    assert.strictEqual(await db.isContestEmailSuppressed('both@example.com'), false);
    active = (await db.getActiveReminders()).map((r) => r.email);
    registered = (await db.getRegisteredParentEmails(contest)).map((r) => r.email);
    assert(active.includes('both@example.com') && registered.includes('both@example.com'));
    console.log('ok re-subscribe reactivates reminder and results eligibility');

    console.log('test-email-unsubscribe: all checks passed');
  } catch (e) {
    console.error(serverLog.slice(-4000));
    throw e;
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
