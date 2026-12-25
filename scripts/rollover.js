// rollover.js — CLI that runs the automatic rollover check once and prints
// what it did. Used by a daily cron job as a backstop (the server also runs
// the same check at the start of GET /api/settings and in
// POST /api/cron/rollover).
// Usage: npm run rollover   (or: node scripts/rollover.js)
// Safe to run any time: when today has not passed the current contest date
// it changes nothing.
//
// What rollover wipes (Nov 30, 2026): ONLY the per-contest data —
// problems, cheat_events, test_sessions, contest_entries (the roster),
// and the per-problem contest scratch saved under those sessions.
// It NEVER touches users (permanent accounts) or mock_purchases /
// mock_sessions / mock scratch, so a student keeps their login and every mock test
// they paid for across contests. The organizer "Start the next contest"
// button runs the same wipe via advanceContest().
const db = require('../db');
const schedule = require('../schedule');

// Advance to the next contest date, wiping only the per-month data.
// Used by runRollover (when the date has passed) and by the organizer
// reset endpoint (which advances on demand).
async function advanceContest() {
  const oldKey = await db.getContestKey();
  const newKey = schedule.contestDatesAfter(oldKey, 1)[0];
  if (!newKey) throw new Error(`No next contest date after ${oldKey}.`);
  await db.batch([
    { sql: 'DELETE FROM problems', args: [] },
    { sql: 'DELETE FROM cheat_events', args: [] },
    { sql: 'DELETE FROM scratch_uploads', args: [] },
    { sql: 'DELETE FROM test_sessions', args: [] },
    // Per-problem contest scratch lives under the contest session, so
    // it goes with the session (Dec 9, 2026, family review item A).
    // Mock scratch is kept: mock sessions survive rollover.
    { sql: "DELETE FROM test_scratch WHERE kind = 'contest'", args: [] },
    { sql: 'DELETE FROM contest_entries', args: [] },
    { sql: "UPDATE settings SET value = '' WHERE key IN ('announcement', 'pinned_announcement', 'solutions_url', 'hardest_problem_url')", args: [] },
    { sql: "UPDATE settings SET value = '0' WHERE key = 'results_published'", args: [] },
    // Contest reminders: subscribers stay subscribed, but the per-type
    // sent-at flags reset so each reminder type can be sent once for
    // the new contest cycle (Dec 7, 2026).
    { sql: 'UPDATE contest_reminders SET reg_reminder_sent_at = NULL, contest_week_reminder_sent_at = NULL, results_email_sent_at = NULL, contest_day_email_sent_at = NULL, prize_winner_email_sent_at = NULL, certificate_email_sent_at = NULL', args: [] },
    { sql: 'UPDATE settings SET value = ? WHERE key = \'contest_key\'', args: [newKey] },
  ]);
  console.log(`Rollover: ${oldKey} -> ${newKey}`);
  return { rolledOver: true, contestDate: newKey, previousContestDate: oldKey };
}

async function runRollover(todayStr) {
  const today = todayStr || schedule.today();
  const oldKey = await db.getContestKey();
  // Keep sessions, scratch uploads, and results through the Friday
  // results and solutions release. Wiping the day after the contest
  // would destroy prize review evidence before Anderson can use it.
  if (today <= schedule.resultsFriday(oldKey)) {
    return { rolledOver: false, contestDate: oldKey, today, resultsFriday: schedule.resultsFriday(oldKey) };
  }
  const result = await advanceContest();
  return { ...result, today };
}

async function main() {
  await db.ensureReady();
  const result = await runRollover();
  if (result.rolledOver) {
    console.log(`Rolled over to contest ${result.contestDate}. Problems, contest entries, sessions and cheat events were wiped.`);
    console.log('Accounts and mock purchases were kept.');
    console.log('Load next contest\'s problems with: node scripts/load-problems.js data/problems-YYYY-MM.json');
  } else {
    console.log(`No rollover needed. Current contest is ${result.contestDate} (today ${result.today}).`);
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Rollover failed:', e.message);
    process.exit(1);
  });
}

module.exports = { runRollover, advanceContest };
