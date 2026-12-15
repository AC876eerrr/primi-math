// lib/score-report.js: Detailed Score Report generator. Contest reports
// are $4.99 each; mock reports are included free with the mock test.
//
// Pure functions: given a student's submitted session (answers, times,
// score) plus the problems and the division's submitted sessions, build
// the report data the portal renders. Nothing here touches the database
// or Stripe; server.js loads the inputs and calls buildScoreReport().
//
// Topics: contest problems carry hand-written draft tags in
// data/report-topic-tags.json (Anderson wrote the problems; he confirms
// the tags). Mock problems have no tags, so they are classified from the
// prompt text by classifyTopic() below. A tag in the tags file always
// wins over the classifier for that problem, so a wrong label can be
// fixed one problem at a time without touching any problem data.
// Difficulty is by problem order: within a test problems run easiest to
// hardest (problem 1 easiest, 15 hardest), so Q1-4 are Easy, Q5-9
// Medium, Q10-15 Hard, matching the approved sample report.
'use strict';

const fs = require('fs');
const path = require('path');

const TOTAL_QUESTIONS = 15;
const TEST_SECONDS = 30 * 60;

// The six topic buckets from the approved sample report.
const TOPICS = [
  'Arithmetic & Number Sense',
  'Fractions, Decimals & Percents',
  'Algebra & Patterns',
  'Geometry & Measurement',
  'Number Theory',
  'Counting, Probability & Logic',
];

// ---- Topic classifier (mock problems only) ----
// Keyword scoring on the prompt text. Each keyword counts once per
// prompt; the highest-scoring topic wins. Ties break toward the earlier
// topic in TIE_BREAK (more specific topics first). Anything with no
// keyword hit falls back to Arithmetic & Number Sense, the default for
// plain computation. This is a label, not student data: it is derived
// from the problem text and can be corrected per problem in
// data/report-topic-tags.json.
const TOPIC_KEYWORDS = {
  'Fractions, Decimals & Percents': [
    'fraction', 'decimal', 'percent', 'numerator', 'denominator',
    'parts of', 'of the whole', 'per cent', 'percentage', 'ratio',
    'thirds', 'quarters', 'fifths', 'sixths', 'eighths', '%',
  ],
  'Geometry & Measurement': [
    'triangle', 'square', 'rectangle', 'circle', 'perimeter', 'area',
    'angle', 'volume', 'surface area', 'length', 'width', 'height',
    'cube', 'cylinder', 'radius', 'diameter', 'polygon', 'diagonal',
    'parallel', 'perpendicular', 'coordinate', 'sq cm', 'sq m',
    'hypotenuse', 'isosceles', 'equilateral', 'trapezoid',
    'parallelogram', 'sector', 'arc of', 'chord', 'tangent',
    'centimeter', 'centimetre', 'inches', 'feet', 'grid', 'dots',
    'metre', 'meter', 'ladder', 'leans', 'wall', 'pythagoras',
    'pythagorean', 'right angled', 'tank',
  ],
  'Algebra & Patterns': [
    'equation', 'solve for', 'polynomial', 'expression', 'sequence',
    'pattern', 'nth term', 'variable', 'exponent', 'linear',
    'quadratic', 'function', 'simplify', 'expand', 'factorise',
    'factorize', 'find x', 'find the value of', 'terms of the sequence',
    'arithmetic sequence', 'geometric sequence', 'recurrence',
    'minimum value', 'maximum value', 'root', 'complex', 'imaginary',
    ' sin ', ' cos ', ' tan ', ' x ', ' i ',
  ],
  'Number Theory': [
    'prime', 'divisor', 'factor', 'multiple of', 'gcd', 'lcm',
    'remainder', 'divisible', 'digit', 'palindrome', 'perfect square',
    'units digit', 'integer', 'modulo', 'composite', 'coprime',
    'divides', 'divisibility', 'two-digit', 'three-digit',
    'four-digit', 'five-digit', 'odd number', 'even number',
  ],
  'Counting, Probability & Logic': [
    'probability', 'how many ways', 'combination', 'permutation',
    'arrange', 'choose', 'dice', 'die is', 'coin', 'cards', 'outcome',
    'distinct', 'committee', 'in how many', 'number of ways',
    'at least one', 'randomly', 'fair die', 'fair coin', 'drawn',
    'selected at random', 'arrangements', 'subsets', 'teams of',
    'how many', 'codes', 'chosen from', 'made using', 'letters',
  ],
  'Arithmetic & Number Sense': [
    'sum of', 'difference', 'product of', 'quotient', 'average',
    'mean of', 'total of', 'compute', 'evaluate', 'value of',
    'add', 'subtract', 'multiply', 'divide', 'times as many',
  ],
};
const TIE_BREAK = [
  'Number Theory',
  'Counting, Probability & Logic',
  'Geometry & Measurement',
  'Fractions, Decimals & Percents',
  'Algebra & Patterns',
  'Arithmetic & Number Sense',
];

function classifyTopic(prompt) {
  const raw = String(prompt || '');
  const text = ' ' + raw.toLowerCase().replace(/[^a-z0-9% ]+/g, ' ') + ' ';
  let best = null;
  let bestScore = 0;
  for (const topic of TIE_BREAK) {
    let score = 0;
    for (const kw of TOPIC_KEYWORDS[topic]) {
      if (text.includes(kw)) score += 1;
    }
    // A fraction written as digits over digits (3/5, 2/3) is a
    // fractions signal even when the word "fraction" never appears.
    if (topic === 'Fractions, Decimals & Percents' && /\d+\s*\/\s*\d+/.test(raw)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = topic;
    }
  }
  return best || 'Arithmetic & Number Sense';
}

// ---- Per-topic teaching notes ----
// Generic pedagogy keyed to the topic, not claims about one student:
// the cause is phrased as the common cause, and the fix is the method
// that closes it. The practice items point at free Alcumus and at
// Primi mock tests, so the report can also sell mocks.
const TOPIC_META = {
  'Arithmetic & Number Sense': {
    color: '#2DD4BF',
    cause: 'a common cause is a slipped step in multi-step arithmetic, not a missing concept',
    fix: 'write each step on its own line and estimate the answer first',
    practice: [
      { title: 'Slow down on multi-step arithmetic', detail: 'Write each step on its own line. If the answer is far from the estimate, recheck before moving on.' },
      { title: '10 mixed-operation problems with an estimate first', detail: 'Estimate, then compute exactly. A wrong estimate is a signal, not a failure.' },
      { title: 'Mental-math drills, 5 minutes a day', detail: 'Two-digit multiplication and division with remainders. Speed here frees time for the hard problems.' },
    ],
  },
  'Fractions, Decimals & Percents': {
    color: '#FF7A59',
    cause: 'a common cause is working with parts of different sizes as if they were the same size',
    fix: 'find a common denominator first, and split the whole into equal groups before taking a fraction of it',
    practice: [
      { title: 'Common denominators, visually first', detail: 'Draw the fractions as bars before using numbers. Goal: explain why adding numerators and denominators is wrong.' },
      { title: '10 mixed fraction-addition problems', detail: 'Unlike denominators only. Check each with a picture or an estimate.' },
      { title: 'Fraction-of-a-whole word problems', detail: 'Split the whole into equal groups first, then take the fraction of the groups.' },
    ],
  },
  'Algebra & Patterns': {
    color: '#9B7BFF',
    cause: 'a common cause is guessing the rule from one example instead of checking it against the next term',
    fix: 'write the pattern as a table (n = 1, 2, 3...) and test the rule on every term before using it',
    practice: [
      { title: 'Write the pattern as a table first', detail: 'List n = 1, 2, 3 with the values beside them before guessing the rule.' },
      { title: '10 sequence problems: find the nth term', detail: 'Find the rule, then check it against the first three terms.' },
      { title: 'Equation-solving drills on Alcumus (free)', detail: 'Algebra, one level at a time. Stop when the level feels easy and move up.' },
    ],
  },
  'Geometry & Measurement': {
    color: '#C6F24E',
    cause: 'a common cause is computing from the numbers without drawing the shape first',
    fix: 'draw every geometry problem and label every length you know before computing anything',
    practice: [
      { title: 'Draw every geometry problem first', detail: 'Label every length you know. Most geometry misses come from a missing length, not a missing formula.' },
      { title: 'Area and perimeter mixed set', detail: '10 problems, rectangles, squares and triangles. Mix them so the formula has to be chosen, not remembered.' },
      { title: 'Angle-chasing warm-ups', detail: 'Parallel lines and triangle angle sum, 5 minutes a day.' },
    ],
  },
  'Number Theory': {
    color: '#E8C468',
    cause: 'a common cause is listing factors or divisors without a system, so one pair gets missed',
    fix: 'list factor pairs in order (1, n), (2, ...) until the pairs meet in the middle',
    practice: [
      { title: 'Factor pairs in order', detail: 'List pairs (1, n), (2, ...), until they meet. Never miss the middle pair again.' },
      { title: '10 divisor-count problems', detail: 'Write the prime factorization first, then use the exponent-plus-one rule.' },
      { title: 'Prime and divisibility drills on Alcumus (free)', detail: 'Number Theory, one level at a time.' },
    ],
  },
  'Counting, Probability & Logic': {
    color: '#2DD4BF',
    cause: 'a common cause is counting favorable outcomes from memory instead of listing all outcomes first',
    fix: 'list all outcomes first, then count the favorable ones; decide first whether order matters',
    practice: [
      { title: 'List all outcomes first', detail: 'Write the total outcomes as a fraction before simplifying. Never count from memory.' },
      { title: '10 counting problems: order or not?', detail: 'For each one, decide first whether order matters (permutation) or not (combination).' },
      { title: 'Probability warm-ups', detail: 'List all outcomes, count the favorable ones, then simplify the fraction.' },
    ],
  },
};

// ---- Contest topic tags (hand-written, Anderson to confirm) ----
let contestTagsCache = null;
function loadContestTags() {
  if (contestTagsCache) return contestTagsCache;
  contestTagsCache = { contest: {}, mock: {} };
  try {
    const raw = fs.readFileSync(path.join(__dirname, '..', 'data', 'report-topic-tags.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') contestTagsCache = parsed;
  } catch (_) {
    contestTagsCache = { contest: {}, mock: {} };
  }
  return contestTagsCache;
}

// Display bucket (the short name stored per mock problem, e.g.
// "Geometry: 3D Geometry") to report bucket (lib TOPICS). From the
// mock-hints plan section 1.3 taxonomy.
const DISPLAY_BUCKET_TO_TOPIC = {
  'Arithmetic': 'Arithmetic & Number Sense',
  'Fractions': 'Fractions, Decimals & Percents',
  'Algebra': 'Algebra & Patterns',
  'Geometry': 'Geometry & Measurement',
  'Number Theory': 'Number Theory',
  'Counting': 'Counting, Probability & Logic',
};

// Topic + skill for one problem. Order: stored per-problem topic first
// (mock hints build), then the tags-file override, then the keyword
// classifier. Returns { topic, skill }.
function tagForProblem(kind, division, mockTestId, problemNumber, prompt, storedTopic, storedSkill) {
  const tags = loadContestTags();
  const n = String(problemNumber);
  // 1. Stored per-problem topic (mock hints build) wins. Two stored
  // forms are accepted: the exact report bucket, or the display form
  // "Bucket: Specific skill" (mapped through the taxonomy above, with
  // the text after the colon as the skill). Anything else falls
  // through, so a bad stored value can never produce an off-list topic.
  if (storedTopic && TOPICS.includes(storedTopic)) {
    return { topic: storedTopic, skill: storedSkill || '' };
  }
  if (storedTopic) {
    const colon = String(storedTopic).indexOf(':');
    const bucket = (colon >= 0 ? String(storedTopic).slice(0, colon) : String(storedTopic)).trim();
    const mapped = DISPLAY_BUCKET_TO_TOPIC[bucket];
    if (mapped) {
      return { topic: mapped, skill: storedSkill || (colon >= 0 ? String(storedTopic).slice(colon + 1).trim() : '') };
    }
  }
  // 2. Tags-file override (mock: tags.mock[mockTestId][n]; contest:
  //    tags.contest[division][n]).
  if (kind === 'contest') {
    const entry = tags.contest && tags.contest[division] && tags.contest[division][n];
    if (entry && entry.topic) return { topic: entry.topic, skill: entry.skill || '' };
  } else if (mockTestId) {
    const entry = tags.mock && tags.mock[mockTestId] && tags.mock[mockTestId][n];
    if (entry && entry.topic) return { topic: entry.topic, skill: entry.skill || '' };
  }
  // 3. Keyword classifier last.
  return { topic: classifyTopic(prompt), skill: '' };
}

// ---- Report keys ----
// One purchase covers ONE test: one contest attempt or one mock attempt.
//   contest: contest-2027-02-20
//   mock:    mock-d1-m1-2026-12-a42  (attempt id 42 of mock d1-m1, version 2026-12)
function contestReportKey(contestKey) {
  return 'contest-' + String(contestKey || '').trim();
}
function mockReportKey(mockTestId, version, attemptId) {
  return 'mock-' + String(mockTestId) + '-' + String(version) + '-a' + String(attemptId);
}
function parseReportKey(key) {
  const k = String(key || '').trim();
  let m = /^contest-(\d{4}-\d{2}-\d{2})$/.exec(k);
  if (m) return { kind: 'contest', contestKey: m[1], key: k };
  m = /^mock-(d[12]-m\d+)-(\d{4}-\d{2})-a(\d+)$/.exec(k);
  if (m) return { kind: 'mock', mockTestId: m[1], version: m[2], attemptId: Number(m[3]), key: k };
  return null;
}

// ---- Small helpers ----
function divisionLabel(division) {
  return division === 'division-1'
    ? 'Division 1 (Grades 4 to 6)'
    : division === 'division-2'
      ? 'Division 2 (Grades 7 to 8)'
      : String(division || '');
}
// "February 20, 2027 Contest" from a contest key like '2027-02-20'.
function contestLabel(contestKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(contestKey || ''));
  if (!m) return String(contestKey || 'Contest');
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return months[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1] + ' Contest';
}
function fmtMMSS(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds || 0));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function pctOf(correct, total) {
  if (!total) return 0;
  return Math.round((100 * correct) / total);
}

// Per-question durations from first-answer timestamps. times is
// {questionNumber: ISO timestamp}; startedAt is the session start.
// Durations are assigned in timestamp order (the order the student
// answered), so a question answered late gets the time spent just
// before it. Returns {questionNumber: seconds} (unanswered: absent).
function perQuestionSeconds(times, startedAt) {
  const out = {};
  if (!times || typeof times !== 'object') return out;
  const entries = Object.entries(times)
    .map(([q, t]) => ({ q: String(q), ms: Date.parse(t) }))
    .filter((e) => Number.isFinite(e.ms) && Number(e.q) >= 1 && Number(e.q) <= TOTAL_QUESTIONS)
    .sort((a, b) => a.ms - b.ms);
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return out;
  let prev = startMs;
  for (const e of entries) {
    const dur = Math.max(0, Math.round((e.ms - prev) / 1000));
    out[e.q] = dur;
    prev = e.ms;
  }
  return out;
}

// ---- Rank / percentile / division averages ----
// sessions: [{id, score, elapsedSeconds, answers}] for every submitted
// student in the same division for this test. Ties share a rank on an
// exact score+time tie, mirroring the certificate places.
function rankStats(sessions, myId, myScore, myElapsed) {
  const total = sessions.length;
  if (total < 1) return { rank: null, total: 0, percentile: null, divisionAverage: null };
  const avg = sessions.reduce((a, s) => a + (s.score || 0), 0) / total;
  // Rank: 1 + number of students strictly ahead (higher score, or same
  // score with a faster time). An exact score+time tie shares the rank.
  let ahead = 0;
  let below = 0;
  for (const s of sessions) {
    if (s.id === myId) continue;
    if ((s.score || 0) > myScore) ahead += 1;
    else if ((s.score || 0) === myScore && (s.elapsedSeconds || 0) < (myElapsed || 0)) ahead += 1;
    if ((s.score || 0) < myScore) below += 1;
  }
  const rank = ahead + 1;
  // Percentile: share of the OTHER students beaten, so a lone student
  // gets no percentile (not enough students yet).
  const percentile = total >= 2 ? Math.round((100 * below) / (total - 1)) : null;
  return { rank, total, percentile, divisionAverage: Math.round(avg * 10) / 10 };
}

// ---- The report builder ----
// input: {
//   kind: 'contest' | 'mock',
//   testLabel, division, divisionLabel, contestDate, submittedAt,
//   studentName, grade, problems: [{number, prompt, options, correctAnswer, working}],
//   answers: {questionNumber: chosen option text},
//   answerTimes: {questionNumber: ISO} | null,
//   session: {id, score, elapsedSeconds, startedAt},
//   sessions: [all submitted sessions in this division for this test, incl. this one],
//   mockTestId, version (mock only)
// }
// Every number in the output is derived from these inputs. Anything
// that cannot be computed from real data is omitted or marked null.
function buildScoreReport(input) {
  const problems = (input.problems || []).slice().sort((a, b) => a.number - b.number);
  const answers = input.answers || {};
  const total = problems.length || TOTAL_QUESTIONS;
  const counts = problems.reduce((c, p) => { const a = answers[String(p.number)]; if (a == null || a === '') c.blank++; else if (a === p.correctAnswer) c.correct++; else c.wrong++; return c; }, { correct: 0, wrong: 0, blank: 0 });
  const score = input.session.score != null ? input.session.score : Math.round((counts.correct - counts.wrong * 0.5 + counts.blank * 0.25) * 100) / 100;
  // DB rows use snake_case (elapsed_seconds, started_at); accept camelCase too.
  const elapsed = input.session.elapsed_seconds != null
    ? input.session.elapsed_seconds
    : (input.session.elapsedSeconds || 0);
  const startedAt = input.session.started_at || input.session.startedAt || null;
  const times = perQuestionSeconds(input.answerTimes || null, startedAt);
  const hasTimes = Object.keys(times).length > 0;

  // Per-question rows, with topic + skill tags.
  const questions = problems.map((p) => {
    const tag = tagForProblem(input.kind, input.division, input.mockTestId, p.number, p.prompt, p.topic, p.skill);
    const yourAnswer = answers[String(p.number)] != null ? answers[String(p.number)] : null;
    return {
      number: p.number,
      prompt: p.prompt,
      options: p.options || [],
      yourAnswer,
      correctAnswer: p.correctAnswer,
      working: p.working || '',
      workingDiagram: p.workingDiagram || '',
      correct: yourAnswer === p.correctAnswer,
      blank: yourAnswer == null,
      points: yourAnswer == null ? 0.25 : yourAnswer === p.correctAnswer ? 1 : -0.5,
      topic: tag.topic,
      skill: tag.skill,
      seconds: hasTimes ? (times[String(p.number)] != null ? times[String(p.number)] : null) : null,
    };
  });

  // Per-topic rollup: student accuracy vs division accuracy.
  const byTopic = new Map();
  for (const q of questions) {
    if (!byTopic.has(q.topic)) byTopic.set(q.topic, { name: q.topic, correct: 0, total: 0, numbers: [], missed: [] });
    const t = byTopic.get(q.topic);
    t.total += 1;
    t.numbers.push(q.number);
    if (q.correct) t.correct += 1;
    else t.missed.push(q);
  }
  // Division average per topic: all submitted answers on that topic's
  // questions, correct / total. Unanswered counts as incorrect, matching
  // scoring.
  const sessions = input.sessions || [];
  for (const t of byTopic.values()) {
    let divCorrect = 0;
    let divTotal = 0;
    for (const s of sessions) {
      const a = s.answers || {};
      for (const n of t.numbers) {
        divTotal += 1;
        const prob = problems.find((p) => p.number === n);
        if (prob && a[String(n)] === prob.correctAnswer) divCorrect += 1;
      }
    }
    t.divisionAveragePercent = divTotal ? Math.round((100 * divCorrect) / divTotal) : null;
    t.percent = pctOf(t.correct, t.total);
    t.color = (TOPIC_META[t.name] && TOPIC_META[t.name].color) || '#2DD4BF';
  }
  const topics = [...byTopic.values()].sort((a, b) => (a.percent - b.percent) || (a.name < b.name ? -1 : 1));

  // Difficulty by problem order (easiest to hardest): Q1-4 Easy, Q5-9
  // Medium, Q10-15 Hard, matching the approved sample.
  const diffGroups = [
    { label: 'Easy', range: [1, 4], numbers: questions.filter((q) => q.number >= 1 && q.number <= 4) },
    { label: 'Medium', range: [5, 9], numbers: questions.filter((q) => q.number >= 5 && q.number <= 9) },
    { label: 'Hard', range: [10, 15], numbers: questions.filter((q) => q.number >= 10 && q.number <= 15) },
  ].map((g) => {
    const correct = g.numbers.filter((q) => q.correct).length;
    let divCorrect = 0;
    let divTotal = 0;
    for (const s of sessions) {
      const a = s.answers || {};
      for (const q of g.numbers) {
        divTotal += 1;
        if (a[String(q.number)] === q.correctAnswer) divCorrect += 1;
      }
    }
    return {
      label: g.label,
      questions: g.numbers.length,
      correct,
      total: g.numbers.length,
      percent: pctOf(correct, g.numbers.length),
      divisionAveragePercent: divTotal ? Math.round((100 * divCorrect) / divTotal) : null,
    };
  });

  // Strengths: 100% on a topic with 2+ questions, or well above the
  // division average on a topic. Plus a Strong Start when the first 10
  // are mostly correct.
  const strengths = [];
  for (const t of topics) {
    if (t.total >= 2 && t.correct === t.total) {
      strengths.push({
        topic: t.name,
        correct: t.correct,
        total: t.total,
        percent: 100,
        numbers: t.numbers,
        note: 'Perfect, including the harder questions in this topic. No slips here.',
        evidence: 'Division average on these questions was ' + (t.divisionAveragePercent != null ? t.divisionAveragePercent + '%' : 'not available yet') + '.',
      });
    } else if (t.total >= 2 && t.divisionAveragePercent != null && t.percent >= t.divisionAveragePercent + 25) {
      strengths.push({
        topic: t.name,
        correct: t.correct,
        total: t.total,
        percent: t.percent,
        numbers: t.numbers,
        note: 'Well above the division in this topic.',
        evidence: 'Division average on these questions was ' + t.divisionAveragePercent + '%.',
      });
    }
  }
  const firstTen = questions.filter((q) => q.number <= 10);
  const firstTenCorrect = firstTen.filter((q) => q.correct).length;
  if (firstTen.length >= 8 && firstTenCorrect >= 8) {
    strengths.push({
      topic: 'Strong Start',
      correct: firstTenCorrect,
      total: firstTen.length,
      percent: pctOf(firstTenCorrect, firstTen.length),
      numbers: firstTen.filter((q) => q.correct).map((q) => q.number),
      note: 'Starts contests well. Confidence and warm-up are not an issue.',
      evidence: firstTenCorrect + ' of the first ' + firstTen.length + ' questions correct.',
    });
  }

  // Shop drill pack that matches a weak topic, for the student's
  // division. Gap-only (2+ misses): a single miss is a watch, not a
  // reason to buy a pack. Arithmetic and Fractions have no matching
  // pack, so they get free practice only, never a forced mapping.
  // Titles are the exact shop titles; every pack is $4.99.
  function recommendedPackFor(topic, division) {
    const packs = {
      'Number Theory': ['AMC 8 Number Theory Drill', 'AMC 10 Number Theory Drill'],
      'Counting, Probability & Logic': ['AMC 8 Counting and Probability Drill', 'AMC 10 Counting and Probability Drill'],
      'Algebra & Patterns': ['AMC 8 Algebra Drill', 'AMC 10 Algebra Drill'],
      'Geometry & Measurement': ['AMC 8 Geometry Drill', 'AMC 10 Geometry Drill'],
    };
    const titles = packs[topic];
    if (!titles) return null;
    return { title: titles[division === 'division-2' ? 1 : 0], priceCents: 499 };
  }

  // Weak spots: a topic below the division average, or under 50%.
  // A single miss in a topic is a "watch", not a confirmed weakness.
  const weakSpots = [];
  for (const t of topics) {
    const belowAvg = t.divisionAveragePercent != null && t.percent < t.divisionAveragePercent;
    const low = t.percent < 50;
    if (!belowAvg && !low) continue;
    const meta = TOPIC_META[t.name] || TOPIC_META['Arithmetic & Number Sense'];
    const missed = t.missed;
    const severity = missed.length >= 2 ? 'gap' : 'watch';
    const wrongAnswers = missed.map((q) => 'Q' + q.number + ': chose ' + JSON.stringify(q.yourAnswer == null ? '(no answer)' : q.yourAnswer) + ', correct answer ' + JSON.stringify(q.correctAnswer)).join('; ');
    weakSpots.push({
      topic: t.name,
      correct: t.correct,
      total: t.total,
      percent: t.percent,
      numbers: t.numbers,
      missedNumbers: missed.map((q) => q.number),
      severity,
      cost: missed.length,
      cause: severity === 'gap'
        ? 'Biggest gap in this topic, cost ' + missed.length + ' point' + (missed.length === 1 ? '' : 's') + '. ' + wrongAnswers + '. The likely cause is ' + meta.cause + '.'
        : 'Only one miss here, so this is a watch, not a confirmed weakness. ' + wrongAnswers + '.',
      fix: meta.fix + '.',
      practice: meta.practice,
      recommendedPack: severity === 'gap' ? recommendedPackFor(t.name, input.division) : null,
    });
  }
  weakSpots.sort((a, b) => (b.cost - a.cost) || (a.percent - b.percent));

  // Pacing, from real per-question times only. Without times, the
  // section is omitted (hasTimes false) rather than guessed.
  let timeAnalysis = { hasTimes: false, averageSeconds: null, fastest: null, longest: null, rushed: [] };
  if (hasTimes) {
    const timed = questions.filter((q) => q.seconds != null);
    const avg = timed.length ? Math.round(timed.reduce((a, q) => a + q.seconds, 0) / timed.length) : null;
    let longest = null;
    let fastest = null;
    for (const q of timed) {
      if (!longest || q.seconds > longest.seconds) longest = { number: q.number, seconds: q.seconds, correct: q.correct };
      if (!fastest || q.seconds < fastest.seconds) fastest = { number: q.number, seconds: q.seconds, correct: q.correct };
    }
    // Rushed: a missed question in the last 5 answered in under 45 seconds.
    const rushed = questions
      .filter((q) => q.number >= 11 && !q.correct && q.seconds != null && q.seconds < 45)
      .map((q) => ({ number: q.number, seconds: q.seconds }));
    // A stall: the longest time, when it is over 2:30 and was missed.
    const stall = longest && longest.seconds >= 150 && !longest.correct ? longest : null;
    timeAnalysis = { hasTimes: true, averageSeconds: avg, fastest, longest, stall, rushed };
  }

  // Verdict: one sentence naming the biggest gap and what it cost.
  const firstName = String(input.studentName || 'The student').split(' ')[0];
  let verdict = '';
  let projected = null;
  if (counts.correct === total) {
    verdict = firstName + ' got every question right. There is no gap to fix, the next step is harder problems, not more practice on this level.';
  } else if (weakSpots.length && weakSpots[0].severity === 'gap') {
    const top = weakSpots[0];
    const recoverable = top.cost;
    const projectedScore = Math.min(total, Math.round((score + recoverable * 1.5) * 100) / 100);
    verdict = firstName + ' does not have a math problem, ' + firstName + ' has a ' + top.topic.toLowerCase() + ' problem. Fixing ' + top.topic.toLowerCase() + ' alone would have moved this score from ' + score + '/' + total + ' to ' + projectedScore + '/' + total + '.';
    projected = { score: projectedScore, total, note: 'If ' + top.topic.toLowerCase() + ' clicks, the same performance next time projects to ' + projectedScore + '/' + total + '.' };
  } else if (weakSpots.length) {
    const top = weakSpots[0];
    verdict = firstName + ' lost points in ' + top.topic.toLowerCase() + ', but only one question there, so this looks like a slip or a rushed answer rather than a gap. The score is close to the ceiling already.';
  } else {
    verdict = firstName + ' scored above the division average in every topic. No single topic cost points, the misses were spread out.';
  }

  // Two-week practice plan, built only from this test's weak spots.
  const plan = [];
  const gapTopics = weakSpots.filter((w) => w.severity === 'gap');
  const watchTopics = weakSpots.filter((w) => w.severity === 'watch');
  if (gapTopics.length) {
    const w1 = gapTopics[0];
    plan.push({
      title: 'Week 1: Fix ' + w1.topic + ' (the ' + w1.cost + '-point gap)',
      items: w1.practice,
    });
    const w2items = [];
    if (gapTopics[1]) w2items.push(...gapTopics[1].practice.slice(0, 2));
    else if (watchTopics[0]) w2items.push(...watchTopics[0].practice.slice(0, 2));
    if (timeAnalysis.stall || timeAnalysis.rushed.length) {
      w2items.push({ title: 'One timed mock with a skip rule', detail: 'Stuck at 2:30? Circle it, move on, come back at the end. Practice it once before the next contest.' });
    } else if (gapTopics[0].practice[2]) {
      w2items.push(gapTopics[0].practice[2]);
    }
    plan.push({
      title: 'Week 2: ' + (gapTopics[1] ? gapTopics[1].topic : (watchTopics[0] ? watchTopics[0].topic + ' + Contest Pacing' : 'Contest Pacing')),
      items: w2items.slice(0, 3),
    });
  } else if (watchTopics.length) {
    plan.push({
      title: 'Week 1: Shore up ' + watchTopics[0].topic,
      items: watchTopics[0].practice.slice(0, 3),
    });
    plan.push({
      title: 'Week 2: Stretch, not repair',
      items: [
        { title: 'One timed mock at the next level up', detail: 'Take a mock test one test number higher than usual and review every miss the same day.' },
        { title: 'Alcumus, one level above comfort', detail: 'Free on AoPS. Stop when the level feels easy and move up.' },
        { title: 'Redo the missed questions cold', detail: 'A week later, redo every missed question from this test without looking at the answers.' },
      ],
    });
  } else {
    plan.push({
      title: 'Week 1: Maintenance + stretch',
      items: [
        { title: 'One timed mock at the next level up', detail: 'Take a mock test one test number higher than usual and review every miss the same day.' },
        { title: 'Alcumus, one level above comfort', detail: 'Free on AoPS. Stop when the level feels easy and move up.' },
        { title: 'Redo the missed questions cold', detail: 'A week later, redo every missed question from this test without looking at the answers.' },
      ],
    });
    plan.push({
      title: 'Week 2: Keep the streak',
      items: [
        { title: 'Two short mixed sets', detail: '10 problems each, mixed topics, timed at 15 minutes per set.' },
        { title: 'Teach one problem to someone else', detail: 'Explaining a hard problem out loud is the fastest way to lock it in.' },
        { title: 'Rest before the next contest', detail: 'No new material the day before. A fresh mind beats one more drill.' },
      ],
    });
  }

  const stats = rankStats(sessions, input.session.id, score, elapsed);
  const missedCount = counts.wrong + counts.blank;

  return {
    ok: true,
    reportKey: input.reportKey,
    kind: input.kind,
    testLabel: input.testLabel,
    division: input.division,
    divisionLabel: input.divisionLabel,
    contestDate: input.contestDate || null,
    submittedAt: input.submittedAt || null,
    studentName: input.studentName,
    grade: input.grade,
    score,
    correctCount: counts.correct, wrongCount: counts.wrong, blankCount: counts.blank, answeredCount: counts.correct + counts.wrong,
    total,
    percent: pctOf(score, total),
    rank: stats.rank,
    totalStudents: stats.total,
    percentile: stats.percentile,
    divisionAverage: stats.divisionAverage,
    elapsedSeconds: elapsed,
    missedCount,
    verdict,
    projected,
    strengths,
    weakSpots,
    topics: topics.map((t) => ({
      name: t.name,
      correct: t.correct,
      total: t.total,
      percent: t.percent,
      divisionAveragePercent: t.divisionAveragePercent,
      numbers: t.numbers,
      color: t.color,
      detail: t.percent === 100
        ? 'Strength. Every question in this topic correct.'
        : (t.divisionAveragePercent != null && t.percent < t.divisionAveragePercent
          ? 'Behind the division here. See the weak spots above for the cause and the fix.'
          : 'At or above the division average.'),
    })),
    difficulty: diffGroups,
    time: timeAnalysis,
    questions,
    practicePlan: plan,
    parents: {
      priority: gapTopics.length ? gapTopics[0].topic : (watchTopics.length ? watchTopics[0].topic : 'None, this was a strong test'),
      strength: strengths.length ? strengths[0].topic : 'Balanced across topics',
      watch: gapTopics.length
        ? 'Next test: does the ' + gapTopics[0].topic.toLowerCase() + ' bar move? This report makes progress measurable.'
        : 'Next test: hold the level and push into harder problems.',
    },
  };
}

module.exports = {
  TOPICS,
  TOPIC_META,
  classifyTopic,
  tagForProblem,
  loadContestTags,
  contestReportKey,
  mockReportKey,
  parseReportKey,
  perQuestionSeconds,
  rankStats,
  buildScoreReport,
  fmtMMSS,
  ordinal,
  divisionLabel,
  contestLabel,
};
