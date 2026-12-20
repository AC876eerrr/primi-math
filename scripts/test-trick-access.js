const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');

async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start: ' + url);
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

async function json(jar, url, options) {
  const res = await jar.fetch(url, options);
  return { status: res.status, data: await res.json() };
}
function post(body) {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

async function runMode(testMode, port) {
  const dbPath = path.join(os.tmpdir(), 'primi-trick-access-' + port + '-' + Date.now() + '.db');
  const preloadPath = path.join(os.tmpdir(), 'primi-trick-date-' + port + '-' + Date.now() + '.js');
  // Live Trick opens Jan 2, 2027. Pin the child server clock just
  // after opening so the signed-out gate can be tested before then.
  fs.writeFileSync(preloadPath, [
    'const RealDate = Date;',
    'const fixed = new RealDate("2027-01-02T17:00:00.000Z").getTime();',
    'class FakeDate extends RealDate {',
    '  constructor(...args) { super(...(args.length ? args : [fixed])); }',
    '  static now() { return fixed; }',
    '}',
    'global.Date = FakeDate;',
  ].join('\n'));
  const env = {
    ...process.env,
    DB_PATH: dbPath,
    PORT: String(port),
    BASE_URL: 'http://localhost:' + port,
    ORGANIZER_PASSWORD: 'org-pass',
    NODE_OPTIONS: '--require ' + preloadPath,
  };
  if (testMode) { env.TEST_SITE_MODE = '1'; env.TEST_SITE_PASSWORD = 'gate-pass'; }
  else { delete env.TEST_SITE_MODE; delete env.TEST_SITE_PASSWORD; }
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  try {
    await waitFor('http://localhost:' + port + '/health');
    const jar = cookieJar();
    if (testMode) {
      let res = await jar.fetch('http://localhost:' + port + '/__test-login', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'password=gate-pass',
      });
      assert.strictEqual(res.status, 303, 'test gate login');
      let pageRes = await jar.fetch('http://localhost:' + port + '/');
      let pageText = await pageRes.text();
      assert.ok(pageText.includes('Test site: this trick and all 10 sets are open now.'), 'test homepage trick copy');
      assert.ok(!/61 tricks|6 courses|61-week|Trick courses/.test(pageText), 'test homepage exposes no course library');
      assert.ok(!pageText.includes('Sets 2 to 10 are free with sign up'), 'test homepage has no signup gate copy');
      pageRes = await jar.fetch('http://localhost:' + port + '/trick-of-the-week.html');
      pageText = await pageRes.text();
      assert.ok(pageText.includes('Test site: this trick and all 10 sets are open now.'), 'test trick page copy');
      assert.ok(!/61 tricks|6 courses|61-week|Trick courses|api\/trick-library/.test(pageText), 'test trick page exposes no course library');
      let out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week');
      assert.strictEqual(out.data.started, true);
      assert.strictEqual(out.data.testSiteMode, true);
      assert.strictEqual(out.data.canPlayAllSets, true, 'test guest can play every set');
      for (const setIndex of [0, 1, 9]) {
        out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week/start', post({ setIndex }));
        assert.strictEqual(out.status, 200, 'test guest starts set ' + (setIndex + 1) + ': ' + JSON.stringify(out.data));
        assert.strictEqual(out.data.problems.length, 10);
      }
      return;
    }

    // Signed out live: Set 1 only. Future course material is private.
    let out = await json(jar, 'http://localhost:' + port + '/api/trick-library');
    assert.strictEqual(out.status, 404, 'course library API is not served');
    out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week?week=2027-01-09');
    assert.strictEqual(out.data.started, false, 'future trick lesson is not served');
    assert.ok(!out.data.examples && !out.data.steps, 'future lesson content is private');
    out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week/start', post({ setIndex: 0, weekStart: '2027-01-09' }));
    assert.strictEqual(out.status, 404, 'future trick set cannot start');
    out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week');
    assert.strictEqual(out.data.started, true);
    assert.strictEqual(out.data.signedIn, false);
    assert.strictEqual(out.data.freeSetCount, 1);
    assert.strictEqual(out.data.canPlayAllSets, false);
    out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week/start', post({ setIndex: 0 }));
    assert.strictEqual(out.status, 200, 'signed out can start Set 1: ' + JSON.stringify(out.data));
    assert.strictEqual(out.data.problems.length, 10);
    const set1Attempt = out.data.attemptId;
    out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week/submit', post({ attemptId: set1Attempt, answers: Array(10).fill('') }));
    assert.strictEqual(out.status, 200, 'signed out can submit Set 1: ' + JSON.stringify(out.data));
    for (const setIndex of [1, 9]) {
      out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week/start', post({ setIndex }));
      assert.strictEqual(out.status, 401, 'signed out blocked from set ' + (setIndex + 1));
      assert.strictEqual(out.data.code, 'TRICK_SIGNUP_REQUIRED');
      assert.strictEqual(out.data.registerUrl, '/register.html');
    }

    // Signed in live: every set opens.
    out = await json(jar, 'http://localhost:' + port + '/api/register', post({
      studentName: 'Test Student',
      grade: 8,
      parentEmail: 'parent@example.com',
      birthdate: '2013-06-01',
      school: 'Test School',
      country: 'USA',
      state: 'Texas',
      username: 'prime_runner',
      password: 'password123',
      parentConsent: true,
    }));
    assert.strictEqual(out.data.ok, true, 'register: ' + JSON.stringify(out.data));
    out = await json(jar, 'http://localhost:' + port + '/api/portal/login', post({ username: 'prime_runner', password: 'password123' }));
    assert.strictEqual(out.data.ok, true, 'login: ' + JSON.stringify(out.data));
    out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week');
    assert.strictEqual(out.data.signedIn, true);
    assert.strictEqual(out.data.canPlayAllSets, true);
    for (const setIndex of [1, 9]) {
      out = await json(jar, 'http://localhost:' + port + '/api/trick-of-the-week/start', post({ setIndex }));
      assert.strictEqual(out.status, 200, 'signed in starts set ' + (setIndex + 1) + ': ' + JSON.stringify(out.data));
      assert.strictEqual(out.data.problems.length, 10);
    }
  } catch (e) {
    e.message += '\nServer log:\n' + log.slice(-3000);
    throw e;
  } finally {
    child.kill('SIGTERM');
    try { fs.unlinkSync(dbPath); } catch (_) {}
    try { fs.unlinkSync(preloadPath); } catch (_) {}
  }
}

(async () => {
  const page = fs.readFileSync(path.join(root, 'public/trick-of-the-week.html'), 'utf8');
  const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  for (const needle of [
    'Set 1 is free with no sign up. Sets 2 to 10 are free with sign up.',
    'Sign up free, then sign in to unlock Set',
    'function canPlaySet(d,i)',
    "locked?'<small>Sign up</small>'",
    'Test site: all 10 sets are open. No sign up, registration, or sign in needed.',
  ]) assert.ok(page.includes(needle), 'trick page copy: ' + needle);
  assert.ok(home.includes('Set 1 is free with no sign up. Sets 2 to 10 are free with sign up.'), 'homepage copy');
  assert.ok(home.includes('A new trick every Saturday at 10:00 AM CT, starting Saturday, January 2, 2027.'), 'homepage first trick copy');
  for (const bad of ['61 tricks', '6 courses', '61-week', 'Trick courses', 'api/trick-library']) {
    assert.ok(!page.includes(bad), 'trick page must not expose: ' + bad);
    assert.ok(!home.includes(bad), 'homepage must not expose: ' + bad);
  }
  assert.ok(!fs.existsSync(path.join(root, 'data/trick-library.json')), 'full trick library data is not in deploy tree');
  const firstTrick = JSON.parse(fs.readFileSync(path.join(root, 'data/trick-of-the-week.json'), 'utf8'));
  assert.strictEqual(firstTrick.title, 'Add to 10 Ones Digit');
  assert.strictEqual(firstTrick.weekStart, '2027-01-02');
  assert.strictEqual(firstTrick.sets.length, 10);
  await runMode(false, 3221);
  await runMode(true, 3222);
  console.log('trick access checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
