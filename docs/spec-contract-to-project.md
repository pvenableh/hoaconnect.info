# Contract to project: a paper becomes a project

A board member holding a proposal or a signed contract presses **Add a Contract or
Proposal**, checks what it says, and gets a project with its vendor, its paper, its
dated steps and its reminders, in one press. Before this they did each of those by
hand, in five places, and remembered the dates themselves.

Built January 1, 2027 from [plan-contract-to-project.md](plan-contract-to-project.md).
Its fields are live, and it was walked in the test community on January 2, 2027:
[RUNLOG-contract-to-project.md](../RUNLOG-contract-to-project.md).

## Peter's choices

1. **Who**: admins, every board seat, and anyone invited to work on projects.
2. A **proposal** makes a Planning project, its record left Undecided. A signed
   **contract** makes an Active one, its record Went ahead, which is what switches on
   the contract alerts ([spec-contract-alerts.md](spec-contract-alerts.md)).
3. The budget is the paper's price. A paper added to a project that exists changes its
   budget only with a tick.
4. Residents see a contract's project unless it is turned off, and a proposal's only
   when it is turned on.
5. No AI, no block: the same screens, typed in.
6. Nothing is sent to residents by itself.

## Who may

`requirePaperWizard` (`core/server/utils/project-access.ts`):

| Who | May use it on |
|---|---|
| An admin, a manager with the projects grant, a helper or committee holding `projects` | any project |
| A board seat | any project |
| A team lead | a new project on a team they lead, and that team's projects |

Nothing else gets wider. A board seat still cannot change a project. A helper still
gets 403 on the vendor page and on saving a vendor's record.

- **The project's papers.** Whoever may use the wizard on a project sees its Proposals
  and Contracts card and can open those files. Invoices, and papers on no project, stay
  with the vendor page's readers.
- **A hidden project.** A board seat can open the hidden project they made
  (`readsOwnProject`), without budget figures, while they hold the seat.
- **Payment and notice steps are the project's own people's.** A date that says when a
  payment is due, or the last day to give notice, would reach the vendor too
  ([spec-contract-alerts.md](spec-contract-alerts.md), choice 1). Anyone who is not
  working the project is sent none of it: not by the project, its steps, the list, the
  timeline or a task on that step, and no other step or follow-up project names it
  (`staffStep`, `core/shared/projects/phases.ts`). Every board seat sees
  them on a project they can open, as their home page already says, without what a step
  costs (Peter, January 2, 2027). It goes by `kind_hint`, which
  only the wizard sets, so a step made by hand is shown as before, whatever its kind.
- **Who can be told of a date.** "Tell" offers only people who can open the step
  (`canOpenStep`, `core/shared/projects/step-people.ts`): any member for an ordinary step
  on a project residents see; whoever works projects and every board seat for a payment or
  notice step; on a hidden project, whoever works projects and the board seat that made
  it. The server judges each person as it judges them on the pages
  (`core/server/utils/step-people.ts`), refuses any other choice, and looks again when a
  reminder goes out: someone who can no longer open the step is passed over for whoever is
  in charge. "Whoever is in charge" itself is not checked this way.
- **What a date is called.** The start of work, the last day to give notice and the end of
  a warranty are labelled Start, Notice and Warranty, not "Other" (`wizardKindLabel`).
- **The vendor.** Only someone who may enter money searches the vendor directory.
  Anyone else types the name, and the server matches it to a vendor on file.

## The four screens

`app/components/projects/PaperWizard.vue`, its state in `paper-wizard.ts`. It opens from
the projects pages, a project's Proposals and Contracts card, and a vendor's page.
Closing it keeps the place while the page is open.

1. **The paper.** A PDF or a photo up to 4 MB, or type it in. The cost in credits is
   said before the assistant reads it.
2. **Check what it says.** Each line filled in with the page it was found on, or "Not in
   the paper". Nothing is guessed: "30 days after signing" gets a date only once the
   signing date is known. The insurance end date is shown here and is **not kept**.
3. **The project.** A new one, a phase of one, or only the paper on one that exists.
4. **Dates and reminders.** Each date with its name, its day, Remind us, and who to tell.

**What residents will see.** They see the name of a shown project and of its steps, but
not of its payments or its last day to give notice. The wizard stops on a name that says a price, an email or a phone number while
residents can see the project. Costs are never sent to them.

## Reading the paper

`POST /api/org/projects/read-paper`, `core/server/utils/paper-read.ts`. The community's AI
access rules and the person's allowance apply, and an empty wallet is refused before the
call. It is charged as `ocr`. The file is not stored, and the activity log says only
that a paper was read. A paper that cannot be read answers empty facts.

`planFromPaper` (`core/shared/projects/from-paper.ts`) turns the facts into the record,
the project and the steps: work starts, each payment, each milestone, work ends,
warranty ends, and for a contract that renews, the last day to give notice instead of
an end.

## The one write

`POST /api/org/projects/from-paper`, `core/server/utils/project-from-paper.ts`. In order:
the vendor, the paper, the project, the vendor's link to it, the steps, the budget if
ticked, and last the paper's project.

- Every id sent is checked to be this community's before anything is written.
- **A second press makes nothing.** The wizard's own id is kept on the paper
  (`vendor_records.import_key`).
- **A failure leaves nothing behind.** What was made is removed, newest first, and a
  vendor or budget that was changed is put back. Anything that could not be removed is
  named in the message.
- If the server stops halfway, the paper is left with no project, and a second press
  says an administrator can find it on the vendor's page.

## Reminders

The rule `project` ("Project dates"), off until the community turns it on. Stages, who is
told and the keys that stop a second send are in [reminders.md](reminders.md).

**Not twice.** The last day to give notice is also told by the `contract` rule. Whoever
that rule tells about the same paper and day is not told again. Someone chosen on the
step whom it does not reach still is, and so is everyone when it has nothing to say
(a contract renewing month to month). Once the board has marked the contract Keep It or
Notice Given for that term, nobody is.

**Changing it later.** A step's sheet on the project page has Remind us and who to tell,
for whoever may edit steps, once the fields are live. The person told must be a member
of the community. A step with no date cannot remind, and taking the date away turns it
off. A finished step stops reminding, and a moved date reminds again.

**Moving the day work starts** moves the project's start with it, when the two were the
same day. A second contract's start, or a start someone set apart, stays where it is.
Changing the project's start does not move the step.

**Home.** Admins and board seats see dates in the next 14 days and late ones in "Needs
you", whether or not the rule is on. A notice date the contract card shows, or that is
decided, is left out.

## Tell residents

`core/shared/projects/updates.ts`, `POST /api/org/projects/:id/updates`. One quiet line at
the top of a project residents can see, for whoever may send a notice:

| Moment | Asked when |
|---|---|
| A new project | it is made and shown to residents, even if it is shown much later |
| A step is done | a milestone or the end of the work; never a payment, warranty or notice |
| A date moved | by more than 7 days from the date last told |
| Complete | once; nothing older is asked after it |

**Write the Update** saves a draft and opens it in the composer. **Not Now** puts it
away. Either way that moment is not asked again (`hoa_projects.update_asked`). The
wizard's finish screen offers the same draft; for a project more than 14 days old it
reads as an update, not as a new project.

A draft never names a payment or the last day to give notice, and never says a price or a way to reach a vendor: a name that carries one is
replaced by plain words. The wizard's own "Work starts" and "Work ends" are said as "the start" and
"the work is done"; a name someone typed is kept. Days are the community's own. A project made before this does
not ask about its past: the first look counts anything over 14 days old as told.

## Switching it on

Done on the live Directus. For another one: `pnpm add:contract-to-project` (dry run), then `--apply`, `pnpm snapshot:layout`,
`pnpm generate:types`. It adds `record`, `remind`, `remind_to` and `kind_hint` to
`hoa_project_events`, and `update_asked` to `hoa_projects`.

Until then the wizard opens and reads a paper, and Create Project answers "This is not
switched on yet, so nothing was made". No project reminder is worked out, home lists no
project dates, no project asks to tell residents, and a step's sheet has no Remind us.

What would go out: `/api/reminders/run?dry=1&org=<slug>` ([reminders.md](reminders.md) §4).

## Not built

E-signature, comparing proposals side by
side, Florida's bidding thresholds (waiting for counsel), paying from the project, and
recurring service visits are out of the plan.
