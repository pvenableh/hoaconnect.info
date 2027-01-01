# Contract alerts: before a contract renews or ends

A contract that renews by itself is decided on its notice deadline, months before
its end date. The board should hear while it can still act.

The case this is for: three years, ending January 18, 2027, renewing a year at a
time unless the board gives written notice 90 to 120 days before. Notice could be
given from September 20 to October 20, 2026. Nobody was told.

## Peter's choices

Made January 1, 2027.

1. **Who is told**, besides admins and the board: property managers, everyone
   assigned to the project the contract is connected to, and one person named on
   the contract ("Also tell"). Not the vendor's own login: it would tell the
   vendor the board is thinking of leaving.
2. **When**: 30 days before notice can first be given, when it can be given, 14
   days before the last day, and the day after a missed one. A contract that only
   ends: 60 days before.
3. **Board members who are not admins may open the vendor page**, to read only.
   Admins make every change.

## What a contract says

New on a contract (`vendor_records`, kind `contract`):

| Field | In the form | Meaning |
|---|---|---|
| `renewal` | When it ends: Not known / It ends / It renews by itself | default `unknown` |
| `renews_months` | Renews for | the length of each new term, in months |
| `notice_by_days` | Last day to give notice, in days before it ends | the deadline |
| `notice_from_days` | First day to give notice, in days before it ends | empty: any time before the deadline |
| `also_tell` | Also tell | one more person, a member with a login |
| `handled_term`, `handled_as`, `handled_by`, `handled_at` | the buttons below | what was decided, for which term |

The days are counted back from the last day of the term. The deadline day itself
still counts as in time.

**After a renewal** nothing is rewritten. `ends_on` stays as signed, and the
current term is worked out: `ends_on` plus as many renewals as it takes to reach
today. The next term has its own notice days and its own alerts.

Only a contract marked **Went ahead**, with an end date, at an active vendor, is
watched. A proposal is not. When a change to a contract moves the end date, the
date is changed on the contract.

## The alerts

One new rule, `contract` ("Vendor contracts"), in Settings › Organization › Reminders. Like every rule
it is off until the community turns it on, at most once per person per stage
(docs/reminders.md).

| Stage | When | Says |
|---|---|---|
| `soon` | the 30 days before notice can be given | Decide soon; there is time to ask for other prices |
| `opens` | from the day notice can be given (no first day stored: 60 days before the deadline) | You can give notice now, until the deadline |
| `closing` | the last 14 days before the deadline, and the day itself (the community can change 14) | The last day to give notice |
| `missed` | the 7 days after the deadline | It will renew on this day, until that day |
| `ends` | the last 60 days, when it does not renew, or no notice days are stored | It ends, or renews, on this day |

Bell, push and email. Only one stage is due at a time, and each is sent once.

A contract that renews for less than six months at a time is month to month. It is
watched for its signed term only, or it would be told about every month.

**No burst.** Each stage is a short window around today. A deadline missed months
ago, or a contract that ended last year, is in no window and sends nothing when
the rule is turned on. It still shows on the vendor page.

## Not twice

The vendor has its own "Contract or cover ends" date, with its own reminder
(`coverage`). When that date is the same day as the end of a watched contract (as
signed, or its current term) and contract alerts are on, the older reminder stays
quiet. Another date is usually insurance, and still reminds.

## Handled

On the contract, an admin says what was decided:

- **Keep It**: alerts stop for this term, and start again for the next.
- **Notice Given**: it ends on the last day of this term. No more alerts.
- **Undo** takes either back.

For a contract that does not renew, the one button is **Handled**.

## Where it shows

- **Vendor page**: one line on the contract ("Give notice by October 20, 2026",
  "Renews January 18, 2027. The last day to give notice was October 20, 2026") and
  the buttons. It shows whether or not the rule is on.
- **Home**: the "Contracts ending" tile counts contracts as well as the vendor's own
  end date, and there is a card in "Needs you" for admins and the board while a stage is due,
  also whether or not the rule is on. It opens the vendor.

## Who sees what

Contract details are for admins and board seats. An alert to anyone else (a
manager, someone on the project, the person named) names the vendor and says to ask the board. It carries no date,
price or term, and does not link to the vendor page.

The community's own wording can fill in dates, so it is used only for people who
can open the page.

## Switching it on

`pnpm add:contract-alerts` (dry run), then `--apply`, `pnpm snapshot:layout`,
`pnpm generate:types`. Until then contracts show as they do today and no contract
alert is worked out. Nothing is filled in by the script: each contract's renewal
and notice days are entered on the contract. What would go out:
`/api/reminders/run?dry=1&org=<slug>` (docs/reminders.md §4).
