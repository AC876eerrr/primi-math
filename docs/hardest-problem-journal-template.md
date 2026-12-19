# Hardest Problem Breakdown Journal Template

Use this template for the Journal article published with official results on the Friday after contest day, within the same week. The article breaks down the single hardest problem of the contest, chosen by percent correct among answered attempts. Publish only after official results are final, so no problem or answer leaks early.

This file is a template only. It is not a public page and it is not added to the sitemap. Each contest gets a new article built from this template.

## Pinned announcement

Set the pinned announcement to this exact text when the results page, the solutions PDF, and this article are all live:

> Official results and the complete PDF solution guide for the latest contest are now live! Read the Hardest Problem Breakdown in the Journal.

## Colors

Match the site palette and the solutions PDF so the article and the guide feel like one release.

| Role | Color | Use |
| --- | --- | --- |
| Ink navy | `#131A26` | Body text in light mode |
| Deep navy | `#070B14` | Hero band background |
| Prime lime | `#C6F24E` | Hero accent bar and answer pill fill |
| Lime text green | `#3E5C00` | Answer labels and links on light backgrounds |
| Violet | `#9B7BFF` | Hardest problem badge and Division 2 marker |
| Teal | `#2DD4BF` | Division 1 marker, fills and borders only |
| Coral | `#FF7A59` | Trap callout border |
| Gold | `#E8C468` | Percent correct stat fill, with ink navy text |

Rules:

* Use the site theme variables when building the article page, so light and dark mode both work. The hex values above are the source palette, not a reason to hard code a light only page.
* Prime lime, teal, coral, and gold are fills, borders, and badges. Body text stays ink navy in light mode and the site text color in dark mode.
* Every color cue also carries a text label, such as "Division 1" or "Watch out", so meaning never depends on color alone.

## Article metadata

```text
Title: Hardest Problem Breakdown: [short problem nickname] ([contest month and year])
Slug: hardest-problem-[yyyy-mm-dd]
Byline: By Anderson, Founder of Primi Math
Estimated reading time: [minutes] minutes
Meta description: The hardest problem from the [contest date] Primi Math contest,
broken down step by step, with the trap that caught most students and a variant to try.
```

Title examples of shape only: "Hardest Problem Breakdown: The Vanishing Average (February 2027)". The nickname names the idea, never the answer.

## Article structure

### 1. Hero

Deep navy band, violet badge reading "Hardest Problem Breakdown", title in white with one accent word in prime lime, byline and contest date under the title.

### 2. The problem

Restate the problem exactly as it appeared in the contest, with all 5 choices in contest order.

```text
Division [1 or 2], Problem [number] · [Topic]

[Problem statement]

A. [choice]  B. [choice]  C. [choice]
D. [choice]  E. [choice]  F. [choice]
```

### 3. Why it was hard

Two or three short paragraphs. Use final contest data only:

* Percent correct among answered attempts: [percent].
* Most common wrong choice: [letter], chosen by [percent] of students who answered.
* The one idea that separates a solve from a guess: [idea in one sentence].

If a figure is not available, cut the sentence. Never estimate contest data.

### 4. First instincts and the trap

Describe the natural first approach and where it breaks. Put the trap in a coral bordered callout:

```text
Watch out: [the tempting move, and the exact point where it goes wrong]
```

### 5. The key insight

One short section. State the insight in plain words before any algebra. A reader who stops here should know how to restart the problem alone.

### 6. Full solution

Step by step, one idea per step, ending with the answer pill:

```text
Answer: [letter], [value]
```

Formatting: real superscripts or proper typeset exponents, never caret form. A radical bar covers the whole radicand. Diagrams get a text description.

### 7. A second way to see it

Optional but preferred. A shorter, cleverer, or more visual route, or a check by estimation or substitution. Keep it under half the length of the full solution.

### 8. What this problem teaches

Three bullets maximum. Each bullet is a transferable move, not a fact about this one problem. Example shape: "When a total is fixed, track what changes and what stays the same."

### 9. Try a variant

One new problem in the same spirit, with the answer hidden in a details block or at the foot of the article. The variant is new writing, never a recycled contest or mock problem. Verify its answer by solving it fresh before publishing.

### 10. Closing block

```text
Official results and the complete PDF solution guide for this contest are on the
Results page: [results URL]
Solutions PDF: [PDF URL]

Next Primi Math contest: [date]. Start the test between 12:00 PM and 8:00 PM CT
on contest day. Once you begin, you have 30 minutes. Entry is free.
```

## Journal index card

Add one card to the Journal index when the article goes live, newest first:

```text
Hardest Problem Breakdown: [short problem nickname] ([contest month and year])
By Anderson, Founder of Primi Math | Estimated reading time: [minutes] minutes
[One sentence summary that names the trap without giving away the answer.]
```

## Production workflow

Contest day is Saturday. Publication day is the Friday after contest day.

1. **Saturday, after the window closes.** Export per-problem percent correct and most common wrong choices. Pick the hardest problem by percent correct among answered attempts. If two problems tie, pick the one with the more instructive trap and note the tie in the article.
2. **Sunday to Tuesday.** Draft the article from this template. Write and independently solve the variant problem.
3. **Wednesday.** Check the restated problem and choice order against the frozen contest version. Check every data figure against the export.
4. **Thursday.** Build the article page with site theme variables. Proof in light and dark mode and at phone width.
5. **Friday.** Publish in this order: official results, solutions PDF link, this article plus its Journal index card, then the pinned announcement with the exact text at the top of this template.
6. **After publishing.** Open the live article, the live results page, and the live PDF. Confirm the announcement text matches exactly and every link works.

## Quality checklist

* [ ] Problem statement and choice order match the contest exactly.
* [ ] Hardest problem choice is backed by percent correct from final data.
* [ ] No student names, usernames, student IDs, or scratch work appear anywhere.
* [ ] The variant problem is new and its answer was verified by a fresh solve.
* [ ] No em dashes or en dashes anywhere in the article.
* [ ] Scoring, if mentioned, reads: correct +5 on questions 1 to 5, +10 on questions 6 to 10, +15 on questions 11 to 15, blank +1, wrong -2.5 on questions 1 to 5, -5 on questions 6 to 10, and -7.5 on questions 11 to 15, maximum 150, ties broken by time.
* [ ] Next contest date and the 12:00 PM to 8:00 PM CT start window are correct.
* [ ] Article reads correctly in light mode, dark mode, and at phone width.
* [ ] The template file itself stays unpublished and out of the sitemap.
