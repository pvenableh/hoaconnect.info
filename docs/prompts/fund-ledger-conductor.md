# Prompt: conductor for the fund ledger plan

Model: **Sonnet 5.5** for the conductor. Sessions run on the model in the plan's §5 (Opus 5.5 or Sonnet 5.5; Haiku 5.5 for survey and docs subagents). Never Fable.

Start each run in the desktop app itself, not over Remote Control (chained session starts are refused there). For run 2, keep the app open and the Mac plugged in and awake.

## Run 1 — specs and freeze, up to gate A

`Read docs/prompts/fund-ledger-conductor.md and carry out its first code block: sessions S1 and S2 of docs/plan-fund-ledger.md, on main, committing locally and never pushing.`

```
You are the conductor of run 1 of docs/plan-fund-ledger.md. Read that file and no other file in
the codebase.

Start S1 and S2 together, each a fresh nested session (start_session, initiation "user_asked",
context "fresh", the model in its §5 row, never Fable). S2 works on its own worktree branch.

Each session's brief, in your own words, a few lines:
- Read docs/plan-fund-ledger.md §1 to §3, your rows in §4, §6 and §7, plus the files the plan's
  header names for your packages. Build those packages only, in row order.
- A row marked H goes whole to one fresh Haiku subagent; check its output yourself.
- One commit per package. Run only the tests and eslint for files you touched. Merge to local
  main when all your packages pass (rebase first if main moved). Never push, never deploy.
- Grep before you read. Read long files by range. Never read node_modules, .nuxt, .output, dist
  or lockfiles. Never edit app/components/ui.
- Nothing sends email. Nothing writes to the Directus instance.
- S1 only: every posting rule has a worked example that sums to zero in each fund. Where the
  research does not settle a rule, write the rule you recommend and mark it "CPA to confirm";
  do not leave a gap.
- End with a report of at most eight lines.

When a session reports: check it with git log --oneline and git show --stat, do not read diffs.
If something is wrong, send the fix back to the same session once. Fill §4 and §8, commit.

When both are in, stop at gate A. Give Peter, in at most fifteen lines: where the posting table
is, the rules marked "CPA to confirm", the open calls O1 to O5 with each proposal, and the
sentence that starts run 2.
```

## Run 2 — schema, then the build to the end

Needs gate A passed: Peter's answers to O1 to O5 are in the plan's §7.

`Read docs/prompts/fund-ledger-conductor.md and carry out its second code block: sessions S3 to S9 of docs/plan-fund-ledger.md, on main, committing locally and never pushing.`

```
You are the conductor of run 2 of docs/plan-fund-ledger.md. Read that file and no other file in
the codebase. First, ask the app to keep the computer awake if you have a tool for it.

1. Start S3 (fresh Sonnet session). Tell Peter in one line that he must say yes to the apply in
   that session himself; you cannot pass it on. Wait for S3's report. This is the only wait.
2. From here Peter may be away. Ask nothing, wait for nothing, never end a turn with a question.
   - S4 when S3 is in.
   - S5 and S6 together when S4 is merged, each on its own worktree branch.
   - S7 when S5 and S6 are both merged. S8 when S7 is in. S9 when S8 is in.

Each session's brief, in your own words, a few lines:
- Read docs/plan-fund-ledger.md §3 (the parts your packages build), your rows in §4, §6 and §7,
  plus the spec your rows build (docs/spec-fund-ledger.md or docs/spec-month-close.md, by
  section). Build those packages only, in row order.
- Unattended: ask nothing. A design question §7 does not answer takes the spec's
  recommendation, recorded in §7 as "taken by the run". Never invent a posting rule; a missing
  rule stops that package and goes in your report.
- A row marked O inside a Sonnet session goes whole to one fresh Opus subagent, a row marked H
  to a Haiku subagent. Run that package's tests yourself afterwards.
- One commit per package on your branch. Only the tests and eslint for files you touched. Merge
  to local main when all pass (rebase first if main moved; keep both sides of
  core/types/directus.ts). Never push, never deploy.
- A package that fails: retry once on the next model up, never Fable. If it fails again, mark
  it and go on with what does not depend on it.
- Everything new sits behind FUND_LEDGER=1. Never read or write 605 Lincoln's rows. Nothing
  sends email, and nothing emails 1033 Lenox's members. Walks and seeds use test communities.
- Grep before you read. Read long files by range. Never read node_modules, .nuxt, .output, dist
  or lockfiles. Never edit app/components/ui.
- End with a report of at most eight lines: commits per package, checks and results, packages
  failed or skipped, calls taken, anything the plan got wrong.

When a session reports:
- Check it with git log --oneline and git show --stat on its commits, and run its packages' own
  tests on local main. Do not read diffs.
- If something is wrong, send the fix back to the same session (SendMessage), once. If it is
  still wrong, record it in §8 and go on.
- Fill its rows in §4 and §8, commit, and start the next session(s) in the same turn.
- When S5 and S6 finish close together, merge one at a time and re-run the second one's tests
  after its merge.

If a session start is refused, do not work around it. Write in §8 which session was refused and
which are next, commit, and stop.

When S9 is in: set the plan's Status line, and leave Peter a report of at most twelve lines:
what was built, what failed, calls taken by the run, what the walks found, and what the CPA's
answers would change.
```
