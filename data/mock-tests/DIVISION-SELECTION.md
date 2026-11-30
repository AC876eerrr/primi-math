# Division mock-test selection report (2026-11-29)

20 division mock tests built from the per-grade pool
(`grade-3.json` … `grade-8.json`, 48 tests / 720 problems).
Shop ids: Division 1 = `d1-m1` … `d1-m10`; Division 2 = `d2-m1` … `d2-m10`.
Each test: 15 problems, 30 minutes, problems ordered easiest → hardest.

## Selection method

- No difficulty field exists in the pool, so each problem got a heuristic
  difficulty score: grade offset within the division (lowest grade +0,
  middle +2, highest +4) plus prompt features (length, number count,
  hard-topic keywords, fractions, exponents, multi-step markers).
- Each grade's pool was sorted by score; tests 1–10 take successive slices
  in rising order, so later tests skew harder (Division 1 top score rises
  4.53 → 5.56 from Test 1 to Test 10; Division 2, 4.70 → 5.82).
- Within each test, problems are sorted by score ascending and renumbered
  1–15.
- Every problem is used at most once across all 20 tests (verified:
  300 selected problems = 300 unique pool sources).

## Grade mixes (problems per test from each grade's pool)

Each grade contributes exactly 50 problems per division (150 per division).

| Test | Division 1 (g3 / g4 / g5) | Division 2 (g6 / g7 / g8) |
|------|---------------------------|---------------------------|
| 1 | 6 / 5 / 4 | 6 / 5 / 4 |
| 2 | 5 / 6 / 4 | 5 / 6 / 4 |
| 3 | 5 / 5 / 5 | 5 / 5 / 5 |
| 4 | 4 / 6 / 5 | 4 / 6 / 5 |
| 5 | 5 / 4 / 6 | 5 / 4 / 6 |
| 6 | 6 / 4 / 5 | 6 / 4 / 5 |
| 7 | 4 / 5 / 6 | 4 / 5 / 6 |
| 8 | 5 / 6 / 4 | 5 / 6 / 4 |
| 9 | 6 / 4 / 5 | 6 / 4 / 5 |
| 10 | 4 / 5 / 6 | 4 / 5 / 6 |
| **Total** | **50 / 50 / 50** | **50 / 50 / 50** |

## Reused vs fresh

- **300 reused from the pool, 0 fresh problems written.** Every slot was
  filled from the pool, so no new problems had to be invented.
- The 10 swaps below are pool-to-pool replacements (same grade,
  closest difficulty score), not fresh problems.

## Hand-triaged swaps (10)

The first repeat check flagged 103 pairs. Ten division problems were
swapped out for same-grade pool replacements of the closest difficulty
score, because they were genuine same-skeleton repeats (or same-test
near-duplicates) rather than frame-only collisions:

| Slot | Removed (pool source) | Reason | Replacement (pool source) |
|------|----------------------|--------|---------------------------|
| D1 T9 #11 | g5 T7 #9 — sum of first 8 even numbers | Same skeleton as JAN g4 #7 (sum of first 12 even numbers), only n changed | g5 T8 #6 — greatest factor of 84 that is a multiple of 7 |
| D1 T5 #8 | g4 T3 #10 — Sara cuts ribbon | Same skeleton as JAN g4 #6 (Sara cuts ribbon), only numbers changed | g4 T4 #4 — factory makes 1,248 toys in 6 days |
| D1 T5 #15 | g5 T8 #11 — rectangle area 96, length 12, find width | Same rectangle area/length skeleton as D1 T3 #2, only numbers changed | g5 T7 #3 — cube edge 6 cm, total edge length |
| D2 T2 #3 | g6 T3 #2 — \|−15\| + \|8\| − \|−3\| | Same-test near-duplicate type with T2 #1 (short evaluate-expression) | g6 T4 #15 — GCD of 54 and 72 |
| D2 T1 #6 | g6 T1 #3 — 3(x + 5) = 42 | Same-test third "Solve for x" (T1 #4/#5/#6 all solve-for-x) | g6 T6 #15 — Mia/Noah fence-painting work rate |
| D2 T4 #1 | g6 T3 #13 — rectangle 54 cm / 17 cm, find width | Identical numbers/setup as JAN g4 #11, only asked quantity differs | g6 T3 #6 — bags of 2/5 kg from 6 kg of rice |
| D2 T4 #2 | g6 T7 #3 — rectangle 3x by x, perimeter 48 | Same-test adjacent rectangle-perimeter problem with T4 #1 | g6 T5 #10 — number increases 80 → 100, percent increase |
| D2 T5 #2 | g6 T8 #2 — (−8) × 3 + (−5) × (−6) | Same-test adjacent two-signed-product evaluation with T5 #1 | g6 T6 #6 — 2/3 of 3/4 of 48 |
| D2 T6 #14 | g8 T1 #9 — 3-digit numbers, digits sum to 12 | Same counting skeleton as JAN g8 #12 (n-digit numbers, digits sum to k) | g8 T6 #8 — arc length, radius 9, central angle 40° |
| D2 T7 #14 | g8 T7 #7 — coefficient of x in (x + 2)³ | Same binomial (x + 2) coefficient family as D2 T8 #11 | g8 T4 #11 — committee of 3 from 8, then choose a president |

## Repeat check (final)

Script: `/tmp/check-division-repeats.py` — same normalization as
`scripts/check-mock-repeats.py` (digits → `#`, punctuation stripped;
near-duplicates Jaccard ≥ 0.70 on word tokens). Corpus: the 300 division
problems vs each other, vs the old per-grade January set
(`january-grade-*.json`, 90 problems), and vs the rebuilt January set in
`problems-2027-01.json` (30 problems) — 420 problems total.

- Flagged: 18 exact + 83 near = 101 pairs, **every pair hand-triaged**.
- **Genuine repeats among the 300 division problems: 0.**
- **No division problem equals any January problem** (old or rebuilt set).
- What the flags actually were:
  - 3 exact + several near pairs are JAN-OLD == JAN-OLD (pre-existing
    January-internal pairs, untouched).
  - 12 exact + many near pairs are JAN-OLD == JAN-NEW verbatim copies —
    the parallel January rebuild reuses old January problems in the new
    set. Not touched; flagged here for the January worker (includes
    JAN-OLD g8 #12 "digits add up to 9" vs JAN-NEW division-2 #13
    "digits add up to 10", same skeleton with the target changed).
  - All remaining flags are frame-only collisions from the normalizer
    stripping digits/symbols: different expressions sharing
    "What is the value of …?" (e.g. (−6) × 4 − (−8) vs (2¹⁰ · 4⁵) / 8³),
    different "Solve for x" equations, different rectangle/square
    area↔perimeter directions, different LCM/counting targets, inverse
    sphere volume/radius, AM-GM vs completing-the-square minima, etc.
    Different computations, different answers — not repeats.

## Answer spot-check

100 problems solved independently from the prompts alone — 5 per test
(problem numbers 1, 4, 7, 11, 14 in every test), including all 10
swapped-in replacements: **100/100 stored answers correct.**
(The pool answers were already independently verified by six verifier
subagents on 2026-11-29; this is an additional check on the selected set.)

## Notation check

`/tmp/normalize_notation.py --apply` run on both division files:
0 caret exponents, 0 subscripts converted (pool was already normalized).
Independent grep + Python count over prompts, options, answers, working:
**0 caret characters (`^`) in either file.** Real Unicode superscripts /
subscripts throughout (2⁵, 3ˣ, aₙ₊₁ style).

## Structural checks (final)

- Division 1: 10 tests × 15 problems = 150; Division 2: 10 × 15 = 150.
- Problem numbers 1–15 in every test; titles "Division 1/2 Mock Test N".
- Every `correctAnswer` is one of the problem's 4 options.
- 300 unique pool sources, 0 duplicates; 0 problems from outside the pool.
- Pool files (`grade-*.json`) unmodified; January files, shop, server code,
  seed scripts, and cron job untouched. Nothing deployed, no Stripe work.
