const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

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
async function runMode(testMode, port) {
  const dbPath = path.join(os.tmpdir(), 'primi-guest-' + port + '-' + Date.now() + '.db');
  const env = { ...process.env, DB_PATH: dbPath, PORT: String(port), BASE_URL: 'http://localhost:' + port, ORGANIZER_PASSWORD: 'org-pass', CONTEST_DATE_OVERRIDE: '2026-12-19' };
  if (testMode) { env.TEST_SITE_MODE = '1'; env.TEST_SITE_PASSWORD = 'gate-pass'; }
  else { delete env.TEST_SITE_MODE; delete env.TEST_SITE_PASSWORD; }
  const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  try {
    await waitFor('http://localhost:' + port + '/health');
    const jar = cookieJar();
    if (!testMode) {
      const me = await jar.fetch('http://localhost:' + port + '/api/portal/me');
      assert.strictEqual(me.status, 401, 'live still requires login');
      const guest = await jar.fetch('http://localhost:' + port + '/api/test-guest/division', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ division: 'division-1' }) });
      assert.strictEqual(guest.status, 404, 'live has no test guest endpoint');
      // Before the Jan 4, 2027 launch, live POTW shows no problem,
      // so the shifted December problems do not repeat early.
      let res = await jar.fetch('http://localhost:' + port + '/api/potw');
      let data = await res.json();
      assert.strictEqual(data.started, false, 'live POTW not started before January');
      assert.strictEqual(data.launchWeekStart, '2027-01-04');
      assert.strictEqual(data.problems.length, 0, 'live POTW hidden before launch');
      assert.strictEqual(data.prompt, null, 'live POTW prompt hidden before launch');
      res = await jar.fetch('http://localhost:' + port + '/api/potw-sponsors');
      data = await res.json();
      assert.strictEqual(data.weeks[0].weekStart, '2027-01-04', 'sponsor weeks start at launch');
      return;
    }
    let res = await jar.fetch('http://localhost:' + port + '/portal.html');
    assert.strictEqual(res.status, 401, 'test gate still required first');
    res = await jar.fetch('http://localhost:' + port + '/__test-login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=gate-pass' });
    assert.strictEqual(res.status, 303);
    res = await jar.fetch('http://localhost:' + port + '/api/portal/me');
    let data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.student.testGuest, true);
    assert.strictEqual(data.student.division, 'division-2');
    const d2 = data.student.username;
    res = await jar.fetch('http://localhost:' + port + '/api/test-guest/division', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ division: 'division-1' }) });
    data = await res.json();
    assert.strictEqual(data.student.division, 'division-1');
    assert.notStrictEqual(data.student.username, d2);
    res = await jar.fetch('http://localhost:' + port + '/api/mock-tests/mine');
    data = await res.json();
    assert.strictEqual(data.ok, true);
    assert.ok(data.tests.length >= 20, 'all mocks available to guest');
    res = await jar.fetch('http://localhost:' + port + '/api/test/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paperReady: true, aloneAgreement: true, rulesAgreement: true }) });
    data = await res.json();
    assert.strictEqual(data.ok, true, 'guest can start contest: ' + JSON.stringify(data));
    assert.strictEqual(data.problems.length, 15);
    // Problem of the Week must be present for a test guest with no
    // account: both divisions, XP line, and a working submit.
    res = await jar.fetch('http://localhost:' + port + '/problem-of-the-week.html');
    assert.strictEqual(res.status, 200);
    assert.ok((await res.text()).includes('Problem of the Week'), 'POTW page present on test site');
    res = await jar.fetch('http://localhost:' + port + '/api/potw');
    data = await res.json();
    assert.strictEqual(data.ok, true);
    assert.strictEqual(data.started, true, 'test site keeps POTW open before launch');
    assert.strictEqual(data.weekStart, '2027-01-04', 'test site previews the launch week');
    assert.strictEqual(data.problems.length, 2, 'guest sees both POTW divisions: ' + JSON.stringify(data).slice(0, 300));
    assert.strictEqual(typeof data.totalXp, 'number', 'guest POTW includes totalXp');
    const potwId = data.problems[0].id;
    res = await jar.fetch('http://localhost:' + port + '/api/potw/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ problemId: potwId, answer: 'A' }) });
    data = await res.json();
    assert.strictEqual(data.ok, true, 'guest can submit POTW: ' + JSON.stringify(data));
    res = await jar.fetch('http://localhost:' + port + '/api/organizer/me');
    assert.strictEqual(res.status, 401, 'guest does not get organizer access');
    res = await jar.fetch('http://localhost:' + port + '/register.html');
    assert.strictEqual(res.status, 302);
    assert.strictEqual(res.headers.get('location'), '/portal.html');
  } catch (e) {
    e.message += '\nServer log:\n' + log.slice(-3000);
    throw e;
  } finally {
    child.kill('SIGTERM');
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
}
(async () => {
  await runMode(true, 3211);
  await runMode(false, 3212);
  console.log('test guest checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
