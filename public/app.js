'use strict';
/* Primi Math, landing page, testing portal, organizer panel.
   All contest data comes from /api. Dates are formatted from the API
   response or taken from the explicit 2027 contest date list below. */

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };

const DRAFT_KEY = 'ptm-register-draft';
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* The 2027 contest dates, the only ones the schedule shows. Keep in sync
   with CONTEST_DATES in schedule.js. */
const CONTEST_DATES = ['2027-02-20', '2027-05-15', '2027-09-11'];

const TEST_SITE = !!(document.body && document.body.dataset && document.body.dataset.testSite === '1');

const state = {
  settings: null,
  portalStudent: null,
  portalTest: null,
  test: null,          // { sessionId, problems, endsAt, answers }
  testIndex: 0,
  testActive: false,
  testTimerId: null,
  testSubmitted: false,
  disqualified: false,
  testFlags: {},
  mockFlags: {},
  /* Hint open/closed state per mock problem id. Lives in state (not the
     DOM) because selectMockOption() re-renders the question on every
     answer click, which would collapse a DOM-only hint. */
  mockHintsShown: {},
  clockOffset: 0,
  testHeartbeatId: null,
  mockHeartbeatId: null,
  mockCatalog: null,
  myMocks: null,
  mockTest: null,      // { mockTestId, title, problems, timingMode, startedAt, endsAt, answers }
  pendingMockModeId: null,
  mockTestIndex: 0,
  mockTimerId: null,
  mockSubmitted: false,
  trickSubmitted: false,
  orgProblems: [],
  orgProblemsDivision: 'division-1',
  scratchUpload: null,
  scratchUploadTimerId: null,
  scratchUploadSignature: '',
};

/* ---------- Features 1, 2, 4: autosave, flags, server clock ---------- */
const TEST_BACKUP_KEY = 'ptm-test-backup';
const ACTIVE_TEST_KEY = 'ptm-active-test';
const SAVE_BACKOFF_MS = [1000, 3000, 10000];
const SAVE_DEBOUNCE_MS = 2500;
const saveState = {
  contest: { timer: null, attempt: 0, pending: false, seq: 0 },
  mock: { timer: null, attempt: 0, pending: false, seq: 0 },
};



/* ---------- Full screen test mode (contest, mocks, Trick) ----------
   Starting or resuming a test requests full screen from the click
   itself, because browsers only allow the request during a user
   gesture. The timer bar is sticky in CSS, so it stays visible while
   scrolling in full screen and in the fallback focus mode. iPhone
   Safari cannot put an ordinary page element into full screen, so
   unsupported or denied requests fall back to focus mode: site header
   and footer hidden, timer pinned, test fully usable. Exiting full
   screen during an active test shows a warning every time; contest
   exits are also logged as anti-cheat flags for organizer review.
   Trick of the Week uses the same mode during its timed 90 second
   set, and also warns when the window loses focus or the tab is
   hidden, so leaving the page mid-set is never silent. The Trick
   page itself adds a leave-page prompt while a set is running.
   Finishing does not auto-exit: the result screen explains how to
   exit (press and hold Esc, or the platform equivalent) and offers an
   Exit full screen button. */
const fullscreenTest = {
  kind: null,
  pendingKind: null,
  finishedKind: null,
  active: false,
  entered: false,
  exitCount: 0,
  focusLossCount: 0,
  intentionalExit: false,
  fallback: false,
  optional: false,
  requestPending: false,
  transitionUntil: 0,
};

function fullscreenElementNow() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function fullscreenRequestMethod() {
  const el = document.documentElement;
  if (!el) return null;
  if (document.fullscreenEnabled === false && document.webkitFullscreenEnabled === false) return null;
  return el.requestFullscreen || el.webkitRequestFullscreen || null;
}

function fullscreenSupported() {
  return !!fullscreenRequestMethod();
}

const FULLSCREEN_KINDS = ['contest', 'mock', 'trick'];

function fullscreenIds(kind) {
  if (kind === 'mock') {
    return {
      panel: 'portal-mock-test', status: 'mock-fullscreen-status', button: 'mock-fullscreen-btn',
      warning: 'mock-fullscreen-warning', warningTitle: 'mock-fullscreen-warning-title',
      warningText: 'mock-fullscreen-warning-text',
      returnButton: 'mock-fullscreen-return-btn', continueButton: 'mock-fullscreen-continue-btn',
      exitNote: 'mock-result-fullscreen-exit', exitText: 'mock-result-fullscreen-exit-text',
      exitButton: 'mock-result-exit-fullscreen-btn',
    };
  }
  if (kind === 'trick') {
    return {
      panel: 'trick-practice', status: 'trick-fullscreen-status', button: 'trick-fullscreen-btn',
      warning: 'trick-fullscreen-warning', warningTitle: 'trick-fullscreen-warning-title',
      warningText: 'trick-fullscreen-warning-text',
      returnButton: 'trick-fullscreen-return-btn', continueButton: 'trick-fullscreen-continue-btn',
      exitNote: 'trick-result-fullscreen-exit', exitText: 'trick-result-fullscreen-exit-text',
      exitButton: 'trick-result-exit-fullscreen-btn',
    };
  }
  return {
    panel: 'portal-test', status: 'test-fullscreen-status', button: 'test-fullscreen-btn',
    warning: 'test-fullscreen-warning', warningTitle: 'test-fullscreen-warning-title',
    warningText: 'test-fullscreen-warning-text',
    returnButton: 'test-fullscreen-return-btn', continueButton: 'test-fullscreen-continue-btn',
    exitNote: 'result-fullscreen-exit', exitText: 'result-fullscreen-exit-text',
    exitButton: 'result-exit-fullscreen-btn',
  };
}

function fullscreenExitInstructions() {
  if (fullscreenElementNow()) {
    return 'To exit full screen, press and hold Esc. On a Mac, you can also move your pointer to the top of the screen and click the green button. On Android, swipe down from the top or use Back. You can also tap Exit full screen.';
  }
  if (!fullscreenSupported()) {
    return 'Full screen is not available in this browser, so the test used focus mode with the timer pinned at the top. There is nothing to exit.';
  }
  return 'You are already out of full screen, so there is nothing to exit.';
}

function updateFullscreenExitNotes() {
  FULLSCREEN_KINDS.forEach((kind) => {
    const ids = fullscreenIds(kind);
    const note = document.getElementById(ids.exitNote);
    if (!note) return;
    const show = fullscreenTest.finishedKind === kind && !fullscreenTest.active;
    note.classList.toggle('hidden', !show);
    if (!show) return;
    const text = document.getElementById(ids.exitText);
    if (text) text.textContent = fullscreenExitInstructions();
    const btn = document.getElementById(ids.exitButton);
    if (btn) btn.classList.toggle('hidden', !fullscreenElementNow());
  });
}

function updateFullscreenUI() {
  FULLSCREEN_KINDS.forEach((kind) => {
    const ids = fullscreenIds(kind);
    const status = document.getElementById(ids.status);
    const btn = document.getElementById(ids.button);
    if (!status || !btn) return;
    const isCurrent = fullscreenTest.active && fullscreenTest.kind === kind;
    const inFullscreen = !!fullscreenElementNow();
    status.classList.remove('warning');
    if (!isCurrent) {
      status.textContent = kind === 'trick' ? 'Full screen starts with the set' : 'Full screen starts with the test';
      btn.textContent = 'Enter full screen';
      btn.classList.remove('hidden');
      return;
    }
    if (inFullscreen) {
      if (!fullscreenTest.optional
        && (fullscreenTest.exitCount > 0 || fullscreenTest.focusLossCount > 0)) {
        const warnings = [];
        if (fullscreenTest.exitCount > 0) {
          warnings.push('exited full screen ' + fullscreenTest.exitCount
            + (fullscreenTest.exitCount === 1 ? ' time' : ' times'));
        }
        if (fullscreenTest.focusLossCount > 0) {
          warnings.push('left the page ' + fullscreenTest.focusLossCount
            + (fullscreenTest.focusLossCount === 1 ? ' time' : ' times'));
        }
        status.textContent = 'Full screen on. Warning: ' + warnings.join(', ') + '. Timer still running.';
        status.classList.add('warning');
      } else {
        status.textContent = fullscreenTest.optional
          ? 'Full screen on. Exiting is fine in untimed practice.'
          : 'Full screen on. Exiting shows a warning.';
      }
      btn.classList.add('hidden');
    } else if (fullscreenTest.optional) {
      status.textContent = 'Untimed practice. Full screen is optional and elapsed time stays pinned.';
      btn.textContent = 'Enter full screen';
      btn.classList.toggle('hidden', !fullscreenSupported());
    } else if (!fullscreenSupported()) {
      status.textContent = 'Full screen is not available in this browser. Focus mode is on and the timer stays pinned.';
      btn.classList.add('hidden');
    } else if (fullscreenTest.exitCount > 0 || fullscreenTest.focusLossCount > 0) {
      const warnings = [];
      if (fullscreenTest.exitCount > 0) {
        warnings.push('exited full screen ' + fullscreenTest.exitCount
          + (fullscreenTest.exitCount === 1 ? ' time' : ' times'));
      }
      if (fullscreenTest.focusLossCount > 0) {
        warnings.push('left the page ' + fullscreenTest.focusLossCount
          + (fullscreenTest.focusLossCount === 1 ? ' time' : ' times'));
      }
      status.textContent = 'Warning: ' + warnings.join(', ') + '. Timer still running.';
      status.classList.add('warning');
      btn.textContent = 'Return to full screen';
      btn.classList.remove('hidden');
    } else if (fullscreenTest.fallback) {
      status.textContent = 'Full screen did not open. Tap Enter full screen, or keep working with the timer pinned.';
      btn.textContent = 'Enter full screen';
      btn.classList.remove('hidden');
    } else {
      status.textContent = 'Opening full screen. The timer stays pinned at the top.';
      btn.textContent = 'Enter full screen';
      btn.classList.remove('hidden');
    }
  });
  updateFullscreenExitNotes();
}

function hideFullscreenWarning(kind) {
  const warning = document.getElementById(fullscreenIds(kind).warning);
  if (warning) warning.classList.add('hidden');
}

function showFullscreenWarning(kind) {
  const ids = fullscreenIds(kind);
  const warning = document.getElementById(ids.warning);
  if (!warning) return;
  const title = document.getElementById(ids.warningTitle);
  if (title) title.textContent = 'Warning: you exited full screen';
  const text = document.getElementById(ids.warningText);
  if (text) {
    if (kind === 'contest') {
      text.textContent = 'This exit was recorded for organizer review (exit ' + fullscreenTest.exitCount + '). Your timer is still running. Return to full screen now.';
    } else if (kind === 'trick') {
      text.textContent = 'Stay in full screen and on this page for the whole timed Trick set (exit ' + fullscreenTest.exitCount + '). Your timer is still running. Return to full screen now.';
    } else {
      text.textContent = 'Stay in full screen for the whole timed mock test (exit ' + fullscreenTest.exitCount + '). Your timer is still running. Return to full screen now.';
    }
  }
  warning.classList.remove('hidden');
  const returnBtn = document.getElementById(ids.returnButton);
  if (returnBtn) returnBtn.focus();
}

/* Trick of the Week focus loss: switching tab or app, or clicking
   away from the window, warns the same way a full screen exit does.
   The count is shown on the warning and in the sticky timer bar. */
function showFocusLossWarning(kind) {
  const ids = fullscreenIds(kind);
  const warning = document.getElementById(ids.warning);
  if (!warning) return;
  const title = document.getElementById(ids.warningTitle);
  if (title) title.textContent = 'Warning: you left the page';
  const text = document.getElementById(ids.warningText);
  if (text) {
    text.textContent = 'Stay on this page in full screen for the whole timed Trick set (warning '
      + fullscreenTest.focusLossCount + '). Your timer kept running while you were away. '
      + 'Return to full screen and finish the set here.';
  }
  warning.classList.remove('hidden');
  const returnBtn = document.getElementById(ids.returnButton);
  if (returnBtn) returnBtn.focus();
}

function trickFocusLossActive() {
  return fullscreenTest.active && fullscreenTest.kind === 'trick'
    && !fullscreenTest.optional && !fullscreenTestSubmitted('trick');
}

function noteTrickFocusLoss() {
  if (!trickFocusLossActive()) return;
  const ids = fullscreenIds('trick');
  const warning = document.getElementById(ids.warning);
  /* A full screen exit warning already covers this departure; do not
     count the same moment twice. */
  if (warning && !warning.classList.contains('hidden')) return;
  fullscreenTest.focusLossCount += 1;
  showFocusLossWarning('trick');
  updateFullscreenUI();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) noteTrickFocusLoss();
});
window.addEventListener('blur', () => {
  if (!trickFocusLossActive()) return;
  /* Entering or leaving full screen can blur the window for a moment.
     Wait briefly and only warn if focus is really still gone, so the
     transition itself is not counted as leaving the page. */
  setTimeout(() => {
    if (Date.now() < fullscreenTest.transitionUntil) return;
    if (!document.hidden && document.hasFocus && document.hasFocus()) return;
    noteTrickFocusLoss();
  }, 400);
});

function requestTestFullscreen(kind) {
  if (fullscreenElementNow()) {
    fullscreenTest.entered = true;
    fullscreenTest.fallback = false;
    updateFullscreenUI();
    return Promise.resolve(true);
  }
  const method = fullscreenRequestMethod();
  if (!method) {
    fullscreenTest.fallback = true;
    updateFullscreenUI();
    return Promise.resolve(false);
  }
  if (fullscreenTest.requestPending) return Promise.resolve(false);
  fullscreenTest.requestPending = true;
  let result;
  try {
    result = method.call(document.documentElement);
  } catch (e) {
    fullscreenTest.requestPending = false;
    fullscreenTest.fallback = true;
    updateFullscreenUI();
    return Promise.resolve(false);
  }
  const done = (ok) => {
    fullscreenTest.requestPending = false;
    if (ok || fullscreenElementNow()) {
      fullscreenTest.entered = true;
      fullscreenTest.fallback = false;
      hideFullscreenWarning(kind);
    } else {
      fullscreenTest.fallback = true;
    }
    updateFullscreenUI();
    return !!(ok || fullscreenElementNow());
  };
  if (result && typeof result.then === 'function') {
    return result.then(() => done(true), () => done(false));
  }
  /* Older Safari returns undefined; the change event confirms entry. */
  return Promise.resolve(done(!!fullscreenElementNow()));
}

function exitTestFullscreen() {
  if (!fullscreenElementNow()) { updateFullscreenUI(); return Promise.resolve(true); }
  fullscreenTest.intentionalExit = true;
  let result;
  try {
    if (document.exitFullscreen) result = document.exitFullscreen();
    else if (document.webkitExitFullscreen) result = document.webkitExitFullscreen();
  } catch (e) { result = null; }
  const done = () => { updateFullscreenUI(); return true; };
  if (result && typeof result.then === 'function') return result.then(done, done);
  return Promise.resolve(done());
}

/* Called synchronously from the Start, Resume, Take test, and Retake
   clicks, before any await, so the browser still counts the click as
   the gesture that allows full screen. */
function primeTestFullscreen(kind) {
  if (!document.getElementById(fullscreenIds(kind).panel)) return;
  fullscreenTest.optional = false;
  fullscreenTest.pendingKind = kind;
  fullscreenTest.intentionalExit = false;
  if (!fullscreenTest.active || fullscreenTest.kind !== kind) {
    fullscreenTest.exitCount = 0;
    fullscreenTest.focusLossCount = 0;
  }
  requestTestFullscreen(kind);
}

function cancelPendingTestFullscreen(kind) {
  if (fullscreenTest.pendingKind !== kind) return;
  fullscreenTest.pendingKind = null;
  if (!fullscreenTest.active && fullscreenElementNow()) exitTestFullscreen();
  updateFullscreenUI();
}

function activateTestFullscreen(kind, opts) {
  const optional = !!(opts && opts.optional);
  const sameRun = fullscreenTest.active && fullscreenTest.kind === kind && fullscreenTest.optional === optional;
  fullscreenTest.optional = optional;
  if (!sameRun) {
    if (fullscreenTest.pendingKind !== kind) {
      fullscreenTest.exitCount = 0;
      fullscreenTest.focusLossCount = 0;
    }
    fullscreenTest.entered = !!fullscreenElementNow();
    fullscreenTest.fallback = !fullscreenSupported();
  }
  fullscreenTest.kind = kind;
  fullscreenTest.pendingKind = null;
  fullscreenTest.finishedKind = null;
  fullscreenTest.active = true;
  fullscreenTest.intentionalExit = false;
  if (document.body) document.body.classList.add('test-focus-mode');
  hideFullscreenWarning(kind);
  updateFullscreenUI();
  if (!optional && !(opts && opts.autoResume) && !fullscreenElementNow() && !fullscreenTest.requestPending) requestTestFullscreen(kind);
}

function finishTestFullscreen(kind) {
  fullscreenTest.active = false;
  fullscreenTest.optional = false;
  fullscreenTest.pendingKind = null;
  fullscreenTest.finishedKind = kind;
  fullscreenTest.intentionalExit = false;
  if (document.body) document.body.classList.remove('test-focus-mode');
  FULLSCREEN_KINDS.forEach(hideFullscreenWarning);
  updateFullscreenUI();
}

function stopTestFullscreen(exitNow) {
  fullscreenTest.active = false;
  fullscreenTest.optional = false;
  fullscreenTest.pendingKind = null;
  fullscreenTest.finishedKind = null;
  if (document.body) document.body.classList.remove('test-focus-mode');
  FULLSCREEN_KINDS.forEach(hideFullscreenWarning);
  if (exitNow && fullscreenElementNow()) exitTestFullscreen();
  else updateFullscreenUI();
}

function fullscreenTestSubmitted(kind) {
  if (kind === 'mock') return !!state.mockSubmitted;
  if (kind === 'trick') return !!state.trickSubmitted;
  return !!state.testSubmitted;
}

function onFullscreenChange() {
  /* Entering or leaving full screen can blur the window for a moment.
     That transition alone is not a separate focus-loss flag; a real
     contest exit is already logged as fullscreen-exit below. */
  fullscreenTest.transitionUntil = Date.now() + 1000;
  const inFullscreen = !!fullscreenElementNow();
  if (inFullscreen) {
    fullscreenTest.entered = true;
    fullscreenTest.fallback = false;
    fullscreenTest.intentionalExit = false;
    if (fullscreenTest.kind) hideFullscreenWarning(fullscreenTest.kind);
    updateFullscreenUI();
    return;
  }
  const wasEntered = fullscreenTest.entered;
  fullscreenTest.entered = false;
  const kind = fullscreenTest.kind;
  if (fullscreenTest.active && kind && wasEntered && !fullscreenTest.intentionalExit
    && !fullscreenTest.optional && !fullscreenTestSubmitted(kind)) {
    fullscreenTest.exitCount += 1;
    showFullscreenWarning(kind);
    if (kind === 'contest') {
      logCheat('fullscreen-exit', 'Exited full screen during contest (exit ' + fullscreenTest.exitCount + ')');
    }
  }
  fullscreenTest.intentionalExit = false;
  updateFullscreenUI();
}

document.addEventListener('fullscreenchange', onFullscreenChange);
document.addEventListener('webkitfullscreenchange', onFullscreenChange);
document.addEventListener('fullscreenerror', () => {
  fullscreenTest.requestPending = false;
  fullscreenTest.fallback = true;
  updateFullscreenUI();
});
document.addEventListener('webkitfullscreenerror', () => {
  fullscreenTest.requestPending = false;
  fullscreenTest.fallback = true;
  updateFullscreenUI();
});

function wireFullscreenControls() {
  FULLSCREEN_KINDS.forEach((kind) => {
    const ids = fullscreenIds(kind);
    on(ids.button, 'click', () => requestTestFullscreen(kind));
    on(ids.returnButton, 'click', () => {
      requestTestFullscreen(kind).then((ok) => {
        if (!ok && fullscreenTest.active && fullscreenTest.kind === kind) showFullscreenWarning(kind);
      });
    });
    on(ids.continueButton, 'click', () => {
      hideFullscreenWarning(kind);
      updateFullscreenUI();
    });
    on(ids.exitButton, 'click', () => exitTestFullscreen());
  });
  updateFullscreenUI();
}

/* The Trick of the Week page runs its own inline script, so it drives
   this shared full screen mode through a small public handle. Prime
   must be called synchronously from the Start click, activate once
   the set has loaded, finish when the result shows. */
window.PrimiFullscreen = {
  prime: primeTestFullscreen,
  activate: activateTestFullscreen,
  finish: finishTestFullscreen,
  cancelPending: cancelPendingTestFullscreen,
  stop: stopTestFullscreen,
  request: requestTestFullscreen,
  exit: exitTestFullscreen,
  refresh: updateFullscreenUI,
  setTrickSubmitted: (value) => { state.trickSubmitted = !!value; },
};

/* ---------- Scoring, choices, watermark, timing, and uploads ---------- */
function choiceLabel(index) {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

function formatPoints(score) {
  const n = Number(score);
  return isFinite(n) ? String(parseFloat(n.toFixed(2))) : '0';
}

function resultCounts(result) {
  if (!result || typeof result !== 'object') return null;
  const counts = (result.counts && typeof result.counts === 'object') ? result.counts : {};
  function pick(names) {
    for (let i = 0; i < names.length; i++) {
      if (counts[names[i]] != null) return counts[names[i]];
      if (result[names[i]] != null) return result[names[i]];
    }
    return null;
  }
  const correct = pick(['correct', 'correctCount', 'numCorrect']);
  const wrong = pick(['wrong', 'wrongCount', 'incorrect', 'incorrectCount', 'numWrong']);
  const blank = pick(['blank', 'blankCount', 'unanswered', 'unansweredCount', 'numBlank']);
  if (correct == null && wrong == null && blank == null) return null;
  return { correct: correct, wrong: wrong, blank: blank };
}

function renderResultCounts(elementId, result) {
  const el = document.getElementById(elementId);
  if (!el) return;
  const counts = resultCounts(result);
  if (!counts) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  const parts = [];
  if (counts.correct != null) parts.push('Correct: ' + counts.correct);
  if (counts.wrong != null) parts.push('Wrong: ' + counts.wrong);
  if (counts.blank != null) parts.push('Blank: ' + counts.blank);
  el.textContent = parts.join(' · ');
  el.classList.remove('hidden');
}

function scoreStrategyHtml() {
  return '<ul class="compact-list">'
    + '<li><strong>Q1-5:</strong> correct +5, wrong -2.5, blank +1.</li>'
    + '<li><strong>Q6-10:</strong> correct +10, wrong -5, blank +1.</li>'
    + '<li><strong>Q11-15:</strong> correct +15, wrong -7.5, blank +1.</li>'
    + '<li><strong>Maximum:</strong> 150. Faster finish wins a score tie.</li>'
    + '<li><strong>Guessing:</strong> blank beats a random guess. Down to 2 choices, answer it.</li>'
    + '</ul>'
    + '<p><a href="/scoring.html">Full scoring page</a></p>';
}

function renderScoreStrategy() {
  $$('.score-strategy-body').forEach((el) => { el.innerHTML = scoreStrategyHtml(); });
}

function renderPinnedAnnouncement(settings) {
  let text = '';
  const pinned = settings ? settings.pinnedAnnouncement : null;
  if (typeof pinned === 'string') text = pinned;
  else if (pinned === true) text = settings.announcement || '';
  else if (pinned && typeof pinned === 'object') text = pinned.text || pinned.message || pinned.announcement || '';
  let banner = document.getElementById('pinned-announcement');
  if (!text || !String(text).trim()) {
    if (banner) banner.remove();
    return;
  }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'pinned-announcement';
    banner.className = 'pinned-announcement';
    banner.setAttribute('role', 'status');
    document.body.insertBefore(banner, document.body.firstChild);
  }
  /* Exact server supplied text, inserted as text so it cannot inject markup. */
  banner.textContent = String(text);
}

function ensureWatermark(kind, data) {
  const el = document.getElementById(kind === 'mock' ? 'mock-watermark' : 'test-watermark');
  if (!el) return;
  const student = (data && data.student) || state.student || state.portalStudent || {};
  const username = student.username || student.userName || '';
  const userId = student.id != null ? student.id
    : (student.userId != null ? student.userId
      : (student.studentId != null ? student.studentId : ''));
  let label = 'Primi Math';
  if (username && userId !== '') label = '@' + username + ' · ID ' + userId;
  else if (username) label = '@' + username;
  else if (userId !== '') label = 'ID ' + userId;
  el.innerHTML = '';
  for (let i = 0; i < 72; i++) {
    const span = document.createElement('span');
    span.textContent = label;
    el.appendChild(span);
  }
}

/* Per problem active time. The client only ever adds time for the
   problem currently on screen while the page is visible, so each value
   is monotonic. The server still validates the totals it receives. */
const problemTiming = {
  contest: { times: {}, activeId: null, lastMs: 0, timer: null, ticks: 0 },
  mock: { times: {}, activeId: null, lastMs: 0, timer: null, ticks: 0 },
};

function timingTest(kind) {
  return kind === 'mock' ? state.mockTest : state.test;
}

function timingIsActive(kind) {
  if (kind === 'mock') {
    const panel = document.getElementById('portal-mock-test');
    return !!(state.mockTest && !state.mockSubmitted && (!panel || !panel.classList.contains('hidden')));
  }
  const panel = document.getElementById('portal-test');
  return !!(state.test && state.testActive && !state.testSubmitted
    && (!panel || !panel.classList.contains('hidden')));
}

function normalizeProblemTimes(raw) {
  const out = {};
  if (raw && typeof raw === 'object') {
    Object.keys(raw).forEach((k) => {
      const n = Number(raw[k]);
      if (isFinite(n) && n > 0) out[k] = n;
    });
  }
  return out;
}

function initProblemTimes(kind, serverTimes, backup) {
  const timing = problemTiming[kind];
  const merged = normalizeProblemTimes(serverTimes);
  const backupTimes = normalizeProblemTimes(backup && backup.problemTimes);
  Object.keys(backupTimes).forEach((k) => {
    merged[k] = Math.max(Number(merged[k]) || 0, backupTimes[k]);
  });
  timing.times = merged;
  timing.activeId = null;
  timing.lastMs = Date.now();
  timing.ticks = 0;
}

function tickProblemTime(kind, force) {
  const timing = problemTiming[kind];
  const now = Date.now();
  if (timing.activeId == null || !timingIsActive(kind)
    || (!force && document.visibilityState === 'hidden')) {
    timing.lastMs = now;
    return;
  }
  const delta = (now - (timing.lastMs || now)) / 1000;
  if (delta > 0) {
    const key = String(timing.activeId);
    timing.times[key] = (Number(timing.times[key]) || 0) + Math.min(delta, 10);
  }
  timing.lastMs = now;
}

function noteProblemView(kind, problem) {
  if (!problem) return;
  const timing = problemTiming[kind];
  const nextId = String(problem.id);
  if (timing.activeId == null) {
    timing.activeId = nextId;
    timing.lastMs = Date.now();
    return;
  }
  if (timing.activeId !== nextId) {
    tickProblemTime(kind);
    timing.activeId = nextId;
    timing.lastMs = Date.now();
    if (timingIsActive(kind)) saveAnswers(kind);
  }
}

function problemTimesPayload(kind) {
  tickProblemTime(kind);
  const timing = problemTiming[kind];
  const t = timingTest(kind);
  const out = {};
  if (t && Array.isArray(t.problems)) {
    t.problems.forEach((p) => { out[p.id] = 0; });
  }
  Object.keys(timing.times).forEach((k) => {
    const n = Number(timing.times[k]);
    if (isFinite(n) && n >= 0) out[k] = Math.round(n * 10) / 10;
  });
  return out;
}

function startProblemTiming(kind) {
  stopProblemTiming(kind, false);
  const timing = problemTiming[kind];
  timing.lastMs = Date.now();
  timing.ticks = 0;
  timing.timer = setInterval(() => {
    tickProblemTime(kind);
    timing.ticks += 1;
    if (timing.ticks % 15 === 0 && timingIsActive(kind)) saveAnswers(kind);
  }, 1000);
}

function stopProblemTiming(kind, finalTick) {
  const timing = problemTiming[kind];
  if (finalTick !== false) tickProblemTime(kind);
  if (timing.timer) { clearInterval(timing.timer); timing.timer = null; }
}

document.addEventListener('visibilitychange', () => {
  ['contest', 'mock'].forEach((kind) => {
    /* On hide, force one last tick so time up to the hide moment counts.
       Hidden time itself never counts: lastMs resets on both transitions. */
    if (document.visibilityState === 'hidden') tickProblemTime(kind, true);
    problemTiming[kind].lastMs = Date.now();
  });
});

/* Scratch paper file checks shared by the pretest upload test and the
   real post submit upload. Either up to 6 images or 1 PDF, never a mix. */
const SCRATCH_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'heic', 'heif'];
const SCRATCH_MAX_FILE_BYTES = 5 * 1024 * 1024;
const SCRATCH_MAX_TOTAL_BYTES = 12 * 1024 * 1024;

function scratchFileExt(file) {
  const name = String((file && file.name) || '');
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function validateScratchFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return { files: files, error: 'Choose at least one file first.' };
  let pdfCount = 0;
  let imageCount = 0;
  let total = 0;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const ext = scratchFileExt(file);
    const isPdf = ext === 'pdf' || file.type === 'application/pdf';
    const isImage = SCRATCH_IMAGE_EXTS.indexOf(ext) !== -1
      || /^image\/(jpeg|png|heic|heif)$/i.test(file.type || '');
    if (!isPdf && !isImage) {
      return { files: files, error: file.name + ' is not accepted. Use JPG, JPEG, PNG, HEIC, HEIF, or PDF files.' };
    }
    if (isPdf) pdfCount += 1; else imageCount += 1;
    if (file.size > SCRATCH_MAX_FILE_BYTES) {
      return { files: files, error: file.name + ' is larger than 5 MB. Each file must be 5 MB or smaller.' };
    }
    total += file.size;
  }
  if (pdfCount && imageCount) {
    return { files: files, error: 'Choose either 1 PDF or up to 6 images, not a mix of both.' };
  }
  if (pdfCount > 1) return { files: files, error: 'Choose only 1 PDF file.' };
  if (imageCount > 6) return { files: files, error: 'Choose up to 6 images.' };
  if (total > SCRATCH_MAX_TOTAL_BYTES) {
    return { files: files, error: 'Those files total more than 12 MB. The total must be 12 MB or smaller.' };
  }
  return { files: files, error: '' };
}

function scratchFileType(file) {
  if (file.type) return file.type;
  const ext = scratchFileExt(file);
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'heic') return 'image/heic';
  if (ext === 'heif') return 'image/heif';
  if (ext === 'pdf') return 'application/pdf';
  return 'application/octet-stream';
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read ' + file.name + '.'));
    reader.readAsDataURL(file);
  });
}

async function scratchFilesPayload(files) {
  const out = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    out.push({
      name: file.name,
      type: scratchFileType(file),
      size: file.size,
      dataBase64: await readFileBase64(file),
    });
  }
  return { files: out };
}

function setUploadStatus(el, message, kind) {
  if (!el) return;
  el.textContent = message || '';
  el.classList.toggle('success', kind === 'success');
  el.classList.toggle('error', kind === 'error');
}

function uploadServerMessage(data, fallback) {
  if (data && typeof data === 'object') {
    return data.message || data.error || fallback;
  }
  return fallback;
}

async function handleScratchTestUpload() {
  const input = document.getElementById('scratch-test-files');
  const btn = document.getElementById('scratch-test-upload-btn');
  const status = document.getElementById('scratch-test-upload-status');
  const checked = validateScratchFiles(input ? input.files : []);
  if (checked.error) {
    setUploadStatus(status, checked.error, 'error');
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Testing upload...'; }
  setUploadStatus(status, 'Uploading your test files...', '');
  try {
    const payload = await scratchFilesPayload(checked.files);
    const res = await api('/api/test/scratch/test-upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.ok && res.data && res.data.ok !== false) {
      const count = res.data.uploadedCount != null ? res.data.uploadedCount : checked.files.length;
      setUploadStatus(status, uploadServerMessage(res.data,
        'Upload test worked. ' + count + ' file' + (count === 1 ? '' : 's') + ' passed the check. You are ready for contest day.'), 'success');
    } else {
      setUploadStatus(status, uploadServerMessage(res.data, 'The upload test did not work. Please check your files and try again.'), 'error');
    }
  } catch (e) {
    setUploadStatus(status, (e && e.message) || 'Could not reach the server. Please try again.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Test Your Scratch Paper Upload'; }
  }
}

function normalizeScratchUpload(info) {
  if (!info || typeof info !== 'object') return null;
  const rawDeadline = info.deadline || info.deadlineAt || info.expiresAt || info.uploadDeadline || null;
  let deadlineMs = rawDeadline != null ? Date.parse(rawDeadline) : NaN;
  if (isNaN(deadlineMs) && typeof rawDeadline === 'number') deadlineMs = rawDeadline;
  const secondsLeft = Number(info.secondsLeft);
  if (isNaN(deadlineMs) && isFinite(secondsLeft)) deadlineMs = Date.now() + Math.max(0, secondsLeft) * 1000;
  return {
    deadline: rawDeadline,
    deadlineMs: isNaN(deadlineMs) ? null : deadlineMs,
    secondsLeft: isFinite(secondsLeft) ? secondsLeft : null,
    status: String(info.status || 'pending'),
    uploadedCount: info.uploadedCount != null ? info.uploadedCount
      : (info.fileCount != null ? info.fileCount : null),
  };
}

function scratchUploadSecondsLeft(info) {
  if (!info) return null;
  if (info.deadlineMs) return Math.max(0, Math.ceil((info.deadlineMs - Date.now()) / 1000));
  if (info.secondsLeft != null) return Math.max(0, Math.ceil(info.secondsLeft));
  return null;
}

function fmtCountdown(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function scratchUploadStatusText(info, expired) {
  const status = String((info && info.status) || '').toLowerCase();
  if (expired && status !== 'uploaded' && status !== 'received' && status !== 'complete' && status !== 'completed') {
    return 'The scratch paper upload window has closed.';
  }
  if (status === 'uploaded' || status === 'received' || status === 'complete' || status === 'completed') {
    return 'Your scratch paper upload was received.';
  }
  if (status === 'expired' || status === 'closed' || status === 'missed') {
    return 'The scratch paper upload window has closed.';
  }
  if (status === 'pending' || status === 'awaiting-upload' || status === 'awaiting_upload' || status === 'required') {
    return 'Waiting for your scratch paper upload.';
  }
  return 'Status: ' + info.status;
}

function setScratchUpload(info) {
  if (info === undefined) return;
  state.scratchUpload = info ? normalizeScratchUpload(info) : null;
  state.scratchUploadSignature = '';
  renderScratchUploadBanner();
}

function updateScratchCountdown() {
  const info = state.scratchUpload;
  const el = document.getElementById('scratch-upload-countdown');
  if (!info || !el) return;
  const left = scratchUploadSecondsLeft(info);
  el.textContent = left == null ? '' : fmtCountdown(left);
  if (left === 0) renderScratchUploadBanner();
}

function renderScratchUploadBanner() {
  const banner = document.getElementById('scratch-upload-banner');
  if (!banner) return;
  const info = state.scratchUpload;
  const testPanel = document.getElementById('portal-test');
  const mockPanel = document.getElementById('portal-mock-test');
  const inTest = (testPanel && !testPanel.classList.contains('hidden'))
    || (mockPanel && !mockPanel.classList.contains('hidden'));
  if (!info || inTest) {
    banner.classList.add('hidden');
    return;
  }
  const left = scratchUploadSecondsLeft(info);
  const expired = left != null && left <= 0;
  const signature = [info.status, info.uploadedCount, info.deadlineMs, expired].join('|');
  banner.classList.remove('hidden');
  if (signature === state.scratchUploadSignature && banner.children.length) {
    const countdownEl = document.getElementById('scratch-upload-countdown');
    if (countdownEl && left != null) countdownEl.textContent = fmtCountdown(left);
    return;
  }
  state.scratchUploadSignature = signature;
  const closed = expired || ['expired', 'closed', 'missed'].indexOf(String(info.status).toLowerCase()) !== -1;
  const countText = info.uploadedCount != null
    ? '<p>Files received so far: <strong>' + esc(info.uploadedCount) + '</strong></p>' : '';
  banner.innerHTML = '<h3>Upload your scratch paper</h3>'
    + '<p>Prize contenders have 15 minutes after submitting to upload their scratch paper. '
    + 'This banner stays in your portal if you close the tab and sign back in.</p>'
    + (left == null ? '' : '<p>Time left to upload: <span class="scratch-countdown" id="scratch-upload-countdown">'
      + esc(fmtCountdown(left)) + '</span></p>')
    + '<p id="scratch-upload-status-line">' + esc(scratchUploadStatusText(info, expired)) + '</p>'
    + countText
    + '<p>Choose up to 6 images or 1 PDF. Each file must be 5 MB or smaller, and the total must be 12 MB or smaller. '
    + 'JPG, JPEG, PNG, HEIC, HEIF, and PDF files are accepted. HEIC photos from iPhones and iPads are accepted.</p>'
    + '<div class="upload-controls">'
    + '<label class="upload-file-label" for="scratch-upload-files">Choose scratch paper files</label>'
    + '<input type="file" id="scratch-upload-files" accept=".jpg,.jpeg,.png,.heic,.heif,.pdf" multiple'
    + (closed ? ' disabled' : '') + '>'
    + '<button type="button" class="btn" id="scratch-upload-btn"' + (closed ? ' disabled' : '')
    + '>Upload scratch paper</button>'
    + '</div>'
    + '<p class="upload-status" id="scratch-upload-status" role="status" aria-live="polite"></p>';
  const btn = document.getElementById('scratch-upload-btn');
  if (btn) btn.addEventListener('click', handleScratchUpload);
  if (state.scratchUploadTimerId) clearInterval(state.scratchUploadTimerId);
  state.scratchUploadTimerId = expired ? null : setInterval(updateScratchCountdown, 1000);
}

async function handleScratchUpload() {
  const input = document.getElementById('scratch-upload-files');
  const btn = document.getElementById('scratch-upload-btn');
  const status = document.getElementById('scratch-upload-status');
  const checked = validateScratchFiles(input ? input.files : []);
  if (checked.error) {
    setUploadStatus(status, checked.error, 'error');
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Uploading...'; }
  setUploadStatus(status, 'Uploading your scratch paper...', '');
  try {
    const payload = await scratchFilesPayload(checked.files);
    const res = await api('/api/test/scratch/upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.ok && res.data && res.data.ok !== false) {
      if (res.data.scratchUpload) setScratchUpload(res.data.scratchUpload);
      else if (state.scratchUpload) {
        setScratchUpload({
          deadline: state.scratchUpload.deadline,
          secondsLeft: scratchUploadSecondsLeft(state.scratchUpload),
          status: res.data.status || 'uploaded',
          uploadedCount: res.data.uploadedCount != null ? res.data.uploadedCount : checked.files.length,
        });
      }
      const nextStatus = document.getElementById('scratch-upload-status');
      setUploadStatus(nextStatus, uploadServerMessage(res.data,
        'Scratch paper uploaded. Thank you.'), 'success');
      const nextInput = document.getElementById('scratch-upload-files');
      if (nextInput) nextInput.value = '';
    } else {
      if (res.data && res.data.scratchUpload) setScratchUpload(res.data.scratchUpload);
      const nextStatus = document.getElementById('scratch-upload-status') || status;
      setUploadStatus(nextStatus, uploadServerMessage(res.data,
        'The upload did not work. Please check your files and try again before the countdown ends.'), 'error');
    }
  } catch (e) {
    setUploadStatus(status, (e && e.message) || 'Could not reach the server. Please try again before the countdown ends.', 'error');
  } finally {
    const nextBtn = document.getElementById('scratch-upload-btn');
    if (nextBtn && scratchUploadSecondsLeft(state.scratchUpload) !== 0) {
      nextBtn.disabled = false;
      nextBtn.textContent = 'Upload scratch paper';
    }
  }
}

function mockBackupKey(id) { return 'ptm-mock-backup-' + id; }
function scratchKey(kind, sessionId, problemNumber) { return 'ptm-scratch-' + kind + '-' + sessionId + '-' + problemNumber; }

/* Flags are keyed by problem id (1-15). The save body carries an explicit
   boolean for every problem so unflagging overwrites a stored true. */
function flagsBody(problems, flags) {
  const out = {};
  (problems || []).forEach((p) => { out[p.id] = !!(flags && flags[p.id]); });
  return out;
}

/* Server clock: serverNow (ISO string) from /start, /answers, /api/time. */
function syncClock(serverNow) {
  const t = serverNow ? Date.parse(serverNow) : NaN;
  if (!isNaN(t)) state.clockOffset = t - Date.now();
}
function remainingSeconds(endsAtMs) {
  return Math.max(0, Math.floor((endsAtMs - (Date.now() + (state.clockOffset || 0))) / 1000));
}

/* Autosave note: three states, never a blocking error. */
function setAutosaveNote(kind, which) {
  const el = kind === 'mock' ? $('#mock-autosave-note') : $('#autosave-note');
  if (!el) return;
  if (which === 'saving') el.textContent = 'Saving…';
  else if (which === 'saved') el.textContent = 'Saved just now.';
  else if (which === 'offline') el.textContent = 'Connection lost, will save when you are back online.';
}

/* Local backup: written synchronously on every click, a fallback only.
   The server is the source of truth and wins on any conflict. */
function writeTestBackup(kind) {
  try {
    if (kind === 'mock') {
      if (!state.mockTest) return;
      window.localStorage.setItem(mockBackupKey(state.mockTest.mockTestId), JSON.stringify({
        sessionId: state.mockTest.sessionId, timingMode: state.mockTest.timingMode, answers: state.mockTest.answers,
        problemTimes: problemTimesPayload('mock'),
        questionIndex: state.mockTestIndex, flags: state.mockFlags, savedAt: new Date().toISOString(),
      }));
    } else {
      if (!state.test) return;
      window.localStorage.setItem(TEST_BACKUP_KEY, JSON.stringify({
        sessionId: state.test.sessionId, answers: state.test.answers,
        problemTimes: problemTimesPayload('contest'),
        questionIndex: state.testIndex, flags: state.testFlags, savedAt: new Date().toISOString(),
      }));
    }
  } catch (e) { /* storage unavailable or full, the server save still runs */ }
  writeActiveTestMarker(kind);
}
function readTestBackup(kind, mockId) {
  try {
    const raw = window.localStorage.getItem(kind === 'mock' ? mockBackupKey(mockId) : TEST_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch (e) { return null; }
}
function clearTestBackup(kind, mockId) {
  try { window.localStorage.removeItem(kind === 'mock' ? mockBackupKey(mockId) : TEST_BACKUP_KEY); } catch (e) { /* ignore */ }
}

/* Refresh resume marker (sessionStorage, this tab only): set while a
   mock/contest is open and cleared on submit/result/logout. On portal
   load it auto-resumes the SAME server session instead of dropping the
   student on the rules page. Question index also lives in the local
   backup, which is now kept (not cleared) after successful autosaves. */
function writeActiveTestMarker(kind) {
  const t = kind === 'mock' ? state.mockTest : state.test;
  if (!t || !t.sessionId) return;
  try {
    window.sessionStorage.setItem(ACTIVE_TEST_KEY, JSON.stringify({
      kind,
      mockId: kind === 'mock' ? t.mockTestId : null,
      sessionId: t.sessionId,
      timingMode: kind === 'mock' ? t.timingMode : 'timed',
      questionIndex: kind === 'mock' ? state.mockTestIndex : state.testIndex,
      username: state.portalStudent ? state.portalStudent.username : null,
    }));
  } catch (e) { /* ignore */ }
}
function readActiveTestMarker() {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(ACTIVE_TEST_KEY) || 'null');
    return (parsed && (parsed.kind === 'mock' || parsed.kind === 'contest')) ? parsed : null;
  } catch (e) { return null; }
}
function clearActiveTestMarker(kind) {
  try {
    const marker = readActiveTestMarker();
    if (!kind || !marker || marker.kind === kind) window.sessionStorage.removeItem(ACTIVE_TEST_KEY);
  } catch (e) { /* ignore */ }
}
/* Navigation persist: update only the question index, never overwrite
   backup answers (render runs before mergeBackupAfterStart on resume). */
function persistQuestionIndex(kind) {
  writeActiveTestMarker(kind);
  try {
    const t = kind === 'mock' ? state.mockTest : state.test;
    if (!t) return;
    const key = kind === 'mock' ? mockBackupKey(t.mockTestId) : TEST_BACKUP_KEY;
    const backup = readTestBackup(kind, kind === 'mock' ? t.mockTestId : null);
    if (backup && backup.sessionId === t.sessionId) {
      backup.questionIndex = kind === 'mock' ? state.mockTestIndex : state.testIndex;
      backup.savedAt = new Date().toISOString();
      window.localStorage.setItem(key, JSON.stringify(backup));
    }
  } catch (e) { /* ignore */ }
}
window.addEventListener('pagehide', () => {
  if (state.mockTest && !state.mockSubmitted) writeTestBackup('mock');
  if (state.test && state.testActive && !state.testSubmitted) writeTestBackup('contest');
});

/* After /start returns the server answers, re-send any backup answers the
   server does not have yet (compare key by key, server wins on conflict),
   then clear the backup once the server confirms the merged set. */
async function mergeBackupAfterStart(kind) {
  const isMock = kind === 'mock';
  const t = isMock ? state.mockTest : state.test;
  if (!t) return;
  const backup = readTestBackup(kind, isMock ? t.mockTestId : null);
  if (!backup || backup.sessionId !== t.sessionId) return;
  const missing = {};
  let hasMissing = false;
  Object.keys(backup.answers || {}).forEach((k) => {
    if (t.answers[k] == null && backup.answers[k] != null) { missing[k] = backup.answers[k]; hasMissing = true; }
    else if (t.answers[k] != null && backup.answers[k] === null) { missing[k] = null; hasMissing = true; }
  });
  const backupTimes = normalizeProblemTimes(backup.problemTimes);
  let timesMerged = false;
  Object.keys(backupTimes).forEach((k) => {
    if (backupTimes[k] > (Number(problemTiming[kind].times[k]) || 0)) {
      problemTiming[kind].times[k] = backupTimes[k];
      timesMerged = true;
    }
  });
  const flags = isMock ? state.mockFlags : state.testFlags;
  let flagsMerged = false;
  Object.keys(backup.flags || {}).forEach((k) => {
    if (backup.flags[k] === true && !flags[k]) { flags[k] = true; flagsMerged = true; }
  });
  if (hasMissing) Object.assign(t.answers, missing);
  if (hasMissing || flagsMerged || timesMerged) {
    saveAnswers(kind);
    if (isMock) { renderMockQuestion(); updateMockAnsweredCount(); }
    else { renderQuestion(); updateAnsweredCount(); }
  } else {
    // Keep the backup: it carries the question index for refresh resume.
    writeTestBackup(kind);
  }
}

/* Saver with retry: only the latest answers object is ever sent. A newer
   click supersedes a pending retry (seq guard). Retries while the test is
   open, with backoff 1s, 3s, 10s. */
function saveAnswers(kind) {
  const s = saveState[kind];
  const t = kind === 'mock' ? state.mockTest : state.test;
  if (!t) return;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  s.seq += 1;
  s.attempt = 0;
  s.pending = true;
  writeTestBackup(kind);
  // Capacity fix: coalesce rapid clicks into one autosave every
  // 2.5 seconds. Local backup above is immediate; submit sends the
  // full latest answers itself, so debounce never loses an answer.
  s.timer = setTimeout(() => attemptSave(kind, s.seq), SAVE_DEBOUNCE_MS);
}
function cancelSave(kind) {
  const s = saveState[kind];
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  s.pending = false;
  s.attempt = 0;
}
async function attemptSave(kind, seq) {
  const s = saveState[kind];
  const isMock = kind === 'mock';
  const t = isMock ? state.mockTest : state.test;
  if (!t || !s.pending || seq !== s.seq) return;
  if (isMock ? state.mockSubmitted : state.testSubmitted) { s.pending = false; return; }
  setAutosaveNote(kind, 'saving');
  const path = isMock
    ? '/api/mock-tests/' + encodeURIComponent(t.mockTestId) + '/answers'
    : '/api/test/answers';
  let res = null;
  try {
    res = await api(path, {
      method: 'POST',
      body: JSON.stringify({
        answers: t.answers,
        flags: flagsBody(t.problems, isMock ? state.mockFlags : state.testFlags),
        problemTimes: problemTimesPayload(kind),
      }),
    });
  } catch (e) { res = null; }
  if (!s.pending || seq !== s.seq) return; // a newer click superseded this attempt
  if (res && res.data && (res.data.submitted || res.data.review)) {
    // The server auto-submitted at expiry; show the result, do not retry.
    s.pending = false;
    if (isMock) showMockResult(res.data);
    else showResult({ score: res.data.score, total: res.data.total || 150, elapsedSeconds: res.data.elapsedSeconds, prizeDisqualified: res.data.prizeDisqualified, report: res.data.report, counts: res.data.counts, correctCount: res.data.correctCount, wrongCount: res.data.wrongCount, blankCount: res.data.blankCount, scratchUpload: res.data.scratchUpload });
    return;
  }
  if (res && res.ok && res.data && res.data.ok) {
    if (res.data.serverNow) syncClock(res.data.serverNow);
    s.pending = false;
    s.attempt = 0;
    setAutosaveNote(kind, 'saved');
    writeTestBackup(kind); // keep question index + marker for refresh
    return;
  }
  // Retry on network failure or a 5xx; a 4xx means there is no test in
  // progress, so stop instead of looping.
  if (res && res.status && res.status < 500 && res.status !== 429) {
    s.pending = false;
    setAutosaveNote(kind, 'offline');
    return;
  }
  const baseDelay = SAVE_BACKOFF_MS[Math.min(s.attempt, SAVE_BACKOFF_MS.length - 1)];
  const delay = Math.round(baseDelay * (0.7 + Math.random() * 0.6)); // jitter: retries do not sync
  s.attempt += 1;
  setAutosaveNote(kind, 'offline');
  s.timer = setTimeout(() => attemptSave(kind, seq), delay);
}

/* Heartbeat: GET /api/time every 30s while a test is open. Re-syncs the
   clock offset and doubles as the connectivity check. */
function startTestHeartbeat() {
  stopTestHeartbeat();
  state.testHeartbeatId = setInterval(() => heartbeatTick('contest'), 30000);
}
function stopTestHeartbeat() {
  if (state.testHeartbeatId) { clearInterval(state.testHeartbeatId); state.testHeartbeatId = null; }
}
function startMockHeartbeat() {
  stopMockHeartbeat();
  state.mockHeartbeatId = setInterval(() => heartbeatTick('mock'), 30000);
}
function stopMockHeartbeat() {
  if (state.mockHeartbeatId) { clearInterval(state.mockHeartbeatId); state.mockHeartbeatId = null; }
}
async function heartbeatTick(kind) {
  const isMock = kind === 'mock';
  const active = isMock ? (state.mockTest && !state.mockSubmitted) : (state.test && state.testActive && !state.testSubmitted);
  if (!active) return;
  try {
    const { ok, data } = await api('/api/time');
    if (ok && data && data.serverNow) syncClock(data.serverNow);
    else setAutosaveNote(kind, 'offline');
  } catch (e) {
    setAutosaveNote(kind, 'offline');
  }
}

/* Resume: the rules view shows a button when an unsubmitted in-progress
   test exists. A refresh mid-test auto-resumes via the session marker
   (autoResumeActiveTest). Clicking calls the existing /start
   endpoint; beginTest/beginMockTest restore the question index from the
   local backup, and the timer continues from the server endsAt. */
function latestMockBackup() {
  let best = null;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || key.indexOf('ptm-mock-backup-') !== 0) continue;
      let parsed = null;
      try { parsed = JSON.parse(window.localStorage.getItem(key)); } catch (e) { parsed = null; }
      if (parsed && parsed.sessionId) {
        const entry = { id: key.slice('ptm-mock-backup-'.length), savedAt: parsed.savedAt || '', sessionId: parsed.sessionId, timingMode: parsed.timingMode === 'untimed' ? 'untimed' : 'timed' };
        if (!best || String(entry.savedAt) > String(best.savedAt)) best = entry;
      }
    }
  } catch (e) { return null; }
  return best;
}
function mockTitleFor(id) {
  const found = (state.myMocks || []).find((t) => String(t.id) === String(id));
  if (found) return found.title;
  const m = /^d([12])-m(\d+)$/.exec(String(id || ''));
  return m ? 'Division ' + m[1] + ' Mock Test ' + m[2] : '';
}
function updateResumeButtons() {
  const contestNotice = $('#portal-resume-notice');
  if (contestNotice) {
    contestNotice.classList.toggle('hidden', !(state.portalTest && state.portalTest.status === 'in-progress'));
  }
  const mockNotice = $('#portal-resume-mock-notice');
  if (mockNotice) {
    const backup = latestMockBackup();
    mockNotice.classList.toggle('hidden', !backup);
    if (backup) {
      const label = $('#resume-mock-label');
      if (label) label.textContent = mockTitleFor(backup.id) || backup.id;
    }
  }
}
/* Resume is separate from starting a new test, so it does not require
   the pretest checklist again. */
async function handleResumeTest(opts) {
  const btn = $('#resume-test-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Resuming…'; }
  if (!opts || !opts.autoResume) primeTestFullscreen('contest');
  try {
    const { data } = await api('/api/test/start', { method: 'POST', body: JSON.stringify({}) });
    if (data && data.submitted) {
      showResult({ score: data.score, total: data.total || 150, elapsedSeconds: data.elapsedSeconds, prizeDisqualified: data.prizeDisqualified, report: data.report, counts: data.counts, correctCount: data.correctCount, wrongCount: data.wrongCount, blankCount: data.blankCount, scratchUpload: data.scratchUpload });
      return;
    }
    if (data && data.problems && data.problems.length) { beginTest(data, opts); return; }
    portalShowRules();
  } catch (e) {
    portalShowRules();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Resume your test'; }
  }
}
function handleResumeMockTest() {
  const backup = latestMockBackup();
  if (!backup) { portalShowRules(); return; }
  startMockTest(backup.id, { resume: true });
}

/* Portal load after a refresh mid-test: go straight back into the same
   mock/contest (same question from backup, answers/order/mode/timer
   from the server session). Contest requires the server to report an
   in-progress session; mock uses resumeOnly so a stale marker can
   never create a fresh attempt. Returns true when resuming. */
function autoResumeActiveTest(test) {
  const marker = readActiveTestMarker();
  if (!marker || !document.getElementById('portal-mock-test')) return false;
  if (marker.username && state.portalStudent && marker.username !== state.portalStudent.username) {
    clearActiveTestMarker();
    return false;
  }
  if (marker.kind === 'contest') {
    if (!test || test.status !== 'in-progress') { clearActiveTestMarker('contest'); return false; }
    handleResumeTest({ autoResume: true });
    return true;
  }
  if (!marker.mockId) { clearActiveTestMarker('mock'); return false; }
  startMockTest(marker.mockId, { resume: true, autoResume: true });
  return true;
}

/* ---------- Feature 2: flagging ---------- */
function toggleFlag(kind) {
  const isMock = kind === 'mock';
  const t = isMock ? state.mockTest : state.test;
  if (!t) return;
  const idx = isMock ? state.mockTestIndex : state.testIndex;
  const p = t.problems[idx];
  if (!p) return;
  const flags = isMock ? state.mockFlags : state.testFlags;
  if (flags[p.id]) delete flags[p.id]; else flags[p.id] = true;
  writeTestBackup(kind);
  updateFlagButton(kind);
  if (isMock) renderMockQuestion(); else renderQuestion();
  saveAnswers(kind);
}
function updateFlagButton(kind) {
  const isMock = kind === 'mock';
  const btn = $(isMock ? '#mock-flag-q-btn' : '#flag-q-btn');
  const t = isMock ? state.mockTest : state.test;
  if (!btn || !t) return;
  const p = t.problems[isMock ? state.mockTestIndex : state.testIndex];
  const flagged = !!(p && (isMock ? state.mockFlags : state.testFlags)[p.id]);
  btn.textContent = flagged ? 'Flagged, tap to unflag' : 'Flag for review';
  btn.setAttribute('aria-pressed', flagged ? 'true' : 'false');
}

/* ---------- Feature 3: scratchpad, one pad per problem (Dec 9, 2026) ----------
   The test shows ONE visible canvas, but each problem has its OWN
   scratch pad: moving to another question swaps the canvas content to
   that question's pad, and moving back restores it. The drawing is
   saved server-side per problem (POST /api/test/scratch or
   POST /api/mock-tests/:id/scratch), so it survives a refresh and is
   still there after submitting: the attempt review shows the saved
   scratch work under each problem. localStorage holds an offline copy
   per problem (the server wins when both exist). Submitting never
   deletes the server copy; it only clears the local canvas and cache.
   Drawing, collapsing and clearing trigger no cheat events. */
const scratchpads = {
  contest: { canvas: null, ctx: null, ready: false, drawing: false, erasing: false, last: null, saveTimer: null, imageUrl: null, problemNumber: null, cache: {}, touched: false, sessionId: null },
  mock: { canvas: null, ctx: null, ready: false, drawing: false, erasing: false, last: null, saveTimer: null, imageUrl: null, problemNumber: null, cache: {}, touched: false, sessionId: null },
};

function scratchTest(kind) {
  return kind === 'mock' ? state.mockTest : state.test;
}
function scratchIndex(kind) {
  return kind === 'mock' ? state.mockTestIndex : state.testIndex;
}
function scratchCurrentNumber(kind) {
  const t = scratchTest(kind);
  if (!t || !t.problems) return null;
  const p = t.problems[scratchIndex(kind)];
  return p ? p.number : null;
}
function scratchSavePath(kind) {
  if (kind === 'mock') {
    const t = state.mockTest;
    return t ? '/api/mock-tests/' + encodeURIComponent(t.mockTestId) + '/scratch' : null;
  }
  return '/api/test/scratch';
}
function scratchLabel(kind) {
  const el = $(kind === 'mock' ? '#mock-scratchpad-q' : '#scratchpad-q');
  if (!el) return;
  const n = scratchCurrentNumber(kind);
  el.textContent = n != null ? 'Your scratch work for Question ' + n + '. It saves automatically.' : '';
}

// Seed the per-problem cache when a test starts or resumes: the server
// map wins; a local offline copy fills any problem the server has no
// drawing for yet.
function seedScratchCache(kind, serverScratch, sessionId) {
  const s = scratchpads[kind];
  s.sessionId = sessionId || null;
  s.cache = {};
  s.problemNumber = null;
  s.touched = false;
  const server = (serverScratch && typeof serverScratch === 'object') ? serverScratch : {};
  Object.keys(server).forEach((k) => { if (server[k]) s.cache[String(k)] = server[k]; });
  const t = scratchTest(kind);
  if (t && sessionId) {
    (t.problems || []).forEach((p) => {
      const key = String(p.number);
      if (s.cache[key]) return;
      try {
        const local = window.localStorage.getItem(scratchKey(kind, sessionId, p.number));
        if (local) s.cache[key] = local;
      } catch (e) { /* private mode: server copy only */ }
    });
  }
}

function setupScratchpad(kind) {
  const s = scratchpads[kind];
  if (s.ready) return;
  const canvas = $(kind === 'mock' ? '#mock-scratchpad-canvas' : '#scratchpad-canvas');
  if (!canvas) return;
  s.canvas = canvas;
  s.ctx = canvas.getContext('2d');
  s.ready = true;
  canvas.addEventListener('pointerdown', (e) => scratchStrokeStart(kind, e));
  canvas.addEventListener('pointermove', (e) => scratchStrokeMove(kind, e));
  canvas.addEventListener('pointerup', () => scratchStrokeEnd(kind));
  canvas.addEventListener('pointercancel', () => scratchStrokeEnd(kind));
  window.addEventListener('resize', () => {
    const body = $(kind === 'mock' ? '#mock-scratchpad-body' : '#scratchpad-body');
    if (body && !body.classList.contains('hidden')) sizeScratchpadCanvas(kind);
  });
  sizeScratchpadCanvas(kind);
}
function scratchPos(e, canvas) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - r.left) * (canvas.width / r.width),
    y: (e.clientY - r.top) * (canvas.height / r.height),
  };
}
function scratchStrokeStart(kind, e) {
  const s = scratchpads[kind];
  if (!s.canvas) return;
  e.preventDefault();
  try { s.canvas.setPointerCapture(e.pointerId); } catch (err) { /* older browser */ }
  s.drawing = true;
  s.touched = true;
  s.last = scratchPos(e, s.canvas);
  const ctx = s.ctx;
  ctx.beginPath();
  ctx.moveTo(s.last.x, s.last.y);
  ctx.lineTo(s.last.x + 0.1, s.last.y + 0.1);
  ctx.strokeStyle = s.erasing ? '#ffffff' : '#1a1a1a';
  ctx.lineWidth = (s.erasing ? 18 : 3) * (window.devicePixelRatio || 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}
function scratchStrokeMove(kind, e) {
  const s = scratchpads[kind];
  if (!s.drawing || !s.last) return;
  e.preventDefault();
  const pos = scratchPos(e, s.canvas);
  const ctx = s.ctx;
  ctx.beginPath();
  ctx.moveTo(s.last.x, s.last.y);
  ctx.lineTo(pos.x, pos.y);
  ctx.strokeStyle = s.erasing ? '#ffffff' : '#1a1a1a';
  ctx.lineWidth = (s.erasing ? 18 : 3) * (window.devicePixelRatio || 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  s.last = pos;
}
function scratchStrokeEnd(kind) {
  const s = scratchpads[kind];
  if (!s.drawing) return;
  s.drawing = false;
  s.last = null;
  // Capture to the per-problem cache and the offline copy right away,
  // so a refresh never loses more than the stroke in progress; the
  // server save follows on a short debounce.
  captureScratchpad(kind);
  scheduleScratchSave(kind);
}
function sizeScratchpadCanvas(kind) {
  const s = scratchpads[kind];
  if (!s.canvas) return;
  const rect = s.canvas.getBoundingClientRect();
  if (!rect.width || rect.width < 10) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(rect.width * dpr);
  const h = Math.round(rect.height * dpr);
  if (s.canvas.width === w && s.canvas.height === h) return;
  const prev = s.imageUrl;
  s.canvas.width = w;
  s.canvas.height = h;
  const ctx = s.ctx;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (prev) {
    const img = new Image();
    img.onload = () => { ctx.drawImage(img, 0, 0, w, h); };
    img.src = prev;
  }
}
// Capture the visible canvas into the current problem's cache entry
// and its offline copy. Never touches the server and never throws.
// Uses s.problemNumber (the problem the canvas is showing), NOT the
// current question index: renderQuestion runs after the index has
// already moved to the new question, so the index would capture the
// old drawing under the new problem's number.
function captureScratchpad(kind) {
  const s = scratchpads[kind];
  const n = s.problemNumber;
  if (!s.canvas || n == null) return;
  try {
    const url = s.canvas.toDataURL('image/png');
    s.imageUrl = url;
    s.cache[String(n)] = url;
    const t = scratchTest(kind);
    if (t && t.sessionId) {
      try { window.localStorage.setItem(scratchKey(kind, t.sessionId, n), url); } catch (e) { /* quota or unavailable */ }
    }
  } catch (e) { /* canvas unavailable: the server save still runs from cache */ }
}
function scheduleScratchSave(kind) {
  const s = scratchpads[kind];
  if (s.saveTimer) clearTimeout(s.saveTimer);
  s.saveTimer = setTimeout(() => postScratchpad(kind), 400);
}
// Send the current problem's cached drawing to the server. Fire and
// forget during the test; the offline copy keeps it if the save fails.
async function postScratchpad(kind) {
  const s = scratchpads[kind];
  const n = s.problemNumber;
  const path = scratchSavePath(kind);
  if (!path || n == null) return false;
  const image = s.cache[String(n)];
  if (!image) return false;
  try {
    const { ok } = await api(path, {
      method: 'POST',
      body: JSON.stringify({ problemNumber: n, image }),
    });
    return !!ok;
  } catch (e) { return false; }
}
// Flush the problem being left: capture the canvas now and save it to
// the server right away (used when switching questions and before
// submitting). Never blocks the test on a failed save.
async function flushScratchpad(kind) {
  const s = scratchpads[kind];
  if (s.saveTimer) { clearTimeout(s.saveTimer); s.saveTimer = null; }
  if (!s.touched) return;
  captureScratchpad(kind);
  let saved = false;
  try {
    saved = await Promise.race([
      postScratchpad(kind),
      new Promise((resolve) => setTimeout(() => resolve(false), 1500)),
    ]);
  } catch (e) { saved = false; }
  // Only clear the dirty flag on a confirmed save. On failure it stays
  // set, so the next question switch or the submit retries the save;
  // the drawing is safe in the cache and the offline copy meanwhile.
  if (saved) s.touched = false;
}
// Draw one problem's saved drawing onto the visible canvas (blank
// when that problem has no drawing yet). Used when the pad opens and
// when the student moves between problems.
function loadScratchIntoCanvas(kind) {
  const s = scratchpads[kind];
  if (!s.canvas || !s.ctx) return;
  const n = scratchCurrentNumber(kind);
  const url = n != null ? s.cache[String(n)] : null;
  const ctx = s.ctx;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, s.canvas.width, s.canvas.height);
  // Set imageUrl now, not only in onload: a resize between the load
  // and the image arriving would otherwise redraw the previous
  // problem's drawing from the stale URL.
  s.imageUrl = url || null;
  if (!url) return;
  const img = new Image();
  img.onload = () => { ctx.drawImage(img, 0, 0, s.canvas.width, s.canvas.height); };
  img.src = url;
}
// Switch the visible pad to a problem: save the problem being left,
// then show the new problem's drawing. A no-op when the problem did
// not change (renderQuestion also runs on every answer click).
function scratchSwitchTo(kind) {
  const s = scratchpads[kind];
  const n = scratchCurrentNumber(kind);
  if (n == null) return;
  if (s.problemNumber === n) { scratchLabel(kind); return; }
  if (s.problemNumber != null && s.canvas) flushScratchpad(kind);
  s.problemNumber = n;
  s.touched = false;
  loadScratchIntoCanvas(kind);
  scratchLabel(kind);
}
// Called when a test starts or resumes, and when the pad opens: show
// the current problem's saved drawing.
function restoreScratchpad(kind) {
  const s = scratchpads[kind];
  if (!s.canvas) return;
  if (s.problemNumber == null) s.problemNumber = scratchCurrentNumber(kind);
  loadScratchIntoCanvas(kind);
  scratchLabel(kind);
}
function toggleScratchpad(kind) {
  const body = $(kind === 'mock' ? '#mock-scratchpad-body' : '#scratchpad-body');
  const btn = $(kind === 'mock' ? '#mock-scratchpad-toggle' : '#scratchpad-toggle');
  if (!body || !btn) return;
  const opening = body.classList.contains('hidden');
  body.classList.toggle('hidden', !opening);
  btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
  if (opening) {
    requestAnimationFrame(() => { sizeScratchpadCanvas(kind); restoreScratchpad(kind); });
  }
}
function setScratchTool(kind, erasing) {
  const s = scratchpads[kind];
  s.erasing = erasing;
  const penBtn = $(kind === 'mock' ? '#mock-scratchpad-pen' : '#scratchpad-pen');
  const erBtn = $(kind === 'mock' ? '#mock-scratchpad-eraser' : '#scratchpad-eraser');
  if (penBtn) penBtn.classList.toggle('active', !erasing);
  if (erBtn) erBtn.classList.toggle('active', erasing);
}
// Clear only the CURRENT problem's pad. The server row is deleted too,
// so the review shows nothing for this question.
async function clearScratchpad(kind, skipConfirm) {
  const s = scratchpads[kind];
  const n = scratchCurrentNumber(kind);
  if (!skipConfirm && !window.confirm('Clear the scratchpad for this question?')) return;
  if (s.saveTimer) { clearTimeout(s.saveTimer); s.saveTimer = null; }
  if (s.canvas && s.ctx) {
    s.ctx.fillStyle = '#ffffff';
    s.ctx.fillRect(0, 0, s.canvas.width, s.canvas.height);
  }
  s.imageUrl = null;
  s.touched = false;
  if (n != null) {
    delete s.cache[String(n)];
    const t = scratchTest(kind);
    if (t && t.sessionId) {
      try { window.localStorage.removeItem(scratchKey(kind, t.sessionId, n)); } catch (e) { /* ignore */ }
    }
    const path = scratchSavePath(kind);
    if (path) {
      try { await api(path, { method: 'POST', body: JSON.stringify({ problemNumber: n, image: '' }) }); } catch (e) { /* already cleared locally */ }
    }
  }
}
// Wipe the visible canvas and every local copy after submitting. The
// SERVER copy is deliberately kept: that is what the attempt review
// shows later.
function clearLocalScratch(kind) {
  const s = scratchpads[kind];
  if (s.saveTimer) { clearTimeout(s.saveTimer); s.saveTimer = null; }
  const t = scratchTest(kind);
  const sessionId = (t && t.sessionId) || s.sessionId;
  if (sessionId) {
    Object.keys(s.cache).forEach((n) => {
      try { window.localStorage.removeItem(scratchKey(kind, sessionId, n)); } catch (e) { /* ignore */ }
    });
  }
  s.cache = {};
  s.problemNumber = null;
  s.touched = false;
  s.imageUrl = null;
  if (s.canvas && s.ctx) {
    s.ctx.fillStyle = '#ffffff';
    s.ctx.fillRect(0, 0, s.canvas.width, s.canvas.height);
  }
}


/* ---------- Light / Dark toggle (choice saved for the next visit) ---------- */
(function initTheme() {
  const root = document.documentElement;
  const btn = $('#theme-toggle');
  let saved = null;
  try { saved = window.localStorage.getItem('primi-theme'); } catch (e) { saved = null; }
  root.setAttribute('data-theme', saved === 'light' ? 'light' : 'dark');
  function paint() {
    if (!btn) return;
    const dark = root.getAttribute('data-theme') !== 'light';
    btn.textContent = dark ? '☀ Light' : '☾ Dark';
    btn.setAttribute('aria-pressed', dark ? 'false' : 'true');
  }
  paint();
  window.addEventListener('storage', (e) => {
    if (e.key === 'primi-theme') {
      root.setAttribute('data-theme', e.newValue === 'light' ? 'light' : 'dark');
      paint();
    }
    if (e.key === 'primi-xp-theme' && typeof applyXpTheme === 'function') {
      applyXpTheme(e.newValue || 'lime');
    }
  });
  if (btn) btn.addEventListener('click', () => {
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { window.localStorage.setItem('primi-theme', next); } catch (e) { /* private mode */ }
    paint();
  });
})();

/* ---------- helpers ---------- */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* ---------- Math formatting: real LaTeX radicals everywhere ----------
   Stored problems mix three notations: LaTeX in $...$ (samples,
   Problem of the Week), Unicode roots like √85 and √(x² + 1)
   (contest and mock bank), and plain sqrt(...) in some workings.
   mathifyHtml turns the Unicode and sqrt() forms into KaTeX
   $\sqrt{...}$ so the radical bar covers the whole radicand,
   exactly like the sample problems. Existing $...$ is left alone.
   Input is raw text; output is escaped HTML with $...$ segments
   ready for renderMathIn(). */
function latexifyRadicand(s) {
  const sup = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', 'ˣ': 'x', 'ʸ': 'y', 'ⁿ': 'n' };
  const sub = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', 'ₙ': 'n', 'ₖ': 'k', '₊': '+', '₋': '-' };
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (sup[c] != null) {
      let run = '';
      while (i < s.length && sup[s[i]] != null) { run += sup[s[i]]; i++; }
      out += '^{' + run + '}';
    } else if (sub[c] != null) {
      let run = '';
      while (i < s.length && sub[s[i]] != null) { run += sub[s[i]]; i++; }
      out += '_{' + run + '}';
    } else if (c === '√' || c === '∛') {
      const root = readRootAt(s, i);
      if (root) { out += root.latex; i = root.end; } else { out += c; i++; }
    } else if (s.startsWith('sqrt', i) && !/[A-Za-z]/.test(s[i - 1] || '')) {
      const root = readRootAt(s, i);
      if (root) { out += root.latex; i = root.end; } else { out += c; i++; }
    } else if (c === '−' || c === '–') { out += '-'; i++; }
    else if (c === '·' || c === '∙') { out += '\\cdot '; i++; }
    else if (c === '×') { out += '\\times '; i++; }
    else if (c === '÷') { out += '/'; i++; }
    else if (c === 'π') { out += '\\pi '; i++; }
    else if (c === '∞') { out += '\\infty '; i++; }
    else if (c === '°') { out += '^\\circ '; i++; }
    else if (c === '≤') { out += '\\le '; i++; }
    else if (c === '≥') { out += '\\ge '; i++; }
    else if (c === '≠') { out += '\\ne '; i++; }
    else if (c === '≡') { out += '\\equiv '; i++; }
    else if (c === '∈') { out += '\\in '; i++; }
    else if (c === '′') { out += "'"; i++; }
    else if (c === '…' || c === '⋯') { out += '\\cdots '; i++; }
    else if (c === 'θ') { out += '\\theta '; i++; }
    else if (c === '△') { out += '\\triangle '; i++; }
    else { out += c; i++; }
  }
  return out;
}

/* Read one root starting at index i: √(balanced), √85, √x, ∛(...),
   or sqrt(balanced). Returns { latex, end } or null. */
function readRootAt(s, i) {
  let j = i;
  let index = '';
  if (s.startsWith('sqrt', j)) { j += 4; }
  else if (s[j] === '√') { j += 1; }
  else if (s[j] === '∛') { j += 1; index = '[3]'; }
  else return null;
  while (s[j] === ' ') j++;
  let radicand = null;
  if (s[j] === '(') {
    let depth = 0;
    let k = j;
    for (; k < s.length; k++) {
      if (s[k] === '(') depth++;
      else if (s[k] === ')') { depth--; if (depth === 0) break; }
    }
    if (depth !== 0) return null;
    radicand = s.slice(j + 1, k);
    j = k + 1;
  } else {
    const m = /^[0-9]+(?:\.[0-9]+)?|^[A-Za-zπ∞][₀₁₂₃₄₅₆₇₈₉ₙₖ]*/.exec(s.slice(j));
    if (!m) return null;
    radicand = m[0];
    j += m[0].length;
  }
  if (!String(radicand).trim()) return null;
  return { latex: '\\sqrt' + index + '{' + latexifyRadicand(radicand) + '}', end: j };
}

function mathifySegment(seg) {
  let out = '';
  let i = 0;
  while (i < seg.length) {
    const c = seg[i];
    const subM = /^(log|\d+|[A-Za-z])_(\{[^}]+\}|[A-Za-z0-9]+)/.exec(seg.slice(i));
    if (subM && !/[A-Za-z0-9_]/.test(seg[i - 1] || '')
      && !(/^\d+$/.test(subM[1]) && /^\d+$/.test(subM[2]))) {
      const base = subM[1] === 'log' ? '\\log' : subM[1];
      const sub = subM[2].startsWith('{') ? subM[2] : '{' + subM[2] + '}';
      out += '$' + base + '_' + sub + '$'; i += subM[0].length; continue;
    }
    const powM = /^(\d+(?:\.\d+)?|[A-Za-z]|\([^()]*\))\^(\{[^}]+\}|-?\d+|[A-Za-z])/.exec(seg.slice(i));
    if (powM && !/[A-Za-z0-9_]/.test(seg[i - 1] || '')) {
      const exp = powM[2].startsWith('{') ? powM[2] : '{' + powM[2] + '}';
      out += '$' + powM[1] + '^' + exp + '$'; i += powM[0].length; continue;
    }
    const rootFracM = /^(\d*)\s*(√|∛)\s*(\d+(?:\.\d+)?|[A-Za-z])\/(\d+(?:\.\d+)?)/.exec(seg.slice(i));
    if (rootFracM && !/[A-Za-z0-9]/.test(seg[i - 1] || '')) {
      const index = rootFracM[2] === '∛' ? '[3]' : '';
      out += '$\\frac{' + rootFracM[1] + '\\sqrt' + index + '{' + rootFracM[3] + '}}{' + rootFracM[4] + '}$';
      i += rootFracM[0].length; continue;
    }
    if (c === '√' || c === '∛' || (seg.startsWith('sqrt', i) && !/[A-Za-z]/.test(seg[i - 1] || ''))) {
      const root = readRootAt(seg, i);
      if (root) { out += '$' + root.latex + '$'; i = root.end; continue; }
    }
    /* Only an unspaced digit/digit is a fraction. A spaced slash is
       prose or a division step ("the grid is 7 8 5 / 3 4 1",
       "36 / 2 + 1 = 19", "12 x 9 / 2 = 54") and stays as written.
       A slash chain is a date or version ("12/18/2026", "2027/02"),
       never a fraction, so a neighbouring slash or a leading-zero
       part also blocks the conversion. */
    const fracM = /^(\d+)\/(\d+)\b/.exec(seg.slice(i));
    if (fracM && !/[A-Za-z0-9./]/.test(seg[i - 1] || '')
      && seg[i + fracM[0].length] !== '/'
      && !/^0\d/.test(fracM[1]) && !/^0\d/.test(fracM[2])) {
      out += '$\\frac{' + fracM[1] + '}{' + fracM[2] + '}$'; i += fracM[0].length; continue;
    }
    out += c;
    i++;
  }
  return out;
}

const CURRENCY_DOLLAR_HTML = '<span class="currency-dollar">$</span>';

/* Decide whether a $ before an amount is money rather than the start
   of $...$ math. Money in stored problems is written three ways:
   escaped (\$2 each), plain ($50. He buys... at $6 each), and in
   plain equations ($40 - $31 = $9). Pairing any two of those dollar
   signs as KaTeX delimiters renders the words between them as math,
   which is the vertical-letters bug. A candidate between two dollar
   signs is math only when it is a complete expression: no prose
   words, no sentence break, and it does not end mid-expression. */
function currencyDollarAt(raw, i) {
  const amount = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/.exec(raw.slice(i + 1));
  if (!amount) return null;
  const afterAmount = i + 1 + amount[0].length;
  let close = -1;
  for (let j = afterAmount; j < raw.length; j++) {
    if (raw[j] === '\n') break;
    if (raw[j] === '$' && raw[j - 1] !== '\\') { close = j; break; }
  }
  if (close === -1) return { end: afterAmount };
  const candidate = raw.slice(i + 1, close);
  const following = raw.slice(close + 1);
  if (/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(candidate)
    && /^\s*(?:dollars?|cents?)\b/i.test(following)) {
    return { end: close + 1, amountOnly: true };
  }
  if (/\\[A-Za-z]+/.test(candidate)) return null;
  const prose = candidate.replace(/\\[A-Za-z]+/g, ' ');
  if (/\.\s+[A-Z]/.test(prose)) return { end: afterAmount };
  if (/(?:^|\s)[A-Za-z]{2,}(?:\s|[.,;:!?]|$)/.test(prose)
    && !/^\d[\d,]*(?:\.\d+)?\s*(?:cm|mm|km|kg|mg|ml|m|g|l)$/i.test(candidate.trim())) {
    return { end: afterAmount };
  }
  if (/[+\-−–*/=<>×÷·:]\s*$/.test(candidate)) return { end: afterAmount };
  if (/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?[;,]\s*$/.test(candidate)) return { end: afterAmount };
  return null;
}

/* Raw text to escaped HTML with roots as KaTeX. Existing $...$ and
   $$...$$ LaTeX passes through with Unicode math symbols normalized
   for KaTeX. Currency dollar signs are wrapped in a span that
   renderMathIn tells KaTeX to ignore, so they can never pair up as
   math delimiters. With allowHtml, basic stored markup like <b> in
   solutions is kept instead of escaped. */
function mathifyHtml(text, allowHtml) {
  const raw = String(text == null ? '' : text);
  let out = '';
  let plain = '';
  const flushPlain = () => {
    if (!plain) return;
    const seg = allowHtml ? plain : esc(plain);
    out += mathifySegment(seg);
    plain = '';
  };
  let i = 0;
  while (i < raw.length) {
    if (raw.startsWith('\\$', i)) {
      flushPlain();
      out += CURRENCY_DOLLAR_HTML;
      i += 2;
      continue;
    }
    if (raw.startsWith('$$', i)) {
      const close = raw.indexOf('$$', i + 2);
      if (close !== -1) {
        flushPlain();
        const math = '$$' + latexifyRadicand(raw.slice(i + 2, close)) + '$$';
        out += allowHtml ? math : esc(math);
        i = close + 2;
        continue;
      }
    }
    if (raw[i] === '$') {
      const currency = currencyDollarAt(raw, i);
      if (currency) {
        flushPlain();
        out += CURRENCY_DOLLAR_HTML + esc(raw.slice(i + 1, currency.amountOnly ? currency.end - 1 : currency.end));
        i = currency.end;
        continue;
      }
      const close = raw.indexOf('$', i + 1);
      const newline = raw.indexOf('\n', i + 1);
      if (close !== -1 && (newline === -1 || close < newline)) {
        flushPlain();
        /* A comma or semicolon orphaned at the end of the math
           ("$0,1,2,$ or $3$") belongs to the sentence, not the
           expression: move it outside the delimiters so it renders
           in the text font with normal spacing. */
        let inner = raw.slice(i + 1, close);
        let trailing = '';
        if (/[,;]$/.test(inner) && !/\\(?:text|mathrm)\{[^}]*[,;]$/.test(inner)) {
          trailing = inner.slice(-1);
          inner = inner.slice(0, -1);
        }
        const math = '$' + latexifyRadicand(inner) + '$' + trailing;
        out += allowHtml ? math : esc(math);
        i = close + 1;
        continue;
      }
    }
    plain += raw[i];
    i++;
  }
  flushPlain();
  return out;
}

/* Structured problem text: blank lines become paragraphs, numbered
   lines (1. 2. 3.) become a real ordered list, bullet lines become
   a list, and an inline 1. 2. 3. run in one paragraph is split
   into a list too. This is what stops Problem of the Week prompts
   rendering as one jumbo paragraph. */
function formatProblemHtml(text, allowHtml) {
  const raw = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
  if (!raw) return '';
  const para = (t) => '<p class="problem-para">' + mathifyHtml(t.trim(), allowHtml) + '</p>';
  const list = (items, ordered, start) => {
    const tag = ordered ? 'ol' : 'ul';
    const startAttr = ordered && start > 1 ? ' start="' + start + '"' : '';
    return '<' + tag + ' class="problem-steps"' + startAttr + '>'
      + items.map((t) => '<li>' + mathifyHtml(t.trim(), allowHtml) + '</li>').join('')
      + '</' + tag + '>';
  };
  const out = [];
  raw.split(/\n\s*\n/).forEach((block) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    let buf = [];
    let items = null;
    let ordered = false;
    let start = 1;
    const flushBuf = () => { if (buf.length) { out.push(para(buf.join(' '))); buf = []; } };
    const flushItems = () => { if (items && items.length) out.push(list(items, ordered, start)); items = null; };
    lines.forEach((line) => {
      const num = /^(\d{1,2})[.)]\s+(.*)$/.exec(line);
      const bul = /^[-•]\s+(.*)$/.exec(line);
      if (num && !line.startsWith('$$')) {
        flushBuf();
        if (!items || !ordered) { flushItems(); items = []; ordered = true; start = Number(num[1]); }
        items.push(num[2]);
      } else if (bul) {
        flushBuf();
        if (!items || ordered) { flushItems(); items = []; ordered = false; start = 1; }
        items.push(bul[1]);
      } else if (items && !/^\$\$/.test(line)) {
        items[items.length - 1] += ' ' + line;
      } else {
        flushItems();
        buf.push(line);
      }
    });
    flushBuf();
    flushItems();
  });
  /* Inline numbered run inside a single paragraph, for example
     "Buttons: 1. Double it. 2. Add 3. 3. Flip it." Split only a
     clean 1, 2, 3 sequence so decimals and dates stay untouched. */
  return out.map((html) => {
    if (!html.startsWith('<p class="problem-para">')) return html;
    const inner = html.slice('<p class="problem-para">'.length, -'</p>'.length);
    if (inner.includes('$')) return html;
    const marks = [];
    const re = /(^|[:;]\s+|\.\s+)(\d{1,2})[.)]\s+/g;
    let m;
    while ((m = re.exec(inner)) !== null) {
      marks.push({ at: m.index + m[1].length, num: Number(m[2]), len: m[0].length - m[1].length });
    }
    const seq = marks.filter((x, idx) => x.num === idx + 1);
    if (seq.length < 3 || seq.length !== marks.length) return html;
    const intro = inner.slice(0, seq[0].at).trim();
    const items = seq.map((x, idx) => inner.slice(x.at + x.len, idx + 1 < seq.length ? seq[idx + 1].at : inner.length).trim());
    if (items.some((t) => !t)) return html;
    return (intro ? '<p class="problem-para">' + intro + '</p>' : '')
      + '<ol class="problem-steps">' + items.map((t) => '<li>' + t + '</li>').join('') + '</ol>';
  }).join('');
}

/* Geometry diagram labels in LaTeX. Server diagrams carry the LaTeX
   form in data-latex; static sample diagrams fall back to converting
   their plain label here. Each label is rendered by KaTeX into a
   foreignObject overlay at the exact spot of the SVG text, which is
   hidden only after KaTeX succeeds, so the plain label remains the
   fallback when the CDN never loads. Prose captions stay plain. */
function diagramLabelLatex(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s || s.length > 52) return null;
  const mathWords = ['side', 'height', 'area', 'angle', 'diagonal', 'focus', 'coin', 'cut', 'fold', 'line', 'center', 'legs', 'square', 'hexagon', 'central', 'shaded', 'minus', 'degrees', 'degree', 'pi', 'root', 'over', 'radius', 'base', 'width', 'length', 'east', 'north', 'apart', 'hands', 'on', 'the', 'is', 'and', 'by', 'per', 'cm', 'mm', 'km', 'm'];
  const words = s.match(/[A-Za-z]+/g) || [];
  const prose = words.filter((w) => w.length >= 3 && mathWords.indexOf(w.toLowerCase()) === -1 && !/^[A-Z]+$/.test(w));
  const hasMath = /[0-9=√°π²³×÷<>′∠△]|\b(?:angle|side|height|area|diagonal|focus|radius)\b/i.test(s)
    || /^[A-Za-z]$/.test(s) || /\b[A-Z]{2,4}\b/.test(s) || /^[A-Za-z]\/[A-Za-z0-9]$/.test(s);
  if (!hasMath || prose.length >= 3) return null;
  if (s.length > 28 && words.length >= 5 && !/[=√°²³<>]/.test(s)) return null;
  let out = s.replace(/&/g, '\\&').replace(/\$/g, '\\$').replace(/#/g, '\\#').replace(/%/g, '\\%');
  /* Literal braces ("the {7/3} star") must stay visible, a clock
     time must not get relation spacing around its colon, and an
     ellipsis is \ldots, not three full stops. */
  out = out.replace(/\{/g, '\\{').replace(/\}/g, '\\}');
  out = out.replace(/\b(\d{1,2}:\d{2})\b/g, '\\text{$1}');
  out = out.replace(/\.\.\.|…/g, '\\ldots ');
  out = out.replace(/\broot\s+(\d+(?:\.\d+)?|[A-Za-z])\b/gi, '\\sqrt{$1}');
  out = out.replace(/√\(([^()]*)\)/g, (m, inner) => '\\sqrt{' + inner + '}');
  out = out.replace(/√([0-9]+(?:\.[0-9]+)?|[A-Za-z])/g, '\\sqrt{$1}');
  out = out.replace(/∛([0-9]+(?:\.[0-9]+)?|[A-Za-z])/g, '\\sqrt[3]{$1}');
  out = out.replace(/(\d+)\s*\/\s*(\d+)/g, '\\frac{$1}{$2}');
  out = out.replace(/(?<![A-Za-z0-9])([A-Za-z])\/(\d+|[A-Za-z])(?![A-Za-z0-9])/g, '\\frac{$1}{$2}');
  out = out.replace(/(?<![A-Za-z0-9])(\d+)\/([A-Za-z])(?![A-Za-z0-9])/g, '\\frac{$1}{$2}');
  const sup = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
  out = out.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (run) => '^{' + Array.from(run).map((c) => sup[c]).join('') + '}');
  out = out.replace(/°/g, '^\\circ').replace(/\bdegrees?\b/gi, '^\\circ');
  /* One pass for both spellings: replacing π first and then the
     word pi re-matches the "pi" inside the new \pi and doubles the
     backslash ("25\\pi"), which KaTeX renders as a line break. */
  out = out.replace(/π|(?<![A-Za-z])pi(?![A-Za-z])/gi, '\\pi');
  out = out.replace(/×/g, '\\times ').replace(/÷/g, '\\div ').replace(/[·∙]/g, '\\cdot ');
  out = out.replace(/≤/g, '\\le ').replace(/≥/g, '\\ge ').replace(/≠/g, '\\ne ');
  out = out.replace(/△\s*/g, '\\triangle ').replace(/∠\s*/g, '\\angle ');
  out = out.replace(/(\d)(st|nd|rd|th)\b/g, '$1\\text{$2}');
  out = out.replace(/′/g, "'").replace(/−/g, '-');
  out = out.replace(/\bangle\s+/gi, '\\angle ');
  out = out.replace(/\bminus\b/gi, '-');
  out = out.replace(/(\d)\s*(cm|mm|km|m)\b/g, (m,d,u) => d + '\\ \\text{' + u + '}');
  out = out.replace(/(\\[a-zA-Z]+)|([A-Za-z]+)/g, (m, cmd, word) => {
    if (cmd) return cmd;
    if (/^[A-Z]+$/.test(word) || word.length === 1) return word;
    if (/^(?:ab|xy|rs|st|nd|rd|th|cm|mm|km|ft|in)$/.test(word)) return word;
    return '\\text{' + word + '}';
  });
  out = out.replace(/\\text\{([^}]*)\} /g, '\\text{$1 }').replace(/(?<!\\) \\text\{/g, '\\ \\text{');
  /* Collapse any doubled command backslash left by older stored
     labels so KaTeX never sees a line-break command. */
  out = out.replace(/\\\\(?=[a-zA-Z])/g, '\\');
  return out;
}

function renderDiagramMath(root) {
  if (!root || !root.querySelectorAll) return;
  const texts = root.querySelectorAll('.review-working-diagram svg text');
  if (!texts.length) return;
  if (!window.katex || typeof window.katex.render !== 'function') {
    window.addEventListener('load', function retry() {
      window.removeEventListener('load', retry);
      renderDiagramMath(root);
    });
    return;
  }
  const NS = 'http://www.w3.org/2000/svg';
  texts.forEach((el) => {
    if (el.dataset.latexDone) return;
    const stored = el.getAttribute('data-latex');
    const latex = (stored ? stored.replace(/\\\\(?=[a-zA-Z])/g, '\\') : null)
      || diagramLabelLatex(el.textContent);
    if (!latex) { el.dataset.latexDone = 'plain'; return; }
    const x = parseFloat(el.getAttribute('x'));
    const y = parseFloat(el.getAttribute('y'));
    if (!isFinite(x) || !isFinite(y)) return;
    const size = parseFloat(el.getAttribute('font-size')) || 12;
    const anchor = el.getAttribute('text-anchor') || 'middle';
    const plain = String(el.textContent || '');
    const tall = /\\frac|\\sqrt|\^\{/.test(latex);
    const w = Math.min(344, Math.max(26, plain.length * size * 0.64 + 18));
    const h = size * (tall ? 2.5 : 1.8);
    const fx = anchor === 'start' ? x - 4 : anchor === 'end' ? x - w + 4 : x - w / 2;
    const fo = document.createElementNS(NS, 'foreignObject');
    fo.setAttribute('x', fx.toFixed(2));
    fo.setAttribute('y', (y - h * 0.74).toFixed(2));
    fo.setAttribute('width', w.toFixed(2));
    fo.setAttribute('height', h.toFixed(2));
    fo.setAttribute('style', 'overflow:visible;pointer-events:none');
    const div = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    div.className = 'diagram-latex-label';
    div.style.fontSize = size + 'px';
    div.style.color = el.getAttribute('fill') || '#17365d';
    div.style.fontWeight = el.getAttribute('font-weight') || '600';
    div.style.justifyContent = anchor === 'start' ? 'flex-start' : anchor === 'end' ? 'flex-end' : 'center';
    fo.appendChild(div);
    try {
      window.katex.render(latex, div, { throwOnError: false, strict: false });
    } catch (e) { return; }
    if (!div.querySelector('.katex') || div.querySelector('.katex-error')) return;
    el.parentNode.insertBefore(fo, el.nextSibling);
    el.style.visibility = 'hidden';
    el.dataset.latexDone = 'katex';
  });
}

/* Run KaTeX auto-render over $...$ and $$...$$ in one container.
   Guarded: when the CDN scripts did not load yet, retry on window
   load; if they never load, the LaTeX source stays visible. */
function renderMathIn(root) {
  if (!root) return;
  renderDiagramMath(root);
  if (typeof window.renderMathInElement !== 'function') {
    window.addEventListener('load', function retry() {
      window.removeEventListener('load', retry);
      renderMathIn(root);
    });
    return;
  }
  try {
    window.renderMathInElement(root, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
      ],
      throwOnError: false,
      ignoredClasses: ['currency-dollar'],
    });
  } catch (e) { /* leave the LaTeX source visible */ }
}

if (typeof window !== 'undefined') {
  window.PrimiMathFormat = { mathifyHtml, formatProblemHtml, renderMathIn, renderDiagramMath, diagramLabelLatex };
}

async function api(path, options) {
  const opts = Object.assign({}, options || {});
  const timeoutMs = Number(opts.timeoutMs || 10000);
  delete opts.timeoutMs;
  let controller = null;
  let timer = null;
  if (typeof AbortController !== 'undefined' && timeoutMs > 0 && !opts.signal) {
    controller = new AbortController();
    opts.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  try {
    const res = await fetch(path, Object.assign(
      { headers: { 'Content-Type': 'application/json' } }, opts));
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    return { status: res.status, ok: res.ok, data: data || {} };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function parseYMD(s) {
  const parts = String(s || '').split('-').map(Number);
  return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
}

function fmtLong(dateStr) {
  if (!dateStr) return '';
  return parseYMD(dateStr).toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

function fmtShort(dateObj) {
  return dateObj.toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

function fmtMMSS(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

/* Mock access expiry: the server sends an ISO date, show it like "Jan 15, 2027". */
function fmtAccessDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function showView(name) {
  const landing = $('#view-landing');
  const orgLogin = $('#view-org-login');
  const organizer = $('#view-organizer');
  if (landing) landing.classList.toggle('hidden', name !== 'landing');
  if (orgLogin) orgLogin.classList.toggle('hidden', name !== 'org-login');
  if (organizer) organizer.classList.toggle('hidden', name !== 'organizer');
  window.scrollTo(0, 0);
}

/* ---------- settings + countdown ---------- */
let countdownTimerId = null;

async function loadSettings() {
  let data = null;
  try {
    const res = await api('/api/settings');
    data = res.data;
  } catch (e) { return; } // backend unreachable; loading placeholders stay
  if (!data) return;
  state.settings = data;
  renderPinnedAnnouncement(data);
  if (!data.contestDate) return;

  const topChip = $('#top-chip');
  if (topChip) topChip.textContent = TEST_SITE ? 'Test site · Contest anytime' : 'Next contest · ' + fmtLong(data.contestDate);
  const regHeading = $('#register-heading');
  if (regHeading) regHeading.textContent = TEST_SITE ? 'Register on the test site' : 'Register for ' + fmtLong(data.contestDate);

  const ann = (data.announcement || '').trim();
  const annText = $('#announcement-text');
  const annBox = $('#announcement');
  if (ann) {
    if (annText) annText.textContent = ann;
    if (annBox) annBox.classList.remove('hidden');
  } else if (annBox) {
    annBox.classList.add('hidden');
  }

  renderSchedule();
  startCountdown();
  updatePortalOpensNotice();
  updateStartButton();
}

function startCountdown() {
  if (!state.settings || !state.settings.contestDate) return;
  if (!$('#cd-days')) return;
  const target = new Date(state.settings.contestDate + 'T00:00:00');
  const note = $('#countdown-note');
  const chip = $('#top-chip');

  function tick() {
    const diff = target.getTime() - Date.now();
    if (diff <= 0) {
      $('#cd-days').textContent = '0';
      $('#cd-hours').textContent = '00';
      $('#cd-mins').textContent = '00';
      $('#cd-secs').textContent = '00';
      note.textContent = TEST_SITE ? 'Test site: contest can start anytime. Everything is free and unlocked.' : 'Contest day: start anytime 12:00 PM to 8:00 PM CT. Your own 30-minute timer starts when you begin and can run past 8:00 PM.';
      note.classList.add('open');
      chip.classList.add('live');
      return;
    }
    note.classList.remove('open');
    chip.classList.remove('live');
    const totalSec = Math.floor(diff / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    $('#cd-days').textContent = String(days);
    $('#cd-hours').textContent = String(hours).padStart(2, '0');
    $('#cd-mins').textContent = String(mins).padStart(2, '0');
    $('#cd-secs').textContent = String(secs).padStart(2, '0');
    note.textContent = TEST_SITE ? 'Test site: contest can start anytime. Everything is free and unlocked. No parent confirmation needed.' : 'until the next contest · ' + fmtLong(state.settings.contestDate) + ' · start anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM.';
  }
  tick();
  if (countdownTimerId) clearInterval(countdownTimerId);
  countdownTimerId = setInterval(tick, 1000);
}

/* ---------- season schedule (explicit 2027 contest dates) ---------- */
function upcomingContestDates() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return CONTEST_DATES
    .map((iso) => {
      const parts = iso.split('-').map(Number);
      return new Date(parts[0], parts[1] - 1, parts[2]);
    })
    .filter((d) => d >= today);
}

function renderSchedule() {
  const list = $('#schedule-list');
  if (!list) return;
  const dates = upcomingContestDates();
  const nextDate = state.settings ? state.settings.contestDate : null;
  list.innerHTML = dates.map((d) => {
    const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const isNext = nextDate && iso === nextDate;
    return '<li class="' + (isNext ? 'next' : '') + '">'
      + '<span class="sched-date">' + esc(fmtShort(d)) + '</span>'
      + '<span class="sched-tag">' + (isNext ? 'Next contest' : 'Contest') + '</span></li>';
  }).join('');
}

/* ---------- registration ---------- */
function readDraft() {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}'); } catch (e) { return {}; }
}

function saveDraft() {
  const draft = {
    studentName: $('#reg-name').value,
    grade: (document.querySelector('input[name="grade"]:checked') || {}).value || '',
    parentEmail: $('#reg-parent-email').value,
    birthdate: $('#reg-birthdate').value,
    school: $('#reg-school').value,
    country: $('#reg-country').value,
    state: $('#reg-state').value,
    username: $('#reg-username').value,
  };
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch (e) { /* storage unavailable */ }
}

function restoreDraft() {
  if (!$('#register-form')) return;
  const d = readDraft();
  if (d.studentName) $('#reg-name').value = d.studentName;
  if (d.parentEmail) $('#reg-parent-email').value = d.parentEmail;
  else if (d.email) $('#reg-parent-email').value = d.email; // old single-email draft
  if (d.birthdate) $('#reg-birthdate').value = d.birthdate;
  if (d.school) $('#reg-school').value = d.school;
  if (d.country) $('#reg-country').value = d.country;
  if (d.state) $('#reg-state').value = d.state;
  if (d.username) $('#reg-username').value = d.username;
  if (d.grade) {
    const radio = document.querySelector('input[name="grade"][value="' + d.grade + '"]');
    if (radio) radio.checked = true;
  }
}

function setFieldError(fieldId, errId, message) {
  const input = document.getElementById(fieldId);
  const err = document.getElementById(errId);
  if (message) {
    if (input) input.classList.add('invalid');
    if (err) { err.textContent = message; err.classList.add('show'); }
  } else {
    if (input) input.classList.remove('invalid');
    if (err) { err.textContent = ''; err.classList.remove('show'); }
  }
}

function clearRegisterErrors() {
  ['name', 'grade', 'parent-email', 'birthdate', 'school', 'country', 'state', 'username', 'password'].forEach((f) => setFieldError('reg-' + f, 'err-' + f, ''));
  const fe = $('#register-form-error');
  fe.textContent = '';
  fe.classList.remove('show');
}

function focusField(fieldId) {
  const el = document.getElementById(fieldId);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
}

async function handleRegisterSubmit(event) {
  event.preventDefault();
  clearRegisterErrors();

  const name = $('#reg-name').value.trim();
  const gradeEl = document.querySelector('input[name="grade"]:checked');
  const grade = gradeEl ? Number(gradeEl.value) : null;
  const parentEmail = $('#reg-parent-email').value.trim();
  const birthdate = $('#reg-birthdate').value;
  const school = $('#reg-school').value.trim();
  const country = $('#reg-country').value.trim();
  const state = $('#reg-state').value.trim();
  const username = $('#reg-username').value.trim();
  const password = $('#reg-password').value;
  const consentBox = $('#reg-parent-consent');
  const parentConsent = consentBox ? consentBox.checked : false;

  let firstBad = null;
  if (!name || name.split(/\s+/).filter(Boolean).length < 2) { setFieldError('reg-name', 'err-name', 'Please enter your full name (first and last name), this is the name printed on your certificate.'); firstBad = firstBad || 'reg-name'; }
  if (!grade) {
    const err = $('#err-grade');
    err.textContent = 'Please choose a grade.'; err.classList.add('show');
    firstBad = firstBad || 'reg-name';
  }
  if (!EMAIL_RE.test(parentEmail)) {
    setFieldError('reg-parent-email', 'err-parent-email', 'Please enter a valid parent email address.');
    firstBad = firstBad || 'reg-parent-email';
  }
  if (!birthdate) {
    setFieldError('reg-birthdate', 'err-birthdate', 'Please enter your birthdate.');
    firstBad = firstBad || 'reg-birthdate';
  }
  if (!school) {
    setFieldError('reg-school', 'err-school', 'Please enter your school name (homeschoolers can type "Homeschool").');
    firstBad = firstBad || 'reg-school';
  }
  if (!country) {
    setFieldError('reg-country', 'err-country', 'Please enter your country.');
    firstBad = firstBad || 'reg-country';
  }
  if (!state) {
    setFieldError('reg-state', 'err-state', 'Please enter your state, province, or region.');
    firstBad = firstBad || 'reg-state';
  }
  if (!USERNAME_RE.test(username)) {
    setFieldError('reg-username', 'err-username', 'Username must be 3 to 20 characters: lowercase letters, numbers and underscores only.');
    firstBad = firstBad || 'reg-username';
  }
  if (!password || password.length < 8) {
    setFieldError('reg-password', 'err-password', 'Password must be at least 8 characters.');
    firstBad = firstBad || 'reg-password';
  }
  if (consentBox && !parentConsent) {
    const fe = $('#register-form-error');
    fe.textContent = 'A parent or guardian must tick the parent consent box before the account can be created.';
    fe.classList.add('show');
    firstBad = firstBad || 'reg-parent-consent';
  }
  if (firstBad) { focusField(firstBad); return; }

  const btn = $('#register-submit');
  btn.disabled = true;
  btn.textContent = 'Registering…';
  try {
    const { status, data } = await api('/api/register', {
      method: 'POST',
      body: JSON.stringify({ studentName: name, grade, parentEmail, birthdate, school, country, state, username, password, parentConsent }),
    });
    if (status === 201 || data.ok) {
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
      $('#register-form').classList.add('hidden');
      $('#register-success-title').textContent = "You're in, " + name + '!';
      $('#register-success-text').innerHTML = 'Your portal username is <strong>@' + esc(username) + '</strong>. '
        + 'You are in <strong>' + esc(data.division === 'division-1' ? 'Division 1 (Grades 4 to 6)' : 'Division 2 (Grades 7 to 8)') + '</strong>. '
        + (TEST_SITE ? 'This is the test site: everything is free and unlocked, the contest can start anytime, and no parent confirmation is needed.' : 'We emailed your parent a confirmation link, the contest test stays locked until they click it.');
      $('#register-success').classList.remove('hidden');
      $('#register-success').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('#portal-username').value = username;
      return;
    }
    const message = (data && data.error) ? String(data.error) : 'Registration failed. Please try again.';
    const lower = message.toLowerCase();
    let target = null;
    if (lower.indexOf('username') !== -1) { setFieldError('reg-username', 'err-username', message); target = 'reg-username'; }
    else if (lower.indexOf('parent email') !== -1) { setFieldError('reg-parent-email', 'err-parent-email', message); target = 'reg-parent-email'; }
    else if (lower.indexOf('email') !== -1) { setFieldError('reg-parent-email', 'err-parent-email', message); target = 'reg-parent-email'; }
    else if (lower.indexOf('birthdate') !== -1) { setFieldError('reg-birthdate', 'err-birthdate', message); target = 'reg-birthdate'; }
    else if (lower.indexOf('school') !== -1) { setFieldError('reg-school', 'err-school', message); target = 'reg-school'; }
    else if (lower.indexOf('country') !== -1) { setFieldError('reg-country', 'err-country', message); target = 'reg-country'; }
    else if (lower.indexOf('state') !== -1) { setFieldError('reg-state', 'err-state', message); target = 'reg-state'; }
    else if (lower.indexOf('password') !== -1) { setFieldError('reg-password', 'err-password', message); target = 'reg-password'; }
    else if (lower.indexOf('grade') !== -1) {
      const err = $('#err-grade'); err.textContent = message; err.classList.add('show'); target = 'reg-name';
    } else if (lower.indexOf('name') !== -1) { setFieldError('reg-name', 'err-name', message); target = 'reg-name'; }
    else {
      const fe = $('#register-form-error');
      fe.textContent = message; fe.classList.add('show');
      fe.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (target) focusField(target);
  } catch (e) {
    const fe = $('#register-form-error');
    fe.textContent = 'Could not reach the server. Please check your connection and try again.';
    fe.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Register, free entry';
  }
}

/* ---------- forgot username / password ---------- */
let forgotMode = null; // 'username' | 'password'

function showForgot(mode) {
  forgotMode = mode;
  $('#forgot-box').classList.remove('hidden');
  $('#forgot-note').textContent = mode === 'username'
    ? 'We will email your portal username to your parent email address.'
    : 'We will email a password reset link to your parent email address.';
  $('#forgot-email').focus();
}

async function handleForgotSubmit() {
  const emailVal = $('#forgot-email').value.trim();
  const note = $('#forgot-note');
  if (!EMAIL_RE.test(emailVal)) { note.textContent = 'Please enter a valid email address.'; return; }
  if (!forgotMode) forgotMode = 'password';
  const btn = $('#forgot-submit');
  btn.disabled = true;
  btn.textContent = 'Sending…';
  try {
    const data = await api(forgotMode === 'username' ? '/api/portal/forgot-username' : '/api/portal/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: emailVal }),
    });
    note.textContent = 'If that email is on file, we just sent a message to it. Check the inbox (and spam folder).';
    if (data && Array.isArray(data.testResetLinks) && data.testResetLinks.length) {
      note.textContent = 'Test site: email is captured, use a reset link: ';
      data.testResetLinks.forEach((a) => { const link = document.createElement('a'); link.href = a.resetUrl; link.textContent = a.username; link.style.marginRight = '10px'; note.appendChild(link); });
    }
    if (data && Array.isArray(data.testAccounts) && data.testAccounts.length) {
      note.textContent = 'Test site usernames: ' + data.testAccounts.map((a) => a.username).join(', ');
    }
  } catch (e) {
    note.textContent = 'Could not reach the server. Please try again.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send';
  }
}

/* ---------- testing portal ---------- */
/* The landing page Register section and the hero Register button are only
   for visitors who are not signed in. A signed-in student registers for
   the contest from inside the portal instead. */
function updateLandingAuthState() {
  const loggedIn = !!state.portalStudent;
  if (TEST_SITE) {
    $$('a[href="/register.html"]').forEach((a) => {
      a.classList.add('hidden');
      a.setAttribute('aria-hidden', 'true');
      a.tabIndex = -1;
    });
    $$('.special-mock-banner').forEach((banner) => banner.classList.add('hidden'));
    const regSection = $('#register');
    if (regSection) regSection.classList.add('hidden');
    const heroCta = $('#hero-register-cta');
    if (heroCta) { heroCta.textContent = 'Open testing portal'; heroCta.href = '/portal.html'; heroCta.classList.remove('hidden'); }
    const logout = $('#portal-logout');
    if (logout) logout.classList.add('hidden');
    const portalSub = $('#portal .sec-sub');
    if (portalSub) portalSub.textContent = 'You are in automatically as a test guest. No sign up, registration, or sign in needed.';
  }
  const reg = $('#register');
  if (reg) reg.classList.toggle('hidden', loggedIn);
  const cta = $('#hero-register-cta');
  if (cta) cta.classList.toggle('hidden', loggedIn);
  $$('.special-mock-banner').forEach((banner) => { banner.classList.toggle('hidden', loggedIn); });
  /* Header on every page: the nav Register button hides once signed
     in, and the Testing portal button shows who is signed in. The nav
     is duplicated per page, so this runs off the shared selectors
     instead of page-specific ids. */
  $$('.nav-actions a[href="/register.html"]').forEach((a) => { a.classList.toggle('hidden', loggedIn); });
  $$('.nav-actions a[href="/portal.html"]').forEach((a) => {
    a.textContent = (loggedIn && state.portalStudent) ? 'Portal · @' + state.portalStudent.username : 'Testing portal';
  });
}

/* The sign-in form lives on the portal page only. From any other page
   the sign-in button goes there; on the portal page it scrolls to the
   form. The old code scrolled to #portal unconditionally, which does
   not exist on the mock tests or shop pages, so the click threw and
   nothing happened. */
function goToSignIn() {
  const portal = document.getElementById('portal');
  const username = $('#portal-username');
  if (portal && username) {
    portal.scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => username.focus(), 600);
    return;
  }
  window.location.href = '/portal.html';
}

function portalShowLogin() {
  stopTestFullscreen(true);
  const banner = $('#scratch-upload-banner');
  if (banner) banner.classList.add('hidden');
  $('#portal-login').classList.remove('hidden');
  $('#portal-main').classList.add('hidden');
  $('#portal-rules').classList.add('hidden');
  $('#portal-test').classList.add('hidden');
  $('#portal-result').classList.add('hidden');
  $('#portal-mocks').classList.add('hidden');
  $('#portal-mock-test').classList.add('hidden');
  $('#portal-mock-result').classList.add('hidden');
}

function portalShowRules() {
  clearActiveTestMarker();
  stopTestFullscreen(true);
  $('#portal-login').classList.add('hidden');
  $('#portal-main').classList.remove('hidden');
  $('#portal-rules').classList.remove('hidden');
  $('#portal-test').classList.add('hidden');
  $('#portal-result').classList.add('hidden');
  $('#portal-mock-test').classList.add('hidden');
  $('#portal-mock-result').classList.add('hidden');
  $('#portal-mocks').classList.remove('hidden');
  renderScratchUploadBanner();
  updatePortalOpensNotice();
  updatePortalNotices();
  updateResumeButtons();
  loadMyFlags();
}

function updatePortalNotices() {
  const s = state.portalStudent;
  const regNotice = $('#portal-register-notice');
  const confNotice = $('#portal-confirm-notice');
  if (!s) {
    regNotice.classList.add('hidden');
    confNotice.classList.add('hidden');
    return;
  }
  const registered = TEST_SITE || !!s.registeredForContest;
  regNotice.classList.toggle('hidden', registered);
  if (!registered && state.settings) {
    $('#portal-register-date').textContent = fmtLong(state.settings.contestDate);
  }
  confNotice.classList.toggle('hidden', TEST_SITE || !!s.parentEmailConfirmed);
  updateStartButton();
}

async function handleRegisterContest() {
  const note = $('#register-contest-note');
  const btn = $('#register-contest-btn');
  note.textContent = '';
  btn.disabled = true;
  try {
    const { data } = await api('/api/portal/register-contest', { method: 'POST', body: JSON.stringify({}) });
    if (data && data.ok) {
      if (state.portalStudent) state.portalStudent.registeredForContest = true;
      note.textContent = 'You are registered for this contest. You earned 20 XP.';
      loadXpProfile();
      fillPortalPotw();
      updatePortalNotices();
    } else {
      note.textContent = 'Could not register. Please try again.';
      btn.disabled = false;
    }
  } catch (e) {
    note.textContent = 'Could not reach the server. Please try again.';
    btn.disabled = false;
  }
}

async function handleResendConfirm() {
  const note = $('#resend-confirm-note');
  const btn = $('#resend-confirm-btn');
  note.textContent = '';
  btn.disabled = true;
  try {
    const { data } = await api('/api/portal/resend-confirmation', { method: 'POST', body: JSON.stringify({}) });
    note.textContent = (data && data.alreadyConfirmed)
      ? 'Already confirmed.'
      : 'Sent. Ask your parent to check their inbox (and spam folder).';
  } catch (e) {
    note.textContent = 'Could not reach the server. Please try again.';
    btn.disabled = false;
  }
}

function updatePortalOpensNotice() {
  const notice = $('#portal-opens-notice');
  if (!notice) return;
  if (!state.settings) return;
  const open = TEST_SITE || !!state.settings.testOpen;
  if (open) {
    if (TEST_SITE) {
      notice.innerHTML = '<strong>Test site: contest can start anytime.</strong> Everything is free and unlocked, and no parent confirmation is needed.';
      notice.classList.remove('hidden');
    } else {
      notice.classList.add('hidden');
    }
    return;
  }
  notice.innerHTML = '<strong>The contest is on ' + esc(fmtLong(state.settings.contestDate)) + '.</strong> '
    + 'You can start anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. Sign in early, finish the pretest checklist, and test your scratch paper upload before the start window opens.';
  notice.classList.remove('hidden');
}

function pretestChecklistComplete() {
  const paper = $('#paper-ready');
  const alone = $('#alone-agree');
  const rules = $('#rules-agree');
  return !!((!paper || paper.checked) && (!alone || alone.checked) && rules && rules.checked);
}

function updateStartButton() {
  const btn = $('#start-test-btn');
  const agreeEl = $('#rules-agree');
  if (!btn || !agreeEl) return;
  const agreed = pretestChecklistComplete();
  const open = TEST_SITE || !!(state.settings && state.settings.testOpen);
  const registered = TEST_SITE || !!(state.portalStudent && state.portalStudent.registeredForContest);
  const confirmed = TEST_SITE || !!(state.portalStudent && state.portalStudent.parentEmailConfirmed);
  btn.disabled = !(agreed && open && registered && confirmed);
  btn.textContent = !registered ? 'Register for this contest first'
    : !confirmed ? 'Start test (waiting for parent email confirmation)'
    : !agreed ? 'Complete the pretest checklist to start'
    : open ? 'Start test' : 'Start test (start anytime 12:00 PM to 8:00 PM CT)';
}

function showResult(result) {
  result = result || {};
  clearActiveTestMarker('contest');
  clearTestBackup('contest');
  finishTestFullscreen('contest');
  stopProblemTiming('contest');
  stopTestTimer();
  stopTestHeartbeat();
  detachAntiCheat();
  state.testActive = false;
  if (result.scratchUpload !== undefined) setScratchUpload(result.scratchUpload);
  $('#portal-rules').classList.add('hidden');
  $('#portal-test').classList.add('hidden');
  $('#portal-mock-test').classList.add('hidden');
  $('#portal-mock-result').classList.add('hidden');
  $('#portal-result').classList.remove('hidden');
  $('#portal-main').classList.remove('hidden');
  $('#portal-login').classList.add('hidden');
  const score = result.score != null ? result.score : 0;
  const total = result.total || 150;
  const heading = $('#result-heading');
  if (heading) heading.textContent = 'Test Submitted!';
  $('#result-score').parentElement.innerHTML = '<span id="result-score">' + esc(formatPoints(score))
    + '</span><small> points / ' + esc(total) + '</small>';
  renderResultCounts('result-counts', result);
  $('#result-time').textContent = fmtMMSS(result.elapsedSeconds || 0);
  const dq = !!(result.prizeDisqualified);
  $('#result-noprizes').classList.toggle('hidden', !dq);
  $('#result-ok').classList.toggle('hidden', dq);
  renderReportOffer($('#result-report'), result.report);
  renderScratchUploadBanner();
  $('#portal-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  loadMyFlags();
  loadContestReview();
}

/* ----- Contest result review (Dec 9, 2026, family review item A) -----
   After submitting, the student can look back at every question with
   their own answer, the correct answer, and the scratch work they
   drew for that question. Reuses the mock review renderer. */
async function loadContestReview() {
  const box = $('#result-review');
  if (!box) return;
  box.innerHTML = '<p class="muted small">Loading your review…</p>';
  try {
    const { data } = await api('/api/test/review');
    if (!data || !data.ok || !Array.isArray(data.problems)) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = '<h4 class="mt">Review your answers</h4>'
      + '<p class="muted small">Your scratch work shows under each question, so you can see what you were thinking.</p>'
      + renderAttemptReview(data);
    renderMathIn(box);
  } catch (e) {
    box.innerHTML = '';
  }
}

/* ----- My flags + appeals (student side, Dec 9, 2026) -----
   A flag never takes away prizes by itself; the organizer reviews
   every flag by hand. The student sees their own flags here and can
   appeal one with a short message. The section lives in whichever
   portal panel is showing (result after submitting, rules before). */
let myFlagsSection = null;

async function loadMyFlags() {
  const resultPanel = $('#portal-result');
  const rulesPanel = $('#portal-rules');
  if (!resultPanel && !rulesPanel) return;
  try {
    const { data } = await api('/api/test/flags');
    const flags = (data && data.flags) || [];
    if (!myFlagsSection) {
      myFlagsSection = document.createElement('div');
      myFlagsSection.id = 'my-flags';
    }
    if (!flags.length) {
      myFlagsSection.innerHTML = '';
      return;
    }
    myFlagsSection.innerHTML = '<h4 class="mt">Flags on your test</h4>'
      + '<p class="muted small">A flag means the test noticed a full screen exit, tab switch, focus loss, copy, paste, or DevTools attempt. A flag does not take away prizes by itself. The organizer reviews every flag by hand, and you can appeal one here.</p>'
      + flags.map((f) => myFlagCard(f)).join('');
    const host = resultPanel && !resultPanel.classList.contains('hidden') ? resultPanel : rulesPanel;
    if (host && myFlagsSection.parentElement !== host) host.appendChild(myFlagsSection);
    $$('[data-appeal-send]', myFlagsSection).forEach((btn) => {
      btn.addEventListener('click', () => submitAppeal(btn));
    });
  } catch (e) { /* flags are optional; the portal still works */ }
}

function myFlagCard(f) {
  const when = f.createdAt ? new Date(f.createdAt).toLocaleString('en-US') : '';
  let html = '<div class="flag-card" data-flag-id="' + esc(f.id) + '" style="border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin:12px 0">'
    + '<p><strong>' + esc(f.eventType || 'flag') + '</strong> · ' + esc(when) + '</p>'
    + (f.detail ? '<p class="muted small">' + esc(f.detail) + '</p>' : '')
    + '<p class="muted small">Status: ' + esc(flagStatusLabel(f.reviewStatus)) + '</p>'
    + (f.reviewNote ? '<p class="muted small">Organizer note: ' + esc(f.reviewNote) + '</p>' : '');
  if (f.appealMessage) {
    html += '<p><strong>Your appeal:</strong> ' + esc(f.appealMessage) + '</p>';
  } else if (f.reviewStatus === 'pending') {
    html += '<div class="field"><label>Appeal this flag (what happened?)</label>'
      + '<textarea class="appeal-text" maxlength="1000" placeholder="e.g. A notification popped up and I clicked it away"></textarea></div>'
      + '<button type="button" class="btn dark small" data-appeal-send="1">Send appeal</button> <span class="muted small appeal-msg"></span>';
  }
  return html + '</div>';
}

async function submitAppeal(btn) {
  const card = btn.closest('.flag-card');
  const id = Number(card.dataset.flagId);
  const textEl = $('.appeal-text', card);
  const msgEl = $('.appeal-msg', card);
  const message = textEl ? textEl.value.trim() : '';
  if (!message) { if (msgEl) msgEl.textContent = 'Write a short message first.'; return; }
  btn.disabled = true;
  try {
    const { data } = await api('/api/test/appeal', { method: 'POST', body: JSON.stringify({ eventId: id, message }) });
    if (!data || !data.ok) throw new Error((data && data.error) || 'Appeal failed');
    loadMyFlags();
  } catch (e) {
    if (msgEl) msgEl.textContent = (e && e.message) || 'Could not send the appeal. Please try again.';
    btn.disabled = false;
  }
}

async function handlePortalLogin(event) {
  if (event) event.preventDefault();
  const username = $('#portal-username').value.trim();
  const password = $('#portal-password').value;
  const errBox = $('#portal-login-error');
  errBox.textContent = '';
  errBox.classList.remove('show');
  if (!username || !password) {
    errBox.textContent = 'Please enter your username and password.';
    errBox.classList.add('show');
    return;
  }
  const { status, data } = await api('/api/portal/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  if (status === 401 || !data.ok) {
    errBox.textContent = 'Incorrect username or password. Please try again.';
    errBox.classList.add('show');
    $('#portal-password').focus();
    return;
  }
  enterPortal(data.student, data.test, data.scratchUpload);
}

/* Shared login-state switch, used on every page: record the student,
   update the header, and re-render every shop that shows buy buttons.
   It touches no portal-only markup, so it is safe to call on pages
   with no portal on them at all. The portal-only panels are handled
   by enterPortal below, never here. */
function setLoggedInStudent(student, test, scratchUpload) {
  state.portalStudent = student || null;
  state.portalTest = test || null;
  const uploadInfo = scratchUpload !== undefined ? scratchUpload
    : (test && test.scratchUpload !== undefined ? test.scratchUpload
      : (student && student.scratchUpload !== undefined ? student.scratchUpload : undefined));
  if (uploadInfo !== undefined) setScratchUpload(uploadInfo);
  updateLandingAuthState();
  loadMyMocks();
  loadMyShop();
  loadMockShop();
  loadShop();
  loadXpProfile();
}

function enterPortal(student, test, scratchUpload) {
  setLoggedInStudent(student, test, scratchUpload);
  if (!student) return;
  const welcome = $('#portal-welcome');
  if (welcome) welcome.textContent = 'Welcome, ' + student.studentName;
  const line = $('#portal-student-line');
  if (line) {
    const divLabel = student.divisionLabel || (student.division === 'division-1' ? 'Division 1' : student.division === 'division-2' ? 'Division 2' : '');
    line.textContent = 'Grade ' + student.grade + (divLabel ? ' · ' + divLabel : '') + ' · @' + student.username;
  }
  if (TEST_SITE && student.testGuest) {
    let switcher = $('#test-guest-division-switch');
    if (!switcher && $('#portal-main')) {
      switcher = document.createElement('div');
      switcher.id = 'test-guest-division-switch';
      switcher.className = 'notice';
      switcher.innerHTML = '<strong>Test guest division:</strong> '
        + '<button type="button" class="btn small" data-test-guest-division="division-1">Division 1</button> '
        + '<button type="button" class="btn small" data-test-guest-division="division-2">Division 2</button>'
        + '<span class="muted small"> Switch anytime. Each division keeps its own contest and mock progress.</span>';
      const head = $('#portal-main .portal-head');
      if (head && head.parentNode) head.parentNode.insertBefore(switcher, head.nextSibling);
      switcher.querySelectorAll('[data-test-guest-division]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          const { data } = await api('/api/test-guest/division', { method: 'POST', body: JSON.stringify({ division: btn.dataset.testGuestDivision }) });
          if (data && data.ok) window.location.reload();
          else btn.disabled = false;
        });
      });
    }
    if (switcher) {
      switcher.querySelectorAll('[data-test-guest-division]').forEach((btn) => {
        const active = btn.dataset.testGuestDivision === student.division;
        btn.classList.toggle('ghost', !active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
  }
  if (test && (test.status === 'submitted' || test.status === 'complete' || test.score != null)) {
    showResult({ score: test.score, total: test.total || 150, elapsedSeconds: test.elapsedSeconds, prizeDisqualified: test.prizeDisqualified, report: test.report, counts: test.counts, correctCount: test.correctCount, wrongCount: test.wrongCount, blankCount: test.blankCount, scratchUpload: scratchUpload !== undefined ? scratchUpload : test.scratchUpload });
    return;
  }
  if (test && test.prizeDisqualified) state.disqualified = true;
  if (autoResumeActiveTest(test)) return;
  portalShowRules();
  consumePendingMockMode();
}

async function restorePortalSession() {
  try {
    const { data } = await api('/api/portal/me');
    if (data && (data.student || data.ok)) {
      /* Portal page: full portal entry. Every other page: just record
         the login, so the mock test and shop buttons switch to the
         signed-in state. The old code returned early on pages with no
         portal markup, so a signed-in student on the Mock Tests page
         always saw "Sign in to buy" and no buy button ever appeared. */
      if ($('#portal-main')) enterPortal(data.student, data.test || null, data.scratchUpload);
      else setLoggedInStudent(data.student, data.test || null, data.scratchUpload);
    }
  } catch (e) { /* not signed in */ }
}

async function handlePortalLogout() {
  try { await api('/api/portal/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  clearActiveTestMarker();
  state.portalStudent = null;
  state.portalTest = null;
  state.test = null;
  state.testActive = false;
  state.mockTest = null;
  state.mockSubmitted = false;
  stopProblemTiming('contest', false);
  stopProblemTiming('mock', false);
  if (state.scratchUploadTimerId) { clearInterval(state.scratchUploadTimerId); state.scratchUploadTimerId = null; }
  state.scratchUpload = null;
  state.scratchUploadSignature = '';
  stopTestTimer();
  stopMockTimer();
  stopTestHeartbeat();
  stopMockHeartbeat();
  cancelSave('contest');
  cancelSave('mock');
  detachAntiCheat();
  $('#portal-password').value = '';
  updateLandingAuthState();
  applyXpTheme('lime');
  portalShowLogin();
  loadXpProfile();
  loadMockShop();
  loadMyShop();
  loadShop();
}

/* ----- test run ----- */
function stopTestTimer() {
  if (state.testTimerId) { clearInterval(state.testTimerId); state.testTimerId = null; }
}

async function handleStartTest() {
  const errBox = $('#start-test-error');
  errBox.textContent = '';
  errBox.classList.remove('show');
  if (!$('#paper-ready') || !$('#paper-ready').checked) {
    errBox.textContent = 'Please check the box confirming you have blank paper and a pen/pencil ready.';
    errBox.classList.add('show');
    return;
  }
  if (!$('#alone-agree') || !$('#alone-agree').checked) {
    errBox.textContent = 'Please check the box confirming you will work completely alone without devices, calculators, or help.';
    errBox.classList.add('show');
    return;
  }
  if (!$('#rules-agree').checked) {
    errBox.textContent = 'Please read the rules and check the box to agree before starting.';
    errBox.classList.add('show');
    return;
  }
  const btn = $('#start-test-btn');
  primeTestFullscreen('contest');
  btn.disabled = true;
  btn.textContent = 'Starting…';
  try {
    const { status, data } = await api('/api/test/start', {
      method: 'POST',
      body: JSON.stringify({ paperReady: true, aloneAgreement: true, rulesAgreement: true }),
    });
    if (status === 403 || (data && data.error)) {
      if (data.error === 'not-registered') {
        errBox.textContent = 'You are not registered for this contest yet. Use the "Register for this contest" button above.';
      } else if (data.error === 'email-not-confirmed') {
        errBox.textContent = TEST_SITE ? 'The contest could not be started on the test site. Please try again.' : 'Your parent has not confirmed their email yet. Ask them to click the confirmation link we emailed them (or resend it from above).';
      } else if (data.error === 'locked') {
        errBox.textContent = TEST_SITE ? 'The contest could not be started on the test site. Please try again.' : 'The test is locked. On ' + fmtLong(data.contestDate || (state.settings && state.settings.contestDate)) + ', you can start anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM.';
      } else {
        errBox.textContent = 'The test could not be started. Please try again.';
      }
      errBox.classList.add('show');
      btn.disabled = false;
      updateStartButton();
      cancelPendingTestFullscreen('contest');
      return;
    }
    if (data.submitted) {
      showResult({ score: data.score, total: data.total || 150, elapsedSeconds: data.elapsedSeconds, prizeDisqualified: data.prizeDisqualified, report: data.report, counts: data.counts, correctCount: data.correctCount, wrongCount: data.wrongCount, blankCount: data.blankCount, scratchUpload: data.scratchUpload });
      return;
    }
    if (!data.problems || !data.problems.length) {
      errBox.textContent = 'The test could not be loaded. Please try again.';
      errBox.classList.add('show');
      btn.disabled = false;
      updateStartButton();
      cancelPendingTestFullscreen('contest');
      return;
    }
    beginTest(data);
  } catch (e) {
    errBox.textContent = 'Could not reach the server. Please try again.';
    errBox.classList.add('show');
    btn.disabled = false;
    updateStartButton();
    cancelPendingTestFullscreen('contest');
  }
}

function beginTest(data, opts) {
  const backup = readTestBackup('contest');
  const sameSession = !!(backup && backup.sessionId === data.sessionId);
  state.test = {
    sessionId: data.sessionId,
    problems: data.problems.slice(),
    endsAt: data.endsAt ? new Date(data.endsAt).getTime() : Date.now() + (data.remainingSeconds || 1800) * 1000,
    answers: data.answers || {},
  };
  // Flags: the server wins on conflict, the local backup fills keys the
  // server does not have yet.
  state.testFlags = {};
  const serverFlags = (data.flags && typeof data.flags === 'object') ? data.flags : {};
  Object.keys(serverFlags).forEach((k) => { if (serverFlags[k] === true) state.testFlags[k] = true; });
  if (sameSession && backup.flags) {
    Object.keys(backup.flags).forEach((k) => {
      if (backup.flags[k] === true && serverFlags[k] == null) state.testFlags[k] = true;
    });
  }
  syncClock(data.serverNow);
  initProblemTimes('contest', data.problemTimes, sameSession ? backup : null);
  state.testIndex = sameSession
    ? Math.max(0, Math.min(Number(backup.questionIndex) || 0, state.test.problems.length - 1))
    : 0;
  state.testSubmitted = false;
  ensureWatermark('contest', data);
  state.disqualified = !!data.prizeDisqualified;
  $('#cheat-banner').classList.toggle('hidden', !state.disqualified);
  $('#submit-confirm').classList.add('hidden');
  $('#submit-test-btn').classList.remove('hidden');

  $('#portal-rules').classList.add('hidden');
  $('#portal-result').classList.add('hidden');
  $('#portal-test').classList.remove('hidden');
  renderScratchUploadBanner();

  renderQuestionNav();
  renderQuestion();
  updateAnsweredCount();
  attachAntiCheat();
  state.testActive = true;
  problemTiming.contest.lastMs = Date.now();
  startProblemTiming('contest');
  startTestTimer();
  startTestHeartbeat();
  seedScratchCache('contest', data.scratch, data.sessionId);
  setupScratchpad('contest');
  restoreScratchpad('contest');
  mergeBackupAfterStart('contest');
  writeTestBackup('contest');
  activateTestFullscreen('contest', { autoResume: !!(opts && opts.autoResume) });
  window.scrollTo(0, 0);
}

function startTestTimer() {
  stopTestTimer();
  function tick() {
    if (!state.test || state.testSubmitted) return;
    const remaining = remainingSeconds(state.test.endsAt);
    $('#test-timer').textContent = fmtMMSS(remaining);
    $('#test-timer').classList.toggle('low', remaining <= 300);
    if (remaining <= 0) submitTest(true);
  }
  tick();
  state.testTimerId = setInterval(tick, 1000);
}

function renderQuestionNav() {
  const nav = $('#question-nav');
  nav.innerHTML = '';
  state.test.problems.forEach((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nav-btn';
    b.textContent = String(p.number);
    b.setAttribute('aria-label', 'Question ' + p.number);
    b.addEventListener('click', () => { state.testIndex = i; renderQuestion(); renderQuestionNav(); });
    nav.appendChild(b);
  });
  updateNavState();
}

function updateNavState() {
  $$('#question-nav .nav-btn').forEach((btn, i) => {
    const p = state.test.problems[i];
    const answered = !!(p && state.test.answers[p.id] != null);
    const flagged = !!(p && state.testFlags[p.id]);
    btn.classList.toggle('answered', answered);
    btn.classList.toggle('unanswered', !answered);
    btn.classList.toggle('flagged', flagged);
    btn.classList.toggle('current', i === state.testIndex);
  });
}

function updateAnsweredCount() {
  if (!state.test) return;
  const n = state.test.problems.filter((p) => state.test.answers[p.id] != null).length;
  $('#test-answered').textContent = n + ' / ' + state.test.problems.length;
}

function renderQuestion() {
  const p = state.test.problems[state.testIndex];
  if (!p) return;
  noteProblemView('contest', p);
  // Swap the visible scratch pad to this question's own pad.
  scratchSwitchTo('contest');
  $('#q-num').textContent = 'Question ' + p.number + ' of ' + state.test.problems.length;
  const qPrompt = $('#q-prompt');
  qPrompt.innerHTML = formatProblemHtml(p.prompt);
  renderMathIn(qPrompt);
  // Figure for this question, when the problem has one (an image path
  // under /diagrams/). Hidden when the problem has no figure.
  const dg = $('#q-diagram');
  const dgImg = $('#q-diagram-img');
  if (p.diagram) { dgImg.src = p.diagram; dg.hidden = false; } else { dg.hidden = true; dgImg.removeAttribute('src'); }
  const box = $('#q-options');
  box.innerHTML = '';
  (p.options || []).forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opt' + (state.test.answers[p.id] === opt ? ' selected' : '');
    b.innerHTML = '<span class="opt-key">' + choiceLabel(i) + '</span>' + mathifyHtml(opt);
    b.addEventListener('click', () => selectOption(p, opt));
    box.appendChild(b);
  });
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn ghost small clear-selection-btn';
  clearBtn.textContent = 'Clear Selection (Leave Blank)';
  clearBtn.addEventListener('click', () => clearOption(p));
  box.appendChild(clearBtn);
  renderMathIn(box);
  const blankNote = document.createElement('p');
  blankNote.className = 'blank-answer-note';
  blankNote.textContent = state.test.answers[p.id] == null
    ? 'This question is blank right now, worth +1 point.'
    : 'Clearing this selection leaves the question blank for +1 point.';
  box.appendChild(blankNote);
  $('#prev-q-btn').disabled = state.testIndex === 0;
  $('#next-q-btn').disabled = state.testIndex === state.test.problems.length - 1;
  updateNavState();
  updateFlagButton('contest');
  persistQuestionIndex('contest');
}

async function selectOption(problem, option) {
  state.test.answers[problem.id] = option;
  renderQuestion();
  updateAnsweredCount();
  saveAnswers('contest');
}

function clearOption(problem) {
  state.test.answers[problem.id] = null;
  renderQuestion();
  updateAnsweredCount();
  saveAnswers('contest');
}

async function submitTest(auto) {
  if (!state.test || state.testSubmitted) return;
  tickProblemTime('contest');
  state.testSubmitted = true;
  stopProblemTiming('contest', false);
  stopTestTimer();
  // Save the current question's scratch work first, so the last pad
  // drawn on is in the review too. The server copy is kept after
  // submitting; only the local canvas and cache are cleared.
  await flushScratchpad('contest');
  try {
    const { data } = await api('/api/test/submit', {
      method: 'POST',
      body: JSON.stringify({
        answers: state.test.answers,
        flags: flagsBody(state.test.problems, state.testFlags),
        problemTimes: problemTimesPayload('contest'),
      }),
    });
    stopTestHeartbeat();
    cancelSave('contest');
    clearLocalScratch('contest');
    clearTestBackup('contest');
    showResult({
      score: data.score,
      total: data.total || 150,
      elapsedSeconds: data.elapsedSeconds,
      prizeDisqualified: data.prizeDisqualified,
      report: data.report,
      counts: data.counts,
      correctCount: data.correctCount,
      wrongCount: data.wrongCount,
      blankCount: data.blankCount,
      scratchUpload: data.scratchUpload,
    });
  } catch (e) {
    state.testSubmitted = false;
    startProblemTiming('contest');
    if (!auto) {
      const errBox = $('#start-test-error');
      errBox.textContent = '';
    }
    if (auto) { /* timer hit zero; retry once after a short delay */
      setTimeout(() => { state.testSubmitted = false; submitTest(true); }, 2000);
    }
  }
}

/* ----- anti-cheat (only while the test is running) ----- */
let cheatHandlers = null;

async function logCheat(type, detail) {
  if (!state.testActive) return;
  try {
    const { data } = await api('/api/test/cheat', {
      method: 'POST',
      body: JSON.stringify({ type, detail: detail || '' }),
    });
    // A flag alone never disqualifies: the banner only shows when the
    // organizer has upheld a flag on review (prizeDisqualified).
    if (data && data.prizeDisqualified) {
      state.disqualified = true;
      $('#cheat-banner').classList.remove('hidden');
    }
  } catch (e) { /* log failed; keep testing */ }
}

// A refresh (or closing the tab) fires visibilitychange/blur right before
// the page unloads, which used to log a tab-switch/focus-loss flag.
// So visibility/blur events are held for a short grace window
// (CHEAT_GRACE_MS) and cancelled if the page unloads (pagehide/
// beforeunload) inside that window. A real tab switch or focus loss has
// no unload after it, so it still logs, just 1s later.
const CHEAT_GRACE_MS = 1000;
let cheatTimers = {};
let pageUnloading = false;

function scheduleCheat(type, detail) {
  if (pageUnloading) return;
  if (cheatTimers[type]) return; // one pending event per type
  cheatTimers[type] = setTimeout(() => {
    delete cheatTimers[type];
    if (!pageUnloading) logCheat(type, detail);
  }, CHEAT_GRACE_MS);
}

function attachAntiCheat() {
  detachAntiCheat();
  pageUnloading = false;
  const onVisibility = () => { if (document.hidden) scheduleCheat('tab-switch', 'Tab hidden during test'); };
  const onBlur = () => { if (Date.now() >= fullscreenTest.transitionUntil) scheduleCheat('focus-loss', 'Window lost focus during test'); };
  const onCopy = (e) => { e.preventDefault(); logCheat('copy', 'Copy attempt blocked'); };
  const onPaste = (e) => { e.preventDefault(); logCheat('paste', 'Paste attempt blocked'); };
  const onContext = (e) => { e.preventDefault(); logCheat('copy', 'Right-click menu blocked'); };
  const onKey = (e) => {
    const devtools = e.key === 'F12'
      || ((e.ctrlKey || e.metaKey) && e.shiftKey && ['I', 'J', 'C'].indexOf(e.key.toUpperCase()) !== -1)
      || ((e.ctrlKey || e.metaKey) && e.key.toUpperCase() === 'U');
    if (devtools) { e.preventDefault(); logCheat('devtools', 'DevTools shortcut blocked: ' + e.key); }
  };
  // The page is going away (refresh, close, navigate): cancel any
  // visibility/blur event still inside its grace window, so a refresh
  // logs nothing. No prompt is ever shown, so this always means unload.
  const onPageHide = () => {
    pageUnloading = true;
    Object.values(cheatTimers).forEach(clearTimeout);
    cheatTimers = {};
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('blur', onBlur);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onPageHide);
  document.addEventListener('copy', onCopy);
  document.addEventListener('paste', onPaste);
  document.addEventListener('contextmenu', onContext);
  document.addEventListener('keydown', onKey);
  cheatHandlers = { onVisibility, onBlur, onCopy, onPaste, onContext, onKey, onPageHide };
}

function detachAntiCheat() {
  if (!cheatHandlers) return;
  document.removeEventListener('visibilitychange', cheatHandlers.onVisibility);
  window.removeEventListener('blur', cheatHandlers.onBlur);
  window.removeEventListener('pagehide', cheatHandlers.onPageHide);
  window.removeEventListener('beforeunload', cheatHandlers.onPageHide);
  document.removeEventListener('copy', cheatHandlers.onCopy);
  document.removeEventListener('paste', cheatHandlers.onPaste);
  document.removeEventListener('contextmenu', cheatHandlers.onContext);
  document.removeEventListener('keydown', cheatHandlers.onKey);
  Object.values(cheatTimers).forEach(clearTimeout);
  cheatTimers = {};
  cheatHandlers = null;
}

/* ---------- mock tests (shop + practice) ---------- */
function mockPriceLabel(cents) {
  if (Number(cents || 0) === 0) return TEST_SITE ? 'Free on test site' : 'Free';
  return TEST_SITE ? 'Free on test site' : '$' + (Number(cents || 0) / 100).toFixed(2);
}

/* "Access until Jan 15, 2027" for a single test, "Bundle access until
   Jun 15, 2027" for a bundle test. Empty when the server sent no date. */
function mockExpiryText(t, bundleExpiries) {
  if (TEST_SITE || !t) return '';
  if (t.accessType === 'bundle') {
    const exp = t.bundleExpiresAt || (t.bundleId && bundleExpiries && bundleExpiries[t.bundleId]) || t.expiresAt;
    return exp ? 'Bundle access until ' + fmtAccessDate(exp) : '';
  }
  return t.expiresAt ? 'Access until ' + fmtAccessDate(t.expiresAt) : '';
}

/* Version month for a shop item ("January 2027"): prefer the server's
   versionMonth, else strip the trailing " set" from versionLabel. */
function versionMonthOf(item, fallback) {
  if (item && item.versionMonth) return String(item.versionMonth);
  if (item && item.versionLabel) return String(item.versionLabel).replace(/\s+set\s*$/i, '');
  return fallback || '';
}

/* "You own the January 2027 set" note for an older owned version, with its
   access-until date when the server sent one. Empty when no older version.
   For bundles the expiry reads "Bundle access until ...". */
function olderVersionNote(older, fallbackExpiry, isBundle) {
  if (TEST_SITE || !older) return '';
  const label = older.versionLabel || (older.versionMonth ? older.versionMonth + ' set' : '');
  if (!label) return '';
  const exp = older.expiresAt || fallbackExpiry;
  const word = isBundle ? 'Bundle access until ' : 'Access until ';
  return 'You own the ' + esc(label) + (exp ? ' · <span class="mock-expiry">' + word + esc(fmtAccessDate(exp)) + '</span>' : '');
}

function mockCardHtml(t, loggedIn, bundleExpiries, topVersionMonth) {
  const price = mockPriceLabel(t.priceCents);
  /* ownedCurrent means the version for sale. When the server has not added
     the field yet, the old owned flag means the same thing. */
  const ownedCurrent = t.ownedCurrent != null ? !!t.ownedCurrent : !!t.owned;
  const vm = versionMonthOf(t, topVersionMonth);
  const buyLabel = TEST_SITE ? 'Use free on test site' : (vm ? 'Buy ' + vm + ' set: ' + price : 'Buy: ' + price);
  const olderNote = (!ownedCurrent && t.olderVersion) ? olderVersionNote(t.olderVersion) : '';
  let action = '';
  if (ownedCurrent) {
    action = '<button type="button" class="btn small" data-mock-start="' + esc(t.id) + '">Take test</button>';
  } else if (!loggedIn) {
    action = '<button type="button" class="btn ghost small" data-mock-signin="1">' + (TEST_SITE ? 'Sign in to use free' : 'Sign in to buy') + '</button>';
  } else if (!t.paymentReady) {
    action = '<button type="button" class="btn dark small" disabled>Payment setup coming soon</button>';
  } else {
    action = '<button type="button" class="btn small" data-mock-buy="' + esc(t.id) + '">' + esc(buyLabel) + '</button>';
  }
  const divLabel = t.division === 'division-1' ? 'Division 1 · Grades 4 to 6' : t.division === 'division-2' ? 'Division 2 · Grades 7 to 8' : '';
  const expiry = ownedCurrent ? mockExpiryText(t, bundleExpiries) : '';
  return '<div class="div-tile mock-card" data-product-id="' + esc(t.id) + '"><span class="grade-tag">Mock test</span><h3>' + esc(t.title) + '</h3>'
    + '<div class="mock-meta">15 problems · Timed 30 minutes or untimed · Hints + topics included' + (divLabel ? ' · ' + esc(divLabel) : '') + (expiry ? ' · <span class="mock-expiry">' + esc(expiry) + '</span>' : '') + '</div>'
    + (olderNote ? '<div class="mock-meta">' + olderNote + '</div>' : '')
    + '<div class="mock-price">' + price + '</div>'
    + '<div class="mock-action">' + action + '</div></div>';
}

function bundleCardHtml(bundle, loggedIn, topVersionMonth) {
  if (!bundle) return '';
  const price = mockPriceLabel(bundle.priceCents);
  /* ownedCurrent means the version for sale; fall back to the old owned
     flag when the server has not added the new field yet. */
  const ownedCurrent = bundle.ownedCurrent != null ? !!bundle.ownedCurrent : !!bundle.owned;
  const vm = versionMonthOf(bundle, topVersionMonth);
  const buyLabel = TEST_SITE ? 'Use free on test site' : (vm ? 'Buy ' + vm + ' bundle: ' + price : 'Buy bundle: ' + price);
  const olderNote = (!ownedCurrent && bundle.olderVersion)
    ? olderVersionNote(bundle.olderVersion, bundle.bundleExpiresAt || bundle.expiresAt, true) : '';
  let action = '';
  if (ownedCurrent) {
    const exp = bundle.bundleExpiresAt || bundle.expiresAt;
    action = '<span class="mock-meta">' + (TEST_SITE ? 'All ' + (bundle.testCount || 10) + ' mock tests in this bundle are free and unlocked.' : 'You own all ' + (bundle.testCount || 10) + ' mock tests in this bundle.' + (exp ? ' <span class="mock-expiry">Bundle access until ' + esc(fmtAccessDate(exp)) + '</span>' : '')) + '</span>';
  } else if (!loggedIn) {
    action = '<button type="button" class="btn ghost small" data-mock-signin="1">' + (TEST_SITE ? 'Sign in to use free' : 'Sign in to buy') + '</button>';
  } else if (!bundle.paymentReady) {
    action = '<button type="button" class="btn dark small" disabled>Payment setup coming soon</button>';
  } else {
    action = '<button type="button" class="btn small" data-mock-buy="' + esc(bundle.id) + '">' + esc(buyLabel) + '</button>';
  }
  return '<div class="div-tile mock-card" data-product-id="' + esc(bundle.id) + '" data-mock-card-division="' + esc(bundle.division || '') + '"><span class="grade-tag">Best value</span><h3>' + esc(bundle.title) + '</h3>'
    + '<div class="mock-meta">All ' + (bundle.testCount || 10) + ' mock tests' + ' in this division' + ' · 15 problems · Timed 30 minutes or untimed each</div>'
    + (olderNote ? '<div class="mock-meta">' + olderNote + '</div>' : '')
    + '<div class="mock-meta">Or get all 10 mocks + 2 drill packs + 500 XP in the <a href="#bundles">Champion Bundle ($34.99)</a>.</div>'
    + '<div class="mock-price">' + price + (TEST_SITE ? '' : ' <span class="muted small">($2.99 each separately)</span>') + '</div>'
    + '<div class="mock-action">' + action + '</div></div>';
}

/* Public shop catalogs render instantly from static fallback data,
   then refresh from the API for ownership/payment state. A slow or
   failed API can never leave Loading on screen: the fallback stays
   with a retry button. */
const catalogInFlight = {};

/* ---------- checkout return / bfcache recovery ----------
   Buy buttons disable while the buy API runs, then the page leaves
   for Stripe. If the student presses Back, Safari/Chrome may restore
   this exact page from the back-forward cache with the button still
   disabled and the old JS state intact (the bundle/XP handlers used
   to return on redirect without ever re-enabling). One shared attempt
   guard prevents duplicate clicks, a sessionStorage marker survives
   a non-bfcache return, and pageshow/focus/visibility reset stale
   pending state and force-refresh signed-in catalogs so owned items
   and bundle credits are current. Grants stay server-idempotent by
   Stripe session / unique purchase rows; retrying only reopens
   checkout, it never grants twice. */
const CHECKOUT_PENDING_KEY = 'ptm-checkout-pending';
const CHECKOUT_STALE_MS = 12000;
let checkoutAttempt = null;

function readCheckoutMarker() {
  try {
    const raw = window.sessionStorage.getItem(CHECKOUT_PENDING_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
function writeCheckoutMarker(attempt) {
  try {
    window.sessionStorage.setItem(CHECKOUT_PENDING_KEY, JSON.stringify({
      key: attempt.key,
      state: attempt.navigating ? 'navigating' : 'requesting',
      at: Date.now(),
    }));
  } catch (e) { /* storage unavailable: pageshow still resets */ }
}
function clearCheckoutMarker() {
  try { window.sessionStorage.removeItem(CHECKOUT_PENDING_KEY); } catch (e) { /* ignore */ }
}
function restoreCheckoutButtons() {
  $$('[data-buy-pending]').forEach((btn) => {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    if (btn.dataset.buyOriginalLabel) btn.textContent = btn.dataset.buyOriginalLabel;
    delete btn.dataset.buyPending;
    delete btn.dataset.buyOriginalLabel;
  });
}
function finishCheckoutAttempt(attempt) {
  if (attempt && checkoutAttempt !== attempt) return false;
  if (checkoutAttempt && checkoutAttempt.timer) clearTimeout(checkoutAttempt.timer);
  checkoutAttempt = null;
  clearCheckoutMarker();
  restoreCheckoutButtons();
  return true;
}
function beginCheckoutAttempt(key, btn) {
  if (checkoutAttempt || !btn || btn.disabled) return null;
  const attempt = {
    key, btn, navigating: false, startedAt: Date.now(), timer: null,
  };
  checkoutAttempt = attempt;
  btn.dataset.buyPending = '1';
  btn.dataset.buyOriginalLabel = btn.textContent;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = 'Opening checkout…';
  writeCheckoutMarker(attempt);
  /* api() aborts at 10s; if anything still hangs past that, clear
     the guard so the student can retry. The late response is then
     ignored by checkoutAttemptCurrent checks in every handler. */
  attempt.timer = setTimeout(() => {
    if (checkoutAttempt === attempt && !attempt.navigating) finishCheckoutAttempt(attempt);
  }, CHECKOUT_STALE_MS);
  return attempt;
}
function checkoutAttemptCurrent(attempt) {
  return !!attempt && checkoutAttempt === attempt;
}
function navigateToCheckout(attempt, url) {
  if (!checkoutAttemptCurrent(attempt) || !url) return false;
  attempt.navigating = true;
  if (attempt.timer) clearTimeout(attempt.timer);
  writeCheckoutMarker(attempt);
  window.location.href = url;
  return true;
}
function refreshShopAfterCheckout() {
  if (!$('#bundle-grid') && !$('#xp-buy-deals') && !$('#shop-grid') && !$('#mock-shop-grid')) return;
  loadMockShop(true);
  loadShop(true);
  loadXpDeals(true);
  loadBundles(true);
  if (state.portalStudent) loadXpProfile();
}
function resetCheckoutOnReturn(reason, event) {
  const marker = readCheckoutMarker();
  const hadPending = !!checkoutAttempt || !!marker
    || !!document.querySelector('[data-buy-pending]');
  if (reason === 'pageshow') {
    /* Fresh load with a leftover marker, or bfcache restore: any
       earlier attempt belongs to the previous page lifecycle. */
    finishCheckoutAttempt(null);
    if (hadPending || (event && event.persisted)) refreshShopAfterCheckout();
    return;
  }
  const stale = marker && Date.now() - Number(marker.at || 0) > CHECKOUT_STALE_MS;
  if ((checkoutAttempt && checkoutAttempt.navigating)
    || (marker && marker.state === 'navigating') || stale) {
    finishCheckoutAttempt(null);
    refreshShopAfterCheckout();
  }
}
window.addEventListener('pageshow', (event) => resetCheckoutOnReturn('pageshow', event));
window.addEventListener('focus', () => resetCheckoutOnReturn('focus'));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) resetCheckoutOnReturn('visible');
});

function catalogRetryHtml(kind, label) {
  return '<p class="muted catalog-retry-note">Live ' + label + ' could not refresh. '
    + '<button type="button" class="btn ghost small" data-catalog-retry="' + kind + '">Retry</button></p>';
}
function clearCatalogRetry(host) { if (host) $$('.catalog-retry-note', host).forEach((n) => n.remove()); }
function bindCatalogRetry(host, kind, loader) {
  if (!host) return;
  $$('[data-catalog-retry="' + kind + '"]', host).forEach((btn) =>
    btn.addEventListener('click', () => loader(true)));
}
function fallbackMockCatalog() {
  const tests = [];
  [1, 2].forEach((n) => {
    for (let i = 1; i <= 10; i++) tests.push({
      id: 'd' + n + '-m' + i, division: 'division-' + n, testNumber: i,
      title: 'Division ' + n + ' Mock Test ' + i, priceCents: TEST_SITE ? 0 : 299,
      owned: !!TEST_SITE, ownedCurrent: !!TEST_SITE, paymentReady: !!TEST_SITE,
    });
  });
  return { ok: true, tests, bundles: [1, 2].map((n) => ({
    id: 'bundle-d' + n, division: 'division-' + n, testCount: 10,
    title: 'Division ' + n + ' Bundle: all 10 mock tests',
    priceCents: TEST_SITE ? 0 : 2500, owned: !!TEST_SITE,
    ownedCurrent: !!TEST_SITE, paymentReady: !!TEST_SITE,
  })) };
}
const FALLBACK_SHOP_PRODUCTS = [{"id":"free-challenge-sampler","title":"AMC 8 & AMC 10 Challenge Sampler","description":"40 original problems: 20 AMC 8 and 20 AMC 10, five per subject at each level. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"free-drill","level":"AMC 8 & AMC 10","freeSignup":true,"priceCents":0,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":true},{"id":"drill-amc8-number-theory-v2","title":"AMC 8 Number Theory Drill","description":"Divisors, primes, remainders, digits, and bases. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 8","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc8-counting-probability","title":"AMC 8 Counting and Probability Drill","description":"Arrangements, paths, casework, complementary counting, and probability. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 8","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc8-algebra","title":"AMC 8 Algebra Drill","description":"Equations, averages, rates, percents, exponents, sequences, and clever manipulation. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 8","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc8-geometry-v2","title":"AMC 8 Geometry Drill","description":"Angles, area, the Pythagorean theorem, circles, similar triangles, coordinates, and 3D solids. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 8","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc8-bundle","title":"AMC 8 Drill Pack Bundle (All 4 Subjects)","description":"All four AMC 8 drill packs together: Number Theory, Counting and Probability, Algebra, and Geometry. 200 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download. $16.99 for all four, instead of $19.96 separately.","category":"drill-bundle","level":"AMC 8","priceCents":1699,"bundleProductIds":["drill-amc8-number-theory-v2","drill-amc8-counting-probability","drill-amc8-algebra","drill-amc8-geometry-v2"],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc10-number-theory","title":"AMC 10 Number Theory Drill","description":"Divisor counting, modular arithmetic, orders, Diophantine equations, bases, and digit tricks. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 10","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc10-counting-probability","title":"AMC 10 Counting and Probability Drill","description":"Multinomials, stars and bars, recursion, inclusion-exclusion, symmetry, expected value, and geometric probability. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 10","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc10-algebra","title":"AMC 10 Algebra Drill","description":"Vieta's formulas, polynomials, functional equations, logs and exponents, sequences and series, floors, and clever symmetric manipulation. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 10","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc10-geometry-v2","title":"AMC 10 Geometry Drill","description":"Similar triangles, power of a point, Heron and Stewart, cyclic quadrilaterals, coordinates, 3D solids, and area chasing. 50 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download.","category":"drill","level":"AMC 10","priceCents":499,"bundleProductIds":[],"files":[],"owned":false,"paymentReady":false},{"id":"drill-amc10-bundle","title":"AMC 10 Drill Pack Bundle (All 4 Subjects)","description":"All four AMC 10 drill packs together: Number Theory, Counting and Probability, Algebra, and Geometry. 200 problems ranging from easy to hard. Play interactively with hints, stars, and worked solutions. Interactive on site only. No download. $16.99 for all four, instead of $19.96 separately.","category":"drill-bundle","level":"AMC 10","priceCents":1699,"bundleProductIds":["drill-amc10-number-theory","drill-amc10-counting-probability","drill-amc10-algebra","drill-amc10-geometry-v2"],"files":[],"owned":false,"paymentReady":false},{"id":"puzzle-grades-3-5-trilogy","title":"Grades 4 to 6 Puzzle Trilogy (Books 1 to 3)","description":"All three books together: Carnival of Puzzles, Space Station Puzzles, Explorer's Island Puzzles. 60 original puzzles. Save $9.98 versus buying separately.","category":"puzzle-book-bundle","level":"Grades 4 to 6","priceCents":3499,"bundleProductIds":["puzzle-carnival","puzzle-space-station","puzzle-explorers-island"],"files":[{"key":"book-1","label":"Carnival of Puzzles (interactive)"},{"key":"book-2","label":"Space Station Puzzles (interactive)"},{"key":"book-3","label":"Explorer's Island Puzzles (interactive)"}],"owned":false,"paymentReady":false},{"id":"puzzle-carnival","title":"Carnival of Puzzles (Grades 4 to 6, Book 1)","description":"Twenty brain-teasing rides at the Primi Fun Fair. 20 original puzzles with a story, a mission, and clear rules.","category":"puzzle-book","level":"Grades 4 to 6","priceCents":1499,"bundleProductIds":[],"files":[{"key":"pack","label":"Carnival of Puzzles (interactive)"}],"owned":false,"paymentReady":false},{"id":"puzzle-space-station","title":"Space Station Puzzles (Grades 4 to 6, Book 2)","description":"Twenty missions for young astronauts. 20 original puzzles with a story, a mission, and clear rules.","category":"puzzle-book","level":"Grades 4 to 6","priceCents":1499,"bundleProductIds":[],"files":[{"key":"pack","label":"Space Station Puzzles (interactive)"}],"owned":false,"paymentReady":false},{"id":"puzzle-explorers-island","title":"Explorer's Island Puzzles (Grades 4 to 6, Book 3)","description":"Twenty adventures on a mystery island. 20 original puzzles with a story, a mission, and clear rules.","category":"puzzle-book","level":"Grades 4 to 6","priceCents":1499,"bundleProductIds":[],"files":[{"key":"pack","label":"Explorer's Island Puzzles (interactive)"}],"owned":false,"paymentReady":false},{"id":"puzzle-grades-6-8-trilogy","title":"Grades 7 to 8 Puzzle Trilogy (Books 1 to 3)","description":"All three books together: Detective Agency Puzzles, Dragon Kingdom Puzzles, Inventor's Lab Puzzles. 60 original puzzles. Save $9.98 versus buying separately.","category":"puzzle-book-bundle","level":"Grades 7 to 8","priceCents":3499,"bundleProductIds":["puzzle-detective-agency","puzzle-dragon-kingdom","puzzle-inventors-lab"],"files":[{"key":"book-1","label":"Detective Agency Puzzles (interactive)"},{"key":"book-2","label":"Dragon Kingdom Puzzles (interactive)"},{"key":"book-3","label":"Inventor's Lab Puzzles (interactive)"}],"owned":false,"paymentReady":false},{"id":"puzzle-detective-agency","title":"Detective Agency Puzzles (Grades 7 to 8, Book 1)","description":"Twenty cases for sharp young minds. 20 original puzzles solved with logic and math, not luck.","category":"puzzle-book","level":"Grades 7 to 8","priceCents":1499,"bundleProductIds":[],"files":[{"key":"pack","label":"Detective Agency Puzzles (interactive)"}],"owned":false,"paymentReady":false},{"id":"puzzle-dragon-kingdom","title":"Dragon Kingdom Puzzles (Grades 7 to 8, Book 2)","description":"Twenty quests for brave mathematicians. 20 original puzzles, each with a clever shortcut.","category":"puzzle-book","level":"Grades 7 to 8","priceCents":1499,"bundleProductIds":[],"files":[{"key":"pack","label":"Dragon Kingdom Puzzles (interactive)"}],"owned":false,"paymentReady":false},{"id":"puzzle-inventors-lab","title":"Inventor's Lab Puzzles (Grades 7 to 8, Book 3)","description":"Twenty experiments with robots, gears and time machines. 20 original puzzles that reward careful thinking.","category":"puzzle-book","level":"Grades 7 to 8","priceCents":1499,"bundleProductIds":[],"files":[{"key":"pack","label":"Inventor's Lab Puzzles (interactive)"}],"owned":false,"paymentReady":false}];
function fallbackShopCatalog() {
  return { ok: true, products: FALLBACK_SHOP_PRODUCTS.map((p) => ({
    ...p, priceCents: TEST_SITE ? 0 : p.priceCents,
    owned: !!TEST_SITE, paymentReady: !!TEST_SITE || p.freeSignup === true,
  })) };
}
function fallbackXpDeals() {
  return { ok: true, signedIn: !!state.portalStudent, deals: [
    [100, '$4.99'], [250, '$9.99'], [500, '$17.99'], [1000, '$29.99'], [2500, '$59.99'],
  ].map(([xp, priceLabel]) => ({ id: 'xp-' + xp, xp, priceLabel: TEST_SITE ? 'Free on test site' : priceLabel, paymentReady: !!TEST_SITE })) };
}
function fallbackBundleSeason(id) {
  const seasons = {
    'bundle-christmas': ['December 1 to December 31', (m) => m === 12],
    'bundle-pi-day': ['March 1 to March 31', (m) => m === 3],
    'bundle-new-year': ['December 31 to January 31', (m, d) => (m === 12 && d === 31) || m === 1],
  };
  const def = seasons[id];
  if (!def) return { available: true, seasonLabel: '' };
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric' }).formatToParts(new Date());
  const get = (t) => Number((parts.find((x) => x.type === t) || {}).value || 0);
  return { available: def[1](get('month'), get('day')), seasonLabel: def[0] };
}
function fallbackBundles() {
  const rows = [
    ['bundle-starter', 'Starter Bundle', '$9.99', ['2 mock tests in your division (1 month access)', '100 XP', '1 theme color']],
    ['bundle-practice', 'Practice Bundle', '$19.99', ['5 mock tests in your division (1 month access)', '1 drill pack credit, your choice', '250 XP']],
    ['bundle-champion', 'Champion Bundle', '$34.99', ['All 10 mock tests in your division (6 months access)', '2 drill pack credits, your choice', '500 XP', '1 contest score report credit (detailed question by question breakdown). Your regular contest score is always free.']],
    ['bundle-cosmetic', 'Cosmetic Bundle', '$14.99', ['500 XP', '1 mystery box', 'Username color', 'Avatar frame']],
    ['bundle-algebra', 'Algebra Power Bundle', '$12.99', ['Algebra drill pack for your division (AMC 8 or AMC 10)', '3 mock tests in your division (1 month access)', '150 XP']],
    ['bundle-geometry', 'Geometry Power Bundle', '$12.99', ['Geometry drill pack for your division (AMC 8 or AMC 10)', '3 mock tests in your division (1 month access)', '150 XP']],
    ['bundle-number-theory', 'Number Theory Power Bundle', '$12.99', ['Number Theory drill pack for your division (AMC 8 or AMC 10)', '3 mock tests in your division (1 month access)', '150 XP']],
    ['bundle-counting', 'Counting Power Bundle', '$12.99', ['Counting & Probability drill pack for your division (AMC 8 or AMC 10)', '3 mock tests in your division (1 month access)', '150 XP']],
    ['bundle-prime-infinity', 'Prime Infinity Bundle', '$99.99', ['All 10 mock tests in your chosen division (6 months access)', 'All 4 drill packs at your chosen level, AMC 8 or AMC 10', '2,500 XP', 'Cosmetics pack: username color, avatar frame, profile banner, certificate frame', '5 mystery boxes']],
    ['bundle-christmas', 'Christmas Bundle', '$12.99', ['Christmas hat', '250 XP', '1 mystery box']],
    ['bundle-pi-day', 'Pi Day Bundle', '$9.99', ['Pi Day badge', '250 XP', '1 mystery box']],
    ['bundle-new-year', 'New Year Bundle', '$14.99', ['New Year fireworks banner', '500 XP', '1 mystery box']],
  ];
  return { ok: true, signedIn: !!state.portalStudent, credits: {}, drillChoices: [],
    bundles: rows.map(([id, name, priceLabel, includes]) => ({
      id, name, includes, priceLabel: TEST_SITE ? 'Free on test site' : priceLabel,
      available: TEST_SITE || fallbackBundleSeason(id).available,
      seasonLabel: fallbackBundleSeason(id).seasonLabel, owned: false, paymentReady: !!TEST_SITE,
      chooseDivision: id === 'bundle-prime-infinity',
      chooseDrillLevel: id === 'bundle-prime-infinity',
    })) };
}

function renderMockShop(data) {
  const grid = $('#mock-shop-grid');
  if (!grid) return;
  {
    state.mockCatalog = data;
    const tests = (data && data.tests) || [];
    if (!tests.length) {
      grid.innerHTML = '<p class="muted">Mock tests are not available yet, check back soon.</p>';
      return;
    }
    const loggedIn = !!(state.portalStudent);
    const byDivision = {};
    tests.forEach((t) => { (byDivision[t.division] = byDivision[t.division] || []).push(t); });
    grid.innerHTML = '';
    const specialWrap = document.createElement('div');
    specialWrap.className = 'shop-grade';
    specialWrap.dataset.mockGroup = 'special';
    specialWrap.innerHTML = '<h3>Register to get one free Mock Test</h3><div class="div-grid">'
      + [['division-1', 'Division 1, Grades 4 to 6'], ['division-2', 'Division 2, Grades 7 to 8']].map(([div, label]) =>
        '<div class="div-tile mock-card" data-product-id="special-mock-' + div + '" data-mock-card-division="' + div + '"><span class="grade-tag">Free</span><h3>SPECIAL Mock Test: ' + label + '</h3>'
        + '<div class="mock-meta">15 questions · Timed 30 minutes or untimed · Hint, topic label, and detailed score report included · Access never expires</div>'
        + '<div class="mock-price">$0.00 <span class="muted small">Register to get one free Mock Test</span></div>'
        + '<div class="mock-action">' + (loggedIn ? '<a class="btn small" href="/portal.html">Open in your portal</a>' : '<a class="btn small" href="/register.html">Register to get one free Mock Test</a>') + '</div></div>').join('')
      + '</div>';
    grid.appendChild(specialWrap);
    // Bundle cards first, one $25 bundle per division (all 10 tests).
    const bundles = (data && data.bundles) || [];
    const bundleExpiries = {};
    bundles.forEach((b) => {
      const exp = b.bundleExpiresAt || b.expiresAt;
      if (b.id && exp) bundleExpiries[b.id] = exp;
    });
    if (bundles.length) {
      const bundleWrap = document.createElement('div');
      bundleWrap.className = 'shop-grade';
      bundleWrap.dataset.mockGroup = 'bundles';
      bundleWrap.innerHTML = '<h3>Bundles: $25 per division</h3><div class="div-grid">' + bundles.map((b) => bundleCardHtml(b, loggedIn, data.versionMonth)).join('') + '</div>';
      grid.appendChild(bundleWrap);
    }
    [['division-1', 'Division 1, Grades 4 to 6'], ['division-2', 'Division 2, Grades 7 to 8']].forEach(([div, heading]) => {
      const list = (byDivision[div] || []).slice().sort((a, b) => a.testNumber - b.testNumber);
      if (!list.length) return;
      const group = document.createElement('div');
      group.className = 'shop-grade';
      group.dataset.mockGroup = div;
      const mine = loggedIn && state.portalStudent.division === div;
      group.innerHTML = '<h3>' + esc(heading) + (mine ? ' <span class="your-grade">· Your division</span>' : '') + '</h3>'
        + '<div class="div-grid">' + list.map((t) => mockCardHtml(t, loggedIn, bundleExpiries, data.versionMonth)).join('') + '</div>';
      grid.appendChild(group);
    });
    $$('[data-mock-buy]', grid).forEach((btn) => btn.addEventListener('click', () => handleMockBuy(btn.getAttribute('data-mock-buy'), btn)));
    $$('[data-mock-start]', grid).forEach((btn) => btn.addEventListener('click', () => startMockTest(btn.getAttribute('data-mock-start'))));
    $$('[data-mock-signin]', grid).forEach((btn) => btn.addEventListener('click', goToSignIn));
    applyMockDivisionFilter();
  }
}
async function loadMockShop(force) {
  const grid = $('#mock-shop-grid');
  if (!grid) return;
  if (catalogInFlight.mocks && !force) return catalogInFlight.mocks;
  if (!grid.querySelector('[data-product-id]')) renderMockShop(fallbackMockCatalog());
  catalogInFlight.mocks = (async () => {
    try {
      const { data } = await api('/api/mock-tests', { timeoutMs: 6000 });
      if (!data || !data.ok || !(data.tests || []).length) throw new Error('mocks');
      renderMockShop(data);
    } catch (e) {
      if (!grid.querySelector('[data-product-id]')) renderMockShop(fallbackMockCatalog());
      clearCatalogRetry(grid); grid.insertAdjacentHTML('afterbegin', catalogRetryHtml('mocks', 'mock tests'));
      bindCatalogRetry(grid, 'mocks', loadMockShop);
    } finally { delete catalogInFlight.mocks; }
  })();
  return catalogInFlight.mocks;
}

async function handleMockBuy(id, btn) {
  const note = $('#mock-shop-note');
  const attempt = beginCheckoutAttempt('mock:' + id, btn);
  if (!attempt) return;
  if (note) note.classList.add('hidden');
  try {
    const { data } = await api('/api/mock-tests/' + encodeURIComponent(id) + '/buy', { method: 'POST', body: JSON.stringify({}) });
    if (!checkoutAttemptCurrent(attempt)) return;
    if (data && data.owned) {
      finishCheckoutAttempt(attempt);
      if (data.bundle) { await loadMockShop(true); await loadMyMocks(); return; }
      startMockTest(id); return;
    }
    if (data && data.redirectUrl) { navigateToCheckout(attempt, data.redirectUrl); return; }
    if (note) {
      note.textContent = (data && data.error) || 'Payment setup is coming soon, mock test purchases are not open yet. Check back shortly.';
      note.classList.remove('hidden');
    }
  } catch (e) {
    if (checkoutAttemptCurrent(attempt) && note) {
      note.textContent = 'Could not reach the server. Please try again.';
      note.classList.remove('hidden');
    }
  } finally {
    if (!attempt.navigating) finishCheckoutAttempt(attempt);
  }
}

async function handleReportBuy(reportKey, btn) {
  var note = btn.parentElement ? btn.parentElement.querySelector('.report-note') : null;
  var attempt = beginCheckoutAttempt('report:' + reportKey, btn);
  if (!attempt) return;
  try {
    var r = await api('/api/score-report/buy', { method: 'POST', body: JSON.stringify({ reportKey: reportKey }) });
    if (!checkoutAttemptCurrent(attempt)) return;
    var data = r.data || {};
    if (data && data.owned) { navigateToCheckout(attempt, '/score-report.html?report=' + encodeURIComponent(reportKey)); return; }
    if (data && data.redirectUrl) { navigateToCheckout(attempt, data.redirectUrl); return; }
    if (note) { note.textContent = (data && data.error) || 'Payment setup is coming soon, score reports are not open yet. Check back shortly.'; note.classList.remove('hidden'); }
  } catch (e) {
    if (checkoutAttemptCurrent(attempt) && note) { note.textContent = 'Could not reach the server. Please try again.'; note.classList.remove('hidden'); }
  } finally {
    if (!attempt.navigating) finishCheckoutAttempt(attempt);
  }
}

/* ---------- detailed score report offer ---------- */
// Shown after a contest or mock test is submitted, and next to each
// past mock attempt. Contest: owned renders a link, not owned and
// payment ready renders a $4.99 Buy button, not ready renders a
// "coming soon" note, never a charge. Mock: owned renders the
// included-report link; not owned renders nothing, because mock
// reports are included with the mock test and are never bought.
function reportOfferHtml(offer) {
  if (!offer || !offer.reportKey) return '';
  var url = '/score-report.html?report=' + encodeURIComponent(offer.reportKey);
  if (offer.owned) {
    if (offer.kind === 'mock') {
      return '<div class="report-offer owned"><strong>Your detailed score report is included with this mock test.</strong>'
        + '<p>Topic-by-topic strengths and weak spots, what caused each miss, and a 2-week practice plan, built from your answers.</p>'
        + '<a class="btn" href="' + url + '">View your detailed score report</a></div>';
    }
    return '<div class="report-offer owned"><strong>Your detailed score report is ready.</strong>'
      + '<p>Topic-by-topic strengths and weak spots, what caused each miss, and a 2-week practice plan, built from your answers.</p>'
      + '<a class="btn" href="' + url + '">View your detailed score report</a></div>';
  }
  if (offer.kind === 'mock') return '';
  if (!offer.paymentReady) {
    return '<div class="report-offer soon"><strong>Detailed score report: ' + (TEST_SITE ? 'Free on test site' : '$4.99') + '</strong>'
      + '<p>Topic-by-topic strengths and weak spots, what caused each miss, and a 2-week practice plan, built from your answers. Payment setup is coming soon, check back shortly.</p></div>';
  }
  return '<div class="report-offer"><strong>Get your detailed score report: ' + (TEST_SITE ? 'Free on test site' : '$4.99') + '</strong>'
    + '<p>Topic-by-topic strengths and weak spots, what caused each miss, and a 2-week practice plan, built from your answers. One report covers this test only.</p>'
    + '<p class="muted small"><strong>All sales are final. No refunds.</strong> <a href="/terms.html#refund-policy">Refund policy</a></p>'
    + '<button type="button" class="btn" data-report-buy="' + esc(offer.reportKey) + '">Get your detailed score report: $4.99</button>'
    + '<p class="report-note hidden"></p></div>';
}

function renderReportOffer(wrap, offer) {
  if (!wrap) return;
  wrap.innerHTML = reportOfferHtml(offer);
  var btn = wrap.querySelector('[data-report-buy]');
  if (btn) btn.addEventListener('click', function () { handleReportBuy(btn.getAttribute('data-report-buy'), btn); });
}

/* ---------- shop (interactive drill packs, no PDF download) ---------- */
function shopPriceLabel(cents) {
  return TEST_SITE ? 'Free on test site' : '$' + (Number(cents || 0) / 100).toFixed(2);
}

function shopTagLabel(p) {
  if (p.category === 'free-drill') return 'Free with signup';
  if (p.category === 'drill-bundle') return p.level ? p.level + ' bundle' : 'Drill bundle';
  if (p.category === 'drill') return p.level ? p.level + ' drill' : 'Drill pack';
  if (p.category === 'logic') return 'Logic pack';
  if (p.category === 'puzzle-book-bundle') return 'Puzzle trilogy';
  if (p.category === 'puzzle-book') return 'Puzzle book';
  if (p.category === 'poster') return 'Poster';
  return 'Shop';
}


function drillPlayLabel(id) {
  if (id === 'free-challenge-sampler') return 'Play Challenge Sampler';
  const level = id.includes('amc10') ? 'AMC10' : id.includes('amc8') ? 'AMC8' : '';
  const subject = id.includes('number-theory') ? 'Number Theory'
    : id.includes('counting-probability') ? 'Counting and Probability'
    : id.includes('geometry') ? 'Geometry'
    : id.includes('algebra') ? 'Algebra' : 'Drill';
  return 'Play ' + subject + (level ? ' ' + level : '');
}

function drillArtFor(id, category, level, freeSignup) {
  const isBundle = category === 'drill-bundle' || /-bundle$/.test(id || '');
  const sampler = freeSignup || id === 'free-challenge-sampler';
  const subject = sampler ? ['bundle', 'All 4 subjects', '40'] : isBundle ? ['bundle', 'All 4 subjects', '4']
    : id.includes('number-theory') ? ['number-theory', 'Number Theory', 'p']
    : id.includes('counting-probability') ? ['counting-probability', 'Counting and Probability', 'C']
    : id.includes('geometry') ? ['geometry', 'Geometry', '△'] : ['algebra', 'Algebra', 'x'];
  const lvl = level || (id.includes('amc10') ? 'AMC 10' : id.includes('amc8') ? 'AMC 8' : 'AMC 8 & AMC 10');
  const levelClass = lvl === 'AMC 10' ? 'drill-level-amc10' : 'drill-level-amc8';
  return { subject, level: lvl, levelClass, isBundle, sampler,
    cls: 'drill-' + subject[0] + ' ' + levelClass + (isBundle ? ' drill-bundle-card' : ''),
    seal: lvl + (isBundle ? ' bundle' : '') };
}
function drillBannerHtml(p) {
  const art = drillArtFor(p.id, p.category, p.level, p.freeSignup);
  return '<div class="drill-banner ' + art.cls + '" aria-hidden="true"><span class="drill-symbol">' + art.subject[2] + '</span><span class="drill-level-seal">' + esc(art.seal) + '</span></div>';
}
function drillPlayLink(bid) {
  const art = drillArtFor(bid);
  return '<a class="btn small drill-play-btn ' + art.cls + '" href="/drill-pack.html?pack=' + esc(bid) + '">' + esc(drillPlayLabel(bid)) + '</a>';
}

function shopCardHtml(p, loggedIn) {
  const price = shopPriceLabel(p.priceCents);
  let action = '';
  if (p.owned && (p.category === 'puzzle-book' || p.category === 'puzzle-book-bundle')) {
    const playIds = p.category === 'puzzle-book-bundle' ? (p.bundleProductIds || []) : [p.id];
    action = playIds.map((bid, i) => '<a class="btn small" href="/puzzle-book.html?book=' + esc(bid) + '">Play Book ' + (i + 1) + '</a>').join(' ');
  } else if (p.owned && (p.category === 'drill' || p.category === 'free-drill' || p.category === 'drill-bundle')) {
    const playIds = p.category === 'drill-bundle' ? (p.bundleProductIds || []) : [p.id];
    action = playIds.map(drillPlayLink).join(' ');
  } else if (p.owned) {
    action = (p.files || []).map((f) => '<a class="btn small" href="/api/shop/' + esc(p.id) + '/download?file=' + esc(f.key) + '">Download: ' + esc(f.label) + '</a>').join(' ');
  } else if (!loggedIn) {
    action = '<button type="button" class="btn ghost small" data-shop-signin="1">' + (TEST_SITE ? 'Sign in to use free' : p.freeSignup ? 'Sign in to claim free' : 'Sign in to buy') + '</button>';
  } else if (p.freeSignup) {
    action = '<button type="button" class="btn small" data-shop-claim="' + esc(p.id) + '">Claim free drill</button>';
  } else if (!p.paymentReady) {
    action = '<button type="button" class="btn dark small" disabled>Payment setup coming soon</button>';
  } else {
    action = '<button type="button" class="btn small" data-shop-buy="' + esc(p.id) + '">' + (TEST_SITE ? 'Use free on test site' : 'Buy: ' + price) + '</button>';
  }
  if (p.category === 'puzzle-book' || p.category === 'puzzle-book-bundle') {
    const PUZZLE_ART = {
      'puzzle-carnival': ['carnival', 'Carnival', '2'],
      'puzzle-space-station': ['space', 'Space Station', '3'],
      'puzzle-explorers-island': ['island', "Explorer's Island", '5'],
      'puzzle-detective-agency': ['detective', 'Detective Agency', '7'],
      'puzzle-dragon-kingdom': ['dragon', 'Dragon Kingdom', '11'],
      'puzzle-inventors-lab': ['inventor', "Inventor's Lab", '13'],
      'puzzle-grades-3-5-trilogy': ['trilogy', 'Puzzle Trilogy', '60'],
      'puzzle-grades-6-8-trilogy': ['trilogy', 'Puzzle Trilogy', '60'],
    };
    const art = PUZZLE_ART[p.id] || ['bundle', 'Puzzle book', '2'];
    const isTrilogy = p.category === 'puzzle-book-bundle';
    const bookLabel = isTrilogy ? 'Books 1 to 3' : (/Book \d/.test(p.title) ? p.title.match(/Book \d/)[0] : '');
    const prep = p.level === 'Grades 7 to 8'
      ? 'Prepares for AMC 8, AMC 10, and early AIME thinking.'
      : 'Builds problem solving for AMC 8 and MATHCOUNTS.';
    return '<article class="div-tile mock-card drill-card puzzle-card puzzle-' + art[0] + (isTrilogy ? ' puzzle-trilogy-card' : '') + '" data-product-id="' + esc(p.id) + '">'
      + '<div class="drill-art"><span class="puzzle-prime"><span class="drill-symbol puzzle-symbol" aria-hidden="true">' + art[2] + '</span><small>' + (isTrilogy ? '60 puzzles' : 'Prime ' + art[2]) + '</small></span>' + '<span class="drill-level-seal">' + esc(p.level || '') + (bookLabel ? ' · ' + bookLabel : '') + '</span></div>'
      + '<div class="drill-card-body"><span class="drill-subject">' + esc(art[1]) + '</span><h3>' + esc(p.title) + '</h3>'
      + '<p class="drill-topics">' + esc(p.description || '') + '</p>'
      + '<ul class="compact-list puzzle-prep"><li>' + prep + '</li>' + (isTrilogy ? '<li>Save $9.98. Duplicate owned book: 120 XP back.</li>' : '') + '</ul>'
      + '<div class="drill-facts"><span class="drill-fact">' + esc(p.level || '') + '</span><span class="drill-fact">' + (isTrilogy ? '3 books · 60 puzzles' : '20 puzzles') + '</span><span class="drill-fact">Interactive on site</span><span class="drill-fact">Lifetime portal access</span><span class="drill-fact">No download</span><span class="drill-fact">Hints + stars</span></div>'
      + (p.owned ? '<div class="drill-owned">' + (TEST_SITE ? 'Free and unlocked on this test site.' : isTrilogy ? 'You own this puzzle trilogy.' : 'You own this puzzle book.') + '</div>' : '')
      + '<div class="mock-price">' + price + '</div>'
      + '<div class="mock-action">' + (p.owned || isTrilogy ? action : '<a class="btn ghost small" href="/puzzle-book.html?book=' + esc(p.id) + '">Try Puzzle 1 free</a> ' + action) + '</div></div></article>';
  }
  const DRILL_RANGES = {
    'drill-amc8-number-theory-v2': 'Easy Q1-10 · Medium Q11-30 · Hard Q31-50',
    'drill-amc8-counting-probability': 'Easy Q1-10 · Medium Q11-25 · Hard Q26-50',
    'drill-amc8-algebra': 'Easy Q1-10 · Medium Q11-41 · Hard Q42-50',
    'drill-amc8-geometry-v2': 'Easy Q1-10 · Medium Q11-36 · Hard Q37-50',
    'drill-amc10-number-theory': 'Easy Q1-10 · Medium Q11-42 · Hard Q43-50',
    'drill-amc10-counting-probability': 'Easy Q1-10 · Medium Q11-33 · Hard Q34-50',
    'drill-amc10-algebra': 'Easy Q1-11 · Medium Q12-42 · Hard Q43-50',
    'drill-amc10-geometry-v2': 'Easy Q1-14 · Medium Q15-41 · Hard Q42-50'
  };
  const art = drillArtFor(p.id, p.category, p.level, p.freeSignup);
  const isBundle = art.isBundle;
  const subject = art.subject;
  const levelClass = art.levelClass;
  return '<article class="div-tile mock-card drill-card drill-' + subject[0] + ' ' + levelClass + (isBundle ? ' drill-bundle-card' : '') + (p.freeSignup ? ' free-pack-card' : '') + '" data-product-id="' + esc(p.id) + '">' + (p.freeSignup ? '<div class="free-pack-badge">One free pack with signup</div>' : '')
    + '<div class="drill-art" aria-hidden="true"><span class="drill-symbol">' + subject[2] + '</span><span class="drill-level-seal">' + esc(p.level || 'Drill') + (isBundle ? ' bundle' : '') + '</span></div>'
    + '<div class="drill-card-body"><span class="drill-subject">' + subject[1] + '</span><h3>' + esc(p.title) + '</h3>'
    + '<p class="drill-topics">' + esc(p.description || '') + '</p>'
    + '<div class="drill-facts"><span class="drill-fact">' + (p.freeSignup ? 'AMC 8 + AMC 10' : p.level === 'AMC 10' ? 'Division 2, grades 7 to 8' : 'Division 1, grades 4 to 6') + '</span><span class="drill-fact">' + (p.freeSignup ? '40 problems' : isBundle ? '4 packs · 200 problems' : '50 problems') + '</span><span class="drill-fact">' + (p.freeSignup ? 'Warm-up to challenge' : DRILL_RANGES[p.id] || 'Easy to hard') + '</span><span class="drill-fact">Interactive on site</span><span class="drill-fact">Hints + stars + confetti</span><span class="drill-fact">No download</span></div>'
    + (p.owned ? '<div class="drill-owned">' + (TEST_SITE ? 'Free and unlocked on this test site.' : p.freeSignup ? 'Free drill claimed.' : isBundle ? 'You own this bundle.' : 'You own this pack.') + '</div>' : '')
    + '<div class="mock-price">' + price + '</div>'
    + '<div class="mock-action">' + (p.owned || isBundle ? action : '<a class="btn ghost small" href="/drill-pack.html?pack=' + esc(p.id) + '">Try Problem 1 free</a> ' + action) + '</div></div></article>';
}

function renderShop(data) {
  const grid = $('#shop-grid');
  if (!grid) return;
  {
    state.shopCatalog = data;
    const products = (data && data.products) || [];
    if (!products.length) {
      grid.innerHTML = '<p class="muted">The shop is not available yet, check back soon.</p>';
      return;
    }
    const loggedIn = !!(state.portalStudent);
    grid.innerHTML = '';
    const groups = [
      ['One free pack with signup', (p) => p.category === 'free-drill'],
      [TEST_SITE ? 'AMC 8 level drills for Division 1, grades 4 to 6 · Free on test site' : 'AMC 8 level drills for Division 1, grades 4 to 6 · $4.99 each, or all 4 for $16.99', (p) => (p.category === 'drill' || p.category === 'drill-bundle') && p.level === 'AMC 8'],
      [TEST_SITE ? 'AMC 10 level drills for Division 2, grades 7 to 8 · Free on test site' : 'AMC 10 level drills for Division 2, grades 7 to 8 · $4.99 each, or all 4 for $16.99', (p) => (p.category === 'drill' || p.category === 'drill-bundle') && p.level === 'AMC 10'],
      [TEST_SITE ? 'Posters · Free on test site' : 'Posters · $2.99 each', (p) => p.category === 'poster'],
    ];
    groups.forEach(([heading, match]) => {
      const list = products.filter(match);
      if (!list.length) return;
      const group = document.createElement('div');
      group.className = 'shop-grade';
      group.innerHTML = '<h3>' + esc(heading) + '</h3><div class="div-grid">' + list.map((p) => shopCardHtml(p, loggedIn)).join('') + '</div>';
      grid.appendChild(group);
    });
    const puzzleGrid = $('#puzzle-grid');
    if (puzzleGrid) {
      puzzleGrid.innerHTML = '';
      [['Grades 4 to 6 puzzle books · $14.99 each or trilogy $34.99', 'Grades 4 to 6'],
       ['Grades 7 to 8 puzzle books · $14.99 each or trilogy $34.99', 'Grades 7 to 8']].forEach(([heading, level]) => {
        const list = products.filter((p) => (p.category === 'puzzle-book' || p.category === 'puzzle-book-bundle') && p.level === level);
        if (!list.length) return;
        const group = document.createElement('div');
        group.className = 'shop-grade';
        group.innerHTML = '<h3>' + esc(TEST_SITE ? heading.replace('$14.99 each or trilogy $34.99', 'Free on test site') : heading) + '</h3><div class="div-grid">' + list.map((p) => shopCardHtml(p, loggedIn)).join('') + '</div>';
        puzzleGrid.appendChild(group);
      });
      $$('[data-shop-buy]', puzzleGrid).forEach((btn) => btn.addEventListener('click', () => handleShopBuy(btn.getAttribute('data-shop-buy'), btn)));
      $$('[data-shop-signin]', puzzleGrid).forEach((btn) => btn.addEventListener('click', goToSignIn));
    }
    const wantedPack = new URLSearchParams(window.location.search).get('pack');
    if (wantedPack) { const card = grid.querySelector('[data-product-id="' + CSS.escape(wantedPack) + '"]'); if (card) { card.style.outline = '3px solid var(--lime)'; card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
    $$('[data-shop-buy]', grid).forEach((btn) => btn.addEventListener('click', () => handleShopBuy(btn.getAttribute('data-shop-buy'), btn)));
    $$('[data-shop-claim]', grid).forEach((btn) => btn.addEventListener('click', () => handleShopClaim(btn.getAttribute('data-shop-claim'), btn)));
    $$('[data-shop-signin]', grid).forEach((btn) => btn.addEventListener('click', goToSignIn));
  }
}
async function loadShop(force) {
  const grid = $('#shop-grid');
  if (!grid) return;
  if (catalogInFlight.shop && !force) return catalogInFlight.shop;
  if (!grid.querySelector('[data-product-id]')) renderShop(fallbackShopCatalog());
  catalogInFlight.shop = (async () => {
    try {
      const { data } = await api('/api/shop', { timeoutMs: 6000 });
      if (!data || !data.ok || !(data.products || []).length) throw new Error('shop');
      renderShop(data);
    } catch (e) {
      if (!grid.querySelector('[data-product-id]')) renderShop(fallbackShopCatalog());
      clearCatalogRetry(grid); grid.insertAdjacentHTML('afterbegin', catalogRetryHtml('shop', 'drill packs'));
      bindCatalogRetry(grid, 'shop', loadShop);
    } finally { delete catalogInFlight.shop; }
  })();
  return catalogInFlight.shop;
}

async function handleShopBuy(id, btn) {
  const note = $('#shop-note');
  const attempt = beginCheckoutAttempt('drill:' + id, btn);
  if (!attempt) return;
  if (note) note.classList.add('hidden');
  try {
    const { data } = await api('/api/shop/' + encodeURIComponent(id) + '/buy', { method: 'POST', body: JSON.stringify({}) });
    if (!checkoutAttemptCurrent(attempt)) return;
    if (data && data.owned) { finishCheckoutAttempt(attempt); await loadShop(true); await loadMyShop(); return; }
    if (data && data.redirectUrl) { navigateToCheckout(attempt, data.redirectUrl); return; }
    if (note) {
      note.textContent = (data && data.error) || 'Payment setup is coming soon, shop purchases are not open yet. Check back shortly.';
      note.classList.remove('hidden');
    }
  } catch (e) {
    if (checkoutAttemptCurrent(attempt) && note) {
      note.textContent = 'Could not reach the server. Please try again.';
      note.classList.remove('hidden');
    }
  } finally {
    if (!attempt.navigating) finishCheckoutAttempt(attempt);
  }
}


async function handleShopClaim(id, btn) {
  const note = $('#shop-note');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Claiming…';
  if (note) note.classList.add('hidden');
  try {
    const { data } = await api('/api/shop/' + encodeURIComponent(id) + '/claim', { method: 'POST', body: JSON.stringify({}) });
    if (data && data.owned) { await loadShop(true); await loadMyShop(); return; }
    throw new Error((data && data.error) || 'claim');
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Claim free drill';
    if (note) {
      note.textContent = 'Could not claim the free drill. Please try again.';
      note.classList.remove('hidden');
    }
  }
}

async function loadMyShop() {
  const list = $('#my-shop-list');
  const panel = $('#portal-shop');
  if (!panel || !list) return;
  if (!state.portalStudent) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  try {
    const [{ data }, shopResult] = await Promise.all([
      api('/api/shop/mine'),
      api('/api/shop', { timeoutMs: 6000 }).catch(() => ({ data: null })),
    ]);
    const products = (data && data.products) || [];
    const freeDrill = ((shopResult.data && shopResult.data.products) || []).find((p) => p.freeSignup);
    list.innerHTML = '';
    if (freeDrill && !products.some((p) => p.id === freeDrill.id)) {
      const row = document.createElement('div');
      row.className = 'mock-owned-row portal-drill-row';
      row.innerHTML = drillBannerHtml(freeDrill) + '<div><strong>' + esc(freeDrill.title) + '</strong><div class="muted small">Free with signup. 40 interactive problems, hints, stars, and worked solutions. Interactive on site only. No download.</div></div>'
        + '<div><button type="button" class="btn small" data-portal-shop-claim="' + esc(freeDrill.id) + '">Claim free drill</button></div>';
      list.appendChild(row);
      const btn = row.querySelector('[data-portal-shop-claim]');
      if (btn) btn.addEventListener('click', () => handleShopClaim(freeDrill.id, btn));
    }
    if (!products.length && !freeDrill) {
      list.innerHTML = '<p class="muted">You have not bought anything from the shop yet.</p>';
      return;
    }
    products.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'mock-owned-row';
      const links = (p.category === 'puzzle-book' || p.category === 'puzzle-book-bundle')
        ? (p.category === 'puzzle-book-bundle' ? (p.bundleProductIds || []) : [p.id]).map((bid, i) => '<a class="btn small" href="/puzzle-book.html?book=' + esc(bid) + '">Play Book ' + (i + 1) + '</a>').join(' ')
        : (p.category === 'drill' || p.category === 'free-drill' || p.category === 'drill-bundle')
          ? (p.category === 'drill-bundle' ? (p.bundleProductIds || []) : [p.id]).map(drillPlayLink).join(' ')
          : (p.files || []).map((f) => '<a class="btn small" href="/api/shop/' + esc(p.id) + '/download?file=' + esc(f.key) + '">Download: ' + esc(f.label) + '</a>').join(' ');
      const isDrillProduct = ['drill','free-drill','drill-bundle'].includes(p.category);
      if (isDrillProduct) row.className = 'mock-owned-row portal-drill-row';
      row.innerHTML = (isDrillProduct ? drillBannerHtml(p) : '') + '<div><strong>' + esc(p.title) + '</strong></div><div class="portal-drill-actions">' + links + '</div>';
      list.appendChild(row);
    });
  } catch (e) {
    list.innerHTML = '<p class="muted">Could not load your shop items.</p>';
  }
}

/* A Take test tap on the Shop page saves the mock id, then sends the
   student to the portal. The chooser opens there once the student is
   known. Keep the saved id until the chooser is actually shown: an
   early tap (before the session check finishes) or a slow/failed
   mock list must not lose it, or the portal opens with no chooser
   and the mock never starts. */
function consumePendingMockMode() {
  if (!state.portalStudent || !document.getElementById('portal-mock-test')) return;
  if (state.mockTest && !state.mockSubmitted) return;
  try {
    const pendingId = window.sessionStorage.getItem('ptm-pending-mock-mode');
    if (pendingId) {
      window.sessionStorage.removeItem('ptm-pending-mock-mode');
      if (readTestBackup('mock', pendingId)) { startMockTest(pendingId, { resume: true }); return; }
      showMockModeChoice(pendingId);
      return;
    }
  } catch (e) { /* ignore */ }
  // A list re-render must not leave an open choice hidden.
  if (state.pendingMockModeId) {
    const choice = $('#mock-mode-choice');
    if (choice && choice.classList.contains('hidden')) showMockModeChoice(state.pendingMockModeId);
  }
}

async function loadMyMocks() {
  const list = $('#my-mocks-list');
  const panel = $('#portal-mocks');
  if (!panel || !list) return;
  if (!state.portalStudent) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  try {
    const { data } = await api('/api/mock-tests/mine');
    const tests = (data && data.tests) || [];
    state.myMocks = tests;
    const bundleExpiries = {};
    ((data && data.bundles) || []).forEach((b) => {
      const exp = b.bundleExpiresAt || b.expiresAt;
      if (b.id && exp) bundleExpiries[b.id] = exp;
    });
    if (!tests.length) {
      list.innerHTML = TEST_SITE ? '<p class="muted">Mock tests are free and unlocked on this test site. Browse the shop below to take one anytime.</p>' : '<p class="muted">You have not bought any mock tests yet. Browse the shop below, $2.99 each, or $25 per division\'s 10 tests.</p>';
      consumePendingMockMode();
      return;
    }
    list.innerHTML = '';
    const ownedBundles = TEST_SITE ? [] : ((data && data.bundles) || []).filter((b) => (b.owned == null || b.owned) && (b.bundleExpiresAt || b.expiresAt));
    if (ownedBundles.length) {
      const bundleNote = document.createElement('p');
      bundleNote.className = 'muted small';
      bundleNote.innerHTML = ownedBundles.map((b) => esc(b.title || b.id || 'Bundle') + (b.versionLabel ? ' · ' + esc(b.versionLabel) : '') + ': bundle access until ' + esc(fmtAccessDate(b.bundleExpiresAt || b.expiresAt))).join('<br>');
      list.appendChild(bundleNote);
    }
    tests.forEach((t) => {
      const row = document.createElement('div');
      row.className = 'mock-owned-row';
      const last = t.lastScore != null ? ('Last score: <strong>' + formatPoints(t.lastScore) + ' points / 150</strong>') : 'Not taken yet';
      const expiry = mockExpiryText(t, bundleExpiries);
      const vLabel = t.versionLabel ? esc(t.versionLabel) : '';
      const history = (t.history || []);
      const histHtml = history.length
        ? '<details class="mock-attempts"><summary>Past attempts (' + history.length + ')</summary><ul>'
          + history.map((a) => {
              const d = a.submittedAt ? new Date(String(a.submittedAt).replace(' ', 'T')) : null;
              const when = (d && !isNaN(d)) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : (a.submittedAt || '');
              const reviewBtn = a.id != null
                ? ' <button type="button" class="btn dark small attempt-review-btn" data-mock-id="' + esc(t.id) + '" data-attempt-id="' + esc(a.id) + '">Review answers</button>'
                : '';
              // Detailed score report for this attempt: included with
              // the mock test, so owned renders a link and anything
              // else renders nothing (never a buy button for mocks).
              const reportBtn = (a.reportKey && a.reportOwned)
                ? ' <a class="btn small" href="/score-report.html?report=' + encodeURIComponent(a.reportKey) + '">Score report</a>'
                : '';
              return '<li class="attempt-row"><span>' + esc(when) + ' · <strong>' + formatPoints(a.score) + ' points / 150</strong> · ' + (a.timingMode === 'untimed' ? 'Untimed' : 'Timed') + ' · ' + fmtMMSS(a.elapsedSeconds || 0) + '</span>' + reviewBtn + reportBtn + '<div class="attempt-review" hidden></div></li>';
            }).join('')
          + '</ul></details>'
        : '';
      const inProgress = readTestBackup('mock', t.id);
      row.innerHTML = '<div><strong>' + esc(t.title) + '</strong><div class="muted small">' + last + ' · ' + t.attempts + ' attempt' + (t.attempts === 1 ? '' : 's') + (vLabel ? ' · ' + vLabel : '') + (expiry ? ' · <span class="mock-expiry">' + esc(expiry) + '</span>' : '') + '</div>' + histHtml + '</div>'
        + '<button type="button" class="btn small" data-mock-start="' + esc(t.id) + '"' + (inProgress ? ' data-mock-resume="1"' : '') + '>' + (inProgress ? 'Resume' : (t.attempts ? 'Retake' : 'Take test')) + '</button>';
      list.appendChild(row);
    });
    $$('[data-mock-start]', list).forEach((btn) => btn.addEventListener('click', () => startMockTest(btn.getAttribute('data-mock-start'), btn.getAttribute('data-mock-resume') ? { resume: true } : undefined)));
    $$('.attempt-review-btn', list).forEach((btn) => btn.addEventListener('click', () => toggleAttemptReview(btn)));
    $$('[data-report-buy]', list).forEach((btn) => btn.addEventListener('click', () => handleReportBuy(btn.getAttribute('data-report-buy'), btn)));
  } catch (e) {
    list.innerHTML = '<p class="muted">Could not load your mock tests.</p>';
  }
  updateResumeButtons();
  consumePendingMockMode();
}

/* ----- mock attempt review (one question: prompt, options with your
   answer and the correct answer marked, and the working). Shared by the
   result page and by past-attempt review. ----- */

/* Working diagrams (Dec 9, 2026, family review item G): a geometry
   working can carry an SVG diagram in r.workingDiagram. It is rendered
   as HTML next to the working text, but only after a strict check that
   the value is really one SVG element: it must start with <svg and end
   with </svg>, and must not contain a script tag, a javascript: URL,
   or an event-handler attribute. Anything else renders nothing, so a
   bad value can never inject code. */
function workingDiagramHtml(value) {
  if (typeof value !== 'string') return '';
  const svg = value.trim();
  if (!svg.startsWith('<svg') || !svg.endsWith('</svg>')) return '';
  const lower = svg.toLowerCase();
  if (lower.includes('<script') || lower.includes('javascript:') || / on\w+\s*=/.test(lower)) return '';
  // The real diagrams use only shapes and text (rect, line, polyline,
  // circle, text, polygon, path, ellipse). Anything that can load
  // outside content or run code stays out.
  if (/<(iframe|foreignobject|object|embed|link|meta|form|input|audio|video|image|animate|set|use|a|style)[\s/>]/.test(lower)) return '';
  return '<div class="review-working-diagram">' + svg + '</div>';
}

function workingHtml(value) {
  const text = String(value || '').trim();
  if (!/^1\.\s/.test(text)) return mathifyHtml(text);
  const steps = text.split(/\s+(?=\d+\.\s+[A-Z(])/).map((step) => step.replace(/^\d+\.\s+/, '').trim()).filter(Boolean);
  if (steps.length < 2) return mathifyHtml(text);
  return '<ol class="working-steps">' + steps.map((step) => '<li>' + mathifyHtml(step) + '</li>').join('') + '</ol>';
}

function reviewItemHtml(r) {
  // The result page sends a correct flag; the past-attempt endpoint sends
  // only yourAnswer and correctAnswer, so derive it when the flag is absent.
  const isCorrect = r.correct != null ? !!r.correct : (r.yourAnswer != null && r.yourAnswer === r.correctAnswer);
  const verdict = isCorrect ? 'Correct' : (r.yourAnswer == null ? 'Blank (+1 point)' : 'Incorrect');
  const cls = 'review-item ' + (isCorrect ? 'correct' : (r.yourAnswer == null ? 'unanswered' : 'wrong'));
  const missedTag = isCorrect ? '' : ' <span class="review-tag missed">Missed</span>';
  const optsHtml = (r.options || []).map((o, i) => {
    const isCorrect = o === r.correctAnswer;
    const isYours = o === r.yourAnswer;
    let optCls = 'review-opt';
    if (isCorrect) optCls += ' is-correct';
    else if (isYours) optCls += ' is-yours';
    let tag = '';
    if (isCorrect && isYours) tag = ' <span class="review-tag">Your answer · Correct</span>';
    else if (isCorrect) tag = ' <span class="review-tag">Correct answer</span>';
    else if (isYours) tag = ' <span class="review-tag yours">Your answer</span>';
    return '<div class="' + optCls + '"><span class="opt-key">' + choiceLabel(i) + '</span>' + mathifyHtml(o) + tag + '</div>';
  }).join('');
  const topicTag = r.topic ? ' <span class="review-tag q-topic-tag">' + esc(r.topic) + '</span>' : '';
  // The student's own scratch work for this question, saved during
  // the test. Only shown when the student drew something.
  const scratchHtml = r.scratch
    ? '<div class="review-scratch"><strong>Your scratch work:</strong><img src="' + esc(r.scratch) + '" alt="Your scratch work for Question ' + esc(r.number) + '"></div>'
    : '';
  return '<div class="' + cls + '"><div class="review-head"><strong>Question ' + esc(r.number) + '</strong>' + topicTag + ' <span class="review-verdict">' + verdict + missedTag + '</span></div>'
    + '<div class="review-prompt">' + formatProblemHtml(r.prompt) + '</div>'
    + (r.diagram ? '<div class="q-diagram"><img src="' + esc(r.diagram) + '" alt="Figure for this question"></div>' : '')
    + optsHtml
    + (r.working ? '<div class="review-working"><strong>How it works:</strong> ' + workingHtml(r.working) + '</div>' : '')
    + workingDiagramHtml(r.workingDiagram)
    + (r.hint ? '<div class="review-hint"><strong>Hint:</strong> ' + mathifyHtml(r.hint) + '</div>' : '')
    + scratchHtml
    + '</div>';
}

/* Inline review for one past attempt, fetched from
   GET /api/mock-tests/:id/attempts/:attemptId. Question order is kept;
   missed questions are marked in place and listed at the top. */
function renderAttemptReview(data) {
  const problems = (data.problems || []).slice();
  const missed = problems.filter((p) => p.yourAnswer !== p.correctAnswer).map((p) => p.number);
  let html = '';
  const attempt = data.attempt || {};
  if (attempt.submittedAt || attempt.score != null) {
    const d = attempt.submittedAt ? new Date(String(attempt.submittedAt).replace(' ', 'T')) : null;
    const when = (d && !isNaN(d)) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : esc(attempt.submittedAt || '');
    html += '<p class="muted small">Attempt on ' + esc(when)
      + (attempt.score != null ? ' · Score <strong>' + formatPoints(attempt.score) + ' points / 150</strong>' : '')
      + (attempt.timingMode ? ' · ' + (attempt.timingMode === 'untimed' ? 'Untimed' : 'Timed') : '')
      + (attempt.elapsedSeconds != null ? ' · ' + fmtMMSS(attempt.elapsedSeconds) : '') + '</p>';
  }
  if (!problems.length) return html + '<p class="muted small">No questions in this review.</p>';
  if (missed.length) {
    html += '<p class="review-missed-line">You missed question' + (missed.length === 1 ? '' : 's') + ' ' + missed.join(', ') + '.</p>';
  } else {
    html += '<p class="review-missed-line all-correct">You got every question right.</p>';
  }
  return html + problems.map(reviewItemHtml).join('');
}

async function toggleAttemptReview(btn) {
  const row = btn.closest('li');
  const box = row ? $('.attempt-review', row) : null;
  if (!box) return;
  if (!box.hidden) {
    box.hidden = true;
    box.innerHTML = '';
    btn.textContent = 'Review answers';
    return;
  }
  const mockId = btn.getAttribute('data-mock-id');
  const attemptId = btn.getAttribute('data-attempt-id');
  if (!mockId || !attemptId) return;
  btn.disabled = true;
  btn.textContent = 'Loading…';
  box.hidden = false;
  box.innerHTML = '<p class="muted small">Loading review…</p>';
  try {
    const { data } = await api('/api/mock-tests/' + encodeURIComponent(mockId) + '/attempts/' + encodeURIComponent(attemptId));
    if (!data || !data.ok || !Array.isArray(data.problems)) {
      box.innerHTML = '<p class="muted small">Could not load this review. Please try again.</p>';
    } else {
      box.innerHTML = renderAttemptReview(data);
      renderMathIn(box);
    }
  } catch (e) {
    box.innerHTML = '<p class="muted small">Could not load this review. Please try again.</p>';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Hide review';
  }
}

/* ----- timed or untimed choice before a fresh mock attempt ----- */
function showMockModeChoice(id) {
  state.pendingMockModeId = id;
  const title = mockTitleFor(id);
  const titleEl = $('#mock-mode-test-title');
  if (titleEl) titleEl.textContent = title || 'this mock test';
  const choice = $('#mock-mode-choice');
  if (choice) {
    // Portal panels create stacking contexts below the sticky header,
    // which covered the top of the modal on phone. Live on body.
    if (choice.parentNode !== document.body) document.body.appendChild(choice);
    choice.classList.remove('hidden');
    const timedBtn = $('#mock-mode-timed-btn');
    if (timedBtn) timedBtn.focus({ preventScroll: true });
  }
}
function hideMockModeChoice() {
  state.pendingMockModeId = null;
  const choice = $('#mock-mode-choice');
  if (choice) choice.classList.add('hidden');
}
function chooseMockMode(timingMode) {
  const id = state.pendingMockModeId;
  hideMockModeChoice();
  if (id) startMockTest(id, { timingMode: timingMode === 'untimed' ? 'untimed' : 'timed' });
}

/* ----- mock test run (practice: no anti-cheat, answers shown after) ----- */
function stopMockTimer() {
  if (state.mockTimerId) { clearInterval(state.mockTimerId); state.mockTimerId = null; }
}

async function startMockTest(id, opts) {
  opts = opts || {};
  /* Mock cards render on the Shop page from the instant fallback
     catalog, before the session check finishes, so a fast Take test
     tap can land while state.portalStudent is still unknown. Save
     the pending mock before any redirect, or the portal opens with
     no chooser and the mock never starts. */
  if (!state.portalStudent || !document.getElementById('portal-mock-test')) {
    try { window.sessionStorage.setItem('ptm-pending-mock-mode', String(id)); } catch (e) { /* ignore */ }
    window.location.href = '/portal.html';
    return;
  }
  /* An attempt already in progress resumes in its original mode,
     from shop cards too, not only from the portal list. */
  if (!opts.resume && opts.timingMode !== 'timed' && opts.timingMode !== 'untimed' && readTestBackup('mock', id)) {
    opts = { resume: true };
  }
  if (!opts.resume && opts.timingMode !== 'timed' && opts.timingMode !== 'untimed') {
    showMockModeChoice(id);
    return;
  }
  const expiredNote = $('#mock-expired-notice');
  if (expiredNote) expiredNote.classList.add('hidden');
  const backup = readTestBackup('mock', id);
  const resumeUntimed = !!(opts.resume && backup && backup.timingMode === 'untimed');
  if (opts.timingMode === 'untimed' || resumeUntimed) {
    // Untimed full screen is optional: never auto-enter, and leave it
    // if a finished timed attempt left the page in full screen.
    fullscreenTest.optional = true;
    if (fullscreenElementNow()) exitTestFullscreen();
  } else if (!opts.autoResume) {
    primeTestFullscreen('mock');
  }
  try {
    const { status, data } = await api('/api/mock-tests/' + encodeURIComponent(id) + '/start', {
      method: 'POST',
      body: JSON.stringify({ timingMode: opts.timingMode === 'untimed' ? 'untimed' : 'timed', resumeOnly: !!opts.autoResume }),
    });
    if (status === 403 && data && data.error === 'access-expired') {
      const date = data.expiresAt ? fmtAccessDate(data.expiresAt) : '';
      const buyUrl = (data.buyUrl && String(data.buyUrl)) || '#mock-tests';
      if (expiredNote) {
        expiredNote.innerHTML = TEST_SITE ? 'This mock test is free and unlocked on the test site. Please try again.' : 'Your access to this mock test ended' + (date ? ' on ' + esc(date) : '') + '. Buy it again to keep practicing. <a href="' + esc(buyUrl) + '">Buy again</a>';
        expiredNote.classList.remove('hidden');
      }
      cancelPendingTestFullscreen('mock');
      portalShowRules();
      $('#portal-mocks').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (data && data.review) { showMockResult(data); return; }
    if (!data || !data.problems || !data.problems.length) {
      cancelPendingTestFullscreen('mock');
      if (opts.autoResume) { portalShowRules(); return; }
      window.alert('The mock test could not be loaded. Please try again.');
      return;
    }
    beginMockTest(data, opts);
  } catch (e) {
    cancelPendingTestFullscreen('mock');
    if (opts.autoResume) { portalShowRules(); return; }
    window.alert('Could not reach the server. Please try again.');
  }
}

function beginMockTest(data, opts) {
  const backup = readTestBackup('mock', data.mockTestId);
  const sameSession = !!(backup && backup.sessionId === data.sessionId);
  const timingMode = data.timingMode === 'untimed' ? 'untimed' : 'timed';
  state.mockTest = {
    mockTestId: data.mockTestId,
    sessionId: data.sessionId,
    title: data.title,
    timingMode,
    startedAt: data.startedAt ? new Date(data.startedAt).getTime() : Date.now(),
    problems: data.problems.slice(),
    endsAt: timingMode === 'timed'
      ? (data.endsAt ? new Date(data.endsAt).getTime() : Date.now() + (data.remainingSeconds || 1800) * 1000)
      : null,
    answers: data.answers || {},
  };
  // Flags: the server wins on conflict, the local backup fills keys the
  // server does not have yet.
  state.mockFlags = {};
  // Hints start closed on every (re)start of a mock test.
  state.mockHintsShown = {};
  const serverFlags = (data.flags && typeof data.flags === 'object') ? data.flags : {};
  Object.keys(serverFlags).forEach((k) => { if (serverFlags[k] === true) state.mockFlags[k] = true; });
  if (sameSession && backup.flags) {
    Object.keys(backup.flags).forEach((k) => {
      if (backup.flags[k] === true && serverFlags[k] == null) state.mockFlags[k] = true;
    });
  }
  syncClock(data.serverNow);
  initProblemTimes('mock', data.problemTimes, sameSession ? backup : null);
  state.mockTestIndex = sameSession
    ? Math.max(0, Math.min(Number(backup.questionIndex) || 0, state.mockTest.problems.length - 1))
    : 0;
  state.mockSubmitted = false;
  ensureWatermark('mock', data);
  $('#mock-submit-confirm').classList.add('hidden');
  $('#mock-submit-test-btn').classList.remove('hidden');
  $('#portal-rules').classList.add('hidden');
  $('#portal-test').classList.add('hidden');
  $('#portal-result').classList.add('hidden');
  $('#portal-mocks').classList.add('hidden');
  $('#portal-mock-result').classList.add('hidden');
  $('#portal-mock-test').classList.remove('hidden');
  $('#portal-main').classList.remove('hidden');
  $('#portal-login').classList.add('hidden');
  renderScratchUploadBanner();
  renderMockNav();
  renderMockQuestion();
  updateMockAnsweredCount();
  problemTiming.mock.lastMs = Date.now();
  startProblemTiming('mock');
  startMockTimer();
  startMockHeartbeat();
  seedScratchCache('mock', data.scratch, data.sessionId);
  setupScratchpad('mock');
  restoreScratchpad('mock');
  mergeBackupAfterStart('mock');
  // Record the in-progress attempt right away, even before any answer,
  // so Take test resumes it instead of asking timed or untimed again.
  writeTestBackup('mock');
  const modeNotice = $('#mock-mode-notice');
  if (modeNotice) {
    modeNotice.innerHTML = timingMode === 'untimed'
      ? '<strong>Untimed practice.</strong> No prizes and no countdown. Scoring matches the contest: correct +5 points on questions 1 to 5, +10 on questions 6 to 10, +15 on questions 11 to 15, blank +1 point, wrong -2.5 points on questions 1 to 5, -5 points on questions 6 to 10, and -7.5 points on questions 11 to 15, maximum 150. Elapsed time counts up and stays pinned at the top. Full screen is optional. Your score and the correct answers are shown when you submit.'
      : '<strong>Timed practice: 30 minutes.</strong> No prizes, but scoring matches the contest: correct +5 points on questions 1 to 5, +10 on questions 6 to 10, +15 on questions 11 to 15, blank +1 point, wrong -2.5 points on questions 1 to 5, -5 points on questions 6 to 10, and -7.5 points on questions 11 to 15, maximum 150. The mock opens in full screen when your browser allows it, the countdown stays pinned at the top, and exiting full screen shows a warning. Your score and the correct answers are shown when you submit.';
  }
  if (timingMode === 'untimed' && fullscreenElementNow()) exitTestFullscreen();
  activateTestFullscreen('mock', { optional: timingMode === 'untimed', autoResume: !!(opts && opts.autoResume) });
  window.scrollTo(0, 0);
}

function startMockTimer() {
  stopMockTimer();
  function tick() {
    if (!state.mockTest || state.mockSubmitted) return;
    const timer = $('#mock-timer');
    const label = $('#mock-timer-label');
    if (state.mockTest.timingMode === 'untimed') {
      const elapsed = Math.max(0, Math.floor(((Date.now() + (state.clockOffset || 0)) - state.mockTest.startedAt) / 1000));
      if (label) label.textContent = 'Elapsed time';
      timer.textContent = fmtMMSS(elapsed);
      timer.setAttribute('aria-label', 'Elapsed time, untimed practice');
      timer.classList.remove('low');
      return;
    }
    const remaining = remainingSeconds(state.mockTest.endsAt);
    if (label) label.textContent = 'Time remaining';
    timer.textContent = fmtMMSS(remaining);
    timer.setAttribute('aria-label', 'Time remaining');
    timer.classList.toggle('low', remaining <= 300);
    if (remaining <= 0) submitMockTest(true);
  }
  tick();
  state.mockTimerId = setInterval(tick, 1000);
}

function renderMockNav() {
  const nav = $('#mock-nav');
  nav.innerHTML = '';
  state.mockTest.problems.forEach((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nav-btn';
    b.textContent = String(p.number);
    b.setAttribute('aria-label', 'Question ' + p.number);
    b.addEventListener('click', () => { state.mockTestIndex = i; renderMockQuestion(); renderMockNav(); });
    nav.appendChild(b);
  });
  updateMockNavState();
}

function updateMockNavState() {
  $$('#mock-nav .nav-btn').forEach((btn, i) => {
    const p = state.mockTest.problems[i];
    const answered = !!(p && state.mockTest.answers[p.id] != null);
    const flagged = !!(p && state.mockFlags[p.id]);
    btn.classList.toggle('answered', answered);
    btn.classList.toggle('unanswered', !answered);
    btn.classList.toggle('flagged', flagged);
    btn.classList.toggle('current', i === state.mockTestIndex);
  });
}

function updateMockAnsweredCount() {
  if (!state.mockTest) return;
  const n = state.mockTest.problems.filter((p) => state.mockTest.answers[p.id] != null).length;
  $('#mock-answered').textContent = n + ' / ' + state.mockTest.problems.length;
}

/* Hint + topic elements for the mock test question card. The card itself
   lives in portal.html, so these elements are created here once and reused
   across renders; their content is refreshed by renderMockQuestion(). */
function ensureMockHintEls() {
  const card = $('#mock-question-card');
  if (!card) return null;
  let topic = $('#mock-q-topic');
  if (!topic) {
    topic = document.createElement('div');
    topic.className = 'q-topic';
    topic.id = 'mock-q-topic';
    const num = $('#mock-q-num');
    if (num && num.parentNode === card) num.after(topic);
    else card.prepend(topic);
  }
  let btn = $('#mock-hint-btn');
  let hint = $('#mock-q-hint');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ghost small mock-hint-btn';
    btn.id = 'mock-hint-btn';
    btn.addEventListener('click', toggleMockHint);
    card.appendChild(btn);
  }
  if (!hint) {
    hint = document.createElement('div');
    hint.className = 'q-hint';
    hint.id = 'mock-q-hint';
    hint.hidden = true;
    card.appendChild(hint);
  }
  return { topic, btn, hint };
}

function toggleMockHint() {
  const t = state.mockTest;
  if (!t) return;
  const p = t.problems[state.mockTestIndex];
  if (!p || !p.hint) return;
  if (state.mockHintsShown[p.id]) delete state.mockHintsShown[p.id];
  else state.mockHintsShown[p.id] = true;
  syncMockHintEls();
}

/* Reflects state.mockHintsShown for the current question in the hint
   button and hint box. Called from renderMockQuestion() and from the
   toggle handler, so the open/closed state survives re-renders. The
   30-minute timer is untouched: it keeps running while a hint is open. */
function syncMockHintEls() {
  const els = ensureMockHintEls();
  const t = state.mockTest;
  if (!els || !t) return;
  const p = t.problems[state.mockTestIndex];
  if (!p) return;
  if (p.topic) { els.topic.textContent = p.topic; els.topic.hidden = false; }
  else { els.topic.hidden = true; }
  if (!p.hint) { els.btn.hidden = true; els.hint.hidden = true; return; }
  els.btn.hidden = false;
  const shown = !!state.mockHintsShown[p.id];
  els.btn.textContent = shown ? 'Hide hint' : 'Show hint';
  els.btn.setAttribute('aria-expanded', shown ? 'true' : 'false');
  els.hint.innerHTML = '<strong>Hint:</strong> ' + mathifyHtml(p.hint);
  renderMathIn(els.hint);
  els.hint.hidden = !shown;
}

function renderMockQuestion() {
  const p = state.mockTest.problems[state.mockTestIndex];
  if (!p) return;
  noteProblemView('mock', p);
  // Swap the visible scratch pad to this question's own pad.
  scratchSwitchTo('mock');
  $('#mock-q-num').textContent = 'Question ' + p.number + ' of ' + state.mockTest.problems.length;
  const mockPrompt = $('#mock-q-prompt');
  mockPrompt.innerHTML = formatProblemHtml(p.prompt);
  renderMathIn(mockPrompt);
  // Figure for this question, when the problem has one (an image path
  // under /diagrams/). Hidden when the problem has no figure.
  const dg = $('#mock-q-diagram');
  const dgImg = $('#mock-q-diagram-img');
  if (p.diagram) { dgImg.src = p.diagram; dg.hidden = false; } else { dg.hidden = true; dgImg.removeAttribute('src'); }
  const box = $('#mock-q-options');
  box.innerHTML = '';
  (p.options || []).forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opt' + (state.mockTest.answers[p.id] === opt ? ' selected' : '');
    b.innerHTML = '<span class="opt-key">' + choiceLabel(i) + '</span>' + mathifyHtml(opt);
    b.addEventListener('click', () => selectMockOption(p, opt));
    box.appendChild(b);
  });
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn ghost small clear-selection-btn';
  clearBtn.textContent = 'Clear Selection (Leave Blank)';
  clearBtn.addEventListener('click', () => clearMockOption(p));
  box.appendChild(clearBtn);
  renderMathIn(box);
  const blankNote = document.createElement('p');
  blankNote.className = 'blank-answer-note';
  blankNote.textContent = state.mockTest.answers[p.id] == null
    ? 'This question is blank right now, worth +1 point.'
    : 'Clearing this selection leaves the question blank for +1 point.';
  box.appendChild(blankNote);
  $('#mock-prev-q-btn').disabled = state.mockTestIndex === 0;
  $('#mock-next-q-btn').disabled = state.mockTestIndex === state.mockTest.problems.length - 1;
  updateMockNavState();
  syncMockHintEls();
  updateFlagButton('mock');
  persistQuestionIndex('mock');
}

async function selectMockOption(problem, option) {
  state.mockTest.answers[problem.id] = option;
  renderMockQuestion();
  updateMockAnsweredCount();
  saveAnswers('mock');
}

function clearMockOption(problem) {
  state.mockTest.answers[problem.id] = null;
  renderMockQuestion();
  updateMockAnsweredCount();
  saveAnswers('mock');
}

async function submitMockTest(auto) {
  if (!state.mockTest || state.mockSubmitted) return;
  tickProblemTime('mock');
  state.mockSubmitted = true;
  stopProblemTiming('mock', false);
  stopMockTimer();
  // Save the current question's scratch work first, so the last pad
  // drawn on is in the review too. The server copy is kept after
  // submitting; only the local canvas and cache are cleared.
  await flushScratchpad('mock');
  try {
    const { data } = await api('/api/mock-tests/' + encodeURIComponent(state.mockTest.mockTestId) + '/submit', {
      method: 'POST',
      body: JSON.stringify({
        answers: state.mockTest.answers,
        flags: flagsBody(state.mockTest.problems, state.mockFlags),
        problemTimes: problemTimesPayload('mock'),
      }),
    });
    stopMockHeartbeat();
    cancelSave('mock');
    clearLocalScratch('mock');
    clearTestBackup('mock', state.mockTest.mockTestId);
    showMockResult(data);
  } catch (e) {
    state.mockSubmitted = false;
    startProblemTiming('mock');
    if (auto) { /* timer hit zero; retry once after a short delay */
      setTimeout(() => { state.mockSubmitted = false; submitMockTest(true); }, 2000);
    }
  }
}

function showMockResult(data) {
  data = data || {};
  clearActiveTestMarker('mock');
  if (state.mockTest) clearTestBackup('mock', state.mockTest.mockTestId);
  else if (data.mockTestId) clearTestBackup('mock', data.mockTestId);
  finishTestFullscreen('mock');
  stopProblemTiming('mock');
  stopMockTimer();
  stopMockHeartbeat();
  state.mockSubmitted = true;
  $('#portal-rules').classList.add('hidden');
  $('#portal-test').classList.add('hidden');
  $('#portal-result').classList.add('hidden');
  $('#portal-mocks').classList.add('hidden');
  $('#portal-mock-test').classList.add('hidden');
  $('#portal-mock-result').classList.remove('hidden');
  $('#portal-main').classList.remove('hidden');
  $('#portal-login').classList.add('hidden');
  const title = (state.mockTest && state.mockTest.title) || (data && data.mockTestId) || '';
  $('#mock-result-title').textContent = 'Your mock test result' + (title ? ': ' + title : '');
  $('#mock-result-score').parentElement.innerHTML = '<span id="mock-result-score">'
    + esc(formatPoints(data.score != null ? data.score : 0))
    + '</span><small> points / ' + esc(data.total || 150) + '</small>';
  renderResultCounts('mock-result-counts', data);
  const resultMode = data.timingMode === 'untimed' || (state.mockTest && state.mockTest.timingMode === 'untimed') ? 'untimed' : 'timed';
  const modeEl = $('#mock-result-mode');
  if (modeEl) modeEl.textContent = resultMode === 'untimed' ? 'Untimed' : 'Timed (30 minutes)';
  $('#mock-result-time').textContent = fmtMMSS(data.elapsedSeconds || 0);
  $('#mock-result-attempts').textContent = data.attempts != null ? data.attempts : '0';
  renderReportOffer($('#mock-result-report'), data.report);
  const review = $('#mock-review');
  review.innerHTML = (data.review || []).map(reviewItemHtml).join('');
  renderMathIn(review);
  renderScratchUploadBanner();
  loadMyMocks();
  $('#portal-mock-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- public standings ---------- */
async function loadPublicStandings() {
  const wrap = $('#public-standings');
  if (!wrap) return;
  try {
    const { data } = await api('/api/standings');
    if (!data || !data.ok) { wrap.innerHTML = '<p class="muted">Could not load standings.</p>'; return; }
    if (!data.published) {
      wrap.innerHTML = '<p class="muted">No standings yet, they will be posted here after the '
        + esc(fmtLong(data.contestDate)) + ' contest, once the organizer publishes the results.</p>';
      return;
    }
    const divisions = (data.divisions || []).filter((d) => d.entries && d.entries.length);
    if (!divisions.length) { wrap.innerHTML = '<p class="muted">No results yet.</p>'; return; }
    wrap.innerHTML = '<p class="muted">Top 3 per division. Faster finish wins a score tie.</p>';
    divisions.forEach((div) => {
      const h = document.createElement('h3');
      h.textContent = (div.label || div.division) + (div.grades ? ': Grades ' + div.grades[0] + ' to ' + div.grades[div.grades.length - 1] : '');
      h.style.margin = '18px 0 10px';
      wrap.appendChild(h);
      const scroll = document.createElement('div');
      scroll.className = 'table-scroll';
      scroll.innerHTML = '<table><thead><tr><th>Place</th><th>Username</th><th>Grade</th><th>Score</th></tr></thead><tbody>'
        + div.entries.filter((r) => !r.place || r.place <= 3).map((r) => '<tr><td>' + esc(r.place) + '</td>'
          + '<td>@' + esc(r.username || '') + '</td>'
          + '<td>' + esc(r.grade) + '</td>'
          + '<td>' + esc(r.score != null ? formatPoints(r.score) + ' points' : 'Not scored') + ' / 150</td></tr>').join('')
        + '</tbody></table>';
      wrap.appendChild(scroll);
    });
  } catch (e) {
    wrap.innerHTML = '<p class="muted">Could not load standings.</p>';
  }
}

/* ---------- prize funding: chip-in and sponsor a problem ---------- */
async function loadSupportConfig() {
  const blocks = $$('[data-chipin-block]');
  if (!blocks.length) return;
  try {
    const { data } = await api('/api/support/config');
    const url = data && data.ok ? data.chipInUrl : null;
    blocks.forEach((block) => {
      const link = block.querySelector('[data-chipin-link]');
      if (url && link) {
        link.href = url;
        block.classList.remove('hidden');
      } else {
        block.classList.add('hidden');
      }
    });
  } catch (e) {
    blocks.forEach((block) => block.classList.add('hidden'));
  }
}

let selectedSponsorProblem = null;

function sponsorStatusText(problem) {
  if (problem.status === 'sponsored') return 'Sponsored by ' + (problem.sponsorName || 'a supporter');
  if (problem.status === 'pending') return 'Claim pending';
  return 'Available';
}

async function loadSponsorGrid() {
  const holder = $('#sponsor-grid');
  const resultsHolder = $('#results-sponsors');
  if (!holder && !resultsHolder) return;
  try {
    const { data } = await api('/api/problem-sponsors');
    if (!data || !data.ok) throw new Error('sponsor grid failed');
    const comingSoon = $('#sponsor-coming-soon');
    if (comingSoon) comingSoon.classList.toggle('hidden', !!data.paymentReady);
    if (holder) {
      holder.innerHTML = '';
      (data.divisions || []).forEach((division) => {
        const section = document.createElement('div');
        section.className = 'sponsor-division';
        const heading = document.createElement('h3');
        heading.textContent = division.label + ', ' + division.grades;
        section.appendChild(heading);
        const note = document.createElement('p');
        note.className = 'muted small';
        note.textContent = 'Problem numbers only. Contest problems stay secret until contest day.';
        section.appendChild(note);
        const grid = document.createElement('div');
        grid.className = 'sponsor-grid';
        (division.problems || []).forEach((problem) => {
          const card = document.createElement('div');
          card.className = 'sponsor-card ' + problem.status;
          const num = document.createElement('div');
          num.className = 'sponsor-problem-num';
          num.textContent = 'Problem ' + problem.problemNumber;
          card.appendChild(num);
          const status = document.createElement('div');
          status.className = problem.status === 'sponsored' ? 'sponsor-name' : 'sponsor-status';
          status.textContent = sponsorStatusText(problem);
          card.appendChild(status);
          if (problem.status === 'available') {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn small';
            btn.textContent = TEST_SITE ? 'Sponsor free on test site' : (data.paymentReady ? 'Sponsor for $25' : 'Coming soon');
            btn.disabled = !data.paymentReady;
            btn.addEventListener('click', () => selectSponsorProblem(division, problem));
            card.appendChild(btn);
          } else if (problem.status === 'pending') {
            const note2 = document.createElement('p');
            note2.className = 'muted small';
            note2.textContent = 'This claim expires after 24 hours if payment is not completed.';
            card.appendChild(note2);
          }
          grid.appendChild(card);
        });
        section.appendChild(grid);
        holder.appendChild(section);
      });
    }
    if (resultsHolder) {
      const sponsored = [];
      (data.divisions || []).forEach((division) => {
        (division.problems || []).forEach((problem) => {
          if (problem.status === 'sponsored') sponsored.push({ division, problem });
        });
      });
      if (!sponsored.length) {
        resultsHolder.innerHTML = '<p class="muted">No problem sponsors yet. Your name could be the first one here.</p>';
      } else {
        resultsHolder.innerHTML = '<div class="results-sponsor-list">'
          + (data.divisions || []).map((division) => {
            const rows = (division.problems || []).filter((problem) => problem.status === 'sponsored');
            if (!rows.length) return '';
            return '<div><h3>' + esc(division.label) + '</h3><ul>'
              + rows.map((problem) => '<li><strong>Problem ' + esc(problem.problemNumber) + '</strong> sponsored by ' + esc(problem.sponsorName) + '</li>').join('')
              + '</ul></div>';
          }).join('')
          + '</div>';
      }
    }
  } catch (e) {
    if (holder) holder.innerHTML = '<p class="muted">Could not load the sponsor grid. Please refresh the page.</p>';
    if (resultsHolder) resultsHolder.innerHTML = '<p class="muted">Could not load problem sponsors. Please refresh the page.</p>';
  }
}

function selectSponsorProblem(division, problem) {
  selectedSponsorProblem = {
    division: division.id,
    divisionLabel: division.label,
    problemNumber: problem.problemNumber,
  };
  const form = $('#sponsor-claim-form');
  const title = $('#sponsor-claim-title');
  const error = $('#sponsor-claim-error');
  if (title) title.textContent = 'Sponsor ' + division.label + ' Problem ' + problem.problemNumber + (TEST_SITE ? ' free on test site' : ' for $25');
  if (error) { error.textContent = ''; error.classList.remove('show'); }
  if (form) {
    form.classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const name = $('#sponsor-display-name');
  if (name) name.focus();
}

async function handleSponsorClaimSubmit(event) {
  event.preventDefault();
  const error = $('#sponsor-claim-error');
  const submit = $('#sponsor-claim-submit');
  const displayName = $('#sponsor-display-name') ? $('#sponsor-display-name').value.trim() : '';
  const email = $('#sponsor-email') ? $('#sponsor-email').value.trim() : '';
  const showError = (message) => {
    if (error) { error.textContent = message; error.classList.add('show'); }
  };
  if (!selectedSponsorProblem) { showError('Choose an available problem first.'); return; }
  if (displayName.length < 2) { showError('Enter the sponsor name exactly as it should appear.'); return; }
  if (!EMAIL_RE.test(email)) { showError('Enter a valid email address.'); return; }
  if (error) { error.textContent = ''; error.classList.remove('show'); }
  const attempt = submit ? beginCheckoutAttempt('sponsor-problem', submit) : null;
  if (submit && !attempt) return;
  try {
    const { data } = await api('/api/problem-sponsors/claim', {
      method: 'POST',
      body: JSON.stringify({
        division: selectedSponsorProblem.division,
        problemNumber: selectedSponsorProblem.problemNumber,
        displayName,
        email,
      }),
    });
    if (attempt && !checkoutAttemptCurrent(attempt)) return;
    if (!data || !data.ok || !data.redirectUrl) {
      showError((data && data.error) || 'Could not start that sponsorship. Please try again.');
      loadSponsorGrid();
      return;
    }
    if (attempt) navigateToCheckout(attempt, data.redirectUrl);
    else window.location.href = data.redirectUrl;
  } catch (e) {
    if (!attempt || checkoutAttemptCurrent(attempt)) showError('Could not start that sponsorship. Please try again.');
  } finally {
    if (attempt && !attempt.navigating) finishCheckoutAttempt(attempt);
  }
}

function initPrizeFunding() {
  loadSupportConfig();
  loadSponsorGrid();
  loadPotwSponsorGrid();
  on('sponsor-claim-form', 'submit', handleSponsorClaimSubmit);
  on('sponsor-claim-cancel', 'click', () => {
    selectedSponsorProblem = null;
    const form = $('#sponsor-claim-form');
    if (form) form.classList.add('hidden');
  });
  on('potw-sponsor-claim-form', 'submit', handlePotwSponsorClaimSubmit);
  on('potw-sponsor-claim-cancel', 'click', () => {
    selectedPotwSponsorWeek = null;
    const form = $('#potw-sponsor-claim-form');
    if (form) form.classList.add('hidden');
  });
}

/* ---------- sponsor the Problem of the Week ($50 per week) ---------- */
let selectedPotwSponsorWeek = null;

async function loadPotwSponsorGrid() {
  const holder = $('#potw-sponsor-grid');
  if (!holder) return;
  try {
    const { data } = await api('/api/potw-sponsors');
    if (!data || !data.ok) throw new Error('potw sponsor grid failed');
    const comingSoon = $('#potw-sponsor-coming-soon');
    if (comingSoon) comingSoon.classList.toggle('hidden', !!data.paymentReady);
    holder.innerHTML = '';
    const grid = document.createElement('div');
    grid.className = 'sponsor-grid';
    (data.weeks || []).forEach((week, index) => {
      const card = document.createElement('div');
      card.className = 'sponsor-card ' + week.status;
      const num = document.createElement('div');
      num.className = 'sponsor-problem-num';
      num.textContent = (index === 0 ? 'This week, week of ' : 'Week of ') + fmtLong(week.weekStart);
      card.appendChild(num);
      const status = document.createElement('div');
      status.className = week.status === 'sponsored' ? 'sponsor-name' : 'sponsor-status';
      status.textContent = sponsorStatusText(week);
      card.appendChild(status);
      const note = document.createElement('p');
      note.className = 'muted small';
      note.textContent = 'Both divisions, Division 1 grades 4 to 6 and Division 2 grades 7 to 8.';
      card.appendChild(note);
      if (week.status === 'available') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn small';
        btn.textContent = TEST_SITE ? 'Sponsor free on test site' : (data.paymentReady ? 'Sponsor for $50' : 'Coming soon');
        btn.disabled = !data.paymentReady;
        btn.addEventListener('click', () => selectPotwSponsorWeek(week));
        card.appendChild(btn);
      } else if (week.status === 'pending') {
        const note2 = document.createElement('p');
        note2.className = 'muted small';
        note2.textContent = 'This claim expires after 24 hours if payment is not completed.';
        card.appendChild(note2);
      }
      grid.appendChild(card);
    });
    holder.appendChild(grid);
  } catch (e) {
    holder.innerHTML = '<p class="muted">Could not load the weeks. Please refresh the page.</p>';
  }
}

function selectPotwSponsorWeek(week) {
  selectedPotwSponsorWeek = week.weekStart;
  const form = $('#potw-sponsor-claim-form');
  const title = $('#potw-sponsor-claim-title');
  const error = $('#potw-sponsor-claim-error');
  if (title) title.textContent = 'Sponsor the week of ' + fmtLong(week.weekStart) + (TEST_SITE ? ' free on test site' : ' for $50');
  if (error) { error.textContent = ''; error.classList.remove('show'); }
  if (form) {
    form.classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const name = $('#potw-sponsor-display-name');
  if (name) name.focus();
}

async function handlePotwSponsorClaimSubmit(event) {
  event.preventDefault();
  const error = $('#potw-sponsor-claim-error');
  const submit = $('#potw-sponsor-claim-submit');
  const displayName = $('#potw-sponsor-display-name') ? $('#potw-sponsor-display-name').value.trim() : '';
  const email = $('#potw-sponsor-email') ? $('#potw-sponsor-email').value.trim() : '';
  const showError = (message) => {
    if (error) { error.textContent = message; error.classList.add('show'); }
  };
  if (!selectedPotwSponsorWeek) { showError('Choose an available week first.'); return; }
  if (displayName.length < 2) { showError('Enter the sponsor name exactly as it should appear.'); return; }
  if (!EMAIL_RE.test(email)) { showError('Enter a valid email address.'); return; }
  if (error) { error.textContent = ''; error.classList.remove('show'); }
  const attempt = submit ? beginCheckoutAttempt('sponsor-potw', submit) : null;
  if (submit && !attempt) return;
  try {
    const { data } = await api('/api/potw-sponsors/claim', {
      method: 'POST',
      body: JSON.stringify({ weekStart: selectedPotwSponsorWeek, displayName, email }),
    });
    if (attempt && !checkoutAttemptCurrent(attempt)) return;
    if (!data || !data.ok || !data.redirectUrl) {
      showError((data && data.error) || 'Could not start that sponsorship. Please try again.');
      loadPotwSponsorGrid();
      return;
    }
    if (attempt) navigateToCheckout(attempt, data.redirectUrl);
    else window.location.href = data.redirectUrl;
  } catch (e) {
    if (!attempt || checkoutAttemptCurrent(attempt)) showError('Could not start that sponsorship. Please try again.');
  } finally {
    if (attempt && !attempt.navigating) finishCheckoutAttempt(attempt);
  }
}

/* ---------- contest reminders ("Remind me") ---------- */
/* One form appears on the homepage and one on the contest page; both
   use the same .remind-form markup, so wire every form on the page.
   Submit shows a friendly success message inline, no redirect. */
async function handleRemindSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errBox = form.querySelector('.remind-error');
  const okBox = form.querySelector('.remind-success');
  const emailInput = form.querySelector('input[name="email"]');
  const divisionInput = form.querySelector('select[name="division"]');
  const honeypot = form.querySelector('input[name="website"]');
  if (errBox) { errBox.textContent = ''; errBox.classList.remove('show'); }
  if (okBox) okBox.classList.add('hidden');
  const emailAddr = String(emailInput ? emailInput.value : '').trim();
  if (!EMAIL_RE.test(emailAddr)) {
    if (errBox) { errBox.textContent = 'Please enter a valid email address.'; errBox.classList.add('show'); }
    if (emailInput) emailInput.focus();
    return;
  }
  try {
    const { data } = await api('/api/reminders/subscribe', {
      method: 'POST',
      body: JSON.stringify({ email: emailAddr, division: divisionInput ? divisionInput.value : '', website: honeypot ? honeypot.value : '' }),
    });
    if (!data || !data.ok) throw new Error((data && data.error) || 'Signup failed');
    form.reset();
    if (okBox) okBox.classList.remove('hidden');
  } catch (e) {
    if (errBox) { errBox.textContent = (e && e.message) || 'Could not sign you up. Please try again.'; errBox.classList.add('show'); }
  }
}

function initRemindForms() {
  $$('.remind-form').forEach((form) => form.addEventListener('submit', handleRemindSubmit));
}

/* Organizer reminders (Settings tab). Preview first shows how many
   emails will go out; only the second button actually sends. */
/* ---------- site nav + collapsible sections ---------- */
function closeNavMenus() {
  $$('.nav-group.open').forEach((g) => {
    g.classList.remove('open');
    const b = $('.nav-group-btn', g);
    if (b) b.setAttribute('aria-expanded', 'false');
  });
}

function expandSection(section) {
  if (!section) return;
  section.classList.remove('collapsed');
  const btn = $('.sec-toggle', section);
  if (btn) btn.setAttribute('aria-expanded', 'true');
}

function initSiteNav() {
  // Dropdown menus: click/tap toggles, hover opens on desktop (CSS),
  // Escape or a click outside closes.
  $$('.nav-group').forEach((group) => {
    const btn = $('.nav-group-btn', group);
    if (!btn) return;
    const setOpen = (open) => {
      group.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = group.classList.contains('open');
      closeNavMenus();
      if (!wasOpen) setOpen(true);
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown') return;
      e.preventDefault();
      closeNavMenus();
      setOpen(true);
      const first = $('.nav-menu-link', group);
      if (first) first.focus();
    });
    group.addEventListener('mouseenter', () => {
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) setOpen(true);
    });
    group.addEventListener('mouseleave', () => {
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches && !group.contains(document.activeElement)) setOpen(false);
    });
    group.addEventListener('focusout', () => {
      window.setTimeout(() => {
        if (!group.contains(document.activeElement)) setOpen(false);
      }, 0);
    });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.nav-group')) closeNavMenus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const openGroup = $('.nav-group.open');
    closeNavMenus();
    if (openGroup && openGroup.contains(document.activeElement)) {
      const btn = $('.nav-group-btn', openGroup);
      if (btn) btn.focus();
    }
  });

  // Collapsible landing sections: the heading row toggles, the button
  // is the accessible control and shows the state.
  $$('main section.block').forEach((section) => {
    const head = $('.sec-head', section);
    const btn = $('.sec-toggle', section);
    if (!head || !btn) return;
    const toggle = () => {
      const collapsed = section.classList.toggle('collapsed');
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    };
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    head.addEventListener('click', (e) => {
      if (e.target.closest('.sec-toggle')) return;
      toggle();
    });
  });

  // Any in-page link to a section expands it first so the target is visible.
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || href.length < 2) return;
    const target = document.querySelector(href);
    if (target && target.classList && target.classList.contains('block')) expandSection(target);
    closeNavMenus();
  });
}

/* ---------- wire up ---------- */
async function init() {
  wireFullscreenControls();
  renderScoreStrategy();
  initSiteNav();
  // Registration draft
  restoreDraft();
  ['reg-name', 'reg-parent-email', 'reg-birthdate', 'reg-school', 'reg-country', 'reg-state', 'reg-username'].forEach((id) => {
    on(id, 'input', saveDraft);
  });
  $$('input[name="grade"]').forEach((r) => r.addEventListener('change', saveDraft));
  on('register-form', 'submit', handleRegisterSubmit);
  on('goto-portal-btn', 'click', () => { window.location.href = '/portal.html'; });

  // Portal
  on('portal-login-form', 'submit', handlePortalLogin);
  on('forgot-username-link', 'click', (e) => { e.preventDefault(); showForgot('username'); });
  on('forgot-password-link', 'click', (e) => { e.preventDefault(); showForgot('password'); });
  on('forgot-submit', 'click', handleForgotSubmit);
  on('register-contest-btn', 'click', handleRegisterContest);
  on('resend-confirm-btn', 'click', handleResendConfirm);
  on('portal-logout', 'click', handlePortalLogout);
  on('paper-ready', 'change', updateStartButton);
  on('alone-agree', 'change', updateStartButton);
  on('rules-agree', 'change', updateStartButton);
  on('scratch-test-upload-btn', 'click', handleScratchTestUpload);
  on('start-test-btn', 'click', handleStartTest);
  on('prev-q-btn', 'click', () => {
    if (state.testIndex > 0) { state.testIndex -= 1; renderQuestion(); }
  });
  on('next-q-btn', 'click', () => {
    if (state.test && state.testIndex < state.test.problems.length - 1) { state.testIndex += 1; renderQuestion(); }
  });
  on('submit-test-btn', 'click', () => {
    $('#submit-confirm').classList.remove('hidden');
    $('#submit-test-btn').classList.add('hidden');
  });
  on('cancel-submit-btn', 'click', () => {
    $('#submit-confirm').classList.add('hidden');
    $('#submit-test-btn').classList.remove('hidden');
  });
  on('confirm-submit-btn', 'click', () => submitTest(false));
  on('flag-q-btn', 'click', () => toggleFlag('contest'));
  on('resume-test-btn', 'click', handleResumeTest);
  on('resume-mock-btn', 'click', handleResumeMockTest);
  on('scratchpad-toggle', 'click', () => toggleScratchpad('contest'));
  on('scratchpad-pen', 'click', () => setScratchTool('contest', false));
  on('scratchpad-eraser', 'click', () => setScratchTool('contest', true));
  on('scratchpad-clear', 'click', () => clearScratchpad('contest', false));

  // Mock tests
  on('mock-prev-q-btn', 'click', () => {
    if (state.mockTestIndex > 0) { state.mockTestIndex -= 1; renderMockQuestion(); }
  });
  on('mock-next-q-btn', 'click', () => {
    if (state.mockTest && state.mockTestIndex < state.mockTest.problems.length - 1) { state.mockTestIndex += 1; renderMockQuestion(); }
  });
  on('mock-submit-test-btn', 'click', () => {
    $('#mock-submit-confirm').classList.remove('hidden');
    $('#mock-submit-test-btn').classList.add('hidden');
  });
  on('mock-cancel-submit-btn', 'click', () => {
    $('#mock-submit-confirm').classList.add('hidden');
    $('#mock-submit-test-btn').classList.remove('hidden');
  });
  on('mock-confirm-submit-btn', 'click', () => submitMockTest(false));
  on('mock-flag-q-btn', 'click', () => toggleFlag('mock'));
  on('mock-scratchpad-toggle', 'click', () => toggleScratchpad('mock'));
  on('mock-scratchpad-pen', 'click', () => setScratchTool('mock', false));
  on('mock-scratchpad-eraser', 'click', () => setScratchTool('mock', true));
  on('mock-scratchpad-clear', 'click', () => clearScratchpad('mock', false));
  on('mock-back-btn', 'click', () => { portalShowRules(); loadMyMocks(); });
  on('mock-retake-btn', 'click', () => {
    if (state.mockTest) startMockTest(state.mockTest.mockTestId);
  });
  on('mock-mode-timed-btn', 'click', () => chooseMockMode('timed'));
  on('mock-mode-untimed-btn', 'click', () => chooseMockMode('untimed'));
  on('mock-mode-cancel-btn', 'click', hideMockModeChoice);

  // Organizer trigger: panel HTML/JS are served only after auth.
  on('primi-trigger', 'click', () => { window.location.href = '/organizer.html'; });
  on('org-login-cancel', 'click', () => { window.location.href = '/'; });
  on('org-login-form', 'submit', async (event) => {
    event.preventDefault();
    const errBox = $('#org-login-error');
    errBox.textContent = ''; errBox.classList.remove('show');
    const password = $('#org-password').value;
    const codeInput = $('#org-code');
    const code = codeInput ? codeInput.value.trim() : '';
    const { data } = await api('/api/organizer/login', { method: 'POST', body: JSON.stringify({ password, code }) });
    if (data && data.ok) { window.location.reload(); return; }
    if (data && data.totpRequired) {
      const codeRow = $('#org-code-row'); if (codeRow) codeRow.classList.remove('hidden');
      errBox.textContent = data.error || 'Enter the 6-digit code from your authenticator app.';
      if (codeInput) codeInput.focus();
    } else errBox.textContent = 'Incorrect organizer password.';
    errBox.classList.add('show');
  });
  if (document.body.dataset.page === 'organizer') {
    api('/api/organizer/totp-required').then(({data}) => {
      if (data && data.totpRequired) { const r=$('#org-code-row'); if(r) r.classList.remove('hidden'); }
    }).catch(() => {});
    const v=$('#view-org-login'); if(v) v.classList.remove('hidden');
  }
  // Remind me forms (homepage + contest page) and organizer reminders
  initRemindForms();
  initShopTabs();
  initSampleProblems();
  initPrizeFunding();

  // Initial data
  loadSettings();
  loadPublicStandings();
  /* Login state first: the mock test and shop cards render buy buttons
     only when the student is signed in, so the session check has to
     finish before they render. Before this fix the cards rendered
     first and the session check never ran on pages without portal
     markup, so a signed-in student always saw "Sign in to buy". */
  loadMockShop();
  loadShop();
  loadXpDeals();
  loadBundles();
  await restorePortalSession();
  loadMockShop();
  loadShop();
  loadXpProfile();
  setupScratchpad('contest');
  setupScratchpad('mock');
}

document.addEventListener('DOMContentLoaded', init);


/* ---------- shop tabs + mock division toggle (Dec 12, 2026) ----------
   Shop shows one section at a time: Mock Tests (default) or Drill
   Packs. The hash picks the starting tab so links like
   /shop.html#mock-tests and /shop.html#drill-packs land right.
   Inside Mock Tests, the division toggle filters the SPECIAL card,
   the $25 bundle card, and the 10 tests to one division. */
let mockDivisionFilter = 'division-1';
function applyMockDivisionFilter() {
  const grid = $('#mock-shop-grid');
  if (!grid) return;
  $$('[data-mock-group]', grid).forEach((group) => {
    const g = group.dataset.mockGroup;
    group.classList.toggle('hidden', g !== 'bundles' && g !== 'special' && g !== mockDivisionFilter);
  });
  $$('[data-mock-card-division]', grid).forEach((card) => {
    card.classList.toggle('hidden', card.dataset.mockCardDivision !== mockDivisionFilter);
  });
  $$('[data-mock-division]').forEach((btn) => {
    const on = btn.dataset.mockDivision === mockDivisionFilter;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
let shopTabsBound = false;
function showShopTab(name, focus) {
  $$('[data-shop-tab]').forEach((tab) => {
    const on = tab.dataset.shopTab === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    tab.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    if (panel) panel.classList.toggle('hidden', !on);
    if (on && focus) tab.focus();
  });
}
function showXpGroup(name) {
  $$('[data-xp-group]').forEach((btn) => {
    const on = btn.dataset.xpGroup === name;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  $$('[data-xp-section]').forEach((section) => {
    section.classList.toggle('hidden', section.dataset.xpSection !== name);
  });
}
function initShopTabs() {
  if (!$$('[data-shop-tab]').length) return;
  if (!shopTabsBound) {
    shopTabsBound = true;
    /* Delegated clicks: binding lives on document, so the tabs keep
       working even if init() fails earlier on the page or a render
       replaces the buttons. Staging Dec 12, 2026 showed present but
       dead tabs when binding depended on init() reaching this point. */
    document.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-shop-tab]');
      if (tab) {
        showShopTab(tab.dataset.shopTab);
        history.replaceState(null, '', '#' + tab.dataset.shopTab);
        return;
      }
      const xpBtn = e.target.closest('[data-xp-group]');
      if (xpBtn) { showXpGroup(xpBtn.dataset.xpGroup); return; }
      const divBtn = e.target.closest('[data-mock-division]');
      if (divBtn) {
        mockDivisionFilter = divBtn.dataset.mockDivision;
        applyMockDivisionFilter();
      }
    });
    document.addEventListener('keydown', (e) => {
      const tab = e.target.closest && e.target.closest('[data-shop-tab]');
      if (!tab || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
      const tabs = $$('[data-shop-tab]');
      const i = tabs.indexOf(tab);
      e.preventDefault();
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      showShopTab(next.dataset.shopTab, true);
      history.replaceState(null, '', '#' + next.dataset.shopTab);
    });
    window.addEventListener('hashchange', () => {
      if (window.location.hash === '#drill-packs') showShopTab('drill-packs');
      else if (window.location.hash === '#puzzle-books') showShopTab('puzzle-books');
      else if (window.location.hash === '#bundles') showShopTab('bundles');
      else if (window.location.hash.startsWith('#xp-shop')) { showShopTab('xp-shop'); initShopTabs(); }
      else if (window.location.hash === '#mock-tests') showShopTab('mock-tests');
    });
  }
  const start = window.location.hash === '#drill-packs' ? 'drill-packs' : (window.location.hash === '#puzzle-books' ? 'puzzle-books' : (window.location.hash === '#bundles' ? 'bundles' : (window.location.hash.startsWith('#xp-shop') ? 'xp-shop' : 'mock-tests')));
  showShopTab(start);
  const xpGroupMatch = window.location.hash.match(/^#xp-shop-(earn|buy|redeem|cosmetics|seasonal|vote|flex|mystery|badges|supporters)$/);
  const xpGroupAlias = { flex: 'vote', supporters: 'badges' };
  showXpGroup(xpGroupMatch ? (xpGroupAlias[xpGroupMatch[1]] || xpGroupMatch[1]) : 'redeem');
  applyMockDivisionFilter();
}
/* Bind on our own DOMContentLoaded too, not only from init(): if any
   earlier init step throws, the shop tabs still switch. */
document.addEventListener('DOMContentLoaded', initShopTabs);

/* ---------- clickable sample problems (practice page) ----------
   Tap A, B, C, D, or E to check. A correct pick turns lime and the
   worked solution opens right away, with no Try again. A wrong pick
   turns red but reveals nothing: the student chooses Try again
   (clears the pick, answer still hidden) or Show answer (reveals
   the correct choice and opens the solution, geometry diagram
   included). The solution stays hidden until one of those happens,
   so there is no point peeking at an answer already shown. */
function initSampleProblems() {
  $$('.sample-problem').forEach((card) => {
    const answer = card.dataset.answer;
    const choices = $$('.sample-choice', card);
    const feedback = $('.sample-feedback', card);
    const actions = $('.sample-actions', card);
    const retry = $('.sample-retry', card);
    const showAnswer = $('.sample-show-answer', card);
    const solution = $('.sample-answer', card);
    if (!answer || !choices.length) return;
    function revealSolution() {
      if (!solution) return;
      solution.classList.remove('hidden');
      solution.open = true;
    }
    function hideSolution() {
      if (!solution) return;
      solution.open = false;
      solution.classList.add('hidden');
    }
    hideSolution();
    choices.forEach((btn) => btn.addEventListener('click', () => {
      if (card.dataset.state) return;
      const picked = btn.dataset.choice;
      if (picked === answer) {
        card.dataset.state = 'correct';
        choices.forEach((b) => {
          b.disabled = true;
          if (b === btn) b.classList.add('correct');
          else b.classList.add('dimmed');
        });
        if (feedback) {
          feedback.textContent = 'Correct. Nice work.';
          feedback.className = 'sample-feedback good';
        }
        if (actions) actions.classList.add('hidden');
        revealSolution();
      } else {
        card.dataset.state = 'wrong';
        choices.forEach((b) => {
          b.disabled = true;
          if (b === btn) b.classList.add('wrong');
        });
        if (feedback) {
          feedback.textContent = 'Not quite. Try again, or show the answer.';
          feedback.className = 'sample-feedback bad';
        }
        if (actions) actions.classList.remove('hidden');
        hideSolution();
      }
    }));
    if (retry) retry.addEventListener('click', () => {
      if (card.dataset.state !== 'wrong') return;
      delete card.dataset.state;
      choices.forEach((b) => { b.disabled = false; b.classList.remove('correct', 'wrong', 'dimmed'); });
      if (feedback) { feedback.textContent = ''; feedback.className = 'sample-feedback'; }
      if (actions) actions.classList.add('hidden');
      hideSolution();
      const first = choices[0];
      if (first) first.focus();
    });
    if (showAnswer) showAnswer.addEventListener('click', () => {
      if (card.dataset.state !== 'wrong') return;
      card.dataset.state = 'revealed';
      choices.forEach((b) => {
        b.disabled = true;
        if (b.dataset.choice === answer) b.classList.add('correct');
        else if (!b.classList.contains('wrong')) b.classList.add('dimmed');
      });
      if (feedback) {
        feedback.textContent = 'The correct answer is ' + answer + '.';
        feedback.className = 'sample-feedback bad';
      }
      if (actions) actions.classList.add('hidden');
      revealSolution();
    });
  });
}

/* ================= Problem of the Week (Feature 5) =================
   Client for GET /api/potw, POST /api/potw/submit,
   and the totalXp field on /api/portal/me.
   The server never returns correct_answer before or after a submit,
   so the client marks only the student's own choice correct or wrong;
   the solution text names the correct answer. KaTeX renders the
   stored LaTeX as-is through \sqrt{...} with braces, so every square
   root keeps its radical bar over the whole radicand. If KaTeX fails
   to load, the LaTeX source stays visible and the page still works. */

const POTW_LETTERS = ['A', 'B', 'C', 'D', 'E'];
const potwState = { data: null, byId: {} };

/* Run KaTeX auto-render over $...$ and $$...$$ in one container.
   Guarded: when the CDN scripts did not load, this is a no-op and the
   LaTeX source the page already shows stays visible. */
function potwRenderMath(root) { renderMathIn(root); }

/* Practice page sample problems use the same KaTeX setup. The KaTeX
   scripts are deferred, so wait for load before rendering. */
if (document.body && document.body.dataset.page === 'practice') {
  window.addEventListener('load', function () {
    potwRenderMath(document.getElementById('sample-problems'));
  });
}

function potwPlain(text) {
  return String(text || '').replace(/\$/g, '');
}

function potwTeaserText(text) {
  const plain = potwPlain(text).replace(/\s+/g, ' ').trim();
  if (plain.length <= 180) return plain;
  const cut = plain.slice(0, 180);
  const sp = cut.lastIndexOf(' ');
  return (sp > 100 ? cut.slice(0, sp) : cut) + '...';
}

function potwDeadlineText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

/* ----- Problem of the Week page (by division, Dec 9, 2026) -----
   One card per problem. A signed-in student gets one card: their own
   division's problem. A signed-out visitor gets two cards, one per
   division, and must sign in to answer either one. Each card keeps
   its own selection and result state, keyed by problem id. */
function potwDivisionLabel(division) {
  if (division === 'division-1') return 'Division 1, Grades 4 to 6';
  if (division === 'division-2') return 'Division 2, Grades 7 to 8';
  return 'All divisions';
}
function potwCardTitle(problem) {
  const label = potwDivisionLabel(problem.division);
  const title = String(problem.title || '').trim();
  return title ? label + ' · ' + title : label;
}
function potwCheer(problem) {
  if (problem.division === 'division-1') return 'A gentler start to the week. Warm up, take your time, and give it a go. Every try makes you sharper.';
  if (problem.division === 'division-2') return 'A stretchier puzzle for this week. Stuck? Take a breath, sketch it out, and try one small step.';
  return 'Give it a go. Every try makes you sharper.';
}
function potwShowSolution(card, solution, diagram) {
  const box = card.querySelector('.potw-solution');
  if (!box) return;
  box.innerHTML = formatProblemHtml(solution, true) + workingDiagramHtml(diagram || '');
  potwRenderMath(box);
}

function potwShowResult(card, correct, xpEarned, totalXp) {
  const wrap = card.querySelector('.potw-result');
  if (!wrap) return;
  wrap.classList.remove('hidden');
  const okBox = card.querySelector('.potw-result-correct');
  const badBox = card.querySelector('.potw-result-wrong');
  if (okBox) okBox.classList.toggle('hidden', !correct);
  if (badBox) badBox.classList.toggle('hidden', !!correct);
  const xpLine = card.querySelector('.potw-result-xp');
  if (xpLine) {
    xpLine.textContent = 'You earned ' + (xpEarned == null ? (correct ? 10 : 0) : xpEarned) + ' XP this week.'
      + (totalXp != null ? ' Your total XP is now ' + totalXp + '.' : '');
  }
}

function potwMarkOptions(card, st) {
  const box = card.querySelector('.potw-options');
  if (!box) return;
  Array.from(box.querySelectorAll('.opt')).forEach((btn) => {
    const letter = btn.getAttribute('data-potw-letter');
    btn.disabled = true;
    if (letter && letter === st.myAnswer) {
      btn.classList.add(st.correct ? 'correct' : 'wrong');
    }
  });
}

function potwBuildCard(problem, loggedIn) {
  const st = { selected: null, answered: false, myAnswer: null, correct: false };
  potwState.byId[problem.id] = st;
  const card = document.createElement('div');
  card.className = 'q-card potw-card ' + (problem.division === 'division-2' ? 'division-2' : 'division-1');
  card.setAttribute('data-potw-id', String(problem.id));
  const num = document.createElement('div');
  num.className = 'q-num';
  num.textContent = potwCardTitle(problem);
  card.appendChild(num);
  const cheer = document.createElement('p');
  cheer.className = 'muted small';
  cheer.textContent = potwCheer(problem);
  card.appendChild(cheer);
  if (problem.image) {
    const img = document.createElement('img');
    img.className = 'potw-image';
    img.src = problem.image;
    img.alt = (problem.title ? problem.title : 'Problem of the Week') + ' diagram';
    img.loading = 'lazy';
    card.appendChild(img);
  }
  const promptEl = document.createElement('div');
  promptEl.className = 'q-prompt potw-prompt';
  promptEl.innerHTML = formatProblemHtml(problem.prompt);
  card.appendChild(promptEl);
  potwRenderMath(promptEl);
  const optionsBox = document.createElement('div');
  optionsBox.className = 'potw-options';
  (problem.options || []).forEach((opt, i) => {
    const letter = POTW_LETTERS[i] || String(i + 1);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opt';
    b.setAttribute('data-potw-letter', letter);
    const key = document.createElement('span');
    key.className = 'opt-key';
    key.textContent = letter;
    const val = document.createElement('span');
    val.innerHTML = mathifyHtml(opt);
    b.appendChild(key);
    b.appendChild(val);
    b.addEventListener('click', () => {
      if (st.answered) return;
      st.selected = letter;
      Array.from(optionsBox.querySelectorAll('.opt')).forEach((x) => x.classList.remove('selected'));
      b.classList.add('selected');
      const err = card.querySelector('.form-error');
      if (err) err.textContent = '';
    });
    optionsBox.appendChild(b);
  });
  card.appendChild(optionsBox);
  potwRenderMath(optionsBox);
  const submitRow = document.createElement('div');
  submitRow.className = 'submit-row';
  const err = document.createElement('p');
  err.className = 'form-error';
  err.setAttribute('role', 'alert');
  submitRow.appendChild(err);
  const submitBtn = document.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'btn block potw-submit-btn';
  submitBtn.textContent = 'Submit my answer';
  submitBtn.addEventListener('click', () => potwSubmit(problem.id));
  submitRow.appendChild(submitBtn);
  const signin = document.createElement('p');
  signin.className = 'muted small potw-signin';
  signin.hidden = loggedIn || TEST_SITE;
  signin.innerHTML = 'Sign in to answer. <a href="/portal.html">Go to the testing portal to sign in</a>, then come back here.';
  submitRow.appendChild(signin);
  card.appendChild(submitRow);
  const result = document.createElement('div');
  result.className = 'potw-result hidden';
  const okBox = document.createElement('div');
  okBox.className = 'notice lime potw-result-correct hidden';
  okBox.innerHTML = '<strong>Correct, you earned 10 XP. Nice work.</strong>';
  result.appendChild(okBox);
  const badBox = document.createElement('div');
  badBox.className = 'notice red potw-result-wrong hidden';
  badBox.innerHTML = '<strong>Not quite, you earned 0 XP this week.</strong> The solution below shows how it works. Have another look, you will get the next one.';
  result.appendChild(badBox);
  const xpLine = document.createElement('p');
  xpLine.className = 'result-meta potw-result-xp';
  result.appendChild(xpLine);
  const solHead = document.createElement('h3');
  solHead.textContent = 'Solution';
  result.appendChild(solHead);
  const solBox = document.createElement('div');
  solBox.className = 'potw-solution';
  result.appendChild(solBox);
  card.appendChild(result);
  submitBtn.hidden = !loggedIn || !!problem.alreadyAnswered;
  if (problem.alreadyAnswered) {
    st.answered = true;
    st.myAnswer = problem.myAnswer || null;
    st.correct = !!problem.correct;
    potwMarkOptions(card, st);
    potwShowResult(card, !!problem.correct, problem.correct ? 10 : 0, potwState.data ? potwState.data.totalXp : null);
    if (problem.solution) potwShowSolution(card, problem.solution, problem.solutionDiagram);
  }
  return card;
}

function potwRenderProblem(data) {
  potwState.data = data;
  potwState.byId = {};
  const weekLine = $('#potw-week-line');
  if (weekLine) {
    weekLine.textContent = data.started === false
      ? 'Problem of the Week starts ' + fmtLong(data.launchWeekStart || '2027-01-04') + '.'
      : (data.weekStart
        ? 'Week of ' + fmtLong(data.weekStart) + '. Answers close ' + potwDeadlineText(data.deadline) + '.'
        : '');
  }
  const xpLine = $('#potw-xp-line');
  if (xpLine) {
    xpLine.textContent = ('totalXp' in data) ? 'Your total XP: ' + (data.totalXp || 0) : '';
  }
  const sponsorLine = $('#potw-sponsor-line');
  if (sponsorLine) {
    if (data.sponsorName) {
      sponsorLine.textContent = 'This week\u2019s problems are sponsored by ' + data.sponsorName + '.';
      sponsorLine.classList.remove('hidden');
    } else {
      sponsorLine.textContent = '';
      sponsorLine.classList.add('hidden');
    }
  }
  const holder = $('#potw-problems');
  if (!holder) return;
  holder.innerHTML = '';
  const loggedIn = TEST_SITE || ('totalXp' in data);
  const problems = (data.problems && data.problems.length ? data.problems : []).filter((p) => p.prompt && (p.options || []).length);
  if (!problems.length) {
    holder.innerHTML = data.started === false
      ? '<p class="muted">The first problems arrive ' + fmtLong(data.launchWeekStart || '2027-01-04') + ', one for each division. A correct answer earns 10 XP.</p>'
      : (loggedIn
        ? '<p class="muted">The next problem arrives Monday.</p>'
        : (TEST_SITE
          ? '<p class="muted">Problem of the Week is open on this test site. Please refresh the page.</p>'
          : '<p class="muted">Sign in to see this week&rsquo;s problem. <a href="/portal.html">Go to the testing portal to sign in</a>, then come back here.</p>'));
    return;
  }
  problems.forEach((problem) => {
    holder.appendChild(potwBuildCard(problem, loggedIn));
  });
}

async function potwSubmit(problemId) {
  const card = document.querySelector('[data-potw-id="' + problemId + '"]');
  if (!card) return;
  const st = potwState.byId[problemId];
  if (!st || st.answered) return;
  const err = card.querySelector('.form-error');
  if (!st.selected) {
    if (err) err.textContent = 'Pick an answer first.';
    return;
  }
  const btn = card.querySelector('.potw-submit-btn');
  if (btn) btn.disabled = true;
  try {
    const { status, data } = await api('/api/potw/submit', {
      method: 'POST',
      body: JSON.stringify({ answer: st.selected, problemId }),
    });
    if (status === 401) {
      if (err) err.textContent = TEST_SITE ? 'Please refresh the page and try again. No sign in is needed on this test site.' : 'Sign in to answer. Go to the testing portal to sign in, then come back here.';
      if (btn) btn.disabled = false;
      return;
    }
    if (status === 409) {
      st.answered = true;
      st.myAnswer = st.selected;
      st.correct = !!data.correct;
      potwMarkOptions(card, st);
      potwShowResult(card, !!data.correct, data.xpEarned, null);
      if (data.solution) potwShowSolution(card, data.solution, data.solutionDiagram);
      if (err) err.textContent = 'You already answered this week, so this answer was not counted again.';
      return;
    }
    if (!data || !data.ok) {
      if (err) err.textContent = (data && data.error) || 'Could not submit your answer. Please try again.';
      if (btn) btn.disabled = false;
      return;
    }
    st.answered = true;
    st.myAnswer = st.selected;
    st.correct = !!data.correct;
    potwMarkOptions(card, st);
    potwShowResult(card, !!data.correct, data.xpEarned, data.totalXp);
    if (data.solution) potwShowSolution(card, data.solution, data.solutionDiagram);
    if (btn) btn.hidden = true;
    const xpLine = $('#potw-xp-line');
    if (xpLine && data.totalXp != null) xpLine.textContent = 'Your total XP: ' + data.totalXp;
  } catch (e) {
    if (err) err.textContent = 'Could not submit your answer. Please try again.';
    if (btn) btn.disabled = false;
  }
}

async function loadPotwPage() {
  if (!$('#potw-problems')) return;
  try {
    const { data } = await api('/api/potw');
    potwRenderProblem(data || {});
  } catch (e) {
    const holder = $('#potw-problems');
    if (holder) holder.innerHTML = '<p class="muted">Could not load this week\u2019s problem. Please refresh the page.</p>';
  }
}

/* ----- Homepage teaser ----- */
async function loadPotwTeaser() {
  const textEl = $('#potw-teaser-text');
  if (!textEl) return;
  try {
    const { data } = await api('/api/potw');
    const sponsorEl = $('#potw-teaser-sponsor');
    if (sponsorEl && data && data.sponsorName) {
      sponsorEl.textContent = 'This week\u2019s problems are sponsored by ' + data.sponsorName + '.';
      sponsorEl.classList.remove('hidden');
    }
    if (data && data.started === false) {
      textEl.textContent = 'Two new problems every Monday, one for each division. Division 1 is gentler, Division 2 is stretchier. A correct answer earns 10 XP.';
      const weekEl = $('#potw-teaser-week');
      if (weekEl) weekEl.textContent = 'Starts ' + fmtLong(data.launchWeekStart || '2027-01-04') + '.';
      const ctaEl = $('#potw-teaser-cta');
      if (ctaEl) ctaEl.textContent = 'See the launch date';
    } else if (data && data.prompt) {
      textEl.textContent = potwTeaserText(data.prompt);
      const weekEl = $('#potw-teaser-week');
      if (weekEl && data.weekStart) weekEl.textContent = 'Week of ' + fmtLong(data.weekStart) + '. A correct answer earns 10 XP.';
    } else {
      textEl.textContent = 'Two new problems every Monday, one for each division. Division 1 is gentler, Division 2 is stretchier. A correct answer earns 10 XP. The next problems arrive Monday.';
    }
  } catch (e) { /* teaser keeps its fallback text */ }
}

/* ----- Portal: XP line ----- */
async function fillPortalPotw() {
  const xpEl = $('#portal-xp');
  if (!xpEl) return;
  const main = $('#portal-main');
  if (main && main.classList.contains('hidden')) return;
  try {
    const { data } = await api('/api/portal/me');
    if (data && typeof data.totalXp === 'number') {
      const spendable = typeof data.spendableXp === 'number' ? data.spendableXp : data.totalXp;
      xpEl.textContent = 'XP balance: ' + spendable + ' spendable (' + data.totalXp + ' lifetime)';
      const balanceEl = $('#portal-xp-balance');
      if (balanceEl) balanceEl.textContent = spendable + ' XP to spend';
    }
  } catch (e) { /* not signed in; leave the XP line blank */ }
}

/* ----- XP profile, badges, themes and rewards -----
   Earn: registration 20 XP, Problem of the Week 10 XP, Trick 5 XP,
   placement 180/120/60 XP. Spend: theme 15 XP, mock test 60 XP,
   drill pack 120 XP. Full details live in the Shop XP tab (/shop.html#xp-shop).
   Theme colors and cosmetics redeem self-serve; mocks and drills
   redeem by email to help@primimath.com. */
let activeXpTheme = 'lime';

function applyXpTheme(themeId) {
  const allowed = ['ocean', 'sunset', 'violet', 'rose', 'gold', 'mint'];
  const id = allowed.includes(themeId) ? themeId : 'lime';
  activeXpTheme = id;
  const root = document.documentElement;
  if (id === 'lime') root.removeAttribute('data-xp-theme');
  else root.setAttribute('data-xp-theme', id);
  try {
    if (id === 'lime') window.localStorage.removeItem('primi-xp-theme');
    else window.localStorage.setItem('primi-xp-theme', id);
  } catch (e) { /* private mode */ }
}

function xpBadgeCardHtml(b) {
  const state = b.earned ? 'earned' : 'locked';
  const line = b.earned
    ? 'Earned at ' + b.threshold + ' lifetime earned XP.'
    : 'Locked. Earn ' + b.threshold + ' lifetime earned XP. Purchased XP does not count.';
  return '<div class="xp-badge-card ' + state + '"><div class="xp-badge-art">' + b.svg + '</div>'
    + '<div><strong>' + esc(b.name) + '</strong><div class="muted small">' + esc(b.tagline) + '</div>'
    + '<div class="muted small">' + esc(line) + '</div></div></div>';
}

function xpShortfall(cost, balance) {
  return Math.max(0, (Number(cost) || 0) - (Number(balance) || 0));
}
function xpNeedMoreAttrs(cost, balance, what) {
  const need = xpShortfall(cost, balance);
  if (!need) return '';
  const label = 'Need ' + need + ' more XP' + (what ? ' to redeem ' + what : '');
  return ' disabled aria-disabled="true" aria-label="' + esc(label) + '" title="' + esc(label) + '"';
}
function xpRedeemLabel(cost, balance, label) {
  const need = xpShortfall(cost, balance);
  return need ? 'Need ' + need + ' more XP' : label;
}

function xpThemeCardHtml(t, balance) {
  const label = t.active ? 'Equipped'
    : t.unlocked ? 'Owned'
    : (t.cost ? t.cost + ' XP' : 'Always yours');
  let btn = '';
  if (t.active && t.id !== 'lime') {
    btn = ' <button type="button" class="btn ghost small" data-xp-theme-use="lime">Unequip</button>';
  } else if (!t.active && t.unlocked) {
    btn = ' <button type="button" class="btn dark small" data-xp-theme-use="' + esc(t.id) + '">Equip</button>';
  } else if (!t.unlocked) {
    btn = ' <button type="button" class="btn small" data-xp-theme-redeem="' + esc(t.id) + '" data-xp-cost="' + t.cost + '"'
      + xpNeedMoreAttrs(t.cost, balance, t.name + ' theme') + '>'
      + esc(xpRedeemLabel(t.cost, balance, 'Redeem ' + t.cost + ' XP')) + '</button>';
  }
  return '<div class="xp-theme-card' + (t.active ? ' active' : '') + '"><span class="xp-theme-swatch" style="background:' + esc(t.swatch) + '" aria-hidden="true"></span>'
    + '<div><strong>' + esc(t.name) + '</strong><div class="muted small">' + esc(t.description) + '</div>'
    + '<div class="muted small">' + esc(label) + '</div>' + btn + '</div></div>';
}


function badgeProgressHtml(data) {
  const p = data.badgeProgress || {};
  if (!p.nextBadge) return '<p><strong>Prime Infinity reached.</strong> All ' + (p.totalCount || 13) + ' badges earned.</p>';
  return '<p><strong>Next badge: ' + esc(p.nextBadge.name) + '</strong> at ' + p.nextBadge.threshold
    + ' earned XP. ' + p.nextBadge.xpRemaining + ' XP to go. '
    + (p.earnedCount || 0) + ' of ' + (p.totalCount || 13) + ' badges earned.</p>'
    + '<div class="xp-progress" aria-label="Progress to next badge"><span style="width:' + p.nextBadge.progressPercent + '%"></span></div>'
    + '<p class="muted small">Badges use earned XP only. Purchased XP does not count.</p>';
}
let xpCursorTrailChoice = '';
let xpCursorTrailLast = 0;
function applyXpCursorTrail(item) {
  xpCursorTrailChoice = item ? item.choice : '';
  if (window.__primiXpCursorTrailBound) return;
  window.__primiXpCursorTrailBound = true;
  window.addEventListener('pointermove', (event) => {
    if (!xpCursorTrailChoice) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (document.body.classList.contains('holiday-calm')) return;
    const now = Date.now();
    if (now - xpCursorTrailLast < 90) return;
    xpCursorTrailLast = now;
    const dot = document.createElement('span');
    dot.className = 'xp-cursor-trail-dot trail-' + xpCursorTrailChoice;
    dot.textContent = xpCursorTrailChoice === 'prime-sparkles' ? '2' : '';
    dot.style.left = event.clientX + 'px';
    dot.style.top = event.clientY + 'px';
    document.body.appendChild(dot);
    window.setTimeout(() => dot.remove(), 650);
  }, { passive: true });
}
function xpRequestId(prefix) {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}
function renderPortalProfile(data) {
  const card = $('#portal-profile-card');
  if (!card || !data) return;
  card.classList.remove('hidden');
  const cosmetics = data.cosmetics || { items: [], equipped: {} };
  const byId = {};
  (cosmetics.items || []).forEach((c) => { byId[c.id] = c; });
  const equipped = cosmetics.equipped || {};
  const usernameEl = $('#portal-profile-username');
  if (usernameEl) {
    usernameEl.textContent = '@' + data.username;
    const color = byId[equipped['username-color']];
    usernameEl.style.color = color ? color.color : '';
    usernameEl.dataset.usernameEffect = color ? color.choice : '';
    usernameEl.dataset.usernameEffect = color ? color.choice : '';
    usernameEl.dataset.usernameEffect = color ? color.choice : '';
  }
  const avatar = $('#portal-profile-avatar');
  if (avatar) {
    const hat = byId[equipped['seasonal-hat']];
    avatar.innerHTML = '<span>' + esc(String(data.username || 'P').slice(0, 1).toUpperCase()) + '</span>'
      + (hat ? xpSantaHatHtml() : '');
    avatar.classList.toggle('has-santa-hat', !!hat);
    const frame = byId[equipped['avatar-frame']];
    avatar.dataset.frame = frame ? frame.choice : '';
  }
  const banner = $('#portal-profile-banner');
  if (banner) {
    const item = byId[equipped['profile-banner']];
    banner.dataset.banner = item ? item.choice : '';
  }
  if (usernameEl) {
    const animated = byId[equipped['animated-username']];
    usernameEl.dataset.animated = animated ? animated.choice : '';
    usernameEl.classList.toggle('xp-animated-username', !!animated);
  }
  if (banner) {
    const birthday = byId[equipped['birthday-banner']];
    banner.dataset.birthday = birthday ? birthday.choice : '';
    const isFireworks = banner.dataset.banner === 'fireworks';
    banner.innerHTML = isFireworks
      ? '<span class="xp-firework f1" aria-hidden="true"></span><span class="xp-firework f2" aria-hidden="true"></span><span class="xp-firework f3" aria-hidden="true"></span>'
      : '';
  }
  const flex = $('#portal-profile-flex');
  if (flex) {
    const labels = [];
    const pi = byId[equipped['seasonal-badge']];
    if (pi) labels.push('<span class="xp-pi-badge mini" role="img" aria-label="Pi Day badge" title="Pi Day badge"><b>π</b></span>');
    const supporter = byId[equipped['supporters-wall']];
    if (supporter) labels.push('<span class="portal-supporter-star" role="img" aria-label="Supporters wall" title="Supporters wall">★</span>');
    flex.innerHTML = labels.join(' ');
  }
  applyXpCursorTrail(byId[equipped['cursor-trail']]);
  const meta = $('#portal-profile-meta');
  if (meta) {
    const names = Object.values(equipped).map((id) => byId[id] && byId[id].name).filter(Boolean);
    meta.innerHTML = '<span class="portal-xp-pill"><strong>' + data.spendableXp + '</strong> XP to spend</span><span class="portal-xp-pill quiet"><strong>' + data.lifetimeXp + '</strong> earned XP</span>';
  }
  const progress = $('#portal-badge-progress');
  if (progress) {
    const p = data.badgeProgress || {};
    progress.textContent = p.nextBadge
      ? 'Next badge: ' + p.nextBadge.name + ' at ' + p.nextBadge.threshold + ' earned XP, ' + p.nextBadge.xpRemaining + ' to go.'
      : 'Prime Infinity reached. All badges earned.';
  }
}
const XP_COSMETIC_GROUPS = {
  core: ['username-color', 'avatar-frame', 'profile-banner', 'certificate-frame'],
  seasonal: ['seasonal-badge', 'seasonal-hat'],
  flex: ['animated-username', 'cursor-trail', 'supporters-wall', 'birthday-banner'],
};
function xpCosmeticGroup(c) {
  if (c.id === 'profile-banner:fireworks') return 'seasonal';
  if (XP_COSMETIC_GROUPS.seasonal.includes(c.category)) return 'seasonal';
  if (XP_COSMETIC_GROUPS.flex.includes(c.category)) return 'flex';
  return 'core';
}

function xpSantaHatHtml() {
  return '<svg class="xp-santa-hat" viewBox="0 0 80 58" aria-hidden="true"><path d="M12 48 C18 20 38 6 58 12 C48 20 50 32 62 38 L68 48 Z" fill="#DC2626"/><path d="M10 46 Q40 38 70 46 L70 55 Q40 48 10 55 Z" fill="#fff"/><circle cx="62" cy="14" r="8" fill="#fff"/></svg>';
}
function xpCosmeticPreview(c, username) {
  const color = esc(c.color || '#C6F24E');
  const choice = esc(c.choice || '');
  const label = esc(c.name || 'Cosmetic') + ' preview';
  const open = '<div class="xp-cosmetic-preview preview-' + esc(c.category || '') + '" style="--cosmetic-color:' + color + '" role="img" aria-label="' + label + '">';
  if (c.id === 'profile-banner:fireworks') return open + '<span class="xp-firework f1"></span><span class="xp-firework f2"></span><span class="xp-firework f3"></span></div>';
  if (c.category === 'username-color' || c.category === 'animated-username') {
    const animated = c.category === 'animated-username' ? ' xp-animated-username" data-animated="' + choice : '';
    return open + '<span class="xp-preview-username' + animated + '" data-username-effect="' + choice + '" style="color:' + color + '">@' + esc(username || 'primekid') + '</span></div>';
  }
  if (c.category === 'avatar-frame') {
    return open + '<span class="xp-preview-avatar-wrap"><span class="xp-preview-avatar" data-frame="' + choice + '" style="--cosmetic-color:' + color + '">P</span><i class="xp-frame-orbit"></i><i class="xp-frame-star s1"></i><i class="xp-frame-star s2"></i></span></div>';
  }
  if (c.category === 'profile-banner' || c.category === 'birthday-banner') {
    return open + '<span class="xp-preview-banner portal-profile-banner" data-banner="' + choice + '" data-birthday="' + (c.category === 'birthday-banner' ? choice : '') + '"></span></div>';
  }
  if (c.category === 'certificate-frame') {
    return open + '<span class="xp-preview-certificate" data-cert-frame="' + choice + '" style="--cosmetic-color:' + color + '"><small>PRIMI MATH</small><strong>Competition<br>Certificate</strong><i></i><em>2</em></span></div>';
  }
  if (c.category === 'seasonal-badge') {
    return open + '<span class="xp-pi-badge"><b>π</b><small>3.14</small></span></div>';
  }
  if (c.category === 'seasonal-hat') {
    return open + '<span class="xp-preview-avatar-wrap hat"><span class="xp-preview-avatar">P</span>' + xpSantaHatHtml() + '</span></div>';
  }
  if (c.category === 'cursor-trail') {
    return open + '<span class="xp-preview-trail" data-trail="' + choice + '"><i></i><i></i><i></i><i></i><b>2</b></span></div>';
  }
  if (c.category === 'supporters-wall') {
    return open + '<span class="xp-preview-supporter"><small>SUPPORTERS</small><b>@' + esc(username || 'primekid') + '</b></span></div>';
  }
  return open + '<span class="xp-preview-avatar">2</span></div>';
}
/* Cosmetic mutations run one at a time. Clicking Equip on several
   types quickly used to race: an earlier response could render after
   a later one and make equipped items look gone. Profile loads also
   wait for the queue and carry a sequence number, so a stale profile
   fetch can never overwrite a newer equip. */
let xpMutationQueue = Promise.resolve();
let xpProfileSeq = 0;
function queueXpMutation(fn) {
  const run = xpMutationQueue.then(fn, fn);
  xpMutationQueue = run.catch(() => {});
  return run;
}
function renderXpMutationProfile(data) {
  xpProfileSeq += 1;
  renderXpProfile(data);
}

function renderXpCosmetics(data, group) {
  const host = $(group === 'seasonal' ? '#xp-seasonal' : group === 'flex' ? '#xp-retired' : '#xp-cosmetics');
  if (!host) return;
  const items = ((data.cosmetics && data.cosmetics.items) || [])
    .filter((c) => (!c.mysteryOnly || c.owned) && (!c.retired || c.owned) && xpCosmeticGroup(c) === (group || 'core'));
  if (!items.length) { host.innerHTML = ''; return; }
  const card = (c) => {
    const action = c.equipped
      ? '<button type="button" class="btn ghost small" data-cosmetic-equip="' + esc(c.category) + '" data-cosmetic-item="">Unequip</button>'
      : c.owned
        ? '<button type="button" class="btn dark small" data-cosmetic-equip="' + esc(c.category) + '" data-cosmetic-item="' + esc(c.id) + '">Equip</button>'
        : c.available === false
          ? '<button type="button" class="btn small" disabled aria-disabled="true" aria-label="Coming soon">'
            + esc(xpRedeemLabel(c.cost, data.spendableXp, 'Coming soon')) + '</button>'
          : '<button type="button" class="btn small" data-cosmetic-redeem="' + esc(c.id) + '" data-xp-cost="' + c.cost + '"'
            + xpNeedMoreAttrs(c.cost, data.spendableXp, c.name) + '>'
            + esc(xpRedeemLabel(c.cost, data.spendableXp, 'Redeem ' + c.cost + ' XP')) + '</button>';
    const shortName = c.name
      .replace(/ competition certificate frame$/i, '')
      .replace(/ username$/i, '')
      .replace(/ frame$/i, '')
      .replace(/ banner$/i, '');
    const status = c.equipped ? '<span class="xp-status-pill equipped">✓ Equipped</span>'
      : c.owned ? '<span class="xp-status-pill">' + (c.rarity ? esc(c.rarity) + ' · Owned' : 'Owned') + '</span>'
      : '<span class="xp-status-pill price">' + c.cost + ' XP</span>';
    const season = c.seasonLabel
      ? '<div class="xp-cosmetic-season">' + esc(c.seasonLabel)
        + (c.available === false ? ' · Coming soon' : '') + '</div>' : '';
    return '<article class="xp-cosmetic-card' + (c.equipped ? ' equipped' : '') + '">'
      + xpCosmeticPreview(c, data.username)
      + '<div class="xp-cosmetic-body"><div class="xp-cosmetic-title"><strong>' + esc(shortName) + '</strong>' + status + '</div>'
      + season + action + '</div></article>';
  };
  if (group === 'flex') {
    host.innerHTML = '<h4 class="mt">Your retired items</h4><p class="muted small">No longer for sale. Yours still equip anytime. Equip one at a time for each type.</p>'
      + '<div class="xp-cosmetic-grid">' + items.map(card).join('') + '</div>';
  } else {
    const defs = group === 'seasonal'
      ? [['seasonal', 'Seasonal', 'Equip one at a time for each type. Equipping another replaces the current one.']]
      : [
        ['username-color', 'Username color', 'Equip one at a time. Equipping another replaces the current one.'],
        ['avatar-frame', 'Avatar frame', 'Equip one at a time. Equipping another replaces the current one.'],
        ['profile-banner', 'Profile banner', 'Equip one at a time. Equipping another replaces the current one.'],
        ['certificate-frame', 'Competition certificate frame', 'For your competition certificate. Equip one at a time. Equipping another replaces the current one.'],
      ];
    host.innerHTML = defs.map(([key, title, note]) => {
      const groupItems = group === 'seasonal' ? items : items.filter((c) => c.category === key);
      if (!groupItems.length) return '';
      return '<section class="xp-cosmetic-type" data-cosmetic-type="' + esc(key) + '"><div class="xp-cosmetic-type-head"><h4>' + esc(title) + '</h4><p class="muted small">' + esc(note) + '</p></div>'
        + '<div class="xp-cosmetic-grid">' + groupItems.map(card).join('') + '</div></section>';
    }).join('');
  }
  const msg = $('#xp-cosmetics-msg');
  $$('[data-cosmetic-redeem]', host).forEach((btn) => btn.addEventListener('click', () => {
    const itemId = btn.dataset.cosmeticRedeem;
    btn.disabled = true;
    queueXpMutation(async () => {
      try {
        const { data: out } = await api('/api/xp/cosmetics/redeem', { method: 'POST', body: JSON.stringify({ itemId }) });
        if (out && out.ok) { renderXpMutationProfile(out); if (msg) msg.textContent = out.alreadyOwned ? 'Already owned. No XP spent.' : 'Cosmetic redeemed. Equip it when ready.'; }
        else { if (msg) msg.textContent = (out && out.error) || 'Could not redeem that cosmetic.'; loadXpProfile(); }
      } catch (e) {
        if (msg) msg.textContent = 'Could not redeem that cosmetic. Please try again.';
        loadXpProfile();
      }
    });
  }));
  $$('[data-cosmetic-equip]', host).forEach((btn) => btn.addEventListener('click', () => {
    const category = btn.dataset.cosmeticEquip;
    const itemId = btn.dataset.cosmeticItem;
    btn.disabled = true;
    queueXpMutation(async () => {
      try {
        const { data: out } = await api('/api/xp/cosmetics/equip', { method: 'POST', body: JSON.stringify({ category, itemId }) });
        const equippedNow = out && out.cosmetics && out.cosmetics.equipped
          ? out.cosmetics.equipped[category] : undefined;
        if (out && out.ok && (itemId ? equippedNow === itemId : !equippedNow)) {
          renderXpMutationProfile(out);
          if (msg) msg.textContent = itemId ? 'Equipped. It replaced the previous one for this type.' : 'Unequipped.';
        } else {
          if (msg) msg.textContent = (out && out.error) || 'Could not equip that cosmetic. Please try again.';
          loadXpProfile();
        }
      } catch (e) {
        if (msg) msg.textContent = 'Could not equip that cosmetic. Please try again.';
        loadXpProfile();
      }
    });
  }));
}
function renderXpMystery(data) {
  const host = $('#xp-mystery');
  if (!host) return;
  const box = data.mysteryBox || { cost: 75, duplicateRefund: 20, odds: [] };
  const totalItems = (box.odds || []).reduce((n, o) => n + (o.items || []).length, 0);
  host.innerHTML = '<p class="muted small"><strong>' + totalItems + ' possible cosmetics.</strong> One random item per box. Owned mystery items equip in Cosmetics.</p>'
    + '<div class="xp-mystery-odds">' + (box.odds || []).map((o) =>
    '<details class="xp-mystery-rarity rarity-' + esc(o.rarity) + '"' + (o.rarity === 'common' ? ' open' : '') + '><summary><strong>' + esc(o.rarity.charAt(0).toUpperCase() + o.rarity.slice(1)) + '</strong><span>' + o.percent + '% · ' + (o.items || []).length + ' items</span></summary>'
    + '<div class="xp-mystery-items">' + (o.items || []).map((i) => '<div class="xp-mystery-item">' + xpCosmeticPreview(i, data.username) + '<span>' + esc(i.name.replace(/ competition certificate frame$/i, ' certificate').replace(/ username$/i, '').replace(/ frame$/i, '').replace(/ banner$/i, '')) + '<small>' + esc(i.categoryName || i.category) + '</small></span></div>').join('') + '</div></details>'
  ).join('') + '</div>'
    + '<p class="mt"><button type="button" class="btn" id="xp-mystery-open" data-xp-cost="' + box.cost + '"'
    + xpNeedMoreAttrs(box.cost, data.spendableXp, 'a mystery box') + '>'
    + esc(xpRedeemLabel(box.cost, data.spendableXp, 'Open mystery box · ' + box.cost + ' XP')) + '</button></p>'
    + '<p class="muted small">Random cosmetic only. Duplicate gives ' + box.duplicateRefund + ' XP back.</p>';
  const btn = $('#xp-mystery-open', host);
  const msg = $('#xp-mystery-msg');
  if (btn) btn.addEventListener('click', async () => {
    btn.disabled = true;
    const { data: out } = await api('/api/xp/mystery-box/open', {
      method: 'POST', body: JSON.stringify({ requestId: xpRequestId('mystery') }),
    });
    if (out && out.ok) {
      renderXpProfile(out);
      const r = out.mysteryResult || {};
      if (msg) msg.innerHTML = '<strong>You won ' + esc(r.item ? r.item.name : 'a cosmetic') + ' (' + esc(r.rarity) + ').</strong>'
        + (r.item ? xpCosmeticPreview(r.item, out.username) : '')
        + esc(r.duplicate ? 'Duplicate, ' + r.xpRefunded + ' XP back.' : 'Equip it in Cosmetics.');
    } else {
      if (msg) msg.textContent = (out && out.error) || 'Could not open the mystery box.';
      loadXpProfile();
    }
  });
}
function renderXpThemeVote(data) {
  const host = $('#xp-theme-vote');
  if (!host) return;
  const vote = data.themeVote || { cost: 5, options: [], counts: {}, mine: {}, votedToday: false };
  host.innerHTML = '<h4 class="mt">Vote next theme · ' + vote.cost + ' XP · 1 vote a day</h4>'
    + '<p class="muted small">' + (vote.votedToday
      ? 'You voted today. Come back tomorrow (Central Time).'
      : 'Pick one theme today. Resets at midnight Central Time.') + '</p>'
    + '<div class="xp-cosmetic-grid">' + (vote.options || []).map((o) =>
      '<article class="xp-cosmetic-card"><strong>' + esc(o.name) + '</strong>'
      + '<div class="muted small">' + ((vote.counts || {})[o.id] || 0) + ' votes · Your votes: ' + ((vote.mine || {})[o.id] || 0)
      + (vote.todayOptionId === o.id ? ' · Your vote today' : '') + '</div>'
      + '<button type="button" class="btn small mt" data-theme-vote="' + esc(o.id) + '" data-xp-cost="' + vote.cost + '"'
      + (vote.votedToday ? ' disabled aria-disabled="true"' : xpNeedMoreAttrs(vote.cost, data.spendableXp, 'a theme vote')) + '>'
      + esc(vote.todayOptionId === o.id ? 'Voted today'
        : vote.votedToday ? 'Vote ' + vote.cost + ' XP'
        : xpRedeemLabel(vote.cost, data.spendableXp, 'Vote ' + vote.cost + ' XP')) + '</button></article>'
    ).join('') + '</div>';
  const msg = $('#xp-theme-vote-msg');
  $$('[data-theme-vote]', host).forEach((btn) => btn.addEventListener('click', async () => {
    btn.disabled = true;
    const { data: out } = await api('/api/xp/theme-vote', {
      method: 'POST',
      body: JSON.stringify({ optionId: btn.dataset.themeVote, requestId: xpRequestId('vote') }),
    });
    if (out && out.ok) {
      renderXpProfile(out);
      if (msg) msg.textContent = 'Vote counted for ' + out.voteResult.option.name + '.';
    } else {
      if (msg) msg.textContent = (out && out.error) || 'Could not vote.';
      loadXpProfile();
    }
  }));
}
function renderXpDeals(data) {
  const host = $('#xp-buy-deals');
  if (!host) return;
  {
    host.innerHTML = (data.deals || []).map((d) => {
      const label = !data.signedIn ? 'Sign in to buy' : d.paymentReady ? 'Buy ' + d.xp + ' XP' : 'Coming soon';
      return '<article class="xp-deal-card"><strong>' + d.xp.toLocaleString() + ' XP</strong>'
        + '<div class="muted">' + esc(d.priceLabel) + '</div>'
        + '<button type="button" class="btn small mt" data-xp-buy="' + esc(d.id) + '"' + (data.signedIn && !d.paymentReady ? ' disabled' : '') + '>' + label + '</button></article>';
    }).join('');
    const msg = $('#xp-buy-msg');
    $$('[data-xp-buy]', host).forEach((btn) => btn.addEventListener('click', async () => {
      if (!state.portalStudent) { window.location.href = '/portal.html'; return; }
      const attempt = beginCheckoutAttempt('xp:' + btn.dataset.xpBuy, btn);
      if (!attempt) return;
      try {
        const { data: out } = await api('/api/xp/deals/' + encodeURIComponent(btn.dataset.xpBuy) + '/buy', { method: 'POST', body: JSON.stringify({}) });
        if (!checkoutAttemptCurrent(attempt)) return;
        if (out && out.ok && out.redirectUrl) { navigateToCheckout(attempt, out.redirectUrl); return; }
        if (out && out.ok && out.credited) { renderXpProfile(out.profile); if (msg) msg.textContent = 'XP added on the test site.'; }
        else if (msg) msg.textContent = (out && out.error) || 'Coming soon.';
      } catch (e) {
        if (checkoutAttemptCurrent(attempt) && msg) msg.textContent = 'Could not reach the server. Please try again.';
      } finally {
        if (!attempt.navigating) finishCheckoutAttempt(attempt);
      }
    }));
  }
}
async function loadXpDeals(force) {
  const host = $('#xp-buy-deals');
  if (!host) return;
  if (catalogInFlight.deals && !force) return catalogInFlight.deals;
  if (!host.querySelector('[data-xp-buy]')) renderXpDeals(fallbackXpDeals());
  catalogInFlight.deals = (async () => {
    try {
      const { data } = await api('/api/xp/deals', { timeoutMs: 6000 });
      if (!data || !data.ok || !(data.deals || []).length) throw new Error('deals');
      renderXpDeals(data);
    } catch (e) {
      if (!host.querySelector('[data-xp-buy]')) renderXpDeals(fallbackXpDeals());
      clearCatalogRetry(host); host.insertAdjacentHTML('afterbegin', catalogRetryHtml('deals', 'XP deals'));
      bindCatalogRetry(host, 'deals', loadXpDeals);
    } finally { delete catalogInFlight.deals; }
  })();
  return catalogInFlight.deals;
}

function renderBundles(data) {
  const host = $('#bundle-grid');
  if (!host) return;
  {
    const msg = $('#bundle-msg');
    const bundleCard = (b) => {
      let label;
      if (!data.signedIn) label = 'Sign in to buy';
      else if (b.owned) label = 'You own this bundle';
      else if (!b.available) label = 'Returns: ' + b.seasonLabel;
      else if (!b.paymentReady) label = 'Coming soon';
      else label = 'Buy bundle';
      const disabled = b.owned || !b.available || !b.paymentReady;
      return '<article class="xp-deal-card' + (!b.available ? ' bundle-out-season' : '') + '"><strong>' + esc(b.name) + '</strong>'
        + '<div class="muted">' + esc(b.priceLabel) + (b.seasonLabel ? ' · ' + esc(b.seasonLabel) : '') + '</div>'
        + '<ul class="compact-list">' + (b.includes || []).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>'
        + (b.chooseDivision ? '<label>Mock division <select data-bundle-division="' + esc(b.id) + '"><option value="division-1">Division 1, Grades 4 to 6</option><option value="division-2">Division 2, Grades 7 to 8</option></select></label>' : '')
        + (b.chooseDrillLevel ? '<label>Drill level <select data-bundle-level="' + esc(b.id) + '"><option value="AMC 8">AMC 8</option><option value="AMC 10">AMC 10</option></select></label>' : '')
        + '<button type="button" class="btn small mt" data-bundle-buy="' + esc(b.id) + '"' + (disabled && data.signedIn ? ' disabled' : '') + '>' + esc(label) + '</button></article>';
    };
    const bundleGroups = [
      ['Core Contest Bundles', ['bundle-starter', 'bundle-practice', 'bundle-champion', 'bundle-prime-infinity']],
      ['Subject Power Bundles', ['bundle-algebra', 'bundle-geometry', 'bundle-number-theory', 'bundle-counting']],
      ['Seasonal and Cosmetic', ['bundle-cosmetic', 'bundle-christmas', 'bundle-pi-day', 'bundle-new-year']],
    ];
    const byId = {};
    (data.bundles || []).forEach((b) => { byId[b.id] = b; });
    host.innerHTML = bundleGroups.map(([heading, ids]) => {
      const list = ids.map((id) => byId[id]).filter(Boolean);
      if (!list.length) return '';
      return '<div class="shop-grade bundle-group"><h3>' + heading + '</h3><div class="xp-deal-grid">'
        + list.map(bundleCard).join('') + '</div></div>';
    }).join('');
    $$('[data-bundle-buy]', host).forEach((btn) => btn.addEventListener('click', async () => {
      if (!state.portalStudent) { window.location.href = '/portal.html'; return; }
      const attempt = beginCheckoutAttempt('bundle:' + btn.dataset.bundleBuy, btn);
      if (!attempt) return;
      const divSel = host.querySelector('[data-bundle-division="' + btn.dataset.bundleBuy + '"]');
      const lvlSel = host.querySelector('[data-bundle-level="' + btn.dataset.bundleBuy + '"]');
      try {
        const { data: out } = await api('/api/bundles/' + encodeURIComponent(btn.dataset.bundleBuy) + '/buy', { method: 'POST', body: JSON.stringify({ division: divSel ? divSel.value : '', drillLevel: lvlSel ? lvlSel.value : '' }) });
        if (!checkoutAttemptCurrent(attempt)) return;
        if (out && out.ok && out.redirectUrl) { navigateToCheckout(attempt, out.redirectUrl); return; }
        if (out && out.ok && out.granted) {
          if (msg) msg.textContent = 'Bundle added on the test site.';
          finishCheckoutAttempt(attempt);
          loadBundles(true);
          if (out.profile) renderXpProfile(out.profile);
        } else if (out && out.ok && out.owned) {
          if (msg) msg.textContent = 'You already own this bundle.';
          finishCheckoutAttempt(attempt);
          loadBundles(true);
        } else if (msg) msg.textContent = (out && out.error) || 'Coming soon.';
      } catch (e) {
        if (checkoutAttemptCurrent(attempt) && msg) msg.textContent = 'Could not reach the server. Please try again.';
      } finally {
        if (!attempt.navigating) finishCheckoutAttempt(attempt);
      }
    }));
    const credits = data.credits || {};
    const converted = data.convertedMysteryBoxes || [];
    const box = $('#bundle-credits');
    if (box && data.signedIn && (credits.drill || credits.report || credits.puzzle || converted.length)) {
      box.classList.remove('hidden');
      let html = '<h3 class="mt">Your bundle credits</h3><ul class="compact-list">';
      for (const m of converted) {
        html += '<li><strong>Pi Day mystery box opened:</strong> ' + esc(m.itemName || m.itemId)
          + ' (' + esc(m.rarity || '') + ')'
          + (m.duplicate ? '. Duplicate, 20 XP back.' : '. Find it in XP Shop cosmetics.')
          + '</li>';
      }
      if (credits.drill) html += '<li><strong>' + credits.drill + ' drill pack credit' + (credits.drill === 1 ? '' : 's') + '</strong>: pick any individual pack below.</li>';
      if (credits.report) html += '<li><strong>' + credits.report + ' contest score report credit</strong> (detailed question by question breakdown): it covers your next contest report automatically. Your regular contest score is always free.</li>';
      if (credits.puzzle) html += '<li><strong>' + credits.puzzle + ' printable puzzle pack credit</strong>: redeem it for a printable sheet.</li>';
      html += '</ul>';
      if (credits.drill) {
        html += '<label>Drill pack <select id="bundle-drill-choice">'
          + (data.drillChoices || []).map((d) => '<option value="' + esc(d.id) + '">' + esc(d.title) + '</option>').join('')
          + '</select></label> <button type="button" class="btn small" id="bundle-drill-redeem">Use drill credit</button>';
      }
      if (credits.puzzle) html += ' <button type="button" class="btn small" id="bundle-puzzle-redeem">Use puzzle credit</button>';
      box.innerHTML = html;
      const drillBtn = $('#bundle-drill-redeem', box);
      if (drillBtn) drillBtn.addEventListener('click', async () => {
        if (drillBtn.disabled) return;
        drillBtn.disabled = true;
        try {
          const choice = $('#bundle-drill-choice', box);
          const { data: out } = await api('/api/bundles/credits/drill/redeem', { method: 'POST', body: JSON.stringify({ productId: choice ? choice.value : '' }) });
          if (msg) msg.textContent = out && out.ok ? ('Drill pack added: ' + out.title + '. Play it interactively in the portal. No download.') : ((out && out.error) || 'Could not redeem that credit.');
        } catch (e) {
          if (msg) msg.textContent = 'Could not reach the server. Please try again.';
        } finally {
          drillBtn.disabled = false;
          loadBundles(true); loadShop(true);
        }
      });
      const puzzleBtn = $('#bundle-puzzle-redeem', box);
      if (puzzleBtn) puzzleBtn.addEventListener('click', async () => {
        if (puzzleBtn.disabled) return;
        puzzleBtn.disabled = true;
        try {
        const { data: out } = await api('/api/bundles/credits/puzzle/redeem', { method: 'POST', body: JSON.stringify({}) });
        const sheet = $('#bundle-puzzle-sheet');
        if (out && out.ok && sheet) {
          sheet.classList.remove('hidden');
          sheet.innerHTML = '<section class="portal-section-card"><h3 class="mt">Printable puzzle pack</h3>'
            + '<p class="muted small">Print this page. Answers are at the end for parents.</p><ol>'
            + (out.puzzles || []).map((x) => '<li>' + esc(x.q) + '</li>').join('') + '</ol>'
            + '<h4 class="mt">Answers</h4><ol>' + (out.puzzles || []).map((x) => '<li>' + esc(x.a) + '</li>').join('') + '</ol>'
            + '<button type="button" class="btn small" onclick="window.print()">Print</button></section>';
          if (msg) msg.textContent = 'Printable puzzle pack ready below.';
        } else if (msg) msg.textContent = (out && out.error) || 'Could not redeem that credit.';
        } catch (e) {
          if (msg) msg.textContent = 'Could not reach the server. Please try again.';
        } finally {
          puzzleBtn.disabled = false;
          loadBundles(true);
        }
      });
    } else if (box) box.classList.add('hidden');
  }
}
async function loadBundles(force) {
  const host = $('#bundle-grid');
  if (!host) return;
  if (catalogInFlight.bundles && !force) return catalogInFlight.bundles;
  if (!host.querySelector('[data-bundle-buy]')) renderBundles(fallbackBundles());
  catalogInFlight.bundles = (async () => {
    try {
      const { data } = await api('/api/bundles', { timeoutMs: 6000 });
      if (!data || !data.ok || !(data.bundles || []).length) throw new Error('bundles');
      renderBundles(data);
    } catch (e) {
      if (!host.querySelector('[data-bundle-buy]')) renderBundles(fallbackBundles());
      clearCatalogRetry(host); host.insertAdjacentHTML('afterbegin', catalogRetryHtml('bundles', 'bundles'));
      bindCatalogRetry(host, 'bundles', loadBundles);
    } finally { delete catalogInFlight.bundles; }
  })();
  return catalogInFlight.bundles;
}


function renderXpProfile(data) {
  const summary = $('#xp-summary');
  if (summary) {
    summary.textContent = 'Spendable XP: ' + data.spendableXp + '. Earned lifetime XP: ' + data.lifetimeXp
      + '. Purchased XP: ' + (data.purchasedXp || 0)
      + ' (' + data.xpSpent + ' XP spent). Contest XP: ' + (data.contestXp || 0)
      + '. Problem of the Week XP: ' + (data.potwXp || 0) + '. Trick XP: ' + (data.trickXp || 0) + '.';
  }
  const shopStatus = $('#xp-shop-status');
  if (shopStatus) {
    shopStatus.textContent = 'You have ' + data.spendableXp + ' XP to spend (' + data.lifetimeXp + ' earned lifetime XP, ' + (data.purchasedXp || 0) + ' purchased XP).';
  }
  const authActions = $('#xp-shop-auth-actions');
  if (authActions) authActions.classList.add('hidden');
  const portalBalance = $('#portal-xp-balance');
  if (portalBalance) portalBalance.textContent = data.spendableXp + ' XP to spend';
  const awardsList = $('#xp-awards-list');
  if (awardsList) {
    const awards = (data.awards || []).filter((a) => a.kind !== 'xp-purchase');
    awardsList.innerHTML = awards.length
      ? '<h4 class="mt">Contest XP earned</h4><ul class="compact-list">'
        + awards.map((a) => '<li><strong>+' + esc(a.xpEarned) + ' XP</strong> '
          + esc(a.kind === 'contest-placement'
            ? ('Place ' + a.place + ' in ' + (a.division === 'division-1' ? 'Division 1' : 'Division 2') + ', ' + a.contestKey)
            : ('Registered for ' + a.contestKey))
          + '</li>').join('')
        + '</ul>'
      : '';
  }
  const progress = $('#xp-badge-progress');
  if (progress) progress.innerHTML = '<h4 class="mt">Badge progress</h4>' + badgeProgressHtml(data);
  renderXpCosmetics(data, 'core');
  renderXpCosmetics(data, 'seasonal');
  renderXpCosmetics(data, 'flex');
  renderXpMystery(data);
  renderXpThemeVote(data);
  renderPortalProfile(data);
  const badges = $('#xp-badges');
  if (badges) {
    badges.innerHTML = '<h4 class="mt">Badges</h4>'
      + '<p class="muted small">13 badges, earned XP only, from Prime Starter at 25 XP to Prime Infinity at 10,000 XP. <strong>To claim a badge reward, email help@primimath.com.</strong></p>'
      + '<div class="xp-badge-grid">' + (data.badges || []).map(xpBadgeCardHtml).join('') + '</div>';
  }
  const themes = $('#xp-themes');
  if (themes) {
    themes.innerHTML = '<div class="xp-theme-grid">' + (data.themes || []).map((t) => xpThemeCardHtml(t, data.spendableXp)).join('') + '</div>';
    $$('[data-xp-theme-use]', themes).forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const { data: out } = await api('/api/xp/active-theme', { method: 'POST', body: JSON.stringify({ themeId: btn.getAttribute('data-xp-theme-use') }) });
        if (out && out.ok) { applyXpTheme(out.activeTheme); renderXpProfile(out); }
      } catch (e) { /* keep the current theme on failure */ }
      btn.disabled = false;
    }));
    $$('[data-xp-theme-redeem]', themes).forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      const msg = $('#xp-theme-msg');
      try {
        const { data: out } = await api('/api/xp/themes/redeem', {
          method: 'POST', body: JSON.stringify({ themeId: btn.getAttribute('data-xp-theme-redeem') }),
        });
        if (out && out.ok) {
          applyXpTheme(out.activeTheme);
          renderXpProfile(out);
          if (msg) msg.textContent = out.alreadyOwned ? 'Already owned. Equipped.' : 'Theme redeemed and equipped.';
        } else { if (msg) msg.textContent = (out && out.error) || 'Could not redeem that theme.'; loadXpProfile(); }
      } catch (e) { if (msg) msg.textContent = 'Could not redeem that theme.'; loadXpProfile(); }
    }));
  }
  const xpEmailRedeemHtml = (cost, what, subject) => {
    const need = xpShortfall(cost, data.spendableXp);
    if (need) {
      const label = 'Need ' + need + ' more XP to redeem ' + what;
      return ' <button type="button" class="btn small" disabled aria-disabled="true" aria-label="' + esc(label)
        + '" title="' + esc(label) + '">Need ' + need + ' more XP</button>';
    }
    return ' <a class="btn small" href="mailto:help@primimath.com?subject=' + encodeURIComponent(subject)
      + '">Redeem ' + cost + ' XP by email</a>';
  };
  const drillNote = $('#xp-drill-note');
  if (drillNote) {
    const grantedDrills = (data.grants || []).filter((g) => g.kind === 'drill');
    const drillCost = data.drillCost || 120;
    drillNote.innerHTML = (grantedDrills.length
      ? 'You have redeemed ' + grantedDrills.length + ' drill pack' + (grantedDrills.length === 1 ? '' : 's') + ' with XP. '
      : '')
      + 'Drill pack: ' + drillCost + ' XP for one individual pack. Email help@primimath.com with your username and the pack you want.'
      + xpEmailRedeemHtml(drillCost, 'a drill pack', 'XP drill pack redeem');
  }
  const mockNote = $('#xp-mock-note');
  if (mockNote) {
    const granted = (data.grants || []).filter((g) => g.kind === 'mock');
    const mockCost = data.mockCost || 60;
    mockNote.innerHTML = (granted.length
      ? 'You have redeemed ' + granted.length + ' mock test' + (granted.length === 1 ? '' : 's') + ' with XP. Each one lasts 1 month from the day it was granted. '
      : '')
      + 'Mock test: ' + mockCost + ' XP. Email help@primimath.com with your username and the mock test you want.'
      + xpEmailRedeemHtml(mockCost, 'a mock test', 'XP mock test redeem');
  }
}

async function loadXpProfile() {
  loadXpDeals();
  loadBundles();
  const host = $('#xp-profile') || $('#portal-profile-card');
  /* No profile section on this page: still apply the signed-in
     student's theme, so the portal and profile pages are not the only
     places their theme shows. */
  if (!host) {
    if (state.portalStudent) {
      const seq = ++xpProfileSeq;
      try {
        await xpMutationQueue;
        const { data } = await api('/api/xp/profile');
        if (seq !== xpProfileSeq) return;
        if (data && data.ok) {
          applyXpTheme(data.activeTheme);
          renderXpProfile(data);
        }
      } catch (e) { /* theme stays default */ }
    }
    return;
  }
  if (!state.portalStudent) {
    if (host.id === 'xp-profile') host.classList.add('hidden');
    const profileCard = $('#portal-profile-card');
    if (profileCard) profileCard.classList.add('hidden');
    const authActions = $('#xp-shop-auth-actions');
    if (authActions) authActions.classList.remove('hidden');
    applyXpTheme('lime');
    return;
  }
  if (host.id === 'xp-profile') host.classList.remove('hidden');
  const seq = ++xpProfileSeq;
  try {
    await xpMutationQueue;
    const { data } = await api('/api/xp/profile');
    if (seq !== xpProfileSeq) return;
    if (!data || !data.ok) throw new Error('no profile');
    applyXpTheme(data.activeTheme);
    renderXpProfile(data);
  } catch (e) {
    const summary = $('#xp-summary');
    if (summary) summary.textContent = 'Could not load your XP. Please refresh the page.';
  }
}

/* ----- POTW wiring (own DOMContentLoaded listener, after init) ----- */
function initPotw() {
  // The submit buttons live inside the per-division cards built by
  // potwRenderProblem, so each wires its own click handler there.
  loadPotwPage();
  loadPotwTeaser();
  fillPortalPotw();
  const main = $('#portal-main');
  if (main && window.MutationObserver) {
    new MutationObserver(() => fillPortalPotw()).observe(main, { attributes: true, attributeFilter: ['class'] });
  }
}

document.addEventListener('DOMContentLoaded', initPotw);

/* ===== Animation batch 1 (Dec 17, 2026) ===== */
(function () {
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var path = location.pathname;
  var calm = /\/(contest|portal|register|reset-password|organizer|sponsor-potw|sponsor-problem|mock-success|shop-success|report-success|confirm-email)(\.html)?$/.test(path);
  function onReady(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }
  function countUp(el, target, prefix) {
    if (reduced) { el.textContent = prefix + target; return; }
    var start = null, lastValue = null;
    function frame(ts) {
      if (!start) start = ts;
      var t = Math.min(1, (ts - start) / 900);
      var eased = 1 - Math.pow(1 - t, 3);
      var value = prefix + Math.round(target * eased);
      if (value !== lastValue) { lastValue = value; el.textContent = value; }
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
  function safe(fn) { try { fn(); } catch (e) { /* one animation must not kill the rest */ } }
  onReady(function () {
    if (!reduced && !calm) document.body.classList.add('anim-page');

    /* Hero typing rotator: one character at a time in a fixed box,
       so centered hero text never re-centers or re-wraps per keystroke. */
    var typed = document.getElementById('typed-phrase');
    if (typed) {
      var phrases = ['Free math contests for grades 4 to 8', '15 problems. 30 minutes. Pure speed.', 'New trick every Saturday', 'Problem of the Week every Monday'];
      if (reduced) {
        typed.dataset.typingStarted = 'reduced-static';
        typed.textContent = phrases[0];
      } else {
        typed.dataset.typingStarted = '1';
        var pi = 0, ci = 0, deleting = false, typedVisible = true, typedTimer = 0;
        typed.textContent = '';
        if ('IntersectionObserver' in window) {
          new IntersectionObserver(function (entries) { typedVisible = entries[0].isIntersecting; }).observe(typed);
        }
        function typedStep() {
          if (document.hidden || !typedVisible) { typedTimer = setTimeout(typedStep, 300); return; }
          var phrase = phrases[pi], delay;
          if (!deleting) {
            ci = Math.min(phrase.length, ci + 1);
            typed.textContent = phrase.slice(0, ci);
            if (ci === phrase.length) { deleting = true; delay = 1900; }
            else delay = 68;
          } else {
            ci = Math.max(0, ci - 1);
            typed.textContent = phrase.slice(0, ci);
            if (ci === 0) { deleting = false; pi = (pi + 1) % phrases.length; delay = 480; }
            else delay = 36;
          }
          typedTimer = setTimeout(typedStep, delay);
        }
        typedTimer = setTimeout(typedStep, 450);
      }
    }

    safe(function () {
    /* Floating prime numbers in hero only, wide screens only and
       only in the side margins, so a prime never overlaps a word.
       CSS also hides the layer below 1200px if the window shrinks. */
    var hero = document.querySelector('.hero');
    if (hero && !reduced && !calm && window.innerWidth >= 1200) {
      var symbols = ['2', '3', '5', '7', '11', '13', '17', '19', '23', '29', '31', '37', '41', '43'];
      var colors = ['var(--subject-algebra)', 'var(--subject-geometry)', 'var(--subject-number-theory)', 'var(--subject-counting)', 'var(--division-1)'];
      var cap = 8;
      var layer = document.createElement('div');
      layer.className = 'float-layer';
      layer.setAttribute('aria-hidden', 'true');
      for (var i = 0; i < cap; i++) {
        var sp = document.createElement('span');
        sp.className = 'float-symbol';
        sp.textContent = symbols[i % symbols.length];
        if (i % 2 === 0) sp.style.left = (1.2 + (i * 1.7) % 5.5) + '%';
        else sp.style.right = (1.2 + (i * 1.9) % 5.5) + '%';
        sp.style.top = (7 + (i * 29) % 84) + '%';
        sp.style.fontSize = (18 + (i * 7) % 15) + 'px';
        sp.style.color = colors[i % colors.length];
        sp.style.animationDuration = (7 + (i % 5) * 1.7) + 's';
        sp.style.animationDelay = (-i * 1.3) + 's';
        sp.style.animationDirection = i % 2 ? 'alternate-reverse' : 'alternate';
        layer.appendChild(sp);
      }
      hero.insertBefore(layer, hero.firstChild);
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (entries) {
          layer.classList.toggle('paused', !entries[0].isIntersecting || document.hidden);
        }).observe(hero);
      }
      document.addEventListener('visibilitychange', function () {
        layer.classList.toggle('paused', document.hidden);
      });
    }

    /* Scroll reveals and counters, once */
    var revealSel = '.block .sec-head, .stat-card, .div-tile, .drill-card, .journal-card, .topic-subject, .potw-card';
    var revealEls = calm ? [] : Array.prototype.slice.call(document.querySelectorAll(revealSel));
    var counters = Array.prototype.slice.call(document.querySelectorAll('.stat-num, [data-count]'));
    var podium = document.querySelector('.hero-prize-strip');
    if (podium && !reduced) podium.classList.add('podium-armed');
    function runCounters(scope) {
      counters.forEach(function (el) {
        if (el.dataset.counted) return;
        if (scope && !scope.contains(el)) return;
        el.dataset.counted = '1';
        var raw = (el.dataset.count || el.textContent).replace(/[^0-9]/g, '');
        if (raw) countUp(el, parseInt(raw, 10), '');
      });
    }
    if ('IntersectionObserver' in window && !reduced) {
      revealEls.forEach(function (el, idx) {
        el.classList.add('reveal-armed');
        el.style.transitionDelay = ((idx % 4) * 60) + 'ms';
      });
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('reveal-in');
          runCounters(entry.target);
          io.unobserve(entry.target);
        });
      }, { threshold: 0.12 });
      revealEls.forEach(function (el) { io.observe(el); });
      if (podium) {
        new IntersectionObserver(function (entries, obs) {
          if (!entries[0].isIntersecting) return;
          podium.classList.add('podium-in');
          podium.querySelectorAll('.hero-prize strong').forEach(function (el) {
            countUp(el, parseInt(el.textContent.replace(/[^0-9]/g, ''), 10), '$');
          });
          obs.disconnect();
        }, { threshold: 0.25 }).observe(podium);
      }
      /* Safety: never leave armed content hidden */
      setTimeout(function () {
        revealEls.forEach(function (el) { el.classList.add('reveal-in'); });
        if (podium) podium.classList.add('podium-in');
        runCounters(null);
      }, 3500);
    } else {
      runCounters(null);
      if (podium) podium.classList.add('podium-in');
    }

    /* POTW preview division toggle and XP bar */
    var preview = document.getElementById('potw-preview');
    if (preview) {
      var ptext = document.getElementById('potw-preview-text');
      var texts = { '1': 'Division 1, grades 4 to 6: a gentler problem every Monday.', '2': 'Division 2, grades 7 to 8: a stretchier problem every Monday.' };
      preview.querySelectorAll('.potw-div-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          preview.querySelectorAll('.potw-div-btn').forEach(function (b) { b.classList.remove('active'); });
          btn.classList.add('active');
          preview.classList.toggle('division-2', btn.dataset.div === '2');
          preview.classList.toggle('division-1', btn.dataset.div === '1');
          if (ptext) { ptext.style.opacity = '0'; setTimeout(function () { ptext.textContent = texts[btn.dataset.div]; ptext.style.opacity = '1'; }, reduced ? 0 : 180); }
        });
      });
      var fill = document.getElementById('potw-xp-fill');
      if (fill && 'IntersectionObserver' in window) {
        new IntersectionObserver(function (entries, obs) {
          if (entries[0].isIntersecting) { fill.classList.add('filled'); obs.disconnect(); }
        }, { threshold: 0.4 }).observe(preview);
      } else if (fill) fill.classList.add('filled');
    }

    });
    /* Trick typing demo with replay */
    var demo = document.getElementById('trick-demo');
    if (demo) {
      demo.classList.add('demo-armed');
      var dTyped = document.getElementById('trick-demo-typed');
      var steps = demo.querySelectorAll('[data-step]');
      var result = demo.querySelector('.trick-demo-result');
      var answer = document.getElementById('trick-demo-answer');
      var tFill = document.getElementById('trick-xp-fill');
      var timers = [], demoRun = 0;
      function playDemo(explicit) {
        var run = ++demoRun;
        demo.dataset.played = explicit ? 'replay' : 'auto';
        timers.forEach(clearTimeout); timers = [];
        steps.forEach(function (s) { s.classList.remove('shown'); });
        if (result) result.classList.remove('shown');
        if (tFill) tFill.classList.remove('filled');
        if (reduced && !explicit) {
          dTyped.textContent = '32 × 38';
          steps.forEach(function (s) { s.classList.add('shown'); });
          if (result) result.classList.add('shown');
          if (answer) answer.textContent = '1216';
          if (tFill) tFill.classList.add('filled');
          return;
        }
        var full = '32 × 38', i = 0, nextAt = performance.now();
        dTyped.textContent = '';
        function typeStep(now) {
          if (run !== demoRun) return;
          if (document.hidden) { requestAnimationFrame(typeStep); return; }
          if (now < nextAt) { requestAnimationFrame(typeStep); return; }
          i++;
          dTyped.textContent = full.slice(0, i);
          nextAt = now + 110;
          if (i < full.length) requestAnimationFrame(typeStep);
          else {
            steps.forEach(function (s, idx) {
              timers.push(setTimeout(function () { if (run === demoRun) s.classList.add('shown'); }, 450 + idx * 550));
            });
            timers.push(setTimeout(function () {
              if (run !== demoRun) return;
              if (result) result.classList.add('shown');
              if (answer) countUp(answer, 1216, '');
              if (tFill) tFill.classList.add('filled');
            }, 450 + steps.length * 550 + 250));
          }
        }
        requestAnimationFrame(typeStep);
      }
      var replay = document.getElementById('trick-demo-replay');
      if (replay) replay.addEventListener('click', function () { playDemo(true); });
      demo.addEventListener('click', function (e) { if (e.target === demo) playDemo(true); });
      if ('IntersectionObserver' in window) {
        var demoPlayed = false;
        var demoObs = new IntersectionObserver(function (entries, obs) {
          if (entries[0].isIntersecting && !demoPlayed) { demoPlayed = true; playDemo(false); obs.disconnect(); }
        }, { threshold: 0.1, rootMargin: '80px 0px' });
        demoObs.observe(demo);
        /* Fallback if observer never fires (embedded webviews): if the
           demo is already near the viewport shortly after load, play. */
        setTimeout(function () {
          if (demoPlayed) return;
          var r = demo.getBoundingClientRect();
          if (r.top < window.innerHeight + 80 && r.bottom > -80) { demoPlayed = true; playDemo(false); demoObs.disconnect(); }
        }, 1200);
      } else playDemo(false);
    }
  });
})();

/* ---------- Holiday theme system (approved Dec 19, 2026) ----------
   One shared engine for every page that loads app.js. Dates are
   Central Time. Test site and localhost can preview any holiday with
   ?holidayPreview=<id> or ?holidayDate=YYYY-MM-DD; the live site
   ignores preview parameters. Decorations sit behind content or at
   the edges, never over words. Active contest, mock, and timed
   Trick screens switch to calm mode automatically. */
(function initHolidayThemes() {
  var STORAGE_KEY = 'primi-holiday-theme';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var isLocal = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  var previewAllowed = TEST_SITE || isLocal || /primi-math-test/.test(window.location.hostname);
  var params = new URLSearchParams(window.location.search);
  var previewId = previewAllowed ? params.get('holidayPreview') : null;
  var previewDate = previewAllowed ? params.get('holidayDate') : null;
  var previewMode = previewAllowed ? params.get('holidayMode') : null;

  function pad(n) { return String(n).padStart(2, '0'); }
  function key(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function parseKey(k) { var p = k.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
  function addDays(k, n) {
    var d = new Date(parseKey(k) + n * 86400000);
    return key(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  function centralToday() {
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    var o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    return o.year + '-' + o.month + '-' + o.day;
  }
  function nthWeekday(year, month, weekday, n) {
    var first = new Date(Date.UTC(year, month - 1, 1));
    var delta = (weekday - first.getUTCDay() + 7) % 7;
    return key(year, month, 1 + delta + (n - 1) * 7);
  }
  function lastWeekday(year, month, weekday) {
    var last = new Date(Date.UTC(year, month, 0));
    var delta = (last.getUTCDay() - weekday + 7) % 7;
    return key(year, month, last.getUTCDate() - delta);
  }

  var TABLE = {
    'lunar-new-year': { 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26' },
    easter: { 2026: '2026-04-05', 2027: '2027-03-28', 2028: '2028-04-16' },
    'mid-autumn': { 2026: '2026-09-25', 2027: '2027-09-15', 2028: '2028-10-03' },
    diwali: { 2026: '2026-11-08', 2027: '2027-10-29', 2028: '2028-10-17' },
    hanukkah: {
      2026: ['2026-12-04', '2026-12-12'],
      2027: ['2027-12-24', '2028-01-01'],
      2028: ['2028-12-12', '2028-12-20']
    }
  };

  /* colors: deep background, panel, main accent, second accent,
     third accent, soft glow. Symbols are edge and particle art. */
  var THEMES = [
    { id:'new-year', name:'New Year', level:1, date:function(y){return key(y,1,1);}, before:0, after:1, greeting:'Happy New Year from Primi Math', symbols:['✦','2','3','5','7','★'], particle:'fireworks', colors:['#050816','#101735','#FFD166','#C0C8FF','#FF6B9D','rgba(255,209,102,.28)'] },
    { id:'mlk-day', name:'Martin Luther King Jr. Day', level:2, solemn:true, date:function(y){return nthWeekday(y,1,1,3);}, greeting:'Honoring Dr. Martin Luther King Jr.', symbols:['✦','★'], particle:'none', colors:['#0A1020','#141E33','#E8C468','#F5F0DC','#7FB3FF','rgba(232,196,104,.18)'] },
    { id:'groundhog-day', name:'Groundhog Day', level:2, date:function(y){return key(y,2,2);}, greeting:'Will the groundhog see a prime shadow?', symbols:['❄','☀','2','3'], particle:'snow', colors:['#0B1626','#16263D','#8ED8FF','#FFD166','#FFFFFF','rgba(142,216,255,.22)'] },
    { id:'lunar-new-year', name:'Lunar New Year', level:1, table:'lunar-new-year', before:2, after:2, greeting:'Happy Lunar New Year', symbols:['🏮','✦','福','2','3','5'], particle:'lanterns', colors:['#24060A','#3A0D14','#FFD166','#FF4D4D','#FF9F68','rgba(255,77,77,.30)'] },
    { id:'valentines-day', name:"Valentine's Day", level:1, date:function(y){return key(y,2,14);}, before:3, after:1, greeting:'Primes make the perfect pair', symbols:['♥','♡','2','3','5','7'], particle:'hearts', colors:['#220713','#38101F','#FF5C8A','#FFB3C7','#FFD166','rgba(255,92,138,.30)'] },
    { id:'presidents-day', name:"Presidents' Day", level:2, date:function(y){return nthWeekday(y,2,1,3);}, greeting:"Happy Presidents' Day", symbols:['★','✦','2','3'], particle:'stars', colors:['#081226','#12213F','#FF6B6B','#FFFFFF','#5B8CFF','rgba(91,140,255,.24)'] },
    { id:'pi-day', name:'Pi Day', level:1, date:function(y){return key(y,3,14);}, before:2, after:1, greeting:'Happy Pi Day: 3.1415926535', symbols:['π','3.14','✦','2','3','5'], particle:'pi', colors:['#071A1C','#0E2E30','#2DD4BF','#FFD166','#FF8FAB','rgba(45,212,191,.30)'] },
    { id:'st-patricks-day', name:"St. Patrick's Day", level:1, date:function(y){return key(y,3,17);}, before:3, after:1, greeting:'Lucky primes and golden answers', symbols:['☘','♣','✦','2','3','5'], particle:'clovers', colors:['#041A10','#0B2E1D','#35E08A','#FFD166','#8FF5C0','rgba(53,224,138,.30)'] },
    { id:'first-day-spring', name:'First Day of Spring', level:2, date:function(y){return key(y,3,20);}, before:0, after:2, greeting:'Spring is here, primes are blooming', symbols:['✿','❀','🦋','2','3'], particle:'petals', colors:['#0B1D16','#173326','#7EE787','#FFB7D5','#FFD166','rgba(126,231,135,.26)'] },
    { id:'easter', name:'Easter', level:1, table:'easter', before:3, after:1, greeting:'Happy Easter and happy problem solving', symbols:['🥚','✿','🐣','2','3','5'], particle:'petals', colors:['#191426','#2A2140','#FFB7D5','#A7F3D0','#FFD166','rgba(255,183,213,.30)'] },
    { id:'april-fools', name:"April Fools' Day", level:2, date:function(y){return key(y,4,1);}, greeting:'No trick problems today, only playful primes', symbols:['?','!','2','3','5'], particle:'confetti', colors:['#160B2E','#26124A','#B388FF','#FFD166','#4DE3FF','rgba(179,136,255,.28)'] },
    { id:'earth-day', name:'Earth Day', level:2, date:function(y){return key(y,4,22);}, greeting:'Happy Earth Day', symbols:['🌎','🍃','✦','2','3'], particle:'leaves', colors:['#061A1A','#0D2E2A','#35E0B0','#5B8CFF','#B7F36D','rgba(53,224,176,.26)'] },
    { id:'cinco-de-mayo', name:'Cinco de Mayo', level:1, date:function(y){return key(y,5,5);}, before:2, after:1, greeting:'Happy Cinco de Mayo', symbols:['✦','🎉','2','3','5','7'], particle:'confetti', colors:['#1D0714','#33102A','#FF5C8A','#FFD166','#35E0B0','rgba(255,92,138,.30)'] },
    { id:'mothers-day', name:"Mother's Day", level:2, date:function(y){return nthWeekday(y,5,0,2);}, greeting:"Happy Mother's Day", symbols:['✿','♥','❀','2','3'], particle:'petals', colors:['#21101E','#351A32','#FF9EC7','#FFD166','#C4B5FD','rgba(255,158,199,.28)'] },
    { id:'memorial-day', name:'Memorial Day', level:2, solemn:true, date:function(y){return lastWeekday(y,5,1);}, greeting:'Remembering and honoring those who served', symbols:['★','✦'], particle:'none', colors:['#081226','#12213F','#E8C468','#FFFFFF','#FF6B6B','rgba(91,140,255,.18)'] },
    { id:'juneteenth', name:'Juneteenth', level:2, date:function(y){return key(y,6,19);}, greeting:'Happy Juneteenth', symbols:['★','✦','2','3','5'], particle:'confetti', colors:['#120A0A','#241414','#FFD166','#35E08A','#FF5C5C','rgba(255,209,102,.26)'] },
    { id:'fathers-day', name:"Father's Day", level:2, date:function(y){return nthWeekday(y,6,0,3);}, greeting:"Happy Father's Day", symbols:['★','🏆','2','3','5'], particle:'stars', colors:['#071626','#102A42','#38BDF8','#FFD166','#7EE787','rgba(56,189,248,.26)'] },
    { id:'first-day-summer', name:'First Day of Summer', level:2, date:function(y){return key(y,6,21);}, before:0, after:2, greeting:'Summer starts with sunshine and primes', symbols:['☀','🌊','✦','2','3'], particle:'bubbles', colors:['#062033','#0B3550','#FFD166','#38BDF8','#FF8FAB','rgba(255,209,102,.28)'] },
    { id:'independence-day', name:'Independence Day', level:1, date:function(y){return key(y,7,4);}, before:3, after:0, greeting:'Happy Fourth of July', symbols:['★','✦','2','3','5','7'], particle:'fireworks', colors:['#050B24','#101C46','#FF5C5C','#FFFFFF','#5B8CFF','rgba(91,140,255,.34)'] },
    { id:'labor-day', name:'Labor Day', level:2, date:function(y){return nthWeekday(y,9,1,1);}, greeting:'Happy Labor Day', symbols:['★','✦','2','3'], particle:'stars', colors:['#0A1428','#172744','#FF8FAB','#FFFFFF','#5B8CFF','rgba(91,140,255,.24)'] },
    { id:'patriot-day', name:'Patriot Day', level:2, solemn:true, date:function(y){return key(y,9,11);}, before:0, after:0, greeting:'We remember September 11', symbols:['★'], particle:'none', colors:['#0A1020','#151F33','#C9D4E3','#FFFFFF','#7FB3FF','rgba(201,212,227,.14)'] },
    { id:'mid-autumn', name:'Mid-Autumn Festival', level:1, table:'mid-autumn', before:2, after:1, greeting:'Happy Mid-Autumn Festival', symbols:['🌕','🏮','✦','2','3','5'], particle:'lanterns', colors:['#070D2B','#141B4D','#FFD166','#FF9F68','#C0C8FF','rgba(255,209,102,.32)'] },
    { id:'first-day-fall', name:'First Day of Fall', level:2, date:function(y){return key(y,9,22);}, before:0, after:2, greeting:'Fall leaves and fresh problems', symbols:['🍂','🍁','✦','2','3'], particle:'leaves', colors:['#1E1006','#33200F','#FF9F43','#FFD166','#E4572E','rgba(255,159,67,.28)'] },
    { id:'yom-kippur', name:'Yom Kippur', level:2, solemn:true, date:function(y){return y===2027?'2027-10-11':key(y,10,11);}, before:0, after:0, greeting:'Wishing you an easy fast', symbols:['✦'], particle:'none', colors:['#0B1220','#182238','#C9D4E3','#FFFFFF','#E8C468','rgba(201,212,227,.14)'] },
    { id:'diwali', name:'Diwali', level:1, table:'diwali', before:2, after:1, greeting:'Happy Diwali, festival of lights', symbols:['🪔','✦','★','2','3','5'], particle:'sparkles', colors:['#160726','#2A0F45','#FFD166','#FF5C8A','#B388FF','rgba(255,209,102,.34)'] },
    { id:'halloween', name:'Halloween', level:1, date:function(y){return key(y,10,31);}, before:6, after:0, greeting:'Happy Halloween, haunted primes are out', symbols:['🎃','🦇','🌙','2','3','5','7'], particle:'halloween', colors:['#12051F','#24103D','#FF8A00','#B388FF','#B7F36D','rgba(255,138,0,.34)'] },
    { id:'veterans-day', name:'Veterans Day', level:2, solemn:true, date:function(y){return key(y,11,11);}, greeting:'Thank you to our veterans', symbols:['★','✦'], particle:'none', colors:['#081226','#12213F','#E8C468','#FFFFFF','#FF6B6B','rgba(91,140,255,.18)'] },
    { id:'fibonacci-day', name:'Fibonacci Day', level:3, date:function(y){return key(y,11,23);}, before:0, after:0, greeting:'1, 1, 2, 3, 5, 8, 13', symbols:['🌀','1','2','3','5','8'], particle:'sparkles', colors:['#171106','#2B1E0B','#FFD166','#B7F36D','#FF9F68','rgba(255,209,102,.26)'] },
    { id:'thanksgiving', name:'Thanksgiving', level:1, date:function(y){return nthWeekday(y,11,4,4);}, thanksgivingWindow:true, greeting:'Happy Thanksgiving from Primi Math', symbols:['🦃','🍂','🎃','2','3','5'], particle:'leaves', colors:['#1E1006','#38200E','#FF9F43','#FFD166','#C7512C','rgba(255,159,67,.34)'] },
    { id:'first-day-winter', name:'First Day of Winter', level:2, date:function(y){return key(y,12,21);}, before:0, after:2, greeting:'Winter is here, snowflake primes and all', symbols:['❄','✦','2','3','5'], particle:'snow', colors:['#071426','#10263F','#8ED8FF','#FFFFFF','#C0C8FF','rgba(142,216,255,.28)'] },
    { id:'hanukkah', name:'Hanukkah', level:1, rangeTable:'hanukkah', greeting:'Happy Hanukkah', symbols:['🕎','✦','★','2','3','5'], particle:'sparkles', colors:['#06122E','#102452','#8ED8FF','#FFD166','#FFFFFF','rgba(142,216,255,.34)'] },
    { id:'christmas', name:'Christmas', level:1, date:function(y){return key(y,12,25);}, windowStart:function(y){return key(y,12,18);}, windowEnd:function(y){return key(y,12,26);}, greeting:'Merry Christmas from Primi Math', symbols:['🎄','❄','★','🔔','2','3','5'], particle:'snow', colors:['#061A12','#0E2E20','#FFD166','#FF5C5C','#35E08A','rgba(53,224,138,.34)'] },
    { id:'kwanzaa', name:'Kwanzaa', level:2, range:function(y){return [key(y,12,26), key(y+1,1,1)];}, greeting:'Happy Kwanzaa', symbols:['🕯','★','✦','2','3'], particle:'sparkles', colors:['#120A0A','#241414','#FFD166','#35E08A','#FF5C5C','rgba(255,209,102,.28)'] },
    { id:'new-years-eve', name:"New Year's Eve", level:1, date:function(y){return key(y,12,31);}, before:0, after:0, greeting:'Counting down to midnight Central Time', symbols:['✦','★','2','3','5','7'], particle:'fireworks', colors:['#050816','#101735','#FFD166','#C0C8FF','#FF6B9D','rgba(255,209,102,.36)'] }
  ];

  function occurrence(theme, year) {
    var start, end;
    if (theme.rangeTable) {
      var r = TABLE[theme.rangeTable][year];
      if (!r) return null;
      start = r[0]; end = r[1];
    } else if (theme.range) {
      var rr = theme.range(year); start = rr[0]; end = rr[1];
    } else {
      var d = theme.table ? TABLE[theme.table][year] : theme.date(year);
      if (!d) return null;
      if (theme.windowStart) { start = theme.windowStart(year); end = theme.windowEnd(year); }
      else if (theme.thanksgivingWindow) { start = addDays(d, -3); end = addDays(d, 3); }
      else {
        var before = theme.before != null ? theme.before : (theme.level === 1 ? 3 : theme.level === 2 ? 1 : 0);
        var after = theme.after != null ? theme.after : (theme.level === 1 ? 1 : theme.level === 2 ? 1 : 0);
        start = addDays(d, -before); end = addDays(d, after);
      }
    }
    return { theme: theme, start: start, end: end, year: year };
  }

  function activeFor(dateKey) {
    var year = Number(dateKey.slice(0, 4));
    var hits = [];
    THEMES.forEach(function (theme) {
      [year - 1, year, year + 1].forEach(function (y) {
        var occ = occurrence(theme, y);
        if (occ && dateKey >= occ.start && dateKey <= occ.end) hits.push(occ);
      });
    });
    if (!hits.length) return null;
    var ids = hits.map(function (h) { return h.theme.id; });
    function pick(id) { return hits.filter(function (h) { return h.theme.id === id; })[0]; }
    var winter = ['christmas', 'hanukkah', 'kwanzaa'].filter(function (id) { return ids.indexOf(id) !== -1; });
    if (ids.indexOf('new-years-eve') !== -1) return pick('new-years-eve');
    if (winter.length > 1 && ids.indexOf('new-year') === -1) {
      var names = winter.map(function (id) { return pick(id).theme.name; });
      return {
        theme: {
          id: 'winter-blend', name: names.join(' and '), level: 1,
          greeting: 'Celebrating ' + names.join(' and '),
          symbols: ['🎄','🕎','🕯','❄','★','2','3','5'], particle: 'snow',
          colors: ['#071426','#12283F','#FFD166','#FF5C5C','#35E08A','rgba(255,209,102,.34)']
        },
        start: dateKey, end: dateKey, year: year, blend: winter
      };
    }
    hits.sort(function (a, b) {
      var as = a.theme.solemn ? 0 : 1, bs = b.theme.solemn ? 0 : 1;
      if (as !== bs) return as - bs;
      if (a.theme.level !== b.theme.level) return a.theme.level - b.theme.level;
      return (parseKey(a.end) - parseKey(a.start)) - (parseKey(b.end) - parseKey(b.start));
    });
    return hits[0];
  }

  function themeById(id) {
    if (id === 'winter-blend') {
      return { theme: { id:'winter-blend', name:'Christmas and Hanukkah and Kwanzaa', level:1, greeting:'Celebrating Christmas and Hanukkah and Kwanzaa', symbols:['🎄','🕎','🕯','❄','★','2','3'], particle:'snow', colors:['#071426','#12283F','#FFD166','#FF5C5C','#35E08A','rgba(255,209,102,.34)'] }, start: centralToday(), end: centralToday(), year: Number(centralToday().slice(0,4)) };
    }
    var theme = THEMES.filter(function (t) { return t.id === id; })[0];
    if (!theme) return null;
    var y = Number(centralToday().slice(0, 4));
    return occurrence(theme, y) || occurrence(theme, y + 1) || { theme: theme, start: centralToday(), end: centralToday(), year: y };
  }

  var today = centralToday();
  var active = null;
  if (previewId) active = themeById(previewId);
  else if (previewDate && /^\d{4}-\d{2}-\d{2}$/.test(previewDate)) active = activeFor(previewDate);
  else active = activeFor(today);

  var enabled = true;
  try { enabled = window.localStorage.getItem(STORAGE_KEY) !== 'off'; } catch (e) {}
  var contestDay = CONTEST_DATES.indexOf(previewDate || today) !== -1 && !previewId;
  var organizer = document.body && document.body.dataset.page === 'organizer';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  var canvas = null, ctx = null, particles = [], rockets = [], raf = 0, lastLaunch = 0;
  var countdownTimer = 0, simulatedRemaining = null, midnightShown = false;

  function isCalmNow() {
    return organizer || contestDay || document.body.classList.contains('test-focus-mode');
  }

  function makeToggle() {
    var btn = el('button', 'holiday-toggle', enabled ? 'Holiday theme: On' : 'Holiday theme: Off');
    btn.type = 'button';
    btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    btn.addEventListener('click', function () {
      enabled = !enabled;
      try { window.localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off'); } catch (e) {}
      window.location.reload();
    });
    window.__primiHolidayToggle = btn;
    if (!enabled) { btn.classList.add('holiday-toggle-floating'); document.body.appendChild(btn); }
  }

  function makePreviewPanel() {
    if (!previewAllowed) return;
    var panel = el('details', 'holiday-preview-panel'); var summary = el('summary', '', 'Holiday preview'); panel.appendChild(summary);
    panel.setAttribute('aria-label', 'Holiday theme preview, test site only');
    var label = el('label', '', 'Theme ');
    var select = document.createElement('select');
    select.innerHTML = '<option value="">Today</option>' + THEMES.map(function (t) {
      return '<option value="' + t.id + '"' + (previewId === t.id ? ' selected' : '') + '>' + t.name + '</option>';
    }).join('') + '<option value="winter-blend"' + (previewId === 'winter-blend' ? ' selected' : '') + '>Winter blend</option>';
    select.addEventListener('change', function () {
      var url = new URL(window.location.href);
      url.searchParams.delete('holidayDate'); url.searchParams.delete('holidayMode');
      if (select.value) url.searchParams.set('holidayPreview', select.value);
      else url.searchParams.delete('holidayPreview');
      window.location.href = url.toString();
    });
    label.appendChild(select);
    panel.appendChild(label);
    [['Final minute', 'final-minute'], ['Midnight', 'midnight']].forEach(function (pair) {
      var b = el('button', '', pair[0]); b.type = 'button';
      b.addEventListener('click', function () {
        var url = new URL(window.location.href);
        url.searchParams.set('holidayPreview', pair[1] === 'midnight' ? 'new-year' : 'new-years-eve');
        url.searchParams.set('holidayMode', pair[1]);
        window.location.href = url.toString();
      });
      panel.appendChild(b);
    });
    document.body.appendChild(panel);
  }

  function isChristmasTheme(theme) {
    return theme.id === 'christmas' || theme.id === 'winter-blend';
  }

  function addSantaHat(parent, extraClass) {
    if (!parent || parent.querySelector(':scope > .santa-hat')) return;
    var hat = el('span', 'santa-hat' + (extraClass ? ' ' + extraClass : ''));
    hat.setAttribute('aria-hidden', 'true');
    parent.appendChild(hat);
  }

  function snowGlobeFlurry(demo) {
    if (!demo || reduced || isCalmNow()) return;
    for (var i = 0; i < 14; i++) {
      var flake = el('span', 'snow-globe-flake', i % 4 === 0 ? '★' : '❄');
      flake.setAttribute('aria-hidden', 'true');
      flake.style.left = (4 + Math.random() * 92) + '%';
      flake.style.fontSize = (10 + Math.random() * 13) + 'px';
      flake.style.animationDelay = (Math.random() * 0.35) + 's';
      flake.style.setProperty('--drift', ((Math.random() - 0.5) * 56) + 'px');
      demo.appendChild(flake);
      setTimeout(function (node) { node.remove(); }, 2100, flake);
    }
  }

  function decorateChristmas(theme) {
    if (!isChristmasTheme(theme) || isCalmNow()) return;
    if (!reduced && !document.querySelector('.christmas-side-snow')) {
      ['left', 'right'].forEach(function (side) {
        var rail = el('div', 'christmas-side-snow christmas-side-snow-' + side);
        rail.setAttribute('aria-hidden', 'true');
        document.body.appendChild(rail);
      });
    }

    var h1 = document.querySelector('.hero h1');
    if (h1 && !h1.querySelector('.santa-prime')) {
      var first = h1.firstChild;
      if (first && first.nodeType === 3 && /^Two\b/.test(first.textContent)) {
        var wrap = el('span', 'santa-prime', 'Two');
        first.textContent = first.textContent.slice(3);
        h1.insertBefore(wrap, first);
        addSantaHat(wrap, 'santa-hat-slogan');
      }
    }
    function addDrillHats() {
      document.querySelectorAll('.drill-art').forEach(function (art) {
        var symbol = art.querySelector('.drill-symbol');
        if (symbol && ['p', 'C', 'x', '△'].indexOf(symbol.textContent.trim()) !== -1) addSantaHat(symbol, 'santa-hat-drill');
      });
    }
    addDrillHats();
    if ('MutationObserver' in window && !document.body.dataset.santaHatObserver) {
      document.body.dataset.santaHatObserver = '1';
      var hatTimer = 0;
      new MutationObserver(function (records) {
        var relevant = records.some(function (r) {
          return Array.prototype.some.call(r.addedNodes, function (n) {
            return n.nodeType === 1 && (n.matches('.drill-art,.stat-card') || n.querySelector('.drill-art,.stat-card'));
          });
        });
        if (!relevant) return;
        clearTimeout(hatTimer);
        hatTimer = setTimeout(addDrillHats, 120);
      }).observe(document.body, { childList: true, subtree: true });
    }
    document.querySelectorAll('.stat-card').forEach(function (card) {
      var num = card.querySelector('.stat-num');
      if (num && num.textContent.trim() === '2') addSantaHat(card, 'santa-hat-stat');
    });

    var heroInner = document.querySelector('.hero-inner');
    var chips = document.querySelector('.hero-chips');
    if (heroInner && chips && !heroInner.querySelector('.prime-ribbon')) {
      var ribbon = el('div', 'prime-ribbon');
      ribbon.setAttribute('aria-hidden', 'true');
      [2, 3, 5, 7, 11, 13, 17, 19, 23, 29].forEach(function (n) {
        ribbon.appendChild(el('span', '', String(n)));
      });
      chips.parentNode.insertBefore(ribbon, chips.nextSibling);
    }
    if (heroInner && !heroInner.querySelector('.pascal-tree')) {
      var tree = el('div', 'pascal-tree');
      tree.setAttribute('aria-hidden', 'true');
      tree.appendChild(el('div', 'pascal-star', '★'));
      [[1], [1, 1], [1, 2, 1], [1, 3, 3, 1], [1, 4, 6, 4, 1], [1, 5, 10, 10, 5, 1]].forEach(function (row) {
        var rowEl = el('div', 'pascal-row');
        row.forEach(function (n) {
          var prime = [2, 3, 5].indexOf(n) !== -1;
          rowEl.appendChild(el('span', 'pascal-num' + (prime ? ' prime-lit' : ''), String(n)));
        });
        tree.appendChild(rowEl);
      });
      tree.appendChild(el('div', 'pascal-trunk'));
      tree.appendChild(el('div', 'pascal-label', "Pascal's Triangle tree"));
      heroInner.appendChild(tree);
    }

    if (heroInner && !heroInner.querySelector('.christmas-snow-globe')) {
      var stage = el('div', 'christmas-hero-stage');
      var globe = el('button', 'christmas-snow-globe');
      globe.type = 'button';
      globe.setAttribute('aria-label', 'Shake the Primi Math snow globe');
      globe.innerHTML =
        '<span class="snow-globe-dome" aria-hidden="true">' +
          '<span class="snow-globe-sky"></span>' +
          '<span class="snow-globe-tree"><span class="snow-globe-star">★</span>' +
            '<span class="snow-globe-row">1</span><span class="snow-globe-row">1 1</span>' +
            '<span class="snow-globe-row">1 <b>2</b> 1</span><span class="snow-globe-row">1 <b>3</b> <b>3</b> 1</span>' +
          '</span>' +
          '<span class="snow-globe-prime">2</span>' +
          '<span class="snow-globe-ground"></span>' +
          '<span class="snow-globe-glass"></span>' +
        '</span>' +
        '<span class="snow-globe-base" aria-hidden="true"><span>Primi Math</span></span>' +
        '<span class="snow-globe-caption">Tap to shake</span>';
      var dome = globe.querySelector('.snow-globe-dome');
      /* Persistent snow physics: flakes start settled on the
         ground, keep position and velocity between shakes, and
         settle wherever they land. Coordinates are percentages
         of the dome so phone and desktop share one simulation. */
      var snowFlakes = [];
      var snowDomeSize = window.innerWidth < 640 ? 160 : 176;
      function snowGroundY(x) {
        var edge = Math.min(1, Math.abs(x - 50) / 50);
        return 80.5 + edge * edge * 5.5;
      }
      function renderSnow() {
        var size = snowDomeSize || 176;
        snowFlakes.forEach(function (f) {
          f.node.style.transform = 'translate(-50%,-50%) translate(' +
            (f.x / 100 * size).toFixed(1) + 'px,' + (f.y / 100 * size).toFixed(1) +
            'px) rotate(' + f.rot.toFixed(1) + 'deg)';
        });
        var settled = snowFlakes.filter(function (f) { return f.settled; }).length;
        globe.dataset.snowSettled = String(settled);
        globe.dataset.snowState = settled === snowFlakes.length ? 'settled' : 'moving';
      }
      for (var fi = 0; fi < (window.innerWidth < 640 ? 34 : 44); fi++) {
        var flakeNode = el('span', 'snow-globe-snow', fi % 6 === 0 ? '★' : '❄');
        flakeNode.setAttribute('aria-hidden', 'true');
        var flakeSize = 7 + Math.random() * 7;
        flakeNode.style.fontSize = flakeSize.toFixed(1) + 'px';
        flakeNode.style.opacity = (0.72 + Math.random() * 0.28).toFixed(2);
        dome.appendChild(flakeNode);
        var startX = 18 + Math.random() * 64;
        var depth = Math.random() * 4.6;
        snowFlakes.push({
          node: flakeNode,
          x: startX,
          y: snowGroundY(startX) - depth,
          vx: 0, vy: 0,
          size: flakeSize,
          radius: flakeSize / 3.4,
          depth: depth,
          rot: Math.random() * 360,
          vr: 0,
          swayPhase: Math.random() * Math.PI * 2,
          swayFreq: 1.4 + Math.random() * 2.2,
          swayAmp: 2.2 + Math.random() * 4.2,
          terminal: 8.5 + Math.random() * 8.5,
          lift: 0.72 + Math.random() * 0.62,
          settled: true
        });
      }
      renderSnow();

      var snowRaf = 0;
      var snowLastFrame = 0;
      var shakeTimer = 0;
      function stepSnow(now) {
        snowRaf = 0;
        if (document.hidden || reduced || isCalmNow()) { snowLastFrame = 0; return; }
        var dt = snowLastFrame ? Math.min(0.033, (now - snowLastFrame) / 1000) : 0.016;
        snowLastFrame = now;
        var moving = false;
        snowFlakes.forEach(function (f) {
          if (f.settled) return;
          moving = true;
          var sway = Math.sin(now / 1000 * f.swayFreq + f.swayPhase) * f.swayAmp;
          f.vx += sway * dt;
          f.vy += 58 * dt;
          var drag = Math.exp(-1.55 * dt);
          f.vx *= drag;
          if (f.vy > f.terminal) f.vy = f.terminal + (f.vy - f.terminal) * Math.exp(-3.2 * dt);
          f.x += f.vx * dt;
          f.y += f.vy * dt;
          f.rot += f.vr * dt;
          f.vr *= Math.exp(-1.1 * dt);
          /* Soft dome wall collision. */
          var dx = f.x - 50;
          var dy = f.y - 50;
          var dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
          var maxDist = 47.5 - f.radius;
          if (dist > maxDist) {
            var nx = dx / dist;
            var ny = dy / dist;
            f.x = 50 + nx * maxDist;
            f.y = 50 + ny * maxDist;
            var outward = f.vx * nx + f.vy * ny;
            if (outward > 0) {
              f.vx -= 1.45 * outward * nx;
              f.vy -= 1.45 * outward * ny;
              f.vx *= 0.72;
              f.vy *= 0.72;
            }
          }
          /* Ground collision: bounce lightly, then settle in place. */
          var floor = snowGroundY(f.x) - f.depth;
          if (f.y >= floor) {
            f.y = floor;
            if (Math.abs(f.vy) < 7 && Math.abs(f.vx) < 9) {
              f.vx = 0; f.vy = 0; f.vr = 0; f.settled = true;
            } else {
              f.vy = -Math.abs(f.vy) * 0.16;
              f.vx *= 0.58;
              f.vr *= 0.5;
            }
          }
        });
        renderSnow();
        if (moving && snowFlakes.some(function (f) { return !f.settled; })) {
          snowRaf = window.requestAnimationFrame(stepSnow);
        } else {
          snowLastFrame = 0;
          renderSnow();
        }
      }
      function startSnow() {
        if (!snowRaf && !reduced && !document.hidden && !isCalmNow()) {
          snowLastFrame = 0;
          snowRaf = window.requestAnimationFrame(stepSnow);
        }
      }
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden && snowFlakes.some(function (f) { return !f.settled; })) startSnow();
      });
      var snowResizeRaf = 0;
      window.addEventListener('resize', function () {
        if (snowResizeRaf) return;
        snowResizeRaf = requestAnimationFrame(function () {
          snowResizeRaf = 0;
          snowDomeSize = dome.clientWidth || snowDomeSize;
          renderSnow();
        });
      });

      function shakeGlobe(strength, dirX, dirY) {
        if (reduced || isCalmNow()) return;
        strength = Math.max(0.16, Math.min(1.65, strength || 1));
        dirX = Math.max(-1, Math.min(1, dirX || 0));
        dirY = Math.max(-1, Math.min(1, dirY || 0));
        var swirlSign = dirX < -0.12 ? -1 : 1;
        snowFlakes.forEach(function (f) {
          var chance = 0.34 + strength * 0.48;
          if (f.settled && Math.random() > chance) return;
          f.settled = false;
          var tangentX = -(f.y - 56) / 50;
          var tangentY = (f.x - 50) / 50;
          f.vx += (dirX * (20 + Math.random() * 34) +
            tangentX * swirlSign * (13 + Math.random() * 25) +
            (Math.random() - 0.5) * 22) * strength * f.lift;
          f.vy -= ((46 + Math.random() * 72) * f.lift +
            Math.abs(dirY) * (12 + Math.random() * 22)) * strength;
          f.vr += (Math.random() - 0.5) * 260 * strength;
        });
        globe.style.setProperty('--globe-shake-deg', (1.4 + strength * 2.2).toFixed(2) + 'deg');
        globe.classList.remove('shaking');
        void globe.offsetWidth;
        globe.classList.add('shaking');
        clearTimeout(shakeTimer);
        shakeTimer = setTimeout(function () { globe.classList.remove('shaking'); }, 620);
        renderSnow();
        startSnow();
      }
      var caption = globe.querySelector('.snow-globe-caption');
      var motionReady = false;
      var motionAsked = false;
      var lastMotion = null;
      var lastImpulseAt = 0;
      function onDeviceMotion(event) {
        if (reduced || isCalmNow() || document.hidden) {
          if (isCalmNow()) window.removeEventListener('devicemotion', onDeviceMotion);
          return;
        }
        var a = event.accelerationIncludingGravity || event.acceleration;
        if (!a || a.x == null) return;
        var current = { x: a.x || 0, y: a.y || 0, z: a.z || 0, t: Date.now() };
        if (lastMotion) {
          var dx = current.x - lastMotion.x;
          var dy = current.y - lastMotion.y;
          var dz = current.z - lastMotion.z;
          var delta = Math.sqrt(dx * dx + dy * dy + dz * dz);
          var magnitude = Math.sqrt(current.x * current.x + current.y * current.y + current.z * current.z);
          if (delta > 6.5 && magnitude > 12.5 && current.t - lastImpulseAt > 135) {
            lastImpulseAt = current.t;
            var strength = Math.max(0.2, Math.min(1.65, (delta - 5) / 24));
            shakeGlobe(strength, dx / Math.max(delta, 1), dy / Math.max(delta, 1));
          }
        }
        lastMotion = current;
      }
      function enableDeviceShake() {
        if (motionReady || reduced || isCalmNow()) return;
        if (!('DeviceMotionEvent' in window)) {
          if (caption) caption.textContent = 'Tap to shake';
          return;
        }
        if (typeof DeviceMotionEvent.requestPermission === 'function') {
          if (motionAsked) return;
          motionAsked = true;
          DeviceMotionEvent.requestPermission().then(function (state) {
            if (state === 'granted') {
              motionReady = true;
              window.addEventListener('devicemotion', onDeviceMotion);
              if (caption) caption.textContent = 'Shake your device or tap';
            } else if (caption) {
              caption.textContent = 'Tap to shake';
            }
          }).catch(function () {
            if (caption) caption.textContent = 'Tap to shake';
          });
          return;
        }
        motionReady = true;
        window.addEventListener('devicemotion', onDeviceMotion);
        if (caption) caption.textContent = 'Shake your device or tap';
      }
      if (caption && 'DeviceMotionEvent' in window && typeof DeviceMotionEvent.requestPermission === 'function') {
        caption.textContent = 'Tap globe to enable shake';
      } else if (caption && 'DeviceMotionEvent' in window && window.matchMedia && window.matchMedia('(pointer:coarse)').matches) {
        caption.textContent = 'Tap or shake your device';
        enableDeviceShake();
      }
      globe.addEventListener('click', function (event) {
        var rect = globe.getBoundingClientRect();
        var offset = rect.width ? ((event.clientX - rect.left) / rect.width - 0.5) * 2 : 0;
        shakeGlobe(1.12, offset * 0.55, -0.35);
        enableDeviceShake();
      });
      stage.appendChild(globe);
      var existingTree = heroInner.querySelector('.pascal-tree');
      if (existingTree) stage.appendChild(existingTree);
      heroInner.appendChild(stage);
    }

    var demo = document.getElementById('trick-demo');
    if (demo && !demo.dataset.snowGlobeReady) {
      demo.dataset.snowGlobeReady = '1';
      var replay = document.getElementById('trick-demo-replay');
      if (replay) replay.addEventListener('click', function () {
        snowGlobeFlurry(demo);
        var globeBtn = document.querySelector('.christmas-snow-globe');
        if (globeBtn && !reduced) globeBtn.click();
      });
      var result = demo.querySelector('.trick-demo-result');
      if (result && 'MutationObserver' in window) {
        var seen = false;
        new MutationObserver(function () {
          var shown = result.classList.contains('shown');
          if (shown && !seen) snowGlobeFlurry(demo);
          seen = shown;
        }).observe(result, { attributes: true, attributeFilter: ['class'] });
      }
    }

    var hero = document.querySelector('.hero');
    if (hero && !reduced && window.matchMedia && window.matchMedia('(pointer:fine)').matches && !hero.dataset.festiveTrailReady) {
      hero.dataset.festiveTrailReady = '1';
      var lastTrail = 0;
      hero.addEventListener('pointermove', function (event) {
        var now = performance.now();
        if (now - lastTrail < 120 || isCalmNow()) return;
        lastTrail = now;
        var spark = el('span', 'festive-trail', Math.random() < 0.55 ? '★' : '❄');
        spark.setAttribute('aria-hidden', 'true');
        spark.style.left = event.clientX + 'px';
        spark.style.top = event.clientY + 'px';
        spark.style.fontSize = (9 + Math.random() * 7) + 'px';
        document.body.appendChild(spark);
        setTimeout(function () { spark.remove(); }, 540);
      }, { passive: true });
    }
  }

  /* Bespoke enchantments for every non-Christmas holiday.
     Shared stage, ribbon, badge accessory, prize symbol, demo
     flurry, and hero trail, keyed by theme id. Christmas keeps
     its own decorateChristmas path above. */
  var ENCHANTMENTS = {
    'new-year': { art:'fireworks', label:'Firework primes', accessory:'✦', ribbon:['2','3','5','7','11','13','17','19'], trail:['✦','★','♥'] },
    'new-years-eve': { art:'fireworks', label:'Firework primes', accessory:'✦', ribbon:['2','3','5','7','11','13','17','19'], trail:['✦','★','♥'] },
    'mlk-day': { art:'rays', label:'Gold stars', accessory:'★', ribbon:['★','✦','★','✦','★'], trail:[] },
    'groundhog-day': { art:'groundhog', label:'Sun and shadow', accessory:'☀', ribbon:['❄','2','☀','3','❄','5'], trail:['✦','★','♥'] },
    'lunar-new-year': { art:'lanterns', label:'Lantern primes', accessory:'福', ribbon:['2','福','3','5','福','7','11'], trail:['✦','★','♥'] },
    'valentines-day': { art:'hearts', label:'Heart primes', accessory:'♥', ribbon:['2','♥','3','♡','5','♥','7'], trail:['✦','★','♥'] },
    'presidents-day': { art:'stars', label:'Star primes', accessory:'★', ribbon:['★','2','★','3','★','5'], trail:['✦','★','♥'] },
    'pi-day': { art:'pi', label:'Pi rings', accessory:'π', ribbon:['3','.','1','4','1','5','9','2','6'], trail:['✦','★','♥'] },
    'st-patricks-day': { art:'rainbow', label:'Clover primes', accessory:'☘', ribbon:['2','☘','3','7','5','☘','7'], trail:['✦','★','♥'] },
    'first-day-spring': { art:'flowers', label:'Blooming primes', accessory:'✿', ribbon:['✿','2','🦋','3','❀','5'], trail:['✦','★','♥'] },
    'easter': { art:'eggs', label:'Egg primes', accessory:'🥚', ribbon:['🥚','2','✿','3','🥚','5'], trail:['✦','★','♥'] },
    'april-fools': { art:'fools', label:'Playful primes', accessory:'?', ribbon:['?','2','!','3','?','5','!'], trail:['✦','★','♥'] },
    'earth-day': { art:'earth', label:'Earth primes', accessory:'🍃', ribbon:['🌎','2','🍃','3','♻','5'], trail:['✦','★','♥'] },
    'cinco-de-mayo': { art:'papel', label:'Banner primes', accessory:'✦', ribbon:['2','✦','3','🎉','5','✦','7'], trail:['✦','★','♥'] },
    'mothers-day': { art:'bouquet', label:'Flower primes', accessory:'✿', ribbon:['✿','2','♥','3','❀','5'], trail:['✦','★','♥'] },
    'memorial-day': { art:'memorial', label:'Calm stars', accessory:'★', ribbon:['★','✦','★','✦','★'], trail:[] },
    'juneteenth': { art:'juneteenth', label:'Celebration stars', accessory:'★', ribbon:['★','2','✦','3','★','5'], trail:['✦','★','♥'] },
    'fathers-day': { art:'trophy', label:'Trophy primes', accessory:'🏆', ribbon:['🏆','2','★','3','🏆','5'], trail:['✦','★','♥'] },
    'first-day-summer': { art:'summer', label:'Beach primes', accessory:'☀', ribbon:['☀','2','🌊','3','☀','5'], trail:['✦','★','♥'] },
    'independence-day': { art:'fireworks', label:'Firework primes', accessory:'★', ribbon:['★','2','✦','3','★','5','7'], trail:['✦','★','♥'] },
    'labor-day': { art:'labor', label:'Gear primes', accessory:'⚙', ribbon:['★','2','⚙','3','★','5'], trail:['✦','★','♥'] },
    'patriot-day': { art:'patriot', label:'Calm light', accessory:'★', ribbon:['★','✦','★'], trail:[] },
    'mid-autumn': { art:'moon', label:'Moon primes', accessory:'🌕', ribbon:['🌕','2','🏮','3','✦','5'], trail:['✦','★','♥'] },
    'first-day-fall': { art:'fall', label:'Acorn primes', accessory:'🍂', ribbon:['🍂','2','🍁','3','7','5'], trail:['✦','★','♥'] },
    'yom-kippur': { art:'calm-light', label:'Soft light', accessory:'✦', ribbon:['✦','★','✦'], trail:[] },
    'diwali': { art:'diyas', label:'Diya lights', accessory:'🪔', ribbon:['🪔','2','✦','3','🪔','5'], trail:['✦','★','♥'] },
    'halloween': { art:'halloween', label:'Pumpkin primes', accessory:'🎃', ribbon:['🎃','2','🦇','3','🌙','5','7'], trail:['✦','★','♥'] },
    'veterans-day': { art:'veterans', label:'Calm stars', accessory:'★', ribbon:['★','✦','★','✦','★'], trail:[] },
    'fibonacci-day': { art:'fibonacci', label:'Golden spiral', accessory:'🌀', ribbon:['1','1','2','3','5','8','13','21'], trail:['✦','★','♥'] },
    'thanksgiving': { art:'harvest', label:'Harvest primes', accessory:'🍂', ribbon:['🍂','2','🎃','3','🌾','5'], trail:['✦','★','♥'] },
    'first-day-winter': { art:'winter', label:'Snowflake primes', accessory:'❄', ribbon:['❄','2','✦','3','❄','5'], trail:['✦','★','♥'] },
    'hanukkah': { art:'menorah', label:'Menorah lights', accessory:'✦', ribbon:['✦','2','★','3','✦','5'], trail:['✦','★','♥'] },
    'kwanzaa': { art:'kinara', label:'Kinara lights', accessory:'🕯', ribbon:['🕯','2','★','3','✦','5'], trail:['✦','★','♥'] }
  };

  /* Inline SVG stage scenes: no emoji dependency, so no blank
     circles on devices missing an emoji font. Every holiday gets
     a drawn scene, prime 2 near center, ground line, short label. */
  function svgScene(art) {
    var A = 'var(--h-accent)', B = 'var(--h-accent-2)', C = 'var(--h-accent-3)';
    function g(x, y, sc, rot, inner, cls) {
      return '<g class="' + (cls || '') + '" transform="translate(' + x + ' ' + y + ') rotate(' + (rot || 0) + ') scale(' + (sc || 1) + ')">' + inner + '</g>';
    }
    function star(c, r) {
      r = r || 16; var p = '';
      for (var i = 0; i < 10; i++) { var rad = i % 2 ? r * 0.45 : r, a = Math.PI / 5 * i - Math.PI / 2; p += (i ? 'L' : 'M') + (Math.cos(a) * rad).toFixed(1) + ' ' + (Math.sin(a) * rad).toFixed(1); }
      return '<path d="' + p + 'Z" fill="' + c + '"/>';
    }
    function spark(c, r) { r = r || 13; return '<path d="M0 ' + (-r) + ' Q' + (r * .18) + ' ' + (-r * .18) + ' ' + r + ' 0 Q' + (r * .18) + ' ' + (r * .18) + ' 0 ' + r + ' Q' + (-r * .18) + ' ' + (r * .18) + ' ' + (-r) + ' 0 Q' + (-r * .18) + ' ' + (-r * .18) + ' 0 ' + (-r) + 'Z" fill="' + c + '"/>'; }
    function heart(c, r) { r = r || 18; return '<path d="M0 ' + (r * .85) + ' C' + (-r * 1.25) + ' ' + (r * .1) + ' ' + (-r * .95) + ' ' + (-r * .95) + ' 0 ' + (-r * .38) + ' C' + (r * .95) + ' ' + (-r * .95) + ' ' + (r * 1.25) + ' ' + (r * .1) + ' 0 ' + (r * .85) + 'Z" fill="' + c + '"/>'; }
    function leaf(c, r) { r = r || 20; return '<path d="M0 ' + (-r) + ' C' + (r * .9) + ' ' + (-r * .55) + ' ' + (r * .8) + ' ' + (r * .55) + ' 0 ' + r + ' C' + (-r * .8) + ' ' + (r * .55) + ' ' + (-r * .9) + ' ' + (-r * .55) + ' 0 ' + (-r) + 'Z" fill="' + c + '"/><path d="M0 ' + (-r * .85) + ' L0 ' + (r * .95) + '" stroke="rgba(60,25,0,.45)" stroke-width="2.4" stroke-linecap="round"/>'; }
    function acorn(n, c) {
      return '<path d="M-17 -4 Q-17 24 0 32 Q17 24 17 -4Z" fill="' + c + '"/>' +
        '<path d="M-20 -6 Q0 -22 20 -6 Q10 3 0 3 Q-10 3 -20 -6Z" fill="#6B4423"/>' +
        '<path d="M0 -16 Q3 -24 9 -27" stroke="#6B4423" stroke-width="4" fill="none" stroke-linecap="round"/>' +
        '<text y="19" text-anchor="middle" font-size="19" font-weight="900" fill="#3A2005">' + n + '</text>';
    }
    function coin(n, c) { return '<circle r="19" fill="' + c + '" stroke="rgba(90,55,0,.55)" stroke-width="3"/><circle r="13.5" fill="none" stroke="rgba(90,55,0,.4)" stroke-width="2"/><text y="6.5" text-anchor="middle" font-size="17" font-weight="900" fill="#5A3700">' + n + '</text>'; }
    function lantern(c, ch) {
      return '<line x1="0" y1="-52" x2="0" y2="-30" stroke="rgba(255,230,180,.65)" stroke-width="2.5"/>' +
        '<ellipse rx="24" ry="29" fill="' + c + '"/><ellipse rx="24" ry="29" fill="none" stroke="rgba(120,20,20,.5)" stroke-width="2.5"/>' +
        '<path d="M-13 -26 Q-19 0 -13 26 M13 -26 Q19 0 13 26 M0 -29 L0 29" stroke="rgba(120,20,20,.4)" stroke-width="2" fill="none"/>' +
        '<rect x="-10" y="-35" width="20" height="7" rx="2" fill="#8A5A00"/><rect x="-10" y="28" width="20" height="7" rx="2" fill="#8A5A00"/>' +
        (ch ? '<text y="8" text-anchor="middle" font-size="21" font-weight="900" fill="#FFE9A8">' + ch + '</text>' : '') +
        '<path d="M0 35 L-4 50 M0 35 L0 52 M0 35 L4 50" stroke="#FFD166" stroke-width="2.5" stroke-linecap="round"/>';
    }
    function egg(c, c2, n) {
      return '<path d="M0 -30 C15 -30 21 -8 21 6 C21 23 12 31 0 31 C-12 31 -21 23 -21 6 C-21 -8 -15 -30 0 -30Z" fill="' + c + '"/>' +
        '<path d="M-20 -2 Q-10 -10 0 -2 Q10 6 20 -2 L20 6 Q10 14 0 6 Q-10 -2 -20 6Z" fill="' + c2 + '"/>' +
        '<circle cx="-8" cy="17" r="3.4" fill="' + c2 + '"/><circle cx="8" cy="17" r="3.4" fill="' + c2 + '"/>' +
        (n ? '<text y="-12" text-anchor="middle" font-size="16" font-weight="900" fill="rgba(40,25,60,.75)">' + n + '</text>' : '');
    }
    function flower(c, c2) {
      var p = '';
      for (var i = 0; i < 6; i++) p += '<ellipse cx="0" cy="-15" rx="9" ry="15" fill="' + c + '" transform="rotate(' + (i * 60) + ')"/>';
      return p + '<circle r="8.5" fill="' + c2 + '"/>';
    }
    function pumpkin(c, face) {
      var s = '<ellipse rx="30" ry="24" fill="' + c + '"/><ellipse rx="18" ry="24" fill="none" stroke="rgba(110,45,0,.45)" stroke-width="2.5"/><ellipse rx="7" ry="24" fill="none" stroke="rgba(110,45,0,.35)" stroke-width="2"/>' +
        '<path d="M-3 -23 Q-1 -34 7 -36 L9 -28 Q3 -26 3 -22Z" fill="#2E7D46"/>';
      if (face) s += '<path d="M-16 -6 L-7 -6 L-11.5 3Z M16 -6 L7 -6 L11.5 3Z" fill="#2A1400"/><path d="M-15 11 Q-7 17 0 11 Q7 17 15 11 L11 19 Q0 24 -11 19Z" fill="#2A1400"/>';
      return s;
    }
    function moon(c, r) { r = r || 30; return '<path d="M' + (r * .72) + ' ' + (-r) + ' A' + r + ' ' + r + ' 0 1 0 ' + (r * .72) + ' ' + r + ' A' + (r * .8) + ' ' + (r * .8) + ' 0 1 1 ' + (r * .72) + ' ' + (-r) + 'Z" fill="' + c + '"/>'; }
    function fullMoon(r) {
      return '<circle r="' + r + '" fill="#FFE9A8"/><circle cx="' + (-r * .35) + '" cy="' + (-r * .2) + '" r="' + (r * .16) + '" fill="#F2D488"/><circle cx="' + (r * .3) + '" cy="' + (r * .28) + '" r="' + (r * .12) + '" fill="#F2D488"/><circle cx="' + (r * .42) + '" cy="' + (-r * .38) + '" r="' + (r * .09) + '" fill="#F2D488"/>';
    }
    function sun(c, r) {
      r = r || 24; var p = '';
      for (var i = 0; i < 12; i++) { var a = Math.PI / 6 * i; p += '<line x1="' + (Math.cos(a) * (r + 5)).toFixed(1) + '" y1="' + (Math.sin(a) * (r + 5)).toFixed(1) + '" x2="' + (Math.cos(a) * (r + 15)).toFixed(1) + '" y2="' + (Math.sin(a) * (r + 15)).toFixed(1) + '" stroke="' + c + '" stroke-width="4.5" stroke-linecap="round"/>'; }
      return p + '<circle r="' + r + '" fill="' + c + '"/><circle r="' + (r * .68) + '" fill="rgba(255,255,255,.35)"/>';
    }
    function burst(c, r) {
      r = r || 34; var p = '';
      for (var i = 0; i < 12; i++) { var a = Math.PI / 6 * i; p += '<line x1="' + (Math.cos(a) * 8).toFixed(1) + '" y1="' + (Math.sin(a) * 8).toFixed(1) + '" x2="' + (Math.cos(a) * r).toFixed(1) + '" y2="' + (Math.sin(a) * r).toFixed(1) + '" stroke="' + c + '" stroke-width="3.4" stroke-linecap="round"/><circle cx="' + (Math.cos(a) * (r + 6)).toFixed(1) + '" cy="' + (Math.sin(a) * (r + 6)).toFixed(1) + '" r="3.2" fill="' + c + '"/>'; }
      return p + '<circle r="5" fill="#FFF7D6"/>';
    }
    function clover(c) {
      return '<circle cx="-11" cy="-11" r="13" fill="' + c + '"/><circle cx="11" cy="-11" r="13" fill="' + c + '"/><circle cx="0" cy="3" r="13" fill="' + c + '"/>' +
        '<path d="M0 12 Q-3 27 -12 34" stroke="' + c + '" stroke-width="5" fill="none" stroke-linecap="round"/>';
    }
    function diya(c) {
      return '<path d="M-30 4 Q0 26 30 4 L24 -4 L-24 -4Z" fill="#8A4A1F"/><path d="M-24 -4 Q0 5 24 -4" stroke="#C97A3D" stroke-width="3" fill="none"/>' +
        '<path d="M0 -30 C9 -18 9 -8 0 -3 C-9 -8 -9 -18 0 -30Z" fill="' + c + '"/><circle cy="-11" r="4" fill="#FFF3C4"/>';
    }
    function trophy(c) {
      return '<path d="M-22 -30 L22 -30 L19 2 Q17 18 0 18 Q-17 18 -19 2Z" fill="' + c + '"/>' +
        '<path d="M-22 -24 Q-40 -22 -36 -8 Q-32 5 -18 3 M22 -24 Q40 -22 36 -8 Q32 5 18 3" fill="none" stroke="' + c + '" stroke-width="6"/>' +
        '<rect x="-5" y="18" width="10" height="12" fill="' + c + '"/><rect x="-18" y="30" width="36" height="8" rx="3" fill="' + c + '"/>' +
        '<text y="4" text-anchor="middle" font-size="22" font-weight="900" fill="#5A3700">2</text>';
    }
    function gear(c, n) {
      var p = '';
      for (var i = 0; i < 8; i++) p += '<rect x="-6" y="-34" width="12" height="15" rx="3" fill="' + c + '" transform="rotate(' + (i * 45) + ')"/>';
      return p + '<circle r="25" fill="' + c + '"/><circle r="14" fill="rgba(10,18,36,.85)"/><text y="6" text-anchor="middle" font-size="16" font-weight="900" fill="#FFF7D6">' + (n || '') + '</text>';
    }
    function tree(c1, c2, c3, h) {
      h = h || 1;
      return '<path d="M-5 0 L-2.5 ' + (-52 * h) + ' L2.5 ' + (-52 * h) + ' L5 0Z" fill="#5A3A1E"/>' +
        '<circle cx="0" cy="' + (-78 * h) + '" r="' + (34 * h) + '" fill="' + c1 + '"/>' +
        '<circle cx="' + (-26 * h) + '" cy="' + (-58 * h) + '" r="' + (24 * h) + '" fill="' + c2 + '"/>' +
        '<circle cx="' + (26 * h) + '" cy="' + (-58 * h) + '" r="' + (24 * h) + '" fill="' + c3 + '"/>' +
        '<circle cx="' + (-12 * h) + '" cy="' + (-88 * h) + '" r="' + (7 * h) + '" fill="rgba(255,255,255,.28)"/>';
    }
    function hills(c1, c2) {
      return '<path d="M0 158 Q120 128 280 150 T560 146 L560 190 L0 190Z" fill="' + c1 + '"/>' +
        '<path d="M0 172 Q160 150 320 166 T560 162 L560 190 L0 190Z" fill="' + c2 + '"/>';
    }
    function prime2(x, y, r, c, tc) {
      return g(x, y, 1, 0, '<circle r="' + r + '" fill="' + c + '"/><circle r="' + (r - 5) + '" fill="none" stroke="rgba(255,255,255,.5)" stroke-width="2.5"/><text y="' + (r * .36) + '" text-anchor="middle" font-size="' + (r * 1.05) + '" font-weight="900" fill="' + (tc || '#241300') + '">2</text>');
    }
    function wave(c, w) { return '<path d="M' + (-w) + ' 0 Q' + (-w / 2) + ' -16 0 0 T' + w + ' 0" fill="none" stroke="' + c + '" stroke-width="6" stroke-linecap="round"/>'; }
    function snowflake(c, r) {
      r = r || 20; var p = '';
      for (var i = 0; i < 6; i++) { var a = Math.PI / 3 * i; p += '<line x1="0" y1="0" x2="' + (Math.cos(a) * r).toFixed(1) + '" y2="' + (Math.sin(a) * r).toFixed(1) + '" stroke="' + c + '" stroke-width="3.4" stroke-linecap="round"/>'; }
      return p + '<circle r="4" fill="' + c + '"/>';
    }
    function butterfly(c, c2) {
      return '<ellipse cx="-15" cy="-9" rx="16" ry="10" fill="' + c + '" transform="rotate(-28 -15 -9)"/><ellipse cx="15" cy="-9" rx="16" ry="10" fill="' + c + '" transform="rotate(28 15 -9)"/>' +
        '<ellipse cx="-12" cy="10" rx="12" ry="8" fill="' + c2 + '" transform="rotate(24 -12 10)"/><ellipse cx="12" cy="10" rx="12" ry="8" fill="' + c2 + '" transform="rotate(-24 12 10)"/>' +
        '<rect x="-3" y="-17" width="6" height="34" rx="3" fill="#2B2140"/>';
    }
    function flag(c, n) {
      return '<path d="M-24 -28 L24 -28 L24 22 Q12 12 0 22 Q-12 12 -24 22Z" fill="' + c + '"/>' +
        '<circle cx="0" cy="-8" r="9" fill="rgba(255,255,255,.85)"/><path d="M-24 8 Q-12 0 0 8 Q12 16 24 8" stroke="rgba(255,255,255,.8)" stroke-width="3" fill="none"/>' +
        (n ? '<text y="-3" text-anchor="middle" font-size="13" font-weight="900" fill="#333">' + n + '</text>' : '');
    }
    var sky = '<rect width="560" height="190" fill="url(#enchantSky)"/>';
    var defs = '<defs><linearGradient id="enchantSky" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + B + '" stop-opacity=".34"/><stop offset=".55" stop-color="' + A + '" stop-opacity=".16"/><stop offset="1" stop-color="transparent"/></linearGradient></defs>';
    var S = '';
    switch (art) {
      case 'fall':
        S = g(468, 44, 1, 0, sun('#FFB347', 25)) + hills('#7A3E14', '#4A2408') +
          g(84, 168, 1.15, 0, tree('#E4572E', '#FF9F43', '#C7512C')) +
          g(478, 168, 1.0, 0, tree('#FF9F43', '#FFD166', '#E4572E')) +
          g(168, 172, .72, 0, tree('#C7512C', '#E4572E', '#FF9F43')) +
          g(392, 172, .66, 0, tree('#FFD166', '#FF9F43', '#C7512C')) +
          prime2(280, 92, 34, '#FFD166') +
          g(214, 146, 1, -8, acorn('3', '#D98E4A')) + g(346, 146, 1, 8, acorn('5', '#C97A3D')) +
          g(120, 58, .8, 24, leaf('#E4572E'), 'enchant-fall-leaf') + g(196, 34, .65, -18, leaf('#FFD166'), 'enchant-fall-leaf d2') +
          g(352, 40, .75, 30, leaf('#FF9F43'), 'enchant-fall-leaf d3') + g(428, 84, .6, -26, leaf('#C7512C'), 'enchant-fall-leaf d4') +
          g(250, 52, .55, 12, leaf('#FF9F43'), 'enchant-fall-leaf d5') +
          g(150, 178, .7, 70, leaf('#E4572E')) + g(420, 180, .7, -64, leaf('#FFD166'));
        break;
      case 'harvest':
        S = g(84, 42, .9, 0, sun('#FFB347', 24)) + hills('#8A4A16', '#54300C') +
          g(120, 140, 1.15, 0, pumpkin('#E8762B')) + g(440, 144, .95, 0, pumpkin('#C7512C')) +
          prime2(280, 88, 34, '#FFD166') + g(206, 150, 1, -8, acorn('3', '#D98E4A')) + g(354, 150, 1, 8, acorn('5', '#C97A3D')) +
          g(64, 108, .8, -14, leaf('#FF9F43')) + g(500, 100, .8, 18, leaf('#E4572E')) +
          '<path d="M168 168 Q172 128 164 104 M392 168 Q388 128 396 104" stroke="#E8C468" stroke-width="5" fill="none" stroke-linecap="round"/>' +
          g(164, 98, .7, -20, leaf('#E8C468')) + g(396, 98, .7, 20, leaf('#E8C468'));
        break;
      case 'fireworks':
        S = hills('#141B4D', '#0B1030') + g(110, 66, 1.25, 0, burst('#FF5C5C')) + g(280, 52, 1.5, 0, burst('#FFD166')) +
          g(452, 70, 1.15, 0, burst('#5B8CFF')) + g(190, 112, .8, 0, burst('#FF6B9D')) + g(382, 116, .75, 0, burst('#35E0B0')) +
          prime2(280, 138, 27, '#FFD166') + g(70, 30, .8, 0, spark('#FFF7D6')) + g(500, 26, .7, 0, spark('#FFF7D6'));
        break;
      case 'lanterns':
        S = '<path d="M0 18 Q280 58 560 14" stroke="rgba(255,217,150,.55)" stroke-width="3" fill="none"/>' + hills('#3A0D14', '#24060A') +
          g(86, 92, 1.05, -4, lantern('#E63B3B', '福')) + g(196, 108, .85, 3, lantern('#FF8A3D', '')) +
          g(364, 108, .85, -3, lantern('#FF8A3D', '')) + g(474, 92, 1.05, 4, lantern('#E63B3B', '福')) +
          prime2(280, 84, 32, '#FFD166') + g(140, 162, .85, 0, coin('3', '#FFD166')) + g(420, 162, .85, 0, coin('5', '#FFD166'));
        break;
      case 'moon':
        S = g(280, 78, 1, 0, fullMoon(46)) + hills('#141B4D', '#0B1030') +
          g(96, 104, .9, -4, lantern('#FF8A3D', '')) + g(464, 104, .9, 4, lantern('#FF8A3D', '')) +
          prime2(280, 150, 25, '#FFD166') + g(170, 44, .8, 0, spark('#FFE9A8')) + g(396, 38, .9, 0, spark('#FFE9A8')) +
          g(186, 158, .8, 0, coin('3', '#F2C14E')) + g(374, 158, .8, 0, coin('5', '#F2C14E'));
        break;
      case 'hearts':
        S = hills('#4A1230', '#2E0A1E') + g(120, 86, 1.5, -8, heart('#FF5C8A')) + g(440, 86, 1.5, 8, heart('#FF8FAB')) +
          g(200, 52, .95, 6, heart('#FFB3C7')) + g(362, 52, .95, -6, heart('#FF5C8A')) +
          prime2(280, 96, 34, '#FFD166') + g(150, 152, .8, -14, heart('#FF8FAB')) + g(412, 152, .8, 14, heart('#FFB3C7')) +
          g(70, 40, .7, 0, spark('#FFD1DE')) + g(492, 40, .7, 0, spark('#FFD1DE'));
        break;
      case 'bouquet':
        S = hills('#3D1E3A', '#271228') + '<path d="M252 176 L280 96 L308 176Z" fill="#8A5AA8"/><path d="M252 176 L280 96 L308 176" fill="none" stroke="#C4B5FD" stroke-width="3"/>' +
          g(212, 78, 1.25, 0, flower('#FF9EC7', '#FFD166')) + g(348, 78, 1.25, 0, flower('#C4B5FD', '#FFF3C4')) +
          g(280, 58, 1.4, 0, flower('#FF5C8A', '#FFE9A8')) + g(150, 116, .9, 0, flower('#FFB7D5', '#FFD166')) +
          g(412, 116, .9, 0, flower('#FF9EC7', '#FFF3C4')) + prime2(280, 140, 24, '#FFD166') +
          g(96, 60, .8, -10, heart('#FF9EC7')) + g(466, 60, .8, 10, heart('#FF9EC7'));
        break;
      case 'flowers':
        S = g(484, 42, .95, 0, sun('#FFD166', 24)) + hills('#1E4A2E', '#12331F') +
          g(110, 118, 1.3, 0, flower('#FFB7D5', '#FFD166')) + g(452, 118, 1.3, 0, flower('#C4B5FD', '#FFF3C4')) +
          g(196, 146, .95, 0, flower('#7EE787', '#FFF3C4')) + g(366, 146, .95, 0, flower('#FF9EC7', '#FFD166')) +
          prime2(280, 88, 33, '#B7F36D', '#173A12') + g(168, 52, 1, -12, butterfly('#FF9EC7', '#C4B5FD')) +
          g(398, 46, .85, 12, butterfly('#7DD3FC', '#FFB7D5'));
        break;
      case 'eggs':
        S = g(84, 40, .9, 0, sun('#FFD166', 23)) + hills('#2E4A34', '#1B3324') +
          g(116, 124, 1.25, -6, egg('#FFB7D5', '#FF5C8A', '3')) + g(444, 124, 1.25, 6, egg('#A7F3D0', '#2DD4BF', '5')) +
          g(204, 144, .95, 4, egg('#C4B5FD', '#8B5CF6', '')) + g(358, 144, .95, -4, egg('#FDE68A', '#F59E0B', '')) +
          prime2(280, 84, 33, '#FFD166') + g(160, 58, .85, 0, flower('#FFB7D5', '#FFD166')) + g(402, 58, .85, 0, flower('#A7F3D0', '#FFF3C4'));
        break;
      case 'rainbow':
        S = '<path d="M70 168 A210 210 0 0 1 490 168" fill="none" stroke="#FF5C5C" stroke-width="17" opacity=".85"/>' +
          '<path d="M92 168 A188 188 0 0 1 468 168" fill="none" stroke="#FF9F43" stroke-width="17" opacity=".85"/>' +
          '<path d="M114 168 A166 166 0 0 1 446 168" fill="none" stroke="#FFD166" stroke-width="17" opacity=".9"/>' +
          '<path d="M136 168 A144 144 0 0 1 424 168" fill="none" stroke="#35E08A" stroke-width="17" opacity=".85"/>' +
          '<path d="M158 168 A122 122 0 0 1 402 168" fill="none" stroke="#38BDF8" stroke-width="17" opacity=".8"/>' +
          hills('#0E3A24', '#082A1A') + g(96, 140, 1.15, -8, clover('#35E08A')) + g(464, 140, 1.15, 8, clover('#2FBF71')) +
          prime2(280, 122, 31, '#FFD166') + g(196, 158, .85, 0, coin('3', '#FFD166')) + g(366, 158, .85, 0, coin('5', '#FFD166'));
        break;
      case 'pi':
        S = '<circle cx="280" cy="92" r="76" fill="none" stroke="' + A + '" stroke-width="4" opacity=".75"/>' +
          '<circle cx="280" cy="92" r="56" fill="none" stroke="' + B + '" stroke-width="3.5" opacity=".8"/>' +
          '<circle cx="280" cy="92" r="38" fill="none" stroke="' + C + '" stroke-width="3" opacity=".85"/>' +
          '<text x="280" y="126" text-anchor="middle" font-size="92" font-weight="900" fill="' + A + '">π</text>' +
          '<text x="92" y="86" text-anchor="middle" font-size="30" font-weight="900" fill="' + B + '">3.14</text>' +
          '<text x="470" y="86" text-anchor="middle" font-size="30" font-weight="900" fill="' + C + '">159</text>' +
          g(110, 150, .8, 0, coin('2', '#FFD166')) + g(452, 150, .8, 0, coin('3', '#FFD166')) +
          g(70, 36, .75, 0, spark('#BFF3EA')) + g(494, 36, .75, 0, spark('#BFF3EA'));
        break;
      case 'fibonacci':
        S = '<path d="M60 168h440V22H300v118h132V58H352v58h52" fill="none" stroke="' + A + '" stroke-width="3" opacity=".55"/>' +
          '<path d="M60 168a146 146 0 0 1 146-146 118 118 0 0 1 94 118 82 82 0 0 1-82 82 52 52 0 0 1-54-52 32 32 0 0 1 32-32" fill="none" stroke="' + A + '" stroke-width="6" stroke-linecap="round"/>' +
          prime2(280, 96, 30, '#FFD166') + g(112, 62, .8, 0, coin('1', '#F2C14E')) + g(452, 62, .8, 0, coin('3', '#F2C14E')) +
          g(452, 152, .8, 0, coin('5', '#F2C14E')) + g(112, 152, .8, 0, coin('8', '#F2C14E'));
        break;
      case 'earth':
        S = '<circle cx="280" cy="92" r="58" fill="#2E7CD6"/>' +
          '<path d="M238 58 Q262 40 284 54 Q272 76 246 76 Q230 70 238 58Z M292 96 Q322 88 332 108 Q318 132 292 124 Q280 108 292 96Z M240 112 Q258 106 264 120 Q252 136 238 128 Q232 118 240 112Z" fill="#35E08A"/>' +
          '<ellipse cx="280" cy="92" rx="104" ry="34" fill="none" stroke="' + A + '" stroke-width="3" stroke-dasharray="7 8" transform="rotate(-14 280 92)"/>' +
          prime2(392, 52, 22, '#B7F36D', '#173A12') + g(118, 66, 1.1, -24, leaf('#35E0B0')) + g(452, 130, .95, 28, leaf('#7EE787')) +
          g(140, 150, 1, 0, wave('#38BDF8', 44)) + g(428, 162, 1, 0, wave('#38BDF8', 44));
        break;
      case 'summer':
        S = g(110, 62, 1.25, 0, sun('#FFD166', 27)) + hills('#0E4A66', '#08334A') +
          g(280, 128, 1.5, 0, wave('#38BDF8', 70)) + g(150, 158, 1.2, 0, wave('#7DD3FC', 56)) + g(420, 158, 1.2, 0, wave('#7DD3FC', 56)) +
          prime2(392, 66, 31, '#FFD166') + g(492, 120, .9, 0, star('#FF8FAB', 20)) + g(66, 132, .8, 0, star('#FF8FAB', 18));
        break;
      case 'winter':
        S = '<path d="M0 60 Q140 18 280 48 T560 34 L560 0 L0 0Z" fill="#35E0B0" opacity=".28"/>' +
          '<path d="M0 84 Q160 40 320 70 T560 56 L560 0 L0 0Z" fill="#8B5CF6" opacity=".22"/>' +
          hills('#DFF3FF', '#BFE3F5') + g(104, 78, 1.3, 0, snowflake('#DFF6FF', 26)) + g(456, 78, 1.3, 0, snowflake('#FFFFFF', 26)) +
          g(196, 44, .85, 0, snowflake('#BFE9FF', 18)) + g(368, 44, .85, 0, snowflake('#BFE9FF', 18)) +
          prime2(280, 104, 33, '#8ED8FF', '#0B2A44') + g(150, 156, .8, 0, snowflake('#FFFFFF', 15)) + g(414, 156, .8, 0, snowflake('#FFFFFF', 15));
        break;
      case 'groundhog':
        S = g(112, 60, 1.2, 0, sun('#FFD166', 26)) + hills('#E8F4FF', '#C9E4F5') +
          '<ellipse cx="360" cy="164" rx="104" ry="26" fill="#6B4423"/><ellipse cx="360" cy="158" rx="72" ry="18" fill="#3E2714"/>' +
          '<ellipse cx="322" cy="126" rx="34" ry="28" fill="#8A5A33"/><circle cx="300" cy="104" r="19" fill="#A06A3B"/>' +
          '<circle cx="294" cy="100" r="3.4" fill="#241300"/><ellipse cx="284" cy="110" rx="7" ry="5" fill="#5A3A1E"/>' +
          '<path d="M348 140 Q420 132 470 156 Q400 166 348 156Z" fill="rgba(20,35,60,.4)"/>' +
          prime2(196, 118, 28, '#FFD166') + g(468, 52, .9, 0, snowflake('#DFF6FF', 19));
        break;
      case 'halloween':
        S = g(466, 56, 1.15, 0, moon('#FFE9A8', 34)) + hills('#24103D', '#160826') +
          g(128, 132, 1.25, 0, pumpkin('#E8762B', true)) + g(438, 140, .95, 0, pumpkin('#C7512C', true)) +
          prime2(280, 104, 32, '#B7F36D', '#1E3305') +
          '<path d="M196 52 Q210 38 224 52 Q232 42 244 50 Q232 58 228 68 Q216 58 204 68 Q200 58 188 50 Q196 44 196 52Z" fill="#0D0618"/>' +
          '<path d="M330 36 Q342 24 354 36 Q361 28 371 34 Q361 41 358 50 Q348 41 338 50 Q334 41 324 34 Q331 29 330 36Z" fill="#0D0618"/>' +
          '<path d="M238 158 Q238 128 256 122 Q262 134 268 122 Q274 134 280 122 Q298 128 298 158 L288 148 L278 158 L268 148 L258 158 L248 148Z" fill="#F3F0FF" opacity=".92"/>' +
          '<circle cx="262" cy="140" r="3.6" fill="#24103D"/><circle cx="278" cy="140" r="3.6" fill="#24103D"/>';
        break;
      case 'diyas':
        S = hills('#2A0F45', '#1A0830') +
          '<circle cx="280" cy="86" r="62" fill="none" stroke="' + B + '" stroke-width="3" stroke-dasharray="4 9" opacity=".8"/>' +
          '<circle cx="280" cy="86" r="44" fill="none" stroke="' + A + '" stroke-width="3" opacity=".7"/>' +
          prime2(280, 86, 30, '#FFD166') +
          g(92, 140, 1.15, 0, diya('#FFD166')) + g(196, 158, .95, 0, diya('#FF9F68')) +
          g(364, 158, .95, 0, diya('#FF9F68')) + g(468, 140, 1.15, 0, diya('#FFD166')) +
          g(140, 54, .85, 0, spark('#FFE9A8')) + g(424, 54, .85, 0, spark('#FFE9A8'));
        break;
      case 'papel':
        S = '<path d="M0 26 Q280 66 560 22" stroke="rgba(255,240,210,.6)" stroke-width="3" fill="none"/>' + hills('#33102A', '#20081A') +
          g(84, 78, 1.05, -5, flag('#FF5C8A', '2')) + g(182, 96, 1.05, 3, flag('#FFD166', '3')) +
          g(280, 102, 1.15, 0, flag('#35E0B0', '5')) + g(378, 96, 1.05, -3, flag('#38BDF8', '7')) +
          g(476, 78, 1.05, 5, flag('#B388FF', '11')) + prime2(280, 162, 23, '#FFD166');
        break;
      case 'fools':
        S = hills('#26124A', '#180B33') +
          '<text x="118" y="118" text-anchor="middle" font-size="96" font-weight="900" fill="' + A + '" transform="rotate(-10 118 92)">?</text>' +
          '<text x="446" y="118" text-anchor="middle" font-size="96" font-weight="900" fill="' + C + '" transform="rotate(10 446 92)">!</text>' +
          prime2(280, 92, 35, '#FFD166') + g(196, 52, .85, 0, spark('#FFD1F2')) + g(368, 52, .85, 0, spark('#BFF3FF')) +
          g(196, 156, .8, 0, coin('3', '#FFD166')) + g(368, 156, .8, 0, coin('5', '#FFD166'));
        break;
      case 'trophy':
        S = hills('#102A42', '#0A1C2E') + g(280, 96, 1.55, 0, trophy('#FFD166')) +
          g(112, 84, 1.15, 0, star('#38BDF8', 24)) + g(448, 84, 1.15, 0, star('#7EE787', 24)) +
          g(176, 148, .8, 0, coin('3', '#FFD166')) + g(386, 148, .8, 0, coin('5', '#FFD166')) +
          g(70, 36, .75, 0, spark('#D6F0FF')) + g(494, 36, .75, 0, spark('#D6F0FF'));
        break;
      case 'labor':
        S = hills('#172744', '#0E1830') + g(150, 96, 1.3, 0, gear('#5B8CFF', '3')) + g(412, 96, 1.3, 0, gear('#FF8FAB', '5')) +
          prime2(280, 88, 33, '#FFD166') + g(84, 42, .9, 0, star('#FFFFFF', 18)) + g(478, 42, .9, 0, star('#FFFFFF', 18));
        break;
      case 'stars':
        S = '<path d="M0 150 L560 150 L560 190 L0 190Z" fill="#12213F"/><path d="M0 150 L560 150" stroke="#FF6B6B" stroke-width="7"/><path d="M0 166 L560 166" stroke="#FFFFFF" stroke-width="6" opacity=".85"/><path d="M0 181 L560 181" stroke="#5B8CFF" stroke-width="7"/>' +
          g(118, 84, 1.5, 0, star('#FFD166', 27)) + g(442, 84, 1.5, 0, star('#FFFFFF', 27)) +
          prime2(280, 86, 34, '#FF6B6B', '#FFFFFF') + g(200, 44, .8, 0, spark('#D6E6FF')) + g(364, 44, .8, 0, spark('#D6E6FF'));
        break;
      case 'juneteenth':
        S = '<path d="M280 178 L60 30 L150 18Z M280 178 L410 18 L500 30Z M280 178 L236 8 L324 8Z" fill="' + A + '" opacity=".22"/>' + hills('#241414', '#160C0C') +
          g(118, 92, 1.35, 0, star('#35E08A', 25)) + g(442, 92, 1.35, 0, star('#FF5C5C', 25)) +
          prime2(280, 94, 34, '#FFD166') + g(196, 152, .8, 0, coin('3', '#FFD166')) + g(366, 152, .8, 0, coin('5', '#FFD166'));
        break;
      case 'rays': case 'memorial': case 'patriot': case 'veterans': case 'calm-light':
        S = '<path d="M280 190 L40 0 L150 0Z M280 190 L230 0 L330 0Z M280 190 L410 0 L520 0Z" fill="' + A + '" opacity=".16"/>' + hills('rgba(20,30,55,.9)', 'rgba(12,18,36,.95)') +
          g(140, 92, 1.25, 0, star(A, 24)) + g(420, 92, 1.25, 0, star(B, 24)) +
          prime2(280, 94, 32, A, '#1B2433') + g(216, 48, .75, 0, spark('#FFF7D6')) + g(348, 48, .75, 0, spark('#FFF7D6'));
        break;
      default:
        S = hills('rgba(20,30,55,.85)', 'rgba(12,18,36,.92)') + prime2(280, 92, 34, A, '#1B2433') +
          g(130, 88, 1.2, 0, star(B, 24)) + g(430, 88, 1.2, 0, star(C, 24)) +
          g(200, 150, .8, 0, coin('3', '#FFD166')) + g(362, 150, .8, 0, coin('5', '#FFD166'));
    }
    return '<svg class="enchant-scene" viewBox="0 0 560 190" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">' + defs + sky + S + '</svg>';
  }

  function accessoryIcon(art) {
    var A = 'var(--h-accent)', B = 'var(--h-accent-2)';
    var inner = '';
    switch (art) {
      case 'fall': case 'harvest': inner = '<path d="M12 2 C20 6 20 15 12 22 C4 15 4 6 12 2Z" fill="#FF9F43"/><path d="M12 4 L12 21" stroke="#7A3E14" stroke-width="1.8"/>'; break;
      case 'hearts': case 'bouquet': inner = '<path d="M12 21 C2 14 3 4 8.5 4 C11 4 12 6 12 7.5 C12 6 13 4 15.5 4 C21 4 22 14 12 21Z" fill="#FF5C8A"/>'; break;
      case 'lanterns': case 'moon': inner = '<ellipse cx="12" cy="12" rx="8" ry="10" fill="#E63B3B"/><rect x="8" y="0.5" width="8" height="3" fill="#8A5A00"/><rect x="8" y="20.5" width="8" height="3" fill="#8A5A00"/>'; break;
      case 'eggs': inner = '<path d="M12 2 C17 2 19 9 19 14 C19 19 16 22 12 22 C8 22 5 19 5 14 C5 9 7 2 12 2Z" fill="#FFB7D5"/><path d="M5 12 Q8.5 9 12 12 Q15.5 15 19 12 L19 15 Q15.5 18 12 15 Q8.5 12 5 15Z" fill="#FF5C8A"/>'; break;
      case 'flowers': inner = '<circle cx="12" cy="6" r="4.6" fill="#FFB7D5"/><circle cx="6" cy="12" r="4.6" fill="#FFB7D5"/><circle cx="18" cy="12" r="4.6" fill="#FFB7D5"/><circle cx="12" cy="17" r="4.6" fill="#FFB7D5"/><circle cx="12" cy="12" r="4" fill="#FFD166"/>'; break;
      case 'rainbow': inner = '<circle cx="8" cy="8" r="5.4" fill="#35E08A"/><circle cx="16" cy="8" r="5.4" fill="#35E08A"/><circle cx="12" cy="14" r="5.4" fill="#2FBF71"/><path d="M12 18 Q10 22 6 23" stroke="#2FBF71" stroke-width="2.4" fill="none"/>'; break;
      case 'pi': inner = '<text x="12" y="19" text-anchor="middle" font-size="20" font-weight="900" fill="' + A + '">π</text>'; break;
      case 'earth': inner = '<circle cx="12" cy="12" r="10" fill="#2E7CD6"/><path d="M5 9 Q10 4 14 8 Q11 13 6 12Z M13 16 Q19 14 20 18 Q16 22 13 19Z" fill="#35E08A"/>'; break;
      case 'halloween': inner = '<ellipse cx="12" cy="14" rx="10" ry="8.5" fill="#E8762B"/><path d="M11 6 Q12 2 16 1 L16.5 5 Q13 5.5 13 7Z" fill="#2E7D46"/><path d="M6 12 L9.5 12 L7.8 15.5Z M18 12 L14.5 12 L16.2 15.5Z" fill="#2A1400"/>'; break;
      case 'diyas': inner = '<path d="M2 15 Q12 23 22 15 L19 12 L5 12Z" fill="#8A4A1F"/><path d="M12 2 C15.5 6.5 15.5 10 12 12 C8.5 10 8.5 6.5 12 2Z" fill="#FFD166"/>'; break;
      case 'trophy': inner = '<path d="M6 3 L18 3 L17 12 Q16 17 12 17 Q8 17 7 12Z" fill="#FFD166"/><path d="M6 5 Q1.5 5.5 3 9.5 Q4 13 7.5 12 M18 5 Q22.5 5.5 21 9.5 Q20 13 16.5 12" fill="none" stroke="#FFD166" stroke-width="2.4"/><rect x="9" y="19" width="6" height="3.4" fill="#FFD166"/>'; break;
      case 'labor': inner = '<circle cx="12" cy="12" r="6.5" fill="#5B8CFF"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5M4.2 4.2l3.5 3.5M16.3 16.3l3.5 3.5M19.8 4.2l-3.5 3.5M7.7 16.3l-3.5 3.5" stroke="#5B8CFF" stroke-width="3.2" stroke-linecap="round"/>'; break;
      case 'winter': case 'groundhog': inner = '<path d="M12 1v22M2.5 6.5l19 11M21.5 6.5l-19 11" stroke="#BFE9FF" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="12" r="2.6" fill="#FFFFFF"/>'; break;
      case 'summer': inner = '<circle cx="12" cy="12" r="6.5" fill="#FFD166"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4M4 4l3 3M17 17l3 3M20 4l-3 3M7 17l-3 3" stroke="#FFD166" stroke-width="2.6" stroke-linecap="round"/>'; break;
      case 'fools': inner = '<text x="12" y="20" text-anchor="middle" font-size="21" font-weight="900" fill="' + A + '">?</text>'; break;
      case 'fibonacci': inner = '<path d="M3 21a9 9 0 0 1 9-9 7 7 0 0 1 7 7 5 5 0 0 1-5 5 3.5 3.5 0 0 1-3.5-3.5" fill="none" stroke="' + A + '" stroke-width="2.8" stroke-linecap="round"/>'; break;
      case 'menorah': case 'kinara': inner = '<path d="M12 2 C15 6 15 9.5 12 11.5 C9 9.5 9 6 12 2Z" fill="#FFD166"/><rect x="10" y="12" width="4" height="9" rx="1.4" fill="#E8EEF7"/>'; break;
      case 'papel': inner = '<path d="M4 3 L20 3 L20 19 Q16 15.5 12 19 Q8 15.5 4 19Z" fill="#FF5C8A"/><circle cx="12" cy="9.5" r="3.4" fill="#FFF3C4"/>'; break;
      default: inner = '<path d="M12 1 L14.6 9.4 L23 9.7 L16.4 14.8 L18.7 23 L12 18.2 L5.3 23 L7.6 14.8 L1 9.7 L9.4 9.4Z" fill="' + A + '"/>';
    }
    return '<svg class="enchant-accessory-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + inner + '</svg>';
  }

  function enchantStage(theme, cfg) {
    var stage = el('div', 'holiday-enchant-stage enchant-' + cfg.art);
    stage.setAttribute('aria-hidden', 'true');
    if (cfg.art === 'menorah' || cfg.art === 'kinara') {
      var art = el('div', 'enchant-art');
      var lit = cfg.art === 'menorah' ? hanukkahNight() : 7;
      var candles = el('div', 'enchant-candles');
      for (var i = 0; i < (cfg.art === 'menorah' ? 9 : 7); i++) {
        var item = el('span', 'enchant-candle' + (i < lit || (cfg.art === 'menorah' && i === 4) ? ' lit' : ''));
        item.appendChild(el('i', 'enchant-flame'));
        candles.appendChild(item);
      }
      art.appendChild(candles);
      art.appendChild(el('div', 'enchant-candle-base'));
      stage.appendChild(art);
    } else {
      stage.innerHTML = svgScene(cfg.art);
    }
    stage.appendChild(el('div', 'enchant-label', cfg.label));
    return stage;
  }

  function hanukkahNight() {
    var dateKey = previewDate || today;
    var occ = active && active.start ? active : null;
    if (!occ || previewId === 'hanukkah') return 4;
    var diff = Math.round((parseKey(dateKey) - parseKey(occ.start)) / 86400000);
    return Math.max(1, Math.min(8, diff + 1));
  }

  function enchantFlurry(demo, symbols) {
    if (!demo || reduced || isCalmNow() || !symbols.length) return;
    for (var i = 0; i < 14; i++) {
      var bit = el('span', 'enchant-flurry-bit', symbols[i % symbols.length]);
      bit.setAttribute('aria-hidden', 'true');
      bit.style.left = (4 + Math.random() * 92) + '%';
      bit.style.fontSize = (11 + Math.random() * 13) + 'px';
      bit.style.animationDelay = (Math.random() * 0.35) + 's';
      bit.style.setProperty('--drift', ((Math.random() - 0.5) * 56) + 'px');
      demo.appendChild(bit);
      setTimeout(function (node) { node.remove(); }, 2100, bit);
    }
  }

  function decorateEnchantments(theme) {
    var cfg = ENCHANTMENTS[theme.id];
    if (!cfg || isCalmNow()) return;
    document.body.classList.add('holiday-enchanted');

    var heroInner = document.querySelector('.hero-inner');
    var chips = document.querySelector('.hero-chips');
    if (heroInner && chips && !heroInner.querySelector('.enchant-ribbon')) {
      var ribbon = el('div', 'prime-ribbon enchant-ribbon');
      ribbon.setAttribute('aria-hidden', 'true');
      cfg.ribbon.forEach(function (n) { ribbon.appendChild(el('span', '', n)); });
      chips.parentNode.insertBefore(ribbon, chips.nextSibling);
    }
    if (heroInner && !heroInner.querySelector('.holiday-enchant-stage')) {
      heroInner.appendChild(enchantStage(theme, cfg));
    }

    var h1 = document.querySelector('.hero h1');
    if (h1 && !h1.querySelector('.enchant-prime')) {
      var first = h1.firstChild;
      if (first && first.nodeType === 3 && /^Two\b/.test(first.textContent)) {
        var wrap = el('span', 'enchant-prime', 'Two');
        first.textContent = first.textContent.slice(3);
        h1.insertBefore(wrap, first);
        var acc = el('span', 'enchant-accessory'); acc.innerHTML = accessoryIcon(cfg.art);
        acc.setAttribute('aria-hidden', 'true');
        wrap.appendChild(acc);
      }
    }

    function addAccessories() {
      document.querySelectorAll('.drill-art').forEach(function (art) {
        var symbol = art.querySelector('.drill-symbol');
        if (symbol && ['p', 'C', 'x', '△'].indexOf(symbol.textContent.trim()) !== -1 && !art.querySelector(':scope > .enchant-accessory')) {
          var a = el('span', 'enchant-accessory'); a.innerHTML = accessoryIcon(cfg.art);
          a.setAttribute('aria-hidden', 'true');
          art.appendChild(a);
        }
      });
      document.querySelectorAll('.stat-card').forEach(function (card) {
        var num = card.querySelector('.stat-num');
        if (num && num.textContent.trim() === '2' && !card.querySelector(':scope > .enchant-accessory')) {
          var a = el('span', 'enchant-accessory'); a.innerHTML = accessoryIcon(cfg.art);
          a.setAttribute('aria-hidden', 'true');
          card.appendChild(a);
        }
      });
      document.querySelectorAll('.hero-prize').forEach(function (prize) {
        if (!prize.querySelector(':scope > .enchant-prize-symbol')) {
          var s = el('span', 'enchant-prize-symbol'); s.innerHTML = accessoryIcon(cfg.art);
          s.setAttribute('aria-hidden', 'true');
          prize.appendChild(s);
        }
      });
    }
    addAccessories();
    if ('MutationObserver' in window && !document.body.dataset.enchantObserver) {
      document.body.dataset.enchantObserver = '1';
      var timer = 0;
      new MutationObserver(function (records) {
        var relevant = records.some(function (r) {
          return Array.prototype.some.call(r.addedNodes, function (n) {
            return n.nodeType === 1 && (n.matches('.drill-art,.stat-card,.hero-prize') || n.querySelector('.drill-art,.stat-card,.hero-prize'));
          });
        });
        if (!relevant) return;
        clearTimeout(timer);
        timer = setTimeout(addAccessories, 120);
      }).observe(document.body, { childList: true, subtree: true });
    }

    var demo = document.getElementById('trick-demo');
    if (demo && !demo.dataset.enchantReady && cfg.trail.length) {
      demo.dataset.enchantReady = '1';
      var replay = document.getElementById('trick-demo-replay');
      if (replay) replay.addEventListener('click', function () { enchantFlurry(demo, cfg.trail); });
      var result = demo.querySelector('.trick-demo-result');
      if (result && 'MutationObserver' in window) {
        var seen = false;
        new MutationObserver(function () {
          var shown = result.classList.contains('shown');
          if (shown && !seen) enchantFlurry(demo, cfg.trail);
          seen = shown;
        }).observe(result, { attributes: true, attributeFilter: ['class'] });
      }
    }

    var hero = document.querySelector('.hero');
    if (hero && cfg.trail.length && !reduced && window.matchMedia && window.matchMedia('(pointer:fine)').matches && !hero.dataset.enchantTrailReady) {
      hero.dataset.enchantTrailReady = '1';
      var lastTrail = 0;
      hero.addEventListener('pointermove', function (event) {
        var now = performance.now();
        if (now - lastTrail < 120 || isCalmNow()) return;
        lastTrail = now;
        var spark = el('span', 'festive-trail enchant-trail', cfg.trail[Math.floor(Math.random() * cfg.trail.length)]);
        spark.setAttribute('aria-hidden', 'true');
        spark.style.left = event.clientX + 'px';
        spark.style.top = event.clientY + 'px';
        spark.style.fontSize = (9 + Math.random() * 7) + 'px';
        document.body.appendChild(spark);
        setTimeout(function () { spark.remove(); }, 540);
      }, { passive: true });
    }
  }


  function safeGlyph(sym) {
    return /^[0-9.\u2605\u2726\u2665\u2661\u03c0\u798f\u2600\u2744\u2618\u2663?!.]$/.test(sym) ? sym : '✦';
  }

  function decorate(theme) {
    var scene = el('div', 'holiday-scene');
    scene.setAttribute('aria-hidden', 'true');
    theme.symbols.slice(0, 6).forEach(function (s, i) {
      var sp = el('span', 'holiday-scene-symbol holiday-scene-' + i, safeGlyph(s));
      scene.appendChild(sp);
    });
    document.body.insertBefore(scene, document.body.firstChild);

    var garland = el('div', 'holiday-garland');
    garland.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 24; i++) garland.appendChild(el('span', 'holiday-light'));
    var topbar = document.querySelector('.topbar');
    if (topbar) topbar.appendChild(garland);

    var wordmark = document.querySelector('.wordmark');
    if (wordmark && !wordmark.querySelector('.holiday-badge')) {
      var badge = el('span', 'holiday-badge', safeGlyph(theme.symbols[0]));
      badge.setAttribute('aria-hidden', 'true');
      wordmark.appendChild(badge);
    }

    var banner = el('div', 'holiday-banner');
    banner.setAttribute('role', 'note');
    var strong = el('strong', '', theme.name + ': ');
    banner.appendChild(strong);
    banner.appendChild(document.createTextNode(theme.greeting + '.'));
    if (theme.id === 'new-years-eve' || theme.id === 'new-year') {
      var mini = el('span', 'holiday-mini-countdown', '');
      mini.id = 'holiday-mini-countdown';
      banner.appendChild(mini);
    }
    if (window.__primiHolidayToggle) banner.appendChild(window.__primiHolidayToggle);
    var main = document.querySelector('main');
    if (main) main.insertBefore(banner, main.firstChild);
    else document.body.insertBefore(banner, document.body.firstChild);

    var heroInner = document.querySelector('.hero-inner');
    if (heroInner) {
      var chip = el('div', 'holiday-hero-chip', safeGlyph(theme.symbols[0]) + ' ' + theme.greeting + ' ' + safeGlyph(theme.symbols[0]));
      heroInner.insertBefore(chip, heroInner.firstChild);
    }
    var footer = document.querySelector('footer');
    if (footer) {
      var foot = el('div', 'holiday-footer-scene', theme.symbols.map(safeGlyph).join('  '));
      foot.setAttribute('aria-hidden', 'true');
      footer.insertBefore(foot, footer.firstChild);
    }
  }

  function resizeCanvas() {
    if (!canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 640 ? 1 : 1.25);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.style.width = window.innerWidth + 'px';
    canvas.style.height = window.innerHeight + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnParticle(theme, burst) {
    var colors = theme.colors.slice(2, 5);
    var type = theme.particle;
    return {
      x: (Math.random() < 0.92 ? (Math.random() < 0.5 ? Math.random() * window.innerWidth * 0.16 : window.innerWidth * (0.84 + Math.random() * 0.16)) : window.innerWidth * (0.2 + Math.random() * 0.6)),
      y: burst ? window.innerHeight * (0.25 + Math.random() * 0.45) : -30 - Math.random() * window.innerHeight * 0.35,
      vx: (Math.random() - 0.5) * (burst ? 2.4 : 0.55),
      vy: burst ? (Math.random() - 0.7) * 2.2 : 0.35 + Math.random() * 0.95,
      size: 13 + Math.random() * 20,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.025,
      color: colors[Math.floor(Math.random() * colors.length)],
      symbol: safeGlyph(theme.symbols[Math.floor(Math.random() * theme.symbols.length)]),
      font: '800 ' + Math.round(13 + Math.random() * 20) + 'px "Bricolage Grotesque", sans-serif',
      type: type,
      alpha: 0.28 + Math.random() * 0.42
    };
  }

  function launchFirework(theme, power) {
    rockets.push({
      x: window.innerWidth * (0.08 + Math.random() * 0.84),
      y: window.innerHeight + 10,
      vy: -(window.innerHeight * (0.011 + Math.random() * 0.005)) * (power || 1),
      targetY: window.innerHeight * (0.12 + Math.random() * 0.38),
      color: theme.colors[2 + Math.floor(Math.random() * 3)],
      theme: theme
    });
  }

  function explode(rocket) {
    var count = reduced ? 0 : (window.innerWidth < 640 ? 20 : 30);
    for (var i = 0; i < count; i++) {
      var a = (i / count) * Math.PI * 2;
      var speed = 1.2 + Math.random() * 3.4;
      particles.push({
        x: rocket.x, y: rocket.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        size: 11 + Math.random() * 13, rot: a, vr: 0.02, color: rocket.color,
        symbol: ['✦','★','2','3','5','7'][i % 6], font: '800 16px "Bricolage Grotesque", sans-serif', type: 'burst', alpha: 1, life: 70 + Math.random() * 35
      });
    }
  }

  function drawParticles(theme, intensity) {
    if (!ctx) return;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    var now = performance.now();
    if (theme.particle === 'fireworks' && now - lastLaunch > (intensity > 2 ? 260 : intensity > 1 ? 650 : 1500)) {
      launchFirework(theme, intensity > 1 ? 1.12 : 1);
      lastLaunch = now;
    }
    rockets = rockets.filter(function (r) {
      r.y += r.vy;
      ctx.globalAlpha = 0.95; ctx.fillStyle = r.color;
      ctx.beginPath(); ctx.arc(r.x, r.y, 3, 0, Math.PI * 2); ctx.fill();
      if (r.y <= r.targetY) { explode(r); return false; }
      return true;
    });
    particles.forEach(function (p) {
      p.x += p.vx + Math.sin((now / 900) + p.rot) * 0.18;
      p.y += p.vy;
      p.rot += p.vr;
      if (p.type === 'burst') { p.vy += 0.035; p.alpha -= 0.012; }
      if (p.y > window.innerHeight + 45 || p.alpha <= 0) Object.assign(p, spawnParticle(theme, false));
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      ctx.font = p.font || '800 18px "Bricolage Grotesque", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.symbol, 0, 0);
      ctx.restore();
    });
    ctx.globalAlpha = 1;
  }

  function startCanvas(theme) {
    if (reduced || theme.particle === 'none' || theme.solemn) return;
    canvas = el('canvas', 'holiday-canvas');
    canvas.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(canvas, document.body.firstChild);
    ctx = canvas.getContext('2d', { alpha: true });
    resizeCanvas();
    var resizeRaf = 0;
    window.addEventListener('resize', function () {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(function () { resizeRaf = 0; resizeCanvas(); });
    });
    var mobile = window.innerWidth < 640;
    var count = theme.level === 1 ? (mobile ? 20 : 36) : theme.level === 2 ? (mobile ? 12 : 22) : (mobile ? 8 : 14);
    for (var i = 0; i < count; i++) {
      var p = spawnParticle(theme, false);
      p.y = Math.random() * window.innerHeight;
      particles.push(p);
    }
    if (theme.particle === 'fireworks') launchFirework(theme, 1);
    var lastFrame = 0, resumeTimer = 0;
    function scheduleResumeCheck() {
      if (resumeTimer) return;
      resumeTimer = setTimeout(function () { resumeTimer = 0; frame(performance.now()); }, 500);
    }
    function frame(now) {
      raf = 0;
      var calm = isCalmNow();
      document.body.classList.toggle('holiday-calm', calm);
      if (calm || document.hidden) { scheduleResumeCheck(); return; }
      if (now - lastFrame >= 33) {
        lastFrame = now;
        drawParticles(theme, window.__primiHolidayIntensity || 1);
      }
      raf = requestAnimationFrame(frame);
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && !raf) frame(performance.now());
    });
    frame(performance.now());
  }

  function centralMidnightEpoch() {
    var y = Number(centralToday().slice(0, 4));
    /* Dec 31 to Jan 1 is always Central Standard Time, UTC minus 6. */
    var target = Date.UTC(y + 1, 0, 1, 6, 0, 0);
    if (Date.now() > target && centralToday().slice(5) === '01-01') target = Date.UTC(y, 0, 1, 6, 0, 0);
    return target;
  }

  function remainingMs() {
    if (previewMode === 'midnight') return 0;
    if (simulatedRemaining != null) return Math.max(0, simulatedRemaining - (Date.now() - window.__primiHolidaySimStart));
    return Math.max(0, centralMidnightEpoch() - Date.now());
  }

  function makeNewYearCountdown(theme) {
    var heroInner = document.querySelector('.hero-inner');
    var box = null;
    if (heroInner) {
      box = el('section', 'new-year-countdown');
      box.setAttribute('aria-label', 'New Year countdown to midnight Central Time');
      box.innerHTML =
        '<div class="new-year-kicker">New Year countdown</div>' +
        '<div class="new-year-title">Midnight Central Time</div>' +
        '<div class="new-year-digits" aria-live="off">' +
          '<div class="new-year-unit"><span id="ny-hours">00</span><small>Hours</small></div>' +
          '<div class="new-year-colon">:</div>' +
          '<div class="new-year-unit"><span id="ny-mins">00</span><small>Minutes</small></div>' +
          '<div class="new-year-colon">:</div>' +
          '<div class="new-year-unit"><span id="ny-secs">00</span><small>Seconds</small></div>' +
        '</div>' +
        '<div class="new-year-ring" aria-hidden="true"><span id="ny-ring-fill"></span></div>' +
        '<p class="new-year-note" id="ny-note">Prime confetti is warming up.</p>';
      var lede = heroInner.querySelector('.lede');
      if (lede && lede.nextSibling) heroInner.insertBefore(box, lede.nextSibling);
      else heroInner.appendChild(box);
    }

    if (previewMode === 'final-minute') {
      simulatedRemaining = 65000;
      window.__primiHolidaySimStart = Date.now();
    } else if (previewId === 'new-years-eve' && centralToday().slice(5) !== '12-31') {
      simulatedRemaining = (5 * 3600 + 23 * 60 + 45) * 1000;
      window.__primiHolidaySimStart = Date.now();
    }

    var lastSecond = -1;
    function setDigit(id, value) {
      var n = document.getElementById(id);
      if (!n) return;
      var text = pad(value);
      if (n.textContent !== text) {
        n.textContent = text;
        n.classList.remove('ny-roll'); void n.offsetWidth; n.classList.add('ny-roll');
      }
    }
    function showMidnight() {
      if (midnightShown || isCalmNow() || !enabled) return;
      midnightShown = true;
      window.__primiHolidayIntensity = 3;
      var overlay = el('div', 'new-year-midnight');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', 'Happy New Year celebration');
      overlay.innerHTML = '<div class="new-year-midnight-card"><div class="new-year-midnight-primes" aria-hidden="true">2 3 5 7 11 13</div><h2>Happy New Year!</h2><p>Primes, fireworks, and a brand new year of problem solving.</p><button type="button" class="btn">Keep celebrating</button></div>';
      overlay.querySelector('button').addEventListener('click', function () { overlay.remove(); });
      document.body.appendChild(overlay);
      if (!reduced) for (var i = 0; i < 7; i++) setTimeout(function () { launchFirework(theme, 1.2); }, i * 240);
    }
    function tick() {
      var ms = remainingMs();
      var total = Math.ceil(ms / 1000);
      var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
      setDigit('ny-hours', h); setDigit('ny-mins', m); setDigit('ny-secs', s);
      var mini = document.getElementById('holiday-mini-countdown');
      if (mini) mini.textContent = ' ' + pad(h) + ':' + pad(m) + ':' + pad(s) + ' to midnight CT.';
      var fill = document.getElementById('ny-ring-fill');
      if (fill) fill.style.width = ((60 - s) / 60 * 100) + '%';
      var note = document.getElementById('ny-note');
      var intensity = total <= 60 ? 3 : total <= 3600 ? 2 : 1;
      window.__primiHolidayIntensity = intensity;
      document.body.classList.toggle('new-year-final-hour', total <= 3600 && total > 60);
      document.body.classList.toggle('new-year-final-minute', total <= 60 && total > 10);
      document.body.classList.toggle('new-year-final-ten', total <= 10 && total > 0);
      if (note) note.textContent = total <= 10 ? 'Here it comes.' : total <= 60 ? 'Final minute. Feel the pulse.' : total <= 3600 ? 'Final hour. Fireworks are speeding up.' : 'Prime confetti is warming up.';
      if (total <= 10 && total > 0 && total !== lastSecond && !reduced && !isCalmNow()) {
        var big = el('div', 'new-year-big-number', String(total));
        big.setAttribute('aria-hidden', 'true');
        document.body.appendChild(big);
        setTimeout(function () { big.remove(); }, 920);
        launchFirework(theme, 1.15);
      }
      if (total === 0) showMidnight();
      lastSecond = total;
    }
    tick();
    countdownTimer = setInterval(tick, 200);
  }

  function apply() {
    if (!document.body) return;
    makePreviewPanel();
    if (!active) { document.documentElement.classList.add('holiday-ready'); return; }
    makeToggle();
    if (!enabled) {
      document.body.classList.add('holiday-off');
      document.documentElement.classList.add('holiday-ready');
      return;
    }
    var theme = active.theme;
    document.body.classList.add('holiday-on', 'holiday-level-' + theme.level);
    if (theme.solemn) document.body.classList.add('holiday-solemn');
    if (contestDay) document.body.classList.add('holiday-contest-day');
    document.body.dataset.holiday = theme.id;
    var vars = ['--h-bg','--h-panel','--h-accent','--h-accent-2','--h-accent-3','--h-glow'];
    vars.forEach(function (name, i) { document.body.style.setProperty(name, theme.colors[i]); });
    decorate(theme);
    decorateChristmas(theme);
    decorateEnchantments(theme);
    document.documentElement.classList.add('holiday-ready');
    startCanvas(theme);
    if (theme.id === 'new-years-eve' || theme.id === 'new-year') makeNewYearCountdown(theme);
    var observer = new MutationObserver(function () {
      document.body.classList.toggle('holiday-calm', isCalmNow());
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    if (previewMode === 'calm') document.body.classList.add('test-focus-mode');
    document.body.classList.toggle('holiday-calm', isCalmNow());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
})();
