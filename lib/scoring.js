// Block scoring approved Dec 19, 2026: correct answers earn +5 on
// questions 1-5, +10 on questions 6-10, and +15 on questions 11-15.
// Blank earns +1 and wrong earns -5 on every question. Maximum 150.
// Points always follow the ORIGINAL problem number, never the shuffled
// display position. Problems may carry 4 or 5 choices in stored JSON
// during transition; scoring itself is choice-count neutral.
const BLANK_POINTS = 1;
const WRONG_POINTS = -5;
const MAX_SCORE = 150;

function correctPointsFor(problemNumber) {
  const n = Number(problemNumber);
  if (!Number.isFinite(n) || n <= 5) return 5;
  if (n <= 10) return 10;
  return 15;
}

function pointsFor(problemNumber, state) {
  if (state === 'correct') return correctPointsFor(problemNumber);
  if (state === 'wrong') return WRONG_POINTS;
  return BLANK_POINTS;
}

function scoreAnswers(answers, problems) {
  let correct = 0, wrong = 0, blank = 0, points = 0, maxScore = 0;
  (problems || []).forEach((p, i) => {
    const n = p.problemNumber != null ? p.problemNumber
      : p.number != null ? p.number
      : p.originalNumber != null ? p.originalNumber
      : i + 1;
    const a = answers ? answers[String(n)] : null;
    maxScore += correctPointsFor(n);
    if (a == null || a === '') { blank++; points += BLANK_POINTS; }
    else if (a === p.correctAnswer) { correct++; points += correctPointsFor(n); }
    else { wrong++; points += WRONG_POINTS; }
  });
  return {
    score: points, points, correct, wrong, blank,
    answered: correct + wrong,
    total: maxScore, maxScore,
    questionCount: (problems || []).length,
  };
}

// Expected value of answering with probability p of being correct on a
// question worth correctPoints when right (5, 10, or 15 by block).
function expectedGuessValue(probabilityCorrect, correctPoints) {
  const p = Number(probabilityCorrect);
  const w = correctPoints == null ? 5 : Number(correctPoints);
  return Math.round((p * w + (1 - p) * WRONG_POINTS) * 10000) / 10000;
}

// Ranking: higher score first, then faster completion time wins.
// Exact tie on score and recorded time compares equal (shared place).
function compareRank(a, b) {
  const scoreA = a && a.score != null ? Number(a.score) : -Infinity;
  const scoreB = b && b.score != null ? Number(b.score) : -Infinity;
  if (scoreB !== scoreA) return scoreB - scoreA;
  const timeA = a && a.elapsedSeconds != null ? Number(a.elapsedSeconds) : Infinity;
  const timeB = b && b.elapsedSeconds != null ? Number(b.elapsedSeconds) : Infinity;
  if (timeA !== timeB) return timeA - timeB;
  return 0;
}

module.exports = {
  scoreAnswers, expectedGuessValue, correctPointsFor, pointsFor, compareRank,
  BLANK_POINTS, WRONG_POINTS, MAX_SCORE,
};
