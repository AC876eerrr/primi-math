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
   theme color (15 XP), a mock test (60 XP), or one drill pack
   (120 XP, deducted server-side)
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
  const drillRow = $('#xp-rewards-drill-row');
  const badgeRow = $('#xp-rewards-badge-row');
  const cosmeticRow = $('#xp-rewards-cosmetic-row');
  if (themeRow) themeRow.classList.toggle('hidden', k !== 'theme');
  if (mockRow) mockRow.classList.toggle('hidden', k !== 'mock');
  if (drillRow) drillRow.classList.toggle('hidden', k !== 'drill');
  if (badgeRow) badgeRow.classList.toggle('hidden', k !== 'badge');
  if (cosmeticRow) cosmeticRow.classList.toggle('hidden', k !== 'cosmetic');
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
        + '<p class="muted small">Earned lifetime XP: <strong>' + data.lifetimeXp + '</strong> · Bundle XP: ' + (data.purchasedXp || 0) + ' · Spent: ' + data.xpSpent + ' · Spendable XP: <strong>' + data.spendableXp + '</strong> · Correct weeks: ' + data.problemsCorrect + '</p>'
        + '<p class="muted small">Badges earned: ' + (earned.length ? earned.map((b) => esc(b.name) + ' (' + b.threshold + ' XP)').join(', ') : 'none yet') + '</p>'
        + '<p class="muted small">Themes unlocked: ' + (unlocked.length ? unlocked.map((t) => esc(t.name)).join(', ') : 'none yet (lime is the default)') + '</p>'
        + ((data.grants || []).length
          ? '<p class="muted small">Past grants: ' + data.grants.map((g) => esc(g.kind) + ' ' + esc(g.detail) + ' (' + g.xpSpent + ' XP, ' + esc(g.grantedAt || '') + (g.note ? ', ' + esc(g.note) : '') + ')').join('<br>') + '</p>'
          : '<p class="muted small">No grants on record yet.</p>');
      result.innerHTML += (data.awards && data.awards.length)
        ? '<p class="muted small">XP ledger: ' + data.awards.map((a) => '+' + a.xpEarned + ' XP ' + esc(a.kind === 'xp-purchase' ? ('purchased ' + a.division) : a.kind) + (a.kind === 'xp-purchase' ? '' : ' ' + esc(a.contestKey)) + (a.place ? ' place ' + a.place : '')).join('<br>') + '</p>'
        : '<p class="muted small">No XP ledger awards yet.</p>';
    }
    xpRewardsFillSelect('#xp-rewards-theme', (data.themes || []).filter((t) => t.id !== 'lime').map((t) => ({
      value: t.id, label: t.name + (t.unlocked ? ' (already unlocked)' : ' (' + t.cost + ' XP)'), disabled: t.unlocked,
    })), 'Pick a theme color');
    xpRewardsFillSelect('#xp-rewards-mock', (data.mockTests || []).map((t) => ({
      value: t.id, label: t.title + ' (' + (data.mockCost || 60) + ' XP)',
    })), 'Pick a mock test');
    xpRewardsFillSelect('#xp-rewards-drill', (data.drillPacks || []).map((p) => ({
      value: p.id, label: p.title + (p.owned ? ' (already owned)' : ' (' + (data.drillCost || 120) + ' XP)'), disabled: p.owned,
    })), 'Pick a drill pack');
    xpRewardsFillSelect('#xp-rewards-cosmetic', ((data.cosmetics && data.cosmetics.items) || []).map((c) => ({
      value: c.id, label: c.name + (c.owned ? ' (already owned)' : ' (' + c.cost + ' XP)'), disabled: c.owned,
    })), 'Pick a cosmetic');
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
  if (kind === 'drill') body.drillPackId = $('#xp-rewards-drill') ? $('#xp-rewards-drill').value : '';
  if (kind === 'cosmetic') body.cosmeticId = $('#xp-rewards-cosmetic') ? $('#xp-rewards-cosmetic').value : '';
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
        ? 'Granted: ' + data.grantedMockTest.title + ' for ' + (data.mockCost || 60) + ' XP. Spendable XP is now ' + data.spendableXp + '.'
        : kind === 'drill' && data.grantedDrillPack
          ? 'Granted: ' + data.grantedDrillPack.title + ' for ' + (data.drillCost || 120) + ' XP. Spendable XP is now ' + data.spendableXp + '.'
          : kind === 'cosmetic' && data.grantedCosmetic
            ? 'Granted cosmetic: ' + data.grantedCosmetic.name + '. Spendable XP is now ' + data.spendableXp + '.'
          : kind === 'theme'
            ? 'Granted theme color for 15 XP. Spendable XP is now ' + data.spendableXp + '.'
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

function formatPoints(score) {
  const n = Number(score);
  return Number.isFinite(n) ? String(parseFloat(n.toFixed(2))) : '0';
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
      return '<div class="settings-row"><p><strong>' + esc(r.studentName || r.username) + '</strong> @' + esc(r.username) + ' · Grade ' + esc(r.grade) + ' · Score ' + esc(formatPoints(r.score)) + ' / 150 · Correct ' + esc(r.correctCount) + ', wrong ' + esc(r.wrongCount) + ', blank ' + esc(r.blankCount) + '</p>'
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
    wrap.innerHTML = '<p class="muted">Only the top 3 in each division are shown. <strong>Ties are broken by time. If scores are tied, the student who finished faster ranks higher.</strong> An exact tie on score and time shares the place.</p>';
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
            + '<td>' + esc(r.score != null ? formatPoints(r.score) : 'Not scored') + ' / ' + esc(r.total || 150) + '</td>'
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
      html += '<p class="notice lime"><strong>Results published.</strong> Certificates are visible. Use the button below to award any missing placement XP. It never double-awards.</p>';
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
      html += '<div class="table-scroll"><table><thead><tr><th>Place</th><th>Certificate</th><th>Name</th><th>Score</th><th>Placement XP</th><th>Submission time</th><th>Grade proof</th></tr></thead><tbody>'
        + top3.map((r) => '<tr><td>' + esc(r.place) + '</td>'
          + '<td>' + esc(medal[r.place] || 'None') + '</td>'
          + '<td>' + esc(r.studentName || r.username || '') + '</td>'
          + '<td>' + esc(r.score != null ? formatPoints(r.score) : 'Not scored') + ' / ' + esc(r.total || 150) + '</td>'
          + '<td>' + esc(r.placementXp || (r.place === 1 ? 180 : r.place === 2 ? 120 : 60)) + ' XP' + (r.placementXpAwarded ? ' awarded' : '') + '</td>'
          + '<td>' + esc(fmtMMSS(r.elapsedSeconds || 0)) + '</td>'
          + '<td>' + (r.gradeVerified ? '<span class="flag-ok">Grade verified</span>' + (r.proofNote ? ': ' + esc(r.proofNote) : '') : '<button type="button" class="btn dark small" data-verify-id="' + esc(r.signupId) + '">Mark grade-verified</button>') + (r.auditFlagged ? ' <span class="flag-noprizes">Audit flagged</span>' : '') + '</td></tr>').join('')
        + '</tbody></table></div>';
    });
    html += '<p class="muted small">Students whose flag was upheld, marked NO PRIZES in the Standings tab, can never receive a gold, silver or bronze certificate; they are not listed above.</p>';
    html += '<button type="button" class="btn" id="publish-results-btn">' + (published ? 'Republish and award placement XP' : 'Publish results and award placement XP') + '</button> <span class="muted small" id="publish-results-note"></span>';
    html += '<p class="muted small">Placement XP: 1st 180 XP (worth $8.97), 2nd 120 XP (worth $5.98), 3rd 60 XP (worth $2.99) per division. Republishing never double-awards.</p>';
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
            ? top3.map((r) => (medal[r.place] || r.place) + ': ' + (r.studentName || r.username) + ' (' + formatPoints(r.score) + '/150)').join(', ')
            : 'no top 3 yet');
        }).join('\n');
        if (!window.confirm('Publish the results for this contest?\n\n' + lines + '\n\nCertificates will appear and placement XP (180 XP worth $8.97, 120 XP worth $5.98, 60 XP worth $2.99) will be awarded once per student.')) return;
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


let remindStatsCache = null;

const REMIND_BOX_KEYS = {
  registration: 'registration',
  'contest-week': 'week',
  'contest-day': 'contest-day',
  results: 'results',
  'prize-winner': 'prize-winner',
  certificate: 'certificate',
};
function remindBox(type) {
  const key = REMIND_BOX_KEYS[type] || 'week';
  return { preview: '#remind-' + key + '-preview', sendBtn: '#remind-' + key + '-send-btn', err: '#remind-' + key + '-error', msg: '#remind-' + key + '-msg' };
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
    const results = $('#remind-results-contest');
    if (results && data.types.results) results.textContent = 'for ' + data.types.results.contestDateLong;
    const resultsStatus = $('#remind-results-status');
    if (resultsStatus && data.types.results) resultsStatus.textContent = data.types.results.sent ? 'Already sent for this contest.' : 'Not sent yet for this contest.';
    const resultsPreviewBtn = $('#remind-results-preview-btn');
    if (resultsPreviewBtn && data.types.results) resultsPreviewBtn.disabled = data.types.results.sent;
    for (const type of ['contest-day', 'prize-winner', 'certificate']) {
      const info = data.types[type];
      if (!info) continue;
      const contestEl = $('#remind-' + type + '-contest');
      if (contestEl) contestEl.textContent = 'for ' + info.contestDateLong;
      const statusEl = $('#remind-' + type + '-status');
      if (statusEl) statusEl.textContent = info.sent ? 'Already sent for this contest.' : 'Not sent yet for this contest.';
      const previewBtn = $('#remind-' + type + '-preview-btn');
      if (previewBtn) previewBtn.disabled = info.sent;
    }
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
        ? 'Nobody to send to yet, so this would send 0 emails.'
        : 'This will send ' + data.count + ' email' + (data.count === 1 ? '' : 's') + '. This can only be sent once for this contest.';
    }
    if (sendBtn && data.count > 0) {
      sendBtn.classList.remove('hidden');
      sendBtn.textContent = 'Send ' + data.count + ' email' + (data.count === 1 ? '' : 's');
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
    if (msgBox) msgBox.textContent = 'Sent ' + data.sent + ' of ' + data.attempted + ' emails.';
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
  on('remind-results-preview-btn', 'click', () => remindPreview('results'));
  on('remind-results-send-btn', 'click', () => remindSend('results'));
  for (const type of ['contest-day', 'prize-winner', 'certificate']) {
    on('remind-' + type + '-preview-btn', 'click', () => remindPreview(type));
    on('remind-' + type + '-send-btn', 'click', () => remindSend(type));
  }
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


/* Private organizer bundle: served only after organizer auth. */
function initOrganizerPanel() {
  orgAuthed = true;
  showView('organizer');
  $$('.tab-btn').forEach((b) => b.addEventListener('click', () => switchOrgTab(b.dataset.tab)));
  on('problems-grade', 'change', (e) => { state.orgProblemsDivision = e.target.value; buildProblemSlots(); });
  on('problems-save-btn', 'click', saveProblems);
  on('announcement-save-btn', 'click', saveAnnouncement);
  on('raffle-draw-btn', 'click', drawRaffle);
  on('solutions-announcement-btn', 'click', pinSolutionsAnnouncement);
  on('reset-btn', 'click', handleReset);
  on('xp-rewards-lookup-btn', 'click', xpRewardsLookup);
  on('xp-rewards-kind', 'change', xpRewardsKindChanged);
  on('xp-rewards-grant-btn', 'click', xpRewardsGrant);
  on('org-logout-btn', 'click', async () => {
    try { await api('/api/organizer/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    window.location.href = '/organizer.html';
  });
  initRemindOrganizer();
  initTotpSettings();
  loadOrganizerAll();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initOrganizerPanel);
else initOrganizerPanel();
