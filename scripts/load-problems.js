// load-problems.js — load a monthly problem file into the problems table.
// Usage: node scripts/load-problems.js <path-to-json>
// The file must be in the SAME format as data/problems-2027-01.json:
//   {"contestDate": "YYYY-MM-DD",
//    "divisions": {"division-1": {"grades": [3,4,5], "problems": [15]},
//                  "division-2": {"grades": [6,7,8], "problems": [15]}}}
// (30 problems total, 15 per division.)
// This REPLACES the problems table entirely and sets contest_key to the
// file's contestDate. This is how fresh problems get in each month.
// (Problems are never auto-generated — they always come from a file the
// organizer provides, or from the organizer problem editor.)
const fs = require('fs');
const db = require('../db');
const { validateProblemFile, flattenProblemFile } = require('./seed-problems');

async function loadProblemsFile(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  const check = validateProblemFile(data);
  if (!check.ok) throw new Error(check.error);
  await db.batch([
    { sql: 'DELETE FROM problems', args: [] },
  ]);
  for (const p of flattenProblemFile(data)) {
    await db.upsertProblem(p.division, p.problemNumber, p.prompt, p.options, p.correctAnswer, p.diagram || '', p.workingDiagram || '', p.working || '');
  }
  await db.setSetting('contest_key', data.contestDate);
  return { loaded: 30, contestDate: data.contestDate };
}

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node scripts/load-problems.js <path-to-json>');
    process.exit(1);
  }
  await db.ensureReady();
  const result = await loadProblemsFile(file);
  console.log(`Loaded ${result.loaded} problems for contest ${result.contestDate} from ${file}.`);
  console.log(`contest_key is now ${result.contestDate}.`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Load failed:', e.message);
    process.exit(1);
  });
}

module.exports = { loadProblemsFile };
