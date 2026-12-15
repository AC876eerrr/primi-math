// Penalty scoring approved Dec 14, 2026: correct +1, wrong -0.50,
// blank +0.25. Problems may carry 4 or 5 choices in stored JSON
// during transition; the contest target is 5 real choices, never a
// fabricated extra choice. Scoring itself is choice-count neutral.
function scoreAnswers(answers, problems) {
  let correct = 0, wrong = 0, blank = 0;
  for (const p of problems || []) {
    const n = p.problemNumber != null ? p.problemNumber : p.number;
    const a = answers ? answers[String(n)] : null;
    if (a == null || a === '') blank++;
    else if (a === p.correctAnswer) correct++;
    else wrong++;
  }
  const points = Math.round((correct - wrong * 0.5 + blank * 0.25) * 100) / 100;
  return { score: points, points, correct, wrong, blank, answered: correct + wrong, total: (problems || []).length };
}
function expectedGuessValue(probabilityCorrect) {
  const p = Number(probabilityCorrect);
  return Math.round((p - (1 - p) * 0.5) * 10000) / 10000;
}
module.exports = { scoreAnswers, expectedGuessValue, CORRECT_POINTS: 1, WRONG_POINTS: -0.5, BLANK_POINTS: 0.25 };
