# Spec — Pay from a letter or an email, no account (Phase 3 of plan-payments-easy)

> Package 3.0. Written 2026-12-12 from the code on `payments-easy` at
> `128088f8` (Phase 2 built through 2.8; 2.5 and 2.6 not yet built; Phase 4
> specified, running ahead of Phase 3). Line numbers are as read that day.
> Builds on [spec-payments-owner.md](spec-payments-owner.md) (bills,
> `planPayment`, the quote, direct charges, the balance lines, pay ahead),
> [spec-payments-desk.md](spec-payments-desk.md) (the collections desk,
> reminders, bulk statements, the unit as the account) and
> [spec-payments-exact.md](spec-payments-exact.md) (Phase 1).
> Plan rows: §5 Phase 3 (3.1–3.5), §10 items 4 (pay without signing in) and
> 10 (direct charges), §13 G (webhook guards).
>
> Workers: read §0, §1 and the sections your package names. §12 is the build
> order. It replaces the plan's Phase 3 table (plan §7 rule 3). Decisions are
> D-100 to D-122 (§11). Stripe stays in test mode throughout.
>
> **One schema apply for Phase 3** (§9): `scripts/add-pay-link-fields.ts`
> makes two collections, `pay_links` and `stripe_webhook_events`. 3.1 builds
> it as a dry run and **stops for Peter to apply it**.

---

## 0. What the code does today (facts this spec builds on)

| Area | Fact | Where |
|---|---|---|
| Who owes | A charge (`payment_requests`) belongs to one **member** (`member`). Statements, the collections desk, reminders and autopay read "a household" as that billed member. A two-unit owner is one household; co-owners split by `ownership_pct` are each their own household (spec-payments-desk §17) | `core/server/api/org/receivables/statement.get.ts`, `scripts/billing-worker.ts` |
| Quote | `readPayContext(orgId, memberId)` makes one batched read: the member's open charges, held credit, pending payments, the operating fund, and the org's order, state, fee and Connect fields. The QuickBooks lead link is read inside it and refused there (409 `quickbooks_leads`). `priceOrRefuse` adds the refusals for on its way, foreign charge, mirrored charge and `pinned_missing`. Lines come from `planPayment` | `core/server/utils/pay-quote.ts:117-215,253-280` |
| Quote route | `POST /api/org/money/quote`: membership, then `payingMemberFor`, then `requireModule(payments)`, then `readPayContext`, then `isDemoOrg`. Options for bank, card and saved methods. Card funding is re-priced by `paymentMethodId`, and the sheet's intent by `paymentIntentId` | `core/server/api/org/money/quote.post.ts` |
| Intent | `POST /api/stripe/paymentintent` needs a user session (`requireUserSession`, then `requireMembership`). `duesOptions` does the module, `readPayContext`, demo, `not_collecting` (409), price, `quote_changed` (409), metadata (`app`, `organization_id`, `member_id`, `charge_ids…`, quote keys, `ahead_*`, `sheet_id`, `paid_by_*`) and a **direct charge** on the connected account with `directChargeApplicationFeeCents`. The idempotency key is `pay:<org>:<member>:<sha1>:<10-min bucket>`, with the sheet nonce in `extra` | `core/server/api/stripe/paymentintent.post.ts:83-499` |
| Webhook order | Today: signature (any of the mode and Connect secrets), then the mode of the signing endpoint, then `expectedModeOf` (the org from metadata, or from the dispute's transaction, or from `event.account`) and the mode refusal (200 `mode_mismatch`), then the app tag gate on `payment_intent.*`, then the `switch`. **Nothing records an event id**. Every handler is idempotent on its own: the transaction is unique on `stripe_payment_intent_id`, allocations on `dedupe_key`, refunds on `refund_ref`, and the status guards ("already recorded", "already ${status}") | `core/server/api/stripe/webhook.post.ts:26-240,1799-1826` |
| `event.account` | Read only to pick the account for `saveMethodOfIntent`, `fillChargeOfIntent`, `handleChargeSucceeded` and payouts, and in `expectedModeOf` to find the org when metadata names none. **It is never compared with the org that metadata names** | `webhook.post.ts:131-212,1815-1825` |
| Replay tests | Fixtures under `tests/server/fixtures/stripe` are delivered **twice with the same event id**, against a stateful `MemoryDirectus` with unique keys on `stripe_payment_intent_id` and `dedupe_key`. The tests assert the money after the replay | `tests/server/stripe-webhook-replay.test.ts`, `stripe-webhook-pending-replay.test.ts`, `stripe-webhook-pay-ahead.test.ts`, `stripe-webhook.test.ts` |
| Public token precedent | `/approve/[token]` and `/api/public/event-approval/[token]`: a random token stored on the row, 404/410 for unknown, expired or decided, and an allowlisted answer. Rate limits: per IP on GET (60/min), and per IP and per token on POST | `app/pages/approve/[token].vue`, `core/server/api/public/event-approval/[token].get.ts` |
| Signed-token precedent | The QuickBooks OAuth state: `base64url(payload).base64url(HMAC-SHA256)` with `timingSafeEqual` and an expiry. Pure, with the key passed in. `SUPPORT_REPLY_SECRET` is both the key and the on switch (unset means off) | `core/shared/quickbooks/state.ts`, `core/server/utils/support-reply.ts` |
| Rate limiter | `rateLimit(key, max, windowMs)`: in-process and fixed-window. Its header says it is "per-process … pair it with an unguessable token". `clientIp(event)` reads `x-forwarded-for` | `core/server/utils/rate-limit.ts` |
| Refusals | Demo: `isDemoOrg` (403 "Payments are disabled in the demo."). Records level or payments off: `requireModule(event, orgId, 'payments')` (404 `module_off`, from `modules.finance_level` and the `payments` toggle; `core/shared/finance/levels.ts`). QuickBooks leads: `readBatchWithLead` then `refuseWhileQuickbooksLeads` (409). No live connected account: 409 `not_collecting` (D-2) | `core/server/utils/demo.ts`, `addons.ts:102-111`, `quickbooks.ts:59-85` |
| Pay URLs in mail | The worker's reminders and autopay notices link to `${APP_URL}/${slug}/payments` (`billing-worker.ts:602,821,893`). The in-app notices use `path: "/payments"` (`payment-notify.ts:85,196`; `core/shared/reminders/messages.ts:72-89,312`). 2.5's posted notice and 4.3's Send Reminder Now and statements send are specified but **not built** | as listed |
| PDFs | Receipt and year-end statement are drawn on the server: `renderMoneyPdf` (jsPDF) with `buildReceiptDoc` and `buildYearEndDoc`. The period statement is drawn in the browser (`buildStatementDoc` → `useReportPdf`). 4.3 adds a server-made `buildPeriodStatementDoc` for bulk statements | `core/server/utils/money-pdf.ts`, `core/shared/reporting/receipt-pdf.ts`, `statement-pdf.ts` |
| QR | **No QR library** in `package.json`. jsPDF 4 is present | `package.json:257` |
| Branded mail | `sendBrandedTransactionalEmail` (CTA `{label, path}` on the org's slug and the app URL), `resolveEmailBranding`, `resolveSender`. Demo email is suppressed unless `DEMO_ALLOW_EMAIL` | `core/server/utils/transactional-email.ts`, `email-branding.ts`, `demo.ts` |
| Receipt to a member with no account | `notifyPaymentReceived` reaches **users** (bell, push, email twin). A member with no `user` gets no receipt from the app; Stripe's `receipt_email` is set from the body's `email` | `payment-notify.ts:41`, `paymentintent.post.ts:439` |
| Audit | `writeAuditEntry` is the only writer to `org_audit_log` (append-only) | `core/server/utils/audit-log.ts` |
| Secrets | Server-only keys live in `runtimeConfig` (`core/nuxt.config.ts:181-300`). A key with rotation has a `…_PREVIOUS` twin (`connectionsSecretKey`) | `core/nuxt.config.ts` |

---

## 1. Rules for every Phase 3 package

1. Plan §3 rules hold. The server prices every payment through the one quote.
   A fee is never dues. One bill. The owner never picks a fund. Plain words.
   Phone first.
2. **The link is the only authority on a pay-link route.** The household (the
   member), the community and the charges come from the link's row, never
   from the body, the query or a session. The routes do not read the session.
   A signed-in visitor is treated like anyone else (D-113).
3. **Verify before you read.** A request is rate-limited, then its token is
   checked by signature and expiry with no Directus read. Only a token that
   passes costs one batched read (Directus reads serialize: plan §7).
4. **Allowlist answers.** Every pay-link answer is built field by field from
   a typed shape (§3.6). A test asserts its exact keys. No member name, email,
   phone, address, member id or user id ever leaves these routes.
5. **The same refusals as the signed-in sheet, in the same order**: the
   community's switch for links, then module (Records level or payments off),
   then QuickBooks (inside the batch), then demo, then `not_collecting`
   (§3.4).
6. **Every money write on these routes goes through `readPayContext`,
   `priceOrRefuse` and the shared intent builder.** There is no second pricing
   path and no second set of metadata.
7. Owner words: "Pay link", "This link has expired", "Email Me a New Link",
   "On its way", "Bank fee", "Card fee", "Lowest fee", "Create Your Account",
   "Turn on autopay". Never "token", "intent", "member", "household" (on owner
   screens), "allocation" or "revoked".
8. Theme tokens only. `AppButton` in Title Case, row labels in sentence case
   (docs/button-type-case-system.md). No `app/components/ui` edits.
9. Test mode: `PaymentTestModeBand` at the top of the page. Receipts and
   emails carry `TEST_MODE_NOTICE`.
10. Never log or store a token or a short code in clear. Logs name the link by
    its row id (§2.7).

---

## 2. The pay link (package 3.1)

### 2.1 What a link is

A **pay link** lets whoever holds it see one household's bill in one community
and pay it. Its only data are the unit labels and the bill lines (Decided 4).
Each one is a row in `pay_links` (§9). There are two ways to carry it:

- **The URL**, `https://<app>/pay/<token>`. The token is signed (§2.2). This
  goes in emails and in the QR code.
- **The short link**, `https://<app>/p/<CODE>`, for typing from paper. The
  code is 10 characters of Crockford base32 shown as `K7M2-QX9R-4T` (§2.3).
  `/p/<code>` looks up the row and redirects to `/pay/<token>`.

`<app>` is the app's own origin (`APP_URL`), never a community's custom domain
(D-112). The page carries the community's name, logo and colour.

**Household = the billed member** (`payment_requests.member`), the same
meaning statements, the desk, reminders and autopay use. A two-unit owner has
one link that shows both units. Each co-owner has their own. A
representative's managed owners are reached only by each owner's own link
(D-101).

### 2.2 The token (D-100)

Binary, then base64url with no padding. 37 bytes make 50 characters:

| Bytes | Field |
|---|---|
| 0 | Version, `0x01` |
| 1–16 | `pay_links.id` (UUID, 16 raw bytes) |
| 17–20 | Expiry, uint32 big-endian, Unix seconds |
| 21–36 | HMAC-SHA256 over bytes 0–20, keyed by `PAY_LINK_SECRET`, first 16 bytes |

- Holds **no** org id, member id, amount or name. Those come from the row.
- Pure module `core/shared/billing/pay-link-token.ts`, with the key and the
  clock passed in (as in `quickbooks/state.ts`):
  - `signPayToken({ linkId, exp }, key)`
  - `verifyPayToken(token, keys: Buffer[], now)` → `{ linkId, exp } | { error:
    'malformed' | 'bad_signature' | 'expired' }`
  - `verifyPayToken` uses `timingSafeEqual` on the 16-byte tag and tries each
    key in turn (current, then previous). An unknown version is `malformed`.
- **Expiry** is 60 days from minting (Decided 4). It is the earlier of the
  token's `exp` and the row's `expires_at`: both are written from one value
  and must agree. A mismatch is refused as `malformed` and logged.
- **The secret** is `PAY_LINK_SECRET` in `runtimeConfig` (server-only): at
  least 32 random bytes, base64, one per environment. Test-mode and live
  communities share it, because a token gives no money power across modes
  (the org's own mode is used). `PAY_LINK_SECRET_PREVIOUS` is set only during
  a rotation. **Unset, or shorter than 32 bytes, means pay links are off
  everywhere** (fail closed, as `SUPPORT_REPLY_SECRET`): no link is minted,
  every pay-link route answers 404, and emails use today's `/payments` CTA.

### 2.3 The short code (D-102)

- 10 symbols of Crockford base32 (50 bits), **derived**, not stored:
  `code = crockford(HMAC-SHA256(PAY_LINK_SECRET, "code:" + linkId))[0..10]`.
  The row stores `code_hash = hex(HMAC-SHA256(PAY_LINK_SECRET, "lookup:" +
  code))`, which is unique. A database reader cannot rebuild a code. Rotating
  the secret ends every code, as it ends every token.
- To print a code again (a second statement in the same 60 days), derive it
  from the link id. Nothing is read back.
- Input is forgiving: case is ignored, `-` and spaces are dropped, and
  `I L → 1`, `O → 0`, `U → V`. A code of the wrong length is refused with no
  read.
- `GET /p/[code]` is a **server route** (`core/server/routes/p/[code].get.ts`).
  It is rate-limited (§4), hashes the code, and makes one read. A live row
  gives a 302 to `/pay/<token>` signed from that row. An unknown or revoked
  code goes to `/pay/invalid`. An expired one goes to `/pay/expired?l=<a
  signed, short-lived resend handle>` (§2.6). It never redirects anywhere else
  (no open redirect).
- Fifty bits is about 10¹⁵ codes. With 100,000 live codes across the platform
  and the limits in §4, a guess hits about 10⁻¹⁰ of the time. The QR code
  carries the signed URL, not the code.

### 2.4 Minting and reuse (D-103)

`issuePayLinks(directus, orgId, memberIds, source)` in
`core/server/utils/pay-links.ts`:

- `source` is one of `email`, `statement`, `letter` or `staff`. It is kept on
  the row for the desk's "sent by" line only.
- For each household it **reuses** the newest live link (not revoked, at least
  30 days left), or mints one. This uses one batched read and one batched
  create. A 500-home statement run is one read and one write, not 500.
- It refuses to mint (returning `null` for that household) when links are off
  (§2.2, or `modules.pay_links === false`), the community is demo, at the
  Records level, payments are off, QuickBooks leads, or it has no live
  connected account. Callers then fall back to the `/payments` CTA.
- Inactive and archived members get no new link.
- It answers `{ memberId, linkId, url, shortUrl, code, expiresAt }`. Nothing
  else is computed from the token.

### 2.5 Revoking (D-104)

| Scope | How | Who | Effect |
|---|---|---|---|
| One household | `POST /api/org/money/pay-links/revoke` `{ orgId, memberId }`: `revoked_at = now`, `revoked_by` on every live row of that member (one batched update) | Admin, Treasurer seat, billing manager (`billing` grant) | That household's links and codes answer "This link no longer works" at once. The next email or statement mints a fresh one |
| The whole community | `POST /api/org/money/pay-links/revoke` `{ orgId, all: true }` | Admin only | Every row of the org is revoked. New ones are minted on the next send |
| Switch off | `modules.pay_links = false` (Setup › Payments, §6.4) | Admin only | Every link refuses at once **without writes**. Nothing new is minted. Emails fall back to `/payments`. Switching back on makes unrevoked, unexpired links work again |
| Platform | Rotate `PAY_LINK_SECRET` (no `_PREVIOUS`), or unset it | Operator | Every token and code everywhere ends |

- Each scope writes one `org_audit_log` entry: `pay_links_revoked` (with
  `memberId` or `all`, and the count) or `pay_links_switched` (on or off).
- **No cache.** Every pay-link request reads its row and the org's gate in
  the one batch, so revocation takes effect on the next request.
- A revoked link never offers "Email Me a New Link" (§2.6). That would undo
  the board's decision.

### 2.6 Expired links: "Email Me a New Link" (D-105)

- An expired link (the signature is good, or the row is found by code) whose
  row is **not revoked** and expired less than 365 days ago shows "This link
  has expired" and one button, **Email Me a New Link**.
- `POST /api/pay/resend` `{ handle }`. The handle is the expired token itself,
  checked by signature, or for a code the signed `l` value that `/p/[code]`
  put in the redirect (version `0x02`, the same layout, 15 minutes). The route
  mints or reuses a link (§2.4) and emails it to the **email on file for the
  household** (the member's user email, else `hoa_members.email`). It never
  sends to an address the visitor types.
- The answer is always the same sentence, whether or not there was an email
  to send to: "If the association has an email for this home, a new link is
  on its way." This leaks nothing about the household.
- Limits: once an hour per link, three a day per household (§4). Demo and
  switched-off communities send nothing (same answer).

### 2.7 What is logged (D-106)

| What | Where | Never |
|---|---|---|
| Minted, reused | `pay_links` row: `date_created`, `source`, `expires_at`, `sent_count` (+1 per send) | The token or the code |
| Opened | Row: `opened_count`, `last_opened_at` (GET only; one batched update per request, best-effort). The server log line has the link id, the IP and the outcome | The token |
| Paid | Row: `paid_count`, `last_paid_at` (written by the webhook on `succeeded`). Intent and transaction metadata: `paid_via: pay_link`, `pay_link_id` | The payer's typed email |
| Refused | The server log only: the reason (`malformed`, `bad_signature`, `expired`, `revoked`, `switched_off`, `rate_limited`), the IP and the link id when known. **No database write for a bad token** (a write per forged request would let anyone load Directus) | |
| Revoked, switched | `org_audit_log` (§2.5) | |
| Staff copied a link | `org_audit_log` `pay_link_copied` (who, which household) | The link |

`opened_count` counts mail scanners that prefetch links. The desk shows it as
"Opened 2 times" with a help line saying it may include email scanners.

---

## 3. The routes (package 3.1)

All live under `core/server/api/pay/`. None needs a session. All answer
`Cache-Control: no-store`, `Referrer-Policy: no-referrer` and
`X-Robots-Tag: noindex` (§10).

### 3.1 `GET /api/pay/[token]`: the bill

1. Rate limit (§4), then `verifyPayToken`. A bad token is 404 `invalid`. An
   expired one is 410 `expired` with `{ canResend }`, which the row read
   decides (step 2).
2. **One batched read** (`readItemsBatch` through `readBatchWithLead`): the
   link row; the org's gate fields (`is_demo`, `modules`, `name`, `slug`,
   logo, brand colour, `payments_test_mode`, `stripe_connect_account_id`,
   `connect_charges_enabled`); and everything `readPayContext` reads for the
   row's member. `readPayContext` gains an optional `extra` spec map so the
   link row and the gate ride in its one batch (D-107). The units come from
   the household's current `hoa_member_units` (`unit_id.unit_number` only).
3. Refusals in §3.4 order.
4. `bills(charges)` (`core/shared/billing/bills.ts`) groups the bill. Then
   `priceOrRefuse` runs twice, bank and card, with everything due ticked. The
   page shows both fees without a second request.
5. Counters (`opened_count`, `last_opened_at`) are updated after the answer is
   built. A failure is logged, never thrown.

Answer (`PayLinkBill`, §3.6) shows the bill only. It makes no intent and sends
no email (mail scanners fetch GETs).

### 3.2 `POST /api/pay/[token]/quote`: re-price

Body: `{ chargeIds, method, amountCents?, paymentMethodId?, paymentIntentId?,
sheetId }`. This is the same job as the signed-in quote's single-method path
(re-price on ticks, a different amount, and D-A card funding before confirm).
The `paymentIntentId` must carry `pay_link_id` equal to this link's id. It
answers `{ quote, cardFunding, intentAmountCents? }`.

### 3.3 `POST /api/pay/[token]/intent`: pay

Body: `{ chargeIds, method, amountCents?, quoteTotalCents, sheetId,
paymentIntentId?, receiptEmail? }`.

- Uses **`buildDuesIntent`**, extracted from `paymentintent.post.ts`'s
  `duesOptions` and `updateDuesIntent` into
  `core/server/utils/dues-intent.ts`. Both routes call it. Its input is
  `{ orgId, memberId, payer: { kind: 'member', callerId } | { kind:
  'pay_link', linkId }, … }`. One builder means one set of metadata, one
  idempotency key, one fee rule and one direct charge (D-108).
- On a link it adds `paid_via: 'pay_link'` and `pay_link_id` to the metadata.
  It never adds `paid_by_*`.
- It refuses `aheadMonths` (400 `ahead_not_on_link`), `savedMethodId` and
  `saveMethod` (400 `not_on_link`): **no pay ahead, no saved methods and
  nothing saved from a link** (D-109). No `customer` and no
  `setup_future_usage` are set.
- `receipt_email` (Stripe's own receipt) is **not set**. The app sends the
  receipt (§5).
- `receiptEmail` (optional, at most 254 characters, `z.string().email()`) is
  an extra address for the app's receipt. It is stored only in the intent's
  metadata (`receipt_to`), and only for this payment.
- A different amount from a link has a floor: `max(1000, the smallest open
  line)` cents, capped at the whole amount due (D-110). Below the floor is 400
  `amount_too_small`, "Pay at least $10.00 from a link." This blunts card
  testing.
- **Card attempts**: after 3 failed card payments on one link in 24 hours,
  `method: 'card'` is refused (429 `card_paused`, "Card payments from this
  link are paused for a day. Pay by bank, or sign in."). The webhook's
  `payment_failed` adds to `card_failures` on the row. Bank stays open.
- Answer: `{ clientSecret, id, connectAccountId, livemode, status, quote }`,
  as today's route.

### 3.4 Refusals, in order

| # | Condition | Status, reason | Page says |
|---|---|---|---|
| 1 | Links off for the platform (§2.2) | 404 `invalid` | "This link isn't valid." |
| 2 | Bad signature or malformed | 404 `invalid` | "This link isn't valid. Check that it was copied in full, or type the code from your letter." with a code field |
| 3 | No row, or revoked | 404 `invalid` (D-111: the same answer, so nothing tells a revoked link from a made-up one) | as 2 |
| 4 | Expired | 410 `expired`, `canResend` | "This link has expired." + **Email Me a New Link** |
| 5 | `modules.pay_links === false` | 410 `links_off` | "<Community> has turned off paying from a link. Sign in to pay, or contact the association." |
| 6 | Records level or payments off (`requireModule` rules, applied to the batch's `modules` with `moduleOn`) | 404 `module_off` | "<Community> doesn't take payments online." + Other ways to pay |
| 7 | QuickBooks leads (`readBatchWithLead`) | 409 `quickbooks_leads` | "Pay as your invoice from <Community> says." |
| 8 | Demo | 403 `demo` | "Payments are turned off in the demo." |
| 9 | No live connected account | 409 `not_collecting` | "<Community> isn't set up to take payments online yet." |
| 10 | Member not active **and** nothing open | 404 `invalid` | as 2 |
| — | Per charge: on its way, mirrored, pinned missing, foreign | as `priceOrRefuse` | as the sheet |

A former owner (sold, inactive) with open charges can still pay from a live
link. What they owe stays theirs (spec-payments-desk §17), so the link follows
the household, not the unit (D-101).

### 3.5 `POST /api/pay/[token]/account`: Create your account (D-114)

After a payment, from the done state. The route reads the row's member:

- **Has a user**: answers `{ next: 'sign_in', url:
  '/auth/login?redirect=/<slug>/payments%23autopay' }`. Nothing is sent.
- **No user, and an email on file**: issues the community's standard owner
  invitation (`issueInvitations`, `core/server/utils/invitations.ts`) **to the
  email on file only**, once a day per household. Answers `{ next: 'check_email' }`.
- **No email on file**: `{ next: 'ask_association' }`.

The visitor never types the address the account is made with. That would
let anyone holding a forwarded link take over the household's account.

### 3.6 The answer shape

```ts
// core/shared/billing/pay-link.ts (pure)
export interface PayLinkBill {
  community: { name: string; logoUrl: string | null; accent: string | null; slug: string };
  testMode: boolean;
  units: string[];                 // "Unit 201", "Unit 305"
  bills: Array<{                   // bills.ts, reduced
    key: string; title: string;    // "December dues"
    unitLabel: string | null;
    dueDate: string | null;        // calendar day
    state: 'overdue' | 'due' | 'upcoming' | 'on_its_way' | 'covered';
    ticked: boolean;
    lines: Array<{ chargeId: string; title: string; fundName: string; cents: number; payable: boolean }>;
  }>;
  balance: { postedCents: number; onItsWayCents: number; creditCents: number; leftCents: number };
  quotes: { us_bank_account: QuoteSummary | null; card: QuoteSummary | null };
  cardPercentBps: number;
  cardPaused: boolean;
  otherWays: string | null;        // payment_instructions
  connectAccountId: string; livemode: boolean;
  receiptOnFile: boolean;          // whether an email is on file: a yes/no only
  hasAccount: boolean;             // decides the done state's button
  expiresAt: string;
}
```

`toPayLinkBill(…)` is the only builder. The test asserts the exact key set,
recursively. Not present, on purpose: member id, names, email (not even
masked), phone, mailing address, user id, other households, the token, the
code, fund ids, transaction history and autopay state.

`chargeId` values are UUIDs that only work with this link. The server checks
each one against the household (`foreign_charge` 404).

---

## 4. Rate limits and abuse (3.1, D-115)

The in-process limiter (`rate-limit.ts`) is per instance. It is the first
layer. The unguessable token is the real guard. 3.4 lists a Vercel Firewall
rate-limit rule on `/api/pay/*` and `/p/*` as an operator step for Peter. It
is not code.

| Route | Limits (key → max per window) | Over the limit |
|---|---|---|
| Every pay-link request | `paylink-bad:<ip>` → 20 refused tokens or codes per 10 min. Checked **first**: once reached, every pay-link request from that IP is 429 for the rest of the window | 429 `rate_limited`, "Too many tries. Wait a few minutes and try again." |
| `GET /api/pay/[token]` | `paylink-get:<ip>` 30/min; `paylink-get-link:<linkId>` 60/hour | 429 |
| `GET /p/[code]` | `paylink-code:<ip>` 10/min | Redirect to `/pay/invalid?wait=1` |
| `POST …/quote` | `paylink-quote:<linkId>` 30/min | 429 |
| `POST …/intent` | `paylink-intent:<linkId>` 10 per 10 min; `paylink-intent-ip:<ip>` 20/hour | 429 |
| Card failures | `card_failures` on the row, 3 per 24 h | 429 `card_paused` (§3.3) |
| `POST /api/pay/resend` | `paylink-resend:<linkId>` 1/hour; `paylink-resend-hh:<memberId>` 3/day; `paylink-resend-ip:<ip>` 10/hour | Same answer, nothing sent |
| `POST …/account` | `paylink-account:<memberId>` 1/day | `{ next: 'check_email' }`, nothing sent |

Other measures:

- **Card testing.** The amount floor (D-110), the card pause, Stripe Radar on
  the connected account (direct charges run under its rules), and the
  idempotency key. 3.4 checks the test account's Radar default rules are on.
- **No side effects on GET** (mail scanners): GET never makes an intent or
  sends anything. Counters only.
- **POSTs** need `Content-Type: application/json` and, when an `Origin`
  header is present, the app's own origin (403 otherwise).
- **Framing**: `Content-Security-Policy: frame-ancestors 'none'` on `/pay/**`.

---

## 5. The receipt and "Create your account to turn on autopay" (package 3.2)

### 5.1 The receipt email (D-116)

On `payment_intent.succeeded` for a payment with `paid_via: pay_link`, after
the booking:

- **To**: the household's email on file, plus `receipt_to` when given (once
  each, deduplicated). No address at all → no email, and the done page has
  already said so.
- **What**: the branded transactional email, "Receipt from <Community>". The
  body has the date, the unit labels, the lines as allocated (the
  transaction's allocations, the same as the receipt PDF), the fee line
  ("Bank fee" or "Card fee"), the total, the method ("Bank ••6789") and the
  receipt number (`receiptNumber`). The receipt PDF is attached
  (`buildReceiptDoc` → `renderMoneyPdf`). `TEST_MODE_NOTICE` is added in test
  mode.
- **The CTA**: "Turn on autopay so next month pays itself." with **Create
  Your Account** when the member has no user, or **Sign In to Turn On
  Autopay**. Both point at the link's `/account` path (§3.5), which decides
  what to do when tapped.
- **Once**: the send is keyed by the transaction. The ledger (§7) stops a
  second delivery, and `metadata.receipt_sent_at` on the transaction stops a
  second send from a different event id.
- A member who also has a user gets today's `notifyPaymentReceived` bell and
  push. Its **email twin is skipped** for a link payment, so the address on
  file gets one email, not two.

A bank payment's `processing` sends "Your payment to <Community> is on its
way" to the same addresses, once, keyed `metadata.on_its_way_sent_at`. 2.5's
on-its-way notice to users stays as it is. The link email is the one for the
address on file.

### 5.2 The done state on the page

- Card `succeeded`: "Paid. Thank you." with the lines and the total. Then
  "Receipt sent to the email the association has on file" (and "and to
  you@…" when typed, which the visitor typed themselves). Without one on
  file: "The association has no email for this home. Save this page or take a
  screenshot."
- Bank `processing`: "On its way. Bank payments take up to 4 business days.
  We'll email the receipt when it clears."
- Then one card: **Turn on autopay**. "Next month pays itself on the due date.
  You'll need an account." Button: **Create Your Account** or **Sign In**
  (§3.5), and **Not Now**.

---

## 6. Screens (3.2 the page; 3.3 the desk's link rows; 3.1 the Setup switch)

### 6.1 The page `/pay/[token]` (`app/pages/pay/[token].vue`, `layout: false`)

No app chrome and no session read. It reads `GET /api/pay/[token]` and
reuses Phase 2's components in a **link mode**:

- `PaymentMethods` with `mode="link"`: the bills with ticks, as the pay
  sheet groups them today (`bills.ts`, 2.1), then the same method rows (Bank, lowest
  fee; Card), the Stripe Element and "Pay a different amount". No saved
  methods, "Use this next time", pay ahead or wallets (D-109; wallets need a
  registered domain per connected account and add a second card path, and
  can come later). Its requests go to the pay-link routes.
- `PaymentBalanceLines` with the answer's `balance`.

A thin page component, `PayLinkPage`
(`app/components/Payment/PayLinkPage.vue`), holds the states.
`app/pages/pay/invalid.vue` and `app/pages/pay/expired.vue` are the
targets `/p/[code]` redirects to.

**Phone (375 px, light)**

```
┌───────────────────────────────────┐
│ [TEST MODE band, test only]       │
│ (logo) Oak Court HOA              │
│ Unit 201                          │
│                                   │
│ $653.00 due                       │  ← facts line, AppFactsLine
│ Posted $650.00 · Left to pay …    │  ← PaymentBalanceLines (compact)
│                                   │
│ ☑ December dues      due Dec 1    │
│     Operating          $320.00    │
│     Reserve savings     $80.00    │
│ ☑ Roof assessment    due Dec 15   │
│     Roof assessment    $250.00    │
│ ☐ January dues  upcoming, Jan 1   │
│                                   │
│ Pay with                          │
│ ◉ Bank account   $3.00 fee        │
│                   Lowest fee      │
│ ○ Card           3% fee           │
│ [ Stripe Payment Element ]        │
│ Email receipt to (optional)       │
│ [ you@example.com            ]    │
│                                   │
│ [        Pay $653.00        ]     │  ← one primary, 44 px
│ Pay a different amount            │
│ Other ways to pay                 │
│                                   │
│ Secure payment to Oak Court HOA   │
│ through Stripe. This page shows   │
│ only what this home owes.         │
│ Link works until Feb 10, 2027.    │
└───────────────────────────────────┘
```

**Desk (1280 px)**: the same column, `max-w-[560px]`, centred on `t-bg-subtle`,
logo and community name above the card. No second column and no table.
Nothing is desk-only.

**Dark**: the same layout on dark tokens. The Stripe Element uses 2.2b's
theme appearance (light and dark).

### 6.2 States and copy

| State | Heading | Body | Primary |
|---|---|---|---|
| Loading | (skeleton of the bill) | | |
| Due | "$653.00 due" | bills, methods | **Pay $653.00** |
| Nothing due, upcoming exists | "Nothing is due right now" | "Next: January dues, $400.00 on Jan 1." with that bill unticked and tickable | **Pay Early** (once ticked) |
| Nothing at all | "Nothing to pay" | "This home owes nothing to <Community> today." | none |
| Some on its way | as Due | the bill shows "On its way" with a dot and no tick | as Due, for the rest |
| Covered by credit | as Due | "Covered by your credit" on the line | as Due |
| Paying | button spinner, "Paying…" | | disabled |
| Done (card) | "Paid. Thank you." | §5.2 | **Create Your Account** / **Sign In** |
| Done (bank) | "On its way" | §5.2 | as above |
| Needs verification (microdeposits) | "Check your bank" | 2.2b's microdeposit wording | **Done** |
| Card paused | (method row) | "Card payments from this link are paused for a day." | Bank stays |
| Expired | "This link has expired" | "Links work for 60 days." | **Email Me a New Link** → "If the association has an email for this home, a new link is on its way." |
| Invalid / revoked | "This link isn't valid" | "Check that it was copied in full, or type the code from your letter." Code field (`K7M2-QX9R-4T`) | **Go** |
| Links off | "Paying from a link is off" | §3.4 row 5 | **Sign In** |
| Not online (module, QuickBooks, not collecting) | §3.4 | | Other ways to pay, when written |
| Demo | "Payments are turned off in the demo" | | none |
| Too many tries | "Too many tries" | "Wait a few minutes and try again." | none |
| Payment error | Stripe's message under the Element | | **Pay $653.00** again |

The page title is "Pay <Community>". The meta has `robots: noindex,nofollow`.

### 6.3 The desk (staff): links on the household sheet (3.3)

On the collections desk's household sheet (spec-payments-desk §5.3), one
grouped row, **Pay link**, for admin, Treasurer seat and billing manager:

- "Active · sent Dec 3 · opened 2 times · paid once · works until Feb 1", or
  "No link yet", or "Turned off".
- Row ⋯: **Copy Pay Link**, which mints or reuses with source `staff`, puts
  the URL on the clipboard and writes the audit entry. Then **Turn Off This
  Home's Links** (confirm: "Turn off the pay links for Unit 201? Any letter or
  email already sent stops working. The next one will carry a new link.").
- Desk (1280): the same row in the sheet. The table gains no column.

If 4.3 is not built when 3.3 runs, the row goes on the household view of
`admin/payments` the desk then has, and 4.3 moves it.

### 6.4 Setup › Payments (3.1, admin only)

A grouped section, **Paying from a link**:

- Switch row: "Owners can pay from a link without signing in". On by default,
  because a missing key is on (D-117). Help: "Each email and statement
  carries a link that shows only what that home owes. Links work for 60 days."
- Count row: "212 links active", which opens nothing.
- Destructive row: **Turn Off Every Link** (confirm: "Turn off all 212 pay
  links? Letters and emails already sent stop working. New ones will carry
  new links.").

The switch writes `modules.pay_links` through the existing module toggle
route. The phone and the desk use the same grouped rows (W12.1's settings
shape).

---

## 7. Webhook guards (package 3.5, plan §13 G)

### 7.1 The event ledger: a second delivery is a no-op (D-118)

`stripe_webhook_events` (§9): one row per Stripe event id, unique on
`stripe_event_id`.

New order in `webhook.post.ts` (the steps marked **new**):

1. Signature (unchanged).
2. The endpoint's mode equals the event's mode (unchanged).
3. **Claim** (new). `claimEvent(directus, ev)` creates `{ stripe_event_id,
   type, account, livemode, object_id, status: 'processing', attempts: 1,
   received_at }`.
   - Created: go on.
   - `RECORD_NOT_UNIQUE`: read the row (one read).
     - `done`, `refused` or `ignored`: **return 200 `{ received: true,
       duplicate: true }`**. No handler runs and nothing else is read.
     - `processing` and `received_at` under 5 minutes ago: **return 409**.
       Another delivery is working on it, and Stripe will retry.
     - `processing` older than 5 minutes (a crashed run) or `failed`: take it
       over (`attempts + 1`, `received_at = now`, `status: processing`) and go
       on.
4. **Resolve the community** (new, replaces `expectedModeOf`'s reads):
   `resolveEventCommunity(directus, ev)` → `{ orgId, orgAccount, testMode,
   via }`, where `via` is `metadata`, `transaction` (disputes), `account`
   (payouts, `account.updated`, objects with no org of ours) or `none`. One
   read for the org.
5. **Account guard** (new, §7.2). A refusal is 200 `{ refused }`, the row
   becomes `refused` with its reason, and then the alert in §7.2.
6. Mode guard (unchanged rule, now fed by step 4). A refusal is 200 and the
   row becomes `refused` with `mode_mismatch`.
7. App tag gate (unchanged). An ignored event is 200 and the row becomes
   `ignored` with `not_hoaconnect`.
8. The `switch` (unchanged handlers).
9. **Finish** (new). Success marks the row `done` with `finished_at` and
   `organization` (from step 4). A throw marks it `failed` with `reason` (500
   characters at most) and **rethrows**, so Stripe retries and step 3 takes
   it over.

Notes:

- **The handlers keep their own idempotency.** The ledger stops a second
  delivery of the same event. Stripe can also send *different* events about
  the same object (a dashboard resend makes a new event id, and
  `charge.succeeded` and `payment_intent.succeeded` both fill the charge).
  The existing unique keys and status guards stay as they are. Nothing is
  removed.
- **Before the apply**, or if the collection is missing (`schemaMissing`),
  `claimEvent` returns `{ ledger: false }` with one warning per process. The
  webhook then runs as today. Reads that name the new collection are gated
  (plan §7 rule 9).
- A failure to mark `done` after a successful handler is logged and
  swallowed. A redelivery would then run the handler again, which the
  handler-level guards make safe.
- Bad signatures write nothing (strangers' requests, as today).
- Retention: rows are kept 180 days. A step in the existing daily cron
  deletes older rows in one batched delete. That cost is too small to need a
  package of its own (D-119).

### 7.2 The account guard (D-120)

Pure, `core/shared/billing/webhook-guards.ts`:

```ts
export type AccountRefusal = 'account_mismatch' | 'unknown_org' | 'platform_dues';
export function accountRefusal(input: {
  eventAccount: string | null;              // ev.account
  via: 'metadata' | 'transaction' | 'account' | 'none';
  orgId: string | null;                     // the community the object names
  orgAccount: string | null;                // that community's stripe_connect_account_id
  duesObject: boolean;                      // a payment_intent.* / charge.* (not dispute) whose
                                            // metadata has organization_id and kind !== 'ai_credits'
}): AccountRefusal | null;
```

| Event | The community it names | Rule |
|---|---|---|
| Has `account`, object names an org (`via` metadata or transaction) | `orgId` | Refuse `account_mismatch` unless `orgAccount === eventAccount`. An `organization_id` with no org row refuses `unknown_org` |
| Has `account`, names no org (`payout.*`, `account.updated`, an object with no metadata of ours) | found **by** the account | Allowed. The handlers already find the org by account |
| No `account` (the platform's own events), a dues object | `orgId` | Refuse `platform_dues`. Since Decided 10 every owner payment, the sheet's, the link's and autopay's, is a direct charge, so a dues payment on the platform account is not one of ours to book (D-121) |
| No `account`, not a dues object (AI credits, subscriptions, invoices, other products) | — | Allowed (unchanged) |

- `charge.*` events on a direct charge carry the intent's metadata (Stripe
  copies it to the charge), so they are checked like the intent.
  `charge.refunded` included.
- Disputes name their org through the transaction (`transactionOfDispute`,
  as `expectedModeOf` does today). A dispute whose transaction is not found
  names no org and is allowed. Its handler finds nothing to book.
- **On a refusal**: the ledger row becomes `refused` with
  `reason = account_mismatch` and `{ eventAccount, orgId, orgAccount }` in
  `details`. `console.warn` gets the event id and both accounts. One auto
  support request is opened per pair (`openAutoSupportRequest`, `autoKey:
  webhook_account:<eventAccount>:<orgId>`, category `bug`, because `SUPPORT_CATEGORIES` has no
  `security`): "A Stripe event from account acct_… named
  Oak Court HOA, whose account is acct_…. It was not booked." The answer is
  200, so Stripe stops retrying something we will never book.
- A community that **changed** its connected account (re-onboarded) has older
  payments on the old account. Their later events (a refund, a dispute)
  would be refused. Every org is test data today, so the rule stands. If a
  live community ever changes accounts, `hoa_organizations` needs a history
  of accounts, and the guard reads it. This is listed for Phase 8, not built.

### 7.3 Replay tests with the ledger

Today's replay tests deliver one fixture twice **with the same id**, and
assert that the handler did not book twice. Under the ledger the second
delivery never reaches the handler. Both meanings are kept:

- `MemoryDirectus` gains `stripe_webhook_events: ["stripe_event_id"]` as a
  unique key in every webhook suite.
- `deliver(name, { eventId? })` in each suite: with no `eventId` it uses the
  fixture's id; with one it rewrites `id` before handing the bytes to the
  mocked `constructEvent`.
- **Every existing "replayed" assertion runs twice** (a `describe.each` over
  `['same event id', 'new event id']`):
  - *Same id*: the second answer is `{ received: true, duplicate: true }`,
    and the handler's Directus writes and Stripe calls are **not** made again
    (asserted on the mocks: `chargesRetrieve` and `paymentMethodsRetrieve`
    are called once, and the row counts are unchanged).
  - *New id, same object*: the old assertion, unchanged (the money is booked
    once). This keeps the handler-level guards tested.
- New, `tests/server/stripe-webhook-guards.test.ts`:
  - per event type handled (`payment_intent.succeeded`, `.processing`,
    `.payment_failed`, `.canceled`, `charge.succeeded`, `.refunded`,
    `.failed`, `charge.dispute.created`, `.closed`, `payout.paid`,
    `account.updated`): a second delivery is a no-op;
  - a mismatched `account` is refused, logged, the ledger says `refused`,
    one support request opens for two such events, and nothing is booked;
  - `unknown_org` and `platform_dues` are refused;
  - a payout with `account` and no metadata is allowed;
  - a `processing` claim under 5 minutes gives 409, over 5 minutes is taken
    over, and `failed` is taken over;
  - a handler that throws leaves `failed` and a retry books once;
  - with the collection missing the webhook runs as today.
- Every fixture of a direct charge carries `"account": "acct_…"` equal to the
  seeded org's `stripe_connect_account_id` (2.2a added most of them; 3.5
  checks all).
- Pure: `tests/shared/webhook-guards.test.ts`, the table in §7.2 row by row.

---

## 8. The link in every email, the statement and the letter (package 3.3)

### 8.1 Emails

One helper, `payCtaFor(org, memberId, source)` in `pay-links.ts`. It answers
`{ label, url }`: the pay link when `issuePayLinks` gives one, else today's
`${APP_URL}/${slug}/payments`. Callers batch it: `payCtasFor(org, memberIds,
source)` makes one read and one write per send run.

| Email | Where | Today's CTA | 3.3 |
|---|---|---|---|
| Past-due and due-soon reminders (worker) | `scripts/billing-worker.ts:821` (and push `:893`) | `/payments` | Pay link for the email. The push keeps `/payments`: it opens the app for a user who is already signed in (D-113) |
| Autopay failed, over limit | `billing-worker.ts:602` (autopay notices) | `/payments` | Pay link (failed and over-limit only; the 10-day and 3-day notices have no Pay) |
| A charge was posted (2.5, `posted-notices.ts`) | 2.5 | `/payments` (owner spec §6.1 "Phase 3 adds the pay link") | Pay link. If 2.5 is not built when 3.3 runs, 3.3 leaves a `payCtaFor` call ready and 2.5 uses it |
| Send Reminder Now (4.3, `/api/org/money/reminders`) | 4.3 | the worker's template | Pay link (same template) |
| Statements in bulk (4.3) | 4.3 | — | Pay link in the email **and** the block on the attached PDF (§8.2) |
| Payment failed or returned (owner) | `payment-notify.ts:157` | `/payments` | Pay link |
| In-app bell and push (`notifyUsers`) | `notify.ts` | path | Unchanged: the bell is inside the app |

Every member gets the link in email, users too (D-113). The page's footer for
a household with an account adds "Have an account? Sign in to pay with your
saved bank." This links to `/auth/login?redirect=/<slug>/payments`.

Demo and suppressed email: unchanged (`shouldBlockDemoEmail`). `issuePayLinks`
already refuses demo.

### 8.2 The pay block on PDFs

`PayBlock` (pure, `core/shared/reporting/pay-block.ts`): `{ url, shortUrl,
code, expiresOn, qr: boolean[][] }`. Drawn at the top right of page one, about
96 × 96 pt for the QR (vector rectangles, no image):

```
 ┌──────────┐  Pay online
 │ ▓▓ ▓▓▓▓▓ │  Scan with your phone's camera,
 │ ▓  ▓ ▓ ▓ │  or go to
 │ ▓▓▓ ▓▓ ▓ │  hoaconnect.app/p/K7M2-QX9R-4T
 └──────────┘  Works until Feb 10, 2027
```

- QR: `uqr` (unjs, zero dependencies, ESM, Node and browser), error
  correction **M**, from the signed URL (about 80 characters, version 5 or 6:
  reliable at 96 pt in print) (D-122). `drawPayBlock(pdf, block, x, y)` sits
  in `money-pdf.ts` for the server and in `useReportPdf`'s renderer for the
  browser. Both draw the same matrix.
- **Where**:
  - The period statement: the browser-drawn one now (`statement.get.ts`
    answers `payLink` for the owner's own household, or for staff who may
    record payments, the same access as Copy Pay Link; staff who only read
    get the statement without it. Minted with source `statement`), and 4.3's server-made
    `buildPeriodStatementDoc` (bulk) once built.
  - The year-end statement only when something is still owed.
  - **The launch letter** (Phase 5's 5.3) calls `issuePayLinks(…, 'letter')`
    and `payBlockFor(link)`, and draws `drawPayBlock` larger (144 pt).
    Phase 3 builds and tests the block. 5.3 lays out the letter.
- The block is left out when nothing is owed, when `issuePayLinks` returns
  `null`, or in a QuickBooks-led community.
- The receipt PDF has **no** pay block.
- In test mode the block's first line reads "Pay online (test)".

### 8.3 What 5.3 can rely on

`issuePayLinks(directus, orgId, memberIds, 'letter')` →
`Map<memberId, { url, shortUrl, code, expiresAt } | null>`,
`payBlockFor(link)` → `PayBlock`, and `drawPayBlock(pdf, block, x, y,
size?)`. A link minted for the letter is reused by every email in the next 30
days (D-103), so the owner sees one code.

---

## 9. Schema: `scripts/add-pay-link-fields.ts` (3.1, stop for Peter to apply)

Idempotent, with a dry run by default, in the style of `scripts/add-desk-fields.ts`.
**No Directus policy** on either collection: the app token only.

**`pay_links`**

| Field | Type | Notes |
|---|---|---|
| `id` | uuid, primary key | In the token |
| `organization` | m2o `hoa_organizations`, required, indexed | |
| `member` | m2o `hoa_members`, required, indexed | The household |
| `code_hash` | string(64), **unique** | §2.3 |
| `source` | string: `email`, `statement`, `letter`, `staff` | |
| `expires_at` | timestamp, required | = token `exp` |
| `revoked_at` | timestamp, null | |
| `revoked_by` | m2o `directus_users`, null | |
| `sent_count` | integer, default 0 | |
| `opened_count` | integer, default 0 | |
| `last_opened_at` | timestamp, null | |
| `paid_count` | integer, default 0 | |
| `last_paid_at` | timestamp, null | |
| `card_failures` | json, null | `[{ at }]`, trimmed to 24 h |
| `date_created` | timestamp, special `date-created` | |

**`stripe_webhook_events`**

| Field | Type | Notes |
|---|---|---|
| `id` | uuid, primary key | |
| `stripe_event_id` | string(255), **unique** | `evt_…` |
| `type` | string(100) | |
| `account` | string(255), null | `ev.account` |
| `livemode` | boolean | |
| `object_id` | string(255), null | `pi_…`, `ch_…`, `dp_…` |
| `organization` | m2o `hoa_organizations`, null | From step 4. Null for platform events |
| `status` | string: `processing`, `done`, `failed`, `refused`, `ignored` | |
| `reason` | string(500), null | |
| `details` | json, null | Account-guard facts |
| `attempts` | integer, default 1 | |
| `received_at` | timestamp | |
| `finished_at` | timestamp, null | |

Also in 3.1, with no apply needed:

- `core/types/directus.ts`: hand-written types for both, to match `pnpm
  generate:types` after the apply.
- `core/shared/export/collections.ts`: `pay_links` is org-scoped, tier `full`
  only (hashes, no secrets, but it is board data, not something for an
  incoming manager). `stripe_webhook_events` is **excluded** as platform
  machinery (it holds the platform's events too), with that reason.
- `modules.pay_links` is a JSON key in the existing `modules` map. It needs no
  field.
- `PAY_LINK_SECRET` and `PAY_LINK_SECRET_PREVIOUS` go in `core/nuxt.config.ts`
  `runtimeConfig` (server-only) and in `.env.example` with "32+ random bytes,
  base64".
- After the apply: `pnpm snapshot:layout` (memory: batched reads drop new
  fields until it runs).

---

## 10. Security (what 3.4 checks)

3.4 runs the security review skill over the Phase 3 diff and checks each row.
**Test** names the test that proves it.

| # | Threat | Control | Test |
|---|---|---|---|
| S1 | Forged or tampered token | HMAC-SHA256 with a 128-bit tag, `timingSafeEqual`, a version byte, expiry inside the MAC, and the row's `expires_at` must agree. Empty or short secret: off | `pay-link-token.test.ts`: a flipped bit in each byte range, a truncated token, an extended token, the wrong key, version 2 refused where 1 is expected, expired, and `PREVIOUS` accepted during a rotation |
| S2 | Guessing short codes | 50 bits, derived and hashed. IP limits, and the bad-token budget checked first | `pay-link-code.test.ts`; route test: an 11th code lookup in a minute is limited before any read |
| S3 | Seeing another household's data | Member and org from the row only. The body cannot name a member. Charge ids are checked against the household (`foreign_charge`). The answer is allowlisted | Route test: another household's charge id → 404; `memberId` in a body is ignored (strict zod: 400); exact key set of `PayLinkBill` |
| S4 | Personal data on the page | No name, email (not even masked), phone, address or ids. Charge titles are shown as staff wrote them (an accepted risk: the same titles owners see) | Key-set test; a seeded member with every personal field set, and none of them in the JSON |
| S5 | Token leaks (Referer, logs, history, search) | `Referrer-Policy: no-referrer`, `no-store`, `noindex`, `frame-ancestors 'none'`. No analytics scripts on `/pay/**`; only Stripe.js. Logs carry the link id. Nothing stores the token | Route header test; a grep check in 3.4 that `console.*` in `api/pay/**` never logs `token` or `code` |
| S6 | Mail scanners acting | GET has no side effects (counters only). Resend, intent and account are POST | Route test: GET creates no intent and sends no mail |
| S7 | Card testing | Amount floor ($10), card pause after 3 failures in 24 h, intent limits, Radar | Route tests for the floor and the pause |
| S8 | Mis-booking money | `buildDuesIntent` (one builder). Metadata is the server's. The webhook books from metadata, and the account guard (S11) applies | `dues-intent.test.ts`: link and member paths make identical metadata except `paid_via`/`pay_link_id` and `paid_by_*`; books rule 21 |
| S9 | Revocation is slow | No cache: the row and gate are read on every request. The switch needs no write | Route test: revoke, then the next GET is 404; switch off, then 410 |
| S10 | Account takeover through "Create your account" | The invitation goes only to the email on file, once a day | Route test: a typed email is never used; a second call the same day sends nothing |
| S11 | Forged or misrouted Stripe events | Signature (unchanged), mode guard (unchanged), **account guard** (§7.2) | §7.3 |
| S12 | Duplicate deliveries | Event ledger plus handler guards | §7.3 |
| S13 | Load on Directus by bad requests | Rate limit, then verify, then one batched read. Bad tokens write nothing | Route test: a bad token makes zero Directus requests |
| S14 | Open redirect from `/p/[code]` | Redirects only to `/pay/<token>`, `/pay/invalid` or `/pay/expired` on the same origin | Route test |
| S15 | Cross-site POST | JSON content type and a same-origin `Origin` | Route test: a foreign `Origin` → 403 |
| S16 | Spam through the receipt or resend | Receipt only after a succeeded payment. Resend only to the address on file, rate-limited, with the same answer either way | Webhook and route tests |
| S17 | Demo or Records communities taking money | §3.4 order, the same checks as the signed-in sheet | Route test per refusal |
| S18 | Secret handling | `runtimeConfig` server-only, never under `public`, ≥ 32 bytes, rotation by `PREVIOUS` | Config test: `useRuntimeConfig().public` has no pay-link key |
| S19 | Who may revoke or copy | Per household: admin, Treasurer seat, billing manager. All and the switch: admin. Copy writes an audit entry | Route test per role |

**Operator steps** (3.4 lists them for Peter; none is code): set
`PAY_LINK_SECRET` in each environment; add a Vercel Firewall rate-limit rule
on `/api/pay/*` and `/p/*`; confirm Radar's default rules on the test
connected account.

### 10.1 Books check

- **Rule 21 — A link's payment is its household's.** Every succeeded
  transaction with `metadata.paid_via = 'pay_link'` has a `pay_link_id` whose
  row's `organization` and `member` equal the transaction's, and every
  allocation of it pays a charge of that member (or is held credit of that
  member).
- **Rule 22 — Every online payment came through its community's account.**
  Every succeeded transaction booked from Stripe since the 3.5 build day has
  `metadata.connect_account_id` equal to its org's `stripe_connect_account_id`
  (the account at booking; see §7.2's note on re-onboarding).

Both in `core/shared/money/books-check.ts`, read in `booksReadSpecs`' one
batch, gated on the collection (rule 21) and the build day (rule 22).

---

## 11. Decisions (adopted on these recommendations unless Peter objects)

Flags: **Schema** = in Phase 3's one apply; **Money path** = changes how a
payment is made, priced or booked (built on Opus); **Who** = changes who may
do what.

| Id | Question | Recommendation | Flag |
|---|---|---|---|
| D-100 | Token shape | A 37-byte binary token (version, link id, expiry, a 16-byte HMAC-SHA256 tag), 50 characters base64url. No personal data in it. One row per link carries the household, revocation and counters. A pure token alone could not be revoked per household without a row; a random id alone could not be rejected without a read | **Schema** |
| D-101 | What a "household" is for a link | The billed member, as statements and the desk use it. One link covers all of a two-unit owner's units. Each co-owner has their own. A link follows the household, not the unit, so a seller with open charges can still pay | — |
| D-102 | Short link | A derived 10-character Crockford code. Only its HMAC is stored. Printed as `K7M2-QX9R-4T` at `/p/<code>`. The QR code carries the signed URL | **Schema** |
| D-103 | One link per email, or reuse | Reuse the household's newest live link while it has ≥ 30 days left, else mint. A letter and the next month's emails show one code. A batch is one read and one write | — |
| D-104 | Revoking | Per household (admin, Treasurer seat, billing manager), all at once (admin), the `modules.pay_links` switch (admin) and secret rotation (operator). Each is audited. No cache | **Who** |
| D-105 | An expired link | "Email Me a New Link" to the email on file only, with the same answer either way, for up to 365 days after expiry. Never for a revoked link | — |
| D-106 | What is logged | Counters on the row; refusals in the server log only (no write per bad request); staff actions in `org_audit_log`. Never the token or code | — |
| D-107 | Reads per request | The link row and the org gate ride in `readPayContext`'s one batch (an `extra` spec map): one read per pay-link request | — |
| D-108 | One intent builder | Extract `buildDuesIntent` from `paymentintent.post.ts`. The sheet and the link share metadata, key, fee and direct charge; the link adds `paid_via` and `pay_link_id` | **Money path** |
| D-109 | What a link can't do | No pay ahead, no saved methods, nothing saved, no wallets (later), no representative paying. All of these need an account or an authorization | — |
| D-110 | A different amount from a link | Allowed, with a floor of $10 (or the smallest open line, capped at the amount due), against card testing. Card pauses after 3 failures in 24 hours | **Money path** |
| D-111 | Revoked vs unknown | The same 404 and page. Only "expired" is told apart, because it offers a resend | — |
| D-112 | Which host | The app's origin (`APP_URL`), not a community's custom domain: one origin to harden, one Referrer and CSP setup, one Stripe.js domain | — |
| D-113 | Emails for members who have an account | Pay link for everyone in email, because the sign-in step is the friction. The page offers "Sign in to pay with your saved bank". Push and bell keep the in-app path. The page ignores any session | — |
| D-114 | "Create your account" from a link | Sends the standard invitation to the email on file only; "Sign in" when a user exists. Never to a typed address | **Who** (a link holder can trigger an invitation to the address on file) |
| D-115 | Rate limits | §4's table, the in-process limiter, plus a Vercel Firewall rule as an operator step | — |
| D-116 | The receipt | The app's own branded email with the PDF, to the email on file plus an optional typed address. Stripe's `receipt_email` is not set. The user's email twin is skipped for link payments (one email per address). An "on its way" email for bank payments | **Money path** (the webhook sends on `succeeded`/`processing` for links) |
| D-117 | Default for `modules.pay_links` | On (a missing key is on, as for every module). Decided 4: "can be turned off per community" | — |
| D-118 | Event ledger | `stripe_webhook_events`, claimed before any handler. Duplicates are a 200 no-op; an in-flight claim is 409; failed or stale claims are taken over. Handler guards stay | **Schema**, **Money path** |
| D-119 | Ledger retention | 180 days, pruned by the existing daily cron | — |
| D-120 | Account guard | A connected-account event that names a community must come from that community's account. A mismatch is refused (200), logged in the ledger and opens one support request per pair | **Money path** |
| D-121 | A dues event on the platform account | Refused as `platform_dues`. Since Decided 10 no owner payment is a platform charge. All orgs are test data, so no old platform-charge history needs booking | **Money path** |
| D-122 | QR library | `uqr` (unjs, zero dependencies), drawn as vector rectangles, error correction M | — |

**Schema stop.** One script, `scripts/add-pay-link-fields.ts`: two
collections (D-100, D-102, D-118). 3.1 shows the dry run and stops. **Money
path**: D-108, D-110, D-116, D-118, D-120, D-121 (3.1, 3.2 and 3.5 are on
Opus or reviewed as such). **Who**: D-104 and D-114.

---

## 12. Build order

One writer at a time. Each package runs its own tests, lint on touched files,
and `pnpm audit:all` (pre-commit). The full suite and typecheck run in 3.4.
Browser walks use the seeded test users on the test community (payments-test)
with real test payments. Phase 3 runs after Phase 4 (plan §13).

| # | Id | Model | Spec | Files in scope | Tests | Done when |
|---|---|---|---|---|---|---|
| 1 | 3.1 | **Opus** | §2, §3, §4, §6.4, §9 | `scripts/add-pay-link-fields.ts` (new, **dry run**), `core/types/directus.ts`, `core/shared/export/collections.ts`, `core/nuxt.config.ts` (`payLinkSecret*`), `.env.example`; `core/shared/billing/pay-link-token.ts`, `pay-link.ts` (new, pure); `core/server/utils/pay-links.ts` (new: `issuePayLinks`, `payCtaFor`, `readLinkContext`, the limits); `core/server/utils/dues-intent.ts` (new, extracted); `paymentintent.post.ts` (calls it); `pay-quote.ts` (`extra` specs); `core/server/api/pay/[token].get.ts`, `[token]/quote.post.ts`, `[token]/intent.post.ts`, `[token]/account.post.ts`, `resend.post.ts` (new); `core/server/routes/p/[code].get.ts` (new); `core/server/api/org/money/pay-links/revoke.post.ts`, `copy.post.ts` (new); Setup › Payments section (`PaymentSettingsForm.vue` or its W12.1 successor) | `tests/shared/pay-link-token.test.ts`, `pay-link-code.test.ts`, `pay-link.test.ts` (key set, bills); `tests/server/pay-link-routes.test.ts` (each §3.4 refusal in order; S1–S10, S13–S15, S17, S19 rows); `tests/server/dues-intent.test.ts` (both paths equal); `paymentintent.test.ts` and `quote` suites unchanged and green | **Stop for Peter to apply the script**, then `pnpm snapshot:layout`, then: tampered, expired and revoked tokens refused; the answer has nothing beyond unit labels and lines; a test intent made from a link on payments-test (`curl` with a minted link) books through the webhook to the household; `check:books` green |
| 2 | 3.5 | **Opus** | §7, §10.1 rule 22 | `webhook.post.ts` (claim, resolve, account guard, finish), `core/server/utils/stripe-event-ledger.ts` (new), `core/shared/billing/webhook-guards.ts` (new), the daily cron's prune step, `books-check.ts` (rule 22), all webhook test suites and fixtures | §7.3 | A replay test per event type is a no-op on the same id and still books once on a new id; a mismatched account is refused and logged with one support request; `platform_dues` refused; `check:books` green on payments-test and demo |
| 3 | 3.2 | Sonnet | §5, §6.1, §6.2 | `app/pages/pay/[token].vue`, `pay/invalid.vue`, `pay/expired.vue` (new), `Payment/PayLinkPage.vue` (new), `Payment/Methods.vue` (`mode="link"`), `Payment/StripeCard.vue` (route targets in link mode), `Payment/BalanceLines.vue` (props only); `webhook.post.ts` (link receipt and on-its-way emails, row counters, email-twin skip; **after 3.5**); `core/server/utils/pay-link-receipt.ts` (new); `core/server/emails/pay-link-receipt.mjml` (new); `payment-notify.ts` (skip twin); `books-check.ts` (rule 21); route headers (`nitro.routeRules` for `/pay/**`, `/p/**`) | `tests/components/pay-link-page.test.ts` (every §6.2 state; one primary; 44 px; no personal data rendered); `tests/server/stripe-webhook-pay-link.test.ts` (receipt once, to the right addresses, twin skipped, counters); books rule 21 seeded bad rows | **Paid from a fresh browser with no session**: on payments-test, a link from a minted email opened in a private window, card then bank (test), at 375 and 1280, light and dark; receipt in the test inbox with the PDF; Create Your Account sends the invitation to the address on file |
| 4 | 3.3 | Sonnet | §8, §6.3 | `pay-links.ts` (`payCtasFor`), `scripts/billing-worker.ts` (reminder and autopay-failed CTAs), `payment-notify.ts` (failed/returned CTA), 2.5's `posted-notices.ts` and 4.3's reminders and statements-send routes **if built**, `core/shared/reporting/pay-block.ts` (new), `money-pdf.ts` (`drawPayBlock`), `statement-pdf.ts` and the browser renderer (`useReportPdf`), `statement.get.ts` (`payLink`), year-end route, the household sheet row (§6.3), `package.json` (`uqr`) | `tests/shared/pay-block.test.ts` (matrix decodes to the URL: round-trip with a pure decoder in the test, or a fixed snapshot for a known input); worker tests (CTA is a link when allowed, `/payments` when refused, one read and one write per run); `tests/server/pay-links-staff.test.ts` (copy and revoke per role, audit entries) | **Scanned from a printed statement at phone width**: a statement PDF for the two-unit test owner printed (or shown on a second screen) and scanned with a phone camera opens the page; the short code typed by hand opens it too; a reminder email from a worker dry run carries the link |
| 5 | 3.4 | Opus | all | Review of every Phase 3 path; **the security review skill over the Phase 3 diff**; §10's table row by row; the operator steps listed for Peter | `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all`, `check:books` (rules 21, 22) on demo, demo-classic and payments-test; `check:phone` on `/pay/[token]` at 375/768/1024/1440, light and dark | Clean. Plan §9 timed: "Owner pays from a letter, no account: scan, 1 tap, bank or card details, 1 tap", taps recorded; findings fixed or listed in the plan |

Order notes:

- 3.5 runs right after the apply, before 3.2, because both touch
  `webhook.post.ts` and 3.2's receipt send sits behind the ledger (one send
  per event). 3.5 depends only on 3.1's script, so if 3.1's routes are still
  in review, 3.5 can start once the apply is done. It must never run at the
  same time as another writer of `webhook.post.ts`.
- 3.3 needs 3.1 (`issuePayLinks`) and is best after 3.2, so its emails link
  to a page that exists. 3.3 and 3.2 touch different files except
  `payment-notify.ts` (3.2 skips the twin, 3.3 changes a CTA), so they run in
  sequence.
- If Phase 2's 2.5 or Phase 4's 4.3 lands after 3.3, those packages call
  `payCtaFor` and `drawPayBlock` themselves. Their specs already point here
  (owner §6.1; desk §5.4, §5.5).
- Phase 5's 5.3 uses §8.3 as it stands.

## 13. Handed on (not Phase 3)

- Wallets (Apple Pay, Google Pay) on the pay link (D-109): after 3.4, if the
  plan §9 timing shows the card form is the slow step.
- A history of connected accounts per community, so the account guard can
  accept a re-onboarded community's old events (§7.2): Phase 8, or the first
  live community that changes accounts.
- SMS delivery of the pay link: not in this plan.
