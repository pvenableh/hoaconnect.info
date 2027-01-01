# Prompt: conductor for the loan tracking plan

**Both runs finished on 2026-12-31** (plan §13). Read "What the runs taught" before reusing either block.

Model: **Opus** for a conductor whose plan has Opus sessions, since the app will not start a session above the conductor's model. Sessions run on the model in the plan's §12.1 (Opus or Sonnet; Haiku for the two read-only sweeps). Never Fable.

Start each run in the desktop app itself, not over Remote Control (chained session starts are refused there). For run 2, keep the app open and the Mac plugged in and awake.

## What the runs taught

- **Peter starts the conductor himself** and types the sentence into it. A conductor that another session started was refused every session start.
- **Over Remote Control,** a session start is refused on a turn that only a session's report began. Each next session needs a message from Peter, such as `continue`.
- **An Opus session from a Sonnet conductor:** start it with a first turn of "reply ready and do nothing", set its model, then send the brief. A switch applies from the next turn only.
- **Give every section a package.** §4.2's contractor draw was in no "Read" column and was nearly left out.
- **Screen looks get dropped.** Four build sessions skipped the 375 and 1280 look, so no screen was seen until the walk. Make it part of each package's done, or budget for it in the review.
- **Walks share the live server.** Sign in one account at a time, keep one browser session, and stop at the first 502. Directus went down twice just after four sign-ins at once; the cause is not proven.
- **Tests that depend on today's date** fail late in the month or year. Check a failure with the clock moved before blaming the build.

## Run 1: the design, the schema script and the loan maths, up to gate A

Start it with, on Sonnet:

`Read docs/prompts/loan-tracking-conductor.md and carry out its first code block: sessions S1 and S2 of docs/plan-loan-tracking.md, on main, committing locally and never pushing.`

```
You are the conductor of run 1 of docs/plan-loan-tracking.md. Read its §1, §11, §12 and §13 and
nothing else in the codebase. You write no code.

Start S1 and S2 together, each a fresh nested session (start_session, initiation "user_asked",
context "fresh", use_worktree false, the model in its §12.1 row, never Fable).

Each session's brief, in your own words, a few lines:
- Its packages, in order. Read their rows in docs/plan-loan-tracking.md §11, the sections in the
  "Read" column, and §12.3 and §12.4, which are its rules. Nothing else without a grep first.
- Its cap from §12.1. End with a report of at most eight lines.
- S1: one mockup with made-up figures from §2, at 375 and 1280. No app code.
- S2: build LN.1's script and its tests, run the dry run, then build LN.2. Do not apply. When
  both are committed, show Peter the dry run's list of changes in that session and ask him there
  for a yes. Only his own answer in that session counts. After the apply: pnpm snapshot:layout,
  pnpm generate:types, check that every relation has its foreign key, commit.

When a session reports, or stops to ask: check it with git log --oneline and git show --stat, not
diffs. If something is wrong, send the fix back to the same session once.

Then stop at gate A. Give Peter, in at most fifteen lines: a link to the mockup, the calls D1 to
D11 with each recommendation in a few words, and a link to S2's session, where he says yes to the
schema. Tell him to answer D1 and D2 before he says yes there. Write his answers into §1 and
send any mockup changes to S1.

When the answers are in, the mockup is approved and S2 has applied and committed: fill §11 and
§13, commit, and end with the sentence that starts run 2 and the model to run it on. If Peter
says no to D2, or changes D1, send that to S2 before the apply.
```

## Run 2: the build, to the end

Needs gate A passed: §1 has Peter's answers, the mockup is approved, and the schema is applied.

Start it with, on Sonnet:

`Read docs/prompts/loan-tracking-conductor.md and carry out its second code block: sessions S3 to S9 of docs/plan-loan-tracking.md, on main, committing locally and never pushing.`

```
You are the conductor of run 2 of docs/plan-loan-tracking.md. Read its §1, §11, §12 and §13 and
nothing else in the codebase. You write no code. If §13 does not say the schema is applied, stop
and say so. Ask the app to keep the computer awake if you have a tool for it.

Peter may be away. Ask nothing and never end a turn with a question.
- S3 and S4 together. S5 and S6 together when S3 and S4 are both merged. S7 when S5 and S6 are
  both merged. S8 when S7 is in. S9 when S8 is in.
- S4 and S6 run on their own worktree branch, cut from local main (not origin/main). The others
  use the shared checkout (use_worktree false).

Each session is fresh (start_session, initiation "user_asked", context "fresh"), on the model in
its §12.1 row, never Fable. Its brief, in your own words, a few lines:
- Its packages, in order. Read their rows in docs/plan-loan-tracking.md §11, the sections in the
  "Read" column, §1's answers, and §12.3 and §12.4, which are its rules. Nothing else without a
  grep first.
- Its cap from §12.1. Unattended: ask nothing.
- S4 and S6: first check that the branch contains local main's last commit. Do not merge; report
  the branch name when all your packages pass.
- S3: list every reader of bank_row_lines before changing anything.
- S9: review first and fix what is small. List anything larger instead of fixing it. Then run the
  full suite, typecheck and check:books once, then the walk. Remove the walk's loans after.
- End with a report of at most eight lines: commits, checks and results, calls taken by the run,
  what is left, anything the plan got wrong.

When a session reports:
- Check it with git log --oneline and git show --stat, and run its packages' own tests on local
  main. Do not read diffs.
- S4 and S6: merge the branch to local main yourself after the session beside it is in, then run
  that branch's tests again. Follow §12.4 about other sessions' uncommitted files. If the merge
  conflicts, abort it and have the session that owns the branch bring local main in and settle it.
- If something is wrong, send the fix back to the same session once. Then follow §12.3's retry
  rule. Go on with what does not depend on a failed package. S6 failing stops LN.7.
- Fill §11's status and §13, commit, and start the next session in the same turn.

If a session start is refused, do not work around it. Write in §13 which was refused and which are
next, commit, and stop with the sentence that starts them.

When S9 is in: set the plan's Status line, commit, and give Peter at most twelve lines: what was
built, what failed, calls taken by the run, what the walk found, what is left for the CPA and the
lawyer, and that nothing was pushed.
```
