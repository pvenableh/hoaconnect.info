# Spec — Guides and hints (Track G)

Plan: `docs/plan-payment-options.md` §3.5, §3.7, packages G.1–G.3. Sister specs: `docs/spec-payment-options.md`, `docs/spec-quickbooks-push.md`. Written 2026-12-20.

> Help is data, sits on the screen it is about, and is written for someone who has never kept books.

## 1. Plan claims re-checked

1. **Dismissals need no collection.** `directus_users.app_prefs` holds per-person choices; its sanitiser and `PATCH /api/user/app-prefs` take one new key. No schema work in this track.
2. **"Go live with payments" is built** (`core/shared/home/payments-launch.ts`, thirteen steps). It is extended with the setup, not replaced.
3. **There is no guide or help component today.** `ui/popover` and `ui/sheet` exist; `App/PopoverContent.vue` and `App/BottomSheet.vue` already wrap them. Hints and the panel use those. No file in `app/components/ui` changes.
4. **The law's facts live in `core/shared/law/governing-law.ts`.** A guide names a statute; it does not restate rules the code enforces.

## 2. The registry — `core/shared/guides/`

```ts
// types.ts
export type GuideAudience = "admin" | "treasurer" | "board" | "manager" | "bookkeeper" | "owner";
export type SetupLetter = "A" | "B" | "C" | "D";
export interface GuideStep {
  text: string;                       // one sentence, may use {community} {system} {recorder}
  link?: { label: string; path: string };   // under the community, "/admin/settings/ways-to-pay"
}
export interface GuideLaw { cite: string; url: string; checked: string; confirmed: boolean; laws: Array<"fl_718" | "fl_720"> }
export interface Guide {
  id: string;
  title: string;                      // a question or a task, sentence case
  summary: string;                    // one line, shown closed
  screens: readonly string[];         // §2.2 screen keys
  audience: readonly GuideAudience[];
  setups: readonly SetupLetter[] | "all";
  steps: readonly GuideStep[];        // 2 to 6
  law?: GuideLaw;
  needs?: (ctx: GuideContext) => boolean;
}
export interface GuideContext {
  screen: string; audience: GuideAudience[]; setup: SetupLetter; law: "fl_718" | "fl_720" | null;
  modules: (key: string) => boolean; recorder: "app" | "bookkeeper"; quickbooks: "none" | "connected";
  names: { community: string; system: string };
}
// select.ts
export function guidesFor(ctx: GuideContext, all?: readonly Guide[]): Guide[];
export function fillGuide(g: Guide, ctx: GuideContext): Guide;
export function audienceFrom(role: RoleContext, caps: readonly string[], grants): GuideAudience[];
```

- `setup` comes from `setupOf(org)` (`core/shared/payments/options.ts`): `hoa_connect` A, `quickbooks_app_bills` B, `quickbooks_bookkeeper_bills` C, `other_system` D. Not chosen → A.
- **Audience**: admin → `admin`; board seat with `money:enter` or `money:approve` → `treasurer` and `board`; any other board seat → `board`; Property Manager with `billing` → `manager`; with `bookkeeper` → `bookkeeper`; a member who owns → `owner`. A person can be several; each guide shows once. On an owner screen only `owner` guides show, whatever else the person is.
- Order: guides naming fewer screens first, then registry order. At most 6 on a screen.
- A guide with `law` shows only when the community's law is in `laws`. Its foot reads "Florida Statutes 718.116(3), read December 20, 2026." When `confirmed` is false: "Ask your association's attorney before relying on this."
- `{system}` is the external link's label ("Coastal Management") or "your other system".

### 2.1 Files

`types.ts`, `select.ts`, `index.ts` (`GUIDES`), `hints.ts`, and content by setup: `common.ts`, `app-books.ts` (A), `quickbooks.ts` (B, C), `other-system.ts` (D), `owner.ts`, `florida.ts`.

### 2.2 Screens

Keys, and where the panel goes:

| Key | Page |
|---|---|
| `ways-to-pay` | Setup › Ways to pay |
| `payment-setup` · `dues` · `funds` · `bank-setup` · `quickbooks` | the Setup pages of the same names |
| `payments` · `charges` | `/admin/payments`, `/admin/payments/charges` |
| `receivables` | `/admin/receivables`, `/manage/receivables` |
| `bank` | `/admin/bank` |
| `transfers` | T.2's Transfers screen |
| `opening` · `go-live` | `/admin/payments/opening`, `/admin/payments/go-live` |
| `expenses` · `reports` · `bookkeeping` · `money-approvals` | the pages of the same names |
| `communities` | `/communities` |
| `owner-pay` · `owner-account` | `/payments`, `/payments/account` |

A test walks the list: every key has at least one guide for each setup, for at least one role that can open the page.

## 3. Components

### 3.1 How this works — `app/components/Guide/Panel.vue`

`<GuidePanel screen="receivables" />`, in the page header's actions on every screen of §2.2. A quiet text button, **How This Works**, with a question-mark icon; on a phone the icon alone in the header's More menu.

- Opens a right-hand sheet (`AppSheetContent`; `AppBottomSheet` on a phone) titled "How {page name} works". Closed cards, one per guide: title and summary. Opening one shows its numbered steps, each with its link as a button that closes the sheet and goes there. The first is open when there is only one.
- Under a rule, "Tips you've turned off": **Show Tips Again** when any were dismissed.
- No guides for this person → the button is not drawn.
- Nothing is fetched: the context comes from what the layout already holds (role, modules, organization). `payment_setup` and `payment_options` join the organization read **only while the payment options flag is on**; the public runtime flag is set from `paymentOptionsOn()`.
- Accessible: a real heading, a list of `button[aria-expanded]`, focus returns to the trigger.

### 3.2 Hint — `app/components/Guide/Hint.vue`

`<GuideHint id="pay-to-fund">` wraps nothing; it sits directly after a control and shows one line of text with a small light-bulb and **Got It**. Not a popover by default: a line on the page is seen and does not cover the control. `variant="popover"` puts the same text behind a question-mark button (using `App/PopoverContent`) where a line would break a table or toolbar.

- Shown while `id` is not in the person's dismissed list; **Got It** dismisses for good, on every device.
- At most **two** lines on a page at once: `useGuideHints()` lets the first two on the page in and keeps the rest until one is dismissed.
- Never on an error, never blocking, no motion beyond the house fade.
- Text and audience live in `core/shared/guides/hints.ts` (`{ id, text ≤ 140, audience, setups }`), not in the page.

### 3.3 Dismissals

`app_prefs.guides?: { off?: string[] }`. In `core/shared/nav/app-prefs.ts`: `sanitizeGuides` keeps known hint ids only (so a retired hint drops out by itself), unique, at most 100. `mergeAppPrefs`: a patch's `guides.off` **adds** to the stored list; `guides: { reset: true }` clears it. `compact` and the PATCH route's "Nothing to update" check learn the key. The demo keeps it in the browser only.

## 4. The checklist from the setup

`core/shared/home/payments-launch.ts`: `launchStepsFor(setup)` picks from the same steps plus five new ones. Same `step()` shape, required and done rules; nothing is marked by hand that can be worked out.

New steps:

| Key | Label | Done when | Opens |
|---|---|---|---|
| `setup` | "How your community takes payments" | `payment_setup` chosen | Ways to pay |
| `ways` | "Ways to pay are complete" | every method switched on is live | Ways to pay |
| `quickbooks` | "QuickBooks connected" | link `live` | Setup › QuickBooks |
| `quickbooks_ready` | "QuickBooks accounts and households matched" | customers all confirmed or ignored; B and C: every account role in use chosen and writing on | Setup › QuickBooks |
| `external` | "Your other system's link and first balances" | link or instructions set, and one import | Ways to pay |

| Step | A | B | C | D |
|---|---|---|---|---|
| setup, ways, homes, funds | required | required | required | required (funds optional) |
| law, owned_since, owners_invited | optional | optional | optional | optional |
| payouts, fees | when `online` is on (payouts required, fees optional) | same | same | — |
| books, balances, dues | required | required | — | — |
| quickbooks, quickbooks_ready | — | required | required | — |
| external | — | — | — | required |
| kit, letter_sent | required | required | required | required |
| first_payment | required | required | required | — |

`first_payment` counts a payment of any method. `checklistLaunch` hides `payouts` and `dues` as today. With the flag off, `launchStepsFor` returns today's list and today's tests pass unchanged. `LAUNCH_REQUIRED` becomes a function of the setup; `Home/PaymentsLaunch.vue` needs no change beyond labels.

## 5. Handoff sheets

Two one-page PDFs on the community's letterhead, drawn with `drawMoneyDoc`. Pure builders in `core/shared/guides/handoff.ts`, returning `MoneyPdfDoc`.

| Sheet | Route | Who |
|---|---|---|
| "For your bookkeeper" (B, C) | `GET /api/org/money/handoff/bookkeeper.pdf` | admin, `billing`, `bookkeeper` |
| "Decisions for the board" (all) | `GET /api/org/money/handoff/board.pdf` | admin, board seats |

**For your bookkeeper**: 1. Who does what (table: Bills, Online payments, Zelle and bank payments, Checks and cash, Credits, Fund transfers, Expenses; columns "Made in", "Shows up in"), from `ownersOf`. 2. What this QuickBooks company needs (table: name to create, kind, used for; one row per account role of `spec-quickbooks-push.md` §2.3 and per fund's item, class or location; "Ready" or "To create"). 3. Please don't: bill owners in QuickBooks (B) · enter payments HOA Connect records (when it does) · delete a record whose note starts "HOA Connect". 4. Each month: match each Stripe transfer to one bank line; group checks into the deposit; the clearing account should equal what is on its way from Stripe. 5. Questions to answer, each with a line to write on: which accounts, class or location, how fees post, accrual or cash.

**Decisions for the board**: one line each, with the current answer or "Not decided": how the community takes payments; which ways to pay; who pays the online fee; who records Zelle and checks; whether each fund has its own bank account; late fee and interest; who approves transfers; the start date; for a Florida community, the lines of §6's `florida` guides with their citations.

Both carry the date and "Prepared from {community}'s settings in HOA Connect". No owner's name, no balance, no Zelle address, no account number beyond the last four digits. Buttons: Setup › QuickBooks and Ways to pay, **Sheet for Your Bookkeeper**, **Sheet for the Board**. Downloads only; nothing is emailed.

## 6. The guides

Write these as given; steps may be split for length, not changed in meaning. "→" is the step's link.

### Common (all setups)

| Id · title | Screens · audience | Steps |
|---|---|---|
| `choose-setup` · How should our community take payments? | ways-to-pay, payment-setup · admin | Say who keeps the books, who sends the bills and how members pay today. → Ways to pay · We switch on the ways that fit and show what a member will see. · Fill in what's missing: a Zelle address, who checks are made out to. · You can change it later. Past records are never rewritten. |
| `pay-to-accounts` · Where members' money is sent | ways-to-pay, funds · admin | Add the account's Zelle address and check address once. → Ways to pay · Every fund uses it unless you pick another account for that fund. · Members only see these details when they owe something payable there. · Only an admin can change them, and each change is recorded for the board. |
| `funds-and-accounts` · Funds and bank accounts | funds, transfers, bank · admin, treasurer, manager | A fund says what money is for. A bank account says where it is. · The simplest way is one bank account for each fund. → Funds · If a payment for two funds lands in one account, the app shows what one account holds for the other. → Transfers |
| `move-money` · Moving money between funds | transfers · treasurer, manager, board | Propose the transfer and say why. · Someone else on the board approves it. · Move the money at your bank. HOA Connect never moves it for you. · Mark it done, or let the bank feed find it. |
| `who-can-do-what` · Who can do what | money-approvals, receivables, payments · admin, treasurer, board, manager | A manager records payments and matches deposits. · Waivers, credits, refunds and transfers need the board. → Approvals · The person who asks can't be the one who approves. · Owners see only their own account. |
| `several-communities` · Running several communities | communities · manager, admin | Each community keeps its own bank accounts, Zelle details and QuickBooks. · This list shows what is waiting in each. Open a row to work there. · Copying a setup copies choices, never account details. |
| `change-setup` · Changing how we take payments | ways-to-pay, opening · admin | Pick the new setup and the day it starts. → Ways to pay · Check each household's balance on that day. · Only the difference is added to the books; nothing from before is changed. · Read what changes for members before you apply it. |

### Setup A (and B where marked)

| Id · title | Screens · audience | Steps |
|---|---|---|
| `bill-dues` (A, B) · Sending bills | dues, charges, payments · admin, treasurer, manager | Set the amount and the day bills go out. → Dues · Bills post by themselves on that day, one for each household. · Add a one-time charge when you need it. → Charges · Owners see the bill and every way to pay it. |
| `record-payment` (A, B, C when HOA Connect records) · Recording a Zelle, check or cash payment | receivables, bank · admin, treasurer, manager | Open Receivables. Deposits we recognize show the household and why. → Receivables · Check the name and amount, then record it. · No match? Choose the household yourself. We remember it next time. · A payment that covers two funds is split for you. |
| `told-us` (A, B, C) · "I've sent it" notices | receivables · admin, treasurer, manager | An owner can say they sent a payment. It doesn't change their balance. · When the money arrives, record it and the notice closes. · After 10 days without the money, the notice is listed for you to look into. |
| `bank-check` · Checking the bank | bank · admin, treasurer, manager | Each line from the bank is a payment, an expense, a transfer or still open. → Bank · Match the open ones. A line can be used once. · The month is done when nothing is open. |
| `first-day` (A, B) · Your first day | opening, go-live · admin, treasurer | Pick the first day of the new books. → Opening · Enter what each household owed the evening before. · The board approves the balances. · Bills start on or after that day. |
| `fund-reports` (A, B) · What each fund has | reports, funds, payments · treasurer, board | Each fund shows money in, money out and what is left. → Finances · Compare it with the bank account for that fund. · A difference is usually a transfer still to be made. → Transfers |
| `expenses-a` · Bills the association pays | expenses · admin, treasurer, manager | Add the bill and choose the fund that pays it. → Expenses · The board approves it if it's over your limit. · Mark it paid when the bank payment goes out. |
| `year-end-a` · Giving your accountant the year | bookkeeping, reports · admin, treasurer, bookkeeper | Download the pack for the year. → Bookkeeping · It has the bills, payments, deposits and expenses by fund. · Taxes and payroll are your accountant's work, not HOA Connect's. |

### Setups B and C

| Id · title | Screens · audience | Steps |
|---|---|---|
| `own-company` · One QuickBooks company per association | quickbooks, ways-to-pay · admin, manager, bookkeeper | The association owns its own QuickBooks company. · Your bookkeeper is invited to it as the accountant. · The books stay with you if your manager or bookkeeper changes. · Several associations in one company? Use Another system until they are split. → Ways to pay |
| `connect` · Connecting QuickBooks | quickbooks · admin, manager, bookkeeper | Sign in at Intuit and pick your association's company. → QuickBooks · Check the name we show you before you say yes. · Match each customer to a household. · Choose where payments post, or send the questions to your bookkeeper. |
| `who-owns-b` (B) · Who does what | quickbooks, charges, receivables · admin, treasurer, manager, bookkeeper | Bills are made here and copied to QuickBooks. Change them here only. · Online payments are copied too, against the bill. · {recorder} · Expenses, payroll and taxes stay in QuickBooks. |
| `who-owns-c` (C) · Who does what | quickbooks, charges, receivables, dues, opening · admin, treasurer, manager, bookkeeper | Your bookkeeper makes the bills in QuickBooks. They show here within about 10 minutes. · To change a bill, change it in QuickBooks. · Owners can pay online here, and the payment is written to the bill in QuickBooks. · {recorder} |
| `waiting` · When something is waiting | quickbooks · admin, manager | A payment is never held up by QuickBooks. Writing to it can wait. · Each line says what's wrong and what to do. → QuickBooks · Most waits are a household or an account not matched yet. |
| `duplicate` · The same payment twice | quickbooks, receivables · admin, manager, bookkeeper | If QuickBooks has a payment like one of ours, we stop and ask. · Same payment: we keep one. If both are already in QuickBooks, delete the one your bookkeeper typed. · Two payments: we keep both. |
| `payout-match` · Matching Stripe payouts | bank, bookkeeping, reports · bookkeeper, treasurer | Online payments wait in one clearing account in QuickBooks. · Each payout is written as one transfer to your bank account. · Match that transfer to the bank line. · Fees are one entry for each payout. |
| `expenses-qb` · Bills the association pays | expenses · admin, treasurer, manager, bookkeeper | Your bookkeeper enters and pays these in QuickBooks. · HOA Connect doesn't write or change them there. · An expense added here is for the board to see. It isn't sent to QuickBooks. |

`{recorder}` fills with "HOA Connect records Zelle, checks and cash, then writes them to QuickBooks. Your bookkeeper doesn't enter them." or "Your bookkeeper records Zelle, checks and cash in QuickBooks. They show here by themselves."

### Setup D

| Id · title | Screens · audience | Steps |
|---|---|---|
| `other-system` · When another system sends the bills | ways-to-pay, payments, charges, receivables, dues, opening, go-live · admin, treasurer, manager | {system} sends the bills and takes the payments. · Add its link so owners know where to pay. → Ways to pay · Bring in balances from a file so owners and the board can see them. · HOA Connect doesn't bill, remind or charge late fees here. |
| `import-balances` · Bringing in balances | receivables, payments, reports, bookkeeping, bank · admin, bookkeeper | Ask for a file with the unit, the balance and the date. · Check the preview. Lines we can't read are listed and left out. → Ways to pay · Bring in a new file whenever you like. The latest date shows. |

### Owners

| Id · title | Screens · setups | Steps |
|---|---|---|
| `owner-pay` · Paying your bill | owner-pay · A, B, C | Pick a way to pay. Ways with no fee come first. · For Zelle or a check, copy the address and put your unit in the memo. · Then tap I've Sent It so the board knows. · Your balance changes when the payment is recorded. |
| `owner-account` · Reading your account | owner-account · A, B, C | The top line is what's left to pay. · Below are your bills and payments by date. · A bank payment takes a few days to finish. |
| `owner-external` · Paying your bill | owner-pay, owner-account · D | {system} sends your bill and takes your payment. · The balance here is a copy from the date shown. · Ask {system} about a payment you don't see. |

### Florida (shown by `governing_law`)

| Id · title | Law | Screens · audience | Steps |
|---|---|---|---|
| `fl-order-condo` / `fl-order-hoa` · Why a payment went to interest first | 718.116(3), 718 / 720.3085(3)(b), 720 | receivables, owner-account · all roles | Florida sets the order: interest, late fee, collection costs, then the dues. · It holds whatever is written on the payment. · A small amount left on your dues is usually this. |
| `fl-late-condo` / `fl-late-hoa` · Late fees and interest | 718.116(3) / 720.3085(3) | dues, charges · admin, treasurer, manager | Your documents must allow a late fee. · The most is $25 or 5% of the late installment, whichever is more. · Interest is simple, up to 18% a year. |
| `fl-reserves-condo` / `fl-reserves-hoa` · Using reserve money | 718.112(2)(f), `confirmed: false` / 720.303(6), `confirmed: false` | transfers, funds · treasurer, board, manager | Owners vote before reserves are used for something else. · Add the meeting and date to the transfer. · Structural reserves can't be used for anything else (718 only). · Lending from reserves: ask your association's attorney first. |
| `fl-assessment-condo` / `fl-assessment-hoa` · Special assessments | 718.116(10) / 720.303(2)(c), `confirmed: false` | funds, charges · treasurer, board, manager | Say what the money is for in the notice to owners. · Use it only for that. · When the work is done, the board returns what's left or credits it (718 only; 720: ask your association's attorney). |
| `fl-separate` · Keeping money apart | 718.111(14), 718 | funds, bank-setup · admin, treasurer, manager | Keep funds in the association's name, never mixed with a manager's or another association's. · Reserves may share an account only to invest, and are still tracked on their own. |

All `checked: "2026-12-20"`; URLs are the section pages at leg.state.fl.us already listed in `docs/research/payments-options/florida.md`. The checks there were read through a summarising tool, so **every Florida guide ships with `confirmed: false` until counsel answers C1 to C5**; the two marked above stay false even then unless answered by name.

### Hints

| Id | Beside | Text |
|---|---|---|
| `pay-to-fund` | fund list in an account's sheet | Only pick funds here if they have their own bank account. |
| `zelle-qr` | QR upload | Use the code from your bank's app. We show it as it is. |
| `zelle-name` | Zelle name | Write the name your bank shows, so members know it's you. |
| `methods-live` | method switches | A way to pay shows to members once its details are filled in. |
| `fee-payer` | who pays the fee | This is only for online payments. Zelle and checks have no fee. |
| `suggested-home` | first suggestion | We matched this by name, unit or a notice. Check it before you record it. |
| `split-funds` | record sheet, two funds | One payment can cover two funds. The money still sits in one account. |
| `notice-stale` | stale notices | It's been 10 days. Ask the owner, or look for the amount in the bank. |
| `transfer-bank` | transfer approved | Now move the money at your bank, then mark it done. |
| `qb-clearing` | clearing account | Ask your bookkeeper for an account that holds online payments until Stripe pays out. |
| `qb-start` | writing start date | Bills from before this day aren't sent. Your bookkeeper enters those balances. |
| `qb-recorder` | who records | Whoever records them is the only one who should enter them. |
| `owner-memo` | copy memo (owner) | Put this in the memo so your payment goes to the right account. |
| `owner-sent` | I've Sent It (owner) | This lets the board know. Your balance changes when the money is recorded. |

## 7. Writing rules (checked by a test)

A step is one sentence or two short ones, at most 140 characters. No em or en dashes. None of: allocation, reconcile, ledger, remit, payee, accrual, A/R, sync, outbox, webhook, realm, API. "Accrual" may appear in the bookkeeper's sheet. Sentence-case titles; Title Case buttons. Never "you must by law"; say what the law sets and cite it.

## 8. Tests

| File | Cases |
|---|---|
| `tests/shared/guides-select.test.ts` | each audience on its screens; each setup; owner screens show owner guides only; law shown for its own kind and hidden with none; recorder wording; order and the cap of 6; a person with two roles sees a guide once |
| `tests/shared/guides-content.test.ts` | unique ids; every §2.2 key covered in each setup; every link is a real route (checked against `app/pages` file names) and open to at least one of the guide's audience; §7's rules; every `law` has cite, url, date; every hint id used in `app/` exists and the other way round |
| `tests/server/app-prefs.test.ts` (extend) | dismiss adds, never drops another; unknown id dropped; reset; 100 cap; other keys untouched |
| `tests/shared/payments-launch.test.ts` (extend) | §4's table, every cell; flag off = today |
| `tests/shared/handoff.test.ts` | B with each recorder and C; "To create" and "Ready"; nothing private: no member name, no Zelle address |
| `tests/server/handoff-routes.test.ts` | gates; a PDF comes back; D has no bookkeeper sheet (404) |
| `tests/components/guide-panel.test.ts`, `guide-hint.test.ts` | nothing drawn without guides; opens, focus returns; two hints at most; Got It stores the id |

## 9. Build rows

| Package | Files | Done when |
|---|---|---|
| **G.1** Sonnet | `core/shared/guides/{types,select,index,hints}.ts` with `common.ts` only; `app/components/Guide/{Panel,Hint}.vue`, `useGuideHints`; `app-prefs.ts`, `app-prefs.patch.ts` | select, app-prefs and component tests; panel on Ways to pay |
| **G.2** Sonnet | `app-books.ts`, `other-system.ts`, `owner.ts`, `florida.ts`; panel and hints on every §2.2 screen; §4 | content and launch tests. Coverage for B and C is marked `todo` until G.3 |
| **G.3** Sonnet | `quickbooks.ts`; §5 | content test complete; both sheets rendered for a test community in each setup into `docs/notes/handoff-previews/` |

The panel on `transfers` and T.2's `transfer-bank` hint are placed by whichever of G.2 and T.2 merges second (N4 and N5 run side by side). A key whose page does not exist yet is listed in `PENDING_SCREENS`, which the content test reads and F.2 must find empty.

## 10. Morning list

Open each guide on its screen in setups A and D, then B and C with the sample company, as admin, manager, treasurer and owner; light, dark, phone. Read every guide once aloud. Print both sheets.

## 11. Taken overnight

1. Dismissals live in the person's preferences; no schema.
2. A hint is a line on the page, not a bubble, and at most two show at once.
3. One panel per screen, never a separate help site.
4. Every Florida guide says "ask your association's attorney" until counsel answers.
5. Handoff sheets are downloads only and carry no owner's name, balance or Zelle address.
6. The setup checklist changes with the setup; D has no "first payment" step.
