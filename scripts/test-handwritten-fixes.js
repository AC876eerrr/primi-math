// Guard: Anderson handwritten fixes Dec 20 2026.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let fails = 0;
function check(name, ok) { if (!ok) { console.error('FAIL', name); fails++; } }

const practice = read('public/practice.html');
check('practice want more problems', practice.includes('Want more problems?'));
check('practice drills package link', practice.includes('Drills package') && practice.includes('/shop.html#drill-packs'));

const shop = read('public/shop.html');
check('shop slogan', shop.includes('Want more practice before contests?'));
check('shop one free pack highlight', shop.includes('One free pack with signup') && shop.includes('free-pack-highlight'));

const app = read('public/app.js');
check('special register line', (app.match(/Register to get one free Mock Test/g) || []).length >= 3);
check('drill group heading', app.includes("['One free pack with signup'"));
check('free pack card badge', app.includes('free-pack-badge') && app.includes('free-pack-card'));

const trick = read('public/trick-of-the-week.html');
check('trick signup cta', trick.includes('Sign up to play Sets 2 to 10') && trick.includes('trick-signup-cta'));
check('set1 free preserved copy', trick.includes('Set 1 is free with no sign up'));
check('set1 free preserved logic', trick.includes('function canPlaySet(d,i){return i===0||'));

const css = read('public/styles.css');
check('css classes', css.includes('.shop-slogan') && css.includes('.trick-signup-cta') && css.includes('.free-pack-badge'));

if (fails) { console.error(fails + ' checks failed'); process.exit(1); }
console.log('test-handwritten-fixes: all checks passed');
