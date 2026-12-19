// schedule.js, pure date functions for the Primi Math contest calendar.
// No side effects, no I/O. All dates are YYYY-MM-DD strings.
//
// Contest dates are set explicitly, three contests a year (triannual).
// Only the upcoming year, 2027, is listed: Saturday, February 20, 2027,
// Saturday, May 15, 2027, and Saturday, September 11, 2027. Add the next
// year's dates here before the last listed contest passes, or rollover
// after September 11, 2027 will have no next date to advance to.
// Launch floor: no contest date may ever be before 2027-02-20 (first contest).

const CONTEST_DATES = ['2027-02-20', '2027-05-15', '2027-09-11'];
const LAUNCH_FLOOR = CONTEST_DATES[0];

function toDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateStr(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return { y, m: m - 1, d };
}

// The next n contest dates strictly after dateStr (YYYY-MM-DD), from the
// explicit list above. Returns fewer than n once the list runs out.
function contestDatesAfter(dateStr, n) {
  const count = Math.max(0, Math.floor(Number(n) || 0));
  if (count === 0) return [];
  return CONTEST_DATES.filter((d) => d > String(dateStr)).slice(0, count);
}

// The contest date for today: the next listed contest date >= todayStr.
// If today is a contest day, that day is returned. Once every listed date
// has passed, the last listed date is returned so the site stays on it
// until new dates are added above.
function currentContest(todayStr) {
  const today = String(todayStr);
  return CONTEST_DATES.find((d) => d >= today) || CONTEST_DATES[CONTEST_DATES.length - 1];
}

// The contest after the current one, or undefined after the last listed date.
function followingContest(todayStr) {
  return contestDatesAfter(currentContest(todayStr), 1)[0];
}

// Today's date (YYYY-MM-DD) in America/Chicago.
function todayInChicago() {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date());
}

// TESTING ONLY — never set in production.
// If CONTEST_DATE_OVERRIDE is set to a YYYY-MM-DD date, "today" is that
// date instead of the real Chicago date. Used to test the contest-day lock
// and the automatic rollover on any calendar day.
function todayOverride() {
  const v = (process.env.CONTEST_DATE_OVERRIDE || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  return null;
}

// ---- contest start window (updated Dec 18, 2026) ----
// Students may START only from 12:00 PM to 8:00 PM Central Time on the
// contest date. Once started, the 30 minute clock runs in full, so a
// 7:59 PM start ends at 8:29 PM.
function chicagoWallParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const o = {};
  for (const part of parts) o[part.type] = part.value;
  return { y: Number(o.year), m: Number(o.month), d: Number(o.day), h: Number(o.hour), min: Number(o.minute), s: Number(o.second) };
}
function chicagoWallToDate(contestDate, hour, minute) {
  const { y, m, d } = parseDateStr(contestDate);
  const targetMs = Date.UTC(y, m, d, hour, minute || 0, 0, 0);
  let guess = targetMs + 6 * 60 * 60 * 1000;
  for (let i = 0; i < 3; i++) {
    const w = chicagoWallParts(new Date(guess));
    const wallMs = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s, 0);
    const diff = targetMs - wallMs;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}
function contestStartWindow(contestDate) {
  return { start: chicagoWallToDate(contestDate, 12, 0), end: chicagoWallToDate(contestDate, 20, 0) };
}
function contestStartState(contestDate, now) {
  const at = now instanceof Date ? now : new Date(now || Date.now());
  const w = contestStartWindow(contestDate);
  if (at < w.start) return { state: 'before', ...w };
  if (at <= w.end) return { state: 'open', ...w };
  return { state: 'after', ...w };
}
// Backwards-compatible name for older callers: this is now the last
// instant a test may START, not a cap on a running test.
function contestWindowEnd(contestDate) { return contestStartWindow(contestDate).end; }
function resultsFriday(contestDate) {
  const { y, m, d } = parseDateStr(contestDate);
  const date = new Date(Date.UTC(y, m, d));
  // Contest is Saturday; the following Friday is 6 days later.
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

// Effective "today": the override when set, otherwise Chicago time.
function today() {
  return todayOverride() || todayInChicago();
}

// ---- Problem of the Week ----
// Anderson moved the public launch to January 2027 (Dec 19, 2026):
// the problem that was current on Dec 14, 2026 becomes the launch
// week, and the already-seeded following weeks shift with it. The
// test site still previews the launch week before this date.
const POTW_LAUNCH_WEEK_START = '2027-01-04';
// The week starts Monday 00:00 Chicago time. weekStart returns the
// YYYY-MM-DD date of the Monday of the week containing the given date:
// a Date (read in America/Chicago), a YYYY-MM-DD Chicago date string,
// or, when called with nothing usable, today. Pure date math, no I/O.
function weekStart(date) {
  let y, m, d;
  if (date instanceof Date) {
    const w = chicagoWallParts(date);
    y = w.y; m = w.m; d = w.d;
  } else if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const p = parseDateStr(date);
    y = p.y; m = p.m + 1; d = p.d;
  } else {
    const p = parseDateStr(today());
    y = p.y; m = p.m + 1; d = p.d;
  }
  const local = new Date(y, m - 1, d);
  // JS getDay(): 0 = Sunday ... 6 = Saturday. Monday is 1.
  const daysSinceMonday = (local.getDay() + 6) % 7;
  local.setDate(local.getDate() - daysSinceMonday);
  return toDateStr(local);
}

module.exports = {
  CONTEST_DATES,
  LAUNCH_FLOOR,
  contestDatesAfter,
  currentContest,
  followingContest,
  todayInChicago,
  todayOverride,
  today,
  chicagoWallParts,
  contestWindowEnd,
  contestStartWindow,
  contestStartState,
  chicagoWallToDate,
  resultsFriday,
  POTW_LAUNCH_WEEK_START,
  weekStart,
};
