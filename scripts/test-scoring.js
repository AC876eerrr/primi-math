// Block scoring + time tie-break tests (Dec 19, 2026).
// Correct +5 Q1-5, +10 Q6-10, +15 Q11-15; blank +1;
// wrong -2.5 Q1-5, -5 Q6-10, -7.5 Q11-15; max 150.
// Ties: higher score first, then faster completion time; exact tie shares.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const scoring = require('../lib/scoring');
const { buildScoreReport } = require('../lib/score-report');

const problems = Array.from({ length: 15 }, (_, i) => ({ problemNumber: i + 1, correctAnswer: 'A' }));
const all = (v) => Object.fromEntries(problems.map((p) => [p.problemNumber, v]));

// Boundaries
assert.deepEqual(scoring.scoreAnswers(all('A'), problems),
  { score: 150, points: 150, correct: 15, wrong: 0, blank: 0, answered: 15, total: 150, maxScore: 150, questionCount: 15 });
assert.equal(scoring.scoreAnswers({}, problems).score, 15); // all blank
assert.equal(scoring.scoreAnswers(all('B'), problems).score, -75); // all wrong
// Mixed by block: Q1 correct (+5), Q6 correct (+10), Q11 correct (+15),
// Q2 wrong (-2.5), rest blank (11 x +1) = 38.5
assert.equal(scoring.scoreAnswers({ 1: 'A', 6: 'A', 11: 'A', 2: 'B' }, problems).score, 38.5);
// One wrong in each block, rest blank: -2.5 -5 -7.5 + 12 = -3
assert.equal(scoring.scoreAnswers({ 1: 'B', 6: 'B', 11: 'B' }, problems).score, -3);
// Block values at boundaries
assert.equal(scoring.correctPointsFor(5), 5);
assert.equal(scoring.correctPointsFor(6), 10);
assert.equal(scoring.correctPointsFor(10), 10);
assert.equal(scoring.correctPointsFor(11), 15);
assert.equal(scoring.pointsFor(15, 'blank'), 1);
assert.equal(scoring.pointsFor(1, 'wrong'), -2.5);
assert.equal(scoring.pointsFor(5, 'wrong'), -2.5);
assert.equal(scoring.pointsFor(6, 'wrong'), -5);
assert.equal(scoring.pointsFor(10, 'wrong'), -5);
assert.equal(scoring.pointsFor(11, 'wrong'), -7.5);
assert.equal(scoring.pointsFor(15, 'wrong'), -7.5);
assert.equal(scoring.wrongPointsFor(3), -2.5);
assert.equal(scoring.wrongPointsFor(8), -5);
assert.equal(scoring.wrongPointsFor(13), -7.5);
// Clean .5 display, no forced trailing zeros
assert.equal(scoring.formatScore(72.5), '72.5');
assert.equal(scoring.formatScore('72.50'), '72.5');
assert.equal(scoring.formatScore(72), '72');
assert.equal(scoring.formatScore(-2.5), '-2.5');
assert.equal(scoring.formatScore(0), '0');

// Shuffled display order still scores by original problem number:
// problems handed over in shuffled order with originalNumber set.
const shuffled = [15, 3, 11, 1, 8, 5, 13, 2, 7, 14, 4, 10, 12, 6, 9]
  .map((n) => ({ originalNumber: n, correctAnswer: 'A' }));
assert.equal(scoring.scoreAnswers({ 11: 'A', 12: 'A', 13: 'A', 14: 'A', 15: 'A' }, shuffled).score,
  75 + 10); // five +15 correct, ten blank
assert.equal(scoring.scoreAnswers(all('A'), shuffled).score, 150);
// Wrong penalties also follow original number in shuffled order:
// Q1 wrong (-2.5), Q11 wrong (-7.5), thirteen blank (+13) = 3
assert.equal(scoring.scoreAnswers({ 1: 'B', 11: 'B' }, shuffled).score, 3);

// Guessing expected values by block. Random among 5: -1 / -2 / -3,
// so the +1 blank beats a random guess in every block.
assert.equal(scoring.expectedGuessValue(1 / 5, 5), -1);
assert.equal(scoring.expectedGuessValue(1 / 5, 10), -2);
assert.equal(scoring.expectedGuessValue(1 / 5, 15), -3);
// Eliminating to 4 choices left
assert.equal(scoring.expectedGuessValue(1 / 4, 5), -0.625);
assert.equal(scoring.expectedGuessValue(1 / 4, 10), -1.25);
assert.equal(scoring.expectedGuessValue(1 / 4, 15), -1.875);
// Eliminating to 3 choices left: worth 0 in every block, blank wins
assert.equal(scoring.expectedGuessValue(1 / 3, 5), 0);
assert.equal(scoring.expectedGuessValue(1 / 3, 10), 0);
assert.equal(scoring.expectedGuessValue(1 / 3, 15), 0);
// Eliminating to 2 choices left: answering beats blank everywhere
assert.equal(scoring.expectedGuessValue(1 / 2, 5), 1.25);
assert.equal(scoring.expectedGuessValue(1 / 2, 10), 2.5);
assert.equal(scoring.expectedGuessValue(1 / 2, 15), 3.75);
// Confidence thresholds above which answering beats blank:
// about 47% / 40% / about 38%
assert.equal(scoring.answerThreshold(5), 0.4667);
assert.equal(scoring.answerThreshold(10), 0.4);
assert.equal(scoring.answerThreshold(15), 0.3778);

// Tie-breaking by completion time
const ranked = [
  { name: 'slow-high', score: 100, elapsedSeconds: 1500 },
  { name: 'fast-high', score: 100, elapsedSeconds: 900 },
  { name: 'low-fastest', score: 90, elapsedSeconds: 300 },
  { name: 'exact-tie', score: 100, elapsedSeconds: 900 },
].sort(scoring.compareRank);
assert.deepEqual(ranked.map((r) => r.name), ['fast-high', 'exact-tie', 'slow-high', 'low-fastest']);
assert.equal(scoring.compareRank({ score: 100, elapsedSeconds: 900 }, { score: 100, elapsedSeconds: 900 }), 0);

// Score report: max 150, percent of 150, per-question points by block,
// stored old score ignored in favor of recomputation from answers.
const report = buildScoreReport({
  kind: 'mock', testLabel: 'Mock', division: 'division-1', divisionLabel: 'Division 1',
  studentName: 'Test Student', grade: 6,
  problems: problems.map((p) => ({ number: p.problemNumber, prompt: 'P' + p.problemNumber, options: ['A', 'B'], correctAnswer: 'A', working: '' })),
  answers: { 1: 'A', 2: 'B', 6: 'A', 11: 'B' },
  session: { score: 3.75, elapsedSeconds: 600 },
  sessions: [],
});
assert.equal(report.score, 5 - 2.5 + 10 - 7.5 + 11); // 16
assert.equal(report.maxScore, 150);
assert.equal(report.total, 150);
assert.equal(report.totalQuestions, 15);
assert.equal(report.percent, Math.round((16 / 150) * 100));
assert.equal(report.questions[0].points, 5);
assert.equal(report.questions[5].points, 10);
assert.equal(report.questions[1].points, -2.5);
assert.equal(report.questions[10].points, -7.5);
assert.equal(report.questions[2].points, 1);

// Scoring page copy: exact table rows, maximum, and faster-finish
// ties, with no Q16-25 (25-question) scoring anywhere on the page.
const scoringPage = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'scoring.html'), 'utf8');
for (const row of [
  '<tr><th scope="row">Q1-5</th><td class="prize-amount">+5</td><td>-2.5</td><td>+1</td></tr>',
  '<tr><th scope="row">Q6-10</th><td class="prize-amount">+10</td><td>-5</td><td>+1</td></tr>',
  '<tr><th scope="row">Q11-15</th><td class="prize-amount">+15</td><td>-7.5</td><td>+1</td></tr>',
]) {
  assert(scoringPage.includes(row), 'scoring.html exact row: ' + row);
}
assert.equal((scoringPage.match(/<tr><th scope="row">Q/g) || []).length, 3,
  'scoring.html has exactly the three scoring rows');
assert(scoringPage.includes('15 questions. 5 choices each. Maximum score: <strong>150</strong>.'),
  'scoring.html maximum 150');
assert(scoringPage.includes('If scores tie, faster finish ranks higher.'),
  'scoring.html faster finish wins a tie');
assert(!/Q(?:1[6-9]|2[0-5])\b|Q16-25|16-20|21-25|16-25|questions 16|25 questions|25-question/i.test(scoringPage),
  'scoring.html has no Q16-25 scoring');

console.log('scoring tests passed');
