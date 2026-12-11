# Member management — status, role, residency, and invitation gating

> Source of truth for this workstream. Started 2026-08-26. The parent program's
> plan is `docs/plan-earnest-parity-round2.md`; this is a separate workstream
> because it is feature work, not parity work.

## Why

Peter's ask: manage members as active / archived, change their role
(admin vs member), and distinguish **owner** from **tenant** — so that
invitations go only to active members, and an accepted invitation knows the
person's role *and* residency.

## What already exists — most of it

Investigated against production Directus before planning. The schema is largely
in place; this is not a greenfield build.

| thing | state |
|---|---|
| `hoa_members.status` | ✅ `active \| inactive \| pending \| archived` |
| `hoa_members.member_type` | ✅ `owner \| tenant` |
| `hoa_members.role` | ✅ FK → HOA Admin / HOA Member / Property Manager / Administrator |
| `hoa_member_units` junction | ✅ with `is_primary_unit`, `start_date`, `end_date`, `ownership_percentage` |
| `MembersPage.vue` edit form | ✅ already covers status, role, member_type |

## The gaps — with evidence

**A. Every accepted invitation is hardcoded to owner.**
`core/server/api/hoa/accept-invitation.post.ts:158`:

```js
member_type: "owner", // Default to owner, can be changed later
```

Role *is* carried correctly from the invitation. Residency is the one that is
fabricated, for every member who has ever joined by invite.

**B. Invitations cannot carry residency at all.** `hoa_invitations` has no
`member_type` field, and `invite-member.post.ts:14` destructures
`{ email, firstName, lastName, organizationId, roleId }` — no residency. This is
the root cause of A; A cannot be fixed without B.

**C. Archived is a one-way trapdoor in the UI.** The list query hard-filters
`status: { _in: ["active", "inactive", "pending"] }`
(`MembersPage.vue:108`) and the member form's status control offers no
`archived`. So an admin cannot archive someone, see who is archived, or restore
them. 27 people are currently in that state, invisible.
*(The `archived` option at `MembersPage.vue:1207` belongs to the board-terms
form, not member status — do not mistake it for this.)*

**D. Invitations are not gated on member status.** `invite-member.post.ts`
409s on *any* existing member, with a message that does not distinguish
"already active here" from "archived former resident".

## ⚠️ Two orthogonal axes — do not collapse them

The single most important distinction in this workstream, and one this plan got
wrong once before Peter corrected it:

| axis | field | meaning | 1033 Lenox |
|---|---|---|---|
| **Membership** | `hoa_members.status` | Is this person a current member of the community? | 59 active, 27 archived |
| **Portal onboarding** | `hoa_members.user` is set | Have they ever signed up for HOA Connect? | 1 of 59 |

**An active member who has never signed in is completely normal.** `active`
describes the person's standing in the HOA — a current owner or tenant —
**not** their use of this app. Management needs those records precisely
*because* the person is a real resident who is not on the portal yet.

So: **never demote a member's `status` because they have no account.** The
"invited" state is not a membership status at all — it already lives in
`hoa_invitations.invitation_status`, which is where it belongs.

### What that means for the 85-invitation batch

1033 Lenox: **86 members = 59 active + 27 archived.** Of the 59 active, **58
have no portal account.**

The batch is **58** — active members not yet onboarded. The 27 archived are
former residents and must be excluded; the 1 remaining is already signed up.

## Decisions taken

1. **Residency moves to the unit link** (`hoa_member_units`), not the member.
   Per-unit is the more correct model: it can represent someone who owns one
   unit and rents another, and it gains move-in/move-out history from the
   junction's existing `start_date` / `end_date`.
2. **An invite to an archived member offers to restore — it never auto-restores.**
   A 409 that says *why*, plus an explicit Restore action. A typo'd email must
   not silently reactivate a former resident's account.
3. **Unlinked members are surfaced in the admin UI, not backfilled up front.**
   See the finding below. The admin gets an alert icon and a way to link a
   member to a unit, or create a unit for them.
4. **Portal onboarding is shown as its own axis, never as a membership status.**
   The members UI surfaces "has an account / invited / not yet invited"
   alongside `status`, so an admin can see which *active* owners and tenants are
   not on the portal yet. No member is ever demoted out of `active` for not
   having signed in. See Phase 5.

### The finding that shaped decision 3

Unit-link coverage is wildly uneven, and a clean cutover would break a live org:

| org | active members | with a unit link |
|---|---|---|
| 1033 Lenox | 59 | **55** |
| **605 Lincoln Road** | 33 | **0** |
| Harborview Lofts (demo) | 6 | 0 |
| The Beaumont Residences (demo) | 5 | 0 |
| 11 Lincoln | 2 | 2 |

605 Lincoln Road is **live in production** with a verified custom domain. A pure
move would strand all 33 of its active members with no residency.

**Therefore:** `residencyFor(member)` prefers the unit link and **falls back to
`hoa_members.member_type`** while links are missing. This is a transition
mechanism with a visible end state — the alert icon drives the gap to zero —
not a permanent dual source of truth. 1033 gets true per-unit residency
immediately; 605 keeps working untouched.

**Blast radius:** 34 files read `member_type`, including email audience
targeting (`EmailComposePage.vue`, `email-merge.ts`, `sendEmailJob.ts`,
`audience/index.vue`), `OccupancyWidget.vue`, `useHomeGlances.ts` and the
directory. Several decide **who receives mail**. The resolver is what lets these
migrate one at a time instead of in one sweep.

## Phases

### Phase 1 — Invitations carry residency *(fixes A + B)* — ✅ SHIPPED 2026-08-26

**The bug was not what the plan first said.** `InviteMemberForm.vue` has
*always* had a "Type" control offering Owner / Tenant / Property Manager, and
has always POSTed it as `personType` — along with a `unitId`. The endpoint
destructured neither. So the admin's answer was **discarded, not missing**, and
`accept-invitation` then hardcoded `member_type: "owner"` for everyone. No UI
change was needed.

Shipped:

- `scripts/add-invitation-member-type.ts` (+ `pnpm add:invitation-member-type`)
  — adds `hoa_invitations.member_type`, mirroring `hoa_members.member_type`
  exactly (nullable string, 255, same two choices). Idempotent; verified by
  running it twice.
- `core/shared/members/residency.ts` — `normalizeResidency`,
  `isKnownNonResidency`, `residencyOnAccept`. Extracted as pure functions
  precisely because this value decides mail audiences.
- `invite-member.post.ts` now reads `memberType ?? personType`, normalizes, and
  persists it; a junk value is a 400 rather than a silent write.
- `accept-invitation.post.ts` now calls `residencyOnAccept(invitation.member_type)`
  instead of the hardcoded `"owner"`.
- `tests/shared/residency.test.ts` — 10 tests. Suite baseline is now **1521**.

**`property_manager` maps to null**, not to owner: a manager is neither owner
nor tenant of the unit, and that is already carried by the Property Manager
role. Recording them as an owner would put them in owner-only audiences.

⚠️ **Directus does NOT enforce the `owner|tenant` choices.** Proved against
production: a write of `member_type: "COMPLETE-GARBAGE"` was accepted (and then
deleted). `choices` is a UI affordance, not a DB constraint — so
`normalizeResidency` in the endpoint is the **only** thing standing between a
bad client and the roster. Do not remove it on the assumption the schema
covers it.

⚠️ **`unitId` is still dropped by `invite-member`.** The form sends it and the
endpoint ignores it, so an invitation still cannot say *which unit*. That is
Phase 2/3 work, and it is the other half of "an active owner/tenant of which
unit".

### Phase 2 — Residency on the unit link — ✅ SHIPPED 2026-08-26

Shipped:

- `scripts/add-unit-link-residency.ts` (+ `pnpm add:unit-link-residency`) —
  adds `hoa_member_units.member_type` and `hoa_invitations.unit`
  (M2O → `hoa_units`, **ON DELETE SET NULL** so deleting a unit cannot destroy a
  pending invitation and with it the recipient's only acceptance token).
  Idempotent; verified by running it twice.
- `residencyFor()` / `resolveResidency()` in `core/shared/members/residency.ts`,
  plus `RESIDENCY_UNIT_FIELDS` so a call site cannot half-migrate — asking for
  residency while forgetting `end_date` would let an ended occupancy decide a
  current mail audience. 12 new tests; suite baseline is now **1533**.
- `invite-member.post.ts` persists `unitId` (400 if the unit belongs to another
  org); `accept-invitation.post.ts` creates the `hoa_member_units` row and puts
  the residency on the link as well as the member.
- **All four mail-deciding readers migrated**, one commit each:
  `sendEmailJob.ts`, `email-merge.ts` (+ `email/send.post.ts`'s fetch),
  `EmailComposePage.vue`, `communications/audience/index.vue`.

**Two resolver decisions came from production data, not from the design:**

- ⚠️ **`status` is NOT consulted on the link.** 79 of 81 real links are `draft`
  — that is what `scripts/migrate-1033.ts` wrote — and only 2 are `published`
  (written by `member-units/assign.post.ts`). No existing reader of the
  collection filters on it either. Filtering would have ignored 97% of the real
  links and silently fallen back to `member_type` for all of 1033 Lenox.
- **Only `end_date` gates a link, never `start_date`.** A link created ahead of
  a move-in is still the residency an admin just recorded; treating a future
  start as "not yet a resident" would make a freshly assigned unit resolve to
  nothing.

**Verified against production, not fixtures:**

- The resolver is a **no-op today**: across all 136 real members, resolved
  residency differs from current behavior in **0** cases (132 resolve via
  `member_fallback`, 4 via `none`). Nothing moves until a link actually carries
  a residency.
- `sendEmailJob`'s recipient set is **identical** to the old Directus filter for
  every one of the 7 orgs and both residency filters — 1033 Lenox 34 owners /
  22 tenants, 605 Lincoln 33 / 0, demo 5 / 1. No member gains or loses mail.
- Both new fields accept a write and read back (an invitation row created with a
  real unit, then deleted — count back to 1; a junction `member_type` written
  and restored to `null`).

⚠️ **Property Manager has NO read permission on `hoa_member_units`**, and the
client queries run on the *user's own* token (`api/directus/items.post.ts` uses
`getUserDirectus` when there is a session). Proved on production that this is
safe: **Directus silently OMITS an unreadable NESTED relational field and
returns 200** — only a nonexistent ROOT field is a 403. A property manager
therefore gets `units` absent and falls back to `member_type`, which is exactly
today's behavior. But once links start carrying residency, a PM's composer
counts could diverge from what the send actually resolves. See Operator TODOs.

**29 display/analytics readers of `member_type` remain** — `OccupancyWidget`,
`useHomeGlances`, the directory, `MembersPage`, `UsersPage`, `PeopleGlance`,
`MemberDashboardPage`, `units/[id].vue` and others. None of them decide who
receives mail, so they are follow-up work, still one at a time.

### Phase 3 — Members UI *(fixes C)* — ✅ SHIPPED 2026-08-26

Shipped in `MembersPage.vue`, `PeopleGlance.vue` and `member-units/assign.post.ts`:

- **The status filter, including archived.** The list query no longer filters on
  status at all — it used to hard-filter `_in ["active","inactive","pending"]`,
  which is what made `archived` a one-way trapdoor. A `Show` control decides
  what is rendered, with the count on each option so an admin can see that
  former residents exist without going looking: *Current (59) · Active (59) ·
  Inactive (0) · Pending (0) · **Archived (27)** · All (86)* for 1033 Lenox.
  **"Current" is the default and equals exactly what the page showed before**,
  so the filter adds reach without changing the arrival view.
- **Archive and restore.** An archived row offers Restore where every other row
  offers Archive. Delete stays, but is no longer the only way to take someone
  off the active roster.
- **A Status column beside the existing Account column** — deliberately side by
  side, because they answer different questions. See "Two orthogonal axes".
- **`archived` added to the member form's status select**, with a note that
  status is standing in the community, not app usage.
- **The unlinked-member alert.** Active members with no `hoa_member_units` row
  are counted in a banner and flagged inline as a clickable "No unit" in the
  Unit(s) column.
- **Residency is editable and now reaches the link.** The unit select used to be
  write-only on CREATE — editing a member and picking a unit silently did
  nothing. It now writes on update and carries residency onto the link.
  `handleEdit` also seeds the form from `residencyFor()`, so opening it shows
  the value the rest of the app resolves rather than re-saving the older
  fallback over the link.
- **`assign.post.ts` is now an upsert** keyed on (member, unit), demotes any
  previous primary, and normalizes residency — a junk value is a 400. Without
  the upsert, editing a member twice would leave two rows for the same unit.
- **`PeopleGlance` migrated to `residencyFor()`.** It sits directly above the
  table; reading the raw field there would have let the glance call someone an
  owner while the row beneath it called them a tenant.

**Verified in the running app against real 1033 Lenox data:**

| check | result |
|---|---|
| default view | 59 rows, Members tab count 59 — unchanged from before |
| filter options | Current 59 · Active 59 · Inactive 0 · Pending 0 · Archived 27 · All 86 |
| archived view | **27 rows, 27 Restore buttons, 0 Archive buttons** |
| active view | 59 rows, 59 Archive buttons, 0 Restore buttons |
| unlinked alert | "4 active members have no unit", and exactly 4 rows flagged |
| PeopleGlance | Owners 34 · Tenants 22 · Unrecorded 3 — matches the resolver |
| archive → restore | round-tripped through the real proxy on the TEST FIXTURE org |
| assign upsert | returned the SAME link id twice; global link count stayed 81 |
| assign junk value | **400**, rejected |

All probe writes were reverted: links back to 81 with 0 carrying residency, and
the 2 `hoa_activity` rows browsing created were deleted (1033 back to 285).

⚠️ Every `/api/directus/items` call returned 200 with the new nested
`units.member_type` / `units.end_date` fields — no 403, as the nested-omission
finding predicted.

### Phase 4 — Invitation gating *(fixes D)* — ✅ SHIPPED 2026-08-27

**Gap D was bigger than the plan said.** The endpoint 409'd *every* existing
member — so the 58-invitation batch was not merely un-gated, it was
**impossible to send**. All 58 of 1033 Lenox's un-onboarded active members are
existing `hoa_members` rows, and every one of them was refused with
*"This email already has a pending invitation for this organization"*. No such
invitation existed. That sentence read the ACCOUNT axis and reported the
INVITATION axis, in the one place an admin actually looks.

Shipped:

- `core/shared/members/invitability.ts` — `inviteGateFor()`,
  `invitableMembers()`, `isInvitableStatus()`. 20 tests; suite baseline is now
  **1553**.
- `invite-member.post.ts` gates on **membership**, not on having an account:

  | match | outcome |
  |---|---|
  | no member row | allowed — a new person |
  | active, no account | **allowed** — this is the onboarding batch |
  | active, has account | 409 `member_already_onboarded` |
  | archived | 409 `member_archived` + a restore **target** |
  | inactive / pending / junk | 409 `member_not_active`, naming the status |

  The 409 carries `data.{code, memberStatus, restore}`. Nothing restores
  server-side.
- `accept-invitation.post.ts` **adopts** an existing member row instead of
  creating a second one, and the unit link became an upsert keyed on
  (member, unit).
- `InviteMemberForm.vue` renders the named refusal inline with a Restore button;
  `MembersPage.vue` confirms and performs the same status write its archived-row
  Restore button already performs.

**The find that made this more than a message change.** `accept-invitation`
created an `hoa_members` row unconditionally. That was survivable only while
every existing member was refused. The moment an active member may be invited,
an unconditional create **splits each invitee in two** — the original row keeps
the unit link, the residency and the payment history, the new row keeps the
account. For 1033 Lenox that is 58 people torn in half on the day the batch
goes out. Duplicate `(email, organization)` rows are not hypothetical: **605
Lincoln Road holds four such groups today, one of them three rows deep**, which
is also why the gate takes every match rather than `[0]`.

⚠️ Adoption uses `normalizeResidency`, **not** `residencyOnAccept`. The latter
falls back to `"owner"`, so adopting a known tenant on an invitation that
predates Phase 1 would have rewritten them into owner-only mail audiences. 1033
Lenox has 22 tenants and every pre-Phase-1 invitation is silent on residency.
Adoption also never writes `status`: signing into the portal is not a
membership event.

**Verified against production, not fixtures:**

- **Before/after decision diff for all 136 real members across all 7 orgs.**
  100 decisions changed, all `409 → ALLOW`; **0 people who were previously
  allowed are now refused**. 1033 Lenox resolves to exactly
  **58 ALLOW · 27 `member_archived` · 1 `member_already_onboarded`**.
- All three refusal branches exercised through the **real endpoint with a real
  App Administrator session**, against real rows: Josephin Rubin (archived,
  1033), Peter Hoffman (onboarded, 1033), Dana Reyes (inactive, fixture).
- The allowed branch ran **only against the demo org**, where `is_demo` makes
  `shouldBlockDemoEmail` suppress the send — confirmed from the server log
  (`[demo] invitation email suppressed …`), not assumed. The invitation row it
  created was deleted; count back to 1.
- **Nothing was restored.** Josephin Rubin's `date_updated` is still
  `2026-08-23T13:23:19` after a 409 *and* after the UI's Restore button was
  clicked with the confirm declined.
- The inline alert renders the named reason and the Restore button in the
  running app on real 1033 data.

All probe writes reverted: `hoa_invitations` 1, `hoa_members` 136,
`hoa_member_units` 81 with 0 carrying residency, `hoa_activity` 1033 Lenox 285 ·
demo 462 · demo-classic 13.

⚠️ **`sendInvitationAcceptedEmail` bypasses the demo guardrail.** Found while
choosing a safe probe: it takes no `organizationId` and calls `initSendGrid()`
directly, so *accepting* a demo-org invitation sends real mail to the inviter,
even though *sending* that invitation is correctly suppressed. That is why the
accept endpoint was not exercised live. See Operator TODOs.

### Phase 5 — Close the roster gaps, and surface onboarding separately

**Superseded plan, recorded so it is not retried.** This phase originally
proposed resetting the 89 never-signed-in members to a new `invited` status,
on the reasoning that `role: null` correlates perfectly with `user: null`
(it does — all 126). **That reasoning was wrong**: it treated the app's
onboarding state as if it were the person's membership standing. An active
member who never logs in is a normal, correct record. No `invited` status
value is being added, and no member's `status` is being changed.

#### Phase 5a — Portal-onboarding visibility — ✅ SHIPPED 2026-08-27

The members list now answers the second axis in its own column, in three
states, and **never** by touching `hoa_members.status`.

Shipped:

- `core/shared/members/onboarding.ts` — `onboardingFor()`,
  `onboardingIndexFor()`, `onboardingCounts()`, `indexInvitationsByEmail()`,
  `isOutstandingInvitation()`, `isExpiredInvitation()`,
  `normalizeInvitationStatus()`, `ONBOARDING_INVITATION_FIELDS`. 22 tests;
  suite baseline is now **1575 across 89 files**.
- `MembersPage.vue`: the **Account** column (a `user ? Yes : No` badge) is
  replaced by **Portal** — *Has account* / *Invited* (with a `· expired`
  suffix) / *Not invited*, each with a tooltip saying how it was reached.
- A second filter, **Portal**, beside the existing **Show** status filter,
  with counts over the status-filtered rows: *of my current members, N are not
  on the portal yet*. The two filters are independent and neither writes
  anything.
- The invitations query stopped hard-filtering to `["pending","expired"]` and
  now reads every status, because ACCEPTED and CANCELED are exactly what
  distinguish "never asked" from "asked, and it went nowhere". The Pending tab
  derives its own rows from that same list through `isOutstandingInvitation`,
  so the tab and the column cannot disagree about what "outstanding" means.
- Both list queries gained `limit: -1`. Directus defaults to 100 and every
  count on the page is derived from the fetched rows, so the truncation would
  have under-reported the totals rather than merely hiding a row. 1033 Lenox is
  at 86 members today.

**Three states, not four.** `expired` is a *variant of invited*, not a fourth
state: the person was asked, the link merely lapsed, and the fix is Resend.

⚠️ **Expiry is read from `expires_at`, not only from the status.**
`invitation_status` is flipped to `expired` LAZILY — `accept-invitation` writes
it when someone tries to use a dead token. Nothing sweeps them, so a pending
row can be months past `expires_at` and still say `pending`.

⚠️ **`invitation_status` is normalized before every compare.** The Directus
field's own choice list carries `"canceled "` — **with a trailing space** — and
`core/types/directus.ts` reproduces it, while `cancel-invitation.post.ts`
writes the trimmed `"canceled"`. Both spellings are reachable and an untrimmed
compare reads a canceled invitation as outstanding. Anything that is neither
`accepted` nor `canceled` counts as outstanding, so an unrecognized status —
Directus does not enforce `choices` — reads as "a row exists, so they were
asked" rather than silently as "never invited".

**Verified against production, not fixtures:**

- **Every member of all 7 orgs, 136 rows.** The `account` state agrees with the
  old Yes/No badge on all 136 — 8 Yes, 128 No — so nothing regressed; the old
  "No" splits 0 invited + 128 not invited, because the only invitation row in
  production is canceled.
- **1033 Lenox reproduces the batch number independently: 58.** With Show =
  Current the Portal filter reads *Has account 1 · Invited 0 · Not invited 58*
  against Status *Current 59 · Archived 27 · All 86*. That 58 is derived from a
  completely different pair of fields than `invitableMembers()` derives it
  from.
- **All three states exercised live** on 605 Lincoln Road, by writing three
  invitation rows straight into Directus (mail-safe — no flows) and reading the
  rendered table: *Has account 2 · Invited 3 · Not invited 28* of 33.
  A canceled invitation rendered as **Not invited** with the tooltip explaining
  why; a lapsed `expires_at` rendered as **Invited · expired**; the Pending tab
  showed 2 and excluded the canceled row.
- **One invitation marked BOTH `ap@brghomes.com` rows as Invited.** The join is
  on the address, and 605 holds four multi-row entities — see the Operator TODO
  below. That is correct here (they are one person to mail) and is the same
  rows-vs-addresses caveat `invitableMembers()` carries.
- All probe rows deleted. `hoa_invitations` back to **1**, `hoa_members` 136,
  `hoa_member_units` 81 with 0 carrying residency, `hoa_activity` 1033 Lenox
  **285** · demo **462** · demo-classic **13** · 605 **65**.

#### Phase 5b — the roster gaps *(Peter and Jay are handling these)*

⚠️ **Peter, 2026-08-27: he and Jay will close these themselves** through
Phase 3's UI. The measurements below are context for reading the app, not a
task list — do not propose scripts, backfills or consolidations for them.

Re-measured 2026-08-27, and the numbers differ slightly from the first pass:

| org | active | `member_type` null | no unit link | unit links | links carrying residency | `hoa_units` |
|---|---|---|---|---|---|---|
| 1033 Lenox | 59 | 3 | 4 | 56 | **0** | 28 |
| 605 Lincoln Road | 33 | 0 | **33** | 0 | — | **2** |
| Harborview Lofts (demo) | 6 | 0 | 6 | 0 | — | 0 |
| The Beaumont Residences (demo) | 5 | 0 | 5 | 0 | — | 0 |
| 11 Lincoln | 2 | 0 | 0 | 2 | 0 | 1 |
| Park Terrace 2 | 1 | 0 | 1 | 0 | — | 1 |

*(605 is 33, not the 31 quoted earlier — 31 is the subset without accounts,
which is what `invitableMembers()` returns.)*

**Not one of the 81 unit links in production carries a residency**, so every
member still resolves through the `member_type` fallback. Phase 3's UI is what
fills these in; it needs someone who knows the roster, not a script.

⚠️ **605 is a commercial HOA and its roster is unit-shaped, not person-shaped.**
Its 33 members are mostly LLCs, entered by Jay (the property manager) as
recipients for the email builder — one row per unit, with the unit number in
the `company` string, and only 7 rows carrying a personal name. Four entities
own several units and therefore hold several rows. That is why 605 shows 5
apparent "duplicates", and why deleting them is wrong: they are live notice
recipients. The org has only **2 `hoa_units` rows** against ~26 units named in
company strings, so closing this gap means creating the units first. Doing it
in the wrong order would drop entities out of Jay's mail audiences.


## Operator TODOs

- [x] **Property Manager now reads `hoa_member_units`.** ✅ 2026-08-27.
      Applied to production as a single read grant on the Property Manager
      policy, scoped
      `{member_id: {organization: {_in: "$CURRENT_USER.hoa_members.organization"}}}`
      — byte-identical to the HOA Admin and HOA Member read grants that already
      exist on this collection, and read-only: the policy still has no create,
      update or delete there. Confirmed by re-running
      `pnpm run setup:permissions:audit`, which now reports the collection at
      `Level: read_only` for that role with nothing to create or update.
      `scripts/setup-directus-permissions.ts` declares it in the same commit
      (`pmLevel: "read_only"`), so the live grant and the declaration cannot
      drift — running the apply script would otherwise have silently removed it.

      **Why it mattered:** a client query runs on the USER'S OWN token, so a
      manager's composer and audience counts fell back to
      `hoa_members.member_type` while the actual send (static admin token)
      resolved through the link. Identical while no link carries a residency —
      which is still true of all 81 — but they diverge the moment 605's links
      are created. And an unreadable NESTED relation is silently omitted with a
      200, so the divergence would have shown up as a WRONG AUDIENCE COUNT, not
      an error.

      ⚠️ **The urgency framing was wrong, and the correction is worth keeping.**
      *Jay does not hold the Property Manager role.* He is on the **app
      Administrator role** (`c4903b32-…`), so he already reads every
      collection in every organization — including all 86 of 1033 Lenox's
      members, an org he has nothing to do with. **No user holds the Property
      Manager role at all**, so this grant was preventative, not remedial: it
      makes the role correct *before* anyone is moved onto it. See the new TODO
      below.
- [x] **Jay is an HOA Admin of 605 Lincoln Road, not an app Administrator.**
      ✅ 2026-08-27, on Peter's instruction.

      His MEMBERSHIP already said exactly this and needed no change:
      `hoa_members` row `54cdd8c3-…` in 605 Lincoln Road, `status: active`,
      `role: 38494e81-…` (HOA Admin), `member_type: "owner"`. Only his Directus
      ACCOUNT was wrong.

      ⚠️ **Two grants, not one — the role alone would have changed nothing.**
      Directus unions the policies attached to a user's ROLE with those
      attached to the USER directly, and Jay held the Administrator policy
      (`3a0168f9-…`, `admin_access: true`) through a personal `directus_access`
      row. Flipping `directus_users.role` and stopping there would have left
      him a full superuser through the back door.

      1. `directus_users.role` → `38494e81-…` (HOA Admin)
      2. `directus_access` row `a389c6bf-…` (user → Administrator policy)
         DELETED

      Verified after: his `/access` rows are empty, so no `admin_access` path
      remains; the app Administrator role now holds only Peter and the
      emailless service account.

      **What he keeps.** `checkAdminAccess` falls through from the app-admin
      check to the member check and reads `hoa_members.role` for the org, which
      is already HOA Admin — so he is still a full admin *of 605* in the app.
      The HOA Admin policy has `app_access: true`, and every email endpoint
      (`send`, `assemble`, `test`) requires only a session, so the email
      builder — his daily tool — is unaffected. No component passes
      `requireAppAdmin`, so nothing in the UI was app-admin-only.

      **What he loses**, which was the point: read access to every other
      organization. His Directus scope is now
      `$CURRENT_USER.hoa_members.organization` = 605 alone, where before he
      could read all 86 of 1033 Lenox's members.

      *(Revert, if ever needed: PATCH the user's role back to
      `c4903b32-…` and POST `/access {user, policy: 3a0168f9-…}`.)*
- [x] **The two channel-permission drifts are closed — the DECLARATION was
      the wrong side, not production.** ✅ 2026-08-27. **No permission was
      written to production.**

      `hoa_channel_messages` and `hoa_channel_mentions` both validate CREATE
      against `{channel: {_in: "$CURRENT_USER.channel_memberships.channel"}}`
      — you may post only into a channel you are a MEMBER of. The config would
      have generated the generic `validation: filter`, i.e. the org filter:
      **any member could post into any channel in their organization, private
      ones included.** Applying the declaration would have been a privilege
      escalation, and the audit reported it as ordinary drift.

      The fourth item was `hoa_channel_mentions` at `memberLevel: "read_only"`,
      which would have REMOVED the members' create grant — a member creates a
      mention every time they @-mention someone, so an apply would have
      silently broken @-mentions for every non-admin.

      Fixed by correcting the declaration to describe production:
      a `CHANNEL_MEMBERSHIP_CREATE` override that puts the membership form on
      the CREATE action for both collections (read, update and delete keep the
      org filter — an admin moderates their org), and a new `read_create`
      level for the mentions member grant.

      `pnpm run setup:permissions:audit` now reports **create 0 · update 0 ·
      remove 0** across every role and every collection, so the declaration
      reproduces live production exactly. `$CURRENT_USER.channel_memberships`
      was confirmed to be a real o2m alias on `directus_users` →
      `hoa_channel_members.user` before being written into the script.
- [ ] **Fill in the residency on 1033 Lenox's 56 unit links.** They exist but
      all carry `member_type: null`, so every one of those members still
      resolves through the fallback. Re-measured 2026-08-27: **0 of the 81
      links in production carry a residency**, across every org. Phase 3's UI
      can now do this — editing a member and saving writes residency onto their
      link.
- [x] **Portal onboarding is visible in the members list.** ✅ 2026-08-27.
      Phase 5a. The question "which of my active owners is still not on the
      portal?" is answerable in the UI without anyone's `status` being touched:
      1033 Lenox reads *Not invited 58* against *Current 59*.
- [x] **The 29 remaining `member_type` readers** — display and analytics only,
      none decide mail. One at a time. ✅ 2026-11-27. One DID decide mail:
      `orgAudienceUserIds` (notification-events.ts) filtered owners/tenants on
      `hoa_members.member_type` in Directus, so owner-only notices, meeting bells
      and reminders went by the member field even when the unit link said
      tenant. It now reads the links and filters with `residencyFor()`
      (`tests/server/org-audience-residency.test.ts`). Also resolved: ops
      view-as holder counts, `useSelectedOrg.memberType`/`isOwner`/`isTenant`,
      `currentDomainMemberType`, OrgSelector's label, the member-dashboard and
      home-glance owner/tenant counts, the directory API (sends the resolved
      value, not the links), AI member context and search. The unit page shows
      the link's own residency. Left on purpose: writes, invitation and
      join-request fields, `hoa_member_units.member_type`, the CSV export
      (stored fields; links export as their own file), demo seed, and the
      `member_type` arguments to `ownedUnitsInOrg` / unit-record writes, which
      are the fallback.
- [x] **The demo guardrail now lives INSIDE the invitation senders.** ✅ 2026-08-27.
      `sendInvitationAcceptedEmail` took no `organizationId` at all and went
      straight to `initSendGrid()`, so SENDING a demo invitation was suppressed
      while ACCEPTING it mailed the inviter for real. Fixing it surfaced a
      second hole: **`resend-invitation` was unguarded too**, so a demo
      invitation could be re-sent for real by rotating its token. Both senders
      now take `organizationId` and call `shouldBlockDemoEmail` themselves, and
      all four call sites pass it. A guard each caller has to remember is a
      guard one caller eventually forgets.
- [x] **`resend-invitation.post.ts` now requires admin access.** ✅ 2026-08-27.
      It previously required only a session, so any logged-in user who knew an
      invitation id could rotate its token and make the app mail another
      organization's invitee — never a path to the caller (the token only goes
      to the invitee's own address) but unauthenticated-to-that-org outbound
      mail, and a way to invalidate a pending invitation someone was relying
      on. `requireAdminAccess` sits after the invitation read, because the org
      is not known before it, and BEFORE the token rotation, so a refused
      caller changes nothing.
- [ ] **605 Lincoln Road's "duplicate" member rows are NOT duplicates — do not
      delete them.** Four `(email, organization)` groups, five extra rows. Each
      row is a DIFFERENT UNIT owned by the same entity, with the unit number
      carried in the `company` string:

      | email | rows | units encoded in `company` |
      |---|---|---|
      | sguysark@aol.com | 2 | `…LLC 210 -Rubber B 210`, `Rubber B LLC 230` |
      | ap@brghomes.com | 2 | `BRG Lincoln 302`, `BRG Lincoln 303, LLC` |
      | dean@fourseasonsmia.com | 2 | `…Four Seasons Travel 400`, `…410` |
      | vilon@mrjonesmgmt.com | 3 | `Tanja Inc`, `…Unit 270`, `…Unit 800` |

      **605 is a COMMERCIAL HOA.** 26 of its 33 members are LLCs and only 7
      carry a personal name. Peter confirmed the rows were entered by **Jay,
      the property manager, so he could send notices through the email
      builder** — they are one row per unit, created as MAIL RECIPIENTS, not as
      a clean person roster. Deleting them would erase the only record that
      units 230, 303, 410, 270 and 800 belong to those entities *and* silently
      shrink Jay's notice audiences. Nothing else references them (0 rows across
      all 19 collections that point at `hoa_members`), so a delete would be
      total and silent.

      The correct fix is the model this workstream built — create the units,
      then ONE member per entity with an `hoa_member_units` link per unit — but
      **605 has only 2 `hoa_units` rows** (200 and 501) against ~26 units named
      in company strings, so there is nowhere to move the ownership to yet.
      Parsing is genuinely ambiguous (`601 Lincoln RD 501 Holdings LLC` — unit
      501, or part of the name?), so this needs Jay or Peter, not a script.
      See Phase 5.

## Traps

- ⚠️ **`member_type` decides who gets mail** in several call sites. Any change
  here is one bad filter away from mailing the wrong list. Verify against real
  org data, never fixtures.
- ⚠️ **Do not send test mail to real members.** 1033 Lenox and 605 Lincoln are
  real orgs with real people; a `directus_notifications` row emails from inside
  Directus.
- ⚠️ A Directus 403 is often a bad field name. Query `?fields=*` first.
  **Corollary, proved anonymously on production:** that is true only of a ROOT
  field. An unreadable NESTED relational field is silently OMITTED with a 200,
  not refused — so adding `units.member_type` to a query never 403s a role that
  cannot read the junction; it just quietly gets less data and falls back.
  Convenient here, but it means a permission gap shows up as a wrong number
  rather than an error.
- ⚠️ **The unit link's `status` is meaningless as a filter.** 79 of 81 real
  links are `draft`; only the 2 written by `member-units/assign.post.ts` are
  `published`. Anything that filters on it silently drops nearly every real
  residency.
- ⚠️ **An invitation may now be sent to an EXISTING ACTIVE MEMBER**, and
  `accept-invitation` ADOPTS that row. Do not "simplify" the adoption branch
  back into an unconditional `createItem` — that splits all 58 of 1033's
  invitees in two, the original row keeping the unit link and residency, the new
  one keeping the account. And adoption must keep using `normalizeResidency`,
  not `residencyOnAccept`: the latter falls back to `"owner"` and would rewrite
  1033's 22 tenants into owner-only mail audiences.
- ⚠️ **This project compiles WITHOUT `strictNullChecks`, so TypeScript does not
  narrow a boolean-discriminated union.** `InviteDecision` was first written as
  `{allowed: true, …} | {allowed: false, …}`; `if (!decision.allowed)` then left
  every block-only field a TS2339 at the call site. Vitest never typechecks, so
  the 20 unit tests passed and only `nuxt typecheck` — 10+ minutes later —
  caught it. Prefer one flat shape with nullable fields over a union
  discriminated on a boolean.
- ⚠️ **The mail-safe way to exercise `invite-member` is the DEMO org**
  (`is_demo: true` → `shouldBlockDemoEmail` suppresses the send; confirm it in
  the server log rather than assuming). A 409 branch is safe against any org
  because it throws before SendGrid. `accept-invitation` is NOT demo-safe —
  `sendInvitationAcceptedEmail` takes no `organizationId`.
- ⚠️ **`invitation_status` needs normalizing before every compare, and
  `expires_at` needs reading on its own.** The Directus choice list carries
  `"canceled "` with a TRAILING SPACE (so does the generated type), while
  `cancel-invitation` writes `"canceled"`. And `expired` is only ever written
  LAZILY, by `accept-invitation` when a dead token is used — nothing sweeps
  them, so a long-dead invitation still reads `pending`. Both are handled in
  `core/shared/members/onboarding.ts`; anything else reading this field needs
  the same care.
- ⚠️ **When the permissions audit reports drift, work out WHICH SIDE IS
  WRONG before "fixing" it.** Both channel drifts closed on 2026-08-27 turned
  out to be the DECLARATION being wrong, not production: applying it would
  have let any member post into any channel in their org (private ones
  included) and would have removed the members' create grant on
  `hoa_channel_mentions`, silently breaking @-mentions. Drift is a
  disagreement, not a diagnosis.
- ⚠️ **Directus unions ROLE policies with USER policies.** Changing
  `directus_users.role` does NOT remove access granted by a personal
  `directus_access` row. Jay held `admin_access` through exactly such a row;
  the role change alone would have left him a superuser through the back door.
  Always check `/access?filter[user][_eq]=<id>` after changing anyone's role.
- ⚠️ **`scripts/setup-directus-permissions.ts` is the DECLARATION, and it
  removes what it does not declare.** A permission applied by hand to
  production and not written into `COLLECTION_CONFIGS` is deleted the next time
  anyone runs `pnpm run setup:permissions` — the audit prints it as
  *"Would remove"*. Land the hand write and the config entry in the same
  commit, then re-run `setup:permissions:audit` to confirm they agree.
  And never run the APPLY to land one grant: it rewrites every role's every
  collection, and the audit currently reports 3 pre-existing drifts on
  `hoa_channel_messages` / `hoa_channel_mentions` that an apply would silently
  rewrite in the same breath.
- ⚠️ **The dev-server browser session can only open 1033 Lenox and 605 Lincoln
  Road.** `peter@huestudios.com` holds `hoa_members` rows in exactly those two
  orgs, and the members page renders *"No Organization Found"* for any other —
  the App Administrator role gets past `requireAdminAccess`, not past the
  page's own membership check. Switching org is `localStorage.setItem
  ('selectedOrgId', <id>)` plus a reload; the URL slug alone does NOT switch
  it. So a UI verification that needs seeded rows has to seed them in one of
  those two orgs (a DIRECT Directus write is mail-safe), not in the demo or
  fixture org.
- ⚠️ `hoa_invitations` holds acceptance tokens in cleartext — a leaked pending
  token lets an anonymous caller create an account. It must never gain a public
  read grant; `pnpm run audit:public-policy` guards this and now runs daily.

## Kickoff prompt — next session (ready to paste)

````
Continue HOA Connect. Read docs/plan-member-management.md FIRST — it is the
source of truth for this workstream. Read "⚠️ Two orthogonal axes", then the
Phases and the Traps. Also skim the LAST section of
docs/plan-earnest-parity-round2.md for the 1033 domain state. Chat memory is not
authoritative; those files are.

Work on `main` in /Users/peterhoffman/Sites/hoaconnect/hoaconnect — the repo
root is the NESTED directory; the parent is a workspace folder, and ANY `cd`
elsewhere silently resets your shell there for the next command, so re-`cd`
in every tool call that needs the repo. No branch, no worktree.
Tool shells have no node/pnpm: run `eval "$(/usr/local/bin/fnm env)"` in every
one. Vercel AUTO-DEPLOYS on push, so a push IS a production deploy — ask before
pushing, never run `vercel --prod`.

FIRST, orientation — and read what it tells you rather than assuming:

  git log --oneline origin/main..HEAD   # 0 = Phase 5a is deployed too
  git status --porcelain                # expect clean
  dig +short 1033lenox.com A            # 76.76.21.21 = still old
  pnpm run audit:public-policy          # green, 3 grants, files "filtered"
  pnpm test                             # 1575/1575 across 89 files

  ⚠️ MEMBER MANAGEMENT PHASES 1-4 WERE PUSHED ON 2026-08-27 AND ARE LIVE.
  PHASE 5a was committed the same day; whether it is PUSHED is what the first
  command above tells you. If the count is not 0, read the log before doing
  anything else.
  The Directus schema fields (hoa_member_units.member_type,
  hoa_invitations.unit) were already live before that push, so prod is
  consistent. Do NOT re-run the schema scripts.

DONE, do not redo:
- The directus_files hole is CLOSED on production (public grant filtered to
  `type _starts_with image/`; everything else via /api/directus/assets/:id).
- The AI notices cron is CONFIRMED FIRING. Closed.
- `audit:public-policy` IS IN CI — daily 06:17 UTC + push-to-main + dispatch.
  ⚠️ It is a DETECTOR, not a gate — Vercel deploys independently of Actions.
- `subscription_plans` is REVIEWED and CLEAN. Only the NARROWINGS remain.
- 1033 Lenox is DOMAIN-VERIFIED, but NO TRAFFIC MOVED — the apex is still
  76.76.21.21. Step 4 (the Vercel project move) is PETER'S. Do not chase it.
- The product was RENAMED from "Property Flow" to "HOA Connect" on 2026-08-27
  (site title, schema.org identity, manifest, Stripe statement descriptor, the
  branding fallbacks, and the propertyflow.app URL fallbacks, which now derive
  from config.public.mainDomain). Historical docs under docs/ keep the old name
  on purpose.
- MEMBER MANAGEMENT PHASES 1-5a ARE ALL SHIPPED. Read the plan's Phase
  sections rather than re-deriving any of them. In brief:
  * Phase 1 — invitations carry residency.
  * Phase 2 — residencyFor()/resolveResidency()/RESIDENCY_UNIT_FIELDS in
    core/shared/members/residency.ts; ALL mail-deciding readers migrated;
    PROVEN A NO-OP across all 136 real members and all 7 orgs.
  * Phase 3 — MembersPage "Show" filter, Archive/Restore, Status column,
    unlinked-member alert, assign.post.ts upsert, PeopleGlance migrated.
  * Phase 4 — core/shared/members/invitability.ts; invite-member gates on
    MEMBERSHIP not on having an account; accept-invitation ADOPTS an existing
    member row instead of creating a second. 100 decisions changed across 136
    real members, 0 regressions, 1033 = 58 ALLOW / 27 archived / 1 onboarded.
  * Phase 5a — core/shared/members/onboarding.ts; the members list's Account
    Yes/No column is now a three-state PORTAL column (has account / invited,
    with a `· expired` variant / not invited) plus a Portal filter with counts.
    Verified across all 136 real members: the "has account" state agrees with
    the old badge on every row, and 1033 Lenox independently reproduces the
    58. All three states were exercised live on 605 with seeded rows, then
    deleted.
  * The demo guardrail lives INSIDE sendHoaInvitationEmail and
    sendInvitationAcceptedEmail, and resend-invitation.post.ts requires
    requireAdminAccess before it rotates a token.
- THE PROPERTY MANAGER POLICY NOW READS hoa_member_units (2026-08-27), scoped
  member_id.organization exactly like the HOA Admin and HOA Member grants that
  were already there, read-only. Declared in
  scripts/setup-directus-permissions.ts as pmLevel: "read_only" IN THE SAME
  COMMIT.
  ⚠️ THAT SCRIPT IS THE DECLARATION AND IT REMOVES WHAT IT DOES NOT DECLARE.
  A permission applied by hand and not written into COLLECTION_CONFIGS is
  deleted the next time anyone runs `pnpm run setup:permissions` — the audit
  prints it as "Would remove". Always land the hand write and the config entry
  together, and re-run `setup:permissions:audit` to confirm they agree.
  ⚠️ NEVER run the APPLY (`pnpm run setup:permissions`) to land one grant.
  It rewrites every role's every collection; the audit currently reports 3
  pre-existing drifts on hoa_channel_messages/hoa_channel_mentions that an
  apply would silently "fix" in the same breath.
- JAY IS AN HOA ADMIN OF 605 LINCOLN ROAD, NOT AN APP ADMINISTRATOR
  (2026-08-27). His membership already said HOA Admin + owner + active and was
  not touched; his Directus ACCOUNT was the thing that was wrong, and it took
  TWO writes — the role AND a personal directus_access row granting the
  Administrator policy. He keeps full admin of 605 and the email builder.
  The app Administrator role now holds only Peter and the emailless service
  account.
- THE TWO CHANNEL-PERMISSION DRIFTS ARE CLOSED (2026-08-27) — by fixing the
  DECLARATION, with NO write to production. `setup:permissions:audit` now
  reports create 0 · update 0 · remove 0 across every role and collection.
- Test baseline is 1575 across 89 files.

⚠️⚠️ THE SINGLE MOST IMPORTANT THING IN THIS WORKSTREAM — two ORTHOGONAL axes.
  `hoa_members.status = active` means AN ACTIVE MEMBER OF THE COMMUNITY (a
  current owner or tenant). It does NOT mean "uses the app". Whether someone has
  ever signed in is a SEPARATE axis: `hoa_members.user` being set.
  An active member who has never logged in is NORMAL AND CORRECT, and is
  exactly who an invitation is FOR. 1033: 59 active, only 1 with an account.
  NEVER demote a member's `status` because they have no account. A previous
  session proposed exactly that and it was wrong. "Invited" is not a membership
  status — it lives in `hoa_invitations.invitation_status`, and since Phase 5a
  it is SHOWN in its own column, which is the whole point.

Then, the work — ASK PETER WHICH, do not do all of these:

  5b. THE ROSTER GAPS — ⚠️ PETER AND JAY ARE HANDLING THESE THEMSELVES
      (Peter, 2026-08-27). Do NOT propose scripts, backfills or consolidations
      for them; the numbers below are context for reading the app, not a task.
      Phase 3's UI is what they will use.
    Re-measured 2026-08-27:
    - 1033 Lenox: 59 active — 3 with `member_type: null`, 4 with no unit link,
      56 links of which ZERO carry a residency.
    - ⚠️ NOT ONE of the 81 unit links in production carries a residency, in any
      org. Every member still resolves through the member_type fallback.
    - 605 Lincoln Road: 33 active, ALL 33 with no unit link, and only 2
      `hoa_units` rows for ~26 units named in company strings. (31 is the
      subset without accounts — what invitableMembers() returns.)
      ⚠️ READ THE OPERATOR TODO ON 605 BEFORE PROPOSING ANYTHING HERE. 605 is a
      COMMERCIAL HOA. Its 33 "members" are mostly LLCs entered by Jay, the
      property manager, as RECIPIENTS FOR THE EMAIL BUILDER — one row per unit,
      the unit number inside the `company` string, only 7 rows with a personal
      name. Four entities own several units and so hold several rows; those are
      NOT duplicates and MUST NOT be deleted. The units must be created before
      any consolidation is possible, and the strings are ambiguous enough
      (`601 Lincoln RD 501 Holdings LLC`) that this needs Jay or Peter rather
      than a parser.

  - `subscription_plans` ROW FILTER — safe, recommended. Apply
    {status:{_eq:"published"},is_active:{_eq:true}} to the public grant AND add
    the same filter to ALLOWED in scripts/audit-public-policy.ts in the SAME
    commit, or the daily job goes red the next morning.
  - `subscription_plans` FIELD SCOPE — test on a dev server first. Landing.vue
    and experimental.vue FILTER on status and is_active, so this could SILENTLY
    EMPTY the marketing pricing section. Low value; consider skipping.
  - Stale comment in core/server/api/domains/verify.post.ts still claims
    verification "lets Caddy issue a cert via /api/domains/ask". No Caddy, and
    that is not a cert gate on Vercel. Comment only, 2 minutes.
  - The 29 remaining `member_type` readers — display/analytics only, none
    decide mail. One at a time.
  - THE 58 RESIDENT INVITATIONS — gated on Peter's Vercel move, NOT ready.
    ⚠️ Phase 4 is what makes this sendable at all; before it, every one of the
    58 was refused as "already has a pending invitation".
    ⚠️ It is 58, not 85: 1033 has 86 members = 59 active + 27 archived, and 1
    active member already has an account. The 27 archived are FORMER RESIDENTS.
    ⚠️ The Portal filter now shows exactly this set — Show: Current +
    Portal: Not invited = 58. Use it as the cross-check on any batch builder.
    ⚠️ BULK MAIL TO REAL PEOPLE. Build it, render the template, produce the
    recipient list as a file, and STOP. Second explicit yes before any send.
    ⚠️ Whichever host the admin is browsing is baked into those links, and they
    sit in inboxes permanently. Decide before/after the domain move deliberately.
    ⚠️ Dedupe by email — invitableMembers() filters ROWS, not addresses, and so
    does the Portal column: ONE invitation to ap@brghomes.com marks BOTH of that
    entity's 605 rows as Invited.

⚠️ A ROW THAT LOOKS LIKE A DUPLICATE MAY BE A DIFFERENT UNIT. Before deleting
any member row, read its `company` string and count what references it across
the 19 collections that point at `hoa_members`. 605's five "duplicates" survived
only because that check was run first.

⚠️ AN INVITATION MAY BE SENT TO AN EXISTING ACTIVE MEMBER, and accept-invitation
ADOPTS that row. Do not "simplify" the adoption branch back into an
unconditional createItem: that splits all 58 of 1033's invitees in two, the
original keeping the unit link and residency, the new row keeping the account.
Adoption uses normalizeResidency, NOT residencyOnAccept — the latter falls back
to "owner" and would rewrite 1033's 22 tenants into owner-only mail audiences.

⚠️ `invitation_status` NEEDS NORMALIZING BEFORE ANY COMPARE. The Directus choice
list carries `"canceled "` WITH A TRAILING SPACE (and so does the generated
type), while cancel-invitation writes `"canceled"`. And `expired` is written
only LAZILY, by accept-invitation when a dead token is used — nothing sweeps
them, so a long-dead invitation still reads `pending`. Read `expires_at`.
core/shared/members/onboarding.ts handles both; any new reader must too.

⚠️ THIS PROJECT COMPILES WITHOUT strictNullChecks, so TypeScript does NOT narrow
a union discriminated on a boolean. Vitest never typechecks, so a bad
`{allowed: true} | {allowed: false}` union passes every unit test and fails only
in `nuxt typecheck` ten minutes later. Prefer one flat shape with nullable
fields.

⚠️ DIRECTUS DOES NOT ENFORCE `choices`. Proved on production: a write of
member_type "COMPLETE-GARBAGE" was ACCEPTED. Server-side normalization is the
ONLY guard. Never drop it assuming the schema covers it.

⚠️ THE UNIT LINK'S `status` IS MEANINGLESS AS A FILTER. 79 of 81 real links are
`draft` (migrate-1033.ts wrote them); only the ones from
member-units/assign.post.ts are `published`. residencyFor() deliberately ignores
it. Anything that filters on it silently drops nearly every real residency.

⚠️ DO NOT SEND TEST MAIL TO REAL MEMBERS. invite-member.post.ts SENDS via
SendGrid. A write to `directus_notifications` EMAILS the recipient from inside
Directus; one row is one mail. A GET to /api/ai/notices/check also SENDS; use
POST with dryRun:true. 1033 Lenox and 605 Lincoln are REAL orgs with real
people. There are NO Directus flows on any collection (only 4 schedule/webhook
flows), so a DIRECT Directus write to hoa_invitations is mail-safe — that is how
Phases 1, 2 and 5a were verified.
⚠️ THE MAIL-SAFE WAY TO EXERCISE ANY INVITATION *ENDPOINT* IS THE DEMO ORG
(is_demo=true) — the guard is INSIDE the senders, so invite, resend AND accept
are all suppressed there; confirm it in the server log rather than assuming.
A 409 branch is safe against any org, because it throws before SendGrid.

⚠️ IMAGES ARE STILL ANONYMOUSLY READABLE ACROSS ALL ORGS. Accepted residual of
the type-filter design, not a bug to re-fix. Do not start without Peter. And do
NOT "simplify" by deleting the public grant: the logo in every already-sent
email is a bare /assets/<id> fetched with no session.

⚠️ A NEW COLLECTION THAT STORES A FILE needs adding to core/server/utils/
file-owner.ts. Forgetting costs a 403 on download, never a leak.

⚠️ A DIRECTUS 403 IS OFTEN A BAD FIELD NAME — but only for a ROOT field. An
unreadable NESTED relational field is SILENTLY OMITTED with a 200. Proved
anonymously on production. So a permission gap on a nested field shows up as a
WRONG NUMBER, never an error. Query `?fields=*` first.

⚠️ A PUBLIC GRANT CANNOT BE TENANT-SCOPED. VERIFY PUBLIC GRANTS FROM THE
ANONYMOUS SIDE — a curl with NO token is the view that matters.

⚠️ A DIRECTUS 204 ON CREATE IS A WRITE, NOT A REJECTION. Check for, and delete,
anything a probe creates.

⚠️ COLD vs WARM DEV SERVER FAKES A DIFF. Take a noise control first.

⚠️ zsh DOES NOT WORD-SPLIT `$VAR`, and globs BOTH Directus filter URLs AND bare
`--include=*.ts` flags — quote them.

⚠️ WHEN CAPTURING AN EXIT CODE, CAPTURE THE COMMAND'S, NOT A PIPELINE'S.
`pnpm typecheck | tail -25; echo $?` reports tail's 0 and hides real failures.

⚠️ `sleep` IN A TOOL SHELL DOES NOT ADVANCE THE WALL CLOCK — polling with it
burns turns and tells you nothing. To wait on a long build, use ONE backgrounded
`until grep -q MARKER logfile; do sleep 15; done` and let the completion
notification arrive. Do not issue repeated sleep-and-poll commands.

Quality gate per commit: typecheck 0, vitest 1575/1575 (89 files), build green,
hairline audit green at BASELINE 0 (it BLOCKS commits via husky). Do NOT run
`pnpm build` and `pnpm typecheck` concurrently, and stop the dev server before
either — they corrupt each other's `.nuxt` cache. Both take >10min; background
them and wait on ONE marker.

Verify against real data, not fixtures — every real bug in the last eight
sessions was found that way and none by unit tests. Phase 4's biggest find (a
duplicate-member split that would have torn all 58 invitees in half) came from
READING accept-invitation while planning; the 605 find came from looking at the
actual rows before deleting them; Phase 5a's trailing-space `"canceled "` came
from reading the FIELD SCHEMA rather than the generated type. The highest-value
check in this workstream is a BEFORE/AFTER DIFF OF THE ACTUAL DECISION OR
RECIPIENT SET across all 7 orgs.
Use your own dev server (preview_start, never Bash) — a session already exists
in the in-app browser, no login needed, and
⚠️ THAT SESSION IS peter@huestudios.com WITH THE APP ADMINISTRATOR ROLE, so
requireAdminAccess passes for EVERY org including the real ones. BUT the members
page ALSO checks the user's OWN hoa_members rows, and peter has one in exactly
TWO orgs — 1033 Lenox and 605 Lincoln Road. Every other org renders "No
Organization Found". The SELECTED ORG IS 1033 LENOX regardless of the slug in
the URL; switch it with localStorage.setItem('selectedOrgId', <id>) + reload.
⚠️ Port 3000 may hold a hung node process; preview_start's autoPort moves to
another port. Cookies ignore the port, so the session still applies.
⚠️ Browser-pane SCREENSHOTS AND read_page BOTH FAIL on the dev server tab
(viewport reports 0x0). javascript_tool works fine — drive the DOM and fetch
with it, or use curl. It also races the SPA: wait for a selector in an async
IIFE rather than reading straight after navigate. Browsing writes hoa_activity
rows; cookie-less curl and API calls do not. Delete every row you create
(filter on the browser's session_id) and re-check the counts:
demo 462, demo-classic 13 (demo-classic is a CONTROL, never write to it),
1033 Lenox 285, 605 Lincoln 65, hoa_invitations 1, hoa_member_units 81 with 0
carrying a residency, hoa_members 136.

When done: update the plan's phase status and Operator TODOs, and ask before
pushing.
````

## The owner's representative (2026-12-11)

An individual property manager, relative or attorney who acts for a unit's owner. A third value on the **unit link** (`hoa_member_units.member_type = "representative"`), not a login role and never on the person's own row.

- `standingFor(member)` answers what reaches them (an owner's view: meetings, documents, notices, forms, owners' email, the unit's records and spaces, reporting a lease). `residencyFor(member)` answers what they are, and is null: they are not counted, billed, sent dues reminders or matched to a QuickBooks customer as an owner.
- Use `standingFor` to decide access and audiences, `residencyFor` to count, `residencyLabel` to name.
- `can_manage_billing`, per link and off by default: they also see and pay that unit's owner's charges (`core/shared/billing/managed.ts`), and get the dues reminder for a charge that names the unit. The charge and its payment stay the owner's; the payment's metadata, the receipt and the ledger say who paid. Never the owner's other units, saved payment methods or credit balance.
- `acts_as` (`property_manager`, `family`, `attorney`) is only the label: "Owner's property manager". It is not the community's Property Manager role. A read that names people spreads `RESIDENCY_LABEL_FIELDS`.
- The link also holds `authorized_by`, `authorized_on`, `can_vote` and the existing `end_date`. Admins set them on the Members page; `member-units/assign` writes them, and clears them when the link becomes an owner's or a tenant's.
- Accepting an invitation never turns a representative's link into an owner's.
- **Order:** run `pnpm add:owner-representative --apply --backup <file>` before deploying code that reads the fields. Directus refuses a read naming a field it lacks, which would break the decision, Payments, directory and Members pages.
