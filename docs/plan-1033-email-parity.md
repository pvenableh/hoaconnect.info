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
| **P8** Legacy sections (D3) | Sonnet | email chrome in `email-templates-mjml.ts` / `org-email.mjml`, `buildWebViewHtml`, composer options if needed | For all orgs: a "View in browser" bar at the top of every email (links to the web view); a title + subtitle block in the email body (subject as title, the email's subtitle if it has one); an attention line "To the attention of {first_name} @ unit {unit}" shown only when those values exist. All on by default, with no schema change. Plus link colour that passes 4.5:1 contrast (accent → primary → default blue). Tests; screenshots. | P5 |
| **P9** Board drift | Sonnet | the board-term import in `scripts/migrate-1033/` (extend it; don't fork) | Legacy `board_member` rows created after the 2026-12-05 import (the 7 terms of the board seated 2026-12-08) exist in `hoa_board_members` for 1033, with icons, mapped like the original import. Create-only: dry run first, then apply, re-read, and a second dry run shows 0 to create. | — |
| **P7** Review | conductor | — | After P8. Typecheck and the full suite pass; P3's screenshots retaken, gap table final; one HOA Connect test send of the imported email to Peter's own address; Peter confirms in his mail client. | P4–P6 |

*Structure* gaps (a block HOA Connect has no place for, such as the "To the attention of … @ unit …"
line) are listed, not built, until Peter decides (D3).

## 5. Decisions for Peter

| # | Question | Default if unanswered |
|---|---|---|
| D1 | What does "the same" mean? | Same content, block order, board and footer facts; the look follows 1033's org theme in HOA Connect; not pixel-identical. |
| D2 | May P6 change the 1033 org's branding settings? | **Approved by Peter 2026-12-09**: P6 runs once P3's gap table is in. |
| D3 | Build a general "To the attention of {name} @ unit {unit}" line as an optional email block for all orgs? | **Approved by Peter 2026-12-09**: build all three legacy sections (view-in-browser bar, attention line, title/subtitle block) for all orgs → P8. |
| D4 | Import this announcement as `sent` history, or as a draft to re-send from HOA Connect? | `sent` history, like the other 108; P7's test send uses a copy. |
| D5 | Legacy 1033 emails always showed the board, but the importer set `include_board_footer: false` on all of them (§8 row 18). Turn it on for imported 1033 emails? | **Approved by Peter 2026-12-09**: set true on all 109 sent 1033 emails by the conductor (before state in `logs/1033-email-parity/d5-before.json`). |
| D6 | The © line uses `legal_name` "1033 Lenox Condominium Association, Inc."; legacy printed "Lenox Plaza Association Inc." Which is the legal name? | **Peter 2026-12-09: "Lenox Plaza Association Inc."**; set by the conductor. |
| D7 | Is a themed look acceptable for 1033, or should its emails look like the legacy ones? | **Peter 2026-12-09: "doesn't look anything like the 1033 emails"**: a `classic` layout for all orgs, chosen by the org setting `block_settings.email_layout` (`themed` default, `classic`); 1033 uses it → P10. Supersedes D1's "not pixel-identical" for rows 1, 3, 4, 10, 26. |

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

## 6a. Conductor's assignment after P3 (2026-12-09)

- **P4** takes the *body CSS* rows (11–15, 17, 31) plus these general bugs from the *structure* rows, which need no design call:
  - Row 8, and the double period in row 23: don't add punctuation the stored text already ends with.
  - Row 7: a greeting that already ends in punctuation (`,` `:` `!` `.`) is complete. Merge its tags but append no name. A bare greeting ("Hello") still gets `{{first_name}},`.
  - Rows 9 and 29: the web view prints the same greeting and the same signature line as the email.
- **P5** takes the *board* rows 19, 20 and 32. Row 18 waits on D5.
- **P6** takes the *settings* rows 22 and 24. The legal name in row 23 waits on D6. It runs alongside P4.
- **Rows 2, 5 and 6** (the view-in-browser link, the attention line, and title/subtitle in the email) stay with Peter under D3.

## 7. Run log

- 2026-12-09: plan written.
- 2026-12-09: P1 done: baseline (generic template rendered with real data, board as of 2026-12-09 = 2027 cohort, web page) captured in `logs/1033-email-parity/p1/` (screenshots 600/375, `inventory.md`); the row's `sendgrid_template_id` is null (default generic template) and `date_sent` is null.
- 2026-12-09: P2 done: "2026 Annual Meeting Update" (legacy #130, `date_sent` null so `sent_at` = legacy `date_updated`) imported as HOA Connect email `dae9569d-ea61-42a1-a462-f8cff7dc2c6f` with 2 recipients and 9 activity events (+1 older event); drift run via `phase6-fixes.ts` / `phase7-open-items.ts` `--emails-only`, log `logs/1033-migration-drift-2026-12-09.md`; re-run shows 0 to create.
- 2026-12-09: P3 done: HOA Connect side rendered three ways (send HTML via `buildEmailHtml` as `test.post.ts` calls it, board off and on; View in Browser page; composer preview) with screenshots at 600/375 and `inventory.md` in `logs/1033-email-parity/p3/`; §8 filled (32 rows: 12 accepted, 7 structure, 6 body CSS, 4 board, 3 settings).
- 2026-12-09: P6 done (rows 22, 24): 1033 `block_settings` `homepage_url` null→`https://1033lenox.com`, `email_footer_text` null→`786.395.3049`, `footer_image` null→legacy building photo `22f2b886-0804-4fa4-9661-27da9d2ce6a6` ("1033 2025", copied into the org's Branding folder, not in HOA Connect before); `legal_name` and `include_board_footer` untouched; re-runnable via `scripts/migrate-1033/email-branding.ts`; web view of the email shows link, phone and photo (photo spans the full width there, not 250×99), evidence in `logs/1033-email-parity/p6/`.
- 2026-12-09: D6 answered. The conductor set `hoa_organizations.legal_name` for 1033 from "1033 Lenox Condominium Association, Inc." to "Lenox Plaza Association Inc." (one PATCH; before/after in `logs/1033-email-parity/p6/legal-name.md`). Row 23's name is fixed; its double period is P4's.
- 2026-12-09: P4 done: one body rhythm (p 16px, list indent 32/nested 24, li 4px, trailing `<br>` in li dropped), links from the org accent with overflow wrap, web view body 16px #374151, no doubled `,,` / `..`, complete greetings get no name, web view prints greeting and the email's signature (`signatureLines`); rows 7, 8, 9, 11–15, 17, 23 (double period), 29, 31 fixed.
- 2026-12-09: D5 applied by the conductor: `include_board_footer` true on all 109 sent 1033 emails (all from the legacy import). D3 approved, so P8 is added. P4 reviewed: link colour #c9a96e fails contrast on white, so P8 adds a contrast rule.
- 2026-12-09: P5 done (rows 19, 20, 32): one shared board loader (`core/server/utils/email-board.ts`, pure rule in `core/shared/email/board.ts`: as-of date, newest cohort, one row per person, officers first, titles formatted, published-board fallback) used by send, queue, test, preview and View in Browser; email footer is rows of 2 (stack to 1 on mobile), web view has heading, icons and the same 2/1 columns; evidence in `logs/1033-email-parity/p5/`.
- 2026-12-09: P5 reviewed. Its rule is right, but HOA Connect lacks the 7 terms of the board seated 2026-12-08 (added in legacy after the import), so the 12-09 email showed the 2026 board. The conductor changed the board cohort from start year to end year (`a2202732`), because the outgoing terms run to 12-31 and start-year cohorts couldn't tell the boards apart. P9 is added to import the terms.

- 2026-12-09: P8 done (rows 2, 5, 6, 15): for all orgs, a view-in-browser bar in the org primary above the email (links to the email's view page; absent in the composer preview), an attention line + title + subtitle above the greeting (`org-email.mjml`; attention only with a real first name, never in the web view), and link colour accent → primary → default blue at 4.5:1 (`pickLinkColor` in `core/shared/color-contrast.ts`, email and web view); `hoa_emails.subtitle` exists, so no field added; evidence in `logs/1033-email-parity/p8/`.
- 2026-12-09: P9 done. `phase2-governance.ts --board-only` (create-only, legacy terms created after 2026-12-05) created the 7 terms of the 2026-12-08 board (all Director, icons set, no unmatched people); re-run shows 0 to create; board as of 12-09 is those 7 people, no repeats. Log: logs/1033-migration-drift-board-2026-12-09.md.
- 2026-12-09: P7 review (conductor): full suite 515 files / 8821 tests pass; typecheck failed on 3 errors from P5/P8 (a stray `subtitle` on the MJML-mode send call, so test sends never showed the subtitle; an SDK generic in `email-board.ts`; the email type missing `sent_at` for the board date). Fixed; typecheck clean, 405 email tests pass.
- 2026-12-09: P7 test send: one Send Test from draft copy `9770a00a-490c-46ca-9f2f-1b353b32abc6` of "2026 Annual Meeting Update" to peter@huestudios.com only, `POST /api/email/test` success, messageId `ZYgOTSbSQBicZtP73xA3Tg`, 7 board members; checklist PASS except two notes: the composer preview has no view-in-browser bar (by P8 design) and shows the board 1 per row at a 600px viewport (View in Browser shows 2 per row); evidence in `logs/1033-email-parity/p7/`.
- 2026-12-09: P10 (classic layout, D7): org setting `block_settings.email_layout` (`themed`/`classic`, schema script `scripts/add-email-layout-field.ts`); classic renders after the legacy template in the sent email, composer preview and View in Browser page (the page is the same classic MJML without the bar or recipient) and in raw/builder emails' footer: view-in-browser bar 6px #414141, 175px linked logo, attention line, 19px/500 title and 12px subtitle, lightgrey rules, 13px #333 body with 13px paragraph margins and 40px flush lists, board cells in 2 columns, site link and phone side by side (stacked on a phone), © line 8px, 250px photo linked to the site; the compliance footer stays, quiet, last. Rows 1, 3, 4, 10, 26 fixed. Evidence in `logs/1033-email-parity/p10/`.
- 2026-12-11: 1033's logo (Peter's yes): the legacy wordmark (legacy file `3f1e971f`, id kept, 2509x1054 PNG) copied to the org's Branding folder and set as `block_settings.logo`; was `ee3f6b8e` (`icon-large.jpg`, file kept; before state in `logs/1033-email-parity/logo/before.json`). Checked on the View in Browser page, the app header and the app icon. The round community switcher cropped it, so `block_settings.icon` is the old square file (was empty) and the switcher uses a community's icon before its logo. Suite (529 files, 9,010 tests) and typecheck pass on `d510a58c`.

## 8. Gap table

P3 run 2026-12-09. Legacy = P1 (`logs/1033-email-parity/p1/inventory.md`), HOA Connect = `logs/1033-email-parity/p3/inventory.md` (both gitignored). Email `dae9569d…`, org `1033-lenox`, content mode visual, `include_board_footer` false. The email chrome is `buildEmailHtml`; the page is `buildWebViewHtml`. Row types: *body CSS* (P4), *board* (P5), *settings* (P6), *structure* (D3, listed not built), *accepted*. Content is described generically; no passcodes, links or body text.

| # | Block / property | Legacy (P1) | HOA Connect (P3) | Type | Fix note | Owner |
|---|---|---|---|---|---|---|
| | **Email (legacy SendGrid email vs HOA Connect send / composer preview; the two HOA Connect renders match)** | | | | | |
| 1 | Page frame | White page, 600 column, no card | Grey page (#f3f4f6), 568px white card with a dark header band and a dark footer band | structure | D7: org setting `email_layout` = classic gives a white page, 600 column, no card or bands (1033 uses it) **fixed (P10)** | P10 |
| 2 | Header link bar | Dark bar "open in a web browser" above the logo | No view-in-browser link anywhere in the email | structure | A general "View in browser" line in the email chrome (the web view exists at `/api/email/view/[id]`) **fixed (P8)** | D3/structure |
| 3 | Logo | 175×74 wordmark, centred, linked to the site | Same wordmark, 200px max in a white rounded card on the dark band, not linked | structure | Classic layout: 175px, centred, linked to the site, no plate **fixed (P10)** | P10 |
| 4 | Type pill | None | "📢 ANNOUNCEMENT" pill under the logo (accent colour) | structure | Classic layout has no pill; an alert keeps a red 🚨 title **fixed (P10)** | P10 |
| 5 | Attention line | "To the attention of NAME @ unit UNIT" (9px uppercase) | None | structure | Optional block for all orgs (D3); not built **fixed (P8)** | D3/structure |
| 6 | Title + subtitle + divider | Title (19px uppercase) and subtitle in the body, then a rule | Absent from the email body: the subject is only the inbox subject and `buildEmailHtml` has no subtitle input. The web view and legacy web page do show them | structure | Add title/subtitle block to the email chrome (`email-templates-mjml.ts` options + `org-email.mjml`), as the web view does; decide with D3 **fixed (P8)** | D3/structure |
| 7 | Greeting text | Hardcoded "Hello {first_name}," (ignores the stored greeting) | "Hello Lenox Residents Jordan,": `mergeGreeting` appends the first name to a stored greeting that has no merge tag | structure | Peter decides: keep legacy's fixed greeting, or honour the stored one. `mergeGreeting` in `email-templates-mjml.ts`; imported greeting already ends in a comma **fixed (P4)** | D3/structure |
| 8 | Closing | "Sincerely," | "Sincerely,,": stored salutation has a comma and `_footer.mjml` adds another (web view too) | structure | Strip a trailing comma in the footer partial, or import without it (general rule, small) **fixed (P4)** | D3/structure |
| 9 | Signature line | "Lenox Plaza Association Board of Directors ☀️", weight 500 | Email: "1033 Lenox" (org name, bold). Web view: "1033 Lenox Team ☀️" (differs from the email) | structure | No signature setting exists; email and web view disagree. Decide a source (org setting?) for all orgs **fixed (P4)** | D3/structure |
| 10 | Body font | Avenir 13px, 400, #333, line-height 20.8px | Mulish 16px, 400, #374151, line-height 25.6px | body CSS | Themed keeps the theme font at 16px; classic uses 13px #333, line-height 1.6em, the org's body stack **fixed (P10)** | P10 |
| 11 | Paragraph rhythm | 13px margins, collapsed (13px between paragraphs) | 16px padding-bottom per paragraph, margin 0 | body CSS | Paragraph margin/padding in the body processor (`processHtmlForEmail`, `email-templates-mjml.ts`) **fixed (P4)** | P4 body CSS |
| 12 | List margin and indent | UL margin 13px, indent 40px | UL margin 16px, indent 24px (inline styles) | body CSS | `processHtmlForEmail` list styles; same in the web view body styles **fixed (P4)** | P4 body CSS |
| 13 | List item spacing | LI flush (0 extra) | LI margin 8px (8px apart) | body CSS | `processHtmlForEmail` li style; pick one rhythm for email and web view **fixed (P4)** | P4 body CSS |
| 14 | `<br>` at end of an LI | Renders two empty lines | One extra blank line (LI 51px vs 26px); the done-when wants no doubled blank lines | body CSS | Drop trailing `<br>` in list items in `processHtmlForEmail` **fixed (P4)** | P4 body CSS |
| 15 | Link colour | #0000EE (browser default), underlined, wraps | #3b82f6 hardcoded, underlined, wraps (no overflow) | body CSS | Link colour from the org theme/primary instead of a fixed blue, in `processHtmlForEmail` and the web view **fixed (P4)** **fixed (P8)** | P4 body CSS |
| 16 | `&nbsp;` | Trailing `&nbsp;` renders as a space | Kept as an entity in 4 p and 1 li; renders as a space, no literal text | accepted | Same visible result | — |
| 17 | Nested lists | None in this content | None; no rule yet | accepted | P4 should test nested lists anyway (plan §4) **fixed (P4)** | P4 body CSS |
| 18 | Board on imported emails | Board grid shown | `include_board_footer: false` on the imported email, so no board in the email or the web view | board | P2's importer set the flag false for every legacy email; the legacy template always shows the board. Set the flag true on import (or when sending a copy in P7); a data/importer decision for Peter | P5 board |
| 19 | Board rows | 7 people: the 2027 cohort in office on the send date, titled "Board Member", officers first when any | 22 rows from `hoa_board_members` with `status` published and an active member: no as-of-date filter, no cohort rule, duplicate people (the same person on several rows), `sort` order | board | Port `boardAsOf` (as-of send date, newest cohort wins, dedupe, officers first) into the board loader used by `test.post.ts`, `send.post.ts`, `preview.post.ts` and `view/[id].get.ts`; each currently has its own copy of the query — **fixed (P5)** | P5 board |
| 20 | Board layout (email) | Two columns at 600, one at 375; icon + uppercase name (10px, ls 2.5px) + title (7px) | One table row with one cell per person: 1099px wide at both widths, names break letter by letter, no icons, titles raw (`vice_president`, `director`) | board | Board table in the footer partial (`email-partials.ts` / `_footer.mjml`): wrap in rows of 2 (1 at 375), draw the icon, pass the title through `formatTitle` — **fixed (P5)** | P5 board |
| 21 | Board heading | None in the email | "BOARD OF DIRECTORS" heading (12px) above the list | accepted | Fine as is; legacy web page also has a heading | — |
| 22 | Footer link and phone | "1033LENOX.COM" and "786.395.3049" (10px/700, spaced), side by side at 600 | Address line, then a link that falls back to the app org page (`homepage_url` null), no phone (`email_footer_text` and org `phone` null) | settings | Set `block_settings.homepage_url` (1033's site) and `email_footer_text` (phone line) on the 1033 org | fixed (P6) |
| 23 | © line | "© 2026 LENOX PLAZA ASSOCIATION INC." (8px) | "© 2026 1033 Lenox Condominium Association, Inc.. All rights reserved.": legal name differs, and a double period | settings | Name comes from `hoa_organizations.legal_name` (P6 to decide whether to change it). The double period is a general bug in the footer copy (`_footer.mjml`: legal name already ends in a period) Double period **fixed (P4)**. | P6 settings; double period D3/structure |
| 24 | Building photo | 250×99 photo, centred, linked to the site | None (`block_settings.footer_image` null) | settings | Upload the photo and set `footer_image` on the 1033 org | fixed (P6) |
| 25 | Header line | Hidden "Official Communication of …" (not visible) | None (`header_text` null) | accepted | Not visible in legacy either; set only if Peter wants it | — |
| 26 | Colours | Greys (#414141 bar, #333 text) | Header/footer bands #454545 (primary), pill #c9a96e (accent) | structure | Classic layout: #414141 bar, #333 text, lightgrey rules, no bands **fixed (P10)** | P10 |
| 27 | Compliance footer | None in the template (SendGrid adds its own) | Unsubscribe, Preferences, address, reason line | accepted | Required by the class rules | — |
| 28 | Composer preview | — | Same chrome as the send; only `forPreview` (no document wrapper, no `[TEST]`) | accepted | No separate gaps | — |
| | **View in Browser page (HOA Connect) vs the legacy web page** | | | | | |
| 29 | Greeting | "Hello Lenox Residents," shown | Not shown at all | structure | `buildWebViewHtml` never prints the greeting; print it, using the rule decided for row 7 **fixed (P4)** | D3/structure |
| 30 | Title, subtitle, logo | Proxima Nova 20px/600 and 12px/900 uppercase, logo 175×74 in a plain page, grey top bar | Playfair Display 20px/700 and 14px/700 uppercase in the org primary, logo 150px, tinted rule; no top bar | accepted | Theme "classic" fonts and primary; D1 | — |
| 31 | Body type and links | Proxima 15px/600 #121C26, p gaps ~30px, li 6px apart, indent 28; links #00BFFF plain, long URLs overflow the column (page 934px wide at both widths) | Mulish 13px/400 #666 (greyer, smaller than the email), p padding 10, li 8, indent 24; links #3b82f6 underlined and wrapped, no overflow | body CSS | Web view body styles: align body size/colour with the email's (16px #374151) and use one link colour rule; the overflow is already fixed **fixed (P4)** | P4 body CSS |
| 32 | Board and footer on the page | Board list (1 column, heading), site link, ©, building photo | Board off (see row 18); by code 2 columns without icon or heading; footer "1033 LENOX" + link + ©, no photo | board | The web view's own board markup in `buildWebViewHtml` needs the same icon/heading/rule as the email (not rendered: the flag is false) — **fixed (P5)** | P5 board; photo P6 settings |

**Counts:** accepted 12, board 4, body CSS 6, settings 3, structure 7 (total 32).

**Notes for the owners**

- **P4 (body CSS)**: rows 11–15, 17, 31. Both `processHtmlForEmail` (email) and the web view's body styles need the same rhythm; the email body is 16px, the web view body 13px, and neither matches the other.
- **P5 (board)**: rows 18–20, 32. The board is also a layout bug, not only a data rule: with the board on, the email is 1099px wide at 600 and 375. Four endpoints each repeat the board query (`test`, `send`, `preview`, `view/[id]`); fix once. The seed org's repeated names (E4) and 1033's 22 rows are the same cause.
- **P6 (settings)**: rows 22–24 (`homepage_url`, `email_footer_text`, `footer_image`; legal name for ©). Colours and logo are already set; the 1033 theme is "classic" (Mulish/Playfair), not Avenir, and that is accepted.
- **Peter (D3 / structure)**: rows 2, 5, 6, 7, 8, 9, 29. Row 7 (legacy ignores the stored greeting; HOA Connect appends the first name to it), rows 6 and 29 (no title/subtitle in the email, no greeting on the page) and the double commas/periods in rows 8 and 23 are the visible ones; the double punctuation is a small general fix that needs no design call.
- **Not rendered**: the View in Browser page with the board on (needs `include_board_footer` true on the row, a Directus write); the 375px view of the legacy-vs-HOA email side by side was compared from the two screenshot sets, not a pixel diff.
