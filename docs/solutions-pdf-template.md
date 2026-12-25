# Primi Math Solutions PDF Template

Use this template for the complete PDF solution guide published with official results on the Friday after contest day, within the same week. One PDF covers both divisions unless the organizer decides to split it. Do not publish the PDF before official results are final.

## Pinned announcement

Set the pinned announcement to this exact text when the results page, the PDF, and the Journal breakdown are all live:

> Official results and the complete PDF solution guide for the latest contest are now live! Read the Hardest Problem Breakdown in the Journal.

## Colors

Use the site palette. The PDF is print friendly, so the page background stays light even though the site defaults to dark.

| Role | Color | Use |
| --- | --- | --- |
| Ink navy | `#131A26` | Body text and headings |
| Deep navy | `#070B14` | Cover band and footer band |
| Page background | `#F6F7F2` | Cover and section divider pages |
| Panel white | `#FFFFFF` | Problem cards |
| Border | `#D3DAC4` | Card borders and table rules |
| Prime lime | `#C6F24E` | Cover accent bar, answer pill fill, callout fill accents only |
| Lime text green | `#3E5C00` | Answer text and small labels on light backgrounds |
| Violet | `#9B7BFF` | Division 2 accents and hardest problem marker |
| Teal | `#2DD4BF` | Division 1 accents, fills and borders only |
| Coral | `#FF7A59` | Trap and common mistake callouts, borders and icons only |
| Gold | `#E8C468` | Top 3 and champion mentions, fills only |

Contrast rules:

* Never set body text in prime lime, teal, coral, or gold on white. Use ink navy for body text and lime text green for answer labels.
* Text on a prime lime fill is ink navy or deep navy.
* Text on a deep navy band is white, with prime lime reserved for the title accent word.
* Every color cue also carries a text label, so the guide still reads correctly in grayscale print.

## File naming

Use one predictable name per contest:

```text
primi-math-solutions-YYYY-MM-DD.pdf
```

Example shape only: `primi-math-solutions-2027-02-27.pdf`. Link the PDF from the Solutions section of the results page. Keep older guides linked from the results archive if one exists. Do not overwrite a published guide after announcement day except to fix an error, and note any correction on the results page.

## Cover page

```text
PRIMI MATH™

Official Solutions

[Contest date, for example Saturday, February 27, 2027]
Division 1 (grades 4 to 6) and Division 2 (grades 7 to 8)

15 problems. 30 minutes. 5 choices per problem.
Correct: +5 points on questions 1 to 5, +10 points on questions 6 to 10, +15 points on questions 11 to 15. Blank: +1 point. Wrong: -2.5 points on questions 1 to 5, -5 points on questions 6 to 10, and -7.5 points on questions 11 to 15. Maximum score: 150. Ties are broken by time. If scores are tied, the student who finished faster ranks higher. An exact tie on score and time shares the place.

Two is the only even prime, that's why it's odd.

© 2026 Primi Math™. All rights reserved.
```

Cover layout:

* Deep navy band across the top third, wordmark in white, accent word in prime lime.
* Thin prime lime bar under the band.
* Title in ink navy on the light page background.
* Scoring line in a white card with a border in `#D3DAC4`.
* No student names, usernames, or photos on the cover.

## Inside front page: how to use this guide

Include these short blocks:

1. **How scoring worked.** Restate the scoring line from the cover. Add the guessing note: a random guess among 5 choices has an expected value of -1 point on questions 1 to 5, -2 points on questions 6 to 10, and -3 points on questions 11 to 15, blank earns +1 point, and answering beats blank in expected value only above about 47% confidence on questions 1 to 5, above 40% on questions 6 to 10, and above about 38% on questions 11 to 15. With 3 choices left, guessing is worth 0 in every block, so blank still wins. With 2 choices left, guessing is worth +1.25, +2.5, and +3.75 in the three blocks. Ties are broken by time: if scores are tied, the student who finished faster ranks higher.
2. **How to review.** Try each problem again before reading the solution. Cover the answer pill. Read the trap note even when the answer was right.
3. **Official results.** State that standings show only the top 3 in each division, prizes are final after review, and the Hardest Problem Breakdown is in the Journal with a link or short URL.

## Answer key pages

One answer key table per division, before the full solutions. Columns: Problem, Answer, Topic, Percent correct. Percent correct is filled from final contest data. If a number is not available, write "not published" instead of guessing.

```text
Division 1 answer key

Problem | Answer | Topic | Percent correct
1       | [A to E] | [topic] | [percent]
...
15      | [A to E] | [topic] | [percent]
```

Mark the hardest problem row with a violet left border and the label "Hardest problem. See the Journal breakdown."

## Problem page template

Repeat for all 30 problems, Division 1 first, then Division 2. Start each division with a divider page in that division accent color.

```text
Division [1 or 2] · Problem [number] · [Topic]

[Full problem statement, exactly as it appeared in the contest]

A. [choice]    B. [choice]    C. [choice]
D. [choice]    E. [choice]    F. [choice]

Answer: [letter], [value]

Solution
[Step by step solution. Short paragraphs. One idea per step.]

Why the other choices fail
[One line per tempting wrong choice. Name the trap, not just the arithmetic.]

Check
[A quick sanity check, estimate, or substitution that confirms the answer.]

Contest note
[Percent correct and the most common wrong choice, from final data only.
Delete this block if the data is not available.]
```

Formatting rules for every problem page:

* Choices are labeled A through E and match the contest order exactly. Never reorder choices in the guide.
* Use real superscript characters or proper typeset exponents. Never caret form.
* A radical bar covers the whole radicand.
* Diagrams carry a text description under the figure for screen readers and grayscale print.
* The answer pill uses a prime lime fill with ink navy text.
* The trap callout uses a coral left border and the heading "Watch out".
* Keep each solution on one page when possible. If a solution must break across pages, repeat the problem number in the running header.

## Hardest problem page

After the Division 2 solutions, add one page that points to the Journal:

```text
The hardest problem

Division [1 or 2], Problem [number] was the hardest problem of this contest.
[One sentence on why it was hard, using the percent correct from final data.]

Read the full Hardest Problem Breakdown in the Primi Math Journal:
[Journal article URL]
```

Pick the hardest problem by percent correct among answered attempts, and say so. If two problems tie, pick the one with the more instructive trap and note the tie.

## Back page

```text
Thank you for competing in Primi Math.

Next contest: [date]. Start the test between 12:00 PM and 8:00 PM CT on contest day.
Once you begin, you have 30 minutes.

Questions or a spotted error? Email help@primimath.com.

Primi Math is not affiliated with or endorsed by the MAA, which runs the AMC and AIME.
```

## Production workflow

Contest day is Saturday. Publication day is the Friday after contest day.

1. **Saturday, after the window closes.** Export final answers, per-problem percent correct, and most common wrong choices. Freeze the problem statements and choice order.
2. **Sunday to Tuesday.** Draft all 30 solutions from the frozen statements. Fill answer key tables. Choose the hardest problem from the data.
3. **Wednesday.** Independent check: a second solve of every problem from the statement alone, then compare against the answer key. Fix any mismatch before layout.
4. **Thursday.** Lay out the PDF with the colors above. Check every exponent, radical bar, diagram, and choice label against the frozen contest version. Export and proof the exported file, not only the source.
5. **Friday.** Publish in this order: official results on the results page, PDF link in the Solutions section, Journal Hardest Problem Breakdown, then the pinned announcement with the exact text at the top of this template.
6. **After publishing.** Open the live results page and the live PDF link. Confirm the announcement text matches exactly. Send the results email only after the live check passes.

## Quality checklist

* [ ] Every answer in the key matches the verified contest answer.
* [ ] Choice order matches the contest exactly for all 30 problems.
* [ ] Scoring line reads: correct +5 on questions 1 to 5, +10 on questions 6 to 10, +15 on questions 11 to 15, blank +1, wrong -2.5 on questions 1 to 5, -5 on questions 6 to 10, and -7.5 on questions 11 to 15, maximum 150, ties broken by time.
* [ ] No student names, usernames, student IDs, or scratch work images appear anywhere.
* [ ] Percent correct figures come from final data, or the block is removed.
* [ ] No em dashes or en dashes anywhere in the guide.
* [ ] The word triannual is used for the contest schedule, with the correct next date.
* [ ] Links to the Journal breakdown and the results page work in the exported PDF.
* [ ] The guide reads correctly in grayscale print.


## Copyright and trademark

Every page footer and the cover carry: © 2026 Primi Math™. All rights reserved. Use ™, never ®, unless the mark is registered.
