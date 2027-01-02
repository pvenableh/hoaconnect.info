# Contract to project: a paper becomes a project

A board member holding a proposal or a signed contract presses **Add a Contract or
Proposal**, checks what it says, and gets a project with its vendor, its paper, its
dated steps and its reminders, in one press. Before this they did each of those by
hand, in five places, and remembered the dates themselves.

Built January 1, 2027 from [plan-contract-to-project.md](plan-contract-to-project.md).
**It waits for its fields**: see "Switching it on".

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

**What residents will see.** They see the name of a shown project and of every step on
it. The wizard stops on a name that says a price, an email or a phone number while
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

A draft never says a price or a way to reach a vendor: a name that carries one is
replaced by plain words. Days are the community's own. A project made before this does
not ask about its past: the first look counts anything over 14 days old as told.

## Switching it on

`pnpm add:contract-to-project` (dry run), then `--apply`, `pnpm snapshot:layout`,
`pnpm generate:types`. It adds `record`, `remind`, `remind_to` and `kind_hint` to
`hoa_project_events`, and `update_asked` to `hoa_projects`.

Until then the wizard opens and reads a paper, and Create Project answers "This is not
switched on yet, so nothing was made". No project reminder is worked out, home lists no
project dates, and no project asks to tell residents.

What would go out: `/api/reminders/run?dry=1&org=<slug>` ([reminders.md](reminders.md) §4).

## Not built

Changing Remind us or who is told after the project is made: a finished step stops
reminding, and a moved date reminds again. E-signature, comparing proposals side by
side, Florida's bidding thresholds (waiting for counsel), paying from the project, and
recurring service visits are out of the plan.
