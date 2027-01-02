# RUNLOG: a contract or proposal becomes a project

January 1 and 2, 2027. Plan: [docs/plan-contract-to-project.md](docs/plan-contract-to-project.md). What was built: [docs/spec-contract-to-project.md](docs/spec-contract-to-project.md). Everything is on local `main`. Nothing was pushed or deployed, and no email was sent.

## Built

| Package | What |
| --- | --- |
| 1. Fields | `record`, `remind`, `remind_to`, `kind_hint` on steps, `update_asked` on projects. Live; types and layout in `35ad1eae`. |
| 2. Reading the paper | The assistant fills in the second screen from a PDF or a photo. |
| 3. The one write | Vendor, paper, project, dates and budget in one press; a failure leaves nothing behind. |
| 4. The wizard | Four screens, from the projects pages, a project and a vendor. |
| 5. Reminders | The "Project dates" rule, and the dates in "Needs you" on the home page. |
| 6. Tell residents | One quiet line on a project, and a draft in the composer. |
| 7. Review and walk | Review fixes `cc3eb811`, spec `6d20dd9f`, `dd25eea4`, `300fd867`, staff-only steps and Remind us `4f7f9aea`, and the wording fix from the walk, committed with this file. |

## Walked and working

January 2, 2027, in `payments-test`, signed in one account at a time, in a scripted browser against a local server. The community was proved from the id in the page's own requests and from its known projects before any press.

| What | Who, and at what width |
| --- | --- |
| Contract typed in with a PDF attached, hidden from residents: project, vendor, paper, five dates | Board seat (Tess), phone |
| The same seat opens the hidden project they made, with all its dates | Phone and desk |
| Contract typed in, shown to residents, from a vendor on file | Admin (Avery), desk |
| The same paper added again as a phase, its budget in the parent's total | Admin, desk |
| Tell Residents on the finish screen: a draft with no price, closed unsent | Admin, desk |
| The line after a milestone is done: Not Now, and not asked again after a reload | Admin, desk, then phone |
| The line after a date moved 16 days: Write the Update, draft closed unsent, not asked again | Admin, phone |
| Remind us turned off and on, and who is told changed, on a step that exists; kept after a reload | Admin, desk |
| Project dates in "Needs you", and the button opens the project | Admin desk, board seat phone |
| No payment or notice step on the project, its steps, the list, the timeline or in either draft; the hidden project is refused | Resident (Olive), phone and the routes themselves |
| A manager without project access is sent only what residents are | Manager (Mina), desk |
| A board seat on a project someone else made did not see its payment or notice steps there (changed since: see Decided) | Board seat, desk |

**Reminder dry run.** `?dry=1&org=payments-test` counted six project reminders waiting on a rule that is off. It names people only for rules that are on, and the community's setting was left alone, so the same engine was then run in dry mode with the rule on in memory and every write refused. For January 2, 5 and 21 it listed whoever is in charge plus the admin, Mina for the step that named her, nothing for a finished step, and nobody twice about a last day to give notice once the contract rule is on.

## Fixed from the walk

- "Tell residents Work starts moved to February 15?" now reads "Tell residents the start of (project) moved to February 15?", and the draft likewise. A name someone typed is kept.

## Not checked

- **The assistant reading a real paper.** `payments-test` has no AI credits. Covered by tests on made-up text.
- **A team lead and a helper.** The community has no team and no helper account. Covered by tests.
- **A live reminder.** None was sent, and Turn On Project Reminders was not pressed.
- **A proposal**, which starts in Planning and hidden, and **a paper added to a project without a phase**. Covered by tests.
- **Dragging dates into another order**, and a photo in place of a PDF.
- The project completing and its line. Covered by tests.

## Decided

- Peter, January 2, 2027: **moving "Work starts" also moves the project's start date**, when the two were the same day. Built after the walk; then seen working from the step sheet.
- Peter, January 2, 2027, on the three questions the walk left:
  1. **"Tell" lists only people who can open the step.** The server refuses anyone else, and checks again when a reminder goes out.
  2. **Every board seat sees payment and notice steps on the project page**, as their home page already showed. Not what a step costs.
  3. **"Other" is now Start, Notice or Warranty** on those dates.

  Seen the same day in `payments-test`, within the walk's limits: the admin's wizard and step sheet (hidden project: Avery alone; shown: every member for Work starts, Avery and Tess for the deposit and the notice date), the server refusing an owner on a payment step, a board seat that did not make the project reading all four dates without money (phone), and an owner reading two (phone). The eight rows made were looked at and removed by id, and the lists match the ones taken before.

## Worth knowing

- The live Directus answered "Under pressure" twice at about 11:48, while five dry runs in a row were reading it. It was healthy within a minute of stopping them (200 in 0.2 s, three times). Later dry runs went one day at a time with a pause, without trouble.
- The 26 rows the walk made were each looked at, then removed by id: three projects, eleven steps, three papers, three vendor links, one person in charge, one vendor, two files, two drafts. Projects, steps, emails, vendors, papers, members, the reminder log and the reminder setting match the lists taken before. What remains is the app's own record of the test accounts' visits. The test meeting and Peter's membership were not touched.

## Next session

> Read `RUNLOG-contract-to-project.md` and walk what it lists as not checked in `payments-test`: a proposal, a paper on a project without a phase, and the assistant reading a real paper if I have added AI credits there.
