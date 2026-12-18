const fs = require('fs');
const path = require('path');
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
if (!app.includes("replace(/\\\\\\$/g, '\\uE000')")) throw new Error('currency dollar protection missing');
if (app.includes('$(?![0-9])')) throw new Error('digit-start math still excluded');
if (!app.includes("$$('.special-mock-banner')")) throw new Error('SPECIAL banner login hide missing');
console.log('Problem format tests passed.');
