# Detailed Score Report — Stripe setup (for Dad)

The report is built and ready. It cannot be bought until ONE Stripe
Payment Link exists. The Stripe account is Dad's, so Dad creates it.

## What to create (1 link, $4.99)

1. Sign in to the Stripe dashboard (Live mode).
2. Products > Payment Links > Create payment link.
3. Create a $4.99 one-time payment. Name it "Primi Math Detailed Score Report".
4. Set the "After payment" confirmation page to exactly:
   `https://primimath.com/report-success.html`
   (no query string after it; do NOT use mock-success.html).
5. Copy the Payment Link URL (it starts `https://buy.stripe.com/...`).

## Where to put it (either way works; env var wins)

Option A (on the server, no code change): in the Render dashboard,
open the live `primi-math` service > Environment, add:
- Key: `SCORE_REPORT_LINKS_JSON`
- Value: `{"report":"https://buy.stripe.com/PASTE-THE-LINK-HERE"}`
Then redeploy (or wait for the next deploy). The same variable on the
staging service `primi-math-test` enables reports there too.

Option B (in the code): copy
`data/score-report-links.example.json` to
`data/score-report-links.json` and replace the placeholder URL with
the real link. This file is git-ignored, so it never goes to GitHub;
on Render, Option A is the way to set it.

## How to check it worked

- Open primimath.com, sign in to the portal, open a submitted mock
  test result. The offer should now say "Get your detailed score
  report: $4.99" with a working Buy button.
- Before the link is set, the same offer says "Payment setup is
  coming soon" and no charge can happen.
- A real $4.99 test purchase proves the whole flow: the webhook
  records the purchase and the report page opens. (Stripe keeps its
  usual fee on a $4.99 payment.)

## Price

$4.99 per report, set by Anderson Dec 3, 2026. One purchase covers
ONE test: one contest attempt or one mock attempt. A retake needs its
own report. There is no bundle or season pass yet.
