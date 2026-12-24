const fs = require('fs');
const assert = require('assert');
const read = (p) => fs.readFileSync(p, 'utf8');
const server = read('server.js');
const db = read('db.js');
const app = read('public/app.js');
const store = read('session-store.js');
for (const needle of [
  'zlib.gzipSync', 'max-age=31536000, immutable', "app.get('/app.js'",
  'contestProblemCache', 'invalidateContestProblemCache();',
  'autosaveLimiter', 'max: 30', "app.use('/api/test/answers', autosaveLimiter)",
  'updateSessionAutosave', 'updateMockSessionAutosave',
  "req.path.startsWith('/api/')",
  "req.path === '/organizer.html'",
  "req.path === '/organizer.js'",
  "requestPath === '/organizer.html'",
]) assert(server.includes(needle), 'server missing ' + needle);
assert(db.includes('UPDATE test_sessions SET answers_json = ?, flags_json = ?, answer_times_json = ?, problem_timing_json = ?'));
assert(db.includes('UPDATE mock_sessions SET answers_json = ?, flags_json = ?, answer_times_json = ?, problem_timing_json = ?'));
assert(app.includes('SAVE_DEBOUNCE_MS = 2500'));
assert(app.includes('Math.random() * 0.6'));
assert(app.includes('res.status !== 429'));
assert(store.includes('touchThrottleMs'));
assert(store.includes('5 * 60 * 1000'));
console.log('test-capacity-fixes: all checks passed');
