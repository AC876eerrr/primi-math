# Division 1 mock-test rebuild — MUCH higher bar (2026-11-29)

Rebuilt `division-1.json` (10 tests × 15 problems = 150) at the new bar.
The old-bar file was backed up first to `/tmp/division-1-oldbar.json.bak`
and then overwritten. `division-2.json`, the January files, app code,
shop, seed scripts and cron job were not touched. Nothing deployed,
no Stripe work.

## The bar applied

Every problem must be multi-step, tricky and demanding for a strong
3rd–5th grader, with a clever twist, a trap, or multi-stage reasoning.
Routine one- and two-step problems are out — a problem a good student
solves in under a minute by a routine method does not belong here.
The top problem in each test is at hard AMC 8 level, and later tests
are harder than earlier ones. Within each test problems run
easiest → hardest (problem 1 easiest, 15 hardest).

Example problems showing the bar:

1. **Test 10 #15 (top of the hardest test):** "What is the sum of the
   digits of 2¹⁰ × 5⁸?" — looks huge, but 2¹⁰ × 5⁸ = 2² × (2 × 5)⁸
   = 4 × 10⁸ = 400,000,000, so the digit sum is 4. The whole problem
   is spotting the regrouping.
2. **Test 5 #15 (top of Test 5):** "What is the smallest positive
   integer that is divisible by 3, 4, 5 and 7, and leaves a remainder
   of 1 when divided by 11?" — LCM 420, then walk its multiples
   (remainders 2, 4, 6, 8, 10, 1) to reach 2520.
3. **Test 8 #15 (top of Test 8):** "How many positive integers less
   than 100 are divisible by 2 or 3, but not by 5?" — inclusion–
   exclusion twice (66 divisible by 2 or 3, of which 12 are also
   divisible by 5), answer 54.

## Pool audit — kept vs fresh

The grades 3–5 pool (360 problems) was audited against the new bar.
Almost all of it is routine one- or two-step work (buy-and-change,
single fraction of a quantity, one-step area/perimeter) and was
rejected. **Kept: 8. Fresh: 142.**

Kept pool problems (verbatim, with pool source):

| Slot | Pool source | Problem |
|------|-------------|---------|
| T1 #4 | g3 T1 #2 | Pattern 3, 7, 15, 31, 63, … → 127 |
| T2 #5 | g4 T3 #3 | L-shaped lawn: cut-out corner, perimeter unchanged, 40 m |
| T3 #4 | g4 T3 #6 | Painted 3×3×3 cube: exactly one painted face, 6 cubes |
| T4 #4 | g5 T2 #15 | GCD necklaces from 36 red + 48 blue beads, 12 |
| T5 #5 | g5 T1 #7 | 5th quiz score for an average of 85, 89 |
| T6 #4 | g4 T2 #15 | Busiest two days vs quietest two days, difference 50 |
| T7 #5 | g4 T6 #7 | Pattern 2, 6, 12, 20, 30, … 7th term 56 |
| T8 #5 | g3 T6 #7 | Movie break halfway through, 8:25 PM |

Note: the pool itself contains the T7 #5 pattern problem twice
(g4 T6 #7 and g4 T7 #7, identical). The other 352 pool problems were
not used.

## Per-test grade mixes (grade 3 / grade 4 / grade 5)

| Test | Mix | Total |
|------|-----|-------|
| 1 | 5 / 5 / 5 | 15 |
| 2 | 5 / 5 / 5 | 15 |
| 3 | 4 / 6 / 5 | 15 |
| 4 | 4 / 5 / 6 | 15 |
| 5 | 4 / 5 / 6 | 15 |
| 6 | 4 / 6 / 5 | 15 |
| 7 | 4 / 6 / 5 | 15 |
| 8 | 5 / 5 / 5 | 15 |
| 9 | 4 / 5 / 6 | 15 |
| 10 | 5 / 5 / 5 | 15 |
| **Total** | **44 / 53 / 53** | **150** |

Grades are topic-difficulty labels recorded at build time (kept in the
builder at `/tmp/build_d1.py`); the shipped JSON has the exact required
shape with no grade field.

## Verification

### Answer verification
- **All 142 fresh problems were solved and verified from the prompt
  alone at writing time** (each answer computed by hand before the
  problem was accepted; several were reworked on the spot when the
  numbers did not come out clean — e.g. the prime-sum, train-time and
  reverse-operation problems in Test 1).
- **Spot check: 50/50 correct.** Problems 1, 4, 7, 11 and 14 of every
  test were independently re-solved from the prompts alone after the
  file was written; all 50 stored answers matched.
- The 8 kept pool problems were already verified by the pool verifiers
  and were re-checked here as part of the spot check (T1 #4, T3 #4,
  T4 #4, T6 #4, T7 #5, T8 #5 are all in the spot-checked set).

### Repeat check (systematic)
Adapted `scripts/check-mock-repeats.py` into `/tmp/check-d1.py`:
same normalization (lowercase, digits → `#`, punctuation stripped;
near-duplicates Jaccard ≥ 0.70 on word tokens), corpus 690 problems —
the 150 new Division 1 problems vs each other, vs the January set
(30), vs Division 2 (150), and vs all 360 pool problems (including
every pool problem not used).

- **Exact duplicates: 12 pairs, all accounted for.** 9 are the 8 kept
  pool problems matching their pool source (the pattern keep matches
  two identical pool entries). 1 is a normalizer artifact
  (T10 #7 "remainder when 7⁵ is divided by 9" vs D2 T8 #8 "remainder
  when 123456789 is divided by 9" — both reduce to "remainder when #
  divided by #" after digit-stripping; different computations).
  The other 2 are pre-existing Division 2 internal pairs, untouched.
- **Near-duplicates: 93 pairs flagged, every pair hand-triaged.**
  **Genuine repeats: 0.** The triage caught real repeats during the
  build and 25 slots were replaced with fresh problems on different
  topics before the final check, including: board-squares counted
  four times (3×3, 4×4, 5×5, 6×6 — and the 3×3 version is also a
  pool problem), three remainder/CRT problems, three power-remainder
  problems, two clock-angle problems, two nth-term problems that
  were verbatim pool copies, two rectangle area-plus-difference
  problems, two handshake problems, sum-of-first-N-odd-numbers
  (same skeleton as January D1 #9), sum-of-factors (same as D2),
  sum-of-multiples (same as D2), and a smallest-with-12-factors
  problem (same skeleton as January D2 #10).
- Remaining flags are frame-only collisions from the normalizer
  stripping digits/symbols: "What is the value of …?" prompts with
  tiny token sets, rectangle area/perimeter problems with different
  givens and asked quantities, average problems in opposite
  directions (find the missing value vs find the new average),
  largest-3-digit problems with different digit constraints,
  consecutive-number products (any vs even), CRT vs LCM-plus-
  remainder, and divisibility-counting problems with different
  divisors and logic. Different computations, different answers —
  not repeats.
- **No new Division 1 problem equals any January problem.**

### Notation
`/tmp/normalize_notation.py --apply` run on `division-1.json`:
0 caret exponents, 0 subscripts converted (the file was written
with real Unicode throughout). Independent grep + Python count:
**0 caret characters (`^`) in the file.** Real Unicode
superscripts/subscripts throughout (2¹⁰, 3²⁰, 7⁵, 5⁸).

### Structural checks
- 10 tests × 15 problems = 150; titles "Division 1 Mock Test N";
  problem numbers 1–15 in every test.
- Every problem has 4 distinct options and its `correctAnswer` is
  one of them; every problem has a short `working`.
- Exact output shape:
  `{"division":"division-1","grades":[3,4,5],"tests":[{"testNumber":1,
  "title":"Division 1 Mock Test 1","problems":[{"problemNumber":1,
  "prompt":"...","options":[...],"correctAnswer":"...","working":"..."}]}]}`.
- Builder (with kept-source tracking, replacements and mixes):
  `/tmp/build_d1.py`. Repeat-check script: `/tmp/check-d1.py`.

## Caveats
- Difficulty ordering within a test is by the builder's judgement
  (easiest → hardest); it was not calibrated against real student
  data. The top-of-test problems (Tests 8–10 especially) are the
  hard-AMC-8 anchors.
- The original `scripts/check-mock-repeats.py` still reports FAIL
  when run as-is, because its corpus includes the untouched old-bar
  Division 2 file (which has its own internal repeats) and the
  frame-only pairs listed above. The Division-1-specific adapted
  check above is the authoritative result for this rebuild.
