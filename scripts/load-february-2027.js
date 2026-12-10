// load-february-2027.js — replace the February 2027 contest problems
// (currently the January set Anderson edited himself) with the new Set 1
// from the Dec 4 PDFs (Division1_AMC8_Sets.pdf + Division2_AMC10-AIME_Sets.pdf).
// Data file data/problems-2027-02.json is the v2 build (Dec 4): Division 1
// Set 1 is Anderson's own D1 set with 9 plain problems rewritten; Division 2
// Set 1 is identical to the Dec 3 Set 1. Verified 240/240 per division;
// see hidden_files/contest-problem-sets-verification-v2.md.
//
// DO NOT RUN THIS without Anderson's go-ahead in the morning. It
// OVERWRITES the live problems table (the current February set is his own
// edited set). A backup of the current set is saved first, to
// ~/workspace/goals/prime-time-math/hidden_files/ (it already exists as
// february-2027-contest-BACKUP-before-set1-replacement.json, taken Dec 3),
// and this script writes a fresh backup too before it loads anything.
//
// Usage (from ~/workspace/prime-time-math/):
//   node scripts/load-february-2027.js            (dry run: shows what would change, loads nothing)
//   node scripts/load-february-2027.js --apply    (backs up, then loads data/problems-2027-02.json)
//
// After the load, the February contest is Set 1 (Division 1 + Division 2,
// 15 problems each, with diagrams). The mock catalog is NOT switched by
// this script: the 2027-02 mocks (Sets 2-11) go live by setting
// data/mock-tests/current-version.json to "2027-02" (a separate decision).
// Note: the Dec 3 note about needing new Stripe links for mock tests 11-15
// does not apply here — the 2027-02 catalog reuses the existing 10-tests-
// per-division format and the 20 payment links still fit.
//
// Requires the same DB env as server.js (DB_PATH / Turso vars).
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { loadProblemData } = require('./seed-problems');

const APPLY = process.argv.includes('--apply');
const FEB_FILE = path.join(__dirname, '..', 'data', 'problems-2027-02.json');
const BACKUP_DIR = path.join(__dirname, '..', '..', 'goals', 'prime-time-math', 'hidden_files');

async function main() {
  await db.ensureReady();
  const current = await db.getAllProblems();
  const data = JSON.parse(fs.readFileSync(FEB_FILE, 'utf8'));
  const incoming = [];
  for (const division of ['division-1', 'division-2']) {
    for (const p of data.divisions[division].problems) {
      incoming.push({ division, problemNumber: p.problemNumber, prompt: p.prompt, options: p.options, correctAnswer: p.correctAnswer, diagram: p.diagram || '', workingDiagram: p.workingDiagram || '', working: p.working || '' });
    }
  }
  console.log(`Current problems table: ${current.length} problems.`);
  console.log(`Incoming February 2027 set: ${incoming.length} problems (15 per division), contest ${data.contestDate}.`);
  console.log(`Diagrams in incoming set: ${incoming.filter((p) => p.diagram).length} (Division 1: ${incoming.filter((p) => p.division === 'division-1' && p.diagram).length}, Division 2: ${incoming.filter((p) => p.division === 'division-2' && p.diagram).length}).`);
  console.log(`Working diagrams in incoming set: ${incoming.filter((p) => p.workingDiagram).length} (Division 1: ${incoming.filter((p) => p.division === 'division-1' && p.workingDiagram).length}, Division 2: ${incoming.filter((p) => p.division === 'division-2' && p.workingDiagram).length}).`);
  if (!APPLY) {
    console.log('DRY RUN — nothing was changed. Re-run with --apply to back up and load.');
    return;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(BACKUP_DIR, `february-2027-contest-BACKUP-${stamp}.json`);
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.writeFileSync(backupPath, JSON.stringify({ backedUpAt: new Date().toISOString(), contestDate: await db.getContestKey(), problems: current }, null, 2));
  console.log(`Backed up the current set to ${backupPath}`);
  const result = await loadProblemData(data);
  console.log(`Loaded ${result.loaded} problems for contest ${result.contestDate}.`);
  console.log('Done. Verify with: node scripts/seed-problems.js --help (or check the organizer panel).');
}

main().catch((e) => {
  console.error('Load failed:', e.message);
  process.exit(1);
});
