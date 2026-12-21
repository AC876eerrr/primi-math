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
for (const needle of ['drillPlayLabel', "'Play ' + subject", 'AMC10', 'AMC8', 'Try Problem 1 free', '/drill-pack.html?pack=', 'No download', 'Hints + stars + confetti']) {
  assert(app.includes(needle), 'app missing ' + needle);
}
for (const needle of ['dp-map', 'confetti', 'dp-theme', 'stat-combo', 'localStorage', 'katex', 'Show solution', 'Hint', '@media(max-width:640px)', 'prefers-reduced-motion']) {
  assert(reader.includes(needle), 'reader missing ' + needle);
}
assert(shop.includes('Interactive: progress map, hints, stars, combo, confetti, themes.'));
assert(shop.includes('Interactive on site only. No download.'));
for (const bad of ['PDF kept for owners','PDF included','Owners also keep the PDF','PDF: ']) {
  assert(!app.includes(bad), 'app must not offer drill PDF: ' + bad);
  assert(!reader.includes(bad), 'reader must not offer drill PDF: ' + bad);
  assert(!shop.includes(bad), 'shop must not offer drill PDF: ' + bad);
}
const products = JSON.parse(read('data/shop-products.json')).products;
const currentDrills = products.filter((p) => !p.retired && ['drill','free-drill','drill-bundle'].includes(p.category));
assert.equal(currentDrills.filter((p) => p.category === 'drill').length, 8, '8 paid drills');
assert(currentDrills.some((p) => p.id === 'free-challenge-sampler'), 'free sampler present');
for (const p of currentDrills) {
  assert.deepEqual(p.files, [], p.id + ' exposes no PDF file');
  assert(p.description.includes('No download'), p.id + ' copy says no download');
  assert(!p.description.includes('PDF included'), p.id + ' copy has no PDF offer');
}
assert(server.includes('isInteractiveOnlyShopProduct'), 'server interactive-only guard');
assert(server.includes('there is no download'), 'server download block copy');
// First-correct stars are permanent: solved problems cannot be reattempted or upgraded.
for (const needle of ['solvedCurrent=!!(progress[n]||{}).solved', 'if(checking||solvedCurrent||(progress[current]||{}).solved)return', "setCheckState('checking')", "setCheckState('solved')", "setCheckState('ready')", 'stars locked forever', 'Review the solution only', 'Review solution', 'Already solved', 'Solved ✓']) {
  assert(reader.includes(needle), 'reader star-lock guard missing ' + needle);
}
assert(!reader.includes('star upgrade'), 'no star upgrade after solving');
assert(!reader.includes('Math.max(earned,previous.stars'), 'first-correct stars never upgrade');
assert(reader.includes("progress[current]={solved:true,stars:1}"), 'showing solution locks problem at 1 star');
// Aesthetic upgrade guard.
for (const needle of ['dp-orbs', 'sound-toggle', 'dp-sound', 'starBurst', 'dp-star-burst', 'hot', 'pulse-next', 'confetti', 'jingle']) {
  assert(reader.includes(needle), 'reader aesthetic missing ' + needle);
}
// Quest map: exactly 5 per row aligned at every width.
assert(reader.includes('.dp-map{grid-template-columns:repeat(5,minmax(0,1fr))'), 'quest map 5 per row');
assert(!reader.includes('repeat(3,1fr)'), 'quest map must not drop to 3 per row on phone');
assert(reader.includes('.dp-node:nth-child(even){transform:none}'), 'quest nodes aligned, no offset');
// Bundle buttons name exact subject + level, never numbered.
const success = read('public/shop-success.html');
for (const src of [app, success]) {
  assert(!/Play interactive' \+/.test(src), 'numbered Play interactive label must be gone');
  assert(src.includes("'Play ' + subject"), 'exact subject play label');
}

// No mascot guard: mascot, coach card, speech bubble, and tap handler all removed.
assert(!/primo/i.test(reader), 'drill reader must contain no mascot');
assert(!reader.includes('dp-coach') && !reader.includes('dp-speech'), 'drill coach/speech must be gone');
assert(app.includes("p.owned || isBundle ? action"), 'drill bundles must not show Try Problem 1 free');
assert(app.includes("esc(p.id) + '\">Try Problem 1 free"), 'individual drill packs keep Try Problem 1 free');
assert(!app.includes("isBundle ? (p.bundleProductIds || [])[0] : p.id"), 'bundle Try Problem 1 link must be gone');


// Banners match shop cards everywhere: subject gradient, symbol, level seal.
const styles = read('public/styles.css');
for (const needle of ['drillArtFor','drillBannerHtml','drillPlayLink','portal-drill-row','drill-play-btn']) assert(app.includes(needle), 'app banner missing ' + needle);
for (const needle of ['.drill-banner{','linear-gradient(135deg,var(--drill),var(--drill2))','.drill-banner.drill-bundle-card','a.btn.drill-play-btn']) assert(styles.includes(needle), 'styles banner missing ' + needle);
for (const hex of ['#FFC53D','#FF5FA2','#8B5CF6','#38BDF8','#14D8B8','#A3E635','#FF7A59','#F59E0B','#EF4444','#A855F7','#EC4899','#06B6D4','#3B82F6','#F97316','#DB2777']) {
  assert(styles.includes(hex), 'shop gradient missing in styles ' + hex);
  assert(reader.includes(hex), 'reader banner gradient missing ' + hex);
}
for (const needle of ['applyBanner(id)','dp-symbol','dp-seal','bannerLocked','dp-reward-pop','ON FIRE']) assert(reader.includes(needle), 'reader banner missing ' + needle);
assert(success.includes('success-drill-banner') && success.includes('drill-play-btn'), 'shop-success banner missing');
const puzzle = read('public/puzzle-book.html');
assert(puzzle.includes('pb-reward-pop') && puzzle.includes('Brilliant!'), 'puzzle fun reward missing');
for (const needle of ['--theme-bg','--theme-card','primi-drill-theme','primi-puzzle-theme','pb-theme-row','--pb-theme-bg']) assert(reader.includes(needle)||puzzle.includes(needle),'theme visible/persist missing '+needle);
console.log('test-interactive-drills: all checks passed');

assert(!reader.includes('class="dp-theme" id="sound-toggle"'), 'sound toggle must not be a theme choice');
