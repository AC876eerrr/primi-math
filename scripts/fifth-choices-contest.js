#!/usr/bin/env node
/*
 * Guarded February contest fifth-choice export/update.
 *
 * Contest problems live in Turso; repo problem files are stale and must
 * never be reloaded. This script is dry-run by default, never imports
 * db.js (ensureReady writes), and only ever updates options_json and
 * correct_answer. It prints counts and hashes only, never problem text.
 *
 * Export:
 *   TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... \
 *     node scripts/fifth-choices-contest.js --export --expect-db prime-time-math \
 *       --out-dir ~/workspace/goals/prime-time-math/hidden_files/fifth-choices-2026-12-14
 * Dry run / apply:
 *   ... --input fifth-choices-input.json --manifest contest-export-....manifest.json
 *   ... --input ... --manifest ... --apply --expect-export-hash <hash>
 * Rollback:
 *   ... --rollback --backup-table problems_backup_fifth_20261214_<hash8> --manifest ... --expect-export-hash <hash>
 * Local rehearsal: --local-file /tmp/copy.db --expect-db local
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@libsql/client');

const COLS = ['division', 'problem_number', 'prompt', 'options_json', 'correct_answer', 'working', 'diagram', 'working_diagram'];
const EXPECTED_CONTEST_KEY = '2027-02-27';

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
function has(name) { return process.argv.includes(name); }
function sha(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}
function rowHashes(row) {
  return {
    immutable_hash: sha({ prompt: row.prompt, working: row.working, diagram: row.diagram, working_diagram: row.working_diagram }),
    options_hash: sha(String(row.options_json)),
    full_row_hash: sha(Object.fromEntries(COLS.map((c) => [c, row[c]]))),
  };
}
function parseOptions(row) {
  let options;
  try { options = JSON.parse(row.options_json); } catch (_) { throw new Error(`options_json is not JSON for ${row.division} #${row.problem_number}`); }
  if (!Array.isArray(options) || options.some((o) => typeof o !== 'string' || !o.trim())) {
    throw new Error(`Invalid options for ${row.division} #${row.problem_number}`);
  }
  if (new Set(options).size !== options.length) throw new Error(`Duplicate option value for ${row.division} #${row.problem_number}`);
  if (options.filter((o) => o === row.correct_answer).length !== 1) {
    throw new Error(`Correct answer must occur exactly once for ${row.division} #${row.problem_number}`);
  }
  return options;
}
function validateRows(rows) {
  if (rows.length !== 30) throw new Error(`Expected 30 contest rows, found ${rows.length}`);
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.division}:${row.problem_number}`;
    if (seen.has(key)) throw new Error(`Duplicate row ${key}`);
    seen.add(key);
    if (!['division-1', 'division-2'].includes(row.division)) throw new Error(`Unexpected division ${row.division}`);
    if (!Number.isInteger(Number(row.problem_number)) || row.problem_number < 1 || row.problem_number > 15) throw new Error(`Bad problem number ${key}`);
    if (!String(row.prompt || '').trim()) throw new Error(`Empty prompt ${key}`);
    parseOptions(row);
  }
  for (const division of ['division-1', 'division-2']) {
    if (rows.filter((r) => r.division === division).length !== 15) throw new Error(`Expected 15 rows for ${division}`);
  }
}
function manifestFor(rows, database, contestKey) {
  const entries = rows.map((row) => {
    const options = parseOptions(row);
    return {
      division: row.division,
      problem_number: Number(row.problem_number),
      option_count: options.length,
      correct_position: options.indexOf(row.correct_answer),
      ...rowHashes(row),
    };
  });
  return {
    database,
    contestKey,
    rowCount: rows.length,
    optionCounts: entries.reduce((acc, e) => { acc[e.option_count] = (acc[e.option_count] || 0) + 1; return acc; }, {}),
    export_hash: sha(entries.map((e) => e.full_row_hash)),
    rows: entries,
  };
}
function makeClient() {
  const localFile = arg('--local-file');
  const expectDb = arg('--expect-db');
  if (!expectDb) throw new Error('--expect-db is required (prime-time-math, primi-math-test, or local)');
  if (localFile) {
    if (expectDb !== 'local') throw new Error('--local-file requires --expect-db local');
    return { client: createClient({ url: `file:${path.resolve(localFile)}` }), database: 'local' };
  }
  const url = (process.env.TURSO_DATABASE_URL || '').trim();
  const authToken = (process.env.TURSO_AUTH_TOKEN || '').trim();
  if (!url || !authToken) throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must be injected via environment');
  const host = new URL(url.replace(/^libsql:/, 'https:')).hostname;
  if (!host.startsWith(`${expectDb}-`) && !host.startsWith(`${expectDb}.`)) {
    throw new Error(`Refusing to run: URL hostname does not match expected database ${expectDb}`);
  }
  return { client: createClient({ url, authToken }), database: expectDb };
}
async function readState(executor) {
  const key = await executor.execute("SELECT value FROM settings WHERE key = 'contest_key'");
  const contestKey = key.rows[0] && key.rows[0].value;
  if (contestKey !== EXPECTED_CONTEST_KEY) throw new Error(`contest_key is ${contestKey}, expected ${EXPECTED_CONTEST_KEY}; aborting`);
  const result = await executor.execute(`SELECT ${COLS.join(', ')} FROM problems ORDER BY division ASC, problem_number ASC`);
  const rows = result.rows.map((r) => Object.fromEntries(COLS.map((c) => [c, c === 'problem_number' ? Number(r[c]) : String(r[c] ?? '')])));
  validateRows(rows);
  return { contestKey, rows };
}
function validateInput(input, rows, manifest) {
  if (!Array.isArray(input) || input.length !== 30) throw new Error('Input must contain exactly 30 rows');
  const byKey = new Map(rows.map((r) => [`${r.division}:${r.problem_number}`, r]));
  const manifestByKey = new Map(manifest.rows.map((r) => [`${r.division}:${r.problem_number}`, r]));
  const seen = new Set();
  const positions = { 'division-1': [0, 0, 0, 0, 0], 'division-2': [0, 0, 0, 0, 0] };
  for (const item of input) {
    const key = `${item.division}:${item.problem_number}`;
    if (seen.has(key) || !byKey.has(key)) throw new Error(`Unexpected or duplicate input row ${key}`);
    seen.add(key);
    const row = byKey.get(key);
    const hashes = rowHashes(row);
    if (item.expected_immutable_hash !== hashes.immutable_hash) throw new Error(`Immutable hash mismatch for ${key}; re-export before authoring`);
    if (item.expected_options_hash !== hashes.options_hash) throw new Error(`Options hash mismatch for ${key}; re-export before authoring`);
    const expected = manifestByKey.get(key);
    if (!expected || expected.immutable_hash !== hashes.immutable_hash || expected.options_hash !== hashes.options_hash) {
      throw new Error(`Manifest mismatch for ${key}; database changed since export`);
    }
    const oldOptions = parseOptions(row);
    const next = item.new_options;
    if (!Array.isArray(next) || next.length !== 5 || next.some((o) => typeof o !== 'string' || !o.trim())) throw new Error(`new_options must be 5 non-empty strings for ${key}`);
    if (new Set(next.map((o) => o.trim())).size !== 5) throw new Error(`Duplicate new option for ${key}`);
    if (next.some((o) => /^\$?0(?:\.0+)?\$?$/.test(o.trim()))) throw new Error(`Fifth-choice rule: no option may be 0 (${key})`);
    if (!oldOptions.every((o) => next.includes(o))) throw new Error(`Existing options must be retained exactly for ${key}`);
    if (next.filter((o) => !oldOptions.includes(o)).length !== 1) throw new Error(`Exactly one added choice is required for ${key}`);
    if (item.new_correct_answer !== row.correct_answer) throw new Error(`Correct answer value may not change for ${key}`);
    if (next.filter((o) => o === item.new_correct_answer).length !== 1) throw new Error(`Correct answer must occur once for ${key}`);
    positions[item.division][next.indexOf(item.new_correct_answer)] += 1;
  }
  for (const [division, counts] of Object.entries(positions)) {
    if (counts.some((n) => n !== 3)) throw new Error(`Correct positions must be exactly 3 each A-E for ${division}: ${counts.join('/')}`);
  }
  return positions;
}

async function main() {
  const modes = ['--export', '--apply', '--rollback'].filter(has);
  if (modes.length > 1) throw new Error(`Choose only one mode: ${modes.join(', ')}`);
  const { client, database } = makeClient();
  try {
    if (has('--export')) {
      const outDir = path.resolve(arg('--out-dir', '.'));
      fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
      const { contestKey, rows } = await readState(client);
      const manifest = manifestFor(rows, database, contestKey);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const exportPath = path.join(outDir, `contest-export-${stamp}.json`);
      const manifestPath = path.join(outDir, `contest-export-${stamp}.manifest.json`);
      fs.writeFileSync(exportPath, JSON.stringify({ exportedAt: new Date().toISOString(), database, contestKey, rows }, null, 1), { mode: 0o600 });
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1), { mode: 0o600 });
      console.log(JSON.stringify({ database, contestKey, rows: rows.length, optionCounts: manifest.optionCounts, export_hash: manifest.export_hash, exportPath, manifestPath }, null, 1));
      return;
    }

    const manifestPath = arg('--manifest');
    if (!manifestPath) throw new Error('--manifest is required');
    const manifest = JSON.parse(fs.readFileSync(path.resolve(manifestPath), 'utf8'));
    if (manifest.database !== database || manifest.contestKey !== EXPECTED_CONTEST_KEY) throw new Error('Manifest database/contestKey does not match this run');

    if (has('--rollback')) {
      if (arg('--expect-export-hash') !== manifest.export_hash) throw new Error('--rollback requires --expect-export-hash matching the manifest');
      const backupTable = arg('--backup-table');
      if (!/^problems_backup_fifth_20261214_[0-9a-f]{8}$/.test(backupTable || '')) throw new Error('Invalid --backup-table name');
      const tx = await client.transaction('write');
      try {
        const { rows } = await readState(tx);
        const backup = await tx.execute(`SELECT ${COLS.join(', ')} FROM ${backupTable} ORDER BY division ASC, problem_number ASC`);
        const backupRows = backup.rows.map((r) => Object.fromEntries(COLS.map((c) => [c, c === 'problem_number' ? Number(r[c]) : String(r[c] ?? '')])));
        validateRows(backupRows);
        if (manifestFor(backupRows, database, EXPECTED_CONTEST_KEY).export_hash !== manifest.export_hash) throw new Error('Backup does not match export manifest');
        for (const old of backupRows) {
          const current = rows.find((r) => r.division === old.division && r.problem_number === old.problem_number);
          if (rowHashes(current).immutable_hash !== rowHashes(old).immutable_hash) throw new Error(`Immutable mismatch during rollback for ${old.division} #${old.problem_number}`);
          const result = await tx.execute({
            sql: `UPDATE problems SET options_json = ?, correct_answer = ? WHERE division = ? AND problem_number = ? AND prompt = ? AND working = ? AND diagram = ? AND working_diagram = ? AND options_json = ? AND correct_answer = ?`,
            args: [old.options_json, old.correct_answer, old.division, old.problem_number, old.prompt, old.working, old.diagram, old.working_diagram, current.options_json, current.correct_answer],
          });
          if (Number(result.rowsAffected) !== 1) throw new Error(`Rollback updated ${result.rowsAffected} rows for ${old.division} #${old.problem_number}`);
        }
        const after = await readState(tx);
        if (manifestFor(after.rows, database, EXPECTED_CONTEST_KEY).export_hash !== manifest.export_hash) throw new Error('Rollback hash verification failed');
        await tx.commit();
        console.log(JSON.stringify({ database, rolledBack: 30, export_hash: manifest.export_hash, backupTable }, null, 1));
      } catch (error) {
        try { await tx.rollback(); } catch (_) {}
        throw error;
      }
      return;
    }

    const inputPath = arg('--input');
    if (!inputPath) throw new Error('--input is required');
    const input = JSON.parse(fs.readFileSync(path.resolve(inputPath), 'utf8'));
    const { contestKey, rows } = await readState(client);
    const positions = validateInput(input, rows, manifest);
    const report = { database, contestKey, rows: rows.length, export_hash: manifest.export_hash, correctPositions: positions, mode: has('--apply') ? 'apply' : 'dry-run' };
    if (!has('--apply')) {
      console.log(JSON.stringify(report, null, 1));
      return;
    }
    if (arg('--expect-export-hash') !== manifest.export_hash) throw new Error('--apply requires --expect-export-hash matching the manifest');
    const backupTable = `problems_backup_fifth_20261214_${manifest.export_hash.slice(0, 8)}`;
    const tx = await client.transaction('write');
    try {
      const fresh = await readState(tx);
      validateInput(input, fresh.rows, manifest);
      await tx.execute(`CREATE TABLE ${backupTable} AS SELECT * FROM problems`);
      const backupCount = await tx.execute(`SELECT COUNT(*) AS n FROM ${backupTable}`);
      if (Number(backupCount.rows[0].n) !== 30) throw new Error('Backup table does not hold 30 rows');
      const byKey = new Map(fresh.rows.map((r) => [`${r.division}:${r.problem_number}`, r]));
      for (const item of input) {
        const old = byKey.get(`${item.division}:${item.problem_number}`);
        const result = await tx.execute({
          sql: `UPDATE problems SET options_json = ?, correct_answer = ? WHERE division = ? AND problem_number = ? AND prompt = ? AND working = ? AND diagram = ? AND working_diagram = ? AND options_json = ? AND correct_answer = ?`,
          args: [JSON.stringify(item.new_options), item.new_correct_answer, old.division, old.problem_number, old.prompt, old.working, old.diagram, old.working_diagram, old.options_json, old.correct_answer],
        });
        if (Number(result.rowsAffected) !== 1) throw new Error(`Apply updated ${result.rowsAffected} rows for ${item.division} #${item.problem_number}`);
      }
      const after = await readState(tx);
      for (const row of after.rows) {
        if (parseOptions(row).length !== 5) throw new Error(`Post-apply option count is not 5 for ${row.division} #${row.problem_number}`);
        const before = byKey.get(`${row.division}:${row.problem_number}`);
        if (rowHashes(row).immutable_hash !== rowHashes(before).immutable_hash) throw new Error(`Immutable hash changed for ${row.division} #${row.problem_number}`);
      }
      await tx.commit();
      console.log(JSON.stringify({ ...report, updated: 30, backupTable }, null, 1));
    } catch (error) {
      try { await tx.rollback(); } catch (_) {}
      throw error;
    }
  } finally {
    client.close();
  }
}

main().catch((error) => {
  console.error(`fifth-choices-contest failed: ${error.message}`);
  process.exit(1);
});
