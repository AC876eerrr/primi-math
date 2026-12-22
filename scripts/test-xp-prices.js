// XP redemption prices: theme 15, mock 60, drill pack 120.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const server = read('server.js');
const db = read('db.js');
const portal = read('public/portal.html');
const xpShop = read('public/shop.html');
const xpRedirect = read('public/xp-shop.html');
const organizer = read('private/organizer.html') + read('private/organizer.js');
assert(server.includes('const XP_THEME_COST = 15;'));
assert(server.includes('const XP_MOCK_COST = 60;'));
assert(server.includes('const XP_DRILL_COST = 120;'));
assert(server.includes("p.category === 'drill' && !p.retired"), 'only current individual drills redeemable');
assert(server.includes('already owns that drill pack'), 'duplicate drill guard');
assert(server.includes("recordShopPurchase(user.id, username, drillPackId, 'xp-reward')"), 'drill entitlement recorded');
assert(db.includes('FROM trick_submissions WHERE username = users.username'), 'trick XP spendable atomically');
for (const s of ['15 XP', '60 XP', '120 XP']) {
  assert(xpShop.includes(s), 'xp-shop price: ' + s);
  assert(organizer.includes(s), 'organizer price: ' + s);
}
assert(portal.includes('/shop.html#xp-shop'), 'portal links to XP Shop');
assert(!portal.includes('id="xp-themes"'), 'portal stays compact');
// Earning amounts (not prices): registration 20, placement 180/120/60.
for (const s of ['+20 XP', '+180 XP', '+120 XP', '+60 XP', '+10 XP', '+5 XP']) {
  assert(xpShop.includes(s), 'xp-shop earning: ' + s);
}
assert(db.includes('XP_REGISTRATION_AWARD = 20'), 'registration award is 20 XP');
assert(db.includes('XP_PLACEMENT_AWARDS = { 1: 180, 2: 120, 3: 60 }'), 'placement awards');
assert(db.includes('FROM xp_awards WHERE username = users.username OR user_id = users.id'), 'contest XP spendable atomically');

// Old XP prices must not linger in student or organizer copy.
const app = read('public/app.js');
const faq = read('public/faq.html');
for (const old of ['75 XP mock', 'mock test 45 XP', 'mock 75 XP']) {
  assert(!xpShop.includes(old), 'xp-shop old price gone: ' + old);
  assert(!organizer.includes(old), 'organizer old price gone: ' + old);
  assert(!app.includes(old), 'app old price gone: ' + old);
  assert(!faq.includes(old), 'faq old price gone: ' + old);
  assert(!server.includes(old), 'server old price gone: ' + old);
}
// Money prices are unchanged by the XP price change.
const shop = read('public/shop.html');
for (const money of ['$2.99 each', '$25 for 10 in one division', '$4.99 each', '$16.99 for all 4 subjects']) {
  assert(shop.includes(money), 'money price unchanged: ' + money);
}

assert(xpShop.includes('data-shop-tab="xp-shop"') && xpShop.includes('id="panel-xp-shop"'), 'XP Shop tab inside Shop');
assert(xpRedirect.includes('/shop.html#xp-shop'), 'old xp-shop redirects to Shop XP tab');
assert(!portal.includes('href="/xp-shop.html"'), 'portal no old XP link');
const exactPrize = 'Everyone:</strong> Certificate for every participant and 20 XP for registration.';
for (const page of ['public/index.html','public/prizes.html','public/faq.html','public/contest.html','public/results.html','public/register.html','public/sponsorship.html','public/shop.html']) {
  assert(read(page).includes(exactPrize), 'exact Everyone prize line in ' + page);
}
const app2 = read('public/app.js');
assert(app2.includes("typed.dataset.typingStarted") && app2.includes('demo-armed') && app2.includes('threshold: 0.1'), 'typing and demo robust init');
const exactPlacement = [
  '1st:</strong> $50 Amazon gift card, 180 XP (worth $8.97), $25 AoPS coupon, 6-month Brilliant Premium ($180 value), Gold certificate.',
  '2nd:</strong> $30 Amazon gift card, 120 XP (worth $5.98), Silver certificate.',
  '3rd:</strong> $20 Amazon gift card, 60 XP (worth $2.99), Bronze certificate.',
];
for (const page of ['public/index.html','public/prizes.html','public/faq.html','public/contest.html','public/results.html','public/register.html','public/sponsorship.html','public/shop.html']) {
  for (const line of exactPlacement) assert(read(page).includes(line), 'exact placement prize in ' + page + ': ' + line);
}
for (const page of ['public/index.html','public/prizes.html','public/faq.html','public/contest.html','public/results.html','public/register.html','public/sponsorship.html','public/shop.html','public/terms.html']) {
  const text = read(page);
  assert(!text.includes('6-month Brilliant Premium,') && !text.includes('6-month Brilliant Premium</td>') && !text.includes('6-month Brilliant Premium for'), 'Brilliant $180 value everywhere in ' + page);
  assert(!/\b(gold|silver|bronze) certificate/.test(text), 'Gold Silver Bronze capitalized in ' + page);
}
assert(read('public/index.html').includes('<div>(from our sponsors)</div></div>'), 'sponsor note at end of podium prize box');
for (const old of ['150 XP, $25 AoPS', '100 XP, Silver certificate', '50 XP, Bronze certificate', '150/100/50']) {
  for (const [name, text] of [['shop', xpShop], ['organizer', organizer], ['app', app], ['faq', faq], ['server', server], ['db', db]]) {
    assert(!new RegExp('(^|[^0-9,])' + old.replace('/', '\\/')).test(text), 'old placement XP gone from ' + name + ': ' + old);
  }
}
for (const threshold of [25, 50, 100, 150, 250, 400, 500, 750, 1000, 1500, 2500, 5000, 10000]) {
  assert(server.includes('[' + threshold + ', '), 'badge threshold present: ' + threshold);
}
assert(server.includes('Prime Infinity'), 'top badge tier');
assert(read('public/scoring.html').includes('Maximum score: <strong>150</strong>'), 'scoring maximum stays 150');
console.log('xp price tests passed');
