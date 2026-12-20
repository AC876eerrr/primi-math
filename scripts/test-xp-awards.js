// XP earning ledger tests: registration 20 XP once per student per
// contest (including backfill for existing registrants), placement
// 180/120/60 XP once per student per contest with exact ties sharing
// the place, prize-disqualified excluded, spendable balance includes
// contest XP, and the POTW puzzle-year seed loader preserves existing
// rows while inserting future weeks. Also checks the XP Shop and
// Scoring pages and that no 2nd/3rd free mock prize copy remains.
//
// Usage: node scripts/test-xp-awards.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-awards-'));
const dbPath = path.join(dir, 'test.db');
process.env.DB_PATH = dbPath;
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';

async function main() {
  // Pre-existing February 2027 registrant, created before the award
  // existed. Boot backfill must grant the 20 XP exactly once.
  const { createClient } = require('@libsql/client');
  const pre = createClient({ url: 'file:' + dbPath });
  await pre.execute(`CREATE TABLE users (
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
    xp_spent INTEGER NOT NULL DEFAULT 0,
    unlocked_themes TEXT NOT NULL DEFAULT '[]',
    active_theme TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  await pre.execute(`CREATE TABLE contest_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    contest_key TEXT NOT NULL,
    grade_verified INTEGER NOT NULL DEFAULT 0,
    audit_flagged INTEGER NOT NULL DEFAULT 0,
    grade_proof_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, contest_key)
  )`);
  await pre.execute(
    "INSERT INTO users (username, password_hash, student_name, grade, division) VALUES ('existing_kid', 'x', 'Existing Kid', 5, 'division-1')"
  );
  await pre.execute(
    "INSERT INTO contest_entries (user_id, contest_key) VALUES (1, '2027-02-20')"
  );
  pre.close();

  const db = require('../db');
  await db.ensureReady();

  let profile = await db.getXpProfile('existing_kid');
  assert.equal(profile.contestXp, 20, 'backfill grants existing registrant 20 XP');
  assert.equal(profile.spendableXp, 20, 'backfill XP is spendable');

  // Re-registering for the same contest never double-awards.
  await db.registerForContest(1, '2027-02-20');
  await db.registerForContest(1, '2027-02-20');
  profile = await db.getXpProfile('existing_kid');
  assert.equal(profile.contestXp, 20, 're-register does not double-award');

  // A later contest earns another 20 XP.
  await db.registerForContest(1, '2027-05-15');
  profile = await db.getXpProfile('existing_kid');
  assert.equal(profile.contestXp, 40, 'second contest earns another 20 XP');

  // Contest XP is spendable through the atomic spend path.
  assert.equal(await db.spendXp('existing_kid', 15), true, 'spend 15 of 40');
  assert.equal(await db.spendXp('existing_kid', 120), false, 'cannot overspend');
  profile = await db.getXpProfile('existing_kid');
  assert.equal(profile.spendableXp, 25, 'spendable after theme spend');
  assert.equal(profile.lifetimeXp, 40, 'lifetime keeps contest XP');

  // Placement: exact tie at 1st shares 180 XP, next place is 3rd at
  // 60 XP, a prize-disqualified entry gets nothing, republish is a
  // no-op.
  async function makeUser(username, grade) {
    return db.createUser(
      username, grade, db.divisionForGrade(grade),
      'parent@example.com', '2016-01-01', 'Test School', 'USA', 'TX',
      username, 'x'
    );
  }
  const tieA = await makeUser('tie_a', 5);
  const tieB = await makeUser('tie_b', 6);
  const third = await makeUser('third_kid', 5);
  const dq = await makeUser('dq_kid', 5);
  const second2 = await makeUser('second_d2', 7);
  const divisions = [
    {
      id: 'division-1',
      top3: [
        { signupId: tieA.id, username: 'tie_a', place: 1, prizeEligible: true },
        { signupId: tieB.id, username: 'tie_b', place: 1, prizeEligible: true },
        { signupId: dq.id, username: 'dq_kid', place: 2, prizeEligible: false, prizeDisqualified: 1 },
        { signupId: third.id, username: 'third_kid', place: 3, prizeEligible: true },
      ],
    },
    {
      id: 'division-2',
      top3: [
        { signupId: second2.id, username: 'second_d2', place: 2, prizeEligible: true },
      ],
    },
  ];
  const first = await db.awardContestPlacementXp('2027-02-20', divisions);
  assert.equal(first.awarded.length, 4, 'four placement awards');
  assert.equal(first.alreadyAwarded.length, 0, 'none already awarded first time');
  const second = await db.awardContestPlacementXp('2027-02-20', divisions);
  assert.equal(second.awarded.length, 0, 'republish awards nothing new');
  assert.equal(second.alreadyAwarded.length, 4, 'republish sees existing awards');
  assert.equal((await db.getXpProfile('tie_a')).contestXp, 180, 'tie 1st gets 180');
  assert.equal((await db.getXpProfile('tie_b')).contestXp, 180, 'tie 1st shares 180');
  assert.equal((await db.getXpProfile('third_kid')).contestXp, 60, '3rd gets 60');
  assert.equal((await db.getXpProfile('second_d2')).contestXp, 120, '2nd gets 120');
  assert.equal((await db.getXpProfile('dq_kid')).contestXp, 0, 'disqualified gets no XP');
  const awards = await db.getXpAwards('tie_a');
  assert.equal(awards.length, 1, 'award history has one row');
  assert.equal(awards[0].kind, 'contest-placement');

  // POTW puzzle-year seed: existing January row, submission, and
  // sponsor claim are preserved; future weeks insert once.
  const jan = await db.getPotwProblemForWeek('2027-01-04', 'division-1');
  assert(jan, 'January launch row exists after boot');
  await db.insertPotwSubmission('existing_kid', jan.id, jan.correct_answer, true, 10);
  await db.run(
    "INSERT INTO potw_sponsors (week_start, display_name, email, status) VALUES ('2027-01-04', 'Launch Sponsor', 'sponsor@example.com', 'paid')"
  );
  const fixturePath = path.join(dir, 'potw-puzzle-year.json');
  fs.writeFileSync(fixturePath, JSON.stringify({
    problems: [
      {
        weekStart: '2027-01-04', division: 'division-1', title: 'Changed',
        prompt: 'Changed prompt', options: ['1', '2', '3', '4', '5'],
        correctAnswer: 'A', solution: 'Changed solution',
      },
      {
        weekStart: '2028-02-07', division: 'division-1', title: 'Future One',
        prompt: 'Future prompt one', options: ['1', '2', '3', '4', '5'],
        correctAnswer: 'B', solution: 'Future solution one',
      },
      {
        week_start: '2028-02-07', division: 'division-2', title: 'Future Two',
        prompt: 'Future prompt two', options: ['1', '2', '3', '4', '5'],
        correct_answer: 'C', solution: 'Future solution two',
      },
      { weekStart: '2028-02-08', division: 'division-1', prompt: 'Not a Monday' },
      {
        weekStart: '2028-02-14',
        division1: {
          title: 'Numeric Shape', prompt: 'Numeric prompt', answer: 16,
          explanation: 'Numeric explanation', diagramDescription: null,
        },
      },
    ],
  }));
  const seeded = await db.loadPotwPuzzleYearSeed(fixturePath);
  assert.equal(seeded.present, true);
  assert.equal(seeded.inserted, 3, 'three future rows inserted');
  const janAfter = await db.getPotwProblemForWeek('2027-01-04', 'division-1');
  assert.equal(janAfter.id, jan.id, 'January row id preserved');
  assert.equal(janAfter.prompt, jan.prompt, 'January prompt preserved');
  assert.equal(janAfter.correct_answer, jan.correct_answer, 'January answer preserved');
  const sub = await db.getPotwSubmission('existing_kid', jan.id);
  assert(sub && sub.xp_earned === 10, 'submission and XP preserved');
  const sponsor = await db.getOne(
    "SELECT display_name FROM potw_sponsors WHERE week_start = '2027-01-04'"
  );
  assert.equal(sponsor.display_name, 'Launch Sponsor', 'sponsor claim preserved');
  const future = await db.getPotwProblemForWeek('2028-02-07', 'division-2');
  assert(future && future.correct_answer === 'C', 'future row stored with server answer');
  const numeric = await db.getPotwProblemForWeek('2028-02-14', 'division-1');
  const numericOptions = JSON.parse(numeric.options_json);
  assert.equal(numericOptions.length, 5, 'numeric answer gets five options');
  assert.equal(numericOptions['ABCDE'.indexOf(numeric.correct_answer)], '16',
    'generated options point at the numeric answer');
  const again = await db.loadPotwPuzzleYearSeed(fixturePath);
  assert.equal(again.alreadySeeded, true, 'same file version is marker-guarded');

  // Clarity-fix version: a future unsubmitted row updates in place
  // (same id), a future submitted row is preserved exactly, January
  // stays preserved, and sponsor claims by week are untouched.
  const futureOne = await db.getPotwProblemForWeek('2028-02-07', 'division-1');
  await db.insertPotwSubmission('existing_kid', future.id, future.correct_answer, true, 10);
  await db.run(
    "INSERT INTO potw_sponsors (week_start, display_name, email, status) VALUES ('2028-02-07', 'Future Sponsor', 'future@example.com', 'paid')"
  );
  const fixture2Path = path.join(dir, 'potw-puzzle-year-v2.json');
  fs.writeFileSync(fixture2Path, JSON.stringify({
    problems: [
      {
        weekStart: '2027-01-04', division: 'division-1', title: 'Changed',
        prompt: 'Changed prompt', options: ['1', '2', '3', '4', '5'],
        correctAnswer: 'A', solution: 'Changed solution',
      },
      {
        weekStart: '2028-02-07', division: 'division-1', title: 'Future One',
        prompt: 'Clearer future prompt one', options: ['2', '3', '4', '5', '6'],
        correctAnswer: 'C', solution: 'Clearer future solution one',
        image: '/diagrams/potw-d1-w02.svg',
      },
      {
        week_start: '2028-02-07', division: 'division-2', title: 'Future Two',
        prompt: 'Changed submitted prompt', options: ['1', '2', '3', '4', '5'],
        correct_answer: 'A', solution: 'Changed submitted solution',
      },
      {
        weekStart: '2028-02-14',
        division1: {
          title: 'Numeric Shape', prompt: 'Clearer numeric prompt', answer: 16,
          choices: ['12', '14', '16', '18', '20'],
          explanation: 'Numeric explanation', diagramDescription: null,
          image: '/diagrams/potw-d1-w29.svg',
        },
      },
    ],
  }));
  const updatedSeed = await db.loadPotwPuzzleYearSeed(fixture2Path);
  assert.equal(updatedSeed.inserted, 0, 'clarity version inserts nothing new');
  assert.equal(updatedSeed.updated, 2, 'two future unsubmitted rows update');
  const futureOneAfter = await db.getPotwProblemForWeek('2028-02-07', 'division-1');
  assert.equal(futureOneAfter.id, futureOne.id, 'updated row keeps its id');
  assert.equal(futureOneAfter.prompt, 'Clearer future prompt one', 'unsubmitted future prompt updates');
  assert.equal(futureOneAfter.correct_answer, 'C', 'unsubmitted future answer letter updates');
  assert.equal(futureOneAfter.image, '/diagrams/potw-d1-w02.svg', 'unsubmitted future image updates');
  const futureAfter = await db.getPotwProblemForWeek('2028-02-07', 'division-2');
  assert.equal(futureAfter.prompt, 'Future prompt two', 'submitted future prompt preserved');
  assert.equal(futureAfter.correct_answer, 'C', 'submitted future answer preserved');
  const numericAfter = await db.getPotwProblemForWeek('2028-02-14', 'division-1');
  assert.deepEqual(JSON.parse(numericAfter.options_json), ['12', '14', '16', '18', '20'],
    'authored choices replace generated options');
  const janFinal = await db.getPotwProblemForWeek('2027-01-04', 'division-1');
  assert.equal(janFinal.prompt, jan.prompt, 'January prompt still preserved after clarity version');
  const futureSponsor = await db.getOne(
    "SELECT display_name FROM potw_sponsors WHERE week_start = '2028-02-07'"
  );
  assert.equal(futureSponsor.display_name, 'Future Sponsor', 'future sponsor claim preserved');
  const absent = await db.loadPotwPuzzleYearSeed(path.join(dir, 'missing.json'));
  assert.deepEqual(absent, { present: false, inserted: 0, updated: 0, skipped: 0 }, 'absent file is safe');

  // Copy checks.
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  const xpShop = read('public/shop.html');
  const xpRedirect = read('public/xp-shop.html');
  const scoring = read('public/scoring.html');
  const portal = read('public/portal.html');
  for (const text of ['+20 XP', '+10 XP', '+5 XP', '+180 XP', '+120 XP', '+60 XP',
    '15 XP', '60 XP', '120 XP', 'help@primimath.com', 'Sign in', 'Register free']) {
    assert(xpShop.includes(text), 'xp-shop copy: ' + text);
  }
  for (const text of ['Q1-5', '+5', '-2.5', 'Q6-10', '+10', '-5', 'Q11-15', '+15', '-7.5', '+1', '150']) {
    assert(scoring.includes(text), 'scoring copy: ' + text);
  }
  assert(portal.includes('/shop.html#xp-shop') && portal.includes('/scoring.html'), 'portal compact links');
  // Compact cards must show signed out (inside the login area, before
  // the hidden signed-in portal-main) as well as signed in, and the
  // portal footer must link both pages. No duplicate ids.
  const loginArea = portal.slice(portal.indexOf('id="portal-login"'),
    portal.indexOf('id="portal-main"'));
  const signedInArea = portal.slice(portal.indexOf('id="portal-main"'),
    portal.indexOf('id="portal-rules"'));
  for (const [area, label] of [[loginArea, 'signed-out'], [signedInArea, 'signed-in']]) {
    assert(area.includes('class="portal-link-cards"'), label + ' compact cards');
    assert(area.includes('class="portal-link-card" href="/shop.html#xp-shop"'), label + ' XP Shop card');
    assert(area.includes('class="portal-link-card" href="/scoring.html"'), label + ' Scoring card');
  }
  const portalFooter = portal.slice(portal.indexOf('<footer>'));
  assert(portalFooter.includes('<a href="/shop.html#xp-shop">XP Shop</a>'), 'portal footer XP Shop link');
  assert(portalFooter.includes('<a href="/scoring.html">Scoring</a>'), 'portal footer Scoring link');
  const portalIds = [...portal.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(portalIds).size, portalIds.length, 'portal has no duplicate ids');
  assert(!portal.includes('id="xp-themes"'), 'portal no longer carries full XP section');
  assert((portal.match(/score-strategy-body/g) || []).length <= 2, 'portal scoring is only the short in-test hint');
  for (const page of ['public/index.html', 'public/prizes.html', 'public/contest.html',
    'public/faq.html', 'public/results.html', 'public/terms.html']) {
    const html = read(page);
    assert(!/second and third place also|2nd and 3rd also get one free mock/i.test(html),
      'no free mock prize copy in ' + page);
    assert(html.includes('180 XP') && html.includes('120 XP') && html.includes('60 XP'),
      'placement XP bullets in ' + page);
  }
  assert(!read('public/sitemap.xml').includes('xp-shop.html'), 'sitemap xp-shop');
  assert(read('public/sitemap.xml').includes('scoring.html'), 'sitemap scoring');
  const server = read('server.js');
  assert(server.includes('awardContestPlacementXp(contestDate, divisions)'), 'publish hook awards XP');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('xp award tests passed (registration, placement, backfill, POTW seed, copy).');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
