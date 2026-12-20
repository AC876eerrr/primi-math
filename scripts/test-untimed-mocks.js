// test-untimed-mocks.js: timed/untimed mock choice regression checks.
// Static UI checks plus a throwaway test-site server: an untimed attempt
// backdated past 30 minutes must not expire or cap elapsed time, resume
// keeps its mode, and the score report labels it untimed. A timed attempt
// still counts down from 30 minutes. Contest code is not exercised here
// beyond asserting its start payload stays timed by construction.
// Usage: node scripts/test-untimed-mocks.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createClient } = require('@libsql/client');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const portal = fs.readFileSync(path.join(root, 'public/portal.html'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

function includes(haystack, needle, label) {
  assert.ok(haystack.includes(needle), label + ': missing ' + needle);
}

// Choice before a fresh attempt, with both modes explained.
[
  'id="mock-mode-choice"', 'id="mock-mode-timed-btn"', 'id="mock-mode-untimed-btn"',
  'Timed: 30 minutes', 'Untimed practice', 'No countdown and no auto-submit',
  'full screen is optional', 'id="mock-timer-label"', 'id="mock-result-mode"',
].forEach((needle) => includes(portal, needle, 'portal untimed markup'));
includes(app, 'showMockModeChoice(id);', 'fresh mock opens mode choice');
includes(app, "chooseMockMode('timed')", 'timed choice wired');
includes(app, "chooseMockMode('untimed')", 'untimed choice wired');
includes(app, "startMockTest(backup.id, { resume: true });", 'resume keeps original mode');
includes(app, "'Elapsed time'", 'untimed timer counts up');
includes(app, 'fullscreenTest.optional', 'untimed fullscreen optional');
includes(app, '!fullscreenTest.optional && !fullscreenTestSubmitted(kind)', 'no exit warning when untimed');
includes(portal, '/app.js?v=20261220-puzzleplay1', 'portal app cache bust');
// Shop Take test before the session check finishes must still save the
// pending mock, or the portal opens with no chooser (Dec 20, 2026 bug).
includes(app, "if (!state.portalStudent || !document.getElementById('portal-mock-test')) {", 'pending saved before redirect');
includes(app, 'function consumePendingMockMode()', 'pending chooser consumer');
includes(app, 'consumePendingMockMode();\n      return;', 'empty mock list still opens chooser');
const styles = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
includes(styles, '.mock-mode-option{display:flex', 'modal option style');
includes(styles, 'border-radius:18px', 'modal buttons not ovals');
includes(styles, 'grid-template-columns:minmax(0,1fr) minmax(0,1fr)', 'modal grid cannot overflow');
includes(styles, '@media(max-width:760px)', 'modal stacks on phone and narrow iPad');
includes(server, "mockTimingMode(sess) === 'timed' && Date.parse(sess.ends_at)", 'only timed mocks expire');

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
  const port = 3213;
  const dbPath = path.join(os.tmpdir(), 'primi-untimed-' + Date.now() + '.db');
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
    res = await jar.fetch(base + '/api/portal/me');
    assert.strictEqual(res.status, 200);

    // Start untimed.
    res = await post(jar, '/api/mock-tests/d2-m1/start', { timingMode: 'untimed' });
    let data = await res.json();
    assert.strictEqual(data.ok, true, JSON.stringify(data));
    assert.strictEqual(data.timingMode, 'untimed');
    assert.strictEqual(data.endsAt, null);
    assert.strictEqual(data.remainingSeconds, null);
    assert.strictEqual(data.timeLimitSeconds, null);
    assert.strictEqual(data.problems.length, 15);
    const sessionId = data.sessionId;

    // Backdate two hours and put ends_at in the past: an untimed attempt
    // must still save, resume as untimed, and report full elapsed time.
    const client = createClient({ url: 'file:' + dbPath });
    const started = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const ended = new Date(Date.now() - 60 * 1000).toISOString();
    await client.execute({ sql: 'UPDATE mock_sessions SET started_at = ?, ends_at = ? WHERE id = ?', args: [started, ended, sessionId] });
    client.close();

    res = await post(jar, '/api/mock-tests/d2-m1/answers', { answers: {}, flags: {}, problemTimes: { 1: 5000 } });
    data = await res.json();
    assert.strictEqual(data.saved, true, 'untimed answers save after 30 minutes: ' + JSON.stringify(data));

    // Resume asking for timed must keep the saved untimed mode.
    res = await post(jar, '/api/mock-tests/d2-m1/start', { timingMode: 'timed' });
    data = await res.json();
    assert.strictEqual(data.timingMode, 'untimed', 'resume keeps untimed mode');
    assert.ok(data.elapsedSeconds >= 7190, 'elapsed counts past 30 minutes');
    assert.strictEqual(data.remainingSeconds, null);

    res = await post(jar, '/api/mock-tests/d2-m1/submit', { answers: {}, flags: {}, problemTimes: { 1: 5000 } });
    data = await res.json();
    assert.strictEqual(data.timingMode, 'untimed');
    assert.ok(data.elapsedSeconds >= 7190, 'submit elapsed is not capped at 1800');
    assert.ok(data.report && data.report.reportKey, 'score report offered');
    const reportKey = data.report.reportKey;

    res = await jar.fetch(base + '/api/score-report/view?report=' + encodeURIComponent(reportKey));
    data = await res.json();
    assert.strictEqual(data.timingMode, 'untimed', 'score report labels untimed');
    assert.strictEqual(data.timeLimitSeconds, null);
    assert.ok(data.elapsedSeconds >= 7190, 'report elapsed uncapped');

    // History labels the attempt untimed.
    res = await jar.fetch(base + '/api/mock-tests/mine');
    data = await res.json();
    const row = data.tests.find((t) => t.id === 'd2-m1');
    assert.ok(row && row.history.length >= 1);
    assert.strictEqual(row.history[0].timingMode, 'untimed');

    // A fresh timed attempt still gets the 30 minute countdown.
    res = await post(jar, '/api/mock-tests/d2-m1/start', { timingMode: 'timed' });
    data = await res.json();
    assert.strictEqual(data.timingMode, 'timed');
    assert.ok(data.remainingSeconds > 1700 && data.remainingSeconds <= 1800);
    assert.strictEqual(data.timeLimitSeconds, 1800);
    assert.ok(data.endsAt);
  } catch (e) {
    e.message += '\nServer log:\n' + log.slice(-3000);
    throw e;
  } finally {
    child.kill('SIGTERM');
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
  console.log('untimed mock checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
