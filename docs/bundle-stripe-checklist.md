# Bundle Stripe checklist for Dad

Create 12 one-off USD Stripe Payment Links. Guest checkout on. Save payment details off. Managed Payments off if Stripe offers it.

Students must sign in to Primi Math before buying, so bundle items credit the right account. A parent can pay at Stripe checkout. The receipt goes to the parent email on the student account.

| Env key | Product name | Exact price | After-payment URL |
| --- | --- | ---: | --- |
| `bundle-starter` | Primi Math Starter Bundle | $9.99 | `https://primimath.com/shop-success.html?product=bundle-starter&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-practice` | Primi Math Practice Bundle | $19.99 | `https://primimath.com/shop-success.html?product=bundle-practice&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-champion` | Primi Math Champion Bundle | $34.99 | `https://primimath.com/shop-success.html?product=bundle-champion&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-cosmetic` | Primi Math Cosmetic Bundle | $14.99 | `https://primimath.com/shop-success.html?product=bundle-cosmetic&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-algebra` | Primi Math Algebra Power Bundle | $12.99 | `https://primimath.com/shop-success.html?product=bundle-algebra&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-geometry` | Primi Math Geometry Power Bundle | $12.99 | `https://primimath.com/shop-success.html?product=bundle-geometry&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-number-theory` | Primi Math Number Theory Power Bundle | $12.99 | `https://primimath.com/shop-success.html?product=bundle-number-theory&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-counting` | Primi Math Counting Power Bundle | $12.99 | `https://primimath.com/shop-success.html?product=bundle-counting&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-prime-infinity` | Primi Math Prime Infinity Bundle | $99.99 | `https://primimath.com/shop-success.html?product=bundle-prime-infinity&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-christmas` | Primi Math Christmas Bundle | $12.99 | `https://primimath.com/shop-success.html?product=bundle-christmas&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-pi-day` | Primi Math Pi Day Bundle | $9.99 | `https://primimath.com/shop-success.html?product=bundle-pi-day&session_id={CHECKOUT_SESSION_ID}` |
| `bundle-new-year` | Primi Math New Year Bundle | $14.99 | `https://primimath.com/shop-success.html?product=bundle-new-year&session_id={CHECKOUT_SESSION_ID}` |

Add the 12 URLs to Render live `SHOP_PAYMENT_LINKS_JSON`, merging with the existing drill, XP deal, and other entries. Do not replace the whole JSON value.

Until a link is added, that bundle shows Coming soon and cannot be bought. Seasonal bundles also show Coming soon outside their season: Christmas December 1 to December 31, Pi Day March 1 to March 31, New Year December 31 to January 31, Central Time.

The webhook checks the exact USD amount before granting anything. A wrong-price link grants nothing. Main and subject bundles are one per student. Seasonal bundles are one per student per season. Purchased XP never changes contest score, placement, prizes, or badges.
Subject Power aliases: Render live keys `bundle-algebra-power`, `bundle-geometry-power`, `bundle-number-theory-power`, and `bundle-counting-power` (and success URLs with those product keys) are accepted and canonicalized to the catalog ids above. Canonical keys win if both are present.

Pi Day Bundle contents: Pi Day badge, 250 XP, and 1 mystery box (same mystery-box pattern as Christmas and New Year). Price stays $9.99. Existing buyers with an unused legacy Pi Day puzzle credit get it converted to that mystery box on their next signed-in Shop visit.
