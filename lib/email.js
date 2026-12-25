// lib/email.js — all outbound mail for Primi Math.
//
// Transport priority (first match wins):
//   1. SendGrid HTTPS API when SENDGRID_API_KEY is set — Anderson
//      approved this Nov 30, 2026 after Gmail SMTP kept failing on
//      Render's free tier ("Connection timeout" to smtp.gmail.com:587
//      even with the app password set). The SendGrid API runs over
//      HTTPS, so it does not use SMTP ports at all. The From address
//      stays exactly `Primi Math <primimath@gmail.com>` — the verified
//      single sender in SendGrid must match it.
//   2. Gmail SMTP (nodemailer) when GMAIL_USER + GMAIL_APP_PASSWORD
//      are set.
//   3. Capture transport when nothing is configured (local dev):
//      messages are captured in an in-memory outbox (exported for
//      tests) and logged, so the app keeps working and registration
//      never fails because mail is down.
// Credentials come ONLY from env vars — never hardcoded, never
// written to any file:
//   SENDGRID_API_KEY   SendGrid API key (Render env var)
//   GMAIL_USER         e.g. primimath@gmail.com
//   GMAIL_APP_PASSWORD a Gmail app password (needs 2-step verification
//                      on the account; Dad creates it)
// If EMAIL_CAPTURE_FILE is set, captured messages are also appended
// as JSON lines to that file (local verification only; never set it
// in production).
//
// Three messages exist (see the builders below):
//   1. parent confirmation — link the parent clicks to confirm the
//      parent email. The account works unconfirmed except it cannot
//      start the contest test.
//   2. registration details — sent to the parent AND student email on
//      signup (student name, grade/division, username, contest date,
//      format, fair-play rules).
//   3. forgot username / forgot password — reset link (password) or
//      the username itself, sent to the PARENT email only.
const fs = require('fs');
const nodemailer = require('nodemailer');

const SENDGRID_API_KEY = (process.env.SENDGRID_API_KEY || '').trim();
const GMAIL_USER = (process.env.GMAIL_USER || '').trim();
const GMAIL_APP_PASSWORD = (process.env.GMAIL_APP_PASSWORD || '').trim();
const CAPTURE_FILE = (process.env.EMAIL_CAPTURE_FILE || '').trim();

function baseUrl() {
  const fromEnv = (process.env.BASE_URL || '').trim().replace(/\/$/, '');
  if (fromEnv) return fromEnv;
  return 'http://localhost:' + (process.env.PORT || 3000);
}

function useSendGrid() {
  return process.env.TEST_SITE_MODE !== '1' && Boolean(SENDGRID_API_KEY);
}

function isConfigured() {
  if (process.env.TEST_SITE_MODE === '1') return false;
  // Any real transport counts as configured; only then do we skip
  // the capture transport. SendGrid wins over Gmail SMTP.
  return useSendGrid() || Boolean(GMAIL_USER && GMAIL_APP_PASSWORD);
}

// In-memory outbox of captured (unsent) messages — used by local tests.
// Each entry: { to, subject, text, html, at }.
const outbox = [];
function getOutbox() { return outbox; }
function clearOutbox() { outbox.length = 0; }

let transporter = null;
function getTransporter() {
  if (transporter) return transporter;
  if (isConfigured()) {
    transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD },
    });
  } else {
    // Capture transport: composes the full MIME message but sends nothing.
    transporter = nodemailer.createTransport({ streamTransport: true, buffer: true });
  }
  return transporter;
}

const FROM = () => `Primi Math <${GMAIL_USER || 'primimath@gmail.com'}>`;

// Organizer copy: every registration email (parent confirmation +
// registration details, including a re-sent confirmation link) is
// BCC'd here so Anderson has a copy of each signup. Password-reset
// and forgot-username mail is NOT BCC'd.
const REGISTRATION_BCC = 'primimath@gmail.com';

// SendGrid client, initialized once. Lazy require so the module still
// loads if the package is ever missing — in that case sendViaSendGrid
// throws and sendMail logs it instead of silently falling back.
let sendGridClient = null;
function getSendGrid() {
  if (sendGridClient) return sendGridClient;
  const sgMail = require('@sendgrid/mail');
  sgMail.setApiKey(SENDGRID_API_KEY);
  sendGridClient = sgMail;
  return sgMail;
}

async function sendViaSendGrid({ recipients, subject, text, html, bcc }) {
  const sgMail = getSendGrid();
  // SendGrid rejects an empty content value with 400 ("The content
  // value must be a string at least one character in length",
  // field content.1.value) — our builders are text-only, so html is
  // '' and must be left out entirely, not sent as an empty part.
  const msg = { to: recipients, from: FROM(), subject, text };
  if (html) msg.html = html;
  if (bcc) msg.bcc = bcc;
  const [response] = await sgMail.send(msg);
  const headers = (response && response.headers) || {};
  console.log(`EMAIL sent via SendGrid to=${recipients.join(', ')} subject="${subject}"`);
  return { sent: true, messageId: headers['x-message-id'] || undefined };
}

// Low-level send. `to` may be a string or an array of addresses.
// `bcc` (optional) is a blind-copy address or array, passed through
// to both transports and recorded in captured entries.
// Returns { sent: true, messageId } or { sent: false, reason }.
// Never throws — callers log the result and carry on (registration must
// never fail just because mail is down; the resend option covers it).
async function sendMail({ to, subject, text, html, bcc }) {
  const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (!recipients.length) return { sent: false, reason: 'no-recipients' };
  const entry = {
    to: recipients,
    subject,
    text: text || '',
    html: html || '',
    bcc: bcc || undefined,
    at: new Date().toISOString(),
  };
  try {
    if (useSendGrid()) {
      // SendGrid wins when its key is set. A failure here is reported,
      // never silently downgraded to SMTP or capture.
      return await sendViaSendGrid({
        recipients,
        subject,
        text: entry.text,
        html: entry.html,
        bcc: entry.bcc,
      });
    }
    const info = await getTransporter().sendMail({
      from: FROM(),
      to: recipients.join(', '),
      bcc: entry.bcc,
      subject,
      text: entry.text,
      html: entry.html,
    });
    if (!isConfigured()) {
      entry.raw = info && info.message ? String(info.message) : '';
      outbox.push(entry);
      if (CAPTURE_FILE) {
        try { fs.appendFileSync(CAPTURE_FILE, JSON.stringify(entry) + '\n'); } catch (_) { /* best effort */ }
      }
      console.log(`EMAIL captured (Gmail not configured) to=${recipients.join(', ')} subject="${subject}"`);
      return { sent: false, reason: 'not-configured', captured: true };
    }
    return { sent: true, messageId: info && info.messageId };
  } catch (e) {
    // SendGrid's detailed error lives in e.response.body (e.g.
    // [{ message, field, help }]) — log it, or the log only ever
    // says "Bad Request" and the real cause stays hidden.
    const detail = e && e.response && e.response.body ? ` | sendgrid: ${JSON.stringify(e.response.body)}` : '';
    console.error(`EMAIL failed to ${recipients.join(', ')}: ${e.message}${detail}`);
    return { sent: false, reason: e.message };
  }
}

// ---------- message builders ----------
//
// Every builder returns { subject, text, html }: the plain-text part
// for clients that ask for it, and a short, friendly HTML version
// (Anderson's colors only: navy #070B14, lime #C6F24E, white, light gray, slate) with the
// key info in a box and the action as a big button — never a bare
// URL alone, and never a wall of text. Keep both versions saying
// the same thing, and keep the copy short: the full rules live on
// the site (FAQ), not in the inbox.
//
// SPAM NOTE (Dec 2, 2026): mail still lands in Spam because the From
// address is primimath@gmail.com sent through SendGrid — Gmail sees
// a gmail.com sender that did not come from Google, so SPF/DMARC
// alignment fails. Marking one message "Not spam" only trains one
// inbox. The real fix is SendGrid domain authentication for
// primimath.com (3 CNAME records in Cloudflare DNS, done by Dad),
// then switching FROM() to help@primimath.com. Do NOT change FROM()
// before that verification is done — SendGrid rejects mail from an
// unverified sender and registration mail would stop entirely.
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Shared HTML shell. Anderson's colors only: navy #070B14, lime
// #C6F24E, white, light gray #F4F6FA, slate text. One accent (lime),
// used sparingly. Clean and mature: generous whitespace, thin
// dividers, simple hierarchy. Inline table styles only, no external
// CSS or images, so it renders in email clients and on phones.
const NAVY = '#070B14';
const LIME = '#C6F24E';
const INK = '#1A2233';
const MUTED = '#6B7A90';
const LINE = '#E3E8EF';
const GRAY_BG = '#F4F6FA';
function mailShell({ title, body, eyebrow = 'PRIMI MATH' }) {
  return '<!DOCTYPE html><html><body style="margin:0;padding:0;background:' + GRAY_BG + ';font-family:Arial,Helvetica,sans-serif;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + GRAY_BG + ';padding:32px 12px;">'
    + '<tr><td align="center">'
    + '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ' + LINE + ';">'
    + '<tr><td style="background:' + NAVY + ';padding:28px 36px 24px 36px;">'
    + '<div style="color:' + LIME + ';font-size:11px;font-weight:bold;letter-spacing:2.5px;margin-bottom:10px;">' + escHtml(eyebrow) + '</div>'
    + '<div style="color:#ffffff;font-size:24px;font-weight:bold;letter-spacing:1px;">PRIMI MATH<span style="color:' + LIME + ';">.</span></div>'
    + '<div style="color:#9AA7B8;font-size:13px;margin-top:6px;">A free triannual math competition, grades 4 to 8</div>'
    + '</td></tr>'
    + '<tr><td height="3" style="height:3px;line-height:3px;font-size:0;background:' + LIME + ';">&nbsp;</td></tr>'
    + '<tr><td style="padding:36px 36px 16px 36px;color:' + INK + ';font-size:16px;line-height:1.6;">'
    + title
    + body
    + '</td></tr>'
    + '<tr><td style="padding:20px 36px 28px 36px;color:' + MUTED + ';font-size:13px;line-height:1.6;border-top:1px solid ' + LINE + ';">'
    + '<strong style="color:' + INK + ';">Primi Math LLC</strong><br>Questions? Write to <a href="mailto:help@primimath.com" style="color:' + INK + ';">help@primimath.com</a> &middot; <a href="https://primimath.com" style="color:' + INK + ';">primimath.com</a>'
    + '</td></tr>'
    + '</table></td></tr></table></body></html>';
}
function mailTitle(text) {
  return '<div style="width:36px;height:3px;background:' + LIME + ';margin:0 0 18px 0;font-size:0;line-height:3px;">&nbsp;</div>'
    + '<h1 style="font-size:26px;line-height:1.2;margin:0 0 16px 0;color:' + NAVY + ';font-weight:bold;">' + text + '</h1>';
}
function mailMeta(text) {
  return '<p style="margin:0 0 20px 0;font-size:13px;letter-spacing:1px;color:' + MUTED + ';text-transform:uppercase;">' + text + '</p>';
}
function mailSection(title, body) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 0 0;border-top:1px solid ' + LINE + ';">'
    + '<tr><td style="padding:22px 0 2px 0;">'
    + '<h2 style="font-size:13px;letter-spacing:1.8px;text-transform:uppercase;line-height:1.3;margin:0 0 14px 0;color:' + NAVY + ';">' + title + '</h2>'
    + body
    + '</td></tr></table>';
}
function mailCallout(body) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + GRAY_BG + ';border-left:3px solid ' + LIME + ';margin:20px 0;">'
    + '<tr><td style="padding:14px 18px;font-size:15px;line-height:1.6;color:' + INK + ';">' + body + '</td></tr></table>';
}
function mailButton(label, url, secondary) {
  const bg = secondary ? NAVY : LIME;
  const fg = secondary ? '#ffffff' : NAVY;
  return '<p style="margin:24px 0 8px 0;">'
    + '<a href="' + escHtml(url) + '" style="display:inline-block;background:' + bg + ';color:' + fg + ';font-size:16px;font-weight:bold;text-decoration:none;padding:13px 28px;border-radius:8px;">' + escHtml(label) + '</a></p>'
    + '<p style="font-size:12px;color:' + MUTED + ';margin:8px 0 0 0;line-height:1.5;">Button not working? Paste this link into your browser:<br><a href="' + escHtml(url) + '" style="color:' + INK + ';word-break:break-all;">' + escHtml(url) + '</a></p>';
}
function detailsBox(rows) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ' + LINE + ';margin:20px 0 4px 0;">'
    + rows.map(([label, value]) =>
        '<tr>'
        + '<td width="150" valign="top" style="padding:13px 16px 13px 0;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:' + MUTED + ';border-bottom:1px solid ' + LINE + ';">' + escHtml(label) + '</td>'
        + '<td valign="top" style="padding:13px 0;font-size:15px;line-height:1.55;color:' + INK + ';border-bottom:1px solid ' + LINE + ';">' + value + '</td>'
        + '</tr>')
      .join('')
    + '</table>';
}
function signOff() {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:32px;border-top:1px solid ' + LINE + ';"><tr><td style="padding-top:20px;">'
    + '<p style="margin:0;line-height:1.6;">Best,<br><strong style="color:' + NAVY + ';">Anderson &amp; the Primi Math Team</strong></p>'
    + '</td></tr></table>';
}

// ---------- scannable structure helpers ----------
// Short intro, numbered sections, bullets, label/value tables.
// No paragraph longer than two lines of copy.
function intro(html) {
  return '<p style="margin:0 0 18px 0;font-size:16px;line-height:1.55;color:' + INK + ';">' + html + '</p>';
}
function note(html) {
  return '<p style="margin:14px 0 0 0;font-size:14px;line-height:1.55;color:' + MUTED + ';">' + html + '</p>';
}
function bullets(items) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 4px 0;">'
    + items.map((item) =>
        '<tr><td width="20" valign="top" style="padding:3px 0 7px 0;font-size:15px;line-height:1.55;font-weight:bold;color:' + NAVY + ';">\u25b8</td>'
        + '<td valign="top" style="padding:3px 0 7px 4px;font-size:15px;line-height:1.55;color:' + INK + ';">' + item + '</td></tr>')
      .join('')
    + '</table>';
}
function numbered(items) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 4px 0;">'
    + items.map((item, i) =>
        '<tr><td width="36" valign="top" style="padding:4px 0 12px 0;font-size:15px;line-height:1.55;font-weight:bold;color:' + NAVY + ';">' + (i + 1) + '.</td>'
        + '<td valign="top" style="padding:4px 0 12px 6px;font-size:15px;line-height:1.55;color:' + INK + ';">' + item + '</td></tr>')
      .join('')
    + '</table>';
}
// Two-column key facts. Email-safe table; cells stay readable on phones.
function factGrid(pairs) {
  const cell = ([label, value]) =>
    '<td width="50%" valign="top" style="padding:12px 14px 12px 0;border-bottom:1px solid ' + LINE + ';">'
    + '<div style="font-size:11px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:' + MUTED + ';margin-bottom:5px;">' + escHtml(label) + '</div>'
    + '<div style="font-size:15px;font-weight:bold;line-height:1.45;color:' + NAVY + ';">' + value + '</div></td>';
  let rows = '';
  for (let i = 0; i < pairs.length; i += 2) {
    rows += '<tr>' + cell(pairs[i]) + (pairs[i + 1] ? cell(pairs[i + 1]) : '<td width="50%" style="border-bottom:1px solid ' + LINE + ';">&nbsp;</td>') + '</tr>';
  }
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ' + LINE + ';margin:6px 0 4px 0;">' + rows + '</table>';
}
function scoringTable() {
  const row = (q, right, wrong) =>
    '<tr><td style="padding:9px 12px 9px 0;font-size:14px;font-weight:bold;color:' + NAVY + ';border-bottom:1px solid ' + LINE + ';">' + q + '</td>'
    + '<td align="right" style="padding:9px 12px;font-size:14px;color:' + INK + ';border-bottom:1px solid ' + LINE + ';">' + right + '</td>'
    + '<td align="right" style="padding:9px 0;font-size:14px;color:' + MUTED + ';border-bottom:1px solid ' + LINE + ';">' + wrong + '</td></tr>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ' + LINE + ';">'
    + '<tr><td style="padding:9px 12px 9px 0;font-size:11px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:' + MUTED + ';border-bottom:1px solid ' + LINE + ';">Questions</td>'
    + '<td align="right" style="padding:9px 12px;font-size:11px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:' + MUTED + ';border-bottom:1px solid ' + LINE + ';">Correct</td>'
    + '<td align="right" style="padding:9px 0;font-size:11px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:' + MUTED + ';border-bottom:1px solid ' + LINE + ';">Wrong</td></tr>'
    + row('1 to 5', '+5', '-2.5') + row('6 to 10', '+10', '-5') + row('11 to 15', '+15', '-7.5')
    + '</table>'
    + note('Blank: <strong>+1</strong> &middot; Maximum: <strong>150</strong> &middot; Faster finish wins a score tie.');
}
function unsubBlock(unsubscribeUrl) {
  if (!unsubscribeUrl) return '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px;border-top:1px solid ' + LINE + ';"><tr><td style="padding-top:16px;font-size:13px;line-height:1.55;color:' + MUTED + ';">'
    + 'No longer want contest emails? <a href="' + escHtml(unsubscribeUrl) + '" style="color:' + NAVY + ';font-weight:bold;">Unsubscribe here</a>. Account and purchase emails can still arrive.'
    + '</td></tr></table>';
}
const unsubText = (url) => url ? `\n\nNo longer want contest emails? Unsubscribe here:\n${url}` : '';
const SIGN_TEXT = '\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com';

function parentConfirmationEmail({ studentName, confirmUrl }) {
  const subject = 'Please confirm your email for Primi Math';
  const text =
    `Hi there,\n\n${studentName} signed up for Primi Math and gave this parent email.\n\nACTION\nConfirm this is the right parent email:\n${confirmUrl}\n\nKEY DETAIL\n- Link works for 24 hours.\n- Until confirmed: sign in and practice work.\n- Contest test does not start until confirmed.\n\nDid not expect this? Ignore it. Nothing changes.${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'PARENT CONFIRMATION', title: mailTitle('One quick click, please!'),
    body:
      intro('<strong>' + escHtml(studentName) + '</strong> signed up for Primi Math and gave this parent email.')
      + mailSection('1 &middot; Confirm', mailButton('Confirm parent email', confirmUrl))
      + mailSection('2 &middot; Key detail', bullets([
          'Link works for <strong>24 hours</strong>.',
          'Until confirmed: sign in and practice work.',
          'Contest test does not start until confirmed.',
        ]))
      + note('Didn\'t expect this? Ignore it. Nothing changes.')
      + signOff(),
  });
  return { subject, text, html };
}

function registrationDetailsEmail({ studentName, grade, divisionLabel, username, contestDate, contestDateLong }) {
  const subject = `You're registered for Primi Math - ${contestDateLong}`;
  const text =
    `Hi ${studentName}!\n\nYou are registered for Primi Math.\n\n1. KEY FACTS\nContest: ${contestDateLong}, online\nStart window: 12:00 PM to 8:00 PM CT\nTimer: your own 30 minutes, can run past 8:00 PM\nQuestions: 15, with 5 choices each\nStudent: ${studentName}, grade ${grade}, ${divisionLabel}\nPortal username: ${username}\n\n2. SCORING\nQ1-5: +5 correct, -2.5 wrong\nQ6-10: +10 correct, -5 wrong\nQ11-15: +15 correct, -7.5 wrong\nBlank: +1. Maximum: 150. Faster finish wins a score tie.\nScoring page: ${baseUrl()}/scoring.html\n\n3. PRIZES, EACH DIVISION\n1st: $50 Amazon card, 180 XP worth $8.97, $25 AoPS coupon, 6-month Brilliant Premium worth $180, Gold certificate\n2nd: $30 Amazon card, 120 XP worth $5.98, Silver certificate\n3rd: $20 Amazon card, 60 XP worth $2.99, Bronze certificate\nRaffle: score 20+ points, one drill pack worth $4.99\nEveryone: certificate and 20 registration XP\n\n4. FAIR PLAY\n- No calculators. Keep every page of scratch work.\n- Stay in the test window. Flags are reviewed by hand; you can appeal.\n- No copying, pasting, or developer tools.\n- Provisional top 3: upload all scratch work within 15 minutes.\n\n5. NEXT STEPS\n1. Practice in Mock Tests any time.\n2. Contest day: log in, check the rules box.\n3. Start anytime 12:00 PM to 8:00 PM CT.\n4. Score and certificate appear right after you submit.\n5. Official results and solutions: Friday after contest day.\n\nQuestions or name typo? help@primimath.com${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'REGISTRATION CONFIRMED', title: mailTitle('You\'re in, ' + escHtml(studentName) + '!'),
    body:
      intro('You are registered for Primi Math. Save this email for contest day.')
      + mailCallout('<strong>' + escHtml(contestDateLong) + '</strong><br>Start anytime <strong>12:00 PM to 8:00 PM CT</strong>. Your own 30-minute timer can run past 8:00 PM.')
      + mailSection('1 &middot; Key facts', factGrid([
          ['Student', escHtml(studentName)],
          ['Grade and division', 'Grade ' + escHtml(grade) + '<br>' + escHtml(divisionLabel)],
          ['Portal username', escHtml(username)],
          ['Format', '15 questions<br>5 choices each'],
          ['Start window', '12:00 PM to 8:00 PM CT'],
          ['Timer', 'Your own 30 minutes'],
        ]))
      + mailSection('2 &middot; Scoring', scoringTable()
          + note('<a href="' + baseUrl() + '/scoring.html" style="color:' + NAVY + ';font-weight:bold;">Full scoring page</a>'))
      + mailSection('3 &middot; Prizes, each division', detailsBox([
          ['1st', '$50 Amazon card &middot; 180 XP worth $8.97<br>$25 AoPS coupon &middot; 6-month Brilliant Premium worth $180<br>Gold certificate'],
          ['2nd', '$30 Amazon card &middot; 120 XP worth $5.98<br>Silver certificate'],
          ['3rd', '$20 Amazon card &middot; 60 XP worth $2.99<br>Bronze certificate'],
          ['Raffle', 'Score 20+ points. One drill pack worth $4.99.'],
          ['Everyone', 'Certificate and 20 registration XP.'],
        ]))
      + mailSection('4 &middot; Fair play', bullets([
          '<strong>No calculators.</strong> Keep every page of scratch work.',
          'Stay in the test window. Flags are reviewed by hand; you can appeal.',
          'No copying, pasting, or developer tools.',
          'Provisional top 3: upload all scratch work within <strong>15 minutes</strong>.',
        ]))
      + mailSection('5 &middot; Next steps', numbered([
          'Practice in <strong>Mock Tests</strong> any time.',
          'Contest day: log in and check the rules box.',
          'Start anytime <strong>12:00 PM to 8:00 PM CT</strong>.',
          'Score and certificate appear right after you submit.',
          'Official results and solutions: <strong>Friday after contest day</strong>.',
        ]))
      + note('Questions or a name typo? Write to <a href="mailto:help@primimath.com" style="color:' + NAVY + ';font-weight:bold;">help@primimath.com</a>.')
      + signOff(),
  });
  return { subject, text, html };
}

function forgotUsernameEmail({ studentName, username, accounts }) {
  const subject = 'Your Primi Math username';
  if (Array.isArray(accounts) && accounts.length > 1) {
    const lines = accounts.map((a) => `- ${a.studentName}: ${a.username}`).join('\n');
    const rows = accounts.map((a) => [a.studentName, '<strong>' + escHtml(a.username) + '</strong>']);
    return { subject, text: `Hi,\n\nUsernames for this parent email:\n\n${lines}\n\nDid not ask? Ignore this email. Nothing changed.${SIGN_TEXT}`,
      html: mailShell({ eyebrow: 'ACCOUNT HELP', title: mailTitle('Your usernames'), body:
        intro('Usernames for this parent email:')
        + mailSection('Usernames', detailsBox(rows))
        + note('Didn\'t ask? Ignore this email. Nothing changed.')
        + signOff() }) };
  }
  const text =
    `Hi,\n\nPortal username for ${studentName}:\n\n${username}\n\nDid not ask? Ignore this email. Nothing changed.${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'ACCOUNT HELP', title: mailTitle('Your username'),
    body:
      intro('Portal username for <strong>' + escHtml(studentName) + '</strong>:')
      + mailCallout('<span style="font-size:20px;font-weight:bold;color:' + NAVY + ';">' + escHtml(username) + '</span>')
      + note('Didn\'t ask? Ignore this email. Nothing about the account has changed.')
      + signOff(),
  });
  return { subject, text, html };
}

// ---------- contest reminder emails ----------
// Organizer-triggered, never automatic. Every reminder and results
// email carries a working unsubscribe link. No em/en dashes.
function reminderEmail({ type, divisionLabel, contestDateLong, nextContestDateLong, registrationOpensLong, unsubscribeUrl }) {
  const divisionLine = divisionLabel
    ? `Reminder for ${divisionLabel}.`
    : 'Reminder for an upcoming contest.';
  if (type === 'registration') {
    const subject = `Registration is open for Primi Math on ${nextContestDateLong}`;
    const text =
      `Hi there,\n\nRegistration is open for the next Primi Math contest.\n\nDATE\n${nextContestDateLong}\n${divisionLine}\n\nKEY FACTS\n- Free, grades 4 to 8, online\n- 15 questions, 30 minutes, maximum 150\n- Start anytime 12:00 PM to 8:00 PM CT\n- Certificate for every participant\n\nREGISTER (free, about 3 minutes)\n${baseUrl()}/register.html\n\nRegistration opened ${registrationOpensLong}. Register any time before contest day.${unsubText(unsubscribeUrl)}${SIGN_TEXT}`;
    const html = mailShell({
      eyebrow: 'REGISTRATION OPEN', title: mailTitle('Registration is open!'),
      body:
        intro('Registration is open for the next Primi Math contest.')
        + mailCallout('<strong>' + escHtml(nextContestDateLong) + '</strong><br>' + escHtml(divisionLine))
        + mailSection('Key facts', bullets([
            '<strong>Free</strong>, grades 4 to 8, online.',
            '15 questions, 30 minutes, maximum 150.',
            'Start anytime <strong>12:00 PM to 8:00 PM CT</strong>.',
            'Certificate for every participant.',
          ]))
        + mailButton('Register for free', baseUrl() + '/register.html')
        + note('Registration opened ' + escHtml(registrationOpensLong) + '. Register any time before contest day.')
        + unsubBlock(unsubscribeUrl)
        + signOff(),
    });
    return { subject, text, html };
  }
  const shortDate = contestDateLong.replace(/^\w+, /, '');
  const subject = `Primi Math is this Saturday, ${shortDate}`;
  const text =
    `Hi there,\n\nPrimi Math is this Saturday.\n\nDATE\nSaturday, ${shortDate}\n${divisionLine}\n\nCONTEST DAY\n- Start anytime 12:00 PM to 8:00 PM CT\n- Your own 30-minute timer, can run past 8:00 PM\n- 15 questions, 5 choices each, maximum 150\n- No calculators. Keep all scratch work.\n\nNOT REGISTERED YET?\nRegister free, about 3 minutes:\n${baseUrl()}/register.html\n\nALREADY REGISTERED?\n1. Log in Saturday with username and password.\n2. Check the rules box.\n3. Start in the window. Good luck!\n\nRaffle: score 20+ points. Official results and solutions: Friday after contest day.${unsubText(unsubscribeUrl)}${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'CONTEST WEEK', title: mailTitle('Primi Math is this Saturday!'),
    body:
      intro('Contest week is here. Here is the short version.')
      + mailCallout('<strong>Saturday, ' + escHtml(shortDate) + '</strong><br>' + escHtml(divisionLine))
      + mailSection('1 &middot; Contest day', bullets([
          'Start anytime <strong>12:00 PM to 8:00 PM CT</strong>.',
          'Your own 30-minute timer, can run past 8:00 PM.',
          '15 questions, 5 choices each, maximum 150.',
          '<strong>No calculators.</strong> Keep all scratch work.',
        ]))
      + mailSection('2 &middot; Not registered yet?', intro('Registration is free and takes about 3 minutes.') + mailButton('Register for free', baseUrl() + '/register.html'))
      + mailSection('3 &middot; Already registered?', numbered([
          'Log in Saturday with username and password.',
          'Check the rules box.',
          'Start in the window. <strong>Good luck!</strong>',
        ]))
      + note('Raffle: score 20+ points. Official results and solutions: Friday after contest day.')
      + unsubBlock(unsubscribeUrl)
      + signOff(),
  });
  return { subject, text, html };
}

function passwordResetEmail({ studentName, resetUrl, accounts }) {
  const subject = 'Reset your Primi Math password';
  if (Array.isArray(accounts) && accounts.length > 1) {
    const lines = accounts.map((a) => `${a.studentName} (${a.username}):\n${a.resetUrl}`).join('\n\n');
    const blocks = accounts.map((a) =>
      '<p style="margin:18px 0 0 0;font-size:15px;"><strong>' + escHtml(a.studentName) + '</strong> <span style="color:' + MUTED + '">(' + escHtml(a.username) + ')</span></p>'
      + mailButton('Choose a new password', a.resetUrl)).join('');
    return { subject, text: `Hi,\n\nUse the link for the right student. Each link works for 1 hour.\n\n${lines}\n\nDid not ask? Ignore this email.${SIGN_TEXT}`,
      html: mailShell({ eyebrow: 'ACCOUNT SECURITY', title: mailTitle('Reset your password'), body:
        intro('Use the link for the right student. Each link works for <strong>1 hour</strong>.')
        + blocks
        + note('Didn\'t ask? Ignore this email. Passwords stay the same.')
        + signOff() }) };
  }
  const text =
    `Hi,\n\nPassword reset requested for ${studentName}.\n\nACTION\nChoose a new password:\n${resetUrl}\n\nKEY DETAIL\nLink works for 1 hour.\n\nDid not ask? Ignore this email. Password stays the same.${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'ACCOUNT SECURITY', title: mailTitle('Reset your password'),
    body:
      intro('Password reset requested for <strong>' + escHtml(studentName) + '</strong>.')
      + mailSection('1 &middot; Choose a new password', mailButton('Choose a new password', resetUrl))
      + mailSection('2 &middot; Key detail', bullets(['Link works for <strong>1 hour</strong>.']))
      + note('Didn\'t ask? Ignore this email. The password stays the same.')
      + signOff(),
  });
  return { subject, text, html };
}

// ---------- official results email ----------
// Organizer-triggered Friday after contest day, at most once per
// contest. Public names are username and grade only.
function resultsEmail({ contestDateLong, nextContestDateLong, divisions, raffleWinner, solutionsUrl, hardestProblemUrl, unsubscribeUrl }) {
  const subject = `Official Primi Math results and solutions are ready - ${contestDateLong}`;
  const resultsUrl = baseUrl() + '/results.html';
  const solUrl = solutionsUrl ? (solutionsUrl.startsWith('http') ? solutionsUrl : baseUrl() + solutionsUrl) : resultsUrl;
  const hardUrl = hardestProblemUrl ? (hardestProblemUrl.startsWith('http') ? hardestProblemUrl : baseUrl() + hardestProblemUrl) : baseUrl() + '/journal.html';
  const placeName = (n) => n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : n + 'th';
  const divs = Array.isArray(divisions) ? divisions : [];
  const textTop = divs.map((d) => {
    const lines = (d.top3 || []).map((e) => `${placeName(e.place)}: ${e.username} (grade ${e.grade})`).join('\n');
    return `${d.label}\n${lines || 'See the Results page.'}`;
  }).join('\n\n');
  const medalLabel = { 1: 'Gold', 2: 'Silver', 3: 'Bronze' };
  const medalColor = { 1: '#8A6D1F', 2: '#6B7A90', 3: '#8A5A33' };
  const podium = (d) => {
    const rows = (d.top3 || []).map((e) =>
      '<tr>'
      + '<td width="110" valign="top" style="padding:11px 14px 11px 0;border-bottom:1px solid ' + LINE + ';"><span style="font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:' + (medalColor[e.place] || MUTED) + ';">' + placeName(e.place) + (medalLabel[e.place] ? ' &middot; ' + medalLabel[e.place] : '') + '</span></td>'
      + '<td valign="top" style="padding:11px 0;font-size:16px;font-weight:bold;color:' + NAVY + ';border-bottom:1px solid ' + LINE + ';">' + escHtml(e.username) + '</td>'
      + '<td width="76" align="right" valign="top" style="padding:11px 0 11px 14px;font-size:14px;color:' + MUTED + ';border-bottom:1px solid ' + LINE + ';">Grade ' + escHtml(e.grade) + '</td>'
      + '</tr>').join('');
    return rows
      ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ' + LINE + ';">' + rows + '</table>'
      : '<p style="margin:0;">See the Results page.</p>';
  };
  const raffleText = raffleWinner ? `Raffle winner: ${raffleWinner}. One drill pack worth $4.99.` : 'Raffle winner is posted on the Results page. One drill pack worth $4.99.';
  const text = `Hi there,\n\nOfficial results and solutions are ready.\nContest: ${contestDateLong}\n\n1. RESULTS AND SOLUTIONS\nResults: ${resultsUrl}\nSolutions: ${solUrl}\nHardest Problem Breakdown: ${hardUrl}\n\n2. PODIUM, USERNAME AND GRADE ONLY\n${textTop}\n\n3. RAFFLE\n${raffleText}\n\n4. PRIZES, XP, AND CERTIFICATES\n1st each division: $50 Amazon card, 180 XP worth $8.97, $25 AoPS coupon, 6-month Brilliant Premium worth $180, Gold certificate\n2nd: $30 Amazon card, 120 XP worth $5.98, Silver certificate\n3rd: $20 Amazon card, 60 XP worth $2.99, Bronze certificate\nPlacement XP and medal certificates are live in student accounts.\nPrize delivery details go to winning families by parent email.\n\n5. SPONSORS\nThank you to AoPS and Brilliant.\n\n6. NEXT CONTEST\n${nextContestDateLong}. Registration is free:\n${baseUrl()}/register.html${unsubText(unsubscribeUrl)}${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'OFFICIAL RESULTS',
    title: mailTitle('Official results and solutions are ready!'),
    body:
      intro('Official results and solutions are ready for <strong>' + escHtml(contestDateLong) + '</strong>.')
      + mailSection('1 &middot; Results and solutions',
          mailButton('See official results', resultsUrl)
          + mailButton('Read official solutions', solUrl, true)
          + note('Also: <a href="' + escHtml(hardUrl) + '" style="color:' + NAVY + ';font-weight:bold;">Hardest Problem Breakdown</a> in the Journal.'))
      + divs.map((d, i) => mailSection((i + 2) + ' &middot; ' + escHtml(d.label) + ' podium', podium(d))).join('')
      + mailSection((divs.length + 2) + ' &middot; Raffle', mailCallout('<strong>' + escHtml(raffleText) + '</strong>'))
      + mailSection((divs.length + 3) + ' &middot; Prizes, XP, and certificates', detailsBox([
          ['1st, each division', '$50 Amazon card &middot; 180 XP worth $8.97<br>$25 AoPS coupon &middot; 6-month Brilliant Premium worth $180<br>Gold certificate'],
          ['2nd, each division', '$30 Amazon card &middot; 120 XP worth $5.98<br>Silver certificate'],
          ['3rd, each division', '$20 Amazon card &middot; 60 XP worth $2.99<br>Bronze certificate'],
        ]) + bullets([
          'Placement XP and medal certificates are <strong>live in student accounts</strong>.',
          'Prize delivery details go to winning families by parent email.',
          'Every participant certificate and 20 registration XP remain in the portal.',
        ]))
      + mailSection((divs.length + 4) + ' &middot; Sponsors', intro('Thank you to <strong>AoPS</strong> and <strong>Brilliant</strong>, and to every student who solved with us.'))
      + mailSection((divs.length + 5) + ' &middot; Next contest',
          mailCallout('<strong>' + escHtml(nextContestDateLong) + '</strong><br>Registration is free.')
          + mailButton('Register for the next contest', baseUrl() + '/register.html'))
      + unsubBlock(unsubscribeUrl)
      + signOff(),
  });
  return { subject, text, html };
}


// ---------- contest-day morning email (Anderson pick 1) ----------
// Registered parents only. Organizer-triggered contest morning, once
// per contest. Contest email: carries unsubscribe, honors suppression.
function contestDayEmail({ studentName, username, divisionLabel, contestDateLong, unsubscribeUrl }) {
  const subject = `Primi Math is today - ${contestDateLong}`;
  const portalUrl = baseUrl() + '/portal.html';
  const text =
`Hi there,

Primi Math is today. ${studentName} (@${username}) is registered for ${divisionLabel}.

1. START WINDOW
Today, ${contestDateLong}
Start anytime 12:00 PM to 8:00 PM CT
Your own 30-minute timer starts when you begin and can run past 8:00 PM.

2. HOW TO START
1. Open the testing portal: ${portalUrl}
2. Log in with username and password.
3. Check the rules box.
4. Begin when ready. Good luck!

3. CONTEST DAY RULES
- 15 questions, 5 choices each, maximum 150.
- No calculators. Keep every page of scratch work.
- Provisional top 3: upload all scratch work within 15 minutes after finishing.

4. AFTER SUBMITTING
- Score and participation certificate appear right away.
- Official results and solutions: Friday after contest day.
- Raffle: score 20+ points for one drill pack worth $4.99.${unsubText(unsubscribeUrl)}${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'CONTEST DAY', title: mailTitle('Primi Math is today!'),
    body:
      intro('<strong>' + escHtml(studentName) + '</strong> (@' + escHtml(username) + ') is registered for <strong>' + escHtml(divisionLabel) + '</strong>.')
      + mailCallout('<strong>Today, ' + escHtml(contestDateLong) + '</strong><br>Start anytime <strong>12:00 PM to 8:00 PM CT</strong>. Your own 30-minute timer can run past 8:00 PM.')
      + mailSection('1 &middot; How to start', numbered([
          'Open the <strong>testing portal</strong> below.',
          'Log in with username and password.',
          'Check the rules box.',
          'Begin when ready. <strong>Good luck!</strong>',
        ]) + mailButton('Open the testing portal', portalUrl))
      + mailSection('2 &middot; Contest day rules', bullets([
          '15 questions, 5 choices each, maximum 150.',
          '<strong>No calculators.</strong> Keep every page of scratch work.',
          'Provisional top 3: upload all scratch work within <strong>15 minutes</strong> after finishing.',
        ]))
      + mailSection('3 &middot; After submitting', bullets([
          'Score and participation certificate appear right away.',
          'Official results and solutions: <strong>Friday after contest day</strong>.',
          'Raffle: score 20+ points for one drill pack worth $4.99.',
        ]))
      + unsubBlock(unsubscribeUrl)
      + signOff(),
  });
  return { subject, text, html };
}

// ---------- prize winner email (Anderson pick 3) ----------
// Private, one winning family at a time. Organizer-triggered after
// official results. Transactional prize fulfillment: no unsubscribe,
// help contact instead. NEVER include gift card or coupon codes.
function prizeWinnerEmail({ studentName, username, grade, divisionLabel, contestDateLong, place, isRaffle }) {
  const placeName = place === 1 ? '1st' : place === 2 ? '2nd' : place === 3 ? '3rd' : '';
  const medal = place === 1 ? 'Gold' : place === 2 ? 'Silver' : place === 3 ? 'Bronze' : '';
  const prizeRows = place === 1
    ? ['$50 Amazon gift card', '180 XP worth $8.97', '$25 AoPS coupon', '6-month Brilliant Premium worth $180', 'Gold certificate']
    : place === 2
      ? ['$30 Amazon gift card', '120 XP worth $5.98', 'Silver certificate']
      : place === 3
        ? ['$20 Amazon gift card', '60 XP worth $2.99', 'Bronze certificate']
        : [];
  if (isRaffle) prizeRows.push('Raffle prize: one drill pack worth $4.99');
  const headline = placeName
    ? `${studentName} placed ${placeName} in ${divisionLabel}!`
    : `${studentName} won the Primi Math raffle!`;
  const subject = placeName
    ? `Prize winner: ${placeName} place in ${divisionLabel} - Primi Math`
    : 'Prize winner: Primi Math raffle';
  const text =
`Hi there,

${headline}
Contest: ${contestDateLong}
Student: ${studentName} (@${username}), grade ${grade}, ${divisionLabel}

1. PRIZES
${prizeRows.map((x) => '- ' + x).join('\n')}

2. NEXT STEPS
1. Reply to this email from the parent email on the account to confirm delivery details.
2. We never send gift card or coupon codes in this email.
3. After parent confirmation, prize delivery details are sent separately and securely.
4. Placement XP and the ${medal || 'participation'} certificate are in the student account.

3. SPONSORS
Thank you to AoPS and Brilliant for supporting Primi Math prizes.

Questions? help@primimath.com${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'PRIZE WINNER', title: mailTitle(escHtml(headline)),
    body:
      intro('Official results are final for <strong>' + escHtml(contestDateLong) + '</strong>. This email is private to your family.')
      + mailSection('1 &middot; Student', factGrid([
          ['Student', escHtml(studentName) + '<br>@' + escHtml(username)],
          ['Grade and division', 'Grade ' + escHtml(grade) + '<br>' + escHtml(divisionLabel)],
          ['Result', placeName ? placeName + ' place &middot; ' + medal : 'Raffle winner'],
          ['Contest', escHtml(contestDateLong)],
        ]))
      + mailSection('2 &middot; Prizes', bullets(prizeRows.map((x) => escHtml(x))))
      + mailSection('3 &middot; Next steps', numbered([
          'Reply from the <strong>parent email on the account</strong> to confirm delivery details.',
          'We <strong>never send gift card or coupon codes</strong> in this email.',
          'After parent confirmation, delivery details are sent separately and securely.',
          'Placement XP and the <strong>' + escHtml(medal || 'participation') + ' certificate</strong> are in the student account.',
        ]))
      + mailSection('4 &middot; Sponsors', intro('Thank you to <strong>AoPS</strong> and <strong>Brilliant</strong> for supporting Primi Math prizes.'))
      + note('Questions? Write to <a href="mailto:help@primimath.com" style="color:' + NAVY + ';font-weight:bold;">help@primimath.com</a>.')
      + signOff(),
  });
  return { subject, text, html };
}

// ---------- certificate ready email (Anderson pick 7) ----------
// After official results, when the final certificate is ready.
// Organizer-triggered once per contest. Account record: certificate
// stays in the portal even if contest emails are unsubscribed.
function certificateReadyEmail({ studentName, username, grade, divisionLabel, contestDateLong, nextContestDateLong, place, certificateType, solutionsUrl, unsubscribeUrl }) {
  const placeName = place === 1 ? '1st' : place === 2 ? '2nd' : place === 3 ? '3rd' : '';
  const certLabel = certificateType === 'gold' ? 'Gold certificate'
    : certificateType === 'silver' ? 'Silver certificate'
    : certificateType === 'bronze' ? 'Bronze certificate'
    : 'Participation certificate';
  const subject = `Your Primi Math certificate is ready - ${contestDateLong}`;
  const certUrl = baseUrl() + '/certificate.html';
  const resultsUrl = baseUrl() + '/results.html';
  const solUrl = solutionsUrl ? (solutionsUrl.startsWith('http') ? solutionsUrl : baseUrl() + solutionsUrl) : resultsUrl;
  const resultLine = placeName ? `${placeName} place, ${certLabel}` : certLabel;
  const text =
`Hi there,

The final Primi Math certificate is ready.
Contest: ${contestDateLong}
Student: ${studentName} (@${username}), grade ${grade}, ${divisionLabel}
Certificate: ${resultLine}

1. CERTIFICATE
Open it here (log in first):
${certUrl}
The certificate stays in the student account.

2. RESULTS AND SOLUTIONS
Official results: ${resultsUrl}
Official solutions: ${solUrl}

3. NEXT CONTEST
${nextContestDateLong}. Registration is free:
${baseUrl()}/register.html${unsubText(unsubscribeUrl)}${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'CERTIFICATE READY', title: mailTitle('Your certificate is ready!'),
    body:
      intro('The final certificate is ready for <strong>' + escHtml(studentName) + '</strong>.')
      + mailSection('1 &middot; Certificate', factGrid([
          ['Student', escHtml(studentName) + '<br>@' + escHtml(username)],
          ['Grade and division', 'Grade ' + escHtml(grade) + '<br>' + escHtml(divisionLabel)],
          ['Certificate', escHtml(resultLine)],
          ['Contest', escHtml(contestDateLong)],
        ]) + mailButton('Open the certificate', certUrl)
        + note('Log in first. The certificate stays in the student account, even if contest emails are unsubscribed.'))
      + mailSection('2 &middot; Results and solutions',
          mailButton('See official results', resultsUrl)
          + mailButton('Read official solutions', solUrl, true))
      + mailSection('3 &middot; Next contest',
          mailCallout('<strong>' + escHtml(nextContestDateLong) + '</strong><br>Registration is free.')
          + mailButton('Register for the next contest', baseUrl() + '/register.html'))
      + unsubBlock(unsubscribeUrl)
      + signOff(),
  });
  return { subject, text, html };
}

function bundlePurchaseEmail({ studentName, username, bundleName, priceLabel, includes }) {
  const subject = `Primi Math bundle receipt: ${bundleName}`;
  const list = includes || [];
  const text = `Hi there,\n\nBundle purchase confirmed.\n\nRECEIPT\nStudent: ${studentName} (@${username})\nBundle: ${bundleName}\nPaid: ${priceLabel}\n\nINCLUDES\n${list.map((x) => '- ' + x).join('\n')}\n\nKEY DETAIL\n- Everything is already added to the student account.\n- Credits wait in Shop, Bundles tab, until the student chooses.\n- Bundle XP never changes score, placement, prize, or badge.\n\nQuestions? help@primimath.com${SIGN_TEXT}`;
  const html = mailShell({
    eyebrow: 'PURCHASE RECEIPT', title: mailTitle('Bundle receipt'),
    body:
      intro('Bundle purchase confirmed. Everything is already added.')
      + mailSection('1 &middot; Receipt', factGrid([
          ['Student', escHtml(studentName) + '<br>@' + escHtml(username)],
          ['Bundle', escHtml(bundleName)],
          ['Paid', escHtml(priceLabel)],
          ['Status', 'Added to account'],
        ]))
      + mailSection('2 &middot; Includes', bullets(list.map((x) => escHtml(x))))
      + mailSection('3 &middot; Key detail', bullets([
          'Credits wait in <strong>Shop, Bundles tab</strong>, until the student chooses.',
          'Bundle XP never changes score, placement, prize, or badge.',
        ]))
      + note('Questions? Write to <a href="mailto:help@primimath.com" style="color:' + NAVY + ';font-weight:bold;">help@primimath.com</a>.')
      + signOff(),
  });
  return { subject, text, html };
}

module.exports = {
  isConfigured,
  getOutbox,
  clearOutbox,
  sendMail,
  baseUrl,
  REGISTRATION_BCC,
  parentConfirmationEmail,
  registrationDetailsEmail,
  forgotUsernameEmail,
  passwordResetEmail,
  reminderEmail,
  resultsEmail,
  contestDayEmail,
  prizeWinnerEmail,
  certificateReadyEmail,
  bundlePurchaseEmail,
};
