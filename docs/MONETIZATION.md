# Monetisation playbook: from zero to first revenue

For the owner. This is the step-by-step path to taking the first payment for
Forge, and what to watch afterwards. Third-party facts here (fees,
features, policies) were noted in 2026 and change often. **Verify each one on
the provider's own site before you rely on it.**

## 1. The model in one paragraph

Forge is source-available (FSL-1.1-MIT) and sold as a one-time
purchase. Users bring their own AI account, so you carry no per-user AI cost
and there is nothing that justifies a subscription. The free tier gives
unlimited demo mode plus 3 full AI analyses. A licence key removes the limit.
Keys are verified offline, so you run no licence server.

| Tier | Price | For | Includes |
| --- | --- | --- | --- |
| Free | £0 | Trying it | Demo mode unlimited, 3 full AI analyses |
| Personal | £39 one-time | Individuals | Unlimited analyses, 1 year of updates |
| Pro | £129 one-time | Commercial and client use | Unlimited analyses, 1 year of updates |

Both paid tiers: 14-day refund. Existing reports are never locked.

## 2. Pricing rationale

The buyer is deciding whether to spend real money on a patent attorney or a
first prototype. Against that, tens of pounds is small, but the buyer has not
yet seen value, so the free analyses have to do the selling.

Competitor anchors (check current prices before quoting any of them publicly):

| Product | What it is | Price point | How Forge differs |
| --- | --- | --- | --- |
| canitbebuilt.ai | Hosted buildability check | Hosted service | Your idea is uploaded to their servers. Forge is local |
| DimeADozen | Market-focused idea validation report | About $129 per report | Market validation, not engineering feasibility. Priced per report |
| ValidatorAI, IdeaProof | Market and startup idea validators | Varies | Market-focused, hosted |
| Patent-only search tools | Prior-art and patent search | Varies, often subscription | No feasibility, BOM or prototype plan |

None of these combines engineering feasibility, novelty screening, a BOM and a
prototype plan in a local app. That combination, plus privacy, is the
position. Do not claim to replace a patent search or an engineer.

Why these numbers:

- **Pro at £129** sits at the price of a single DimeADozen report, for
  unlimited reports. That comparison is easy to make and easy to believe.
- **Personal at £39** is low enough for a hobbyist inventor to buy without
  asking anyone, and high enough to cover payment fees and support time.
- **One-time with a year of updates** fits a tool people use in bursts. It
  also avoids the "another subscription" objection. Renewals after year one
  are a later decision; do not build for them yet.
- **Three free analyses** lets someone test one idea properly (run, adjust,
  re-run) and still hit the limit on their second idea.

Change one thing at a time and give each price at least a few dozen checkout
visits before you judge it.

## 3. Set up the store (Polar)

**Recommendation: Polar (polar.sh) as merchant of record.** A merchant of
record is the legal seller: it charges the customer, collects and remits VAT
and sales tax worldwide, and pays you out. As a UK solo developer this spares
you EU and overseas VAT registration for digital sales. Polar's fees were
roughly 5% + 50¢ per transaction as of mid-2026. **Verify current fees, payout
countries and payout schedule before you commit.**

Do **not** use Lemon Squeezy: it closed to new sign-ups in November 2026 and
ends payment processing in March 2027.

Steps:

1. Create a Polar account and organisation. Complete identity and payout
   verification early; it can take days.
2. Create two **one-time** products: "Forge Personal" (£39) and
   "Forge Pro" (£129). Set the currency to GBP. Confirm how Polar
   displays VAT at checkout (inclusive or added).
3. In each product description, state plainly: one-time payment, bring your
   own AI account, 1 year of updates, 14-day refund, licence key delivered by
   email.
4. Make sure checkout collects the buyer's **name and email**. Both go into
   the licence key.
5. Set the refund policy text to 14 days, and link your terms of sale and
   privacy notice. Neither exists in the repository yet; write and publish them
   before you take a payment. Earlier drafts are in git history
   (`git log --diff-filter=D -- docs/TERMS.md`).
6. Create a checkout link for each product.
7. Buy your own product once with a real card, then refund it, so you have
   seen the full customer journey and the refund flow.

About Polar's built-in licence-key benefit: as far as we know it issues keys
in Polar's own format and validates them through Polar's API (check its docs). Forge verifies its own
`FAI1.…` keys offline, so the built-in benefit does not replace
`scripts/license.mjs`. Use Polar for payment and notification, and issue the
real key yourself (section 5), or automate it (section 6).

## 4. Where the store URL goes

| Place | What to set |
| --- | --- |
| `apps/desktop-main/src/licensing/constants.ts` | `PURCHASE_URL` — one URL the app opens from its "buy a licence" button. While it is an empty string the button is hidden. Point it at a page that offers both tiers: your pricing section (`https://rbhavsar101.github.io/forge/#pricing`) or a Polar storefront |
| `site/index.html` | Replace `YOUR_PERSONAL_CHECKOUT_URL` and `YOUR_PRO_CHECKOUT_URL` |
| `README.md` | Same two placeholders in "Free and paid" |

`PURCHASE_URL` is compiled into the app, so set it **before** you tag the
release. Changing it later needs a new build.

## 5. Issue keys by hand (do this first)

One-off setup, on your own machine:

```bash
node scripts/license.mjs keygen     # only if no vendor key exists yet
node scripts/license.mjs pubkey     # prints the public key
```

- The private key lives at
  `~/.config/feasibilityai-vendor/license-private.pem`. **It must never be
  committed, uploaded to CI, or sent to anyone.** Back it up offline (password
  manager attachment or an encrypted USB stick). If you lose it you cannot
  issue keys for builds already shipped. If it leaks, anyone can mint keys.
- The public key in `apps/desktop-main/src/licensing/publicKey.ts` must match
  your private key **before** you build a release. Do not run `keygen` again
  after shipping: a new key pair invalidates every key already sold.

For each sale (Polar emails you the order):

```bash
node scripts/license.mjs issue --tier pro --name "Customer Name" \
  --email customer@example.com --updates-until 2027-12-08
```

- Use `--tier personal` or `--tier pro` to match the product bought.
- Set `--updates-until` to the purchase date plus one year. If you leave it
  out, the key records no update end date.
- The key (starting `FAI1.`) is printed to standard output. Check it with
  `node scripts/license.mjs verify <key>`.
- Email it to the customer from `support@forge.membrs.ai` with these
  instructions: open Forge → **Settings → Licence** → paste the whole
  key including `FAI1.` → activate.
- Keep a simple ledger (spreadsheet): order ID, date, tier, name, email,
  licence ID printed by the script, refund status.

Aim to send keys within a few hours. Say "keys are sent by email, usually
within X hours" on the checkout page so a delay is expected, not alarming.

Things to know about the key system as built:

- The update date in the key is informational. The app does not currently
  block newer versions after that date. "1 year of updates" is a policy you
  can enforce later; today it is honour-based.
- There is no revocation. A refunded key still verifies. That is an accepted
  cost of offline keys; note refunds in the ledger and move on.
- Anyone can build from source without a key, which the FSL permits for
  personal and internal use. People pay for convenience, updates and to
  support the work. Do not spend effort on copy protection.

## 6. Automate later (after roughly 20 sales)

Manual issuing is fine until it costs you more than an hour a week.

1. In Polar, add a webhook for the paid-order event (check Polar's docs for
   the current event name) pointing at a small serverless function.
2. The function verifies the webhook signature, maps the product ID to
   `personal` or `pro`, runs the same logic as `license.mjs issue`
   (name, email, tier, updates-until = now + 1 year) and emails the key
   through a transactional email service.
3. Handle the refund event by recording it in your ledger.
4. Make the function idempotent on order ID so a retried webhook does not
   send two keys.

Trade-off: automation means the private key must live in the function's
secret store instead of only on your laptop. Use the platform's encrypted
secrets, restrict who can read them, and never log the key.

## 7. Realistic expectations

Most paid desktop tools from solo developers earn little, and many earn
nothing. Plan for that.

- One existence proof that the model can work: Yaak, a source-available API
  client that charges for its official binaries, reported reaching roughly
  $5k in monthly recurring revenue in its own September 2026 post
  (<https://yaak.app/blog/funding-open-source>). **Read the post and confirm
  the figures before citing it.** Yaak is a developer tool with a different
  audience and its own licensing terms, and it did not get there overnight. It shows the approach is possible. It is not a forecast for
  Forge.
- A one-time price means revenue stops when new buyers stop. Expect a spike
  at launch and a long quiet tail unless you keep publishing and improving.
- A sensible first goal is **10 paying customers**. That proves someone
  outside your own circle values it, and it pays for the Apple Developer
  Program and a Windows signing certificate.
- Only a small share of people who try a free tier ever pay. Treat your own
  conversion rate as unknown until you have measured it.

## 8. What to measure

The app has no telemetry and should stay that way; it is central to the
privacy promise. Measure outside the app:

| Signal | Source | Why |
| --- | --- | --- |
| Release downloads per platform | GitHub Releases download counts | Top of funnel; which platform to sign first |
| Landing page visits and referrers | GitHub repo traffic (14 days only: record weekly), or privacy-respecting analytics if you add them and update the privacy notice | Which channel works |
| Checkout visits → purchases | Polar dashboard | Whether price or page is the problem |
| Personal : Pro ratio | Polar | Whether Pro is positioned correctly |
| Refund rate and stated reasons | Polar plus your ledger | Product–promise mismatch |
| Time from order to key sent | Your ledger | When to automate |
| Support emails by topic | Inbox labels | What to fix or document next |
| Stars, issues, skill installs | GitHub | Interest, not revenue |

Ask every buyer one question in the key email: "What were you about to do
before you found this?" The answers are worth more than any dashboard.

## 9. Costs to plan for

| Item | Cost | When |
| --- | --- | --- |
| Apple Developer Program | $99 per year | Before shipping a macOS build people can open without warnings |
| Windows code signing (OV certificate) | Roughly $130–510 per year | After first sales. Azure's low-cost signing service is not available to UK individuals |
| Domain and email | About £10–20 per year plus mailbox | Before launch |
| Merchant of record fees | Roughly 5% + 50¢ per sale (verify) | Per sale |
| Solicitor review of terms and privacy notice | Varies | Before launch if you can; before scaling at the latest |

Pragmatic order: launch Windows unsigned with the SmartScreen click-through
documented, sign macOS from day one if you can afford the $99, and buy a
Windows certificate once sales cover it. Details in
[LAUNCH-CHECKLIST.md](LAUNCH-CHECKLIST.md).

## 10. Tax and admin (UK)

Not tax advice. Tell HMRC about the income (sole-trader self-assessment or a
company), keep the merchant of record's payout statements, and ask an
accountant how payouts from an overseas merchant of record are treated for
your situation.
