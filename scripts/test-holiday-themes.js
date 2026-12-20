const assert = require('assert');
const fs = require('fs');
const app = fs.readFileSync('public/app.js', 'utf8');
const css = fs.readFileSync('public/styles.css', 'utf8');
const early = fs.readFileSync('public/theme-init.js', 'utf8');
const index = fs.readFileSync('public/index.html', 'utf8');
const holiday = app.slice(app.indexOf('Holiday theme system'));
['christmas','halloween','pi-day','independence-day','new-years-eve','new-year','lunar-new-year','diwali','hanukkah','kwanzaa','fibonacci-day'].forEach(id => {
  assert.ok(holiday.includes("id:'" + id + "'") || holiday.includes('id:"' + id + '"') || holiday.includes("id: '" + id + "'"), id);
});
['Random Acts of Kindness','Eid al-Fitr','Holi','Passover','Eid al-Adha','Rosh Hashanah','Indigenous Peoples','Mole Day'].forEach(name => {
  assert.ok(!new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(holiday), 'removed holiday present: ' + name);
});
assert.ok(holiday.includes('previewAllowed = TEST_SITE || isLocal'), 'preview is test or local only');
assert.ok(holiday.includes('holidayMode') && holiday.includes('final-minute') && holiday.includes('midnight'), 'new year previews');
assert.ok(holiday.includes('new-year-big-number') && holiday.includes('Happy New Year!'), 'midnight celebration');
assert.ok(css.includes('html.holiday-calm body') && css.includes('.holiday-canvas'), 'calm test screens hide canvas');
assert.ok(early.includes("root.classList.add('holiday-on'") && early.includes('data-holiday-name'), 'early holiday before paint');
assert.ok(early.includes('primi-holiday-theme') && early.includes('previewAllowed'), 'early toggle and preview rules');
assert.ok(index.includes('/theme-init.js?v=20261219-holidayart1') && index.includes('/styles.css?v=20261219-holidayart1') && index.includes('/app.js?v=20261219-holidayart1'), 'holiday cache busts');
['pascal-tree','prime-ribbon','santa-hat','snow-globe-flake','festive-trail','auroraShift','kochTurn'].forEach(name => assert.ok(app.includes(name) || css.includes(name), name));
assert.ok(css.includes('@media(prefers-reduced-motion:reduce)'), 'reduced motion');
assert.ok(holiday.includes("localStorage.getItem(STORAGE_KEY)"), 'toggle persisted');
const enchantIds = ['new-year','new-years-eve','mlk-day','groundhog-day','lunar-new-year','valentines-day','presidents-day','pi-day','st-patricks-day','first-day-spring','easter','april-fools','earth-day','cinco-de-mayo','mothers-day','memorial-day','juneteenth','fathers-day','first-day-summer','independence-day','labor-day','patriot-day','mid-autumn','first-day-fall','yom-kippur','diwali','halloween','veterans-day','fibonacci-day','thanksgiving','first-day-winter','hanukkah','kwanzaa'];
enchantIds.forEach(id => assert.ok(holiday.includes("'" + id + "': { art:"), 'enchantment missing: ' + id));
['holiday-enchant-stage','enchant-ribbon','enchant-accessory','enchant-prize-symbol','enchant-flurry-bit','enchant-candles','enchant-scene','accessoryIcon','safeGlyph','enchant-fall-leaf'].forEach(name => assert.ok(app.includes(name) || css.includes(name), name));
assert.ok(!holiday.includes("'christmas': { art:"), 'christmas keeps its own path');
assert.ok(holiday.includes('christmas-snow-globe') && holiday.includes('Shake the Primi Math snow globe') && css.includes('.snow-globe-dome') && holiday.includes('Persistent snow physics') && holiday.includes('snowGroundY') && holiday.includes('requestAnimationFrame(stepSnow)'), 'persistent snow globe physics');
assert.ok(holiday.includes("addSantaHat(symbol, 'santa-hat-drill')") && css.includes('.drill-symbol .santa-hat-drill'), 'drill hats anchored to symbol');
assert.ok(css.includes('.stat-card>.santa-hat-stat') && css.includes('left:calc(50% - 1px)'), 'stat hat anchored to the 2');
assert.ok(holiday.includes('DeviceMotionEvent.requestPermission') && holiday.includes("addEventListener('devicemotion'") && holiday.includes('Tap globe to enable shake'), 'device shake with iOS permission');
console.log('holiday themes ok');

assert.ok(!holiday.includes("'\u25cf'"), 'no blank circle glyph in holiday art');
assert.ok(holiday.includes('svgScene(cfg.art)') && holiday.includes('accessoryIcon(cfg.art)'), 'stage and accessories are inline SVG, no emoji dependency');
assert.ok(css.includes('.enchant-scene') && css.includes('enchantLeafFall'), 'svg stage styles');
console.log('holiday svg art ok');
