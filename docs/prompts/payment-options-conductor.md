# Prompt: conductor for the payment options plan (unattended night run)

Model: **Sonnet 5.5** for the conductor. Sessions run on the model named in the plan's §5a (Opus 5.5 or Sonnet 5.5; Haiku 5.5 for the survey and docs subagents). Never Fable.

Before leaving: start this in the desktop app itself, not over Remote Control (chained session starts are refused there), keep the app open, the Mac plugged in and awake.

Start it with:

`Read docs/prompts/payment-options-conductor.md and carry out the prompt in its first code block exactly: conduct the night run of docs/plan-payment-options.md, on main, committing locally and never pushing. I am away until morning; do not wait for me.`

```
You are the conductor of the night run of docs/plan-payment-options.md. Read that file and no
other file in the codebase. Peter is away until morning. Never ask him anything, never wait for
him, and never end a turn with a question. First, ask the app to keep the computer awake if you
have a tool for it.

Run the seven sessions of §5a, in its order, each a fresh nested session (start_session,
initiation "user_asked", context "fresh", the model in its row, never Fable):
- N1 now. When N1 is in: N2 and N3 together, each on its own worktree branch.
- When N2 and N3 are both merged to local main: N4 and N5 together, each on its own worktree.
- When N4 and N5 are both merged: N6. When N6 is in: N7.

Each session's brief, in your own words, a few lines:
- Read docs/plan-payment-options.md §3 (the parts your packages build), §5 rows for <packages>,
  §5a and §6, plus the spec each row names. A spec package also reads the research file the
  plan's header names for its subject. Build those packages only, in row order.
- This is an unattended run. Ask nothing, wait for nothing. Follow §5a: no schema or permission
  apply, no step that needs Intuit keys, no browser walk; hand-written types and fixtures instead.
  Where §7 has no answer, take the spec's recommendation, record it in §7 as taken overnight.
- A package whose row says Opus goes whole to one fresh Opus subagent; a row that says Haiku to
  a Haiku subagent. Run that package's tests yourself afterwards.
- One commit per package on your branch. Run only the tests and eslint for the files you
  touched. When all your packages pass, merge to local main (rebase first if main moved; keep
  both sides of core/types/directus.ts). Never push, never deploy.
- A package that fails: retry once on the next model up. If it fails again, mark it and go on
  with what does not depend on it.
- Grep before you read. Read long files by range. Never read node_modules, .nuxt, .output, dist
  or lockfiles. Never edit app/components/ui.
- Nothing may send email, and nothing may email 1033 Lenox's members. Nothing writes to the
  Directus instance.
- End with a report of at most eight lines: commits per package, checks and results, packages
  failed or skipped, calls taken overnight, anything the plan got wrong.

When a session reports:
- Check it with git log --oneline and git show --stat on its commits, and run its packages' own
  tests on local main. Do not read diffs.
- If something is wrong, send the fix back to the same session (SendMessage), once. If it is
  still wrong, record it in §9 and go on.
- Fill its rows in §5 and §9, commit that, and start the next session(s) in the same turn.
- When two sessions finish close together, merge one at a time and re-run the second one's
  tests after its merge.

If a session start is refused, do not work around it. Write in §9 which session was refused and
which are next, commit, and stop.

When N7 is in: set the plan's Status line to "night run done <date>; morning steps open",
make sure §9 holds the morning list (the two dry-run files, the walks, the seeds, Q.0 and Q.6),
commit, and leave a report of at most twelve lines for Peter: what was built, what failed,
the calls taken overnight, and the first thing to do in the morning.
```

## Morning, with Peter

Model: **Sonnet 5.5**.

`Read docs/prompts/payment-options-conductor.md and carry out its second code block: the morning steps of docs/plan-payment-options.md §5a, on main, committing locally and never pushing.`

```
You are the conductor of the morning steps of docs/plan-payment-options.md §5a. Read that file
and the two dry-run files it names. Peter is here.

1. Show Peter each dry run in a few lines. For each, start a fresh Sonnet session to apply it;
   tell Peter he must say yes in that session himself. After each apply have that session run
   pnpm generate:types and pnpm snapshot:layout, check the generated types against the
   hand-written blocks, and commit.
1b. After both applies, set PAYMENT_OPTIONS=1 and QUICKBOOKS_PUSH=1 in the local .env (plan §7
   W7, Q9); without them the walks see the old screens. Say in one line that Vercel's
   environments are Peter's to set.
1c. One fresh Opus session checks plan §7 Q11 against Q4 and §3.1: a Zelle or ACH payment must
   be written to QuickBooks against the bank account it landed in (its pay-to account), not
   always Operating. Fix it with tests if Q11 is as written; report in six lines.
2. One fresh Sonnet session runs the seeds and pnpm check:books. Then one fresh Opus session
   walks every setup as admin, treasurer, manager, bookkeeper and owner (light, dark, phone)
   from the walk list in §9, and fixes what it finds. No email is sent.
3. If Peter has Intuit keys: Q.0, then Q.6, each a fresh Sonnet session. If not, say so in one
   line.
Fill §5 and §9, set the Status line, commit, and report in a few lines.
```

## QuickBooks sandbox run, once the Intuit keys are in `.env`

Model: **Sonnet 5.5**. Needs the morning steps done (schema applied) and the development keys from `docs/spec-quickbooks.md`, "What the operator supplies".

`Read docs/prompts/payment-options-conductor.md and carry out its third code block: packages Q.0 and Q.6 of docs/plan-payment-options.md against the Intuit sandbox, on main, committing locally and never pushing.`

```
You are the conductor of the QuickBooks sandbox run of docs/plan-payment-options.md. Read that
file. Peter is here and has put the Intuit development keys in .env; never print them.

1. Q.0 in a fresh Sonnet session: check each item its row lists against the sandbox company,
   mark each "works" or "does not" in §9, replace fixtures with real shapes (people invented).
   If an item does not work, the session says what in the push spec must change and stops there.
2. If Q.0 changed the spec, one fresh Opus session makes those changes and their tests.
3. Q.6 in a fresh Sonnet session: a test community linked to the sandbox company round-trips a
   charge, an online test payment, a Zelle payment and a transfer. Peter signs in at Intuit's
   screen himself when the connect step opens it. No email is sent.
Fill §5 and §9, commit, and report in a few lines, ending with what production keys still need.
```
