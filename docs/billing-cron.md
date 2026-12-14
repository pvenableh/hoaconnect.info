# Billing worker — scheduled on GitHub Actions

Dues generation, payment plans, late fees and interest, new-bill notices,
autopay and reminders run as a **scheduled GitHub Actions workflow**:
[`.github/workflows/billing-worker.yml`](../.github/workflows/billing-worker.yml),
daily at **10:15 UTC** (06:15 New York in summer, 05:15 in winter). Like the
digest, the worker is a pure HTTP client — Directus over REST, Stripe, SendGrid
— so it needs no droplet and runs the commit on `main`.

Script: `scripts/billing-worker.ts` (`pnpm billing:worker`). Pure logic lives in
`core/shared/billing/engine.ts` and its siblings (tested); the worker only reads
rows, asks the engine, and writes what it answers. The payment-plan pass is
`scripts/lib/plan-pass.ts` (rules in `core/shared/billing/payment-plan-run.ts`);
the autopay pass is `scripts/lib/autopay-pass.ts`.

The other scheduled jobs (Vercel Cron, the data export, the digest, and the
route-payouts job) are listed at the end of this doc.

## What one run does, per active organization

The steps run in this order. A community that QuickBooks leads (its charges are
invoiced and reminded in QuickBooks) gets **no** generation, credit, late fees,
autopay or reminders from the worker; the run says so and stops for that
community.

| step | reads | writes |
|---|---|---|
| 1 generate | active `payment_schedules`, `hoa_member_units` (via the unit's org), every non-canceled `payment_requests` | new `payment_requests` (status `active`, `source: schedule`, `source_id`, `unit`, `period_start/end`); `schedule.last_generated_period` = newest period emitted. Months that fall due while a schedule is paused are never billed later. |
| 1b credit | the org's unapplied credit (`credit` rows) | `credit_applied` rows under the transaction the credit came from, oldest credit first, in the community's apply order. Runs before late fees, so a charge that credit covers is never late. |
| 1c payment plans | `payment_plans`, their `money_approvals` still open, plan charges and owner links | see **Payment plans** below |
| 2 late fees and interest | the org's late-fee and interest settings, every non-canceled charge, `payment_allocations` for interest | late-fee and `interest` charges, keyed so each is posted once; open charges past grace → status `overdue`. Interest is posted only when the community has it on, one line per whole month not yet posted (key `interest:<charge>:<YYYY-MM>` in `dedupe_key`). Steps 2 and 2b are one plan (`planFeesAndInterest`), the same one the collections desk's "will post" list shows the day before. |
| 2c new-bill notices | charges this run posted, `posted_notice_at` / `posted_notice_held` | one owner notice per bill posted (interest alone sends none). A household whose paid-ahead credit is held is not told until it posts. Year-end notices are sent in this step too. |
| 3 autopay | `payment_methods` with `is_autopay`, due charges in scope, `payment_transactions`, `autopay_authorizations` | notices first, then one PaymentIntent per member run; see **Autopay** below |
| 4 reminders | open charges, the member's user + notification preferences | email + push; `reminder_sent`, `reminder_sent_at`, `metadata.reminders.<stage>` on each charge |
| 5 ledger | — | one `billing_run` entry in `org_audit_log` (board-only) when anything happened |

**Idempotency.** Every generated charge has an engine key
`schedule:unit:YYYY-MM[:member]` rebuilt from the org's existing charges, so a
re-run inserts nothing. Late fees are derived from the fees already on record.
Autopay keys each run on its day and reads Stripe's record of past runs (see
below). Each reminder stage is stamped on the charge and sent once. A run can be
repeated, delayed, or run twice in a morning without a duplicate; a dropped run
delays things by a day.

**Holds.** Money that should not move yet is held: a bank payment still clearing
(`pending`), a household whose paid-ahead credit waits for the board, and the
charges an asked payment plan covers. A held charge gets no late
fee, no autopay and no reminder in that run.

**Audience.** A schedule's `audience` is `{ "all": true }` or
`{ "units": [ids] }`; a legacy schedule with `member` set is narrowed to that
member's links. Split schedules bill by the unit's own amount; a unit a schedule
cannot bill is logged every run and the treasurer is told once per schedule per
period (`payment_schedules.metadata.split_told`).

## Payment plans (step 1c)

Owners ask for a plan and two board seats approve it (spec-payment-plans). The
worker's pass (`runPlanPass`) does four things, before any fee, autopay or
reminder:

- an asked plan **holds** the charges it covers, so they are not late while the
  ask is open. An ask younger than an hour is treated as still settling. A plan
  with no decision left is withdrawn;
- a running plan whose home has been **sold** ends: what is unpaid and due on the
  last day owned is what is left, and the board is told;
- otherwise a plan is stamped **paid off**, **running again**, or **late**, and
  the owner (and, for a late installment, the treasurer) is told once per change;
- the plans whose installments autopay may carry are passed to step 3.

The installment charges themselves (`source: plan`, `dedupe_key`
`plan:<plan>:<n>:<k>`) are written when the board's approval settles the plan
(`settlePlan` in the money approvals code), not by this pass.

## Autopay — the step that moves money

Autopay is **off unless `--autopay` is passed.** The scheduled run passes it;
a manual run does not unless the box is ticked. `--autopay-member <member id>`
narrows it to one member for the first live test.

The pass runs per **charge due date, never early**:

1. **Notices first.** A 10-day notice goes out before an autopay charge whose
   amount has changed, and a 3-day reminder (`scripts/lib/autopay-pass.ts`,
   `core/shared/billing/autopay.ts`). A notice
   is stamped on its charges only once the owner's copy has gone out, so an
   unsent notice is retried on the next pass.
2. **Then the charge.** Each run is one off-session PaymentIntent (`confirm: true`)
   for the member's due charges in scope, priced through the quote with the saved
   method's type, with `metadata.charge_ids`. The webhook's
   `payment_intent.succeeded` handler splits the amount across those charges. The
   intent is a **direct charge on the org's connected account** (`stripeAccount`
   header), because the saved customer and payment method live on that account
   (`payment_methods.stripe_customer_id`). The on-session "Pay" flow in
   `paymentintent.post.ts` is a destination charge on the platform; both land in
   the association's bank, and both take the same platform fee.
3. **A failure is retried once, 3 days later.** Then the owner and the treasurer
   hear about it. Retry idempotency key: `autopay:<org>:<member>:<run day>:retry`.
   The first attempt's key is `autopay:<org>:<member>:<run day>`, so a retried
   run cannot double-charge.

An org with no active connected account, a method with no Stripe customer, or a
demo org is skipped and logged; a demo org is never charged.

Saving a method: `POST /api/stripe/connect/setup-intent` with
`{ organizationId, method? }` returns a SetupIntent to confirm with Stripe.js
(pass `connectAccountId` as the `stripeAccount`); the same route with
`{ organizationId, setupIntentId }` reads the confirmed intent back and upserts
the `payment_methods` row. Autopay is turned on separately, by
`POST /api/org/money/autopay` with that method's id: it stores the written
authorization and keeps a record of each agreement in
`autopay_authorizations`. Demo orgs cannot save methods and are never charged.

Declines and `authentication_required` are logged and counted; the member's
method is left as is and the charge stays open for the next run.

**Stripe mode.** Each community runs in its own mode: a community with
`payments_test_mode` on uses the test key; any other uses the platform default,
which is set by `BILLING_STRIPE_MODE` (`test` or `live`). The workflow sets it to
`test` and says in a comment to flip it to `live` only after
`docs/connect-activation-runbook.md` is complete.

## Reminders (step 4)

Three stages per charge — `due_soon` (7 days before), `due` (on the due date),
`past_grace` (after `payment_grace_period_days`) — each sent once. A member gets
one email and one push per run covering every charge at its latest stage; a
charge that is generated already past due skips the earlier stages rather than
sending three messages. The email and push carry the household's pay link when
it has one (spec-pay-link); otherwise the button opens `/payments`. Email honours
the app's master email switch (`_email` in `notification_preferences`; not
Directus's `email_notifications`, which stays false); push honours the `payment`
category. Demo orgs are suppressed unless `DEMO_ALLOW_EMAIL`.

Once a board turns on the dues rule of the reminder engine
([reminders.md](reminders.md)), the engine reminds members **with** an app
account, and this step keeps reminding only members **without** one, by email.
Both stamp `metadata.reminders`, so neither repeats a stage the other sent.

## Setup

Secrets at **Settings → Secrets and variables → Actions**:

| secret | used by |
|---|---|
| `DIRECTUS_STATIC_TOKEN` | all workers |
| `STRIPE_SECRET_KEY_TEST` / `STRIPE_SECRET_KEY_LIVE` | autopay, and every Stripe call the worker makes |
| `SENDGRID_API_KEY` | reminders and notices |
| `NUXT_PUBLIC_VAPID_PUBLIC_KEY` / `NUXT_VAPID_PRIVATE_KEY` | push (optional; no keys = no push) |
| `PAY_LINK_SECRET` / `PAY_LINK_SECRET_PREVIOUS` | signing the pay links in reminders and notices (the same value as the app's; unset = `/payments`) |

Everything else is a literal in the workflow.

## Running it by hand

**From GitHub** — Actions → *billing worker* → **Run workflow**. `dry_run`
defaults to **true**; `autopay` to **false**; `org` limits the run to one slug.

**Locally**

```bash
pnpm billing:worker -- --dry-run --org demo
```

```bash
pnpm billing:worker -- --org demo
```

```bash
pnpm billing:worker -- --autopay --autopay-member <member id> --org <slug>
```

`--as-of YYYY-MM-DD` pretends it is another day (useful for "what will the
first of next month generate"). Reads `.env` through `dotenv`. Unknown
arguments abort the run, so a mistyped `--dry-run` cannot become a live run.

## Checking a run

- Actions → *billing worker* → the run's log: one block per org with every
  charge, fee, plan change, autopay attempt and reminder, then a totals line.
- The org's Community Ledger (board view): a *Billing run* entry per org per
  day that did something.
- Finances → Charges: new rows carry `source` = `schedule` / `late_fee` /
  `plan` / `interest`.

## Other scheduled jobs

Every job the code schedules, and where it runs. Times are UTC.

**GitHub Actions**

| workflow | when | what | doc |
|---|---|---|---|
| `billing-worker.yml` | daily 10:15 | this doc | this file |
| `notification-digest.yml` | hourly at :07 | the digest email, per member's cadence and send hour | [notification-digest-cron.md](notification-digest-cron.md) |
| `data-export.yml` | hourly at :23, and when an export is queued | the data export | [data-export-cron.md](data-export-cron.md) |
| `public-policy-audit.yml` | daily 06:17 | the public policy audit | — (unverified: no doc found) |
| `ai-notices.yml`, `ai-action-expiry.yml` | manual only (`workflow_dispatch`) | fallbacks; the schedules moved to Vercel Cron | [ai-notices-cron.md](ai-notices-cron.md), [ai-action-expiry-cron.md](ai-action-expiry-cron.md) |

**Vercel Cron** (`vercel.json`, each calls a `/api/...` route with the cron secret)

| path | when | what |
|---|---|---|
| `/api/money/route-payouts/run` | daily 14:00 | **routed payouts** — see below |
| `/api/reminders/run` | hourly at :05 | the reminder engine ([reminders.md](reminders.md)) |
| `/api/bank/sync` | daily 11:15 | the bank-feed sync ([spec-bank-accounts.md](spec-bank-accounts.md)) |
| `/api/quickbooks/sync` | every 10 minutes | the QuickBooks sync ([spec-quickbooks.md](spec-quickbooks.md)) |
| `/api/money/approvals/settle` | daily 00:20 | re-checks open money approvals, since a board term can end on its date with no route call ([spec-money-approvals.md](spec-money-approvals.md)) |
| `/api/email/cron/continue-sends` | every minute | the email send queue ([email-sending.md](email-sending.md)) |
| `/api/ai/notices/check` | daily 07:10 | AI notices ([ai-notices-cron.md](ai-notices-cron.md)) |
| `/api/ai/actions/expire-stale` | Sunday 07:40 | AI action expiry ([ai-action-expiry-cron.md](ai-action-expiry-cron.md)) |
| `/api/ai/activity/expire` | daily 03:55 | drops the text of AI turns older than a year; the numbers stay ([plan-ai-access.md](plan-ai-access.md) §2.19) |
| `/api/billing/reband/run` | daily 09:30 | moves a community up a band at its next renewal, no proration |
| `/api/support/attachments/sweep` | daily 09:50 | deletes support uploads no message claimed |
| `/api/connections/sweep` | daily 03:40 | the nightly connections sweep ([spec-connections.md](spec-connections.md)) |

The sweeps, the syncs and the route-payouts job take `?dry=1`, which counts or
plans without writing; each file's header says what its dry run reports.

## Routed payouts (daily 14:00 UTC)

`/api/money/route-payouts/run` (`core/server/api/money/route-payouts/run.ts`,
a GET because Vercel Cron sends GET) runs after the billing worker. For every
community with `fund_routing = routed`, it sends one manual payout per payout
account for what that account's funds are owed, never more than Stripe's
available balance, restricted funds first (`core/server/utils/route-payouts.ts`).
One community failing does not stop the others.

- `?dry=1` plans and answers; it writes and sends nothing and is not recorded as a run.
- `?org=<id>` runs one community (an App Admin by hand).
- A live-mode community runs only with a live key **and** `FUND_ROUTING_LIVE=1`
  (D-177); a test-mode community only with a test key.
- Gate: `CRON_SECRET`, or an App Admin's session.

By hand, from the repo: `pnpm route:payouts --org <slug|id>` is a dry run;
add `--apply` to send today's payouts and store them.
</content>
