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
// (site colors: navy #070B14, lime #C6F24E, gold #E8C468) with the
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

// Shared HTML shell: navy header, white card, small footer.
function mailShell({ title, body }) {
  return '<!DOCTYPE html><html><body style="margin:0;padding:0;background:#F4F6FA;font-family:Arial,Helvetica,sans-serif;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FA;padding:24px 12px;">'
    + '<tr><td align="center">'
    + '<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;">'
    + '<tr><td style="background:#070B14;padding:22px 28px;">'
    + '<div style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:1px;">PRIMI MATH<span style="color:#C6F24E;">.</span></div>'
    + '<div style="color:#9AA7B8;font-size:13px;margin-top:4px;">A free triannual math competition, grades 4 to 8</div>'
    + '</td></tr>'
    + '<tr><td style="padding:28px 28px 8px 28px;color:#1A2233;font-size:16px;line-height:1.55;">'
    + title
    + body
    + '</td></tr>'
    + '<tr><td style="padding:8px 28px 24px 28px;color:#6B7A90;font-size:13px;line-height:1.5;border-top:1px solid #E8ECF3;">'
    + 'Primi Math LLC<br>Questions? Write to <a href="mailto:help@primimath.com" style="color:#1A2233;">help@primimath.com</a> &middot; <a href="https://primimath.com" style="color:#1A2233;">primimath.com</a>'
    + '</td></tr>'
    + '</table></td></tr></table></body></html>';
}

function mailButton(label, url) {
  return '<p style="text-align:center;margin:24px 0 8px 0;">'
    + '<a href="' + escHtml(url) + '" style="display:inline-block;background:#C6F24E;color:#070B14;font-size:17px;font-weight:bold;text-decoration:none;padding:13px 30px;border-radius:999px;">' + escHtml(label) + '</a></p>'
    + '<p style="font-size:13px;color:#6B7A90;text-align:center;">Button not working? Paste this link into your browser:<br><a href="' + escHtml(url) + '" style="color:#1A2233;word-break:break-all;">' + escHtml(url) + '</a></p>';
}

function detailsBox(rows) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FA;border-radius:10px;margin:18px 0;">'
    + rows.map(([label, value]) =>
        '<tr><td style="padding:10px 16px;font-size:15px;line-height:1.45;">'
        + '<span style="color:#6B7A90;">' + escHtml(label) + '</span><br><strong style="color:#1A2233;">' + value + '</strong></td></tr>')
      .join('')
    + '</table>';
}

function signOff() {
  return '<p style="margin-top:22px;">Good luck, and have fun solving!<br><strong>Anderson &amp; the Primi Math Team</strong></p>';
}

function parentConfirmationEmail({ studentName, confirmUrl }) {
  const subject = 'Please confirm your email for Primi Math';
  const text =
    `Hi there,\n\n${studentName} just signed up for Primi Math, the free triannual math competition for grades 4-8, and gave this email address as the parent / guardian email.\n\nPlease confirm this is the right parent email by clicking this link:\n${confirmUrl}\n\nThe link works for 24 hours. Until you confirm, ${studentName} can sign in and use practice tests, but cannot start a contest test.\n\nIf you did not expect this email, you can ignore it - no account change happens without confirmation.\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com`;
  const html = mailShell({
    title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">One quick click, please!</h1>',
    body:
      '<p style="margin:0 0 12px 0;"><strong>' + escHtml(studentName) + '</strong> just signed up for Primi Math and gave this email as the parent / guardian email.</p>'
      + '<p style="margin:0 0 12px 0;">Please confirm this is the right parent email:</p>'
      + mailButton('Confirm parent email', confirmUrl)
      + '<p style="margin:16px 0 0 0;">The link works for <strong>24 hours</strong>. Until you confirm, ' + escHtml(studentName) + ' can sign in and practice, but can\'t start a contest test.</p>'
      + '<p style="margin:12px 0 0 0;font-size:14px;color:#6B7A90;">Didn\'t expect this email? Just ignore it, nothing changes without confirmation.</p>'
      + signOff(),
  });
  return { subject, text, html };
}

function registrationDetailsEmail({ studentName, grade, divisionLabel, username, contestDate, contestDateLong }) {
  const subject = `You're registered for Primi Math - ${contestDateLong}`;
  const text =
    `Hi ${studentName}!\n\nYou're officially in for Primi Math on ${contestDateLong}! Here is everything you need for contest day.\n\nYOUR DETAILS\nStudent: ${studentName}\nGrade & Division: Grade ${grade} - ${divisionLabel}\nPortal username: ${username}\nContest: ${contestDateLong}, online. Start anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM.\nFormat: 15 questions, 5 choices each, maximum 150. Blank: +1. Faster finish wins a score tie. Scoring: ${baseUrl()}/scoring.html\nXP: registering earned you 20 XP for this contest. Placement XP is 180 for 1st, 120 for 2nd, and 60 for 3rd in your division, added when official results are published. XP Shop: ${baseUrl()}/shop.html#xp-shop\nPrizes per division: 1st: $50 Amazon gift card, 180 XP, $25 AoPS coupon, 6-month Brilliant Premium, gold certificate. 2nd: $30 Amazon gift card, 120 XP, silver certificate. 3rd: $20 Amazon gift card, 60 XP, bronze certificate. Raffle: Score 20 or more points. One winner gets one drill pack. Everyone: Certificate for every participant and 20 XP for registration.\n\nFAIR PLAY (the short version)\n- No calculators. Scratch paper and pencils are encouraged. Keep every page of scratch work.\n- Do not switch tabs or click outside the test window. Flags are reviewed by hand before they affect prizes, and you can appeal a flag.\n- No copying, pasting, or developer tools. Your test is watermarked with your username and student ID, and per-problem timing is recorded.\n- If you finish in the provisional top 3 in your division, upload photos or scans of all of your scratch work within 15 minutes after finishing.\n\nWHAT HAPPENS NEXT\nLog in to the portal with your username and password on contest day, check the rules box, and begin anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. You will see your score right after you submit, and you can download your participation certificate with your name on it. Official results and the complete PDF solution guide are published on the Friday after contest day, within the same week, and the Journal publishes a Hardest Problem Breakdown. To enter the raffle, submit the test and score 20 or more points. Each student gets one entry, and duplicate accounts or duplicate entries are removed before the drawing.\n\nWant to practice first? Try a full 15-question practice set any time in Mock Tests on primimath.com.\n\nQuestions, or need to fix a typo in your name before certificates are made? Write to help@primimath.com.\n\nGood luck, and have fun solving!\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC`;
  const html = mailShell({
    title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">You\'re in, ' + escHtml(studentName) + '!</h1>',
    body:
      '<p style="margin:0 0 12px 0;">You\'re officially registered for Primi Math on <strong>' + escHtml(contestDateLong) + '</strong>. Here\'s everything you need for contest day.</p>'
      + detailsBox([
          ['Student', escHtml(studentName)],
          ['Grade & Division', 'Grade ' + escHtml(grade) + ' &middot; ' + escHtml(divisionLabel)],
          ['Portal username', escHtml(username)],
          ['Contest', escHtml(contestDateLong) + ', online. Start anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM.'],
          ['Format', '15 questions, 5 choices each, maximum 150. Blank: +1. Faster finish wins a score tie. <a href="' + baseUrl() + '/scoring.html">Scoring page</a>'],
          ['XP', 'Registering earned you 20 XP for this contest. Placement XP: 1st 180 XP, 2nd 120 XP, 3rd 60 XP, added when official results are published. <a href="' + baseUrl() + '/xp-shop.html">XP Shop</a>'],
          ['Prizes', 'Per division: 1st: $50 Amazon gift card, 180 XP, $25 AoPS coupon, 6-month Brilliant Premium, gold certificate. 2nd: $30 Amazon gift card, 120 XP, silver certificate. 3rd: $20 Amazon gift card, 60 XP, bronze certificate. Raffle: Score 20 or more points. One winner gets one drill pack. Everyone: Certificate for every participant and 20 XP for registration.'],
        ])
      + '<h2 style="font-size:17px;margin:18px 0 8px 0;color:#070B14;">Fair play, the short version</h2>'
      + '<ul style="margin:0 0 12px 0;padding-left:20px;">'
      + '<li style="margin-bottom:6px;"><strong>No calculators.</strong> Scratch paper and pencils are encouraged. Keep every page of scratch work.</li>'
      + '<li style="margin-bottom:6px;">Do not switch tabs or click outside the test window. Flags are reviewed by hand before they affect prizes, and you can appeal a flag.</li>'
      + '<li style="margin-bottom:6px;"><strong>No copying, pasting, or developer tools.</strong> Your test is watermarked with your username and student ID, and per-problem timing is recorded.</li>'
      + '<li>If you finish in the provisional top 3 in your division, upload photos or scans of all of your scratch work within 15 minutes after finishing.</li>'
      + '</ul>'
      + '<h2 style="font-size:17px;margin:18px 0 8px 0;color:#070B14;">What happens next</h2>'
      + '<p style="margin:0 0 12px 0;">On contest day, log in to the portal with your username and password, check the rules box, and begin anytime <strong>12:00 PM to 8:00 PM CT</strong> on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. You will see your score right after you submit, and you can download your participation certificate. Official results and the complete PDF solution guide are published on the Friday after contest day, within the same week, and the Journal publishes a Hardest Problem Breakdown.</p>'
      + '<p style="margin:0 0 12px 0;">To enter the raffle, submit the test and score 20 or more points. Each student gets one entry, and duplicate accounts or duplicate entries are removed before the drawing.</p>'
      + '<p style="margin:0 0 12px 0;"><em>Tip:</em> close other tabs before you start, and try a full practice set any time in <strong>Mock Tests</strong> on primimath.com.</p>'
      + signOff(),
  });
  return { subject, text, html };
}

function forgotUsernameEmail({ studentName, username, accounts }) {
  const subject = 'Your Primi Math username';
  if (Array.isArray(accounts) && accounts.length > 1) {
    const lines = accounts.map((a) => `- ${a.studentName}: ${a.username}`).join('\n');
    const rows = accounts.map((a) => [a.studentName, a.username]);
    return { subject, text: `Hi,\n\nSomeone asked for the Primi Math portal usernames for this parent email.\n\n${lines}\n\nIf that wasn't you, you can ignore this email.\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com`, html: mailShell({ title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">Your usernames</h1>', body: '<p style="margin:0 0 12px 0;">Someone asked for the Primi Math portal usernames for this parent email.</p>' + detailsBox(rows) + signOff() }) };
  }
  const text =
    `Hi,\n\nSomeone asked for the Primi Math portal username for ${studentName}.\n\nPortal username: ${username}\n\nIf that wasn't you, you can ignore this email - nothing about the account has changed.\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com`;
  const html = mailShell({
    title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">Your username</h1>',
    body:
      '<p style="margin:0 0 12px 0;">Someone asked for the Primi Math portal username for <strong>' + escHtml(studentName) + '</strong>.</p>'
      + detailsBox([['Portal username', escHtml(username)]])
      + '<p style="margin:12px 0 0 0;font-size:14px;color:#6B7A90;">If that wasn\'t you, just ignore this email. Nothing about the account has changed.</p>'
      + signOff(),
  });
  return { subject, text, html };
}

// ---------- contest reminder emails (Dec 7, 2026) ----------
// Two organizer-triggered reminder types, never automatic:
//   registration: registration for the NEXT contest just opened.
//   contest-week: the current contest is this Saturday.
// Every reminder carries an unsubscribe link built from a per-email
// token (unsubscribeUrl). No em/en dashes in any copy here.
function reminderEmail({ type, divisionLabel, contestDateLong, nextContestDateLong, registrationOpensLong, unsubscribeUrl }) {
  const divisionLine = divisionLabel
    ? `You signed up for a reminder about ${divisionLabel}.`
    : 'You signed up for a reminder about an upcoming contest.';
  if (type === 'registration') {
    const subject = `Registration is open for Primi Math on ${nextContestDateLong}`;
    const text =
      `Hi there,\n\nGood news: registration is now open for the next Primi Math contest on ${nextContestDateLong}.\n\n${divisionLine}\n\nPrimi Math is a free triannual math competition for grades 4 to 8. Fifteen multiple choice questions in 30 minutes, online, with a certificate for every participant. Start anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. Each question has 5 choices: questions 1 to 5 are worth +5 points each if correct, questions 6 to 10 are worth +10 points each, and questions 11 to 15 are worth +15 points each, blank +1 point, wrong -2.5 points on questions 1 to 5, -5 points on questions 6 to 10, and -7.5 points on questions 11 to 15, maximum score 150. Ties are broken by time. If scores are tied, the student who finished faster ranks higher. An exact tie on score and time shares the place.\n\nRegister here (it takes around three minutes, and it is free):\n${baseUrl()}/register.html\n\nRegistration opened ${registrationOpensLong}, the day after our last contest. Spots are free, and you can register any time before contest day.\n\nNo longer want reminders? Unsubscribe here:\n${unsubscribeUrl}\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com`;
    const html = mailShell({
      title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">Registration is open!</h1>',
      body:
        '<p style="margin:0 0 12px 0;">Good news: registration is now open for the next Primi Math contest on <strong>' + escHtml(nextContestDateLong) + '</strong>.</p>'
        + '<p style="margin:0 0 12px 0;">' + escHtml(divisionLine) + '</p>'
        + '<p style="margin:0 0 12px 0;">Primi Math is a free triannual math competition for grades 4 to 8. Fifteen multiple choice questions in 30 minutes, online, with a certificate for every participant. Start anytime <strong>12:00 PM to 8:00 PM CT</strong> on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. Each question has 5 choices: questions 1 to 5 are worth +5 points each if correct, questions 6 to 10 are worth +10 points each, and questions 11 to 15 are worth +15 points each, blank +1 point, wrong -2.5 points on questions 1 to 5, -5 points on questions 6 to 10, and -7.5 points on questions 11 to 15, maximum score 150. Ties are broken by time. If scores are tied, the student who finished faster ranks higher. An exact tie on score and time shares the place.</p>'
        + mailButton('Register for free', baseUrl() + '/register.html')
        + '<p style="margin:16px 0 0 0;">Registration opened ' + escHtml(registrationOpensLong) + ', the day after our last contest. Spots are free, and you can register any time before contest day.</p>'
        + '<p style="margin:16px 0 0 0;font-size:14px;color:#6B7A90;">No longer want reminders? <a href="' + escHtml(unsubscribeUrl) + '" style="color:#1A2233;">Unsubscribe here</a>.</p>'
        + signOff(),
    });
    return { subject, text, html };
  }
  const subject = `Primi Math is this Saturday, ${contestDateLong.replace(/^\w+, /, '')}`;
  const text =
    `Hi there,\n\nPrimi Math is this Saturday, ${contestDateLong.replace(/^\w+, /, '')}!\n\n${divisionLine}\n\nIf you have not registered yet, there is still time. Registration is free and takes around three minutes:\n${baseUrl()}/register.html\n\nContest day details: 15 multiple choice questions, each with 5 choices, online. Start anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. Scoring: questions 1 to 5 are worth +5 points each if correct, questions 6 to 10 are worth +10 points each, and questions 11 to 15 are worth +15 points each. Blank: +1 point. Wrong: -2.5 points on questions 1 to 5, -5 points on questions 6 to 10, and -7.5 points on questions 11 to 15. Use Clear Selection to return a question to blank. Maximum score: 150. Ties are broken by time. If scores are tied, the student who finished faster ranks higher. An exact tie on score and time shares the place. No calculators. Scratch paper and pencils are encouraged, and students should keep every page of scratch work. Students who finish in the provisional top 3 in a division must upload photos or scans of all of their scratch work within 15 minutes after finishing. Every participant gets a certificate with their name on it. To enter the raffle, submit the test and score 20 or more points. Each student gets one entry, and duplicate accounts or duplicate entries are removed before the drawing. Official results and the complete PDF solution guide are published on the Friday after contest day, within the same week, and the Journal publishes a Hardest Problem Breakdown.\n\nAlready registered? Log in to the testing portal on Saturday with your username and password, check the rules box, and begin anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. Good luck!\n\nNo longer want reminders? Unsubscribe here:\n${unsubscribeUrl}\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com`;
  const html = mailShell({
    title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">Primi Math is this Saturday!</h1>',
    body:
      '<p style="margin:0 0 12px 0;">Primi Math is this <strong>Saturday, ' + escHtml(contestDateLong.replace(/^\w+, /, '')) + '</strong>!</p>'
      + '<p style="margin:0 0 12px 0;">' + escHtml(divisionLine) + '</p>'
      + '<p style="margin:0 0 12px 0;">If you have not registered yet, there is still time. Registration is free and takes around three minutes.</p>'
      + mailButton('Register for free', baseUrl() + '/register.html')
      + '<p style="margin:16px 0 0 0;">Contest day details: <strong>15 multiple choice questions, each with 5 choices</strong>, online. Start anytime <strong>12:00 PM to 8:00 PM CT</strong> on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. Scoring: questions 1 to 5 are worth +5 points each if correct, questions 6 to 10 are worth +10 points each, and questions 11 to 15 are worth +15 points each. Blank: +1 point. Wrong: -2.5 points on questions 1 to 5, -5 points on questions 6 to 10, and -7.5 points on questions 11 to 15. Use Clear Selection to return a question to blank. Maximum score: 150. Ties are broken by time. If scores are tied, the student who finished faster ranks higher. An exact tie on score and time shares the place.</p>'
      + '<p style="margin:12px 0 0 0;">No calculators. Scratch paper and pencils are encouraged, and students should keep every page of scratch work. Students who finish in the provisional top 3 in a division must upload photos or scans of all of their scratch work within 15 minutes after finishing. Every participant gets a certificate with their name on it.</p>'
      + '<p style="margin:12px 0 0 0;">To enter the raffle, submit the test and score 20 or more points. Each student gets one entry, and duplicate accounts or duplicate entries are removed before the drawing. Official results and the complete PDF solution guide are published on the Friday after contest day, within the same week, and the Journal publishes a Hardest Problem Breakdown.</p>'
      + '<p style="margin:12px 0 0 0;">Already registered? Log in to the testing portal on Saturday with your username and password, check the rules box, and begin anytime 12:00 PM to 8:00 PM CT on contest day. Your own 30-minute timer starts when you begin and can run past 8:00 PM. Good luck!</p>'
      + '<p style="margin:16px 0 0 0;font-size:14px;color:#6B7A90;">No longer want reminders? <a href="' + escHtml(unsubscribeUrl) + '" style="color:#1A2233;">Unsubscribe here</a>.</p>'
      + signOff(),
  });
  return { subject, text, html };
}

function passwordResetEmail({ studentName, resetUrl, accounts }) {
  const subject = 'Reset your Primi Math password';
  if (Array.isArray(accounts) && accounts.length > 1) {
    const lines = accounts.map((a) => `${a.studentName} (${a.username}):\n${a.resetUrl}`).join('\n\n');
    const buttons = accounts.map((a) => '<p style="margin:16px 0 0 0;"><strong>' + escHtml(a.studentName) + '</strong> (' + escHtml(a.username) + ')</p>' + mailButton('Choose a new password', a.resetUrl)).join('');
    return { subject, text: `Hi,\n\nSomeone asked to reset Primi Math passwords for accounts using this parent email. Use the link for the right student:\n\n${lines}\n\nEach link works for 1 hour. If you did not ask for this, ignore this email.\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com`, html: mailShell({ title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">Reset your password</h1>', body: '<p style="margin:0 0 12px 0;">Use the link for the right student. Each link works for <strong>1 hour</strong>.</p>' + buttons + signOff() }) };
  }
  const text =
    `Hi,\n\nSomeone asked to reset the password for ${studentName}'s Primi Math account.\n\nClick this link to choose a new password:\n${resetUrl}\n\nThe link works for 1 hour. If you did not ask for this, you can ignore this email - the password stays the same.\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC\nhelp@primimath.com`;
  const html = mailShell({
    title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">Reset your password</h1>',
    body:
      '<p style="margin:0 0 12px 0;">Someone asked to reset the password for <strong>' + escHtml(studentName) + '</strong>\'s Primi Math account.</p>'
      + mailButton('Choose a new password', resetUrl)
      + '<p style="margin:16px 0 0 0;">The link works for <strong>1 hour</strong>.</p>'
      + '<p style="margin:12px 0 0 0;font-size:14px;color:#6B7A90;">If you didn\'t ask for this, just ignore this email. The password stays the same.</p>'
      + signOff(),
  });
  return { subject, text, html };
}


function xpPurchaseEmail({ studentName, username, xpAmount, priceLabel, spendableXp }) {
  const subject = `Primi Math XP purchase receipt: ${xpAmount} XP`;
  const text = `Hi there,\n\nThanks for buying XP on Primi Math.\n\nStudent: ${studentName} (@${username})\nPurchased: ${xpAmount} XP for ${priceLabel}\nSpendable balance after this purchase: ${spendableXp} XP\n\nPurchased XP can buy theme colors, mock tests, drill packs, and profile cosmetics. It never changes a contest score, placement, prize, or badge. Badges use earned XP only.\n\nQuestions? Write to help@primimath.com.\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC`;
  const html = mailShell({
    title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">XP purchase receipt</h1>',
    body: '<p style="margin:0 0 12px 0;">Thanks for buying XP on Primi Math.</p>'
      + detailsBox([
          ['Student', escHtml(studentName) + ' (@' + escHtml(username) + ')'],
          ['Purchased', escHtml(xpAmount) + ' XP for ' + escHtml(priceLabel)],
          ['Spendable balance', escHtml(spendableXp) + ' XP'],
        ])
      + '<p style="margin:12px 0 0 0;">Purchased XP can buy theme colors, mock tests, drill packs, and profile cosmetics. It never changes a contest score, placement, prize, or badge. Badges use earned XP only.</p>'
      + signOff(),
  });
  return { subject, text, html };
}

function bundlePurchaseEmail({ studentName, username, bundleName, priceLabel, includes }) {
  const subject = `Primi Math bundle receipt: ${bundleName}`;
  const list = (includes || []).join(', ');
  const text = `Hi there,\n\nThanks for buying a bundle on Primi Math.\n\nStudent: ${studentName} (@${username})\nBundle: ${bundleName} for ${priceLabel}\nIncludes: ${list}\n\nEverything is already added to the student account. Drill and score report credits wait in the Shop Bundles tab until the student chooses. Mystery boxes open right away. Purchased XP never changes a contest score, placement, prize, or badge.\n\nQuestions? Write to help@primimath.com.\n\nBest,\nAnderson & the Primi Math Team\nPrimi Math LLC`;
  const html = mailShell({
    title: '<h1 style="font-size:22px;margin:0 0 12px 0;color:#070B14;">Bundle receipt</h1>',
    body: '<p style="margin:0 0 12px 0;">Thanks for buying a bundle on Primi Math.</p>'
      + detailsBox([
          ['Student', escHtml(studentName) + ' (@' + escHtml(username) + ')'],
          ['Bundle', escHtml(bundleName) + ' for ' + escHtml(priceLabel)],
          ['Includes', escHtml(list)],
        ])
      + '<p style="margin:12px 0 0 0;">Everything is already added to the student account. Credits wait in the Shop Bundles tab until the student chooses. Purchased XP never changes a contest score, placement, prize, or badge.</p>'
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
  xpPurchaseEmail,
  bundlePurchaseEmail,
};
