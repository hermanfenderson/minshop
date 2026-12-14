# Crowdfunding mode (R13) — Monopolele campaign 2027

Start here. Written on 2026-12-08 by Claude (Mauro's coordinator) from decisions
Mauro took on 2026-12-07/08. The Italian strategy and the discussion notes live
on Drive: `Monopolele 2027/comunicazione/Strategia del crowdfunding – sintesi`
and `Monopolele 2027/sito/prompt-claude-code-crowdfunding-r13-20261208-bozza.md`.
The repository is the source of truth once this is folded into
`docs/ROADMAP_BENEFIT_MODE.md`.

## Why now

R13 is the **top priority**: the 2027 fundraising campaign opens **before
Christmas** and cannot open without it. Target: campaign live on the test shop
by 2026-12-16/17, in production 2026-12-18/19 (Mauro's go on every deploy). If
that slips, the campaign opens on 2026-12-27 complete rather than half-done.

## How to start

1. `git checkout main && git pull`, then branch `feat/crowdfunding` from `main`
   (`feat/benefit-mode` is already merged; the checkout currently sits on
   `cartoleriartistica`, leave it alone).
2. `nvm use 22`, `npm run verify` green before touching anything.
3. **First commit: documentation.** Rewrite R13 in `docs/ROADMAP_BENEFIT_MODE.md`
   with the decisions below. The 2026-10-30 line "every product counts towards
   the total" is **superseded**: only campaign levels count (plus the excess
   rule). Close the open questions this answers (selection by category; full
   vs excess; published data), keep the rest under "Still open" as questions
   for Mauro. Put R13 first in `docs/ROADMAP.md`. Push and show Mauro the diff
   before writing code.

## The model

The shop at `/support/` stays what it is: **year-round support**, i.e. the free
donation («Gratitude» / «Freewill donation»), perks with a minimum donation,
and the 5×1000 note. On top of it, clearly separated, sits the **campaign**,
which asks for **donations at levels only**, rewarded with the donor pin and
the other thanks. Public message: *you can support the festival all year with
a spontaneous donation or the merchandise; RIGHT NOW we ask you to help cover
the costs directly with one of the campaign levels.*

### 1. A campaign is configuration (Admin → Campaign)

- One active campaign: name per locale, slug, **start and end dates** (outside
  them nothing campaign-related is shown and the invites are off), optional
  **public goal** that can stay hidden, **milestones** (amount, text per
  locale, reached flag computed), intro text per locale, a cookieless YouTube
  URL, and the **product category whose products are the levels** (private and company levels alike).
- The internal funding need is never written in code or public config.
- Donations received outside the shop (bank transfer, SumUp, cash at the
  festival) go through the existing **Record a payment** (manual orders,
  receipt prefix M) against a level product, so they count like any other.

### 2. Levels are products

- Category «Campaign 2027» / «Campagna 2027» with **three level products**;
  names provisional until Mauro approves the texts: **Friend / Amico, 30 €**,
  **Supporter / Sostenitore, 100 €**, **Patron / Mecenate, 250 €**. The amount
  is a minimum donation as for every benefit product; paying more keeps the
  level reached. **Private donors have these three levels only** (Mauro,
  2026-12-08: no 500 € level, no dinner for private donors).
- Behave like Gratitude: no stock, no shipping, never sent to Printful,
  quantity 1, one level per order (the amount decides the level), same
  donation receipt and texts.
- **Every level issues its own voucher** (Mauro, 2026-12-08): the voucher
  names the level and **lists what that level is entitled to** (e.g. the donor
  pin for all, the artist photo from Supporter, the stage moment for Patron,
  the dinner for companies). The list is configured per level product, text
  per locale, so it changes without code. Code in the email, on the order page
  and on the voucher itself, redeemable at the festival; admin marks each
  entitlement collected, with the date. **Every voucher always shows a mockup of the two pins** (Mauro,
  2026-12-08): one picture per campaign, from Media. Vouchers exist for levels
  only. A
  higher level lists its own entitlements in full, not "everything below
  plus".
- Checkout extras for a level: display name for the wall (or anonymous; already
  there), **"on behalf of"** for gifts (open question 1), and for Patron a
  **consent to be filmed on stage and published on social media** (checkbox,
  configurable text per locale, exported in the CSV).

### 3. The counter

- **Total raised = settled donations on the campaign category**, net of
  refunds, plus manual payments. No shipping, no other products, no Gratitude.
- **Excess rule (Mauro, 2026-12-08):** in an order without a level, the
  donation **above the perks' minimums**, or the whole Gratitude amount, counts
  as the level whose threshold it reaches: wall placement in that tier and,
  unless Mauro says otherwise, voucher and counter. Example: a 25 € t-shirt
  paid 55 € → 30 € above → Friend. Computed per order over the non-campaign
  lines.
- **Everything is always summed (Mauro, 2026-12-14; supersedes "in an order
  without a level" above and "the excess does not count beside a level").**
  What an order gives the campaign is one sum: the level line, the whole free
  donation and, when the excess rule is on, what is given above the perks'
  minimums. With a level in the order the voucher names the **highest level of
  the same audience that sum reaches, never below the one bought**, and the
  counter takes the whole sum. Roadie 30 € + 70 € free donation = Fonico,
  +100 €, exactly as a 100 € free donation alone.
- **The basket shows the sum.** The cart keeps one level line: a free donation
  added beside a level joins it, the line's product becomes the level the
  amount reaches, and the cart says so («Abbiamo sommato…»). Typing a higher
  amount on a level line moves it to the level that amount reaches. With a
  level in the basket the «add a free donation?» question at payment is not
  asked; the chooser is the way to give more.
- **The cart's invite** (basket without a level) never proposes less than the
  order already earns: a free donation that is a level by itself can become
  that level's product at the same amount; when a perk paid above its minimum
  already counts, the invite asks only for what is missing, as a higher free
  donation.
- **Refunds (Mauro, 2026-12-14):** these are donations. A refund is foreseen
  only for physical goods, on their minimum value. Counter and voucher follow:
  a refund is taken from the part of the order outside the campaign (perks'
  minimums, shipping) and leaves the campaign's part whole; only a refund
  beyond that part (full refund, chargeback) reduces it and may void the
  voucher. Supersedes the proportional rule.
- **Decided 2026-12-14 (Mauro):** a voucher keeps the threshold it was issued
  at (raising a level's minimum never voids earlier vouchers); the moment of
  **checkout**, not of settlement, decides whether a donation falls inside
  the campaign (`orders.checkout_at`, 0056); a level is on sale only while its
  campaign is open; the public-list box is shown only to a basket that reaches
  a level; while a campaign is open the cart drawer and «donate now» lead to
  the cart page, where the invite and the chooser are.
- **Public list (Mauro, 2026-12-14):** for a basket that reaches a level the
  box starts ticked (by script only) and a dialog asks to confirm it in the
  positive before payment; a company may choose the name shown (its sign),
  else its legal name; the same name goes on the map.
- Shown: total, number of donors (orders that reached a level), goal and
  percentage when public, days to closing, milestones with status.

### 4. The donor wall

- Opt-in at checkout only; chosen name or first+last name; "anonymous" on
  request. **No amounts**, only the tier (open question 4).
- **Two separate groups**: **Donors** (private) in the three tiers, top tier
  first, chronological inside; **Company donors**, with the company name only,
  in their tiers the same way, under a heading that says they donated.
  **No logos** (Mauro, 2026-12-11): they are donations, not sponsorships, and a
  logo would read as one.
- **Sponsors are not on the wall** and are not part of this work (Mauro,
  2026-12-08).
- Company levels are **separate products** (Mauro, 2026-12-08): three company
  level products at 250 / 500 / 1,000 €, in the campaign category, with the
  company data required at checkout. They count towards the total like the
  private levels.
- **Edition-specific, and it stays live in that year's archive** (Mauro,
  2026-12-08): each edition's campaign keeps its page, counter and wall after
  closing, read-only. Admin can remove a name.

### 5. The "on top" invite (Mauro, 2026-12-08)

While the campaign is open, anyone donating through Gratitude or buying merch
is **always invited to join the campaign** (Mauro, 2026-12-08, repeated), in
three places:

1. **At checkout, as a modal** (Mauro, 2026-12-08): pressing the checkout
   button opens a modal that explains the campaign and offers the levels for
   the donor's kind, **individual or company** (the company box). Without
   JavaScript, the same offer as a box in the cart. The original plan was:
   **Cart**, above the total: "Join the 2027 campaign?" with the three levels
   as buttons that add the level product; if the excess already reaches a
   tier, the box says instead "Your donation already makes you a Friend: your
   pin is waiting".
2. **Thank-you page** after payment, when the order has no level and reached
   none: same invite, with a direct link that opens a level checkout with the
   donor's data prefilled.
3. **Confirmation email**: a paragraph with the same invite and link.

Never shown when the order contains or reached a level, nor outside the dates.
Texts per locale from the admin, placeholders to start.

### 6. Where it shows

- **In the shop**: a section of its own at `/support/<slug>/` and
  `/it/support/<slug>/` (slug from Mauro, e.g. `campaign-2027`), theme
  `monopolele`: why (text + video), counter, the three levels with buttons,
  milestones, wall, a company box linking to the sponsor page, where the money
  goes (free text), and at the bottom the pointer to `/support/` for
  year-round support. The `/support/` catalog hides the level products among
  the perks and shows a strip with the small counter and the campaign link
  while open.
- **For the Astro site** (`~/monopolele-web`): a public, briefly cached JSON
  at `/support/api/campaign.json` with total, donors, goal and percentage when
  public, days left, milestones, open/closed, and the wall. The home shows the
  "Join the 2027 campaign" block only when open; that part is done in
  `monopolele-web`, not here.
- Catalog API, structured data and `llms.txt` describe levels as campaign
  donations with a voucher, not perks to ship.

### 7. Admin

- Admin → Campaign: configuration above, preview of counter and wall, list of
  campaign donations with level, wall name, voucher and collection status,
  CSV export (artist photo/selfie list from Supporter, on-stage Patrons with
  video consent, dinner guests: private Patrons and company Supporter/Patron,
  with the chosen evening; the admin sets a seat cap per evening).
- Each entitlement on a voucher is marked collected by hand, with the date.

### 8. Voucher desk with a PIN (Mauro, 2026-12-08)

At the festival the pins are handed out by volunteers, not by whoever holds
the admin password. Same pattern as the workshop steward and street admin PINs
of `monopolele-web` (`migrazione-zite/SCHEMA-PROPOSTA.md`, 2026-11-19):

- A page of its own, e.g. `/support/admin/vouchers/` (or a short path such as
  `/support/desk/`), reached with a **numeric PIN** instead of the admin
  password. The PIN is set and changed in Admin → Campaign; **only its hash**
  is stored (settings table, like `admin_password_hash`).
- The PIN grants **this page only**: find a voucher by code (typed or scanned
  from a QR on the voucher) or by donor name/email, see the level and its
  entitlements, mark each one **delivered** (date and who: "desk" vs admin),
  undo a mistaken mark. Nothing else of the admin is reachable with it: no
  orders, no settings, no donor data beyond name and level.
- **The server checks the PIN session on every call**, not only at the PIN
  screen (the Zite flaw). Signed, short-lived session cookie (a festival day),
  invalidated when the PIN changes. **Attempt limit per IP** on the PIN login.
- Phone-first layout: big search field, big buttons, works on the festival
  Wi-Fi or mobile data; no client JS required to mark a voucher.
- The full admin keeps the same view with all the data, plus the CSV.

### 9. Earlier donations get their pin too (Mauro, 2026-12-10)

Whoever gave the free donation (Gratitude) **before the campaign opened** at or
above a level's threshold is put on the pin list anyway. Admin → Campaign →
**Earlier donations** lists those orders (after the previous campaign closed,
net of refunds, only the free donation, not the excess over perks) and issues,
for the ticked ones, the voucher of the level the amount reaches, marked
`recovered` (migration 0052). Recovered vouchers show on the order page and at
the desk like any other, but **do not count** towards the total or the donor
count, are **not on the wall** (nobody opted in) and **send no email**: a
message to those donors is a separate decision for Mauro.

### 9b. The campaign page lives on the website (Mauro, 2026-12-11)

Like Gratitude, the levels are products only to take the payment. **They are
never listed in the shop**: the catalog, its category links and the related
products leave out campaign levels and the campaign's category. Their product
pages, the cart and the APIs still know them. The shop keeps only:

- level products, cart and checkout (one level per order), vouchers and emails;
- the public JSON (counter, wall, texts);
- on `/support/`, while the campaign is open, a card with the small counter and
  a button to the campaign page. The page's address is set per language in
  Admin → Campaign («Campaign page on the website»), and is also in the JSON
  as `pageUrl`.

**The campaign page is in `monopolele-web`** at `/2027/campaign/` and
`/it/2027/campaign/`. It reads the JSON server-side with a short cache and
shows why, the video, the counter, the milestones, the wall and the way to
join. The site is free to present joining as a **wizard** (Mauro,
2026-12-11): person or company, then the level, nudging towards the higher
ones. It ends on the level's product page or adds the level to the cart; the
shop is on the same origin (`/support/`), so a form POST from the site to the
cart is allowed. At archiving, the same page reads the frozen JSON instead and
loses the buttons (section 10). This replaces the shop page `/support/<slug>/`
of section 6.

### 10. Archiving the edition (Mauro, 2026-12-11)

The campaign page in the shop is dynamic (Astro SSR on the shop Worker, D1).
It never enters the edition archive as such. It must stay coherent with
`monopolele-archives` (`docs/architecture/annual-archive-contract.md`,
`url-policy.md`), checked 2026-12-11:

- **Data:** once the campaign is closed, `/api/campaigns/<slug>.json`
  (schema `minshop.campaign/1`) is final. A frozen copy goes into
  `monopolele-web` as content of the edition (e.g. `content/2027/campaign.json`),
  with its source and hash recorded. It is never read from the shop or D1 at
  build time.
- **Page:** `monopolele-web` renders `/2027/campaign/` and
  `/it/2027/campaign/` from that copy (English slug, not translated; the pair
  goes in `routes.json`). It shows the texts, the final total and donors, the
  milestones and the wall. It has no donate buttons, no `/support/` links and
  no shop scripts; these removals are listed in `archive-changes.md`.
- **Video:** an external YouTube link, listed among the external services,
  ideally with a local poster image.
- **Privacy:** the JSON holds only names whose owners consented at checkout,
  plus aggregates; no amounts, emails or raw exports. The archive brief admits
  public thank-you names when their publication was confirmed: the checkout
  consent text must say that the name stays in the edition's archive. Removing
  a name after archiving means a new archive version (reason, diff, QA,
  checksums).
- **Open:** whether the stable slug is `campaign` or an existing root page
  slug (`donations`, `give`); decide with the site work.

## Unchanged

Benefit Mode, receipts, refunds, donor data, "donation" wording, Stripe only,
10,000 € cap per contribution, no sponsorships through the shop, no upstream.
Level products follow Gratitude's rules. No public goal and no production
payments before Mauro's go.

## Open questions for Mauro (none blocks the start)

1. **Gift**: an "on behalf of" field so wall name and voucher go to someone
   else. Proposal: yes, it is the Christmas angle.
2. ~~Company donors: same products or separate?~~ **Decided: separate
   products** (Mauro, 2026-12-08). Still open: their names.
3. **Voucher and counter** for orders reaching a tier through the excess rule.
   Proposal: yes to both.
4. **Amounts on the wall**: proposal no, tiers only.
5. Campaign name and slug, level and page texts per locale: from Mauro;
   placeholders until then.
6. **What each level is entitled to**: the list for each of the six levels
   (three private, three company), per locale. Placeholders until then.
7. **Voucher format**: on the order page and in the email only, or also a
   printable PDF like the receipt? Proposal: also PDF, same layout as receipts.

## Suggested order

1. Roadmap commit. 2. Level products, voucher, excess rule. 3. Counter and
JSON. 4. Campaign section in the shop. 5. Wall. 6. On-top invites (cart,
thank-you, email). 7. Admin → Campaign and CSV. 7b. Voucher desk with PIN. 8. Test shop with test
payments: plain level, perk + level, perk with excess, Gratitude with excess,
partial and full refund, closed campaign. Production only with Mauro's go, no
link from the home until he asks.
