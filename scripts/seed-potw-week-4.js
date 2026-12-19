// seed-potw-week-4.js: seed the week of Jan 18, 2027 Problem of the
// Week problems, one per division.
//
// Anderson's approved problems, chosen Dec 13, 2026 for Week 4.
// Division labels use the current divisions: Division 1 is grades
// 4 to 6 and Division 2 is grades 7 to 8.
// Both answers were verified before seeding:
//  - Number Wall: forced subtractions give bottom row 2, 7, 4, 9.
//  - Staircase Times: direct enumeration of all 720 times in a
//    12-hour cycle gives 65 staircase times.
//
// Rotation needs no code change: GET /api/potw looks up the Monday
// week_start for today in America/Chicago, so these rows go live on
// Monday Jan 18, 2027 and earlier launch weeks are untouched.
//
// This script seeds STAGING ONLY by default: it prints the two
// problems and writes nothing unless you pass --yes, and it refuses
// to run against the remote Turso database unless
// POTW_SEED_ALLOW_REMOTE=1 is set in the environment.
//
// Usage:
//   node scripts/seed-potw-week-4.js            # dry run, writes nothing
//   node scripts/seed-potw-week-4.js --yes      # seed the local DB
//   DB_PATH=/tmp/staging.db node scripts/seed-potw-week-4.js --yes
//
// The seed is idempotent (INSERT OR IGNORE on UNIQUE (week_start,
// division)): re-running it changes nothing.
const db = require('../db');

// Week of Monday Jan 18, 2027.
const WEEK_START = '2027-01-18';

// Division 1: The Number Wall. Anderson's problem (grades 4 to 6).
// The wall is shown as a KaTeX array, bricks offset row by row.
const POTW_WEEK_4_D1 = {
  weekStart: WEEK_START,
  division: 'division-1',
  title: 'The Number Wall',
  image: '',
  prompt:
    'In this wall, every brick shows the sum of the two bricks right underneath it. ' +
    'A few bricks are already filled in. Work out the rest.\n\n' +
    '$$\\begin{array}{ccccccc} & & & 44 & & & \\\\ & & 20 & & \\square & & \\\\ & \\square & & 11 & & \\square & \\\\ 2 & & \\square & & \\square & & \\square \\end{array}$$\n\n' +
    'When the wall is done, read the bottom row from left to right as a 4-digit number. What is that number?',
  options: ['2794', '4279', '2749', '2947', '7249'],
  correctAnswer: 'C',
  solution: [
    '<b>Answer: (C) 2749</b>',
    'Top two rows: the top brick is 20 plus the brick to its right, so that brick is $44 - 20 = 24$.',
    'Second row from the bottom: 20 is the left brick plus 11, so the left brick is $20 - 11 = 9$. And 24 is 11 plus the right brick, so the right brick is $24 - 11 = 13$.',
    'Bottom row: $9 = 2 + \\square$, so the second brick is 7. Then $11 = 7 + \\square$, so the third brick is 4. Then $13 = 4 + \\square$, so the last brick is 9.',
    'The bottom row reads 2, 7, 4, 9, which makes 2749.',
  ].join('\n\n'),
};

// Division 2: Staircase Times. Anderson's problem (grades 7 to 8).
const POTW_WEEK_4_D2 = {
  weekStart: WEEK_START,
  division: 'division-2',
  title: 'Staircase Times',
  image: '',
  prompt:
    'A 12-hour digital clock shows times from 1:00 to 12:59. ' +
    'Call a time a staircase time if its digits get strictly bigger from left to right. ' +
    'For example, 1:37 counts ($1 < 3 < 7$), and so does 12:48 ($1 < 2 < 4 < 8$). ' +
    'The times 2:25 and 10:34 do not count.\n\n' +
    'How many staircase times are there in one 12-hour cycle?',
  options: ['57', '72', '50', '65', '60'],
  correctAnswer: 'D',
  solution: [
    '<b>Answer: (D) 65</b>',
    'For an hour $h$ from 1 to 9, the time looks like $h$:$AB$ with $h < A < B$. Because $A$ is the tens digit of the minutes, $A$ can be at most 5, and $B$ can be any digit from $A + 1$ up to 9.',
    '$h = 1$: $A$ can be 2, 3, 4 or 5, giving $7 + 6 + 5 + 4 = 22$.',
    '$h = 2$: $A$ can be 3, 4 or 5, giving $6 + 5 + 4 = 15$.',
    '$h = 3$: $A$ can be 4 or 5, giving $5 + 4 = 9$.',
    '$h = 4$: $A$ has to be 5, giving 4.',
    '$h = 5$ to 9: 0, since $A$ would need to be more than 5.',
    'For hours 10, 11 and 12, the times 10:$xx$ and 11:$xx$ can never count, because the hour\u2019s own digits do not go up. For 12:$AB$, you need $2 < A < B$ with $A$ at most 5, which gives $6 + 5 + 4 = 15$.',
    'Total: $22 + 15 + 9 + 4 + 15 = 65$.',
  ].join('\n\n'),
};

const PROBLEMS = [POTW_WEEK_4_D1, POTW_WEEK_4_D2];

async function main() {
  const yes = process.argv.includes('--yes');
  const remote = (process.env.TURSO_DATABASE_URL || '').trim();
  if (remote && process.env.POTW_SEED_ALLOW_REMOTE !== '1') {
    console.error('Refusing to seed: TURSO_DATABASE_URL is set (remote database).');
    console.error('This script seeds staging only. Run it with a local DB_PATH instead,');
    console.error('or set POTW_SEED_ALLOW_REMOTE=1 if you really mean the remote database.');
    process.exit(1);
  }
  for (const p of PROBLEMS) {
    console.log(`--- ${p.division} (${p.title}), week ${p.weekStart} ---`);
    console.log(p.prompt);
    console.log('Image: ' + (p.image || '(none)'));
    console.log('Options: ' + p.options.map((o, i) => `(${String.fromCharCode(65 + i)}) ${o}`).join(', '));
    console.log('Correct: (' + p.correctAnswer + ')');
  }
  if (!yes) {
    console.log('\nDry run: nothing was written.');
    console.log('To seed the local (staging) database, run: node scripts/seed-potw-week-4.js --yes');
    return;
  }
  await db.ensureReady();
  for (const p of PROBLEMS) {
    const result = await db.insertPotwProblem(
      p.weekStart, p.division, p.title, p.prompt, p.options, p.correctAnswer, p.solution, p.image
    );
    console.log(`${p.division} (${p.title}): ${result.inserted ? 'inserted' : 'already present, unchanged'} (id ${result.problem ? result.problem.id : '?'})`);
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Seed failed:', e.message);
    process.exit(1);
  });
}

module.exports = { WEEK_START, POTW_WEEK_4_D1, POTW_WEEK_4_D2, PROBLEMS };
