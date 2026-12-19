# Spec: "someone else is editing this", and the save-time check (as built)

> Written 2026-12-18 in package F.1 of [plan-inbox-and-presence.md](plan-inbox-and-presence.md), from the code
> after PR.0 to PR.3b and a walk on the Payments Test community. Track IN is [spec-inbox.md](spec-inbox.md).

## 1. What it is

Two pieces that work together:

- **Presence warns.** A shared editor announces itself while it is being edited, and shows who else has the same
  editor open: "Dana is editing this too". It never locks: a lock held by a tab left open would block a volunteer
  board with nobody to release it.
- **The save check prevents the lost change.** A guarded save sends the `date_updated` it loaded; if the row moved,
  the server answers 409 and the editor asks the second saver to choose.

Only editing is tracked. Viewing a record announces nothing, and channel presence (who is reading a channel) is a
separate, older thing left as it was.

## 2. Presence

| Piece | Where | What |
|---|---|---|
| Collection | `hoa_presence` | `presence_key` (unique), `organization`, `user`, `target_collection`, `target_id`, `beat_at`. Server-written, no Directus read for anyone, not exported |
| Rules | `core/shared/presence/rules.ts` | Beat every 15 s, good for 40 s, 5 s clock-skew allowance (`isEditingNow`); the line's wording (`editingLine`) |
| Route | `POST /api/org/presence` | `{ orgId, target_collection, target_id, leaving? }`. Staff of that org only (admin, active board seat, the org's manager), else 403. A beat updates my row by `presence_key` (creating it the first time) and reads the other fresh rows on the target, with one more read for names. `leaving` deletes my row. Answers `{ others: [{ id, name, avatar }] }`; a missing table answers no others |
| Composable | `core/app/composables/useEditingPresence.ts` | `useEditingPresence(collection, id, active, orgId)`: beats only while `active` is true and the tab is visible, sends `leaving` (keepalive) on `pagehide` and when `active` turns off, fails silently. Returns `others` |
| Line | `app/components/App/EditingPresence.vue` | Avatars and one line beside the save button, drawn only when `others` is not empty. A `verb` prop gives "is replying too" on the request reply box |

`active` means the editor is being used, not that the page is open: a page that is always an editor turns it on
at the first unsaved change, a sheet when it opens. Reading an agenda announces nothing.

## 3. The save check

| Piece | Where | What |
|---|---|---|
| Proxy | `core/server/api/directus/items.post.ts` | An `update` with `expect: { date_updated }` reads the row first and answers 409 with `data: { code: "changed", by, at }` when it moved. Without `expect` nothing changes |
| Own routes | `assertUnchanged(collection, id, expected)` in `core/server/utils/assert-unchanged.ts` | The same check for editors that save through their own route |
| Who saved | `noteSave(event, orgId, collection, ids)`, same file | Directus records a write as the token that made it. The proxy writes with the editor's own token, so `user_updated` names them. A route writes with the app's token, so after its write it notes who saved: one `hoa_presence` row per record, keyed `saved\|collection\|id` and filed under `saved:collection`, which no presence read asks for. When `user_updated` is the app token's user, the 409 names the person in a note written within 15 s of the row's stamp, or nobody ("Someone else saved changes"), never the token's user |
| Client | `core/app/composables/useSaveGuard.ts` | Holds the loaded stamp, sends it, restamps from a good save's answer, and on a 409 opens the one dialog |
| Dialog | `app/components/App/SaveConflictDialog.vue`, hosted once in `app/app.vue` | "Dana saved changes while you were editing." **Review theirs** copies what I typed to the clipboard and reloads; **Save mine anyway** sends again without `expect`. A second conflict while one is open is answered "Review theirs" |

Meeting agenda and minutes keep `useMeetingPaper`'s own check (keep mine, use theirs, copy mine) and only gained
presence.

## 4. Where it is

| Surface | File | Presence | Save check |
|---|---|---|---|
| Meeting agenda, minutes | `app/components/pages/MeetingAgendaPage.vue`, `MeetingMinutesPage.vue` | Yes, from the first unsaved change | Their own, as before |
| Governing document details | `app/components/Governing/DocumentDetails.vue` | Yes, while a field is changed | `PATCH /api/governing/documents/[id]` |
| Site builder | `app/components/pages/LandingBuilderPage.vue` | Yes, from the first change | Proxy, on the site's settings row (`block_settings`) |
| Request detail | `app/components/requests/RequestDetail.vue` | Yes: while the reply box has text ("is replying too") or the status, assignee or details sheet is open | Status and assignee: proxy, or `/api/org/inquiries/[id]/assign` and `/transition` for area inquiries |
| Homes | `app/components/pages/UnitsPage.vue` | Yes, in the edit sheet | `POST /api/hoa/units/update` |
| Member contact and status | `app/components/panels/MemberPanel.vue` | Yes, while editing | Proxy on `hoa_members` |
| Dues setup | `app/components/Dues/Wizard.vue` | Yes | `PATCH /api/org/money/schedules/[id]` |
| Communications draft (announcements, notices, newsletters) | `app/components/pages/EmailComposePage.vue` (desk and designed email on a phone), `app/components/Communications/NoticeComposer.vue` (plain notice) | Yes, on a draft opened from the list, once its words, audience or attachments differ from what was loaded | `POST /api/email/save` and `POST /api/email/send` take `expect`, checked on `hoa_emails.date_updated` for a draft opened from the list (save, schedule, unschedule, send). An email started in the composer is not checked |
| Dues pause, resume, end on a date, cancel | `app/components/Dues/RecurringList.vue` | No (one-tap verbs) | `PATCH /api/org/money/schedules/[id]` with the group's first row's stamp |
| Unit rates | `app/components/Dues/UnitRate.vue` | Yes | `PATCH /api/org/money/unit-rates`: a rate may carry `expect`, checked against the home's row (`hoa_units.date_updated`, shared with the homes editor) |
| Budget lines | `app/components/pages/BudgetPage.vue` | Yes, while the table is in edit mode | `PATCH /api/org/money/budgets/[id]`. `budget_lines` has no `date_updated`, so the budget row stands for its lines: the check reads `budgets.date_updated`, and a write that changes lines restamps the budget (one more write). Sending the figures it already has is not checked |
| Budget adopt | `app/components/Finance/BudgetAdoptSheet.vue` | Yes | `POST /api/org/money/budgets/[id]/adopt` with `expect_date_updated` (multipart), the budget's stamp |

Not covered, by decision or because there is nothing to guard:

- Announcements have no editor of their own: they are drafted, edited and sent as Communications emails (the
  row above; Peter's call, 2026-12-19). Library documents have no details editor: they only rename and move
  inline, one field at a time.
- Lists, settings switches, and anything that saves one field the moment it changes.


## 5. Walked in F.1 (2026-12-18, Payments Test)

The test community has one login that can open these editors (its admin), so the second editor was either the
treasurer's session beating the presence route, or the admin signed in a second time.

- Agenda: the admin's unsaved change showed "Tess Treasurer is editing this too"; the treasurer's beat answered
  the admin; after the treasurer's `leaving` the line went at the admin's next beat. Nothing was saved.
- Request: with text in the admin's reply box, "Tess Treasurer is replying too".
- Site builder, two admin sessions: a save on the stale copy opened "Avery Admin saved changes while you were
  editing."; Review theirs reloaded their version with nothing written.
- Found and fixed: on a community with no site row yet, each editor's first save made its own settings and hero
  rows; the organization pointed at the later one and the other editor kept saving into an orphan with no
  warning. Save now re-reads the organization's rows before making any, so the check sees the other save.
  The walk left one orphan `block_settings` row and one `block_hero` row in Payments Test; both were deleted
  on 2026-12-19.

## 6. Walked in L.1 (2026-12-19, Payments Test)

- Budget lines: a 2027 Reserve draft open in edit mode, a save from a second copy, then Save on the stale page
  opened the dialog; Review theirs showed the other copy's figures. The walk left that draft (Insurance $500).
- Communications draft: a draft opened from the list, saved from a second copy, then Save Draft on the stale page
  opened the dialog; Review theirs loaded the other subject. The walk left the draft "L.1 walk: draft save
  check (other editor)" with no recipients.
- Both dialogs named the server token's user ("Peter Hoffman"). Fixed the same day: the routes now note who
  saved (§3, "Who saved"), and a second walk (the treasurer saved the budget while the admin edited) named Tess Treasurer.

Not walked: governing document details (the test community has no governing documents; covered by
`tests/server/governing-document-save-check.test.ts`), minutes, homes, member edits, dues and the request's status
and assignee sheets in a browser (covered by their component and route tests), and two people seeing each other
from two real editors at once, which needs a second staff login with those areas.
