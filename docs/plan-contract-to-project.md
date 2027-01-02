# Plan: a contract or proposal becomes a project

Written 2027-01-01 for a conductor session. No Fable anywhere: the conductor is
Opus, build sessions are Sonnet, one sweep is Haiku.

## 1. What a board member does

They have a paper: a roofer's proposal, a signed elevator contract. Today they
would add a vendor, add a record on the vendor page, make a project, type its
steps one by one, and remember the dates themselves. Nobody does all of that.

After this work they press **Add a Contract or Proposal**, drop the paper, and
answer four screens:

1. **The paper.** Drop a PDF or a photo, or choose "Type it in instead".
2. **Check what we read.** Who it is from, proposal or contract, what it is for,
   the price, the dates, how it renews, when payments fall due, when a warranty
   or insurance ends. Each line is plain words, already filled in, and can be
   changed. A line we could not read is empty and says so. Nothing is guessed.
3. **The project.** A new project, or part of one that exists (as a phase, or
   only as a paper on it). Name, budget, who is in charge, whether residents see it.
4. **Dates and reminders.** The dates from the paper as a list of steps: work
   starts, each payment, each milestone, work ends, warranty ends, last day to
   give notice. Each has a switch, "Remind us", and who is reminded.

Then one press, **Create Project**. The finish screen says what was made and
offers **Tell Residents**, with a draft already written. It is never sent
without a press.

Later, when a step is finished, a date moves, or the project completes, the
project page asks once, quietly: "Tell residents about this?", with a draft.

## 2. What exists (do not rebuild)

| Need | Already there |
|---|---|
| The paper and its vendor | `vendor_records` (kinds proposal, contract, change…), `saveRecord` in `core/server/utils/vendor-history.ts`, `app/components/Vendors/RecordSheet.vue`, `Vendors/Picker.vue`; docs/spec-vendor-history.md |
| Renewal and notice days, and their alerts | contract fields and the `contract` reminder rule, `core/server/utils/contract-alerts.ts`; docs/spec-contract-alerts.md |
| A project, its phases, steps, files | `createProject` (`core/server/utils/project-create.ts`), `POST /api/org/projects/:id/events`, `projects/ProjectSteps.vue`, `StepSheet.vue`, `ProjectFiles.vue`; docs/plan-nested-projects.md, docs/spec-project-story.md |
| A project started from something else | `POST /api/org/board-approvals/:id/project` and `decisions/ProjectHandoffSheet.vue`: the closest pattern for "a draft the person confirms" |
| A project lists its papers | `projects/ProjectProposals.vue`, `/api/org/vendors/for-project` |
| Reading a PDF with AI, charged in credits | `core/server/utils/past-books-pdf.ts` and `governing-pages.ts`, through `core/server/utils/llm/provider.ts` and `chargeForCompletion` (feature `ocr`) |
| A wizard that keeps its place when closed | `app/components/PastBooks/StatementWizard.vue` with `statement-wizard.ts`, `WizardFiles.vue`, `WizardCheck.vue`; `App/DropTarget.vue` |
| Reminders, at most once each | `core/shared/reminders/rules.ts`, `core/server/utils/reminders.ts`, `hoa_reminder_log`, Settings › Organization › Reminders; docs/reminders.md |
| Telling residents | announcements and the notice composer (`Communications/NoticeComposer.vue`), `ai/DraftWithAi.vue`, the send queue (docs/spec-email-send-queue.md), `POST /api/org/notify-event` |

What is missing: the wizard, the reading of a contract, one write that makes
everything together, a reminder rule for a project's own dates, and the prompt
to tell residents.

## 3. Choices made here, for Peter to overrule before the start

These are defaults. Say otherwise before the conductor starts; it will not stop
to ask them again.

1. **Who may use the wizard** (Peter, 2027-01-01): admins, every board seat,
   and anyone invited to work on projects: a manager with the projects grant, a
   helper or committee holding `projects` (docs/spec-delegation.md), and a team
   lead for their own team's projects. What follows from that:
   - The one write in package 3 saves the vendor and its paper on their behalf.
     `saveRecord` itself stays admin-only everywhere else, and the vendor page
     keeps its rule: admins change it, board seats read it, nobody else opens it.
   - A project's Proposals and Contracts card is shown to everyone who may use
     the wizard on that project, so a person can see the paper they added. It
     links to the vendor page only for those who may open it.
   - A helper holds projects "without money" today. In the wizard they type or
     confirm the paper's price, since it is on the paper in their hand. Every
     other money rule for helpers stays: no expenses, no bank payments.
   - A board seat with no other access gets the wizard, and project write for
     what the wizard makes, nothing wider. Package 3 adds one gate for this,
     `requirePaperWizard`, and does not widen `getProjectAccess`.
   - Turning the reminder rule on stays with admins. Reading a paper with AI
     follows the community's AI access rules (docs/plan-ai-access.md); whoever
     may not spend credits types it in.
2. **A proposal makes a Planning project; a signed contract makes an Active one.**
   A proposal's record is left "Undecided"; a contract's is "Went ahead", which
   is what switches on the existing contract alerts.
3. **Budget is the paper's price.** Adding a paper to a project that exists
   never changes its budget without a tick.
4. **Residents do not see a new project until the tick on screen 3.** Default off
   for a proposal, on for a contract.
5. **No AI, no block.** With no credits, or a paper that cannot be read, the
   wizard goes to the same check screen, empty. The cost in credits is shown
   before the read (`ai/AiSpendMark.vue`).
6. **Project reminders are a new rule, `project`, off until the community turns
   it on**, like every rule. The wizard's last screen offers to turn it on when
   it is off and an admin is using it.
7. **Nothing is ever sent to residents by itself.** Every update is a draft a
   person opens and sends through the existing composer and send queue.

Not in this plan: e-signature, comparing several proposals side by side, a
bidding threshold check for Florida (718.3026 and 720.3055; wait for counsel),
paying a vendor from the project, recurring service visits.

## 4. Rules for every session

- Branch from `main`; passing work is committed to local `main`. Never push or deploy.
- Never edit `app/components/ui`. Wrap shadcn in a project component.
- Plain words on screen; the admin is not a designer. Pickers, drag and drop,
  no field that needs explaining. Comments and copy follow docs/comment-rules.md
  and docs/button-type-case-system.md.
- **No email to 1033 Lenox, ever.** No seed, walk or script may send there.
  Walks happen in `payments-test` only; before any press, prove from the data
  that the page shows `payments-test`. Sign in one account at a time.
- `payments-test` has no AI credits. The walk covers "Type it in instead". The
  AI read is proved by tests on fixture text, and walked only if Peter has added credits.
- Directus reads queue one at a time: cut the number of reads, and batch.
- A create with the app token is authored as the token's user: use
  `createAs` / `createAsCaller` as the project routes do.
- Rich text that is stored is sanitized when shown.
- Per commit, run only the tests for the files changed. The full suite and
  `pnpm typecheck` run once, in package 7.
- Each package ends with a short report: built, verified, skipped, questions.

## 5. The conductor

- **Model: Opus.** A Sonnet conductor cannot start the two Opus packages.
- Peter opens it himself, at the desk. A conductor started by another session,
  or one left alone over Remote Control, cannot start the next session.
- It builds nothing. It starts each package as its own nested session (not a
  subagent), in this checkout, with the brief below plus sections 2 to 4, reads
  the report, checks the diff, and starts the next.
- It runs to the end. It stops only for: the schema apply (package 1), a
  design call not settled in section 3, or a failing check it cannot explain.
- Where two packages are marked "together", they touch different files; each
  commits only its own files.

## 6. Packages

| # | Package | Model | After | With |
|---|---|---|---|---|
| 0 | Check the anchors | Haiku | none | 1 |
| 1 | Schema | Sonnet | none | 0, 2 |
| 2 | Reading the paper | Sonnet | none | 1 |
| 3 | The one write | Sonnet | 1, 2 | none |
| 4 | The wizard | Opus | 3 | 5 |
| 5 | Project reminders and the board's alert | Sonnet | 1 | 4 |
| 6 | Tell residents | Sonnet | 4, 5 | none |
| 7 | Review and walk | Opus | 6 | none |

### 0. Check the anchors (Haiku, reads only)

Confirm each file in section 2 still exists and does what the table says. Answer
and report, changing nothing:

- Where the board's home shows `contracts-due`, and the component that draws it.
- How the notice composer is opened with a draft already filled (route, props or query).
- The upload route and folder a project file uses, and how a vendor record's
  file is marked (`record-vendor`).
- Every place a "New Project" button is drawn, and which projects page a board
  seat, a helper holding `projects` and a team lead each land on.
- How a route tells a board seat (see `vendor-history.ts`, `money:read`) and
  how AI credit spending is allowed per person.

### 1. Schema (Sonnet)

`scripts/add-contract-to-project.ts` with its work in `scripts/lib/`, built
like `scripts/add-contract-alerts.ts`: dry run by default, `--apply` to write,
a `pnpm add:contract-to-project` entry.

Fields, all nullable, nothing existing changed:

- `hoa_project_events.record`: the paper a step came from (emptied if the paper goes).
- `hoa_project_events.remind` (boolean, default off) and `remind_to` (one
  member, optional; empty means the step's assignee, else the project's people).
- `hoa_project_events.kind_hint`: `start`, `payment`, `milestone`, `finish`,
  `warranty`, `notice`, so a reminder can say the right sentence. Reuse `type`
  instead if its values already cover this; say which in the report.
- `hoa_projects.update_asked`: JSON, the moments already offered or dismissed
  for "Tell residents", so none is asked twice.

Add the reminder rule's settings key only if the rules store needs a field
(read `core/shared/reminders/settings.ts` first).

**Stop after the dry run and show its output.** Peter says yes in this session
itself; a relayed yes is refused. Then `--apply`, `pnpm snapshot:layout`,
`pnpm generate:types`. If a relation PATCH is needed, re-read the schema after:
a meta-only PATCH has dropped a foreign key before; recreate with DELETE and POST.

Done: fields exist, layout snapshot and types committed, the script is safe to run twice.

### 2. Reading the paper (Sonnet)

- `core/shared/projects/from-paper.ts`, pure: the shape of what a paper says
  (`PaperFacts`: vendor name and contact, kind, title, price, signed, starts,
  ends, renewal and notice days as in spec-contract-alerts, payment schedule,
  milestones, warranty end, insurance end, each with the page it was found on
  and the words it was read from), and `planFromPaper(facts, today)`, which
  returns the proposed project, steps and reminder switches. A date that is
  "30 days after signing" is worked out only when the signing date is known;
  otherwise the step has no date and says why.
- `core/server/utils/paper-read.ts`: PDF or image to `PaperFacts`, following
  `past-books-pdf.ts`: same provider, same model constant pattern, charged with
  `chargeForCompletion` (feature `ocr`), a refusal before the call when the
  wallet is empty. The model is told to leave a field empty over guessing.
- `POST /api/org/projects/read-paper` (multipart: `orgId`, `file`): whoever
  may use the wizard (section 3, choice 1; until package 3 lands its gate, project
  write access), and may spend AI credits, file type and size limits as the vendor record upload has,
  returns facts plus the credits spent. The file is not stored by this route.
- Tests: `planFromPaper` on a fixed-price proposal, a contract with a deposit
  and three progress payments, a renewing service contract, and a paper with no
  dates. The reader is tested with the provider stubbed. Fixtures are invented
  vendors, never a real 1033 paper.

Done: tests pass; a paper with nothing readable returns empty facts, not an error.

### 3. The one write (Sonnet)

`POST /api/org/projects/from-paper` (multipart: `orgId`, the confirmed plan as
JSON, `file` optional), in `core/server/utils/project-from-paper.ts`.

In order, each step reusing what exists: find or create the vendor (a new one
is `reference`, as vendor history has it; Picker's match rule prevents a
second copy), save the paper with `saveRecord`, create the project with
`createProject` or take the existing one (`requirePhaseParent` for a phase),
link the vendor to the project, create the steps in one batched write, and set
the record's project. Every id from the body is checked to belong to this
community before it is written, as `events.post.ts` does.

- An `import_key` made from the wizard's own id makes a second press change nothing.
- If a later step fails, what was made is removed in reverse, and the answer
  says what happened in plain words.
- Access: `requirePaperWizard` in `core/server/utils/project-access.ts`, read
  in the same batch as the caller's access snapshot: admin, a board seat, a
  manager with the projects grant, a helper or committee holding `projects`,
  or a lead of the team the project belongs to (a lead's new project is forced
  to a team they lead, as `projects/index.post.ts` does). `read-paper` moves to
  the same gate. The vendor and paper are written with the app's token and
  authored as the caller.
- `projectRecords` (the Proposals and Contracts card) opens to the same people
  for that project, and the paper's file route serves it to them; the vendor
  page and every other vendor route keep their rules.
- Returns the project id and a count of what was made.

Tests: new project; added to an existing project as a phase; paper only; a
second press; a failure halfway leaves nothing behind; another community's
vendor or project id is refused. Who: allowed for an admin, a board seat, a
manager with the grant, a helper holding `projects`, a lead in their own team;
403 for a plain member, a helper of another area, a manager without the grant,
a lead outside their team. A helper who used the wizard still gets 403 on the
vendor page and on `saveRecord`.

### 4. The wizard (Opus: this is the design work)

`app/components/projects/PaperWizard.vue` with its state in
`paper-wizard.ts` and one component per screen, built on the StatementWizard
pattern so closing and opening returns to the same place.

- Entry points: the admin Projects page beside New Project, a project's
  Proposals and Contracts card ("Add One"), and the vendor page's add menu. The
  last two arrive with the project or vendor already chosen. Each is drawn
  only for those who may use the wizard there; the Projects page entry must
  also reach a board seat or helper who has no admin pages (package 0 reports
  where they see projects).
- The offer to turn the reminder rule on is shown to admins only. Anyone else
  sees "Reminders are off for this community. An administrator can turn them on."
- Screen 2 shows each fact as a sentence with its value, and "Found on page 3"
  where there is one. Empty lines are marked "Not in the paper". Vendor is
  `Vendors/Picker.vue`, with "New: <name>" when there is no match.
- Screen 4 is a list that can be reordered by dragging, each row a date, a
  name and the Remind switch. Adding a row is one button. No Gantt, no dependencies.
- The finish screen: what was made, **Open the Project**, **Tell Residents**.
- Unsaved typing asks before closing. Works on a phone: one column, 44px targets.
- Walk the real thing in the browser at phone and desk width before calling it
  done (finish animations and Tab for focus before comparing styles).

Tests: the state machine in `paper-wizard.ts`; a component test per screen for
the empty and the filled case.

### 5. Project reminders and the board's alert (Sonnet)

- A `project` rule ("Project dates") in `core/shared/reminders/rules.ts` with
  its messages: `before` (7 days before a step's date), `due` (the day), and
  `late` (the day after, once, while the step is not done). Only steps with
  `remind` on, in a project that is Planning or Active. To `remind_to`, else
  the step's assignee, else the project's people; admins always. Bell, push
  and email, not essential. Keys follow docs/reminders.md, so a moved date
  reminds again and nothing is sent twice. No burst when the rule is turned on.
- A `notice` step stays quiet when the existing `contract` rule covers the same
  paper and day ("Not twice" in spec-contract-alerts).
- Settings › Organization › Reminders lists the rule; `dry-run` shows it.
- The board's home: project dates in the next 14 days, and late ones, drawn
  where contracts about to renew are drawn now, in one list, fewest reads.
- Add the rule's row to docs/reminders.md.

Tests: each stage, the moved date, the done step, the rule off, the not-twice case.

### 6. Tell residents (Sonnet)

- `core/shared/projects/updates.ts`, pure: which moments are worth telling
  (project made and visible to residents, a milestone or finish step done, a
  date moved by more than 7 days, project completed) and the plain draft for
  each: a subject and three short sentences from the project's own facts.
  Prices and vendor contact details never go in a draft to residents.
- On the project page, one quiet line at the top when a moment is waiting:
  "Tell residents the roof work starts March 3?" with **Write the Update** and
  **Not Now**. Either answer is stored in `update_asked`; it is not asked again.
- **Write the Update** opens the existing composer with the draft filled (the
  way package 0 found). `DraftWithAi` stays available there for a community
  with credits. Sending is the composer's own, through the send queue.
- Shown only to those who may send a notice; only for a project residents can see.

Tests: each moment, asked once, nothing for a hidden project, no price in a draft.

### 7. Review and walk (Opus)

1. `/code-review` at high on the whole change; fix what is real in this session.
2. `pnpm test`, `pnpm lint`, `pnpm typecheck`, once.
3. Walk in `payments-test`, at phone and desk width: type a contract in, make
   the project, see its steps, its paper under Proposals and Contracts, the
   reminder dry run listing the right people, the home alert, and the Tell
   Residents draft opened and **closed without sending**. Add the same paper
   again to the project as a phase. Remove what the walk made, except the test
   meeting and Peter's membership, which stay.
4. Write `docs/spec-contract-to-project.md` (what was built, in the style of
   the other specs) and `RUNLOG-contract-to-project.md`.
5. End the report with a sentence Peter can paste to start the next session.

### Settled during the run (conductor, 2027-01-01)

- **Board seats start the wizard on `/projects`**, the page they already have;
  `/admin/projects` stays closed to them. They land on `/projects/:id`.
- **Whoever made a project with the wizard can open it**, hidden from residents
  or not. A board seat with no project access does not see others' hidden projects.
- **Helpers and team leads type the vendor's name**; `Vendors/Picker.vue` refuses
  them, and the server matches the name to a vendor on file.
- **Insurance end is shown on screen 2 and makes no step.**
- **A lead's new project with no team goes on the first team they lead.**
- **The composer cannot be opened with a draft in its address.** Package 6 saves
  a draft first, then opens `/admin/communications/compose?id=`.

## 7. Done

An admin, a board member or an invited projects helper at a community with no AI credits can go from a paper in hand to a
project with dated steps, reminders switched on and a draft for residents, in
one sitting, without opening the vendor page or the step sheet. With credits,
screen 2 arrives filled in.

## 8. To start

Open a new Opus session in this folder and paste:

> You are the conductor for docs/plan-contract-to-project.md. Read it, then run
> packages 0 to 7 in the order and with the models it names, each in its own
> nested session, and stop only where the plan says to.
