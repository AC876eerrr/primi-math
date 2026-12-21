// Guard: Dec 21, 2026 remaining-23 diagram finish.
// - 15 weekly POTW SVGs exist and are valid SVG (static deploy only;
//   potw_problems.image paths are unchanged, so no DB update).
// - Paid mock diagram fixes ride the every-boot catalog reload
//   (reloadMockCatalog in server.js), scoped to current version.
// - SPECIAL D1 Q9 diagram fix is one-time, marker-guarded, and
//   touches ONLY diagram + working_diagram columns.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const svgs = ['potw-d1-w11','potw-d1-w12','potw-d1-w22','potw-d1-w28','potw-d1-w50','potw-d2-w06','potw-d2-w19','potw-d2-w21','potw-d2-w31','potw-d2-w33','potw-d2-w37','potw-d2-w40','potw-d2-w45','potw-d2-w47','potw-d2-w51'];
for (const n of svgs) {
  const t = fs.readFileSync(path.join(root,'public','diagrams',n+'.svg'),'utf8');
  if (!t.includes('<svg') || !t.includes('</svg>')) throw new Error(n+' not valid svg');
}
const server = fs.readFileSync(path.join(root,'server.js'),'utf8');
if (!server.includes('reloadMockCatalog') || !server.includes('applySpecialDiagram20261221')) throw new Error('server wiring missing');
const db = fs.readFileSync(path.join(root,'db.js'),'utf8');
const fn = db.slice(db.indexOf('async function applySpecialDiagram20261221'));
const body = fn.slice(0, fn.indexOf('\n}\n'));
if (!body.includes('SET diagram = ?, working_diagram = ?')) throw new Error('special update not diagram-only');
if (/correct_answer|prompt =|working =|options_json/.test(body)) throw new Error('special update touches frozen fields');
if (!body.includes('special_diagram_2026_12_21') && !db.includes("SPECIAL_DIAGRAM_20261221_KEY = 'special_diagram_2026_12_21'")) throw new Error('marker missing');
console.log('test-diagram-finish-20261221 PASS (15 POTW svg, mock boot reload, SPECIAL diagram-only)');
