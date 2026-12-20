# Spec — The track: idea to vote to board approval to project

Builds on `docs/spec-ideas.md` (the loop), `docs/spec-decisions.md` (polls and ballots), `docs/plan-meeting-papers.md` (agenda, minutes, the Decisions callout), `docs/spec-meeting-presentations.md` (the live poll slide) and the projects routes (`core/server/api/org/projects/*`). Written 2026-12-19. Direction confirmed with the operator 2026-12-19: one track from idea to project, the hand-off built first, and a board vote that can be tied to a meeting when one is required. The points under "Open" are not yet decided.

Every organization on the instance is test data, so the schema changes come with no migration or backfill.

## What is wrong today

- **A decision reaches a project only through an idea.** `POST /api/org/ideas/:id/project` is the one route. A decision the board wrote itself has no way to a project.
- **The chosen option is lost.** `ideaProjectDraft` carries the idea's title and body. The winning option's cost, images and PDFs stay on the decision, though `hoa_projects` has `budget_amount` and files.
- **Board approval is a status change.** `approved` on an idea is one person pressing a button. Nothing says which board members agreed, how, or at which meeting.
- **Nobody sees the whole journey.** A member follows an idea page, a decision page and a project page, joined by links.
- **An open decision is a quiet page.** A comment thread and a vote; on a ballot, nothing moves until it closes.

## The shape

> Idea → Discussion → Vote → Board → Project

A **track** is not a new record. It is worked out from records that exist and one new one:

| Stage | Record | Reached when |
|---|---|---|
| Idea | `hoa_ideas` | Submitted. Skipped when the board starts at a decision |
| Discussion | `hoa_polls`, draft | The draft decision is shared for questions (below) |
| Vote | `hoa_polls`, open | The decision opens |
| Board | `hoa_board_approvals` (new) | The decision closes with a chosen option, or an idea is sent to the board without a vote |
| Project | `hoa_projects` | Started from a passed approval |

`core/shared/track/stage.ts` (pure): `trackOf({ idea, decision, approval, project })` returns the stages, which is current, and the sentence for each ("19 of 28 units voted. Option 2, Hotel Chic Dark, was chosen", "Approved by the board at the 14 January meeting, 4 to 1"). Every page that shows a track draws from it.

**A vote closing never approves anything**, as `spec-ideas.md` already says. It moves the track to Board and stops.

## The records

`scripts/create-track-collections.ts` (idempotent, `--dry-run`; the operator approves and runs it, then `pnpm generate:types` and `pnpm snapshot:layout`).

**`hoa_board_approvals`** (new): what the board was asked, and its answer.

| Field | Type | Meaning |
|---|---|---|
| `organization` | M2O, required, CASCADE | |
| `decision` | M2O `hoa_polls`, SET NULL | The decision it follows. Null when an idea went straight to the board |
| `idea` | M2O `hoa_ideas`, SET NULL | The idea, when there is one |
| `option_id` | string, null | The chosen option, frozen with `option_label` and `option_cost` so the record reads the same if the decision is deleted |
| `motion` | string ≤ 300, required | The words voted on. Pre-filled: "Approve Option 2, Hotel Chic Dark, at $18,400, as chosen by the owners" |
| `method` | sign_off · board_vote · meeting_vote | How it is to be approved (below) |
| `meeting` | M2O `hoa_meetings`, SET NULL | The meeting it is on, or was ratified at |
| `status` | pending · passed · failed · tabled | |
| `moved_by` · `seconded_by` | M2O `hoa_members`, SET NULL | Meeting votes; optional elsewhere |
| `yes` · `no` · `abstain` | integer | Kept by the vote route |
| `decided_at` · `decided_by` | timestamp · M2O `directus_users` | Who closed the vote or signed off |
| `note` | text ≤ 1 000, null | Required on failed and tabled |
| `project` | M2O `hoa_projects`, SET NULL | The project it started |

**`hoa_board_approval_votes`** (new): `approval` (M2O, CASCADE) · `organization` · `member` (M2O `hoa_members`) · `vote` (yes · no · abstain) · `date_updated`. The row id is a UUIDv5 of (approval, member), the Decisions trick (`decision-ids.ts`).

**New fields on `hoa_projects`**: `decision` (M2O `hoa_polls`, SET NULL) and `board_approval` (M2O `hoa_board_approvals`, SET NULL).

No Directus policy reads or writes the two new collections. Every read and write is a route under `/api/org/board-approvals` with the app's token.

## Slice 1: the hand-off

**Done 2026-12-19** (commits `75475449` to the commit that adds this note, local main). Walked in Payments Test HOA: a decision sent to the board, approved, and its project started from the sheet; an idea put to a vote, approved on the idea page, and its project started there. Both projects took the chosen option's cost, image and PDF. Settled while building, against the points below:

- **Who sees the panel:** whoever runs decisions, and anyone with project write access, so a projects helper can start a project from a passed approval. Only a board seat or an admin sends or decides.
- **The idea page's Approve** by a board seat or admin completes the waiting approval, or makes a passed sign-off. When the idea's vote chose an option, the sign-off approves that option with its motion. It writes the same `board_approval_passed` row the panel writes. A helper's Approve approves the idea and leaves no board record. A failed approval is never turned into a pass.
- **A project started from the idea page** goes through the same hand-off as the panel when there is a passed approval with an option.
- **Two people at once:** deciding and starting are conditional writes on the approval, so a second answer or a second project is refused (409).
- **The motion** says who chose: "by the owners" on a ballot, and the poll's audience on a poll ("by the members").

What the operator asked to have first. It stands alone: no track view, no meeting.

- **Board approval panel** on a closed decision with outcome `chosen`, shown to whoever runs decisions. It states the outcome sentence and the motion, with Approve, Not approved and Table. In this slice every approval is a `sign_off`: one board seat or admin decides, with a note.
- **`tied`, `not_passed`, `no_quorum`, `no_votes`** show no panel. The board may still write a motion by hand ("Send to the board anyway") and names the option itself.
- **Start the project** appears on a passed approval, for whoever has project write access (`getProjectAccess().canWriteAll`). Without it the panel says who can, as the idea page does.
- **What the project takes** (`core/shared/track/handoff.ts`, pure, `decisionProjectDraft`):

| Project | From |
|---|---|
| `title` | The decision's title, with the option's label when there are more than two options |
| `description` | The option's summary, then the decision's one-line description |
| `budget_amount` | The option's `cost`. The `cost_note` goes in the description: a per-unit cost is not a budget |
| Files | The option's images and PDFs, **copied** as project record files (as `copyIdeaPhotoAsCover` copies an idea's photo), so deleting the decision leaves the project whole |
| `decision` · `board_approval` | The links back |
| `member_visible` | true |
| `status` | `planning` |

- **The sheet shows all of it before anything is created**, each line editable, so the board corrects a budget without knowing where it came from.
- **The idea follows.** When the decision came from an idea: a passed approval sets the idea `approved` (writing `idea_approved` as today), a failed one `declined` with the note, and starting the project sets the idea's `project`. The idea page's own Approve button stays as the short route for an idea that never needed a vote, and writes a `sign_off` approval so the record is the same either way.
- **Ledger:** `board_approval_passed`, `board_approval_failed`, `board_approval_tabled`, category `governance`, owners-visible. Each carries the motion, the method, the counts, the decision's and meeting's ids and titles. Whether names are carried is under "Open".

## Slice 2: the board vote, and the meeting it belongs to

**Done 2026-12-19** (commits `c0a4de9c` to `98a144eb`, local main). Walked in Payments Test HOA: a board-only decision sent to the board, put on a board meeting, refused at close until the quorum was recorded, a director's vote plus a hand vote, closed 2 to 0 with the roll call in the minutes; a sign-off ratified at a meeting; the meeting's motions list and the project's reference line; the motion presented in the meeting room. Reviewed (`46ba333e` to `a82b9726`). Not built, against the points below:

- **The Settings default for the method.** Every approval starts as a sign-off and is changed in the panel. Waits on open item 3.
- **A motion slide in a presentation deck.** Needs a `motion` choice on `hoa_presentation_slides.kind` (a schema change). The meeting room shows it.
- **Closing from the room.** A vote is closed from the decision page.
- **Voting before the meeting starts.** Directors may vote while the meeting is scheduled, since nothing moves a meeting to in progress except the status dropdown; closing still needs the quorum. Peter to decide.

A community chooses how its board approves, in Settings, with a per-approval override in the panel:

| Method | Is | For |
|---|---|---|
| `sign_off` | One board seat or admin approves | Small matters. The default |
| `board_vote` | Every board seat votes in the app, without a meeting | Things that cannot wait |
| `meeting_vote` | Voted at a board meeting, and recorded in its minutes | When the bylaws or the amount require a meeting |

**Who votes:** current board seats, from the role context. A manager or admin with no seat runs the vote and does not cast one.

**The rule** (`core/shared/track/board-rule.ts`, pure): passes when yes votes are more than half of the seats voting, abstentions aside, and at least half of all seats voted. A tie fails. **A `board_vote` taken without a meeting passes only when every current seat votes yes** (unanimous written consent, which many states require for a board acting outside a meeting); one no, one abstention or one seat not voting, and it fails. A `meeting_vote` uses the majority rule above.

**Votes are named** (decided 2026-12-19). Each director's vote (yes, no, abstain) is shown on the approval, written into the minutes row as a roll call ("Yes: Lee, Park, Chen. No: Diaz."), and carried by name in the `board_approval_*` ledger entry. The counts stay alongside. A director may change their vote until the vote is closed; after that it is fixed. A seat that did not vote is listed as not voting.

### Tying an approval to a meeting

- **Add to a meeting.** The panel offers the community's next board meeting by name and date ("Board meeting, Thursday 14 January"), a list of the other upcoming ones, and "Schedule a meeting". Choosing one sets `meeting` and puts an item on that meeting's agenda paper under "Motions": the motion, with a link to the decision. Removing the approval from the meeting removes the item. Moving it to another meeting moves it.
- **In the meeting.** The agenda item has "Open the vote". Board seats vote on their own phones or laptops; the meeting room and the presentation show the motion, the option's image and cost, and how many seats have voted, on the pattern of the live poll slide (`core/shared/presentations/live-poll.ts`). Whoever runs the meeting can instead type the result in (moved by, seconded, counts) when the board voted by hand.
  - *Built (2026-12-19):* in the meeting room the agenda's motion lines are marked "Motion"; presenting one puts the motion on everyone's screen (`MeetingsRoomMotion`, `GET /api/org/board-approvals/:id/screen`, `core/shared/track/motion-screen.ts`). While open it shows "3 of 5 directors have voted" and nothing about who voted how; a director gets Yes, No and Abstain on their own device. Once decided it shows the result and the roll call by name. A meeting vote added after the agenda was posted is added to the end of the room's slides. A motion slide in a presentation deck is not built: it needs a new `motion` choice on `hoa_presentation_slides.kind`, a schema change.
- **Closing the vote** needs the meeting's quorum recorded as met (`PUT /api/org/meetings/:id/quorum`); the page asks for it there if it is blank.
- **The minutes write themselves.** A closed meeting vote adds a row to the minutes' Decisions callout (`DecisionRow`: decision, moved by, seconded, result, tally), linked to the approval by id, so it is never typed twice and never drifts. The row is locked in the editor and says where it came from. Decisions at a glance (`gatherDecisions`) picks it up with no change.
- **Tabled** keeps the approval pending and offers the next meeting.
- **Ratifying.** A passed `sign_off` or `board_vote` can be added to a later meeting "to ratify". The minutes get the row; the approval keeps its original date and gains the meeting.

### Easy reference, both ways

- **From the work to the meeting.** The decision page, the idea page, the project page and the track all show one line: "Approved by the board at the 14 January meeting, 4 to 1", linking to the meeting and to its posted minutes once they exist.
- **From the meeting to the work.** The meeting page lists its motions beside its minutes and decision records, each with its result and links to the decision and the project it started.
- **The ledger entry** carries the meeting's id and title.

## Slice 3: the track, for members and for the board

**Done 2026-12-19** (commits `071fe83e` to `8fc1522b`, local main; with slice 4, `071fe83e` to `02e9f636`). Walked in Payments Test HOA as an admin only; a member's view rests on `tests/server/track-reads.test.ts`. Reviewed (`ea13d780`, `66724764`, `8fc1522b`). Not built or left open:

- **The tracks read stops at 200 ideas** (`GET /api/org/tracks`, `trk_ideas`). An older idea past that is not on "Where things stand" or the pipeline. Decisions are read in full since `66724764`.
- **In the Pipeline, a failed open leaves the sheet stale.** When Discussion → Vote is refused, the open sheet is not read again.
- **With decisions off, an Idea → Board drag names a hidden column** in the sentence that returns the card.
- **Walked as admin only.** A member's track and "Where things stand" were not walked live.

**Members' half done 2026-12-19.** `core/shared/track/stage.ts` (`trackOf`) and `facts.ts` (what one viewer may know), `Track/TrackLine.vue` on the idea, decision and project pages (member and admin), and "Where things stand" on the decisions page (`GET /api/org/tracks`). Walked in Payments Test HOA as an admin; a member's view is covered by `tests/server/track-reads.test.ts`, not walked.

**Board's half done 2026-12-19.** The pipeline is the Decisions page's **Pipeline** tab (`/polls?tab=pipeline`, `Decisions/PipelineTab.vue`, `Track/Pipeline.vue`), shown to whoever runs decisions (an admin, a board seat, the `feedback` grant) with decisions switched on. It sits there because that page is where the board already works decisions: drafts, open votes and the board's approval all start from it, and `/admin/polls` holds only the editor. The tab is added by the page, not `NAV_TABS`, since a board seat is not `admin` in the nav context. The drag rules are `core/shared/track/pipeline.ts` (`planPipelineMove`, `nextStepOf`); the drag uses `AppDropTarget`, as the request board does. A track the board approved whose project is not started waits in Board, so starting it is the Board → Project step. The open sheet shares `Decisions/OpenPreflight.vue` with the editor. With ideas off the Idea column goes; "Where things stand" leaves out tracks waiting at a stage that is off, and reads nothing with both off. The track's Board stop links the minutes for whoever runs decisions, and the idea, decision and project pages no longer repeat the approval sentence under it.

- **Members** see the track at the top of the idea, decision and project pages: five stops drawn as the projects line is, the current one marked, each with its sentence. `/[slug]/decisions` gains a "Where things stand" list of every track that is not finished.
- **The board** gets a pipeline: a column per stage, a card per track. Dragging a card to the next column does the real thing, through the routes above and nothing else:

| Drag | Does | Asks for |
|---|---|---|
| Idea → Discussion | Creates the draft decision | Poll or ballot |
| Discussion → Vote | Opens it | The preflight the open route already returns |
| Vote → Board | Nothing: only a closed decision can be there | Says when it closes |
| Board → Project | Starts the project | The hand-off sheet |

A drag that is not allowed returns the card and says why in one sentence. Every drag has a button that does the same, for keyboards and phones.

## Slice 4: more for members to do

Each is separate and can be dropped.

**Done 2026-12-19** (commits `9b65f957` to `02e9f636`, local main), after `hoa_comments.option_id` and `hoa_polls.shared_at` were added (`30efef06`, `scripts/add-decision-question-fields.ts`). Reviewed: the cost share, side by side and the turnout meter (`b6a5e268`, `f29c13e1`); questions and Coming to a vote (`02e9f636`). Walked in Payments Test HOA as an admin only; the member's side rests on `tests/server/decision-questions.test.ts`, `decision-coming.test.ts` and `comment-mentions.test.ts`. Settled while building:

- **A waiting question** is its asker's and whoever runs decisions'; an answered one shows under the option for everyone who sees the decision. Questions stay out of the decision's own thread and close when voting does. A notice of a new comment on a decision goes only to those of its earlier commenters who may read it, so a waiting question reaches no other member.
- **Coming to a vote** is a draft with `shared_at` set, from the editor's "Share for questions". Sharing tells nobody; opening does. Taking it back hides it again. Opening keeps `shared_at`, as the record of when it was shared; only a draft reads it. The vote route refuses a shared draft as any draft (`not_open`).
- **A removed option's questions** are kept. A removed option's key is not given to a new one once it has questions, and its questions show below the options, "About an option since removed", still answered by whoever runs decisions.
- **The cost share** is read only by the decision page (`costShare` beside the decision). A cost noted as per unit is not divided.

Not built or left open:

- **No notice of a new question to whoever runs decisions.** A question reaches them only if they have commented on the decision before; otherwise they find it on the page.
- **A shared draft is left out of search, page blocks and presentation slides**, which still read open decisions only. Its audience finds it on the Decisions page and its track.
- **Walked as admin only.** A member asking, and reading a shared draft, were not walked live.

- **Questions on an option.** A member asks about one option; whoever runs decisions answers; answered questions sit under that option for everyone. Stored as comments with the option's id, through `decision-comments.ts`.
- **What this costs my unit.** Under an option's cost, for an owner: their share, from the unit's `voting_weight` when the community has defined it, else an equal split. Labelled an estimate.
- **Side by side.** Two or three options next to each other: image, cost, tags.
- **Turnout meter** on an open ballot: "19 of 28 units have voted", never the tally. Results visibility is unchanged.
- **Discussion before the vote.** A draft decision can be shared with members as "Coming to a vote": readable, open for questions, not yet votable. Options stay editable until it opens.

## Build order

1. Schema, the approval panel with `sign_off`, the hand-off sheet, the ledger entries, the idea following.
2. `board_vote` and `meeting_vote`: the setting, the vote route, the agenda item, the in-meeting vote, the minutes row, ratifying, the reference lines.
3. The track for members, then the pipeline.
4. Slice 4, in the order listed.

## Open

1. ~~Are board votes named?~~ Yes: each director's vote is on the record (slice 2, "The rule").
2. ~~A board vote without a meeting.~~ Every seat must say yes. A community setting to allow a majority instead is left for later.
3. **Which method is the default,** and should an amount set it ("anything over $5,000 goes to a meeting")?
4. **Does passing start the project by itself,** or is Start the project always a person's step? This spec keeps it a person's step, because project write access is a different grant.

## To check before building

Read, not assumed, when slice 2 starts: how the agenda paper stores its items and whether an item can carry a link to a record; what the meeting room (`Meetings/Room.vue`) can show; how `hoa_meetings` marks a board meeting from an owners' meeting.
