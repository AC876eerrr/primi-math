// rollover.js — CLI that runs the automatic rollover check once and prints
// what it did. Used by a daily cron job as a backstop (the server also runs
// the same check at the start of GET /api/settings and in
// POST /api/cron/rollover).
// Usage: npm run rollover   (or: node scripts/rollover.js)
// Safe to run any time: when today has not passed the current contest date
// it changes nothing.
const db = require('../db');
const schedule = require('../schedule');

async function runRollover(todayStr) {
  const today = todayStr || schedule.today();
  const oldKey = await db.getContestKey();
  if (today <= oldKey) {
    return { rolledOver: false, contestDate: oldKey, today };
  }
  const newKey = schedule.contestDatesAfter(oldKey, 1)[0];
  if (!newKey) throw new Error(`No next contest date after ${oldKey}.`);
  await db.batch([
    { sql: 'DELETE FROM problems', args: [] },
    { sql: 'DELETE FROM cheat_events', args: [] },
    { sql: 'DELETE FROM test_sessions', args: [] },
    { sql: 'DELETE FROM signups', args: [] },
    { sql: "UPDATE settings SET value = '' WHERE key = 'announcement'", args: [] },
    { sql: "UPDATE settings SET value = '0' WHERE key = 'results_published'", args: [] },
    { sql: 'UPDATE settings SET value = ? WHERE key = \'contest_key\'', args: [newKey] },
  ]);
  console.log(`Rollover: ${oldKey} -> ${newKey}`);
  return { rolledOver: true, contestDate: newKey, previousContestDate: oldKey, today };
}

async function main() {
  await db.ensureReady();
  const result = await runRollover();
  if (result.rolledOver) {
    console.log(`Rolled over to contest ${result.contestDate}. Problems, signups, sessions and cheat events were wiped.`);
    console.log('Load next month\'s problems with: node scripts/load-problems.js data/problems-YYYY-MM.json');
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

module.exports = { runRollover };
