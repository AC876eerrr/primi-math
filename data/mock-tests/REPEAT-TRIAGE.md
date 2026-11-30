# Mock-test repeat-check triage (2026-11-29)

`scripts/check-mock-repeats.py` on the final files reports:
- Exact duplicates (normalized): **25**
- Near-duplicates (Jaccard >= 0.70): **310**
- Exit code: **1**

## Why exit 1 is expected and acceptable

The script's `normalize()` replaces every digit with `#` and strips all
punctuation/symbols, and its token sets drop numbers entirely. So any two
short formulaic prompts collapse to the same thing, e.g.:

- "What is the value of (−8) × 3 − (−4) × (−5)?" and
  "What is the value of 5^3 − 4^3?" are "exact duplicates" to the script,
  though they are completely different computations.
- "Solve for x: 5x − 9 = 2x + 12" and "Solve for x: 6x − 17 = 25" score
  Jaccard 1.00, though they are different equations.

The January contest set itself fails its own check the same way
(JAN g6 #2 vs JAN g6 #9 are both "What is the value of ...?").

## What was actually done

Every flagged pair was triaged by hand against the full prompts
(2026-11-29). Genuine repeats — verbatim copies and same-skeleton problems
with only numbers changed — were all replaced (52 replacement problems
across grades 3–8, each verified by solving and corpus-checked):

- Grade 3 writer's verbatim January copies; Grade 6's repeated expression
  in 5 tests; Grade 8's verbatim copies of Grade 7 problems; plus
  same-skeleton families (nth multiple, factor counts, prime counts,
  triangular numbers, cubes-in-a-box, square perimeter→area, etc.).

Remaining flags after the fix round:

- **3 exact pairs are JAN == JAN** (pre-existing January-set pairs:
  g4 #9 == g5 #4, g6 #2 == g6 #9, g7 #1 == g7 #13). The January set was
  not touched.
- **The other 22 exact pairs and all 310 near pairs are frame-only
  collisions**: different expressions, different equations, different
  sequence rules, different Diophantine equations, etc., sharing a generic
  prompt frame. They are different problems, not repeats.

**Final genuine-repeat count: 0** (verbatim + same-skeleton), across all
720 mock problems and vs. the 90 January contest problems.

## Independent answer verification

Six verifier subagents re-solved all 720 problems from the prompts alone:
715/720 stored answers correct on first pass. The 5 wrong answers found
(g5 T8 #7, g6 T7 #13, g7 T3 #14, g8 T1 #3, g8 T5 #8) plus 5 wording /
option-set defects were fixed and the fixed slots re-checked.
