const fs = require('fs');
const assert = require('assert');
const read = (p) => fs.readFileSync(p, 'utf8');
const server = read('server.js');
const app = read('public/app.js');
const reader = read('public/drill-pack.html');
const shop = read('public/shop.html');
for (const needle of [
  "/api/drill-packs/:id", "/api/drill-packs/:id/diagram/:n",
  "/api/drill-packs/:id/check", "/api/drill-packs/:id/reveal",
  "shopOwnedIdsForUser(user.username)", "problem.n !== 1",
  "Buy or claim this drill pack to unlock every problem.",
]) assert(server.includes(needle), 'server missing ' + needle);
assert(!server.includes('solution: problem.solution,\n      answerText'), 'locked payload must not expose solution');
for (const needle of ['Play interactive', 'Try Problem 1 free', '/drill-pack.html?pack=', 'PDF kept for owners', 'Hints + stars + confetti']) {
  assert(app.includes(needle), 'app missing ' + needle);
}
for (const needle of ['dp-map', 'confetti', 'dp-theme', 'stat-combo', 'localStorage', 'katex', 'Show solution', 'Hint', '@media(max-width:640px)', 'prefers-reduced-motion']) {
  assert(reader.includes(needle), 'reader missing ' + needle);
}
assert(shop.includes('Interactive: progress map, hints, stars, combo, confetti, themes.'));
assert(shop.includes('Owners also keep the PDF download.'));
console.log('test-interactive-drills: all checks passed');
