// Anderson picks 1/3/7 email test: builders, recipients, suppression,
// once guards. Temp DB only, no real email, no live database.
// Run: node scripts/test-email-137.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'primi-email137-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.BASE_URL = 'https://primimath.com';
delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;

const email = require('../lib/email');
const db = require('../db');

const CONTEST = '2027-02-27';
const LONG = 'Saturday, February 27, 2027';
const NEXT = 'Saturday, May 15, 2027';
const UNSUB = 'https://primimath.com/api/reminders/unsubscribe?token=sample';

function checkBuilder(name, built, must, mustNot) {
  assert(built.subject && built.text && built.html, name + ' shape');
  for (const m of must) {
    assert(built.text.includes(m) || built.html.includes(m), name + ' missing: ' + m);
  }
  for (const m of mustNot || []) {
    assert(!built.text.includes(m) && !built.html.includes(m), name + ' must not contain: ' + m);
  }
  assert(!/NaN|undefined/.test(built.text + built.html), name + ' NaN/undefined');
  assert(!/[\u2013\u2014]/.test(built.text), name + ' em/en dash in text');
}

(async () => {
  // ---- builders ----
  checkBuilder('contest-day', email.contestDayEmail({
    studentName: 'Sample Student', username: 'sample_student',
    divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: LONG, unsubscribeUrl: UNSUB,
  }), ['12:00 PM to 8:00 PM CT', 'portal.html', 'No calculators', 'scratch', 'Unsubscribe']);
  for (const place of [1, 2, 3]) {
    checkBuilder('prize-' + place, email.prizeWinnerEmail({
      studentName: 'Sample Student', username: 'sample_student', grade: 6,
      divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: LONG, place, isRaffle: false,
    }), ['Amazon gift card', 'XP worth', 'never send gift card', 'help@primimath.com'], ['Unsubscribe']);
  }
  checkBuilder('prize-1-sponsors', email.prizeWinnerEmail({
    studentName: 'Sample Student', username: 'sample_student', grade: 6,
    divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: LONG, place: 1, isRaffle: true,
  }), ['$50 Amazon', '180 XP worth $8.97', '$25 AoPS coupon', 'Brilliant Premium worth $180', 'Raffle prize']);
  checkBuilder('prize-raffle-only', email.prizeWinnerEmail({
    studentName: 'Sample Student', username: 'sample_student', grade: 6,
    divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: LONG, place: null, isRaffle: true,
  }), ['raffle', 'drill pack worth $4.99'], ['Unsubscribe', 'Amazon gift card']);
  checkBuilder('certificate', email.certificateReadyEmail({
    studentName: 'Sample Student', username: 'sample_student', grade: 6,
    divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: LONG, nextContestDateLong: NEXT,
    place: null, certificateType: 'participant', unsubscribeUrl: UNSUB,
  }), ['Participation certificate', 'certificate.html', 'results.html', NEXT, 'Unsubscribe']);
  checkBuilder('certificate-gold', email.certificateReadyEmail({
    studentName: 'Sample Student', username: 'sample_student', grade: 6,
    divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: LONG, nextContestDateLong: NEXT,
    place: 1, certificateType: 'gold', unsubscribeUrl: UNSUB,
  }), ['1st place', 'Gold certificate']);

  // ---- recipients + suppression ----
  await db.ensureReady();
  const mk = async (name, grade, parent, username) => {
    const u = await db.createUser(name, grade, null, parent, '', '', 'USA', 'TX', username, 'hash');
    await db.registerForContest(u.id, CONTEST);
    return u;
  };
  const a = await mk('Student A', 6, 'a@example.com', 'student_a');
  const b = await mk('Student B', 8, 'b@example.com', 'student_b');
  const c = await mk('Student C', 5, 'c@example.com', 'student_c');
  // B submitted, A and C did not. Insert minimal submitted session for B.
  const cols = await db.getAll("PRAGMA table_info(test_sessions)");
  assert(cols.length > 0, 'test_sessions exists');
  await db.getAll('SELECT 1'); // db warm
  // Use raw insert through a second client on the same temp file.
  const { createClient } = require('@libsql/client');
  const raw = createClient({ url: 'file:' + process.env.DB_PATH });
  const notNull = cols.filter((x) => x.notnull && x.dflt_value == null && x.pk === 0).map((x) => x.name);
  const values = {};
  for (const name of notNull) {
    values[name] = /id$/.test(name) ? b.id : /at$|date|time/.test(name) ? '2027-02-27T18:00:00.000Z' : /json/.test(name) ? '{}' : 0;
  }
  values.signup_id = b.id;
  values.submitted_at = '2027-02-27T18:30:00.000Z';
  const names = Object.keys(values);
  await raw.execute({
    sql: `INSERT INTO test_sessions (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`,
    args: names.map((n) => values[n]),
  });
  raw.close();

  let students = await db.getContestEmailStudents(CONTEST);
  assert.strictEqual(students.length, 3, 'contest-day recipients = all registered');
  students = await db.getContestEmailStudents(CONTEST, { submittedOnly: true });
  assert.deepStrictEqual(students.map((s) => s.username), ['student_b'], 'certificate recipients = submitted only');

  // Suppress A via unsubscribe token.
  const token = await db.createReminderUnsubscribeToken('a@example.com');
  const unsub = await db.unsubscribeReminder(token);
  assert(unsub && unsub.email === 'a@example.com', 'unsubscribe works');
  students = await db.getContestEmailStudents(CONTEST);
  assert(!students.some((s) => s.username === 'student_a'), 'suppressed excluded from contest-day');
  students = await db.getContestEmailStudents(CONTEST, { honorSuppression: false });
  assert(students.some((s) => s.username === 'student_a'), 'prize (transactional) ignores suppression');
  assert.strictEqual(await db.isContestEmailSuppressed('a@example.com'), true);

  // ---- once guards ----
  for (const type of ['contest-day', 'prize-winner', 'certificate']) {
    assert.strictEqual(await db.reminderAlreadySent(type), false, type + ' not sent yet');
    await db.upsertReminder('guard@example.com', null);
    await db.markReminderSent('guard@example.com', type);
    assert.strictEqual(await db.reminderAlreadySent(type), true, type + ' guard trips after mark');
  }
  const stats = await db.getReminderStats();
  assert(stats.contestDaySent && stats.prizeWinnerSent && stats.certificateSent, 'stats report sent flags');

  console.log('test-email-137: all checks passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
