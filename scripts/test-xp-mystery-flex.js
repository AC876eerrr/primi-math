// Mystery box, seasonal XP items, vote, and retired-item grandfathering.
// Usage: node scripts/test-xp-mystery-flex.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function staticChecks() {
  const server = read('server.js');
  const shop = read('public/shop.html');
  const faq = read('public/faq.html');
  for (const text of [
    'Mystery box', '75 XP', 'Common 60%', 'Rare 25%', 'Epic 12%', 'Legendary 3%',
    'Duplicate cosmetic gives', '20 XP back',
    'Pi Day badge: 31 XP, March 1 to March 31',
    'Christmas hat: 50 XP, December 1 to December 31',
    'New Year fireworks banner: 100 XP, December 31 to January 31',
    'Vote next theme: 5 XP, 1 vote a day',
  ]) assert(shop.includes(text), 'shop copy ' + text);
  for (const text of ['Mystery box: 75 XP', 'Common 60%, Rare 25%, Epic 12%, Legendary 3%',
    'Pi Day badge 31 XP', 'Christmas hat 50 XP', 'fireworks banner 100 XP',
    'Vote next theme: 5 XP, 1 vote a day']) {
    assert(faq.includes(text), 'faq copy ' + text);
  }
  assert(server.includes("{ rarity: 'common', percent: 60 }"));
  assert(server.includes("{ rarity: 'rare', percent: 25 }"));
  assert(server.includes("{ rarity: 'epic', percent: 12 }"));
  assert(server.includes("{ rarity: 'legendary', percent: 3 }"));
  assert(server.includes('duplicateRefund: 20'));
  for (const group of ['earn','buy','redeem','cosmetics','seasonal','vote','mystery','badges']) {
    assert(shop.includes('data-xp-group="' + group + '"'), 'xp group chip ' + group);
    assert(shop.includes('data-xp-section="' + group + '"'), 'xp group section ' + group);
  }
  assert(!shop.includes('Pick a color to preview'), 'preview copy deleted');
  for (const text of ['Prime pet', 'prime-pet', 'Animated username:', 'Cursor trail:', 'Supporters wall name:', 'Birthday banner:']) {
    assert(!shop.includes(text) && !faq.includes(text), 'slim shop copy excludes ' + text);
  }
  assert(!server.includes('prime-pet') && !read('public/app.js').includes('prime-pet'), 'pet deleted everywhere');
  const app = read('public/app.js'); const css = read('public/styles.css');
  assert(app.includes('xpCosmeticPreview') && app.includes('xp-firework f1') && app.includes('New Year fireworks'), 'fireworks actual preview and portal label');
  assert(css.includes('@keyframes xp-firework-burst'), 'animated fireworks banner');
  assert(app.includes("data-xp-theme-redeem"), 'self-serve theme button');
}

async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start');
}
function cookieJar() {
  const jar = new Map();
  return {
    async fetch(url, options = {}) {
      const headers = { ...(options.headers || {}) };
      if (jar.size) headers.cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ');
      const res = await fetch(url, { ...options, headers, redirect: 'manual' });
      const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
      for (const line of set) {
        const pair = String(line).split(';')[0];
        const eq = pair.indexOf('=');
        if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      return res;
    },
  };
}
async function jsonFetch(jar, url, options = {}) {
  const res = await jar.fetch(url, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  return { status: res.status, data: await res.json() };
}

async function main() {
  staticChecks();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-mystery-'));
  const dbPath = path.join(dir, 'test.db');
  const port = 3238;
  process.env.DB_PATH = dbPath;
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  const db = require('../db');
  await db.ensureReady();
  const bcrypt = require('bcryptjs');
  const hash = await bcrypt.hash('pass1234', 4);
  const rich = await db.createUser('Flex Kid', 7, 'division-2', 'parent@example.com',
    '2013-01-01', 'Test School', 'USA', 'TX', 'flex_kid', hash);
  const poor = await db.createUser('Poor Kid', 6, 'division-1', 'parent2@example.com',
    '2015-01-01', 'Test School', 'USA', 'TX', 'poor_kid', hash);
  await db.registerForContest(rich.id, '2027-02-20'); // 20 earned XP
  await db.recordXpPurchase(rich, 'xp-2500', 10000, 'cs_test_flex_seed');
  // Grandfather: retired items owned before the slim-down stay equipable.
  for (const [id, category] of [
    ['animated-username:rainbow-primes', 'animated-username'],
    ['cursor-trail:prime-sparkles', 'cursor-trail'],
    ['supporters-wall:prime-supporter', 'supporters-wall'],
    ['birthday-banner:confetti-cake', 'birthday-banner'],
    ['username-color:sunset', 'username-color'],
  ]) await db.redeemXpCosmetic('flex_kid', { id, category, cost: 0 }, 'test-grandfather');
  // Deleted pet ownership/equip rows must be hidden, never break profile.
  await db.redeemXpCosmetic('flex_kid', { id: 'prime-pet:pet-2', category: 'prime-pet', cost: 0 }, 'test-deleted');
  await db.equipXpCosmetic('flex_kid', 'prime-pet', 'prime-pet:pet-2');

  const env = {
    ...process.env, DB_PATH: dbPath, PORT: String(port),
    BASE_URL: 'http://localhost:' + port, ORGANIZER_PASSWORD: 'org-pass',
  };
  delete env.TURSO_DATABASE_URL;
  delete env.TURSO_AUTH_TOKEN;
  delete env.TEST_SITE_MODE;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = 'http://localhost:' + port;
  try {
    await waitFor(base + '/health');
    const jar = cookieJar();
    let r = await jsonFetch(jar, base + '/api/portal/login', {
      method: 'POST', body: JSON.stringify({ username: 'flex_kid', password: 'pass1234' }),
    });
    assert.equal(r.status, 200, 'login rich');
    r = await jsonFetch(jar, base + '/api/xp/profile');
    assert.equal(r.data.lifetimeXp, 20, 'purchased XP not lifetime');
    assert.equal(r.data.badgeProgress.nextBadge.name, 'Prime Starter', 'badges earned only');
    assert.deepEqual(r.data.mysteryBox.odds.map((o) => [o.rarity, o.percent, o.items.length]), [
      ['common', 60, 9], ['rare', 25, 9], ['epic', 12, 9], ['legendary', 3, 9],
    ], 'exact mystery odds and pool');
    assert.equal(r.data.mysteryBox.cost, 75);
    assert.equal(r.data.mysteryBox.duplicateRefund, 20);
    const byId = Object.fromEntries(r.data.cosmetics.items.map((c) => [c.id, c]));
    assert.equal(byId['seasonal-badge:pi-day'].cost, 31);
    assert.equal(byId['seasonal-hat:christmas-hat'].cost, 50);
    assert.equal(byId['profile-banner:fireworks'].cost, 100);
    assert.equal(byId['animated-username:rainbow-primes'].retired, true, 'owned retired shown');
    assert.equal(byId['cursor-trail:prime-sparkles'].owned, true, 'owned retired grandfathered');
    assert.ok(!byId['animated-username:gold-shimmer'], 'unowned retired hidden');
    assert.ok(!byId['username-color:rose'], 'unowned trimmed variant hidden');
    assert.equal(byId['username-color:sunset'].owned, true, 'owned trimmed variant grandfathered');
    assert.ok(!Object.keys(byId).some((id) => id.includes('pet')), 'no pet items in profile');
    assert.equal(r.data.cosmetics.equipped['prime-pet'], undefined, 'deleted pet equip hidden');
    assert.ok(!r.data.mysteryBox.odds.some((o) => o.items.some((i) => /\bpet\b|cursor/i.test(i.id + i.name))), 'mystery pool slim');
    assert.equal(r.data.themeVote.cost, 5);
    assert.equal(r.data.themeVote.votedToday, false);

    // Seasonal lock: at least one seasonal item is out of season on any date.
    const locked = r.data.cosmetics.items.find((c) => c.season && c.available === false);
    assert.ok(locked, 'one seasonal item locked live');
    const beforeLocked = r.data.spendableXp;
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/redeem', {
      method: 'POST', body: JSON.stringify({ itemId: locked.id }),
    });
    assert.equal(r.status, 400, 'seasonal locked redeem blocked');
    assert.match(r.data.error, /Coming soon/);
    r = await jsonFetch(jar, base + '/api/xp/profile');
    assert.equal(r.data.spendableXp, beforeLocked, 'locked seasonal spends nothing');

    // Mystery-only items cannot be direct redeemed.
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/redeem', {
      method: 'POST', body: JSON.stringify({ itemId: 'profile-banner:prime-infinity' }),
    });
    assert.equal(r.status, 400, 'mystery only direct redeem blocked');
    assert.match(r.data.error, /mystery box only/);

    // Open a box: new cosmetic, exact spend, retry idempotent.
    const beforeBox = (await jsonFetch(jar, base + '/api/xp/profile')).data.spendableXp;
    r = await jsonFetch(jar, base + '/api/xp/mystery-box/open', {
      method: 'POST', body: JSON.stringify({ requestId: 'mystery-test-1' }),
    });
    assert.equal(r.status, 200, 'open mystery box');
    assert.ok(['common', 'rare', 'epic', 'legendary'].includes(r.data.mysteryResult.rarity));
    assert.equal(r.data.mysteryResult.duplicate, false);
    assert.equal(r.data.spendableXp, beforeBox - 75, 'mystery box spends 75');
    const wonId = r.data.mysteryResult.item.id;
    assert.ok(r.data.cosmetics.items.find((c) => c.id === wonId).owned, 'won cosmetic owned');
    r = await jsonFetch(jar, base + '/api/xp/mystery-box/open', {
      method: 'POST', body: JSON.stringify({ requestId: 'mystery-test-1' }),
    });
    assert.equal(r.data.mysteryResult.alreadyOpened, true, 'mystery retry idempotent');
    assert.equal(r.data.mysteryResult.item.id, wonId);
    assert.equal(r.data.spendableXp, beforeBox - 75, 'mystery retry spends nothing');

    // Own the whole pool through organizer grants, then duplicate refund.
    const org = cookieJar();
    r = await jsonFetch(org, base + '/api/organizer/login', {
      method: 'POST', body: JSON.stringify({ password: 'org-pass' }),
    });
    assert.equal(r.status, 200, 'organizer login');
    const profile = (await jsonFetch(jar, base + '/api/xp/profile')).data;
    for (const odd of profile.mysteryBox.odds) {
      for (const item of odd.items) {
        if (profile.cosmetics.items.find((c) => c.id === item.id).owned) continue;
        r = await jsonFetch(org, base + '/api/organizer/xp-grant', {
          method: 'POST',
          body: JSON.stringify({ username: 'flex_kid', kind: 'cosmetic', cosmeticId: item.id, note: 'test pool' }),
        });
        assert.equal(r.status, 200, 'organizer grants pool item ' + item.id);
      }
    }
    const beforeDup = (await jsonFetch(jar, base + '/api/xp/profile')).data.spendableXp;
    r = await jsonFetch(jar, base + '/api/xp/mystery-box/open', {
      method: 'POST', body: JSON.stringify({ requestId: 'mystery-test-duplicate' }),
    });
    assert.equal(r.status, 200, 'open duplicate box');
    assert.equal(r.data.mysteryResult.duplicate, true);
    assert.equal(r.data.mysteryResult.xpRefunded, 20, 'duplicate gives 20 XP back');
    assert.equal(r.data.spendableXp, beforeDup - 55, 'duplicate net cost 55');
    r = await jsonFetch(jar, base + '/api/xp/mystery-box/open', {
      method: 'POST', body: JSON.stringify({ requestId: 'mystery-test-duplicate' }),
    });
    assert.equal(r.data.spendableXp, beforeDup - 55, 'duplicate retry spends nothing');

    // Retired flex: new redeem blocked, owned grandfather equip works.
    for (const itemId of ['animated-username:gold-shimmer', 'cursor-trail:comet',
      'birthday-banner:prime-party']) {
      r = await jsonFetch(jar, base + '/api/xp/cosmetics/redeem', {
        method: 'POST', body: JSON.stringify({ itemId }),
      });
      assert.equal(r.status, 400, 'retired redeem blocked ' + itemId);
      assert.match(r.data.error, /retired/);
    }
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/redeem', {
      method: 'POST', body: JSON.stringify({ itemId: 'prime-pet:pet-2' }),
    });
    assert.equal(r.status, 404, 'deleted pet redeem gone');
    for (const [itemId, category] of [
      ['animated-username:rainbow-primes', 'animated-username'],
      ['cursor-trail:prime-sparkles', 'cursor-trail'],
      ['supporters-wall:prime-supporter', 'supporters-wall'],
      ['birthday-banner:confetti-cake', 'birthday-banner'],
    ]) {
      r = await jsonFetch(jar, base + '/api/xp/cosmetics/equip', {
        method: 'POST', body: JSON.stringify({ category, itemId }),
      });
      assert.equal(r.data.cosmetics.equipped[category], itemId, 'grandfather equip ' + itemId);
    }
    r = await jsonFetch(cookieJar(), base + '/api/xp/supporters-wall');
    assert.ok(r.data.supporters.some((x) => x.username === 'flex_kid'), 'grandfather supporters data kept');
    assert.ok(!JSON.stringify(r.data).includes('parent@example.com'), 'supporters wall no email');

    // Vote next theme: spend once, retry idempotent, counts update.
    const beforeVote = (await jsonFetch(jar, base + '/api/xp/profile')).data.spendableXp;
    r = await jsonFetch(jar, base + '/api/xp/theme-vote', {
      method: 'POST', body: JSON.stringify({ optionId: 'space-primes', requestId: 'vote-test-1' }),
    });
    assert.equal(r.status, 200, 'theme vote');
    assert.equal(r.data.spendableXp, beforeVote - 5);
    assert.equal(r.data.themeVote.counts['space-primes'], 1);
    assert.equal(r.data.themeVote.votedToday, true);
    r = await jsonFetch(jar, base + '/api/xp/theme-vote', {
      method: 'POST', body: JSON.stringify({ optionId: 'ocean-quest', requestId: 'vote-test-2' }),
    });
    assert.equal(r.status, 400, 'second vote same CT day blocked');
    assert.match(r.data.error, /already voted today/);
    r = await jsonFetch(jar, base + '/api/xp/profile');
    assert.equal(r.data.spendableXp, beforeVote - 5, 'daily blocked vote spends nothing');

    // Self-serve theme color: redeem 15 XP, equip, unequip to lime.
    const beforeTheme = r.data.spendableXp;
    r = await jsonFetch(jar, base + '/api/xp/themes/redeem', {
      method: 'POST', body: JSON.stringify({ themeId: 'ocean' }),
    });
    assert.equal(r.status, 200, 'self-serve theme redeem');
    assert.equal(r.data.spendableXp, beforeTheme - 15, 'theme spends 15');
    assert.equal(r.data.activeTheme, 'ocean', 'theme equipped on redeem');
    assert.ok(r.data.themes.find((t) => t.id === 'ocean').unlocked, 'theme owned');
    r = await jsonFetch(jar, base + '/api/xp/themes/redeem', {
      method: 'POST', body: JSON.stringify({ themeId: 'ocean' }),
    });
    assert.equal(r.data.spendableXp, beforeTheme - 15, 'owned theme redeem spends nothing');
    r = await jsonFetch(jar, base + '/api/xp/active-theme', {
      method: 'POST', body: JSON.stringify({ themeId: 'lime' }),
    });
    assert.equal(r.data.activeTheme, 'lime', 'theme unequip to lime');
    r = await jsonFetch(jar, base + '/api/xp/active-theme', {
      method: 'POST', body: JSON.stringify({ themeId: 'ocean' }),
    });
    assert.equal(r.data.activeTheme, 'ocean', 'owned theme equip anytime');

    // Owned fireworks banner equips anytime, even out of season.
    r = await jsonFetch(org, base + '/api/organizer/xp-grant', {
      method: 'POST',
      body: JSON.stringify({ username: 'flex_kid', kind: 'cosmetic', cosmeticId: 'profile-banner:fireworks', note: 'test fireworks' }),
    });
    assert.equal(r.status, 200, 'grant fireworks banner');
    r = await jsonFetch(jar, base + '/api/xp/cosmetics/equip', {
      method: 'POST', body: JSON.stringify({ category: 'profile-banner', itemId: 'profile-banner:fireworks' }),
    });
    assert.equal(r.status, 200, 'equip owned fireworks anytime');
    assert.equal(r.data.cosmetics.equipped['profile-banner'], 'profile-banner:fireworks');
    assert.ok(r.data.cosmetics.items.find((c) => c.id === 'profile-banner:fireworks').owned);
    assert.equal(r.data.themeVote.mine['space-primes'], 1);
    r = await jsonFetch(jar, base + '/api/xp/theme-vote', {
      method: 'POST', body: JSON.stringify({ optionId: 'space-primes', requestId: 'vote-test-1' }),
    });
    assert.equal(r.data.voteResult.alreadyVoted, true);
    assert.equal(r.data.spendableXp, beforeVote - 120, 'vote retry spends nothing after 5 XP vote and 15 XP theme');
    assert.equal(r.data.themeVote.counts['space-primes'], 1);

    // Insufficient XP: mystery, vote, and flex all blocked, nothing spent.
    const poorJar = cookieJar();
    r = await jsonFetch(poorJar, base + '/api/portal/login', {
      method: 'POST', body: JSON.stringify({ username: 'poor_kid', password: 'pass1234' }),
    });
    assert.equal(r.status, 200, 'login poor');
    r = await jsonFetch(poorJar, base + '/api/xp/mystery-box/open', {
      method: 'POST', body: JSON.stringify({ requestId: 'mystery-poor-1' }),
    });
    assert.equal(r.status, 400, 'insufficient mystery');
    assert.match(r.data.error, /mystery box costs 75 XP/);
    r = await jsonFetch(poorJar, base + '/api/xp/theme-vote', {
      method: 'POST', body: JSON.stringify({ optionId: 'ocean-quest', requestId: 'vote-poor-1' }),
    });
    assert.equal(r.status, 400, 'insufficient vote');
    r = await jsonFetch(poorJar, base + '/api/xp/cosmetics/redeem', {
      method: 'POST', body: JSON.stringify({ itemId: 'supporters-wall:prime-supporter' }),
    });
    assert.equal(r.status, 400, 'retired supporters wall blocked');
    r = await jsonFetch(poorJar, base + '/api/xp/profile');
    assert.equal(r.data.spendableXp, 0, 'insufficient spends nothing');
    assert.ok(!r.data.cosmetics.items.find((c) => c.id === 'supporters-wall:prime-supporter'), 'unowned retired hidden');
  } catch (e) {
    e.message += '\nServer log:\n' + log.slice(-4000);
    throw e;
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('xp mystery, seasonal, vote, and retired grandfather tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
