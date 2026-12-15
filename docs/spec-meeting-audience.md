# Spec — a meeting's audience limits who can see it

Decided with the operator 2026-12-03, while writing `docs/spec-meeting-presentations.md`. Written 2026-12-03.

A meeting's `target_audience` (all · owners · tenants · board_members) today only picks who is notified (`core/server/utils/reminders.ts`). The member meetings page lists every published meeting to every member, so a tenant can open a meeting marked for owners and read its agenda and minutes. From this change, **the audience is who can see the meeting**, and everything that hangs off it: agenda, minutes, recording, RSVP, calendar file, comments, and its presentations. Posted agendas and minutes, their PDFs and who may approve: `docs/spec-meeting-papers.md`.

## The rule

`core/shared/audience/reach.ts`, pure, modelled on `reachesRecipient` in `core/shared/home/acknowledgments.ts`, and shared with decisions (`docs/spec-decisions.md`), which spell the audiences the same way. Whichever spec is built first creates it:

`audienceReaches(audience, who)` (meetings may re-export it as `meetingReaches`) where `who` is `{ residency: "owner" | "tenant" | "none", board: boolean }` from the caller's role context.

| Audience | Reaches |
|---|---|
| `all` (or null) | every active member |
| `owners` | residency owner |
| `tenants` | residency tenant |
| `board_members` | a current board seat |
| anything else | no one |

- **Whoever works meetings sees every meeting** (admin, a manager with the `meetings` grant, a helper or committee holding it): that is the work rule, not this one.
- **A board seat sees every meeting**, whatever its audience. The board calls the meetings; an owners' meeting it cannot see is not one it can run.
- Meetings spell the board audience `board_members`; notices spell it `board members`. Each keeps its own spelling; the two functions are not merged.
- A meeting that does not reach the caller is **absent**, as an unpublished one is: not listed, and a 404 by id.
- **Only an active membership is reached** (decided 2026-12-03). A pending membership sees no meeting, its files, calendar file, comments or decks, whatever the audience and even with a board seat on record: `RoleContext.active` (true only for an active row in `resolveRoleContext`) becomes `MeetingViewer.active`, and `meetingReaches` requires it of anyone who does not work meetings. A pending admin keeps the work rule, as today. The list answers a pending member with no meetings (200, so home and the feed load without errors); one meeting, its RSVP, calendar file and comments are a 404; a meeting file and a slide image are refused; a deck is a 403, as for any non-member.

## The community's default (2026-12-11)

A community sets who a **new board meeting** starts open to: **Owners only** or **Everyone**. It is `modules.meeting_audience_default` on `hoa_organizations` (`core/shared/meetings/default-audience.ts`), set by an admin on Setup › Features, under Meetings. It is only a starting value: each meeting keeps its own `target_audience`, the editor can change it, and that value alone decides who sees the meeting.

- **Unset or unknown reads Owners only.** Minutes often name units, money owed and disputes. A meeting can be opened to tenants at any time; one they have read cannot be taken back. Whether tenants are entitled to see meetings is for the association's documents or its attorney, and the app does not say.
- Annual, special and committee meetings start at Everyone, as before. A meeting the assistant schedules takes the same default and is still a draft.
- **Existing meetings change only on request.** The setting says how many board meetings differ and offers to change them, behind a confirmation with the count (`POST /api/org/meetings/audience-default/apply`, 409 if the count or the setting moved). One set to tenants or to the board alone was narrowed on purpose and is left.
- **Narrowing takes back unread notices** of the people a meeting no longer reaches, from the apply and from the editor. Opening meetings up notifies no one. Emails already sent stay sent.

## Enforcement is on the server

Directus cannot express residency in a permission filter, and a rule only the page applies is not a rule. So the member's reads move behind routes, as polls' did, and the HOA Member policy stops reading `hoa_meetings` directly.

1. **One member read:** `GET /api/org/meetings/mine?orgId=` returns the published meetings that reach the caller, with the fields the member page shows. The caller's role context rides in the same batch as the meetings (`readBeforeGate`), so it stays one Directus round trip.
2. **Every place a member reads meetings uses it** or a server read that applies the same function. Found so far: `app/components/pages/MeetingsPage.vue`, `core/app/composables/useActivityFeed.ts`, `useHomeGlances.ts`, `useStackItems.ts`, `app/components/feed/FeedItem.vue`. The session building this confirms the list by search before changing anything.
3. **Routes that take a meeting id check it:** `meetings/[id]/rsvp.get.ts` and `rsvp.post.ts`, `core/server/api/meetings/[id]/calendar.get.ts`, and comment reads and writes on a meeting (`core/app/config/commentCapabilities.ts` and the routes behind it).
4. **Notifications are unchanged:** they already go to the audience.
5. **Then the permission goes:** `scripts/setup-directus-permissions.ts` sets the HOA Member level on `hoa_meetings` (and its attendee and file junctions, where a member reads them) to what the routes need and no more. The operator runs it. Until it is run, steps 1 to 3 are a page rule only; say so in the hand-over.

## Presentations

`docs/spec-meeting-presentations.md` "Who may do what": a member may view a deck when it is published and on at least one published meeting **that reaches them** and has started (or the deck's `show_before_meeting` is on). The deck's pure function takes, per meeting, whether it reaches the caller.

## Tests

- `tests/shared/meeting-audience.test.ts`: each audience against owner, tenant, no residency, board seat; null and unknown values.
- `tests/server/meetings-member-routes.test.ts`: the list leaves out meetings that do not reach the caller; RSVP, calendar and comments answer 404 for one; whoever works meetings and a board seat see all; another community's meeting is a 404.
- `tests/shared/meeting-default-audience.test.ts` and `tests/server/meeting-audience-default-routes.test.ts`: the default, who may set it, the apply with its count, what an owner, a tenant and a board seat then get, and the notices taken back.
- The existing meetings and reminder tests still pass unchanged.

## Order

Built after the presentations routes and before decks are attached to meetings, so the member meetings page moves to its route once.
