// db.js — async data layer over @libsql/client (SQLite dialect).
// Uses remote Turso when TURSO_DATABASE_URL (+ optional TURSO_AUTH_TOKEN) is
// set; otherwise falls back to a local SQLite file (local dev).
// Tables: settings, users, contest_entries, problems, test_sessions,
// cheat_events, mock_tests, mock_problems, mock_purchases, mock_sessions,
// test_scratch, potw_problems, potw_submissions, sessions.
// Accounts live in `users` FOREVER — the monthly rollover never touches
// them. The per-month contest roster is `contest_entries` (one row per
// user per contest); rollover wipes contest_entries, problems,
// test_sessions and cheat_events only. Mock purchases are keyed by
// username and also survive rollover.
// All queries are parameterized. SQL is plain SQLite — identical on Turso.
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');
const schedule = require('./schedule');

let client = null;
let ready = false;
let backendLabel = 'uninitialized';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
  // ---- Permanent student accounts (Nov 30, 2026) ----
  // `users` is the account: one row per student, kept forever. The
  // monthly rollover NEVER deletes from this table, so a student who
  // registered for January can still log in after rollover to February,
  // with their mock purchases intact. Replaces the old `signups` table,
  // which held accounts and the roster in one table and was wiped every
  // rollover. Two emails are collected at signup (both required, and
  // they may be identical): parent_email (password resets go here) and
  // student_email (registration confirmations go here).
  // birthdate is required at signup and checked server-side against the
  // grade (age on contest day must match the grade within about a year).
  // school is required free text ("Homeschool" is fine) and is shown on
  // the public standings. parent_email_confirmed is 0 until the parent
  // clicks the confirmation link in the email we send at signup.
  // Grade can never be changed after signup — there is no update path.
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    student_name TEXT NOT NULL,
    grade INTEGER NOT NULL,
    division TEXT,
    parent_email TEXT NOT NULL DEFAULT '',
    student_email TEXT NOT NULL DEFAULT '',
    birthdate TEXT NOT NULL DEFAULT '',
    school TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    parent_email_confirmed INTEGER NOT NULL DEFAULT 0,
    xp_spent INTEGER NOT NULL DEFAULT 0,
    unlocked_themes TEXT NOT NULL DEFAULT '[]',
    active_theme TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,

  // ---- Shared Primi Math parent account + Primi Tricks app (Dec 25, 2026) ----
  // One parent account (email+password) owns child profiles. Existing
  // users rows remain the child/student record used by contest, shop, XP.
  // Creating an account NEVER registers for a contest; contest_entries
  // is still created only by explicit registration with parent consent.
  `CREATE TABLE IF NOT EXISTS parent_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    email_confirmed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS child_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_id INTEGER NOT NULL REFERENCES parent_accounts(id) ON DELETE CASCADE,
    user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nickname TEXT NOT NULL DEFAULT '',
    pin_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_child_profiles_parent ON child_profiles(parent_id)`,
  // Short-lived one-time connect codes: app opens web connect page,
  // parent signs in + approves, app exchanges code. Only hashes stored.
  `CREATE TABLE IF NOT EXISTS app_connect_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code_hash TEXT UNIQUE NOT NULL,
    parent_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    device_name TEXT NOT NULL DEFAULT '',
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // App sessions: access token (1h) + refresh token (90d), both hashed,
  // revocable per device. App never stores parent password.
  `CREATE TABLE IF NOT EXISTS app_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    device_name TEXT NOT NULL DEFAULT '',
    access_token_hash TEXT UNIQUE NOT NULL,
    access_expires_at TEXT NOT NULL,
    refresh_token_hash TEXT UNIQUE NOT NULL,
    refresh_expires_at TEXT NOT NULL,
    revoked_at TEXT,
    last_used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_app_sessions_user ON app_sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS app_progress (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    state_json TEXT NOT NULL DEFAULT '{}',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // Offline queue idempotency: each client event_id applied once.
  `CREATE TABLE IF NOT EXISTS app_sync_events (
    event_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- XP reward grants (Dec 9, 2026) ----
  // One row per organizer grant: a theme color (costs 15 spendable XP),
  // a mock test (costs 60 spendable XP), or one drill pack (costs
  // 120 spendable XP, deducted from
  // users.xp_spent) or a badge reward (costs 0 XP; the note says what
  // was given). Students never grant themselves: redemption is by
  // help@primimath.com and only the organizer grants here. The table
  // is the audit trail, so a grant can always be checked later.
  // kind is 'theme', 'mock', 'drill' or 'badge'; detail holds the theme
  // id, mock test id, drill pack id or badge id.
  `CREATE TABLE IF NOT EXISTS xp_grants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    kind TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    xp_spent INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    granted_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- XP earning ledger (Dec 19, 2026) ----
  // Server-authoritative, idempotent XP awards that are not tied to a
  // weekly submission: contest registration (20 XP once per student
  // per contest) and contest placement (180/120/60 XP for 1st/2nd/3rd
  // per division, awarded once when the organizer publishes results).
  // award_key is the unique guard, so refresh, re-register, and
  // republish can never double-award. Lifetime and spendable XP add
  // SUM(xp_earned) from this table to the POTW and Trick sums.
  `CREATE TABLE IF NOT EXISTS xp_awards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    award_key TEXT UNIQUE NOT NULL,
    user_id INTEGER,
    username TEXT NOT NULL,
    kind TEXT NOT NULL,
    contest_key TEXT NOT NULL DEFAULT '',
    division TEXT NOT NULL DEFAULT '',
    place INTEGER,
    xp_earned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_xp_awards_username ON xp_awards(username)`,
  `CREATE INDEX IF NOT EXISTS idx_xp_awards_user ON xp_awards(user_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_xp_awards_once
     ON xp_awards(kind, contest_key, user_id) WHERE user_id IS NOT NULL`,
  // Purchased XP is also an xp_awards row (kind 'xp-purchase',
  // contest_key = Stripe checkout session id, division = deal id).
  // It is spendable, but excluded from lifetime earned XP and badges.
  // Cosmetic ownership/equip state. One row per owned item; at most
  // one equipped row per category is enforced by equipXpCosmetic.
  `CREATE TABLE IF NOT EXISTS xp_cosmetics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    item_id TEXT NOT NULL,
    category TEXT NOT NULL,
    equipped INTEGER NOT NULL DEFAULT 0,
    xp_spent INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'self-serve',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, item_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_xp_cosmetics_username ON xp_cosmetics(username)`,
  // Mystery box openings. request_id is the client idempotency key:
  // a double click or retry returns the same result and spends once.
  `CREATE TABLE IF NOT EXISTS xp_mystery_boxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    request_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    rarity TEXT NOT NULL,
    duplicate INTEGER NOT NULL DEFAULT 0,
    xp_spent INTEGER NOT NULL DEFAULT 0,
    xp_refunded INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, request_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_xp_mystery_username ON xp_mystery_boxes(username)`,
  // Vote-next-theme ballots. Each row is one paid 5 XP vote, at most
  // one per student per Central Time day (vote_day, unique below);
  // request_id makes a retry idempotent.
  `CREATE TABLE IF NOT EXISTS xp_theme_votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    request_id TEXT NOT NULL,
    option_id TEXT NOT NULL,
    xp_spent INTEGER NOT NULL DEFAULT 0,
    vote_day TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, request_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_xp_theme_votes_option ON xp_theme_votes(option_id)`,
  // ---- Shop bundles (Dec 19, 2026) ----
  // One row per paid bundle. Main bundles are one per student;
  // seasonal bundles are one per student per season (season_key is
  // the season year, '' for main bundles). stripe_session_id is the
  // webhook idempotency guard. Bundle credits are banked choices:
  // a drill pack credit, a contest score report credit, or a
  // legacy printable puzzle credit, redeemed later by the student.
  `CREATE TABLE IF NOT EXISTS bundle_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    bundle_id TEXT NOT NULL,
    season_key TEXT NOT NULL DEFAULT '',
    stripe_session_id TEXT UNIQUE NOT NULL,
    grants_json TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, bundle_id, season_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bundle_purchases_username ON bundle_purchases(username)`,
  `CREATE TABLE IF NOT EXISTS bundle_credits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    kind TEXT NOT NULL,
    source_session TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'available',
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    redeemed_at TEXT,
    UNIQUE(source_session, kind, seq)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bundle_credits_username ON bundle_credits(username, kind, status)`,
  // ---- Per-month contest roster (Nov 30, 2026) ----
  // One row per user per contest (contest_key is the contest date,
  // e.g. '2027-02-27'). Registering for a contest creates a row here;
  // rollover deletes ALL rows here and nothing else about the student.
  // The organizer roster reads from this table.
  // grade_verified: 1 once Anderson has seen grade proof (teacher email,
  // report card or school ID) for this student for this contest.
  // audit_flagged: 1 when Anderson flags the student for a random audit;
  // a flagged student needs grade proof before any top-3 certificate
  // publishes, same as an unverified top-3 student.
  `CREATE TABLE IF NOT EXISTS contest_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contest_key TEXT NOT NULL,
    grade_verified INTEGER NOT NULL DEFAULT 0,
    audit_flagged INTEGER NOT NULL DEFAULT 0,
    grade_proof_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, contest_key)
  )`,
  // ---- One-time email tokens (parent confirmation + password reset) ----
  // Only the sha256 hash is stored; the raw token travels in the email
  // link. A token is single-use and expires (24h for parent confirmation,
  // 1h for password reset). purpose is 'parent-confirm' or 'password-reset'.
  `CREATE TABLE IF NOT EXISTS email_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- Contest reminders (Dec 7, 2026) ----
  // "Remind me" signups: a parent email, no account needed. One row
  // per email (UNIQUE), so re-submitting updates the division instead
  // of creating a duplicate. The sent-at flags are per contest cycle:
  // each reminder type may be sent at most once per contest, and the
  // rollover (scripts/rollover.js advanceContest) clears both flags so
  // the next contest cycle can send each type once again. Rows are
  // NEVER wiped by rollover: subscribers stay subscribed across
  // contests until they unsubscribe. unsubscribe_token_hash holds the
  // sha256 of the per-email unsubscribe token, same pattern as
  // email_tokens; the raw token is generated at send time (the email
  // is sent later by the organizer, so the token cannot be created
  // at signup time) and stored only as a hash.
  `CREATE TABLE IF NOT EXISTS contest_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    division TEXT,
    unsubscribe_token_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    reg_reminder_sent_at TEXT,
    contest_week_reminder_sent_at TEXT,
    results_email_sent_at TEXT,
    contest_day_email_sent_at TEXT,
    prize_winner_email_sent_at TEXT,
    certificate_email_sent_at TEXT,
    unsubscribed_at TEXT
  )`,
  // Contest-email suppression (Dec 25, 2026): one row per address
  // that has ever been issued an unsubscribe token for a reminder or
  // results email, including registered-only parents who are not on
  // the reminder list. suppressed_at non-NULL blocks BOTH reminder
  // and results contest emails. It never blocks transactional mail
  // (confirmation, registration details, username/password, receipts),
  // which does not consult this table. Re-subscribing for reminders
  // clears suppressed_at as a fresh explicit opt-in.
  `CREATE TABLE IF NOT EXISTS email_suppressions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    unsubscribe_token_hash TEXT,
    suppressed_at TEXT,
    source TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_email_suppressions_token
     ON email_suppressions(unsubscribe_token_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_email_suppressions_suppressed
     ON email_suppressions(email, suppressed_at)`,
  // Contest problems are PER DIVISION (2 divisions x 15 problems):
  // division-1 = grades 4-6, division-2 = grades 7-8. Uniqueness is on
  // (division, problem_number). The old per-grade table (grade 3-8) was
  // superseded Nov 29, 2026; ensureReady() drops and recreates it.
  `CREATE TABLE IF NOT EXISTS problems (
    division TEXT NOT NULL,
    problem_number INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    working TEXT NOT NULL DEFAULT '',
    diagram TEXT NOT NULL DEFAULT '',
    working_diagram TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (division, problem_number)
  )`,
  // signup_id references users(id) — the permanent account. A test
  // session belongs to the current contest only; rollover deletes it.
  `CREATE TABLE IF NOT EXISTS test_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    submitted_at TEXT,
    answers_json TEXT NOT NULL DEFAULT '{}',
    answer_times_json TEXT NOT NULL DEFAULT '{}',
    flags_json TEXT NOT NULL DEFAULT '{}',
    score REAL,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    blank_count INTEGER NOT NULL DEFAULT 0,
    answered_count INTEGER NOT NULL DEFAULT 0,
    problem_timing_json TEXT NOT NULL DEFAULT '{}',
    order_json TEXT NOT NULL DEFAULT '{}',
    start_ip_hash TEXT NOT NULL DEFAULT '',
    submit_ip_hash TEXT NOT NULL DEFAULT '',
    scratch_deadline_at TEXT,
    scratch_review_status TEXT NOT NULL DEFAULT 'none',
    scratch_review_note TEXT NOT NULL DEFAULT '',
    elapsed_seconds INTEGER,
    prize_disqualified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- Mock tests (paid practice; NOT part of the free monthly contest) ----
  // Mock tests live in data files (data/mock-tests/division-N.json) and are
  // loaded into these tables at boot, mirroring the January contest seed.
  // They are intentionally separate from the contest tables: the monthly
  // rollover wipes problems/test_sessions/contest_entries but NEVER touches
  // these tables or users, so a paid purchase survives rollover and the
  // buyer can still log in to use it. Purchases and sessions are keyed
  // by username (unique, stable) with signup_id (a users.id) kept for
  // reference.
  // 20 mock tests: 10 per division (division-1 = grades 4-6,
  // division-2 = grades 7-8), ids d1-m1..d1-m10, d2-m1..d2-m10.
  // The $25 division bundles ("bundle-d1" = all 10 Division 1 tests,
  // "bundle-d2" = all 10 Division 2 tests) are NOT rows here — they are
  // recorded in mock_purchases only (see recordBundlePurchase).
  `CREATE TABLE IF NOT EXISTS mock_tests (
    version TEXT NOT NULL DEFAULT '2026-12',
    id TEXT NOT NULL,
    division TEXT NOT NULL,
    test_number INTEGER NOT NULL,
    title TEXT NOT NULL,
    price_cents INTEGER NOT NULL DEFAULT 299,
    PRIMARY KEY (version, id)
  )`,
  `CREATE TABLE IF NOT EXISTS mock_problems (
    version TEXT NOT NULL DEFAULT '2026-12',
    mock_test_id TEXT NOT NULL,
    problem_number INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    working TEXT NOT NULL DEFAULT '',
    diagram TEXT NOT NULL DEFAULT '',
    working_diagram TEXT NOT NULL DEFAULT '',
    hint TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (version, mock_test_id, problem_number)
  )`,
  `CREATE TABLE IF NOT EXISTS mock_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    mock_test_id TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '2026-12',
    status TEXT NOT NULL DEFAULT 'purchased',
    stripe_payment_link TEXT NOT NULL DEFAULT '',
    purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (username, mock_test_id, version)
  )`,
  // ---- Detailed Score Reports (contest $4.99 per report; mock included free) ----
  // One purchase covers ONE test: one contest attempt or one mock
  // attempt. report_key is 'contest-2027-02-27' for a contest report
  // or 'mock-d1-m1-2027-02-a42' for mock attempt 42. Purchases are
  // recorded ONLY by the Stripe webhook (POST /api/stripe/webhook),
  // exactly like mock purchases; the confirm endpoint is check-only.
  // Rollover never touches this table: a bought report stays readable.
  `CREATE TABLE IF NOT EXISTS report_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    report_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'purchased',
    stripe_payment_link TEXT NOT NULL DEFAULT '',
    purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (username, report_key)
  )`,
  // ---- Shop purchases (paid PDFs: drill packs, Chronos Vault, posters) ----
  // One purchase covers ONE product, forever: shop files never expire and
  // no version applies. Purchases are recorded ONLY by the Stripe webhook
  // (POST /api/stripe/webhook), exactly like mock purchases; the confirm
  // endpoint is check-only. Rollover never touches this table: a bought
  // file stays downloadable.
  `CREATE TABLE IF NOT EXISTS shop_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    product_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'purchased',
    stripe_payment_link TEXT NOT NULL DEFAULT '',
    purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (username, product_id)
  )`,
  // ---- Prize funding: chip-ins and sponsor-a-problem (Dec 11, 2026) ----
  // Contest entry stays free. Families may optionally chip in toward
  // student prizes, and a sponsor may claim one contest problem for
  // $25. Stripe payments for either kind are recorded in donations by
  // the webhook only. A sponsor claim starts pending, becomes paid
  // only when the webhook confirms checkout, and expires after 24
  // hours if unpaid. If two people somehow pay for one problem, the
  // first paid claim is the public sponsor and the later paid claim
  // is kept with needs_attention set for the organizer to resolve.
  // Rollover never touches either table.
  `CREATE TABLE IF NOT EXISTS donations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stripe_session_id TEXT UNIQUE,
    kind TEXT NOT NULL,
    amount_cents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'usd',
    payer_email TEXT NOT NULL DEFAULT '',
    reference TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_donations_kind_created ON donations(kind, created_at)`,
  `CREATE TABLE IF NOT EXISTS problem_sponsors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contest_key TEXT NOT NULL DEFAULT '',
    division TEXT NOT NULL,
    problem_number INTEGER NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    stripe_session_id TEXT,
    needs_attention INTEGER NOT NULL DEFAULT 0,
    attention_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    paid_at TEXT,
    paid_order INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_problem_sponsors_one_pending
     ON problem_sponsors(contest_key, division, problem_number) WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS idx_problem_sponsors_problem
     ON problem_sponsors(contest_key, division, problem_number, status, paid_order, paid_at, id)`,
  // ---- Sponsor the Problem of the Week (Dec 12, 2026) ----
  // $50 sponsors one week of Problem of the Week, covering both
  // divisions that week. Same claim pattern as problem_sponsors:
  // pending claim holds the week for 24 hours, paid only when the
  // Stripe webhook confirms checkout, first paid sponsor is public,
  // a later paid claim for the same week is flagged for the
  // organizer. Rollover never touches this table.
  `CREATE TABLE IF NOT EXISTS potw_sponsors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    week_start TEXT NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    stripe_session_id TEXT,
    needs_attention INTEGER NOT NULL DEFAULT 0,
    attention_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    paid_at TEXT,
    paid_order INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_potw_sponsors_one_pending
     ON potw_sponsors(week_start) WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS idx_potw_sponsors_week
     ON potw_sponsors(week_start, status, paid_order, paid_at, id)`,
  `CREATE TABLE IF NOT EXISTS mock_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signup_id INTEGER,
    username TEXT NOT NULL,
    mock_test_id TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '2026-12',
    started_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    timing_mode TEXT NOT NULL DEFAULT 'timed',
    submitted_at TEXT,
    answers_json TEXT NOT NULL DEFAULT '{}',
    answer_times_json TEXT NOT NULL DEFAULT '{}',
    flags_json TEXT NOT NULL DEFAULT '{}',
    score REAL,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    blank_count INTEGER NOT NULL DEFAULT 0,
    answered_count INTEGER NOT NULL DEFAULT 0,
    problem_timing_json TEXT NOT NULL DEFAULT '{}',
    order_json TEXT NOT NULL DEFAULT '{}',
    elapsed_seconds INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mock_sessions_user_test ON mock_sessions(username, mock_test_id)`,
  // ---- Per-problem scratch pads (Dec 9, 2026, family review item A) ----
  // One scratch pad per problem, saved server-side so a student can go
  // back after submitting and see their scratch work for each question
  // in the attempt review. kind is 'contest' (test_sessions.id) or
  // 'mock' (mock_sessions.id); the two session id spaces can overlap,
  // so kind is part of the key. image_data is a PNG data URL drawn on
  // the test canvas. Contest rows live as long as the contest session
  // does: the quarterly rollover wipes them with test_sessions. Mock
  // rows live as long as the mock attempt does (mock sessions survive
  // rollover), so mock scratch is kept across contests.
  `CREATE TABLE IF NOT EXISTS test_scratch (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    session_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    problem_number INTEGER NOT NULL,
    image_data TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (kind, session_id, problem_number)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_scratch_session ON test_scratch(kind, session_id)`,
  `CREATE INDEX IF NOT EXISTS idx_scratch_user ON test_scratch(username)`,
  // ---- Problem of the Week (Dec 7, 2026) ----
  // One multiple-choice problem per week (Monday 00:00 Chicago start),
  // 10 XP per correct answer. XP is computed as SUM(xp_earned) over
  // potw_submissions, never a denormalized counter. Rollover NEVER
  // touches these tables: weekly history and XP survive quarters.
  // Dec 9, 2026: one problem PER DIVISION per week, so the UNIQUE key
  // is (week_start, division). division '' means the old single
  // problem for both divisions (week 1 only); 'division-1' and
  // 'division-2' are the per-division problems. title is the playful
  // per-problem title shown on the page ('' falls back to
  // "This week's problem"). image is the path of a diagram the problem
  // needs ('' when the problem is text only), shown above the prompt.
  `CREATE TABLE IF NOT EXISTS potw_problems (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    week_start TEXT NOT NULL,
    division TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    solution TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (week_start, division)
  )`,
  `CREATE TABLE IF NOT EXISTS potw_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    problem_id INTEGER NOT NULL REFERENCES potw_problems(id),
    answer TEXT NOT NULL,
    correct INTEGER NOT NULL DEFAULT 0,
    xp_earned INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, problem_id)
  )`,
  // ---- Trick of the Week (Dec 17, 2026) ----
  // trick_submissions is the once-per-week XP claim: a row is written
  // only when a student first reaches 8 of 10 and earns the 5 XP.
  // Every timed try (including unlimited practice retries) is kept in
  // trick_attempts, so retrying can still earn the XP once, never twice.
  `CREATE TABLE IF NOT EXISTS trick_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    week_start TEXT NOT NULL,
    answers_json TEXT NOT NULL,
    correct_count INTEGER NOT NULL DEFAULT 0,
    xp_earned INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, week_start)
  )`,
  `CREATE TABLE IF NOT EXISTS trick_attempts (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL DEFAULT '',
    week_start TEXT NOT NULL,
    set_index INTEGER NOT NULL DEFAULT 0,
    started_at_ms INTEGER NOT NULL,
    submitted_at_ms INTEGER,
    answers_json TEXT NOT NULL DEFAULT '[]',
    correct_count INTEGER,
    elapsed_ms INTEGER,
    xp_earned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // ---- integrity flags (Dec 9, 2026: manual review, no auto-disqualify) ----
  // A tab switch or focus loss no longer disqualifies automatically.
  // Each event stays pending until the organizer upholds or dismisses
  // it (review_status), with a note; the student can appeal it
  // (appeal_message). Only an upheld flag disqualifies from prizes.
  `CREATE TABLE IF NOT EXISTS cheat_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER,
    signup_id INTEGER,
    event_type TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    review_status TEXT NOT NULL DEFAULT 'pending',
    review_note TEXT NOT NULL DEFAULT '',
    reviewed_at TEXT,
    appeal_message TEXT NOT NULL DEFAULT '',
    appeal_created_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cheat_session ON cheat_events(session_id)`,
  `CREATE INDEX IF NOT EXISTS idx_cheat_signup ON cheat_events(signup_id)`,
  // Handwritten scratch-work uploads for prize eligibility. Files are
  // stored as base64 text in the existing Turso database, zero extra
  // services. HEIC is accepted as uploaded; no server conversion.
  `CREATE TABLE IF NOT EXISTS scratch_uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    data_base64 TEXT NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_scratch_uploads_session ON scratch_uploads(session_id)`,
  // express-session storage (survives restarts and deploys)
  `CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expired INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired)`,
];

const XP_REGISTRATION_AWARD = 20;
const XP_PLACEMENT_AWARDS = { 1: 180, 2: 120, 3: 60 };

// ---- Problem of the Week, week 1 seed (Dec 7, 2026) ----
// LaTeX backslashes are escaped here (\\frac) so the stored text holds
// single backslashes (\\frac in source -> \frac in the database).
// Seeded idempotently in ensureReady() via INSERT OR IGNORE on the
// UNIQUE week_start. Correct answer is C.
const POTW_WEEK_1 = {
  weekStart: '2026-12-07',
  prompt:
    "There is a lamp at each of the 12 hour marks of a circular clock face with radius $1$. A firefly starts at the 12 o'clock lamp and lights it. It then hops clockwise $1$ hour mark and lights the lamp where it lands. Next it hops $2$ marks, then $3$, then $4$, and so on forever. Each hop is one mark longer than the last, and every lamp it lands on is lit. Lamps stay lit once they're on. Eventually the lit lamps are the vertices of a convex polygon. What is the area of that polygon?",
  options: [
    '$\\frac{5}{2}$',
    '$\\frac{3\\sqrt{3}}{2}$',
    '$1 + \\sqrt{3}$',
    '$2 + \\frac{\\sqrt{3}}{2}$',
    '$3$',
  ],
  correctAnswer: 'C',
  solution: [
    '<b>Where the firefly lands.</b> After $n$ hops the firefly has moved $1 + 2 + \\cdots + n = \\frac{n(n+1)}{2}$ marks, so the lit lamps are the triangular numbers, read mod $12$.',
    '<b>The pattern repeats.</b> $T(n+24) - T(n) = 24n + 300$, and both $24n$ and $300$ are multiples of $12$, so $T(n+24)$ is congruent to $T(n)$ mod $12$. Checking $n = 0$ to $23$ is enough. The landing spots are $0, 1, 3, 6, 10, 3, 9, 4, 0, 9, 7, 6, 6, 7, 9, 0, 4, 9, 3, 10, 6, 3, 1, 0$.',
    '<b>Which lamps light up.</b> The lit lamps are $12, 1, 3, 4, 6, 7, 9, 10$. The lamps that never light are $2, 5, 8, 11$, one in each quarter of the clock.',
    '<b>The area.</b> The regular $12$-gon with radius $1$ has area $12 \\cdot \\frac{1}{2} \\cdot \\sin 30^\\circ = 3$. Our octagon is that $12$-gon with four thin triangles cut off, one at each unlit lamp. Each cut-off triangle has two sides equal to the $12$-gon\'s side $s$ with a $150^\\circ$ angle between them, so its area is $\\frac{1}{2} s^2 \\sin 150^\\circ = \\frac{s^2}{4}$. By the law of cosines, $s^2 = 2 - 2\\cos 30^\\circ = 2 - \\sqrt{3}$, so each triangle has area $\\frac{2 - \\sqrt{3}}{4}$. All four together have area $2 - \\sqrt{3}$.',
    'Area $= 3 - (2 - \\sqrt{3}) = 1 + \\sqrt{3}$. Answer (C).',
  ].join('\n\n'),
};

// ---- mock catalog versions (Dec 2026) ----
// One mock set per contest: "2026-12" is the December 2026 set,
// "2027-02" the February 2027 set (sold from Feb 28, 2027, the day after
// the Feb 27 contest), and so on. The version id is the year-month of
// the contest just held. data/mock-tests/current-version.json names the
// version currently for sale; the catalog files live in
// data/mock-tests/<version>/division-N.json. No em/en dashes in any
// user-visible string built here.
const DEFAULT_MOCK_VERSION = '2026-12';
const MOCK_VERSION_FILE = path.join(__dirname, 'data', 'mock-tests', 'current-version.json');
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let cachedMockVersion = null;
function readCurrentMockVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(MOCK_VERSION_FILE, 'utf8'));
    const v = String((raw && raw.version) || '').trim();
    if (/^\d{4}-\d{2}[a-z]?$/.test(v)) return v;
  } catch (_) { /* missing or unreadable marker: fall through to default */ }
  return DEFAULT_MOCK_VERSION;
}
function getCurrentMockVersion() {
  if (!cachedMockVersion) cachedMockVersion = readCurrentMockVersion();
  return cachedMockVersion;
}
function versionMonth(version) {
  const m = /^(\d{4})-(\d{2})[a-z]?$/.exec(String(version || ''));
  if (!m) return String(version || '');
  const month = Number(m[2]);
  if (month < 1 || month > 12) return String(version);
  return MONTH_NAMES[month - 1] + ' ' + m[1];
}
function versionLabel(version) {
  if (version === SPECIAL_MOCK_VERSION) return 'SPECIAL free mock';
  return versionMonth(version) + ' set';
}
// SPECIAL free mock test (Dec 17, 2026, Anderson): one free mock test
// per account signup, called SPECIAL. One permanent version per
// division, frozen forever: it never refreshes with the paid catalog,
// is never for sale, and access never expires.
const SPECIAL_MOCK_VERSION = 'special';
const SPECIAL_MOCK_IDS = { 'division-1': 'd1-special', 'division-2': 'd2-special' };
function specialMockIdForDivision(division) {
  return SPECIAL_MOCK_IDS[division] || null;
}
function isSpecialMockId(id) {
  return Object.values(SPECIAL_MOCK_IDS).includes(String(id || ''));
}

function resolveConfig() {
  const tursoUrl = (process.env.TURSO_DATABASE_URL || '').trim();
  if (tursoUrl) {
    return {
      url: tursoUrl,
      authToken: (process.env.TURSO_AUTH_TOKEN || '').trim() || undefined,
      remote: true,
      label: 'Turso (remote)',
    };
  }
  const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'app.db');
  const resolved = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  return { url: 'file:' + resolved, remote: false, label: 'local file (' + resolved + ')' };
}

// Idempotent: safe to call again after a failure (used by the boot retry loop).
async function ensureReady() {
  if (ready) return client;
  if (!client) {
    const cfg = resolveConfig();
    backendLabel = cfg.label;
    // Construction is lazy — never throws for bad URLs; failures surface on execute().
    client = createClient({ url: cfg.url, authToken: cfg.authToken });
  }
  try {
    if (!resolveConfig().remote) {
      try { await client.execute('PRAGMA foreign_keys = ON'); } catch (_) { /* best effort */ }
    }
    for (const stmt of SCHEMA) {
      await client.execute(stmt);
    }
    // --- Dec 24, 2026 migration: first contest Feb 20 -> Feb 27, 2027 ---
    // Anderson moved the first contest one week later. Move the current
    // contest key, registrations, problem-sponsor claims, and registration
    // XP ledger rows together before the XP backfill below, so existing
    // registrants stay registered and cannot earn registration XP twice.
    // Problems, users, sessions, and scores are untouched. Idempotent.
    await client.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('contest_key', '2027-02-27')"
    );
    await client.execute(
      "UPDATE settings SET value = '2027-02-27' WHERE key = 'contest_key' AND value IN ('2027-01-16', '2027-02-20')"
    );
    await client.execute(
      `INSERT OR IGNORE INTO contest_entries
         (user_id, contest_key, grade_verified, grade_proof_note, audit_flagged, created_at)
       SELECT user_id, '2027-02-27', grade_verified, grade_proof_note, audit_flagged, created_at
       FROM contest_entries WHERE contest_key IN ('2027-01-16', '2027-02-20')`
    );
    await client.execute(
      "DELETE FROM contest_entries WHERE contest_key IN ('2027-01-16', '2027-02-20')"
    );
    try {
      await client.execute(
        "UPDATE OR IGNORE problem_sponsors SET contest_key = '2027-02-27' WHERE contest_key IN ('2027-01-16', '2027-02-20')"
      );
      await client.execute(
        `UPDATE OR IGNORE xp_awards
         SET contest_key = '2027-02-27',
             award_key = REPLACE(REPLACE(award_key, '2027-01-16', '2027-02-27'), '2027-02-20', '2027-02-27')
         WHERE kind = 'contest-registration' AND contest_key IN ('2027-01-16', '2027-02-20')`
      );
    } catch (e) {
      console.error('Feb 27 contest key auxiliary migration skipped (site still boots):', e.message);
    }
    // Registration XP backfill: every existing contest entry earns
    // the one-time 20 XP for that contest. INSERT OR IGNORE on the
    // unique award key makes this safe on every boot, covers the
    // February 2027 registrants who signed up before this award
    // existed, and never double-awards on refresh or republish.
    try {
      await client.execute(
        `INSERT OR IGNORE INTO xp_awards
           (award_key, user_id, username, kind, contest_key, division, place, xp_earned)
         SELECT 'contest-registration:' || e.contest_key || ':' || e.user_id,
                e.user_id, u.username, 'contest-registration', e.contest_key,
                COALESCE(u.division, ''), NULL, ${XP_REGISTRATION_AWARD}
         FROM contest_entries e JOIN users u ON u.id = e.user_id`
      );
    } catch (e) {
      console.error('Registration XP backfill skipped (site still boots):', e.message);
    }
    // --- Dec 7, 2026: seed Problem of the Week, week 1 ---
    // INSERT OR IGNORE on the UNIQUE week_start: idempotent, the
    // first run inserts the week 1 problem and later runs change
    // nothing. Later weeks are added the same way (one row per week).
    await client.execute({
      sql: 'INSERT OR IGNORE INTO potw_problems (week_start, prompt, options_json, correct_answer, solution) VALUES (?, ?, ?, ?, ?)',
      args: [POTW_WEEK_1.weekStart, POTW_WEEK_1.prompt, JSON.stringify(POTW_WEEK_1.options), POTW_WEEK_1.correctAnswer, POTW_WEEK_1.solution],
    });
    // --- Dec 2, 2026 backfill: mock access expiry needs purchased_at. ---
    // Rows with no usable purchased_at get today, so their expiry is 1
    // month (single test) or 6 months (bundle) from the day this code
    // first runs. The column default is datetime('now'), so in practice
    // this only catches legacy rows written before the column existed.
    await client.execute(
      "UPDATE mock_purchases SET purchased_at = datetime('now') WHERE purchased_at IS NULL OR purchased_at = ''"
    );
    // --- Nov 29, 2026 migration: per-grade (6 divisions) -> 2 divisions ---
    // Old tables keyed by grade cannot hold division data, so they are
    // dropped and recreated empty from the new SCHEMA above; the server
    // boot seed (server.js) then reloads them from the division files.
    async function tableColumns(name) {
      try {
        const r = await client.execute(`PRAGMA table_info(${name})`);
        return r.rows.map((row) => row.name);
      } catch (_) {
        return [];
      }
    }
    // Seed default settings (INSERT OR IGNORE keeps existing values).
    await client.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('contest_key', '2027-02-27'), ('announcement', ''), ('results_published', '0'), ('pinned_announcement', ''), ('solutions_url', ''), ('hardest_problem_url', '')"
    );
    // --- Dec 3, 2026 migration: monthly contests -> quarterly, Jan 16 cancelled ---
    // Contests are now one per quarter (3rd Saturday of February, August,
    // November only). The January 16, 2027 contest is cancelled; the first
    // contest is now February 20, 2027. The live DB still has
    // contest_key '2027-01-16' and its problems table holds the January
    // problems Anderson edited himself in the organizer, which are now
    // the February contest problems. If the key stayed '2027-01-16',
    // the rollover on Jan 17 would fire and DELETE those problems.
    // So move the key to '2027-02-20' here, before any rollover check
    // can run. This migration wipes NOTHING: problems, entries, sessions
    // and users are untouched. Idempotent: after the first run the key
    // is already '2027-02-20', so the UPDATE changes 0 rows.
    const moved = await client.execute(
      "UPDATE settings SET value = '2027-02-20' WHERE key = 'contest_key' AND value = '2027-01-16'"
    );
    const movedCount = Number((moved && (moved.rowsAffected ?? moved.changes)) || 0);
    if (movedCount) console.log('Moved contest_key 2027-01-16 -> 2027-02-20 (January contest cancelled, problems kept).');
    // --- Dec 3, 2026 migration (evening fix): move contest ENTRIES too ---
    // The key migration above moved the contest date, but the roster rows
    // (contest_entries) still said '2027-01-16', so the organizer roster
    // (which reads entries for the current key) showed 0 students — Ethan
    // Wang and every other January registrant vanished from the list even
    // though their accounts were never deleted. Move those rows to
    // '2027-02-20' so January registrants are now February registrants.
    // Idempotent: after the first run no rows are left on '2027-01-16'.
    const movedEntries = await client.execute(
      "UPDATE contest_entries SET contest_key = '2027-02-20' WHERE contest_key = '2027-01-16'"
    );
    const movedEntriesCount = Number((movedEntries && (movedEntries.rowsAffected ?? movedEntries.changes)) || 0);
    if (movedEntriesCount) console.log(`Moved ${movedEntriesCount} contest ${movedEntriesCount === 1 ? 'entry' : 'entries'} 2027-01-16 -> 2027-02-20 (January registrants now February registrants).`);
    // --- Dec 3, 2026 migration (evening fix 3): rebuild test_sessions FK ---
    // ROOT CAUSE of the "no such table: main.signups" delete failures.
    // The live test_sessions table was created when `signups` was the
    // users table, so its signup_id FK points to signups(id). The signups
    // table was dropped Nov 30, but CREATE TABLE IF NOT EXISTS never
    // updated the old definition. Every DELETE FROM test_sessions (in
    // deleteUserAccount and in the test-account cleanup) then throws
    // "no such table: main.signups" on live Turso — which is why Anderson
    // could not remove test accounts himself and why both cleanup
    // attempts were skipped. Rebuild the table with the FK pointing to
    // users(id), preserving any rows. Idempotent: after the first run
    // the FK already points to users, so this is a no-op. Runs BEFORE
    // the test-account cleanup below, so the cleanup's test_sessions
    // DELETE works.
    try {
      const ts = await client.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='test_sessions'"
      );
      const tsSql = (ts.rows[0] && ts.rows[0].sql) || '';
      if (tsSql.includes('REFERENCES signups')) {
        await client.execute(
          `CREATE TABLE test_sessions_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            signup_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            started_at TEXT NOT NULL,
            ends_at TEXT NOT NULL,
            submitted_at TEXT,
            answers_json TEXT NOT NULL DEFAULT '{}',
            score INTEGER,
            elapsed_seconds INTEGER,
            prize_disqualified INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          )`
        );
        await client.execute(
          'INSERT INTO test_sessions_new (id, signup_id, started_at, ends_at, submitted_at, answers_json, score, elapsed_seconds, prize_disqualified, created_at) SELECT id, signup_id, started_at, ends_at, submitted_at, answers_json, score, elapsed_seconds, prize_disqualified, created_at FROM test_sessions'
        );
        await client.execute('DROP TABLE test_sessions');
        await client.execute('ALTER TABLE test_sessions_new RENAME TO test_sessions');
        console.log('Rebuilt test_sessions with FK to users(id) (was signups(id)).');
      }
    } catch (e) {
      console.error('test_sessions FK rebuild skipped (site still boots):', e.message);
    }
    // --- Dec 3, 2026 migration (evening fix 2): delete test accounts ---
    // Anderson asked to delete all test accounts, keeping only the two
    // real students (Evelyn Cheng and Ethan Wang). The organizer "Delete
    // account" button currently errors on live (signups-table bug), so
    // this one-time boot migration removes the 5 known test accounts via
    // the existing deleteUserAccount (full cleanup: roster entries, mock
    // sessions/purchases, cheat events, tokens, test sessions).
    // Idempotent: after the first run the usernames are gone, so
    // findUserByUsername returns null. Only these exact usernames are
    // touched; Evelyn Cheng and Ethan Wang are never deleted here.
    const TEST_USERNAMES = ['test_kid', 'live_test', 'sg_test', 'sg_test2', 'sg_test3'];
    // Wrapped in try/catch: a cleanup failure must never break boot.
    // (Dec 3, 9:00 PM: this migration threw on live and took the whole
    // DB down — "no such table: main.signups" — so boot must continue
    // even if a test account cannot be deleted.)
    // NOTE (Dec 3, 9:11 PM): the first version used deleteUserAccount
    // (which runs a client.batch transaction) and it threw the same
    // "no such table: main.signups" error on live Turso, so the cleanup
    // was skipped and the test accounts stayed. This version deletes
    // with plain single statements (no batch) so each step is isolated
    // and a failure names the exact table.
    try {
      for (const uname of TEST_USERNAMES) {
        const tu = await findUserByUsername(uname);
        if (!tu) continue;
        const uid = tu.id;
        await client.execute({ sql: 'DELETE FROM cheat_events WHERE signup_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM test_sessions WHERE signup_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM mock_sessions WHERE signup_id = ? OR username = ?', args: [uid, uname] });
        await client.execute({ sql: 'DELETE FROM mock_purchases WHERE signup_id = ? OR username = ?', args: [uid, uname] });
        await client.execute({ sql: 'DELETE FROM email_tokens WHERE user_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM contest_entries WHERE user_id = ?', args: [uid] });
        await client.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [uid] });
        console.log(`Deleted test account '${uname}' (Anderson cleanup).`);
      }
    } catch (e) {
      console.error('Test-account cleanup skipped (site still boots):', e.message);
    }
    // --- Dec 3, 2026 migration: users gain country + state ---
    // Signup now asks for country and state instead of a student email.
    // Idempotent: after the first run both columns exist, so this is a
    // no-op. Existing users keep student_email as-is; new users get ''.
    const userCols = await tableColumns('users');
    if (userCols.length && !userCols.includes('country')) {
      await client.execute("ALTER TABLE users ADD COLUMN country TEXT NOT NULL DEFAULT ''");
    }
    if (userCols.length && !userCols.includes('state')) {
      await client.execute("ALTER TABLE users ADD COLUMN state TEXT NOT NULL DEFAULT ''");
    }
    // --- Dec 9, 2026 migration: flag review + accommodations ---
    // cheat_events gains review columns (a flag no longer
    // disqualifies automatically; the organizer upholds or dismisses
    // each one, and the student can appeal) and users gains an
    // accommodation note the review flow shows. Idempotent: after the
    // first run the columns exist, so this is a no-op. Existing events
    // stay 'pending', so flags recorded before this change also wait
    // for a review decision instead of keeping an automatic penalty.
    const cheatCols = await tableColumns('cheat_events');
    if (cheatCols.length) {
      const addCheatCol = async (name, ddl) => {
        if (!cheatCols.includes(name)) await client.execute(`ALTER TABLE cheat_events ADD COLUMN ${ddl}`);
      };
      await addCheatCol('review_status', "review_status TEXT NOT NULL DEFAULT 'pending'");
      await addCheatCol('review_note', "review_note TEXT NOT NULL DEFAULT ''");
      await addCheatCol('reviewed_at', 'reviewed_at TEXT');
      await addCheatCol('appeal_message', "appeal_message TEXT NOT NULL DEFAULT ''");
      await addCheatCol('appeal_created_at', 'appeal_created_at TEXT');
    }
    if (userCols.length && !userCols.includes('accommodation')) {
      await client.execute("ALTER TABLE users ADD COLUMN accommodation TEXT NOT NULL DEFAULT ''");
    }
    // --- Dec 9, 2026 migration: XP spending and themes ---
    // users gains xp_spent (total XP spent on rewards, so spendable XP
    // is lifetime earned minus xp_spent), unlocked_themes (JSON array
    // of theme ids the organizer has granted) and active_theme (the
    // theme id the student picked, '' means the default lime). The
    // xp_grants audit table is in SCHEMA, so it is created above for
    // new databases and for existing ones. Idempotent: after the first
    // run the columns exist, so this is a no-op. Existing students
    // start with 0 spent, no unlocked themes and the default theme.
    const xpUserCols = await tableColumns('users');
    if (xpUserCols.length && !xpUserCols.includes('xp_spent')) {
      await client.execute('ALTER TABLE users ADD COLUMN xp_spent INTEGER NOT NULL DEFAULT 0');
    }
    if (xpUserCols.length && !xpUserCols.includes('unlocked_themes')) {
      await client.execute("ALTER TABLE users ADD COLUMN unlocked_themes TEXT NOT NULL DEFAULT '[]'");
    }
    if (xpUserCols.length && !xpUserCols.includes('active_theme')) {
      await client.execute("ALTER TABLE users ADD COLUMN active_theme TEXT NOT NULL DEFAULT ''");
    }
    // --- Nov 30, 2026 migration: signups -> users + contest_entries ---
    // The old `signups` table held accounts AND the roster in one table
    // and was wiped at every rollover, so students lost their logins.
    // Migrate each row into the permanent `users` table (the single old
    // email becomes parent_email; student_email starts empty for those
    // legacy rows) and give each migrated user a contest entry for the
    // current contest, then drop the old table. Idempotent: after the
    // first run there is no `signups` table left, so this is a no-op.
    // Wrapped in try/catch (Dec 3, 2026): on live Turso the
    // PRAGMA table_info check can report the table as present even when
    // it is gone, so the INSERT below throws "no such table: main.signups"
    // and must never break boot.
    try {
      const signupCols = await tableColumns('signups');
      if (signupCols.length) {
        const divisionExpr = signupCols.includes('division')
          ? 'division'
          : "CASE WHEN grade <= 6 THEN 'division-1' ELSE 'division-2' END";
        await client.execute(
          `INSERT OR IGNORE INTO users (username, password_hash, student_name, grade, division, parent_email, student_email, created_at)
           SELECT username, password_hash, student_name, grade, ${divisionExpr}, email, '', created_at FROM signups`
        );
        const contestKey = await getContestKey();
        await client.execute(
          `INSERT OR IGNORE INTO contest_entries (user_id, contest_key)
           SELECT u.id, ? FROM users u JOIN signups s ON s.username = u.username`,
          [contestKey]
        );
        await client.execute('DROP TABLE signups');
        console.log('Migrated signups -> users + contest_entries.');
      }
    } catch (e) {
      console.error('Signups migration skipped (site still boots):', e.message);
    }
    const problemCols = await tableColumns('problems');
    if (problemCols.length && !problemCols.includes('division')) {
      await client.execute('DROP TABLE problems');
      await client.execute(SCHEMA.find((s) => s.includes('CREATE TABLE IF NOT EXISTS problems')));
    }
    // --- Dec 10, 2026 migration: contest workings reach the score report ---
    // The problems table gains a `working` column (the step-by-step
    // solution text from data/problems-2027-02.json). Before this, the
    // workings lived only in the repo file and buildContestReport
    // hardcoded working: ''. Idempotent: after the first run the column
    // exists, so this is a no-op. Existing rows keep working '' until
    // the February load fills them.
    if (problemCols.length && !problemCols.includes('working')) {
      await client.execute("ALTER TABLE problems ADD COLUMN working TEXT NOT NULL DEFAULT ''");
    }
    const mockCols = await tableColumns('mock_tests');
    if (mockCols.length && !mockCols.includes('division')) {
      await client.execute('DROP TABLE mock_tests');
      await client.execute('DROP TABLE IF EXISTS mock_problems');
      await client.execute(SCHEMA.find((s) => s.includes('CREATE TABLE IF NOT EXISTS mock_tests')));
      await client.execute(SCHEMA.find((s) => s.includes('CREATE TABLE IF NOT EXISTS mock_problems')));
    }
    // --- Dec 2026 migration: mock catalog versioning ---
    // mock_tests / mock_problems gain a version column and a composite
    // PK (version, id) / (version, mock_test_id, problem_number);
    // mock_purchases gains version with UNIQUE (username, mock_test_id,
    // version) so the same test can be bought again in a new version;
    // mock_sessions gains version via a plain ALTER. Existing rows are
    // all the December 2026 set. Idempotent: after the first run the
    // version column exists, so this is a no-op.
    const mockTestCols = await tableColumns('mock_tests');
    if (mockTestCols.length && !mockTestCols.includes('version')) {
      await client.execute(`CREATE TABLE mock_tests_new (
        version TEXT NOT NULL DEFAULT '2026-12',
        id TEXT NOT NULL,
        division TEXT NOT NULL,
        test_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        price_cents INTEGER NOT NULL DEFAULT 299,
        PRIMARY KEY (version, id)
      )`);
      await client.execute(`INSERT INTO mock_tests_new (version, id, division, test_number, title, price_cents)
        SELECT '2026-12', id, division, test_number, title, price_cents FROM mock_tests`);
      await client.execute('DROP TABLE mock_tests');
      await client.execute('ALTER TABLE mock_tests_new RENAME TO mock_tests');
    }
    const mockProblemCols = await tableColumns('mock_problems');
    if (mockProblemCols.length && !mockProblemCols.includes('version')) {
      await client.execute(`CREATE TABLE mock_problems_new (
        version TEXT NOT NULL DEFAULT '2026-12',
        mock_test_id TEXT NOT NULL,
        problem_number INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        options_json TEXT NOT NULL,
        correct_answer TEXT NOT NULL,
        working TEXT NOT NULL DEFAULT '',
        diagram TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (version, mock_test_id, problem_number)
      )`);
      await client.execute(`INSERT INTO mock_problems_new (version, mock_test_id, problem_number, prompt, options_json, correct_answer, working, diagram)
        SELECT '2026-12', mock_test_id, problem_number, prompt, options_json, correct_answer, working, COALESCE(diagram, '') FROM mock_problems`);
      await client.execute('DROP TABLE mock_problems');
      await client.execute('ALTER TABLE mock_problems_new RENAME TO mock_problems');
    }
    const mockPurchaseCols = await tableColumns('mock_purchases');
    if (mockPurchaseCols.length && !mockPurchaseCols.includes('version')) {
      await client.execute(`CREATE TABLE mock_purchases_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signup_id INTEGER,
        username TEXT NOT NULL,
        mock_test_id TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '2026-12',
        status TEXT NOT NULL DEFAULT 'purchased',
        stripe_payment_link TEXT NOT NULL DEFAULT '',
        purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (username, mock_test_id, version)
      )`);
      await client.execute(`INSERT INTO mock_purchases_new (id, signup_id, username, mock_test_id, version, status, stripe_payment_link, purchased_at)
        SELECT id, signup_id, username, mock_test_id, '2026-12', status, stripe_payment_link, purchased_at FROM mock_purchases`);
      await client.execute('DROP TABLE mock_purchases');
      await client.execute('ALTER TABLE mock_purchases_new RENAME TO mock_purchases');
    }
    const mockSessionCols = await tableColumns('mock_sessions');
    if (mockSessionCols.length && !mockSessionCols.includes('version')) {
      await client.execute("ALTER TABLE mock_sessions ADD COLUMN version TEXT NOT NULL DEFAULT '2026-12'");
    }
    // --- Dec 9, 2026 migration: Problem of the Week by division ---
    // potw_problems gains division + title + image and its UNIQUE key
    // moves from (week_start) to (week_start, division), so a week can
    // hold one problem per division. Old rows keep division '' (the
    // single problem for both divisions).
    //
    // Why a rebuild, not ALTER TABLE: the old table declares
    // `week_start TEXT NOT NULL UNIQUE` inline, which SQLite stores as
    // an autoindex that cannot be dropped (there is no DROP CONSTRAINT
    // and DROP INDEX refuses an autoindex). Adding columns alone would
    // leave UNIQUE(week_start) in place, and the second problem for a
    // week would be silently ignored by INSERT OR IGNORE.
    //
    // Why one executeMultiple call: potw_submissions references
    // potw_problems(id) and Turso enforces foreign keys, so the DROP
    // needs PRAGMA foreign_keys = OFF — and the HTTP client keeps no
    // PRAGMA state between execute() calls, so the toggle and the swap
    // must run on the same server-side connection. executeMultiple runs
    // every statement in one request on one connection, outside any
    // transaction (PRAGMA foreign_keys is a no-op inside a transaction,
    // so batch() cannot be used here). The same call works on the local
    // file client. The toggle is restored at the end of the same call,
    // so the connection is never left with foreign keys off. A leftover
    // potw_problems_new from the failed Dec 9 staging attempt is
    // dropped first. Idempotent: after the first run the new UNIQUE is
    // present and this is a no-op. Fresh databases already get the new
    // shape from SCHEMA above. On any failure the site still boots and
    // the error is logged; the old single-problem shape keeps working.
    try {
      const potwSqlRow = await client.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'potw_problems'"
      );
      const potwSql = String((potwSqlRow.rows[0] && potwSqlRow.rows[0].sql) || '');
      if (!potwSql) {
        // No table yet (fresh database): SCHEMA above creates the new shape.
      } else if (potwSql.includes('UNIQUE (week_start, division)')) {
        // Already migrated: only make sure the image column exists
        // (databases migrated before image support was added).
        const potwCols = await tableColumns('potw_problems');
        if (!potwCols.includes('image')) {
          await client.execute("ALTER TABLE potw_problems ADD COLUMN image TEXT NOT NULL DEFAULT ''");
          console.log('Added image column to potw_problems.');
        }
      } else {
        // Old shape (week_start UNIQUE): check no week has two rows
        // (impossible under the old UNIQUE, but checked so a hand-built
        // database can never break the boot), then rebuild.
        const dupeRow = await client.execute(
          'SELECT week_start, COUNT(*) AS c FROM potw_problems GROUP BY week_start HAVING c > 1 LIMIT 1'
        );
        if (dupeRow.rows.length) {
          console.error(
            'POTW division migration skipped: duplicate week_start rows exist (' +
              String(dupeRow.rows[0].week_start) +
              '). Fix the duplicates by hand; the site still boots with the old single-problem shape.'
          );
        } else {
          const oldCols = await tableColumns('potw_problems');
          const divExpr = oldCols.includes('division') ? 'division' : "''";
          const titleExpr = oldCols.includes('title') ? 'title' : "''";
          const imgExpr = oldCols.includes('image') ? 'image' : "''";
          await client.executeMultiple(
            'PRAGMA foreign_keys = OFF;' +
              'DROP TABLE IF EXISTS potw_problems_new;' +
              `CREATE TABLE potw_problems_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                week_start TEXT NOT NULL,
                division TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '',
                image TEXT NOT NULL DEFAULT '',
                prompt TEXT NOT NULL,
                options_json TEXT NOT NULL,
                correct_answer TEXT NOT NULL,
                solution TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                UNIQUE (week_start, division)
              );` +
              `INSERT INTO potw_problems_new (id, week_start, division, title, image, prompt, options_json, correct_answer, solution, created_at)
                SELECT id, week_start, ${divExpr}, ${titleExpr}, ${imgExpr}, prompt, options_json, correct_answer, solution, created_at FROM potw_problems;` +
              'DROP TABLE potw_problems;' +
              'ALTER TABLE potw_problems_new RENAME TO potw_problems;' +
              'PRAGMA foreign_keys = ON;'
          );
          console.log('Migrated potw_problems to per-division weeks (UNIQUE week_start, division).');
        }
      }
    } catch (e) {
      console.error('POTW division migration skipped (site still boots):', e.message);
      try { await client.execute('PRAGMA foreign_keys = ON'); } catch (_) { /* best effort */ }
    }
    // --- Dec 19, 2026 migration: Problem of the Week January launch ---
    // Anderson moved the public launch to January so the problem
    // that was current on Dec 14, 2026 can be the launch problem,
    // with the already-seeded following weeks shifted by the same
    // three weeks: Dec 14 -> Jan 4, Dec 21 -> Jan 11, Dec 28 ->
    // Jan 18, and Jan 4 -> Jan 25. Moving the existing rows (rather
    // than inserting copies) preserves organizer edits, stored
    // answers, problem ids, and any submissions/XP already earned.
    // Sponsor claims move with the week they sponsored. Updates run
    // newest first so Jan 4 is vacated before Dec 14 moves into it.
    // This runs before the Dec 18 seed-text migration below, so a
    // database that has not applied that migration yet gets the
    // corrected text written onto the shifted January rows. The
    // marker makes it one-time; the test site reseeds any missing
    // January rows below and previews the launch week early.
    try {
      const potwLaunchMarker = await getOne(
        "SELECT value FROM settings WHERE key = 'potw_january_launch_20261219'"
      );
      if (!potwLaunchMarker) {
        const potwLaunchMoves = [
          ['2027-01-04', '2027-01-25'],
          ['2026-12-28', '2027-01-18'],
          ['2026-12-21', '2027-01-11'],
          ['2026-12-14', '2027-01-04'],
        ];
        const statements = [];
        for (const [fromWeek, toWeek] of potwLaunchMoves) {
          statements.push({
            sql: 'UPDATE potw_problems SET week_start = ? WHERE week_start = ?',
            args: [toWeek, fromWeek],
          });
          statements.push({
            sql: 'UPDATE potw_sponsors SET week_start = ? WHERE week_start = ?',
            args: [toWeek, fromWeek],
          });
        }
        statements.push({
          sql: "INSERT OR IGNORE INTO settings (key, value) VALUES ('potw_january_launch_20261219', ?)",
          args: [new Date().toISOString()],
        });
        await batch(statements);
        console.log('Moved Problem of the Week launch to January 2027 (current week now Jan 4).');
      }
    } catch (e) {
      console.error('POTW January launch migration skipped (site still boots):', e.message);
    }
    // --- Dec 18, 2026 migration: corrected POTW seed text, Weeks 2-5 ---
    // The Week 2-5 seed scripts carry corrected prompt/solution text
    // (mirror wording, Vault of Eleven remainder steps, grid rows
    // written out instead of slash-separated, Number Wall squares
    // instead of ??), but the seeds are INSERT OR IGNORE, so rows
    // already in the live database keep the old text forever. This
    // one-time, marker-guarded update copies title, image, prompt,
    // options and solution from the seed scripts into the existing
    // potw_problems rows. correct_answer is deliberately NOT in the
    // UPDATE: the stored answer key is preserved exactly as it is,
    // whatever the seed file says. A missing row is inserted first
    // (INSERT OR IGNORE, with the seed answer, since there is no
    // stored answer to preserve), so all eight Week 2-5 rows exist
    // with the corrected text after this runs. The marker is written
    // in the same batch, so a failure leaves it unset and the next
    // boot retries; after it succeeds, later organizer edits to
    // these rows are never overwritten. Runs after the per-division
    // potw_problems migration above, so division/title/image exist.
    try {
      const potwTextMarker = await getOne(
        "SELECT value FROM settings WHERE key = 'potw_seed_text_20261218'"
      );
      if (!potwTextMarker) {
        // Lazy require: the seed scripts require this module, so they
        // can only be loaded once this file has finished loading.
        const seedProblems = [2, 3, 4, 5].flatMap(
          (week) => require('./scripts/seed-potw-week-' + week).PROBLEMS
        );
        const seen = new Set();
        for (const p of seedProblems) {
          const key = p.weekStart + '|' + p.division;
          if (seen.has(key)) throw new Error('Duplicate POTW seed row ' + key);
          seen.add(key);
          if (!Array.isArray(p.options) || p.options.length !== 5) {
            throw new Error('POTW seed ' + key + ' must have exactly 5 options.');
          }
          if (!p.prompt || !p.solution || !p.correctAnswer) {
            throw new Error('POTW seed ' + key + ' is missing prompt, solution or answer.');
          }
        }
        if (seedProblems.length !== 8) {
          throw new Error('Expected 8 POTW Week 2-5 seed rows, got ' + seedProblems.length + '.');
        }
        const statements = [];
        for (const p of seedProblems) {
          statements.push({
            sql: 'INSERT OR IGNORE INTO potw_problems (week_start, division, title, image, prompt, options_json, correct_answer, solution) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            args: [p.weekStart, p.division, p.title || '', p.image || '', p.prompt, JSON.stringify(p.options), p.correctAnswer, p.solution],
          });
          statements.push({
            // No correct_answer here on purpose: preserve the stored key.
            sql: 'UPDATE potw_problems SET title = ?, image = ?, prompt = ?, options_json = ?, solution = ? WHERE week_start = ? AND division = ?',
            args: [p.title || '', p.image || '', p.prompt, JSON.stringify(p.options), p.solution, p.weekStart, p.division],
          });
        }
        statements.push({
          sql: "INSERT OR IGNORE INTO settings (key, value) VALUES ('potw_seed_text_20261218', ?)",
          args: [new Date().toISOString()],
        });
        await batch(statements);
        console.log('Updated POTW Weeks 2-5 to the corrected seed text (stored answers preserved).');
      }
    } catch (e) {
      console.error('POTW Week 2-5 seed text update skipped (site still boots):', e.message);
    }
    // Test site only (Anderson, Dec 18, 2026): Problem of the Week
    // must never be gone for a test guest. The one-time migration
    // above is marker-guarded, so if the test database marker was
    // set while rows were missing (or rows were removed while
    // testing), nothing would ever re-add them. On the test site,
    // re-insert any missing Week 2-5 seed rows on every boot.
    // INSERT OR IGNORE preserves existing rows and organizer edits.
    // Live is untouched: a week Anderson removes there stays removed.
    if (process.env.TEST_SITE_MODE === '1') {
      try {
        const seedProblems = [2, 3, 4, 5].flatMap(
          (week) => require('./scripts/seed-potw-week-' + week).PROBLEMS
        );
        await batch(seedProblems.map((p) => ({
          sql: 'INSERT OR IGNORE INTO potw_problems (week_start, division, title, image, prompt, options_json, correct_answer, solution) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          args: [p.weekStart, p.division, p.title || '', p.image || '', p.prompt, JSON.stringify(p.options), p.correctAnswer, p.solution],
        })));
      } catch (e) {
        console.error('Test-site POTW reseed skipped (site still boots):', e.message);
      }
    }
    // POTW puzzle-year seed (Dec 19, 2026): if
    // data/potw-puzzle-year.json is present, insert missing future
    // weeks and update future rows that have no submissions yet, so
    // approved clarity fixes reach the live database. Existing
    // January rows, submitted rows, XP, and sponsor claims are never
    // touched. A missing or unreadable file never blocks boot.
    // See loadPotwPuzzleYearSeed below.
    try {
      const potwYear = await loadPotwPuzzleYearSeed();
      if (potwYear.present && (potwYear.inserted || potwYear.updated || potwYear.skipped)) {
        console.log('POTW puzzle-year seed: inserted ' + potwYear.inserted + ', updated ' + (potwYear.updated || 0) + ', skipped ' + potwYear.skipped + ' existing or invalid row(s).');
      }
    } catch (e) {
      console.error('POTW puzzle-year seed skipped (site still boots):', e.message);
    }
    // --- Dec 3, 2026 migration: legacy 2026-11 mock catalog for pre-publish attempts ---
    // The Dec 2 live publish (Dec 2, 10:21 PM CST) replaced the December
    // mock catalog with a much harder rewrite, but the versioning
    // migration above backfilled every existing mock_sessions row to
    // version '2026-12'. So an attempt taken on the OLD catalog before
    // the publish is labeled 2026-12 while its answers belong to the old
    // problems, and the review endpoint grades those answers against
    // the new problems (a student who scored 11/15 sees all 15 missed).
    // Fix: keep the old catalog as a legacy version the shop never
    // sells (data/mock-tests/2026-11/), and remap only the submitted
    // sessions from before the publish to that version. Purchases are
    // deliberately NOT remapped: a bought test upgrades to the new
    // version on retake, which is the standing rule.
    // Cutoff is the live publish instant in UTC, because submitted_at
    // is stored with datetime('now') (UTC): Dec 2, 10:21 PM CST is
    // Dec 3, 04:21 UTC. Unsubmitted sessions (submitted_at NULL) are
    // untouched: the comparison is false for NULL, and any pre-publish
    // in-progress session expired with its 30-minute window long ago.
    // Idempotent: after the first run the 2026-11 rows exist (so the
    // load is skipped) and no session matches the remap (so the UPDATE
    // changes 0 rows). The boot reload only ever touches the current
    // version, so it can never delete these legacy rows.
    try {
      const legacyDir = path.join(__dirname, 'data', 'mock-tests', '2026-11');
      if (fs.existsSync(path.join(legacyDir, 'division-1.json')) && fs.existsSync(path.join(legacyDir, 'division-2.json'))) {
        const legacyTests = await getOne('SELECT COUNT(*) AS n FROM mock_tests WHERE version = ?', ['2026-11']);
        const legacyProblems = await getOne('SELECT COUNT(*) AS n FROM mock_problems WHERE version = ?', ['2026-11']);
        if (Number((legacyTests && legacyTests.n) || 0) !== 20 || Number((legacyProblems && legacyProblems.n) || 0) !== 300) {
          // Lazy require: seed-mock-tests requires this module, so it
          // can only be loaded once this file has finished loading.
          // Reuses the version-scoped loader (validates both files,
          // then replaces only 2026-11 rows).
          const { loadAllMockFiles } = require('./scripts/seed-mock-tests');
          const result = await loadAllMockFiles(legacyDir, '2026-11');
          console.log(`Loaded legacy mock catalog: ${result.loaded} mock problems across ${result.tests} mock tests (version ${result.version}).`);
        }
        const remapped = await client.execute(
          "UPDATE mock_sessions SET version = '2026-11' WHERE version = '2026-12' AND submitted_at IS NOT NULL AND submitted_at < '2026-12-03 04:21:00'"
        );
        const changed = Number((remapped && (remapped.rowsAffected ?? remapped.changes)) || 0);
        if (changed) console.log(`Remapped ${changed} pre-publish mock session(s) to legacy version 2026-11.`);
      } else {
        console.error('Legacy mock catalog files missing (data/mock-tests/2026-11/); pre-publish mock reviews stay on the new catalog.');
      }
    } catch (e) {
      // A legacy-catalog failure must never break boot: the current
      // catalog and the shop still work, only old reviews stay wrong.
      console.error('Legacy mock catalog migration skipped:', e.message);
    }
    // --- Dec 4, 2026 migration: problem diagrams ---
    // Problems can carry a figure (an image path under /diagrams/, e.g.
    // "/diagrams/set1-q2-grid-5x5.png"). The problems and mock_problems
    // tables gain a diagram column; the site renders the image under the
    // prompt when it is set. Idempotent: after the first run both columns
    // exist. Problems without a figure keep diagram empty.
    const problemCols2 = await tableColumns('problems');
    if (problemCols2.length && !problemCols2.includes('diagram')) {
      await client.execute("ALTER TABLE problems ADD COLUMN diagram TEXT NOT NULL DEFAULT ''");
    }
    const mockProblemCols2 = await tableColumns('mock_problems');
    if (mockProblemCols2.length && !mockProblemCols2.includes('diagram')) {
      await client.execute("ALTER TABLE mock_problems ADD COLUMN diagram TEXT NOT NULL DEFAULT ''");
    }
    // --- Dec 6, 2026 migration: mock problem hints and topics ---
    // Each 2027-02 mock problem carries a one-line hint (a nudge, never
    // the answer) and a topic label ("Bucket: Specific skill", e.g.
    // "Geometry: 3D Geometry"). mock_problems gains hint and topic
    // columns, same pattern as the diagram migration above: add only if
    // missing. Idempotent: after the first run both columns exist.
    // Problems without a hint/topic keep both empty (2026-12 rows are
    // never backfilled).
    const mockProblemCols3 = await tableColumns('mock_problems');
    if (mockProblemCols3.length && !mockProblemCols3.includes('hint')) {
      await client.execute("ALTER TABLE mock_problems ADD COLUMN hint TEXT NOT NULL DEFAULT ''");
    }
    if (mockProblemCols3.length && !mockProblemCols3.includes('topic')) {
      await client.execute("ALTER TABLE mock_problems ADD COLUMN topic TEXT NOT NULL DEFAULT ''");
    }
    // --- Dec 9, 2026 migration: geometry diagrams in workings ---
    // A geometry working can carry an SVG diagram (workingDiagram in
    // the JSON files) rendered under the working in attempt reviews
    // and score reports. problems and mock_problems gain a
    // working_diagram column, same pattern as the diagram migration
    // above: add only if missing. Idempotent: after the first run
    // both columns exist. Problems without a geometry diagram keep
    // working_diagram empty.
    const problemCols3 = await tableColumns('problems');
    if (problemCols3.length && !problemCols3.includes('working_diagram')) {
      await client.execute("ALTER TABLE problems ADD COLUMN working_diagram TEXT NOT NULL DEFAULT ''");
    }
    const mockProblemCols4 = await tableColumns('mock_problems');
    if (mockProblemCols4.length && !mockProblemCols4.includes('working_diagram')) {
      await client.execute("ALTER TABLE mock_problems ADD COLUMN working_diagram TEXT NOT NULL DEFAULT ''");
    }
    // --- Dec 7, 2026 migration: question flags on test and mock sessions ---
    // test_sessions and mock_sessions gain flags_json (same pattern as
    // answers_json): keys 1-15 with boolean values, persisted next to
    // answers so the two can never disagree. Idempotent: after the
    // first run both columns exist. Old sessions keep '{}'.
    const testSessionCols = await tableColumns('test_sessions');
    if (testSessionCols.length && !testSessionCols.includes('flags_json')) {
      await client.execute("ALTER TABLE test_sessions ADD COLUMN flags_json TEXT NOT NULL DEFAULT '{}'");
    }
    const mockSessionCols2 = await tableColumns('mock_sessions');
    if (mockSessionCols2.length && !mockSessionCols2.includes('flags_json')) {
      await client.execute("ALTER TABLE mock_sessions ADD COLUMN flags_json TEXT NOT NULL DEFAULT '{}'");
    }
    // --- Dec 4, 2026 migration: load February 2027 Set 1 contest problems ---
    // Anderson approved loading Set 1 (from the Dec 4 PDFs:
    // Division1_AMC8_Sets.pdf + Division2_AMC10-AIME_Sets.pdf,
    // verified 480/480 vs the key) as the February 20, 2027 contest,
    // replacing the January set he edited himself in the organizer.
    // Runs ONLY when LOAD_FEBRUARY_2027_SET1=1 is set as an env var
    // (set on the LIVE Render service only, never staging), so staging
    // boots skip it and staging contest data is untouched. Before
    // replacing, the current problems rows are preserved in
    // problems_backup_2027_01 in the database itself (plus the file
    // backup taken Dec 3 in the workspace). Idempotent: after the
    // first run the problems table already holds Set 1 (checked by
    // the Division 1 Q1 prompt), so this is a no-op. Wrapped in
    // try/catch: a load failure must never break boot.
    try {
      if (String(process.env.LOAD_FEBRUARY_2027_SET1 || '').trim() === '1') {
        const febFile = path.join(__dirname, 'data', 'problems-2027-02.json');
        if (fs.existsSync(febFile)) {
          const febData = JSON.parse(fs.readFileSync(febFile, 'utf8'));
          const febD1Q1 = febData && febData.divisions && febData.divisions['division-1'] && febData.divisions['division-1'].problems && febData.divisions['division-1'].problems[0] && febData.divisions['division-1'].problems[0].prompt;
          const curD1Q1 = await getOne("SELECT prompt FROM problems WHERE division = 'division-1' AND problem_number = 1");
          const alreadyLoaded = curD1Q1 && curD1Q1.prompt === febD1Q1;
          if (!alreadyLoaded) {
            await client.execute(`CREATE TABLE IF NOT EXISTS problems_backup_2027_01 (
              division TEXT NOT NULL,
              problem_number INTEGER NOT NULL,
              prompt TEXT NOT NULL,
              options_json TEXT NOT NULL,
              correct_answer TEXT NOT NULL,
              diagram TEXT NOT NULL DEFAULT '',
              backed_up_at TEXT NOT NULL DEFAULT (datetime('now')),
              PRIMARY KEY (division, problem_number)
            )`);
            const backupCount = await getOne('SELECT COUNT(*) AS n FROM problems_backup_2027_01');
            if (Number((backupCount && backupCount.n) || 0) === 0) {
              await client.execute('INSERT INTO problems_backup_2027_01 (division, problem_number, prompt, options_json, correct_answer, diagram) SELECT division, problem_number, prompt, options_json, correct_answer, diagram FROM problems');
              const kept = await getOne('SELECT COUNT(*) AS n FROM problems_backup_2027_01');
              console.log(`Backed up ${Number((kept && kept.n) || 0)} current February problems to problems_backup_2027_01.`);
            }
            // Lazy require: seed-problems requires this module, so it
            // can only be loaded once this file has finished loading.
            const { loadProblemData } = require('./scripts/seed-problems');
            const result = await loadProblemData(febData);
            console.log(`Loaded February 2027 Set 1: ${result.loaded} problems for contest ${result.contestDate}.`);
          }
        } else {
          console.error('February Set 1 load skipped: data/problems-2027-02.json missing.');
        }
      }
    } catch (e) {
      console.error('February Set 1 load skipped (site still boots):', e.message);
    }
    // --- Dec 18, 2026 migration: Anderson approved replacing the
    // February 2027 official contest with the new artifact tests.
    // One-time and marker-guarded: back up every current problem row
    // (including workings and diagrams) before loading the validated
    // data/problems-2027-02.json, then never overwrite organizer edits
    // again. Runs on live and test for parity. A failure leaves the
    // marker unset so the next boot can retry; the site still boots.
    try {
      const artifactMarker = await getOne("SELECT value FROM settings WHERE key = 'official_artifact_20261218_loaded'");
      if (!artifactMarker) {
        const febFile = path.join(__dirname, 'data', 'problems-2027-02.json');
        if (fs.existsSync(febFile)) {
          const febData = JSON.parse(fs.readFileSync(febFile, 'utf8'));
          const { validateProblemFile, loadProblemData } = require('./scripts/seed-problems');
          const check = validateProblemFile(febData);
          if (!check.ok) throw new Error(check.error);
          if (febData.contestDate !== '2027-02-27') throw new Error('Official artifact contestDate must be 2027-02-27.');
          for (const division of ['division-1', 'division-2']) {
            for (const prob of febData.divisions[division].problems) {
              if (!Array.isArray(prob.options) || prob.options.length !== 5) throw new Error(division + ' problem ' + prob.problemNumber + ' must have exactly 5 options.');
              if (String(prob.correctAnswer).trim() === '0') throw new Error(division + ' problem ' + prob.problemNumber + ' cannot have answer 0.');
            }
          }
          await client.execute(`CREATE TABLE IF NOT EXISTS problems_backup_before_artifact_20261218 (
            division TEXT NOT NULL,
            problem_number INTEGER NOT NULL,
            prompt TEXT NOT NULL,
            options_json TEXT NOT NULL,
            correct_answer TEXT NOT NULL,
            working TEXT NOT NULL DEFAULT '',
            diagram TEXT NOT NULL DEFAULT '',
            working_diagram TEXT NOT NULL DEFAULT '',
            backed_up_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (division, problem_number)
          )`);
          const backupCount = await getOne('SELECT COUNT(*) AS n FROM problems_backup_before_artifact_20261218');
          if (Number((backupCount && backupCount.n) || 0) === 0) {
            await client.execute('INSERT INTO problems_backup_before_artifact_20261218 (division, problem_number, prompt, options_json, correct_answer, working, diagram, working_diagram) SELECT division, problem_number, prompt, options_json, correct_answer, working, diagram, working_diagram FROM problems');
          }
          const result = await loadProblemData(febData);
          await client.execute({ sql: "INSERT OR IGNORE INTO settings (key, value) VALUES ('official_artifact_20261218_loaded', ?)", args: [new Date().toISOString()] });
          console.log(`Loaded official artifact February 2027 contest: ${result.loaded} problems. Prior set backed up to problems_backup_before_artifact_20261218.`);
        }
      }
    } catch (e) {
      console.error('Official artifact contest load skipped (site still boots):', e.message);
    }
    // Dec 18, 2026: strip problem title prefixes from official prompts.
    // One-time, prompt-only update from the validated file; answers,
    // workings, diagrams, and other organizer edits are preserved.
    try {
      const titleMarker = await getOne("SELECT value FROM settings WHERE key = 'official_title_strip_20261218'");
      if (!titleMarker) {
        const febFile = path.join(__dirname, 'data', 'problems-2027-02.json');
        if (fs.existsSync(febFile)) {
          const febData = JSON.parse(fs.readFileSync(febFile, 'utf8'));
          for (const division of ['division-1', 'division-2']) {
            for (const prob of febData.divisions[division].problems) {
              await client.execute({
                sql: 'UPDATE problems SET prompt = ? WHERE division = ? AND problem_number = ?',
                args: [prob.prompt, division, Number(prob.problemNumber)],
              });
            }
          }
          await client.execute({ sql: "INSERT OR IGNORE INTO settings (key, value) VALUES ('official_title_strip_20261218', ?)", args: [new Date().toISOString()] });
          console.log('Stripped official problem title prefixes.');
        }
      }
    } catch (e) {
      console.error('Official title strip skipped (site still boots):', e.message);
    }
    // Dec 18, 2026: strengthened official workings (gap fixes and one
    // punctuation fix). One-time, marker-guarded, workings-only update
    // for the seven listed problems, copied from the validated file;
    // prompts, options, answers, diagrams, hints, topics, and every
    // other working are preserved, so organizer edits elsewhere are
    // never overwritten. A failure leaves the marker unset so the
    // next boot can retry; the site still boots.
    try {
      const workingsMarker = await getOne("SELECT value FROM settings WHERE key = 'official_workings_20261218'");
      if (!workingsMarker) {
        const febFile = path.join(__dirname, 'data', 'problems-2027-02.json');
        if (fs.existsSync(febFile)) {
          const febData = JSON.parse(fs.readFileSync(febFile, 'utf8'));
          if (febData.contestDate !== '2027-02-27') throw new Error('Official workings contestDate must be 2027-02-27.');
          const targets = [
            ['division-1', 7], ['division-1', 12], ['division-1', 15],
            ['division-2', 2], ['division-2', 11], ['division-2', 13],
            ['division-2', 14],
          ];
          const updates = targets.map(([division, problemNumber]) => {
            const prob = (febData.divisions[division].problems || [])
              .find((p) => Number(p.problemNumber) === problemNumber);
            if (!prob || typeof prob.working !== 'string' || !prob.working.trim()) {
              throw new Error('Official working missing for ' + division + ' problem ' + problemNumber + '.');
            }
            return { division, problemNumber, working: prob.working };
          });
          for (const u of updates) {
            await client.execute({
              sql: 'UPDATE problems SET working = ? WHERE division = ? AND problem_number = ?',
              args: [u.working, u.division, u.problemNumber],
            });
          }
          await client.execute({ sql: "INSERT OR IGNORE INTO settings (key, value) VALUES ('official_workings_20261218', ?)", args: [new Date().toISOString()] });
          console.log('Strengthened official February 2027 workings (7 problems, workings only).');
        }
      }
    } catch (e) {
      console.error('Official workings update skipped (site still boots):', e.message);
    }
    // Dec 18, 2026: official diagram label fixes (labels fit inside
    // their boxes or clear of borders, nothing clipped). One-time,
    // marker-guarded, diagram-fields-only update for the six official
    // problems that carry diagrams, copied from the validated file;
    // prompts, options, answers, workings, hints, and topics are
    // preserved. A failure leaves the marker unset so the next boot
    // can retry; the site still boots.
    try {
      const diagramMarker = await getOne("SELECT value FROM settings WHERE key = 'official_diagram_labels_20261218'");
      if (!diagramMarker) {
        const febFile = path.join(__dirname, 'data', 'problems-2027-02.json');
        if (fs.existsSync(febFile)) {
          const febData = JSON.parse(fs.readFileSync(febFile, 'utf8'));
          if (febData.contestDate !== '2027-02-27') throw new Error('Official diagram contestDate must be 2027-02-27.');
          const targets = [
            ['division-1', 5], ['division-1', 6], ['division-1', 11],
            ['division-2', 4], ['division-2', 8], ['division-2', 10],
          ];
          const updates = targets.map(([division, problemNumber]) => {
            const prob = (febData.divisions[division].problems || [])
              .find((p) => Number(p.problemNumber) === problemNumber);
            if (!prob || typeof prob.diagram !== 'string' || !prob.diagram.trim()
              || typeof prob.workingDiagram !== 'string' || !prob.workingDiagram.trim()) {
              throw new Error('Official diagram missing for ' + division + ' problem ' + problemNumber + '.');
            }
            return { division, problemNumber, diagram: prob.diagram, workingDiagram: prob.workingDiagram };
          });
          for (const u of updates) {
            await client.execute({
              sql: 'UPDATE problems SET diagram = ?, working_diagram = ? WHERE division = ? AND problem_number = ?',
              args: [u.diagram, u.workingDiagram, u.division, u.problemNumber],
            });
          }
          await client.execute({ sql: "INSERT OR IGNORE INTO settings (key, value) VALUES ('official_diagram_labels_20261218', ?)", args: [new Date().toISOString()] });
          console.log('Fixed official February 2027 diagram labels (6 problems, diagram fields only).');
        }
      }
    } catch (e) {
      console.error('Official diagram label update skipped (site still boots):', e.message);
    }
    // --- Dec 3, 2026 migration: per-question answer times for score reports ---
    // Sessions store only a TOTAL elapsed time, so a report cannot say
    // how long a student spent on each question. From now on the
    // answers endpoints record the first time each question is answered
    // (answer_times_json: {questionNumber: ISO timestamp}); the report
    // derives per-question durations from those timestamps. Sessions
    // recorded before this change keep answer_times_json empty and the
    // report shows total time only, never invented per-question times.
    // Idempotent: after the first run both columns exist.
    const testSessionCols3 = await tableColumns('test_sessions');
    if (testSessionCols3.length && !testSessionCols3.includes('answer_times_json')) {
      await client.execute("ALTER TABLE test_sessions ADD COLUMN answer_times_json TEXT NOT NULL DEFAULT '{}'");
    }
    const mockSessionCols3 = await tableColumns('mock_sessions');
    if (mockSessionCols3.length && !mockSessionCols3.includes('answer_times_json')) {
      await client.execute("ALTER TABLE mock_sessions ADD COLUMN answer_times_json TEXT NOT NULL DEFAULT '{}'");
    }
    // Dec 14, 2026 anti-cheat batch: penalty scoring counts,
    // per-problem timing, raffle dedupe hashes, scratch uploads.
    for (const [table, cols] of [
      ['test_sessions', [
        ['correct_count', 'INTEGER NOT NULL DEFAULT 0'], ['wrong_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['blank_count', 'INTEGER NOT NULL DEFAULT 0'], ['answered_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['problem_timing_json', "TEXT NOT NULL DEFAULT '{}'"], ['order_json', "TEXT NOT NULL DEFAULT '{}'"], ['start_ip_hash', "TEXT NOT NULL DEFAULT ''"],
        ['submit_ip_hash', "TEXT NOT NULL DEFAULT ''"], ['scratch_deadline_at', 'TEXT'],
        ['scratch_review_status', "TEXT NOT NULL DEFAULT 'none'"], ['scratch_review_note', "TEXT NOT NULL DEFAULT ''"],
      ]],
      ['mock_sessions', [
        ['correct_count', 'INTEGER NOT NULL DEFAULT 0'], ['wrong_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['blank_count', 'INTEGER NOT NULL DEFAULT 0'], ['answered_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['problem_timing_json', "TEXT NOT NULL DEFAULT '{}'"], ['order_json', "TEXT NOT NULL DEFAULT '{}'"],
        ['timing_mode', "TEXT NOT NULL DEFAULT 'timed'"],
      ]],
    ]) {
      const existing = await tableColumns(table);
      for (const [name, ddl] of cols) {
        if (existing.length && !existing.includes(name)) await client.execute(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
      }
    }
    // Dec 20, 2026: vote next theme is 5 XP, once per student per
    // Central Time day. vote_day carries the CT date; the partial
    // unique index is the server-side guard against a second vote.
    const reminderCols = await tableColumns('contest_reminders');
    for (const col of ['results_email_sent_at', 'contest_day_email_sent_at', 'prize_winner_email_sent_at', 'certificate_email_sent_at']) {
      if (reminderCols.length && !reminderCols.includes(col)) {
        await client.execute(`ALTER TABLE contest_reminders ADD COLUMN ${col} TEXT`);
      }
    }
    // Backfill suppression from reminder unsubscribes that predate
    // email_suppressions, so those addresses also stop receiving the
    // results email even if they are registered parents. Idempotent:
    // an existing suppression row keeps its earliest suppressed_at.
    await client.execute(
      `INSERT INTO email_suppressions (email, unsubscribe_token_hash, suppressed_at, source)
       SELECT LOWER(email), unsubscribe_token_hash, unsubscribed_at, 'reminder-unsubscribe-backfill'
       FROM contest_reminders WHERE unsubscribed_at IS NOT NULL
       ON CONFLICT(email) DO UPDATE SET
         suppressed_at = COALESCE(email_suppressions.suppressed_at, excluded.suppressed_at),
         unsubscribe_token_hash = COALESCE(email_suppressions.unsubscribe_token_hash, excluded.unsubscribe_token_hash),
         updated_at = datetime('now')`
    );
    const voteCols = await tableColumns('xp_theme_votes');
    if (voteCols.length && !voteCols.includes('vote_day')) {
      await client.execute('ALTER TABLE xp_theme_votes ADD COLUMN vote_day TEXT');
    }
    await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_xp_theme_votes_daily
      ON xp_theme_votes(username, vote_day) WHERE vote_day IS NOT NULL`);
    await client.execute(`CREATE TABLE IF NOT EXISTS scratch_uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
      username TEXT NOT NULL, file_name TEXT NOT NULL, mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL, data_base64 TEXT NOT NULL,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now')))`);
    await client.execute('CREATE INDEX IF NOT EXISTS idx_scratch_uploads_session ON scratch_uploads(session_id)');
    // --- Dec 19, 2026 migrations: scoring recomputes ---
    // First Anderson changed scoring to correct +5 (Q1-5), +10
    // (Q6-10), +15 (Q11-15), blank +1, maximum 150. Then he scaled
    // the wrong penalty by block: -2.5 (Q1-5), -5 (Q6-10), and
    // -7.5 (Q11-15). Each step recomputes stored scores once from
    // the stored answers against the stored correct answers, for
    // contest and mock sessions (SPECIAL included, it lives in
    // mock_sessions). Rows whose problem set is missing from the
    // database are left alone and counted in the log. Current
    // values are backed up first, with a separate backup table and
    // marker per step. A failure leaves that marker unset, and the
    // INSERT OR IGNORE backup plus recompute-from-answers makes a
    // retry safe.
    try {
      const scoring = require('./lib/scoring');
      for (const migration of [
        {
          key: 'scoring_blocks_20261219',
          backupTable: 'scores_backup_before_blocks_20261219',
          label: 'Block scoring',
        },
        {
          key: 'scoring_scaled_wrong_20261219',
          backupTable: 'scores_backup_before_scaled_wrong_20261219',
          label: 'Scaled wrong scoring',
        },
      ]) {
      const scoringMarker = await client.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: [migration.key],
      });
      if (!scoringMarker.rows.length) {
        await client.execute(`CREATE TABLE IF NOT EXISTS ${migration.backupTable} (
          kind TEXT NOT NULL, session_id INTEGER NOT NULL, score REAL,
          correct_count INTEGER, wrong_count INTEGER, blank_count INTEGER,
          answered_count INTEGER, PRIMARY KEY (kind, session_id))`);
        await client.execute(`INSERT OR IGNORE INTO ${migration.backupTable}
          (kind, session_id, score, correct_count, wrong_count, blank_count, answered_count)
          SELECT 'contest', id, score, correct_count, wrong_count, blank_count, answered_count
          FROM test_sessions WHERE submitted_at IS NOT NULL`);
        await client.execute(`INSERT OR IGNORE INTO ${migration.backupTable}
          (kind, session_id, score, correct_count, wrong_count, blank_count, answered_count)
          SELECT 'mock', id, score, correct_count, wrong_count, blank_count, answered_count
          FROM mock_sessions WHERE submitted_at IS NOT NULL`);
        const parseAnswers = (raw) => {
          try { const v = JSON.parse(raw || '{}'); return v && typeof v === 'object' ? v : {}; }
          catch (_) { return {}; }
        };
        let recomputed = 0, skipped = 0;
        const contestProblems = {};
        for (const row of (await client.execute(
          'SELECT division, problem_number AS problemNumber, correct_answer AS correctAnswer FROM problems'
        )).rows) {
          (contestProblems[row.division] = contestProblems[row.division] || []).push(row);
        }
        const contestSessions = (await client.execute(
          `SELECT t.id, t.answers_json AS answersJson, u.division, u.grade
           FROM test_sessions t JOIN users u ON u.id = t.signup_id
           WHERE t.submitted_at IS NOT NULL`
        )).rows;
        for (const sess of contestSessions) {
          const division = sess.division || divisionForGrade(sess.grade);
          const problems = contestProblems[division] || [];
          if (problems.length !== 15) { skipped++; continue; }
          const d = scoring.scoreAnswers(parseAnswers(sess.answersJson), problems);
          await client.execute({
            sql: `UPDATE test_sessions SET score = ?, correct_count = ?, wrong_count = ?,
                  blank_count = ?, answered_count = ? WHERE id = ?`,
            args: [d.score, d.correct, d.wrong, d.blank, d.answered, sess.id],
          });
          recomputed++;
        }
        const mockProblems = {};
        for (const row of (await client.execute(
          `SELECT version, mock_test_id AS mockTestId, problem_number AS problemNumber,
                  correct_answer AS correctAnswer FROM mock_problems`
        )).rows) {
          const key = row.version + '|' + row.mockTestId;
          (mockProblems[key] = mockProblems[key] || []).push(row);
        }
        const mockSessions = (await client.execute(
          `SELECT id, version, mock_test_id AS mockTestId, answers_json AS answersJson
           FROM mock_sessions WHERE submitted_at IS NOT NULL`
        )).rows;
        for (const sess of mockSessions) {
          const problems = mockProblems[sess.version + '|' + sess.mockTestId] || [];
          if (problems.length !== 15) { skipped++; continue; }
          const d = scoring.scoreAnswers(parseAnswers(sess.answersJson), problems);
          await client.execute({
            sql: `UPDATE mock_sessions SET score = ?, correct_count = ?, wrong_count = ?,
                  blank_count = ?, answered_count = ? WHERE id = ?`,
            args: [d.score, d.correct, d.wrong, d.blank, d.answered, sess.id],
          });
          recomputed++;
        }
        await client.execute({
          sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
          args: [migration.key, new Date().toISOString()],
        });
        console.log(`${migration.label} migration: recomputed ${recomputed} stored scores, skipped ${skipped} without a full problem set.`);
      }
      }
    } catch (e) {
      console.error('Scoring migration skipped (site still boots):', e.message);
    }
    ready = true;
    console.log(`Database ready — ${backendLabel}`);
  } catch (e) {
    ready = false;
    console.error(`Database unavailable (${backendLabel}): ${e.message}`);
    throw e;
  }
  return client;
}

function isReady() { return ready; }
function getClient() {
  if (!client) throw new Error('Database not initialized. Call ensureReady() first');
  return client;
}
function describeBackend() { return backendLabel; }

// ---- low-level helpers ----
async function getOne(sql, args) {
  const r = await getClient().execute({ sql, args: args || [] });
  return r.rows[0] || null;
}
async function getAll(sql, args) {
  const r = await getClient().execute({ sql, args: args || [] });
  return r.rows;
}
async function run(sql, args) {
  const r = await getClient().execute({ sql, args: args || [] });
  return r;
}
// Run several statements atomically (one transaction on both local and Turso).
async function batch(statements) {
  return getClient().batch(statements);
}

// ---- settings ----
async function getSetting(key) {
  const row = await getOne('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? row.value : null;
}
async function setSetting(key, value) {
  await run(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value]
  );
}
async function getContestKey() {
  return (await getSetting('contest_key')) || '2027-02-27';
}

// ---- divisions ----
// Division 1 = grades 4-6, Division 2 = grades 7-8 (changed Dec 11, 2026;
// was grades 3-5 and 6-8). Grade 3 is not eligible.
const DIVISIONS = [
  { id: 'division-1', grades: [4, 5, 6], label: 'Division 1' },
  { id: 'division-2', grades: [7, 8], label: 'Division 2' },
];
// Two $25 bundles, one per division: each grants all 10 mock tests in
// that division only (Nov 29, 2026, Anderson: $25 for 10 tests), with
// 6 months of access.
const BUNDLES = [
  { id: 'bundle-d1', division: 'division-1', divisions: ['division-1'], title: 'Division 1 Bundle: all 10 mock tests', testCount: 10, priceCents: 2500 },
  { id: 'bundle-d2', division: 'division-2', divisions: ['division-2'], title: 'Division 2 Bundle: all 10 mock tests', testCount: 10, priceCents: 2500 },
];
const BUNDLE_PRICE_CENTS = 2500;
function bundleDivisions(bundle) {
  if (!bundle) return [];
  if (Array.isArray(bundle.divisions) && bundle.divisions.length) return bundle.divisions;
  return bundle.division ? [bundle.division] : [];
}
function bundleIdsForDivision(division) {
  return BUNDLES.filter((b) => bundleDivisions(b).includes(division)).map((b) => b.id);
}
function isBundleId(id) {
  return BUNDLES.some((b) => b.id === id);
}
function bundleForId(id) {
  return BUNDLES.find((b) => b.id === id) || null;
}
function bundleIdForDivision(division) {
  const b = BUNDLES.find((x) => x.division === division);
  return b ? b.id : null;
}
function divisionForGrade(grade) {
  return Number(grade) <= 6 ? 'division-1' : 'division-2';
}
function divisionGrades(division) {
  const d = DIVISIONS.find((x) => x.id === division);
  return d ? d.grades.slice() : [];
}

// ---- users (permanent accounts) + contest_entries (per-month roster) ----
// A user is created once and kept forever. Registering for a contest
// adds a contest_entries row for that contest's date; rollover deletes
// the entry rows only. `signup_id` columns elsewhere (test_sessions,
// cheat_events, mock_purchases, mock_sessions) hold a users.id.
async function createUser(studentName, grade, division, parentEmail, birthdate, school, country, state, username, passwordHash) {
  const info = await run(
    'INSERT INTO users (student_name, grade, division, parent_email, student_email, birthdate, school, country, state, username, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [studentName, grade, division || divisionForGrade(grade), parentEmail, '', birthdate, school, country, state, username, passwordHash]
  );
  return findUserById(Number(info.lastInsertRowid));
}
async function findUserById(id) {
  return (await getOne('SELECT * FROM users WHERE id = ?', [id])) || null;
}
async function findUserByUsername(username) {
  return (await getOne('SELECT * FROM users WHERE username = ?', [username])) || null;
}
// Register a user for a contest (idempotent: registering twice is a
// no-op). Registration also grants 20 XP once per student per
// contest through the xp_awards ledger. The unique award key means
// a refresh, a second click, or re-registering after removal can
// never grant it twice for the same contest.
async function registerForContest(userId, contestKey) {
  await run(
    'INSERT OR IGNORE INTO contest_entries (user_id, contest_key) VALUES (?, ?)',
    [userId, contestKey]
  );
  const user = await findUserById(userId);
  if (user) {
    await run(
      `INSERT OR IGNORE INTO xp_awards
         (award_key, user_id, username, kind, contest_key, division, place, xp_earned)
       VALUES (?, ?, ?, 'contest-registration', ?, ?, NULL, ?)`,
      [
        'contest-registration:' + contestKey + ':' + userId,
        userId, user.username, contestKey,
        user.division || divisionForGrade(user.grade), XP_REGISTRATION_AWARD,
      ]
    );
  }
  return isRegisteredForContest(userId, contestKey);
}
// Award placement XP once per student per contest: 1st 180 XP,
// 2nd 120 XP, 3rd 60 XP, per division. Called by the organizer
// publish-results flow with the computed top 3 per division. Exact
// ties already share a place in that computation, so tied students
// each get the full place XP. Prize-disqualified and otherwise
// prize-ineligible entries are excluded here too, as a second guard
// behind the standings computation. Republishing is a no-op for
// students who already have the award.
async function awardContestPlacementXp(contestKey, divisions) {
  const awarded = [];
  const alreadyAwarded = [];
  for (const div of divisions || []) {
    const division = div.id || div.division || '';
    const top3 = div.top3 || div.entries || [];
    for (const entry of top3) {
      const place = Number(entry.place);
      const xp = XP_PLACEMENT_AWARDS[place];
      const userId = Number(entry.signupId || entry.userId || entry.id || 0);
      if (!xp || !userId) continue;
      if (entry.prizeDisqualified) continue;
      if (entry.prizeEligible === false) continue;
      let username = String(entry.username || '');
      if (!username) {
        const user = await findUserById(userId);
        username = user ? user.username : '';
      }
      if (!username) continue;
      const info = await run(
        `INSERT OR IGNORE INTO xp_awards
           (award_key, user_id, username, kind, contest_key, division, place, xp_earned)
         VALUES (?, ?, ?, 'contest-placement', ?, ?, ?, ?)`,
        [
          'contest-placement:' + contestKey + ':' + division + ':' + userId,
          userId, username, contestKey, division, place, xp,
        ]
      );
      const record = { username, division, place, xpEarned: xp };
      if (Number((info && (info.rowsAffected ?? info.changes)) || 0) > 0) awarded.push(record);
      else alreadyAwarded.push(record);
    }
  }
  return { awarded, alreadyAwarded };
}

// ---- Shared parent account / Primi Tricks app ----
async function createParentAccount(email,passwordHash){
  const info=await run('INSERT INTO parent_accounts (email,password_hash) VALUES (?,?)',[String(email).toLowerCase(),passwordHash]);
  return getOne('SELECT * FROM parent_accounts WHERE id=?',[Number(info.lastInsertRowid)]);
}
async function findParentByEmail(email){ return (await getOne('SELECT * FROM parent_accounts WHERE email=?',[String(email||'').toLowerCase()]))||null; }
async function findParentById(id){ return (await getOne('SELECT * FROM parent_accounts WHERE id=?',[id]))||null; }
async function setParentConfirmed(id){ await run('UPDATE parent_accounts SET email_confirmed=1 WHERE id=?',[id]); }
async function linkChildProfile(parentId,userId,nickname){
  await run('INSERT OR IGNORE INTO child_profiles (parent_id,user_id,nickname) VALUES (?,?,?)',[parentId,userId,String(nickname||'')]);
  return getOne('SELECT * FROM child_profiles WHERE user_id=?',[userId]);
}
async function listChildProfiles(parentId){
  return getAll(`SELECT c.id AS profileId,c.nickname,u.id AS userId,u.username,u.student_name AS studentName,u.grade,u.division,u.parent_email_confirmed AS parentEmailConfirmed
    FROM child_profiles c JOIN users u ON u.id=c.user_id WHERE c.parent_id=? ORDER BY c.id`,[parentId]);
}
async function childBelongsToParent(parentId,userId){
  return !!(await getOne('SELECT id FROM child_profiles WHERE parent_id=? AND user_id=?',[parentId,userId]));
}
async function createConnectCode(codeHash,parentId,userId,deviceName,expiresAt){
  await run('INSERT INTO app_connect_codes (code_hash,parent_id,user_id,device_name,expires_at) VALUES (?,?,?,?,?)',[codeHash,parentId,userId,String(deviceName||''),expiresAt]);
}
async function consumeConnectCode(codeHash){
  const row=await getOne('SELECT * FROM app_connect_codes WHERE code_hash=? AND used_at IS NULL AND expires_at>datetime(?)',[codeHash,new Date().toISOString()]);
  if(!row) return null;
  const info=await run("UPDATE app_connect_codes SET used_at=datetime('now') WHERE id=? AND used_at IS NULL",[row.id]);
  return Number(info.rowsAffected||0)>0?row:null;
}
async function createAppSession(s){
  const info=await run(`INSERT INTO app_sessions (parent_id,user_id,device_name,access_token_hash,access_expires_at,refresh_token_hash,refresh_expires_at)
    VALUES (?,?,?,?,?,?,?)`,[s.parentId,s.userId,s.deviceName||'',s.accessHash,s.accessExpiresAt,s.refreshHash,s.refreshExpiresAt]);
  return Number(info.lastInsertRowid);
}
async function findAppSessionByAccess(hash){
  return (await getOne('SELECT * FROM app_sessions WHERE access_token_hash=? AND revoked_at IS NULL AND access_expires_at>datetime(?)',[hash,new Date().toISOString()]))||null;
}
async function findAppSessionByRefresh(hash){
  return (await getOne('SELECT * FROM app_sessions WHERE refresh_token_hash=? AND revoked_at IS NULL AND refresh_expires_at>datetime(?)',[hash,new Date().toISOString()]))||null;
}
async function rotateAppSession(id,accessHash,accessExpiresAt,refreshHash,refreshExpiresAt){
  await run("UPDATE app_sessions SET access_token_hash=?,access_expires_at=?,refresh_token_hash=?,refresh_expires_at=?,last_used_at=datetime('now') WHERE id=? AND revoked_at IS NULL",
    [accessHash,accessExpiresAt,refreshHash,refreshExpiresAt,id]);
}
async function revokeAppSession(id){ await run("UPDATE app_sessions SET revoked_at=datetime('now') WHERE id=?",[id]); }
async function revokeAllAppSessions(parentId,userId){
  if(userId) await run("UPDATE app_sessions SET revoked_at=datetime('now') WHERE parent_id=? AND user_id=? AND revoked_at IS NULL",[parentId,userId]);
  else await run("UPDATE app_sessions SET revoked_at=datetime('now') WHERE parent_id=? AND revoked_at IS NULL",[parentId]);
}
async function listAppSessions(parentId){
  return getAll(`SELECT id,user_id AS userId,device_name AS deviceName,created_at AS createdAt,last_used_at AS lastUsedAt,refresh_expires_at AS expiresAt
    FROM app_sessions WHERE parent_id=? AND revoked_at IS NULL ORDER BY id DESC`,[parentId]);
}
async function getAppProgress(userId){
  const row=await getOne('SELECT state_json,version,updated_at FROM app_progress WHERE user_id=?',[userId]);
  if(!row) return {state:{},version:0,updatedAt:null};
  let state={}; try{state=JSON.parse(row.state_json||'{}')}catch(_){}
  return {state,version:Number(row.version),updatedAt:row.updated_at};
}
async function saveAppProgress(userId,state){
  await run(`INSERT INTO app_progress (user_id,state_json,version,updated_at) VALUES (?,?,1,datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET state_json=excluded.state_json,version=app_progress.version+1,updated_at=datetime('now')`,
    [userId,JSON.stringify(state||{})]);
  return getAppProgress(userId);
}
async function recordSyncEvent(eventId,userId,type,payload){
  const info=await run('INSERT OR IGNORE INTO app_sync_events (event_id,user_id,type,payload_json) VALUES (?,?,?,?)',
    [String(eventId),userId,String(type),JSON.stringify(payload||{})]);
  return Number(info.rowsAffected||0)>0;
}
async function awardAppXp(userId,eventId,kind,amount){
  const user=await findUserById(userId); if(!user) return false;
  const info=await run(`INSERT OR IGNORE INTO xp_awards (award_key,user_id,username,kind,contest_key,division,place,xp_earned)
    VALUES (?,?,?,'primi-tricks',?, '',NULL,?)`,
    ['primi-tricks:'+String(eventId),userId,user.username,String(kind),Math.floor(amount)]);
  return Number(info.rowsAffected||0)>0;
}

async function getXpAwards(username) {
  const user = await findUserByUsername(username);
  return getAll(
    `SELECT id, kind, contest_key AS contestKey, division, place,
            xp_earned AS xpEarned, created_at AS createdAt
     FROM xp_awards
     WHERE username = ? OR (? IS NOT NULL AND user_id = ?)
     ORDER BY created_at ASC, id ASC`,
    [username, user ? user.id : null, user ? user.id : null]
  );
}
async function isRegisteredForContest(userId, contestKey) {
  const row = await getOne(
    'SELECT id FROM contest_entries WHERE user_id = ? AND contest_key = ?',
    [userId, contestKey]
  );
  return !!row;
}
// The organizer roster for one contest: the users registered for it,
// newest first, with each entry's registration time.
async function getContestEntries(contestKey) {
  return getAll(
    `SELECT u.*, e.created_at AS registered_at,
            e.grade_verified AS gradeVerified, e.audit_flagged AS auditFlagged,
            e.grade_proof_note AS proofNote
     FROM contest_entries e
     JOIN users u ON u.id = e.user_id
     WHERE e.contest_key = ?
     ORDER BY e.created_at DESC, e.id DESC`,
    [contestKey]
  );
}
async function countEntriesByGrade(contestKey) {
  const rows = await getAll(
    `SELECT u.grade, COUNT(*) AS n FROM contest_entries e
     JOIN users u ON u.id = e.user_id WHERE e.contest_key = ? GROUP BY u.grade ORDER BY u.grade ASC`,
    [contestKey]
  );
  const counts = {};
  for (let g = 3; g <= 8; g++) counts[g] = 0;
  for (const r of rows) counts[r.grade] = Number(r.n);
  return counts;
}
async function countEntriesByDivision(contestKey) {
  const rows = await getAll(
    `SELECT u.division, u.grade, COUNT(*) AS n FROM contest_entries e
     JOIN users u ON u.id = e.user_id WHERE e.contest_key = ? GROUP BY u.division, u.grade`,
    [contestKey]
  );
  const counts = { 'division-1': 0, 'division-2': 0 };
  for (const r of rows) {
    const d = r.division || divisionForGrade(r.grade);
    if (d === 'division-1' || d === 'division-2') counts[d] = Number(r.n);
  }
  return counts;
}
// Remove a student from one contest's roster (organizer "Remove").
// Deletes their test session and cheat events for that contest and
// their entry row. The ACCOUNT and mock purchases are untouched — the
// student can still log in and can re-register for a later contest.
async function removeFromContest(userId, contestKey) {
  // The student's contest scratch lives under their session id, so
  // remove it with the session (otherwise orphan rows would linger
  // after the session is gone).
  const sess = await findSessionBySignup(userId);
  await run('DELETE FROM cheat_events WHERE signup_id = ?', [userId]);
  await run('DELETE FROM test_sessions WHERE signup_id = ?', [userId]);
  if (sess) await run("DELETE FROM test_scratch WHERE kind = 'contest' AND session_id = ?", [sess.id]);
  await run('DELETE FROM contest_entries WHERE user_id = ? AND contest_key = ?', [userId, contestKey]);
}

// Delete a student ACCOUNT entirely (organizer "Delete account").
// Unlike removeFromContest (roster-only), this removes the user row and
// every row that references the account, so the username frees up and
// the student can no longer log in or re-register for a contest.
// Mock purchases/sessions and POTW submissions are keyed by username (no FK), so they are
// cleaned by username as well as by signup_id. Runs as one transaction
// (batch) so a failure deletes nothing halfway. Returns the deleted
// account's id/username, or null when no such user exists. A stale
// login session for the deleted user becomes inert on its own:
// currentUser looks the id up in users and finds nothing.
async function deleteUserAccount(userId) {
  const user = await findUserById(userId);
  if (!user) return null;
  await batch([
    { sql: 'DELETE FROM cheat_events WHERE signup_id = ?', args: [userId] },
    { sql: 'DELETE FROM test_sessions WHERE signup_id = ?', args: [userId] },
    { sql: 'DELETE FROM mock_sessions WHERE signup_id = ? OR username = ?', args: [userId, user.username] },
    { sql: 'DELETE FROM test_scratch WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM mock_purchases WHERE signup_id = ? OR username = ?', args: [userId, user.username] },
    { sql: 'DELETE FROM report_purchases WHERE signup_id = ? OR username = ?', args: [userId, user.username] },
    { sql: 'DELETE FROM shop_purchases WHERE signup_id = ? OR username = ?', args: [userId, user.username] },
    { sql: 'DELETE FROM xp_awards WHERE username = ? OR user_id = ?', args: [user.username, userId] },
    { sql: 'DELETE FROM xp_grants WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM xp_cosmetics WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM xp_mystery_boxes WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM xp_theme_votes WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM bundle_purchases WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM bundle_credits WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM potw_submissions WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM trick_submissions WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM trick_attempts WHERE username = ?', args: [user.username] },
    { sql: 'DELETE FROM email_tokens WHERE user_id = ?', args: [userId] },
    { sql: 'DELETE FROM contest_entries WHERE user_id = ?', args: [userId] },
    { sql: 'DELETE FROM users WHERE id = ?', args: [userId] },
  ]);
  return { id: user.id, username: user.username };
}

// ---- grade verification + audits (per contest entry) ----
async function setGradeVerified(userId, contestKey, verified, note) {
  await run(
    'UPDATE contest_entries SET grade_verified = ?, grade_proof_note = ? WHERE user_id = ? AND contest_key = ?',
    [verified ? 1 : 0, note || '', userId, contestKey]
  );
}
async function setAuditFlagged(userId, contestKey, flagged) {
  await run(
    'UPDATE contest_entries SET audit_flagged = ? WHERE user_id = ? AND contest_key = ?',
    [flagged ? 1 : 0, userId, contestKey]
  );
}
async function getEntryVerification(userId, contestKey) {
  const row = await getOne(
    'SELECT grade_verified AS gradeVerified, audit_flagged AS auditFlagged, grade_proof_note AS proofNote FROM contest_entries WHERE user_id = ? AND contest_key = ?',
    [userId, contestKey]
  );
  return row || { gradeVerified: 0, auditFlagged: 0, proofNote: '' };
}

// ---- one-time email tokens ----
const crypto = require('crypto');
function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}
// Create a token for a purpose; returns the RAW token (only the hash is
// stored). Old unused tokens for the same user+purpose are deleted first.
async function createEmailToken(userId, purpose, ttlHours) {
  const raw = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + (ttlHours || 24) * 60 * 60 * 1000).toISOString();
  await run('DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL', [userId, purpose]);
  await run(
    'INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?)',
    [userId, purpose, hashToken(raw), expiresAt]
  );
  return raw;
}
// Verify + consume a token. Returns the user_id, or null when the token
// is unknown, expired, already used, or for the wrong purpose.
async function consumeEmailToken(rawToken, purpose) {
  const row = await getOne(
    'SELECT * FROM email_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL',
    [hashToken(rawToken), purpose]
  );
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  await run("UPDATE email_tokens SET used_at = datetime('now') WHERE id = ?", [row.id]);
  return row.user_id;
}
async function setParentEmailConfirmed(userId) {
  await run('UPDATE users SET parent_email_confirmed = 1 WHERE id = ?', [userId]);
}
async function setPasswordHash(userId, passwordHash) {
  await run('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, userId]);
}
async function findUserByParentEmail(email) {
  return (await getOne('SELECT * FROM users WHERE LOWER(parent_email) = LOWER(?) ORDER BY id DESC LIMIT 1', [email])) || null;
}
async function findUsersByParentEmail(email) {
  return getAll('SELECT * FROM users WHERE LOWER(parent_email) = LOWER(?) ORDER BY id ASC', [email]);
}

// ---- contest reminders ("Remind me", Dec 7, 2026) ----
// Dedupe by email: re-submitting updates the division and, if the
// address had unsubscribed, re-activates it, because re-submitting
// is a fresh explicit opt-in. Never creates a duplicate row.
function normalizeContestEmail(email) {
  return String(email || '').trim().toLowerCase();
}
async function upsertReminder(email, division) {
  const normalized = normalizeContestEmail(email);
  const div = division === 'division-1' || division === 'division-2' ? division : null;
  await run(
    `INSERT INTO contest_reminders (email, division) VALUES (?, ?)
     ON CONFLICT(email) DO UPDATE SET
       division = excluded.division,
       unsubscribed_at = NULL`,
    [normalized, div]
  );
  // Re-subscribing is a fresh explicit opt-in to contest emails, so
  // it also lifts any prior reminder/results suppression.
  await run(
    `INSERT INTO email_suppressions (email, suppressed_at, source)
     VALUES (?, NULL, 'reminder-resubscribe')
     ON CONFLICT(email) DO UPDATE SET
       suppressed_at = NULL, source = excluded.source, updated_at = datetime('now')`,
    [normalized]
  );
  return getOne('SELECT * FROM contest_reminders WHERE email = ?', [normalized]);
}
async function getActiveReminders() {
  return getAll(
    `SELECT r.id, LOWER(r.email) AS email, r.division
     FROM contest_reminders r
     WHERE r.unsubscribed_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM email_suppressions s
         WHERE s.email = LOWER(r.email) AND s.suppressed_at IS NOT NULL
       )
     ORDER BY r.created_at ASC`
  );
}
async function getRegisteredParentEmails(contestKey) {
  return getAll(
    `SELECT DISTINCT LOWER(u.parent_email) AS email
     FROM contest_entries e JOIN users u ON u.id = e.user_id
     WHERE e.contest_key = ? AND u.parent_email IS NOT NULL AND u.parent_email <> ''
       AND NOT EXISTS (
         SELECT 1 FROM email_suppressions s
         WHERE s.email = LOWER(u.parent_email) AND s.suppressed_at IS NOT NULL
       )
       AND NOT EXISTS (
         SELECT 1 FROM contest_reminders r
         WHERE LOWER(r.email) = LOWER(u.parent_email) AND r.unsubscribed_at IS NOT NULL
       )
     ORDER BY email ASC`,
    [contestKey]
  );
}

// Registered students for contest emails 1/3/7 (Dec 25, 2026).
// contest-day: every registered student. certificate: submitted only.
// prize-winner filtering happens in server.js from top3 + raffle, and
// prize mail is transactional, so suppression is reported, not applied
// there. For contest-day and certificate, suppressed parent emails are
// excluded here. One row per student; siblings share a parent email
// and each student gets their own personalized email.
async function getContestEmailStudents(contestKey, { submittedOnly = false, honorSuppression = true } = {}) {
  const suppressionClause = honorSuppression ? `
       AND NOT EXISTS (
         SELECT 1 FROM email_suppressions s
         WHERE s.email = LOWER(u.parent_email) AND s.suppressed_at IS NOT NULL
       )
       AND NOT EXISTS (
         SELECT 1 FROM contest_reminders r
         WHERE LOWER(r.email) = LOWER(u.parent_email) AND r.unsubscribed_at IS NOT NULL
       )` : '';
  const submittedClause = submittedOnly
    ? `AND EXISTS (SELECT 1 FROM test_sessions t WHERE t.signup_id = u.id AND t.submitted_at IS NOT NULL)`
    : '';
  return getAll(
    `SELECT u.id AS userId, u.student_name AS studentName, u.username,
            u.grade, u.division, LOWER(u.parent_email) AS email
     FROM contest_entries e JOIN users u ON u.id = e.user_id
     WHERE e.contest_key = ? AND u.parent_email IS NOT NULL AND u.parent_email <> ''
       ${submittedClause}
       ${suppressionClause}
     ORDER BY u.id ASC`,
    [contestKey]
  );
}

async function isContestEmailSuppressed(email) {
  const normalized = normalizeContestEmail(email);
  const row = await getOne(
    `SELECT 1 AS suppressed FROM email_suppressions
     WHERE email = ? AND suppressed_at IS NOT NULL
     UNION ALL
     SELECT 1 AS suppressed FROM contest_reminders
     WHERE LOWER(email) = ? AND unsubscribed_at IS NOT NULL
     LIMIT 1`,
    [normalized, normalized]
  );
  return Boolean(row);
}
async function getReminderStats() {
  const total = await getOne('SELECT COUNT(*) AS n FROM contest_reminders');
  const activeWhere = `unsubscribed_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM email_suppressions s
    WHERE s.email = LOWER(contest_reminders.email) AND s.suppressed_at IS NOT NULL)`;
  const active = await getOne(`SELECT COUNT(*) AS n FROM contest_reminders WHERE ${activeWhere}`);
  const byDiv = await getAll(
    `SELECT division, COUNT(*) AS n FROM contest_reminders WHERE ${activeWhere} GROUP BY division`
  );
  const regSent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE reg_reminder_sent_at IS NOT NULL');
  const weekSent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE contest_week_reminder_sent_at IS NOT NULL');
  const resultsSent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE results_email_sent_at IS NOT NULL');
  const contestDaySent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE contest_day_email_sent_at IS NOT NULL');
  const prizeWinnerSent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE prize_winner_email_sent_at IS NOT NULL');
  const certificateSent = await getOne('SELECT COUNT(*) AS n FROM contest_reminders WHERE certificate_email_sent_at IS NOT NULL');
  const byDivision = { 'division-1': 0, 'division-2': 0, unsure: 0 };
  for (const r of byDiv) {
    if (r.division === 'division-1') byDivision['division-1'] = Number(r.n);
    else if (r.division === 'division-2') byDivision['division-2'] = Number(r.n);
    else byDivision.unsure += Number(r.n);
  }
  return {
    total: Number((total && total.n) || 0),
    active: Number((active && active.n) || 0),
    byDivision,
    registrationSent: Number((regSent && regSent.n) || 0) > 0,
    contestWeekSent: Number((weekSent && weekSent.n) || 0) > 0,
    resultsSent: Number((resultsSent && resultsSent.n) || 0) > 0,
    contestDaySent: Number((contestDaySent && contestDaySent.n) || 0) > 0,
    prizeWinnerSent: Number((prizeWinnerSent && prizeWinnerSent.n) || 0) > 0,
    certificateSent: Number((certificateSent && certificateSent.n) || 0) > 0,
  };
}
// True once any row carries a sent-at flag for this reminder type, so
// a second send for the same contest cycle is rejected even if new
// subscribers signed up after the first send.
const REMINDER_SENT_COLUMNS = {
  registration: 'reg_reminder_sent_at',
  'contest-week': 'contest_week_reminder_sent_at',
  results: 'results_email_sent_at',
  'contest-day': 'contest_day_email_sent_at',
  'prize-winner': 'prize_winner_email_sent_at',
  certificate: 'certificate_email_sent_at',
};
async function reminderAlreadySent(type) {
  const col = REMINDER_SENT_COLUMNS[type];
  if (!col) return false;
  const row = await getOne(`SELECT COUNT(*) AS n FROM contest_reminders WHERE ${col} IS NOT NULL`);
  return Number((row && row.n) || 0) > 0;
}
async function markReminderSent(email, type) {
  const col = REMINDER_SENT_COLUMNS[type];
  if (!col) return;
  await run(`UPDATE contest_reminders SET ${col} = datetime('now') WHERE LOWER(email) = ?`, [normalizeContestEmail(email)]);
}
// Generate a fresh unsubscribe token for ANY contest-email recipient
// at send time, including a registered-only parent who has no
// contest_reminders row. The token lives on email_suppressions; the
// reminder row (when one exists) is kept in sync for legacy links.
// Only the sha256 hash is stored. Returns the RAW token for the link.
async function createReminderUnsubscribeToken(email) {
  const normalized = normalizeContestEmail(email);
  const raw = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(raw);
  await run(
    `INSERT INTO email_suppressions (email, unsubscribe_token_hash, source)
     VALUES (?, ?, 'contest-email-token')
     ON CONFLICT(email) DO UPDATE SET
       unsubscribe_token_hash = excluded.unsubscribe_token_hash,
       source = excluded.source,
       updated_at = datetime('now')`,
    [normalized, tokenHash]
  );
  await run(
    'UPDATE contest_reminders SET unsubscribe_token_hash = ? WHERE LOWER(email) = ?',
    [tokenHash, normalized]
  );
  return raw;
}
// Unsubscribe by token. Sets suppression for reminder AND results
// contest emails, and mirrors unsubscribed_at on any reminder row.
// Idempotent: clicking the same valid link again still reports
// success with already=true. Returns null only for an unknown token.
// Transactional mail never checks this state.
async function unsubscribeReminder(rawToken) {
  const tokenHash = hashToken(rawToken);
  const suppression = await getOne(
    'SELECT * FROM email_suppressions WHERE unsubscribe_token_hash = ?',
    [tokenHash]
  );
  const reminder = await getOne(
    'SELECT * FROM contest_reminders WHERE unsubscribe_token_hash = ?',
    [tokenHash]
  );
  if (!suppression && !reminder) return null;
  const email = normalizeContestEmail((suppression && suppression.email) || reminder.email);
  const already = Boolean(
    (suppression && suppression.suppressed_at) || (reminder && reminder.unsubscribed_at)
  );
  await run(
    `INSERT INTO email_suppressions (email, unsubscribe_token_hash, suppressed_at, source)
     VALUES (?, ?, datetime('now'), 'unsubscribe-link')
     ON CONFLICT(email) DO UPDATE SET
       unsubscribe_token_hash = excluded.unsubscribe_token_hash,
       suppressed_at = COALESCE(email_suppressions.suppressed_at, excluded.suppressed_at),
       source = excluded.source,
       updated_at = datetime('now')`,
    [email, tokenHash]
  );
  await run(
    "UPDATE contest_reminders SET unsubscribed_at = COALESCE(unsubscribed_at, datetime('now')) WHERE LOWER(email) = ?",
    [email]
  );
  return { email, already };
}

// ---- problems (per division: division-1 / division-2, 15 each) ----
async function countProblems() {
  const row = await getOne('SELECT COUNT(*) AS n FROM problems');
  return Number((row && row.n) || 0);
}
async function getProblemsByDivision(division) {
  return getAll(
    'SELECT division, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer, working, diagram, working_diagram AS workingDiagram FROM problems WHERE division = ? ORDER BY problem_number ASC',
    [division]
  );
}
async function getAllProblems() {
  return getAll(
    'SELECT division, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer, working, diagram, working_diagram AS workingDiagram FROM problems ORDER BY division ASC, problem_number ASC'
  );
}
async function upsertProblem(division, problemNumber, prompt, options, correctAnswer, diagram, workingDiagram, working) {
  // workingDiagram is optional: when it is undefined the stored
  // diagram is left alone, so an organizer edit that does not carry
  // the field (the panel edits prompt/options/diagram only) never
  // wipes a loaded geometry diagram. An explicit value, including
  // '', always overwrites. `working` (the step-by-step solution text)
  // follows the same rule, so a load that carries it overwrites and
  // an organizer edit that does not carry it leaves it alone.
  const cols = ['division', 'problem_number', 'prompt', 'options_json', 'correct_answer', 'diagram'];
  const vals = [division, problemNumber, prompt, JSON.stringify(options), correctAnswer, diagram || ''];
  const sets = ['prompt = excluded.prompt', 'options_json = excluded.options_json', 'correct_answer = excluded.correct_answer', 'diagram = excluded.diagram'];
  if (workingDiagram !== undefined) {
    cols.push('working_diagram');
    vals.push(workingDiagram || '');
    sets.push('working_diagram = excluded.working_diagram');
  }
  if (working !== undefined) {
    cols.push('working');
    vals.push(working || '');
    sets.push('working = excluded.working');
  }
  await run(
    `INSERT INTO problems (${cols.join(', ')})
     VALUES (${cols.map(() => '?').join(', ')})
     ON CONFLICT(division, problem_number) DO UPDATE SET
       ${sets.join(',\n       ')}`,
    vals
  );
}
async function deleteProblem(division, problemNumber) {
  await run('DELETE FROM problems WHERE division = ? AND problem_number = ?', [division, problemNumber]);
}

// ---- test sessions ----
async function findSessionBySignup(signupId) {
  return (await getOne('SELECT * FROM test_sessions WHERE signup_id = ?', [signupId])) || null;
}
async function createTestSession(signupId, startedAt, endsAt, startIpHash, orderJson) {
  const info = await run(
    'INSERT INTO test_sessions (signup_id, started_at, ends_at, start_ip_hash, order_json) VALUES (?, ?, ?, ?, ?)',
    [signupId, startedAt, endsAt, startIpHash || '', orderJson || '{}']
  );
  return getOne('SELECT * FROM test_sessions WHERE id = ?', [Number(info.lastInsertRowid)]);
}
async function updateSessionAnswers(sessionId, answersJson) {
  await run('UPDATE test_sessions SET answers_json = ? WHERE id = ?', [answersJson, sessionId]);
}
// One combined writer for answers + flags: the save endpoints send
// {answers, flags} in one body, so both land in one call and can
// never disagree. Flags are keys 1-15 with boolean values.
async function updateSessionAnswersAndFlags(sessionId, answersJson, flagsJson) {
  await run('UPDATE test_sessions SET answers_json = ?, flags_json = ? WHERE id = ?', [answersJson, flagsJson, sessionId]);
}
// Capacity fix: one UPDATE for the whole contest autosave payload.
async function updateSessionAutosave(sessionId, answersJson, flagsJson, answerTimesJson, problemTimingJson) {
  await run(
    'UPDATE test_sessions SET answers_json = ?, flags_json = ?, answer_times_json = ?, problem_timing_json = ? WHERE id = ?',
    [answersJson, flagsJson, answerTimesJson, problemTimingJson, sessionId]
  );
}
async function submitSession(sessionId, answersJson, score, elapsedSeconds, detail) {
  const d = detail || {};
  await run(
    `UPDATE test_sessions SET answers_json = ?, score = ?, elapsed_seconds = ?,
       correct_count = ?, wrong_count = ?, blank_count = ?, answered_count = ?,
       submit_ip_hash = ?, scratch_deadline_at = ?,
       scratch_review_status = CASE WHEN scratch_review_status = 'none' THEN 'pending' ELSE scratch_review_status END,
       submitted_at = COALESCE(submitted_at, datetime('now')) WHERE id = ?`,
    [answersJson, score, elapsedSeconds, d.correct || 0, d.wrong || 0, d.blank || 0, d.answered || 0,
     d.submitIpHash || '', d.scratchDeadlineAt || null, sessionId]
  );
  return getOne('SELECT * FROM test_sessions WHERE id = ?', [sessionId]);
}
async function countCheatEvents(sessionId) {
  const row = await getOne('SELECT COUNT(*) AS n FROM cheat_events WHERE session_id = ?', [sessionId]);
  return Number((row && row.n) || 0);
}
async function logCheatEvent(sessionId, signupId, eventType, detail) {
  await run(
    'INSERT INTO cheat_events (session_id, signup_id, event_type, detail) VALUES (?, ?, ?, ?)',
    [sessionId, signupId, eventType, detail || '']
  );
}

// ---- flag review (Dec 9, 2026: manual review, no auto-disqualify) ----
// A flag never disqualifies on its own. The organizer upholds or
// dismisses each flag; only an upheld flag takes away prize
// eligibility. After every decision the session's prize flag is
// recomputed from the upheld flags alone, so dismissing the last
// upheld flag restores eligibility and upholding any flag removes it.
async function getCheatFlags() {
  return getAll(
    `SELECT c.id, c.session_id AS sessionId, c.signup_id AS signupId,
            c.event_type AS eventType, c.detail, c.created_at AS createdAt,
            c.review_status AS reviewStatus, c.review_note AS reviewNote,
            c.reviewed_at AS reviewedAt, c.appeal_message AS appealMessage,
            c.appeal_created_at AS appealCreatedAt,
            s.student_name AS studentName, s.username, s.grade, s.division,
            s.accommodation AS accommodation,
            t.prize_disqualified AS prizeDisqualified
     FROM cheat_events c
     LEFT JOIN users s ON s.id = c.signup_id
     LEFT JOIN test_sessions t ON t.id = c.session_id
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT 200`
  );
}
async function getStudentFlags(signupId) {
  return getAll(
    `SELECT c.id, c.session_id AS sessionId, c.event_type AS eventType,
            c.detail, c.created_at AS createdAt,
            c.review_status AS reviewStatus, c.review_note AS reviewNote,
            c.appeal_message AS appealMessage,
            t.prize_disqualified AS prizeDisqualified
     FROM cheat_events c
     LEFT JOIN test_sessions t ON t.id = c.session_id
     WHERE c.signup_id = ?
     ORDER BY c.created_at DESC, c.id DESC`,
    [signupId]
  );
}
async function reviewCheatEvent(eventId, decision, note) {
  const status = decision === 'upheld' ? 'upheld' : 'dismissed';
  const info = await run(
    "UPDATE cheat_events SET review_status = ?, review_note = ?, reviewed_at = datetime('now') WHERE id = ?",
    [status, note || '', eventId]
  );
  if (!info || Number(info.rowsAffected || 0) === 0) return null;
  const row = await getOne('SELECT session_id AS sessionId FROM cheat_events WHERE id = ?', [eventId]);
  if (row && row.sessionId) await recomputeSessionDisqualification(row.sessionId);
  return { id: eventId, reviewStatus: status };
}
async function recomputeSessionDisqualification(sessionId) {
  const row = await getOne(
    "SELECT COUNT(*) AS n FROM cheat_events WHERE session_id = ? AND review_status = 'upheld'",
    [sessionId]
  );
  const disqualified = Number((row && row.n) || 0) > 0 ? 1 : 0;
  await run('UPDATE test_sessions SET prize_disqualified = ? WHERE id = ?', [disqualified, sessionId]);
  return disqualified;
}
// A student appeals one of their own flags. One appeal per flag:
// a second appeal is rejected so the organizer sees a single message.
async function submitCheatAppeal(eventId, signupId, message) {
  const row = await getOne(
    'SELECT id, signup_id AS signupId, appeal_message AS appealMessage FROM cheat_events WHERE id = ?',
    [eventId]
  );
  if (!row) return { ok: false, error: 'not-found' };
  if (Number(row.signupId) !== Number(signupId)) return { ok: false, error: 'not-yours' };
  if (String(row.appealMessage || '').trim()) return { ok: false, error: 'already-appealed' };
  await run(
    "UPDATE cheat_events SET appeal_message = ?, appeal_created_at = datetime('now') WHERE id = ?",
    [message, eventId]
  );
  return { ok: true };
}
// Disability accommodation recorded on the account (organizer only).
// The review flow shows it next to every flag for that student; an
// empty note clears it.
async function setAccommodation(userId, note) {
  await run('UPDATE users SET accommodation = ? WHERE id = ?', [note || '', userId]);
  const row = await getOne('SELECT accommodation FROM users WHERE id = ?', [userId]);
  return row ? String(row.accommodation || '') : null;
}

// ---- mock tests ----
async function countMockTests(version) {
  if (version) {
    const row = await getOne('SELECT COUNT(*) AS n FROM mock_tests WHERE version = ?', [version]);
    return Number((row && row.n) || 0);
  }
  const row = await getOne('SELECT COUNT(*) AS n FROM mock_tests');
  return Number((row && row.n) || 0);
}
async function upsertMockTest(id, division, testNumber, title, priceCents, version) {
  const v = version || getCurrentMockVersion();
  await run(
    `INSERT INTO mock_tests (version, id, division, test_number, title, price_cents)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(version, id) DO UPDATE SET
       division = excluded.division,
       test_number = excluded.test_number,
       title = excluded.title,
       price_cents = excluded.price_cents`,
    [v, id, division, testNumber, title, priceCents]
  );
}
async function upsertMockProblem(mockTestId, problemNumber, prompt, options, correctAnswer, working, version, diagram, hint, topic, workingDiagram) {
  const v = version || getCurrentMockVersion();
  // workingDiagram is optional, same as in upsertProblem: undefined
  // leaves the stored diagram alone, an explicit value overwrites.
  const cols = ['version', 'mock_test_id', 'problem_number', 'prompt', 'options_json', 'correct_answer', 'working', 'diagram', 'hint', 'topic'];
  const vals = [v, mockTestId, problemNumber, prompt, JSON.stringify(options), correctAnswer, working || '', diagram || '', hint || '', topic || ''];
  const sets = ['prompt = excluded.prompt', 'options_json = excluded.options_json', 'correct_answer = excluded.correct_answer', 'working = excluded.working', 'diagram = excluded.diagram', 'hint = excluded.hint', 'topic = excluded.topic'];
  if (workingDiagram !== undefined) {
    cols.push('working_diagram');
    vals.push(workingDiagram || '');
    sets.push('working_diagram = excluded.working_diagram');
  }
  await run(
    `INSERT INTO mock_problems (${cols.join(', ')})
     VALUES (${cols.map(() => '?').join(', ')})
     ON CONFLICT(version, mock_test_id, problem_number) DO UPDATE SET
       ${sets.join(',\n       ')}`,
    vals
  );
}
// SPECIAL catalog seeding is INSERT ONLY: once a SPECIAL row exists it
// is never updated or deleted by any refresh, so the one SPECIAL
// version can never change.
async function insertSpecialMockTest(id, division, title) {
  await run(
    `INSERT INTO mock_tests (version, id, division, test_number, title, price_cents)
     VALUES (?, ?, ?, 0, ?, 0)
     ON CONFLICT(version, id) DO NOTHING`,
    [SPECIAL_MOCK_VERSION, id, division, title]
  );
}
async function insertSpecialMockProblem(mockTestId, problemNumber, prompt, options, correctAnswer, working, diagram, hint, topic, workingDiagram) {
  await run(
    `INSERT INTO mock_problems (version, mock_test_id, problem_number, prompt, options_json, correct_answer, working, diagram, hint, topic, working_diagram)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(version, mock_test_id, problem_number) DO NOTHING`,
    [SPECIAL_MOCK_VERSION, mockTestId, problemNumber, prompt, JSON.stringify(options), correctAnswer, working || '', diagram || '', hint || '', topic || '', workingDiagram || '']
  );
}
// One-time Dec 17, 2026 correction (Anderson): the first SPECIAL seed
// shipped two wrong keys. D1 Q15 asks for the SUM of all possible
// knight counts (4 and 5, answer 9, not 5), and D2 Q3 asks for the
// expected minutes itself (6, not m+n=7). This updates exactly those
// two already-seeded rows from the JSON, once, guarded by a settings
// marker. After it runs, SPECIAL is insert-only frozen again: no code
// path updates SPECIAL rows.
const SPECIAL_CORRECTION_20261217_KEY = 'special_correction_2026_12_17';
const SPECIAL_CORRECTION_20261217_ROWS = [
  { mockTestId: 'd1-special', problemNumber: 15 },
  { mockTestId: 'd2-special', problemNumber: 3 },
];
async function applySpecialCorrection20261217(corrections) {
  if (await getSetting(SPECIAL_CORRECTION_20261217_KEY)) return false;
  const byKey = new Map((corrections || []).map((c) => [c.mockTestId + ':' + c.problemNumber, c]));
  const rows = SPECIAL_CORRECTION_20261217_ROWS.map((r) => byKey.get(r.mockTestId + ':' + r.problemNumber));
  if (rows.some((r) => !r)) return false;
  for (const r of rows) {
    const existing = await getOne(
      'SELECT mock_test_id FROM mock_problems WHERE version = ? AND mock_test_id = ? AND problem_number = ?',
      [SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber]
    );
    if (!existing) return false; // not seeded yet; retry next boot, no marker
  }
  await batch([
    ...rows.map((r) => ({
      sql: `UPDATE mock_problems
            SET prompt = ?, options_json = ?, correct_answer = ?, working = ?,
                diagram = ?, hint = ?, topic = ?, working_diagram = ?
            WHERE version = ? AND mock_test_id = ? AND problem_number = ?`,
      args: [r.prompt, JSON.stringify(r.options), r.correctAnswer, r.working || '', r.diagram || '', r.hint || '', r.topic || '', r.workingDiagram || '', SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber],
    })),
    {
      sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
      args: [SPECIAL_CORRECTION_20261217_KEY, 'applied'],
    },
  ]);
  return true;
}
// One-time Dec 18, 2026 diagram/working fix (Anderson approved):
// the visual audit found wrong diagrams on D1 Q7 and D2 Q5, Q6, Q8,
// Q14, Q15, a wrong working on D2 Q2, and working gaps on D2 Q11
// and Q15. This updates ONLY the working, diagram, and
// working_diagram columns of those eight already-seeded rows from
// the JSON, once, guarded by a settings marker. Prompts, options,
// correct answers, hints, and topics are not touched. After it runs,
// SPECIAL is insert-only frozen again.
const SPECIAL_DIAGRAM_WORKING_20261218_KEY = 'special_diagram_working_2026_12_18';
const SPECIAL_DIAGRAM_WORKING_20261218_ROWS = [
  { mockTestId: 'd1-special', problemNumber: 7 },
  { mockTestId: 'd2-special', problemNumber: 2 },
  { mockTestId: 'd2-special', problemNumber: 5 },
  { mockTestId: 'd2-special', problemNumber: 6 },
  { mockTestId: 'd2-special', problemNumber: 8 },
  { mockTestId: 'd2-special', problemNumber: 11 },
  { mockTestId: 'd2-special', problemNumber: 14 },
  { mockTestId: 'd2-special', problemNumber: 15 },
];
async function applySpecialDiagramWorking20261218(updates) {
  if (await getSetting(SPECIAL_DIAGRAM_WORKING_20261218_KEY)) return false;
  const byKey = new Map((updates || []).map((u) => [u.mockTestId + ':' + u.problemNumber, u]));
  const rows = SPECIAL_DIAGRAM_WORKING_20261218_ROWS.map((r) => byKey.get(r.mockTestId + ':' + r.problemNumber));
  if (rows.some((r) => !r)) return false;
  for (const r of rows) {
    const existing = await getOne(
      'SELECT mock_test_id FROM mock_problems WHERE version = ? AND mock_test_id = ? AND problem_number = ?',
      [SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber]
    );
    if (!existing) return false; // not seeded yet; retry next boot, no marker
  }
  await batch([
    ...rows.map((r) => ({
      sql: `UPDATE mock_problems
            SET working = ?, diagram = ?, working_diagram = ?
            WHERE version = ? AND mock_test_id = ? AND problem_number = ?`,
      args: [r.working || '', r.diagram || '', r.workingDiagram || '', SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber],
    })),
    {
      sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
      args: [SPECIAL_DIAGRAM_WORKING_20261218_KEY, 'applied'],
    },
  ]);
  return true;
}
// One-time Dec 21, 2026 diagram fix (Anderson approved Dec 18
// exception: fix diagrams/working, keep answers): the Dec 21 diagram
// audit recentered the blocked-point X on Division 1 SPECIAL Q9
// exactly on the (2, 1) grid intersection. SPECIAL is insert-only
// frozen, so this updates ONLY the diagram and working_diagram
// columns of that one already-seeded row from the JSON, once,
// guarded by a settings marker. Prompt, options, correct answer,
// working, hint, and topic are not touched. Attempts, purchases,
// and ownership live in other tables and are never touched.
// After it runs, SPECIAL is insert-only frozen again.
const SPECIAL_DIAGRAM_20261221_KEY = 'special_diagram_2026_12_21';
async function applySpecialDiagram20261221(update) {
  if (await getSetting(SPECIAL_DIAGRAM_20261221_KEY)) return false;
  if (!update || update.mockTestId !== 'd1-special' || Number(update.problemNumber) !== 9) return false;
  const existing = await getOne(
    'SELECT mock_test_id FROM mock_problems WHERE version = ? AND mock_test_id = ? AND problem_number = ?',
    [SPECIAL_MOCK_VERSION, 'd1-special', 9]
  );
  if (!existing) return false; // not seeded yet; retry next boot, no marker
  await batch([
    {
      sql: `UPDATE mock_problems
            SET diagram = ?, working_diagram = ?
            WHERE version = ? AND mock_test_id = ? AND problem_number = ?`,
      args: [update.diagram || '', update.workingDiagram || '', SPECIAL_MOCK_VERSION, 'd1-special', 9],
    },
    {
      sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
      args: [SPECIAL_DIAGRAM_20261221_KEY, 'applied'],
    },
  ]);
  return true;
}
// One-time Dec 18, 2026 Division 1 working rewrite (Anderson
// approved working fixes, answers kept): all 15 Division 1 SPECIAL
// workings were rewritten as plain short numbered steps for grades
// 4 to 6. This updates ONLY the working column of the 15
// already-seeded d1-special rows from the JSON, once, guarded by a
// new settings marker. Prompts, options, correct answers (Q15 stays
// 9), hints, topics, and diagrams are not touched. After it runs,
// SPECIAL is insert-only frozen again.
const SPECIAL_D1_WORKING_STEPS_20261218_KEY = 'special_d1_working_steps_2026_12_18';
const SPECIAL_D1_WORKING_STEPS_20261218_ROWS = Array.from({ length: 15 }, (_, i) => ({
  mockTestId: 'd1-special',
  problemNumber: i + 1,
}));
async function applySpecialD1WorkingSteps20261218(updates) {
  if (await getSetting(SPECIAL_D1_WORKING_STEPS_20261218_KEY)) return false;
  const byKey = new Map((updates || []).map((u) => [u.mockTestId + ':' + u.problemNumber, u]));
  const rows = SPECIAL_D1_WORKING_STEPS_20261218_ROWS.map((r) => byKey.get(r.mockTestId + ':' + r.problemNumber));
  if (rows.some((r) => !r || !r.working)) return false;
  for (const r of rows) {
    const existing = await getOne(
      'SELECT mock_test_id FROM mock_problems WHERE version = ? AND mock_test_id = ? AND problem_number = ?',
      [SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber]
    );
    if (!existing) return false; // not seeded yet; retry next boot, no marker
  }
  await batch([
    ...rows.map((r) => ({
      sql: `UPDATE mock_problems
            SET working = ?
            WHERE version = ? AND mock_test_id = ? AND problem_number = ?`,
      args: [r.working, SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber],
    })),
    {
      sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
      args: [SPECIAL_D1_WORKING_STEPS_20261218_KEY, 'applied'],
    },
  ]);
  return true;
}
// One-time Dec 18, 2026 SPECIAL hint rewrite: hint column only, all 30 rows.
const SPECIAL_HINTS_20261218_KEY = 'special_hints_2026_12_18';
async function applySpecialHints20261218(updates) {
  if (await getSetting(SPECIAL_HINTS_20261218_KEY)) return false;
  const rows = updates || [];
  if (rows.length !== 30 || rows.some((r) => !r.hint)) return false;
  for (const r of rows) {
    const existing = await getOne('SELECT mock_test_id FROM mock_problems WHERE version = ? AND mock_test_id = ? AND problem_number = ?', [SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber]);
    if (!existing) return false;
  }
  await batch([
    ...rows.map((r) => ({ sql: 'UPDATE mock_problems SET hint = ? WHERE version = ? AND mock_test_id = ? AND problem_number = ?', args: [r.hint, SPECIAL_MOCK_VERSION, r.mockTestId, r.problemNumber] })),
    { sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', args: [SPECIAL_HINTS_20261218_KEY, 'applied'] },
  ]);
  return true;
}
// Grant the one SPECIAL free mock for the student's own division.
// Idempotent: the unique (username, mock_test_id, version) row means a
// second grant records nothing. Called at signup, and lazily for
// accounts created before SPECIAL existed.
async function grantSpecialMock(user) {
  if (!user || !user.username) return null;
  const division = user.division || divisionForGrade(user.grade);
  const id = specialMockIdForDivision(division);
  if (!id) return null;
  await recordMockPurchase(user.id, user.username, id, 'special-signup', SPECIAL_MOCK_VERSION);
  return { id, division, version: SPECIAL_MOCK_VERSION, title: 'Division ' + (division === 'division-1' ? '1' : '2') + ' SPECIAL Free Mock Test' };
}
async function getAllMockTests(version) {
  const v = version || getCurrentMockVersion();
  return getAll('SELECT version, id, division, test_number AS testNumber, title, price_cents AS priceCents FROM mock_tests WHERE version = ? ORDER BY division ASC, test_number ASC', [v]);
}
async function findMockTest(id, version) {
  const v = version || getCurrentMockVersion();
  return (await getOne('SELECT version, id, division, test_number AS testNumber, title, price_cents AS priceCents FROM mock_tests WHERE version = ? AND id = ?', [v, id])) || null;
}
async function getMockProblems(mockTestId, version) {
  const v = version || getCurrentMockVersion();
  return getAll(
    'SELECT version, mock_test_id AS mockTestId, problem_number AS problemNumber, prompt, options_json AS optionsJson, correct_answer AS correctAnswer, working, diagram, working_diagram AS workingDiagram, hint, topic FROM mock_problems WHERE mock_test_id = ? AND version = ? ORDER BY problem_number ASC',
    [mockTestId, v]
  );
}
async function findMockPurchase(username, mockTestId, version) {
  if (version) {
    return (await getOne('SELECT * FROM mock_purchases WHERE username = ? AND mock_test_id = ? AND version = ?', [username, mockTestId, version])) || null;
  }
  return (await getOne('SELECT * FROM mock_purchases WHERE username = ? AND mock_test_id = ? ORDER BY purchased_at DESC, id DESC LIMIT 1', [username, mockTestId])) || null;
}
async function getMockPurchasesByUsername(username) {
  return getAll('SELECT * FROM mock_purchases WHERE username = ? ORDER BY purchased_at ASC, id ASC', [username]);
}
// ---- Shop purchases (paid PDFs; Dec 2026) ----
// One row per (username, product_id). Permanent ownership: no version,
// no expiry. Recorded ONLY by the Stripe webhook.
async function findShopPurchase(username, productId) {
  return (await getOne('SELECT * FROM shop_purchases WHERE username = ? AND product_id = ?', [username, productId])) || null;
}
async function hasShopPurchase(username, productId) {
  return !!(await findShopPurchase(username, productId));
}
async function getShopPurchasesByUsername(username) {
  return getAll('SELECT * FROM shop_purchases WHERE username = ? ORDER BY purchased_at ASC, id ASC', [username]);
}
async function recordShopPurchase(signupId, username, productId, stripePaymentLink) {
  await run(
    `INSERT INTO shop_purchases (signup_id, username, product_id, stripe_payment_link)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(username, product_id) DO NOTHING`,
    [signupId || null, username, productId, stripePaymentLink || '']
  );
  return findShopPurchase(username, productId);
}
// Drill bundle purchase: records the bundle row AND one purchase row
// per included drill pack, so the buyer owns the bundle and every
// individual pack. Idempotent through recordShopPurchase, so a
// repeated Stripe webhook records nothing new.
async function recordShopBundlePurchase(signupId, username, bundleId, productIds, stripePaymentLink) {
  await recordShopPurchase(signupId, username, bundleId, stripePaymentLink || '');
  for (const productId of productIds || []) {
    await recordShopPurchase(signupId, username, productId, stripePaymentLink || '');
  }
  return findShopPurchase(username, bundleId);
}
async function recordMockPurchase(signupId, username, mockTestId, stripePaymentLink, version) {
  const v = version || getCurrentMockVersion();
  await run(
    `INSERT INTO mock_purchases (signup_id, username, mock_test_id, version, stripe_payment_link)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(username, mock_test_id, version) DO NOTHING`,
    [signupId || null, username, mockTestId, v, stripePaymentLink || '']
  );
  return findMockPurchase(username, mockTestId, v);
}
// Bundle purchase: records the bundle row AND one purchase row per mock
// test in that bundle's division (10), so a bundle buyer owns every test
// in the division individually. Idempotent: re-confirming (e.g.
// refreshing the success page) records nothing new. A Division 1 bundle
// never grants Division 2 tests, and vice versa. All rows carry the
// given version (default: the version currently for sale).
async function recordBundlePurchase(signupId, username, bundleId, stripePaymentLink, version) {
  const v = version || getCurrentMockVersion();
  const bundle = bundleForId(bundleId);
  if (!bundle) throw new Error('Unknown bundle: ' + bundleId);
  await recordMockPurchase(signupId, username, bundle.id, stripePaymentLink || '', v);
  const tests = (await getAllMockTests(v)).filter((t) => bundleDivisions(bundle).includes(t.division));
  // If this version's catalog is not loaded yet (e.g. a bundle bought
  // before the new version's files land), expand from the current
  // catalog instead: test ids are the same in every version.
  const expandFrom = tests.length ? tests : (await getAllMockTests()).filter((t) => bundleDivisions(bundle).includes(t.division));
  for (const t of expandFrom) {
    await recordMockPurchase(signupId, username, t.id, stripePaymentLink || '', v);
  }
  return findMockPurchase(username, bundle.id, v);
}
// ---- Temporary grant: all mock owners take the current version (Dec 10, 2026) ----
// Anderson, Dec 10, 2026: "all mock tests owners have the new version
// test for now." While this is true, owning ANY version of a mock test
// (or its division bundle) counts as owning the CURRENT version, so
// every owner takes the current set. Their purchase rows are untouched
// and expiry still follows their original purchase, so setting this
// to false restores per-version access with no data cleanup. Expired
// purchases stay expired, and past attempts keep the version they were
// taken on. Revert by setting this to false and redeploying.
const GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS = true;
async function hasBundlePurchase(username, division) {
  if (division) {
    for (const id of bundleIdsForDivision(division)) {
      if (await findMockPurchase(username, id)) return true;
    }
    return false;
  }
  for (const b of BUNDLES) {
    if (await findMockPurchase(username, b.id)) return true;
  }
  return false;
}
async function hasBundlePurchaseVersion(username, division, version) {
  const v = version || getCurrentMockVersion();
  const ids = bundleIdsForDivision(division);
  if (!ids.length) return false;
  for (const id of ids) {
    if (await findMockPurchase(username, id, v)) return true;
  }
  // Temporary grant (see flag below): owning any version of the bundle
  // counts as owning the current version.
  if (GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS && v === getCurrentMockVersion()) {
    for (const id of ids) {
      if (await findMockPurchase(username, id)) return true;
    }
  }
  return false;
}
// Ownership of one specific bundle id (the shop cards ask per bundle).
async function hasBundleIdPurchase(username, bundleId) {
  return !!(await findMockPurchase(username, bundleId));
}
async function hasBundleIdPurchaseVersion(username, bundleId, version) {
  const v = version || getCurrentMockVersion();
  if (await findMockPurchase(username, bundleId, v)) return true;
  if (GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS && v === getCurrentMockVersion()) {
    return !!(await findMockPurchase(username, bundleId));
  }
  return false;
}
// ---- mock access expiry (Dec 2, 2026) ----
// A single mock purchase gives 1 month of access from the moment that
// specific test was bought; a bundle purchase gives 6 months from
// purchase. Bundles record a bundle row ('bundle-d1'/'bundle-d2') AND
// one row per test in the division, so a test's expiry is the LATER of
// (its own row + 1 month) and (its division bundle row + 6 months, when
// a bundle is owned). purchased_at is recorded by the Stripe webhook
// grant path (recordMockPurchase / recordBundlePurchase insert without
// naming purchased_at, so the column default datetime('now') applies);
// ensureReady() backfills any row with no usable value to today.
// Expiry is about access TIME, not catalog content: the monthly mock
// refresh replacing the catalog never expires a bought test early.
function parsePurchaseAt(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const ms = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? new Date(ms) : null;
}
function addMonths(date, months) {
  const d = new Date(date.getTime());
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}
function isoDateOnly(date) {
  return date.toISOString().slice(0, 10);
}
// { expiresAt (YYYY-MM-DD), accessType ('single'|'bundle'), expiresAtMs }
// or null when the student owns the test but no usable purchase date
// exists (callers fail open in that case). Null also when the test id
// is unknown.
async function mockAccessExpiry(username, mockTestId) {
  const versions = await getOwnedMockVersions(username, mockTestId);
  let best = null;
  for (const v of versions) {
    if (v.expiresAtMs != null && (!best || v.expiresAtMs >= best.expiresAtMs)) best = v;
  }
  if (!best) return null;
  return { expiresAt: best.expiresAt, accessType: best.accessType, expiresAtMs: best.expiresAtMs };
}
// A test's division, from any version's catalog row (the division
// never changes between versions), falling back to the test id prefix
// (d1-* = Division 1, d2-* = Division 2) when no catalog row exists
// yet for that version.
async function mockTestDivision(mockTestId) {
  const row = await getOne('SELECT division FROM mock_tests WHERE id = ? ORDER BY version DESC LIMIT 1', [mockTestId]);
  if (row) return row.division;
  const m = /^d([12])-(?:m\d+|special)$/.exec(String(mockTestId || ''));
  return m ? (m[1] === '1' ? 'division-1' : 'division-2') : null;
}
// Same as mockAccessExpiry, but only purchases of one version count.
async function mockAccessExpiryForVersion(username, mockTestId, version) {
  const v = version || getCurrentMockVersion();
  // SPECIAL access never expires.
  if (isSpecialMockId(mockTestId)) return null;
  const division = await mockTestDivision(mockTestId);
  if (!division) return null;
  const purchases = await getAll(
    'SELECT * FROM mock_purchases WHERE username = ? AND version = ?',
    [username, v]
  );
  const byId = new Map(purchases.map((p) => [p.mock_test_id, p]));
  let best = null;
  const single = byId.get(mockTestId);
  const singleAt = single ? parsePurchaseAt(single.purchased_at) : null;
  if (singleAt) best = { expiresAtMs: addMonths(singleAt, 1).getTime(), accessType: 'single' };
  for (const bundleId of bundleIdsForDivision(division)) {
    const bundle = byId.get(bundleId);
    const bundleAt = bundle ? parsePurchaseAt(bundle.purchased_at) : null;
    if (bundleAt) {
      const bundleMs = addMonths(bundleAt, 6).getTime();
      if (!best || bundleMs >= best.expiresAtMs) best = { expiresAtMs: bundleMs, accessType: 'bundle' };
    }
  }
  if (!best) {
    // Temporary grant (see flag above): no current-version purchase row,
    // so the current version's access expiry is the owner's latest
    // purchase expiry, whatever version they bought.
    if (GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS && v === getCurrentMockVersion()) {
      const any = await mockAccessExpiry(username, mockTestId);
      if (!any) return null;
      return { expiresAt: any.expiresAt, accessType: any.accessType, expiresAtMs: any.expiresAtMs };
    }
    return null;
  }
  return {
    expiresAt: isoDateOnly(new Date(best.expiresAtMs)),
    accessType: best.accessType,
    expiresAtMs: best.expiresAtMs,
  };
}
// Bundle expiry as a YYYY-MM-DD date, or null when the bundle is not
// owned or has no usable purchase date. Across versions, the latest
// expiry wins.
async function mockBundleExpiry(username, bundleId) {
  const versions = await getOwnedBundleVersions(username, bundleId);
  let best = null;
  for (const v of versions) {
    if (v.expiresAt != null && (!best || v.expiresAtMs >= best.expiresAtMs)) best = v;
  }
  return best ? best.expiresAt : null;
}
async function mockBundleExpiryForVersion(username, bundleId, version) {
  const v = version || getCurrentMockVersion();
  const row = await findMockPurchase(username, bundleId, v);
  if (!row) {
    // Temporary grant (see flag above): no current-version bundle row,
    // so the current version's bundle expiry is the latest bundle
    // expiry across the versions the student owns.
    if (GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS && v === getCurrentMockVersion()) {
      return mockBundleExpiry(username, bundleId);
    }
    return null;
  }
  const at = parsePurchaseAt(row.purchased_at);
  if (!at) return null;
  return isoDateOnly(addMonths(at, 6));
}
// Every version of this test the student owns, with that version's
// access expiry (null expiry when no usable purchase date exists).
// Sorted by version ascending.
async function getOwnedMockVersions(username, mockTestId) {
  if (isSpecialMockId(mockTestId)) {
    return (await findMockPurchase(username, mockTestId, SPECIAL_MOCK_VERSION))
      ? [{ version: SPECIAL_MOCK_VERSION, expiresAt: null, expiresAtMs: null, accessType: 'special' }]
      : [];
  }
  const division = await mockTestDivision(mockTestId);
  if (!division) return [];
  const bundleIds = bundleIdsForDivision(division);
  const placeholders = bundleIds.map(() => '?').join(', ');
  const rows = await getAll(
    'SELECT DISTINCT version FROM mock_purchases WHERE username = ? AND (mock_test_id = ?' +
      (bundleIds.length ? ' OR mock_test_id IN (' + placeholders + ')' : '') + ')',
    [username, mockTestId, ...bundleIds]
  );
  const out = [];
  for (const r of rows) {
    if (!(await ownsMockTestVersion(username, mockTestId, r.version))) continue;
    const access = await mockAccessExpiryForVersion(username, mockTestId, r.version);
    out.push({
      version: r.version,
      expiresAt: access ? access.expiresAt : null,
      accessType: access ? access.accessType : null,
      expiresAtMs: access ? access.expiresAtMs : null,
    });
  }
  out.sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
  return out;
}
// Every version of this bundle the student owns, with that version's
// bundle expiry. Sorted by version ascending.
async function getOwnedBundleVersions(username, bundleId) {
  const rows = await getAll(
    'SELECT DISTINCT version FROM mock_purchases WHERE username = ? AND mock_test_id = ?',
    [username, bundleId]
  );
  const out = [];
  for (const r of rows) {
    const expiresAt = await mockBundleExpiryForVersion(username, bundleId, r.version);
    out.push({
      version: r.version,
      expiresAt,
      expiresAtMs: expiresAt ? Date.parse(expiresAt + 'T00:00:00Z') : null,
    });
  }
  out.sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
  return out;
}
// The purchase that decides which version a student takes when they
// start a test: among the single and bundle purchase rows for the test,
// the one with the latest expiry that is still valid. Returns
// { version, expiresAt, expiresAtMs, accessType, valid: true }.
// Temporary grant (Dec 10, 2026, see flag above): while the grant is
// on, a still-valid purchase returns the CURRENT version, not the
// bought one; expiry still follows the purchase. When purchases exist
// but all are expired, returns the latest-expired one with valid:
// false (callers show its expiry). When the purchases exist but no
// usable purchase date exists, fails open with valid: true and the
// latest owned version. Null when no purchase rows exist.
async function mockPurchaseVersion(username, mockTestId) {
  if (isSpecialMockId(mockTestId)) {
    if (!(await findMockPurchase(username, mockTestId, SPECIAL_MOCK_VERSION))) return null;
    return { version: SPECIAL_MOCK_VERSION, expiresAt: null, expiresAtMs: null, accessType: 'special', valid: true };
  }
  const versions = await getOwnedMockVersions(username, mockTestId);
  if (!versions.length) return null;
  const withExpiry = versions.filter((v) => v.expiresAtMs != null);
  if (!withExpiry.length) {
    const latest = versions[versions.length - 1];
    // Temporary grant (see flag above): no usable purchase date, so
    // fail open on the current version instead of the bought one.
    const version = GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS ? getCurrentMockVersion() : latest.version;
    return { version, expiresAt: null, expiresAtMs: null, accessType: latest.accessType || 'single', valid: true };
  }
  const now = Date.now();
  const valid = withExpiry.filter((v) => v.expiresAtMs > now);
  if (valid.length) {
    const best = valid.reduce((a, b) => (b.expiresAtMs >= a.expiresAtMs ? b : a));
    // Temporary grant (see flag above): a still-valid purchase of any
    // version takes the current version; expiry still follows the purchase.
    const version = GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS ? getCurrentMockVersion() : best.version;
    return { version, expiresAt: best.expiresAt, expiresAtMs: best.expiresAtMs, accessType: best.accessType, valid: true };
  }
  const latestExpired = withExpiry.reduce((a, b) => (b.expiresAtMs >= a.expiresAtMs ? b : a));
  return { version: latestExpired.version, expiresAt: latestExpired.expiresAt, expiresAtMs: latestExpired.expiresAtMs, accessType: latestExpired.accessType, valid: false };
}
// True when the student owns this test outright or via its division's bundle.
async function ownsMockTest(username, mockTestId) {
  // SPECIAL is owned only by its own signup grant row, never through a
  // paid bundle, so one signup gets exactly one SPECIAL mock.
  if (isSpecialMockId(mockTestId)) {
    return !!(await findMockPurchase(username, mockTestId, SPECIAL_MOCK_VERSION));
  }
  if (await findMockPurchase(username, mockTestId)) return true;
  const division = await mockTestDivision(mockTestId);
  if (!division) return false;
  return hasBundlePurchase(username, division);
}
async function ownsMockTestVersion(username, mockTestId, version) {
  const v = version || getCurrentMockVersion();
  if (isSpecialMockId(mockTestId)) {
    return v === SPECIAL_MOCK_VERSION && !!(await findMockPurchase(username, mockTestId, SPECIAL_MOCK_VERSION));
  }
  if (await findMockPurchase(username, mockTestId, v)) return true;
  const division = await mockTestDivision(mockTestId);
  if (!division) return false;
  if (await hasBundlePurchaseVersion(username, division, v)) return true;
  // Temporary grant (see flag above): owning any version of the test
  // counts as owning the current version.
  if (GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS && v === getCurrentMockVersion()) {
    return ownsMockTest(username, mockTestId);
  }
  return false;
}
// Every mock test id the student owns (each bundle expands to its
// division's 10 tests only).
async function getOwnedMockTestIds(username) {
  const purchases = await getMockPurchasesByUsername(username);
  const owned = new Set(purchases.map((p) => p.mock_test_id));
  const allTests = await getAllMockTests();
  for (const b of BUNDLES) {
    if (owned.has(b.id)) {
      for (const t of allTests) {
        if (bundleDivisions(b).includes(t.division)) owned.add(t.id);
      }
    }
  }
  for (const b of BUNDLES) owned.delete(b.id);
  return [...owned];
}
async function findMockSession(username, mockTestId, onlyInProgress) {
  const sql = onlyInProgress
    ? 'SELECT * FROM mock_sessions WHERE username = ? AND mock_test_id = ? AND submitted_at IS NULL ORDER BY id DESC LIMIT 1'
    : 'SELECT * FROM mock_sessions WHERE username = ? AND mock_test_id = ? ORDER BY id DESC LIMIT 1';
  return (await getOne(sql, [username, mockTestId])) || null;
}
async function findMockSessionById(id) {
  return (await getOne('SELECT * FROM mock_sessions WHERE id = ?', [id])) || null;
}
async function createMockSession(signupId, username, mockTestId, startedAt, endsAt, version, timingMode, orderJson) {
  const v = version || getCurrentMockVersion();
  const mode = timingMode === 'untimed' ? 'untimed' : 'timed';
  const info = await run(
    'INSERT INTO mock_sessions (signup_id, username, mock_test_id, version, started_at, ends_at, timing_mode, order_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [signupId || null, username, mockTestId, v, startedAt, endsAt, mode, orderJson || '{}']
  );
  return findMockSessionById(Number(info.lastInsertRowid));
}
async function updateMockSessionAnswers(sessionId, answersJson) {
  await run('UPDATE mock_sessions SET answers_json = ? WHERE id = ?', [answersJson, sessionId]);
}
// Combined writer for mock answers + flags (see updateSessionAnswersAndFlags).
async function updateMockSessionAnswersAndFlags(sessionId, answersJson, flagsJson) {
  await run('UPDATE mock_sessions SET answers_json = ?, flags_json = ? WHERE id = ?', [answersJson, flagsJson, sessionId]);
}
async function updateMockSessionAutosave(sessionId, answersJson, flagsJson, answerTimesJson, problemTimingJson) {
  await run(
    'UPDATE mock_sessions SET answers_json = ?, flags_json = ?, answer_times_json = ?, problem_timing_json = ? WHERE id = ?',
    [answersJson, flagsJson, answerTimesJson, problemTimingJson, sessionId]
  );
}
async function submitMockSession(sessionId, answersJson, score, elapsedSeconds, detail) {
  const d = detail || {};
  await run(
    `UPDATE mock_sessions SET answers_json = ?, score = ?, elapsed_seconds = ?,
       correct_count = ?, wrong_count = ?, blank_count = ?, answered_count = ?,
       submitted_at = COALESCE(submitted_at, datetime('now')) WHERE id = ?`,
    [answersJson, score, elapsedSeconds, d.correct || 0, d.wrong || 0, d.blank || 0, d.answered || 0, sessionId]
  );
  return findMockSessionById(sessionId);
}
async function getMockAttempts(username, mockTestId, version) {
  if (version) {
    return getAll(
      "SELECT id, version, submitted_at AS submittedAt, score, elapsed_seconds AS elapsedSeconds, timing_mode AS timingMode FROM mock_sessions WHERE username = ? AND mock_test_id = ? AND version = ? AND submitted_at IS NOT NULL ORDER BY id DESC",
      [username, mockTestId, version]
    );
  }
  return getAll(
    "SELECT id, version, submitted_at AS submittedAt, score, elapsed_seconds AS elapsedSeconds, timing_mode AS timingMode FROM mock_sessions WHERE username = ? AND mock_test_id = ? AND submitted_at IS NOT NULL ORDER BY id DESC",
    [username, mockTestId]
  );
}

// ---- Per-problem scratch pads (Dec 9, 2026, family review item A) ----
// One saved drawing per problem per test session. The client keeps one
// visible canvas and swaps its content when the student moves between
// problems; these helpers are the server side of that. image_data is a
// PNG data URL; an empty image deletes the row (the student cleared
// that problem's pad). Rows are keyed by (kind, session_id,
// problem_number) so contest and mock sessions never collide even
// though both id spaces start at 1.
const SCRATCH_KINDS = new Set(['contest', 'mock']);
const SCRATCH_IMAGE_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const SCRATCH_IMAGE_MAX = 500000;
function validScratchImage(image) {
  return typeof image === 'string' && image.length <= SCRATCH_IMAGE_MAX && SCRATCH_IMAGE_RE.test(image);
}
async function saveScratch(kind, sessionId, username, problemNumber, image) {
  if (!SCRATCH_KINDS.has(kind)) return { ok: false, error: 'bad-kind' };
  const n = Number(problemNumber);
  if (!Number.isInteger(n) || n < 1 || n > 15) return { ok: false, error: 'bad-problem' };
  const sid = Number(sessionId);
  if (!Number.isInteger(sid) || sid <= 0) return { ok: false, error: 'bad-session' };
  if (image === '' || image == null) {
    await run('DELETE FROM test_scratch WHERE kind = ? AND session_id = ? AND problem_number = ?', [kind, sid, n]);
    return { ok: true, cleared: true };
  }
  if (!validScratchImage(image)) return { ok: false, error: 'bad-image' };
  await run(
    `INSERT INTO test_scratch (kind, session_id, username, problem_number, image_data, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(kind, session_id, problem_number) DO UPDATE SET image_data = excluded.image_data, updated_at = datetime('now')`,
    [kind, sid, username, n, image]
  );
  return { ok: true };
}
// All saved scratch for one session, as { problemNumber: imageData }.
async function getScratchForSession(kind, sessionId) {
  const rows = await getAll(
    'SELECT problem_number AS problemNumber, image_data AS imageData FROM test_scratch WHERE kind = ? AND session_id = ?',
    [kind, Number(sessionId)]
  );
  const out = {};
  for (const r of rows) out[String(r.problemNumber)] = r.imageData;
  return out;
}
async function deleteScratchForSession(kind, sessionId) {
  await run('DELETE FROM test_scratch WHERE kind = ? AND session_id = ?', [kind, Number(sessionId)]);
}

// ---- Problem of the Week (Dec 7, 2026) ----
// Problem of the Week XP: 10 XP per correct weekly problem.
// Trick XP is added separately in getUserPotwXp. No
// denormalized counter on users, so nothing can drift.
// Dec 9, 2026: problems are per division. getPotwProblemForWeek
// prefers the row for the student's division and falls back to the
// old undivided row (division '', week 1 only) when a week has no
// division row yet.

// ---- POTW puzzle-year seed loader (Dec 19, 2026) ----
// Reads data/potw-puzzle-year.json when it is present and inserts
// missing weeks into potw_problems on the UNIQUE (week_start,
// division) key. A corrected file version (new content hash) also
// updates an existing row in place, keeping its id, only when all
// of these hold: the week is still in the future, the stored title
// still matches the seed title (an organizer rename is preserved),
// and no student has submitted that problem yet. January launch
// rows are not in this file, submitted rows keep their exact text
// and answer letter, and sponsor claims live in their own table,
// so submissions, XP, and sponsor claims stay exactly as they are.
// A settings marker keyed by the file content hash makes each exact
// file version run once. A missing file is normal and never blocks
// boot.
// Correct answers are stored server-side only in correct_answer;
// the public POTW API never returns them before a student submits.
// Accepted shapes: a top-level array, or an object with a problems,
// weeks, rows, entries, or puzzles array. Each row is either a flat
// problem ({ weekStart, division, title, image, prompt, options,
// correctAnswer, solution }) or a week wrapper holding division-1
// and division-2 problems. Common field aliases are accepted.
function potwSeedDivision(value) {
  const v = String(value == null ? '' : value).trim().toLowerCase().replace(/_/g, '-');
  if (['division-1', 'division 1', 'div-1', 'd1', '1'].includes(v)) return 'division-1';
  if (['division-2', 'division 2', 'div-2', 'd2', '2'].includes(v)) return 'division-2';
  return '';
}
function potwSeedPick(obj, names) {
  for (const name of names) {
    if (obj && obj[name] !== undefined && obj[name] !== null && obj[name] !== '') return obj[name];
  }
  return '';
}
function potwSeedCollect(node, inherited, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item) => potwSeedCollect(item, inherited, out));
    return;
  }
  const weekStart = String(potwSeedPick(node, ['weekStart', 'week_start', 'week', 'monday', 'date']) || inherited.weekStart || '').trim();
  const division = potwSeedDivision(potwSeedPick(node, ['division', 'div']) || inherited.division || '');
  const prompt = potwSeedPick(node, ['prompt', 'question', 'problem', 'text']);
  if (prompt) {
    out.push({ ...node, weekStart, division });
    return;
  }
  const containers = ['problems', 'weeks', 'rows', 'entries', 'puzzles'];
  let descended = false;
  for (const key of containers) {
    if (Array.isArray(node[key])) {
      descended = true;
      potwSeedCollect(node[key], { weekStart, division }, out);
    }
  }
  const divisionKeys = {
    'division-1': ['division-1', 'division_1', 'division1', 'div1', 'd1'],
    'division-2': ['division-2', 'division_2', 'division2', 'div2', 'd2'],
  };
  for (const [div, keys] of Object.entries(divisionKeys)) {
    for (const key of keys) {
      const child = node[key] || (node.divisions && node.divisions[key]);
      if (child && typeof child === 'object') {
        descended = true;
        potwSeedCollect(child, { weekStart, division: div }, out);
      }
    }
  }
  if (!descended) {
    // Object map shape: { "2027-02-01": { ... }, ... }
    for (const [key, child] of Object.entries(node)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(key) && child && typeof child === 'object') {
        potwSeedCollect(child, { weekStart: key, division }, out);
      }
    }
  }
}
function potwSeedNormalize(raw) {
  const weekStart = String(raw.weekStart || '').trim();
  const division = potwSeedDivision(raw.division);
  const prompt = String(potwSeedPick(raw, ['prompt', 'question', 'problem', 'text']) || '').trim();
  let options = potwSeedPick(raw, ['options', 'choices', 'answers']);
  if (options && !Array.isArray(options) && typeof options === 'object') {
    options = ['A', 'B', 'C', 'D', 'E'].map((letter) => options[letter] ?? options[letter.toLowerCase()]);
  }
  options = Array.isArray(options) ? options.map((o) => String(o == null ? '' : o)) : [];
  let solution = potwSeedPick(raw, ['solution', 'explanation', 'working']);
  if (Array.isArray(solution)) solution = solution.join('\n\n');
  solution = String(solution || '').trim();
  let answer = potwSeedPick(raw, ['correctAnswer', 'correct_answer', 'answerKey', 'answer_key', 'answer']);
  // Puzzle-year shape: a single numeric answer and no options. The
  // potw_problems schema and client are multiple choice, so generate
  // four near-miss options around the answer. Options stay in
  // ascending order and the correct position varies by a stable hash
  // of week, division, and title, so the answer is not always in the
  // middle. Only the letter is stored as correct_answer, server-side.
  if ((options.length !== 5 || options.some((o) => o.trim() === ''))
      && answer !== '' && Number.isFinite(Number(answer))) {
    const n = Number(answer);
    const titleForHash = String(potwSeedPick(raw, ['title', 'name']) || '');
    let hash = 0;
    const hashText = weekStart + '|' + division + '|' + titleForHash;
    for (let i = 0; i < hashText.length; i++) hash = ((hash * 31) + hashText.charCodeAt(i)) >>> 0;
    let pos = hash % 5;
    if (n > 0 && n <= 4) pos = Math.min(pos, n - 1);
    let step = n < 10 ? 1 : Math.pow(10, Math.max(0, Math.floor(Math.log10(Math.abs(n))) - 1));
    while (pos > 0 && n - pos * step <= 0 && step > 1) step = Math.max(1, Math.floor(step / 2));
    if (pos > 0 && n - pos * step <= 0) pos = Math.max(0, Math.ceil(n / step) - 1);
    options = [0, 1, 2, 3, 4].map((i) => String(n + (i - pos) * step));
    answer = 'ABCDE'[pos];
  }
  const answerIndex = potwSeedPick(raw, ['correctIndex', 'correct_index', 'answerIndex', 'answer_index']);
  let correctAnswer = '';
  if (answerIndex !== '' && Number.isInteger(Number(answerIndex)) && Number(answerIndex) >= 0 && Number(answerIndex) <= 4) {
    correctAnswer = 'ABCDE'[Number(answerIndex)];
  } else if (typeof answer === 'string' && /^[A-Ea-e]$/.test(answer.trim())) {
    correctAnswer = answer.trim().toUpperCase();
  } else if (answer !== '' && options.map(String).includes(String(answer))) {
    correctAnswer = 'ABCDE'[options.map(String).indexOf(String(answer))];
  } else if (options.length === 5 && Number.isInteger(Number(answer)) && Number(answer) >= 1 && Number(answer) <= 5 && String(answer).trim() !== '') {
    correctAnswer = 'ABCDE'[Number(answer) - 1];
  }
  const imageRaw = String(potwSeedPick(raw, ['image', 'imagePath', 'image_path', 'diagramPath']) || '').trim();
  const image = imageRaw.startsWith('/') || /^https?:\/\//.test(imageRaw) ? imageRaw : '';
  const title = String(potwSeedPick(raw, ['title', 'name']) || '').trim();
  const weekDate = /^\d{4}-\d{2}-\d{2}$/.test(weekStart) ? new Date(weekStart + 'T00:00:00Z') : null;
  const valid = Boolean(
    weekDate && !Number.isNaN(weekDate.getTime()) && weekDate.getUTCDay() === 1
    && division && prompt && solution && correctAnswer
    && options.length === 5 && options.every((o) => o.trim() !== '')
    && new Set(options.map((o) => o.trim())).size === 5
  );
  if (!valid) return null;
  return { weekStart, division, title, image, prompt, options, correctAnswer, solution, replacesTitle: String(raw.replacesTitle || '').trim() };
}
async function loadPotwPuzzleYearSeed(filePath) {
  const seedPath = filePath
    || process.env.POTW_PUZZLE_YEAR_PATH
    || path.join(__dirname, 'data', 'potw-puzzle-year.json');
  let rawText;
  try {
    rawText = fs.readFileSync(seedPath, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return { present: false, inserted: 0, updated: 0, skipped: 0 };
    return { present: true, inserted: 0, updated: 0, skipped: 0, error: e.message };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (e) {
    return { present: true, inserted: 0, updated: 0, skipped: 0, error: 'Invalid JSON: ' + e.message };
  }
  const hash = require('crypto').createHash('sha256').update(rawText).digest('hex').slice(0, 24);
  const markerKey = 'potw_puzzle_year_seed_' + hash;
  const marker = await getOne('SELECT value FROM settings WHERE key = ?', [markerKey]);
  if (marker) return { present: true, inserted: 0, updated: 0, skipped: 0, alreadySeeded: true, markerKey };
  const candidates = [];
  potwSeedCollect(parsed, {}, candidates);
  const seen = new Set();
  const rows = [];
  let skipped = 0;
  for (const candidate of candidates) {
    const row = potwSeedNormalize(candidate);
    if (!row) { skipped++; continue; }
    const key = row.weekStart + '|' + row.division;
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    rows.push(row);
  }
  let inserted = 0;
  let updated = 0;
  const today = new Date().toISOString().slice(0, 10);
  for (const row of rows) {
    const existing = await getOne(
      'SELECT id, title FROM potw_problems WHERE week_start = ? AND division = ?',
      [row.weekStart, row.division]
    );
    if (!existing) {
      const info = await run(
        'INSERT OR IGNORE INTO potw_problems (week_start, division, title, image, prompt, options_json, correct_answer, solution) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [row.weekStart, row.division, row.title, row.image, row.prompt, JSON.stringify(row.options), row.correctAnswer, row.solution]
      );
      const changed = Number((info && (info.rowsAffected ?? info.changes)) || 0);
      if (changed > 0) inserted++; else skipped++;
      continue;
    }
    // Clarity-fix path: future, unsubmitted, same-title rows only.
    // The row id is kept, so sponsor claims by week and any other
    // references stay attached. Submitted rows are never rewritten.
    if (row.weekStart <= today || (String(existing.title || '') !== row.title && String(existing.title || '') !== row.replacesTitle)) {
      skipped++;
      continue;
    }
    const submission = await getOne(
      'SELECT COUNT(*) AS n FROM potw_submissions WHERE problem_id = ?',
      [existing.id]
    );
    if (submission && Number(submission.n) > 0) {
      skipped++;
      continue;
    }
    const info = await run(
      'UPDATE potw_problems SET title = ?, image = ?, prompt = ?, options_json = ?, correct_answer = ?, solution = ? WHERE id = ?',
      [row.title, row.image, row.prompt, JSON.stringify(row.options), row.correctAnswer, row.solution, existing.id]
    );
    const changed = Number((info && (info.rowsAffected ?? info.changes)) || 0);
    if (changed > 0) updated++; else skipped++;
  }
  await run(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
    [markerKey, new Date().toISOString()]
  );
  return { present: true, inserted, updated, skipped, markerKey };
}

async function getPotwProblemForWeek(weekStart, division) {
  const div = division === 'division-1' || division === 'division-2' ? division : '';
  return (
    (await getOne(
      "SELECT * FROM potw_problems WHERE week_start = ? AND (division = ? OR division = '') ORDER BY division DESC LIMIT 1",
      [weekStart, div]
    )) || null
  );
}
// Every problem row for a week (one per division; one row for legacy
// weeks). Kept for organizer tooling; the public API no longer returns
// problems to signed-out visitors (Anderson, Dec 9, 2026: sign in to
// see this week's problem).
async function getPotwProblemsForWeek(weekStart) {
  return getAll(
    "SELECT * FROM potw_problems WHERE week_start = ? ORDER BY division ASC",
    [weekStart]
  );
}
// Latest seeded POTW week on or before the given Monday. The test
// site uses this as a fallback so Problem of the Week never looks
// gone there just because the current week has no rows in the test
// database yet (Anderson, Dec 18, 2026). Live never falls back.
async function getLatestPotwWeekStart(onOrBefore) {
  const row = await getOne(
    'SELECT MAX(week_start) AS week_start FROM potw_problems WHERE week_start <= ?',
    [onOrBefore]
  );
  return (row && row.week_start) || null;
}
// Insert one division problem for a week (staging seed script use).
// INSERT OR IGNORE on UNIQUE (week_start, division): re-running the
// seed changes nothing. image is the diagram path ('' when text only).
async function insertPotwProblem(weekStart, division, title, prompt, options, correctAnswer, solution, image) {
  const info = await run(
    'INSERT OR IGNORE INTO potw_problems (week_start, division, title, image, prompt, options_json, correct_answer, solution) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [weekStart, division, title || '', image || '', prompt, JSON.stringify(options), correctAnswer, solution]
  );
  const row = await getOne(
    'SELECT * FROM potw_problems WHERE week_start = ? AND division = ?',
    [weekStart, division]
  );
  return { inserted: Number((info && (info.rowsAffected ?? info.changes)) || 0) > 0, problem: row || null };
}
async function getPotwProblemById(id) {
  return (await getOne('SELECT * FROM potw_problems WHERE id = ?', [id])) || null;
}
async function insertPotwSubmission(username, problemId, answer, correct, xpEarned) {
  const info = await run(
    'INSERT INTO potw_submissions (username, problem_id, answer, correct, xp_earned) VALUES (?, ?, ?, ?, ?)',
    [username, problemId, answer, correct ? 1 : 0, xpEarned]
  );
  return getOne('SELECT * FROM potw_submissions WHERE id = ?', [Number(info.lastInsertRowid)]);
}
async function getPotwSubmission(username, problemId) {
  return (await getOne('SELECT * FROM potw_submissions WHERE username = ? AND problem_id = ?', [username, problemId])) || null;
}
async function getUserPotwXp(username) {
  const row = await getOne(
    'SELECT COALESCE(SUM(xp_earned), 0) AS totalXp, COALESCE(SUM(correct), 0) AS problemsCorrect FROM potw_submissions WHERE username = ?',
    [username]
  );
  const trick = await getOne(
    'SELECT COALESCE(SUM(xp_earned), 0) AS trickXp FROM trick_submissions WHERE username = ?',
    [username]
  );
  // Contest XP from the ledger: registration 20 XP per contest and
  // placement 180/120/60 XP. Matched by username or user id so a
  // manual username correction cannot orphan earned XP.
  const user = await findUserByUsername(username);
  const contest = await getOne(
    `SELECT COALESCE(SUM(CASE WHEN kind <> 'xp-purchase' THEN xp_earned ELSE 0 END), 0) AS contestXp,
            COALESCE(SUM(CASE WHEN kind = 'xp-purchase' THEN xp_earned ELSE 0 END), 0) AS purchasedXp
     FROM xp_awards
     WHERE username = ? OR (? IS NOT NULL AND user_id = ?)`,
    [username, user ? user.id : null, user ? user.id : null]
  );
  const potwXp = Number((row && row.totalXp) || 0);
  const trickXp = Number((trick && trick.trickXp) || 0);
  const contestXp = Number((contest && contest.contestXp) || 0);
  const purchasedXp = Number((contest && contest.purchasedXp) || 0);
  return {
    // totalXp is lifetime EARNED XP only. Purchased XP is spendable
    // but never counts toward badges.
    totalXp: potwXp + trickXp + contestXp,
    potwXp,
    trickXp,
    contestXp,
    purchasedXp,
    problemsCorrect: Number((row && row.problemsCorrect) || 0),
  };
}
async function getTrickSubmission(username, weekStart) {
  return (await getOne('SELECT * FROM trick_submissions WHERE username = ? AND week_start = ?', [username, weekStart])) || null;
}
async function insertTrickSubmission(username, weekStart, answers, correctCount, xpEarned) {
  const info = await run(
    'INSERT INTO trick_submissions (username, week_start, answers_json, correct_count, xp_earned) VALUES (?, ?, ?, ?, ?)',
    [username, weekStart, JSON.stringify(answers), correctCount, xpEarned]
  );
  return getOne('SELECT * FROM trick_submissions WHERE id = ?', [Number(info.lastInsertRowid)]);
}

async function updateTrickSubmissionClaim(username, weekStart, answers, correctCount, xpEarned) {
  await run(
    'UPDATE trick_submissions SET answers_json = ?, correct_count = ?, xp_earned = ? WHERE username = ? AND week_start = ?',
    [JSON.stringify(answers), correctCount, xpEarned, username, weekStart]
  );
  return getTrickSubmission(username, weekStart);
}
async function createTrickAttempt(id, username, weekStart, setIndex, startedAtMs) {
  await run(
    'INSERT INTO trick_attempts (id, username, week_start, set_index, started_at_ms) VALUES (?, ?, ?, ?, ?)',
    [id, username || '', weekStart, setIndex, startedAtMs]
  );
  return getTrickAttempt(id);
}
async function getTrickAttempt(id) {
  return (await getOne('SELECT * FROM trick_attempts WHERE id = ?', [String(id || '')])) || null;
}
async function completeTrickAttempt(id, answers, correctCount, elapsedMs, xpEarned, submittedAtMs) {
  await run(
    `UPDATE trick_attempts
     SET answers_json = ?, correct_count = ?, elapsed_ms = ?, xp_earned = ?, submitted_at_ms = ?
     WHERE id = ? AND submitted_at_ms IS NULL`,
    [JSON.stringify(answers), correctCount, elapsedMs, xpEarned, submittedAtMs, id]
  );
  return getTrickAttempt(id);
}
async function getTrickStats(username, weekStart) {
  const row = await getOne(
    `SELECT COUNT(*) AS attempts, COALESCE(MAX(correct_count), 0) AS bestCorrect,
            COALESCE(SUM(xp_earned), 0) AS xpEarned
     FROM trick_attempts
     WHERE username = ? AND week_start = ? AND submitted_at_ms IS NOT NULL`,
    [username, weekStart]
  );
  return {
    attempts: Number((row && row.attempts) || 0),
    bestCorrect: Number((row && row.bestCorrect) || 0),
    xpEarned: Number((row && row.xpEarned) || 0),
  };
}

// ---- XP accounting (Dec 9, 2026; contest awards Dec 19, 2026) ----
// Lifetime XP is SUM(xp_earned) over potw_submissions, trick_submissions,
// and the xp_awards ledger: 10 XP per correct Problem of the Week answer,
// 5 XP for 8+ Trick answers, 20 XP for registering for a contest, and
// 180/120/60 XP for 1st/2nd/3rd place in a division. Spendable
// XP is lifetime minus users.xp_spent. Badges are computed from
// LIFETIME XP, never from the spendable balance, so spending XP on a
// theme color or a mock test never loses a badge. Themes live on
// the user row: unlocked_themes is a JSON array of granted theme ids,
// active_theme is the picked theme ('' means the default lime).
function parseUnlockedThemes(raw) {
  try {
    const arr = JSON.parse(String(raw || '[]'));
    return Array.isArray(arr) ? arr.map(String).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}
async function getXpProfile(username) {
  const user = await findUserByUsername(username);
  const potw = await getUserPotwXp(username);
  const lifetime = Number(potw.totalXp || 0);
  const purchased = Number(potw.purchasedXp || 0);
  const spent = user ? Number(user.xp_spent || 0) : 0;
  const unlocked = user ? parseUnlockedThemes(user.unlocked_themes) : [];
  const active = user && user.active_theme ? String(user.active_theme) : 'lime';
  return {
    username,
    lifetimeXp: lifetime,
    earnedXp: lifetime,
    purchasedXp: purchased,
    xpSpent: spent,
    spendableXp: Math.max(0, lifetime + purchased - spent),
    potwXp: Number(potw.potwXp || 0),
    trickXp: Number(potw.trickXp || 0),
    contestXp: Number(potw.contestXp || 0),
    cosmetics: await getXpCosmetics(username),
    unlockedThemes: unlocked,
    activeTheme: active,
    problemsCorrect: Number(potw.problemsCorrect || 0),
  };
}
// Deduct XP from the spendable balance, atomically: the UPDATE only
// applies when the balance covers the cost, so two simultaneous grants
// can never overspend. Returns true when the deduction happened.
async function spendXp(username, amount) {
  const cost = Math.max(0, Math.floor(Number(amount) || 0));
  if (cost <= 0) return true;
  const r = await run(
    `UPDATE users SET xp_spent = xp_spent + ?
     WHERE username = ? AND xp_spent + ? <= (
       (SELECT COALESCE(SUM(xp_earned), 0) FROM potw_submissions WHERE username = users.username)
       + (SELECT COALESCE(SUM(xp_earned), 0) FROM trick_submissions WHERE username = users.username)
       + (SELECT COALESCE(SUM(xp_earned), 0) FROM xp_awards WHERE username = users.username OR user_id = users.id)
     )`,
    [cost, username, cost]
  );
  return Number(r.rowsAffected || 0) > 0;
}
async function unlockThemeForUser(username, themeId) {
  const profile = await getXpProfile(username);
  if (profile.unlockedThemes.includes(themeId)) return profile;
  const next = [...profile.unlockedThemes, themeId];
  await run('UPDATE users SET unlocked_themes = ? WHERE username = ?', [JSON.stringify(next), username]);
  return getXpProfile(username);
}
// Self-serve theme color redeem: spend once, unlock, equip-ready.
// Already unlocked spends nothing. Insufficient XP unlocks nothing.
async function redeemThemeForUser(username, themeId, cost) {
  const profile = await getXpProfile(username);
  if (profile.unlockedThemes.includes(themeId)) {
    return { ok: true, alreadyOwned: true, profile };
  }
  if (!(await spendXp(username, cost))) {
    return { ok: false, insufficient: true, profile: await getXpProfile(username) };
  }
  await unlockThemeForUser(username, themeId);
  await recordXpGrant(username, 'theme', themeId, cost, 'self-serve');
  return { ok: true, alreadyOwned: false, profile: await getXpProfile(username) };
}
async function setActiveThemeForUser(username, themeId) {
  await run('UPDATE users SET active_theme = ? WHERE username = ?', [String(themeId || ''), username]);
  return getXpProfile(username);
}
async function recordXpGrant(username, kind, detail, xpSpent, note) {
  await run(
    'INSERT INTO xp_grants (username, kind, detail, xp_spent, note) VALUES (?, ?, ?, ?, ?)',
    [username, kind, String(detail || ''), Math.max(0, Math.floor(Number(xpSpent) || 0)), String(note || '')]
  );
  return getXpGrants(username);
}
async function getXpGrants(username) {
  return getAll(
    'SELECT id, username, kind, detail, xp_spent AS xpSpent, note, granted_at AS grantedAt FROM xp_grants WHERE username = ? ORDER BY granted_at ASC, id ASC',
    [username]
  );
}


// ---- Purchased XP and cosmetics (Dec 19, 2026) ----
// Purchased XP uses the xp_awards ledger with kind 'xp-purchase'.
// award_key and contest_key both carry the Stripe checkout session
// id, so a webhook retry can never credit the same payment twice.
// getUserPotwXp excludes purchases from lifetime earned XP/badges,
// while spendXp includes every xp_awards row in the spendable sum.
async function recordXpPurchase(user, dealId, xpAmount, stripeSessionId) {
  const sessionId = String(stripeSessionId || '').trim();
  if (!user || !sessionId) return { inserted: false };
  const info = await run(
    `INSERT OR IGNORE INTO xp_awards
       (award_key, user_id, username, kind, contest_key, division, place, xp_earned)
     VALUES (?, ?, ?, 'xp-purchase', ?, ?, NULL, ?)`,
    ['xp-purchase:' + sessionId, user.id, user.username, sessionId,
      String(dealId || ''), Math.max(0, Math.floor(Number(xpAmount) || 0))]
  );
  return { inserted: Number((info && (info.rowsAffected ?? info.changes)) || 0) > 0 };
}
async function hasXpPurchaseSession(username, stripeSessionId) {
  const row = await getOne(
    `SELECT id FROM xp_awards WHERE kind = 'xp-purchase' AND contest_key = ? AND username = ?`,
    [String(stripeSessionId || ''), username]
  );
  return !!row;
}
async function getXpCosmetics(username) {
  const rows = await getAll(
    `SELECT item_id AS itemId, category, equipped, xp_spent AS xpSpent,
            source, created_at AS createdAt
     FROM xp_cosmetics WHERE username = ? ORDER BY category ASC, item_id ASC`,
    [username]
  );
  const equipped = {};
  for (const row of rows) if (row.equipped) equipped[row.category] = row.itemId;
  return { owned: rows.map((r) => r.itemId), equipped, items: rows };
}
// Redeem one cosmetic. Ownership insert is the idempotency guard:
// a double click or retry sees alreadyOwned and spends nothing.
// If the atomic XP spend fails, the just-inserted ownership row is
// removed, so insufficient XP never leaves a free cosmetic behind.
async function redeemXpCosmetic(username, item, source) {
  const existing = await getOne(
    'SELECT item_id FROM xp_cosmetics WHERE username = ? AND item_id = ?',
    [username, item.id]
  );
  if (existing) return { ok: true, alreadyOwned: true, cosmetics: await getXpCosmetics(username) };
  const info = await run(
    `INSERT OR IGNORE INTO xp_cosmetics
       (username, item_id, category, equipped, xp_spent, source)
     VALUES (?, ?, ?, 0, ?, ?)`,
    [username, item.id, item.category, item.cost, source || 'self-serve']
  );
  if (!Number((info && (info.rowsAffected ?? info.changes)) || 0)) {
    return { ok: true, alreadyOwned: true, cosmetics: await getXpCosmetics(username) };
  }
  if (!(await spendXp(username, item.cost))) {
    await run('DELETE FROM xp_cosmetics WHERE username = ? AND item_id = ?', [username, item.id]);
    return { ok: false, insufficient: true, cosmetics: await getXpCosmetics(username) };
  }
  await recordXpGrant(username, 'cosmetic', item.id, item.cost, source || 'self-serve');
  return { ok: true, alreadyOwned: false, cosmetics: await getXpCosmetics(username) };
}
async function equipXpCosmetic(username, category, itemId) {
  if (itemId) {
    const owned = await getOne(
      'SELECT item_id FROM xp_cosmetics WHERE username = ? AND item_id = ? AND category = ?',
      [username, itemId, category]
    );
    if (!owned) return { ok: false, notOwned: true, cosmetics: await getXpCosmetics(username) };
  }
  await batch([
    { sql: 'UPDATE xp_cosmetics SET equipped = 0 WHERE username = ? AND category = ?', args: [username, category] },
    ...(itemId ? [{ sql: 'UPDATE xp_cosmetics SET equipped = 1 WHERE username = ? AND item_id = ? AND category = ?', args: [username, itemId, category] }] : []),
  ]);
  return { ok: true, cosmetics: await getXpCosmetics(username) };
}
async function refundXp(username, amount) {
  const refund = Math.max(0, Math.floor(Number(amount) || 0));
  if (!refund) return;
  await run(
    'UPDATE users SET xp_spent = MAX(0, xp_spent - ?) WHERE username = ?',
    [refund, username]
  );
}
// Open one mystery box for a server-chosen cosmetic item. The
// xp_mystery_boxes row is inserted first as the idempotency guard.
// Insufficient XP deletes that row and spends nothing. A duplicate
// refunds duplicateRefund XP by lowering xp_spent, so the net cost
// is cost - duplicateRefund. Purchased XP is spendable here; this
// never changes lifetime earned XP or badges.
async function openXpMysteryBox(username, item, rarity, cost, duplicateRefund, requestId) {
  const reqId = String(requestId || '').trim();
  const existing = await getOne(
    'SELECT item_id AS itemId, rarity, duplicate, xp_spent AS xpSpent, xp_refunded AS xpRefunded FROM xp_mystery_boxes WHERE username = ? AND request_id = ?',
    [username, reqId]
  );
  if (existing) {
    return { ok: true, alreadyOpened: true, itemId: existing.itemId, rarity: existing.rarity,
      duplicate: !!existing.duplicate, xpSpent: existing.xpSpent, xpRefunded: existing.xpRefunded,
      cosmetics: await getXpCosmetics(username) };
  }
  const info = await run(
    `INSERT OR IGNORE INTO xp_mystery_boxes
       (username, request_id, item_id, rarity, duplicate, xp_spent, xp_refunded)
     VALUES (?, ?, ?, ?, 0, ?, 0)`,
    [username, reqId, item.id, rarity, cost]
  );
  if (!Number((info && (info.rowsAffected ?? info.changes)) || 0)) {
    return openXpMysteryBox(username, item, rarity, cost, duplicateRefund, reqId);
  }
  if (!(await spendXp(username, cost))) {
    await run('DELETE FROM xp_mystery_boxes WHERE username = ? AND request_id = ?', [username, reqId]);
    return { ok: false, insufficient: true, cosmetics: await getXpCosmetics(username) };
  }
  const owned = await getOne(
    'SELECT item_id FROM xp_cosmetics WHERE username = ? AND item_id = ?',
    [username, item.id]
  );
  let duplicate = !!owned;
  let refunded = 0;
  if (!duplicate) {
    const inserted = await run(
      `INSERT OR IGNORE INTO xp_cosmetics
         (username, item_id, category, equipped, xp_spent, source)
       VALUES (?, ?, ?, 0, ?, 'mystery-box')`,
      [username, item.id, item.category, cost]
    );
    duplicate = !Number((inserted && (inserted.rowsAffected ?? inserted.changes)) || 0);
  }
  if (duplicate && duplicateRefund > 0) {
    refunded = Math.min(duplicateRefund, cost);
    await refundXp(username, refunded);
  }
  await run(
    'UPDATE xp_mystery_boxes SET duplicate = ?, xp_refunded = ? WHERE username = ? AND request_id = ?',
    [duplicate ? 1 : 0, refunded, username, reqId]
  );
  await recordXpGrant(username, 'mystery-box', item.id, cost - refunded,
    rarity + (duplicate ? ' duplicate, ' + refunded + ' XP back' : ''));
  return { ok: true, alreadyOpened: false, itemId: item.id, rarity, duplicate,
    xpSpent: cost, xpRefunded: refunded, cosmetics: await getXpCosmetics(username) };
}
async function getXpThemeVoteCounts(username, voteDay) {
  const rows = await getAll(
    `SELECT option_id AS optionId, COUNT(*) AS votes,
            SUM(CASE WHEN username = ? THEN 1 ELSE 0 END) AS myVotes
     FROM xp_theme_votes GROUP BY option_id`,
    [username || '']
  );
  const counts = {}; const mine = {};
  for (const r of rows) { counts[r.optionId] = Number(r.votes || 0); mine[r.optionId] = Number(r.myVotes || 0); }
  let today = null;
  if (username && voteDay) {
    today = await getOne(
      'SELECT option_id AS optionId, xp_spent AS xpSpent, vote_day AS voteDay FROM xp_theme_votes WHERE username = ? AND vote_day = ?',
      [username, voteDay]
    );
  }
  return { counts, mine, voteDay: voteDay || '', votedToday: !!today,
    todayOptionId: today ? today.optionId : '' };
}
async function castXpThemeVote(username, optionId, cost, requestId, voteDay) {
  const reqId = String(requestId || '').trim();
  const day = String(voteDay || '').trim();
  const existing = await getOne(
    'SELECT option_id AS optionId, xp_spent AS xpSpent, vote_day AS voteDay FROM xp_theme_votes WHERE username = ? AND request_id = ?',
    [username, reqId]
  );
  if (existing) return { ok: true, alreadyVoted: true, dailyLimit: existing.voteDay === day,
    optionId: existing.optionId, xpSpent: existing.xpSpent, voteDay: existing.voteDay };
  if (day) {
    const today = await getOne(
      'SELECT option_id AS optionId, xp_spent AS xpSpent FROM xp_theme_votes WHERE username = ? AND vote_day = ?',
      [username, day]
    );
    if (today) return { ok: false, dailyLimit: true, optionId: today.optionId, xpSpent: 0, voteDay: day };
  }
  const info = await run(
    'INSERT OR IGNORE INTO xp_theme_votes (username, request_id, option_id, xp_spent, vote_day) VALUES (?, ?, ?, ?, ?)',
    [username, reqId, optionId, cost, day || null]
  );
  if (!Number((info && (info.rowsAffected ?? info.changes)) || 0)) {
    return castXpThemeVote(username, optionId, cost, reqId, day);
  }
  if (!(await spendXp(username, cost))) {
    await run('DELETE FROM xp_theme_votes WHERE username = ? AND request_id = ?', [username, reqId]);
    return { ok: false, insufficient: true, voteDay: day };
  }
  await recordXpGrant(username, 'theme-vote', optionId, cost, 'Vote next theme');
  return { ok: true, alreadyVoted: false, optionId, xpSpent: cost, voteDay: day };
}
async function getSupportersWall() {
  return getAll(
    `SELECT c.username, u.grade, u.division
     FROM xp_cosmetics c JOIN users u ON u.username = c.username
     WHERE c.item_id = 'supporters-wall:prime-supporter' AND c.equipped = 1
     ORDER BY c.created_at ASC, c.username ASC`
  );
}


// ---- Shop bundles (Dec 19, 2026) ----
async function recordBundlePurchaseRow(username, bundleId, seasonKey, stripeSessionId) {
  const info = await run(
    `INSERT OR IGNORE INTO bundle_purchases (username, bundle_id, season_key, stripe_session_id)
     VALUES (?, ?, ?, ?)`,
    [username, bundleId, String(seasonKey || ''), String(stripeSessionId || '')]
  );
  return { inserted: Number((info && (info.rowsAffected ?? info.changes)) || 0) > 0 };
}
async function hasBundlePurchaseRow(username, bundleId, seasonKey) {
  const row = await getOne(
    'SELECT id FROM bundle_purchases WHERE username = ? AND bundle_id = ? AND season_key = ?',
    [username, bundleId, String(seasonKey || '')]
  );
  return !!row;
}
async function hasBundlePurchaseSession(username, stripeSessionId) {
  const row = await getOne(
    'SELECT id FROM bundle_purchases WHERE username = ? AND stripe_session_id = ?',
    [username, String(stripeSessionId || '')]
  );
  return !!row;
}
async function getBundlePurchaseBySession(stripeSessionId) {
  return (await getOne(
    `SELECT username, bundle_id AS bundleId, season_key AS seasonKey, grants_json AS grantsJson
     FROM bundle_purchases WHERE stripe_session_id = ?`,
    [String(stripeSessionId || '')]
  )) || null;
}
async function setBundleGrants(stripeSessionId, grantsJson) {
  await run('UPDATE bundle_purchases SET grants_json = ? WHERE stripe_session_id = ?',
    [String(grantsJson || ''), String(stripeSessionId || '')]);
}
async function getBundlePurchases(username) {
  return getAll(
    `SELECT bundle_id AS bundleId, season_key AS seasonKey,
            stripe_session_id AS stripeSessionId, created_at AS createdAt
     FROM bundle_purchases WHERE username = ? ORDER BY created_at ASC, id ASC`,
    [username]
  );
}
async function grantBundleCredit(username, kind, sourceSession, seq) {
  const info = await run(
    `INSERT OR IGNORE INTO bundle_credits (username, kind, source_session, seq)
     VALUES (?, ?, ?, ?)`,
    [username, kind, String(sourceSession || ''), Number(seq) || 1]
  );
  return { inserted: Number((info && (info.rowsAffected ?? info.changes)) || 0) > 0 };
}
async function getBundleCredits(username) {
  return getAll(
    `SELECT id, kind, status, detail, source_session AS sourceSession, seq,
            created_at AS createdAt, redeemed_at AS redeemedAt
     FROM bundle_credits WHERE username = ? ORDER BY created_at ASC, id ASC`,
    [username]
  );
}
async function countAvailableBundleCredits(username, kind) {
  const row = await getOne(
    "SELECT COUNT(*) AS n FROM bundle_credits WHERE username = ? AND kind = ? AND status = 'available'",
    [username, kind]
  );
  return Number((row && row.n) || 0);
}
async function redeemBundleCredit(username, kind, detail) {
  const row = await getOne(
    `SELECT id FROM bundle_credits
     WHERE username = ? AND kind = ? AND status = 'available'
     ORDER BY created_at ASC, id ASC LIMIT 1`,
    [username, kind]
  );
  if (!row) return { ok: false };
  const info = await run(
    `UPDATE bundle_credits SET status = 'redeemed', detail = ?, redeemed_at = datetime('now')
     WHERE id = ? AND status = 'available'`,
    [String(detail || ''), row.id]
  );
  return { ok: Number((info && (info.rowsAffected ?? info.changes)) || 0) > 0, id: row.id };
}
async function redeemBundleCreditById(username, creditId, detail) {
  const info = await run(
    `UPDATE bundle_credits SET status = 'redeemed', detail = ?, redeemed_at = datetime('now')
     WHERE id = ? AND username = ? AND status = 'available'`,
    [String(detail || ''), Number(creditId) || 0, username]
  );
  return { ok: Number((info && (info.rowsAffected ?? info.changes)) || 0) > 0, id: Number(creditId) || 0 };
}
// Refresh a mock purchase date so a bundle grant extends access
// (1 month single, 6 months division bundle) for tests already owned.
async function refreshMockPurchase(username, mockTestId, version) {
  await run(
    "UPDATE mock_purchases SET purchased_at = datetime('now') WHERE username = ? AND mock_test_id = ? AND version = ?",
    [username, mockTestId, version || getCurrentMockVersion()]
  );
}

// ---- Detailed Score Report purchases (contest $4.99 per report; Dec 2026) ----
// One purchase covers ONE test (one contest attempt or one mock
// attempt). report_key is 'contest-2027-02-27' or
// 'mock-d1-m1-2027-02-a42'. Recorded ONLY by the Stripe webhook.
// Mock reports are included free with the mock test and never need a
// row here; the contest flow is the only writer.
async function recordReportPurchase(signupId, username, reportKey, stripePaymentLink) {
  await run(
    `INSERT INTO report_purchases (signup_id, username, report_key, stripe_payment_link)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(username, report_key) DO UPDATE SET status = 'purchased', purchased_at = datetime('now')`,
    [signupId || null, username, reportKey, stripePaymentLink || '']
  );
  return findReportPurchase(username, reportKey);
}
async function findReportPurchase(username, reportKey) {
  return (await getOne('SELECT * FROM report_purchases WHERE username = ? AND report_key = ?', [username, reportKey])) || null;
}
async function hasReportPurchase(username, reportKey) {
  const row = await findReportPurchase(username, reportKey);
  return !!(row && row.status === 'purchased');
}

// Per-question answer times (first time each question was answered),
// recorded by the answers endpoints so score reports can show real
// per-question durations. Only sets timestamps for questions that do
// not have one yet; changing an answer does not move its timestamp.
async function updateSessionAnswerTimes(sessionId, timesJson) {
  await run('UPDATE test_sessions SET answer_times_json = ? WHERE id = ?', [timesJson, sessionId]);
}
async function updateMockSessionAnswerTimes(sessionId, timesJson) {
  await run('UPDATE mock_sessions SET answer_times_json = ? WHERE id = ?', [timesJson, sessionId]);
}

// All submitted contest sessions in one division (for report rank,
// percentile and division averages). answers_json is included so the
// per-topic division averages are computed from real answers.
async function getSubmittedContestSessions(division) {
  return getAll(
    `SELECT t.id, t.score, t.elapsed_seconds AS elapsedSeconds, t.answers_json AS answersJson
     FROM test_sessions t
     JOIN users s ON s.id = t.signup_id
     WHERE t.submitted_at IS NOT NULL
       AND (s.division = ? OR (s.division IS NULL AND
            CASE WHEN s.grade <= 6 THEN 'division-1' ELSE 'division-2' END = ?))`,
    [division, division]
  );
}
// All submitted sessions for one mock test + version (same purpose).
async function getSubmittedMockSessions(mockTestId, version) {
  return getAll(
    `SELECT id, username, score, elapsed_seconds AS elapsedSeconds, answers_json AS answersJson
     FROM mock_sessions WHERE mock_test_id = ? AND version = ? AND submitted_at IS NOT NULL`,
    [mockTestId, version]
  );
}

// ---- Prize funding donations and problem sponsors (Dec 11, 2026) ----
// Donations are written only by the verified Stripe webhook. The
// Stripe session id is unique, so a webhook retry records one row.
async function recordDonation({ stripeSessionId, kind, amountCents, currency, payerEmail, reference }) {
  await run(
    `INSERT INTO donations
       (stripe_session_id, kind, amount_cents, currency, payer_email, reference)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(stripe_session_id) DO NOTHING`,
    [
      stripeSessionId || null,
      String(kind || 'chip-in'),
      Number.isInteger(amountCents) ? amountCents : 0,
      String(currency || 'usd').toLowerCase(),
      String(payerEmail || ''),
      String(reference || ''),
    ]
  );
  if (!stripeSessionId) return null;
  return (await getOne('SELECT * FROM donations WHERE stripe_session_id = ?', [stripeSessionId])) || null;
}

async function getDonations() {
  return getAll('SELECT * FROM donations ORDER BY created_at DESC, id DESC');
}

// Pending sponsor claims hold a problem for 24 hours. Expiry is lazy:
// every public read, claim attempt, organizer read, and webhook mark
// first flips stale pending rows to expired.
async function expireProblemSponsorClaims() {
  await run(
    `UPDATE problem_sponsors
        SET status = 'expired'
      WHERE status = 'pending'
        AND datetime(created_at) <= datetime('now', '-24 hours')`
  );
}

async function getProblemSponsorClaims(contestKey) {
  await expireProblemSponsorClaims();
  if (contestKey) {
    return getAll(
      `SELECT * FROM problem_sponsors
        WHERE contest_key = ?
        ORDER BY division ASC, problem_number ASC, created_at ASC, id ASC`,
      [contestKey]
    );
  }
  return getAll(
    `SELECT * FROM problem_sponsors
      ORDER BY contest_key ASC, division ASC, problem_number ASC, created_at ASC, id ASC`
  );
}

async function findProblemSponsorClaim(id) {
  return (await getOne('SELECT * FROM problem_sponsors WHERE id = ?', [id])) || null;
}

async function findPendingProblemSponsorClaim(contestKey, division, problemNumber) {
  await expireProblemSponsorClaims();
  return (await getOne(
    `SELECT * FROM problem_sponsors
      WHERE contest_key = ? AND division = ? AND problem_number = ? AND status = 'pending'
      ORDER BY created_at ASC, id ASC LIMIT 1`,
    [contestKey, division, problemNumber]
  )) || null;
}

async function findPaidProblemSponsorClaim(contestKey, division, problemNumber) {
  return (await getOne(
    `SELECT * FROM problem_sponsors
      WHERE contest_key = ? AND division = ? AND problem_number = ? AND status = 'paid'
      ORDER BY paid_order ASC, paid_at ASC, id ASC LIMIT 1`,
    [contestKey, division, problemNumber]
  )) || null;
}

async function createProblemSponsorClaim(contestKey, division, problemNumber, displayName, email) {
  await expireProblemSponsorClaims();
  const result = await run(
    `INSERT INTO problem_sponsors (contest_key, division, problem_number, display_name, email)
     VALUES (?, ?, ?, ?, ?)`,
    [contestKey, division, problemNumber, displayName, email]
  );
  const id = Number(result && result.lastInsertRowid);
  return findProblemSponsorClaim(id);
}

// Mark one claim paid from a verified Stripe checkout. The first paid
// claim for a problem is the public sponsor. A later paid claim for
// the same problem, or a paid claim for a manually sponsored problem,
// stays paid but is flagged for the organizer. Nothing is refunded
// automatically. Replaying the same Stripe session is a no-op.
async function markProblemSponsorPaid(claimId, stripeSessionId, options) {
  const opts = options || {};
  await expireProblemSponsorClaims();
  const claim = await findProblemSponsorClaim(claimId);
  if (!claim) return { claim: null, outcome: 'missing' };
  if (claim.status === 'paid' && claim.stripe_session_id === stripeSessionId) {
    return { claim, outcome: 'already-paid' };
  }
  if (claim.status === 'paid') {
    await run(
      `UPDATE problem_sponsors
          SET needs_attention = 1,
              attention_note = 'Another Stripe checkout paid this already paid claim. Check Stripe before resolving.'
        WHERE id = ?`,
      [claim.id]
    );
    return { claim: await findProblemSponsorClaim(claim.id), outcome: 'duplicate-checkout' };
  }
  const firstPaid = await findPaidProblemSponsorClaim(claim.contest_key, claim.division, claim.problem_number);
  const notes = [];
  if (firstPaid && firstPaid.id !== claim.id) {
    notes.push('Another sponsor already paid for this problem. The first paid sponsor stays public. Contact this payer to move the sponsorship or refund it in Stripe.');
  }
  if (opts.manualTaken) {
    notes.push('This problem already has a manually recorded sponsor. The manual sponsor stays public. Contact this payer to move the sponsorship or refund it in Stripe.');
  }
  if (opts.amountMismatch) {
    notes.push('Stripe amount was not the expected $25. Check the payment in Stripe.');
  }
  await run(
    `UPDATE problem_sponsors
        SET status = 'paid',
            stripe_session_id = ?,
            paid_at = strftime('%Y-%m-%d %H:%M:%f', 'now'),
            paid_order = (SELECT COALESCE(MAX(paid_order), 0) + 1 FROM problem_sponsors),
            needs_attention = ?,
            attention_note = ?
      WHERE id = ?`,
    [stripeSessionId || null, notes.length ? 1 : 0, notes.join(' '), claim.id]
  );
  return {
    claim: await findProblemSponsorClaim(claim.id),
    outcome: notes.length ? 'paid-needs-attention' : 'paid',
  };
}

// ---- Sponsor the Problem of the Week claims (Dec 12, 2026) ----
// Mirrors the problem sponsor claim pattern above, keyed by the
// Monday week_start date instead of a contest problem. One paid
// sponsor per week covers both divisions.
async function expirePotwSponsorClaims() {
  await run(
    `UPDATE potw_sponsors
        SET status = 'expired'
      WHERE status = 'pending'
        AND datetime(created_at) <= datetime('now', '-24 hours')`
  );
}

async function getPotwSponsorClaims() {
  await expirePotwSponsorClaims();
  return getAll(
    `SELECT * FROM potw_sponsors
      ORDER BY week_start ASC, created_at ASC, id ASC`
  );
}

async function findPotwSponsorClaim(id) {
  return (await getOne('SELECT * FROM potw_sponsors WHERE id = ?', [id])) || null;
}

async function findPendingPotwSponsorClaim(weekStart) {
  await expirePotwSponsorClaims();
  return (await getOne(
    `SELECT * FROM potw_sponsors
      WHERE week_start = ? AND status = 'pending'
      ORDER BY created_at ASC, id ASC LIMIT 1`,
    [weekStart]
  )) || null;
}

async function findPaidPotwSponsorClaim(weekStart) {
  return (await getOne(
    `SELECT * FROM potw_sponsors
      WHERE week_start = ? AND status = 'paid'
      ORDER BY paid_order ASC, paid_at ASC, id ASC LIMIT 1`,
    [weekStart]
  )) || null;
}

async function createPotwSponsorClaim(weekStart, displayName, email) {
  await expirePotwSponsorClaims();
  const result = await run(
    `INSERT INTO potw_sponsors (week_start, display_name, email)
     VALUES (?, ?, ?)`,
    [weekStart, displayName, email]
  );
  const id = Number(result && result.lastInsertRowid);
  return findPotwSponsorClaim(id);
}

// Mark one Problem of the Week claim paid from a verified Stripe
// checkout. The first paid claim for a week is the public sponsor.
// A later paid claim for the same week stays paid but is flagged
// for the organizer. Nothing is refunded automatically. Replaying
// the same Stripe session is a no-op.
async function markPotwSponsorPaid(claimId, stripeSessionId, options) {
  const opts = options || {};
  await expirePotwSponsorClaims();
  const claim = await findPotwSponsorClaim(claimId);
  if (!claim) return { claim: null, outcome: 'missing' };
  if (claim.status === 'paid' && claim.stripe_session_id === stripeSessionId) {
    return { claim, outcome: 'already-paid' };
  }
  if (claim.status === 'paid') {
    await run(
      `UPDATE potw_sponsors
          SET needs_attention = 1,
              attention_note = 'Another Stripe checkout paid this already paid claim. Check Stripe before resolving.'
        WHERE id = ?`,
      [claim.id]
    );
    return { claim: await findPotwSponsorClaim(claim.id), outcome: 'duplicate-checkout' };
  }
  const firstPaid = await findPaidPotwSponsorClaim(claim.week_start);
  const notes = [];
  if (firstPaid && firstPaid.id !== claim.id) {
    notes.push('Another sponsor already paid for this week. The first paid sponsor stays public. Contact this payer to move the sponsorship or refund it in Stripe.');
  }
  if (opts.amountMismatch) {
    notes.push('Stripe amount was not the expected $50. Check the payment in Stripe.');
  }
  await run(
    `UPDATE potw_sponsors
        SET status = 'paid',
            stripe_session_id = ?,
            paid_at = strftime('%Y-%m-%d %H:%M:%f', 'now'),
            paid_order = (SELECT COALESCE(MAX(paid_order), 0) + 1 FROM potw_sponsors),
            needs_attention = ?,
            attention_note = ?
      WHERE id = ?`,
    [stripeSessionId || null, notes.length ? 1 : 0, notes.join(' '), claim.id]
  );
  return {
    claim: await findPotwSponsorClaim(claim.id),
    outcome: notes.length ? 'paid-needs-attention' : 'paid',
  };
}


async function updateSessionProblemTiming(sessionId, timingJson) {
  await run('UPDATE test_sessions SET problem_timing_json = ? WHERE id = ?', [timingJson, sessionId]);
}
async function updateMockSessionProblemTiming(sessionId, timingJson) {
  await run('UPDATE mock_sessions SET problem_timing_json = ? WHERE id = ?', [timingJson, sessionId]);
}
async function replaceScratchUploads(sessionId, userId, username, files) {
  await run('DELETE FROM scratch_uploads WHERE session_id = ?', [sessionId]);
  for (const f of files) {
    await run(`INSERT INTO scratch_uploads (session_id, user_id, username, file_name, mime_type, byte_size, data_base64)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, [sessionId, userId, username, f.name, f.type, f.size, f.dataBase64]);
  }
  await run("UPDATE test_sessions SET scratch_review_status = 'pending' WHERE id = ?", [sessionId]);
  return getScratchUploadMeta(sessionId);
}
async function getScratchUploadMeta(sessionId) {
  return getAll(`SELECT id, file_name AS fileName, mime_type AS mimeType, byte_size AS byteSize, uploaded_at AS uploadedAt
    FROM scratch_uploads WHERE session_id = ? ORDER BY id ASC`, [sessionId]);
}
async function getScratchUploadFile(id) {
  return (await getOne('SELECT * FROM scratch_uploads WHERE id = ?', [id])) || null;
}
async function getScratchReviewQueue() {
  return getAll(`SELECT t.id AS sessionId, t.score, t.correct_count AS correctCount, t.wrong_count AS wrongCount,
      t.blank_count AS blankCount, t.answered_count AS answeredCount, t.elapsed_seconds AS elapsedSeconds,
      t.submitted_at AS submittedAt, t.scratch_deadline_at AS scratchDeadlineAt,
      t.scratch_review_status AS scratchReviewStatus, t.scratch_review_note AS scratchReviewNote,
      t.problem_timing_json AS problemTimingJson, t.prize_disqualified AS prizeDisqualified,
      u.id AS userId, u.username, u.student_name AS studentName, u.grade, u.division,
      COUNT(su.id) AS uploadCount
    FROM test_sessions t JOIN users u ON u.id = t.signup_id
    LEFT JOIN scratch_uploads su ON su.session_id = t.id
    WHERE t.submitted_at IS NOT NULL
    GROUP BY t.id ORDER BY t.score DESC, t.elapsed_seconds ASC`);
}
async function reviewScratch(sessionId, status, note) {
  await run('UPDATE test_sessions SET scratch_review_status = ?, scratch_review_note = ? WHERE id = ?',
    [status, note || '', sessionId]);
  return getOne('SELECT * FROM test_sessions WHERE id = ?', [sessionId]);
}
async function getRaffleCandidates() {
  return getAll(`SELECT t.id AS sessionId, t.answered_count AS answeredCount, t.score,
      t.start_ip_hash AS startIpHash, t.submit_ip_hash AS submitIpHash,
      u.id AS userId, u.username, u.grade, u.division, u.parent_email AS parentEmail
    FROM test_sessions t JOIN users u ON u.id = t.signup_id
    WHERE t.submitted_at IS NOT NULL AND t.prize_disqualified = 0
    ORDER BY t.submitted_at ASC, t.id ASC`);
}

// ---- sessions (used by the express-session store) ----
async function getSession(sid) {
  const row = await getOne('SELECT sess FROM sessions WHERE sid = ? AND expired > ?', [sid, Date.now()]);
  return row ? row.sess : null;
}
async function setSession(sid, sessJson, expiredMs) {
  await run(
    `INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)
     ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired`,
    [sid, sessJson, expiredMs]
  );
}
async function touchSession(sid, expiredMs) {
  await run('UPDATE sessions SET expired = ? WHERE sid = ?', [expiredMs, sid]);
}
async function destroySession(sid) {
  await run('DELETE FROM sessions WHERE sid = ?', [sid]);
}
async function clearExpiredSessions() {
  await run('DELETE FROM sessions WHERE expired <= ?', [Date.now()]);
}

module.exports = {
  ensureReady,
  isReady,
  getClient,
  describeBackend,
  getOne,
  getAll,
  run,
  batch,
  getSetting,
  setSetting,
  getContestKey,
  DIVISIONS,
  BUNDLES,
  isBundleId,
  bundleForId,
  bundleIdForDivision,
  bundleIdsForDivision,
  hasBundleIdPurchase,
  hasBundleIdPurchaseVersion,
  BUNDLE_PRICE_CENTS,
  divisionForGrade,
  divisionGrades,
  createUser,
  createParentAccount, findParentByEmail, findParentById, setParentConfirmed,
  linkChildProfile, listChildProfiles, childBelongsToParent,
  createConnectCode, consumeConnectCode, createAppSession,
  findAppSessionByAccess, findAppSessionByRefresh, rotateAppSession,
  revokeAppSession, revokeAllAppSessions, listAppSessions,
  getAppProgress, saveAppProgress, recordSyncEvent, awardAppXp,
  findUserById,
  findUserByUsername,
  registerForContest,
  awardContestPlacementXp,
  getXpAwards,
  XP_REGISTRATION_AWARD,
  XP_PLACEMENT_AWARDS,
  loadPotwPuzzleYearSeed,
  isRegisteredForContest,
  getContestEntries,
  countEntriesByGrade,
  countEntriesByDivision,
  removeFromContest,
  deleteUserAccount,
  setGradeVerified,
  setAuditFlagged,
  getEntryVerification,
  createEmailToken,
  consumeEmailToken,
  upsertReminder,
  getActiveReminders,
  getRegisteredParentEmails,
  getContestEmailStudents,
  isContestEmailSuppressed,
  getReminderStats,
  reminderAlreadySent,
  markReminderSent,
  createReminderUnsubscribeToken,
  unsubscribeReminder,
  setParentEmailConfirmed,
  setPasswordHash,
  findUserByParentEmail,
  findUsersByParentEmail,
  countProblems,
  getProblemsByDivision,
  getAllProblems,
  upsertProblem,
  deleteProblem,
  getCurrentMockVersion,
  SPECIAL_MOCK_VERSION,
  specialMockIdForDivision,
  isSpecialMockId,
  insertSpecialMockTest,
  insertSpecialMockProblem,
  applySpecialCorrection20261217,
  applySpecialDiagramWorking20261218,
  applySpecialDiagram20261221,
  applySpecialD1WorkingSteps20261218,
  applySpecialHints20261218,
  grantSpecialMock,
  GRANT_CURRENT_MOCK_VERSION_TO_ALL_OWNERS,
  versionLabel,
  versionMonth,
  DEFAULT_MOCK_VERSION,
  countMockTests,
  upsertMockTest,
  upsertMockProblem,
  getAllMockTests,
  findMockTest,
  getMockProblems,
  findMockPurchase,
  getMockPurchasesByUsername,
  recordMockPurchase,
  recordBundlePurchase,
  findShopPurchase,
  hasShopPurchase,
  getShopPurchasesByUsername,
  recordShopPurchase,
  recordShopBundlePurchase,
  hasBundlePurchase,
  hasBundlePurchaseVersion,
  mockAccessExpiry,
  mockAccessExpiryForVersion,
  mockBundleExpiry,
  mockBundleExpiryForVersion,
  mockPurchaseVersion,
  getOwnedMockVersions,
  getOwnedBundleVersions,
  ownsMockTest,
  ownsMockTestVersion,
  getOwnedMockTestIds,
  findMockSession,
  findMockSessionById,
  createMockSession,
  updateMockSessionAnswers,
  updateMockSessionAnswersAndFlags,
  updateMockSessionAutosave,
  submitMockSession,
  getMockAttempts,
  saveScratch,
  getScratchForSession,
  deleteScratchForSession,
  recordReportPurchase,
  findReportPurchase,
  hasReportPurchase,
  updateSessionAnswerTimes,
  updateMockSessionAnswerTimes,
  updateSessionProblemTiming,
  updateMockSessionProblemTiming,
  replaceScratchUploads,
  getScratchUploadMeta,
  getScratchUploadFile,
  getScratchReviewQueue,
  reviewScratch,
  getRaffleCandidates,
  getSubmittedContestSessions,
  getSubmittedMockSessions,
  findSessionBySignup,
  createTestSession,
  updateSessionAnswers,
  updateSessionAnswersAndFlags,
  updateSessionAutosave,
  submitSession,
  recomputeSessionDisqualification,
  getCheatFlags,
  getStudentFlags,
  reviewCheatEvent,
  submitCheatAppeal,
  setAccommodation,
  countCheatEvents,
  logCheatEvent,
  getPotwProblemForWeek,
  getPotwProblemsForWeek,
  getLatestPotwWeekStart,
  insertPotwProblem,
  getPotwProblemById,
  insertPotwSubmission,
  getPotwSubmission,
  getUserPotwXp,
  getTrickSubmission,
  insertTrickSubmission,
  updateTrickSubmissionClaim,
  createTrickAttempt,
  getTrickAttempt,
  completeTrickAttempt,
  getTrickStats,
  getXpProfile,
  spendXp,
  unlockThemeForUser,
  redeemThemeForUser,
  setActiveThemeForUser,
  recordXpGrant,
  getXpGrants,
  recordXpPurchase,
  hasXpPurchaseSession,
  getXpCosmetics,
  redeemXpCosmetic,
  equipXpCosmetic,
  openXpMysteryBox,
  castXpThemeVote,
  getXpThemeVoteCounts,
  getSupportersWall,
  recordBundlePurchaseRow,
  hasBundlePurchaseRow,
  hasBundlePurchaseSession,
  getBundlePurchaseBySession,
  setBundleGrants,
  getBundlePurchases,
  grantBundleCredit,
  getBundleCredits,
  countAvailableBundleCredits,
  redeemBundleCredit,
  redeemBundleCreditById,
  refreshMockPurchase,
  recordDonation,
  getDonations,
  expireProblemSponsorClaims,
  getProblemSponsorClaims,
  findProblemSponsorClaim,
  findPendingProblemSponsorClaim,
  findPaidProblemSponsorClaim,
  createProblemSponsorClaim,
  markProblemSponsorPaid,
  expirePotwSponsorClaims,
  getPotwSponsorClaims,
  findPotwSponsorClaim,
  findPendingPotwSponsorClaim,
  findPaidPotwSponsorClaim,
  createPotwSponsorClaim,
  markPotwSponsorPaid,
  getSession,
  setSession,
  touchSession,
  destroySession,
  clearExpiredSessions,
};
