// seed-potw-week-5.js: seed the week of Jan 25, 2027 Problem of the
// Week problems, one per division.
//
// Anderson's approved problems, chosen Dec 14, 2026 for Week 5,
// from Puzzle set December 14, 2026.
// Division labels use the current divisions: Division 1 is grades
// 4 to 6 and Division 2 is grades 7 to 8.
// Both answers were verified before seeding:
//  - Gumball Gobbler: tickets 8, 13, 33, 49 come out as
//    8, 5, 6, 7, which add to 26.
//  - Dragon's Scrolls: chests 6, 9, 13, 17, 22 kg are the unique
//    set making the ten pair sums, so the middle chest is 13 kg.
//
// Rotation needs no code change: GET /api/potw looks up the Monday
// week_start for today in America/Chicago, so these rows go live on
// Monday Jan 25, 2027 and earlier launch weeks are untouched.
//
// This script seeds STAGING ONLY by default: it prints the two
// problems and writes nothing unless you pass --yes, and it refuses
// to run against the remote Turso database unless
// POTW_SEED_ALLOW_REMOTE=1 is set in the environment.
//
// Usage:
//   node scripts/seed-potw-week-5.js            # dry run, writes nothing
//   node scripts/seed-potw-week-5.js --yes      # seed the local DB
//   DB_PATH=/tmp/staging.db node scripts/seed-potw-week-5.js --yes
//
// The seed is idempotent (INSERT OR IGNORE on UNIQUE (week_start,
// division)): re-running it changes nothing.
const db = require('../db');

// Week of Monday Jan 25, 2027.
const WEEK_START = '2027-01-25';

// Division 1: The Gumball Gobbler. Anderson's problem (grades 4 to 6).
const POTW_WEEK_5_D1 = {
  weekStart: WEEK_START,
  division: 'division-1',
  title: 'The Gumball Gobbler',
  image: '',
  prompt:
    'Feed four tickets into the Gumball Gobbler. Each ticket comes out as a gumball with a small number on it. ' +
    'The machine always follows these rules, in this order:\n\n' +
    '1. Look at the number. If it is less than 10, STOP. The gumball rolls out with that number on it.\n' +
    '2. If the number is 10 or more and even, cut it in half.\n' +
    '3. If the number is 10 or more and odd, add 9.\n' +
    '4. Go back to Rule 1 with the new number. Keep going until the machine stops.\n\n' +
    'For example, ticket 31 goes $31 \\to 40 \\to 20 \\to 10 \\to 5$. Careful: 10 is not less than 10, so the machine does not stop there.\n\n' +
    'Put these four tickets in, one at a time: 8, 13, 33, 49. What do you get when you add up the numbers on the four gumballs that roll out?',
  options: ['22', '31', '24', '26', '29'],
  correctAnswer: 'D',
  solution: [
    '<b>Answer: (D) 26</b>',
    'Ticket 8 is already less than 10, so the machine stops at once and it comes out as 8.',
    'Ticket 13 goes $13 \\to 22 \\to 11 \\to 20 \\to 10 \\to 5$. It passes through 10, which is not less than 10, so it keeps going and comes out as 5.',
    'Ticket 33 goes $33 \\to 42 \\to 21 \\to 30 \\to 15 \\to 24 \\to 12 \\to 6$, so it comes out as 6.',
    'Ticket 49 goes $49 \\to 58 \\to 29 \\to 38 \\to 19 \\to 28 \\to 14 \\to 7$, so it comes out as 7.',
    'The four gumballs are 8, 5, 6 and 7, and $8 + 5 + 6 + 7 = 26$.',
  ].join('\n\n'),
};

// Division 2: The Dragon's Scrolls. Anderson's problem (grades 7 to 8).
const POTW_WEEK_5_D2 = {
  weekStart: WEEK_START,
  division: 'division-2',
  title: "The Dragon's Scrolls",
  image: '',
  prompt:
    'A dragon guards five treasure chests. Each chest weighs a whole number of kilograms, and no two chests weigh the same. ' +
    'The dragon put every possible pair of chests on the scale, each pair exactly once, so there were 10 weighings. ' +
    'After each weighing, the dragon wrote the total weight on a scroll. Then the scrolls got shuffled, so you do not know which pair made which scroll.\n\n' +
    'The ten scrolls say 28, 15, 35, 22, 31, 19, 39, 26, 23, 30.\n\n' +
    'The middle chest is the one in the middle by weight: two chests are lighter than it and two are heavier. How many kilograms does the middle chest weigh?',
  options: ['11', '17', '12', '13', '15'],
  correctAnswer: 'D',
  solution: [
    '<b>Answer: (D) 13</b>',
    'Each chest is paired with each of the other 4 chests, so every chest is on the scale exactly 4 times.',
    'All ten scrolls add up to 268. That is 4 times the weight of all five chests, so the five chests weigh $268 \\div 4 = 67$ kg in total.',
    'The smallest scroll, 15, must be the two lightest chests together. The largest scroll, 39, must be the two heaviest chests together.',
    'Take those four chests away from the total: $67 - 15 - 39 = 13$ kg. The chest left over is the middle chest, so it weighs 13 kg.',
  ].join('\n\n'),
};

const PROBLEMS = [POTW_WEEK_5_D1, POTW_WEEK_5_D2];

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
    console.log('To seed the local (staging) database, run: node scripts/seed-potw-week-5.js --yes');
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

module.exports = { WEEK_START, POTW_WEEK_5_D1, POTW_WEEK_5_D2, PROBLEMS };
