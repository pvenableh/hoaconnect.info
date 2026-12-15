# Inventory: every screen that saves

The list behind `docs/spec-saving-state.md`, taken 2026-12-15. "Before" is how each screen worked
that day; numbers in brackets are lines in that older file.

| Word | Means |
|---|---|
| `blank` | the screen went to a spinner or emptied while saving or rereading |
| `jump` | the page moved, or showed the old value for a moment |
| `double` | a second press could write twice |
| `label` | no word said it was saving, or the wrong button said so |
| `lost` | what the person typed or picked was thrown away when the save failed |
| `open` | the fields could still be changed during the save |
| `close` | the sheet could be dismissed during the save |
| `none` | nothing showed that a save was running |
| `ok` | nothing wrong |

## Payments

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Payment/AutopayAddMethod.vue | Saves a bank or card (Stripe confirmSetup, then our POST) | `busy`, guarded; "Saving..." | `open` Stripe fields; if our POST (58) fails after Stripe succeeded, the retry confirms an already confirmed setup | moved + fixed: a retry does not confirm a done Stripe setup again (no test) |
| components/Payment/AutopayCard.vue | Turn off autopay (DELETE after a 6 s undo) | Optimistic `off` ref plus timer; no busy | `none` by design (undo); says "Autopay is off" before the answer, failure toasts later; a failed reread (24) hides the card | not moved: turns off at once with a 6 s Undo; there is no wait to show |
| components/Payment/AutopaySheet.vue | Turn on or change autopay | `busy` inside `canSave`; "Turning On..." | `open` method, scope, limit (the agreement text follows them); `close` | moved |
| components/Payment/ChargeCorrectionSheet.vue | Edit a charge, ask to waive, ask to move | Shared `waivingId`; submit disabled + spinner, label stays | `jump` from ChargePanel the charge is a fresh object after the refresh inside the save, so the watcher (48-67) re-seeds the form (reason and amount empty) just before it closes; any other refresh while typing wipes it too; `open`; `close` | moved + fixed: a reread of the same charge no longer empties the form |
| components/Payment/ChargeForm.vue | One charge, or charges for several homes (preview, then post) | `saving`/`previewing`; submit disabled + spinner, label stays | `jump` editing while the preview loads: the watcher clears the preview (145), then the old answer lands (169), so the count and total confirmed are the old ones while the post sends the new form; `open`; `close` (host sheet, admin/payments/index 692); Cancel (429) resets mid-save; single charge has no client key | moved + fixed: a preview for a form that has since changed is dropped |
| components/Payment/CollectionRulesPresetSheet.vue | Florida collection rules | `saving`, guarded; inputs disabled; "Applying..." | `close`; otherwise `ok` (already freezes) | moved |
| components/Payment/CreditSheet.vue | Ask for a credit | `saving`, guarded, client key; spinner, label stays; persistent, Cancel disabled | `open` | moved (by the coordinator) |
| components/Payment/DeskAskSheet.vue | Ask to waive or move from the desk | `saving`, guarded; spinner, label stays; persistent, Cancel disabled | `open` | moved |
| components/Payment/DeskStatementSheet.vue | Emails statements, in batches | `busy`, guarded; spinner; progress line over 50 | `close` it says "Keep this open" but can be closed; reopening makes a new requestKey (34) that the running loop picks up (73), so a later Send can email the same households again; `open` dates are read per batch, so later batches can get other dates | moved + fixed: the sheet holds while statements send, so one send keeps one key and one date range |
| components/Payment/EarlierHistory.vue | Note to the board with a photo | `sending`, guarded; button disabled, label stays | `open`; `close`; a failed reread hides the section | moved |
| components/Payment/FineSheet.vue | A fine | `saving`, guarded, client key; spinner, label stays; persistent, Cancel disabled | `open` | moved |
| components/Payment/HouseholdPayLink.vue | Copy (makes) or revoke a pay link | `busy`, guarded; menu trigger disabled | `ok`; no saving words; a failed reread (30) hides the block | moved |
| components/Payment/Methods.vue | Takes the payment (saved method, new method, wallet) | `paying` / StripeCard `submitting` / `busy` (pricing), reported up as `foot`; "Processing Payment..." | `lost` a bill, month or amount changed while paying reprices and nulls `quote` (314); handleSuccess then reads `quote.value!` (581) and throws, so a payment that went through shows an error or the Pay form; `double` that leaves Pay live for money already taken; `open` bills, amount, method | moved + fixed: bills, amount and method hold while a payment is processing; the success step uses the price it was paid at |
| components/Payment/OpeningBalancesSheet.vue | Opening balances to the board | `busy`, guarded, client key + fingerprint; spinner, label stays | `open` the pasted list and import switch (an edit mid-send re-previews); `close` | moved |
| components/Payment/PayLinkAutopay.vue | Asks for an account from a pay link | `busy`, guarded; button disabled | `lost` the failure text replaces the button (34-35): "Try again in a few minutes" with nothing to press | moved + fixed: a failure is said over the button, which stays |
| components/Payment/PayLinkPage.vue | Emails a new link; holds the link Pay button | `resending`, guarded; button disabled; Pay says "Paying…" | `lost` same: a failed resend replaces the button with words (287-288) | moved + fixed: a failed resend is said over the button, which stays |
| components/Payment/PlanAskSheet.vue | Ask for a payment plan, withdraw it | `busy` in `canSend`; "Sending…"; `:persistent="busy"` | `open` count, date, autopay, note; `close` by Done during a withdraw; the footer has no words for Withdraw | moved |
| components/Payment/PlanCard.vue | Withdraw, ask to end, autopay switch | `busy`, guarded; controls disabled, label stays | `blank` on the owner's Payments page `changed` refreshes the statement and v-if="pending" (pages/[slug]/payments/index 336) swaps the whole page for skeletons; the card comes back collapsed; `open` reason; End uses a new client key each press (81), so a retry after a timeout is a new ask | moved + fixed: a retried End is the same ask; the page blank is fixed in pages/[slug]/payments/index.vue |
| components/Payment/RefundSheet.vue | Ask for a refund | `saving`, guarded, client key; spinner, label stays; persistent, Cancel disabled | `open` lines, amounts, reason | moved (by the coordinator) |
| components/Payment/RemindSheet.vue | Emails reminders | `busy`, guarded; spinner, label stays | `open` note; `close` | moved |
| components/Payment/SavedMethodsSheet.vue | Removes a saved method | `removing` holds one id; that row's menu disabled | `close`; no words; removing a second row re-enables the first while it is still going | moved |
| components/Payment/StripeCard.vue | Confirms the payment with Stripe | `isSubmitting`, guarded; "Processing Payment..." | `open` Stripe fields; a field error event mid-submit clears `isSubmitting` (229) | moved |
| components/Payment/WalletButtons.vue | Apple Pay / Google Pay payment | No state of its own; the wallet's sheet covers the page | `none`; `busy` is pricing only, and after the wallet sheet closes nothing says it is working | moved |
| components/Payment/WillPost.vue | Skip a fee or interest line | `skipping` key, guarded; that Skip disabled | `double` `skipping` is cleared (81) before the reread (82), so the skipped line is back with a live Skip until the list lands; other rows' Skip look live but do nothing | moved + fixed: Skip is held until the list has been read again |

## Home

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Home/ApproveSheet.vue | Approve or decline a money approval | `useApprovalDecide` busy id + `choice`; pressed button only says Saving…; `:persistent="working"` | `open` note field; otherwise `ok` | moved (by the coordinator) |
| components/Home/Page.vue | Assistant proposals (approve, reject, undo, edit), tile prefs, one-time hint | `stackApi.busyId` passed to the row | `lost` approve/reject/undo throw and nobody catches (194-197), so a failure is silent; propose's `proposeError` is never shown here (209); `close` Review sheet (453) | moved + fixed: a proposal that fails says so (approve, reject, undo, edit, propose) |
| components/Home/PaySheet.vue | Holds the Pay button for PaymentMethods | `foot` from the child: disabled, "Processing Payment..." | `double` the payer radios (202) and Pay Off the Plan (231) stay live while paying; either changes the child's key (132, 144), remounts it and drops the result, so Pay is offered again; `close` | moved + fixed: payer and Pay Off the Plan hold while a payment is processing |
| components/Home/PaymentsLaunch.vue | Go-live step marks and undo | `busy`, guarded; buttons disabled, label stays; `:persistent="busy"` | `open` date and note; `close` by Cancel only (193, not disabled) | moved |
| components/Home/Rsvp.vue | RSVP answer | `busy`, guarded; all three buttons disabled | `ok`; no saving words | moved |
| components/Home/SetupChecklist.vue | Go live | `busy`, guarded; button disabled with a spinner | `ok` | moved |
| components/Home/SignSheet.vue | Form signature | `busy` inside `canSign`; "Signing…"; always persistent | `open` name and agree box; `close` by Cancel only (71) | moved |

## Dues

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Dues/RecurringList.vue | Pause, resume, end, cancel dues (PATCH schedule) | `busy` ref disables menu items, record-sheet buttons and Save; no label change | `blank` every verb emits `changed` (89); the parent's refresh sets `loading`, so the whole table becomes skeletons; `open` end date; `close` both sheets (180, 198); no saving words | moved + fixed: the table keeps its rows while it is read again after a pause, end or cancel |
| components/Dues/UnitRate.vue | One home's monthly dues | `busy`, guarded; Save disabled, label stays "Save" | `blank` load() nulls `data` (20) after the save (47): the whole section (v-if="data") and its sheet vanish, then redraw; a failed reread leaves them gone; `open`; `close` | moved + fixed: the Dues section stays after Save, also when the reread fails |
| components/Dues/Wizard.vue | Homes' rates (step 1 Next), the new dues, or an edit (several PATCHes in a row) | `busy` shared by rates, preview and submit; Back/Next disabled, label stays | `open` all fields; `close`; an edit that fails part way (315-336) keeps the earlier PATCHes | moved |

## Pages

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| pages/[slug]/admin/payments/index.vue | Mark Paid, Withdraw on a charge row | `markingId`/`waivingId` from useChargesResource; row button disabled + spinner | `blank` the refresh sets `charges.pending` and `:loading` (429), so the whole table turns to skeletons after each Mark Paid, Withdraw, correction or new charge | moved + fixed: the charges table keeps its rows (components/App/ResourceIndex.vue) and so does the glance; a refused Withdraw keeps the typed reason (useChargesResource) |
| pages/[slug]/admin/payments/launch.vue | Makes the kit, saves the letter words, emails a preview, sends | One `busy` for all; buttons disabled, no label | `lost` every action refreshes (67) and the watcher copies the saved words over the fields (52): unsaved letter text is wiped by Email Me This Preview or Send, as is anything typed during Save; `blank` the open preview closes (the same refresh), and a failed reread replaces the page with an error (178); `open` | moved + fixed: unsaved letter words and the open preview survive Email Me This Preview and Send |
| pages/approve/[token].vue | Public milestone approval | `submitting`, guarded; both buttons disabled | `label` Approve says "Saving…" when Send back was pressed (122); `open` name and note | moved + fixed: only the pressed answer says it is saving |

`close` note: AppBottomSheet already holds itself while `data-saving-active` is set by useSaving (175, 183), so moving to useSaving fixes the gesture/Escape/✕ closes. Cancel and Done buttons set `open` directly and need their own disable.

Not a save: components/Home/NeedCard.vue, components/Home/TileRow.vue, components/Payment/AccountLedger.vue, components/Payment/BooksCheck.vue, components/Payment/CollectionsDesk.vue, components/Payment/FinancialsReport.vue, components/Payment/RequestFines.vue, components/Payment/StatementSheet.vue, pages/[slug]/approvals.vue, pages/[slug]/payments/account.vue, pages/[slug]/payments/index.vue, pages/ops/payments.vue

(Several of these host a saving child. pages/[slug]/payments/index.vue:336 causes PlanCard's `blank` and needs the fix there.)

## Bank

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Bank/BankDepositSeen.vue | Matches a bank row to a deposit | `busy` ref, guarded; button disabled, no word | `ok`; button live again before the parent's reread (32), so a second press can send it again in that gap | moved; waits for the reread (`reread` prop) |
| components/Bank/BankFeed.vue | Row actions: ignore/put back, undo match, unpair, set/clear party | No state: menu item or suggestion button, then toast | `none`, `double` (115, 125, 143, 181: no guard, suggestion button 314 stays live), `blank` (218: `v-if="pending"` swaps the whole page for a spinner on every `changed()`), `jump` (110: feed goes back to page 1, Show More rows gone) | moved + fixed: no blank page, row actions sent once, Show More rows kept (up to 200) |
| components/Bank/BankMatches.vue | Confirm transfer pair, match deposit, link expense; transfer-kind sheet | `busy` key, guarded; every button disabled, no word | `lost` (80-84: `act` swallows the error, `asking = null` closes the sheet on failure), `blank` (99: list becomes a spinner; then BankFeed 218 blanks the page), `open`, `close` (155) | moved + fixed: the sheet stays open on a refusal; no blank list |
| components/Bank/BankSettings.vue | Connect, re-link, sync, disconnect a bank; per-account fund and three switches; link uploaded statements | `connecting`, `busy` id, `rowBusy` id; controls disabled | `blank` (244: page is a spinner during every reread, so after each switch), `jump` (340-348: controlled switches stay on the old value until the reread), `none` (86 and 121: after Plaid closes, the save runs with nothing shown and Connect is live) | moved + fixed: switches show the new side at once, no blank page, Connect held while the bank saves |
| components/Bank/PartySheet.vue | Unit or vendor of a bank row | `busy`, guarded; disabled, Saving… | `open`, `close` (54) | moved |
| components/Bank/PaymentNameSheet.vue | Adds/changes/ends a payment name | `busy` in `canSave`; disabled, Saving… | `open`, `close` (91) | moved |
| components/Bank/PaymentNames.vue | Put Back (reopen a name); hosts the sheet | Put Back has no state | `none`, `double` (43, 108); `blank`, small (64: adding the FIRST name removes the section, with the open sheet in it, during the reread) | moved + fixed: Put Back sent once; section stays on the first name |
| components/Bank/PayoutMatch.vue | Confirms which bank row is a payout | `busy`, guarded; disabled, no word | `jump`/`lost` (15 + 29: the reread runs on failure too and resets the pick to the first candidate; also resets picks on other payouts), `open` (42) | moved + fixed: the pick survives a refusal and the reread |
| pages/bank/oauth.vue | Finishes a bank connection after the bank's redirect | `state` working/failed; spinner page | `ok` | not moved: no form, the page itself is the working/failed state |

## Billing

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/BillingAccount/Subscribe.vue | Stripe subscription (created on mount), then card confirm | `isSubmitting`, guarded; disabled, Processing… | `lost` (62-72: a status other than succeeded/processing shows nothing); opening the form already creates and stores the subscription (88), so leaving before paying and coming back gets a 409; `open` (Stripe's own fields) | moved + fixed: says so when Stripe gives no yes and no error (subscription made on open: left, server) |
| pages/billing/[accountId].vue | Seats sync, portal, add property, detach | One `busy` for all; buttons disabled, no word | `blank` (213: whole page is Loading… on every reread), `open` (281-299) and Cancel live (304) | moved + fixed: no blank page on a reread |
| pages/settings/subscription.vue | Starts the subscription, opens the billing portal | `isProcessing`, guarded; portal has no state | `none` and `double` for Manage Billing (156, 230; harmless, opens the portal), `open` (271 + 144: switching Monthly/Annual mid-request mislabels the checkout), `close` (344: checkout dialog closes during payment) | moved; Manage Billing sent once; plan name taken when pressed |

## Expenses

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Expenses/PaySheet.vue | Records an expense as paid | `saving` in `canSave`; disabled + spinner | `open`, `close` (60) | moved |
| pages/[slug]/admin/expenses/index.vue | Expense create/edit/submit, receipt; row submit, void, delete | `saving`; `busy` row id | `label` (531: Submit for Approval spins when Save Draft was pressed), `close` + `open` (443, 527: body and target are read AFTER the receipt upload, 109-139, so cancelling and opening another expense mid-upload saves to that one), `double`, partial (110-112: a retry uploads the receipt again), `lost`, small (185: void reason gone if it fails), `blank` (349: table turns to skeleton rows on reread) | moved + fixed: saves the expense it was pressed on; one upload per receipt; right button label; void reason kept |

## Finance and reports

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Finance/ApprovalCarryOut.vue | Retries a failed refund/credit | `busy`, guarded; disabled + spinner | `ok`; live again before the reread (30), server keeps it single | moved |
| components/Finance/ApprovalPlan.vue | Changes an asked payment plan | `busy`, guarded; both buttons disabled, label stays Change | `open` | moved |
| components/Finance/LevelPicker.vue | The finance level | `saving`, guarded; both disabled + spinner | `open` (106: level can be switched mid-save; the toast at 91 then names the wrong level) | moved; the toast names the level that was sent |
| components/Finance/ReportUploadSheet.vue | Uploads a report PDF, draft or published | `saving` "draft"/"publish", guarded; spinner on the pressed one | `open`, `close` (105; the inline error is then never seen) | moved |
| components/pages/FinancialReportsPage.vue | Publish, withdraw, delete a report | `busy` id; menu items disabled, inline row error | `lost`, small (96-105: withdraw reason is gone if it fails) | moved + fixed: a refused withdraw keeps the reason |

## Funds

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Funds/AssessmentWizard.vue | Publishes a special assessment (preview steps first) | `busy`; buttons disabled, no word; no `<form>` | `open`, `close` (sheet is in SettingsFundsPage:193; inline error then unseen) | moved |
| components/Funds/FundSheet.vue | Opens/edits a fund | `saving`, guarded; disabled + spinner | `open`, `close` (113, inline error unseen) | moved |
| components/Funds/FundTransfers.vue | Propose, record as moved, withdraw | `proposing`, `doneBusy`, `rowBusy`; disabled, no word | `open`, `close` (206, 244, inline errors unseen) | moved |
| components/Funds/PayoutMap.vue | Fund-to-account map, default, remove, add account | `busy` id, `adding`; choice held in `choosing` (good) | `lost` (149-161: add fails after the bank form has wiped the numbers), `double` (137, 262: Send With Operating has no guard and isn't disabled; repeats are harmless), `close`, `open` (277) | moved + fixed: numbers kept through a failed add (by the parent, 653583d4) |
| components/Funds/PayoutMapBankForm.vue | Makes the Stripe bank token, parent saves it | `working` + `busy` prop in `ready`; disabled, Adding… | `blank` (54: routing and both account numbers empty while the save runs), `lost` (the same, when it fails), `open` | moved + fixed: numbers stay while it saves (by the parent, 653583d4) |
| components/Funds/SweepCard.vue | Records a sweep move | `busy` key, guarded; disabled, no word | `ok` | moved |

## Management

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Management/TransitionWizard.vue | Executes a management handover | `executing`; button disabled + spinner, no guard in the function | `open` (490 checkbox and 501 Back stay live; the checkbox re-plans and replaces the card mid-save). Also: if a re-plan fails, the old plan stays with its button live while the new choices would be sent (136, 173) | moved (stale plan after a failed re-plan: left) |

## Opening

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Opening/AdjustmentSheet.vue | Asks the board for an opening adjustment; uploads a file | `busy` shared by upload and ask, guarded | `label` (179: Ask the Board spins during the file upload), `open`, `close` (118) | moved; upload and Ask each have their own word |
| components/Opening/BroughtForwardSheet.vue | Asks to bring a balance forward; uploads a file | As above | `label` (172), `open`, `close` (112) | moved; upload and Ask each have their own word |
| components/Opening/PaidAhead.vue | Hold notices switch, withdraw a list | `busy` id; disabled | `jump` (103: controlled switch shows the old value until the parent's reread, which outlasts `busy`); Withdraw live again before the reread (56) | moved + fixed: the hold switch keeps its new side until the reread (`reread` prop) |
| components/Opening/PaidAheadSheet.vue | Asks for paid-ahead credits; uploads a file | As AdjustmentSheet | `label` (202), `open`, `close` (131) | moved; upload and Ask each have their own word |
| components/Opening/Record.vue | Withdraws an adjustment | `withdrawing` id; disabled, no word | `ok`; live again before the reread (36) | moved; waits for the reread (`reread` prop) |
| components/Opening/Setup.vue | Opening draft, opens the books, uploads statements | `busy` "save"/"open"/"upload", guarded; spinner on the pressed one | `open` | moved |

## QuickBooks

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/QuickBooks/CustomerMatching.vue | Confirms/ignores customer matches | `busy` key, guarded; all disabled, no word | `blank` (82: list is a spinner; then QuickBooksSettings 161 unmounts the tab), `lost` on success (34, 44: unit/member picks on OTHER rows and the notice go with the unmount), `open` (129, 136) | moved + fixed: picks on other rows and the notice stay |
| components/QuickBooks/FundMapping.vue | Fund and charge-type mapping | `saving`, guarded; selects frozen, disabled + spinner | `blank` (82: form is a spinner during the reread, then QuickBooksSettings 161 unmounts it; "Saved." at 69 is lost) | moved + fixed: the form stays and "Saved." is readable |
| components/QuickBooks/QuickBooksSettings.vue | Connect, sync, disconnect | `connecting`, `syncing`, `disconnecting`; disabled + spinner | `blank` (161: whole page, including the open tab, on every reread) | moved + fixed: no blank page on a reread |

## Receivables

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Receivables/CloseDepositSheet.vue | Closes a deposit | `saving`, guarded; disabled + spinner | `open`, `close` (66, inline error unseen) | moved |
| components/Receivables/DepositsTab.vue | Voids an empty deposit | `busy` id; menu item disabled | `blank` (74: list is a spinner on every reread) | moved + fixed: no blank list |
| components/Receivables/PaymentsTab.vue | Edits a payment's reference (prompt) | No state | `none`, `lost` (79-88: prompt closes first, typed text gone if it fails), `double` (153), `jump` (53: reread drops the Show More rows) | moved + fixed: a refused reference keeps the text; Show More rows kept (up to 200) |
| components/Receivables/ReceiveTab.vue | Opens a deposit | `opening`, guarded; disabled + spinner | `blank` (80: whole tab is a spinner during the reread) | moved + fixed: no blank tab |
| components/Receivables/RecordPaymentSheet.vue | Records or assigns a payment | `saving` in `canSave`; disabled + spinner | `open` (amount, split and payer editable), `close` (360, inline error unseen) | moved |
| components/Receivables/ReversePaymentSheet.vue | Reverses a payment | `saving`, guarded; disabled + spinner | `open`, `close` (80, inline error unseen) | moved |

Not a save: components/Expenses/RecordSheet.vue, components/Expenses/RowMore.vue, components/Finance/ApprovalsReview.vue, components/Funds/TransferKindChoice.vue, components/Law/PresetSuggestion.vue (a silent background "seen" stamp), components/Receivables/StatementsTab.vue, components/pages/CommunityLedgerPage.vue

## People and responsibilities

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Delegation/HelperAreaSwitches.vue | One helper-area grant per switch | `saving` = area key; all switches disabled; POST, then `refresh()` | `none` switch does not move or say anything until POST + reread end; no guard in `toggle`, but switches are disabled | moved |
| components/Responsibilities/HolderCorrectForm.vue | Corrects a holder row | `saving` + guard; button disabled, no label; `correct()` answers true/false and is respected | `open`; `close`; no label | moved |
| components/Responsibilities/HolderForm.vue | Hand over / add holder | `saving` in `canSave` (guard + disabled), no label | `open`; `close`; no label | moved |
| components/Responsibilities/JobForm.vue | Adds / edits a job | `saving` in `canSave` (guard + disabled), no label | `open`; `close`; no label | moved |
| components/Responsibilities/VisibilityMenu.vue | Publish and show-unassigned switches | `busy` + guard; both switches disabled | `none` the switch stays put until write + reread end | moved |
| components/Restrictions/PauseForm.vue | Pause a member's posting (parent's `save`) | `saving` in `canSave`; button disabled, no label | `open`; Cancel live while saving; no label | moved |
| components/Restrictions/PostingPause.vue | Posts the pause; Lift | pause has no state of its own; `lifting` + guard for Lift, no label | `jump` (60-61) form closes before `refresh()`, so a live "Pause posting" button shows as if nothing happened; a failed reread makes the section vanish (`catch(() => null)`) | moved + fixed: the form waits for the reread |

## Operator

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Ops/ActionDialog.vue | Any operator action (POST `endpoint`) | `busy`; button + reason disabled, spinner "Working…"; requestId stops a double run | `open` slot fields stay live (reason alone is frozen); `close` closed while running, parents unmount it (`v-if="actionProps"`), so `done` never fires and the page is not reread | moved |
| pages/ops/communities/[id].vue | Operator actions through OpsActionDialog / refund dialog | ActionDialog's `busy` | `open` slot fields (band, contact, trial date); `close` mid-run means no reread (see ActionDialog) | not moved: nothing to edit, it saves through Ops/ActionDialog, which moved |
| pages/ops/index.vue | Discount codes through OpsActionDialog | ActionDialog's `busy` | `open` all the code's fields; `close` mid-run means the new code does not show | not moved: nothing to edit, it saves through Ops/ActionDialog, which moved |

## Setup

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/OrganizationSetupForm.vue | New org, then Stripe subscription | `loading`; Continue disabled, "Setting up..."; Back disabled | `open`; `ok` otherwise (the new org's id is kept, so a retry makes no second one; Back is blocked once it exists); promo Apply has its own `promoChecking` | moved |
| components/Setup/HomeImportHistory.vue | Undo / finish an import | `busy` = id + guard; all buttons disabled | `none` no label or spinner; otherwise `ok` | moved |
| components/Setup/HomeImportSheet.vue | Homes and owners import | `busy` + guard; "Importing…"; clientKey | `open` ticks and Change Columns live while importing (288); `close` a refusal after closing is only in the closed sheet; a reopened sheet is closed by the old import's success (207) | moved |

## Past Years

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/PastBooks/Compare.vue | Old records text for a year (PUT), Remove | `saving`; Compare button disabled, no label | `open`; `jump` (55-57) editor closes before the parent rereads, so "No old records yet" or the old comparison shows; `double` Remove (60,151) has no guard and no disabled; `none` on Remove | moved + fixed: waits for the reread before closing; Remove is guarded |
| components/PastBooks/Helpers.vue | Grant, renew, take back, managers switch | one `saving` for all; guards; buttons disabled, no label | `open`; `close` a refusal after closing is only in the closed sheet (87); no "Saving…" on any button. Switch is optimistic and reverts: fine | moved |
| components/PastBooks/IntoBooks.vue | Adjustment / brought forward / paid ahead asks; Withdraw | `busy` + guard, spinner, clientKey; Withdraw has nothing | `open`; `close` refusal only shown inside the closed sheet (85); `double` Withdraw (92,155) no guard; `none` on Withdraw | moved + fixed: Withdraw is guarded |
| components/PastBooks/LineEditor.vue | Emits lines; Worksheet saves | `saving` prop; guard in `submit`; Save/Clear disabled, no label | `open`; `close` Cancel/Escape/sheet dismiss work while saving, and typed lines go if it is then refused; no label | moved |
| components/PastBooks/Owners.vue | Share/unshare, owned-before, answer a note, remove a load | `busy` + guard for share and owned-before; answer and remove have nothing | `lost` (137-155) the answer is typed in a prompt that closes before the POST; a failure leaves only a toast and the text is gone; `double` Remove/Answer no guard; `none` on those two | moved + fixed: a refused answer is kept; Remove is guarded |
| components/PastBooks/Rates.vue | The whole list of past rates (PUT) | `saving`; Save/Remove disabled, no label | `open`; `close` (success also sets `editing = null`, closing a rate opened meanwhile); `double` (143) no guard, and cmd+Enter gets through because the footer button is `type="button"` (same list is PUT twice) | moved + fixed: a rate is sent once |
| components/PastBooks/ReferenceSheet.vue | Earlier records (dry run, then load) | `busy` + guard; buttons disabled, no label | `open` editing the text mid-load clears `checked` (39); `close` refusal only in the closed sheet | moved |
| components/PastBooks/Review.vue | Emits accept; Worksheet saves | `saving` prop; Accept/Edit/Reject disabled, no label | `open` ticks; `close` Put Away works while saving | moved |
| components/PastBooks/Row.vue | Emits confirm; Worksheet saves | `saving` prop; every row's Confirm disabled, no label | `none` nothing says which row is saving | moved |
| components/PastBooks/RowNotes.vue | A note on a row | `saving` + guard; Add Note disabled, no label | `open` text typed while it saves is wiped by `text = ""` (28) | moved |
| components/PastBooks/StatementAccounts.vue | Add account; remove a statement | `saving` + guard, button disabled, no label; Remove has nothing | `open`; `close` refusal only in the closed sheet; `double` Remove (53,100) no guard; `none` on Remove | moved + fixed: Remove is guarded |
| components/PastBooks/Summary.vue | First-day fund balances | `savingFunds`; Save disabled, no label | `open`; `jump` (53-54) editor closes before the reread, so the old fund figures show; Cancel live while saving | moved + fixed: waits for the reread before closing |
| components/PastBooks/UploadSheet.vue | Statement import | `importing` + guard, spinner, clientKey; `busy` for reads | `open` account, file and ticks stay live and call `restart()`; `close` refusal only in the closed sheet; a reopened sheet is closed by the old import's success (287) | moved |
| components/PastBooks/Worksheet.vue | Row lines, bulk label, split, review accept, confirm, clear | one `saving` + guard in `send`/`clear`, passed to children | `lost` (504) after a save `openId = null` closes whatever row is open by then, dropping what was typed there; `lost` (520) Confirm on a row closes the open editor before the answer, even if it is refused; `open`; split Cancel and bulk ticks live while saving; `close` via LineEditor | moved + fixed: a save no longer closes another row's editor; a refused Confirm keeps it open |
| components/PastBooks/YearClose.vue | Close / reopen a year | `busy` + guard; button disabled, no label | `lost` (40-56) the reopen reason is typed in a prompt that closes before the POST; a failure loses it; `jump` (29-30) "closed" toast shows while the button still says Close Year until the parent rereads, and it is live | moved + fixed: a refused reason is kept; waits for the reread |

## Settings

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/PropertyManagement/PresetSheet.vue | Emits a preset; page saves | `busy` prop; "Applying…" | `open` choices; `close`; `lost` sheet closes on failure (the page does it, see SettingsPropertyManagementPage) | moved + fixed: stays open when refused |
| components/PropertyManagement/RoutingSheet.vue | Emits routing map; page saves | `busy` prop; "Saving…" | `open`; `close` | moved |
| components/Settings/AiAccess.vue | Audience chips, monthly limit, improve switch | optimistic, PATCHes queued; no saving state | `lost` (120-125) a refused limit is replaced by the old one; `jump` (91-94) a refusal rereads while later changes are still queued, so their chips flip back though they do save; `none` Save on the limit never answers, not even on success | moved + fixed: a refused limit stays typed and Save answers; a refusal no longer flips waiting chips |
| components/Settings/BrandingSettingsForm.vue | Branding, email look, images | `isSaving`; "Saving..."; inputs frozen | `close`; `ok` otherwise (drop zones stay live) | moved |
| components/Settings/ConnectPayoutsCard.vue | Stripe Connect account + link | `isWorking`; button disabled, spinner | `double` (182-191) `finally` frees the button while the browser is still leaving for Stripe (the account call is idempotent) | moved + fixed: stays pressed until the browser leaves |
| components/Settings/EmailSenderForm.vue | Sender name, domain, from address | five refs, one per button; inputs disabled, spinners; "Saving..." for the name | `close`; `jump` (181,223) name is edited live: the row shows a cancelled or refused name as if saved, Save on the from address then sends it (296), and a late `loadStatus` overwrites what was typed; other buttons live while one runs; Remove domain asks nothing | moved + fixed: a cancelled or refused name is not shown or sent; a late read keeps typing |
| components/Settings/GoverningLaw.vue | State, kind, statute | `saving` + guard; inputs frozen; "Saving..." | `close`; `ok` otherwise | moved |
| components/Settings/ManagerChargeAsks.vue | One switch | optimistic with revert; `saving` + guard | `ok` | moved |
| components/Settings/MeetingAudienceDefault.vue | Default audience; apply to existing | `busy` + guard | `none` the control does not move and a second press is silently ignored | moved |
| components/Settings/ModulesForm.vue | One module switch per save | optimistic; `busy[key]` + guard; merges other pending switches | `jump` (88 then 30-33) the emit makes the page replace `organization`, and the prop watcher overwrites the merge: flip A then B, and B snaps back when A answers, until B's own answer | moved + fixed: a second switch no longer snaps back |
| components/Settings/OrganizationInfoForm.vue | Name, contact, address, fiscal year; two switches | `isSaving`, inputs frozen, "Saving..."; `savingSwitch` | `close`; switches do not move until the answer; one `savingSwitch` for two switches, so the second frees the first (222) | moved |
| components/Settings/PayLinksSection.vue | Pay links switch; revoke all | optimistic with revert; `busy` | `ok`; no label on Turn Off Every Link | moved |
| components/Settings/PaymentSettingsForm.vue | Instructions, fee payer, late fees | `isSaving`; inputs frozen; "Saving..." | `jump` (445-451) any new `organization` or the late `rules` answer re-seeds the form, wiping what is typed in an open sheet; `close` | moved + fixed: typed fields survive a reread |
| components/Settings/RemindersSettingsForm.vue | Reminder settings; test email | `saving`; "Saving…" + spinner; `sendingTest` | `open` hour, zone, days, subject, first sentence (81,88,123,136,140); `close` | moved |
| components/Settings/SeoSettingsForm.vue | SEO object; two switches | `isSaving`; inputs frozen; "Saving..." | `close`; switches do not move until the answer; image drop zone live | moved |
| components/Settings/SubscriptionSettingsCard.vue | Add-on switches (billing) | `addonBusy` = key; that switch disabled + spinner | switch does not move until the answer; a second add-on frees the first (193); otherwise `ok` | moved |
| components/pages/SettingsConnectionsPage.vue | Add-ons, test, pause, rename, delete a connection | `addonBusy`, `rowBusy` = one id; no label | `lost` (170-175) the new name is typed in a prompt that closes before the write; a refusal loses it; `double` Pause/Resume/Delete menu items ignore `rowBusy` (325-338); `none` for menu actions | moved + fixed: a refused rename is kept; Pause, Resume, Delete sent once |
| components/pages/SettingsDataPage.vue | Requests an export | `requesting` + guard; spinner, no label | `open` tier and include-files; otherwise `ok` | moved |
| components/pages/SettingsDomainsPage.vue | External URL, connect / verify / disconnect domain | `savingExternal`, `connecting`, `verifying`, `disconnecting`; spinner | `blank` (34, 198) every save ends in `load()`, which sets `loading` and swaps the whole page for a spinner; `lost` (47-48) connect or verify also re-seeds an unsaved external URL and mode; `open`; `close` disconnect dialog | moved + fixed: page no longer blanks; unsaved address kept |
| components/pages/SettingsFundsPage.vue | Closes a fund | `rowBusy`; menu item disabled | `none` nothing on the row while it closes; `rowBusy` is one id | moved |
| components/pages/SettingsPropertyManagementPage.vue | Vendors, manager grants, presets, invite, routing | `savingVendor`, `savingGrants[id]`, `inviting`, `savingRouting`; "Saving…"/"Sending…"; archive and delete have nothing | `lost` (292-296) Archive in the vendor sheet closes it even when refused, dropping edits; `lost` (398-402) preset sheet closes even when refused; `blank` (132, 570) vendor table becomes "Loading…" after each save, archive, delete; `double` Archive/Delete no guard; `open` vendor, invite, routing; `close` | moved + fixed: refused Archive and preset keep their sheets; vendor list stays on screen; Archive and Delete guarded |

## Support

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Support/AttachmentPicker.vue | Uploads each file as chosen | `pending` names with spinner; parent's Send blocked by `uploading` | `double` (59,71) Attach stays live and a second pick runs beside the first: both upload, not a resend; `disabled` does not stop uploads already running; otherwise `ok` | not moved: uploads each file on its own as chosen, not a save; its parents moved |
| pages/ops/support/[id].vue | Reply / note; status; priority | `busy` in `canSend`, "Sending…"; `update()` has nothing | `open` text typed while sending is wiped by `body = ""` (33), and the internal box can change mid-send (the toast reads it after); `double` + `none` status and priority (42-49) | moved + fixed: status and priority sent once and shown at once; reply frozen while sending |
| pages/support/[id].vue | A reply | `busy` in `canSend`, "Sending…" | `open` text typed while sending is wiped (30) | moved + fixed: reply frozen while sending |
| pages/support/new.vue | A new request | `busy`; "Sending…" | `open`; no guard in `send`, but the disabled submit blocks Enter | moved |

Not a save: components/PastBooks/PdfFix.vue (hands corrections to a check), pages/[slug]/responsibilities/index.vue, pages/ops/ai.vue, pages/ops/communities/index.vue, pages/ops/health.vue, pages/ops/support/index.vue, pages/support/index.vue

## Documents

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Documents/BatchDocumentUpload.vue | Many files: upload + hoa_documents + publish; new category | `isUploading` ref, progress bar, submit disabled; `creatingCategory` for the inline category | `lost` (files dropped/picked during the upload join the queue but not the running loop; on success `complete` closes the sheet and they vanish, 163 + 239), `open` (pending titles, drop zone), `close` (parents' sheets are not persistent) | moved + fixed: files added during an upload go up too; the sheet closes only when none are left |
| components/Documents/CategoryManager.vue | Document category create/update/delete, predefined set | `saving` ref, button "Saving..."; `creatingPredefined` shared by rows and Add All; delete has no state | `double` (Add All failing half way does not refresh, so a retry creates the first ones again, 241+), `label` (adding one row makes Add All say Creating..., 346), `jump` (sheet closes before the reread, row shows the old name, 133), `open`, `close`, `none` (delete) | moved + fixed: Add All that stopped half-way no longer offers the ones it made; rereads before closing |
| components/Documents/DocumentBatchEdit.vue | Title/category/date of 1..n documents | `saving` ref; button "Saving..."; category and date disabled, title not | `open` (title), `close`; also the form is seeded only after `loadCategories()`, so early typing is overwritten on open (83) | moved |
| components/Documents/DocumentCategoryView.vue | Move a document to a category (drag/select), batch delete | No state at all; select resets at once | `none`, `double` (batch Delete stays pressable while it loops, 665), `jump` (card sits in the old column until the reread, 198), `close` (delete dialog, upload sheet) | moved + fixed: Delete runs once and its dialog stays up; a moved document shows in its new folder at once |
| components/Documents/UploadOneForm.vue | One file + document + optional publish | `loading` ref (exposed to the sheet footer); button "Uploading..." | `double` (publish failing after the create says "Failed to upload document"; pressing again makes a second document, 204), `open`, `close` (phone sheet, its Cancel too) | moved + fixed: a retry publishes the stored draft instead of uploading again |
| components/Documents/WaitingOnYou.vue | Acknowledge a notice (deferred 6 s, Undo) | Optimistic: hidden at once, written after the Undo window | `lost` (a refused write is only a console.warn in useAcknowledge; the notice stays hidden as if acknowledged, 42), otherwise by design | moved + fixed: a refused acknowledgment brings the notice back and says so |
| components/pages/DocumentsPage.vue | Folder create/rename/delete, document rename/move/delete; hosts upload + batch edit | `creatingFolder` on the create sheet; nothing else | `jump` (inline rename in TreeNode closes at once, name goes back to the old one until the reread, 250/262), `lost` (rename refused: typed name gone, toast only), `none` (rename, move, delete), `open`, `close` (create folder, phone upload sheet and its Cancel) | moved + fixed: a rename shows at once and is written once; refused, the typed name comes back |
| components/pages/StorageManagerPage.vue | Upload, folder create, rename, move, delete, sharing, optimize | one `busy` ref for all; buttons disabled, no label; `optimizeBusy`, `sweepBusy` | `close` (closing the delete dialog mid-delete makes 230 throw: "Delete failed" and no reread although it was deleted), `lost` (bulk delete failing part way does not reread: deleted files stay listed, 264), `jump` (rename closes before the reread), `label` (none), `open` | moved + fixed: the delete dialog stays; a half-done bulk delete or upload rereads |
| components/storage/FilePickerDialog.vue | Uploads files, then picks them | `busy` ref; button disabled, spinner, toast progress | `lost` (one file failing part way: the ones already uploaded are not attached, 190), `double` (a drop during an upload starts another, no guard 184), `close` | moved + fixed: files that did upload are attached when one fails; a second drop is told to wait |

## Governing

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Governing/DocumentDetails.vue | Governing document details | `saving` ref, guarded; button disabled, label fixed | `jump` (watch on `props.document` re-seeds the form on ANY parent reread, e.g. saving a provision on the review page: unsaved details snap back, 51), `open`, `label` (no Saving…) | moved + fixed: a reread keeps the fields being edited |
| components/Governing/OriginalDocuments.vue | Attach / remove original file | `saving` ref, guarded, spinner; `removing` = row id | `open`, `label` (stays "Attach") | moved |
| components/Governing/StatuteFlag.vue | Flag status, counsel sign-off, suggestion edit | one `saving` ref, guarded; all buttons disabled, no label or spinner | `jump` (form closes, then card shows the old text/status until the parent's un-awaited reread, 98/134), `open`, `label` (nothing says Saving…) | moved (the old buttons still show until the parent rereads) |
| pages/[slug]/governing/review/[document].vue | Provision text/state/split/merge/order, publish, unpublish, delete | `busy` = provision id or verb through `run()`, guarded; all buttons disabled; spinner on Save Changes | `jump` (text typed in the same provision during the save is dropped after the reread, 118), `open`, `label` (state/split/merge/publish show nothing) | moved + fixed: the text is held while it saves |
| pages/[slug]/governing/upload.vue | New governing draft from a file | `saving` ref, guarded; button disabled, spinner, "Uploading part n of m" | `open` (Cancel link live), `label` | moved |

## Email

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Communications/NoticeComposer.vue | Notice email: draft, send, schedule; attachment upload | `busy` = "draft"/"send"/"schedule", guarded in each function; all buttons disabled, label on Send and Save draft only; separate `uploading` for the file row | `open`, `close` (schedule sheet), `label` (Schedule confirm never says Saving…) | moved |
| components/EmailBuilder/AiWizard.vue | Not a record: POST that spends AI credits and fills the builder | `generating` ref; textarea and buttons disabled; label Generating… | `close` (Dialog Esc/backdrop; the answer is still applied), `ok` | not moved: AI drafting |
| components/pages/EmailComposePage.vue | Email draft, send, schedule, test send, template, attachment | `emailSystem.isSending` / `isLoading` (shared flags), `testEmailSending`, `savingTemplate` | `double` (see below: phone Schedule has no guard, 1177; Send is live while its own draft save runs, 642; draft/send/schedule ignore the draft a test send already made, 595/642/775 vs 1082; a failed send retried makes another draft), `label` (test send spins the main Send button; Save Draft, Schedule never say Saving…; Save Draft stays live during a send), `open`, `close` (schedule sheet, template sheet) | moved + fixed: one email id for draft, send, schedule and test, so no duplicates |
| components/pages/EmailDetailPage.vue | Delete email; make resend/retry draft | `resending`, `retrying` guarded, button disabled; delete has no state | `double` (Delete in the dialog, 1050: second press answers "Failed to delete" after it worked), `none` (delete), `label`, `close` (dialog) | moved + fixed: Delete runs once |
| components/pages/EmailPage.vue | Delete email (dialog); phone swipes delete/unschedule with Undo | Dialog: no state; swipes: deferred queue, row hidden, restored on failure | `double` (Delete in the dialog, 589, through the whole reread), `none` (dialog), `close`; swipes `ok` | moved + fixed: Delete runs once |
| components/pages/EmailTemplatesPage.vue | Delete template | `deleting` ref; button disabled, spinner | `close` (closing the dialog mid-delete makes `toDelete.value!.id` throw at 58: error toast and the row stays although it was deleted), `label` | moved + fixed: the dialog stays until the template is gone |

## Site and pages

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/LandingBuilder/AiWizard.vue | Not a record: POST that spends AI credits and fills the builder | `generating` ref; textarea and buttons disabled | `close` (Dialog; the answer still replaces the sections), `ok` | not moved: AI drafting |
| components/LandingBuilder/GalleryEditor.vue | Uploads one gallery image (page saved later by LandingBuilderPage) | `preparing` covers the redraw only, not the upload | `lost` (no try/catch: a failed upload is silent, 23), `none` (during the upload itself), `double` (picker stays live; a second pick just adds another) | moved + fixed: a failed image upload says so |
| components/LandingBuilder/ImageField.vue | Uploads one image, emits its id | `uploading` ref; label dimmed, pointer-events-none, spinner | `ok`; Library/Remove stay live (`open`) | moved |
| components/Marketing/WaitlistForm.vue | Public waitlist signup | `submitting` ref; button disabled, "Submitting…" | `open` | moved (keeps its raw themed button) |
| components/Org/Landing/LandingInquiryForm.vue | Public inquiry | `submitting` ref; button + Cancel disabled, spinner | `open`, `close`, `label` (stays "Send inquiry") | moved |
| components/PageBuilder/SettingsSheet.vue | Cover photo (saved at once); the rest is the page's draft | `uploading` ref on the cover button only | `close`, `open` | moved (the cover button only; the rest is a draft) |
| components/pages/CommunityPageEditorPage.vue | Page body + settings, publish/unpublish, delete, cover/images | `saving` ref, guarded; Save and Publish disabled; spinner on Save | `jump` (apply(head, body) overwrites blocks and settings with the answer: anything typed during the save is gone, 291), `blank` (changed address: router.replace changes the route param, the page remounts and loads behind a spinner, 296; from reading, not run), `label` (Publish spins the Save button), `none` (Delete, also live during a save), `open` | moved + fixed: late edits are kept |
| components/pages/CommunityPagesListPage.vue | New page; list order | `creating` ref (buttons disabled, no label); order optimistic with rollback | `lost` (the title prompt closes first; on failure the title is gone, 68), `label` | moved + fixed: a refused title stays in its dialog |
| components/pages/LandingBuilderPage.vue | Landing page: hero, settings, org, amenities | `saving` ref; Save disabled + spinner, label fixed | `lost` (baseline = snapshot() AFTER the writes, 285: edits made during the save are marked saved, Save greys out, no leave warning, never written; refused amenity deletes are swallowed and forgotten, 276-283), `open`, `label`; load() spinner is first load only | moved + fixed: edits made during a save stay unsaved; a refused amenity delete says so |

## Meetings and decisions

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/pages/BoardroomPage.vue | Director plan, step decisions, live meeting verbs, minutes | `drafting`, `room.busy` (convene only), `actions.busyId`, `minutes.saving`; composables return null + an error line | `lost` (approve/reject/undo/edit throw with no catch here or in useAiActions: silent failure, 136-153; End meeting clears the room even when the server refused, useBoardroomSession.end), `blank` (Draft/Redraft/Join replace the plan by a spinner, template `v-if="drafting"`), `double` (Leave/End/Join/slide have no busy), `open` | moved + fixed: the old plan stays while drafting; a refused End or Leave keeps the room |
| components/pages/DecisionEditorPage.vue | Decision draft, options, files, cover, open, delete | `busy` = name through `run()`, guarded; buttons disabled, spinner on Save | `jump` (fill() from the reread replaces form + options: typing during the save is gone, 153/164), `open`, `close` (Open sheet), `label` (spinner only; delete/upload show nothing) | moved + fixed: held while the draft saves |
| components/pages/MeetingsAdminPage.vue | Meeting, attendees, decks, attachments; delete | `saving` ref; submit disabled + spinner; `attaching`, `removingAttachment` | `double` (new meeting created, then attendees/decks fail: `editingId` stays null, so Save again creates a second meeting, 468-501), `lost` (attendance changed on an EXISTING attendee is never sent yet toasts "Meeting updated", 482/918; a file that fails on Create is dropped and the sheet closes, 506), `close` (opening another meeting mid-save gets it closed and wiped by resetForm), `open` (Cancel and Delete too), `label`, `none` (delete) | moved + fixed: a retry edits the meeting already made; failed files stay picked; a changed attendance or role is sent (`PATCH …/attendees`) |
| components/pages/PresentationEditorPage.vue | Deck details, publish, slides, alt text, live slide, delete; order | `busy` = name through `run()`; each button checks only its own name; spinner; order optimistic with rollback | `lost` (a press while another write runs returns false with no message, 56), `open`, `close` (alt text, live sheets), `label` (spinner only) | moved + fixed: a Save during another write is no longer dropped |

## Members, units and spaces

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/pages/MembersPage.vue | Member add/edit + unit link, archive/restore, delete, board position add/delete | No state anywhere; Save plain buttons | `none`, `double` (Add Member 1339 and Save Position 1441: two presses/Enters make two records; unit link failing after the create leaves the form in Add, so Save again makes a second member, 648-661), `open`, `close` | moved + fixed: a retry edits the member already made |
| components/pages/SpaceMapEditorPage.vue | Space placements; plan image | `saving` ref, Save disabled "Saving…"; `uploading` text on the button | `lost` (uploading a plan or saving map Settings rereads the map, and `watch(data, reset)` throws away every unsaved pin, 70/233/249), `jump` (pins moved during the save snap back after its reread, 160), `open` | moved + fixed: unsaved places survive a reread |
| components/pages/SpacesRunPage.vue | Release a space, delete a map | confirm(), then no state | `none`, `double` (Release/Delete stay live; behind a confirm), `jump` (row stays as it was until the reread) | moved |
| components/pages/UnitsPage.vue | Unit add/edit/delete, voting weights | Unit form: none. Weights: `savingWeights`, guarded, spinner | `none` + `double` (Add Unit 657: two presses create the unit twice; nothing in the route refuses a repeat), `open`, `close`, `label` (weights: spinner only) | moved + fixed: Add Unit writes once |
| components/pages/UsersPage.vue | Approve/decline join request, link login, member status | `isApproving`, `isRejecting`, `isConnecting`; sheets persistent; Decline says "Declining…" | `open`, `close` (Decline's own Cancel is live), `label` (Approve: spinner only), `none` (status menu) | moved |

Not a save: components/EmailBuilder/Root.vue, components/LandingBuilder/AmenitiesEditor.vue, components/LandingBuilder/ContentEditor.vue, components/LandingBuilder/FaqEditor.vue, components/LandingBuilder/ListingsEditor.vue, components/LandingBuilder/LocationEditor.vue, components/LandingBuilder/Preview.vue, components/LandingBuilder/SiteSettingsPanel.vue, components/Marketing/Landing.vue, components/Org/Landing/LandingDrawer.vue, components/Org/PublicLanding.vue (view count ping only), components/PageBuilder/BlockCard.vue, components/PageBuilder/CompareEditor.vue, components/PageBuilder/LinksField.vue, components/pages/AdminActivityPage.vue, components/pages/AdminAiSpendPage.vue, components/pages/BuildingAccessPage.vue, components/pages/EmailActivityPage.vue, components/pages/MemberDocumentsPage.vue, pages/[slug]/governing/audit.vue, pages/[slug]/governing/index.vue, pages/[slug]/governing/search.vue

## Members

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Members/AiAccessSheet.vue | One person's AI access override | `saving` ref, guarded in `save()`; button disabled, label stays "Save" | `open`, `close`, `label` (never says Saving…) | moved |
| components/Members/BoardTermSheets.vue | End term / change office / correct term | `saving` ref inside `canSave`; button disabled, label unchanged | `open`, `close`, `label` (never says Saving…) | moved |
| components/Members/ImportSheet.vue | Sends invitations for pasted rows | `saving` ref; button disabled, "Sending…"; Back disabled | `double` (no guard in `send`; closing and reopening resets `saving` at 45, so the list can be sent again while the first send runs; no discard question in the preview step), `close` | moved + fixed: reopening can't send the list twice |
| components/Members/PendingInvites.vue | Cancel / resend an invitation | One id ref per verb; that row's button disabled with a spinner | `double` (one id only: acting on row B re-enables row A, 36-49), `label` (spinner, no words) | moved + fixed: each row holds on its own |
| components/Members/Roster.vue | Bulk invite / resend; clear a bounced or unsubscribed mark | `useMemberInvites().busy` disables the desk bar only; the phone's AppSelectionBar gets no busy; `clearEmailStatus` has no state | `lost` (selection is cleared even when the invite fails, 194-195 and 206-207: the composable swallows the error and returns 0), `double` (phone bar stays live behind its confirm; `inviteMany` has no guard), `none` (clear) | moved + fixed: selection kept when nothing went out; bar holds while it sends |

## Channels

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/channels/ChannelEditor.vue | Uploads pasted, dropped or picked files (text is saved by its parent) | `isUploading` / `preparingPhoto`; Attach disabled, "Uploading…" | `lost` (a failed upload is only logged, 414-415), `open` (Enter still submits mid-upload, 529). Has a `disabled` prop that calls setEditable: use it to freeze | moved + fixed: failed upload says so; Enter waits for an upload. Upload flag stays (allow comment: file work, not the save) |
| components/channels/ChannelMembersPanel.vue | Add / remove a member; mute | `busyUser` id and `muteBusy`; row button disabled; mute is optimistic and rolls back | `jump` (a spinner row pushes the list down at each reread, 235), `label` (nothing but a dimmed row), `double` (one id: a second row re-enables the first), `close` | moved + fixed: the list stays through a reread |
| components/channels/ChannelMessage.vue | Reply, edit, delete, hide/remove, report | Reply: no state. Edit: `savingEdit` disables Save/Cancel. Delete/moderate: own refs. Report: none | `double` (reply: Enter or the button twice posts twice, 102; edit: Enter is unguarded, 182), `lost` (a 403 on edit closes the editor and drops the text, 196; the report reason is gone if the post fails), `open`, `none` (reply) | moved + fixed: one reply for two presses; a refused report keeps its reason |
| components/channels/ChannelThread.vue | Send a message; archive, pin, delete the channel | Send: no state. Menu items disabled by `archiving` / `pinning`; `deleting` is set but not used by the template | `double` (send: Enter twice posts twice, 442), `open` + `lost` (words typed while it sends are wiped by the clear after the answer), `none` (send) | moved + fixed: one message for two presses; the box holds while it sends |
| components/channels/ChannelsList.vue | Move a channel to a folder (pin and mute via useChannelQuickActions) | `moving` ref; Cancel and Move disabled, label unchanged | `blank` (after a move the whole channel list turns into skeletons for the reread, 248 and 363), `open`, `close`, `label` | moved + fixed: the list stays through a reread |
| components/channels/CreateChannelModal.vue | Creates a channel | `isSubmitting`; fields, Cancel and submit disabled | `close` (Escape or backdrop resets the form while it saves, 88-92) | moved |
| components/channels/EntityChannel.vue | Starts a channel for a project, vendor or ticket | `starting` ref; button disabled, spinner icon | `ok` (no fields; label never changes) | moved |

## Comments

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/comments/CommentComposer.vue | Posts a comment, reply or internal note | `isSubmitting`, guarded; button disabled with a spinner | `lost` (failure is only logged, 98-99: the spinner stops and nothing is said; text is kept), `open` (words typed while it posts are cleared on success), `label` | moved + fixed: failure is said |
| components/comments/CommentItem.vue | Edit, delete, hide/unhide, report a comment | No state anywhere; calls are awaited without a catch | `lost` (report dialog closes though the report failed, 62-69; edit, delete and hide fail silently; editing a comment also deletes its attachments, useComments.ts 272), `double` (Save, Hide), `none`, `open`, `jump` (edit closes onto the old text until the realtime event reaches the thread's own copy) | moved + fixed: report dialog stays on failure; edit, delete and hide failures are said |
| components/comments/CommentThread.vue | `post()` for routed internal notes, used by the composer | No control of its own; the composer holds the state | `ok` | not moved: no control of its own; the composer holds the state |
| components/comments/ReportDialog.vue | Emits the report; CommentItem posts it | `submitting` set once, never reset; button disabled with a spinner | `close` (backdrop and Cancel live while it posts), `open`, `lost` (see CommentItem) | moved + fixed: takes the write as `send`, stays open on failure |

## Connections

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/connections/ConnectionSheet.vue | Adds a connection or replaces credentials | `busy` ref in `canSave`; "Saving…" | `lost` (credentials are wiped when the save fails, 95; the header comment says cleared once sent, so perhaps deliberate), `open` (changing provider mid-save clears them), `close` | moved + fixed: credentials kept when the server never answered; still cleared once it has |

## Ideas

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/ideas/IdeaBoard.vue | Idea status, put to a vote, link/start project, hide/unhide | `busy` key, guarded; only Link is disabled; the rest are ⋯ menu items with no sign | `lost` (a status note or hide reason typed in the prompt is gone if the save fails), `none` (menu verbs show nothing while saving), `label` | moved + fixed: a refused note or hide reason stays in the dialog |
| components/ideas/IdeaCategoriesSheet.vue | Add, rename, archive, delete, reorder categories | One `busy`; Add, sort and Bring back disabled; rename/archive/delete are not | `jump` (a failed reorder leaves the unsaved order on screen, 96-100), `double` (archive: no guard in `run`, not disabled), `open`, `close`, `label` | moved + fixed: a refused order goes back; archive can't run twice |
| components/ideas/IdeaForm.vue | Creates/edits an idea, then uploads its photos | `saving` in `canSave`; "Saving…" | `lost` (a photo that fails is named in a toast, then the sheet closes without it; by design per the header), `open`, `close` | moved |
| components/ideas/IdeaReportSheet.vue | Reports an idea | `saving`, guarded; button disabled, label unchanged | `open`, `close`, `label` | moved |
| components/ideas/IdeaReportsSection.vue | Dismiss a report / hide the idea | `busyId`; that row's buttons disabled | `blank` (`load()` after the save: the list becomes a spinner, and the board's strip disappears and comes back, 41, 139, 178), `lost` (typed reason gone on failure), `label` | moved + fixed: list stays through a reread; a refused note stays in the dialog |
| components/ideas/IdeaSupportButton.vue | Give / withdraw support | `busy`, guarded; button disabled; count comes from the answer | `ok` | moved |

## Polls

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/polls/PollCard.vue | Vote; close / reopen a poll | Vote: `busy`, guarded, options disabled. Close/Reopen: nothing | `lost` (close/reopen failure is silent: no catch, 106-113), `double` (close/reopen), `none` (close/reopen), `label` | moved + fixed: close and reopen hold, and say when they fail |
| components/polls/PollForm.vue | Creates a poll (no importer found in app/) | `submitting`, guarded; button disabled with a spinner | `lost` (failure only logged, 49-50; fields kept), `open`, `label` | moved + fixed: failure is said |

## Projects

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/projects/ProjectForm.vue | Creates / edits a project | `saving`, guarded; spinner, label unchanged; the composable toasts | `open`, `close` (the host sheet isn't persistent), `label`. The edit page goes to a full spinner after the sheet closes | moved |
| components/projects/ProjectGantt.vue | Add milestone, reschedule, approval, spawn project, done, remove | Only the confirm modal has `rescheduling` ("Applying…"); everything else has no state | `blank` (`load()` swaps the timeline for a spinner, then `changed` makes the project page do the same and remounts this component), `lost` (the approval link never stays on screen, 309-312), `double` (Add, Spawn, Request approval, Approve), `jump` (a dragged bar snaps back to the old dates until the answer, 250-252), `none`, `open`, `close` (modal backdrop) | moved + fixed: no double add or approval; timeline stays; dragged bar stays, goes back if refused; typed notes kept |
| components/projects/TaskList.vue | Add task / subtask; check done | No state; the title is cleared before the write | `lost` (title cleared before the create: a failed add loses it, 65 and 76), `blank` (the list becomes a spinner after every add and check, 50), `jump` (a failed check stays checked, 84-91), `none`. Unverified: Escape in the subtask box may still add it through `@blur` | moved + fixed: a refused add keeps its title; a refused tick goes back; list stays |
| components/projects/VendorChips.vue | Sets a project's vendors | One `saving` for all; Add and ✕ disabled, label unchanged | `blank` (`changed` refreshes the project page, which becomes a spinner), `open`, `label` | moved (the page's spinner is cured in projects/[id], g6) |

## Requests

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/requests/RequestBoard.vue | Moves a request between columns (drag or select) | `busy`; drag and select disabled | `jump` (the card goes back to its old column until the write and reread finish), `label` (nothing on the card) | moved + fixed: the card stands in its new column while it saves |
| components/requests/RequestDetail.vue | Status, details, assign, close, channel, task, promote | One ref per verb; the details sheet is `:persistent` with a spinner; status and assign sheets close before the answer | `lost` (manage page: a failed details save still closes the sheet and toasts "Details saved", 163-165 and 201-206; on the admin page a failed status change says nothing, 147), `blank` (`updated` refreshes the page, whose `v-if="pending"` unmounts this component, with any half-written reply), `open`, `none` (assign), `label` | moved + fixed: failed details save keeps the sheet; failed status is said; host pages no longer blank |
| components/requests/RequestForm.vue | Files a request | `isSubmitting`, guarded; button disabled with a spinner | `lost` (failure only logged, 74-75; fields kept), `open`, `close` (host sheet), `label` | moved + fixed: failure is said |
| components/requests/RequestQueue.vue | Assign and close, one or many | Optimistic with Undo for one; bulk has no state; the assign sheet closes before the answer | `lost` (the selection is cleared even when an assign or close failed, 123 and 154), `blank` (manage/inquiries passes `loading` on every refresh; the admin page guards it), `none` (assign, bulk) | moved + fixed: selection kept when one failed; list stays through a reread. A single row's Assign still shows no sign until its toast |

## Spaces

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/spaces/SpaceAddSheet.vue | Adds one or many spaces | `busy` in `canSave`; "Adding…" | `open`, `close` | moved |
| components/spaces/SpaceAssignSheet.vue | Assigns a space to a unit | `busy` in `canSave`; "Assigning…" | `open`, `close` | moved |
| components/spaces/SpaceMapSettingsSheet.vue | Creates / edits a map | `busy` in `canSave`; "Saving…" | `open`, `close` | moved |
| components/spaces/SpaceSheet.vue | Space details, status, delete | One `busy`; all buttons disabled, no label | `lost` (any status change, assign or release rereads and refills the form over unsaved edits, 53 and 90), `jump` (edits made while it saves are overwritten by the same refill), `open`, `close`, `label` | moved + fixed: unsaved edits survive a status change, assign or release |
| components/spaces/SpaceTypesEditor.vue | Add, rename, icon, archive, delete, reorder types | One `busy`; Add, sort and Bring back disabled; the rest are not | `jump` (a picked icon shows the old one until the reread; a failed reorder stays on screen, 91-95), `double` (archive, icon), `open`, `label` | moved + fixed: a refused order goes back; the picked icon stays |

## Teams

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/teams/TeamManager.vue | Create/delete team, label, members | One `busy` for all; buttons disabled, no label; the label select has no state | `lost` (create, delete and label change have no catch: failure is silent, 112-129 and 160-169), `blank` (`load()` swaps every team card for a spinner after each save), `jump` (a failed label change leaves the new value in the select), `none` (label), `open`, `close` (phone sheet), `label` | moved + fixed: failures are said; the cards stay through a reread |

## Units

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/units/BulkAddSheet.vue | Creates many units | `saving`; button disabled, "Adding…"; Back disabled | `double` (no guard in `create`; closing and reopening resets `saving` at 85), `close` | moved + fixed: reopening can't send the list twice |
| components/units/EndOwnershipSheet.vue | Ends an ownership | `busy`, guarded, with a client key; spinner; error shown inline | `open`, `close`, `label` | moved |
| components/units/HomeMoney.vue | Asks to move a charge to the new owner | `moving` id; that charge's buttons disabled | `lost` (typed reason gone on failure, and dropped silently if another move is running, 52), `blank` (the list behind the sheet becomes skeletons on refresh), `label`, `close` | moved + fixed: a refused reason stays in the dialog; the list stays through a reread |
| components/units/LeaseForm.vue | Emits the lease; the unit page saves. Uploads the PDF itself | `submitting` set on submit, never reset; spinner | `lost` (a failed save locks the button for good, 66), `open`, `close` (host sheet), `label` | moved with admin/units/[id] |
| components/units/OwnedSinceSheet.vue | Owner's start date | `busy`, guarded; spinner; error shown inline | `open`, `close`, `label` | moved |
| components/units/PetForm.vue | Emits the pet; the unit page saves. Uploads the photo itself | `submitting` set on submit, never reset; spinner | `lost` (a failed save locks the button, 54; a failed photo upload is only logged, 44; Save isn't blocked during an upload, so the photo can be left off), `open`, `close` (host sheet), `label` | moved with admin/units/[id] |
| components/units/VehicleForm.vue | Emits the vehicle; the unit page saves. Uploads the photo itself | `submitting` set on submit, never reset; spinner | `lost` (as PetForm: 78, 68, and Save during an upload), `open`, `close` (host sheet), `label` | moved with admin/units/[id] |

Not a save: components/channels/ChannelAttachments.vue, components/channels/ChannelsWorkspace.vue, components/connections/AccessActivity.vue, components/connections/AccessPeople.vue, components/connections/CameraGrid.vue, components/connections/ConnectionAudit.vue, components/ideas/IdeaFilters.vue

## Auth and joining

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Auth/LoginForm.vue | Sign in (emits; page posts) | `isProcessing` (form + prop): fields and buttons disabled, "Verifying credentials..." | `ok` | moved (`isLoading` prop is now `saving`) |
| components/Auth/PasswordResetForm.vue | New password (emits; page posts) | `isLoading` prop, guard; button disabled, "Resetting password..." | `open` | moved (prop `saving`) |
| components/Auth/PasswordResetRequestForm.vue | Reset email (emits; page posts) | `isLoading` prop, guard; button disabled, "Sending..." | `open` | moved (prop `saving`) |
| components/Auth/RegisterForm.vue | New account (emits; page posts) | vee-validate `isSubmitting`, but `onSubmit` only emits (L98), so it ends at once; has no loading prop | `none` in effect; `double` button live during the request; `open` | moved + fixed: takes `saving`, shows it |
| components/InvitationAcceptForm.vue | Accept an invitation; sign out | `loading`, guarded by `canSubmit`; spinner, label unchanged; stays on through the reload | `open` | moved |
| components/InviteMemberForm.vue | Sends an invitation | `loading`; Send and Reset disabled, "Sending..."; no guard in the function but the button is outside the form, so Enter does nothing | `open`; clears only after success | moved |
| pages/[slug]/request-join.vue | Request to join | `isSubmitting`: disabled, "Submitting..." | `open` | moved |
| pages/[slug]/signup.vue | New account | `isLoading` set but never passed to RegisterForm (L111) | `double`; `none`; `open` | moved + fixed: registers once |
| pages/auth/forgot-password.vue | Reset email | `isLoading` passed to the form | `open` (in the form) | moved |
| pages/auth/login.vue | Sign in; demo sign-in | `isLoading` passed, kept on through the redirect; `demoLoading`, guarded, "Loading demo…" | `ok` | moved |
| pages/auth/register.vue | New account | `isLoading` set but never passed (L44) | `double`; `none`; `open` | moved + fixed: registers once |
| pages/auth/reset-password.vue | New password | `isLoading` passed to the form | `open` (in the form) | moved |
| pages/signup.vue | New account | `isLoading` set but never passed (L57) | `double`; `none`; `open` | moved + fixed: registers once |

## Shared

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/App/RecordVerbBar.vue | Nothing itself: draws a record page's verb, the parent writes | `verb.busy`: disabled, spinner, label unchanged | `ok` (shared: needs the Saving… label) | moved: `verb.busy` drawn as `saving` |
| components/App/ResourceIndex.vue | The desk bulk bar's verbs (`deskAct` L297) | awaits `action.run()`, no state | `none`; `double` a verb with no confirm can be pressed again while it runs (L520-525) | moved + fixed: a verb runs once |
| components/App/SelectionBar.vue | The phone bulk bar's verbs (`act` L44) | awaits `action.run()`, no state; only `!count` disables | `none`; `double` same as above (L86) | moved + fixed: a verb runs once |
| components/App/SwipeRow.vue | A row's swipe/menu verbs (`runAction` L182) | `busy` ref with a guard; actions disabled, no label | `ok` | not moved: gesture lock (tagged); the list saves |
| components/TiptapEditor.vue | Uploads an inline image | `isUploading`: upload button disabled, spinner | `open` the form around it doesn't know an upload is running, so it can be saved without the image | not moved: a file upload (tagged) |

## Assistant and Board Room

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Boardroom/Agenda.vue | Draft / redraft a plan (parent: `drafting`, guarded) | `busy` prop; both buttons disabled, Enter guarded | `label` "Drafting…" shows on the main button when "Draft it again" was pressed; `open` topic and subject | not moved: an AI draft |
| components/Boardroom/Header.vue | Convene, leave, end a meeting | `busy` = `room.busy`, set only by `convene`; no label | `none` and `double` for Leave / End (useBoardroomSession.ts `send` sets no busy); `lost` a failed End or Leave still clears the room (`end()` / `leave()` null the session whatever `send` returned; only an error line shows) | moved + fixed: Leave and End sent once, own label |
| components/Boardroom/LiveSessions.vue | Join a meeting | `busy` = `room.busy`, never set by `join` | `none`; `double` join can be pressed twice | moved + fixed: Join sent once |
| components/Director/Layer.vue | Approve/reject proposals, approve all, propose, draft a plan | `actions.busyId`, `bulkBusy`, `proposingId`, `planning`; last three guarded in the composable | `lost` Edit → Save changes sends nothing: the card has no `@edit` listener here (L494-501); `blank` whole queue becomes a spinner on the reread (L490); `lost` approve/reject/approve-all failures are silent (`onDecide` L149 has no catch, `decideMany` returns null); `double` cards stay live during Approve all, and one `busyId` for all cards | moved + fixed: failures say so; cards stay on the reread. Edit still has no listener |
| components/Director/TrustBar.vue | Undo an AI action | `busyIds` set, guarded; optimistic; Undo link hides | `lost` a failure reverts silently (L124, no message) | moved + fixed: a failed undo says so |
| components/ai/ActionCard.vue | Approve, reject, edit, undo a proposal (parents write) | `busy` prop; buttons disabled, no label | `lost` `saveEdit` (L74) closes the editor before any answer: a failed edit loses the text; `jump` the old text shows until the reread | moved + fixed: the edit stays open until saved |
| components/ai/AiAssistantPanel.vue | Approve/reject/edit/undo proposals; buys credits; chat | `aiActions.busyId`; `buying` per pack; chat guarded by `isStreaming` | `blank` the action list becomes a spinner after every decision (L405; `fetchActions` sets loading), which also drops an edit open on another card; `lost` approve/reject/edit/undo have no catch, so failures are silent; `double` one `busyId`: pressing card B re-enables card A mid-approve (server refuses only once A is no longer pending); other credit packs stay live | moved + fixed: failures say so, cards stay, busy per card |
| components/ai/TrustDial.vue | AI trust level | `saving` in useAiAutonomy; optimistic with rollback and toast; all segments disabled | `ok` | not moved: already disabled with rollback, in useAiAutonomy |

## Panels

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/panels/ApprovalPanel.vue | Approve/decline a money approval | `busy`: both buttons disabled, no label | `blank` `load()` after the answer, good or bad, replaces the whole panel with a spinner (L79, L86); `lost` the note typed in the prompt is gone if the save fails (L61-76) | moved + fixed: note kept on a refusal, no spinner |
| components/panels/MemberPanel.vue | Contact details; status | one `saving` ref; button disabled, no label | `blank` `refresh()` turns the whole record into a spinner (L44 `loading` ignores loaded data, L152); `close`; `open` | moved + fixed: no spinner on the reread |
| components/panels/TaskPanel.vue | Task done, priority, schedule, due date; delete | no state; optimistic | `lost` no rollback: after a failure (toast) the panel keeps showing the unsaved value (L38-50); `double` Delete can be pressed again (L116), no confirm; `none` | moved + fixed: goes back when refused; Delete once |

## Records and lists

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Leads/LeadSheet.vue | Mark handled / Reopen (page writes) | `busy` prop; button disabled, no label | `close`; see admin/leads.vue for the failure | moved (takes `save`) |
| components/Meetings/ReminderSheet.vue | Sends meeting reminders | `busy`, guarded; spinner, label unchanged | `close` | moved |
| components/Presentations/PresentationsList.vue | New presentation; PDF import | `saving`: button disabled, spinner, label unchanged; import has its own running state | `close`; `open` | moved |
| components/Users/LinkAccountSheet.vue | Links a login to a member (UsersPage writes) | `busy` prop; rows disabled, sheet persistent; no label | `open` the search box | moved: holds until the page answers |
| components/decisions/DecisionOption.vue | A vote (poll page writes, guarded) | `busy` prop; every vote button disabled, no label | `ok` | moved: the pressed answer says it is saving |
| pages/[slug]/admin/approvals/index.vue | Approve (6 s undo), approve selected, decline with a reason | approve: optimistic queue; decline: `declineBusy`, "Declining…", persistent; approve selected: no state | `none` for approve selected (rows just leave one by one); `close` Cancel still closes the decline sheet mid-save, and a failure then loses the reason; `open` | moved + fixed: the decline sheet is held |
| pages/[slug]/admin/leads.vue | Lead handled / reopened | `busy` = lead id; that button disabled, no label | `blank` list becomes a spinner on the reread (L29, L113); `lost` no catch: a failure says nothing (L89-98); `double` one id: pressing lead B re-enables lead A | moved + fixed: says why; no spinner; per lead |
| pages/[slug]/admin/projects/[id].vue | Project status; delete; (edit is ProjectForm) | no state | `blank` any change, incl. the Gantt's and vendor chips' `@changed`, replaces the whole page with a spinner (L39, L170); `lost` a failed status stays shown in the select (L115-118, `:value` never changes); `double` status and Delete not blocked; `none` | moved + fixed: no spinner; status goes back; Delete once |
| pages/[slug]/admin/requests/index.vue | New request (RequestsRequestForm saves) | page closes the sheet, rereads, then navigates; keeps its rows | `close` (form's own state is in RequestForm) | not moved: RequestsRequestForm saves |
| pages/[slug]/admin/teams/[id].vue | Make/remove lead; remove from team | one `busy`: every row's buttons disabled, no label | `ok` (Remove has no confirm; nothing says which row is saving) | moved, per row |
| pages/[slug]/admin/units/[id].vue | Pet/vehicle/lease add, edit, end; the unit; release a space; delete unit | `onSubmit` has none, the child forms set their own `submitting`; unit: `savingUnit`, guarded, no label; end, release, delete: none | `lost` after a failed pet/vehicle/lease save the button spins for good: the child forms never reset `submitting` (Units/PetForm L54, VehicleForm L78, LeaseForm L66), so it can't be retried without losing the entries; `blank` every save turns the page into a spinner (L52, L404); `double` release, end and delete not blocked after their confirm; `none`; `close`; `open` | moved + fixed: failed pet/vehicle/lease can be retried; no spinner; one press |
| pages/[slug]/ideas/[id].vue | Support; delete (edit, report are own sheets) | support: `supporting`, guarded, nothing shown; delete: none | `none` nothing shows while it saves; `double` Delete after its confirm | moved + fixed: Delete once |
| pages/[slug]/manage/inquiries/index.vue | New violation | `creating`: button disabled, "Creating…" | `blank` list falls back to the skeleton on every reread (L39, queue `@refresh` too); `close`; `open` | moved + fixed: no skeleton on the reread |
| pages/[slug]/requests/index.vue | New request (RequestsRequestForm saves) | page closes the sheet, rereads, then navigates | `blank` list falls back to the skeleton before it navigates (L35); `close` | fixed: no skeleton on the reread; RequestsRequestForm saves |
| pages/[slug]/rules/index.vue | Rule add, edit, delete | `saving`: disabled, spinner, label unchanged; delete: none | `blank` the list becomes a spinner after a save or delete (`runSearch`, L249); `double` Delete not blocked after its confirm; `close`; `open` | moved + fixed: list stays; Delete once |

## Account and notifications

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/Notification/Panel.vue | Mark all read; per-category bell switches | no state; switches optimistic in useNotificationPreferences | `none`; `lost` a failed switch flips back with only a console.warn (L153), mark-all failure silent; `jump` see EmailPreferences (same composable) | moved + fixed: a failed switch says so; Mark all read unchanged |
| components/Profile/EmailPreferences.vue | Community email switch; notification switches | community: `savingCommunity`, guarded, optimistic. The rest: optimistic, no state | `jump` two quick switches: if the first fails, its rollback snapshot also undoes the second on screen; community switch: if the reread fails it returns `available:false`, so it shows On and disabled (L41, L48); `none` for the notification switches; `lost` see the preferences bug below | moved + fixed: no reread; only the failed switch goes back |
| pages/[slug]/profile/index.vue | Household change requests; removals; lease PDF | `saving` via `canSave`: disabled, "Submitting…"; removals: none | `blank` the page becomes a spinner after each submit (L42, L362); `double` Request removal not blocked after its confirm (L336); `lost` close the sheet mid-save, open another: the first answer sets `editor = null` and closes it with what was typed (L255); `close`; `open` | moved + fixed: no spinner; sheet held; removal once |
| pages/account.vue | Profile, photo, password link, notifications, digest, push, time zone | shared `isUpdating`; `isUploadingAvatar`; `isRequestingReset`; "Saving..." only on profile | `lost` close a sheet mid-save, open another: the first answer sets `sheet = null` and closes it (L497, L722, L775); `lost` Cancel doesn't undo notification/digest switches, and the next save of either sheet sends them; `label` removing the photo says "Uploading..."; `double` push test (L549); `close`; `open` (names freeze, the rest don't); no label on preferences and time zone | moved + fixed: sheets held; no save before the load; Cancel puts switches back; push test once |
| pages/unsubscribe.vue | Unsubscribe / resubscribe | `working`, guarded; spinner, label unchanged | `blank` the reread replaces the card with a spinner (`pending`, L48, L73), and if it fails says "We couldn't load this" though the change was saved | moved + fixed: shows what was saved, no reread |

Also moved with their pages: Units/PetForm, VehicleForm, LeaseForm (the page's `saving`); useAiActions (busy per card); useNotificationPreferences (saves in turn, never before a read).

Not a save: components/App/CardStack.vue, components/App/InstallCard.vue, components/App/ReviewMode.vue, components/Form/EmailTagInput.vue, components/Presentations/PresentationsPollSlide.vue, components/ai/AskTheHoa.vue, components/ai/RecordSearch.vue, pages/[slug]/accept-invite.vue, pages/[slug]/admin/site-preview.vue, pages/[slug]/announcements/email/[id].vue, pages/[slug]/documents/[id].vue, pages/[slug]/presentations/[id].vue, pages/accept-invite.vue, pages/experimental.vue, pages/property-managers.vue, pages/ui-kit.vue, pages/your-data.vue
(CardStack and ReviewMode only pass the verb to the page; the accept-invite pages only mount InvitationAcceptForm.)

## Found after the first pass (they write through a composable)

| File | What it saves | How it saved before | What went wrong | Now |
|---|---|---|---|---|
| components/App/SlideOverShell.vue | Nothing itself: draws a panel's verb | `verb.busy`: spinner | no word | moved: drawn as `saving` |
| components/App/DialogContent.vue | Nothing itself: the app's dialog | nothing | `close`: Escape and a press outside dropped a running save | fixed: held while a save runs inside |
| components/pages/BoardroomMinutesPage.vue | Shares or unshares a record | own flag | no word | moved |
| components/panels/ResponsibilityPanel.vue | Retires a responsibility | own flag | no word | moved |
| components/Boardroom/Steps.vue | Approve, reject, undo or edit a step (the page writes) | one shared `busyId` | `double`: a step unlocked when another was pressed; a refused edit closed its editor | moved + fixed: held per step until the plan rereads |
| components/Home/StackItemRow.vue | A proposal on Home (the page writes) | `busyId` | `lost`: a refused edit closed its editor | fixed: the editor stays |
| pages/[slug]/admin/responsibilities/index.vue | Adds the Florida set | own flag | no word | moved |
| pages/[slug]/polls/[id].vue | Votes; opens or closes a poll | own flags | `blank`: a failed reread replaced the poll | moved + fixed |
| components/moderation/ModerationQueue.vue | Approve or remove a post | shows it done at once, with Undo | `none` by design | not moved: there is no wait to show |
| components/projects/ProjectBoard.vue | Drags a card between columns | shows it moved at once | `none` by design | not moved: there is no wait to show |
| components/comments/ReactionBar.vue | A reaction | shows it at once | `none` by design | not moved: there is no wait to show |
| pages/[slug]/governing/[document].vue | AI wording suggestion | `suggesting` | `ok` | not moved: an AI draft |
