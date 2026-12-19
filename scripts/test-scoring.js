// Block scoring + time tie-break tests (Dec 19, 2026).
// Correct +5 Q1-5, +10 Q6-10, +15 Q11-15; blank +1; wrong -5; max 150.
// Ties: higher score first, then faster completion time; exact tie shares.
const assert = require('assert');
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
// Q2 wrong (-5), rest blank (11 x +1) = 36
assert.equal(scoring.scoreAnswers({ 1: 'A', 6: 'A', 11: 'A', 2: 'B' }, problems).score, 36);
// Block values at boundaries
assert.equal(scoring.correctPointsFor(5), 5);
assert.equal(scoring.correctPointsFor(6), 10);
assert.equal(scoring.correctPointsFor(10), 10);
assert.equal(scoring.correctPointsFor(11), 15);
assert.equal(scoring.pointsFor(15, 'blank'), 1);
assert.equal(scoring.pointsFor(15, 'wrong'), -5);

// Shuffled display order still scores by original problem number:
// problems handed over in shuffled order with originalNumber set.
const shuffled = [15, 3, 11, 1, 8, 5, 13, 2, 7, 14, 4, 10, 12, 6, 9]
  .map((n) => ({ originalNumber: n, correctAnswer: 'A' }));
assert.equal(scoring.scoreAnswers({ 11: 'A', 12: 'A', 13: 'A', 14: 'A', 15: 'A' }, shuffled).score,
  75 + 10); // five +15 correct, ten blank
assert.equal(scoring.scoreAnswers(all('A'), shuffled).score, 150);

// Guessing expected values by block
assert.equal(scoring.expectedGuessValue(1 / 5, 5), -3);
assert.equal(scoring.expectedGuessValue(1 / 5, 10), -2);
assert.equal(scoring.expectedGuessValue(1 / 5, 15), -1);
assert.equal(scoring.expectedGuessValue(1 / 4, 5), -2.5);
assert.equal(scoring.expectedGuessValue(1 / 3, 15), 1.6667);
assert.equal(scoring.expectedGuessValue(1 / 2, 10), 2.5);
assert.equal(scoring.expectedGuessValue(1 / 2, 5), 0);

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
  answers: { 1: 'A', 6: 'A', 11: 'B' },
  session: { score: 3.75, elapsedSeconds: 600 },
  sessions: [],
});
assert.equal(report.score, 5 + 10 - 5 + 12); // 22
assert.equal(report.maxScore, 150);
assert.equal(report.total, 150);
assert.equal(report.totalQuestions, 15);
assert.equal(report.percent, Math.round((22 / 150) * 100));
assert.equal(report.questions[0].points, 5);
assert.equal(report.questions[5].points, 10);
assert.equal(report.questions[10].points, -5);
assert.equal(report.questions[1].points, 1);

console.log('scoring tests passed');
