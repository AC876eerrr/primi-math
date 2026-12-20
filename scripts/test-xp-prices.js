// XP redemption prices: theme 15, mock 45, drill pack 75.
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
assert(server.includes('const XP_MOCK_COST = 45;'));
assert(server.includes('const XP_DRILL_COST = 75;'));
assert(server.includes("p.category === 'drill' && !p.retired"), 'only current individual drills redeemable');
assert(server.includes('already owns that drill pack'), 'duplicate drill guard');
assert(server.includes("recordShopPurchase(user.id, username, drillPackId, 'xp-reward')"), 'drill entitlement recorded');
assert(db.includes('FROM trick_submissions WHERE username = users.username'), 'trick XP spendable atomically');
for (const s of ['15 XP', '45 XP', '75 XP']) {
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
console.log('xp price tests passed');
