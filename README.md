# Primi Math — Backend

A monthly math competition for grades 4–8. Fifteen problems, thirty minutes,
two divisions: Division 1 (grades 4–6) and Division 2 (grades 7–8), each
with its own 15 problems, standings, and top 3. Contests run on the **third Saturday of every month,
August through May** (no contests in June or July). The first contest is
**Saturday, January 16, 2027**. Entry is free.

This is the standalone backend (Express + SQLite). It serves the frontend
from `public/` and exposes the JSON API the site runs on. The live site runs
permanently on its free Render address,
**https://primi-math.onrender.com** — there is no custom domain for this
site, and olympiadmath.xyz stays untouched for the Olympiad Math Trainer.

## Run locally

```bash
npm install
cp .env.example .env
# Edit .env and set ORGANIZER_PASSWORD (required for the organizer panel)
npm run seed
npm start
```

Then open http://localhost:3000. The server uses a local SQLite file at
`data/app.db` when no Turso variables are set.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | Port to listen on (Render sets this). Default `3000`. |
| `BASE_URL` | Public URL of the site. Default `http://localhost:3000`; in production `https://primi-math.onrender.com`. |
| `NODE_ENV` | `production` on Render. |
| `SESSION_SECRET` | Secret for signing session cookies. Generate a random value in production. |
| `ORGANIZER_PASSWORD` | Password for the organizer panel. **Required** — if unset, organizer login always fails with 503. |
| `TURSO_DATABASE_URL` | Turso (free hosted SQLite) database URL, e.g. `libsql://<db>-<org>.turso.io`. Leave unset for local dev. |
| `TURSO_AUTH_TOKEN` | Turso auth token. Leave unset for local dev. |
| `CRON_SECRET` | Secret guarding `POST /api/cron/rollover` (sent as the `x-cron-secret` header). If unset, only a logged-in organizer session may call it. |
| `CONTEST_DATE_OVERRIDE` | **Testing only — never set in production.** Forces "today" (America/Chicago) to a `YYYY-MM-DD` date so the contest-day lock and rollover can be tested any day. |

## Monthly flow

1. **Before a contest:** students register (`POST /api/register`) and sign
   in to the testing portal. The test is locked until contest day — the
   server enforces this; the test opens only when today equals the contest
   date.
2. **Contest day:** students take the 15-question, 30-minute test in their
   own division's test (Division 1 for grades 4–6, Division 2 for grades 7–8). Answers autosave; tab switches and focus losses are
   logged and disqualify the student from prizes (the score still counts).
3. **After the contest:** the site **rolls over automatically**. The first
   `GET /api/settings` after the contest date (and the daily cron backstop,
   below) wipes the problems, roster, test sessions, and cheat log, clears
   the announcement, and advances the contest date to the next third
   Saturday. The rollover is idempotent and never runs before the first
   contest (2027-01-16 is the floor).
4. **Fresh problems for the next contest** come in one of two ways:
   - `node scripts/load-problems.js data/problems-YYYY-MM.json` — loads a
     monthly problem file in the same format as
     `data/problems-2027-01.json` (30 problems, 15 per division, 4 options
     each), replaces the problems table, and sets the contest date to the
     file's `contestDate`.
   - The organizer problem editor (`POST /api/organizer/problems`).

**After a rollover the problems table is EMPTY by design.** The backend
never invents or auto-generates problems — every problem comes from a file
the organizer provides or from the organizer editor.

The organizer can also start the next contest early with
`POST /api/organizer/reset` (same wipe + advance, done manually).

## Certificates

Every student who submits a test gets a certificate, viewable and
printable from the portal result page ("View / download my
certificate") and from the organizer roster and standings
("Certificate" button). Certificates are served by
`public/certificate.html` with data from `GET /api/certificate` (own
certificate, student login) or
`GET /api/organizer/certificate/:signupId` (organizer).

Four tiers, by place among prize-eligible students in the division
(score, then fastest submission time; exact ties share a place):
**1st place = gold, 2nd = silver, 3rd = bronze, everyone else =
participation (yellow).** Top-3 certificates are more elaborate (medal,
tier-coloured border and badge, top-three line). Students disqualified
from prizes still get a participation certificate — their score stands
— but never a top-3 certificate. Places are computed live from the
standings, so a top-3 certificate is final once contest day ends.

The certificate shows the participant's full name (asked for at
sign-up, first + last required), the contest date, division (Division 1
for grades 4–6, Division 2 for grades 7–8), and score, plus Anderson's
signature in cursive. To use his real scanned
signature instead, drop the image at `public/signature.png` — the page
uses it automatically and falls back to the cursive name otherwise.

The certificate carries the text **"Sponsored by AoPS"** (text only,
no logo). The site launch waits on sponsor agreement; nothing about
that changes the certificate build.

Certificates live in the current contest window: the rollover wipes the
roster, so participants should download or print their certificate
before the next contest.

## Mock tests (paid practice)

20 mock tests for sale at **$2.99 each** — 10 per division (Division 1,
grades 4–6; Division 2, grades 7–8) — plus a **$25 bundle per division**
(`bundle-d1` for Division 1, `bundle-d2` for Division 2 — each grants all
10 tests in that division). Each mock test is 15 multiple-choice problems in 30 minutes,
the same format as the contest, but practice: no test-day lock, no anti-cheat,
no prizes, and the correct answers (with a short working for each
question) are shown right after submitting. A bought test can be taken
any time, as many times as the student likes. A bundle purchase grants all
10 tests in that division at once; buying a single test after owning its
division's bundle is a no-op (it is already owned).

Problems live in `data/mock-tests/division-N.json` (10 tests x 15 problems
per division, 300 total). Every answer was verified by solving, and no
mock problem repeats any January contest problem or any other mock
problem — check with `python3 scripts/check-mock-repeats.py`. Load them
with `npm run seed:mocks` (also auto-seeded at boot when the tables are
empty). They are stored in the `mock_tests` / `mock_problems` tables.

**Purchases survive rollover.** The monthly rollover wipes the contest
tables only — it never touches the mock tables. Purchases and mock
sessions are keyed by the student's portal username (unique, stable
across re-registration), so a student who re-registers with the same
username after a rollover keeps every mock test they bought.

### Payment setup (Stripe Payment Links)

The shop is Stripe-ready but **no Stripe account exists yet**, so right
now every Buy button reads "Payment setup coming soon" and no charge
can happen. To open sales, Anderson must:

1. Create a free Stripe account at stripe.com and turn on payments.
2. In the Stripe dashboard, create **one Payment Link per mock test plus
   one per division bundle** (Products → Payment Links → Create payment link).
   That is **22 links**: 20 × $2.99, one per test, plus 2 × $25.00 for the
   bundles. For each link, set the "After payment" confirmation page to:
   `https://primi-math.onrender.com/mock-success.html?test=<test id>`
   where `<test id>` is like `d1-m1` (Division 1, mock test 1) through
   `d2-m10`, and `bundle-d1` / `bundle-d2` for the bundles.
3. Copy `data/mock-payment-links.example.json` to
   `data/mock-payment-links.json` and paste each real link URL in
   (keys are the test ids). The file is git-ignored — never commit it.
   **On the deployed server the links come from an environment variable
   instead, because a git push can never deliver the git-ignored file:**
   in the Render dashboard, add `MOCK_PAYMENT_LINKS_JSON` with the whole
   file's contents as its value (one JSON object, 22 entries). Links are
   read fresh on every shop/buy request, so adding a link takes effect
   without restarting the server. Only genuine Stripe checkout URLs
   (`https://buy.stripe.com/...` or `https://checkout.stripe.com/...`)
   are accepted; anything else is ignored and that test stays on
   "coming soon".

When a student clicks Buy, the server redirects them to that test's
Stripe Payment Link. After paying, Stripe sends them back to
`mock-success.html?test=<id>`, which records the purchase on their
portal account (idempotent — refreshing the page records nothing new).
**Purchases are recorded on the return from Stripe**, so the organizer
should verify sales in the Stripe dashboard. A Stripe webhook that
confirms payment server-side is the future hardening step.

## Cron backstop

Point a daily cron at `POST /api/cron/rollover` at **00:05 America/Chicago**
with the `x-cron-secret` header set to `CRON_SECRET` (copy the value from
the Render dashboard). If `CRON_SECRET` is unset, the endpoint instead
requires a logged-in organizer session. The endpoint returns
`{ok:true, rolledOver:true|false, contestDate}` and is safe to call every
day — on non-rollover days it changes nothing.

## API

All endpoints are under `/api` and return JSON. Errors look like
`{ok:false, error:"human message"}`.

| Endpoint | Notes |
|---|---|
| `GET /api/health` | `{ok:true, db:"ready"\|"unavailable"}` |
| `GET /api/settings` | Runs the rollover check first. `{contestDate, followingContestDate, announcement, testOpen, today}` |
| `GET /api/division-counts` | Signup counts per division (and per grade) |
| `POST /api/register` | `{studentName, grade, email, username, password}`; email optional |
| `POST /api/portal/login` | Student login; returns student + test status |
| `GET /api/portal/me` | Current student (401 if not logged in) |
| `POST /api/portal/logout` | Destroys the session |
| `POST /api/test/start` | Contest day only (403 `locked` otherwise); 15 problems, no answers |
| `POST /api/test/answers` | Autosave answers |
| `POST /api/test/submit` | Scores against the student's own division |
| `POST /api/test/cheat` | Logs a cheat event; tab-switch / focus-loss disqualifies from prizes |
| `GET /api/test/result` | Submitted result, or `not-submitted` |
| `GET /api/certificate` | Own certificate after submitting (404 `not-submitted` otherwise) |
| `GET /api/organizer/certificate/:signupId` | Any participant's certificate (organizer) |
| `POST /api/organizer/login` | Password vs `ORGANIZER_PASSWORD` |
| `POST /api/organizer/logout` · `GET /api/organizer/me` | Organizer session |
| `GET /api/organizer/signups` | Roster, newest first |
| `POST /api/organizer/signups/:id/remove` | Deletes a signup + session + cheat events |
| `GET /api/organizer/problems` | All 30 slots (15 per division) with correct answers, grouped by division |
| `POST /api/organizer/problems` | Upsert; empty prompt deletes a slot |
| `GET /api/organizer/cheat-log` | Cheat events (newest first, limit 200) + per-session summary |
| `GET /api/organizer/standings` | Per-division standings; exact ties on score + time share a place |
| `POST /api/organizer/reset` | Wipe everything, advance to the next contest date |
| `POST /api/organizer/announcement` | Set the landing-page announcement |
| `POST /api/cron/rollover` | Daily rollover backstop (see above) |
| `GET /api/mock-tests` | Public catalog: all 20 mock tests + the two $25 division bundles, price, owned + payment status |
| `GET /api/mock-tests/mine` | Logged-in student's owned mock tests + last score (login required) |
| `POST /api/mock-tests/:id/buy` | Redirects to the test's (or bundle's) Stripe Payment Link, or `payment-not-configured` (login required); `:id` may be `bundle-d1` or `bundle-d2` |
| `POST /api/mock-tests/:id/confirm` | Records a purchase after the Stripe return (login required, idempotent); a bundle id grants all 10 tests in that division |
| `POST /api/mock-tests/:id/start` | Start/resume a mock test; 15 problems, no answers (owned only) |
| `POST /api/mock-tests/:id/answers` | Autosave mock answers |
| `POST /api/mock-tests/:id/submit` | Scores + returns score and full review (answers + workings) |
| `GET /api/mock-tests/:id/result` | Latest submitted mock result + review, or `not-submitted` |

## Deploy (Render, free tier)

The repo includes `render.yaml`: a free web service named `primi-math`
with `npm install` / `npm start` and health check `/api/health`. In the
Render dashboard, set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, and
`ORGANIZER_PASSWORD` (create a free Turso database at turso.tech first);
`SESSION_SECRET` and `CRON_SECRET` are generated by Render. On a fresh
deploy the server seeds the January 2027 problems automatically from
`data/problems-2027-01.json`.

## Project layout

```
server.js            Express app + all API routes + rollover trigger
schedule.js          Pure contest-calendar functions (3rd Saturdays, Aug–May)
db.js                @libsql/client layer (Turso or local data/app.db)
session-store.js     express-session store backed by the sessions table
scripts/
  seed-problems.js   Load data/problems-2027-01.json (npm run seed)
  seed-mock-tests.js Load data/mock-tests/division-N.json (npm run seed:mocks)
  check-mock-repeats.py  Repeat check: 300 mock vs 300 mock + 30 January
  load-problems.js   Load a monthly problem file (npm run load-problems)
  rollover.js        Run the rollover check once (npm run rollover)
public/              Frontend (served statically)
data/
  problems-2027-01.json   January 2027 contest problems (30: 15 per division)
  mock-tests/             20 mock tests, 10 per division (300 problems)
  mock-payment-links.example.json   Stripe Payment Link URL template
  mock-payment-links.json           Real Stripe links (git-ignored, never commit)
```
