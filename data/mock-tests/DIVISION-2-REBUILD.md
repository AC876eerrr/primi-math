# Division 2 Mock Test Rebuild — Report

**Date:** 2026-11-29. **File:** `~/workspace/prime-time-math/data/mock-tests/division-2.json`
(old-bar file backed up to `~/workspace/d2-rebuild/division-2-oldbar.json.bak`).
**Builder:** `~/workspace/d2-rebuild/build.py` (with inline brute-force / SymPy
asserts). **Verification:** `~/workspace/d2-rebuild/verify2.py`.
**Repeat check:** `~/workspace/d2-rebuild/check_repeats.py`
(output `~/workspace/d2-rebuild/repeats_out.txt`).

## The bar applied

Anderson reviewed the old mock samples and said "still way way too easy" — the
per-grade pool is judged too easy and is no longer the bar. The old Grade 8
samples already included AIME-level problems (a⁴+b⁴ from a+b and ab,
Langley's Adventitious Angles) and he still called them too easy.

**New bar (Division 2, grades 6–8):** every problem genuinely demanding —
multi-step, insight-driven, with traps and non-obvious approaches. Mid
problems at hard-AIME level; the top problems in each test push into
hard-AIME / early-olympiad territory (the hardest a strong 7th/8th grader
can still solve with real insight). Routine computation, single-trick
problems, and anything a good student dispatches quickly do not belong.

**Audit result:** the pool was audited against this bar. Grade 6 pool:
essentially nothing meets it (all routine). Grade 7: one problem. Grade 8:
nine problems. **Kept 10 / wrote fresh 140.** The a⁴+b⁴ problem was NOT
kept — Anderson already called it too easy.

### Kept pool problems (verbatim)

| Slot | Source | Problem | Answer |
|---|---|---|---|
| T6#11 | g8 T2#2 | Largest power of 3 dividing 100! (Legendre) | 48 |
| T7#12 | g8 T2#4 | Derangements of 6 | 265 |
| T7#13 | g8 T8#5 | Three cards from a deck, all different suits | 169/425 |
| T8#13 | g8 T1#13 | Volume of a regular octahedron, edge 2 | 8√2/3 |
| T8#14 | g8 T7#8 | Common chord of circles radii 6 and 8, centers 10 apart | 48/5 |
| T9#12 | g8 T7#3 | Median of a 5, 7, 6 triangle (Apollonius) | 2√7 |
| T9#14 | g8 T1#10 | Minimum of √(x²+1) + √((x−4)²+9) (reflection) | 4√2 |
| T10#10 | g7 T5#6 | Smallest n with n²+n+41 composite (Euler polynomial) | 40 |
| T10#13 | g8 T8#2 | gcd of all numbers n³−n | 6 |
| T10#15 | g8 T1#3 | Langley's Adventitious Angles | 10° |

### Example problems showing the bar

1. **Test 10 #14 (hard-AIME / early-olympiad):** "In triangle ABC,
   AB = 10, AC = 14, and BC = 12. What is the area of the triangle formed
   by the feet of the altitudes of triangle ABC?" — needs Heron for the
   area (24√6), the cosines of all three angles, and the orthic-triangle
   area formula 2·K·cos A·cos B·cos C. Answer 912√6/245.
2. **Test 10 #15 (kept, classic olympiad):** Langley's Adventitious
   Angles — find angle DEB in the 20°/50° construction. Answer 10°.
3. **Test 1 #15 (hard-AIME):** "What is the smallest positive integer n
   such that 2ⁿ − 1 is divisible by 49?" — the multiplicative order of 2
   modulo 49; the order mod 7 is 3 but it lifts to 21 mod 49. Answer 21.

## Per-test grade mixes (5/5/5 every test; 50/50/50 overall)

| Test | Grade 6 | Grade 7 | Grade 8 | Kept | Fresh |
|---|---|---|---|---|---|
| 1 | 5 | 5 | 5 | 0 | 15 |
| 2 | 5 | 5 | 5 | 0 | 15 |
| 3 | 5 | 5 | 5 | 0 | 15 |
| 4 | 5 | 5 | 5 | 0 | 15 |
| 5 | 5 | 5 | 5 | 0 | 15 |
| 6 | 5 | 5 | 5 | 1 (#11) | 14 |
| 7 | 5 | 5 | 5 | 2 (#12, #13) | 13 |
| 8 | 5 | 5 | 5 | 2 (#13, #14) | 13 |
| 9 | 5 | 5 | 5 | 2 (#12, #14) | 13 |
| 10 | 5 | 5 | 5 | 3 (#10, #13, #15) | 12 |
| **Total** | **50** | **50** | **50** | **10** | **140** |

Each test is ordered easiest → hardest within the test (problem 1 easiest,
15 hardest); later tests are harder than earlier ones.

## Verification results

- **Builder inline asserts (62):** every fresh problem whose answer is
  computable was verified by brute force or SymPy in `build.py` — all pass.
  Hard problems were verified by a second method (e.g. Langley by numeric
  coordinates and law of sines; the reflection minimum by numeric scan;
  the orthic area by direct cosine computation).
- **`verify2.py`: 74 PASS, 0 FAIL.** 10 kept pool problems re-solved
  independently from scratch + 50 spot-checks (problems #1, #4, #7, #11,
  #14 in every test) + 14 checks for the round-3/4/5 replacement problems.
  Spot-check vs stored answers: **0 mismatches**.
- **Mistakes caught and fixed by verification:** sum of n with 2n−1 prime
  (first asserted 2323, true value 2135); Mersenne count (first said 9,
  true value 10 — M89 forgotten); T5#8 minimum (first thought 2√3, true
  minimum 4); two duplicate-option sets; one garbled prompt; several
  wrong workings.
- **Structure:** 10 tests × 15 problems = 150; all prompts unique; every
  problem has 4 distinct options with exactly one correct answer and a
  short working; titles "Division 2 Mock Test N"; problem numbers 1–15.

## Repeat check — 0 genuine repeats

Corpus: 150 new + 30 January + 150 rebuilt Division 1 + 350 unused pool
= 680 problems. The normalizer replaces every digit with `#` and strips
punctuation, so Jaccard 1.00 often means only a shared short frame
("What is the value of …?", "How many positive integers n ≤ # satisfy
that … is divisible by #?"). **Genuine repeat = same mathematical problem
with only numbers/names changed — same solution method AND same
structure.** Frame-only collisions are not repeats (same standard as
`REPEAT-TRIAGE.md`).

- Round 2: 39 exact + 577 near flagged (321 involving NEW) → triage drove
  13 replacements.
- Round 3: 33 exact + 493 near (231 involving NEW) → triage found 4 more
  genuine pairs → 4 replacements.
- Round 4: 32 exact + 491 near → triage found 3 more genuine pairs → 3
  replacements.
- Round 5 (final): 32 exact + 489 near = 521 pairs, **every NEW-involving
  pair hand-triaged: 0 genuine repeats.**

Genuine pairs fixed across the rounds (each replaced with a fresh problem
at the same slot's grade): same-expression different-modulus pairs
(n²+n div by 3 vs div by 7; (n+1)(n+2) div by 6 vs div by 7; n²+n+1 div
by 3 (Jan) vs div by 7); exponential-congruence pairs reducing to the same
parity argument; conjugate/nested-radical evaluations; "divisible by a or
b but not by c" vs the pool's identical frame; two-draw marble problems
with swapped counts; three-dice sum problems; "exactly 2 red" marble
problems; twin-prime vs Sophie-Germain counting; book-arrangement problems
sharing the "A not first" core; coin-flip "exactly k heads" problems;
sum-of-divisors of 48 vs of 2⁴·3³ (identical computation); the
"first 20 odd numbers" sum vs January Division 1 #9.

- **Official checker** (`scripts/check-mock-repeats.py`, 330 problems:
  300 mock + 30 January): exits 1 with 5 EXACT pairs — all five are
  frame-only collisions already triaged above (JAN #14 vs T2#13, different
  sequences; T2#14 vs T3#15 and vs T9#13, different expressions; T2#11
  vs T5#3 and vs T10#1, different remainders). This matches the prior
  round's precedent: the checker flags frames, and the January set itself
  fails its own check the same way. **Genuine repeats: 0.**

## Notation

`/tmp/normalize_notation.py --apply` run on the final file. Note: the
original `/tmp` script was lost when `/tmp` was wiped during this rebuild;
it was recreated at `~/workspace/d2-rebuild/normalize_notation.py`
(persistent storage) and re-run. Result: **0 caret exponents converted,
0 caret characters (`^`) in the file** — verified by independent grep and
a Python count over prompts, options, answers, and workings. Real Unicode
superscripts/subscripts throughout (2⁵, 3ˣ, aₙ₊₁ style). The single
underscore in the file is prose in T9#11's working ("log_b a" explaining
the change-of-base formula), not a subscript.

## What was NOT touched

`division-1.json`, the January files, app code, shop, seed scripts, cron
job. Nothing deployed. No Stripe work.
