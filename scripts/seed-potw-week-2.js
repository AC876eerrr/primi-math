// seed-potw-week-2.js — seed the launch week of Jan 4, 2027 Problem of the
// Week problems, one per division.
//
// Anderson's OWN problems, approved Dec 9, 2026 ("Yep these are
// perfect"). They replace the earlier bracelet / Candy Jar drafts.
// Both were verified by independent solving before seeding:
//  - Laser maze: beam traced by hand from the maze picture, out at
//    door 17, matching the answer key, including the two never-hit
//    trick mirrors.
//  - Vault of eleven: brute-forced all Latin squares of 1-5 against
//    the 10 remainders, exactly ONE solution, diagonal 4+4+2+3+4 = 17.
// Both answers are 17; that is a coincidence, not an error.
//
// This script seeds STAGING ONLY by default: it prints the two
// problems and writes nothing unless you pass --yes, and it refuses
// to run against the remote Turso database unless
// POTW_SEED_ALLOW_REMOTE=1 is set in the environment.
//
// Usage:
//   node scripts/seed-potw-week-2.js            # dry run, writes nothing
//   node scripts/seed-potw-week-2.js --yes      # seed the local DB
//   DB_PATH=/tmp/staging.db node scripts/seed-potw-week-2.js --yes
//
// The seed is idempotent (INSERT OR IGNORE on UNIQUE (week_start,
// division)): re-running it changes nothing.
const db = require('../db');

// Launch week of Monday Jan 4, 2027. Anderson moved this current problem to the January launch on Dec 19, 2026.
const WEEK_START = '2027-01-04';

// Division 1: The Laser Maze. Anderson's problem (grades 4-6).
// The maze picture is part of the problem: it must show on the page.
const POTW_WEEK_2_D1 = {
  weekStart: WEEK_START,
  division: 'division-1',
  title: 'The Laser Maze',
  image: '/potw-week2-laser-maze.png',
  prompt:
    'Look at the picture above. Follow the laser and find where it comes out.\n\n' +
    '1. The laser starts at the arrow on the left and shoots to the right.\n' +
    '2. It moves in a straight line and goes right through empty squares.\n' +
    '3. When it hits a mirror, it bounces and turns a corner.\n' +
    '4. It keeps going until it leaves the grid through one of the numbered doors.\n\n' +
    'How a mirror bounces a laser: a mirror slanted like / turns a beam going right up, and a mirror slanted like \\ turns a beam going right down. A beam coming from any direction turns a corner the same way, like a ball bouncing off a wall.\n\n' +
    'Which door number does the laser come out of?',
  options: ['6', '9', '11', '17', '19'],
  correctAnswer: 'D',
  solution: [
    '<b>Answer: (D) 17</b>',
    'The laser bounces off 6 mirrors. It goes right, down, left, up, right and down, then turns left and comes out at door 17, right below where it started.',
    'The mirror in the top-right corner and the one on the right side of the middle row are never hit; they are there to trick you.',
  ].join('\n\n'),
};

// Division 2: The Vault of Eleven. Anderson's problem (grades 7-8).
// The grid picture is part of the problem: it must show on the page.
const POTW_WEEK_2_D2 = {
  weekStart: WEEK_START,
  division: 'division-2',
  title: 'The Vault of Eleven',
  image: '/potw-week2-vault.png',
  prompt:
    'Look at the picture above. Fill the grid with digits.\n\n' +
    '1. Write one digit, from 1 to 5, in every square.\n' +
    '2. Every row uses the digits 1, 2, 3, 4 and 5 exactly once. So does every column.\n' +
    '3. Read each row from left to right as a 5-digit number. Read each column from top to bottom as a 5-digit number.\n' +
    '4. The boxed number at the end of each row, and below each column, is the remainder you get when you divide that 5-digit number by 11.\n\n' +
    'Example: if a row were 1 2 3 4 5, its number would be 12,345. Since 12,345 divided by 11 is 1,122 remainder 3, the box beside that row would say 3.\n\n' +
    'Once the grid is filled in, add up the 5 digits in the shaded squares (the diagonal from the top-left corner to the bottom-right corner). What is the total?',
  options: ['13', '15', '17', '19', '21'],
  correctAnswer: 'C',
  solution: [
    '<b>Answer: (C) 17</b>',
    'Key insight: for a number with digits a b c d e, the remainder after dividing by 11 is a - b + c - d + e, brought into the range 0 to 10 by adding or subtracting 11 if needed. The digits 1 to 5 add to 15, so a - b + c - d + e = 15 - 2(b + d). Each remainder therefore tells you the sum of the 2nd and 4th digits.',
    'So in each row the 2nd and 4th digits must add to 3, 6, 5, 8 and 8, in that order. In each column the 2nd and 4th digits must add to 4, 9, 9, 5 and 3. Those sums, together with using 1 to 5 once in every row and column, force exactly one grid.',
    'The completed grid is: row 1: 4 2 3 1 5; row 2: 3 4 5 2 1; row 3: 5 1 2 4 3; row 4: 1 5 4 3 2; row 5: 2 3 1 5 4. Its row remainders are 9, 3, 5, 10 and 10, and its column remainders are 7, 8, 8, 5 and 9, matching every boxed number.',
    'The diagonal digits are 4, 4, 2, 3 and 4, and 4 + 4 + 2 + 3 + 4 = 17.',
    'Think further: no arrangement of 1 to 5 is ever divisible by 11. Can you explain why?',
  ].join('\n\n'),
};

const PROBLEMS = [POTW_WEEK_2_D1, POTW_WEEK_2_D2];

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
    console.log('To seed the local (staging) database, run: node scripts/seed-potw-week-2.js --yes');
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

module.exports = { WEEK_START, POTW_WEEK_2_D1, POTW_WEEK_2_D2, PROBLEMS };
