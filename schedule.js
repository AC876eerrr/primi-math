// schedule.js — pure date functions for the Primi Math contest calendar.
// No side effects, no I/O. All dates are YYYY-MM-DD strings.
//
// Contest rule: one contest a quarter, on the 3rd Saturday of February,
// August, and November only. Three contests a year.
// Launch floor: no contest date may ever be before 2027-02-20 (first contest).

const LAUNCH_FLOOR = '2027-02-20';

// monthIndex is 0-based (0 = January, 11 = December).
// The third Saturday is the first Saturday of the month + 14 days.
function thirdSaturday(year, monthIndex) {
  const first = new Date(year, monthIndex, 1);
  // JS getDay(): 0 = Sunday ... 6 = Saturday.
  const daysToSaturday = (6 - first.getDay() + 7) % 7;
  const day = 1 + daysToSaturday + 14;
  const d = new Date(year, monthIndex, day);
  return toDateStr(d);
}

// Contest months: February (1), August (7), November (10) only.
// Every other month has no contest.
function isSeasonMonth(monthIndex) {
  return monthIndex === 1 || monthIndex === 7 || monthIndex === 10;
}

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

// The next n contest dates strictly after dateStr (YYYY-MM-DD).
// NEVER returns a date before 2027-02-20 (the launch floor).
function contestDatesAfter(dateStr, n) {
  const count = Math.max(0, Math.floor(Number(n) || 0));
  if (count === 0) return [];
  // Floor: anything at or before the day before launch behaves as if the
  // cursor were 2027-02-19, so the first date returned is 2027-02-20.
  const cursor = String(dateStr) < LAUNCH_FLOOR ? '2027-02-19' : String(dateStr);
  const { y, m } = parseDateStr(cursor);
  const out = [];
  let year = y;
  let month = m;
  // Safety bound: never scan more than 5 years of months.
  for (let scanned = 0; scanned < 60 && out.length < count; scanned++) {
    if (isSeasonMonth(month)) {
      const cand = thirdSaturday(year, month);
      if (cand > cursor) out.push(cand);
    }
    month++;
    if (month > 11) {
      month = 0;
      year++;
    }
  }
  return out;
}

// The contest date for today: the next contest date >= todayStr.
// If today is a contest day, that day is returned. Floor applies.
function currentContest(todayStr) {
  const today = String(todayStr);
  if (today <= LAUNCH_FLOOR) return LAUNCH_FLOOR;
  const { y, m } = parseDateStr(today);
  let year = y;
  let month = m;
  for (let scanned = 0; scanned < 60; scanned++) {
    if (isSeasonMonth(month)) {
      const cand = thirdSaturday(year, month);
      if (cand >= today) return cand;
    }
    month++;
    if (month > 11) {
      month = 0;
      year++;
    }
  }
  throw new Error('No contest date found within 5 years of ' + today);
}

// The contest after the current one.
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

// ---- contest-day window (Item 9) ----
// The contest test is open 12:00 AM to 11:59 PM Central Time on the
// contest date. contestWindowEnd returns the last instant of that day
// (23:59:59.999 Chicago wall time) as a Date, so a test started late
// in the day is capped at the window end instead of running past
// midnight. Pure date math, no I/O, unit-testable in plain node.
function chicagoWallParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return { y: Number(o.year), m: Number(o.month), d: Number(o.day), h: Number(o.hour), min: Number(o.minute), s: Number(o.second) };
}

function contestWindowEnd(contestDate) {
  const { y, m, d } = parseDateStr(contestDate); // m is already 0-based
  const targetMs = Date.UTC(y, m, d, 23, 59, 59, 999);
  // Chicago is UTC-6 (standard) or UTC-5 (daylight), so start from the
  // UTC-6 guess and nudge until the Chicago wall time matches exactly.
  let guess = targetMs + 6 * 60 * 60 * 1000;
  for (let i = 0; i < 3; i++) {
    const w = chicagoWallParts(new Date(guess));
    const wallMs = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s, 999);
    const diff = targetMs - wallMs;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

// Effective "today": the override when set, otherwise Chicago time.
function today() {
  return todayOverride() || todayInChicago();
}

// ---- Problem of the Week (Dec 7, 2026) ----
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
  LAUNCH_FLOOR,
  thirdSaturday,
  isSeasonMonth,
  contestDatesAfter,
  currentContest,
  followingContest,
  todayInChicago,
  todayOverride,
  today,
  chicagoWallParts,
  contestWindowEnd,
  weekStart,
};
