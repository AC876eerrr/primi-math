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
assert.ok(index.includes('/theme-init.js?v=20261219-holiday2') && index.includes('/styles.css?v=20261219-holiday2') && index.includes('/app.js?v=20261219-holiday2'), 'holiday cache busts');
['pascal-tree','prime-ribbon','santa-hat','snow-globe-flake','festive-trail','auroraShift','kochTurn'].forEach(name => assert.ok(app.includes(name) || css.includes(name), name));
assert.ok(css.includes('@media(prefers-reduced-motion:reduce)'), 'reduced motion');
assert.ok(holiday.includes("localStorage.getItem(STORAGE_KEY)"), 'toggle persisted');
console.log('holiday themes ok');
