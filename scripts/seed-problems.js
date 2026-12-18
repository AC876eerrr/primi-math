// seed-problems.js — load data/problems-2027-01.json (the January 2027
// contest) into the problems table.
// Usage: npm run seed   (or: node scripts/seed-problems.js)
// Replaces the problems table (30 problems: 15 per division) — safe to
// run more than once. Also exports validateProblemFile / loadProblemData
// for server.js boot seeding and for scripts/load-problems.js.
//
// File format (Nov 29, 2026 — two divisions, NOT per grade):
//   {"contestDate": "2027-01-16",
//    "divisions": {
//      "division-1": {"grades": [4,5,6], "problems": [15 entries]},
//      "division-2": {"grades": [7,8], "problems": [15 entries]}}}
// Each problem: {problemNumber 1-15, prompt, options[5], correctAnswer,
// working}. Geometry workings may also carry a workingDiagram (an SVG
// string) rendered under the working in reviews and score reports.
// Notation is real Unicode superscripts/subscripts, never
// caret form (2⁵ not 2^5). Problem text is never changed here.
const fs = require('fs');
const path = require('path');
const db = require('../db');

const DEFAULT_FILE = path.join(__dirname, '..', 'data', 'problems-2027-01.json');
const DIVISION_IDS = ['division-1', 'division-2'];
const DIVISION_GRADES = { 'division-1': [4, 5, 6], 'division-2': [7, 8] };

// Validate a parsed problem file. Returns { ok, error } — error is a human
// message when invalid. Rules: 30 problems, exactly 15 per division,
// problemNumber 1-15 unique per division, prompt non-empty, 5 options target, 4 or 5 accepted during transition
// each, correctAnswer one of the options, grades match the division.
function validateProblemFile(data) {
  if (!data || typeof data !== 'object') return { ok: false, error: 'Problem file is not a JSON object.' };
  if (!data.contestDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(data.contestDate))) {
    return { ok: false, error: 'Problem file is missing a valid contestDate (YYYY-MM-DD).' };
  }
  if (!data.divisions || typeof data.divisions !== 'object' || Array.isArray(data.divisions)) {
    return { ok: false, error: 'Problem file is missing a divisions object (division-1 / division-2).' };
  }
  const ids = Object.keys(data.divisions).sort();
  if (ids.length !== 2 || ids[0] !== 'division-1' || ids[1] !== 'division-2') {
    return { ok: false, error: `Expected divisions division-1 and division-2, found ${ids.join(', ') || 'none'}.` };
  }
  let total = 0;
  for (const division of DIVISION_IDS) {
    const block = data.divisions[division];
    if (!block || typeof block !== 'object') return { ok: false, error: `${division} is not an object.` };
    const grades = JSON.stringify(block.grades || null);
    if (grades !== JSON.stringify(DIVISION_GRADES[division])) {
      return { ok: false, error: `${division} must list grades ${JSON.stringify(DIVISION_GRADES[division])}, found ${grades}.` };
    }
    if (!Array.isArray(block.problems) || block.problems.length !== 15) {
      return { ok: false, error: `${division}: expected 15 problems, found ${(block.problems || []).length}.` };
    }
    const seen = new Set();
    for (const p of block.problems) {
      if (!p || typeof p !== 'object') return { ok: false, error: `${division}: a problem entry is not an object.` };
      const num = Number(p.problemNumber);
      if (!Number.isInteger(num) || num < 1 || num > 15) {
        return { ok: false, error: `Invalid problemNumber in ${division}: ${JSON.stringify(p.problemNumber)}.` };
      }
      if (seen.has(num)) return { ok: false, error: `Duplicate problem: ${division} number ${num}.` };
      seen.add(num);
      if (!p.prompt || typeof p.prompt !== 'string' || !p.prompt.trim()) {
        return { ok: false, error: `${division} problem ${num} has an empty prompt.` };
      }
      if (!Array.isArray(p.options) || [4,5].includes(p.options.length) === false) {
        return { ok: false, error: `${division} problem ${num} must have 4 or 5 options during transition, target 5 real options.` };
      }
      for (const o of p.options) {
        if (typeof o !== 'string' || !o.trim()) {
          return { ok: false, error: `${division} problem ${num} has an empty option.` };
        }
      }
      if (new Set(p.options.map((o) => String(o).trim())).size !== p.options.length) {
        return { ok: false, error: `${division} problem ${num} has duplicate options.` };
      }
      if (typeof p.working !== 'string' || !p.working.trim()) {
        return { ok: false, error: `${division} problem ${num} is missing a working.` };
      }
      if (!p.options.includes(p.correctAnswer)) {
        return { ok: false, error: `${division} problem ${num}: correctAnswer is not one of the options.` };
      }
      total++;
    }
  }
  if (total !== 30) return { ok: false, error: `Expected 30 problems, found ${total}.` };
  return { ok: true };
}

// Flatten a validated file to [{division, ...problem}] in division order.
function flattenProblemFile(data) {
  const out = [];
  for (const division of DIVISION_IDS) {
    for (const p of data.divisions[division].problems) {
      out.push({ division, ...p });
    }
  }
  return out;
}

// Replace the problems table with a validated file. Does NOT touch
// settings or any other table.
async function loadProblemData(data) {
  const check = validateProblemFile(data);
  if (!check.ok) throw new Error(check.error);
  await db.run('DELETE FROM problems', []);
  for (const p of flattenProblemFile(data)) {
    await db.upsertProblem(p.division, p.problemNumber, p.prompt, p.options, p.correctAnswer, p.diagram || '', p.workingDiagram || '', p.working || '');
  }
  return { loaded: 30, contestDate: data.contestDate };
}

async function main() {
  const file = process.argv[2] || DEFAULT_FILE;
  await db.ensureReady();
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  const result = await loadProblemData(data);
  console.log(`Seeded ${result.loaded} problems for contest ${result.contestDate} from ${file} (15 per division, 2 divisions).`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Seed failed:', e.message);
    process.exit(1);
  });
}

module.exports = { validateProblemFile, loadProblemData, flattenProblemFile, DEFAULT_FILE, DIVISION_IDS, DIVISION_GRADES };
