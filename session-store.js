// session-store.js — minimal express-session Store backed by the async db
// layer (sessions table). Sessions persist across restarts and deploys, which
// matters on hosts with ephemeral filesystems / sleep (e.g. Render free tier).
const DEFAULT_MAX_AGE = 30 * 24 * 60 * 60 * 1000; // 30 days

function expiryOf(sess) {
  const maxAge = (sess && sess.cookie && Number(sess.cookie.maxAge)) || DEFAULT_MAX_AGE;
  return Date.now() + maxAge;
}

function createSessionStore(session, db, options = {}) {
  const getTimeoutMs = Number(options.getTimeoutMs) > 0 ? Number(options.getTimeoutMs) : 8000;
  const touchThrottleMs = Number(options.touchThrottleMs) > 0 ? Number(options.touchThrottleMs) : 5 * 60 * 1000;
  const lastTouchBySid = new Map();
  class LibsqlSessionStore extends session.Store {
    get(sid, cb) {
      // Never treat a slow session DB as a missing session. Doing so
      // minted a fresh test guest and equipped cosmetics appeared to
      // vanish. Wait for Turso cold starts; on a real timeout fail the
      // request so the browser keeps its cookie and can retry as the
      // same student instead of silently switching identity.
      let done = false;
      const finish = (err, sess) => { if (!done) { done = true; cb(err, sess); } };
      const timer = setTimeout(() => finish(new Error('Session lookup timed out')), getTimeoutMs);
      if (timer.unref) timer.unref();
      db.getSession(sid).then(
        (sessJson) => {
          clearTimeout(timer);
          if (!sessJson) return finish(null, null);
          try { finish(null, JSON.parse(sessJson)); } catch (e) { finish(null, null); }
        },
        (e) => { clearTimeout(timer); finish(e || new Error('Session lookup failed')); }
      );
    }
    set(sid, sess, cb) {
      let done = false;
      const finish = (err) => { if (!done) { done = true; cb(err || null); } };
      const timer = setTimeout(() => finish(null), 3000);
      if (timer.unref) timer.unref();
      db.setSession(sid, JSON.stringify(sess), expiryOf(sess)).then(
        () => { clearTimeout(timer); finish(null); },
        (e) => { clearTimeout(timer); finish(e); }
      );
    }
    touch(sid, sess, cb) {
      const now = Date.now();
      if (now - (lastTouchBySid.get(sid) || 0) < touchThrottleMs) return cb(null);
      lastTouchBySid.set(sid, now);
      if (lastTouchBySid.size > 50000) lastTouchBySid.clear();
      let done = false;
      const finish = () => { if (!done) { done = true; cb(null); } };
      const timer = setTimeout(finish, 1500);
      if (timer.unref) timer.unref();
      db.touchSession(sid, expiryOf(sess)).then(
        () => { clearTimeout(timer); finish(); },
        () => { clearTimeout(timer); finish(); }
      );
    }
    destroy(sid, cb) {
      lastTouchBySid.delete(sid);
      db.destroySession(sid).then(() => cb(null), cb);
    }
  }
  const store = new LibsqlSessionStore();
  // Sweep expired sessions every 15 minutes.
  const timer = setInterval(() => {
    db.clearExpiredSessions().catch((e) => console.error('session cleanup error:', e.message));
  }, 15 * 60 * 1000);
  if (timer.unref) timer.unref();
  return store;
}

module.exports = { createSessionStore };
