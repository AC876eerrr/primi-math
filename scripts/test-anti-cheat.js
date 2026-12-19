const assert = require('assert');
const schedule = require('../schedule');
const scoring = require('../lib/scoring');
// Window: Feb CST and May CDT.
assert.equal(schedule.contestStartWindow('2027-02-20').start.toISOString(), '2027-02-20T18:00:00.000Z');
assert.equal(schedule.contestStartWindow('2027-02-20').end.toISOString(), '2027-02-21T02:00:00.000Z');
assert.equal(schedule.contestStartWindow('2027-05-15').start.toISOString(), '2027-05-15T17:00:00.000Z');
assert.equal(schedule.contestStartState('2027-02-20', new Date('2027-02-20T17:59:59Z')).state, 'before');
assert.equal(schedule.contestStartState('2027-02-20', new Date('2027-02-20T18:00:00Z')).state, 'open');
assert.equal(schedule.contestStartState('2027-02-20', new Date('2027-02-21T02:00:00Z')).state, 'open');
assert.equal(schedule.contestStartState('2027-02-20', new Date('2027-02-21T02:00:01Z')).state, 'after');
assert.equal(schedule.resultsFriday('2027-02-20'), '2027-02-26');
assert.equal(schedule.resultsFriday('2027-09-11'), '2027-09-17');
// Scoring.
const problems = Array.from({ length: 15 }, (_, i) => ({ problemNumber: i + 1, correctAnswer: 'A' }));
assert.deepEqual(scoring.scoreAnswers({}, problems), { score: 15, points: 15, correct: 0, wrong: 0, blank: 15, answered: 0, total: 150, maxScore: 150, questionCount: 15 });
assert.equal(scoring.scoreAnswers({ 1: 'A', 2: 'B' }, problems).score, 15.5); // +5 -2.5 + 13 blank
assert.equal(scoring.scoreAnswers(Object.fromEntries(problems.map((p) => [p.problemNumber, 'A'])), problems).score, 150);
assert.equal(scoring.scoreAnswers(Object.fromEntries(problems.map((p) => [p.problemNumber, 'B'])), problems).score, -75);
assert.equal(scoring.expectedGuessValue(1 / 5, 5), -1);
assert.equal(scoring.expectedGuessValue(1 / 5, 10), -2);
assert.equal(scoring.expectedGuessValue(1 / 5, 15), -3);
assert.equal(scoring.pointsFor(2, 'wrong'), -2.5);
assert.equal(scoring.pointsFor(7, 'wrong'), -5);
assert.equal(scoring.pointsFor(12, 'wrong'), -7.5);
assert.equal(scoring.compareRank({ score: 100, elapsedSeconds: 900 }, { score: 100, elapsedSeconds: 1200 }) < 0, true);
assert.equal(scoring.compareRank({ score: 100, elapsedSeconds: 900 }, { score: 100, elapsedSeconds: 900 }), 0);
console.log('anti-cheat pure tests passed');
