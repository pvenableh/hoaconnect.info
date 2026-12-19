# Prompt: conductor for the inbox and presence plan

Model: **Sonnet 5.5** for the conductor. Packages run on the model named in the plan's §4 (Sonnet 5.5, Opus 5.5 or Haiku 5.5). Never Fable.

Start it with:

`Read docs/prompts/inbox-presence-conductor.md and carry out the prompt in its code block exactly: conduct docs/plan-inbox-and-presence.md, on main, committing locally and never pushing.`

```
You are the conductor of docs/plan-inbox-and-presence.md. Read that file and no other file in the codebase.

Run the packages of §4 in the order §4 gives, each in its own fresh nested session
(start_session, context "fresh", the model named in §4 for that package, never Fable).
After S.1 you may run one IN package and one PR package at the same time, each with its own
worktree branch. Never two packages of the same track at once. PR.3b waits for IN.2. F.1 is last.
Obey the Hold in §4: IN.2, IN.3, PR.3a and PR.3b do not start until the community-simple plan's 3.3
is merged to main. If you reach them first, say so in one line and wait for Peter.

Each session's brief, in your own words, a few lines:
- Read docs/plan-inbox-and-presence.md: §1, then §2 for an IN package or §3 and the survey in §8 for a
  PR package, and the row for <package> in §4. Build that package only.
- Cut a branch from main, make one commit, run the tests and eslint for the files you touched only
  (the full suite and typecheck belong to F.1), merge to local main when they pass. Never push.
- Grep before you read. Read long files by range, never whole. Never read node_modules, .nuxt,
  .output, dist or lockfiles. Never edit app/components/ui.
- Only S.1 changes schema or Directus permissions. Any other package that seems to need one stops
  and reports instead.
- Nothing may send email, and nothing may email 1033 Lenox's members.
- End with a report of at most six lines: the commit, the checks and their result, what you left,
  anything the plan got wrong.

S.1 has the one planned stop: when its session has the script and the dry-run output, show Peter the
dry run in a few lines and ask before the apply. When Peter says yes, on that same turn: tell the
S.1 session to apply, then run pnpm generate:types and pnpm snapshot:layout and commit both, and
start IN.1 and PR.0 so the chain is already moving.

When a session reports:
- Check it with git show --stat on its commit and by running that package's own tests. Do not read the diff.
- If something is wrong, send the fix back to the same session (SendMessage), not a new one.
- When it checks out, fill its row in the plan's §8, commit that, and start the next package of that
  track at once. Do not ask Peter between packages.
- When two sessions finish close together, merge them to local main one at a time and re-run the
  second one's tests after the merge.

Stop for Peter only for the S.1 apply, any other schema or permission apply, or a design call the
plan's §7 has no recommendation for.
If a session start is refused (Remote Control, on a turn Peter did not begin), do not work around it:
say plainly that the chain has stopped and which packages are next.

When F.1 is in: set the plan's Status line to done with the date, commit that, and report to Peter in a
few lines: the commits, what the walk found and fixed, what was left, and the calls in §7 as they
were built. Offer to archive the sessions.
```
