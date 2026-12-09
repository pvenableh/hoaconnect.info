# Plan: one 1033 announcement renders the same in HOA Connect

> Drafted 2026-12-09 on `main` at `ef7f89b4`. Status: **planned, not started.**
>
> Run by a **conductor session on Opus** that hands each package to a nested session (§6).

**Start with:** `You are the conductor for docs/plan-1033-email-parity.md. Read it, run P1 and P2 side by side, then P3; stop for Peter where §5 says.`

The test case is the legacy announcement **"2026 Annual Meeting Update"**
(`https://www.1033lenox.com/announcements/email/2026-annual-meeting-update`, legacy `announcements`
row by `url`). The goal is not this one email: it is that a plain 1033 announcement looks and reads
the same when HOA Connect sends it, so the community can switch without residents noticing a
downgrade. Every code change stays general (for all orgs); 1033's look comes from its settings.

## 1. Done means

1. The announcement exists in HOA Connect org `1033-lenox` (with recipients and activity), created
   by the existing create-only drift path, nothing sent.
2. Side by side at 600px and 375px, the HOA Connect email, its View in Browser page and the 1033
   originals (the SendGrid email and the legacy web page) show **the same blocks in the same order**:
   header logo, title, subtitle, greeting, body, closing, signature line, board list, footer
   (site link, phone, ©, building photo), unsubscribe.
3. The body reads the same: paragraphs, nested lists, links and line breaks space and wrap alike.
   No literal `&nbsp;` gaps, no doubled blank lines from `<br>` inside list items.
4. The board list is the board in office on the send date, officers first, with icons, the same
   rule as 1033's `utils/boardAsOf.ts`.
5. One test send from HOA Connect to Peter's own address, which Peter checks in his mail client.
   This is the only human check.
6. A gap table (in §8) records every remaining difference, each marked *fixed*, *settings*, or
   *accepted*.

## 2. Where it stands (read 2026-12-09)

- **Legacy email.** It is sent through the SendGrid template `1033/sendgrid/announcement-generic.html`
  (Avenir, uppercase title/subtitle, a "To the attention of {first_name} @ unit {unit}" line,
  "Hello {first_name},", closing, "Lenox Plaza Association Board of Directors ☀️", a board grid
  from `board`, `1033LENOX.COM` and a phone line, ©, and a building photo). The web page is
  `1033/pages/announcements/email/[url].vue`.
- **Content.** About 2 KB of plain HTML: 8 `<p>`, 5 `<ul>`, 11 `<li>`, 4 `<a>`, 2 `<br>`; it uses
  `&nbsp;`, has no images, tables, inline styles or merge tags. **It contains Zoom passcodes:
  never commit the content, screenshots or rendered HTML.** These go in `logs/` (gitignored) only.
- **Not in HOA Connect yet.** The 1033 org has 113 emails; the newest legacy one is from 2026-12-05.
  `docs/plan-1033-legacy-migration.md` §Issues 1 describes the create-only drift script for emails,
  recipients and activity (used for legacy #128/#129); find it under `scripts/migrate-1033/`.
- **HOA Connect side.** After E0–E7 of `docs/plan-email-ux.md`, every email is built in the app
  (`buildEmailHtml`, `_footer.mjml`, per-org branding, footer text, the compliance footer once). The
  web view is `buildWebViewHtml`. E4 noticed the seed org's board list repeats names, so the board
  rule needs checking against 1033's 25 board terms.

## 3. Rules for every package

1. **No email to anyone but Peter's own address**, and only in P7: one test send.
2. Migration writes are create-only through the items API, with `--dry-run` first; never overwrite
   or delete a target row. Legacy is read-only (GET).
3. App code changes are general, with tests; nothing keyed to 1033. Never edit `app/components/ui`.
4. Changing the 1033 org's branding settings is a **P** step (§5 D2).
5. No secrets or passcodes in commits, docs or reports. Refer to the email by title.
6. Checks sized to the change: lint and tests on touched files; full suite and typecheck in P7.
   Commit to local `main`, never push.

## 4. Packages

| ID | Model | Owns | Done when | After |
|---|---|---|---|---|
| **P1** Baseline | Sonnet | `logs/1033-email-parity/` only (read-only elsewhere) | The legacy SendGrid email is rendered from the template with the real announcement data and the board as of its send date (Handlebars + `1033/utils/boardAsOf.ts`), plus the legacy web page. Each has screenshots at 600px and 375px, and an inventory in a markdown note: the blocks in order, font family/size/weight/case, colours, paragraph and list spacing, list indent, link colour. | — |
| **P2** Import | Sonnet | the drift script under `scripts/migrate-1033/` (extend, don't fork) | Dry run lists this announcement and any other legacy emails after 2026-12-05; apply creates them with recipients and activity, status `sent`, nothing sent; re-read shows them; run log entry in `logs/`. | — |
| **P3** Gap table | Sonnet | §8 of this file only | The HOA Connect render of the imported email (preview endpoint or `buildEmailHtml` offline with the 1033 org's settings), its View in Browser page, and a draft copy in the composer preview: screenshots at the same widths, the same inventory, and a gap table vs P1 with each gap typed *body CSS*, *structure*, *board*, *settings* or *accepted*. No code. | P1, P2 |
| **P4** Body CSS | Sonnet | body/content styles in `email-templates-mjml.ts` and the web view's body styles | Every *body CSS* gap fixed for all orgs (list spacing and indent, nested lists, `<br>` inside `<li>`, `&nbsp;`, paragraph rhythm, link colour from the org theme), with snapshot/HTML tests; P3's inventory re-measured. | P3 |
| **P5** Board rule | Sonnet | board-list loading for the email footer and web view | If P3 has *board* gaps: the footer shows the board in office on the send date, with the newest cohort winning on overlap, officers first, icons, and no duplicate people, as a general rule (a port of 1033's `boardAsOf`), with tests. | P4 (shared file) |
| **P6** 1033 settings | Sonnet | 1033 org settings (data) | The *settings* gaps are set after Peter approves D2: logo, header line, footer photo, homepage, footer text (phone line), colours/fonts if the theme allows. A before/after record goes in `logs/`. | P3 + D2 |
| **P7** Review | conductor | — | Typecheck and the full suite pass; P3's screenshots retaken, gap table final; one HOA Connect test send of the imported email to Peter's own address; Peter confirms in his mail client. | P4–P6 |

*Structure* gaps (a block HOA Connect has no place for, such as the "To the attention of … @ unit …"
line) are listed, not built, until Peter decides (D3).

## 5. Decisions for Peter

| # | Question | Default if unanswered |
|---|---|---|
| D1 | What does "the same" mean? | Same content, block order, board and footer facts; the look follows 1033's org theme in HOA Connect; not pixel-identical. |
| D2 | May P6 change the 1033 org's branding settings? | **Approved by Peter 2026-12-09**: P6 runs once P3's gap table is in. |
| D3 | Build a general "To the attention of {name} @ unit {unit}" line as an optional email block for all orgs? | Not built; listed as *structure*. |
| D4 | Import this announcement as `sent` history, or as a draft to re-send from HOA Connect? | `sent` history, like the other 108; P7's test send uses a copy. |

## 6. How the conductor runs it

- The conductor runs on Opus and writes no code. It reads this file, the reports and `git diff --stat`.
- One package per fresh nested session (`use_worktree: false`, shared checkout), never a fork.
  P1 and P2 run side by side (disjoint files); everything else runs one at a time.
- A worker reports in ten lines, with no passcodes or links from the email body. At 80% of budget it
  commits and stops.
- A report is a claim: the conductor re-reads P2's created rows with one GET and looks at P3/P7
  screenshots itself.
- Run to the end; stop only for D2, a schema or permission apply, a send other than P7's, or a
  package failing twice.

**Brief template**

```text
You are running package <ID> of docs/plan-1033-email-parity.md in the HOA Connect repo (~/Sites/hoaconnect/hoaconnect).
Read that file's §2–§5 and only the files your row owns. Do not survey the repo; send any search to an Explore subagent.
Legacy site: ~/Sites/1033/1033 (read only). Legacy Directus: 1033_DIRECTUS_URL, GET only.
Done means: <row's done-when>. Rules: §3 (no email except P7's; no passcodes in commits or reports; never edit app/components/ui).
Commit to local main staging only your own files. Finish with a ten-line report. Do not push.
```

## 7. Run log

- 2026-12-09: plan written.
- 2026-12-09: P1 done: baseline (generic template rendered with real data, board as of 2026-12-09 = 2027 cohort, web page) captured in `logs/1033-email-parity/p1/` (screenshots 600/375, `inventory.md`); the row's `sendgrid_template_id` is null (default generic template) and `date_sent` is null.
- 2026-12-09: P2 done: "2026 Annual Meeting Update" (legacy #130, `date_sent` null so `sent_at` = legacy `date_updated`) imported as HOA Connect email `dae9569d-ea61-42a1-a462-f8cff7dc2c6f` with 2 recipients and 9 activity events (+1 older event); drift run via `phase6-fixes.ts` / `phase7-open-items.ts` `--emails-only`, log `logs/1033-migration-drift-2026-12-09.md`; re-run shows 0 to create.

## 8. Gap table

*(P3 fills this in.)*
