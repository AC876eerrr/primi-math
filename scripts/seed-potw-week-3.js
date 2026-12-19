// seed-potw-week-3.js — seed the week of Dec 21, 2026 Problem of the
// Week problems, one per division.
//
// Anderson's approved problems, chosen Dec 13, 2026 for Week 3.
// Division labels use the current divisions: Division 1 is grades
// 4 to 6 and Division 2 is grades 7 to 8.
// Both were verified before seeding:
//  - Product Grid: brute force over all placements of digits 1 to 9
//    gives exactly one grid, 7 8 5 / 3 4 1 / 9 2 6, diagonal 746.
//  - Broken Calculator: exhaustive search confirms 6 presses is the
//    minimum and the route in the solution is the only 6-press route.
//
// Rotation needs no code change: GET /api/potw looks up the Monday
// week_start for today in America/Chicago, so these rows go live on
// Monday Dec 21, 2026 and Week 2 (Dec 14) is untouched.
//
// This script seeds STAGING ONLY by default: it prints the two
// problems and writes nothing unless you pass --yes, and it refuses
// to run against the remote Turso database unless
// POTW_SEED_ALLOW_REMOTE=1 is set in the environment.
//
// Usage:
//   node scripts/seed-potw-week-3.js            # dry run, writes nothing
//   node scripts/seed-potw-week-3.js --yes      # seed the local DB
//   DB_PATH=/tmp/staging.db node scripts/seed-potw-week-3.js --yes
//
// The seed is idempotent (INSERT OR IGNORE on UNIQUE (week_start,
// division)): re-running it changes nothing.
const db = require('../db');

// Week of Monday Dec 21, 2026.
const WEEK_START = '2026-12-21';

// Division 1: The Product Grid. Anderson's problem (grades 4 to 6).
// The grid is shown as a KaTeX array: row products on the right,
// column products underneath.
const POTW_WEEK_3_D1 = {
  weekStart: WEEK_START,
  division: 'division-1',
  title: 'The Product Grid',
  image: '',
  prompt:
    'Put the digits 1 through 9 into the grid, using each digit exactly once. ' +
    'The number at the end of each row is what you get when you multiply that row\u2019s three digits together. ' +
    'The number under each column is the product of that column\u2019s digits.\n\n' +
    '$$\\begin{array}{ccc|c} \\square & \\square & \\square & 280 \\\\ \\square & \\square & \\square & 12 \\\\ \\square & \\square & \\square & 108 \\\\ \\hline 189 & 64 & 30 & \\end{array}$$\n\n' +
    'Read the diagonal from the top-left corner to the bottom-right corner as a 3-digit number. What is that number?',
  options: ['647', '746', '764', '467', '674'],
  correctAnswer: 'B',
  solution: [
    '<b>Answer: (B) 746</b>',
    'Each of these products can be made only one way with different digits: $280 = 5 \\times 7 \\times 8$, $189 = 3 \\times 7 \\times 9$, and $64 = 2 \\times 4 \\times 8$.',
    'The top row has to use 5, 7 and 8. The first column has to use 3, 7 and 9. They share only the 7, so 7 is in the top-left corner. The second column uses 2, 4 and 8, so 8 goes in the top middle and 5 goes in the top right.',
    'The middle row multiplies to 12, so it is either 1, 3, 4 or 1, 2, 6. Its first box has to be 3 or 9, because those are what is left of column 1. That means the row is 1, 3, 4, filled in as 3, 4, 1.',
    'What is left of each column goes in the bottom row: 9, 2, 6. Check: $9 \\times 2 \\times 6 = 108$, and $5 \\times 1 \\times 6 = 30$.',
    'The rows of the grid are 7 8 5, then 3 4 1, then 9 2 6, so the diagonal is 7, 4, 6, which reads as 746.',
  ].join('\n\n'),
};

// Division 2: The Broken Calculator. Anderson's problem (grades 7 to 8).
const POTW_WEEK_3_D2 = {
  weekStart: WEEK_START,
  division: 'division-2',
  title: 'The Broken Calculator',
  image: '',
  prompt:
    'Maya\u2019s calculator has only three working buttons:\n\n' +
    '$\\times 2$ doubles the number on the screen. ' +
    '$+3$ adds 3. ' +
    'FLIP writes the digits in reverse order. For example, 37 becomes 73, and 120 becomes 21.\n\n' +
    'The screen starts at 1. What is the fewest number of button presses Maya needs to make the screen show exactly 125?',
  options: ['4', '7', '6', '8', '5'],
  correctAnswer: 'C',
  solution: [
    '<b>Answer: (C) 6</b>',
    'One route takes 6 presses: $1 \\to +3 \\to 4 \\to \\times 2 \\to 8 \\to \\times 2 \\to 16 \\to \\text{FLIP} \\to 61 \\to \\times 2 \\to 122 \\to +3 \\to 125$.',
    'Now we show that 5 presses can never be enough. Work backward from 125. The last press cannot be $\\times 2$, because doubling always gives an even number and 125 is odd. So the last press was either $+3$, coming from 122, or FLIP, coming from 521. That means a 5-press route would have to reach 122 or 521 in the first 4 presses.',
    'So list everything reachable in 4 presses. Starting from 1, after 1 press you can have 1, 2 or 4. After 2 presses you can have 1, 2, 4, 5, 7 or 8. After 3 presses you can have 1, 2, 4, 5, 7, 8, 10, 11, 14 or 16. One more press can at most double 16 to 32, add 3 to make 19, or flip 16 to 61, and flipping any of the other numbers gives at most 41. So after 4 presses the screen shows at most 61.',
    'Since 122 and 521 are both bigger than 61, neither can be reached in 4 presses, so 125 cannot be reached in 5 presses. The route above does it in 6, so 6 is the fewest possible.',
  ].join('\n\n'),
};

const PROBLEMS = [POTW_WEEK_3_D1, POTW_WEEK_3_D2];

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
    console.log('To seed the local (staging) database, run: node scripts/seed-potw-week-3.js --yes');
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

module.exports = { WEEK_START, POTW_WEEK_3_D1, POTW_WEEK_3_D2, PROBLEMS };
