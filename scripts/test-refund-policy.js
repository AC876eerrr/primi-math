const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const terms = read('public/terms.html');
for (const text of [
  'id="refund-policy"',
  'Refund policy. All sales are final.',
  'No refunds for anything.',
  'does not offer refunds, exchanges, credits, or cancellations',
  'bundles, XP, mock tests, drill packs, score reports, cosmetics, mystery boxes, sponsor payments, chip-ins, problem sponsorships, Problem of the Week sponsorships, and sponsorship tiers',
  'delivered or credited immediately after payment is confirmed',
  'wrong item, division, level, week, problem, or account',
  'required by law',
  'verifies a duplicate charge or an unauthorized charge',
  'help@primimath.com',
  'Nothing in this policy limits a right that cannot be waived by law.',
]) assert(terms.includes(text), 'terms missing: ' + text);
assert(!terms.includes('buy the wrong test or pack by mistake, email help@primimath.com and tell us what happened, and we will help put it right'), 'old mistaken purchase promise remains');
assert(!terms.includes('support payment is made by mistake, email help@primimath.com and we will help put it right'), 'old sponsor mistake promise remains');

for (const [file, text] of [
  ['public/shop.html', 'All sales are final. No refunds for anything.'],
  ['public/faq.html', 'Can I get a refund?'],
  ['public/sponsorship.html', 'All sponsorship payments are final. No refunds for anything.'],
  ['public/sponsor-problem.html', 'All sales are final. No refunds.'],
  ['public/sponsor-potw.html', 'All sales are final. No refunds.'],
  ['public/app.js', 'All sales are final. No refunds.'],
]) {
  const body = read(file);
  assert(body.includes(text), file + ' missing refund note');
  assert(body.includes('/terms.html#refund-policy'), file + ' missing refund link');
}

function htmlFiles(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? htmlFiles(p) : (e.name.endsWith('.html') ? [p] : []);
  });
}
let footerLinks = 0;
for (const p of htmlFiles('public')) {
  const body = read(p);
  if (body.includes('class="foot-contact"') && body.includes('<a href="/terms.html">Terms</a>')) {
    assert(body.includes('<a href="/terms.html#refund-policy">Refund Policy</a>'), p + ' missing footer refund link');
    footerLinks += 1;
  }
  assert(!body.includes('20261219-llc1'), p + ' stale cache bust');
}
assert(footerLinks >= 25, 'footer refund links found: ' + footerLinks);
assert(read('public/shop.html').includes('20261219-holidayart1'), 'shop cache bust');
assert(read('public/terms.html').includes('20261219-holidayart1'), 'terms cache bust');
console.log('Refund policy checks passed; footer links: ' + footerLinks);
