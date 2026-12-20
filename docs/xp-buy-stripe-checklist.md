# Buy XP Stripe checklist for Dad

Create 5 one-off USD Stripe Payment Links. Guest checkout on. Save payment details off. Managed Payments off if Stripe offers it.

Students must sign in to Primi Math before buying, so XP credits the right account. A parent can pay at Stripe checkout. The Primi Math receipt goes to the parent email on the student account.

| Env key | Product name | Exact price | After-payment URL |
| --- | --- | ---: | --- |
| `xp-100` | Primi Math 100 XP | $4.99 | `https://primimath.com/shop-success.html?product=xp-100&session_id={CHECKOUT_SESSION_ID}` |
| `xp-250` | Primi Math 250 XP | $9.99 | `https://primimath.com/shop-success.html?product=xp-250&session_id={CHECKOUT_SESSION_ID}` |
| `xp-500` | Primi Math 500 XP | $17.99 | `https://primimath.com/shop-success.html?product=xp-500&session_id={CHECKOUT_SESSION_ID}` |
| `xp-1000` | Primi Math 1,000 XP | $29.99 | `https://primimath.com/shop-success.html?product=xp-1000&session_id={CHECKOUT_SESSION_ID}` |
| `xp-2500` | Primi Math 2,500 XP | $59.99 | `https://primimath.com/shop-success.html?product=xp-2500&session_id={CHECKOUT_SESSION_ID}` |

Add the 5 URLs to Render live `SHOP_PAYMENT_LINKS_JSON`, merging with the existing drill pack and bundle entries. Do not replace the whole JSON value.

Until a link is added, that deal shows Coming soon and cannot be bought.

The webhook checks the exact USD amount before crediting XP. A wrong-price link will not credit XP. Purchased XP is spendable on themes, mocks, drills, and cosmetics only. It never changes contest score, placement, prizes, or badges.
