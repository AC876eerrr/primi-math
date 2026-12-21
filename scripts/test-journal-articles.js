// test-journal-articles.js: 25 Journal articles,
// grouped by category with filters, one live each Friday 5:00 PM CT.
// Usage: node scripts/test-journal-articles.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const { ARTICLES, CATEGORIES, articleOfWeek } = require(path.join(root, 'lib/article-of-week.js'));
const journalHtml = fs.readFileSync(path.join(root, 'public/journal.html'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');

assert.strictEqual(ARTICLES.length, 25, '25 journal articles');
assert.strictEqual(new Set(ARTICLES.map((a) => a.slug)).size, 25, 'unique slugs');
assert.ok(!ARTICLES.some((a) => a.slug === 'choosing-your-division'), 'choosing-your-division deleted');
const heroSrcs = [];
const heroHashes = [];
for (const a of ARTICLES) {
  assert.ok(CATEGORIES.includes(a.category), a.slug + ' has a valid category');
  const page = path.join(root, 'public/journal', a.slug + '.html');
  assert.ok(fs.existsSync(page), a.slug + ' page exists');
  const html = fs.readFileSync(page, 'utf8');
  assert.ok(html.includes('<h1>'), a.slug + ' has h1');
  assert.ok(!/[—–]/.test(html), a.slug + ' has no em/en dash');
  assert.ok(server.includes("'" + a.slug + "'"), a.slug + ' clean-url slug in server');
  assert.ok(sitemap.includes('/journal/' + a.slug + '.html'), a.slug + ' in sitemap');
  assert.ok(journalHtml.includes('/journal/' + a.slug + '.html'), a.slug + ' in journal index');
  const hero = html.match(/<figure class="journal-hero">\s*<img src="([^"]+)"/);
  assert.ok(hero, a.slug + ' has hero image');
  heroSrcs.push(hero[1]);
  const heroPath = path.join(root, 'public', hero[1].replace(/^\//, ''));
  assert.ok(fs.existsSync(heroPath), a.slug + ' hero file exists: ' + hero[1]);
  heroHashes.push(crypto.createHash('sha256').update(fs.readFileSync(heroPath)).digest('hex'));
}
assert.strictEqual(new Set(heroSrcs).size, ARTICLES.length, 'every journal hero image src is unique, no repeats');
assert.strictEqual(new Set(heroHashes).size, ARTICLES.length, 'every journal hero image file is unique, no repeats');
for (const cat of CATEGORIES) {
  assert.ok(journalHtml.includes('journal-section" data-category="' + cat + '"'), cat + ' section in index');
  assert.ok(journalHtml.includes('journal-filter" data-category="' + cat + '"'), cat + ' filter chip in index');
  assert.ok(ARTICLES.some((a) => a.category === cat), cat + ' has articles');
}
// Schedule: existing six first, then the remaining Fridays with no gap.
const at = (iso) => articleOfWeek(new Date(iso));
assert.strictEqual(at('2026-12-21T18:00:00Z').article.slug, 'i-dont-get-it-curiosity', 'Dec 21 live article unchanged');
assert.strictEqual(at('2027-01-15T22:59:00Z').article.slug, 'get-unstuck', 'before Fri 5 PM CT still article 6');
assert.strictEqual(at('2027-01-15T23:00:00Z').article.slug, 'practice-20-minutes-a-day', 'article 7 Fri Jan 15 5 PM CT, no schedule gap');
assert.strictEqual(at('2027-05-21T22:00:00Z').article.slug, 'summer-math-without-burnout', 'article 25 Fri May 21 5 PM CT');

async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start: ' + url);
}

(async () => {
  const port = 3221;
  const dbPath = path.join(os.tmpdir(), 'primi-journal-' + Date.now() + '.db');
  const env = {
    ...process.env, DB_PATH: dbPath, PORT: String(port),
    BASE_URL: 'http://localhost:' + port, ORGANIZER_PASSWORD: 'org-pass',
    ARTICLE_WEEK_NOW: '2027-01-15T23:00:00Z', // Fri Jan 15, 2027, 5:00 PM CT
  };
  delete env.TEST_SITE_MODE;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = 'http://localhost:' + port;
  try {
    await waitFor(base + '/health');
    let res = await fetch(base + '/journal.html');
    assert.strictEqual(res.status, 200, 'journal index 200');
    const index = await res.text();
    assert.ok(index.includes('Article of the Week'), 'featured label');
    assert.ok(index.includes('/journal/practice-20-minutes-a-day.html'), 'current article linked');
    assert.ok(index.includes('journal-filters'), 'filter chips rendered');
    for (const cat of CATEGORIES) assert.ok(index.includes('journal-section" data-category="' + cat + '"'), cat + ' section rendered');
    assert.ok(index.includes('Coming Friday, January 22, 2027 at 5:00 PM CT'), 'next article date shown');
    assert.ok(!index.includes('href="/journal/read-the-problem-twice.html"'), 'upcoming article not linked');
    res = await fetch(base + '/journal/practice-20-minutes-a-day.html');
    assert.strictEqual(res.status, 200, 'current article readable');
    res = await fetch(base + '/journal/read-the-problem-twice.html');
    assert.strictEqual(res.status, 404, 'upcoming article gated');
    res = await fetch(base + '/journal/practice-20-minutes-a-day', { redirect: 'manual' });
    assert.strictEqual(res.status, 301, 'clean slug redirects');
    res = await fetch(base + '/sitemap.xml');
    const xml = await res.text();
    assert.ok(xml.includes('/journal/practice-20-minutes-a-day.html'), 'sitemap lists current article');
    assert.ok(!xml.includes('/journal/read-the-problem-twice.html'), 'sitemap omits gated article');
    console.log('test-journal-articles PASS');
  } catch (e) {
    console.error(log.slice(-2000));
    throw e;
  } finally {
    child.kill();
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
})();
