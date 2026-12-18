'use strict';
/* Audit geometry solution diagrams against the February data.
   Counts only for the contest set: no contest content is printed.
   Run: node scripts/audit-geometry-diagrams.js */
const fs = require('fs');
const path = require('path');
const G = require('../lib/geometry-diagram');
const root = path.join(__dirname, '..');

function classify(p) {
  const d = G.solutionDiagram(p);
  if (!d) return 'none';
  if (p.workingDiagram && d.includes('overflow="visible"')) return 'stored';
  if (p.workingDiagram) return 'exact-override';
  return 'exact-generated';
}
for (const div of [1, 2]) {
  const j = JSON.parse(fs.readFileSync(path.join(root, `data/mock-tests/2027-02b/division-${div}.json`), 'utf8'));
  const counts = {};
  const geo = [];
  for (const t of j.tests) for (const p of t.problems) {
    const c = classify(p);
    counts[c] = (counts[c] || 0) + 1;
    if (/^Geometry:/.test(p.topic || '')) geo.push({ src: `D${div} M${t.testNumber} Q${p.problemNumber}`, c });
    if (c === 'exact-override' || c === 'exact-generated') {
      console.log(`${c} D${div} M${t.testNumber} Q${p.problemNumber} ${p.topic}`);
    }
  }
  console.log(`Division ${div} mocks:`, counts);
  console.log(`  geometry-topic problems: ${geo.length}, with diagram: ${geo.filter(g => g.c !== 'none').length}, missing: ${geo.filter(g => g.c === 'none').map(g => g.src).join(', ') || 'none'}`);
}
const contest = JSON.parse(fs.readFileSync(path.join(root, 'data/problems-2027-02.json'), 'utf8'));
for (const [div, v] of Object.entries(contest.divisions)) {
  const counts = {};
  for (const p of v.problems) counts[classify(p)] = (counts[classify(p)] || 0) + 1;
  console.log(`Contest ${div} (counts only):`, counts);
}
const practice = fs.readFileSync(path.join(root, 'public/practice.html'), 'utf8');
console.log('Sample geometry diagrams in practice.html:', [...practice.matchAll(/review-working-diagram"><svg/g)].length);

/* Label placement audit: generated diagrams must not cover segments
   or points, overlap each other, leave the panel, or enter the
   caption strip. Stored diagrams are counted only. */
const labelTotals = { labels: 0, segmentCover: 0, pointCover: 0, overlaps: 0, outOfBounds: 0, captionZone: 0 };
let generatedCount = 0;
const labelBad = [];
for (const div of [1, 2]) {
  const j = JSON.parse(fs.readFileSync(path.join(root, `data/mock-tests/2027-02b/division-${div}.json`), 'utf8'));
  for (const t of j.tests) for (const p of t.problems) {
    const d = G.solutionDiagram(p);
    if (!d || d.includes('overflow="visible"')) continue;
    generatedCount++;
    const a = G.labelAudit(d);
    for (const k of Object.keys(labelTotals)) labelTotals[k] += a[k];
    if (a.segmentCover || a.pointCover || a.overlaps || a.outOfBounds || a.captionZone) {
      labelBad.push(`D${div} M${t.testNumber} Q${p.problemNumber} ${JSON.stringify(a)}`);
    }
  }
}
const sampleSvgs = [...practice.matchAll(/review-working-diagram">(<svg[\s\S]*?<\/svg>)/g)].map(m => m[1]);
for (const svgText of sampleSvgs) {
  const a = G.labelAudit(svgText);
  for (const k of Object.keys(labelTotals)) labelTotals[k] += a[k];
  if (a.segmentCover || a.pointCover || a.overlaps || a.outOfBounds || a.captionZone) labelBad.push('practice sample ' + JSON.stringify(a));
}
console.log(`Label audit: ${generatedCount} generated mock diagrams + ${sampleSvgs.length} samples, totals:`, labelTotals);
console.log('Label problems:', labelBad.length ? labelBad.join('; ') : 'none');
if (labelBad.length) process.exitCode = 1;

/* POTW audit: every seeded week must get either its exact figure or
   no solution diagram at all. A generic shape here is a failure. */
const vm = require('vm');
const dbSrc = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
const w1m = dbSrc.match(/const POTW_WEEK_1 = (\{[\s\S]*?\n\});/);
const potw = [{ week: 1, p: vm.runInNewContext('(' + w1m[1] + ')') }];
for (let w = 2; w <= 5; w++) {
  let s = fs.readFileSync(path.join(root, `scripts/seed-potw-week-${w}.js`), 'utf8');
  s = s.replace(/const db = require\([^)]*\);/, '').replace(/async function main[\s\S]*$/, '') + ';PROBLEMS';
  for (const p of vm.runInNewContext(s, {})) potw.push({ week: w, p });
}
for (const { week, p } of potw) {
  const spec = G.exactSpec(p);
  console.log(`POTW W${week} ${p.title || 'Clock lamps'}: image=${p.image || 'none'} solutionDiagram=${G.solutionDiagram(p) ? spec.kind + ' (' + spec.caption + ')' : 'none'}`);
}
/* Broad-pattern guards: composite problems must not get a bare shape. */
const guardCases = [
  ['quarter circles', { prompt: 'A square of side 2 minus quarter circles of radius 2 in the corners. Area?', solution: '' }],
  ['regular hexagram', { prompt: 'Area of the central hexagon of a regular hexagon hexagram?', solution: '' }],
  ['rectangle plus square', { prompt: 'A rectangle 14 by 6 has the same perimeter as a square. Area of the square?', solution: '' }],
  ['right triangle tangent circle', { prompt: 'A right triangle has legs 3 and 4. A circle is tangent to the legs. Radius?', solution: '' }],
];
for (const [name, p] of guardCases) {
  const spec = G.exactSpec(p);
  console.log(`Guard ${name}: ${spec ? 'FAIL ' + spec.kind : 'no diagram (correct)'}`);
  if (spec) process.exitCode = 1;
}
