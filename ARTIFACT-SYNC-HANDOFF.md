# Prime Time Math — artifact sync handoff (Nov 29, 2026)

The standalone app (`~/workspace/prime-time-math/`, server.js + data/app.db)
is DONE and verified for the 2-division restructure (see the parent report).
This file is the handoff for the part that needs the artifact builder:
syncing the Muse artifacts `prime-time-math` (full app) and
`prime-time-math-public` (static page) to the same 2 divisions.

## Why this is a separate builder job

The subagent that restructured the standalone app has no artifact
edit/invoke tools (only restore/share/unshare), and the artifact's own
`AGENTS.md` forbids hand-editing `~/workspace/ts-spaces/<slug>/` files or
its `app.db`. More importantly, the artifact CANNOT hold the new set yet:

- `~/workspace/ts-spaces/prime-time-math/server/src/schema.ts` —
  `exam_problems` is keyed by `(grade, problem_number)`, grades 3–8.
- `server/src/actions.ts` — `saveProblemsOrganizer` validates
  `grade: z.number().int().min(3).max(8)` and caps at 90 problems
  (`PROBLEM_COUNT * GRADES.length`). There is no division field anywhere:
  registration, `gradeAnswers`, `startTest`, `submitTest`, `getStandings`,
  `getProblemsOrganizer`, and the client (`client/src/App.tsx`) are all
  per-grade (6 divisions).
- The January set currently in the artifact is the OLD per-grade set
  (90 problems, 5 caret-notation items, per the task brief) — it must be
  replaced entirely, not merged.

## What the builder must do (mirror the standalone app)

Mirror the standalone changes already made in `~/workspace/prime-time-math/`
(`db.js`, `server.js`, `scripts/seed-problems.js`, `public/app.js`,
`public/index.html`, `public/certificate.html` — read those diffs first;
they are the spec):

1. **Schema migration** (new `drizzle/0006_*.sql`): add a `division`
   column to `exam_problems` (and `signups`), keyed by
   `(division, problem_number)`; Division 1 = grades 3–5,
   Division 2 = grades 6–8. Drop/replace the old per-grade rows.
2. **Actions** (`server/src/actions.ts`): `registerSignup` maps grade →
   division and stores it; `startTest`/`submitTest`/`gradeAnswers` serve
   and grade against the student's division only; `getStandings` and
   certificates rank top 3 **per division**; `getProblemsOrganizer` /
   `saveProblemsOrganizer` take `division` (`division-1` / `division-2`)
   instead of `grade`, 15 slots per division, 30 total.
   Keep anti-cheat (tab-switch/focus-loss = no prizes), the 30-minute
   timer, the contest-day lock, and the automatic rollover (wipe contest
   tables, keep the cycle stamp).
3. **Client** (`client/src/App.tsx`): division tiles (2, not 6),
   registration shows the division for the chosen grade, portal shows
   the division, organizer Problems tab edits per division, standings
   per division.
4. **Load the January set** through the (restructured) organizer
   problem-saving action, from the payload file below — NOT by editing
   the artifact DB directly.
5. **Public page** (`~/workspace/ts-spaces/prime-time-math-public/index.html`,
   static, slug `prime-time-math-public`): change the division sections
   from 6 per-grade cards to 2 division cards:
   - Hero/fact line 217: `6` / "Grade divisions" → `2` / "Divisions".
   - Divisions section lines 229–241: replace the six
     "Grade N Division" cards with two cards — "Division 1 — Grades 3–5"
     and "Division 2 — Grades 6–8".
   - Lines 208, 232–233, 254, 259, 264, 267, 274–277, 286, 296–305:
     replace "every grade … its own division / per grade" copy with
     per-division copy (keep the grade picker itself — students still
     pick a grade 3–8, which maps to a division).
   - Do NOT re-share it publicly (no `artifact.share`).

## Payload (already prepared, problem text untouched)

`~/workspace/prime-time-math/artifact-january-division-payload.json`
— generated mechanically from `data/problems-2027-01.json` (reformat
only, zero text changes, zero `^` characters):

```json
{"contestDate": "2027-01-16",
 "problems": [{"division": "division-1", "problemNumber": 1,
               "prompt": "...", "options": ["...","...","...","..."],
               "correctAnswer": "..."}, ... 30 total ...]}
```

- 15 problems for `division-1`, 15 for `division-2` (problemNumber 1–15
  each), exactly matching `data/problems-2027-01.json`.
- Source of truth stays `data/problems-2027-01.json` in the standalone
  app; the payload file is a convenience copy of the same 30 problems.

## Verification (builder must run before reporting done)

- Read the artifact's January set back via `getProblemsOrganizer` and
  compare with `data/problems-2027-01.json` field by field: all 30
  problems, exact match on division, problemNumber, prompt, options,
  correctAnswer. Zero caret-notation items (`^` count must be 0).
- Register a grade-3 and a grade-8 student in the artifact; confirm
  each is served only their own division's 15 problems (no answer keys
  in the payload) and cannot reach the other division's test.
- Public page shows 2 divisions (and was NOT re-shared).
- The standalone app's verification (58 checks, all passing Nov 29,
  2026 — see parent report) does NOT cover the artifacts; do not claim
  the artifacts are synced until the comparison above passes.
