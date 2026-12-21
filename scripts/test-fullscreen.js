// test-fullscreen.js: regression checks for full screen contest,
// mock, and Trick of the Week mode, the sticky timer, exit and
// focus-loss warnings, end-of-test exit instructions, and the
// unsupported-browser fallback.
// Usage: node scripts/test-fullscreen.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const portal = fs.readFileSync(path.join(root, 'public/portal.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const faq = fs.readFileSync(path.join(root, 'public/faq.html'), 'utf8');
const privacy = fs.readFileSync(path.join(root, 'public/privacy.html'), 'utf8');
const trick = fs.readFileSync(path.join(root, 'public/trick-of-the-week.html'), 'utf8');

function includes(haystack, needle, label) {
  assert.ok(haystack.includes(needle), label + ': missing ' + needle);
}

// Both test panels carry a timer, full screen status and button, and
// an exit warning with return and continue choices.
[
  'id="test-timer"', 'id="mock-timer"',
  'id="test-fullscreen-status"', 'id="mock-fullscreen-status"',
  'id="test-fullscreen-btn"', 'id="mock-fullscreen-btn"',
  'id="test-fullscreen-warning"', 'id="mock-fullscreen-warning"',
  'Warning: you exited full screen',
  'id="test-fullscreen-return-btn"', 'id="mock-fullscreen-return-btn"',
  'id="test-fullscreen-continue-btn"', 'id="mock-fullscreen-continue-btn"',
  'Continue without full screen',
].forEach((needle) => includes(portal, needle, 'portal fullscreen markup'));

// End of test: both result screens explain how to exit and offer a
// button, including the hold Esc instruction Anderson asked for.
[
  'id="result-fullscreen-exit"', 'id="mock-result-fullscreen-exit"',
  'id="result-exit-fullscreen-btn"', 'id="mock-result-exit-fullscreen-btn"',
  'press and hold Esc',
].forEach((needle) => includes(portal, needle, 'result exit instructions'));
includes(app, 'press and hold Esc', 'dynamic exit instructions');
includes(app, 'move your pointer to the top of the screen and click the green button', 'Mac exit instructions');
includes(app, 'swipe down from the top or use Back', 'Android exit instructions');

// Timer stays visible: sticky topbar above content, focus mode hides
// the site header so nothing covers it, safe-area aware on phones.
includes(css, 'position:sticky;top:max(8px,env(safe-area-inset-top));z-index:90', 'sticky timer bar');
includes(css, 'body.test-focus-mode .sticky-head', 'focus mode hides site header');
includes(css, '.fullscreen-warning{', 'warning overlay styles');
assert.strictEqual((portal.match(/class="test-topbar"/g) || []).length, 2, 'contest and mock both use the sticky timer bar');

// Full screen is requested from the start clicks, before the await,
// for contest start, contest resume, and mock start or retake.
includes(app, "primeTestFullscreen('contest');\n  btn.disabled = true;", 'contest start primes fullscreen from click');
includes(app, "primeTestFullscreen('contest');\n  try {", 'contest resume primes fullscreen from click');
includes(app, "primeTestFullscreen('mock');\n  }\n  try {", 'timed mock start primes fullscreen from click');
includes(app, "activateTestFullscreen('contest', { autoResume:", 'contest activates fullscreen mode');
includes(app, "activateTestFullscreen('mock', { optional: timingMode === 'untimed', autoResume:", 'mock activates fullscreen mode, optional when untimed');
includes(app, "finishTestFullscreen('contest');", 'contest result shows exit instructions');
includes(app, "finishTestFullscreen('mock');", 'mock result shows exit instructions');

// Standard and WebKit fullscreen APIs, change and error events.
[
  'requestFullscreen', 'webkitRequestFullscreen',
  'exitFullscreen', 'webkitExitFullscreen',
  'fullscreenchange', 'webkitfullscreenchange',
  'fullscreenerror', 'webkitfullscreenerror',
].forEach((needle) => includes(app, needle, 'fullscreen API coverage'));

// Exiting during an active test warns every time; contest exits are
// logged for organizer review; submitted tests do not warn.
includes(app, 'fullscreenTest.exitCount += 1;', 'exit count increments');
includes(app, 'showFullscreenWarning(kind);', 'exit shows warning');
includes(app, "logCheat('fullscreen-exit'", 'contest fullscreen exit logged');
includes(app, '!fullscreenTestSubmitted(kind)', 'no warning after submit');
includes(app, 'fullscreenTest.transitionUntil', 'fullscreen transition does not double-log focus loss');

// Graceful fallback where full screen is unavailable, such as iPhone
// Safari: focus mode, pinned timer, nothing to exit at the end.
includes(app, 'Full screen is not available in this browser. Focus mode is on and the timer stays pinned.', 'unsupported fallback status');
includes(app, 'There is nothing to exit.', 'fallback end-of-test note');
includes(app, 'cancelPendingTestFullscreen', 'failed starts leave fullscreen');

// Public copy stays honest about the new flag.
includes(faq, 'full screen exits, tab switches, focus loss', 'FAQ mentions fullscreen exit flags');
includes(privacy, 'we log full screen exits, tab switches, window focus loss', 'privacy mentions fullscreen exit logging');
includes(portal, 'Exiting full screen during the contest shows a warning and is recorded for organizer review.', 'portal rules mention exit warning');

// Cache bust so phones pick up the new portal code at once.
includes(portal, '/app.js?v=20261221-herofix1', 'portal app cache bust');
includes(portal, '/styles.css?v=20261221-herofix1', 'portal styles cache bust');

// Trick of the Week: same full screen focus mode during the timed
// 90 second set, sticky timer on the right, exit and focus-loss
// warnings, a leave-page prompt, and result exit instructions.
[
  'id="trick-fullscreen-warning"', 'id="trick-fullscreen-warning-title"',
  'id="trick-fullscreen-return-btn"', 'id="trick-fullscreen-continue-btn"',
  'id="trick-fullscreen-status"', 'id="trick-fullscreen-btn"',
  'id="trick-result-fullscreen-exit"', 'id="trick-result-exit-fullscreen-btn"',
  'Stay in full screen and on this page',
  'exiting full screen, switching tab or app, or leaving the page shows a warning',
  "fs().prime('trick')", "fs().activate('trick')", "fs().finish('trick')",
  "fs().cancelPending('trick')", 'fs().setTrickSubmitted(true)',
  "window.addEventListener('beforeunload'",
  'body.test-focus-mode .trick-lesson',
  '.trick-top{position:sticky;top:max(8px,env(safe-area-inset-top));z-index:90',
  '.trick-timer{order:2;margin-left:auto;text-align:right}',
  '/app.js?v=20261221-herofix1',
].forEach((needle) => includes(trick, needle, 'trick fullscreen markup'));
[
  "const FULLSCREEN_KINDS = ['contest', 'mock', 'trick'];",
  'window.PrimiFullscreen = {',
  'function showFocusLossWarning(kind)',
  'Warning: you left the page',
  'fullscreenTest.focusLossCount += 1;',
  "document.addEventListener('visibilitychange'",
  "window.addEventListener('blur'",
  "if (kind === 'trick') return !!state.trickSubmitted;",
  'Stay in full screen and on this page for the whole timed Trick set',
].forEach((needle) => includes(app, needle, 'trick fullscreen wiring'));
// Focus loss warns only for an active, unsubmitted Trick set, and a
// full screen exit warning already on screen is not double counted.
includes(app, "fullscreenTest.kind === 'trick'", 'focus loss scoped to trick');
includes(app, "!fullscreenTestSubmitted('trick')", 'no focus warning after trick submit');
includes(app, "if (warning && !warning.classList.contains('hidden')) return;", 'no double count with exit warning');

console.log('fullscreen checks passed');
