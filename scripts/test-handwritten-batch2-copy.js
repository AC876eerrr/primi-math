// Guard: handwritten batch 2 copy (Dec 21, 2026).
// Timing clarity, raffle score 20+, weekly practice box, FAQ additions,
// sample results announcement, and parent email preview.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let fails = 0;
function check(name, ok) { if (!ok) { console.error('FAIL', name); fails++; } }

const TIMER = 'Your own 30-minute timer starts when you begin and can run past 8:00 PM.';
const START = 'Start anytime 12:00 PM to 8:00 PM CT on contest day.';
const RAFFLE = 'Score 20 or more points. One winner gets one drill pack.';

// Timing + raffle copy on every listed public surface.
for (const page of ['index', 'contest', 'faq', 'register', 'portal', 'terms']) {
  const html = read('public/' + page + '.html');
  check(page + ' start anytime', html.includes(START) || html.includes('start anytime 12:00 PM to 8:00 PM CT on contest day'));
  check(page + ' own timer past 8', html.includes(TIMER));
}
for (const page of ['index', 'contest', 'faq', 'prizes', 'results', 'shop', 'sponsorship', 'register']) {
  check(page + ' raffle 20', read('public/' + page + '.html').includes(RAFFLE));
}
check('prizes raffle detail', read('public/prizes.html').includes('Submit and score 20 or more points.'));
check('terms raffle detail', read('public/terms.html').includes('Raffle: submit and score 20 or more points'));
check('portal raffle or timing only', read('public/portal.html').includes(TIMER));

const email = read('lib/email.js');
check('email timing', (email.match(new RegExp(TIMER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length >= 6);
check('email raffle 20', (email.match(/score 20 or more points/g) || []).length >= 2 && email.includes(RAFFLE));

const app = read('public/app.js');
check('app timing copy', (app.match(/can run past 8:00 PM/g) || []).length >= 4);

const server = read('server.js');
check('server locked timing message', server.includes(START + ' ' + TIMER));
check('server raffle score>=20', server.includes('if (!((c.score || 0) >= 20))'));
check('server raffle reason', server.includes("reason = 'Score below 20 points'"));
check('server raffle excluded score', server.includes('answeredCount: c.answeredCount, score: c.score, reason'));
check('server raffle empty message', server.includes('A student needs a score of 20 or more points'));

// No old raffle or ambiguous timing copy anywhere in scope.
const scope = ['public/index.html', 'public/contest.html', 'public/faq.html', 'public/prizes.html',
  'public/results.html', 'public/shop.html', 'public/sponsorship.html', 'public/register.html',
  'public/portal.html', 'public/terms.html', 'public/app.js', 'lib/email.js', 'server.js'];
for (const file of scope) {
  const text = read(file);
  check(file + ' no old raffle', !/answer at least 3|at least 3 answered/i.test(text));
  check(file + ' no Then 30 minutes', !text.includes('Then 30 minutes'));
}

// Why Primi Math is different: weekly practice box.
const contest = read('public/contest.html');
check('weekly practice box', contest.includes('Weekly practice between contests')
  && contest.includes('Problem of the Week Mondays, Trick of the Week Saturdays, and a new Journal article Fridays.'));

// FAQ additions.
const faq = read('public/faq.html');
for (const needle of ['What emails will parents get?', 'Preview every parent email', '/parent-emails.html',
  'How does the raffle work?', 'Submit and score 20 or more points.',
  'What are interactive drills?', 'Drill packs open interactively in the portal.',
  'results announcement also names the raffle winner and features our sponsors',
  '/results.html#sample-announcement', TIMER]) {
  check('faq: ' + needle, faq.includes(needle));
}

// Sample results announcement.
const results = read('public/results.html');
const sampleStart = results.indexOf('id="sample-announcement"');
const sample = sampleStart >= 0 ? results.slice(sampleStart) : '';
for (const needle of ['SAMPLE ONLY', 'SAMPLE Division 1 top 3', 'SAMPLE Division 2 top 3',
  'sample_prime_1, Grade 6', 'sample_prime_7, Grade 8', 'SAMPLE raffle winner',
  'Scored 20 or more points and won one drill pack.',
  'username and grade only', 'AoPS', 'Brilliant', 'Areteem', 'course gift certificates',
  'sponsor recognition', 'complete PDF solution guide', 'placement XP is added',
  'Gold, Silver, and Bronze certificates']) {
  check('results sample: ' + needle, sample.includes(needle));
}
check('results sample no SigmaCamp', !sample.includes('SigmaCamp'));
check('results sample no em/en dash', !/[—–]/.test(sample));

// Parent email preview: all actual email types from lib/email.js.
const parent = read('public/parent-emails.html');
for (const needle of ['SAMPLE ONLY', 'Parent confirmation', 'Registration details',
  'Registration-open reminder', 'Contest-week reminder', 'Forgot username', 'Password reset',
  'XP purchase receipt', 'Bundle purchase receipt',
  'Please confirm your email for Primi Math', "You're registered for Primi Math",
  'Registration is open for Primi Math on', 'Primi Math is this Saturday',
  'Your Primi Math username', 'Reset your Primi Math password',
  'Primi Math XP purchase receipt:', 'Primi Math bundle receipt:',
  'No results email currently.', 'organizer-triggered, never automatic',
  'organizer sends it by hand. Not automatic.', TIMER, 'score 20 or more points']) {
  check('parent emails: ' + needle, parent.includes(needle));
}
check('parent emails no SigmaCamp', !parent.includes('SigmaCamp'));
check('parent emails no em/en dash', !/[—–]/.test(parent));
check('faq no em/en dash', !/[—–]/.test(faq));

// Links in.
for (const page of ['faq', 'register', 'index', 'results']) {
  check(page + ' links parent emails', read('public/' + page + '.html').includes('/parent-emails.html'));
}
check('sitemap parent emails', read('public/sitemap.xml').includes('https://primimath.com/parent-emails.html'));

if (fails) { console.error(fails + ' checks failed'); process.exit(1); }
console.log('test-handwritten-batch2-copy: all checks passed');
