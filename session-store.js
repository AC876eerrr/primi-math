// session-store.js — minimal express-session Store backed by the async db
// layer (sessions table). Sessions persist across restarts and deploys, which
// matters on hosts with ephemeral filesystems / sleep (e.g. Render free tier).
const DEFAULT_MAX_AGE = 30 * 24 * 60 * 60 * 1000; // 30 days

function expiryOf(sess) {
  const maxAge = (sess && sess.cookie && Number(sess.cookie.maxAge)) || DEFAULT_MAX_AGE;
  return Date.now() + maxAge;
}

function createSessionStore(session, db) {
  class LibsqlSessionStore extends session.Store {
    get(sid, cb) {
      db.getSession(sid).then(
        (sessJson) => {
          if (!sessJson) return cb(null, null);
          try {
            cb(null, JSON.parse(sessJson));
          } catch (e) {
            cb(e);
          }
        },
        cb
      );
    }
    set(sid, sess, cb) {
      db.setSession(sid, JSON.stringify(sess), expiryOf(sess)).then(() => cb(null), cb);
    }
    touch(sid, sess, cb) {
      db.touchSession(sid, expiryOf(sess)).then(() => cb(null), cb);
    }
    destroy(sid, cb) {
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
