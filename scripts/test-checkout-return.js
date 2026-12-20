// Checkout return recovery: bundle/XP/drill/mock/report buy buttons
// re-enable after Back (bfcache pageshow), focus, visibility return,
// stale sessionStorage markers, and network errors. Duplicate clicks
// are blocked while one checkout attempt is pending; server grants
// remain idempotent by Stripe session / unique purchase rows.
// Usage: node scripts/test-checkout-return.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const app = read('public/app.js');
const db = read('db.js');
const shop = read('public/shop.html');

// Every checkout handler goes through the shared attempt guard.
for (const key of ["'bundle:'", "'xp:'", "'drill:'", "'mock:'", "'report:'",
  "'sponsor-problem'", "'sponsor-potw'"]) {
  assert(app.includes('beginCheckoutAttempt(' + key), 'guarded buy handler ' + key);
}
for (const text of [
  "window.addEventListener('pageshow'",
  "window.addEventListener('focus'",
  "document.addEventListener('visibilitychange'",
  'ptm-checkout-pending',
  'loadBundles(true)',
  'loadXpDeals(true)',
  'loadShop(true)',
  'loadMockShop(true)',
]) assert(app.includes(text), 'checkout return ' + text);
// The old strand-forever shapes are gone.
assert(!app.includes("btn.disabled = true;\n      const { data: out } = await api('/api/bundles/"),
  'bundle handler no longer disables without recovery');
assert(!app.includes("btn.disabled = true;\n      const { data: out } = await api('/api/xp/deals/"),
  'XP handler no longer disables without recovery');
assert(shop.includes('20261220-buyreturn1'), 'cache bust');

// Server grant idempotency the retry relies on.
for (const text of [
  'ON CONFLICT(username, product_id) DO NOTHING',
  'ON CONFLICT(username, mock_test_id, version) DO NOTHING',
  "'xp-purchase:' + sessionId",
  'INSERT OR IGNORE INTO bundle_purchases',
  'INSERT OR IGNORE INTO bundle_credits',
]) assert(db.includes(text), 'idempotent grant ' + text);

// Behavioral test of the extracted pending-state manager.
const start = app.indexOf('const CHECKOUT_PENDING_KEY');
const end = app.indexOf('function catalogRetryHtml');
assert(start > 0 && end > start, 'manager segment found');
const segment = app.slice(start, end);

function makeButton(label) {
  return {
    textContent: label,
    disabled: false,
    dataset: {},
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
  };
}
function makeWorld() {
  const storage = new Map();
  const listeners = {};
  const refreshes = [];
  const buttons = [];
  const world = {
    console,
    setTimeout,
    clearTimeout,
    state: { portalStudent: { username: 'kid' } },
    $: () => ({}),
    $$: () => buttons.filter((b) => b.dataset.buyPending),
    document: {
      hidden: false,
      querySelector: () => buttons.find((b) => b.dataset.buyPending) || null,
      addEventListener: (ev, fn) => { listeners['document:' + ev] = fn; },
    },
    loadMockShop: (force) => refreshes.push(['mocks', force]),
    loadShop: (force) => refreshes.push(['shop', force]),
    loadXpDeals: (force) => refreshes.push(['xp', force]),
    loadBundles: (force) => refreshes.push(['bundles', force]),
    loadXpProfile: () => refreshes.push(['profile', true]),
  };
  world.window = {
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
    location: { href: '' },
  };
  vm.createContext(world);
  vm.runInContext(segment + `
    globalThis.__checkout = {
      beginCheckoutAttempt, finishCheckoutAttempt, navigateToCheckout,
      checkoutAttemptCurrent, readCheckoutMarker,
    };`, world);
  return { world, storage, listeners, refreshes, buttons, api: world.__checkout };
}

// Click once, leave for Stripe, press Back (bfcache pageshow).
{
  const { world, storage, listeners, refreshes, buttons, api } = makeWorld();
  const btn = makeButton('Buy bundle');
  buttons.push(btn);
  const attempt = api.beginCheckoutAttempt('bundle:bundle-starter', btn);
  assert(attempt && btn.disabled && btn.textContent === 'Opening checkout…', 'pending disables');
  assert.strictEqual(api.beginCheckoutAttempt('bundle:bundle-starter', btn), null, 'duplicate click blocked');
  assert.strictEqual(api.beginCheckoutAttempt('xp:xp-100', makeButton('Buy XP')), null, 'second checkout blocked');
  // Focus during the buy API request must not re-enable early.
  listeners.focus();
  assert(btn.disabled, 'focus while requesting keeps pending');
  assert(api.navigateToCheckout(attempt, 'https://buy.stripe.com/example'), 'navigate');
  assert.strictEqual(world.window.location.href, 'https://buy.stripe.com/example');
  assert.strictEqual(JSON.parse(storage.get('ptm-checkout-pending')).state, 'navigating', 'marker navigating');
  // Back button: bfcache restores disabled DOM + old JS state.
  listeners.pageshow({ persisted: true });
  assert(!btn.disabled && btn.textContent === 'Buy bundle', 'pageshow re-enables with original label');
  assert(!storage.has('ptm-checkout-pending'), 'marker cleared');
  assert.deepStrictEqual(refreshes, [['mocks', true], ['shop', true], ['xp', true], ['bundles', true], ['profile', true]],
    'signed-in catalogs and credits force-refresh');
  // Retry works after return.
  const retry = api.beginCheckoutAttempt('bundle:bundle-starter', btn);
  assert(retry && btn.disabled, 'retry allowed');
  api.finishCheckoutAttempt(retry);
  assert(!btn.disabled && btn.textContent === 'Buy bundle', 'error finish re-enables');
}

// Return via focus/visibility without pageshow (redirect blocked,
// tab switch back) also resets a navigating attempt.
{
  const { listeners, buttons, api } = makeWorld();
  const btn = makeButton('Buy 100 XP');
  buttons.push(btn);
  const attempt = api.beginCheckoutAttempt('xp:xp-100', btn);
  api.navigateToCheckout(attempt, 'https://buy.stripe.com/example');
  listeners.focus();
  assert(!btn.disabled && btn.textContent === 'Buy 100 XP', 'focus return re-enables');
}

// Stale marker from an earlier page lifecycle clears on load/focus.
{
  const { storage, listeners, refreshes, api } = makeWorld();
  storage.set('ptm-checkout-pending', JSON.stringify({
    key: 'bundle:bundle-starter', state: 'requesting', at: Date.now() - 60000,
  }));
  listeners.focus();
  assert(!storage.has('ptm-checkout-pending'), 'stale marker cleared on focus');
  assert(refreshes.length >= 4, 'stale return refreshes catalogs');
  assert.strictEqual(api.readCheckoutMarker(), null);
}

console.log('checkout return tests passed');
