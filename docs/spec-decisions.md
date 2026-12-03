# Spec — Decisions: polls grown into ballots with rich options

Origin: the 1033 project's vote pages (`elevator-interiors.vue`, `paint-railings.vue`, `storage-lockers.vue`), which laid out the case for a choice (renderings, bullet tags, costs, before photos) and collected votes by `mailto:` to the board. Builds on the polls that exist today (`core/app/composables/usePolls.ts`, `/api/org/polls/*`, `hoa_polls`, `hoa_poll_votes`) and on `docs/spec-meeting-audience.md`. Written 2026-12-03. Status: proposed; "To confirm" at the end is open.

A **decision** is what a community is asked. It is one of two kinds:

- **Poll** (advisory): one vote per member, changeable until it closes. What `hoa_polls` is today.
- **Ballot**: one vote per unit, cast by an owner of the unit, final once cast. It has an eligibility list frozen when it opens, an optional quorum and pass threshold, closes itself at its deadline, and records its outcome in the Community Ledger.

Both kinds get **rich options**: images, tags, a cost and attachments, under an intro body, so the decision page itself carries the case the 1033 pages made by hand.

Voting is for signed-in members only. There are no emailed vote links and no public voting: an email says a decision is open and links into the app.

Not in this spec: statutory elections (board seats, amendments, anything a state's condo or HOA statute governs: proxies, consent to electronic voting, nominations, inspectors); weighted votes by percentage interest; ranked choice; write-in options; creating a decision from an idea; starting a project from an outcome. Each is a later spec if wanted.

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
| `quorum_percent` | decimal (0–100), null | Ballots only: share of eligible units that must vote for the result to stand |
| `threshold_percent` | decimal (50–100), null | Ballots only: share an option needs to pass. Null means plurality: the option with the most votes is chosen |
| `threshold_base` | votes_cast · eligible (default votes_cast) | What `threshold_percent` is a share of |
| `eligible_units` | integer, null | Ballots: the size of the frozen eligibility list, kept on the row so the outcome reads without it |

`is_anonymous` is renamed in meaning, not in name: on a poll it is **secret** (below); a ballot is always secret. `allow_multiple` is refused on a ballot.

**`hoa_poll_options`** (new; replaces the JSON `options` list): `poll` (M2O, CASCADE) · `organization` (M2O, CASCADE) · `sort` · `label` (≤ 200, required) · `summary` (≤ 500) · `tags` (JSON list of strings, ≤ 6, each ≤ 40) · `cost` (decimal, null) · `cost_note` (≤ 120, e.g. "per unit, one-time") · `images` (M2M files, ordered, ≤ 6) · `attachments` (M2M files, ordered, ≤ 5, PDF only).

Option ids are what `hoa_poll_votes.option_id` and the ledger tally already carry, so the migration keeps each existing JSON option's `id` as the new row's id.

**`hoa_poll_participation`** (new): `id` · `poll` (M2O, CASCADE) · `organization` · `member` (M2O `hoa_members`, SET NULL) · `unit` (M2O `hoa_units`, SET NULL; ballots) · `cast_at` (timestamp). Who voted, never what they chose.

**`hoa_poll_eligible_units`** (new): `poll` (M2O, CASCADE) · `organization` · `unit` (M2O, SET NULL) · `unit_number` (frozen). Written once, when a ballot opens.

**Changes to `hoa_poll_votes`**: `user` stays for a poll that is not secret (it is how a member changes their vote) and is null on a secret poll and every ballot. `date_created` and `user_created` are removed from the collection: on a secret ballot a timestamp would line a vote up with its participation row.

- **No Directus policy reads or writes any of these, `hoa_polls` included.** Every read and write is a route under `/api/org/polls` with the app's token. The member and admin rules on `hoa_polls` and `hoa_poll_votes` are removed in the last step (below), which closes the anonymity hole.
- **Deterministic ids stop double votes.** A participation row's id is a UUIDv5 of (poll, member) for a poll and (poll, unit) for a ballot. A second cast, even a racing one, collides on the primary key and is refused. No composite index is needed.

## Secrecy

A decision is **secret** when it is a ballot, or a poll with `is_anonymous` on.

- A secret vote writes two rows that share nothing but the poll: a participation row (who, when) and a vote row (which option, no user, no time). Participation first; if the vote write fails, the participation row is deleted and the caller is told to try again.
- **A secret vote cannot be changed.** Nothing links the caller to their row, so there is nothing to change. The page says so before the vote is cast.
- An open poll that is not secret works as today: one vote per member (or several with `allow_multiple`), changeable until close.
- **What leaves the server** is unchanged in spirit from `votes.get.ts`: counts, turnout, and the caller's own choice on a non-secret poll. On a secret decision the caller learns only that they (or their unit) voted, and when.
- The platform holds the app token, so secrecy is from people, not from the operator. The page does not claim more.

## Who may do what

`core/shared/decisions/access.ts`, pure, extending `core/shared/polls/access.ts` (which it replaces).

- **Run** (create, edit a draft, open, close, extend a deadline, reopen a poll): admin, board seat, a manager with the `feedback` grant, a helper or committee holding `feedback`. As today.
- **See**: whoever runs decisions sees all. A member sees open and closed decisions **whose audience reaches them**, using the shared audience function (below). A draft is absent for a member.
- **Vote on a poll**: an active member the audience reaches. A board seat or manager with no residency the audience accepts does not vote; running a decision is not a ballot, as today's `canVote` already says.
- **Vote on a ballot**: an active member with a current **owner** link (`hoa_member_units.member_type` owner, `end_date` null or later than now) to a unit on the ballot's eligibility list that has not yet voted. A ballot's audience is always owners.
- **A unit's vote is cast once, by any one of its owners.** Its other owners see "Your unit voted on 4 Dec at 7:12 PM" and, on a ballot, not the choice. An owner of two units casts two votes, one per unit, and picks the unit when voting.

**Shared audience function.** `core/shared/audience/reach.ts` exports `audienceReaches(audience, who)` with the table in `docs/spec-meeting-audience.md` (all · owners · tenants · board_members; unknown reaches no one). Polls and meetings spell the board audience the same way, so one function serves both. Whichever spec is built first creates the file; the other imports it. A board seat always *sees* a decision (it can run one); whether it can *vote* is the residency rule above.

## Rich options

- **Images and attachments are record files**, as presentation slides are: mark `record-decision`, folder `records/decisions` in `RECORD_FILE_MARKS`, `RECORD_FOLDER_KEYS` and `STORAGE_TREE`, uploaded through `private-uploads.ts` (images through `image-optimize.ts`). The asset proxy gains `mayOpenDecisionFile`: file → option or cover → decision → the See rule. The `record-` prefix is already excluded from the public file rule and applied on the live instance (verified during the presentations build).
- **Body HTML** is sanitized on the server with the sanitizer the email builder uses, and rendered with the existing rich-text styles.
- **Editing:** a draft is fully editable. Once open, options are locked (a vote was cast against what they said). Only `body`, `description` and a **later** `closes_at` may change, and a deadline change on a ballot writes a ledger row (`ballot_extended`). A deadline is never moved earlier.
- **Limits** (route-checked): 2–12 options; image ≤ 4 MB; attachment ≤ 10 MB, PDF only.

## Opening a ballot

`POST /api/org/polls/:id/open` (polls use it too; it sets `opened_at` and `status` open).

For a ballot it first builds the **eligibility list**: every unit of the community with `status` active. Before the list is written, the route returns a preflight the page shows in a confirm dialog:

- units on the list, and how many have **no current owner on file** ("3 units have no owner on file and cannot vote until one is added");
- the quorum and threshold in words ("Passes if at least 15 of 28 units vote and one option gets more than half of the votes cast").

Confirming writes `hoa_poll_eligible_units`, sets `eligible_units`, `opened_at` and `status` open, and the reminder engine sends "opened" as today. A unit added to the community after opening is not eligible; an owner added to an eligible unit after opening can vote for it if it has not voted.

## Closing and the outcome

`core/shared/decisions/outcome.ts`, pure: `decideOutcome({ kind, tally, eligibleUnits, quorumPercent, thresholdPercent, thresholdBase })` returns one of:

| Outcome | When |
|---|---|
| `no_quorum` | Ballot with a quorum, and units voted < quorum × eligible (rounded up) |
| `chosen` | An option meets the threshold, or under plurality has the most votes alone |
| `tied` | Plurality and two or more options share the top count |
| `not_passed` | A threshold is set and no option reaches it |
| `no_votes` | Nobody voted |

with the sentence the ledger and the page use ("Option 2, Hotel Chic Dark, was chosen: 19 of 28 units voted, quorum of 50% met, 11 of 19 votes").

- **Closing by hand** (`close.post.ts`, unchanged guard) and **auto-close** run the same function, `closeDecision(orgId, pollId, actor)`, in `core/server/utils/decision-close.ts`.
- **Auto-close** runs at the start of each reminder tick (`/api/reminders/run`, hourly), before rules are evaluated, so the "closed" reminder that tick carries the result. The ledger actor is the system, as billing runs are. The vote route refuses a vote after `closes_at` whatever the tick, so a decision is effectively closed on time and recorded within the hour.
- **Ledger:** polls keep `poll_closed` and `poll_reopened`. Ballots write a new `ballot_closed` entry from `buildBallotClosedEntry`, carrying the tally in ballot order, units voted, eligible units, quorum and threshold, and the outcome. Counts only, as `buildPollClosedEntry` already guarantees.
- **A closed ballot cannot be reopened.** Its result is the community's record; to ask again, open a new ballot. A poll can still be reopened, writing `poll_reopened` as today.

## Results visibility

- **Ballot:** while open, everyone (members, board, managers, admins) sees **turnout only**: "17 of 28 units have voted". Counts appear when it closes. The board running a ballot cannot read the tally early.
- **Poll, `after_vote`:** as today, a member sees the tally once they have voted, and whoever runs it sees it throughout.
- **Poll, `after_close`:** turnout only until close, for everyone.
- **Presentations:** the poll live slide (`docs/spec-meeting-presentations.md`) follows the same rule. A ballot slide shows options and turnout until close, and Reveal shows nothing more. The planned `decision` slide kind is not needed: the `poll` kind renders rich options once this lands.

## Routes

All under `/api/org/polls`, session required, `orgId` or `slug`, reads batched with the caller's access snapshot.

| Route | Who | Does |
|---|---|---|
| `GET /` | see | List, as today, plus `kind`, turnout and the caller's state (`canVote`, `voted`, `votedAt`, which units can still vote) |
| `GET /:id` | see | One decision with its options, files, rules and results as visibility allows |
| `POST /create` | run | Now takes `kind` and the rule fields; creates a **draft** only |
| `PATCH /:id` | run | Draft: everything. Open: `body`, `description`, a later `closes_at` |
| `PUT /:id/options` | run | Draft only: the full option list in order (add, edit, remove, reorder) |
| `POST /:id/options/:optionId/files` | run | Draft only: one image or attachment |
| `DELETE /:id/options/:optionId/files/:fileId` | run | Draft only |
| `POST /:id/open` | run | Preflight (`?confirm=0`) or open (`confirm=1`) |
| `POST /:id/vote` | vote | `{ optionIds, unitId? }`. Checks open, deadline, audience, eligibility, one vote per member or unit; writes as in Secrecy; replaces the caller's rows on a non-secret poll |
| `DELETE /:id/vote` | vote | Non-secret poll only: withdraw the caller's vote |
| `POST /close`, `POST /reopen` | run | As today, through `closeDecision`; reopen refused for a ballot |
| `GET /votes` | see | Kept for the poll card during the move, then removed with the client write |

`usePolls().vote()` stops writing to Directus and calls the vote route. `getOne()` uses `GET /:id`.

## Pages

No file under `app/components/ui` changes.

- **Decisions list** (`/[slug]/polls`, nav label "Decisions" for members and whoever runs them; the module key stays `polls`): Open and Closed sections as today; each card shows kind, deadline, cover, turnout, and the caller's state ("Your unit has voted", "Vote by Thu 7 Aug").
- **Decision page** (`/[slug]/polls/[id]`, new): cover and body; option cards with an image gallery (lightbox), tags, cost with its note, attachments; deadline and rules in words; turnout; a Vote button per option opening a confirm dialog that names the choice, the unit (when the caller owns more than one) and whether it can be changed; after close, the outcome sentence, the tally in ballot order, and a link to the ledger entry. Comments on the decision use `hoa_comments`, with `hoa_polls` added to `commentCapabilities` (members comment and react; internal notes for the board).
- **Editor** (`/[slug]/admin/polls/[id]` and `/[slug]/manage/polls/[id]`): kind, title, summary, body, cover, options (reorder with `vuedraggable`, per-option images, tags, cost, attachments), audience (polls), quorum and threshold (ballots) with the rule shown in words as it is set, deadline, results visibility (polls), Preview as a member, Open.
- **Reminders** keep their stages. For a ballot, "opened" and "closing" go to owners of eligible units that have not voted; "closed" goes to every owner of an eligible unit and carries the outcome sentence.

## Migration

Every organization on the instance is test data, so the migration is a script, not a plan: `scripts/migrate-poll-options.ts` (idempotent, `--dry-run`) turns each poll's JSON `options` into `hoa_poll_options` rows with the same ids, sets `kind` poll, and backfills `opened_at` from `date_created` for open and closed polls. Existing votes keep their `user`. The JSON `options` field is removed in the last step, once nothing reads it.

## Tests

- `tests/shared/decision-access.test.ts`: run, see, vote for each hat and residency; ballot eligibility by current owner link, ended link, tenant, owner of two units, unit already voted, unit not on the list.
- `tests/shared/decision-outcome.test.ts`: every outcome; quorum rounding; threshold of votes cast vs eligible; ties; single-option edge cases.
- `tests/shared/audience-reach.test.ts`: the shared table.
- `tests/server/decision-vote-route.test.ts`: 401/403/404; closed, past deadline, wrong audience, not eligible, second vote, racing votes (deterministic id), unit choice for a two-unit owner; secret rows carry no user and no time; non-secret change and withdraw.
- `tests/server/decision-open-close.test.ts`: preflight counts; eligibility frozen; auto-close in the tick writes the ledger once; a closed ballot cannot reopen; deadline moves only later and is recorded.
- `tests/server/decision-results.test.ts`: turnout-only before close for every hat on a ballot and an `after_close` poll.
- `tests/server/decision-files.test.ts`: the asset proxy rule.
- `tests/shared/ledger-ballot-entry.test.ts`: the entry carries counts only.

## Build order

1. Schema script, option migration script, types; `audience/reach.ts`, `decisions/access.ts`, `decisions/outcome.ts` with tests.
2. Vote route with participation and secrecy; `GET /` and `GET /:id` with results visibility; the poll card moves to the routes (no more browser writes).
3. Ballots: open with preflight and eligibility; `closeDecision`, `ballot_closed`, auto-close in the reminder tick; reminders by unit.
4. Rich options: draft editing routes, option files as record files, the asset proxy rule.
5. Pages: decision page, editor, list updates, comments.
6. Permissions: remove the member and admin rules on `hoa_polls` and `hoa_poll_votes` from `scripts/create-polls-collections.ts` and `scripts/setup-directus-permissions.ts`; the operator runs the permissions script. Then drop the JSON `options` field and `GET /votes`.

Steps 1–2 refuse late, out-of-audience and duplicate votes and stop early tallies from showing; step 3 makes deadlines close decisions; step 6 closes the permission hole.

## To confirm

1. **Who casts a unit's vote.** Any one of its owners, first come, final (as written), or only the primary-unit owner (the billing engine's `responsibleLink`).
2. **Co-owners and secrecy.** Whether a unit's other owners may see the choice their unit made (written: they see that it voted and when, not the choice).
3. **Quorum denominator.** Every active unit (as written, with a warning for units with no owner on file), or only units with an owner on file.
4. **Voting weight.** One unit, one vote (as written). Many condominium declarations weight votes by percentage interest; that needs a `voting_weight` on units and is left out.
5. **Name in the nav.** "Decisions" (as written) or keep "Polls".
