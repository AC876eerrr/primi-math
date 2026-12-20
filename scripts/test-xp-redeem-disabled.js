// XP redeem buttons are disabled and unclickable when balance is short.
// Usage: node scripts/test-xp-redeem-disabled.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

// Exercise the real helpers from app.js.
const start = app.indexOf('function xpShortfall');
const end = app.indexOf('function xpThemeCardHtml');
assert(start >= 0 && end > start, 'xp shortfall helpers present');
const sandbox = { esc: (s) => String(s).replace(/"/g, '&quot;') };
vm.createContext(sandbox);
vm.runInContext(app.slice(start, end), sandbox);

assert.equal(sandbox.xpShortfall(75, 20), 55);
assert.equal(sandbox.xpShortfall(75, 75), 0);
assert.equal(sandbox.xpShortfall(5, 100), 0);
assert.equal(sandbox.xpRedeemLabel(120, 20, 'Redeem 120 XP'), 'Need 100 more XP');
assert.equal(sandbox.xpRedeemLabel(15, 15, 'Redeem 15 XP'), 'Redeem 15 XP');
const attrs = sandbox.xpNeedMoreAttrs(60, 10, 'a mock test');
assert(attrs.includes(' disabled '), 'native disabled, unclickable');
assert(attrs.includes('aria-disabled="true"'), 'aria disabled');
assert(attrs.includes('aria-label="Need 50 more XP to redeem a mock test"'), 'aria label names shortfall');
assert.equal(sandbox.xpNeedMoreAttrs(60, 60, 'a mock test'), '', 'affordable stays clickable');

// Every redeem surface is balance-aware.
for (const [name, needle] of [
  ['theme', 'xpNeedMoreAttrs(t.cost, balance'],
  ['cosmetic and seasonal', 'xpNeedMoreAttrs(c.cost, data.spendableXp'],
  ['mystery', 'xpNeedMoreAttrs(box.cost, data.spendableXp'],
  ['vote', 'xpNeedMoreAttrs(vote.cost, data.spendableXp'],
  ['mock and drill email redeem', 'xpEmailRedeemHtml'],
]) assert(app.includes(needle), name + ' button checks balance');
assert(app.includes("xpEmailRedeemHtml(drillCost, 'a drill pack'"), 'drill button balance-aware');
assert(app.includes("xpEmailRedeemHtml(mockCost, 'a mock test'"), 'mock button balance-aware');
assert(app.includes('Need \' + need + \' more XP</button>'), 'mock/drill shortfall label');

// Owned items still equip: equip buttons carry no shortfall disabling.
const equipLines = app.split('\n').filter((x) => x.includes('data-cosmetic-equip') && x.includes('<button'));
assert(equipLines.length >= 2, 'equip and unequip buttons present');
assert(!equipLines.some((x) => x.includes('disabled') || x.includes('xpNeedMoreAttrs')), 'owned equip remains enabled');
assert(app.includes('data-xp-theme-use'), 'owned theme equip remains');

// Errors refresh the balance instead of blindly re-enabling a short button.
assert(!app.includes("Could not redeem that cosmetic.'; btn.disabled = false"), 'cosmetic error refreshes');
assert(!app.includes("Could not open the mystery box.';\n      btn.disabled = false"), 'mystery error refreshes');
assert(!app.includes("Could not vote.';\n      btn.disabled = false"), 'vote error refreshes');

// Balance refresh re-renders every group from the fresh profile.
for (const render of ['renderXpCosmetics(data', 'renderXpMystery(data)', 'renderXpThemeVote(data)',
  'xpThemeCardHtml(t, data.spendableXp)']) {
  assert(app.includes(render), 'profile refresh renders ' + render);
}

console.log('xp redeem disabled-when-short tests passed');
