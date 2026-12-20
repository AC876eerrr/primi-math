// XP redemption prices: theme 15, mock 60, drill pack 120.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const server = read('server.js');
const db = read('db.js');
const portal = read('public/portal.html');
const xpShop = read('public/xp-shop.html');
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
assert(portal.includes('/xp-shop.html'), 'portal links to XP Shop');
assert(!portal.includes('id="xp-themes"'), 'portal stays compact');
// Earning amounts (not prices): registration 20, placement 150/100/50.
for (const s of ['+20 XP', '+150 XP', '+100 XP', '+50 XP', '+10 XP', '+5 XP']) {
  assert(xpShop.includes(s), 'xp-shop earning: ' + s);
}
assert(db.includes('XP_REGISTRATION_AWARD = 20'), 'registration award is 20 XP');
assert(db.includes('XP_PLACEMENT_AWARDS = { 1: 150, 2: 100, 3: 50 }'), 'placement awards');
assert(db.includes('FROM xp_awards WHERE username = users.username OR user_id = users.id'), 'contest XP spendable atomically');

// Old XP prices must not linger in student or organizer copy.
const app = read('public/app.js');
const faq = read('public/faq.html');
for (const old of ['45 XP', '75 XP']) {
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

console.log('xp price tests passed');
