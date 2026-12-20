// Guard: paid drill PDFs must keep the colorful Dec 18/19 covers.
// Dec 20, 2026 regression: rebuilding drills from drill-v3 .tex (which still
// contains the old plain navy cover) overwrote the colorful cover page that
// had been spliced in. This test fails if page 1 loses the colorful cover
// markers or if the kid-friendly Key idea solutions disappear.
// Requires pdftotext (poppler) on PATH; run locally before deploying PDFs.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'public', 'shop-files');
const packs = [
  'amc-8-algebra-drill.pdf',
  'amc-8-counting-and-probability-drill.pdf',
  'amc-8-geometry-drill.pdf',
  'amc-8-number-theory-drill.pdf',
  'amc-10-algebra-drill.pdf',
  'amc-10-counting-and-probability-drill.pdf',
  'amc-10-geometry-drill.pdf',
  'amc-10-number-theory-drill.pdf',
];

let failed = false;
for (const name of packs) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) { console.error('MISSING', name); failed = true; continue; }
  const page1 = execFileSync('pdftotext', ['-f', '1', '-l', '1', file, '-'], { encoding: 'utf8' });
  const all = execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' });
  const keyIdeas = (all.match(/Key idea/g) || []).length;
  const checks = [
    ['colorful cover (Why not just free problems?)', page1.includes('Why not just free problems?')],
    ['LLC on cover', page1.includes('PRIMI MATH LLC')],
    ['Easy to Hard badge', /EASY TO HARD AMC (8|10)/.test(page1)],
    ['difficulty ranges on cover', /Easy Q1/.test(page1) && /Hard Q\d+/.test(page1)],
    ['50 Key idea solutions', keyIdeas === 50],
  ];
  for (const [label, ok] of checks) {
    if (!ok) { console.error('FAIL', name, label); failed = true; }
  }
  console.log(name, 'keyIdeas=' + keyIdeas);
}
if (failed) process.exit(1);
console.log('drill covers OK');
