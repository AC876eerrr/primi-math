// XP redemption prices: theme 15, mock 45, drill pack 75.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const server = read('server.js');
const db = read('db.js');
const portal = read('public/portal.html');
const organizer = read('private/organizer.html') + read('private/organizer.js');
assert(server.includes('const XP_THEME_COST = 15;'));
assert(server.includes('const XP_MOCK_COST = 45;'));
assert(server.includes('const XP_DRILL_COST = 75;'));
assert(server.includes("p.category === 'drill' && !p.retired"), 'only current individual drills redeemable');
assert(server.includes('already owns that drill pack'), 'duplicate drill guard');
assert(server.includes("recordShopPurchase(user.id, username, drillPackId, 'xp-reward')"), 'drill entitlement recorded');
assert(db.includes('FROM trick_submissions WHERE username = users.username'), 'trick XP spendable atomically');
for (const s of ['theme color costs 15 XP', 'mock test costs 45 XP', 'drill pack costs 75 XP']) {
  assert(portal.toLowerCase().includes(s.toLowerCase()), 'portal copy: ' + s);
  assert(organizer.toLowerCase().includes(s.replace('mock test', 'free mock test')) || organizer.includes(s), 'organizer copy: ' + s);
}
for (const p of ['server.js', 'db.js', 'public/app.js', 'public/portal.html', 'private/organizer.html', 'private/organizer.js']) {
  assert(!/\b(20|100) XP\b/.test(read(p)), 'old XP price remains in ' + p);
}
console.log('xp price tests passed');
