const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
function htmlFiles(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? htmlFiles(p) : (e.name.endsWith('.html') ? [p] : []);
  });
}
const pages = [...htmlFiles('public'), ...htmlFiles('private')];
for (const p of pages) {
  const t = read(p);
  assert(!/© 2026 Primi Math™|&copy; 2026 Primi Math&trade;/.test(t), p + ' old copyright');
  assert(!/<p class="foot-contact"><a href="\/shop\.html#xp-shop">XP Shop<\/a>/.test(t), p + ' footer XP Shop');
  assert(!/<footer[^>]*><p><a href="\/shop\.html#xp-shop">XP Shop<\/a>/.test(t), p + ' footer XP Shop');
  assert(!/not a company|run by a student/.test(t), p + ' stale operator copy');
}
for (const p of ['public/about-founder.html','public/terms.html','public/privacy.html','public/sponsorship.html','public/shop.html','public/support-thanks.html','public/faq.html','public/register.html','public/certificate.html','private/organizer.html','lib/email.js']) {
  assert(read(p).includes('Primi Math LLC'), p + ' LLC');
}
assert(read('public/index.html').includes("Two is the only even prime, that's why it's odd."), 'slogan unchanged');
assert(read('public/shop.html').includes('id="xp-shop"') || read('public/shop.html').includes('XP Shop'), 'Shop XP tab kept');
assert(read('public/portal.html').includes('/scoring.html'), 'portal scoring kept');
assert(read('public/contest.html').includes('/scoring.html'), 'contest scoring kept');
console.log('LLC copy checks passed for ' + pages.length + ' pages');
