# Spec — Decisions: polls grown into ballots with rich options

Origin: the 1033 project's vote pages (`elevator-interiors.vue`, `paint-railings.vue`, `storage-lockers.vue`), which laid out the case for a choice (renderings, bullet tags, costs, before photos) and collected votes by `mailto:` to the board. Builds on the polls that exist today (`core/app/composables/usePolls.ts`, `/api/org/polls/*`, `hoa_polls`, `hoa_poll_votes`) and on `docs/spec-meeting-audience.md`. Written 2026-12-03. Decisions confirmed with the operator 2026-12-03 ("Decided", at the end).

A **decision** is what a community is asked. It is one of two kinds:

- **Poll** (advisory): one vote per member, changeable until it closes. What `hoa_polls` is today.
- **Ballot**: one vote per unit, cast by any owner of the unit and changeable by any of its owners until the deadline. It has an eligibility list frozen when it opens, an optional quorum and pass threshold, optional weighting by percentage interest, closes itself at its deadline, and records its outcome in the Community Ledger.

Both kinds get **rich options**: images, tags, a cost and attachments, under an intro body, so the decision page itself carries the case the 1033 pages made by hand. The member-facing name is **Decisions**.

Voting is for signed-in members only. There are no emailed vote links and no public voting: an email says a decision is open and links into the app.

Not in this spec: statutory elections (board seats, amendments, anything a state's condo or HOA statute governs: proxies, consent to electronic voting, nominations, inspectors); ranked choice; write-in options; creating a decision from an idea; starting a project from an outcome. Each is a later spec if wanted.

## What is wrong today, and stays fixed

Found while writing this; every step below assumes them fixed.

- **Votes are written from the browser.** `usePolls().vote()` creates and deletes `hoa_poll_votes` rows directly in Directus. Directus checks the row is the caller's own and in their community, but not that the poll is open, not passed its `closes_at`, or aimed at the caller's audience. So a vote after close is refused only by the page.
- **Anonymity is only in the page.** The member and admin policies may read every `hoa_poll_votes` row in their community with all fields, including `user` (`scripts/create-polls-collections.ts`). Anyone with the Directus API can see who voted for what on an "anonymous" poll. The routes are careful (`votes.get.ts` returns counts and the caller's own rows), but the policy is the hole.
- **`target_audience` does not limit who votes.** It picks who is reminded. An owners-only poll accepts a tenant's vote.
- **`closes_at` does not close anything.** It drives reminders. A poll stays open until someone presses Close.
- **The live tally is shown to anyone who has voted**, so early results can sway later voters.

## The records

`scripts/create-decisions-collections.ts` (idempotent, `--dry-run`; the operator runs it, then `pnpm generate:types`). Collection names stay `hoa_polls` and `hoa_poll_votes`: the ledger, reminders, nav and module key (`polls`) already name them, and "Decisions" is a page title, not a schema rename.

**New fields on `hoa_polls`**

| Field | Type | Meaning |
|---|---|---|
| `kind` | poll · ballot (default poll) | Set at create, never changed |
| `body` | text (HTML, ≤ 20 000) | The case: rich text from `TiptapEditor`, sanitized on the server. `description` stays as the one-line summary shown on cards |
| `cover_image` | M2O `directus_files`, SET NULL | Optional |
| `results_visibility` | after_vote · after_close | Polls default after_vote; ballots are always after_close |
| `opened_at` | timestamp | Set by the open route |
| `closed_at` | timestamp | Set by the close route or the auto-close |
| `quorum_percent` | decimal (0–100), null | Ballots only: share of the eligible voting weight that must vote for the result to stand |
| `threshold_percent` | decimal (50–100), null | Ballots only: share an option needs to pass. Null means plurality: the option with the most weight is chosen |
| `threshold_base` | votes_cast · eligible (default votes_cast) | What `threshold_percent` is a share of |
| `weighting` | unit · percentage, null | Ballots: set when it opens (below) |
| `eligible_units` | integer, null | Ballots: the size of the frozen eligibility list |
| `eligible_weight` | decimal, null | Ballots: the sum of the frozen weights (the unit count under `unit` weighting) |

`is_anonymous` keeps its name and means **names are never shown** (below). `allow_multiple` is refused on a ballot.

**New field on `hoa_units`**: `voting_weight` (decimal, 4 places, null): the unit's percentage interest as the declaration states it, e.g. `3.5714`. Null means none is defined.

**`hoa_poll_options`** (new; replaces the JSON `options` list): `poll` (M2O, CASCADE) · `organization` (M2O, CASCADE) · `sort` · `label` (≤ 200, required) · `summary` (≤ 500) · `tags` (JSON list of strings, ≤ 6, each ≤ 40) · `cost` (decimal, null) · `cost_note` (≤ 120, e.g. "per unit, one-time") · `images` (M2M files, ordered, ≤ 6) · `attachments` (M2M files, ordered, ≤ 5, PDF only).

Option ids are what `hoa_poll_votes.option_id` and the ledger tally already carry, so the migration keeps each existing JSON option's `id` as the new row's id.

**`hoa_poll_eligible_units`** (new): `poll` (M2O, CASCADE) · `organization` · `unit` (M2O, SET NULL) · `unit_number` (frozen) · `weight` (frozen: the unit's `voting_weight`, or 1 under `unit` weighting). Written once, when a ballot opens.

**`hoa_poll_votes`** gains `unit` (M2O `hoa_units`, SET NULL; ballots), `cast_by` (M2O `hoa_members`, SET NULL; who last set it) and `date_updated`. On a poll a row is a member's vote, keyed by `user` as today. On a ballot a row is the unit's vote: `user` is null and the row is updated in place when an owner changes it.

**`hoa_poll_vote_log`** (new, append-only): `poll` · `organization` · `unit` (ballots) · `member` · `action` (cast · changed · withdrawn) · `option_ids` (JSON) · `at`. Who did what to a vote, and when. It lets a unit's owners see who changed their unit's vote, and it is never shown to anyone else.

- **No Directus policy reads or writes any of these, `hoa_polls` included.** Every read and write is a route under `/api/org/polls` with the app's token. The member and admin rules on `hoa_polls` and `hoa_poll_votes` are removed in the last step (below), which closes the anonymity hole.
- **Deterministic ids stop double votes.** A ballot's vote row id is a UUIDv5 of (poll, unit); a single-choice poll's of (poll, member); a multiple-choice poll's of (poll, member, option). Two owners voting for the same unit at the same moment collide on the primary key: the first creates the row and the second becomes a change. No composite index is needed.

## Who sees a vote

The routes are the only way to a vote row, so they decide who sees what:

| Who | Sees |
|---|---|
| The member who voted on a poll | Their own choice |
| A current owner of a unit, on a ballot | The unit's choice, who cast it, and its change log |
| Everyone else, the board, managers and admins included | Counts and turnout, as Results visibility allows, never a name against a choice |

- On a poll with `is_anonymous` off, the page may still say how many people voted; it never lists who chose what. The difference with `is_anonymous` on is only that nobody's participation is shown at all (no "Jane voted" anywhere).
- The ledger records counts only, as `buildPollClosedEntry` already guarantees.
- The platform holds the app token and can read the rows, so privacy is from other people in the community, not from the operator. The page does not claim more.

## Who may do what

`core/shared/decisions/access.ts`, pure, extending `core/shared/polls/access.ts` (which it replaces).

- **Run** (create, edit a draft, open, close, extend a deadline, reopen a poll): admin, board seat, a manager with the `feedback` grant, a helper or committee holding `feedback`. As today.
- **See**: whoever runs decisions sees all. A member sees open and closed decisions **whose audience reaches them**, using the shared audience function (below). A draft is absent for a member.
- **Vote on a poll**: an active member the audience reaches. A board seat or manager with no residency the audience accepts does not vote; running a decision is not a ballot, as today's `canVote` already says. A member may change or withdraw their vote until the poll closes.
- **Vote on a ballot**: an active member with a current **owner** link (`hoa_member_units.member_type` owner, `end_date` null or later than now) to a unit on the ballot's eligibility list. A ballot's audience is always owners.
- **A unit has one vote, and any of its current owners may set or change it until the deadline.** The latest change stands. A ballot vote can be changed but not withdrawn: a unit that has voted counts toward turnout. An owner of two units votes for each separately and picks the unit when voting.
- **An owner's representative** (`member_type` `representative` on the unit link, `core/shared/members/residency.ts`) sees what the owner sees, and votes only where the board turned voting on (`can_vote` on that link). They share the unit's one vote and never outrank an owner: they may cast it and change what they cast themselves, but a vote anyone else set stands. An owner may change theirs, and is told of it like any co-owner's. A unit with no owner on file but a representative who may vote can vote. Without voting they vote in no poll either.
- **Co-owners are told.** When one owner casts or changes the unit's vote, the unit's other current owners get an in-app notification ("Jane changed your unit's vote on the elevator interiors to Option 1") through `notifyUsers` (`core/server/utils/notify.ts`), and the decision page shows the unit's choice and its log.

**Shared audience function.** `core/shared/audience/reach.ts` exports `audienceReaches(audience, who)` (committed as `0ec5631c` with the meeting audience work). A board seat always *sees* a decision (it can run one); whether it can *vote* is the residency rule above.

## Rich options

- **Images and attachments are record files**, as presentation slides are: mark `record-decision`, folder `records/decisions` in `RECORD_FILE_MARKS`, `RECORD_FOLDER_KEYS` and `STORAGE_TREE`, uploaded through `private-uploads.ts` (images through `image-optimize.ts`). The asset proxy gains `mayOpenDecisionFile`: file → option or cover → decision → the See rule. The `record-` prefix is already excluded from the public file rule and applied on the live instance (verified during the presentations build).
- **Body HTML** is sanitized on the server with the sanitizer the email builder uses, and rendered with the existing rich-text styles.
- **Editing:** a draft is fully editable. Once open, options are locked (a vote was cast against what they said). Only `body`, `description` and a **later** `closes_at` may change, and a deadline change on a ballot writes a ledger row (`ballot_extended`). A deadline is never moved earlier.
- **Limits** (route-checked): 2–12 options; image ≤ 4 MB; attachment ≤ 10 MB, PDF only.

## Voting weight

- **One unit, one vote is the default.** Percentage weighting applies only when the community has defined it on its units.
- **Set on the units page.** `UnitsPage.vue` gains a "Voting weight (%)" column and field (admins and whoever works units), with the running total shown above the table ("Total 100.0000%"), and `BulkAddSheet.vue` accepts it as an optional column.
- **Chosen when a ballot opens**, from the community's active units:
  - no unit has a weight: `unit` weighting, every unit weighs 1;
  - every unit has one: `percentage` weighting, each unit weighs its `voting_weight`;
  - some have one and some do not: opening is refused, naming the units without a weight. The board fills them in or clears them all.
- **The weights are frozen** on the eligibility list, so editing a unit's weight later does not change an open or closed ballot.
- **If the weights do not total 100%**, the preflight says so ("Weights total 99.9800%"). Opening is allowed, and quorum and threshold are shares of the actual total, so the result is still consistent.
- **Polls are never weighted.** They are one member, one vote.

## Opening a ballot

`POST /api/org/polls/:id/open` (polls use it too; it sets `opened_at` and `status` open).

For a ballot it first builds the **eligibility list**: every unit of the community with `status` active, with its weight. Before the list is written, the route returns a preflight the page shows in a confirm dialog:

- units on the list, and how many have **no current owner on file** ("3 units have no owner on file and cannot vote until one is added"). They stay on the list and count toward quorum;
- the weighting, in words ("One vote per unit" or "Weighted by percentage interest, total 100.0000%"), or the refusal above;
- the quorum and threshold in words ("Passes if units holding at least 50% of the vote take part and one option gets more than half of the votes cast").

Confirming writes `hoa_poll_eligible_units`, sets `weighting`, `eligible_units`, `eligible_weight`, `opened_at` and `status` open, and the reminder engine sends "opened" as today. A unit added to the community after opening is not eligible. An owner added to an eligible unit after opening can vote for it, or change its vote.

## Closing and the outcome

`core/shared/decisions/outcome.ts`, pure: `decideOutcome({ kind, tally, eligibleWeight, quorumPercent, thresholdPercent, thresholdBase })`, where the tally carries per option both the count of units and their summed weight. Quorum and threshold are computed on **weight** (which equals the unit count under `unit` weighting). It returns one of:

| Outcome | When |
|---|---|
| `no_quorum` | Ballot with a quorum, and the weight that voted < quorum × eligible weight |
| `chosen` | An option meets the threshold, or under plurality has the most weight alone |
| `tied` | Plurality and two or more options share the top weight |
| `not_passed` | A threshold is set and no option reaches it |
| `no_votes` | Nobody voted |

with the sentence the ledger and the page use. Under unit weighting: "Option 2, Hotel Chic Dark, was chosen: 19 of 28 units voted, quorum of 50% met, 11 of 19 votes". Under percentage weighting the shares are stated as percentages of the vote, with unit counts in brackets.

- **Closing by hand** (`close.post.ts`, unchanged guard) and **auto-close** run the same function, `closeDecision(orgId, pollId, actor)`, in `core/server/utils/decision-close.ts`.
- **Auto-close** runs at the start of each reminder tick (`/api/reminders/run`, hourly), before rules are evaluated, so the "closed" reminder that tick carries the result. The ledger actor is the system, as billing runs are. The vote route refuses a vote or a change after `closes_at` whatever the tick, so a decision is effectively closed on time and recorded within the hour.
- **Ledger:** polls keep `poll_closed` and `poll_reopened`. Ballots write a new `ballot_closed` entry from `buildBallotClosedEntry`, carrying the tally in ballot order (units and weight per option), units and weight that voted, the eligible totals, the weighting, quorum and threshold, and the outcome. Counts only.
- **A closed ballot cannot be reopened.** Its result is the community's record; to ask again, open a new ballot. A poll can still be reopened, writing `poll_reopened` as today.

## Results visibility

- **Ballot:** while open, everyone (members, board, managers, admins) sees **turnout only**: "17 of 28 units have voted" (and the share of the vote under percentage weighting). Counts appear when it closes. The board running a ballot cannot read the tally early. A unit's owners still see their own unit's choice.
- **Poll, `after_vote`:** as today, a member sees the tally once they have voted, and whoever runs it sees it throughout.
- **Poll, `after_close`:** turnout only until close, for everyone.
- **Presentations:** the poll live slide (`docs/spec-meeting-presentations.md`) follows the same rule. A ballot slide shows options and turnout until close, and Reveal shows nothing more. The planned `decision` slide kind is not needed: the `poll` kind renders rich options once this lands.

## Routes

All under `/api/org/polls`, session required, `orgId` or `slug`, reads batched with the caller's access snapshot.

| Route | Who | Does |
|---|---|---|
| `GET /` | see | List, as today, plus `kind`, turnout and the caller's state (`canVote`, per unit or self: voted, choice, when) |
| `GET /:id` | see | One decision with its options, files, rules, the caller's own or their units' votes and logs, and results as visibility allows |
| `POST /create` | run | Now takes `kind` and the rule fields; creates a **draft** only |
| `PATCH /:id` | run | Draft: everything. Open: `body`, `description`, a later `closes_at` |
| `PUT /:id/options` | run | Draft only: the full option list in order (add, edit, remove, reorder) |
| `POST /:id/options/:optionId/files` | run | Draft only: one image or attachment |
| `DELETE /:id/options/:optionId/files/:fileId` | run | Draft only |
| `POST /:id/open` | run | Preflight (`?confirm=0`) or open (`confirm=1`) |
| `POST /:id/vote` | vote | `{ optionIds, unitId? }`. Checks open, deadline, audience, eligibility; creates or updates the member's or unit's row; appends to the log; notifies co-owners |
| `DELETE /:id/vote` | vote | Polls only: withdraw the caller's vote (logged) |
| `POST /close`, `POST /reopen` | run | As today, through `closeDecision`; reopen refused for a ballot |
| `GET /votes` | see | Kept for the poll card during the move, then removed with the client write |

`PATCH` on units (or the route the units page writes through) accepts `voting_weight` (0 < w ≤ 100, 4 decimals, or null).

`usePolls().vote()` stops writing to Directus and calls the vote route. `getOne()` uses `GET /:id`.

## Pages

No file under `app/components/ui` changes.

- **Decisions list** (`/[slug]/polls`, nav label "Decisions" for members and whoever runs them; the module key stays `polls`): Open and Closed sections as today; each card shows kind, deadline, cover, turnout, and the caller's state ("Your unit voted for Option 2", "Vote by Thu 7 Aug").
- **Decision page** (`/[slug]/polls/[id]`, new): cover and body; option cards with an image gallery (lightbox), tags, cost with its note, attachments; deadline, weighting and rules in words; turnout; a Vote button per option opening a confirm dialog that names the choice, the unit (when the caller owns more than one) and, when the unit has already voted, what it is changing from and who set it; the unit's vote log for its owners; after close, the outcome sentence, the tally in ballot order, and a link to the ledger entry. Comments on the decision use `hoa_comments`, with `hoa_polls` added to `commentCapabilities` (members comment and react; internal notes for the board).
- **Editor** (`/[slug]/admin/polls/[id]` and `/[slug]/manage/polls/[id]`): kind, title, summary, body, cover, options (reorder with `vuedraggable`, per-option images, tags, cost, attachments), audience (polls), quorum and threshold (ballots) with the rule shown in words as it is set, deadline, results visibility (polls), Preview as a member, Open.
- **Units page**: the voting weight column and field, and the total (see Voting weight).
- **Reminders** keep their stages. For a ballot, "opened" and "closing" go to owners of eligible units that have not voted; "closed" goes to every owner of an eligible unit and carries the outcome sentence.

## Migration

Every organization on the instance is test data, so the migration is a script, not a plan: `scripts/migrate-poll-options.ts` (idempotent, `--dry-run`) turns each poll's JSON `options` into `hoa_poll_options` rows with the same ids, sets `kind` poll, and backfills `opened_at` from `date_created` for open and closed polls. Existing votes keep their `user`. The JSON `options` field is removed in the last step, once nothing reads it.

## Tests

- `tests/shared/decision-access.test.ts`: run, see, vote for each hat and residency; ballot eligibility by current owner link, ended link, tenant, owner of two units, unit not on the list; a co-owner may change the unit's vote.
- `tests/shared/decision-outcome.test.ts`: every outcome under unit and percentage weighting; quorum and threshold on weight; weights not totalling 100; threshold of votes cast vs eligible; ties; single-option edge cases.
- `tests/shared/decision-weighting.test.ts`: none, all and some units weighted; frozen weights.
- `tests/shared/audience-reach.test.ts`: already exists.
- `tests/server/decision-vote-route.test.ts`: 401/403/404; closed, past deadline, wrong audience, not eligible; two owners racing on one unit (one row, the second a change); change before the deadline and refusal after; no withdraw on a ballot; log rows; co-owner notification; a unit's choice is returned to its owners and to no one else; poll change and withdraw.
- `tests/server/decision-open-close.test.ts`: preflight counts and weighting; refusal on partial weights; eligibility frozen; auto-close in the tick writes the ledger once; a closed ballot cannot reopen; deadline moves only later and is recorded.
- `tests/server/decision-results.test.ts`: turnout-only before close for every hat on a ballot and an `after_close` poll.
- `tests/server/decision-files.test.ts`: the asset proxy rule.
- `tests/shared/ledger-ballot-entry.test.ts`: the entry carries counts and weights only.

## Build order

1. Schema script (including `hoa_units.voting_weight`), option migration script, types; `decisions/access.ts`, `decisions/outcome.ts`, weighting with tests.
2. Vote route with the vote log and co-owner notifications; `GET /` and `GET /:id` with results visibility; the poll card moves to the routes (no more browser writes).
3. Ballots: open with preflight, weighting and eligibility; `closeDecision`, `ballot_closed`, auto-close in the reminder tick; reminders by unit.
4. Rich options: draft editing routes, option files as record files, the asset proxy rule.
5. Pages: decision page, editor, list updates, comments, the units page weight column.
6. Permissions: remove the member and admin rules on `hoa_polls` and `hoa_poll_votes` from `scripts/create-polls-collections.ts` and `scripts/setup-directus-permissions.ts`; the operator runs the permissions script. Then drop the JSON `options` field and `GET /votes`.

Steps 1–2 refuse late, out-of-audience and duplicate votes and stop early tallies from showing; step 3 makes deadlines close decisions; step 6 closes the permission hole.

## Decided (2026-12-03)

1. **Any current owner of a unit casts its vote, and any of them may change it until the deadline.** The latest change stands; a ballot vote cannot be withdrawn.
2. **Co-owners see their unit's choice**, who set it and when, and are notified in the app when another owner casts or changes it. No one outside the unit sees it.
3. **Quorum counts every active unit**; units with no owner on file are flagged before opening and still count.
4. **One unit, one vote by default; weighted by percentage interest when every unit has a voting weight.** Partially defined weights block opening a ballot.
5. **The member-facing name is "Decisions".** The module key and collection names stay `polls`.
6. **A draft can be deleted; an open or closed decision cannot** (2026-12-04). `DELETE /api/org/polls/:id`, for whoever may edit it (the PATCH gate), 409 `locked` once open. It removes the options and their image and attachment rows, every option file and the cover (their bytes given back to the storage counter), any eligibility, vote and log rows, and the decision's comments with the reactions on them. A comment's own attachments are the commenter's uploads and stay. The editor has "Delete draft" behind a confirm dialog and returns to the list.
7. **The bulk-add units sheet takes an optional voting weight** (2026-12-04), labelled as the unit's % of the community and not an owner's ownership %: a third column when pasting (or the second, when it is a number), one weight for every unit in a pattern. It is checked as the weights sheet checks it (`votingWeightInput`), on the sheet and again by `bulk-create`. The sheet says what the rule will be once the rows are in, and in red when only some active units would have a weight, which blocks opening a ballot.
