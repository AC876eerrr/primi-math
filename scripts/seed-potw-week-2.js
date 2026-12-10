// seed-potw-week-2.js — seed the week of Dec 14, 2026 Problem of the
// Week problems, one per division (family review items 14 and C).
//
// DRAFT. Both problems need Anderson's check before they go live.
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

// Week of Monday Dec 14, 2026.
const WEEK_START = '2026-12-14';

// Division 1: the bracelet problem from the item 14 gentler draft
// (potw-gentler-draft-2026-12-09.md). Easy AMC 8 level, grades 3 to 5.
const POTW_WEEK_2_D1 = {
  weekStart: WEEK_START,
  division: 'division-1',
  title: 'The Bracelet Stand',
  prompt:
    'Lena is making friendship bracelets for her class. Each bracelet uses 4 red beads and 3 blue beads. Lena has 20 red beads and 18 blue beads. How many complete bracelets can she make?',
  options: ['4', '5', '6', '7', '11'],
  correctAnswer: 'B',
  solution: [
    '<b>Answer: (B) 5</b>',
    'First, see how many bracelets the red beads allow. Each bracelet needs 4 red beads, and Lena has 20, so 20 / 4 = 5 bracelets.',
    'Next, see how many bracelets the blue beads allow. Each bracelet needs 3 blue beads, and Lena has 18, so 18 / 3 = 6 bracelets.',
    'The red beads run out first, so Lena can only make 5 complete bracelets. She will have 3 blue beads left over.',
    '<b>Double check:</b> 5 bracelets use 5 x 4 = 20 red beads (all of them) and 5 x 3 = 15 blue beads, leaving 18 - 15 = 3 blue beads. A 6th bracelet would need 4 more red beads, and there are none left. So 5 is correct.',
  ].join('\n\n'),
};

// Division 2: The Candy Jar Game. Easy to mid AMC 10 level: a
// take-away strategy game (leave a multiple of 4). Original, written
// Dec 9, 2026: no take-1-2-3 game, no "guarantee a win" problem, and
// no candy-jar problem exists anywhere in the repo (checked against
// every contest problem, mock, and drill). Answer (B) 2, solved from
// scratch in potw-division-draft-2026-12-09.md.
const POTW_WEEK_2_D2 = {
  weekStart: WEEK_START,
  division: 'division-2',
  title: 'The Candy Jar Game',
  prompt:
    'A jar holds 30 candies. Maya and her friend Leo play a game: they take turns taking candies out of the jar. On each turn, a player takes 1, 2, or 3 candies. The player who takes the last candy wins the jar. Maya goes first. If Maya plays perfectly, how many candies should she take on her first turn to make sure she wins?',
  options: [
    '1',
    '2',
    '3',
    'Any first move works, she wins no matter what',
    'Maya cannot make sure she wins, no matter what she does',
  ],
  correctAnswer: 'B',
  solution: [
    '<b>Answer: (B) 2</b>',
    'The trick is to always leave Leo a multiple of 4 candies. Maya takes 2 first, leaving 28. Then, whatever Leo takes, Maya takes enough to make 4 in total for the round: if Leo takes 1, Maya takes 3; if Leo takes 2, Maya takes 2; if Leo takes 3, Maya takes 1.',
    'So after each of Maya\'s turns the jar holds 24, then 20, then 16, then 12, then 8, then 4, then 0 candies. Maya takes the last candy, so she wins.',
    'Why the other first moves fail: if Maya takes 1, Leo takes 1 and leaves 28, and now Leo can use the same plan, so Leo wins if he plays well. If Maya takes 3, Leo takes 3 and leaves 24, and again Leo can use the same plan. So only 2 works.',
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
    console.log('Options: ' + p.options.map((o, i) => `(${String.fromCharCode(65 + i)}) ${o}`).join(', '));
    console.log('Correct: (' + p.correctAnswer + ')');
  }
  if (!yes) {
    console.log('\nDry run: nothing was written. Anderson must check both problems first.');
    console.log('To seed the local (staging) database, run: node scripts/seed-potw-week-2.js --yes');
    return;
  }
  await db.ensureReady();
  for (const p of PROBLEMS) {
    const result = await db.insertPotwProblem(
      p.weekStart, p.division, p.title, p.prompt, p.options, p.correctAnswer, p.solution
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
