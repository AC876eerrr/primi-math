// lib/article-of-week.js — Article of the Week rotation (Dec 9, 2026).
//
// Anderson's rule: only ONE journal article is live at a time. Each Friday
// at 5:00 PM CT the next article goes up, in journal order 1..26. The rotation is already running: the anchor is Friday Dec 4, 2026,
// so article 1 is live now and article 2 goes up Friday Dec 11 at 5:00 PM
// CT. (Dec 10, 2026 correction: the anchor was Dec 11, which left all six
// up until Friday; Anderson asked why six were still showing, so the
// anchor moved back a week and the other five come down now.)
//
// Date-driven on the server: no cron, no weekly deploy. The rotation is
// pure calendar math in America/Chicago wall time, so it stays correct
// across the CST/CDT change (the 5:00 PM boundary is a wall-clock time,
// never a UTC offset).
//
// Pure date logic, no I/O. `articleOfWeek(now)` takes a Date (default:
// now) so the rotation is unit-testable with fixed dates.

const schedule = require('../schedule');

const ANCHOR = { y: 2026, m: 12, d: 4 }; // Friday Dec 4, 2026.
const ANCHOR_HOUR = 17; // 5:00 PM Chicago time.
const DAY_MS = 24 * 60 * 60 * 1000;

// Journal order, article 1 first. Titles, reading times, and blurbs match
// public/journal.html (Dec 9, 2026); keep them in sync if the index copy
// ever changes.
const ARTICLES = [
  { slug: 'school-vs-competition-math', category: 'Getting Started', title: 'School Math vs. Competition Math: Why Your Straight-A Student Might Struggle at First', minutes: 5, blurb: 'Why a straight A student can freeze on a first contest, and how the puzzle mindset differs from school recipes.' },
  { slug: 'parents-support-competition-math', category: 'For Parents', title: 'How Parents Can Support Kids in Competition Math (Without Giving Away the Answer)', minutes: 4, blurb: 'Practical ways parents can coach without giving away the answer, using questions and patience instead of hints.' },
  { slug: 'i-dont-get-it-curiosity', category: 'For Parents', title: 'How to Turn "I Don\'t Get It" Into Curiosity at Home', minutes: 4, blurb: 'How to turn a stuck moment into curiosity with the word yet, smaller numbers, and mistakes treated as clues.' },
  { slug: 'ready-first-competition', category: 'Getting Started', title: 'When Is a Student Ready for Their First Math Competition?', minutes: 3, blurb: 'Four signs a student is ready for a first contest, plus a look at what an entry level problem really asks.' },
  { slug: 'test-day-time-nerves', category: 'Contest Strategy', title: 'What to Expect on Test Day: Managing Time and Nerves in a Timed Contest', minutes: 4, blurb: 'A simple game plan for timed test day, from the two pass rule to reading the last sentence twice.' },
  { slug: 'get-unstuck', category: 'Problem-Solving Skills', title: '3 Ways to Get Unstuck When a Math Problem Looks Impossible', minutes: 3, blurb: 'Three reliable moves to break a freeze, including testing tiny cases to find the pattern.' },
  { slug: 'choosing-your-division', category: 'Getting Started', title: "Division 1 or Division 2: How to Choose Your Primi Math Division", minutes: 4, blurb: "Grades, difficulty, and the honest test for picking the division where you will learn the most." },
  { slug: 'practice-20-minutes-a-day', category: 'Problem-Solving Skills', title: "The 20-Minute Rule: How Short Daily Practice Beats Weekend Marathons", minutes: 4, blurb: "A simple daily routine that builds contest skill faster than one long cram session." },
  { slug: 'read-the-problem-twice', category: 'Contest Strategy', title: "Read It Twice: The Easiest Points in Any Math Contest", minutes: 3, blurb: "Most lost points are not hard math. They are misread questions. Here is the fix." },
  { slug: 'primes-factors-remainders', category: 'Math Ideas to Explore', title: "Primes, Factors, and Remainders: Your Number Theory Starter Kit", minutes: 5, blurb: "Three ideas that unlock a huge share of contest problems, with examples you can try." },
  { slug: 'week-before-the-contest', category: 'Contest Strategy', title: "The Week Before the Contest: What to Do (and What to Skip)", minutes: 4, blurb: "Light practice, good sleep, and a calm plan for the seven days before contest day." },
  { slug: 'contest-morning-checklist', category: 'Contest Strategy', title: "Contest Day Checklist: Your Calm Start to 30 Minutes", minutes: 3, blurb: "What to have ready, when to start, and how the first two minutes should go." },
  { slug: 'after-the-contest-review', category: 'Problem-Solving Skills', title: "After the Contest: How to Review Your Mistakes and Actually Improve", minutes: 4, blurb: "The hour after a contest is where the real learning happens. Here is how to use it." },
  { slug: 'draw-the-geometry', category: 'Problem-Solving Skills', title: "Geometry Problems: Draw It Big, Label Everything", minutes: 4, blurb: "Why a large, labeled diagram solves half of geometry before you compute anything." },
  { slug: 'counting-without-double-counting', category: 'Math Ideas to Explore', title: "Counting Without Double-Counting: The Heart of Combinatorics", minutes: 5, blurb: "Multiply choices, organize cases, and count handshakes like a contest student." },
  { slug: 'when-to-guess', category: 'Contest Strategy', title: "When Should You Guess? The Math Behind Blank vs. Wrong", minutes: 4, blurb: "Primi Math scoring rewards smart guessing. Here is exactly when a guess pays." },
  { slug: 'algebra-let-x-work', category: 'Math Ideas to Explore', title: "Let x Do the Work: A Friendly First Step Into Algebra", minutes: 4, blurb: "How naming the unknown turns word problems into simple equations." },
  { slug: 'praise-the-process', category: 'For Parents', title: "Praise the Process: What to Say After a Hard Contest", minutes: 4, blurb: "The words parents choose after a score shape whether kids keep competing." },
  { slug: 'speed-vs-accuracy', category: 'Contest Strategy', title: "Speed vs. Accuracy: Finding Your Contest Pace", minutes: 4, blurb: "Fast and sloppy loses to steady and careful. Here is how to pace 30 minutes." },
  { slug: 'patterns-and-sequences', category: 'Problem-Solving Skills', title: "Patterns and Sequences: Small Cases, Big Answers", minutes: 4, blurb: "How listing the first few terms cracks problems about the hundredth term." },
  { slug: 'fractions-percents-ratios', category: 'Math Ideas to Explore', title: "Fractions, Percents, and Ratios Without the Fear", minutes: 5, blurb: "One idea in three costumes, and how to move between them quickly." },
  { slug: 'scratch-paper-that-works', category: 'Contest Strategy', title: "Scratch Paper That Works for You", minutes: 3, blurb: "Organized scratch paper prevents errors and makes checking fast." },
  { slug: 'stop-comparing-scores', category: 'For Parents', title: "Helping Kids Stop Comparing Scores (and Start Comparing to Themselves)", minutes: 4, blurb: "Why the healthiest competition is against last month's version of yourself." },
  { slug: 'your-second-contest', category: 'Getting Started', title: "Your Second Contest: What to Do Differently This Time", minutes: 4, blurb: "You know the format now. Here is how returning students level up." },
  { slug: 'probability-equally-likely', category: 'Math Ideas to Explore', title: "Probability Starts With Equally Likely Outcomes", minutes: 5, blurb: "Count the good outcomes, count all outcomes, and divide. That is the core idea." },
  { slug: 'summer-math-without-burnout', category: 'For Parents', title: "Summer Math Without Burnout: Keeping Curiosity Alive", minutes: 4, blurb: "Light, playful ways to keep skills warm over the summer break." },
];

function toDateStrUTC(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtLongUTC(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
  });
}

// TESTING ONLY — never set in production. ARTICLE_WEEK_NOW (an ISO
// timestamp) overrides "now" so the rotation can be checked end to end
// on any day, same pattern as CONTEST_DATE_OVERRIDE in schedule.js.
function nowOverride() {
  const v = (process.env.ARTICLE_WEEK_NOW || '').trim();
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function articleOfWeek(now) {
  const at = now instanceof Date ? now : (nowOverride() || new Date());
  const w = schedule.chicagoWallParts(at);
  const todayMs = Date.UTC(w.y, w.m - 1, w.d);
  const anchorMs = Date.UTC(ANCHOR.y, ANCHOR.m - 1, ANCHOR.d);
  const daysSinceAnchor = Math.floor((todayMs - anchorMs) / DAY_MS);
  // Before the anchor, every article is live.
  if (daysSinceAnchor < 0) return { live: false, articles: ARTICLES };
  // Day of week of the Chicago date (0 = Sunday ... 5 = Friday).
  const dow = new Date(w.y, w.m - 1, w.d).getDay();
  let daysSinceFriday = (dow - 5 + 7) % 7;
  // On Friday before 5:00 PM the current article is still last week's.
  if (daysSinceFriday === 0 && w.h < ANCHOR_HOUR) daysSinceFriday = 7;
  const rotationFridayMs = todayMs - daysSinceFriday * DAY_MS;
  // On the anchor Friday before 5:00 PM the last Friday is still before
  // the anchor, so the rotation has not started yet.
  if (rotationFridayMs < anchorMs) return { live: false, articles: ARTICLES };
  const weeks = Math.round((rotationFridayMs - anchorMs) / (7 * DAY_MS));
  const index = ((weeks % ARTICLES.length) + ARTICLES.length) % ARTICLES.length;
  const nextFridayMs = rotationFridayMs + 7 * DAY_MS;
  const nextFriday = toDateStrUTC(nextFridayMs);
  return {
    live: true,
    index,
    article: ARTICLES[index],
    rotationFriday: toDateStrUTC(rotationFridayMs),
    nextFriday,
    nextFridayLong: fmtLongUTC(nextFriday),
  };
}

const CATEGORIES = ["Getting Started","For Parents","Problem-Solving Skills","Contest Strategy","Math Ideas to Explore"];

module.exports = { ARTICLES, CATEGORIES, ANCHOR, ANCHOR_HOUR, articleOfWeek };
