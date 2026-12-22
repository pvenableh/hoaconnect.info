# Fund ledger: money write-site survey

Read-only survey, taken on 2026-12-22 from the working tree on `main`. Nothing was changed except this file.

Purpose: one row per code site where a money row is created, updated, voided or deleted, so a ledger writer can post an entry at each site.

## How this was built

- Grepped `createItem(s)`, `updateItem(s)`, `updateItemsBatch`, `deleteItem(s)` under `core/server`, `scripts`, `core/shared` with the money collection names, then with non-literal collection arguments (wrappers such as `sdk.createItem(collection, …)`).
- Each line's enclosing top-level function was resolved with a script. Line numbers come from `grep -n`.
- Trigger: for `core/server/api/**` the route is derived from the file path (`.post/.patch/.put/.delete/.get`). For `core/server/utils/**` the caller is listed only where a grep of the exact function name found it; otherwise the row says `unverified`.
- Stripe webhook events are mapped by the `case` labels in `core/server/api/stripe/webhook.post.ts` (lines 208–333).
- Not read: `node_modules`, `.nuxt`, `.output`, `dist`, `.claude/worktrees`, lockfiles.

Kind legend: `create`, `update`, `void` (update that sets a void, cancel, withdraw or reversal status), `delete`.

Caveat: many routes do not write directly. They call a helper in `core/server/utils`, and those helpers do the writes. Routes that only delegate are listed in the last section, not in the table.

## Charges

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 1 | Billing run creates a regular dues or installment charge | scripts/billing-worker.ts:489 | `generate` (scripts/billing-worker.ts) | payment_requests | create | script scripts/billing-worker.ts (how it is scheduled: unverified; not in vercel.json) |
| 2 | Billing run creates a late-fee charge | scripts/billing-worker.ts:648 | `applyLateFees` | payment_requests | create | billing-worker script |
| 3 | Billing run creates a second late-fee charge (other branch) | scripts/billing-worker.ts:661 | `applyLateFees` | payment_requests | create | billing-worker script |
| 4 | Held paid-ahead credit reduces a charge | scripts/billing-worker.ts:586 | `applyHeldCredit` | payment_requests | update | billing-worker script |
| 5 | Charge marked overdue | scripts/billing-worker.ts:679 | `applyLateFees` | payment_requests | update | billing-worker script |
| 6 | Autopay notice recorded on the parent charge | scripts/billing-worker.ts:964 | `stampNotice` | payment_requests | update (metadata) | billing-worker script |
| 7 | Charge stamped with billing metadata (split or autopay bookkeeping) | scripts/billing-worker.ts:936 | `stampCharges` (in billing-worker) | payment_requests | update (metadata) | billing-worker script |
| 8 | Reminder-sent flag set on a charge (billing run reminders) | scripts/billing-worker.ts:1236 | `sendReminders` | payment_requests | update | billing-worker script |
| 9 | Reminder-sent flag set on a charge (reminder store) | core/server/utils/reminders.ts:1104 | `directusReminderStore` (stampCharges) | payment_requests | update | helper; scripts/billing-worker.ts calls `stampCharges` (verified). Cron `/api/reminders/run` (vercel.json) is row 211; its link to this line is unverified |
| 10 | Open plan's charges patched during the billing plan pass | scripts/billing-worker.ts:1321 | `runPlans` (patchCharge) | payment_requests | update | billing-worker script |
| 11 | Payment plan patched during the billing plan pass | scripts/billing-worker.ts:1320 | `runPlans` (patchPlan) | payment_plans | update | billing-worker script |
| 12 | Approval superseded during the billing plan pass | scripts/billing-worker.ts:1324 | `runPlans` | money_approvals | update (superseded) | billing-worker script |
| 13 | Charge patched from the charge edit screen | core/server/api/org/money/charges/[id].patch.ts:108 | PATCH /api/org/money/charges/:id | payment_requests | update | route |
| 14 | Charge withdrawn (status set to canceled) | core/server/api/org/money/charges/[id]/withdraw.post.ts:48 | POST /api/org/money/charges/:id/withdraw | payment_requests | void | route |
| 15 | Charge linked to a waiver approval | core/server/api/org/money/charges/[id]/waive.post.ts:65 | POST /api/org/money/charges/:id/waive | payment_requests | update (waiver link) | route |
| 16 | Charge created by a setup change | core/server/api/org/money/setup/change.post.ts:69 | POST /api/org/money/setup/change | payment_requests | create | route |
| 17 | Parent charge metadata updated when a will-post is skipped | core/server/api/org/money/will-post/skip.post.ts:54 | POST /api/org/money/will-post/skip | payment_requests | update (metadata) | route |
| 18 | Reminder metadata and due-date patch from the reminders button | core/server/api/org/money/reminders.post.ts:89 | POST /api/org/money/reminders | payment_requests | update (batch) | route |
| 19 | Pay-ahead charge created | core/server/utils/pay-ahead.ts:130 | `postPayAhead` | payment_requests | create | helper; stripe webhook calls `postPayAheadOrThrow` (webhook.post.ts:464, 531); full chain unverified |
| 20 | Interest charge created | core/server/utils/interest-to-date.ts:206 | `postInterestDrafts` | payment_requests | create | helper; caller route unverified |
| 21 | Returned-payment fee charge created | core/server/api/stripe/webhook.post.ts:914 | `postReturnedPaymentFee` | payment_requests | create | Stripe webhook: `payment_intent.payment_failed` (245), `charge.failed` (280), `charge.dispute.*` (286), via `returnPayment` |
| 22 | Charges moved to a new due date when a plan is settled | core/server/utils/money-approvals.ts:1295 | `settlePlan` | payment_requests | update | helper; caller `settle` routes: unverified (see approval rows) |
| 23 | Charges canceled or annotated when a plan is settled | core/server/utils/money-approvals.ts:1356, 1365 | `settlePlan` | payment_requests | void (1365), update (1356) | helper |
| 24 | Charge canceled when a waiver is settled (lowered or canceled) | core/server/utils/money-approvals.ts:1095, 1104 | `settleWaiver` (`lower`, `cancel`) | payment_requests | update, void | helper; `money/approvals/[id]/decide.post.ts` → `settleApproval` (verified by grep) |
| 25 | Waiver amount changed on the approval | core/server/utils/money-approvals.ts:1114 | `settleWaiver` | money_approvals | update | helper (see approvals rows) |
| 26 | Charge's member and unit changed when a move is settled | core/server/utils/money-approvals.ts:1511 | `settleMove` | payment_requests | update | helper; route `money/charges/[id]/move.post.ts` uses `openApproval` (verified); settle caller unverified |
| 27 | Move's fee charge canceled | core/server/utils/money-approvals.ts:1514 | `settleMove` | payment_requests | void | helper |
| 28 | Opening-balance charges created | core/server/utils/opening-post.ts:98 | `postOpeningAdjustment` | payment_requests | create | helper; `settleOpening` → `approval-execute.ts` (verified) |
| 29 | Paid-ahead batch charges created | core/server/utils/paid-ahead.ts:72 | `postOpeningBatch` | payment_requests | create | helper; `opening-post.ts` and `approval-execute.ts` (verified) |
| 30 | Charge due date and status set when a payment plan is withdrawn or rescheduled (plan rows) | core/server/utils/payment-plans.ts:659, 663 | `syncPlansOfCharges` | payment_plans | update | helper; `allocations.ts` (verified) |
| 31 | Payment plan created (ask step) | core/server/utils/payment-plans.ts:367 | `askPlan` | payment_plans | create | route POST /api/org/money/payment-plans (verified: `payment-plans/index.post.ts`) |
| 32 | Payment plan marked as asked (approval linked) | core/server/utils/payment-plans.ts:416 | `askPlan` | payment_plans | update | route POST /api/org/money/payment-plans |
| 33 | Payment plan withdrawn | core/server/utils/payment-plans.ts:409, 413, 439 | `askPlan` (409, 413), `withdrawPlan` (439) | payment_plans | void | route POST /api/org/money/payment-plans/:id/withdraw (verified by grep for `withdrawPlan`) |
| 34 | Payment plan rescheduled | core/server/utils/payment-plans.ts:471 | `reschedulePlan` | payment_plans | update | route POST /api/org/money/payment-plans/:id/schedule (verified) |
| 35 | Payment plan autopay flag set | core/server/api/org/money/payment-plans/[id]/autopay.post.ts:32 | POST /api/org/money/payment-plans/:id/autopay | payment_plans | update | route |
| 36 | QuickBooks invoice pulled in as a charge | core/server/quickbooks/sync.ts:649 | `applyPlan` | payment_requests | create | QBO sync (cron `/api/quickbooks/sync`, every 10 min) |
| 37 | QuickBooks invoice change: charge updated or canceled | core/server/quickbooks/sync.ts:782 | `applyPlan` | payment_requests | update, void (batch) | QBO sync |
| 38 | Charge stamped as copied from QuickBooks | core/server/quickbooks/sync.ts:848 | `adoptWritten` | payment_requests | update | QBO sync |
| 39 | Charge stamped with its QuickBooks id after the app pushes it | core/server/quickbooks/push.ts:951 | `push` (QBO push) | payment_requests | update | QBO push (enclosing function unverified; push.ts is called from the QBO sync) |

## Payments and allocations

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 40 | Stripe card payment succeeded: pending row updated to succeeded | core/server/api/stripe/webhook.post.ts:470 | `handlePaymentIntentSucceeded` | payment_transactions | update | Stripe webhook `payment_intent.succeeded` (208) |
| 41 | Stripe payment succeeded: pending row updated | core/server/api/stripe/webhook.post.ts:565 | `handlePaymentIntentSucceeded` | payment_transactions | update | Stripe webhook `payment_intent.succeeded` |
| 42 | Stripe payment succeeded: new transaction row created | core/server/api/stripe/webhook.post.ts:575 | `handlePaymentIntentSucceeded` | payment_transactions | create | Stripe webhook `payment_intent.succeeded` |
| 43 | Payment succeeded: payment allocated to charges (writes delegated) | core/server/api/stripe/webhook.post.ts:590, 616 | `allocatePaymentOrThrow`, `recordPaymentInLedger` → core/server/utils/allocations.ts:348 `allocateTransaction` | payment_allocations, payment_requests | create, update | Stripe webhook `payment_intent.succeeded` |
| 44 | Payment allocation rows written | core/server/utils/allocations.ts:205 | `writeRows` | payment_allocations | create | helper; callers: `allocateTransaction` (verified) |
| 45 | Charge settlement rows written during allocation | core/server/utils/allocations.ts:302 | `applyChargeUpdates` | payment_allocations | create | helper |
| 46 | Charge balance and status patched during allocation | core/server/utils/allocations.ts:321 | `applyChargeUpdates` | payment_requests | update | helper |
| 47 | Held credit applied to charges (credit_applied rows) | core/server/utils/allocations.ts:902 | `applyCreditNow` | payment_allocations | create | helper; caller unverified |
| 48 | Held credit applied to charges by the billing run | scripts/billing-worker.ts:561 | `applyHeldCredit` | payment_allocations | create | billing-worker script |
| 49 | Credit transaction created when a credit is executed on approval | core/server/utils/approval-execute.ts:260 | `executeCredit` | payment_transactions | create | helper; `settleExecutable` → approval path (verified by grep) |
| 50 | Credit allocation created on approval | core/server/utils/approval-execute.ts:288 | `executeCredit` | payment_allocations | create | helper |
| 51 | Unidentified money assigned to a payment: allocation rows | core/server/utils/record-unidentified.ts:374 | `assignPayment` | payment_allocations | create | helper; route `org/bank/transactions/[id]/record-unidentified.post.ts` is the likely caller (unverified) |
| 52 | Unidentified money assigned: transaction row updated | core/server/utils/record-unidentified.ts:402 | `assignPayment` | payment_transactions | update | route `org/bank/transactions/[id]/record-unidentified.post.ts` |
| 53 | Payment transaction edited | core/server/api/org/payments/[id].patch.ts:136 | PATCH /api/org/payments/:id | payment_transactions | update | route |
| 54 | Pending card payment row replaced on retry | core/server/api/stripe/webhook.post.ts:710 | `handlePaymentIntentProcessing` | payment_transactions | update | Stripe webhook `payment_intent.processing` (222) |
| 55 | New processing transaction row created (ACH) | core/server/api/stripe/webhook.post.ts:711 | `handlePaymentIntentProcessing` | payment_transactions | create | Stripe webhook `payment_intent.processing` |
| 56 | Failed payment recorded as a transaction row | core/server/api/stripe/webhook.post.ts:753 | `handlePaymentIntentFailed` | payment_transactions | create | Stripe webhook `payment_intent.payment_failed` (245) |
| 57 | QuickBooks payment copied: new transaction rows created | core/server/quickbooks/sync.ts:677 | `applyPlan` | payment_transactions | create | QBO sync |
| 58 | QuickBooks payment copied: allocation rows | core/server/quickbooks/sync.ts:737 | `applyPlan` | payment_allocations | create | QBO sync |
| 59 | QuickBooks payment changed or voided: transaction rows | core/server/quickbooks/sync.ts:748 | `applyPlan` | payment_transactions | update, void (batch) | QBO sync |
| 60 | QuickBooks payment copied: transaction stamped copied | core/server/quickbooks/sync.ts:847 | `adoptWritten` | payment_transactions | update | QBO sync |
| 61 | Transaction stamped with its QuickBooks id after the app pushes it | core/server/quickbooks/push.ts:954 | QBO push | payment_transactions | update | QBO push |
| 62 | Opening-balance credit transaction created | core/server/utils/opening-post.ts:102 | `postOpeningAdjustment` | payment_transactions | create | helper; `settleOpening` (verified) |
| 63 | Opening-balance credit allocation created | core/server/utils/opening-post.ts:104 | `postOpeningAdjustment` | payment_allocations | create | helper |
| 64 | Paid-ahead transactions created | core/server/utils/paid-ahead.ts:81 | `postOpeningBatch` | payment_transactions | create | helper; `postOpeningBatch` callers verified (opening-post, approval-execute) |
| 65 | Paid-ahead allocations created | core/server/utils/paid-ahead.ts:99 | `postOpeningBatch` | payment_allocations | create | helper |
| 66 | Paid-ahead hold written on the approval | core/server/utils/paid-ahead.ts:164 | `setPaidAheadHold` | money_approvals | update | route POST /api/org/money/opening/paid-ahead/:approvalId/hold (verified) |
| 67 | Payment transaction reversed (status and net amount) | core/server/api/org/payments/[id]/reverse.post.ts:223, 373 | POST /api/org/payments/:id/reverse | payment_transactions | void | route |
| 68 | Payment approval: credit (`credit`) approval rows | core/server/utils/money-approvals.ts:576 | `openApproval` | money_approvals | create | helper; callers include `org/money/credits/index.post.ts` (route not traced for writes) |
| 69 | Approval rounds amended (excluded seats, state) | core/server/utils/money-approvals.ts:625 | `amendRound` | money_approvals | update | helper; caller `org/expenses/[id].patch.ts` (verified) |
| 70 | Approval superseded | core/server/utils/money-approvals.ts:631 | `supersede` | money_approvals | void | helper |
| 71 | Approval decided: state recorded | core/server/utils/money-approvals.ts:754, 774, 990, 1080, 1221, 1504 | `settleApproval`, `settleTransfer`, `settleWaiver`, `settlePlan`, `settleMove` | money_approvals | update | helper; route POST /api/org/money/approvals/:id/decide (verified) |
| 72 | Approval state stamped on execution | core/server/utils/approval-execute.ts:153, 230 | `settleExecutable`, `stampExecution` | money_approvals | update | helper |
| 73 | Approval withdrawn (opening paid-ahead) | core/server/api/org/money/opening/paid-ahead/[approvalId]/withdraw.post.ts:33 | POST …/paid-ahead/:approvalId/withdraw | money_approvals | void | route |
| 74 | Opening adjustment withdrawn (line 41) and its approval superseded (line 43) | core/server/api/org/money/opening/adjustments/[id]/withdraw.post.ts:41, 43 | POST …/opening/adjustments/:id/withdraw | opening_adjustments (41), money_approvals (43) | void | route |
| 75 | Credit allocation created when interest is taken back (interest-back) | core/server/utils/interest-back.ts:196 | `takeBackInterest` | payment_allocations | create | helper; caller unverified |

## Refunds, returns, disputes

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 76 | Returned payment: transaction marked returned | core/server/api/stripe/webhook.post.ts:959 | `returnPayment` | payment_transactions | void | Stripe webhook `payment_intent.payment_failed`, `charge.failed` (786–787), `charge.dispute.*` (1025) |
| 77 | Returned payment: refund-type ledger entry (delegated) | core/server/api/stripe/webhook.post.ts:969 | `returnPayment` → `recordRefundInLedger` (2230) | (delegated) | create | same as row 76 |
| 78 | Dispute: transaction marked lost | core/server/api/stripe/webhook.post.ts:1027 | `handleDispute` | payment_transactions | update (disputed = lost) | Stripe webhook `charge.dispute.created` (286) / `closed` (287) |
| 79 | Dispute: transaction marked open | core/server/api/stripe/webhook.post.ts:1036 | `handleDispute` | payment_transactions | update (disputed = open) | Stripe webhook `charge.dispute.created` |
| 80 | Dispute: transaction marked won | core/server/api/stripe/webhook.post.ts:1047 | `handleDispute` | payment_transactions | update (disputed = won) | Stripe webhook `charge.dispute.closed` |
| 81 | Dispute: amount taken back and transaction updated | core/server/api/stripe/webhook.post.ts:1062 | `handleDispute` | payment_transactions | update | Stripe webhook `charge.dispute.*` |
| 82 | Dispute: refund-type ledger entry (delegated) | core/server/api/stripe/webhook.post.ts:1069 | `handleDispute` → `recordRefundInLedger` | (delegated) | create | Stripe webhook `charge.dispute.*` |
| 83 | Charge refunded: transaction updated | core/server/api/stripe/webhook.post.ts:1300 | `handleChargeRefunded` | payment_transactions | update (refund) | Stripe webhook `charge.refunded` (264) |
| 84 | Charge refunded: refund ledger entry (delegated) | core/server/api/stripe/webhook.post.ts:1307 | `handleChargeRefunded` → `recordRefundInLedger` | (delegated) | create | Stripe webhook `charge.refunded` |
| 85 | In-app refund booked: transaction updated | core/server/api/stripe/webhook.post.ts:1409 | `bookInAppRefunds` | payment_transactions | update | called from `handleChargeRefunded` (1251) |
| 86 | In-app refund booked: refund ledger entry (delegated) | core/server/api/stripe/webhook.post.ts:1417 | `bookInAppRefunds` → `recordRefundInLedger` | (delegated) | create | same as row 85 |
| 87 | Failed refund: transaction updated | core/server/api/stripe/webhook.post.ts:1468 | `handleRefundFailed` | payment_transactions | update | Stripe webhook `refund.failed` / `refund.updated` / `charge.refund.updated` (272–274) when status failed |
| 88 | Interest taken back: transaction set to refunded, net zero | core/server/utils/interest-back.ts:76 | `returnInterestTakenBack` | payment_transactions | void | helper; caller unverified |
| 89 | Interest taken back: refund-type transaction created | core/server/utils/interest-back.ts:170 | `takeBackInterest` | payment_transactions | create | helper; caller unverified |
| 90 | Refund requested from the refunds screen | core/server/api/org/money/refunds/index.post.ts | POST /api/org/money/refunds | (via `openApproval`) money_approvals | create | route; the refund row write is delegated (unverified) |

## Stripe payouts and fees

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 91 | Stripe payout booked as a row | core/server/utils/payouts.ts:135 | `bookPayout` | stripe_payouts | create | Stripe webhook `payout.created` / `payout.updated` / `payout.paid` / `payout.failed` / `payout.canceled` / `payout.reconciliation_completed` (328–333) → `handleConnectPayoutEvent` (1769) |
| 92 | Stripe payout row changed | core/server/utils/payouts.ts:154 | `bookPayout` | stripe_payouts | update | same as row 91 |
| 93 | Stripe payout route or bank account recorded | core/server/utils/payouts.ts:163 | `bookPayout` | stripe_payouts | update | same as row 91 |
| 94 | Payout items linked to their payout | core/server/utils/payouts.ts:351 | `itemisePayout` | payment_transactions | update | route GET /api/org/money/payouts/:id (`itemisePayout` is called from `payouts/[id].get.ts`): a read route that writes (see Sites I could not classify) |
| 95 | Payout row updated with its items | core/server/utils/payouts.ts:353 | `itemisePayout` | stripe_payouts | update | same as row 94 |
| 96 | Routed payout row created | core/server/utils/route-payouts.ts:394 | `storeRoutedPayout` | stripe_payouts | create | cron `/api/money/route-payouts/run` (vercel.json, 14:00 daily; HTTP method unverified) → `runRoutePayouts`; scripts/route-payouts.ts (caller unverified) |
| 97 | Routed payout row updated | core/server/utils/route-payouts.ts:407 | `storeRoutedPayout` | stripe_payouts | update | same as row 96 |
| 98 | Payment transactions get available date, balance transaction and Stripe fee | core/server/utils/route-payouts.ts:535 | `runRoutePayouts` | payment_transactions | update | same as row 96 |
| 99 | Payout matched to a bank row | core/server/api/org/bank/matches/payout.post.ts:70 | POST /api/org/bank/matches/payout | bank_transactions | update | route |
| 100 | Payout linked to its bank transaction | core/server/api/org/bank/matches/payout.post.ts:75 | POST /api/org/bank/matches/payout | stripe_payouts | update | route |
| 101 | Payout bank match removed | core/server/api/org/bank/matches/payout.delete.ts:33 | DELETE /api/org/bank/matches/payout | bank_transactions | update | route |
| 102 | Payout bank link removed | core/server/api/org/bank/matches/payout.delete.ts:40 | DELETE /api/org/bank/matches/payout | stripe_payouts | update | route |
| 103 | Stripe fee on a card payment recorded (fee on debit) | core/server/api/stripe/webhook.post.ts:1163 | `handleChargeSucceeded` (`feeOnDebit`) | payment_transactions | update | Stripe webhook `charge.succeeded` (258) |
| 104 | Stripe fee restated on old transactions | scripts/restate-stripe-fee.ts:138 | `main` | payment_transactions | update | script (APPLY flag) |
| 105 | Payout stamped with its QuickBooks id | core/server/quickbooks/push.ts:960 | QBO push | stripe_payouts | update | QBO push |

## Expenses

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 106 | Expense created from a bank row (several) | core/server/utils/bank-row-expense.ts:156 | `bookRowExpenses` | payment_expenses | create | route POST /api/org/bank/transactions/confirm-group (verified by grep) |
| 107 | Expense created from a bank row (one) | core/server/utils/bank-row-expense.ts:166 | `bookRowExpenses` | payment_expenses | create | route POST /api/org/bank/transactions/confirm-group |
| 108 | Bank row linked to its expense | core/server/utils/bank-row-expense.ts:181, 182 | `bookRowExpenses` | bank_transactions | update | route POST /api/org/bank/transactions/confirm-group |
| 109 | Expense created as a draft | core/server/api/org/expenses/index.post.ts:49 | POST /api/org/expenses | payment_expenses | create | route |
| 110 | Expense edited | core/server/api/org/expenses/[id].patch.ts:79 | PATCH /api/org/expenses/:id | payment_expenses | update | route |
| 111 | Expense deleted | core/server/api/org/expenses/[id].delete.ts:16 | DELETE /api/org/expenses/:id | payment_expenses | delete | route |
| 112 | Expense voided | core/server/api/org/expenses/[id]/void.post.ts:37 | POST /api/org/expenses/:id/void | payment_expenses | void | route |
| 113 | Expense paid | core/server/api/org/expenses/[id]/pay.post.ts:41 | POST /api/org/expenses/:id/pay | payment_expenses | update | route |
| 114 | Expense receipt attached | core/server/api/org/expenses/[id]/receipt.post.ts:26 | POST /api/org/expenses/:id/receipt | payment_expenses | update | route |
| 115 | Expense submitted for approval | core/server/utils/expense-flow.ts:44 | `startSpendRound` | payment_expenses | update | routes POST /api/org/expenses/:id/submit, PATCH /api/org/expenses/:id (verified by grep) |
| 116 | Expense approved or rejected by settlement | core/server/utils/money-approvals.ts:785 | `settleApproval` | payment_expenses | update | route POST /api/org/money/approvals/:id/decide (verified) |
| 117 | Expense voided by a settled approval | core/server/utils/money-approvals.ts:801 | `settleApproval` | payment_expenses | void | route POST /api/org/money/approvals/:id/decide |
| 118 | Bank rows released from an expense | core/server/utils/money-approvals.ts:867 | `releaseBankRow` | bank_transactions | update | helper; caller unverified |
| 119 | Expense vendor reference set during vendor tidy | core/server/api/org/vendors/tidy.post.ts:60 | POST /api/org/vendors/tidy | payment_expenses | update (batch) | route |

## Transfers and loans

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 120 | Fund transfer approval linked | core/server/api/org/funds/transfers/index.post.ts:150 | POST /api/org/funds/transfers | fund_transfers | update | route |
| 121 | Fund transfer voided when its approval cannot open | core/server/api/org/funds/transfers/index.post.ts:153 | POST /api/org/funds/transfers | fund_transfers | void | route |
| 122 | Fund transfer voided (status set to void) | core/server/api/org/funds/transfers/[id]/void.post.ts:36 | POST /api/org/funds/transfers/:id/void | fund_transfers | void | route |
| 123 | Fund transfer marked done | core/server/api/org/funds/transfers/[id]/done.post.ts:58 | POST /api/org/funds/transfers/:id/done | fund_transfers | update | route |
| 124 | Fund sweep transfer voided | core/server/api/org/funds/sweep/moved.post.ts:87 | POST /api/org/funds/sweep/moved | fund_transfers | void | route |
| 125 | Fund sweep transfer approval linked | core/server/api/org/funds/sweep/moved.post.ts:110 | POST /api/org/funds/sweep/moved | fund_transfers | update | route |
| 126 | Bank rows paired as a transfer | core/server/api/org/bank/matches/transfer.post.ts:125, 126 | POST /api/org/bank/matches/transfer | bank_transactions | update | route |
| 127 | Bank pair cleared when a transfer match is undone | core/server/api/org/bank/matches/transfer.post.ts:163 | POST /api/org/bank/matches/transfer | bank_transactions | update | route |
| 128 | Transfer marked done when the bank shows it | core/server/api/org/bank/matches/transfer.post.ts:170 | POST /api/org/bank/matches/transfer | fund_transfers | update | route |
| 129 | Transfer voided after the match fails | core/server/api/org/bank/matches/transfer.post.ts:231 | POST /api/org/bank/matches/transfer | fund_transfers | void | route |
| 130 | Transfer approval linked after the match | core/server/api/org/bank/matches/transfer.post.ts:237 | POST /api/org/bank/matches/transfer | fund_transfers | update | route |
| 131 | Transfer voided from the bank match screen | core/server/api/org/bank/matches/transfer.delete.ts:64 | DELETE /api/org/bank/matches/transfer | fund_transfers | void | route |
| 132 | Bank pair cleared when a transfer match is removed | core/server/api/org/bank/matches/transfer.delete.ts:75 | DELETE /api/org/bank/matches/transfer | bank_transactions | update | route |
| 133 | Transfer settled by approval (done, approved, or rejected) | core/server/utils/money-approvals.ts:995 | `settleTransfer` | fund_transfers | update, void | route POST /api/org/money/approvals/:id/decide; also `funds/sweep/moved` (verified by grep) |
| 134 | Bank pair cleared when a transfer approval is released | core/server/utils/money-approvals.ts:947 | `releaseBankPair` | bank_transactions | update | route `bank/matches/transfer.delete.ts`, `funds/transfers/[id]/void.post.ts` (verified) |
| 135 | Fund assessment notice stamped on the fund | core/server/api/org/funds/assessments/index.post.ts:98 | POST /api/org/funds/assessments | finance_funds | update | route |
| 136 | Fund row deleted when an assessment is not kept | core/server/api/org/funds/assessments/index.post.ts:125 | POST /api/org/funds/assessments | finance_funds | delete | route |
| 137 | Fund row edited | core/server/api/org/funds/[id].patch.ts:101 | PATCH /api/org/funds/:id | finance_funds | update | route |
| 138 | Fund closed out | core/server/api/org/funds/close-out.post.ts:57 | POST /api/org/funds/close-out | finance_funds | update | route |
| 139 | Default funds created | core/server/utils/funds.ts:149 | `ensureFunds` | finance_funds | create | helper; callers include `org/funds/index.post.ts`, `org/funds/transfers/index.post.ts`, `org/bank/matches/transfer.post.ts` (verified by grep) |
| 140 | Default fund row deleted | core/server/utils/funds.ts:165 | `ensureFunds` | finance_funds | delete | helper |
| 141 | Fund's payout account set | core/server/api/org/money/payout-accounts/map.patch.ts:51 | PATCH /api/org/money/payout-accounts/map | finance_funds | update | route |
| 142 | Fund's pay-to name set | core/server/utils/pay-to-write.ts:68 | `setFunds` | finance_funds | update | helper; caller unverified |
| 143 | Loans and repays: no separate write site found for loan or repay transfers; the kind lives on fund_transfers rows written in rows 120–133 | scripts/add-fund-transfer-kind.ts | (schema migration script) | fund_transfers | (unverified) | script |

## Bank matching

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 144 | Bank transactions stored from the bank feed | core/server/bank/sync.ts:304 | `syncConnection` | bank_transactions | create | cron GET `/api/bank/sync` (vercel.json, 11:15 daily) |
| 145 | Bank feed rows updated (batch) | core/server/bank/sync.ts:317 | `syncConnection` | bank_transactions | update (batch) | cron `/api/bank/sync` |
| 146 | Bank accounts created from the feed (not in the money list; balance source) | core/server/bank/sync.ts:285 | `syncConnection` | bank_accounts | create | cron `/api/bank/sync` |
| 147 | Bank rows updated during a bank connection reconnect | core/server/bank/stripe-connect.ts:130 | `reconnectFc` | bank_transactions | update | helper; caller unverified |
| 148 | Bank row patched from its edit screen | core/server/api/org/bank/transactions/[id].patch.ts:82 | PATCH /api/org/bank/transactions/:id | bank_transactions | update | route |
| 149 | Bank row's party (payer or payee) set | core/server/api/org/bank/transactions/[id]/party.post.ts | POST /api/org/bank/transactions/:id/party → `writeRowParties` (bank-party.ts:45) | bank_transactions | update | route |
| 150 | Bank rows party updated (batch) | core/server/utils/bank-party.ts:43 | `writeRowParties` | bank_transactions | update (batch) | helper; `past-lines.ts` (verified) |
| 151 | Payment recorded from a bank row: deposit row created | core/server/utils/bank-row-deposit.ts:76 | `depositMaker` | payment_deposits | create | routes POST /api/org/bank/transactions/:id/record-payment and …/record-unidentified (verified) |
| 152 | Deposit closed and bank row matched | core/server/utils/bank-row-deposit.ts:101 | `closeAndMatch` | payment_deposits | update | same as row 151 |
| 153 | Bank row matched to a deposit | core/server/utils/bank-row-deposit.ts:111 | `closeAndMatch` | bank_transactions | update | same as row 151 |
| 154 | Unidentified bank money recorded as a payment (see rows 51–52) | core/server/api/org/bank/transactions/[id]/record-unidentified.post.ts | POST …/record-unidentified → `assignPayment` (record-unidentified.ts), route-to-helper link unverified | payment_allocations, payment_transactions | create, update | route |
| 155 | Bank row matched as a deposit (deposit screen) | core/server/api/org/bank/matches/deposit.post.ts:88 | POST /api/org/bank/matches/deposit | bank_transactions | update | route |
| 156 | Deposit's bank account set when the bank row is matched | core/server/api/org/bank/matches/deposit.post.ts:89 | POST /api/org/bank/matches/deposit | payment_deposits | update | route |
| 157 | Bank row unmatched from a deposit | core/server/api/org/bank/matches/deposit.delete.ts:33 | DELETE /api/org/bank/matches/deposit | bank_transactions | update | route |
| 158 | Deposit's bank account cleared | core/server/api/org/bank/matches/deposit.delete.ts:38 | DELETE /api/org/bank/matches/deposit | payment_deposits | update | route |
| 159 | Deposit voided | core/server/api/org/receivables/deposits/[id].patch.ts:82 | PATCH /api/org/receivables/deposits/:id | payment_deposits | void | route |
| 160 | Deposit edited | core/server/api/org/receivables/deposits/[id].patch.ts:105 | PATCH /api/org/receivables/deposits/:id | payment_deposits | update | route |
| 161 | Bank row kind changed (expense, payment, unidentified): same line as row 148 | core/server/api/org/bank/transactions/[id].patch.ts:82 | PATCH /api/org/bank/transactions/:id | bank_transactions | update | route |
| 162 | Bank row matched to an expense (money approval release) | core/server/utils/money-approvals.ts:867 | `releaseBankRow` | bank_transactions | update | helper (see row 118) |
| 163 | Bank rows of a past import deleted | core/server/api/org/past-books/imports/[id].delete.ts:55 | DELETE /api/org/past-books/imports/:id | bank_transactions | delete | route |
| 164 | Past-books bank rows created on import | core/server/api/org/past-books/imports/index.post.ts:158 | POST /api/org/past-books/imports | bank_transactions | create | route |
| 165 | Past-books account made the same as another (rows moved, twins deleted) | core/server/api/org/past-books/accounts/[id]/same-as.post.ts:81, 84, 86 | POST /api/org/past-books/accounts/:id/same-as | bank_transactions | update, delete | route |
| 166 | Bank account created for past books | core/server/api/org/past-books/accounts.post.ts:37 | POST /api/org/past-books/accounts | bank_accounts | create | route |
| 167 | Bank rows marked by learned payee rules (batch) | core/server/utils/bank-learner.ts:90 | enclosing function unverified (in bank-learner.ts) | bank_transactions | update (batch) | helper; caller unverified |
| 168 | Bank rows updated by the Stripe Connect event (balance or account) | core/server/bank/stripe-events.ts:145 | (Stripe Connect event handler) | bank_accounts | update | Stripe webhook account events (not a money row; see Outside) |

## Opening balances and past books

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 169 | Opening balance adjustment created | core/server/utils/opening-writers.ts:58 | `askOpeningAdjustment` | opening_adjustments | create | route POST /api/org/money/opening/adjustments (delegated; route file unverified) |
| 170 | Opening adjustment linked to its approval | core/server/utils/opening-writers.ts:90 | `askOpeningAdjustment` | opening_adjustments | update | same as row 169 |
| 171 | Opening adjustments created (batch) | core/server/utils/opening-writers.ts:146 | enclosing function unverified (in opening-writers.ts) | opening_adjustments | create | helper; caller unverified |
| 172 | Opening adjustments linked to one approval (batch) | core/server/utils/opening-writers.ts:202 | batch approval link | opening_adjustments | update (batch) | helper; caller unverified |
| 173 | Opening adjustment posted | core/server/utils/opening-post.ts:107, 117 | `postOpeningAdjustment` | opening_adjustments | update | helper; `settleOpening` (verified) |
| 174 | Fund's opening balance set on posting | core/server/utils/opening-post.ts:123 | `postOpeningAdjustment` | finance_funds | update | helper |
| 175 | Opening adjustment rejected | core/server/utils/opening-post.ts:179 | `settleOpening` | opening_adjustments | update | helper |
| 176 | Opening paid-ahead adjustments held or released (batch status) | core/server/utils/paid-ahead.ts:109, 153 | `postOpeningBatch`, paid-ahead status update | opening_adjustments | update (batch) | helper |
| 177 | Opening funds opened (fund rows updated) | core/server/api/org/money/opening/open.post.ts:54 | POST /api/org/money/opening/open | finance_funds | update (batch) | route |
| 178 | Opening credit-or-charge approval superseded | core/server/utils/opening-post.ts:167, 172 | `settleOpening` | money_approvals | void, update | helper |
| 179 | External ledger line updated on import | core/server/api/org/money/import/index.post.ts:48 | POST /api/org/money/import | external_ledger | update | route |
| 180 | External ledger line created on import | core/server/api/org/money/import/index.post.ts:53 | POST /api/org/money/import | external_ledger | create | route |
| 181 | Past-books year closed | core/server/utils/past-into-books.ts:323 | enclosing function unverified (in past-into-books.ts) | past_years | update | helper; caller route `org/past-books/years/[year]/close.post.ts` (unverified) |
| 182 | Past-books year reopened to working | core/server/utils/past-into-books.ts:338 | enclosing function unverified (in past-into-books.ts) | past_years | update | helper; caller unverified |
| 183 | Past-books year patched | core/server/utils/earlier-history.ts:442 | `earlier-history` (year patch) | past_years | update | helper; caller unverified |
| 184 | Past-books year notes patched | core/server/utils/earlier-history.ts:570 | `earlier-history` (note patch) | past_year_notes | update | helper; caller unverified |
| 185 | Past-books reference rows deleted | core/server/utils/earlier-history.ts:687 | `earlier-history` | past_reference_rows | delete | helper; caller unverified |
| 186 | Empty past-books years deleted | core/server/utils/earlier-history.ts:691 | `earlier-history` | past_years | delete | helper; caller unverified |
| 187 | Past-books rate table rows deleted | core/server/utils/past-rate-routes.ts:198 | enclosing function unverified (in past-rate-routes.ts) | past_rates | delete | helper; caller unverified |
| 188 | Past-books rate table rows changed | core/server/utils/past-rate-routes.ts:199 | enclosing function unverified (in past-rate-routes.ts) | past_rates | update | same as row 187 |
| 189 | Past-books year totals or old records written | core/server/utils/past-report.ts:347, 376, 406 | `past-report` | past_years | update | helper; caller unverified |
| 190 | Past-books bank row lines deleted before rewrite | core/server/utils/past-lines.ts:470, 519 | `past-lines` | bank_row_lines | delete | helper; caller unverified |
| 191 | Opening adjustments posted: charges, credit transaction and credit allocation (cross-reference to rows 28, 62, 63) | core/server/utils/opening-post.ts:98–104 | `postOpeningAdjustment` | payment_requests, payment_transactions, payment_allocations | create | see rows 28, 62, 63 |
| 192 | Opening write dispatched from the opening screen (PUT) | core/server/api/org/money/opening/index.put.ts | PUT /api/org/money/opening | (delegated; not traced) | (unverified) | route |
| 193 | Paid-ahead opening batch created | core/server/api/org/money/opening/paid-ahead/index.post.ts | POST …/opening/paid-ahead → `postOpeningBatch` (paid-ahead.ts:72–99) | payment_requests, payment_transactions, payment_allocations | create | route (route-to-helper link unverified) |
| 194 | Seeds past-year data (scripts) | scripts/seed-past-year.ts | no direct write found (unverified) | (unverified) | (unverified) | script |

## QuickBooks mirror

Note: `core/shared/quickbooks/mirror.ts` is a planner only. `planUpserts` (line 885) decides what to write and writes nothing itself. Writes happen in `core/server/quickbooks/sync.ts` (`applyPlan`, `adoptWritten`, `mirrorBatch`).

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 195 | Plan of charge and transaction writes for QBO sync | core/shared/quickbooks/mirror.ts:885 | `planUpserts` | (none; planner) | (none) | called by sync.ts `mirrorBatch` (1036) |
| 196 | Sync holds for overpaid QBO invoices | core/server/quickbooks/sync.ts:929 | `sortIncoming` | quickbooks_holds | update | QBO sync cron `/api/quickbooks/sync` (vercel.json, every 10 min) |
| 197 | Hold settled on a QBO payment | core/server/api/org/quickbooks/holds/[id]/settle.post.ts:70 | POST /api/org/quickbooks/holds/:id/settle | payment_transactions | update | route |
| 198 | Hold settled (status) | core/server/api/org/quickbooks/holds/[id]/settle.post.ts:74 | POST /api/org/quickbooks/holds/:id/settle | quickbooks_holds | update | route |
| 199 | Overpaid-invoice holds stored (write inside `storeHolds`: unverified) | core/server/quickbooks/push.ts:516 | `storeHolds` | quickbooks_holds | (unverified) | called from `holdOverpaid` (sync.ts:964) and push.ts:885 (verified) |
| 200 | Cross-reference: QBO sync creates charges | see row 36 | `applyPlan` | payment_requests | create | QBO sync cron |
| 201 | Cross-reference: QBO sync creates transactions | see row 57 | `applyPlan` | payment_transactions | create | QBO sync cron |
| 202 | Cross-reference: QBO sync writes allocations | see row 58 | `applyPlan` | payment_allocations | create | QBO sync cron |
| 203 | QBO push: charge, transaction, fund transfer, payout stamped with QBO ids (batch) | core/server/quickbooks/push.ts:951, 954, 957, 960 | QBO push | payment_requests, payment_transactions, fund_transfers, stripe_payouts | update | QBO push (push.ts; caller unverified) |
| 204 | QBO push: per-collection stamp (collection passed in) | core/server/quickbooks/push.ts:628 | QBO push (`stamps` loop) | (collection varies; unverified) | update | QBO push |
| 205 | QBO push: outbox row marked pushed (not money) | core/server/quickbooks/push.ts:613 | QBO push | quickbooks_outbox | update | QBO push |

## Scripts and crons

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 206 | Billing worker: all charge, allocation and approval writes (rows 1–12, 48) | scripts/billing-worker.ts (489, 561, 586, 648, 661, 679, 936, 964, 1236, 1320, 1321, 1324) | billing-worker | payment_requests, payment_allocations, payment_plans, money_approvals | create, update | script; no cron in vercel.json (schedule: see docs/billing-cron.md, unverified here) |
| 207 | Fee restated on old transactions | scripts/restate-stripe-fee.ts:138 | `main` | payment_transactions | update | script (APPLY flag) |
| 208 | Credit allocations backfilled into finance funds (writes finance_funds, not allocations) | scripts/backfill-payment-allocations.ts:145 | `main` | finance_funds | create | script; name does not match the write (unverified intent) |
| 209 | Route payouts run | core/server/utils/route-payouts.ts:394–535 | `runRoutePayouts` / `storeRoutedPayout` | stripe_payouts, payment_transactions | create, update | cron `/api/money/route-payouts/run` (vercel.json, 14:00 daily); scripts/route-payouts.ts (caller unverified) |
| 210 | Approvals settle daily re-check | core/server/api/money/approvals/settle.ts | cron GET `/api/money/approvals/settle` (vercel.json, 00:20 UTC) → `resettleCommunity` → `settleApproval` (money-approvals.ts:1630, 738) | money_approvals, payment_requests, payment_plans, fund_transfers, payment_expenses (delegated) | update, void | cron (route file verified; writes delegated, not traced line by line) |
| 211 | Reminder run (writes reminder metadata on charges) | core/server/utils/reminders.ts:1104 | `directusReminderStore` | payment_requests | update | cron `/api/reminders/run` (vercel.json, 05 each hour) |
| 212 | Bank sync run | core/server/bank/sync.ts:304, 317 | `syncConnection` | bank_transactions | create, update | cron `/api/bank/sync` (vercel.json, 11:15 daily) |
| 213 | QBO sync run | core/server/quickbooks/sync.ts (see rows 36–38, 57–60, 196) | `syncDue` / `runSyncPass` | payment_requests, payment_transactions, payment_allocations, quickbooks_holds | create, update, void | cron `/api/quickbooks/sync` (vercel.json, every 10 min) |
| 214 | Billing reband run | vercel.json: `/api/billing/reband/run` (09:30 daily) | (route file not traced) | (unverified) | (unverified) | cron |
| 215 | Demo seed writes money rows | scripts/seed-demo-billing.ts:10 | `add` (generic create helper) | (collection passed in; unverified) | create | script |

## Sites I could not classify

These write money rows, or may do so, but the collection name is not fixed in the call, or the route is a generic writer.

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| U1 | Generic item API: creates, updates or deletes any collection, including money collections | core/server/api/directus/items.post.ts:69, 76, 82, 85 | POST /api/directus/items | any (caller chooses) | create, update, delete | route; needs review: money collections are reachable here unless blocked by permissions (unverified) |
| U2 | AI action updates a due date on any collection | core/server/utils/ai-actions.ts:299 | enclosing function unverified (in ai-actions.ts) | any (`collection` arg) | update | AI action route (unverified) |
| U3 | AI action undo deletes or reverts any collection | core/server/utils/ai-actions.ts:744, 746 | undo path | any (`undo.collection`) | delete, update | route (unverified) |
| U4 | File-field write on any collection | core/server/utils/admin-file-writes.ts:96, 111 | file writer | any | update, delete | route (unverified) |
| U5 | Vendor batch update on a variable collection | core/server/utils/vendors.ts:83 | vendors batch | any (`collection` arg) | update | route (unverified) |
| U6 | Batch update helper with variable collection | core/server/utils/paid-ahead.ts:32 | `updateItemsBatch` wrapper | any (`collection` arg) | update | callers include `postOpeningBatch` (unverified for each) |
| U7 | Route files that only call helpers (no direct write found) | core/server/api/org/money/charges/index.post.ts, charges/bulk.post.ts, credits/index.post.ts, fines/index.post.ts, fines/index.post.ts (GET), refunds/index.get.ts, payments/record.post.ts, receivables/deposits/index.post.ts, receivables/statement.get.ts, money/schedules/*, money/payment-plans/*/schedule.post.ts, money/charges/[id]/move.post.ts, money/approvals/[id]/withdraw.post.ts, money/payouts/[id].get.ts (writes via itemisePayout, row 94–95), setup/* | various | various | various | routes; helper behind each not traced (unverified) |
| U8 | `payouts/[id].get.ts` is a GET that writes (via `itemisePayout`) | core/server/api/org/money/payouts/[id].get.ts → core/server/utils/payouts.ts:351, 353 | GET /api/org/money/payouts/:id | payment_transactions, stripe_payouts | update | route (verified by grep for `itemisePayout`) |
| U9 | Stripe webhook `payment_intent.succeeded` and `charge.succeeded` call helpers that write more rows | core/server/api/stripe/webhook.post.ts:494, 531, 590, 616, 1251, 1307 | webhook helpers | (delegated to allocations.ts and the ledger) | create, update | Stripe webhook |
| U10 | Stripe Connect account and external-account events | core/server/bank/stripe-events.ts:145 | (handler) | bank_accounts | update | Stripe webhook (not a money row) |

## Collections written outside these (not money)

These are written by the same code but are not money rows. Listed so the ledger writer can skip them. Some are money-adjacent and are marked "(money-adjacent)".

| Collection | Where written (file:line) | Note |
|---|---|---|
| hoa_connections | core/server/bank/sync.ts:345; core/server/bank/stripe-connect.ts:142 | bank connection settings |
| bank_accounts | core/server/bank/sync.ts:285, 340; core/server/bank/stripe-events.ts:145; core/server/api/org/past-books/accounts.post.ts:37 | (money-adjacent) bank account and balance |
| hoa_organizations | core/server/api/org/money/collection-rules.patch.ts:150; core/server/api/org/quickbooks/choices.post.ts:41 | (money-adjacent) collection rules and QBO choices |
| hoa_units | core/server/api/org/money/unit-rates.patch.ts:59 | (money-adjacent) dues rate per unit; changes future charges |
| payment_schedules | scripts/billing-worker.ts:358, 454, 505 | (money-adjacent) schedules that generate charges |
| payment_methods, billing_accounts | core/server/api/stripe/webhook.post.ts:1878–2044 | saved payment methods and subscription billing accounts |
| payment_names | core/server/utils/bank-party.ts:62; core/server/utils/vendors.ts:142, 146 | payee names |
| pay_to_accounts | core/server/utils/pay-to-write.ts:88, 99, 129 | pay-to accounts |
| payout_accounts | core/server/utils/payout-accounts.ts:108, 129, 135, 145 | payout accounts |
| pay_links | core/server/utils/pay-links.ts:425, 489, 493; scripts/billing-worker.ts:1417 | pay link open counts |
| launch_kits | core/server/utils/launch-kit.ts:321, 334, 336, 366 | launch kit records |
| quickbooks_outbox, quickbooks_links, quickbooks_customer_map, quickbooks_fund_map, quickbooks_sync_runs | core/server/quickbooks/sync.ts:245, 649 (customer/fund maps at 1008, 1029), 1348, 1290; core/server/quickbooks/push.ts:780, 965; core/server/api/org/quickbooks/funds.put.ts:91 | QBO plumbing |
| hoa_reminder_log | core/server/utils/reminders.ts:1085, 1090, 1095 | reminder log |
| payee and bank-learner memory | core/server/utils/payee-classify.ts:184, 186; core/server/utils/bank-learner.ts:101, 102 | payee memory |
| stripe event ledger | core/server/utils/stripe-event-ledger.ts:69, 102, 108, 117, 151, 173 | Stripe event receipts |
| hoa_projects_vendors | core/server/utils/vendors.ts:131 | vendor links |
| pay_links, past_* (see rows 181–190) | — | past_* rows are books data; they are listed above, not here |

## Added on review (writes through `createAs` / `createManyAs`)

The first pass grepped direct `createItem`/`updateItem` calls and missed the two wrappers in
`core/server/utils/create-as.ts`, which stamp the author (memory note "Directus user_created stamp"). These are
the money writes behind them. Found by grepping every `createAs`/`createManyAs` call and reading the collection
argument on the next lines; the enclosing function was checked by reading back from each line.

| # | Event (plain words) | File:line | Function / route | Collection(s) written | Kind | Trigger |
|---|---|---|---|---|---|---|
| 216 | Charge made by hand (one owner) | core/server/api/org/money/charges/index.post.ts:78 | POST /api/org/money/charges | payment_requests | create | route |
| 217 | Charges made in bulk (100 per call) | core/server/api/org/money/charges/bulk.post.ts:119 | POST /api/org/money/charges/bulk | payment_requests | create | route |
| 218 | Fine charged | core/server/api/org/money/fines/index.post.ts:83 | POST /api/org/money/fines | payment_requests | create | route |
| 219 | Special assessment charges made by the assessment wizard | core/server/api/org/funds/assessments/index.post.ts:103 | POST /api/org/funds/assessments | payment_requests | create | route |
| 220 | Payment plan instalment charges made when a plan is settled | core/server/utils/money-approvals.ts:1396 | `settlePlan` | payment_requests | create | route POST /api/org/money/approvals/:id/decide; cron `/api/money/approvals/settle` |
| 221 | Offline payment recorded (check, cash, money order, Zelle, ACH, wire); its allocations follow through `allocateTransaction` (record-offline.ts:391, rows 44–46) | core/server/utils/record-offline.ts:348 | `recordOffline` | payment_transactions (and payment_allocations, payment_requests via row 44–46; payment_deposits when `depositFor` makes one) | create | route POST /api/org/payments/record (record.post.ts:63); bank row "record payment" (row 151) |
| 222 | Unidentified money recorded from a bank row | core/server/utils/record-unidentified.ts:187 | `recordUnidentified` | payment_transactions | create | route POST /api/org/bank/transactions/:id/record-unidentified |
| 223 | Deposit batch opened | core/server/api/org/receivables/deposits/index.post.ts:39 | POST /api/org/receivables/deposits | payment_deposits | create | route |
| 224 | Fund transfer proposed (including loans and repayments, `is_loan`, `repays`) | core/server/api/org/funds/transfers/index.post.ts:139 | POST /api/org/funds/transfers | fund_transfers | create | route |
| 225 | Sweep transfer proposed ("I moved it") | core/server/api/org/funds/sweep/moved.post.ts:74 | POST /api/org/funds/sweep/moved | fund_transfers | create | route |
| 226 | Transfer created from a matched bank pair | core/server/api/org/bank/matches/transfer.post.ts:220 | POST /api/org/bank/matches/transfer | fund_transfers | create | route |

Row 143 is answered by 224: loans and repayments are ordinary `fund_transfers` rows created here, with `is_loan`
and `repays` set.

## Counts

- Numbered rows in the groups above: 215 (rows 1–215), plus 11 added on review (216–226). Rows U1–U10 are in "Sites I could not classify" (10 more). Total: 236.
- Cross-reference rows (200–202, 161, 191) repeat sites already listed and are not extra writes.
