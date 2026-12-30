# Plan — bank history from PDF statements (2026-12-30)

Goal: a board member who is not technical can bring years of monthly PDF bank statements into Past
Years, check them, and download them as CSV for QuickBooks. First use: 1033 Lenox's 2023 and 2024.

Builds on PB.8 and PB.10 (`docs/spec-past-books.md`): the assistant reads each PDF, the add-up proof
decides, nothing unproved imports. No separate converter.

## Rules for every phase

- 1033 Lenox is live: no script writes to it, no email to its members, its books are not opened, no
  year is shared or closed, nothing touches 605 Lincoln. An import into 1033 happens only through
  the app's screens, after Peter says yes in the session that does it.
- Real statements and anything naming an owner stay outside the repo and out of reports. Tests use
  made-up fixtures.
- Never edit `app/components/ui`. No schema change without stopping for Peter.
- Each phase: its own session, commits, merges to local `main` when its checks pass. No push.
- Checks per phase are the touched tests and lint; the full suite and typecheck run in phases 4 and 5.

## Phases

| # | Phase | Model | Done when |
|---|---|---|---|
| 1 | ☐ Accuracy trial: read real 2026 statements (all three accounts, the busiest months) with the app's own prompt, read only, and compare with the Chase CSVs | Sonnet | Counts in "Trial results"; faults named |
| 2 | ☐ Design the wizard, in "Wizard design" below | Opus | A builder can follow it |
| 3 | ☐ Build the wizard and fix what the trial found | Sonnet | Component, route and pure tests pass |
| 4 | ☐ Download as CSV (a statement, or an account-year): Date, Description, Amount (money in positive) | Sonnet | Tests; full suite and typecheck |
| 5 | ☐ Review, walk in `payments-test` with made-up statements, guide page, full suite and typecheck | Opus | Walk notes below; all green |

## Trial results

(phase 1)

## Wizard design

(phase 2)

## Walk and review notes

(phase 5)

## Open for Peter

- Where are the 2023 and 2024 PDF statements? None were found on this computer.
