# Plan: projects with phases

A large project made of smaller ones, with its own special assessment and loan. The worked example is
1033 Lenox's 40-year recertification (2022 to now). Builds on `docs/spec-project-story.md`.
Status: A, B and C done 2027-01-01. D is not built.

## 1. What the real project needed

From the board's own budget sheet (August 2024), minutes and bank rows:

| Phase | Budget | Paid by July 2024 | Added later |
|---|---:|---:|---|
| Concrete, paint and electrical (main contract, permits) | 745,502.86 | 150,932.93 | |
| Electrical panels in units | 72,800.00 | 58,240.00 | |
| Windows and doors | 145,000.00 | 80,678.60 | |
| Fascia and stucco | 73,870.50 | 29,548.20 | yes |
| Balcony railings | 190,500.00 | 95,000.00 | yes |
| Elevator | 91,000.00 | 23,740.00 | 12,000 of it |
| Gutters | 16,000.00 | 0.00 | |
| Engineer and legal | 38,500.00 | 19,586.30 | |
| Bank fees | 12,000.00 | 4,044.90 | |
| **Total** | **1,385,173.36** | **461,770.93** | **276,370.50** |

- One contractor was paid for most phases, so a vendor cannot decide the phase.
- Phases overlapped. Two were found partway through.
- Owners were assessed three times: January 2024 (the packet), July 2024 (railings), February 2025 (the gap).
- A bank loan filled in until owners paid. It names the same fund as the assessment.

## 2. What exists

- `hoa_projects.parent_project` and `children`; `finance_funds.project`; `hoa_loans.fund`;
  `project_payments` (one bank row may be split between projects).
- No project page reads its fund or loan (step B).

Faults found first, fixed with step A:

1. A resident who may see a project is sent the titles of its hidden sub-projects, and a visible
   sub-project names its hidden parent (`projects/[id].get.ts`, the project list, `spawned_projects`).
2. `projects/[id].patch.ts` lets a project be its own parent, or a loop.
3. A resident's list asks for top-level projects only, so a visible phase of a hidden project is never listed.

## 3. Rules

- **Phase** is the word on screen. A phase is a project, with its own steps, vendors, files and budget.
- **Two levels.** A phase cannot have phases; its steps are the next level down.
- **A payment belongs to one place**: a phase, or the project itself ("Shared costs"). A bank payment
  that covers two phases is split. Totals add each part once.
- **Cost** = the project's own + every phase's. **Budget** = the phases' budgets plus the project's own
  line for shared costs. The project's typed budget is that shared line once it has phases, and the form says so.
- **Loan principal is not a cost.** It is the same money twice. Interest and bank fees are shown as
  "Cost of borrowing", outside the project's cost, unless the board budgeted them as a phase.
- **Status.** Finishing a project with open phases asks first. Phases never finish it by themselves.
- **Dates.** The project runs from its earliest phase to its latest, unless its own dates are set.
- **Who sees it.** A phase has its own visibility. Residents get no count, name or total that gives
  away a hidden one, and no money, as now.
- **Deleting** a project keeps its phases as projects of their own, as now; the confirm says so.

## 4. The project page

1. Figures: how long, phases done, payments, files, vendors, all added up.
2. **Phases**: one row each with status, dates, paid against budget. Opens the phase.
3. Cost and Paid Over Time for the whole project; the cost groups are the phases.
4. **How It Was Paid For**: from owners, from the loan, spent, left. Only for those who may read the books.
   Built 2027-01-01 (`core/shared/projects/funding.ts`, `GET /api/org/projects/:id/funding`). An admin links a
   special assessment (or other) fund, never Operating or a reserve. From owners counts only what a person labelled
   to the fund; unlabelled deposits, and assessments labelled to another fund, are said beside it. From the loan is
   what is still owed, since owners pay the loan back; the total borrowed is what is owed plus what was repaid.
5. What Happened: every phase's steps in one story, each marked with its phase, filtered by phase.

### 4.5 What it cost each home

Built 2027-01-01 (`core/shared/projects/home-costs.ts`, `GET /api/org/projects/:id/home-costs`). A home's cost is
what was paid into the project's funds for it; its percentage is that out of what the whole project has cost. An
owner sees **What It Cost You** on the project: their own homes only, only what was paid while they owned it, and
nothing until every month of those payments is shared in Past Years. Whoever reads the books sees **Cost by Home**,
with what keeps owners from seeing theirs. An owner is not sent the project's total, though amount and percentage
together give it away.

### 4.6 Whether the homes carry it evenly

Built 2027-01-01 (`core/shared/projects/home-owed.ts`). For whoever reads the books, **Cost by Home** adds what each
home still owes to what it paid, shows the two together as a share of the project's cost, and marks a home more than
10% away from its share. A home's share is its voting percentage (`hoa_units.voting_weight`), or one each until every
home has one. Opening a home shows its invoices and payments. What a home owes is typed in **Edit
What Homes Owe** (`PUT /api/org/projects/:id/home-owed`, `project_home_owed`, `pnpm add:project-home-owed`) for one
day (the record was added to the live database 2027-01-01); payments after that day come off by themselves. It changes no balance and is never sent to an owner.

A phase's page is today's page with a link back to its project. The projects list shows the project
once, with "9 phases, 4 done".

## 5. Order of work

| | What | Database change |
|---|---|---|
| A | The three faults; add a phase, move a project in or out; totals; the Phases section; one story | none |
| B (built) | How It Was Paid For: link a fund to a project; read its assessments and loan | none |
| C | Enter the recertification in 1033, hidden from owners until the board says otherwise | none (live data) |
| D | Budget at the start against budget now; start a project from a template | one field, needs Peter's yes |

**A, where it lives.** Sums, the one story and what residents may know: `core/shared/projects/phases.ts`.
Who may go inside what, and reading the phases: `core/server/utils/project-phases.ts`. Screens:
`ProjectPhases.vue`, `MovePhaseSheet.vue`. Two choices made while building:

- A shown phase of a hidden project is listed for residents as a project of its own.
- A phase set to Archived was dropped: what it cost still counts, its budget does not, and it is not in the count.

**C, decided by Peter.** The 2023 roof stays its own project. The first attempt is a phase. The doorbells
are in; the cameras are not. Entered hidden, with 11 phases.

## 6. Known gaps in 1033's records

- Contractor payments in the fund: 1,124,338.37 to the general contractor and 6,250.00 for gutters.
  Engineer bills were paid from Operating.
- 110 rows in the assessment and loan-proceeds accounts have no label, most of them money in. Until
  they are labelled, "From owners" would read far too low, so B must say how much is unlabelled.
- Elevator, engineering and testing payments of 2024 and 2025 in that account are among them.
