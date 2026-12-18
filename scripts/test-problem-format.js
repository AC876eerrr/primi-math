const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const exceptions = new Set(['A robot writes 50', 'I am a two-digit number', 'Four fair coins are flipped', 'Mom is 36 years old', 'Two standard dice are rolled', 'January 1 is a Monday', 'A tank is $\\frac34$ full', 'Three coins are flipped', 'A box has 24 chocolates', 'A rectangle has area 600', 'A price drops by 20%', 'Two dice are rolled', 'A staircase has 10 steps', 'Square $ABCD$ has side 12']);
function checkPrompts(label, prompts) {
  for (const prompt of prompts) {
    const m = /^([^.!?]{1,60})\. /.exec(prompt);
    if (m && m[1].split(/\s+/).length <= 5 && !exceptions.has(m[1])) {
      throw new Error(`${label} still has title prefix: ${m[1]}`);
    }
  }
}
for (const file of [
  'data/mock-tests/2027-02b/division-1.json',
  'data/mock-tests/2027-02b/division-2.json',
  'data/mock-tests/reserve-artifact/division-2.json',
]) {
  const data = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  checkPrompts(file, data.tests.flatMap((t) => t.problems.map((p) => p.prompt)));
}
const official = JSON.parse(fs.readFileSync(path.join(root, 'data/problems-2027-02.json'), 'utf8'));
checkPrompts('official', Object.values(official.divisions).flatMap((d) => d.problems.map((p) => p.prompt)));

const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
if (app.includes('$(?![0-9])')) throw new Error('digit-start math still excluded');
if (!app.includes("$$('.special-mock-banner')")) throw new Error('SPECIAL banner login hide missing');
if (!app.includes("ignoredClasses: ['currency-dollar']")) throw new Error('KaTeX currency ignore missing');

const ctx = { window: {}, console };
vm.createContext(ctx);
vm.runInContext(app.slice(app.indexOf('function esc('), app.indexOf('async function api(')), ctx);
const { mathifyHtml } = ctx;
const CUR = '<span class="currency-dollar">$</span>';
function expectHtml(input, expected) {
  const got = mathifyHtml(input);
  if (got !== expected) throw new Error(`mathifyHtml(${JSON.stringify(input)})\n got: ${got}\nwant: ${expected}`);
}
// Exact bake sale Anderson reported: escaped currency must never pair.
expectHtml(
  'A baker makes 8 trays of cupcakes with 12 cupcakes on each tray. She sells three-quarters of them for \\$2 each and the rest for \\$1 each. How many dollars does she collect?',
  `A baker makes 8 trays of cupcakes with 12 cupcakes on each tray. She sells three-quarters of them for ${CUR}2 each and the rest for ${CUR}1 each. How many dollars does she collect?`,
);
// Plain currency, currency choices, and plain currency equations.
expectHtml('Tom has $50. He buys 3 notebooks at $6 each and 2 pens at $4 each.',
  `Tom has ${CUR}50. He buys 3 notebooks at ${CUR}6 each and 2 pens at ${CUR}4 each.`);
expectHtml('$22', `${CUR}22`);
expectHtml('so $40 - $31 = $9 change.', `so ${CUR}40 - ${CUR}31 = ${CUR}9 change.`);
expectHtml('Pack A costs $9.60/12=$0.80 per pen.',
  `Pack A costs ${CUR}9.60/12=${CUR}0.80 per pen.`);
expectHtml('costs $2.99 each or $25 for all 10 tests',
  `costs ${CUR}2.99 each or ${CUR}25 for all 10 tests`);
expectHtml('$7.40$ dollars is 740 cents.', `${CUR}7.40 dollars is 740 cents.`);
// Real math still renders, including digit-start and Unicode forms.
expectHtml('There are $12 \\times 15 = 180$ seats.', 'There are $12 \\times 15 = 180$ seats.');
expectHtml('By Vieta, $a³+b³=(a+b)³-3ab(a+b)=280$.',
  'By Vieta, $a^{3}+b^{3}=(a+b)^{3}-3ab(a+b)=280$.');
expectHtml('The exponent can be $0,1,2,$ or $3$.', 'The exponent can be $0,1,2,$ or $3$.');
expectHtml('Write the number as $10a+b$. Then $2ab=120$.',
  'Write the number as $10a+b$. Then $2ab=120$.');
expectHtml('What is 3^2027 + 7^2027?', 'What is $3^{2027}$ + $7^{2027}$?');
expectHtml('3√21/2', '$\\frac{3\\sqrt{21}}{2}$');
expectHtml('In the number 5_2, missing digit.', 'In the number 5_2, missing digit.');
expectHtml('Let p_s and F_{k+2} and 26_b.', 'Let $p_{s}$ and $F_{k+2}$ and $26_{b}$.');
expectHtml('She spends 3/8 of $96, leaving $60.',
  `She spends $\\frac{3}{8}$ of ${CUR}96, leaving ${CUR}60.`);

// Rendered audit of every prompt, choice, hint, and working in data/:
// after removing protected currency spans, dollar signs must pair up
// as complete math expressions, with no prose inside KaTeX and no
// raw LaTeX, caret, or root notation left outside math.
function jsonFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return jsonFiles(p);
    return e.name.endsWith('.json') ? [p] : [];
  });
}
const rows = [];
for (const file of jsonFiles(path.join(root, 'data'))) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
  const walk = (x, k = '') => {
    if (typeof x === 'string'
      && ['prompt', 'hint', 'working', 'options', 'choices', 'answer', 'solution', 'question', 'text'].includes(k)
      && !x.includes('<svg')) rows.push([path.relative(root, file), k, x]);
    else if (Array.isArray(x)) x.forEach((v) => walk(v, k));
    else if (x && typeof x === 'object') Object.entries(x).forEach(([kk, v]) => walk(v, kk));
  };
  walk(data);
}
if (rows.length < 10000) throw new Error(`audit covered only ${rows.length} strings`);
for (const [file, key, s] of rows) {
  const html = mathifyHtml(s);
  const noCurr = html.replace(/<span class="currency-dollar">\$<\/span>/g, '');
  const fail = (why) => { throw new Error(`${file} ${key} ${why}\n source: ${s}\n rendered: ${html}`); };
  if (((noCurr.match(/\$/g) || []).length) % 2) fail('has unpaired dollar signs');
  for (const m of noCurr.matchAll(/\$\$([\s\S]*?)\$\$|\$([^$\n]*)\$/g)) {
    const c = (m[1] ?? m[2]).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const prose = c.replace(/\\(?:text|mathrm)\{[^}]*\}/g, ' ').replace(/\\[A-Za-z]+/g, ' ');
    if (c.includes(' ') && /(?:^|\s)[A-Za-z]{3,}(?:\s|[.,;:!?]|$)/.test(prose)) fail(`renders prose as math: ${c}`);
    if (/[+\-−–*/=<>×÷·:]\s*$/.test(c)) fail(`math ends mid-expression: ${c}`);
  }
  const outside = noCurr.replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, '');
  if (outside.includes('\\$')) fail('leaves an escaped dollar');
  if (/\^/.test(outside)) fail('leaves a caret outside math');
  if (/\bsqrt\b|√|∛/.test(outside)) fail('leaves a root outside math');
  if (/\\[A-Za-z]+/.test(outside)) fail('leaves LaTeX outside math');
}
console.log(`Problem format tests passed (${rows.length} rendered strings audited).`);
