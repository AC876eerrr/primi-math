# Deploying Primi Math — click-by-click guide ($0 path)

This guide takes the code in this folder to a live website at
**https://primimath.com**, with registration, the testing
portal, and the organizer panel all working. Budget ~45 minutes the first
time.

**The $0 setup:** Render runs the site on its **free** web-service tier, and
all data lives in **Turso**, a free hosted database. That means:

- You pay **nothing** — no Render Starter plan, no persistent disk.
- Accounts, sign-ups, and test results survive redeploys and restarts (they
  live in Turso, not on Render's temporary filesystem).
- Trade-off: Render puts free sites to **sleep after ~15 minutes** with no
  visitors. The first visit after sleep takes **~30–60 seconds** to wake up,
  then it's fast again. This is normal on the free tier.
- The site intentionally lives on its free Render address. There is **no
  custom domain and no DNS change** — olympiadmath.xyz stays untouched for
  the Olympiad Math Trainer.

You will create free accounts along the way: **GitHub** (holds the code),
**Render** (runs the website), and **Turso** (holds the database). No credit
card anywhere.

> The January contest is already ready: all 30 problems for Jan 16, 2027
> (15 per division — Division 1 for grades 4–6, Division 2 for grades 7–8)
> are in `data/problems-2027-01.json` and load automatically on the first
> boot. Nothing to do for January.

---

## Part 1 — Put the code on GitHub (10 min)

1. Go to **github.com/new** and sign in as **AC876eerrr**.
2. Repository name: `primi-math`. Set it to **Public**. Do NOT tick
   "Add a README", "Add .gitignore", or "Choose a license" — the files are
   already in this folder.
3. Click **Create repository**. GitHub shows you a page with setup commands.
4. On your computer, open a terminal in this project folder and run:
   ```bash
   git init
   git add .
   git commit -m "Primi Math — standalone app"
   git branch -M main
   git remote add origin https://github.com/AC876eerrr/primi-math.git
   git push -u origin main
   ```
   GitHub will ask you to sign in — use a personal access token as the
   password (GitHub → Settings → Developer settings → Personal access
   tokens → Generate). If you'd rather use the `gh` command line, run
   `gh auth login` first, then the same commands above.
5. Refresh your GitHub repo page — the files should all be there
   (`server.js`, `schedule.js`, `db.js`, `public/`, `scripts/`,
   `render.yaml`, `data/problems-2027-01.json`).

> ✅ Checkpoint: GitHub has the latest code. `.env` is git-ignored, so the
> test passwords in this folder can never leak this way. The local
> `data/app.db` is git-ignored too.

---

## Part 2 — Create the free Turso database (10 min)

1. Go to **turso.tech** and sign up (free tier — no credit card).
2. Create a database: **Databases** → **Create Database**. Name it
   `prime-time-math`. Pick the region closest to you.
3. Open the database → copy the **URL** (it looks like
   `libsql://prime-time-math-<your-org>.turso.io`). This is
   `TURSO_DATABASE_URL`.
4. Create an auth token: **Tokens** (or **API Tokens**) → **Create Token** →
   copy it. This is `TURSO_AUTH_TOKEN`. (Treat it like a password — it goes
   only into Render's Environment tab, never into chat or code.)

> ✅ Checkpoint: you have a libsql URL and an auth token saved somewhere safe.

---

## Part 3 — Run it on Render, free (15 min)

1. Go to **render.com** and log in.
2. Click **New +** → **Web Service** → **Build and deploy from a Git
   repository** → pick `primi-math`.
3. Settings:
   - **Plan:** **Free** (do NOT pick Starter)
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
   - Do **NOT** add a disk. (Data lives in Turso, not on Render.)
4. **Environment variables** — open the service's **Environment** tab and set:
   - `NODE_ENV` = `production`
   - `BASE_URL` = `https://primimath.com`
   - `SESSION_SECRET` = (click **Generate** — Render fills a random value)
   - `TURSO_DATABASE_URL` = (paste the libsql URL from Part 2)
   - `TURSO_AUTH_TOKEN` = (paste the token from Part 2)
   - `ORGANIZER_PASSWORD` = (pick a strong password only you know — this
     is the password that opens the organizer panel. Write it down
     somewhere safe. Never share it.)
   - `CRON_SECRET` = (click **Generate** — copy this value somewhere safe;
     Part 4 needs it)
   - Do NOT set `CONTEST_DATE_OVERRIDE` — that is testing-only and must
     never be set in production.
5. Click **Create Web Service** / **Deploy**. Wait until the status says
   **Live**. Render gives you the URL
   `https://primimath.com`.
6. Open that URL and check:
   - The landing page loads, shows "Next contest · Saturday, January 16,
     2027" and a live countdown.
   - **Register** a test student (any name, grade 5, username like
     `test_kid`, password at least 6 characters). It should say "You're
     in!" with the username.
   - **Testing portal** → sign in with that username and password → you
     can read the rules. (The test itself stays locked until Jan 16.)
   - **Organizer:** scroll to the footer, click the word **PRIMI** in the
     footer wordmark, sign in with the `ORGANIZER_PASSWORD` you set. You
     should see the roster with your test student.
   - If the page takes ~30–60 seconds the very first time, that's the
     free-tier cold start — wait, then reload.

> ✅ Checkpoint: the app is live at
> https://primimath.com with working registration, portal,
> and organizer.

---

## Part 4 — Daily rollover backstop (10 min, recommended)

The site already rolls over by itself: the first visit after a contest date
flips everything to the next contest (new date, new countdown, new register
heading, new prize month, new schedule, roster/sessions/problems wiped).
This backstop makes it happen at 00:05 even if nobody visits the site.

1. Go to **cron-job.org** and create a free account.
2. Create a cron job:
   - **Title:** Primi Math rollover
   - **URL:** `https://primimath.com/api/cron/rollover`
   - **Request method:** POST
   - **Headers:** add one header — name `x-cron-secret`, value = the
     `CRON_SECRET` you generated in Render (Part 3, step 4).
   - **Schedule:** every day at **00:05**, timezone **America/Chicago**.
3. Save it and run it once manually — it should answer
   `{"ok":true,"rolledOver":false}` (false is correct when no contest has
   just passed).

> ✅ Checkpoint: the backstop is set. If you skip this part, nothing breaks
> — the rollover still happens on the first visit after a contest.

---

## Part 5 — Each month after a contest (5 min)

The rollover is automatic: the day after a contest, the site moves to the
next contest date and wipes the old problems, roster, sessions, and
integrity log. What is NOT automatic is writing the next month's fresh
problems — the app never invents problems. Two ways to load them:

**Option A — organizer editor (no terminal needed):** on the live site,
open the organizer panel (footer → PRIMI), go to the **Problems** tab, pick
a division, fill in the 15 problems (prompt, 4 options, correct answer), and
save. Repeat for the other division.

**Option B — load a problems file (terminal):** ask Muse to write the next
month's 30 problems (15 per division) as `data/problems-YYYY-MM.json` in the
same format as `data/problems-2027-01.json`. Then, from a terminal on your computer:
```bash
TURSO_DATABASE_URL='libsql://prime-time-math-<your-org>.turso.io' \
TURSO_AUTH_TOKEN='<your token>' \
node scripts/load-problems.js data/problems-YYYY-MM.json
```
The script checks the file (30 problems, 15 per division, 4 options each,
answer among the options) and replaces the problems table. Run it any time
before the next contest.

> The monthly job that writes fresh problems for the Muse version of the
> site does NOT feed this standalone app — the file above is how the new
> month's problems get in.

---

## Part 6 — Mock test payments (Stripe, when you are ready)

The shop sells 20 mock tests at $2.99 each (10 per division) plus a $25
bundle per division (all 10 tests in that division). Until you set up Stripe, every Buy button reads
"Payment setup coming soon" and nobody can be charged. The mock test
problems are already in the app (`data/mock-tests/`, loaded automatically)
— only the payment links are missing.

1. **Create a free Stripe account** at stripe.com and finish its setup
   (a parent will need to help — Stripe accounts need an adult).
2. In the Stripe dashboard, go to **Products → Payment Links → Create
   payment link**. Make one link per mock test plus one per division bundle:
   **22 links in total** — 20 × $2.99, one per test (`d1-m1` … `d1-m10`,
   `d2-m1` … `d2-m10`), and 2 × $25.00 for the bundles (`bundle-d1`, `bundle-d2`).
   Each link is a one-time payment.
3. For **each** link, set the "After payment" confirmation page to:
   `https://primimath.com/mock-success.html?test=<test id>`
   (for example `.../mock-success.html?test=d1-m1`, and
   `.../mock-success.html?test=bundle-d1` for the Division 1 bundle or
   `.../mock-success.html?test=bundle-d2` for the Division 2 bundle). That page records
   the purchase on the buyer's account — a bundle return records all 10 tests in that division.
4. On your computer, copy the example links file and paste in the real
   URLs:
   ```bash
   cp data/mock-payment-links.example.json data/mock-payment-links.json
   # edit data/mock-payment-links.json — replace each REPLACE-WITH-REAL-LINK
   # with the matching Stripe Payment Link URL
   ```
   Then get those links onto the server. The links file is git-ignored,
   so a git push can **never** deliver it — instead, in the Render
   dashboard, open the service → Environment → Add Environment Variable,
   and add `MOCK_PAYMENT_LINKS_JSON` with the whole file's contents as
   its value (one JSON object, 22 entries). Render redeploys
   automatically and the shop picks the links up without a restart.
   **Do not paste the real links into chat or commit them.**
5. Check the shop: each test with a link now shows "Buy — $2.99". Buy
   one yourself with a test card to confirm the return page records the
   purchase (Stripe test mode works for this before you go live).

Purchases are recorded when the buyer returns from Stripe, so check
sales in the Stripe dashboard too. A bought mock test (or bundle) stays
bought even after the monthly rollover wipes the contest roster.

---

## Ongoing

- **Updating the site:** push to GitHub
  (`git add . && git commit -m "…" && git push`) — Render redeploys
  automatically. Turso keeps all data across deploys; there is no disk to
  maintain.
- **Backups:** Turso keeps your database. For extra safety you can export it
  from the Turso dashboard occasionally.
- **Logs:** Render → your service → **Logs** shows server output and errors.
- **Cold starts:** if the site feels slow on the first visit of the day,
  that's the free tier waking up (~30–60s). Everything after is normal
  speed.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Cannot GET /" or blank page | Check Render **Logs**; confirm Start Command is `npm start` |
| API answers 503 / "database not ready" | `TURSO_DATABASE_URL` or `TURSO_AUTH_TOKEN` missing or wrong in Render → fix, save, wait for redeploy |
| Organizer login says "not configured" (503) | `ORGANIZER_PASSWORD` is not set in Render → set it, save, wait for redeploy |
| Organizer login says "Wrong organizer password" | The password you typed doesn't match `ORGANIZER_PASSWORD` in Render → check for typos, or reset it in Render |
| Accounts/sign-ups vanish after redeploy | They shouldn't — data is in Turso, not on Render. Check the Turso vars above |
| Test says "locked" on contest day | The contest-day check uses America/Chicago time. If it is contest day in Chicago and still locked, check Render **Logs** for the date the server thinks it is |
| First visit is slow | Normal free-tier cold start (~30–60s). Reload after it wakes |
| Cron backstop answers 401 | The `x-cron-secret` header doesn't match `CRON_SECRET` in Render → copy the value from Render's Environment tab into cron-job.org again |
| Mock test Buy button says "Payment setup coming soon" | No Stripe Payment Link is configured for that test yet — see Part 6. Add the link to `data/mock-payment-links.json` and push |
| A buyer paid but the test is not in their account | They may have closed the Stripe page before returning. Check the sale in the Stripe dashboard, then ask Muse to record the purchase for their username |

## Test site mode (primi-math-test only)

Set these environment variables only on the test Render service:

- `TEST_SITE_MODE=1`
- `TEST_SITE_PASSWORD=<choose a password in Render; never commit it>`

With both set, every page/API except `/api/health` requires the test-site
password at `/__test-login` (signed, HttpOnly cookie, 12 hours; logout at
`/__test-logout`). Everything is free/unlocked for testing: mocks, bundles,
drill packs/downloads, score reports, sponsor claims simulated as paid,
XP themes/badges shown unlocked, both Problem of the Week divisions, all
Journal articles, published standings/certificates, scratch upload after
submit without the 15-minute cutoff, and contest start anytime without
parent-email confirmation or the contest-day window. Organizer auth is
not bypassed. Real email is captured, not sent. Stripe webhooks are behind
the gate, so no real payment can grant anything on the test service.

If `TEST_SITE_MODE=1` but `TEST_SITE_PASSWORD` is unset, the service
serves only setup instructions (plus `/api/health`). Never set either
variable on the live service. Use a separate test database; test-mode
actions still write test data (sessions, sponsor claims, submissions).
