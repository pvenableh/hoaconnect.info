# Spec — Switching and launch (Phase 5 of plan-payments-easy)

Package 5.0 (Opus, 2026-12-13). Written from the code at `b42edcc9` (past-books PB.11 done). Its
build order (§10) replaces the plan's 5.1–5.5 rows once committed.

Phase 5 takes a community from "set up on HOA Connect" to "owners paying": its homes and owners come
in from a file (5.1), what each home owed on the first day goes onto its account by fund (5.2), the
board sends one letter and one email per home with the amount and a code to scan (5.3), and one
checklist says what is left (5.4). Peter's building, 1033 Lenox (Florida condominium, Ch. 718, 28
units, $1,600 a quarter billed monthly as $533.33 / $533.33 / $533.34), is the first.

**Private until Peter says otherwise (plan §5, Phase 5 header, Peter 2026-12-13).** Nothing in this
spec invites a real owner or mails anyone but Peter. The import makes owners with no login and no
invitation (§2.6). The launch send goes only to `OUTBOUND_EMAIL_ONLY_TO` while it is set, and says
so on the screen (§4.7). "Letter sent" and "Owners invited" are ticks a person makes (§5.3).

---

## 0. What the code does today (facts this spec builds on)

| Area | What exists | Where |
|---|---|---|
| Units | `hoa_units`: `unit_number`, `status` (`active`/`inactive`/`archived`), `occupancy`, `voting_weight` (percentage interest), `mailbox`, `dues_rate` (4.1). **No street address, city, state, zip or account number on a unit** | `core/types/directus.ts` `HoaUnit` |
| Bulk units | "Add several": a pattern or pasted rows, `checkUnitRows` shared by sheet and route, `unitKey` (trimmed, case-insensitive), ≤ 500 per request, one `createItems` | `core/shared/units/bulk-units.ts`, `POST /api/hoa/units/bulk-create` |
| Members | `hoa_members`: `first_name`, `last_name`, `email`, `phone`, `company`, `member_type`, `status` (`active`/`inactive`/`pending`/`archived`), `user` (nullable), `mailing_address` JSON `{ line1, line2, city, state, zip }` | `HoaMember` |
| Owner links | `hoa_member_units`: `member_id`, `unit_id`, `member_type` (`owner`/`tenant`/`representative`), `is_primary_unit`, `ownership_percentage`, `start_date`, `end_date` | `HoaMemberUnit` |
| Bulk members | `/admin/members?import=1` and `POST /api/hoa/invite-members`: **every row is an invitation** (`issueInvitations`, `hoa_invitations`, an email). Phase 5 never calls it | `core/server/api/hoa/invite-members.post.ts`, `core/shared/members/bulk-members.ts` |
| Owned Since (PB.9b) | `POST /api/hoa/member-units/start` `{ orgId, assignmentId, startDate }` (guard `requireRecordsKeep`, `ownedSinceRefusal`); one writer `writeOwnedSince({ orgId, link, startDate, actor, beforeYear })` with date guards and a board-only `owner_start_set` ledger line; billing reads link dates, so the start date also decides which periods bill the owner | `core/server/utils/owned-since.ts` |
| Assign and end | `POST /api/hoa/member-units/assign` `{ memberId, unitId, isPrimaryUnit, memberType }` (idempotent per member and unit), `/end` (4.7's End Ownership), `/remove`. Today the Members page makes a member with no login through the generic `POST /api/directus/items` then `assign`; `POST /api/hoa/connect-user-to-member` attaches a login later | `core/server/api/hoa/member-units/` |
| Opening (4.11) | `books_start_date`; `books_openings`; `opening_adjustments` (`kind` `fund`/`statement`/`owner`, `amount`, `fees_amount`, `fund`, `member`, `unit`, `client_key`, `past_year`, `worksheet_snapshot`); posting in `opening-post.ts` through `broughtForwardCharges` (two parts, due on the posting day, no back-dated fee) | `core/server/utils/opening*.ts`, `core/server/api/org/money/opening/` |
| Batches (PB.A, PB.7, PB.7b) | `writeOpeningBatch(event, ctx, who, { kind: "paid_ahead" \| "brought_forward", clientKey, hold, documentId, year, lines })` writes one `owner` adjustment per line and **one** `opening` approval; `BatchLineInput` is `{ memberId, unitId, fundId?, cents, reason, worksheet? }` and **always writes `fees_amount: 0`**; `openingBatchOf`, `batchPhrase`, `postOpeningBatch` | `core/server/utils/opening-writers.ts`, `paid-ahead.ts`, `core/shared/money/paid-ahead.ts` |
| Home matching | `homeKey` strips "Unit", "Home", "Lot", "Apt", "#" and lowercases; `paidAheadHomes` answers each home's paying owner on a day (`responsibleLink`, as billing picks); `parsePaidAheadPaste`, `readPaidAheadLines` | `core/shared/money/paid-ahead.ts` |
| CSV | `parseCsv(text): string[][]` (the full tokenizer), `csvHeaders`, `parseMoney`, `parseStatementDate`; the members sheet's `splitCells`, `splitName` (last space), `HEADER_ALIASES` | `core/shared/bank/statement-import.ts`, `core/shared/members/bulk-members.ts` |
| XLSX | **No reader and no zip library in `package.json`.** PDFs are `jspdf` + `jspdf-autotable`; QR is `uqr` | `package.json` |
| Pay links (3.1–3.3) | `issuePayLinks(orgId, memberIds, source, now?)` (no `directus` argument, unlike pay-link §8.3) → per member `{ url, shortUrl, code, expiresAt } \| null`, reusing a live link with 30+ days left; refuses links off, demo, payments off, QuickBooks lead, no Connect account or `connect_charges_enabled` false, and a member that is not `active`. `payBlockFor(link, { testMode })`, `drawPayBlock(pdf, block, x, y, size?)` | `core/server/utils/pay-links.ts`, `core/shared/reporting/pay-block.ts` |
| Server PDFs | `renderMoneyPdf(doc \| doc[])` (one PDF of many documents), `sendPdf`; bulk statements `GET /api/org/money/statements/batch.pdf` (≤ 200 households) and `POST …/statements/send` (`statement_sends`, `send_key`) | `core/server/utils/money-pdf.ts`, `period-statements.ts`, `statement-sends.ts` |
| Email | The send queue: `hoa_emails` + one `hoa_email_recipients` row per person, enqueue then ticks; `email-branding.ts`; the allow-list `outboundAllowList()` / `isOutboundAllowed()` — **a held message is reported to the caller as accepted with no message id**, so a caller cannot tell held from sent | `core/server/utils/sendgrid.ts`, `email-send-*.ts`, `docs/spec-email-send-queue.md` |
| Setup progress | UI `app/components/Home/SetupChecklist.vue` on `app/pages/[slug]/index.vue`; `launched_at`; `setupProgress(org, counts)` with steps `units`, `members`, `board`, `features`, `payouts`, `dues`, `site`; required: units, members, and payouts and dues when payments is on. "Members invited" is done when there is more than one member row **or** an invitation | `core/shared/home/setup-progress.ts`, `core/server/utils/setup-progress.ts`, `GET /api/org/setup-progress`, `POST /api/org/go-live`, `docs/spec-setup-progress.md` |
| Law | `hoa_organizations.state`, `regime` (`condominium`/`hoa`/`coop`), `governing_statute`, `original_statute_cited`; `collection_rules_preset` (`fl_condo`/`fl_hoa`, 4.9's one-time preset) | `HoaOrganization` |
| Branding | `block_settings` (`settings`): `logo`, `colors[{ primary, secondary, accent }]`, `title`, `description`, `from_name`, `email_footer_text`, `email_layout`; logo URL as `invitations.ts` builds it (`/assets/<id>?width=200&format=png`); the org's `name`, `legal_name`, `street_address`, `city`, `state`, `zip`, `phone`, `email`; the pay page carries name, logo and colour | `HoaOrganization`, `email-branding.ts` |
| 1033 Lenox today | The legacy-site migration (M1–M2) already moved **28 units, 89 members and 80 owner links**, no logins, no invitations (`docs/spec-1033-final-migration-data.md`) | — |

PayHOA's unit upload template (`Unit + Upload + Template (NEW-BLANK) (3).xlsx`, one sheet, `Sheet1`)
has these headers in row 1, columns A–Y, exactly as typed (typos and a repeated header included):

| Col | Header | Col | Header |
|---|---|---|---|
| A | `Unit title/Account Number (if applicable)` | N | `Joint Ownership/Trust/Owner 3 Name` |
| B | `Unit Address One` | O | `Joint Ownership/Trust/Owner 3 Phone` |
| C | `Unit Address Two` | P | `Joint Ownership/Trust/Owner 3 Email` |
| D | `Unit Number` | Q | `Contact Address One` |
| E | `Unit City` | R | `Contact Address Two` |
| F | `Unit State` | S | `Contact Address City` |
| G | `Unit Zip` | T | `Contract Address State` (sic) |
| H | `Owner One Name` | U | `Contact Address Zip` |
| I | `Owner Two Name` | V | `Custom Field ` (trailing space) |
| J | `Owner 1 Email` | W | `Custom field` |
| K | `Owner 2 Email` | X | `Custom field` (same header again) |
| L | `Owner 1 Phone` | Y | A sentence of examples ("Custom field examples: registration plate numbers, …"), a note, not a column |
| M | `Owner 2 Phone` | | |

---

## 1. Rules for every Phase 5 package

1. **Nobody is invited and nobody is mailed by an import, a balance or a kit.** No Phase 5 route
   calls `issueInvitations`, `invite-member(s)`, or a notice to an owner. The only email Phase 5
   sends is the launch send (§4.7) and the preview to the person asking (§4.6), both through the
   allow-list.
2. **Everything a file makes goes through the writers that exist**: units as `bulk-create` makes
   them (`checkUnitRows`), owner links through the assign writer's rules, start dates through
   `owned-since.ts`, balances through `writeOpeningBatch` and 4.11's posting. No new path posts a
   charge or a credit.
3. **Preview equals write.** One pure function plans the import (§2.5) and the balances (§3.4); the
   sheet shows its answer, and the write route runs the same function on the same file and refuses if
   the plan changed since the preview (409 `plan_changed`, with the new preview).
4. **Idempotent.** The same file imported twice makes nothing the second time; a re-import of an
   edited file makes only what is new and lists every difference for a person (§2.7). A `clientKey`
   makes a double submit one import.
5. **Nothing is ever removed or overwritten silently.** A home or owner not in the file is listed
   "Not in this file" and left alone. A field that differs is shown as a change a person ticks.
6. **One path for opening balances.** Every brought-forward balance, from the worksheet (PB.7/PB.7b),
   one at a time (4.11), an import column or the grid (5.2), is an `owner` opening adjustment, posted
   by `opening-post.ts`. Before proposing, 5.2 subtracts what is already brought forward in that fund
   for that home, from any source (§3.3).
7. Guards on every write, in order: role → `requireAnyModule(payments, funds)` (5.2, 5.3) or admin
   (5.1) → `requireNoAccountingLead` (5.2, 5.3) → demo read only. Reads batched (`readItemsBatch`):
   Directus serializes reads.
8. Owner screens: none in Phase 5 except the letter and email themselves (§4). Staff screens follow
   `docs/ux-standards.md`; phone first at 375, a table at 1280; never edit `app/components/ui`.
9. Plain words: "Import Homes and Owners", "Balances on your first day", "Launch letter", "Go live
   with payments". Never "migration", "AR", "opening adjustment" on a screen a board member reads
   without the Money pages.

---

## 2. Import homes and owners (package 5.1)

### 2.1 Where

Setup › Homes and owners (`/[slug]/admin/units`), page-header action **Import Homes and Owners**
beside today's Add Several. Also the "Units entered" step of the setup checklist while it is not done
(`/admin/units?import=1`), and the "Homes and owners" step of §5. Admins only (the same as
`bulk-create`); the Secretary (`records:keep`) gets it too once PB.9c's capability reads here (D-151).

### 2.2 Files it reads

| Format | How it is read |
|---|---|
| **PayHOA's template, `.xlsx`, unchanged** | A small server-side reader `core/server/utils/xlsx-read.ts`: unzip with `node:zlib` (`inflateRawSync`, the zip central directory read by hand), read `xl/workbook.xml` (first sheet), `xl/sharedStrings.xml`, `xl/worksheets/sheet1.xml`; inline strings, numbers, booleans; dates stored as serial numbers converted from the 1900 system; empty cells kept as `""`. No new dependency (D-150). 5 MB limit, 2,000 rows |
| Any `.csv` | `parseCsv` from `core/shared/bank/statement-import.ts` (quoted cells, CRLF; a BOM stripped first), first non-empty row is the header |
| Our own template | `homes-and-owners.csv`, downloadable from the sheet: the PayHOA columns in the same order plus our optional ones (§2.3), with two example rows |
| `.xls`, Numbers, Google Sheets | Refused with "Save it as .xlsx or .csv and try again." |

The pure part, `core/shared/units/home-import.ts`, never sees a file: it takes `{ headers: string[],
rows: string[][] }` from either reader.

### 2.3 Columns and the map

Headers are matched after trimming, lowercasing, collapsing spaces and dropping punctuation, so
`Contract Address State` and `Custom Field ` match. The recognised names:

| Field | Recognised headers (any of) | Required | Becomes |
|---|---|---|---|
| `unit` | Unit Number, Unit, Unit #, Home, Lot, Apt | **yes** | `hoa_units.unit_number` (matched by `unitKey`; `homeKey` also strips "Unit"/"#") |
| `account` | Unit title/Account Number (if applicable), Account Number, Account | no | `hoa_units.account_number` (§9) |
| `address1`, `address2`, `city`, `state`, `zip` | Unit Address One/Two, Unit City/State/Zip, Address, Street | no | `hoa_units.address` JSON `{ line1, line2, city, state, zip }` (§9). A condominium usually leaves these blank: the community's own address is used |
| `owner1`…`owner3` | Owner One Name, Owner Two Name, Joint Ownership/Trust/Owner 3 Name, Owner, Owner 1 | `owner1` yes unless the unit is listed vacant | one `hoa_members` row each (§2.6) |
| `email1`…`email3`, `phone1`…`phone3` | Owner 1 Email, Owner 2 Email, …/Owner 3 Email, Owner N Phone | no | `email`, `phone` |
| `contact1`, `contact2`, `contactCity`, `contactState`, `contactZip` | Contact Address One/Two/City, Contract Address State, Contact Address State, Contact Address Zip, Mailing … | no | `mailing_address` on **every** owner of that row (PayHOA has one contact address per unit) |
| `ownedSince` | Owned Since, Owner Since, Purchase Date, Start Date | no | each new owner link's `start_date` (PB.9b) |
| `duesRate` | Dues, Monthly Dues, Dues Rate | no | `hoa_units.dues_rate` (4.2's per-unit amount, through `unit-rates`' rules) |
| `percentInterest` | Percentage Interest, Percent Interest, Share | no | `hoa_units.voting_weight` (`votingWeightInput`) |
| `balance`, `balance:<fund>`, `fees` | Balance, Balance Operating, Balance Reserve savings, Balance <any fund name>, Fees Owed | no | 5.2 (§3): carried by the import's plan to the balances step, never written by 5.1 |
| `custom1`…`customN` | Custom Field, Custom field (repeated) | no | **not stored**; the preview lists "3 custom columns are not imported" with their first values (D-152) |
| — | A header longer than 80 characters with no recognised words (PayHOA's column Y) | — | ignored silently: it is the template's note |

**The map.** When every required field is recognised, the sheet goes straight to the preview. Else
(or on **Change Columns**) it shows each header with a select of fields (or "Don't import"), the first
two values under it, and Next. The last map is remembered per community in `setup_imports.column_map`
of the newest import and offered first.

**Owner names.** A name cell is split with the members sheet's `splitName` (at the last space) ("Mary Ann Smith" → first "Mary Ann", last
"Smith"); "Smith, Mary" → first "Mary", last "Smith"; a name holding "LLC", "Inc", "Trust", "Estate",
"Corp", "Company" or "&" is kept whole as `company` with first and last empty (D-153). "John & Jane
Doe" in one cell is one owner with `company` "John & Jane Doe": the preview flags it "One name for two
people? Put the second owner in Owner Two Name." as a warning, not a problem.

### 2.4 What one row means

One row is one home and up to three owners. Owner 1 is the **primary payer** (`is_primary_unit`
true, as billing picks `responsibleLink`); owners 2 and 3 are co-owners on the same home. A home with
two rows (a 4th owner) is refused: "Unit 4B is in the file twice (rows 7 and 19)." Units marked
vacant (owner1 empty and the word "vacant" or "none" in it) make the unit with no owner.

### 2.5 The plan (pure)

`core/shared/units/home-import.ts`:

```ts
export interface ImportFile { headers: string[]; rows: string[][] }
export interface ColumnMap { [header: string]: ImportField | null }
export interface ExistingHome { unitId: string; unitNumber: string; accountNumber: string | null;
  address: Address | null; duesRate: number | null; votingWeight: number | null; status: string;
  owners: Array<{ linkId: string; memberId: string; first: string; last: string; company: string;
    email: string | null; phone: string | null; mailing: Address | null; startDate: string | null;
    endDate: string | null; primary: boolean; hasLogin: boolean }> }
export function guessMap(headers: string[], remembered?: ColumnMap): { map: ColumnMap; missing: ImportField[] }
export function planHomeImport(file: ImportFile, map: ColumnMap, existing: ExistingHome[],
  opts: { today: string; startDate: string | null; funds: Array<{ id: string; name: string }> }): ImportPlan

export interface ImportPlan {
  homes: Array<{
    line: number; unitKey: string; unitNumber: string;
    unit: { action: "create" | "same" | "change"; unitId: string | null; changes: FieldChange[] };
    owners: Array<{ slot: 1 | 2 | 3; action: "create" | "same" | "change" | "match_other_home";
      memberId: string | null; linkId: string | null; name: string; email: string | null;
      changes: FieldChange[]; startDate: string | null }>;
    notInFile: Array<{ memberId: string; name: string }>;   // current owners on this home the row does not name
    balances: Array<{ fundId: string | null; fundName: string; cents: number; feesCents: number }>; // handed to 5.2
    problems: Problem[];   // block this row
    warnings: Problem[];   // shown, do not block
  }>;
  homesNotInFile: Array<{ unitId: string; unitNumber: string }>;
  ignoredColumns: Array<{ header: string; sample: string[] }>;
  counts: { homesNew: number; homesSame: number; homesChanged: number; ownersNew: number;
    ownersSame: number; ownersChanged: number; rowsWithProblems: number };
  fingerprint: string;   // sha-256 of the normalised plan: the write refuses if it differs (rule 3)
}
interface FieldChange { field: string; from: string | null; to: string | null; apply: boolean } // apply defaults false for a non-empty "from"
```

**Matching (idempotent re-import).**

- A home is the existing unit with the same `unitKey(homeKey(unit))`; else, when the row has an
  `account` and one unit has that `account_number`, that unit. Else it is new.
- An owner on a matched home is the current owner link (no `end_date`, or one after today) whose
  member has the same email (lowercased); else the same normalised name (first + last, or company).
  Else new. An owner whose email belongs to a member on **another** home is `match_other_home`: the
  same person owns two homes, so the existing member gets a second link and no second member is made
  (a two-home owner is one household, pay-link §2.1).
- Two members of the community with that email: a problem, "Two people in the community already use
  maria@… — fix that on the Members page first."

**Problems (block the row; the rest can still import):** no unit; unit too long (40, as
`MAX_UNIT_NUMBER_LENGTH`); the same unit twice in the file; an email that is not an email; the same
email on two different names in the file; an owned-since date that does not read, is after today or is
after the books' start date when the owner would then have owed nothing before it was theirs (only a
warning) ; a dues rate or percent interest that does not read (`votingWeightInput`'s words); a balance
that does not read; a balance column naming a fund the community does not have ("Balance Roof — no
fund called Roof"); a home that already has a **different** primary owner with a login (a person signs
in as that owner: a file does not move them, use End Ownership).

**Warnings:** no email for owner 1 ("No email: this home gets a printed letter only"); a joint name
in one cell; a phone that is not 10 digits; an archived unit in the file ("Unit 12 is archived: it will
be made active again" only if the person ticks it); owned-since missing while the community has a
past year that would be shared (PB.9's refusal names these homes later); a current owner on the home
the row does not name ("Not in this file: Sam Ortiz. Left as is. End their ownership on the unit if
they sold.").

### 2.6 What the import writes

`POST /api/org/setup/import` (§7) writes, in this order, each step a batch, each step safe to repeat:

1. **Units**: new homes in one `createItems("hoa_units")` (`organization`, `unit_number`, `status:
   active`, `account_number`, `address`, `dues_rate`, `voting_weight`, `sort: 0`); ticked changes in
   one `updateItems` per changed field set. Units are never deleted or archived by an import.
2. **Members**: new owners in one `createItems("hoa_members")`: `organization`, `first_name`,
   `last_name`, `company`, `email` (lowercased), `phone`, `mailing_address`, `member_type: "owner"`,
   **`status: "active"`, `user: null`**, `role` the community's Member role (as `bulk-members` sets
   it, so a later invitation finds the row), and `import_ref: "<importId>:<line>:<slot>"` (§9) so a
   retry after a partial failure finds the rows it made. **No `hoa_invitations` row, no email, no
   `issueInvitations`.** Ticked changes in `updateItems`. A member with a login is never changed by an
   import except a blank phone or mailing address being filled (the person's own data otherwise).
3. **Owner links**: one `createItems("hoa_member_units")`: `member_id`, `unit_id`, `member_type:
   "owner"`, `is_primary_unit` (slot 1 only, and only when the home has no current primary),
   `start_date` = owned since (or null), `status: "published"`. An existing link with no `start_date`
   and an owned-since in the file is set through `owned-since.ts` (its guards and its
   `owner_start_set` ledger line, author the importer) — `writeOwnedSince`, the writer PB.9b's sheet uses.
4. **The import record**: `setup_imports` `status: "imported"`, `counts`, `made` (the ids of every
   unit, member and link it created, for Undo), `balances` (the plan's balance lines, for 5.2).
5. One `org_audit_log` line "Imported 28 homes and 41 owners from payhoa-units.xlsx" (board only). No
   bell, no email.

Authors: Directus stamps `user_created` with the app token's user; the import writes `created_by` on
`setup_imports` and the audit line names the person (standing constraint).

`hoa_organizations.member_count` is recomputed once at the end (`recompute-member-count`'s helper).

### 2.7 Re-import and Undo

- **The same file again**: every home and owner is `same`; the preview says "Nothing new in this
  file: 28 homes and 41 owners are already here." and Import is disabled. A `clientKey` replay answers
  the first import.
- **An edited file**: new homes and owners are made; changes are listed with a tick each, unticked
  when the app's value is not empty (a person chooses which wins), ticked when it is empty (filling a
  blank). Nothing in "Not in this file" changes.
- **Undo This Import** (on the import's row in the history list, admins): only while nothing made by
  it is used — no charge, payment, schedule line billing it, opening adjustment, login, invitation,
  vehicle, pet, lease, board term or request on any unit or member it made, and no later import
  matched to them. Deletes its links, members and units (in that order, one batch each) and marks the
  import `undone`. Otherwise 409 `import_in_use` naming what is in the way. Field changes are not
  undone (they are listed in the record with their old values for a person).

### 2.8 Screens

**1280** (a centred dialog, 48 rem, three steps: File → Columns (only if needed) → Check):

```
┌ Import homes and owners ───────────────────────────────────────── 3 of 3 · Check ┐
│ payhoa-units.xlsx · 28 rows                                    [Change Columns]   │
│ 26 new homes · 2 already here · 41 new owners · 1 row with a problem              │
│ Nobody is invited and nobody is emailed. You invite owners when you are ready.    │
│ ┌──────┬──────────────────────┬─────────────────┬──────────┬──────────────┬─────┐ │
│ │ Unit │ Owners               │ Email           │ Since    │ Balance      │     │ │
│ ├──────┼──────────────────────┼─────────────────┼──────────┼──────────────┼─────┤ │
│ │ 101  │ New · Ana Ruiz       │ ana@…           │ 2019-04  │ $533.33 Op   │ New │ │
│ │      │ New · Luis Ruiz      │ —               │ 2019-04  │              │     │ │
│ │ 102  │ Same · Sam Ortiz     │ sam@…           │ —        │ —            │  ✓  │ │
│ │ 4B   │ ⚠ Unit 4B is in the file twice (rows 7 and 19)               │ Fix │ │
│ └──────┴──────────────────────┴─────────────────┴──────────┴──────────────┴─────┘ │
│ Not in this file: Unit 305 (Kim Lee). Left as is.                                │
│ 3 custom columns are not imported: Custom Field, Custom field, Custom field       │
│ Balances (5 homes, $2,140.00) are checked on the next screen, Balances.          │
│                                         [Back]  [Download Problems]  [Import 27]  │
└───────────────────────────────────────────────────────────────────────────────────┘
```

Filters above the table: All · New · Changes · Problems. A change row expands to its fields with a
tick each. **Download Problems** gives the file's own rows with a `Problem` column added, to fix and
upload again.

**375** (a full-height bottom sheet; the same steps):

```
Import homes and owners          3 of 3
payhoa-units.xlsx · 28 rows
26 new · 2 here · 1 problem
Nobody is invited or emailed.
[ All | New | Changes | Problems ]
┌───────────────────────────────┐
│ 101            New            │
│ Ana Ruiz · Luis Ruiz          │
│ Owned since Apr 2019          │
│ Balance $533.33 Operating   › │
├───────────────────────────────┤
│ 4B  ⚠ In the file twice     › │
└───────────────────────────────┘
[ Import 27 Homes ]   (sticky)
```

After import: a toast "27 homes and 41 owners imported. Nobody was invited." and, when the file had
balances, **Check Balances** opens §3's sheet with them.

**History**: a "Past imports" section at the bottom of Homes and owners (desk) or under ⋯ (phone):
file, when, who, counts, status, Download (the stored file), Undo This Import.

---

## 3. Balances on your first day, per home and per fund (package 5.2)

### 3.1 What it is

When a community switches, some owners already owe (a missed quarter, an old assessment) and some are
ahead. 5.2 puts **many homes at once** onto their accounts on the books' first day, each owed amount
in the fund it belongs to, as one ask to the board. It is the bulk face of 4.11's Balance brought
forward (desk spec §16 item 17): the same adjustment, the same posting, the same owner words.

### 3.2 Sources, and one path

| Source | Who uses it | Becomes |
|---|---|---|
| The import's balance columns (§2.3) | A community switching from PayHOA or a spreadsheet | 5.2's batch |
| The paste-in grid (home, fund, owed, fees owed, note) | Anyone with a list from the old treasurer | 5.2's batch |
| Past Years › Homes › Bring Forward Balances (PB.7/PB.7b) | A community that rebuilt its past from bank statements | PB.7's batch (already built) |
| Bring Forward a Balance, one home (4.11) | A balance the accountant confirms later | 4.11's single ask |
| Paid ahead (PB.A's paste, PB.7's Post Paid-Ahead) | Money that arrived before the start for months after it | PB.A's credit batch |

All five write `owner` opening adjustments through `opening-writers.ts` and post through
`opening-post.ts` (`broughtForwardCharges`). There is no second posting path.

### 3.3 No double counting

Before any brought-forward proposal (5.2's, and PB.7's, which today nets only paid-ahead), the pure
`netBroughtForward` subtracts, **per home per fund**, what is already there:

```
already(home, fund) = Σ amount of owner adjustments with amount > 0, fund = fund (null = Operating),
                      unit = home, status ∈ { proposed, posted }   // waiting or posted, any source
proposal(home, fund) = max(0, entered(home, fund) − already(home, fund))
```

- Entered equals already: the home is listed "Already on the account: $533.33 Operating (from Past
  Years, posted Jan 2)" and not asked again.
- Entered larger: the difference is proposed, and the line says so ("$1,066.66 owed; $533.33 already
  brought forward; asking for $533.33").
- Entered smaller: nothing is proposed and the home is listed for a person: "The list says $400.00;
  $533.33 is already on the account. A balance is never taken back here: answer it with a credit."
- Fees: the same rule on the fees part (§3.5) separately.
- **A home with a Past Years line is netted on its total across funds** (Decided, Peter 2026-12-14,
  after 5.5's review): Past Years may hold a home's whole balance in Operating, so a file that splits
  the same debt Operating/Reserve would otherwise ask for the Reserve part again. Σ asked for the home
  = max(0, Σ listed − Σ already, every fund). Each line first uses what is already in its own fund,
  then what is left in another, and then says so: "The $400.00 from Past Years is held in Operating:
  move it to Reserve with a transfer." A list that adds up to less than is there is listed once for
  the home. The asked line freezes the list's home total (`homeEnteredCents`) and **rule 24(a)**
  checks such a home's total across funds too.
- Credits (a negative entry): netted the same way against posted or waiting paid-ahead credits for
  the home (PB.7's rule, unchanged), proposed as a **paid-ahead** batch line (held in Operating; a
  credit with a fund is refused, `credit_fund`, PB.7b).

`netBroughtForward` moves into `core/shared/money/opening-balances.ts` and PB.7's
`past-books/years/[year]/brought-forward.post.ts` (through `core/server/utils/past-into-books.ts`) calls it too, so a home brought forward from the worksheet and then listed
in a PayHOA file is asked once. **Books check rule 24** (§8) proves the outcome.

**A community that skips the worksheet** uses 5.2 alone: it opens the books (4.11) with its bank
statements, keeps what it cannot split in "Opening balance under review", and brings the owners'
balances forward from the file. The owners' balances never touch the line (they are money owed, not
cash; desk spec §21.5).

### 3.4 The plan (pure)

`core/shared/money/opening-balances.ts`:

```ts
export interface BalanceEntry { line: number; home: string; fund: string | null; owedCents: number;
  feesCents: number; note: string | null; source: "import" | "grid" }
export function readBalanceGrid(text: string, funds: Fund[]): BalanceEntry[]     // tab or comma; "$1,066.66", "(400.00)" and "-400" read
export function planBalances(entries: BalanceEntry[], ctx: {
  homes: PaidAheadHome[]; funds: Fund[]; adjustments: AdjustmentRecord[]; startDate: string;
  openCharges: Array<{ unitId: string; fundId: string | null; cents: number }> }): BalancePlan
export interface BalancePlan {
  broughtForward: Array<{ line: number; unitId: string; memberId: string; unitNumber: string; owner: string;
    fundId: string | null; fundName: string; cents: number; feesCents: number; already: number; reason: string }>;
  credits: Array<{ line: number; unitId: string; memberId: string; cents: number; already: number; reason: string }>;
  listed: Array<{ line: number; home: string; words: string }>;   // smaller than already, closed fund, …
  problems: Array<{ line: number; words: string }>;               // no such home, no owner on the start date, no such fund, unreadable
  totals: { broughtForwardCents: number; feesCents: number; creditCents: number; homes: number; byFund: Array<{ fundId: string | null; cents: number }> };
}
```

- **Whose account**: the home's paying owner **on the start date** (`paidAheadHomes(links, startDate)`),
  so an owner who bought after the start is not charged the seller's debt; a home with no owner on the
  start date is a problem ("Unit 305 had no owner on Jan 1, 2027.").
- **Reason**, shown to the owner: "Balance on Jan 1, 2027, from the association's records before HOA
  Connect" plus the note when given (≤ 200 characters).
- **Fund**: `balance` alone is Operating; `balance:<fund>` names the fund by name (case-insensitive) or
  the paste's fund column; a closed fund is a problem.
- `openCharges` is read only to warn: a home that already has a live charge for the first period says
  "Unit 101 already has its January bill ($533.33). Is the $533.33 here January's? Then leave it out."
  (§3.7).

### 3.5 Fees and interest

The fees column (`fees`, "Fees Owed": old late fees, interest and costs) becomes 4.11's fees part, so
it ranks as a late fee under `interest_first` and earns no interest (D-76, 4.9c). This needs
`writeOpeningBatch` to carry fees: `BatchLineInput` gains `feesCents` (default 0), written to
`fees_amount`, and the batch item's `cents` stays the line's whole (`amount + fees`), as
`batchItemAmount` already reads it. No schema change (`fees_amount` exists).

### 3.6 Approval and posting

- **Send to the Board**: one `brought_forward` batch (and, if any, one `paid_ahead` batch) through
  `writeOpeningBatch`, document = the stored import file (or, for a grid, a PDF of the grid made by
  `renderMoneyPdf`), `year` = the start date's year − 1, `clientKey` from the sheet. The board approves
  in the money approvals queue as today ("Bring forward balances for 5 homes, $2,140.00"); the asker
  cannot decide; a one-seat board's admin may (Decided 13).
- On approval `postOpeningBatch` posts: per line, `payment_requests` `request_type:
  balance_forward`, due the posting day, `fund` set, `metadata.part` `assessments` / `fees`, the
  dedupe keys; owners get 4.11's charge-posted notice **only when the platform is not private** —
  while `OUTBOUND_EMAIL_ONLY_TO` is set the notice is held as every other send is (rule 1); the
  launch letter (§4) is how owners hear.
- Requires the books open (409 "Open the books first." with a link to the opening record).

### 3.7 The first bill and the balance

A balance brought forward is what was owed **before** the start date. The first live dues bill (4.2,
with PB.9a's installments) is billed by the schedule. The grid's warning (§3.4) catches the common
mistake of entering January's dues as an old balance. Aging: a brought-forward balance ages from its
posting day (desk §21.7), so **aging on the posting day equals the batch's total**, the plan's
done-when read on the day the board approves.

### 3.8 Screen

Money › Opening record (`/admin/payments/opening`), section **Balances on your first day**, primary
**Add Balances** (admin, Treasurer, the Secretary for worksheet asks only as PB.9c, not here: D-154).
Also reached from the import's **Check Balances** and from §5's step.

**1280** (dialog, 56 rem):

```
┌ Balances on Jan 1, 2027 ──────────────────────────────────────────────────────────┐
│ From payhoa-units.xlsx  ·  or [Paste a List]                                       │
│ 5 homes · $2,140.00 owed · $85.00 fees · 1 credit $400.00                          │
│ Operating $1,066.66 · Roof assessment $1,073.34                                   │
│ ┌──────┬─────────────┬──────────────────┬───────────┬─────────┬──────────────────┐ │
│ │ Home │ Owner        │ Fund             │ Owed      │ Fees    │                  │ │
│ ├──────┼─────────────┼──────────────────┼───────────┼─────────┼──────────────────┤ │
│ │ 101  │ Ana Ruiz     │ Operating        │ $533.33   │ $25.00  │                  │ │
│ │ 101  │ Ana Ruiz     │ Roof assessment  │ $1,073.34 │ —       │                  │ │
│ │ 204  │ Kim Park     │ Operating        │ $533.33   │ $60.00  │ $533.33 already  │ │
│ │      │              │                  │           │         │ brought forward: │ │
│ │      │              │                  │           │         │ not asked again  │ │
│ │ 307  │ Lee Chen     │ Credit           │ −$400.00  │         │ They paid ahead  │ │
│ └──────┴─────────────┴──────────────────┴───────────┴─────────┴──────────────────┘ │
│ Owners are not told until the board approves, and not while HOA Connect is private.│
│                                               [Cancel]  [Send 4 Homes to the Board]│
└────────────────────────────────────────────────────────────────────────────────────┘
```

**375**: grouped list, one card per home with its fund lines; problems first; sticky **Send to the
Board**. The paste sheet is a textarea with "Home, fund, owed, fees, note — one home per line" and a
live read below it.

---

## 4. The launch kit (package 5.3)

### 4.1 What it is

One letter and one email per household, saying: HOA Connect is how you pay now; this is what you owe
and when the next bill is due; scan this code or type this short link to pay, no account needed;
you can still mail a check. Made from the community's own name, logo and colour. The board reads one
before anything goes; the letters come out as one print-ready PDF; the emails go through the send
queue — **only to `OUTBOUND_EMAIL_ONLY_TO` while it is set**.

### 4.2 Who gets one

**A household** is the billed member (pay-link §2.1): each current owner link that is the home's
paying owner on the kit's date (`paidAheadHomes`), grouped by member, so a two-home owner gets one
letter listing both homes. The letter is addressed to every current owner of those homes ("Ana Ruiz
and Luis Ruiz"). The email goes to the billed member's address and to each co-owner on the same home
with an email, each copy carrying the **billed member's** link (the bill is the home's; D-155).
Representatives with `can_manage_billing` are copied the same way. Tenants get nothing. A household
with no email is "Letter only".

### 4.3 What a letter says

One US Letter page per household (a second page only when it lists more than six bill lines):

```
[logo]  1033 Lenox Condominium Association              Pay online
        1033 Lenox Ave, Miami Beach, FL 33139        ┌──────────┐ Scan with your
                                                      │ QR 144pt │ phone's camera, or
Ana Ruiz and Luis Ruiz                                │          │ go to
2650 NW 5th Ave, Apt 3                                └──────────┘ hoaconnect.app/p/K7M2-QX9R-4T
Miami, FL 33127                   (window-envelope position)        Works until Mar 3, 2027

December 18, 2026

Dear Ana and Luis,

<intro paragraph — the board's words, editable, default below>

Unit 101
  Balance on Jan 1, 2027 · Operating                      $533.33
  Balance on Jan 1, 2027 · Roof assessment              $1,073.34
  January 2027 dues (1 of 3 for Jan–Mar) · due Jan 1     $533.33
  ───────────────────────────────────────────────────────────────
  To pay now                                            $2,139.00
  Your dues: $1,600.00 a quarter, billed monthly: $533.33, $533.33, $533.34.

Three ways to pay
  1. Scan the code. You see your bill and pay by bank ($3.00) or card (3%). No account needed.
  2. Type the short link above into any browser.
  3. Mail a check to <payment address>, with your unit number on it.

Want autopay or receipts in one place? After you pay you can create an account. It's optional.

Questions: <treasurer's name or the community email> · <phone>
<sign-off — "The Board of Directors", editable>
```

- **Figures** come from the quote (`quote.ts`) for the household on the kit's date, as the pay page
  shows them, plus the next charge the schedule will post (`planDuesRun` for the next period when no
  charge exists yet). "To pay now" is the quote's total for what is due on or before the kit's date
  + 30 days. When nothing is owed: "Nothing is owed today. Your first bill, $533.33, is due Jan 1."
- **The pay block** is `drawPayBlock` at 144 pt from `issuePayLinks(orgId, memberIds, "letter")`.
  In test mode its first line reads "Pay online (test)". When `issuePayLinks` returns `null` for a
  household (links off, no live account, demo, QuickBooks leads, an inactive member), the block is
  left out and the kit's check (§4.5) names the household and why — the kit can still be made, but
  §5's step stays open while any household lacks a code.
- **Fees** are the community's settings (Decided 2), read from the same place the pay sheet reads
  them; a community absorbing the fee says "No fee".
- **Payment address** for checks: `payment_instructions` when set, else the community's own address.
- **Mailing address**: the billed member's `mailing_address`, else the home's `address`, else the
  community's address with the unit number. Placed for a #10 double-window envelope (address block at
  0.875" from left, 2" from top, 4" × 1").
- **Branding**: logo (`settings.logo`), name, address; `settings.colors[0].primary` on the rule lines
  and the headings only (black text, for printing).
- **Language**: English. A second language is out of scope (§11).

Default intro (editable, ≤ 1,200 characters, plain text with blank-line paragraphs):

> Starting January 1, 2027, the association collects dues and assessments through HOA Connect. You can
> pay from this letter in about a minute: scan the code or type the short link, and pay by bank
> transfer or card. Each payment shows exactly where your money goes: operating costs, reserves and
> assessments.

### 4.4 What an email says

Subject "How to pay your dues to <community> from January" (editable). Body: the same intro, the bill
lines, one button **See Your Bill and Pay** (the pay link URL), the short link under it as text, the
three ways to pay, and the community's email footer (`email-branding.ts`). No PDF attached (the
letter is for paper; D-156). The pay link in the email is the same link as the letter's (minted once,
`source: "letter"`, reused by every email in the next 30 days, pay-link D-103).

### 4.5 The kit record and its checks

`launch_kits` (§9), one **current** kit per community (a new kit marks the old one `replaced`):

- **Make the Kit** (admin, Treasurer): reads every household, mints or reuses their links in one
  `issuePayLinks` call, computes each letter's figures, and stores `as_of`, `intro`, `subject`,
  `sign_off`, `households` (count), `letters_only`, `no_code` (`[{ memberId, why }]`), `total_cents`.
  Nothing is sent and no file is stored yet.
- **Checks shown before Download and Send**: households with no code and why; homes with no
  household (no owner on the date); households with no mailing address ("Letter goes to the unit");
  households with no email ("Letter only"); a household whose letter says "Nothing is owed" while
  its home has no schedule ("No dues set up for Unit 12"); links expiring before `as_of` + 45 days
  ("Mint fresh links: these expire Feb 2").
- **Preview** (§4.6) must be opened once for this kit before Send is enabled (`previewed_at/by`).
  Download needs no preview (the board prints a proof).
- **Download Letters**: `GET /api/org/setup/launch-kit/letters.pdf` renders every letter in one PDF
  with `renderMoneyPdf([...])`, in unit order, ≤ 500 households (more → `?part=2`), and stores the PDF
  in the community's files (Records › Launch, board audience) on the kit as `letters_file`. Regenerating
  after a payment changes the figures; the kit says "Figures as of Dec 18, 2026, 4:12 PM. Make It
  Again for today's."
- **Changes after Make**: editing the intro or subject keeps the kit and clears `previewed_at`. A
  payment, an import or a balance posted after `as_of` shows "Figures have changed since this kit was
  made" with **Make It Again**.

### 4.6 The preview

**Preview a Letter**: a household picker (search by unit or name; defaults to the first with
something owed), then the letter as a PDF in the browser (`letter.pdf?memberId=`), page one, and the
email rendered as HTML beside it at the desk (below on a phone). **Email Me This Preview** sends that
household's email to the **asker's own address** (their member email), subject prefixed "[Preview]",
the pay link replaced by the same link with `?preview=1`, which the pay page shows read-only with a
banner "Preview: payments are turned off on this link" (no intent route accepts it). If the asker's
address is not allowed by `OUTBOUND_EMAIL_ONLY_TO`, the button is disabled with "Previews go only to
<allowed addresses> while HOA Connect is private." Opening the preview stamps `previewed_at/by`.

### 4.7 Sending, and private mode

**Send to N Households** (admin; the Treasurer seat too, D-157) opens a confirm sheet:

- Private (the server answers `private: true` when `outboundAllowList()` is not null): "HOA Connect is
  private. This send will go only to peter@… — 0 of 34 owners will receive it. Owners get nothing
  until Peter turns private mode off." The primary reads **Send to Allowed Addresses Only**.
- Not private: "34 emails to 41 addresses. 6 households get a letter only. Sent from
  <community> <no-reply@…>, replies to <email>." Primary **Send 34 Emails**.

The send is one `hoa_emails` row (kind `launch_kit`, the kit's id) enqueued through
`email-send-enqueue.ts`: one `hoa_email_recipients` row per address, each with its rendered
personalisation (the household's lines and link), `send_key = launch:<kitId>:<memberId>:<address>`
so a second press writes nothing new. **The private check is made at enqueue, per row, by the kit
itself**, not left to `sendgrid.ts`: a row whose address is not allowed is written `suppressed` with
reason `private` and never claimed, so the kit's counts read "34 held (private), 1 sent to
peter@…", never "35 sent" (the allow-list reports a held message as accepted, §0). The tick
delivers allowed rows as any send.

The kit shows the send's progress from the queue's progress route (spec-email-send-queue §5.4):
queued, sent, failed, suppressed (private / bounced / opted out). Essential mail: the launch email is
transactional (it is about money owed), so community-email opt-outs do not suppress it; a bounced
address does.

**The send never ticks "Letter sent"** (§5): that step is the board's own tick after it mails the
paper letters.

### 4.8 Screen

Setup › Go live with payments › **Launch letter** (`/[slug]/admin/payments/launch`), also from §5.

**1280**:

```
┌ Launch letter ─────────────────────────────────────────────────────────────────────┐
│ ● Private: emails go only to peter@… until Peter says otherwise.                    │
│ Figures as of Dec 18, 2026, 4:12 PM · 34 households · $18,420.00 to pay now          │
│ [Make It Again]                                                                      │
│ ┌ Letter text ─────────────────────────┐  ┌ Preview · Unit 101 · Ana Ruiz ▾ ─────────┐ │
│ │ Subject  How to pay your dues…       │  │ ┌──────────────────────────────────────┐ │ │
│ │ Intro    Starting January 1, 2027,…  │  │ │  [letter page, PDF]                  │ │ │
│ │ Sign-off The Board of Directors      │  │ │                                      │ │ │
│ │ [Save]                               │  │ └──────────────────────────────────────┘ │ │
│ └──────────────────────────────────────┘  │ [Email Me This Preview]                  │ │
│ Checks                                    └──────────────────────────────────────────┘ │
│  ⚠ 2 households have no pay code: Unit 12 (no owner email … no, inactive member) ›    │
│  ● 6 households get a letter only (no email) ›                                         │
│  ● 3 letters go to the unit (no mailing address) ›                                     │
│                                   [Download 34 Letters (PDF)]  [Send to 28 Households] │
│ Sends: Dec 18 · 28 queued · 27 held (private) · 1 sent to peter@…                      │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

**375**: the status line and facts; Letter text as a row opening a sheet; Preview as a row opening
the PDF full-screen with Email Me This Preview; Checks as a list; Download and Send as two full-width
buttons, Send second; sends as rows.

---

## 5. Go live with payments (package 5.4)

### 5.1 Where

A second section on the setup checklist home, **Go live with payments**, shown when payments is on
(`moduleOn(modules, "payments")`), under the existing "Set up your community" steps; and a page
`/[slug]/admin/payments/go-live` (Money hub link while any required step is open). It is separate
from **Go live** (`launched_at`, spec-setup-progress): a community can be launched (running) and
still be getting payments ready, or the reverse.

### 5.2 The steps

Pure `core/shared/home/payments-launch.ts`, `paymentsLaunch(org, counts, marks)`, the same shape as
`setupProgress` (`key`, `label`, `detail`, `required`, `done`, `path`, `by`, `at`). In order:

| Key | Step | Req. | Ticks itself when | Opens |
|---|---|---|---|---|
| `payouts` | Payouts connected | yes | `connect_onboarding_status = active` and `connect_payouts_enabled` (test mode: the test account's) | Setup › Payments |
| `funds` | Funds and accounts named | yes | every active fund has a name and, from Phase 6 on, a payout account; until Phase 6, at least Operating exists and is active. `detail` "Operating · Reserve savings · Roof assessment" | Money › Funds |
| `law` | The law your community follows | no in Phase 5 | Phase 6.0's field is set (Decided 11). Until 6.1's schema exists the step shows `state` and `regime` read-only ("Florida · Condominium") with a link to Settings and is never required | Settings › Organization |
| `homes` | Homes and owners in | yes | units ≥ `declared_units` (or ≥ 1) and every active unit has a current owner link; `detail` "28 homes · 2 without an owner" | Homes and owners (Import) |
| `owned_since` | Owners' start dates | no | every current owner link has `start_date` (PB.9b); `detail` "6 owners without a date" | Homes and owners, filtered |
| `books` | Books opened | yes | `books_start_date` set (4.11) | Opening record |
| `balances` | Balances on your first day | yes | no brought-forward or paid-ahead batch is waiting, and either one has posted or a person ticked **No Old Balances** | Opening record › Balances |
| `dues` | Dues set up | yes | an active schedule group whose first due date is on or after the start date | Money › Recurring |
| `fees` | Late fees and interest | no | the late-fee settings were saved once (`late_fee_history` not empty) or a preset applied | Setup › Payments › Late fees |
| `kit` | Launch letter checked | yes | the current kit has `previewed_at` and no household lacks a code | Launch letter |
| `letter_sent` | **Letter sent** | yes | **a person ticks it** (§5.3) | Launch letter |
| `owners_invited` | **Owners invited** | no | **a person ticks it** (§5.3) | Members › Invite |
| `first_payment` | First payment received | yes | any `payment_transactions` `status: succeeded`, not a credit memo, dated on or after the start (test-mode payments count in a test-mode community) | Money › Collections |

`required` tally and a facts line: "8 of 11 done · next: Launch letter checked". The section is
done when every required step is; it then collapses to one line "Payments are live since Jan 3" (the
first payment's date) and stays reachable.

### 5.3 The two steps people take themselves

**Letter sent** and **Owners invited** are not things the app does: Peter or the board mail the
letters and invite owners when they choose. Each step has **Mark as Done** (admin, Treasurer) with
a date (today by default) and an optional note ("Mailed 34 letters Dec 20"), and **Undo** (the person
who marked it, or an admin). The mark is stored in `hoa_organizations.payments_launch` (§9) as
`{ letter_sent: { at, by, note }, owners_invited: { at, by, note }, no_old_balances: { at, by } }`, with
an `org_audit_log` line each. Marking "Owners invited" **invites nobody**. While private, the step's
detail reads "HOA Connect is private: invitations would go only to peter@…" and Mark as Done still
works (it records what the board did elsewhere).

**The existing "Members invited" step** (setup progress) is already done when a community has more
than one member row, so an import ticks it without inviting anyone. Its label becomes **"Members
added"** (D-158) so the setup checklist does not say "invited" about an import; the detail says
"41 members, 0 invited".

### 5.4 Route

`GET /api/org/setup/payments-launch?orgId=` (admin, `money:read` seats, the Secretary): one batched
read — the org (`connect_*`, `books_start_date`, `payments_launch`, `late_fee_history`, `state`,
`regime`, `declared_units`, `modules`), counts (active units, units with a current owner, owner links
without a start date, active funds, active schedule groups starting on or after the start, waiting
and posted opening batches, succeeded payments since the start), the current kit
(`previewed_at`, `no_code` length). Answers `paymentsLaunch(…)` plus `private: boolean`.

`POST /api/org/setup/payments-launch/mark` `{ orgId, step: "letter_sent" | "owners_invited" |
"no_old_balances", done: boolean, at?, note? }` (admin, Treasurer; `no_old_balances` refused while a
batch is waiting).

### 5.5 Screen

**1280** (a card on the checklist home and the page):

```
┌ Go live with payments ─────────────────────────────── 8 of 11 · next: Launch letter ┐
│ ✓ Payouts connected            Test account ••4242 · payouts on                      │
│ ✓ Funds and accounts named     Operating · Reserve savings · Roof assessment         │
│ ○ The law your community follows  Florida · Condominium (set in Phase 6)  optional › │
│ ✓ Homes and owners in          28 homes · every home has an owner                    │
│ ○ Owners' start dates          6 owners without a date                    optional › │
│ ✓ Books opened                 Jan 1, 2027 · $2,500.00 under review                  │
│ ✓ Balances on your first day   5 homes · $2,140.00 · approved Dec 16                 │
│ ✓ Dues set up                  $1,600.00 a quarter, billed monthly                   │
│ ○ Launch letter checked        Preview one letter first                           › │
│ ○ Letter sent                  You mail the letters.            [Mark as Done]       │
│ ○ Owners invited               Private: nobody is invited.      [Mark as Done]  opt. │
│ ○ First payment received                                                             │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

**375**: the same list as grouped rows (44 px), the next required step first and highlighted, done
steps collapsed under "8 done"; Mark as Done opens a small sheet with the date and note.

---

## 6. Decided 11: the law the community follows

Peter, 2026-12-13: each community picks the law it follows by region (Florida 718 condominium / 720
HOA). **Its field and behaviour are Phase 6.0's.** Phase 5 only shows where setup asks for it:

- §5's `law` step, optional and never blocking in Phase 5, reads 6.0's field once 6.1's schema
  exists (gated like every new field: `liveFieldsOf`), and until then shows the existing `state` and
  `regime` read-only.
- The import (§2) does not ask: a file has no law in it.
- The launch letter does not mention the statute.
- 4.9's `collection_rules_preset` stays a one-time preset; §5's `fees` step links to it and does not
  read the law.

For 6.0 (a note, not a decision here): `hoa_organizations` already has `state`, `regime`
(`condominium`/`hoa`/`coop`) and `governing_statute`; 6.0 should say whether its region picker is
these fields or a new one, so a community is not asked twice.

---

## 7. Routes (all new routes under `core/server/api/org/setup/`, one batched read each)

| Route | Who | Does |
|---|---|---|
| `GET setup/import/template.csv` | admin | Our CSV template (§2.2) |
| `POST setup/import/preview` (multipart `orgId`, `file`, `columnMap?`) | admin | Reads the file (§2.2), `guessMap`, `planHomeImport`; stores nothing. Answers `{ state: "needs_map" \| "planned" \| "unreadable", headers, samples, map, plan }` |
| `POST setup/import` (multipart + `clientKey`, `fingerprint`, `apply: [changeIds]`) | admin | Re-plans; 409 `plan_changed` if the fingerprint differs; writes §2.6; stores the file in Records › Imports (board) and the `setup_imports` row. Replay of `clientKey` answers the first |
| `GET setup/imports?orgId=` | admin | Past imports |
| `POST setup/imports/[id]/undo` | admin | §2.7; 409 `import_in_use` naming what is in the way |
| `GET setup/imports/[id]/file` | admin | The stored file |
| `POST money/opening/balances/preview` `{ orgId, importId? , text? }` | admin, Treasurer | `planBalances` from the import's stored lines or the pasted grid |
| `POST money/opening/balances` `{ orgId, clientKey, importId?, text?, fingerprint }` | admin, Treasurer | 409 books not open; re-plans; `writeOpeningBatch` once for `brought_forward` (with `feesCents`) and once for `paid_ahead` if any (`clientKey:bf`, `clientKey:pa`); answers both approvals |
| `GET setup/launch-kit?orgId=` | admin, Treasurer, `money:read` seats | The current kit, checks, sends, `private` |
| `POST setup/launch-kit` `{ orgId, intro?, subject?, signOff? }` | admin, Treasurer | Make (or Make It Again) |
| `PATCH setup/launch-kit/[id]` | admin, Treasurer | Edit text (clears `previewed_at`) |
| `GET setup/launch-kit/[id]/letter.pdf?memberId=` | as GET | One letter; stamps `previewed_at/by` |
| `GET setup/launch-kit/[id]/email?memberId=` | as GET | The rendered email HTML |
| `POST setup/launch-kit/[id]/preview-email` `{ memberId }` | admin, Treasurer | §4.6 to the asker only; 403 `not_allowed_private` when the asker is not on the allow-list |
| `GET setup/launch-kit/[id]/letters.pdf?part=` | admin, Treasurer | §4.5 |
| `POST setup/launch-kit/[id]/send` `{ clientKey }` | admin, Treasurer seat | §4.7; 409 `not_previewed`, 409 `kit_changed` |
| `GET setup/payments-launch`, `POST …/mark` | §5.4 | §5.4 |

The pay page: `GET /api/pay/[token]?preview=1` answers as today with `preview: true`; `quote` and
`intent` refuse a preview token's request (403 `preview`). A preview is a query flag on a real link,
not a different token, so it needs no new secret; the intent refusal is the guard.

---

## 8. Books check

**Rule 24, opening balances (plan §8: "opening balances (5)")**, added to the books check:

- No home has, in one fund, a **posted** brought-forward total that came from two sources for the
  same debt: for each home and fund, Σ posted brought-forward ≤ the largest entered figure on any
  source that names it (import line, grid line, worksheet snapshot, single ask). A failure names the
  home, the fund and the adjustments.
- Every 5.2 adjustment (`client_key` starting with an import's or grid's key) equals its source line
  (`setup_imports.balances` or the stored grid) to the cent.
- No brought-forward charge is due before the books' start date (rule 20's, unchanged) and none is
  owed by a member who did not own the home on the start date.
- Every member an import made has no `hoa_invitations` row created by the import (an invitation made
  later by a person is fine: its `date_created` is after the import's).

Rules 20 and 23 are unchanged.

---

## 9. Schema: `scripts/add-onboarding-fields.ts` (package 5.1a, stop for Peter to apply)

Idempotent, dry run by default, `pnpm add:onboarding-fields`. No Directus policy on the new
collections (server token only); both join `core/shared/export/collections.ts` (`FULL_ONLY`) and
`SERVER_ONLY_COLLECTIONS`. Hand-written types; after the apply, `pnpm snapshot:layout` and
`pnpm generate:types` must match. Reads name the new fields only once they exist (`liveFieldsOf`).

| Collection / field | Type | Notes |
|---|---|---|
| `hoa_units.address` | json, null | `{ line1, line2, city, state, zip }`; the unit page shows and edits it (5.1) |
| `hoa_units.account_number` | string(60), null | PayHOA's "Unit title/Account Number"; unique per org (checked by the route, not the database) |
| `hoa_members.import_ref` | string(80), null | `<importId>:<line>:<slot>`; written once; lets a retried import find what it made |
| `setup_imports` (new) | — | `id` uuid, `organization` m2o, `kind` (`homes`), `status` (`imported`/`undone`), `file` (directus_files), `file_name`, `file_sha256`, `column_map` json, `client_key` string unique (`<org>:<key>`), `fingerprint`, `counts` json, `made` json (`{ units, members, links }` ids), `changes` json (applied changes with old values), `balances` json (the plan's balance lines), `created_by` m2o users, `date_created`, `undone_at`, `undone_by` |
| `launch_kits` (new) | — | `id` uuid, `organization` m2o, `status` (`current`/`replaced`), `as_of` timestamp, `subject`, `intro` text, `sign_off`, `households` int, `letters_only` int, `no_code` json, `total_cents` int, `letters_file` (directus_files, null), `previewed_at`, `previewed_by`, `email` m2o `hoa_emails` (null until sent), `created_by`, `date_created` |
| `hoa_organizations.payments_launch` | json, null | §5.3's marks |
| `hoa_emails.kind` choices | + `launch_kit` | only if `kind` is a closed choice list today (the script checks and adds the choice; else nothing) |
| `hoa_email_recipients` suppression reason | + `private` | the same: added only where a closed choice list needs it |

Closed to HOA Admin's direct write (as 4.11's opening fields): `payments_launch`, `account_number`,
`address` stay editable through the app's routes only; the script removes any direct write rule on
them it finds and reports it in the dry run. Nothing on `hoa_members` beyond `import_ref` changes.

5.2 needs **no** schema (`fees_amount`, `fund`, `client_key` exist). 5.4 needs only
`payments_launch`, which is in 5.1a.

---

## 10. Build order (replaces the plan's 5.1–5.5 rows)

Same conductor rules (plan §7). One writer at a time.

| Id | Model | Depends | Files in scope | Tests | Done when |
|---|---|---|---|---|---|
| **5.1a** | Sonnet | 5.0 | `scripts/add-onboarding-fields.ts`, `scripts/lib/onboarding-fields.ts`, `tests/scripts/add-onboarding-fields.test.ts`, `core/types/directus.ts`, `core/shared/export/collections.ts`, server-only list, `package.json` script | Fake client: dry run makes GETs only; a rerun finds nothing; a field of another type aborts; no policy on the two collections | Dry run shown. **Stop for Peter to apply**; then `snapshot:layout`, `generate:types` matches |
| 5.1 | Sonnet | 5.1a | `core/server/utils/xlsx-read.ts`, `core/shared/units/home-import.ts`, `core/server/api/org/setup/import*`, `imports/*`, `app/components/Setup/HomeImport*.vue`, Homes and owners page action and Past imports, unit page address and account number, `owned-since.ts` reused | Reader: PayHOA's blank template with five sample rows (a fixture built from the real header row, §0), a CSV with BOM and quoted commas; plan: each §2.5 match and problem; the same file twice plans nothing; an edited file plans only the difference; a two-home owner is one member; an import writes no `hoa_invitations` row and calls no mail function (spy); Undo refused once a charge exists; a retried import after a failure between members and links makes no duplicate (`import_ref`) | PayHOA's blank template with five sample rows imports on a test org; the same file again adds nothing; nobody is invited. Walked at 375 and 1280 |
| 5.2 | Opus | 5.1, PB.7b | `core/shared/money/opening-balances.ts` (`readBalanceGrid`, `planBalances`, `netBroughtForward`), `opening-writers.ts` (`feesCents`), PB.7's `brought-forward.post.ts` calling `netBroughtForward`, `money/opening/balances*`, `Payment/OpeningBalances*.vue`, books rule 24 | Each §3.3 case to the cent (equal, larger, smaller, credit, fees); a home brought forward in Past Years and then in an import is asked once; a home sold after the start date charges the owner on the start date; a fund named in a column; a closed fund refused; rule 24 fails on a seeded double | Aging on the posting day equals the batch total; an import with five balances across two funds is one approval; books green |
| 5.3a | Sonnet | 5.2 | `core/server/utils/launch-letter.ts` (layout with `renderMoneyPdf` and `drawPayBlock` at 144 pt), `core/shared/money/launch-kit.ts` (households, figures, checks: pure), `setup/launch-kit` GET/POST/PATCH, `letter.pdf`, `letters.pdf`, `email`, the pay page's `preview=1`, `app/pages/[slug]/admin/payments/launch.vue` | Households: a two-home owner one letter, co-owners named, tenants none; figures equal the quote; nothing-owed wording; a `null` link names the household; QR decodes to the link (decode the matrix in the test); the preview token is refused by `intent` | A 10-home test org produces a 10-page PDF whose codes open each household's bill (scanned on a phone in the review) |
| 5.3b | Opus | 5.3a | `setup/launch-kit/[id]/preview-email`, `/send`, the enqueue's per-row private check (`email-send-enqueue.ts`), `launch_kit` kind and `private` reason in the queue's counts | With the allow-list set: a send to 10 households writes 10 rows, delivers only Peter's, the rest `suppressed: private`; a second press writes nothing; preview to a non-allowed asker 403; without the allow-list every allowed row is delivered (mocked SendGrid) | The send reaches only `OUTBOUND_EMAIL_ONLY_TO`; the kit's counts say so |
| 5.4 | Sonnet | 5.1–5.3b | `core/shared/home/payments-launch.ts`, `setup/payments-launch*`, the checklist card and page, "Members added" relabel in `setup-progress.ts` | Each step's done rule from fixtures; the two marks write, undo and log; `no_old_balances` refused while a batch waits; `law` absent from the required tally | Each step links to its screen and ticks itself; "Letter sent" and "Owners invited" only by a person |
| 5.5 | Opus | all | Review | Full suite, typecheck, lint, audits, `check:books` (rule 24) on payments-test, demo, demo-classic; walks at 375 and 1280 as admin, Treasurer, a board seat; the end-to-end case (§12) on a test org | Clean |

5.1a can be dry-run beside 5.0's review; 5.3a's pure part (`launch-kit.ts`) can be written beside
5.2 (different files), but one writer at a time in the checkout.

---

## 11. Left out on purpose

- **Mailing the letters for the board** (a print-and-post service). A paid add-on idea for platform
  income (§12 N6), not Phase 5.
- **A second language** for the letter and email.
- **Importing payment history** from PayHOA: past years are the worksheet's (PB) or a reference
  ledger (PB.7a), never live payments.
- **Importing tenants, vehicles, pets** from a file: the template has custom fields for them; they
  are listed as not imported.
- **Inviting from the import**: the Members page's invite stays the one way to invite.

---

## 12. Decisions

Adopted unless Peter objects (D-150 to D-160); the **Needs Peter** rows were decided by Peter on 2026-12-13, all as recommended.

| # | Decision | Recommendation / status |
|---|---|---|
| D-150 | Read `.xlsx` with a small hand-written reader on `node:zlib`, no new dependency | Adopted. If the reader proves fragile on real files, the fallback is "Save as CSV" |
| D-151 | Who imports | Admins; the Secretary once `records:keep` is read here (PB.9c). Treasurer no (homes and owners are records, not money) |
| D-152 | PayHOA's custom fields | Not stored; listed |
| D-153 | Names | Split at the last space; companies and trusts kept whole |
| D-154 | Who brings balances forward | Admin and Treasurer (`money:bill`), as 4.11 |
| D-155 | Co-owners' email | Every owner of the home with an email gets the launch email, each with the billed household's link |
| D-156 | Email attachment | None; the email has the button and the lines |
| D-157 | Who sends the kit | Admin and the Treasurer seat |
| D-158 | Setup's "Members invited" | Renamed "Members added"; its done rule unchanged |
| D-159 | Preview link | A real link with `?preview=1`; `intent` and `quote` refuse it |
| D-160 | Imported owners | `status: active` (`issuePayLinks` refuses a member that is not active, so a `pending` owner would get no code), no login, no invitation, the Member role on the row |

| # | Needs Peter | Recommendation |
|---|---|---|
| **N1** | **1033 Lenox's homes and owners are already in HOA Connect** (28 units, 89 members, 80 links from the legacy-site migration). Does 1033 run the import at all? | **No file import for 1033.** Use 5.1's matching only as a check: Peter exports the current list (or a spreadsheet he keeps) and imports it; it should plan "Nothing new" plus any missing emails, addresses and owned-since dates as ticked changes. Test 5.1 itself on a test org with PayHOA's template **Decided (Peter, 2026-12-13): as recommended.** |
| **N2** | **Does a balance import need the board's approval** when a community is switching and the board itself typed the list? | **Yes, always one approval for the batch** (as 4.11, PB.A and PB.7). A one-seat board's admin can approve (Decided 13), so it never blocks **Decided (Peter, 2026-12-13): as recommended.** |
| **N3** | **What the letter calls "To pay now"**: everything owed today, or also the first dues bill not yet posted | **Both, in two lines**: what is owed today (brought-forward balances), and the first bill with its due date. "To pay now" totals only what is due within 30 days of the kit **Decided (Peter, 2026-12-13): as recommended.** |
| **N4** | **Pay links on a letter expire after 60 days** (Decided 4). A letter on the fridge stops working | **Keep 60 days.** The letter prints "Works until <date>" and the community's own payments address as a fallback; the expired page already offers "Email Me a New Link" (pay-link §2.6). Make It Again before each mailing **Decided (Peter, 2026-12-13): as recommended.** |
| **N5** | **When private mode ends**: the only switch is unsetting `OUTBOUND_EMAIL_ONLY_TO`, platform-wide | **Keep it platform-wide for 1033's launch** (Peter turns it off himself). A per-community "private" switch is a later package if a second community launches while another must stay private **Decided (Peter, 2026-12-13): as recommended.** |
| **N6** | **Platform income**: offer to print and mail the launch letters for a fee, and a "switching service" (we import and check for the board) | **Later, not Phase 5.** Note both as income ideas for the platform pricing decision outside this plan **Decided (Peter, 2026-12-13): as recommended.** |
| **N7** | **Owned since for the first owner**: PayHOA's template has no such column; a community without dates gets owner links with no start, which PB.9 refuses for sharing past years | **Leave it optional**; §5's `owned_since` step names the homes, and PB.9b's per-home "Owned this home before <year>" stays the fix **Decided (Peter, 2026-12-13): as recommended.** |

---

## 13. The end-to-end case (the review walks it on a test org)

1. A test org with Operating, Reserve savings and Roof assessment funds, payouts on in test mode.
2. Import PayHOA's template with 10 homes (two co-owned, one owner owning two homes, one company, one
   row with a duplicate unit). Preview: 9 homes, 11 owners, 1 problem. Import 9. No invitation, no
   email in the log. Import the same file: nothing new.
3. Open the books Jan 1 (4.11) with $40,000.00 bank, $30,000.00 Operating, $10,000.00 Reserve.
4. Balances: the file's columns give 3 homes owing (one in Roof assessment) and one credit; one of
   them already brought forward from Past Years — asked for the difference only. One approval; the
   Treasurer approves; aging on the day equals the batch.
5. Dues: $1,600 a quarter billed monthly (PB.9a), Operating $1,280 / Reserve $320.
6. Launch kit: Make; checks list one household with no email; preview Unit 101; Email Me This
   Preview reaches Peter; Download gives 9 letters (one two-home owner) with codes that open the
   right bills on a phone; Send writes 10 rows, 1 delivered to Peter, 9 held (private).
7. Go live with payments: everything ticked but Letter sent, Owners invited and First payment. Mark
   Letter sent. Pay Unit 101 from its letter's code with a test bank: First payment ticks.
8. Books check green, rule 24 checking 4 lines.
