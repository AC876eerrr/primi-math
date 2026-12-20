// Cosmetic equip persistence: sequential + concurrent equips on the
// test-site guest, reload profile, same username, all categories stay.
// Also: a slow session lookup must error, never mint a new identity.
// Usage: node scripts/test-cosmetic-equip-persistence.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const root = path.join(__dirname, '..');

async function sessionStoreCheck() {
  const { createSessionStore } = require('../session-store');
  class Store {}
  const slowDb = {
    getSession: () => new Promise((r) => setTimeout(() => r('{"signupId":7}'), 200)),
    setSession: async () => {}, touchSession: async () => {},
    destroySession: async () => {}, clearExpiredSessions: async () => {},
  };
  const store = createSessionStore({ Store }, slowDb, { getTimeoutMs: 30 });
  const out = await new Promise((resolve) => store.get('sid', (err, sess) => resolve({ err, sess })));
  assert(out.err, 'slow session lookup errors instead of returning guest null');
  assert.equal(out.sess, undefined);
}

function jarFetch(jar) {
  return async (url, options = {}) => {
    const headers = { ...(options.headers || {}) };
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ');
    const res = await fetch(url, { ...options, headers, redirect: 'manual' });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const line of set) {
      const pair = String(line).split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch (_) { data = text; }
    return { status: res.status, data };
  };
}

async function main() {
  await sessionStoreCheck();
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert(app.includes('queueXpMutation'), 'client serializes cosmetic mutations');
  assert(app.includes('xpProfileSeq'), 'stale profile loads cannot overwrite equips');
  assert(!app.includes('New Year fireworks</span>'), 'no banner text label');
  assert(!app.includes('Pi Day badge</span>'), 'no pi text chip');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'equip-'));
  const port = 3293;
  const base = 'http://localhost:' + port;
  const env = {
    ...process.env, DB_PATH: path.join(dir, 'test.db'), PORT: String(port),
    BASE_URL: base, ORGANIZER_PASSWORD: 'org-pass',
    TEST_SITE_MODE: '1', TEST_SITE_PASSWORD: 'gate-pass',
  };
  delete env.TURSO_DATABASE_URL; delete env.TURSO_AUTH_TOKEN;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) {
      try { up = (await fetch(base + '/health')).ok; } catch (_) {}
      if (!up) await new Promise((r) => setTimeout(r, 250));
    }
    assert(up, 'server starts: ' + log.slice(-400));
    const jar = new Map();
    const req = jarFetch(jar);
    let r = await req(base + '/__test-login', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=gate-pass',
    });
    assert.equal(r.status, 303, 'gate login');
    r = await req(base + '/api/xp/profile');
    assert.equal(r.status, 200);
    const username = r.data.username;
    assert(username.startsWith('test_guest_'), 'test guest identity');
    const picks = [
      ['username-color', 'username-color:ocean'],
      ['avatar-frame', 'avatar-frame:prime-ring'],
      ['profile-banner', 'profile-banner:aurora'],
      ['certificate-frame', 'certificate-frame:gold-foil'],
      ['seasonal-badge', 'seasonal-badge:pi-day'],
      ['seasonal-hat', 'seasonal-hat:christmas-hat'],
    ];
    const equip = ([category, itemId]) => req(base + '/api/xp/cosmetics/equip', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ category, itemId }),
    });
    // Sequential, like tapping each Equip and waiting.
    for (const pick of picks) {
      r = await equip(pick);
      assert.equal(r.status, 200, 'equip ' + pick[1]);
      assert.equal(r.data.username, username, 'same guest');
      assert.equal(r.data.cosmetics.equipped[pick[0]], pick[1]);
    }
    // Concurrent replacements in different categories + fireworks
    // replacing aurora inside profile-banner only.
    const swaps = [
      ['username-color', 'username-color:gold'],
      ['avatar-frame', 'avatar-frame:gold-laurel'],
      ['profile-banner', 'profile-banner:fireworks'],
    ];
    const results = await Promise.all(swaps.map(equip));
    for (const out of results) assert.equal(out.status, 200, 'concurrent equip');
    // Reload profile (portal/shop check) and portal identity.
    r = await req(base + '/api/xp/profile');
    assert.equal(r.data.username, username, 'identity stable after reload');
    assert.deepEqual(r.data.cosmetics.equipped, {
      'avatar-frame': 'avatar-frame:gold-laurel',
      'certificate-frame': 'certificate-frame:gold-foil',
      'profile-banner': 'profile-banner:fireworks',
      'seasonal-badge': 'seasonal-badge:pi-day',
      'seasonal-hat': 'seasonal-hat:christmas-hat',
      'username-color': 'username-color:gold',
    }, 'all categories persist, banner collision only replaces banner');
    assert.deepEqual(
      r.data.cosmetics.items.filter((c) => c.equipped).map((c) => c.id).sort(),
      Object.values(r.data.cosmetics.equipped).sort(), 'item equipped flags match');
    r = await req(base + '/api/portal/me');
    assert.equal(r.data.student.username, username, 'portal same guest');
    console.log('cosmetic equip persistence ok');
  } finally {
    child.kill();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
