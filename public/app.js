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
  mockTest: null,      // { mockTestId, title, problems, endsAt, answers }
  mockTestIndex: 0,
  mockTimerId: null,
  mockSubmitted: false,
  orgProblems: [],
  orgProblemsDivision: 'division-1',
  scratchUpload: null,
  scratchUploadTimerId: null,
  scratchUploadSignature: '',
};

/* ---------- Features 1, 2, 4: autosave, flags, server clock ---------- */
const TEST_BACKUP_KEY = 'ptm-test-backup';
const SAVE_BACKOFF_MS = [1000, 3000, 10000];
const saveState = {
  contest: { timer: null, attempt: 0, pending: false, seq: 0 },
  mock: { timer: null, attempt: 0, pending: false, seq: 0 },
};


/* ---------- Scoring, choices, watermark, timing, and uploads ---------- */
function choiceLabel(index) {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

function formatPoints(score) {
  const n = Number(score);
  return (isFinite(n) ? n : 0).toFixed(2);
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
  return '<p>Each question has five choices, A to E. Your score is in points out of 15.</p>'
    + '<div class="score-strategy-points">'
    + '<div class="score-strategy-point"><strong>+1</strong>Correct</div>'
    + '<div class="score-strategy-point"><strong>-0.50</strong>Wrong</div>'
    + '<div class="score-strategy-point"><strong>+0.25</strong>Blank</div>'
    + '</div>'
    + '<p>If your chance of being correct is <strong>p</strong>, answering has expected value '
    + '<strong>p(+1) + (1 - p)(-0.50) = 1.5p - 0.50</strong>. Leaving it blank is worth exactly '
    + '<strong>+0.25</strong>. So answering beats blank only when <strong>1.5p - 0.50 &gt; 0.25</strong>, '
    + 'which means <strong>p &gt; 50%</strong>. At exactly <strong>50%</strong>, answering and blank both have '
    + 'expected value <strong>+0.25</strong>, so they are equal. Below 50%, blank is better.</p>'
    + '<p>A pure random guess among all 5 choices has expected value '
    + '<strong>(1/5)(+1) + (4/5)(-0.50) = -0.20</strong>, which is much worse than the '
    + '<strong>+0.25</strong> for blank. Eliminating choices helps, but not enough until you are better than 50% sure:</p>'
    + '<div class="score-table-wrap"><table class="score-table"><thead><tr>'
    + '<th>Choices left</th><th>Random chance</th><th>Guess expected value</th><th>Best choice</th>'
    + '</tr></thead><tbody>'
    + '<tr><td>5</td><td>1/5, 20%</td><td>-0.20</td><td>Leave blank (+0.25)</td></tr>'
    + '<tr><td>4</td><td>1/4, 25%</td><td>-0.125</td><td>Leave blank (+0.25)</td></tr>'
    + '<tr><td>3</td><td>1/3, about 33.3%</td><td>0</td><td>Leave blank (+0.25)</td></tr>'
    + '<tr><td>2</td><td>1/2, 50%</td><td>+0.25</td><td>Equal to blank</td></tr>'
    + '<tr><td>1</td><td>100%</td><td>+1</td><td>Answer it</td></tr>'
    + '</tbody></table></div>'
    + '<p>Getting down to two equally likely choices only ties blank. Answer when your best choice is more likely than not to be correct. '
    + 'Use <strong>Clear Selection (Leave Blank)</strong> to remove an answer and take the +0.25 blank points instead.</p>';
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
        sessionId: state.mockTest.sessionId, answers: state.mockTest.answers,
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
    clearTestBackup(kind, isMock ? t.mockTestId : null);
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
  attemptSave(kind, s.seq);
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
    else showResult({ score: res.data.score, total: res.data.total || 15, elapsedSeconds: res.data.elapsedSeconds, prizeDisqualified: res.data.prizeDisqualified, report: res.data.report, counts: res.data.counts, correctCount: res.data.correctCount, wrongCount: res.data.wrongCount, blankCount: res.data.blankCount, scratchUpload: res.data.scratchUpload });
    return;
  }
  if (res && res.ok && res.data && res.data.ok) {
    if (res.data.serverNow) syncClock(res.data.serverNow);
    s.pending = false;
    s.attempt = 0;
    setAutosaveNote(kind, 'saved');
    clearTestBackup(kind, isMock ? t.mockTestId : null);
    return;
  }
  // Retry on network failure or a 5xx; a 4xx means there is no test in
  // progress, so stop instead of looping.
  if (res && res.status && res.status < 500) {
    s.pending = false;
    setAutosaveNote(kind, 'offline');
    return;
  }
  const delay = SAVE_BACKOFF_MS[Math.min(s.attempt, SAVE_BACKOFF_MS.length - 1)];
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
   test exists. Never auto-starts. Clicking calls the existing /start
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
        const entry = { id: key.slice('ptm-mock-backup-'.length), savedAt: parsed.savedAt || '', sessionId: parsed.sessionId };
        if (!best || String(entry.savedAt) > String(best.savedAt)) best = entry;
      }
    }
  } catch (e) { return null; }
  return best;
}
function mockTitleFor(id) {
  const found = (state.myMocks || []).find((t) => String(t.id) === String(id));
  return found ? found.title : '';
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
async function handleResumeTest() {
  const btn = $('#resume-test-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Resuming…'; }
  try {
    const { data } = await api('/api/test/start', { method: 'POST', body: JSON.stringify({}) });
    if (data && data.submitted) {
      showResult({ score: data.score, total: data.total || 15, elapsedSeconds: data.elapsedSeconds, prizeDisqualified: data.prizeDisqualified, report: data.report, counts: data.counts, correctCount: data.correctCount, wrongCount: data.wrongCount, blankCount: data.blankCount, scratchUpload: data.scratchUpload });
      return;
    }
    if (data && data.problems && data.problems.length) { beginTest(data); return; }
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
  startMockTest(backup.id);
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
  if (topChip) topChip.textContent = 'Next contest · ' + fmtLong(data.contestDate);
  const regHeading = $('#register-heading');
  if (regHeading) regHeading.textContent = 'Register for ' + fmtLong(data.contestDate);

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
      note.textContent = 'Contest day: you may start between 2:00 PM and 4:00 PM CT';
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
    note.textContent = 'until the next contest · ' + fmtLong(state.settings.contestDate) + ' · start between 2:00 PM and 4:00 PM CT';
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
  if (!notice) return;
  if (!state.settings) return;
  const open = !!state.settings.testOpen;
  if (open) {
    notice.classList.add('hidden');
    return;
  }
  notice.innerHTML = '<strong>The contest is on ' + esc(fmtLong(state.settings.contestDate)) + '.</strong> '
    + 'You may start between 2:00 PM and 4:00 PM CT on contest day. Sign in early, finish the pretest checklist, and test your scratch paper upload before the start window opens.';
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
  const open = !!(state.settings && state.settings.testOpen);
  const registered = !!(state.portalStudent && state.portalStudent.registeredForContest);
  const confirmed = !!(state.portalStudent && state.portalStudent.parentEmailConfirmed);
  btn.disabled = !(agreed && open && registered && confirmed);
  btn.textContent = !registered ? 'Register for this contest first'
    : !confirmed ? 'Start test (waiting for parent email confirmation)'
    : !agreed ? 'Complete the pretest checklist to start'
    : open ? 'Start test' : 'Start test (start window is 2:00 PM to 4:00 PM CT)';
}

function showResult(result) {
  result = result || {};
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
  const total = result.total || 15;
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
      + '<p class="muted small">A flag means the test noticed a tab switch, focus loss, copy, paste, or DevTools attempt. A flag does not take away prizes by itself. The organizer reviews every flag by hand, and you can appeal one here.</p>'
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
  if (test && (test.status === 'submitted' || test.status === 'complete' || test.score != null)) {
    showResult({ score: test.score, total: test.total || 15, elapsedSeconds: test.elapsedSeconds, prizeDisqualified: test.prizeDisqualified, report: test.report, counts: test.counts, correctCount: test.correctCount, wrongCount: test.wrongCount, blankCount: test.blankCount, scratchUpload: scratchUpload !== undefined ? scratchUpload : test.scratchUpload });
    return;
  }
  if (test && test.prizeDisqualified) state.disqualified = true;
  portalShowRules();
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
        errBox.textContent = 'Your parent has not confirmed their email yet. Ask them to click the confirmation link we emailed them (or resend it from above).';
      } else if (data.error === 'locked') {
        errBox.textContent = 'The test is locked. On ' + fmtLong(data.contestDate || (state.settings && state.settings.contestDate)) + ', you may start between 2:00 PM and 4:00 PM CT.';
      } else {
        errBox.textContent = 'The test could not be started. Please try again.';
      }
      errBox.classList.add('show');
      btn.disabled = false;
      updateStartButton();
      return;
    }
    if (data.submitted) {
      showResult({ score: data.score, total: data.total || 15, elapsedSeconds: data.elapsedSeconds, prizeDisqualified: data.prizeDisqualified, report: data.report, counts: data.counts, correctCount: data.correctCount, wrongCount: data.wrongCount, blankCount: data.blankCount, scratchUpload: data.scratchUpload });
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
  const backup = readTestBackup('contest');
  const sameSession = !!(backup && backup.sessionId === data.sessionId);
  state.test = {
    sessionId: data.sessionId,
    problems: data.problems.slice().sort((a, b) => a.number - b.number),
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
  $('#portal-test').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  $('#q-prompt').textContent = p.prompt;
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
    b.innerHTML = '<span class="opt-key">' + choiceLabel(i) + '</span>' + esc(opt);
    b.addEventListener('click', () => selectOption(p, opt));
    box.appendChild(b);
  });
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn ghost small clear-selection-btn';
  clearBtn.textContent = 'Clear Selection (Leave Blank)';
  clearBtn.addEventListener('click', () => clearOption(p));
  box.appendChild(clearBtn);
  const blankNote = document.createElement('p');
  blankNote.className = 'blank-answer-note';
  blankNote.textContent = state.test.answers[p.id] == null
    ? 'This question is blank right now, worth +0.25 points.'
    : 'Clearing this selection leaves the question blank for +0.25 points.';
  box.appendChild(blankNote);
  $('#prev-q-btn').disabled = state.testIndex === 0;
  $('#next-q-btn').disabled = state.testIndex === state.test.problems.length - 1;
  updateNavState();
  updateFlagButton('contest');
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
      total: data.total || 15,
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
  const buyLabel = vm ? 'Buy ' + vm + ' set: ' + price : 'Buy: ' + price;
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
  const divLabel = t.division === 'division-1' ? 'Division 1 · Grades 4 to 6' : t.division === 'division-2' ? 'Division 2 · Grades 7 to 8' : '';
  const expiry = ownedCurrent ? mockExpiryText(t, bundleExpiries) : '';
  return '<div class="div-tile mock-card"><span class="grade-tag">Mock test</span><h3>' + esc(t.title) + '</h3>'
    + '<div class="mock-meta">15 problems · 30 minutes · Hints + topics included' + (divLabel ? ' · ' + esc(divLabel) : '') + (expiry ? ' · <span class="mock-expiry">' + esc(expiry) + '</span>' : '') + '</div>'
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
  const buyLabel = vm ? 'Buy ' + vm + ' bundle: ' + price : 'Buy bundle: ' + price;
  const olderNote = (!ownedCurrent && bundle.olderVersion)
    ? olderVersionNote(bundle.olderVersion, bundle.bundleExpiresAt || bundle.expiresAt, true) : '';
  let action = '';
  if (ownedCurrent) {
    const exp = bundle.bundleExpiresAt || bundle.expiresAt;
    action = '<span class="mock-meta">You own all ' + (bundle.testCount || 10) + ' mock tests in this bundle.' + (exp ? ' <span class="mock-expiry">Bundle access until ' + esc(fmtAccessDate(exp)) + '</span>' : '') + '</span>';
  } else if (!loggedIn) {
    action = '<button type="button" class="btn ghost small" data-mock-signin="1">Sign in to buy</button>';
  } else if (!bundle.paymentReady) {
    action = '<button type="button" class="btn dark small" disabled>Payment setup coming soon</button>';
  } else {
    action = '<button type="button" class="btn small" data-mock-buy="' + esc(bundle.id) + '">' + esc(buyLabel) + '</button>';
  }
  return '<div class="div-tile mock-card"><span class="grade-tag">Best value</span><h3>' + esc(bundle.title) + '</h3>'
    + '<div class="mock-meta">All ' + (bundle.testCount || 10) + ' mock tests' + ' in this division' + ' · 15 problems · 30 minutes each</div>'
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

async function handleReportBuy(reportKey, btn) {
  var note = btn.parentElement ? btn.parentElement.querySelector('.report-note') : null;
  btn.disabled = true;
  var old = btn.textContent;
  btn.textContent = 'Opening checkout…';
  try {
    var r = await api('/api/score-report/buy', { method: 'POST', body: JSON.stringify({ reportKey: reportKey }) });
    var data = r.data || {};
    if (data && data.owned) { window.location.href = '/score-report.html?report=' + encodeURIComponent(reportKey); return; }
    if (data && data.redirectUrl) { window.location.href = data.redirectUrl; return; }
    if (note) { note.textContent = (data && data.error) || 'Payment setup is coming soon, score reports are not open yet. Check back shortly.'; note.classList.remove('hidden'); }
  } catch (e) {
    if (note) { note.textContent = 'Could not reach the server. Please try again.'; note.classList.remove('hidden'); }
  } finally {
    btn.disabled = false;
    btn.textContent = old;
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
    return '<div class="report-offer soon"><strong>Detailed score report: $4.99</strong>'
      + '<p>Topic-by-topic strengths and weak spots, what caused each miss, and a 2-week practice plan, built from your answers. Payment setup is coming soon, check back shortly.</p></div>';
  }
  return '<div class="report-offer"><strong>Get your detailed score report: $4.99</strong>'
    + '<p>Topic-by-topic strengths and weak spots, what caused each miss, and a 2-week practice plan, built from your answers. One report covers this test only.</p>'
    + '<button type="button" class="btn" data-report-buy="' + esc(offer.reportKey) + '">Get your detailed score report: $4.99</button>'
    + '<p class="report-note hidden"></p></div>';
}

function renderReportOffer(wrap, offer) {
  if (!wrap) return;
  wrap.innerHTML = reportOfferHtml(offer);
  var btn = wrap.querySelector('[data-report-buy]');
  if (btn) btn.addEventListener('click', function () { handleReportBuy(btn.getAttribute('data-report-buy'), btn); });
}

/* ---------- shop (paid PDFs: drill packs) ---------- */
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
    $$('[data-shop-signin]', grid).forEach((btn) => btn.addEventListener('click', goToSignIn));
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
      const last = t.lastScore != null ? ('Last score: <strong>' + formatPoints(t.lastScore) + ' points / 15</strong>') : 'Not taken yet';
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
              return '<li class="attempt-row"><span>' + esc(when) + ' · <strong>' + formatPoints(a.score) + ' points / 15</strong> · ' + fmtMMSS(a.elapsedSeconds || 0) + '</span>' + reviewBtn + reportBtn + '<div class="attempt-review" hidden></div></li>';
            }).join('')
          + '</ul></details>'
        : '';
      row.innerHTML = '<div><strong>' + esc(t.title) + '</strong><div class="muted small">' + last + ' · ' + t.attempts + ' attempt' + (t.attempts === 1 ? '' : 's') + (vLabel ? ' · ' + vLabel : '') + (expiry ? ' · <span class="mock-expiry">' + esc(expiry) + '</span>' : '') + '</div>' + histHtml + '</div>'
        + '<button type="button" class="btn small" data-mock-start="' + esc(t.id) + '">' + (t.attempts ? 'Retake' : 'Take test') + '</button>';
      list.appendChild(row);
    });
    $$('[data-mock-start]', list).forEach((btn) => btn.addEventListener('click', () => startMockTest(btn.getAttribute('data-mock-start'))));
    $$('.attempt-review-btn', list).forEach((btn) => btn.addEventListener('click', () => toggleAttemptReview(btn)));
    $$('[data-report-buy]', list).forEach((btn) => btn.addEventListener('click', () => handleReportBuy(btn.getAttribute('data-report-buy'), btn)));
  } catch (e) {
    list.innerHTML = '<p class="muted">Could not load your mock tests.</p>';
  }
  updateResumeButtons();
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

function reviewItemHtml(r) {
  // The result page sends a correct flag; the past-attempt endpoint sends
  // only yourAnswer and correctAnswer, so derive it when the flag is absent.
  const isCorrect = r.correct != null ? !!r.correct : (r.yourAnswer != null && r.yourAnswer === r.correctAnswer);
  const verdict = isCorrect ? 'Correct' : (r.yourAnswer == null ? 'Blank (+0.25 points)' : 'Incorrect');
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
    return '<div class="' + optCls + '"><span class="opt-key">' + choiceLabel(i) + '</span>' + esc(o) + tag + '</div>';
  }).join('');
  const topicTag = r.topic ? ' <span class="review-tag q-topic-tag">' + esc(r.topic) + '</span>' : '';
  // The student's own scratch work for this question, saved during
  // the test. Only shown when the student drew something.
  const scratchHtml = r.scratch
    ? '<div class="review-scratch"><strong>Your scratch work:</strong><img src="' + esc(r.scratch) + '" alt="Your scratch work for Question ' + esc(r.number) + '"></div>'
    : '';
  return '<div class="' + cls + '"><div class="review-head"><strong>Question ' + esc(r.number) + '</strong>' + topicTag + ' <span class="review-verdict">' + verdict + missedTag + '</span></div>'
    + '<div class="review-prompt">' + esc(r.prompt) + '</div>'
    + (r.diagram ? '<div class="q-diagram"><img src="' + esc(r.diagram) + '" alt="Figure for this question"></div>' : '')
    + optsHtml
    + (r.working ? '<div class="review-working"><strong>How it works:</strong> ' + esc(r.working) + '</div>' : '')
    + workingDiagramHtml(r.workingDiagram)
    + (r.hint ? '<div class="review-hint"><strong>Hint:</strong> ' + esc(r.hint) + '</div>' : '')
    + scratchHtml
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
      + (attempt.score != null ? ' · Score <strong>' + formatPoints(attempt.score) + ' points / 15</strong>' : '')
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

async function startMockTest(id, opts) {
  if (!state.portalStudent) {
    goToSignIn();
    return;
  }
  /* Mock cards also render on the Shop and Mock Tests pages, which have
     no test-taking markup. Send owned-test clicks to the portal, where
     the test actually runs. */
  if (!document.getElementById('portal-mock-test')) {
    window.location.href = '/portal.html';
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
    beginMockTest(data, opts);
  } catch (e) {
    window.alert('Could not reach the server. Please try again.');
  }
}

function beginMockTest(data, opts) {
  const backup = readTestBackup('mock', data.mockTestId);
  const sameSession = !!(backup && backup.sessionId === data.sessionId);
  state.mockTest = {
    mockTestId: data.mockTestId,
    sessionId: data.sessionId,
    title: data.title,
    problems: data.problems.slice().sort((a, b) => a.number - b.number),
    endsAt: data.endsAt ? new Date(data.endsAt).getTime() : Date.now() + (data.remainingSeconds || 1800) * 1000,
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
  $('#portal-mock-test').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function startMockTimer() {
  stopMockTimer();
  function tick() {
    if (!state.mockTest || state.mockSubmitted) return;
    const remaining = remainingSeconds(state.mockTest.endsAt);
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
  els.hint.innerHTML = '<strong>Hint:</strong> ' + esc(p.hint);
  els.hint.hidden = !shown;
}

function renderMockQuestion() {
  const p = state.mockTest.problems[state.mockTestIndex];
  if (!p) return;
  noteProblemView('mock', p);
  // Swap the visible scratch pad to this question's own pad.
  scratchSwitchTo('mock');
  $('#mock-q-num').textContent = 'Question ' + p.number + ' of ' + state.mockTest.problems.length;
  $('#mock-q-prompt').textContent = p.prompt;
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
    b.innerHTML = '<span class="opt-key">' + choiceLabel(i) + '</span>' + esc(opt);
    b.addEventListener('click', () => selectMockOption(p, opt));
    box.appendChild(b);
  });
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn ghost small clear-selection-btn';
  clearBtn.textContent = 'Clear Selection (Leave Blank)';
  clearBtn.addEventListener('click', () => clearMockOption(p));
  box.appendChild(clearBtn);
  const blankNote = document.createElement('p');
  blankNote.className = 'blank-answer-note';
  blankNote.textContent = state.mockTest.answers[p.id] == null
    ? 'This question is blank right now, worth +0.25 points.'
    : 'Clearing this selection leaves the question blank for +0.25 points.';
  box.appendChild(blankNote);
  $('#mock-prev-q-btn').disabled = state.mockTestIndex === 0;
  $('#mock-next-q-btn').disabled = state.mockTestIndex === state.mockTest.problems.length - 1;
  updateMockNavState();
  syncMockHintEls();
  updateFlagButton('mock');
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
    + '</span><small> points / ' + esc(data.total || 15) + '</small>';
  renderResultCounts('mock-result-counts', data);
  $('#mock-result-time').textContent = fmtMMSS(data.elapsedSeconds || 0);
  $('#mock-result-attempts').textContent = data.attempts != null ? data.attempts : '0';
  renderReportOffer($('#mock-result-report'), data.report);
  const review = $('#mock-review');
  review.innerHTML = (data.review || []).map(reviewItemHtml).join('');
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
    wrap.innerHTML = '<p class="muted">Only the top 3 in each division are shown.</p>';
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
          + '<td>' + esc(r.score != null ? formatPoints(r.score) + ' points' : 'Not scored') + ' / 15</td></tr>').join('')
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
            btn.textContent = data.paymentReady ? 'Sponsor for $25' : 'Coming soon';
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
  if (title) title.textContent = 'Sponsor ' + division.label + ' Problem ' + problem.problemNumber + ' for $25';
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
  if (submit) submit.disabled = true;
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
    if (!data || !data.ok || !data.redirectUrl) {
      showError((data && data.error) || 'Could not start that sponsorship. Please try again.');
      loadSponsorGrid();
      return;
    }
    window.location.href = data.redirectUrl;
  } catch (e) {
    showError('Could not start that sponsorship. Please try again.');
  } finally {
    if (submit) submit.disabled = false;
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
        btn.textContent = data.paymentReady ? 'Sponsor for $50' : 'Coming soon';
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
  if (title) title.textContent = 'Sponsor the week of ' + fmtLong(week.weekStart) + ' for $50';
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
  if (submit) submit.disabled = true;
  try {
    const { data } = await api('/api/potw-sponsors/claim', {
      method: 'POST',
      body: JSON.stringify({ weekStart: selectedPotwSponsorWeek, displayName, email }),
    });
    if (!data || !data.ok || !data.redirectUrl) {
      showError((data && data.error) || 'Could not start that sponsorship. Please try again.');
      loadPotwSponsorGrid();
      return;
    }
    window.location.href = data.redirectUrl;
  } catch (e) {
    showError('Could not start that sponsorship. Please try again.');
  } finally {
    if (submit) submit.disabled = false;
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
    // If two-factor is on, show the authenticator code field up front
    // so the organizer is not surprised by it after the password.
    try {
      const { data } = await api('/api/organizer/totp-required');
      if (data && data.totpRequired) {
        const codeRow = $('#org-code-row');
        if (codeRow) codeRow.classList.remove('hidden');
      }
    } catch (e) { /* code field stays hidden until login says otherwise */ }
    setTimeout(() => { const pw = $('#org-password'); if (pw) pw.focus(); }, 50);
  }
}

function switchOrgTab(name) {
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  ['roster', 'problems', 'integrity', 'standings', 'results', 'scratch-raffle', 'settings', 'rewards', 'prize-funding'].forEach((t) => {
    $('#tab-' + t).classList.toggle('hidden', t !== name);
  });
  if (name === 'roster') loadRoster();
  if (name === 'problems') loadProblems();
  if (name === 'integrity') loadCheatLog();
  if (name === 'standings') loadStandings();
  if (name === 'results') loadResults();
  if (name === 'scratch-raffle') loadScratchRaffle();
  if (name === 'settings') loadOrgSettings();
  if (name === 'rewards') xpRewardsShowGrant(false);
  if (name === 'prize-funding') loadPrizeFunding();
}

function loadOrganizerAll() {
  loadRoster();
  loadProblems();
  loadCheatLog();
  loadStandings();
  loadResults();
  loadOrgSettings();
  loadPrizeFunding();
}

/* ----- Organizer XP rewards (Dec 9, 2026) -----
   Students redeem by emailing help@primimath.com. The organizer looks
   the student up here, checks the spendable balance, and grants a
   theme color (20 XP) or a free mock test (100 XP, deducted server-side)
   or records a badge reward grant (0 XP). This panel is the only
   grant path; there is no student-facing redeem. */
let xpRewardsStudent = null;

function xpRewardsShowGrant(show) {
  const box = $('#xp-rewards-grant');
  if (!box) return;
  box.classList.toggle('hidden', !show);
  const kind = $('#xp-rewards-kind');
  if (kind) xpRewardsKindChanged();
}

function xpRewardsKindChanged() {
  const kind = $('#xp-rewards-kind');
  const k = kind ? kind.value : 'theme';
  const themeRow = $('#xp-rewards-theme-row');
  const mockRow = $('#xp-rewards-mock-row');
  const badgeRow = $('#xp-rewards-badge-row');
  if (themeRow) themeRow.classList.toggle('hidden', k !== 'theme');
  if (mockRow) mockRow.classList.toggle('hidden', k !== 'mock');
  if (badgeRow) badgeRow.classList.toggle('hidden', k !== 'badge');
}

function xpRewardsFillSelect(id, items, placeholder) {
  const sel = $(id);
  if (!sel) return;
  sel.innerHTML = '';
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = placeholder;
  sel.appendChild(ph);
  (items || []).forEach((it) => {
    const o = document.createElement('option');
    o.value = it.value;
    o.textContent = it.label;
    if (it.disabled) o.disabled = true;
    sel.appendChild(o);
  });
}

async function xpRewardsLookup() {
  const input = $('#xp-rewards-username');
  const result = $('#xp-rewards-result');
  const msg = $('#xp-rewards-msg');
  if (msg) msg.textContent = '';
  const username = input ? input.value.trim() : '';
  if (!username) {
    if (result) result.innerHTML = '<p class="muted">Enter a student username first.</p>';
    xpRewardsShowGrant(false);
    return;
  }
  if (result) result.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const { status, data } = await api('/api/organizer/xp-student?username=' + encodeURIComponent(username));
    if (status === 401 || !data || !data.ok) {
      if (result) result.innerHTML = '<p class="muted">' + esc((data && data.error) || 'Could not find that student.') + '</p>';
      xpRewardsShowGrant(false);
      return;
    }
    xpRewardsStudent = data;
    const earned = (data.badges || []).filter((b) => b.earned);
    const unlocked = (data.themes || []).filter((t) => t.unlocked && t.id !== 'lime');
    if (result) {
      result.innerHTML = '<p><strong>' + esc(data.studentName || data.username) + '</strong> (@' + esc(data.username) + ') · Grade ' + esc(data.grade) + '</p>'
        + '<p class="muted small">Lifetime XP: <strong>' + data.lifetimeXp + '</strong> · Spent: ' + data.xpSpent + ' · Spendable XP: <strong>' + data.spendableXp + '</strong> · Correct weeks: ' + data.problemsCorrect + '</p>'
        + '<p class="muted small">Badges earned: ' + (earned.length ? earned.map((b) => esc(b.name) + ' (' + b.threshold + ' XP)').join(', ') : 'none yet') + '</p>'
        + '<p class="muted small">Themes unlocked: ' + (unlocked.length ? unlocked.map((t) => esc(t.name)).join(', ') : 'none yet (lime is the default)') + '</p>'
        + ((data.grants || []).length
          ? '<p class="muted small">Past grants: ' + data.grants.map((g) => esc(g.kind) + ' ' + esc(g.detail) + ' (' + g.xpSpent + ' XP, ' + esc(g.grantedAt || '') + (g.note ? ', ' + esc(g.note) : '') + ')').join('<br>') + '</p>'
          : '<p class="muted small">No grants on record yet.</p>');
    }
    xpRewardsFillSelect('#xp-rewards-theme', (data.themes || []).filter((t) => t.id !== 'lime').map((t) => ({
      value: t.id, label: t.name + (t.unlocked ? ' (already unlocked)' : ' (' + t.cost + ' XP)'), disabled: t.unlocked,
    })), 'Pick a theme color');
    xpRewardsFillSelect('#xp-rewards-mock', (data.mockTests || []).map((t) => ({
      value: t.id, label: t.title + ' (100 XP)',
    })), 'Pick a mock test');
    xpRewardsFillSelect('#xp-rewards-badge', (data.badges || []).map((b) => ({
      value: b.id, label: b.name + ' (' + b.threshold + ' XP)' + (b.earned ? '' : ' (not earned yet)'), disabled: !b.earned,
    })), 'Pick a badge');
    xpRewardsShowGrant(true);
  } catch (e) {
    if (result) result.innerHTML = '<p class="muted">Could not load that student. Please try again.</p>';
    xpRewardsShowGrant(false);
  }
}

async function xpRewardsGrant() {
  const msg = $('#xp-rewards-msg');
  const btn = $('#xp-rewards-grant-btn');
  if (!xpRewardsStudent) return;
  const kind = $('#xp-rewards-kind') ? $('#xp-rewards-kind').value : '';
  const body = { username: xpRewardsStudent.username, kind, note: $('#xp-rewards-note') ? $('#xp-rewards-note').value.trim() : '' };
  if (kind === 'theme') body.themeId = $('#xp-rewards-theme') ? $('#xp-rewards-theme').value : '';
  if (kind === 'mock') body.mockTestId = $('#xp-rewards-mock') ? $('#xp-rewards-mock').value : '';
  if (kind === 'badge') body.badgeId = $('#xp-rewards-badge') ? $('#xp-rewards-badge').value : '';
  if (msg) msg.textContent = '';
  if (btn) btn.disabled = true;
  try {
    const { status, data } = await api('/api/organizer/xp-grant', { method: 'POST', body: JSON.stringify(body) });
    if (status === 401 || !data || !data.ok) {
      if (msg) msg.textContent = (data && data.error) || 'Could not grant that reward.';
      return;
    }
    if (msg) {
      msg.textContent = kind === 'mock' && data.grantedMockTest
        ? 'Granted: ' + data.grantedMockTest.title + ' for 100 XP. Spendable XP is now ' + data.spendableXp + '.'
        : kind === 'theme'
          ? 'Granted theme color for 20 XP. Spendable XP is now ' + data.spendableXp + '.'
          : 'Badge reward recorded. Spendable XP is unchanged at ' + data.spendableXp + '.';
    }
    const noteEl = $('#xp-rewards-note');
    if (noteEl) noteEl.value = '';
    xpRewardsLookup();
  } catch (e) {
    if (msg) msg.textContent = 'Could not grant that reward. Please try again.';
  } finally {
    if (btn) btn.disabled = false;
  }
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

function moneyText(cents, currency) {
  const amount = (Number(cents) || 0) / 100;
  try {
    return amount.toLocaleString('en-US', { style: 'currency', currency: String(currency || 'usd').toUpperCase() });
  } catch (e) {
    return '$' + amount.toFixed(2);
  }
}

async function loadPrizeFunding() {
  const holder = $('#prize-funding-body');
  if (!holder) return;
  try {
    const { data } = await api('/api/organizer/prize-funding');
    if (!data || !data.ok) throw new Error('prize funding failed');
    const attention = (data.claims || []).filter((claim) => claim.needsAttention);
    const potwAttention = (data.potwClaims || []).filter((claim) => claim.needsAttention);
    let html = '<p class="muted small">Chip-in link: <strong>' + (data.chipInReady ? 'ready' : 'not set') + '</strong> · Sponsor a problem link: <strong>' + (data.sponsorProblemReady ? 'ready' : 'not set') + '</strong> · Sponsor the Problem of the Week link: <strong>' + (data.potwSponsorReady ? 'ready' : 'not set') + '</strong></p>';
    html += '<div class="stat-row">'
      + ((data.totals || []).length
        ? data.totals.map((total) => '<div class="stat"><div class="stat-num">' + esc(moneyText(total.amountCents, total.currency)) + '</div><div class="stat-lbl">' + esc(total.kind) + ' · ' + esc(total.count) + ' payments</div></div>').join('')
        : '<div class="stat"><div class="stat-num">$0</div><div class="stat-lbl">No support payments recorded yet</div></div>')
      + '</div>';
    if (attention.length) {
      html += '<div class="prize-funding-attention"><strong>Needs attention:</strong> '
        + attention.map((claim) => esc(claim.division) + ' Problem ' + esc(claim.problemNumber) + ' (' + esc(claim.displayName) + ', ' + esc(claim.email) + '): ' + esc(claim.attentionNote)).join('<br>')
        + '</div>';
    }
    if ((data.manualSponsors || []).length) {
      html += '<h3>Manual sponsors</h3><p class="muted small">'
        + data.manualSponsors.map((item) => esc(item.division) + ' Problem ' + esc(item.problemNumber) + ': ' + esc(item.displayName)).join('<br>')
        + '</p>';
    }
    html += '<h3>Sponsor claims</h3>';
    if (!(data.claims || []).length) {
      html += '<p class="muted">No sponsor claims yet.</p>';
    } else {
      html += '<div class="table-scroll"><table><thead><tr><th>Problem</th><th>Sponsor</th><th>Email</th><th>Status</th><th>Created</th><th>Paid</th><th>Note</th></tr></thead><tbody>'
        + data.claims.map((claim) => '<tr><td>' + esc(claim.contestKey || '') + '<br>' + esc(claim.division) + ' Problem ' + esc(claim.problemNumber) + '</td>'
          + '<td>' + esc(claim.displayName) + '</td><td>' + esc(claim.email) + '</td>'
          + '<td>' + esc(claim.status) + (claim.needsAttention ? '<br><span class="flag-noprizes">Needs attention</span>' : '') + '</td>'
          + '<td>' + esc(claim.createdAt || '') + '</td><td>' + esc(claim.paidAt || '') + '</td>'
          + '<td>' + esc(claim.attentionNote || '') + '</td></tr>').join('')
        + '</tbody></table></div>';
    }
    if (potwAttention.length) {
      html += '<div class="prize-funding-attention"><strong>Needs attention:</strong> '
        + potwAttention.map((claim) => 'Problem of the Week, week of ' + esc(claim.weekStart) + ' (' + esc(claim.displayName) + ', ' + esc(claim.email) + '): ' + esc(claim.attentionNote)).join('<br>')
        + '</div>';
    }
    html += '<h3 class="mt">Problem of the Week sponsor claims</h3>';
    if (!(data.potwClaims || []).length) {
      html += '<p class="muted">No Problem of the Week sponsor claims yet.</p>';
    } else {
      html += '<div class="table-scroll"><table><thead><tr><th>Week</th><th>Sponsor</th><th>Email</th><th>Status</th><th>Created</th><th>Paid</th><th>Note</th></tr></thead><tbody>'
        + data.potwClaims.map((claim) => '<tr><td>Week of ' + esc(claim.weekStart) + '</td>'
          + '<td>' + esc(claim.displayName) + '</td><td>' + esc(claim.email) + '</td>'
          + '<td>' + esc(claim.status) + (claim.needsAttention ? '<br><span class="flag-noprizes">Needs attention</span>' : '') + '</td>'
          + '<td>' + esc(claim.createdAt || '') + '</td><td>' + esc(claim.paidAt || '') + '</td>'
          + '<td>' + esc(claim.attentionNote || '') + '</td></tr>').join('')
        + '</tbody></table></div>';
    }
    html += '<h3 class="mt">Support payments</h3>';
    if (!(data.donations || []).length) {
      html += '<p class="muted">No chip-ins or sponsor payments recorded yet.</p>';
    } else {
      html += '<div class="table-scroll"><table><thead><tr><th>When</th><th>Kind</th><th>Amount</th><th>Payer email</th><th>Reference</th></tr></thead><tbody>'
        + data.donations.map((donation) => '<tr><td>' + esc(donation.createdAt || '') + '</td>'
          + '<td>' + esc(donation.kind) + '</td><td>' + esc(moneyText(donation.amountCents, donation.currency)) + '</td>'
          + '<td>' + esc(donation.payerEmail || '') + '</td><td>' + esc(donation.reference || '') + '</td></tr>').join('')
        + '</tbody></table></div>';
    }
    holder.innerHTML = html;
  } catch (e) {
    holder.innerHTML = '<p class="muted">Could not load prize funding.</p>';
  }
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
      const d = r.division || (r.grade <= 6 ? 'division-1' : 'division-2');
      byDivision[d] = (byDivision[d] || 0) + 1;
    });
    const dupCount = rows.filter((r) => (r.duplicateFlags || []).length).length;
    $('#roster-stats').innerHTML = [['division-1', 'Division 1 (4 to 6)'], ['division-2', 'Division 2 (7 to 8)']].map(([d, label]) =>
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
    const accommodationById = {};
    rows.forEach((r) => { accommodationById[r.id] = r.accommodation || ''; });
    body.innerHTML = '';
    sorted.forEach((r) => {
      const tr = document.createElement('tr');
      const status = r.testStatus || r.status || (r.test && r.test.status) || 'Not started';
      const violations = (r.violations != null ? r.violations : (r.violationCount != null ? r.violationCount : (r.test && r.test.violations) || 0));
      tr.innerHTML = '<td>' + esc(r.studentName || r.name || '') + (r.accommodation ? '<br><span class="muted small">Accommodation: ' + esc(r.accommodation) + '</span>' : '') + '</td>'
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
        + '<button type="button" class="btn dark small" data-accommodation-id="' + esc(r.id) + '" data-accommodation-name="' + esc(r.studentName || r.name || r.username || '') + '">Accommodation</button> '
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
    $$('[data-accommodation-id]', body).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-accommodation-id');
        const name = btn.getAttribute('data-accommodation-name') || 'this student';
        const current = accommodationById[id] || '';
        const note = window.prompt('Accommodation for ' + name + ' (a disability or access need the flag review should respect). Leave blank to clear it.', current);
        if (note === null) return; // cancelled
        const res = await api('/api/organizer/accommodations', {
          method: 'POST',
          body: JSON.stringify({ userId: Number(id), note: note.trim() }),
        });
        if (!res.ok) {
          window.alert((res.data && res.data.error) || 'Could not save the accommodation. Please try again.');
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
    const savedOpts = Array.isArray(p.options) ? p.options.slice() : [];
    while (savedOpts.length < 5) savedOpts.push('');
    if (savedOpts.length > 5) savedOpts.length = 5;
    const opts = savedOpts;
    const correct = p.correctAnswer || '';
    const correctIdx = opts.indexOf(correct);
    slot.innerHTML = '<div class="slot-head"><strong>Question ' + n + '</strong>'
      + '<span class="' + (p.prompt ? 'filled' : 'unfilled') + '">' + (p.prompt ? 'Filled' : 'Empty') + '</span></div>'
      + '<div class="field" style="margin-bottom:0"><label>Prompt</label>'
      + '<textarea class="slot-prompt" placeholder="Question ' + n + ' prompt">' + esc(p.prompt || '') + '</textarea></div>'
      + '<div class="opt-grid">' + opts.map((o, i) =>
        '<div><label class="small muted">Option ' + 'ABCDE'[i] + '</label><input type="text" class="slot-opt" data-i="' + i + '" value="' + esc(o) + '" placeholder="Option ' + 'ABCDE'[i] + '"></div>').join('') + '</div>'
      + '<div class="correct-row"><label>Correct answer</label>'
      + '<select class="slot-correct"><option value="">Choose</option>'
      + [0, 1, 2, 3, 4].map((i) => '<option value="' + i + '"' + (correctIdx === i ? ' selected' : '') + '>Option ' + 'ABCDE'[i] + '</option>').join('')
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
    errBox.textContent = 'Question ' + badSlot + ' is incomplete. Every saved question needs a prompt, all five options, and a correct answer.';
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
let reopenedFlags = new Set();

function flagStatusLabel(status) {
  if (status === 'upheld') return 'Upheld, no prizes';
  if (status === 'dismissed') return 'Dismissed, no effect on prizes';
  return 'Awaiting review';
}

function flagReviewCard(f) {
  const reopened = reopenedFlags.has(Number(f.id));
  const reviewed = f.reviewStatus !== 'pending' && !reopened;
  const when = f.createdAt ? new Date(f.createdAt).toLocaleString('en-US') : 'Unknown time';
  const who = esc(f.studentName || f.username || 'Unknown student') + (f.username ? ' (@' + esc(f.username) + ')' : '');
  const grade = f.grade != null ? 'Grade ' + esc(f.grade) : '';
  let html = '<div class="flag-card" data-flag-id="' + esc(f.id) + '" style="border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin:12px 0">'
    + '<p><strong>' + who + '</strong> ' + grade + ' · ' + esc(f.eventType || 'flag') + ' · ' + esc(when) + '</p>'
    + (f.detail ? '<p class="muted small">' + esc(f.detail) + '</p>' : '')
    + (f.accommodation ? '<p><strong>Accommodation on this account:</strong> ' + esc(f.accommodation) + '</p>' : '')
    + (f.appealMessage ? '<p><strong>Student appeal:</strong> ' + esc(f.appealMessage) + '</p>' : '')
    + '<p class="muted small">Status: ' + esc(flagStatusLabel(f.reviewStatus)) + (f.prizeDisqualified ? ' · session marked NO PRIZES' : '') + '</p>';
  if (reviewed) {
    html += (f.reviewNote ? '<p class="muted small">Review note: ' + esc(f.reviewNote) + '</p>' : '')
      + '<p><button type="button" class="btn dark small" data-flag-reopen="' + esc(f.id) + '">Change decision</button></p>';
  } else {
    html += '<div class="field"><label>Review note (shown to the student after the decision)</label>'
      + '<input type="text" class="flag-note" maxlength="500" value="' + esc(f.reviewNote || '') + '" placeholder="e.g. A notification popped up, the student explained it right away">'
      + '</div><div style="display:flex;gap:10px;flex-wrap:wrap">'
      + '<button type="button" class="btn danger" data-flag-decision="upheld">Uphold, no prizes</button>'
      + '<button type="button" class="btn" data-flag-decision="dismissed">Dismiss, no effect</button></div>';
  }
  return html + '</div>';
}

async function loadFlagReview() {
  const wrap = $('#flag-review-list');
  if (!wrap) return;
  try {
    const { data } = await api('/api/organizer/flags');
    const flags = (data && data.flags) || [];
    if (!flags.length) {
      wrap.innerHTML = '<p class="muted">No flags recorded.</p>';
      return;
    }
    const pending = flags.filter((f) => f.reviewStatus === 'pending' || reopenedFlags.has(Number(f.id)));
    const reviewed = flags.filter((f) => f.reviewStatus !== 'pending' && !reopenedFlags.has(Number(f.id)));
    let html = '<h3 style="margin:18px 0 10px">Flags awaiting review (' + pending.length + ')</h3>';
    html += pending.length
      ? pending.map((f) => flagReviewCard(f)).join('')
      : '<p class="muted">Nothing waiting. Every flag has a decision.</p>';
    if (reviewed.length) {
      html += '<h3 style="margin:18px 0 10px">Reviewed flags (' + reviewed.length + ')</h3>'
        + reviewed.map((f) => flagReviewCard(f)).join('');
    }
    wrap.innerHTML = html;
    $$('[data-flag-decision]', wrap).forEach((btn) => {
      btn.addEventListener('click', () => submitFlagReview(btn.closest('.flag-card'), btn.getAttribute('data-flag-decision')));
    });
    $$('[data-flag-reopen]', wrap).forEach((btn) => {
      btn.addEventListener('click', () => {
        reopenedFlags.add(Number(btn.getAttribute('data-flag-reopen')));
        loadFlagReview();
      });
    });
  } catch (e) {
    wrap.innerHTML = '<p class="muted">Could not load the flags.</p>';
  }
}

async function submitFlagReview(card, decision) {
  const id = Number(card.dataset.flagId);
  const note = ($('.flag-note', card) || { value: '' }).value.trim();
  const buttons = $$('[data-flag-decision]', card);
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const { data } = await api('/api/organizer/flags/' + encodeURIComponent(id) + '/review', {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    });
    if (!data || !data.ok) throw new Error((data && data.error) || 'Review failed');
    reopenedFlags.delete(id);
    loadCheatLog();
    loadStandings();
    loadResults();
  } catch (e) {
    window.alert((e && e.message) || 'Could not save the review. Please try again.');
    buttons.forEach((b) => { b.disabled = false; });
  }
}

async function loadCheatLog() {
  const body = $('#cheat-log-body');
  loadFlagReview();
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

async function loadScratchRaffle() {
  const scratchWrap = $('#scratch-review-body');
  const raffleWrap = $('#raffle-body');
  if (!scratchWrap || !raffleWrap) return;
  try {
    const [{ data }, { data: raffle }] = await Promise.all([api('/api/organizer/scratch'), api('/api/organizer/raffle')]);
    const queue = (data && data.queue) || [];
    scratchWrap.innerHTML = queue.length ? queue.map((r) => {
      const times = Object.entries(r.problemTimes || {}).map(([n, s]) => 'Q' + n + ' ' + s + 's').join(', ');
      const files = (r.files || []).map((f) => '<a href="/api/organizer/scratch/file/' + f.id + '">' + esc(f.fileName) + '</a> (' + esc(f.mimeType) + ', ' + Math.ceil((f.byteSize || 0) / 1024) + ' KB)').join('<br>');
      return '<div class="settings-row"><p><strong>' + esc(r.studentName || r.username) + '</strong> @' + esc(r.username) + ' · Grade ' + esc(r.grade) + ' · Score ' + esc(r.score) + ' / 15 · Correct ' + esc(r.correctCount) + ', wrong ' + esc(r.wrongCount) + ', blank ' + esc(r.blankCount) + '</p>'
        + '<p class="muted small">Scratch status: <strong>' + esc(r.scratchReviewStatus) + '</strong> · Uploads: ' + esc(r.uploadCount) + (r.scratchReviewNote ? ' · Note: ' + esc(r.scratchReviewNote) : '') + '</p>'
        + (times ? '<p class="muted small">Per-problem time: ' + esc(times) + '</p>' : '')
        + (files ? '<p>' + files + '</p>' : '<p class="muted small">No scratch work uploaded.</p>')
        + '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn small" data-scratch-review="approved" data-session="' + r.sessionId + '">Approve scratch</button>'
        + '<button type="button" class="btn dark small" data-scratch-review="rejected" data-session="' + r.sessionId + '">Reject scratch</button>'
        + '<button type="button" class="btn ghost small" data-scratch-review="pending" data-session="' + r.sessionId + '">Mark pending</button></div></div>';
    }).join('') : '<p class="muted">No submitted tests yet.</p>';
    scratchWrap.querySelectorAll('[data-scratch-review]').forEach((btn) => btn.addEventListener('click', async () => {
      const note = window.prompt('Review note for this scratch work. Leave blank if none.', '') || '';
      const { data: out } = await api('/api/organizer/scratch/review', { method: 'POST', body: JSON.stringify({ sessionId: Number(btn.dataset.session), status: btn.dataset.scratchReview, note }) });
      if (!out || !out.ok) window.alert((out && out.error) || 'Could not save scratch review.');
      loadScratchRaffle(); loadResults(); loadStandings();
    }));
    const eligible = (raffle && raffle.eligible) || [];
    const excluded = (raffle && raffle.excluded) || [];
    raffleWrap.innerHTML = '<p><strong>' + eligible.length + ' eligible</strong>' + (raffle && raffle.winner ? ' · Winner: <strong>@' + esc(raffle.winner) + '</strong>' : '') + '</p>'
      + (eligible.length ? '<p class="muted small">Eligible: ' + eligible.map((e) => '@' + esc(e.username) + ' (' + esc(e.answeredCount) + ' answered)').join(', ') + '</p>' : '')
      + (excluded.length ? '<p class="muted small">Excluded: ' + excluded.map((e) => '@' + esc(e.username) + ' (' + esc(e.reason) + ')').join(', ') + '</p>' : '');
  } catch (e) {
    scratchWrap.innerHTML = '<p class="muted">Could not load scratch work.</p>';
    raffleWrap.innerHTML = '<p class="muted">Could not load raffle.</p>';
  }
}
async function drawRaffle() {
  const msg = $('#raffle-msg');
  const { data } = await api('/api/organizer/raffle/draw', { method: 'POST', body: JSON.stringify({}) });
  if (msg) msg.textContent = data && data.ok ? 'Raffle winner: @' + data.winner.username : ((data && data.error) || 'Could not draw raffle.');
  loadScratchRaffle();
}
async function pinSolutionsAnnouncement() {
  const msg = $('#solutions-announcement-msg');
  const { data } = await api('/api/organizer/solutions-announcement', { method: 'POST', body: JSON.stringify({
    solutionsUrl: $('#solutions-url') ? $('#solutions-url').value.trim() : '',
    hardestProblemUrl: $('#hardest-problem-url') ? $('#hardest-problem-url').value.trim() : '',
  }) });
  if (msg) msg.textContent = data && data.ok ? 'Pinned announcement is live.' : ((data && data.error) || 'Could not pin announcement.');
}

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
        division: g <= 6 ? 'division-1' : 'division-2',
        grades: g <= 6 ? [4, 5, 6] : [7, 8],
        label: g <= 6 ? 'Division 1' : 'Division 2',
        entries: byGrade[g],
      }));
    } else if (Array.isArray(data)) {
      const byGrade = {};
      data.forEach((r) => { (byGrade[r.grade] = byGrade[r.grade] || []).push(r); });
      divisions = Object.keys(byGrade).map(Number).sort((a, b) => a - b).map((g) => ({
        division: g <= 6 ? 'division-1' : 'division-2',
        grades: g <= 6 ? [4, 5, 6] : [7, 8],
        label: g <= 6 ? 'Division 1' : 'Division 2',
        entries: byGrade[g],
      }));
    }
    divisions = divisions.filter((d) => d.entries && d.entries.length);
    if (!divisions.length) {
      wrap.innerHTML = '<p class="muted">No results yet, standings appear after the contest.</p>';
      return;
    }
    wrap.innerHTML = '<p class="muted">Only the top 3 in each division are shown.</p>';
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
    html += '<p class="muted small">Students whose flag was upheld, marked NO PRIZES in the Standings tab, can never receive a gold, silver or bronze certificate; they are not listed above.</p>';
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
let remindStatsCache = null;

function remindBox(type) {
  return type === 'registration'
    ? { preview: '#remind-registration-preview', sendBtn: '#remind-registration-send-btn', err: '#remind-registration-error', msg: '#remind-registration-msg' }
    : { preview: '#remind-week-preview', sendBtn: '#remind-week-send-btn', err: '#remind-week-error', msg: '#remind-week-msg' };
}

async function loadReminders() {
  const statsEl = $('#remind-stats');
  try {
    const { status, data } = await api('/api/organizer/reminders');
    if (status === 401 || !data || !data.ok) {
      if (statsEl) statsEl.textContent = 'Sign in as the organizer first.';
      return;
    }
    remindStatsCache = data;
    if (statsEl) {
      statsEl.textContent = data.active + ' active subscriber' + (data.active === 1 ? '' : 's')
        + ' (' + data.byDivision['division-1'] + ' Division 1, ' + data.byDivision['division-2'] + ' Division 2, '
        + data.byDivision.unsure + ' not sure yet) out of ' + data.total + ' total.';
    }
    const reg = $('#remind-registration-contest');
    if (reg) reg.textContent = 'for ' + data.types.registration.contestDateLong;
    const regStatus = $('#remind-registration-status');
    if (regStatus) regStatus.textContent = data.types.registration.sent ? 'Already sent for this contest.' : 'Not sent yet for this contest.';
    const week = $('#remind-week-contest');
    if (week) week.textContent = 'for ' + data.types['contest-week'].contestDateLong;
    const weekStatus = $('#remind-week-status');
    if (weekStatus) weekStatus.textContent = data.types['contest-week'].sent ? 'Already sent for this contest.' : 'Not sent yet for this contest.';
    const regPreviewBtn = $('#remind-registration-preview-btn');
    if (regPreviewBtn) regPreviewBtn.disabled = data.types.registration.sent;
    const weekPreviewBtn = $('#remind-week-preview-btn');
    if (weekPreviewBtn) weekPreviewBtn.disabled = data.types['contest-week'].sent;
  } catch (e) {
    if (statsEl) statsEl.textContent = 'Could not load reminder subscribers.';
  }
}

async function remindPreview(type) {
  const box = remindBox(type);
  const errBox = $(box.err);
  const msgBox = $(box.msg);
  const previewEl = $(box.preview);
  const sendBtn = $(box.sendBtn);
  if (errBox) { errBox.textContent = ''; errBox.classList.remove('show'); }
  if (msgBox) msgBox.textContent = '';
  if (sendBtn) sendBtn.classList.add('hidden');
  try {
    const { status, data } = await api('/api/organizer/reminders/send', {
      method: 'POST',
      body: JSON.stringify({ type }),
    });
    if (status === 401) {
      if (errBox) { errBox.textContent = 'Sign in as the organizer first.'; errBox.classList.add('show'); }
      return;
    }
    if (!data || !data.ok) throw new Error((data && data.error) || 'Could not preview this send.');
    if (data.alreadySent) {
      if (errBox) { errBox.textContent = data.error; errBox.classList.add('show'); }
      return;
    }
    if (previewEl) {
      previewEl.textContent = data.count === 0
        ? 'Nobody is signed up for reminders yet, so this would send 0 emails.'
        : 'This will send to ' + data.count + ' active subscriber' + (data.count === 1 ? '' : 's') + '. This can only be sent once for this contest.';
    }
    if (sendBtn && data.count > 0) {
      sendBtn.classList.remove('hidden');
      sendBtn.textContent = 'Send to ' + data.count + ' subscriber' + (data.count === 1 ? '' : 's');
    }
  } catch (e) {
    if (errBox) { errBox.textContent = (e && e.message) || 'Could not preview this send.'; errBox.classList.add('show'); }
  }
}

async function remindSend(type) {
  const box = remindBox(type);
  const errBox = $(box.err);
  const msgBox = $(box.msg);
  const previewEl = $(box.preview);
  const sendBtn = $(box.sendBtn);
  if (errBox) { errBox.textContent = ''; errBox.classList.remove('show'); }
  if (msgBox) msgBox.textContent = '';
  try {
    const { status, data } = await api('/api/organizer/reminders/send', {
      method: 'POST',
      body: JSON.stringify({ type, confirm: true }),
    });
    if (status === 401) {
      if (errBox) { errBox.textContent = 'Sign in as the organizer first.'; errBox.classList.add('show'); }
      return;
    }
    if (!data || !data.ok) throw new Error((data && data.error) || 'Could not send this reminder.');
    if (sendBtn) sendBtn.classList.add('hidden');
    if (previewEl) previewEl.textContent = '';
    if (msgBox) msgBox.textContent = 'Sent to ' + data.sent + ' of ' + data.attempted + ' active subscribers.';
    await loadReminders();
  } catch (e) {
    if (errBox) { errBox.textContent = (e && e.message) || 'Could not send this reminder.'; errBox.classList.add('show'); }
  }
}

function initRemindOrganizer() {
  on('remind-registration-preview-btn', 'click', () => remindPreview('registration'));
  on('remind-registration-send-btn', 'click', () => remindSend('registration'));
  on('remind-week-preview-btn', 'click', () => remindPreview('contest-week'));
  on('remind-week-send-btn', 'click', () => remindSend('contest-week'));
}

/* Organizer settings */
function loadOrgSettings() {
  loadReminders();
  loadTotpStatus();
  if (state.settings) {
    $('#settings-current-date').textContent = fmtLong(state.settings.contestDate);
    $('#settings-next-date').textContent = state.settings.followingContestDate ? fmtLong(state.settings.followingContestDate) : 'Not set';
    $('#announcement-input').value = state.settings.announcement || '';
  }
}

/* ----- Organizer two-factor sign-in (authenticator app) ----- */
async function loadTotpStatus() {
  const statusEl = $('#totp-status');
  if (!statusEl) return;
  try {
    const { data } = await api('/api/organizer/totp/status');
    if (!data || !data.ok) { statusEl.textContent = 'Could not check two-factor status.'; return; }
    statusEl.textContent = data.enabled
      ? (data.managedByEnv
        ? 'Two-factor sign-in is ON, managed by the server setting. Organizer sign-in needs the password plus the 6-digit code from your authenticator app.'
        : 'Two-factor sign-in is ON. Organizer sign-in needs the password plus the 6-digit code from your authenticator app.')
      : 'Two-factor sign-in is OFF. Organizer sign-in needs only the password.';
    const setupBtn = $('#totp-setup-btn');
    if (setupBtn) setupBtn.classList.toggle('hidden', data.enabled || data.managedByEnv);
    const disableRow = $('#totp-disable-row');
    if (disableRow) disableRow.classList.toggle('hidden', !data.enabled || data.managedByEnv);
  } catch (e) {
    statusEl.textContent = 'Could not check two-factor status.';
  }
}

async function setupTotp() {
  const box = $('#totp-setup-box');
  const errBox = $('#totp-error');
  if (errBox) { errBox.textContent = ''; errBox.classList.remove('show'); }
  try {
    const { data } = await api('/api/organizer/totp/setup', { method: 'POST', body: JSON.stringify({}) });
    if (!data || !data.ok) throw new Error((data && data.error) || 'Setup failed');
    const secretEl = $('#totp-secret');
    if (secretEl) secretEl.textContent = data.secret;
    const urlEl = $('#totp-url');
    if (urlEl) urlEl.textContent = data.otpauthUrl;
    if (box) box.classList.remove('hidden');
    const codeInput = $('#totp-code');
    if (codeInput) codeInput.focus();
  } catch (e) {
    if (errBox) { errBox.textContent = (e && e.message) || 'Could not start setup. Please try again.'; errBox.classList.add('show'); }
  }
}

async function enrollTotp() {
  const errBox = $('#totp-error');
  const msgEl = $('#totp-msg');
  if (errBox) { errBox.textContent = ''; errBox.classList.remove('show'); }
  if (msgEl) msgEl.textContent = '';
  const code = ($('#totp-code') || { value: '' }).value.trim();
  if (!/^\d{6}$/.test(code)) {
    if (errBox) { errBox.textContent = 'Enter the 6-digit code from your authenticator app.'; errBox.classList.add('show'); }
    return;
  }
  try {
    const { data } = await api('/api/organizer/totp/enroll', { method: 'POST', body: JSON.stringify({ code }) });
    if (!data || !data.ok) throw new Error((data && data.error) || 'That code did not work.');
    const box = $('#totp-setup-box');
    if (box) box.classList.add('hidden');
    if (msgEl) msgEl.textContent = 'Two-factor sign-in is ON. From now on, organizer sign-in needs the password plus the 6-digit code from your authenticator app.';
    loadTotpStatus();
  } catch (e) {
    if (errBox) { errBox.textContent = (e && e.message) || 'That code did not work. Check the app and try the current code.'; errBox.classList.add('show'); }
  }
}

async function disableTotp() {
  const errBox = $('#totp-error');
  const msgEl = $('#totp-msg');
  if (errBox) { errBox.textContent = ''; errBox.classList.remove('show'); }
  if (msgEl) msgEl.textContent = '';
  const password = window.prompt('Turn off two-factor sign-in? Enter the organizer password to confirm.', '');
  if (password === null) return;
  try {
    const { data } = await api('/api/organizer/totp/disable', { method: 'POST', body: JSON.stringify({ password }) });
    if (!data || !data.ok) throw new Error((data && data.error) || 'Wrong organizer password.');
    if (msgEl) msgEl.textContent = 'Two-factor sign-in is OFF. Organizer sign-in needs only the password again.';
    loadTotpStatus();
  } catch (e) {
    if (errBox) { errBox.textContent = (e && e.message) || 'Could not turn off two-factor sign-in.'; errBox.classList.add('show'); }
  }
}

function initTotpSettings() {
  on('totp-setup-btn', 'click', setupTotp);
  on('totp-enroll-btn', 'click', enrollTotp);
  on('totp-disable-btn', 'click', disableTotp);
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

  // Organizer trigger (footer wordmark): the panel lives on its own
  // page now, so this goes there instead of opening a view here.
  on('primi-trigger', 'click', () => { window.location.href = '/organizer.html'; });
  on('org-login-cancel', 'click', () => { window.location.href = '/'; });
  on('org-login-form', 'submit', async (event) => {
    event.preventDefault();
    const errBox = $('#org-login-error');
    errBox.textContent = '';
    errBox.classList.remove('show');
    const password = $('#org-password').value;
    const codeInput = $('#org-code');
    const code = codeInput ? codeInput.value.trim() : '';
    const { data } = await api('/api/organizer/login', {
      method: 'POST',
      body: JSON.stringify({ password, code }),
    });
    if (data && data.ok) {
      orgAuthed = true;
      $('#org-password').value = '';
      if (codeInput) codeInput.value = '';
      showView('organizer');
      loadOrganizerAll();
    } else if (data && data.totpRequired) {
      // Two-factor is on: show the code field and ask for the
      // authenticator code, keeping the password already typed.
      const codeRow = $('#org-code-row');
      if (codeRow) codeRow.classList.remove('hidden');
      errBox.textContent = (data && data.error) || 'Enter the 6-digit code from your authenticator app.';
      errBox.classList.add('show');
      if (codeInput) codeInput.focus();
    } else {
      errBox.textContent = 'Incorrect organizer password.';
      errBox.classList.add('show');
      $('#org-password').focus();
    }
  });
  on('org-logout-btn', 'click', async () => {
    try { await api('/api/organizer/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    orgAuthed = false;
    // On the organizer page there is no landing view to go back to.
    if ($('#view-landing')) showView('landing');
    else window.location.href = '/';
  });
  $$('.tab-btn').forEach((b) => b.addEventListener('click', () => switchOrgTab(b.dataset.tab)));
  on('problems-grade', 'change', (e) => {
    state.orgProblemsDivision = e.target.value;
    buildProblemSlots();
  });
  on('problems-save-btn', 'click', saveProblems);
  on('announcement-save-btn', 'click', saveAnnouncement);
  on('raffle-draw-btn', 'click', drawRaffle);
  on('solutions-announcement-btn', 'click', pinSolutionsAnnouncement);
  on('reset-btn', 'click', handleReset);
  on('xp-rewards-lookup-btn', 'click', xpRewardsLookup);
  on('xp-rewards-kind', 'change', xpRewardsKindChanged);
  on('xp-rewards-grant-btn', 'click', xpRewardsGrant);

  // Remind me forms (homepage + contest page) and organizer reminders
  initRemindForms();
  initShopTabs();
  initSampleProblems();
  initPrizeFunding();
  initRemindOrganizer();

  // Initial data
  loadSettings();
  loadPublicStandings();
  /* Login state first: the mock test and shop cards render buy buttons
     only when the student is signed in, so the session check has to
     finish before they render. Before this fix the cards rendered
     first and the session check never ran on pages without portal
     markup, so a signed-in student always saw "Sign in to buy". */
  await restorePortalSession();
  loadMockShop();
  loadShop();
  setupScratchpad('contest');
  setupScratchpad('mock');
  // The organizer page signs in (or opens the panel) on load. Anyone
  // not signed in sees only the sign-in form, never the panel.
  if (document.body.dataset.page === 'organizer') openOrganizer();
  initTotpSettings();
}

document.addEventListener('DOMContentLoaded', init);


/* ---------- shop tabs + mock division toggle (Dec 12, 2026) ----------
   Shop shows one section at a time: Mock Tests (default) or Drill
   Packs. The hash picks the starting tab so links like
   /shop.html#mock-tests and /shop.html#drill-packs land right.
   Inside Mock Tests, bundles always show and the division toggle
   shows one division's 10 tests at a time. */
let mockDivisionFilter = 'division-1';
function applyMockDivisionFilter() {
  const grid = $('#mock-shop-grid');
  if (!grid) return;
  $$('[data-mock-group]', grid).forEach((group) => {
    const g = group.dataset.mockGroup;
    group.classList.toggle('hidden', g !== 'bundles' && g !== mockDivisionFilter);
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
      else if (window.location.hash === '#mock-tests') showShopTab('mock-tests');
    });
  }
  const start = window.location.hash === '#drill-packs' ? 'drill-packs' : 'mock-tests';
  showShopTab(start);
  applyMockDivisionFilter();
}
/* Bind on our own DOMContentLoaded too, not only from init(): if any
   earlier init step throws, the shop tabs still switch. */
document.addEventListener('DOMContentLoaded', initShopTabs);

/* ---------- clickable sample problems (practice page) ----------
   Tap A, B, C, D, or E for instant feedback: the right choice turns
   lime, a wrong pick turns red and the right one is revealed, and
   the worked solution opens. Try again resets the problem. */
function initSampleProblems() {
  $$('.sample-problem').forEach((card) => {
    const answer = card.dataset.answer;
    const choices = $$('.sample-choice', card);
    const feedback = $('.sample-feedback', card);
    const retry = $('.sample-retry', card);
    const solution = $('.sample-answer', card);
    if (!answer || !choices.length) return;
    choices.forEach((btn) => btn.addEventListener('click', () => {
      if (card.dataset.answered) return;
      card.dataset.answered = '1';
      const picked = btn.dataset.choice;
      choices.forEach((b) => {
        b.disabled = true;
        if (b.dataset.choice === answer) b.classList.add('correct');
        else if (b === btn) b.classList.add('wrong');
        else b.classList.add('dimmed');
      });
      if (feedback) {
        feedback.textContent = picked === answer
          ? 'Correct. Nice work.'
          : 'Not quite. The correct answer is ' + answer + '.';
        feedback.className = 'sample-feedback ' + (picked === answer ? 'good' : 'bad');
      }
      if (solution) solution.open = true;
      if (retry) retry.classList.remove('hidden');
    }));
    if (retry) retry.addEventListener('click', () => {
      delete card.dataset.answered;
      choices.forEach((b) => { b.disabled = false; b.classList.remove('correct', 'wrong', 'dimmed'); });
      if (feedback) { feedback.textContent = ''; feedback.className = 'sample-feedback'; }
      if (solution) solution.open = false;
      retry.classList.add('hidden');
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
function potwRenderMath(root) {
  if (!root || typeof window.renderMathInElement !== 'function') return;
  try {
    window.renderMathInElement(root, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
      ],
      throwOnError: false,
    });
  } catch (e) { /* leave the LaTeX source visible */ }
}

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
function potwShowSolution(card, solution) {
  const box = card.querySelector('.potw-solution');
  if (!box) return;
  box.innerHTML = '';
  String(solution || '').split(/\n\s*\n/).forEach((para) => {
    const p = document.createElement('p');
    p.innerHTML = para;
    box.appendChild(p);
  });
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
  card.className = 'q-card potw-card';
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
  promptEl.className = 'q-prompt';
  promptEl.textContent = problem.prompt;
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
    val.textContent = opt;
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
  signin.hidden = loggedIn;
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
    if (problem.solution) potwShowSolution(card, problem.solution);
  }
  return card;
}

function potwRenderProblem(data) {
  potwState.data = data;
  potwState.byId = {};
  const weekLine = $('#potw-week-line');
  if (weekLine) {
    weekLine.textContent = data.weekStart
      ? 'Week of ' + fmtLong(data.weekStart) + '. Answers close ' + potwDeadlineText(data.deadline) + '.'
      : '';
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
  const loggedIn = ('totalXp' in data);
  const problems = (data.problems && data.problems.length ? data.problems : []).filter((p) => p.prompt && (p.options || []).length);
  if (!problems.length) {
    holder.innerHTML = loggedIn
      ? '<p class="muted">The next problem arrives Monday.</p>'
      : '<p class="muted">Sign in to see this week&rsquo;s problem. <a href="/portal.html">Go to the testing portal to sign in</a>, then come back here.</p>';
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
      if (err) err.textContent = 'Sign in to answer. Go to the testing portal to sign in, then come back here.';
      if (btn) btn.disabled = false;
      return;
    }
    if (status === 409) {
      st.answered = true;
      st.myAnswer = st.selected;
      st.correct = !!data.correct;
      potwMarkOptions(card, st);
      potwShowResult(card, !!data.correct, data.xpEarned, null);
      if (data.solution) potwShowSolution(card, data.solution);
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
    if (data.solution) potwShowSolution(card, data.solution);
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
    if (data && data.prompt) {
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
      xpEl.textContent = 'Your XP: ' + data.totalXp;
    }
  } catch (e) { /* not signed in; leave the XP line blank */ }
}

/* ----- XP profile, badges, themes and rewards (Dec 9, 2026) -----
   Lifetime XP is earned only by correct Problem of the Week answers
   (10 XP each). Badges are earned on lifetime XP, so spending XP
   never loses one. A theme color costs 20 spendable XP; a free mock
   test costs 100 spendable XP. There is NO self-serve redeem button
   and no student redeem endpoint: to redeem, the student emails
   help@primimath.com, and the organizer grants the reward from the
   organizer panel. That instruction is in bold wherever a reward is
   shown. The student can only pick the active theme among themes
   already unlocked for them. */
let activeXpTheme = 'lime';

function applyXpTheme(themeId) {
  const id = (themeId && themeId !== 'lime') ? String(themeId) : 'lime';
  activeXpTheme = id;
  const root = document.documentElement;
  if (id === 'lime') root.removeAttribute('data-xp-theme');
  else root.setAttribute('data-xp-theme', id);
}

function xpBadgeCardHtml(b) {
  const state = b.earned ? 'earned' : 'locked';
  const line = b.earned
    ? 'Earned at ' + b.threshold + ' lifetime XP.'
    : 'Locked. Earn ' + b.threshold + ' lifetime XP to earn this badge.';
  return '<div class="xp-badge-card ' + state + '"><div class="xp-badge-art">' + b.svg + '</div>'
    + '<div><strong>' + esc(b.name) + '</strong><div class="muted small">' + esc(b.tagline) + '</div>'
    + '<div class="muted small">' + esc(line) + '</div></div></div>';
}

function xpThemeCardHtml(t) {
  const label = t.active ? 'Active theme'
    : t.unlocked ? 'Unlocked'
    : (t.cost ? 'Costs ' + t.cost + ' XP' : 'Always yours');
  const btn = (!t.active && t.unlocked)
    ? ' <button type="button" class="btn dark small" data-xp-theme-use="' + esc(t.id) + '">Use this theme</button>' : '';
  return '<div class="xp-theme-card' + (t.active ? ' active' : '') + '"><span class="xp-theme-swatch" style="background:' + esc(t.swatch) + '" aria-hidden="true"></span>'
    + '<div><strong>' + esc(t.name) + '</strong><div class="muted small">' + esc(t.description) + '</div>'
    + '<div class="muted small">' + esc(label) + '</div>' + btn + '</div></div>';
}

function renderXpProfile(data) {
  const summary = $('#xp-summary');
  if (summary) {
    summary.textContent = 'Lifetime XP: ' + data.lifetimeXp + '. Spendable XP: ' + data.spendableXp
      + ' (' + data.xpSpent + ' XP spent on rewards). ' + data.problemsCorrect + ' correct Problem of the Week answers so far. Spending XP never takes away a badge.';
  }
  const badges = $('#xp-badges');
  if (badges) {
    badges.innerHTML = '<h4 class="mt">Badges</h4>'
      + '<p class="muted small"><strong>To claim a badge reward, email help@primimath.com.</strong> Tell us your username and which badge you earned.</p>'
      + '<div class="xp-badge-grid">' + (data.badges || []).map(xpBadgeCardHtml).join('') + '</div>';
  }
  const themes = $('#xp-themes');
  if (themes) {
    themes.innerHTML = '<div class="xp-theme-grid">' + (data.themes || []).map(xpThemeCardHtml).join('') + '</div>';
    $$('[data-xp-theme-use]', themes).forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const { data: out } = await api('/api/xp/active-theme', { method: 'POST', body: JSON.stringify({ themeId: btn.getAttribute('data-xp-theme-use') }) });
        if (out && out.ok) { applyXpTheme(out.activeTheme); renderXpProfile(out); }
      } catch (e) { /* keep the current theme on failure */ }
      btn.disabled = false;
    }));
  }
  const mockNote = $('#xp-mock-note');
  if (mockNote) {
    const granted = (data.grants || []).filter((g) => g.kind === 'mock');
    mockNote.textContent = granted.length
      ? 'You have redeemed ' + granted.length + ' free mock test' + (granted.length === 1 ? '' : 's') + ' with XP. Each one lasts 1 month from the day it was granted.'
      : 'No free mock test redeemed yet. One costs 100 XP and lasts 1 month from the day it is granted.';
  }
}

async function loadXpProfile() {
  const host = $('#xp-profile');
  /* No profile section on this page: still apply the signed-in
     student's theme, so the portal and profile pages are not the only
     places their theme shows. */
  if (!host) {
    if (state.portalStudent) {
      try {
        const { data } = await api('/api/xp/profile');
        if (data && data.ok) applyXpTheme(data.activeTheme);
      } catch (e) { /* theme stays default */ }
    }
    return;
  }
  if (!state.portalStudent) {
    host.classList.add('hidden');
    applyXpTheme('lime');
    return;
  }
  host.classList.remove('hidden');
  try {
    const { data } = await api('/api/xp/profile');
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
