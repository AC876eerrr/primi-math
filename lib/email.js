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
  return Boolean(SENDGRID_API_KEY);
}

function isConfigured() {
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

function parentConfirmationEmail({ studentName, confirmUrl }) {
  const subject = 'Please confirm your email for Primi Math';
  const text =
    `Hi,\n\n${studentName} just registered for Primi Math, the free monthly math competition for grades 3–8, and gave this email address as the parent / guardian email.\n\nPlease click this link to confirm that this is the right parent email address:\n${confirmUrl}\n\nThe link works for 24 hours. Until you confirm, ${studentName} can sign in and use practice tests, but cannot start a contest test.\n\nIf you did not expect this email, you can ignore it — no account change happens without confirmation.\n\nBest,\nAnderson & the Primi Math Team\nhelp@primimath.com`;
  return { subject, text };
}

function registrationDetailsEmail({ studentName, grade, divisionLabel, username, contestDate, contestDateLong }) {
  const subject = `You're registered for Primi Math — ${contestDateLong}`;
  const text =
    `Hi ${studentName} (and Parent/Guardian),\n\nYou're officially registered for the upcoming Primi Math monthly competition! Here are your registration details and everything you need to know before contest day.\n\nYOUR REGISTRATION DETAILS\nStudent Name (for your certificate): ${studentName}\nGrade & Division: Grade ${grade} — ${divisionLabel}\nPortal Username: ${username} (Keep this handy along with the password you created during signup — you will need both to enter the testing portal on contest day.)\n\nCONTEST SCHEDULE & FORMAT\nDate: ${contestDateLong}\nContest Window / Start Time: All day, any time.\nWhere: Online via the Primi Math Testing Portal\nFormat: 15 multiple-choice questions in 30 minutes\nScoring: Your score out of 15 comes first, and fastest submission time breaks ties within your division.\n\nIMPORTANT FAIR-PLAY RULES (Please Read!)\nTo keep the competition fair for everyone, Primi Math strictly enforces the following rules during the test:\n- No calculators of any kind (scratch paper and pencils are encouraged!).\n- Do not switch tabs, open other apps, or click outside the test window. Losing window focus — even accidentally — will automatically disqualify your attempt from winning prizes.\n- No copying, pasting, or opening browser developer tools.\n(Tip for parents & students: Before starting the test, close all other browser tabs, silence desktop notifications, and put the browser in full-screen mode.)\n\nHOW TO PREPARE & WHAT HAPPENS NEXT\nWant to practice? You can try full 15-question, 30-minute practice sets anytime in the Mock Tests section on the Primi Math website.\nContest Day: Log in to the Testing Portal using your username (${username}) and password, review the rules checkbox, and begin.\nResults & Certificates: You will see your score right after submitting and can download a personalized participation certificate with your name on it. Official division standings and top-3 prize winners (Gold, Silver, and Bronze) will be announced after the contest closes.\n\nHave questions or need to fix a typo in your name before certificates are generated? Just reach out to us at help@primimath.com.\n\nGood luck, and have fun solving!\n\nBest,\nAnderson & the Primi Math Team`;
  return { subject, text };
}

function forgotUsernameEmail({ studentName, username }) {
  const subject = 'Your Primi Math username';
  const text =
    `Hi,\n\nSomeone asked for the Primi Math portal username for ${studentName}.\n\nPortal username: ${username}\n\nIf that wasn't you, you can ignore this email — nothing about the account has changed.\n\nBest,\nAnderson & the Primi Math Team\nhelp@primimath.com`;
  return { subject, text };
}

function passwordResetEmail({ studentName, resetUrl }) {
  const subject = 'Reset your Primi Math password';
  const text =
    `Hi,\n\nSomeone asked to reset the password for ${studentName}'s Primi Math account.\n\nClick this link to choose a new password:\n${resetUrl}\n\nThe link works for 1 hour. If you did not ask for this, you can ignore this email — the password stays the same.\n\nBest,\nAnderson & the Primi Math Team\nhelp@primimath.com`;
  return { subject, text };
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
};
