// test-refresh-resume.js: refresh mid-mock/contest stays in the test.
// Static checks for the session marker + auto-resume wiring, plus a
// throwaway test-site server proving /start resume returns the same
// session, answers, order, mode, and endsAt, and resumeOnly never
// creates a fresh mock attempt.
// Usage: node scripts/test-refresh-resume.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const portal = fs.readFileSync(path.join(root, 'public/portal.html'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const inc = (h, n, label) => assert.ok(h.includes(n), label + ': missing ' + n);

inc(app, "const ACTIVE_TEST_KEY = 'ptm-active-test';", 'active marker key');
inc(app, 'function writeActiveTestMarker(kind)', 'marker write');
inc(app, 'function autoResumeActiveTest(test)', 'auto resume');
inc(app, 'if (autoResumeActiveTest(test)) return;', 'portal load auto-resumes before rules');
inc(app, "startMockTest(marker.mockId, { resume: true, autoResume: true });", 'mock auto resume');
inc(app, "handleResumeTest({ autoResume: true });", 'contest auto resume');
inc(app, 'resumeOnly: !!opts.autoResume', 'mock resumeOnly sent');
inc(server, "error: 'no-mock-in-progress'", 'server resumeOnly guard');
inc(app, 'function persistQuestionIndex(kind)', 'question index persist');
inc(app, "persistQuestionIndex('contest');", 'contest nav persist');
inc(app, "persistQuestionIndex('mock');", 'mock nav persist');
inc(app, "window.addEventListener('pagehide'", 'pagehide backup');
inc(app, "clearActiveTestMarker('contest');", 'contest result clears marker');
inc(app, "clearActiveTestMarker('mock');", 'mock result clears marker');
assert.ok(!app.includes("setAutosaveNote(kind, 'saved');\n    clearTestBackup"), 'autosave must not clear backup/question index');
inc(portal, '/app.js?v=20261221-herofix1', 'portal cache bust');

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

(async () => {
  const port = 3217;
  const dbPath = path.join(os.tmpdir(), 'primi-refresh-' + Date.now() + '.db');
  const env = {
    ...process.env, DB_PATH: dbPath, PORT: String(port),
    BASE_URL: 'http://localhost:' + port, ORGANIZER_PASSWORD: 'org-pass',
    TEST_SITE_MODE: '1', TEST_SITE_PASSWORD: 'gate-pass',
  };
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = 'http://localhost:' + port;
  const post = (jar, url, body) => jar.fetch(base + url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  try {
    await waitFor(base + '/health');
    const jar = cookieJar();
    let res = await jar.fetch(base + '/__test-login', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=gate-pass',
    });
    assert.strictEqual(res.status, 303);

    // resumeOnly with nothing in progress: 409, creates nothing.
    res = await post(jar, '/api/mock-tests/d2-m1/start', { timingMode: 'timed', resumeOnly: true });
    assert.strictEqual(res.status, 409, 'resumeOnly must not create a mock attempt');

    // Mock: start timed, answer, resumeOnly returns same session/mode/order/endsAt/answers.
    res = await post(jar, '/api/mock-tests/d2-m1/start', { timingMode: 'timed' });
    let data = await res.json();
    assert.strictEqual(data.ok, true, JSON.stringify(data));
    const mockSession = data.sessionId;
    const mockEnds = data.endsAt;
    const mockOrder = data.problems.map((p) => p.id).join(',');
    const first = data.problems[0];
    const answer = first.options[0];
    res = await post(jar, '/api/mock-tests/d2-m1/answers', { answers: { [first.id]: answer }, flags: {}, problemTimes: {} });
    data = await res.json();
    assert.strictEqual(data.saved, true);
    res = await post(jar, '/api/mock-tests/d2-m1/start', { timingMode: 'untimed', resumeOnly: true });
    data = await res.json();
    assert.strictEqual(data.sessionId, mockSession, 'mock resume same session');
    assert.strictEqual(data.timingMode, 'timed', 'mock resume keeps mode');
    assert.strictEqual(data.endsAt, mockEnds, 'mock resume keeps timer end');
    assert.strictEqual(data.problems.map((p) => p.id).join(','), mockOrder, 'mock resume keeps order');
    assert.strictEqual(data.answers[first.id], answer, 'mock resume keeps answers');
    res = await post(jar, '/api/mock-tests/d2-m1/submit', { answers: {}, flags: {}, problemTimes: {} });
    assert.strictEqual(res.status, 200);
    res = await post(jar, '/api/mock-tests/d2-m1/start', { timingMode: 'timed', resumeOnly: true });
    assert.strictEqual(res.status, 409, 'resumeOnly after submit creates nothing');

    // Contest: start, answer, /start again returns same session/answers/endsAt.
    res = await post(jar, '/api/test/start', { paperReady: true, aloneAgreement: true });
    data = await res.json();
    assert.strictEqual(data.ok, true, JSON.stringify(data));
    const contestSession = data.sessionId;
    const contestEnds = data.endsAt;
    const cFirst = data.problems[0];
    const cAnswer = cFirst.options[0];
    res = await post(jar, '/api/test/answers', { answers: { [cFirst.id]: cAnswer }, flags: {}, problemTimes: {} });
    data = await res.json();
    assert.strictEqual(data.saved, true);
    res = await post(jar, '/api/test/start', {});
    data = await res.json();
    assert.strictEqual(data.sessionId, contestSession, 'contest resume same session');
    assert.strictEqual(data.endsAt, contestEnds, 'contest resume keeps timer end');
    assert.strictEqual(data.answers[cFirst.id], cAnswer, 'contest resume keeps answers');
    assert.ok(data.remainingSeconds > 0 && data.remainingSeconds <= 1800);
  } catch (e) {
    e.message += '\nServer log:\n' + log.slice(-3000);
    throw e;
  } finally {
    child.kill('SIGTERM');
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
  console.log('refresh resume checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
