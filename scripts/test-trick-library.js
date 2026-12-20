const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const library = JSON.parse(fs.readFileSync(path.join(root, 'data/trick-library.json'), 'utf8'));
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const page = fs.readFileSync(path.join(root, 'public/trick-of-the-week.html'), 'utf8');

assert.strictEqual(library.trickCount, 61);
assert.strictEqual(library.lessons.length, 61);
assert.strictEqual(library.courses.length, 6);
assert.strictEqual(library.lessons[0].title, 'Add to 10 Ones Digit');
assert.strictEqual(library.lessons[0].weekStart, '2027-01-02');
assert.strictEqual(library.lessons[60].weekStart, '2028-02-26');

const courseLessonIds = library.courses.flatMap((c) => c.lessonIds);
assert.strictEqual(courseLessonIds.length, 61);
assert.strictEqual(new Set(courseLessonIds).size, 61);
const banned = new Set(['34 × 36', '71 × 79', '45 mi/hr = ? ft/sec', '123 × 9 + 4', '14 × 143', '12 × 3367', '101 × 28', '25 × 64']);
let problems = 0;
library.lessons.forEach((lesson, index) => {
  assert.strictEqual(lesson.week, index + 1, lesson.title);
  const date = new Date(lesson.weekStart + 'T12:00:00Z');
  assert.strictEqual(date.getUTCDay(), 6, lesson.title + ' opens Saturday');
  assert.strictEqual(lesson.examples.length, 2, lesson.title);
  assert.strictEqual(lesson.sets.length, 10, lesson.title);
  for (const example of lesson.examples) assert.ok(!banned.has(example.problem), 'book example reused: ' + example.problem);
  for (const set of lesson.sets) {
    assert.strictEqual(set.length, 10, lesson.title);
    assert.strictEqual(new Set(set.map((q) => q.prompt)).size, 10, lesson.title + ' unique in set');
    for (const q of set) {
      problems += 1;
      assert.ok(!banned.has(q.prompt), 'book example reused: ' + q.prompt);
      assert.match(q.answer, /^-?\d+(?:\/\d+|\.\d+)?$|^-?i$/, q.prompt + ' answer format');
    }
  }
});
assert.strictEqual(problems, 6100);
for (const needle of [
  "path.join(__dirname, 'data', 'trick-library.json')",
  "'/api/trick-library'",
  'function parseTrickAnswer(value)',
  'TEST_SITE_MODE || isCurrentTrick',
]) assert.ok(server.includes(needle), 'server: ' + needle);
for (const needle of [
  '61 tricks, 6 courses',
  '61-week schedule: Jan 2, 2027 to Feb 26, 2028',
  "fetch('/api/trick-library')",
  'function canonicalAnswer(v)',
  'Set 1 is free with no sign up. Sets 2 to 10 are free with sign up.',
]) assert.ok(page.includes(needle), 'page: ' + needle);
console.log('trick library checks passed: 61 lessons, 6 courses, 6100 problems');
