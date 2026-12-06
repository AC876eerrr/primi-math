'use strict';
/* Primi Math — landing page, testing portal, organizer panel.
   All contest data comes from /api. Dates are formatted from the API
   response or computed with the 3rd-Saturday Feb/Aug/Nov quarterly rule. */

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

const DRAFT_KEY = 'ptm-register-draft';
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* The earliest contest date the schedule may ever show. */
const SCHEDULE_FLOOR = '2027-02-20';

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
  mockCatalog: null,
  myMocks: null,
  mockTest: null,      // { mockTestId, title, problems, endsAt, answers }
  mockTestIndex: 0,
  mockTimerId: null,
  mockSubmitted: false,
  orgProblems: [],
  orgProblemsDivision: 'division-1',
};

/* ---------- Light / Dark toggle (choice saved for the next visit) ---------- */
(function initTheme() {
  const root = document.documentElement;
  const btn = $('#theme-toggle');
  if (!btn) return;
  let saved = null;
  try { saved = window.localStorage.getItem('primi-theme'); } catch (e) { saved = null; }
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
  function paint() {
    const dark = root.getAttribute('data-theme') !== 'light';
    btn.textContent = dark ? '☀ Light' : '☾ Dark';
    btn.setAttribute('aria-pressed', dark ? 'false' : 'true');
  }
  paint();
  btn.addEventListener('click', () => {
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

async function api(path, options) {
  const res = await fetch(path, Object.assign(
    { headers: { 'Content-Type': 'application/json' } }, options || {}));
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return { status: res.status, ok: res.ok, data: data || {} };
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
  $('#view-landing').classList.toggle('hidden', name !== 'landing');
  $('#view-org-login').classList.toggle('hidden', name !== 'org-login');
  $('#view-organizer').classList.toggle('hidden', name !== 'organizer');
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
  if (!data || !data.contestDate) return;
  state.settings = data;

  $('#top-chip').textContent = 'Next contest · ' + fmtLong(data.contestDate);
  $('#register-heading').textContent = 'Register for ' + fmtLong(data.contestDate);

  const ann = (data.announcement || '').trim();
  if (ann) {
    $('#announcement-text').textContent = ann;
    $('#announcement').classList.remove('hidden');
  } else {
    $('#announcement').classList.add('hidden');
  }

  renderSchedule();
  startCountdown();
  updatePortalOpensNotice();
  updateStartButton();
}

function startCountdown() {
  if (!state.settings || !state.settings.contestDate) return;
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
      note.textContent = 'Contest day: the test is open';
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
    note.textContent = 'until the next contest · ' + fmtLong(state.settings.contestDate);
  }
  tick();
  if (countdownTimerId) clearInterval(countdownTimerId);
  countdownTimerId = setInterval(tick, 1000);
}

/* ---------- season schedule (3rd Saturday of Feb, Aug, Nov only) ---------- */
function thirdSaturday(year, monthZeroBased) {
  const first = new Date(year, monthZeroBased, 1);
  const firstSat = 1 + ((6 - first.getDay()) % 7);
  return new Date(year, monthZeroBased, firstSat + 14);
}

function upcomingContestDates(count) {
  const floorParts = SCHEDULE_FLOOR.split('-').map(Number);
  const floor = new Date(floorParts[0], floorParts[1] - 1, floorParts[2]);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const earliest = floor > today ? floor : today;
  const out = [];
  let y = earliest.getFullYear();
  let m = earliest.getMonth();
  while (out.length < count) {
    if (m === 1 || m === 7 || m === 10) { // contests only in Feb, Aug, Nov
      const d = thirdSaturday(y, m);
      if (d >= earliest) out.push(d);
    }
    m += 1;
    if (m > 11) { m = 0; y += 1; }
  }
  return out;
}

function renderSchedule() {
  const list = $('#schedule-list');
  const dates = upcomingContestDates(10);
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
  if (!password || password.length < 6) {
    setFieldError('reg-password', 'err-password', 'Password must be at least 6 characters.');
    firstBad = firstBad || 'reg-password';
  }
  if (firstBad) { focusField(firstBad); return; }

  const btn = $('#register-submit');
  btn.disabled = true;
  btn.textContent = 'Registering…';
  try {
    const { status, data } = await api('/api/register', {
      method: 'POST',
      body: JSON.stringify({ studentName: name, grade, parentEmail, birthdate, school, country, state, username, password }),
    });
    if (status === 201 || data.ok) {
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
      $('#register-form').classList.add('hidden');
      $('#register-success-title').textContent = "You're in, " + name + '!';
      $('#register-success-text').innerHTML = 'Your portal username is <strong>@' + esc(username) + '</strong>. '
        + 'You are in <strong>' + esc(data.division === 'division-1' ? 'Division 1 (Grades 3 to 5)' : 'Division 2 (Grades 6 to 8)') + '</strong>. '
        + 'We emailed your parent a confirmation link, the contest test stays locked until they click it.';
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
    await api(forgotMode === 'username' ? '/api/portal/forgot-username' : '/api/portal/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: emailVal }),
    });
    note.textContent = 'If that email is on file, we just sent a message to it. Check the inbox (and spam folder).';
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
  const reg = $('#register');
  if (reg) reg.classList.toggle('hidden', loggedIn);
  const cta = $('#hero-register-cta');
  if (cta) cta.classList.toggle('hidden', loggedIn);
}

function portalShowLogin() {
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
  $('#portal-login').classList.add('hidden');
  $('#portal-main').classList.remove('hidden');
  $('#portal-rules').classList.remove('hidden');
  $('#portal-test').classList.add('hidden');
  $('#portal-result').classList.add('hidden');
  $('#portal-mock-test').classList.add('hidden');
  $('#portal-mock-result').classList.add('hidden');
  $('#portal-mocks').classList.remove('hidden');
  updatePortalOpensNotice();
  updatePortalNotices();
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
  const registered = !!s.registeredForContest;
  regNotice.classList.toggle('hidden', registered);
  if (!registered && state.settings) {
    $('#portal-register-date').textContent = fmtLong(state.settings.contestDate);
  }
  confNotice.classList.toggle('hidden', !!s.parentEmailConfirmed);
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
      note.textContent = 'You are registered for this contest.';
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
  if (!state.settings) return;
  const open = !!state.settings.testOpen;
  if (open) {
    notice.classList.add('hidden');
    return;
  }
  notice.innerHTML = '<strong>The test opens on ' + esc(fmtLong(state.settings.contestDate)) + '.</strong> '
    + 'You can sign in and read the rules ahead of time, the Start test button will work on contest day.';
  notice.classList.remove('hidden');
}

function updateStartButton() {
  const btn = $('#start-test-btn');
  const agreed = $('#rules-agree').checked;
  const open = !!(state.settings && state.settings.testOpen);
  const registered = !!(state.portalStudent && state.portalStudent.registeredForContest);
  const confirmed = !!(state.portalStudent && state.portalStudent.parentEmailConfirmed);
  btn.disabled = !(agreed && open && registered && confirmed);
  btn.textContent = !registered ? 'Register for this contest first'
    : !confirmed ? 'Start test (waiting for parent email confirmation)'
    : open ? 'Start test' : 'Start test (opens on contest day)';
}

function showResult(result) {
  stopTestTimer();
  detachAntiCheat();
  state.testActive = false;
  $('#portal-rules').classList.add('hidden');
  $('#portal-test').classList.add('hidden');
  $('#portal-mock-test').classList.add('hidden');
  $('#portal-mock-result').classList.add('hidden');
  $('#portal-result').classList.remove('hidden');
  $('#portal-main').classList.remove('hidden');
  $('#portal-login').classList.add('hidden');
  const score = result.score != null ? result.score : 0;
  const total = result.total || 15;
  $('#result-score').textContent = score;
  $('#result-score').parentElement.innerHTML = '<span id="result-score">' + score + '</span><small> / ' + total + '</small>';
  $('#result-time').textContent = fmtMMSS(result.elapsedSeconds || 0);
  const dq = !!(result.prizeDisqualified);
  $('#result-noprizes').classList.toggle('hidden', !dq);
  $('#result-ok').classList.toggle('hidden', dq);
  $('#portal-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  enterPortal(data.student, data.test);
}

function enterPortal(student, test) {
  state.portalStudent = student || null;
  state.portalTest = test || null;
  updateLandingAuthState();
  if (student) {
    $('#portal-welcome').textContent = 'Welcome, ' + student.studentName;
    const divLabel = student.divisionLabel || (student.division === 'division-1' ? 'Division 1' : student.division === 'division-2' ? 'Division 2' : '');
    $('#portal-student-line').textContent = 'Grade ' + student.grade + (divLabel ? ' · ' + divLabel : '') + ' · @' + student.username;
  }
  loadMyMocks();
  loadMyShop();
  loadMockShop();
  loadShop();
  if (test && (test.status === 'submitted' || test.status === 'complete' || test.score != null)) {
    showResult({ score: test.score, total: 15, elapsedSeconds: test.elapsedSeconds, prizeDisqualified: test.prizeDisqualified });
    return;
  }
  if (test && test.prizeDisqualified) state.disqualified = true;
  portalShowRules();
}

async function restorePortalSession() {
  try {
    const { data } = await api('/api/portal/me');
    if (data && (data.student || data.ok)) {
      enterPortal(data.student, data.test || null);
    }
  } catch (e) { /* not signed in */ }
}

async function handlePortalLogout() {
  try { await api('/api/portal/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  state.portalStudent = null;
  state.portalTest = null;
  state.test = null;
  state.testActive = false;
  state.mockTest = null;
  state.mockSubmitted = false;
  stopTestTimer();
  stopMockTimer();
  detachAntiCheat();
  $('#portal-password').value = '';
  updateLandingAuthState();
  portalShowLogin();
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
  if (!$('#rules-agree').checked) {
    errBox.textContent = 'Please read the rules and check the box to agree before starting.';
    errBox.classList.add('show');
    return;
  }
  const btn = $('#start-test-btn');
  btn.disabled = true;
  btn.textContent = 'Starting…';
  try {
    const { status, data } = await api('/api/test/start', { method: 'POST', body: JSON.stringify({}) });
    if (status === 403 || (data && data.error)) {
      if (data.error === 'not-registered') {
        errBox.textContent = 'You are not registered for this contest yet. Use the "Register for this contest" button above.';
      } else if (data.error === 'email-not-confirmed') {
        errBox.textContent = 'Your parent has not confirmed their email yet. Ask them to click the confirmation link we emailed them (or resend it from above).';
      } else if (data.error === 'locked') {
        errBox.textContent = 'The test is locked. It opens on ' + fmtLong(data.contestDate || (state.settings && state.settings.contestDate)) + '.';
      } else {
        errBox.textContent = 'The test could not be started. Please try again.';
      }
      errBox.classList.add('show');
      btn.disabled = false;
      updateStartButton();
      return;
    }
    if (data.submitted) {
      showResult({ score: data.score, total: 15, elapsedSeconds: data.elapsedSeconds, prizeDisqualified: data.prizeDisqualified });
      return;
    }
    if (!data.problems || !data.problems.length) {
      errBox.textContent = 'The test could not be loaded. Please try again.';
      errBox.classList.add('show');
      btn.disabled = false;
      updateStartButton();
      return;
    }
    beginTest(data);
  } catch (e) {
    errBox.textContent = 'Could not reach the server. Please try again.';
    errBox.classList.add('show');
    btn.disabled = false;
    updateStartButton();
  }
}

function beginTest(data) {
  state.test = {
    sessionId: data.sessionId,
    problems: data.problems.slice().sort((a, b) => a.number - b.number),
    endsAt: data.endsAt ? new Date(data.endsAt).getTime() : Date.now() + (data.remainingSeconds || 1800) * 1000,
    answers: data.answers || {},
  };
  state.testIndex = 0;
  state.testSubmitted = false;
  state.disqualified = !!data.prizeDisqualified;
  $('#cheat-banner').classList.toggle('hidden', !state.disqualified);
  $('#submit-confirm').classList.add('hidden');
  $('#submit-test-btn').classList.remove('hidden');

  $('#portal-rules').classList.add('hidden');
  $('#portal-result').classList.add('hidden');
  $('#portal-test').classList.remove('hidden');

  renderQuestionNav();
  renderQuestion();
  updateAnsweredCount();
  attachAntiCheat();
  state.testActive = true;
  startTestTimer();
  $('#portal-test').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function startTestTimer() {
  stopTestTimer();
  function tick() {
    if (!state.test || state.testSubmitted) return;
    const remaining = Math.max(0, Math.floor((state.test.endsAt - Date.now()) / 1000));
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
    btn.classList.toggle('answered', !!(p && state.test.answers[p.id] != null));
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
  $('#q-num').textContent = 'Question ' + p.number + ' of ' + state.test.problems.length;
  $('#q-prompt').textContent = p.prompt;
  // Figure for this question, when the problem has one (an image path
  // under /diagrams/). Hidden when the problem has no figure.
  const dg = $('#q-diagram');
  const dgImg = $('#q-diagram-img');
  if (p.diagram) { dgImg.src = p.diagram; dg.hidden = false; } else { dg.hidden = true; dgImg.removeAttribute('src'); }
  const box = $('#q-options');
  box.innerHTML = '';
  const keys = ['A', 'B', 'C', 'D'];
  (p.options || []).forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opt' + (state.test.answers[p.id] === opt ? ' selected' : '');
    b.innerHTML = '<span class="opt-key">' + keys[i] + '</span>' + esc(opt);
    b.addEventListener('click', () => selectOption(p, opt));
    box.appendChild(b);
  });
  $('#prev-q-btn').disabled = state.testIndex === 0;
  $('#next-q-btn').disabled = state.testIndex === state.test.problems.length - 1;
  updateNavState();
}

async function selectOption(problem, option) {
  state.test.answers[problem.id] = option;
  renderQuestion();
  updateAnsweredCount();
  $('#autosave-note').textContent = 'Saving…';
  try {
    await api('/api/test/answers', {
      method: 'POST',
      body: JSON.stringify({ answers: state.test.answers }),
    });
    $('#autosave-note').textContent = 'Answers save automatically. Saved just now.';
  } catch (e) {
    $('#autosave-note').textContent = 'Answers save automatically. Save failed. Please stay on this page.';
  }
}

async function submitTest(auto) {
  if (!state.test || state.testSubmitted) return;
  state.testSubmitted = true;
  stopTestTimer();
  try {
    const { data } = await api('/api/test/submit', {
      method: 'POST',
      body: JSON.stringify({ answers: state.test.answers }),
    });
    showResult({
      score: data.score,
      total: data.total || 15,
      elapsedSeconds: data.elapsedSeconds,
      prizeDisqualified: data.prizeDisqualified,
    });
  } catch (e) {
    state.testSubmitted = false;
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
    if (data && data.prizeDisqualified) {
      state.disqualified = true;
      $('#cheat-banner').classList.remove('hidden');
    }
  } catch (e) { /* log failed; keep testing */ }
}

// A refresh (or closing the tab) fires visibilitychange/blur right before
// the page unloads, which used to log a tab-switch/focus-loss cheat event
// and disqualify the student from prizes. So visibility/blur events are
// held for a short grace window (CHEAT_GRACE_MS) and cancelled if the page
// unloads (pagehide/beforeunload) inside that window. A real tab switch or
// focus loss has no unload after it, so it still logs — just 1s later.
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
  const onBlur = () => scheduleCheat('focus-loss', 'Window lost focus during test');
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
  return '$' + (Number(cents || 0) / 100).toFixed(2);
}

/* "Access until Jan 15, 2027" for a single test, "Bundle access until
   Jun 15, 2027" for a bundle test. Empty when the server sent no date. */
function mockExpiryText(t, bundleExpiries) {
  if (!t) return '';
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
  if (!older) return '';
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
  const buyLabel = vm ? 'Buy ' + vm + ' set - ' + price : 'Buy: ' + price;
  const olderNote = (!ownedCurrent && t.olderVersion) ? olderVersionNote(t.olderVersion) : '';
  let action = '';
  if (ownedCurrent) {
    action = '<button type="button" class="btn small" data-mock-start="' + esc(t.id) + '">Take test</button>';
  } else if (!loggedIn) {
    action = '<button type="button" class="btn ghost small" data-mock-signin="1">Sign in to buy</button>';
  } else if (!t.paymentReady) {
    action = '<button type="button" class="btn dark small" disabled>Payment setup coming soon</button>';
  } else {
    action = '<button type="button" class="btn small" data-mock-buy="' + esc(t.id) + '">' + esc(buyLabel) + '</button>';
  }
  const divLabel = t.division === 'division-1' ? 'Division 1 · Grades 3 to 5' : t.division === 'division-2' ? 'Division 2 · Grades 6 to 8' : '';
  const expiry = ownedCurrent ? mockExpiryText(t, bundleExpiries) : '';
  return '<div class="div-tile mock-card"><span class="grade-tag">Mock test</span><h3>' + esc(t.title) + '</h3>'
    + '<div class="mock-meta">15 problems · 30 minutes' + (divLabel ? ' · ' + esc(divLabel) : '') + (expiry ? ' · <span class="mock-expiry">' + esc(expiry) + '</span>' : '') + '</div>'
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
  const buyLabel = vm ? 'Buy ' + vm + ' bundle - ' + price : 'Buy bundle: ' + price;
  const olderNote = (!ownedCurrent && bundle.olderVersion)
    ? olderVersionNote(bundle.olderVersion, bundle.bundleExpiresAt || bundle.expiresAt, true) : '';
  let action = '';
  if (ownedCurrent) {
    const exp = bundle.bundleExpiresAt || bundle.expiresAt;
    action = '<span class="mock-meta">You own all 10 mock tests in this division.' + (exp ? ' <span class="mock-expiry">Bundle access until ' + esc(fmtAccessDate(exp)) + '</span>' : '') + '</span>';
  } else if (!loggedIn) {
    action = '<button type="button" class="btn ghost small" data-mock-signin="1">Sign in to buy</button>';
  } else if (!bundle.paymentReady) {
    action = '<button type="button" class="btn dark small" disabled>Payment setup coming soon</button>';
  } else {
    action = '<button type="button" class="btn small" data-mock-buy="' + esc(bundle.id) + '">' + esc(buyLabel) + '</button>';
  }
  return '<div class="div-tile mock-card"><span class="grade-tag">Best value</span><h3>' + esc(bundle.title) + '</h3>'
    + '<div class="mock-meta">All 10 mock tests in this division · 15 problems · 30 minutes each</div>'
    + (olderNote ? '<div class="mock-meta">' + olderNote + '</div>' : '')
    + '<div class="mock-price">' + price + ' <span class="muted small">($2.99 each separately)</span></div>'
    + '<div class="mock-action">' + action + '</div></div>';
}

async function loadMockShop() {
  const grid = $('#mock-shop-grid');
  if (!grid) return;
  try {
    const { data } = await api('/api/mock-tests');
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
    // Bundle cards first — one $25 bundle per division (all 10 tests).
    const bundles = (data && data.bundles) || [];
    const bundleExpiries = {};
    bundles.forEach((b) => {
      const exp = b.bundleExpiresAt || b.expiresAt;
      if (b.id && exp) bundleExpiries[b.id] = exp;
    });
    if (bundles.length) {
      const bundleWrap = document.createElement('div');
      bundleWrap.className = 'shop-grade';
      bundleWrap.innerHTML = '<h3>Bundles: $25 per division</h3><div class="div-grid">' + bundles.map((b) => bundleCardHtml(b, loggedIn, data.versionMonth)).join('') + '</div>';
      grid.appendChild(bundleWrap);
    }
    [['division-1', 'Division 1, Grades 3 to 5'], ['division-2', 'Division 2, Grades 6 to 8']].forEach(([div, heading]) => {
      const list = (byDivision[div] || []).slice().sort((a, b) => a.testNumber - b.testNumber);
      if (!list.length) return;
      const group = document.createElement('div');
      group.className = 'shop-grade';
      const mine = loggedIn && state.portalStudent.division === div;
      group.innerHTML = '<h3>' + esc(heading) + (mine ? ' <span class="your-grade">· Your division</span>' : '') + '</h3>'
        + '<div class="div-grid">' + list.map((t) => mockCardHtml(t, loggedIn, bundleExpiries, data.versionMonth)).join('') + '</div>';
      grid.appendChild(group);
    });
    $$('[data-mock-buy]', grid).forEach((btn) => btn.addEventListener('click', () => handleMockBuy(btn.getAttribute('data-mock-buy'), btn)));
    $$('[data-mock-start]', grid).forEach((btn) => btn.addEventListener('click', () => startMockTest(btn.getAttribute('data-mock-start'))));
    $$('[data-mock-signin]', grid).forEach((btn) => btn.addEventListener('click', () => {
      document.getElementById('portal').scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => $('#portal-username').focus(), 600);
    }));
  } catch (e) {
    grid.innerHTML = '<p class="muted">Could not load the mock tests. Please refresh the page.</p>';
  }
}

async function handleMockBuy(id, btn) {
  const note = $('#mock-shop-note');
  note.classList.add('hidden');
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = 'Opening checkout…';
  try {
    const { data } = await api('/api/mock-tests/' + encodeURIComponent(id) + '/buy', { method: 'POST', body: JSON.stringify({}) });
    if (data && data.owned) {
      if (data.bundle) { await loadMockShop(); await loadMyMocks(); return; }
      startMockTest(id); return;
    }
    if (data && data.redirectUrl) { window.location.href = data.redirectUrl; return; }
    note.textContent = (data && data.error) || 'Payment setup is coming soon, mock test purchases are not open yet. Check back shortly.';
    note.classList.remove('hidden');
  } catch (e) {
    note.textContent = 'Could not reach the server. Please try again.';
    note.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

/* ---------- shop (paid PDFs: drill packs, Chronos Vault, posters) ---------- */
function shopPriceLabel(cents) {
  return '$' + (Number(cents || 0) / 100).toFixed(2);
}

function shopTagLabel(p) {
  if (p.category === 'drill') return p.level ? p.level + ' drill' : 'Drill pack';
  if (p.category === 'logic') return 'Logic pack';
  if (p.category === 'poster') return 'Poster';
  return 'Shop';
}

function shopCardHtml(p, loggedIn) {
  const price = shopPriceLabel(p.priceCents);
  let action = '';
  if (p.owned) {
    action = (p.files || []).map((f) => '<a class="btn small" href="/api/shop/' + esc(p.id) + '/download?file=' + esc(f.key) + '">Download: ' + esc(f.label) + '</a>').join(' ');
  } else if (!loggedIn) {
    action = '<button type="button" class="btn ghost small" data-shop-signin="1">Sign in to buy</button>';
  } else if (!p.paymentReady) {
    action = '<button type="button" class="btn dark small" disabled>Payment setup coming soon</button>';
  } else {
    action = '<button type="button" class="btn small" data-shop-buy="' + esc(p.id) + '">Buy: ' + price + '</button>';
  }
  return '<div class="div-tile mock-card"><span class="grade-tag">' + esc(shopTagLabel(p)) + '</span><h3>' + esc(p.title) + '</h3>'
    + '<div class="mock-meta">' + esc(p.description || '') + '</div>'
    + (p.owned ? '<div class="mock-meta">You own this.</div>' : '')
    + '<div class="mock-price">' + price + '</div>'
    + '<div class="mock-action">' + action + '</div></div>';
}

async function loadShop() {
  const grid = $('#shop-grid');
  if (!grid) return;
  try {
    const { data } = await api('/api/shop');
    state.shopCatalog = data;
    const products = (data && data.products) || [];
    if (!products.length) {
      grid.innerHTML = '<p class="muted">The shop is not available yet, check back soon.</p>';
      return;
    }
    const loggedIn = !!(state.portalStudent);
    grid.innerHTML = '';
    const groups = [
      ['AMC 8 drills · $4.99 each', (p) => p.category === 'drill' && p.level === 'AMC 8'],
      ['AMC 10 drills · $4.99 each', (p) => p.category === 'drill' && p.level === 'AMC 10'],
      ['The Chronos Vault · $4.99', (p) => p.category === 'logic'],
      ['Posters · $2.99 each', (p) => p.category === 'poster'],
    ];
    groups.forEach(([heading, match]) => {
      const list = products.filter(match);
      if (!list.length) return;
      const group = document.createElement('div');
      group.className = 'shop-grade';
      group.innerHTML = '<h3>' + esc(heading) + '</h3><div class="div-grid">' + list.map((p) => shopCardHtml(p, loggedIn)).join('') + '</div>';
      grid.appendChild(group);
    });
    $$('[data-shop-buy]', grid).forEach((btn) => btn.addEventListener('click', () => handleShopBuy(btn.getAttribute('data-shop-buy'), btn)));
    $$('[data-shop-signin]', grid).forEach((btn) => btn.addEventListener('click', () => {
      document.getElementById('portal').scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => $('#portal-username').focus(), 600);
    }));
  } catch (e) {
    grid.innerHTML = '<p class="muted">Could not load the shop. Please refresh the page.</p>';
  }
}

async function handleShopBuy(id, btn) {
  const note = $('#shop-note');
  note.classList.add('hidden');
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = 'Opening checkout…';
  try {
    const { data } = await api('/api/shop/' + encodeURIComponent(id) + '/buy', { method: 'POST', body: JSON.stringify({}) });
    if (data && data.owned) { await loadShop(); await loadMyShop(); return; }
    if (data && data.redirectUrl) { window.location.href = data.redirectUrl; return; }
    note.textContent = (data && data.error) || 'Payment setup is coming soon, shop purchases are not open yet. Check back shortly.';
    note.classList.remove('hidden');
  } catch (e) {
    note.textContent = 'Could not reach the server. Please try again.';
    note.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

async function loadMyShop() {
  const list = $('#my-shop-list');
  const panel = $('#portal-shop');
  if (!panel || !list) return;
  if (!state.portalStudent) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  try {
    const { data } = await api('/api/shop/mine');
    const products = (data && data.products) || [];
    if (!products.length) {
      list.innerHTML = '<p class="muted">You have not bought anything from the shop yet.</p>';
      return;
    }
    list.innerHTML = '';
    products.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'mock-owned-row';
      const links = (p.files || []).map((f) => '<a class="btn small" href="/api/shop/' + esc(p.id) + '/download?file=' + esc(f.key) + '">Download: ' + esc(f.label) + '</a>').join(' ');
      row.innerHTML = '<div><strong>' + esc(p.title) + '</strong></div><div>' + links + '</div>';
      list.appendChild(row);
    });
  } catch (e) {
    list.innerHTML = '<p class="muted">Could not load your shop downloads.</p>';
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
      list.innerHTML = '<p class="muted">You have not bought any mock tests yet. Browse the shop below, $2.99 each, or $25 per division\'s 10 tests.</p>';
      return;
    }
    list.innerHTML = '';
    const ownedBundles = ((data && data.bundles) || []).filter((b) => (b.owned == null || b.owned) && (b.bundleExpiresAt || b.expiresAt));
    if (ownedBundles.length) {
      const bundleNote = document.createElement('p');
      bundleNote.className = 'muted small';
      bundleNote.innerHTML = ownedBundles.map((b) => esc(b.title || b.id || 'Bundle') + (b.versionLabel ? ' · ' + esc(b.versionLabel) : '') + ': bundle access until ' + esc(fmtAccessDate(b.bundleExpiresAt || b.expiresAt))).join('<br>');
      list.appendChild(bundleNote);
    }
    tests.forEach((t) => {
      const row = document.createElement('div');
      row.className = 'mock-owned-row';
      const last = t.lastScore != null ? ('Last score: <strong>' + t.lastScore + ' / 15</strong>') : 'Not taken yet';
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
              return '<li class="attempt-row"><span>' + esc(when) + ' · <strong>' + a.score + ' / 15</strong> · ' + fmtMMSS(a.elapsedSeconds || 0) + '</span>' + reviewBtn + '<div class="attempt-review" hidden></div></li>';
            }).join('')
          + '</ul></details>'
        : '';
      row.innerHTML = '<div><strong>' + esc(t.title) + '</strong><div class="muted small">' + last + ' · ' + t.attempts + ' attempt' + (t.attempts === 1 ? '' : 's') + (vLabel ? ' · ' + vLabel : '') + (expiry ? ' · <span class="mock-expiry">' + esc(expiry) + '</span>' : '') + '</div>' + histHtml + '</div>'
        + '<button type="button" class="btn small" data-mock-start="' + esc(t.id) + '">' + (t.attempts ? 'Retake' : 'Take test') + '</button>';
      list.appendChild(row);
    });
    $$('[data-mock-start]', list).forEach((btn) => btn.addEventListener('click', () => startMockTest(btn.getAttribute('data-mock-start'))));
    $$('.attempt-review-btn', list).forEach((btn) => btn.addEventListener('click', () => toggleAttemptReview(btn)));
  } catch (e) {
    list.innerHTML = '<p class="muted">Could not load your mock tests.</p>';
  }
}

/* ----- mock attempt review (one question: prompt, options with your
   answer and the correct answer marked, and the working). Shared by the
   result page and by past-attempt review. ----- */
function reviewItemHtml(r) {
  // The result page sends a correct flag; the past-attempt endpoint sends
  // only yourAnswer and correctAnswer, so derive it when the flag is absent.
  const isCorrect = r.correct != null ? !!r.correct : (r.yourAnswer != null && r.yourAnswer === r.correctAnswer);
  const verdict = isCorrect ? 'Correct' : (r.yourAnswer == null ? 'Unanswered' : 'Incorrect');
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
    return '<div class="' + optCls + '"><span class="opt-key">' + 'ABCD'[i] + '</span>' + esc(o) + tag + '</div>';
  }).join('');
  return '<div class="' + cls + '"><div class="review-head"><strong>Question ' + esc(r.number) + '</strong> <span class="review-verdict">' + verdict + missedTag + '</span></div>'
    + '<div class="review-prompt">' + esc(r.prompt) + '</div>'
    + (r.diagram ? '<div class="q-diagram"><img src="' + esc(r.diagram) + '" alt="Figure for this question"></div>' : '')
    + optsHtml
    + (r.working ? '<div class="review-working"><strong>How it works:</strong> ' + esc(r.working) + '</div>' : '')
    + '</div>';
}

/* Inline review for one past attempt, fetched from
   GET /api/mock-tests/:id/attempts/:attemptId. Question order is kept;
   missed questions are marked in place and listed at the top. */
function renderAttemptReview(data) {
  const problems = (data.problems || []).slice().sort((a, b) => a.number - b.number);
  const missed = problems.filter((p) => p.yourAnswer !== p.correctAnswer).map((p) => p.number);
  let html = '';
  const attempt = data.attempt || {};
  if (attempt.submittedAt || attempt.score != null) {
    const d = attempt.submittedAt ? new Date(String(attempt.submittedAt).replace(' ', 'T')) : null;
    const when = (d && !isNaN(d)) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : esc(attempt.submittedAt || '');
    html += '<p class="muted small">Attempt on ' + esc(when)
      + (attempt.score != null ? ' · Score <strong>' + attempt.score + ' / 15</strong>' : '')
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
    }
  } catch (e) {
    box.innerHTML = '<p class="muted small">Could not load this review. Please try again.</p>';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Hide review';
  }
}

/* ----- mock test run (practice: no anti-cheat, answers shown after) ----- */
function stopMockTimer() {
  if (state.mockTimerId) { clearInterval(state.mockTimerId); state.mockTimerId = null; }
}

async function startMockTest(id) {
  if (!state.portalStudent) {
    document.getElementById('portal').scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => $('#portal-username').focus(), 600);
    return;
  }
  const expiredNote = $('#mock-expired-notice');
  if (expiredNote) expiredNote.classList.add('hidden');
  try {
    const { status, data } = await api('/api/mock-tests/' + encodeURIComponent(id) + '/start', { method: 'POST', body: JSON.stringify({}) });
    if (status === 403 && data && data.error === 'access-expired') {
      const date = data.expiresAt ? fmtAccessDate(data.expiresAt) : '';
      const buyUrl = (data.buyUrl && String(data.buyUrl)) || '#mock-tests';
      if (expiredNote) {
        expiredNote.innerHTML = 'Your access to this mock test ended' + (date ? ' on ' + esc(date) : '') + '. Buy it again to keep practicing. <a href="' + esc(buyUrl) + '">Buy again</a>';
        expiredNote.classList.remove('hidden');
      }
      portalShowRules();
      $('#portal-mocks').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (data && data.review) { showMockResult(data); return; }
    if (!data || !data.problems || !data.problems.length) {
      window.alert('The mock test could not be loaded. Please try again.');
      return;
    }
    beginMockTest(data);
  } catch (e) {
    window.alert('Could not reach the server. Please try again.');
  }
}

function beginMockTest(data) {
  state.mockTest = {
    mockTestId: data.mockTestId,
    title: data.title,
    problems: data.problems.slice().sort((a, b) => a.number - b.number),
    endsAt: data.endsAt ? new Date(data.endsAt).getTime() : Date.now() + (data.remainingSeconds || 1800) * 1000,
    answers: data.answers || {},
  };
  state.mockTestIndex = 0;
  state.mockSubmitted = false;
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
  renderMockNav();
  renderMockQuestion();
  updateMockAnsweredCount();
  startMockTimer();
  $('#portal-mock-test').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function startMockTimer() {
  stopMockTimer();
  function tick() {
    if (!state.mockTest || state.mockSubmitted) return;
    const remaining = Math.max(0, Math.floor((state.mockTest.endsAt - Date.now()) / 1000));
    $('#mock-timer').textContent = fmtMMSS(remaining);
    $('#mock-timer').classList.toggle('low', remaining <= 300);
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
    btn.classList.toggle('answered', !!(p && state.mockTest.answers[p.id] != null));
    btn.classList.toggle('current', i === state.mockTestIndex);
  });
}

function updateMockAnsweredCount() {
  if (!state.mockTest) return;
  const n = state.mockTest.problems.filter((p) => state.mockTest.answers[p.id] != null).length;
  $('#mock-answered').textContent = n + ' / ' + state.mockTest.problems.length;
}

function renderMockQuestion() {
  const p = state.mockTest.problems[state.mockTestIndex];
  if (!p) return;
  $('#mock-q-num').textContent = 'Question ' + p.number + ' of ' + state.mockTest.problems.length;
  $('#mock-q-prompt').textContent = p.prompt;
  // Figure for this question, when the problem has one (an image path
  // under /diagrams/). Hidden when the problem has no figure.
  const dg = $('#mock-q-diagram');
  const dgImg = $('#mock-q-diagram-img');
  if (p.diagram) { dgImg.src = p.diagram; dg.hidden = false; } else { dg.hidden = true; dgImg.removeAttribute('src'); }
  const box = $('#mock-q-options');
  box.innerHTML = '';
  const keys = ['A', 'B', 'C', 'D'];
  (p.options || []).forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opt' + (state.mockTest.answers[p.id] === opt ? ' selected' : '');
    b.innerHTML = '<span class="opt-key">' + keys[i] + '</span>' + esc(opt);
    b.addEventListener('click', () => selectMockOption(p, opt));
    box.appendChild(b);
  });
  $('#mock-prev-q-btn').disabled = state.mockTestIndex === 0;
  $('#mock-next-q-btn').disabled = state.mockTestIndex === state.mockTest.problems.length - 1;
  updateMockNavState();
}

async function selectMockOption(problem, option) {
  state.mockTest.answers[problem.id] = option;
  renderMockQuestion();
  updateMockAnsweredCount();
  $('#mock-autosave-note').textContent = 'Saving…';
  try {
    await api('/api/mock-tests/' + encodeURIComponent(state.mockTest.mockTestId) + '/answers', {
      method: 'POST',
      body: JSON.stringify({ answers: state.mockTest.answers }),
    });
    $('#mock-autosave-note').textContent = 'Answers save automatically. Saved just now.';
  } catch (e) {
    $('#mock-autosave-note').textContent = 'Answers save automatically. Save failed. Please stay on this page.';
  }
}

async function submitMockTest(auto) {
  if (!state.mockTest || state.mockSubmitted) return;
  state.mockSubmitted = true;
  stopMockTimer();
  try {
    const { data } = await api('/api/mock-tests/' + encodeURIComponent(state.mockTest.mockTestId) + '/submit', {
      method: 'POST',
      body: JSON.stringify({ answers: state.mockTest.answers }),
    });
    showMockResult(data);
  } catch (e) {
    state.mockSubmitted = false;
    if (auto) { /* timer hit zero; retry once after a short delay */
      setTimeout(() => { state.mockSubmitted = false; submitMockTest(true); }, 2000);
    }
  }
}

function showMockResult(data) {
  stopMockTimer();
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
  $('#mock-result-score').textContent = data.score != null ? data.score : 0;
  $('#mock-result-time').textContent = fmtMMSS(data.elapsedSeconds || 0);
  $('#mock-result-attempts').textContent = data.attempts != null ? data.attempts : '0';
  const review = $('#mock-review');
  review.innerHTML = (data.review || []).map(reviewItemHtml).join('');
  loadMyMocks();
  $('#portal-mock-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- public standings ---------- */
async function loadPublicStandings() {
  const wrap = $('#public-standings');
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
    wrap.innerHTML = '';
    divisions.forEach((div) => {
      const h = document.createElement('h3');
      h.textContent = (div.label || div.division) + (div.grades ? ': Grades ' + div.grades[0] + ' to ' + div.grades[div.grades.length - 1] : '');
      h.style.margin = '18px 0 10px';
      wrap.appendChild(h);
      const scroll = document.createElement('div');
      scroll.className = 'table-scroll';
      scroll.innerHTML = '<table><thead><tr><th>Place</th><th>Name</th><th>School</th><th>Grade</th><th>Score</th></tr></thead><tbody>'
        + div.entries.map((r) => '<tr><td>' + esc(r.place) + '</td>'
          + '<td>' + esc(r.studentName || '') + '</td>'
          + '<td>' + esc(r.school || 'Not listed') + '</td>'
          + '<td>' + esc(r.grade) + '</td>'
          + '<td>' + esc(r.score != null ? r.score : 'Not scored') + ' / 15</td></tr>').join('')
        + '</tbody></table>';
      wrap.appendChild(scroll);
    });
  } catch (e) {
    wrap.innerHTML = '<p class="muted">Could not load standings.</p>';
  }
}

/* ---------- organizer ---------- */
let orgAuthed = false;

async function checkOrganizerAuth() {
  try {
    const { data } = await api('/api/organizer/me');
    return !!(data && data.organizer);
  } catch (e) { return false; }
}

async function openOrganizer() {
  orgAuthed = await checkOrganizerAuth();
  if (orgAuthed) {
    showView('organizer');
    loadOrganizerAll();
  } else {
    showView('org-login');
    setTimeout(() => $('#org-password').focus(), 50);
  }
}

function switchOrgTab(name) {
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  ['roster', 'problems', 'integrity', 'standings', 'results', 'settings'].forEach((t) => {
    $('#tab-' + t).classList.toggle('hidden', t !== name);
  });
  if (name === 'roster') loadRoster();
  if (name === 'problems') loadProblems();
  if (name === 'integrity') loadCheatLog();
  if (name === 'standings') loadStandings();
  if (name === 'results') loadResults();
  if (name === 'settings') loadOrgSettings();
}

function loadOrganizerAll() {
  loadRoster();
  loadProblems();
  loadCheatLog();
  loadStandings();
  loadResults();
  loadOrgSettings();
}

function asArray(data, keys) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const k of keys) if (Array.isArray(data[k])) return data[k];
  }
  return [];
}

/* Roster */
function dupLabel(f) {
  const others = (f.others || []).map((u) => '@' + u).join(', ');
  if (f.type === 'student-email') return 'Possible duplicate: same student email as ' + others;
  if (f.type === 'name-birthdate') return 'Possible duplicate: same name + birthdate as ' + others;
  if (f.type === 'parent-email') return 'Same parent email as ' + others + ' (could be siblings)';
  return 'Possible duplicate: ' + others;
}

async function loadRoster() {
  const body = $('#roster-body');
  try {
    const { data } = await api('/api/organizer/signups');
    const rows = asArray(data, ['signups', 'students', 'roster']);
    if (state.settings) {
      $('#roster-contest-line').textContent = 'Contest date: ' + fmtLong(state.settings.contestDate);
    }
    const byDivision = {};
    rows.forEach((r) => {
      const d = r.division || (r.grade <= 5 ? 'division-1' : 'division-2');
      byDivision[d] = (byDivision[d] || 0) + 1;
    });
    const dupCount = rows.filter((r) => (r.duplicateFlags || []).length).length;
    $('#roster-stats').innerHTML = [['division-1', 'Division 1 (3 to 5)'], ['division-2', 'Division 2 (6 to 8)']].map(([d, label]) =>
      '<div class="stat"><div class="stat-num">' + (byDivision[d] || 0) + '</div><div class="stat-lbl">' + esc(label) + '</div></div>').join('')
      + '<div class="stat"><div class="stat-num">' + rows.length + '</div><div class="stat-lbl">Total registered</div></div>'
      + '<div class="stat"><div class="stat-num">' + dupCount + '</div><div class="stat-lbl">Possible duplicates</div></div>';
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="11" class="muted">No sign-ups yet.</td></tr>';
      return;
    }
    const sorted = rows.slice().sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
    body.innerHTML = '';
    sorted.forEach((r) => {
      const tr = document.createElement('tr');
      const status = r.testStatus || r.status || (r.test && r.test.status) || 'Not started';
      const violations = (r.violations != null ? r.violations : (r.violationCount != null ? r.violationCount : (r.test && r.test.violations) || 0));
      tr.innerHTML = '<td>' + esc(r.studentName || r.name || '') + '</td>'
        + '<td>' + esc(r.grade) + '</td>'
        + '<td>' + esc(r.division === 'division-1' ? 'Division 1' : r.division === 'division-2' ? 'Division 2' : 'Unknown') + '</td>'
        + '<td>' + esc(r.school || '') + '</td>'
        + '<td>@' + esc(r.username || '') + '</td>'
        + '<td>' + esc(r.parentEmail || r.email || '') + (r.parentEmailConfirmed ? '<br><span class="flag-ok">Parent email confirmed</span>' : '<br><span class="flag-noprizes">Parent email not confirmed</span>') + (r.auditFlagged ? '<br><span class="flag-noprizes">Audit flagged</span>' : '') + ((r.duplicateFlags || []).map((f) => '<br><span class="flag-noprizes">' + esc(dupLabel(f)) + '</span>').join('')) + '</td>'
        + '<td>' + esc(r.country || '') + '</td>'
        + '<td>' + esc(r.state || '') + '</td>'
        + '<td>' + esc(status) + '</td>'
        + '<td>' + esc(violations) + '</td>'
        + '<td><button type="button" class="btn dark small" data-cert-id="' + esc(r.id) + '">Certificate</button> '
        + '<button type="button" class="btn danger small" data-remove-id="' + esc(r.id) + '" data-remove-name="' + esc(r.studentName || r.name || r.username || '') + '">Remove from contest</button> '
        + '<button type="button" class="btn danger small" data-delete-id="' + esc(r.id) + '" data-delete-name="' + esc(r.studentName || r.name || r.username || '') + '" data-delete-username="' + esc(r.username || '') + '">Delete account</button></td>';
      body.appendChild(tr);
    });
    $$('[data-cert-id]', body).forEach((btn) => {
      btn.addEventListener('click', () => {
        window.open('/certificate.html?signup=' + encodeURIComponent(btn.getAttribute('data-cert-id')), '_blank');
      });
    });
    $$('[data-remove-id]', body).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const name = btn.getAttribute('data-remove-name') || 'this student';
        if (!window.confirm('Remove ' + name + ' from the roster? They can sign back up if they want to rejoin.')) return;
        const res = await api('/api/organizer/signups/' + encodeURIComponent(btn.getAttribute('data-remove-id')) + '/remove', { method: 'POST' });
        if (!res.ok) {
          window.alert((res.data && res.data.error) || 'Could not remove ' + name + ' from the roster. Please try again.');
          return;
        }
        loadRoster();
      });
    });
    $$('[data-delete-id]', body).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const name = btn.getAttribute('data-delete-name') || 'this student';
        const username = btn.getAttribute('data-delete-username') || '';
        if (!window.confirm('Delete the account for ' + name + (username ? ' (@' + username + ')' : '') + ' PERMANENTLY? This removes the account, contest entries, mock purchases, and everything else for this student. The username frees up and they can no longer log in. This cannot be undone.')) return;
        const res = await api('/api/organizer/signups/' + encodeURIComponent(btn.getAttribute('data-delete-id')) + '/delete-account', { method: 'POST' });
        if (!res.ok) {
          window.alert((res.data && res.data.error) || 'Could not delete the account. Please try again.');
          return;
        }
        loadRoster();
      });
    });
  } catch (e) {
    body.innerHTML = '<tr><td colspan="11" class="muted">Could not load the roster.</td></tr>';
  }
}

/* Problems */
function buildProblemSlots() {
  const wrap = $('#problems-slots');
  wrap.innerHTML = '';
  const division = state.orgProblemsDivision;
  const existing = {};
  state.orgProblems.filter((p) => p.division === division).forEach((p) => { existing[p.problemNumber] = p; });
  for (let n = 1; n <= 15; n++) {
    const p = existing[n] || {};
    const slot = document.createElement('div');
    slot.className = 'problem-slot';
    slot.dataset.number = n;
    const opts = (p.options && p.options.length === 4) ? p.options : ['', '', '', ''];
    const correct = p.correctAnswer || '';
    const correctIdx = opts.indexOf(correct);
    slot.innerHTML = '<div class="slot-head"><strong>Question ' + n + '</strong>'
      + '<span class="' + (p.prompt ? 'filled' : 'unfilled') + '">' + (p.prompt ? 'Filled' : 'Empty') + '</span></div>'
      + '<div class="field" style="margin-bottom:0"><label>Prompt</label>'
      + '<textarea class="slot-prompt" placeholder="Question ' + n + ' prompt">' + esc(p.prompt || '') + '</textarea></div>'
      + '<div class="opt-grid">' + opts.map((o, i) =>
        '<div><label class="small muted">Option ' + 'ABCD'[i] + '</label><input type="text" class="slot-opt" data-i="' + i + '" value="' + esc(o) + '" placeholder="Option ' + 'ABCD'[i] + '"></div>').join('') + '</div>'
      + '<div class="correct-row"><label>Correct answer</label>'
      + '<select class="slot-correct"><option value="">Choose</option>'
      + [0, 1, 2, 3].map((i) => '<option value="' + i + '"' + (correctIdx === i ? ' selected' : '') + '>Option ' + 'ABCD'[i] + '</option>').join('')
      + '</select></div>'
      + '<div class="field" style="margin-bottom:0"><label>Figure (optional image path, e.g. /diagrams/set1-q2-grid-5x5.png)</label>'
      + '<input type="text" class="slot-diagram" value="' + esc(p.diagram || '') + '" placeholder="/diagrams/..."></div>';
    wrap.appendChild(slot);
  }
  updateProblemsFilled();
  $$('.slot-prompt, .slot-opt, .slot-correct', wrap).forEach((el) => {
    el.addEventListener('input', updateProblemsFilled);
    el.addEventListener('change', updateProblemsFilled);
  });
}

function updateProblemsFilled() {
  let filled = 0;
  $$('#problems-slots .problem-slot').forEach((slot) => {
    const prompt = $('.slot-prompt', slot).value.trim();
    const opts = $$('.slot-opt', slot).map((i) => i.value.trim());
    const correct = $('.slot-correct', slot).value;
    const isFilled = !!prompt && opts.every(Boolean) && correct !== '';
    if (isFilled) filled += 1;
    const badge = $('.slot-head span', slot);
    badge.textContent = isFilled ? 'Filled' : (prompt ? 'Incomplete' : 'Empty');
    badge.className = isFilled ? 'filled' : 'unfilled';
  });
  $('#problems-filled').textContent = filled + ' of 15 slots filled';
}

async function loadProblems() {
  try {
    const { data } = await api('/api/organizer/problems');
    state.orgProblems = asArray(data, ['problems']);
  } catch (e) { state.orgProblems = []; }
  buildProblemSlots();
}

async function saveProblems() {
  const errBox = $('#problems-error');
  errBox.textContent = '';
  errBox.classList.remove('show');
  const division = state.orgProblemsDivision;
  const problems = [];
  let badSlot = null;
  $$('#problems-slots .problem-slot').forEach((slot) => {
    const n = Number(slot.dataset.number);
    const prompt = $('.slot-prompt', slot).value.trim();
    const opts = $$('.slot-opt', slot).map((i) => i.value.trim());
    const correctSel = $('.slot-correct', slot).value;
    const diagram = ($('.slot-diagram', slot) || { value: '' }).value.trim();
    if (!prompt && opts.every((o) => !o) && correctSel === '') return; // empty slot, skip
    if (!prompt || opts.some((o) => !o) || correctSel === '') { badSlot = badSlot || n; return; }
    problems.push({
      division, problemNumber: n, prompt, options: opts, correctAnswer: opts[Number(correctSel)], diagram,
    });
  });
  if (badSlot != null) {
    errBox.textContent = 'Question ' + badSlot + ' is incomplete. Every saved question needs a prompt, all four options, and a correct answer.';
    errBox.classList.add('show');
    return;
  }
  const btn = $('#problems-save-btn');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const { data } = await api('/api/organizer/problems', {
      method: 'POST',
      body: JSON.stringify({ problems }),
    });
    if (data && data.ok === false) throw new Error(data.error || 'Save failed');
    const divLabel = division === 'division-1' ? 'Division 1' : 'Division 2';
    $('#problems-save-note').textContent = 'Saved ' + problems.length + ' problem' + (problems.length === 1 ? '' : 's') + ' for ' + divLabel + '.';
    await loadProblems();
  } catch (e) {
    errBox.textContent = 'Could not save the problems. Please try again.';
    errBox.classList.add('show');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save problems for this division';
  }
}

/* Integrity */
async function loadCheatLog() {
  const body = $('#cheat-log-body');
  const summary = $('#integrity-summary');
  try {
    const { data } = await api('/api/organizer/cheat-log');
    const rows = asArray(data, ['log', 'entries', 'events', 'cheatLog']);
    const sorted = rows.slice().sort((a, b) => {
      const ta = a.createdAt || a.timestamp || a.time ? new Date(a.createdAt || a.timestamp || a.time).getTime() : 0;
      const tb = b.createdAt || b.timestamp || b.time ? new Date(b.createdAt || b.timestamp || b.time).getTime() : 0;
      return tb - ta;
    });
    // Per-session summary: group by student/session.
    const groups = {};
    sorted.forEach((r) => {
      const key = r.sessionId || r.username || r.studentName || r.studentId || 'unknown';
      if (!groups[key]) groups[key] = { label: r.studentName || r.username || ('Session ' + key), count: 0, types: {} };
      groups[key].count += 1;
      const t = r.type || 'event';
      groups[key].types[t] = (groups[key].types[t] || 0) + 1;
    });
    const groupList = Object.values(groups).sort((a, b) => b.count - a.count);
    summary.innerHTML = '<div class="stat"><div class="stat-num">' + sorted.length + '</div><div class="stat-lbl">Total violations</div></div>'
      + '<div class="stat"><div class="stat-num">' + groupList.length + '</div><div class="stat-lbl">Sessions with violations</div></div>'
      + groupList.slice(0, 6).map((g) =>
        '<div class="stat"><div class="stat-num">' + g.count + '</div><div class="stat-lbl">' + esc(g.label) + ': ' + esc(Object.keys(g.types).map((t) => t + ' ×' + g.types[t]).join(', ')) + '</div></div>').join('');
    if (!sorted.length) {
      body.innerHTML = '<tr><td colspan="5" class="muted">No violations recorded.</td></tr>';
      return;
    }
    body.innerHTML = '';
    sorted.forEach((r) => {
      const when = r.createdAt || r.timestamp || r.time;
      const tr = document.createElement('tr');
      tr.innerHTML = '<td>' + esc(when ? new Date(when).toLocaleString('en-US') : 'Unknown') + '</td>'
        + '<td>' + esc(r.studentName || r.username || r.studentId || 'Unknown') + '</td>'
        + '<td>' + esc(r.grade != null ? r.grade : 'Unknown') + '</td>'
        + '<td>' + esc(r.type || '') + '</td>'
        + '<td>' + esc(r.detail || '') + '</td>';
      body.appendChild(tr);
    });
  } catch (e) {
    body.innerHTML = '<tr><td colspan="5" class="muted">Could not load the integrity log.</td></tr>';
  }
}

/* Standings */
async function loadStandings() {
  const wrap = $('#standings-body');
  try {
    const { data } = await api('/api/organizer/standings');
    let divisions = [];
    if (data && Array.isArray(data.divisions)) {
      divisions = data.divisions;
    } else if (data && typeof data === 'object' && !Array.isArray(data)) {
      // Legacy shape: byGrade map or a flat standings list.
      const map = data.byGrade || data.standingsByGrade || data.standings || null;
      const byGrade = {};
      if (map && typeof map === 'object' && !Array.isArray(map)) {
        Object.assign(byGrade, map);
      } else if (Array.isArray(map)) {
        map.forEach((r) => { (byGrade[r.grade] = byGrade[r.grade] || []).push(r); });
      }
      divisions = Object.keys(byGrade).map(Number).sort((a, b) => a - b).map((g) => ({
        division: g <= 5 ? 'division-1' : 'division-2',
        grades: g <= 5 ? [3, 4, 5] : [6, 7, 8],
        label: g <= 5 ? 'Division 1' : 'Division 2',
        entries: byGrade[g],
      }));
    } else if (Array.isArray(data)) {
      const byGrade = {};
      data.forEach((r) => { (byGrade[r.grade] = byGrade[r.grade] || []).push(r); });
      divisions = Object.keys(byGrade).map(Number).sort((a, b) => a - b).map((g) => ({
        division: g <= 5 ? 'division-1' : 'division-2',
        grades: g <= 5 ? [3, 4, 5] : [6, 7, 8],
        label: g <= 5 ? 'Division 1' : 'Division 2',
        entries: byGrade[g],
      }));
    }
    divisions = divisions.filter((d) => d.entries && d.entries.length);
    if (!divisions.length) {
      wrap.innerHTML = '<p class="muted">No results yet, standings appear after the contest.</p>';
      return;
    }
    wrap.innerHTML = '';
    divisions.forEach((div) => {
      const rows = (div.entries || []).slice().sort((a, b) => {
        if ((b.score || 0) !== (a.score || 0)) return (b.score || 0) - (a.score || 0);
        return (a.elapsedSeconds || a.timeSeconds || 0) - (b.elapsedSeconds || b.timeSeconds || 0);
      });
      const h = document.createElement('h3');
      const gradesText = div.grades ? ': Grades ' + div.grades[0] + ' to ' + div.grades[div.grades.length - 1] : '';
      h.textContent = (div.label || div.division) + gradesText;
      h.style.margin = '18px 0 10px';
      wrap.appendChild(h);
      const scroll = document.createElement('div');
      scroll.className = 'table-scroll';
      scroll.innerHTML = '<table><thead><tr><th>Place</th><th>Name</th><th>Score</th><th>Submission time</th><th>Prizes</th><th>Certificate</th></tr></thead><tbody>'
        + rows.map((r, i) => {
          const dq = !!(r.prizeDisqualified || r.disqualified);
          const secs = r.elapsedSeconds != null ? r.elapsedSeconds : (r.timeSeconds != null ? r.timeSeconds : (r.submissionTimeSeconds || 0));
          return '<tr><td>' + esc(r.place || r.rank || (i + 1)) + '</td>'
            + '<td>' + esc(r.studentName || r.name || r.username || '') + (r.school ? '<br><span class="muted small">' + esc(r.school) + '</span>' : '') + '</td>'
            + '<td>' + esc(r.score != null ? r.score : 'Not scored') + ' / ' + esc(r.total || 15) + '</td>'
            + '<td>' + esc(fmtMMSS(secs)) + '</td>'
            + '<td>' + (dq ? '<span class="flag-noprizes">NO PRIZES</span>' : '<span class="flag-ok">Eligible</span>') + '</td>'
            + '<td>' + (r.signupId ? '<button type="button" class="btn dark small" data-cert-id="' + esc(r.signupId) + '">Certificate</button>' : 'Not available') + '</td></tr>';
        }).join('') + '</tbody></table>';
      wrap.appendChild(scroll);
      $$('[data-cert-id]', scroll).forEach((btn) => {
        btn.addEventListener('click', () => {
          window.open('/certificate.html?signup=' + encodeURIComponent(btn.getAttribute('data-cert-id')), '_blank');
        });
      });
    });
  } catch (e) {
    wrap.innerHTML = '<p class="muted">Could not load standings.</p>';
  }
}

/* Review & publish results */
async function loadResults() {
  const wrap = $('#results-body');
  try {
    const { data } = await api('/api/organizer/results');
    if (!data || !data.ok) {
      wrap.innerHTML = '<p class="muted">Could not load results.</p>';
      return;
    }
    const divisions = data.divisions || [];
    const published = !!data.published;
    const medal = { 1: 'Gold', 2: 'Silver', 3: 'Bronze' };
    let html = '';
    if (published) {
      html += '<p class="notice lime"><strong>Results published.</strong> The gold, silver and bronze certificates are now visible on those students\u2019 results pages.</p>';
    } else {
      html += '<p class="muted">Check the top 3 in each division below. Until you publish, every student sees only a participation certificate, no one sees a gold, silver or bronze certificate, and no one is told they are in the top 3. Publish only after the contest has ended and every student has finished. Top-3 certificates also need grade proof: mark each top-3 student grade-verified below (proof = a teacher email, or a report card / school ID sent by the parent) before publishing, the publish step refuses until all top-3 students are verified.</p>';
    }
    const anyEntries = divisions.some((d) => (d.submittedEligible || 0) > 0);
    if (!anyEntries) {
      html += '<p class="muted">No results yet, the top 3 will appear here after students submit their tests.</p>';
      wrap.innerHTML = html;
      return;
    }
    divisions.forEach((div) => {
      const gradesText = div.grades ? ': Grades ' + div.grades[0] + ' to ' + div.grades[div.grades.length - 1] : '';
      html += '<h3 style="margin:18px 0 10px">' + esc((div.label || div.division) + gradesText) + '</h3>';
      const top3 = div.top3 || [];
      if (!top3.length) {
        html += '<p class="muted">No prize-eligible submissions in this division yet.</p>';
        return;
      }
      html += '<div class="table-scroll"><table><thead><tr><th>Place</th><th>Certificate</th><th>Name</th><th>Score</th><th>Submission time</th><th>Grade proof</th></tr></thead><tbody>'
        + top3.map((r) => '<tr><td>' + esc(r.place) + '</td>'
          + '<td>' + esc(medal[r.place] || 'None') + '</td>'
          + '<td>' + esc(r.studentName || r.username || '') + '</td>'
          + '<td>' + esc(r.score != null ? r.score : 'Not scored') + ' / ' + esc(r.total || 15) + '</td>'
          + '<td>' + esc(fmtMMSS(r.elapsedSeconds || 0)) + '</td>'
          + '<td>' + (r.gradeVerified ? '<span class="flag-ok">Grade verified</span>' + (r.proofNote ? ': ' + esc(r.proofNote) : '') : '<button type="button" class="btn dark small" data-verify-id="' + esc(r.signupId) + '">Mark grade-verified</button>') + (r.auditFlagged ? ' <span class="flag-noprizes">Audit flagged</span>' : '') + '</td></tr>').join('')
        + '</tbody></table></div>';
    });
    html += '<p class="muted small">Students marked NO PRIZES in the Standings tab (tab switch / focus loss) can never receive a gold, silver or bronze certificate, they are not listed above.</p>';
    if (!published) {
      html += '<button type="button" class="btn" id="publish-results-btn">Publish results</button> <span class="muted small" id="publish-results-note"></span>';
    }
    wrap.innerHTML = html;
    $$('[data-verify-id]', wrap).forEach((vBtn) => {
      vBtn.addEventListener('click', async () => {
        const note = window.prompt('Grade proof seen. What was it? (teacher email, report card, school ID)', '');
        if (note === null) return; // cancelled
        vBtn.disabled = true;
        try {
          const { data: r } = await api('/api/organizer/verify-grade', {
            method: 'POST',
            body: JSON.stringify({ userId: Number(vBtn.getAttribute('data-verify-id')), verified: true, note: note || '' }),
          });
          if (r && r.ok) loadResults();
          else vBtn.disabled = false;
        } catch (e) {
          vBtn.disabled = false;
        }
      });
    });
    const btn = $('#publish-results-btn');
    if (btn) {
      btn.addEventListener('click', async () => {
        const lines = divisions.map((div) => {
          const top3 = div.top3 || [];
          return (div.label || div.division) + ': ' + (top3.length
            ? top3.map((r) => (medal[r.place] || r.place) + ': ' + (r.studentName || r.username) + ' (' + r.score + '/15)').join(', ')
            : 'no top 3 yet');
        }).join('\n');
        if (!window.confirm('Publish the results for this contest?\n\n' + lines + '\n\nThe gold, silver and bronze certificates will appear on those students\u2019 results pages.')) return;
        btn.disabled = true;
        const note = $('#publish-results-note');
        try {
          const { data: r } = await api('/api/organizer/publish-results', { method: 'POST', body: JSON.stringify({}) });
          if (r && r.ok) {
            loadResults();
            loadStandings();
          } else {
            if (note) note.textContent = (r && r.error) || 'Could not publish. Please try again.';
            btn.disabled = false;
          }
        } catch (e) {
          if (note) note.textContent = 'Could not publish. Please try again.';
          btn.disabled = false;
        }
      });
    }
  } catch (e) {
    wrap.innerHTML = '<p class="muted">Could not load results.</p>';
  }
}

/* Organizer settings */
function loadOrgSettings() {
  if (state.settings) {
    $('#settings-current-date').textContent = fmtLong(state.settings.contestDate);
    $('#settings-next-date').textContent = state.settings.followingContestDate ? fmtLong(state.settings.followingContestDate) : 'Not set';
    $('#announcement-input').value = state.settings.announcement || '';
  }
}

async function saveAnnouncement() {
  const errBox = $('#announcement-error');
  errBox.textContent = '';
  errBox.classList.remove('show');
  const announcement = $('#announcement-input').value.trim();
  try {
    const { data } = await api('/api/organizer/announcement', {
      method: 'POST',
      body: JSON.stringify({ announcement }),
    });
    if (data && data.ok === false) throw new Error(data.error || 'Save failed');
    $('#announcement-saved').textContent = 'Announcement saved.';
    await loadSettings();
  } catch (e) {
    errBox.textContent = 'Could not save the announcement. Please try again.';
    errBox.classList.add('show');
  }
}

async function handleReset() {
  if (!window.confirm('Start the next contest now? This wipes the problems, roster, sessions and integrity log, and rolls the site over to the next contest date. Student accounts and mock test purchases are kept. This cannot be undone.')) return;
  try {
    await api('/api/organizer/reset', { method: 'POST', body: JSON.stringify({}) });
    await loadSettings();
    loadOrganizerAll();
    window.alert('The site has rolled over to the next contest.');
  } catch (e) {
    window.alert('Reset failed. Please try again.');
  }
}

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
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = group.classList.contains('open');
      closeNavMenus();
      if (!wasOpen) {
        group.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.nav-group')) closeNavMenus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeNavMenus();
  });

  // Collapsible landing sections: the heading row toggles, the button
  // is the accessible control and shows the state.
  $$('#view-landing section.block').forEach((section) => {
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
function init() {
  initSiteNav();
  // Registration draft
  restoreDraft();
  ['reg-name', 'reg-parent-email', 'reg-birthdate', 'reg-school', 'reg-country', 'reg-state', 'reg-username'].forEach((id) => {
    document.getElementById(id).addEventListener('input', saveDraft);
  });
  $$('input[name="grade"]').forEach((r) => r.addEventListener('change', saveDraft));
  $('#register-form').addEventListener('submit', handleRegisterSubmit);
  $('#goto-portal-btn').addEventListener('click', () => {
    document.getElementById('portal').scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => $('#portal-username').focus(), 600);
  });

  // Portal
  $('#portal-login-form').addEventListener('submit', handlePortalLogin);
  $('#forgot-username-link').addEventListener('click', (e) => { e.preventDefault(); showForgot('username'); });
  $('#forgot-password-link').addEventListener('click', (e) => { e.preventDefault(); showForgot('password'); });
  $('#forgot-submit').addEventListener('click', handleForgotSubmit);
  $('#register-contest-btn').addEventListener('click', handleRegisterContest);
  $('#resend-confirm-btn').addEventListener('click', handleResendConfirm);
  $('#portal-logout').addEventListener('click', handlePortalLogout);
  $('#rules-agree').addEventListener('change', updateStartButton);
  $('#start-test-btn').addEventListener('click', handleStartTest);
  $('#prev-q-btn').addEventListener('click', () => {
    if (state.testIndex > 0) { state.testIndex -= 1; renderQuestion(); }
  });
  $('#next-q-btn').addEventListener('click', () => {
    if (state.test && state.testIndex < state.test.problems.length - 1) { state.testIndex += 1; renderQuestion(); }
  });
  $('#submit-test-btn').addEventListener('click', () => {
    $('#submit-confirm').classList.remove('hidden');
    $('#submit-test-btn').classList.add('hidden');
  });
  $('#cancel-submit-btn').addEventListener('click', () => {
    $('#submit-confirm').classList.add('hidden');
    $('#submit-test-btn').classList.remove('hidden');
  });
  $('#confirm-submit-btn').addEventListener('click', () => submitTest(false));

  // Mock tests
  $('#mock-prev-q-btn').addEventListener('click', () => {
    if (state.mockTestIndex > 0) { state.mockTestIndex -= 1; renderMockQuestion(); }
  });
  $('#mock-next-q-btn').addEventListener('click', () => {
    if (state.mockTest && state.mockTestIndex < state.mockTest.problems.length - 1) { state.mockTestIndex += 1; renderMockQuestion(); }
  });
  $('#mock-submit-test-btn').addEventListener('click', () => {
    $('#mock-submit-confirm').classList.remove('hidden');
    $('#mock-submit-test-btn').classList.add('hidden');
  });
  $('#mock-cancel-submit-btn').addEventListener('click', () => {
    $('#mock-submit-confirm').classList.add('hidden');
    $('#mock-submit-test-btn').classList.remove('hidden');
  });
  $('#mock-confirm-submit-btn').addEventListener('click', () => submitMockTest(false));
  $('#mock-back-btn').addEventListener('click', () => { portalShowRules(); loadMyMocks(); });
  $('#mock-retake-btn').addEventListener('click', () => {
    if (state.mockTest) startMockTest(state.mockTest.mockTestId);
  });

  // Organizer trigger (footer wordmark)
  $('#primi-trigger').addEventListener('click', openOrganizer);
  $('#org-login-cancel').addEventListener('click', () => showView('landing'));
  $('#org-login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errBox = $('#org-login-error');
    errBox.textContent = '';
    errBox.classList.remove('show');
    const password = $('#org-password').value;
    const { data } = await api('/api/organizer/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    if (data && data.ok) {
      orgAuthed = true;
      $('#org-password').value = '';
      showView('organizer');
      loadOrganizerAll();
    } else {
      errBox.textContent = 'Incorrect organizer password.';
      errBox.classList.add('show');
      $('#org-password').focus();
    }
  });
  $('#org-logout-btn').addEventListener('click', async () => {
    try { await api('/api/organizer/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    orgAuthed = false;
    showView('landing');
  });
  $$('.tab-btn').forEach((b) => b.addEventListener('click', () => switchOrgTab(b.dataset.tab)));
  $('#problems-grade').addEventListener('change', (e) => {
    state.orgProblemsDivision = e.target.value;
    buildProblemSlots();
  });
  $('#problems-save-btn').addEventListener('click', saveProblems);
  $('#announcement-save-btn').addEventListener('click', saveAnnouncement);
  $('#reset-btn').addEventListener('click', handleReset);

  // Initial data
  loadSettings();
  loadPublicStandings();
  loadMockShop();
  loadShop();
  restorePortalSession();
}

document.addEventListener('DOMContentLoaded', init);
