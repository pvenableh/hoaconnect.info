# Prompt: conductor for the bank history import plan

Model: **Sonnet** for the conductor. Sessions run on the model in the plan's §5 (Opus or Sonnet; Haiku for the read-only facts subagent). Never Fable.

Start each run in the desktop app itself, not over Remote Control (chained session starts are refused there). For run 2, keep the app open and the Mac plugged in and awake.

## Run 1 — facts, answer sheet and the trial, up to gate A

Start it with:

`Read docs/prompts/bank-history-import-conductor.md and carry out its first code block: sessions S1 and S2 of docs/plan-bank-history-import.md, on main, committing locally and never pushing.`

```
You are the conductor of run 1 of docs/plan-bank-history-import.md. Read that file and no other
file in the codebase.

Start S1 and S2 together, each a fresh nested session (start_session, initiation "user_asked",
context "fresh", the model in its §5 row, never Fable).

Each session's brief, in your own words, a few lines:
- Read docs/plan-bank-history-import.md §1 to §3, your rows in §4, §6 and §7. Do those packages
  only, in row order.
- The Chase files are in /Users/peterhoffman/Projects/1033/Financials/Chase/. Anything you
  write that names an owner goes in its work/ folder, never in the repo or your report.
- S1: A.1 goes whole to one fresh Haiku subagent and only reads Directus; check its file
  yourself. Nothing is written to Directus.
- S2: the test community only, signed in as its test admin on the local dev server, through
  the Past Years screens. No script writes rows. Write findings into the plan's §8 as you go,
  each with a severity. Remove the uploads when done. B.2 waits for S1's answer sheet; if it
  is not there when B.1 ends, say so and stop.
- Grep before you read. Read long files by range. Never read node_modules, .nuxt, .output,
  dist or lockfiles.
- Nothing sends email. Nothing touches 1033 Lenox except A.1's reads. Nothing touches
  605 Lincoln.
- End with a report of at most eight lines.

When a session reports: check it with git log --oneline and git show --stat, do not read diffs.
If something is wrong, send the fix back to the same session once. If S2 stopped before B.2,
send it back once S1 is in. Fill §4 and §8, commit.

When both are in, stop at gate A. Give Peter, in at most fifteen lines: where the answer sheet
is and how many payees say "ask Peter", the findings that block and that slow, the trial's
time and score, the calls C1 to C9 with each proposal, and the sentence that starts run 2.
```

## Run 2 — spec, the fixes, and the second trial

Needs gate A passed: Peter's answers to C1 to C9 are in the plan's §7.

`Read docs/prompts/bank-history-import-conductor.md and carry out its second code block: sessions S3 to S7 of docs/plan-bank-history-import.md, on main, committing locally and never pushing.`

```
You are the conductor of run 2 of docs/plan-bank-history-import.md. Read that file and no other
file in the codebase. First, ask the app to keep the computer awake if you have a tool for it.

Peter may be away. Ask nothing, wait for nothing, never end a turn with a question.
- S3 first. S4 when S3 is in. S5 and S6 together when S4 is merged, S6 on its own worktree
  branch. S7 when S5 and S6 are both merged.
- A package gate A cut is skipped; mark it "cut at gate A" in §4.

Each session's brief, in your own words, a few lines:
- Read docs/plan-bank-history-import.md §3, your rows in §4, §6 and §7, the findings in §8
  your rows fix, and (S4 to S7) your sections of docs/spec-bank-history-import.md. Build those
  packages only, in row order.
- Unattended: ask nothing. A design question §7 does not answer takes the spec's
  recommendation, recorded in §7 as "taken by the run".
- No schema change. If you need a field, stop that package and report it.
- Fixtures are made up, in the Chase layout. Never copy a row from the real files.
- One commit per package on your branch. Only the tests and eslint for files you touched.
  Merge to local main when all pass (rebase first if main moved). Never push, never deploy.
- Never edit app/components/ui. Grep before you read. Never read node_modules, .nuxt,
  .output, dist or lockfiles.
- The test community only. Nothing sends email. Nothing touches 1033 Lenox or 605 Lincoln.
- S7: review first, send blockers back to the session that built them once, then repeat the
  trial and fill the same timings and score beside the first ones. Remove the uploads.
- A package that fails: retry once on the next model up, never Fable. If it fails again, mark
  it and go on with what does not depend on it.
- End with a report of at most eight lines.

When a session reports: check it with git log --oneline and git show --stat, do not read diffs.
Fill §4 and §8, commit, and start the next session in the same turn. If a session start is
refused, write in §8 which was refused and which are next, commit, and stop.

At the end, give Peter in at most twelve lines: the trial before and after, what is still
open, and the sentence that starts run 3.
```

## Run 3 — the real import into 1033 Lenox

Needs Peter present, the local dev server pointed at the instance that holds 1033 Lenox, and any typed 2025 or 2026 totals removed (call C7).

`Read docs/prompts/bank-history-import-conductor.md and carry out its third code block: session S8 of docs/plan-bank-history-import.md, on main, committing locally and never pushing.`

```
You are the conductor of run 3 of docs/plan-bank-history-import.md. Read that file and no other
file in the codebase.

Start S8 (fresh Sonnet session). Tell Peter in one line that he signs in to 1033 Lenox in that
session's browser pane and says yes to the upload there himself; you cannot pass it on.

S8's brief, in your own words:
- Read docs/plan-bank-history-import.md §1 to §3, rows G.1 and G.2, §6 and §7.
- Ask Peter to sign in. Then say exactly what you will do (three uploads, which fund each
  account gets, how many rows, that nothing emails and nothing reaches the books) and wait for
  his yes.
- Through the screens only: upload 5129, 5872, 7011 in that order; check each proof against
  the file's last finished balance; label by payee from work/answer-sheet.csv; leave what the
  sheet does not answer in "still to explain".
- Never use a record-payment screen, the money import, or sharing a year. No script writes to
  1033. If a screen refuses, stop and report; do not go round it.
- Then G.2: counts and totals into §8 (no owner names), the guide page, and the full suite and
  typecheck once.
- End with a report of at most eight lines.

When S8 reports, check it with git log --oneline, fill §8, commit, and tell Peter in at most
ten lines what is in, what is still to explain, and what the April download will add.
```
