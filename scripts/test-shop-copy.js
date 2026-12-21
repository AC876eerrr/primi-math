// Safe shop copy/layout batch guard (Dec 20, 2026). No price/Stripe checks here.
const fs = require('fs');
const read = (p) => fs.readFileSync(p, 'utf8');
const app = read('public/app.js'), shop = read('public/shop.html'),
  server = read('server.js'), products = read('data/shop-products.json'), css = read('public/styles.css');
const must = (s, needle, where) => { if (!s.includes(needle)) throw new Error(where + ' missing: ' + needle); };
const mustNot = (s, needle, where) => { if (s.includes(needle)) throw new Error(where + ' still has: ' + needle); };
// 1-3 puzzle cards
must(app, "'Prime ' + art[2]", 'app prime label');
must(app, 'Lifetime portal access', 'app lifetime fact');
mustNot(app, 'Play interactively on this site: story map, hints, stars, and full solutions. No download.', 'app puzzle copy');
mustNot(products, 'Play interactively on this site', 'product puzzle copy');
// 4-5 bundle groups + seasonal grey
for (const h of ['Core Contest Bundles', 'Subject Power Bundles', 'Seasonal and Cosmetic']) must(app, h, 'bundle groups');
must(app, "'Returns: ' + b.seasonLabel", 'seasonal returns label');
must(app, 'bundle-out-season', 'seasonal grey class');
must(css, '.bundle-out-season', 'seasonal grey css');
must(app, 'fallbackBundleSeason', 'fallback seasons');
// 6 score report copy both copies
for (const [s, w] of [[app, 'app'], [server, 'server']]) {
  must(s, 'detailed question by question breakdown', w + ' report copy');
  must(s, 'Your regular contest score is always free.', w + ' free score copy');
}
// 7 earned vs purchased XP
must(shop, 'Earned XP unlocks badges. All XP, earned or purchased, can be spent on cosmetics, mystery boxes, and votes.', 'xp line');
// 8 full 13 badge ladder, real thresholds
for (const t of ['25 XP', '50 XP', '100 XP', '150 XP', '250 XP', '400 XP', '500 XP', '750 XP', '1,000 XP', '1,500 XP', '2,500 XP', '5,000 XP', '10,000 XP'])
  must(shop, '<strong>' + t + '</strong>', 'badge ladder ' + t);
mustNot(shop, '3,500 XP', 'badge ladder wrong threshold');
// 9-11 mock tab
must(app, 'Champion Bundle ($34.99)', 'champion upsell');
must(app, 'SPECIAL Mock Test: ', 'free special card');
must(app, 'data-mock-card-division', 'division card filter');
// Buy XP chip last
if (shop.indexOf('data-xp-group="buy"') < shop.indexOf('data-xp-group="badges"')) throw new Error('Buy XP chip not last');
console.log('test-shop-copy: all checks passed');
