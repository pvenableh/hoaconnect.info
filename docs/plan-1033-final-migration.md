# Plan: the final 1033 Lenox migration and legacy shutdown

> Drafted 2026-12-08 on `main` at `2c1d2cd8`. Status: **M1–M3 done 2026-12-08 (local main, not pushed); cutover (M4b) waits on Peter.**
>
> Run by a **conductor session on Opus** that hands each package to a nested session. See §7 before starting.

**Start with:** `You are the conductor for docs/plan-1033-final-migration.md. Read that file, then run M1a and M1b side by side and M1c after them; stop for Peter only where §7 says.`

Closes [plan-1033-legacy-migration.md](plan-1033-legacy-migration.md) (data, done 2026-12-05) and
[plan-1033-finance-migration.md](plan-1033-finance-migration.md) (F2 balances and F3 still open).
Those two moved the community's records. This plan moves what is left, replaces the legacy site,
points the domain at HOA Connect, and turns the legacy system off.

Source: legacy Nuxt site `~/Sites/1033/1033` (serving `www.1033lenox.com` from Vercel) and its
Directus (`1033_DIRECTUS_URL`, 86 collections, 501 files, 786 MB).
Target: HOA Connect, organization `1033-lenox` (`5f00fc6d-467d-4794-b1c0-b08b3088217c`).

## 1. Done means

1. Every legacy collection has a recorded verdict: moved, turned into a report, archived only, or empty.
2. A complete, checksummed archive of the legacy Directus (schema, every row, every file) exists outside it.
3. `1033lenox.com` serves the HOA Connect org; old links that were emailed to residents still land somewhere sensible.
4. No email, webhook or login depends on the legacy system.
5. The legacy Vercel project and Directus are off, and the `1033_DIRECTUS_*` keys are gone from `.env`.

## 2. Where it stands (read live, 2026-12-08)

**Data already in HOA Connect:** units 28, members 89 (62 active, 27 archived; 5 with logins), unit
links, vehicles, pets, spaces, 17 meetings with attendees and files, 25 board terms, 2 presentations,
1 lease, 110 emails with recipients and activity, 2 vendors, 1 project, 5 requests, 11 house rules,
7 governing documents, 3 funds, 7 finance reports.

**Drift since 2026-12-05:** almost none. No legacy collection changed except `email_activity`
(10,345 rows, last write 2026-12-07). So SendGrid's event webhook still posts to the legacy site;
it has to be re-pointed at cutover and the tail copied after.

**Still open on the target:**

| Item | State |
|---|---|
| Finance reports | 7, all still `draft` |
| Fund opening balances | all three 0 with no date (waiting on November statements) |
| Finance F3 verification | not run |
| `hoa_pages` | 0 rows; the legacy site's content pages have no counterpart |
| Custom domain | not connected; `1033lenox.com` still serves the legacy Vercel project |
| Invitations | 0; 57 active members have no login |
| Test data | 2 test accounts and 2 "[TEST]" sends sit in the org |

**Legacy data never moved** (each needs a verdict in §6): vehicle `color` (35) and `state` (1), unit
`mailbox` (3), people `url` (6) and `image` (1), 5 meeting ↔ announcement links, 2 channels with 19
messages and 14 reactions, 2 tasks, 2 notices, 950 transactions, 44 monthly statements, 11 reserve
snapshots, 9 violation reports, 16 payee vendors, `features` (31 images), `renderings` (9),
`newsletters` (1), 11 legacy logins (3 active) with 9 user ↔ unit links.

**Legacy site:** 85 page files, 86 server routes. Roughly:

| Group | Pages | Likely home |
|---|---|---|
| Portal (dashboard, feed, meetings, announcements, requests, projects, tasks, units, documents, channels, account, admin/*) | about 45 | HOA Connect already has each; no port |
| Finance engine (`financials/*`, `my-finances`, 18 admin finance routes) | about 20 | Dropped, by the finance plan's rule |
| Written project pages (`access-control`, `security`, `door-numbers`, `doorbell-cameras`, `elevator-interiors`, `exterior-floor-colors`, `paint-railings`, `storage-lockers`, `volunteer`, `2024-budget-surplus`, `welcome`, `intro`) | 12, about 6,700 lines | `hoa_pages` |
| Public site (`index`, `board-meetings`, `rules-regulations/*`, `corporation`, `parking-garage`) | 7 | Org landing, Meetings, Rules, Governing, Spaces |
| Links residents were emailed (`announcements/email/[url]`, `presentations/[url]`) | 2 patterns | Redirects |
| One-offs (camera streams, Swiftlane event viewer, GA analytics, public polls with 0 rows) | | Dropped unless §6 says otherwise |

## 3. Rules for every package

The eight rules of the legacy plan still hold: never clobber the target, dry run first, idempotent,
no logins created, no email sent, scripts under `scripts/migrate-1033/` on `scripts/lib/migrate-1033.ts`,
each real run appended to `logs/1033-migration-<name>.md`. Changed or added here:

1. **Schema changes are allowed, one at a time.** A script with `--dry-run`; Peter approves each apply.
2. **Legacy is read-only to us until M5.** Every package before that sends it only `GET`s.
3. **Nothing outward without Peter:** DNS, Vercel domains, SendGrid settings, invitations, publishing a
   report or page, deleting anything on either side.
4. **Pages are written content, not ported Vue.** A legacy page becomes `hoa_pages` blocks and
   copied images. Anything a page needs that blocks cannot do is listed, not built.
5. **App code changes stay general.** If the cutover needs a feature (redirects on a custom domain),
   it is built for every community, with tests.

## 4. Phases and packages

Models: **Haiku** for read-only censuses; **Sonnet** for every build package; **Opus** for the
conductor and each review. **Never Fable**: if Opus fails a package twice, the conductor stops and
tells Peter.

| ID | Package | Model | Budget | Done when |
|---|---|---|---|---|
| **M0** | Peter answers §6 | conductor | 20k | §6 reads "Decided" on every row |
| **M1a** | Site census: every legacy page and server route → HOA Connect route, `hoa_pages` page, redirect, or dropped. Lists each written page's sections and images. | Haiku | 100k | Table in `docs/spec-1033-final-migration.md` §1; every file has a row |
| **M1b** | Data census: fresh counts for all 86 collections against the target; every existing phase script run with `--dry`. One verdict per collection. | Haiku | 80k | Spec §2; every dry run reports zero creates or the gap is listed |
| **M1c** | Spec: build order for M2 to M4, block mapping for the 12 pages, how old links redirect on a custom domain (default: a map in `hoa_organizations.domain_config`, no new field), the cutover runbook outline | Sonnet | 120k | Spec committed; open questions each carry a recommendation |
| **M2a** | Full archive: `final-archive.ts` writes the schema snapshot, every collection as JSON (users without passwords or tokens), all 501 files, and a manifest with counts and SHA-256 | Sonnet | 100k | Manifest counts equal live counts; a verify pass re-hashes every file |
| **M2b** | Leftovers, as §6 decides: schema scripts for the new fields (**Peter approves each apply**), then the fill; meeting ↔ announcement links; photos | Sonnet | 120k | Second dry run reports zero creates and zero fills |
| **M2c** | Finance close: board-only transaction listings if decided; opening balances once Peter has the statements (`finance2-funds.ts`); F3 verification | Sonnet | 120k | F3 results written under "Built" in the finance plan |
| **M2d** | Target cleanup: list the test accounts, test sends and anything else not from legacy or real use (**Peter approves the delete**) | Sonnet | 60k | Org holds only legacy and real rows; counts in the run log |
| **M2e** | UI for the new fields: vehicle `color` in the vehicle editor and lists, unit `mailbox` on the unit page and editor | Sonnet | 80k | Both show and save; tests on touched files |
| **M2r** | Review | Opus | 80k | Full suite and typecheck once; spot check of 20 rows against the archive |
| **M3a** | Landing parity: the org's public landing against the legacy home page; `features` and `renderings` images copied to the public folder | Sonnet | 120k | Side-by-side screenshots at 375 and 1440 |
| **M3b, M3c** | The 12 written pages as **draft** `hoa_pages`, six per package, disjoint | Sonnet | 150k each | Each page renders for an admin; image count equals the census |
| **M3d** | Old-link redirects on a custom domain, built per spec, with tests; the 1033 map loaded | Sonnet | 120k | Every legacy path in the census answers 200 or a redirect on a local host override |
| **M3r** | Review and walkthrough | Opus | 80k | Screenshots, light and dark; Peter publishes the pages he wants |
| **M4a** | Cutover runbook `docs/runbook-1033-cutover.md`: each step, who does it, how to check it, how to back out | Sonnet | 80k | Peter has read it; a rehearsal of the script steps ran with `--dry` |
| **M4b** | Cutover, with Peter (§5) | conductor | 60k | `1033lenox.com` serves the org; a test send's events land in HOA Connect |
| **M4c** | After-cutover check: counts, redirects from a list of real emailed links, sign-in, a member's view | Sonnet | 80k | Results under §8 |
| **M5a** | Shutdown, after the soak: last `email_activity` tail, archive refreshed and re-verified, then Peter turns off the legacy Vercel project and Directus | Sonnet | 60k | Legacy URLs answer from HOA Connect or not at all |
| **M5b** | Tidy: remove `1033_DIRECTUS_*` from `.env` and `.env.example`, make the migrate scripts refuse to run, update ROADMAP and the two older plans | Haiku | 40k | `grep 1033_DIRECTUS` finds only docs |
| **M5r** | Final review | Opus | 60k | §1's five lines each checked and written into §8 |

Order: M1, then M2 and M3 side by side (scripts against data; app code and pages), then M4, a soak,
then M5. M2c's opening balances wait on Peter's statements and do not block anything else.
About 2.0M tokens of worker budget in all.

## 5. Cutover (M4b), in order

Peter does every step marked **P**; the conductor checks each one before the next.

1. **P** Legacy Directus roles set read-only (or the site put in maintenance), so nothing new lands there.
2. Final delta: every phase script `--dry`, then real where it reports a create. Archive refreshed.
3. **P** `1033lenox.com` and `www` added to the HOA Connect Vercel project; DNS changed; domain connected and verified in Settings → Custom domain.
4. **P** SendGrid: event webhook pointed at HOA Connect; sender domain checked against the org's email settings.
5. Redirect map live; the emailed-link list walked.
6. ~~Invitations~~: none at cutover (§6 row 9); Peter sends them from Members when he chooses.
7. Back-out: point DNS back and the webhook to legacy. Nothing in the target is destroyed by any step.

## 6. Decisions for Peter

**Decided 2026-12-08 by Peter**, row by row.

| # | Question | Decided |
|---|---|---|
| 1 | Vehicle `color` and `state` | **Add `hoa_vehicles.color`** (free text, one schema apply) and fill the 35 legacy values **cleaned**: title case, obvious abbreviations expanded (BLK → Black, WHIT → White). `state` (one "FL" on a plate-less Volvo) archive only. |
| 2 | Unit `mailbox`, people `url` and `image` | **Add `hoa_units.mailbox`** (schema apply) and fill 202 → 2, 304 → 2, 314 → 12. The one people image is Peter's own photo: set it as his `directus_users.avatar` only if that is empty. The 6 `url` slugs: archive only (nothing links to them). |
| 3 | Channels, messages, reactions, tasks, notices | Archive only |
| 4 | Transaction detail | **Yes**: two board-only PDF listings (2025, 2026 Jan–May) as draft financial reports |
| 5 | 2023 reserve snapshots and the 9 violation reports | Archive only |
| 6 | The 12 written pages | All 12, as drafts; Peter publishes |
| 7 | Camera streams, Swiftlane viewer, GA dashboard | The live camera streams (`server/api/camera/*`) **dropped**. The `doorbell-cameras` page is a vote, not a feature: it migrates like the other vote pages (Peter, 2026-12-08; M3c built it). Swiftlane: **already built** in HOA Connect (Connections, `core/server/connections/swiftlane.ts`; 1033's connection active since 2026-12-05), so the legacy viewer maps to Security, no port. GA and a user activity report for org admins: **a future platform feature**, entered in ROADMAP, not built here. |
| 8 | Where the archive lives | `~/Sites/1033/archive-<date>/`, never in git; Peter copies it to his backups |
| 9 | Who is invited at cutover | **No one.** Peter sends invitations himself from Members; §5 step 6 is dropped |
| 10 | Test accounts and test sends | **Keep** the two test accounts (Oscar, Obie). Delete only the two "[TEST]" sends, on Peter's OK in M2d |
| 11 | Soak before shutdown | 30 days read-only, then M5 |
| 12 | The legacy git repo | Kept, archived on GitHub; not deleted |

Only Peter can supply: the November 2026 bank statements (three balances and a date), and the DNS,
Vercel and SendGrid steps in §5.

## 7. How the conductor runs it

Same conventions as [plan-calm-shell.md](plan-calm-shell.md) §7 and [plan-funds-and-ar.md](plan-funds-and-ar.md) §8. In short:

- The conductor runs on **Opus** and writes no code. It reads this file, the spec, run-log entries and `git diff --stat`, and opens a file only to settle a question.
- One package, one fresh nested session on the model in §4, never a fork of the conductor. A worker sends searches to Explore subagents and reads only what its brief names.
- A worker reports in ten lines: what changed, the check it ran and its result, what is left. At 80% of budget it commits and stops.
- A report is a claim. For data packages the conductor re-reads the counts itself with one `GET` per collection.
- Checks sized to the change: per package, lint and tests on touched files. The full suite and typecheck run once, in each review.
- **Run to the end without asking between packages.** Stop only for: a schema or permission apply, a delete, a publish, a send, a step marked **P** in §5, an open row in §6, or Opus failing a package twice.
- While stopped for Peter, keep running every package that does not depend on the answer.
- Commit to local `main`. Never push. `logs/` is gitignored; the archive never enters the repo.
- One writer per set of files. M2 packages each own one script file; M3b and M3c own disjoint pages; M3d is the only package that edits app code outside pages.

**Brief template**

```text
You are running package <ID> of docs/plan-1033-final-migration.md in the HOA Connect repo. Model: <Haiku | Sonnet | Opus>.
Budget: <N>k tokens. Read docs/spec-1033-final-migration.md section <S> and only the files it names.
Do not survey the repo; send any search to an Explore subagent.
Legacy site: ~/Sites/1033/1033 (read only). Legacy Directus: 1033_DIRECTUS_URL, GET only.
Done means: <the package's done-when line>.
Constraints: --dry first and read its output; never overwrite a target row; send no email; no schema apply, delete or publish without Peter; never edit app/components/ui.
Finish with a ten-line report and a local commit. Do not push.
```

## 8. Run log

**M1a site census (Haiku), `993f6f9c`.** 162 rows (86 pages, 76 routes), every legacy file covered
(conductor re-checked by path). The 12 written pages listed with sections and image ids.

**M1b data census (Haiku), `4362c74c`.** Every collection has a verdict; every phase script dry-run.
Creates found: PCCM56 would be recreated (deleted 2026-12-05) and phases 6 and 7 would both write the
same new activity event. Its "403 on legacy users and files" was wrong (the token reads `/users` and
`/files`); corrected in spec §3.

**M1c spec (Sonnet), `38a621d5`.** Build order, file ownership, color map, page blocks, the redirect
design (including `admin.1033lenox.com/assets/<id>` for images in sent emails), runbook outline.
Conductor took all nine recommendations in spec §7; question 3 became M2e.

**M2a archive (Sonnet), `5d050a00`.** `~/Sites/1033/archive-2026-12-08/`, 949 MB, outside git: 86
collections, 501 files, schema, users without secrets. `--verify` passed on every collection and file
(conductor re-read the manifest: 86 collections, 501 files). Peter still copies it to his backups.

**M2c finance close (Sonnet), `8b06fe14`.** Transaction listings 2025 (669 entries) and 2026 Jan–May
(244) uploaded as draft, board-only reports; second `--dry` creates nothing. F3: 278 figures across 9
reports re-added from legacy rows, 0 wrong; results in the finance plan. Opening balances still wait on
Peter's November statements. Conductor read the org's 9 reports live: all draft, audiences as decided.

**M3b pages A (Sonnet), `25e4cc5f` helper, `0878bde9` pages.** intro (public), welcome, volunteer,
budget-surplus-2024, storage-lockers, security (members), all draft; checked by data (no admin sign-in
on the preview), images 1/3/0/0/8/0 present on target. Visual check moved to M3r.

**M3d redirects (Sonnet), `f0f5a95b` on `claude/1033-redirects-564f90`, not merged.** 191 tests and
lint green on touched files. Dry run: 146 legacy paths mapped; 78 asset ids in sent emails, 61 to copy,
2 gone at legacy, 9 not public (record files; stay refused). Map not written: it waits on the domain
connect at cutover. Merges after M3r.

**Peter, 2026-12-08:** approved both schema applies (`hoa_vehicles.color`, `hoa_units.mailbox`) and
the real phase 7 run (one new activity event). Relayed to M2b.

**M2b leftovers (Sonnet), `4592d33f`; applies by the conductor.** M2b's own permission mode refused
the applies, so the conductor ran them in its session on Peter's approval: `hoa_vehicles.color` and
`hoa_units.mailbox` created (no permission rows needed changing), types `70c6a6cf`. Phase 1 filled 3
mailboxes and 34 colors (one 503 "Under pressure" mid-run; the re-run finished it). Phase 7 wrote the
one new activity event. Phase 12: Peter's user already has an avatar, left as is. Second `--dry` of
phases 1, 6, 7 and 12: zero creates, zero fills. PCCM56 stays deleted.

**M3a landing (Sonnet), `2dc62dfc`.** 28 gallery images and 3 listing links filled where empty, nothing
overwritten. 14 differences from the legacy home and screenshots in `logs/1033-landing/`. The gallery
shows only once Peter adds a Gallery section in the landing builder.

**M3c pages B (Sonnet), `423f5d79`.** paint-railings, door-numbers, doorbell-cameras,
elevator-interiors, exterior-floor-colors, access-control as members-only drafts, 25 images; data
checks passed; second dry run skips all six. All 12 pages now exist as drafts.

**M2d cleanup (Sonnet), `8477f626`, dry run only.** Would delete "[TEST 3]" `4991cc93…` and
"[TEST 4]" `90e0e501…` with 10 recipient and 54 activity rows; nothing else. Waits on Peter.

**M2d delete, by the conductor on Peter's approval (2026-12-08).** "[TEST 3]" and "[TEST 4]" deleted with
10 recipient and 54 activity rows; deleted rows' JSON in `logs/1033-migration-cleanup.md`. The org now
holds 108 emails, the legacy announcement count. Test accounts kept.

**M2e fields UI (Sonnet), `953cf1ed`.** Vehicle color in the admin form, the resident change request and
vehicle labels ("2015 Black Volvo XC70"); unit mailbox on the unit page and editor; routes carry both,
with tests. Touched tests and audits green; not seen in a browser (M3r walk).

**M4a runbook (Sonnet), `51d9aea1`.** `docs/runbook-1033-cutover.md`. Findings: SendGrid already posts
events to HOA Connect, which forwards to legacy; cutover turns that forward off and leaves SendGrid
alone. Adding the domain in Vercel is itself the switch. Keep the SendGrid link-tracking CNAMEs, which
old emails' links go through. Every script step rehearsed with `--dry` / `--verify`. Peter to read it.

**Security note.** An early M2b probe printed the legacy 1033 server token into that session's
transcript (local only). Rotate `1033_DIRECTUS_SERVER_TOKEN` on the legacy Directus, or rely on the
shutdown in M5a; remove the key from `.env` in M5b either way.

**M2r review (Opus).** Pass. Full suite 501 files / 8,594 tests and typecheck green; 20 target rows
match the archive field by field; PCCM56 absent; 108 emails, no "[TEST"; colors follow the map; M2e
correct with no permission widening; archive holds no user secrets. Fix `9c4898e4`: the archive also
strips `users.external_identifier` (all 11 values were null). M2a's secret-stripping test was missing;
sent back to M2a.

**M3r review (Opus).** Pass. Signed in as Peter: 11 of 12 pages render at 375 and 1440 with every image;
`intro` shows a grey cover only while it is a draft (its image is served once published). Unit 202 shows
"Mailbox 2" and "Black Jeep Wrangler". Landing checked signed out: no broken image. Screenshots and
`findings.md` in `logs/1033-m3r/`. Redirects branch: merge (no open redirect, no host spoofing).

**Merge, on Peter's approval (2026-12-08).** `refs/heads/claude/1033-redirects-564f90` merged into local
main at `947ee5b0`; its four test files pass (133 tests); typecheck exit 0 on merged main.

**Not-public email images (runbook step 4 check).** The 13 ids are 8 meeting agendas and minutes from
2023 (`record-meeting`) and 5 vote-page images copied by M3b/M3c (`record-page`: elevator options,
Blink doorbell, storage locker rendering). Conductor's call, by the platform's record-file rule: leave
them private. Old emails' links to the minutes answer "sign in"; the 5 images in old vote emails stop
loading at M5a shutdown, while the pages themselves keep them for members.

Status: M1, M2 and M3 done. Next is Peter: read the runbook, publish pages, then cutover (M4b).

**Peter, 2026-12-08: old email images public.** The 5 vote-page images that old emails embed (elevator
Option 3 A and B, Opt 1 A, Blink doorbell, storage locker rendering) lost their `record-page` mark and
moved to `1033 Lenox › Images`; each now answers 200 anonymously, and pages still show them. Old values
in `logs/1033-migration-public-images.md`. Not public now: 8 (the 2023 meeting agendas and minutes, PDFs).

**Peter, 2026-12-08, after viewing the drafts.** The rebuilt pages carry the text and images but not the
legacy design (serif editorial look, numbered sections, option cards with chips and photos). Decided:
**pages render in the community's site theme, with new general blocks**, as a platform feature. Intro
(covered by the public landing) and security (covered by the Swiftlane integration) drafts deleted with
intro's cover image (`logs/1033-migration-page-deletes.md`); old `/intro` goes to `/`. 10 pages remain.

New packages, before cutover continues:

| ID | Package | Model | Budget | Done when |
|---|---|---|---|---|
| **M3e** | Spec `docs/spec-page-themes.md`: pages in the site theme, the new blocks, how the 10 pages map | Sonnet | 120k | Committed; open questions carry recommendations |
| **M3f** | Build: themed page rendering and the new blocks, with tests | Sonnet | 200k | Kit and tests green; one page renders themed at 375 and 1440 |
| **M3g** | Rework the 10 pages onto the new blocks (update in place, drafts) | Sonnet | 120k | Side-by-side with legacy for every page |
| **M3s** | Review and walkthrough with Peter | Opus | 80k | Peter accepts the pages |

**M3e spec (Sonnet), `e5ae9886`, `cf2fc755`.** `docs/spec-page-themes.md`: themed rendering, blocks
banner / info cards / option cards / compare with a shared section head, the 10-page mapping. Conductor
took all six recommendations (members' pages lose the dock for a dashboard link; votes are closed;
access-control PDFs in a members' document folder; landing blocks later; no counted votes; pages stay
members only).

**M3f build (Sonnet), `c4520f86`..`9b01cafd`.** Every page renders in its community's site theme; the
four blocks with safe links, closed-vote rule, kit section and demo page. Full suite 8,728 and
typecheck green. Step 4 (editor) not built: the editor keeps the new blocks and says they can't be
edited yet. New package **M3h** (Sonnet, 150k) builds it, beside **M3g**.

**M3h editor (Sonnet), `11c1e22a`.** Banner, info card, option card and compare blocks can be added,
edited and saved; tests, lint, audits and typecheck green; walked on the demo page.

**M3g pages rework (Sonnet), `10fd51a9`.** All 10 drafts on the new blocks; normalizer keeps every
block; second `--dry` changes nothing; old blocks logged. Access-control's four PDFs are draft
documents in Documents › Access control (its list is empty until they are published). Side-by-side
screenshots and per-page differences in `logs/1033-pages-rework/`. Seen on every themed page: an
"Unauthorized" toast and a broken header image; sent to M3s (Opus) with the review.

**M3s review (Opus), `08eeda96`.** Pass. The "Unauthorized" pill was Nuxt DevTools on the dev server,
not the app. The broken header image was the signed-in viewer's avatar asking for `?key=small`, a
preset this Directus doesn't have: now `?width=96&height=96&fit=cover` (fixes the landing too). Block
images now load at 1600px, not full size. Members' gate unchanged and tested; links limited to site
paths, http(s), mailto and tel; option-card images served only to who may open the page. All 10 pages
walked signed in at 1440 and 375; differences match M3g's list. Full suite 505 files / 8,736 tests,
typecheck and 29 audits green. Screenshots in `logs/1033-m3s/`. Left: comment and channel avatars use
the same `?key=small`, and `LandingListings` `?key=medium`; feature cards ignore line breaks; the
welcome page's Swiftlane guide link points at www.1033lenox.com (the redirect map covers it after the
switch).

**Peter, 2026-12-08:** the legacy designs and code are too custom to migrate exactly; the 10 pages stay
as drafts in the themed form, and cutover goes on. Image-preset fix `f051fc28` (its own session): every
image request now states its size; only `small` was missing on this Directus.

**Runbook step 4, by the conductor.** `redirects.ts` run for real: 146 paths written to
`domain_config.redirects`, asset host `admin.1033lenox.com`, 57 email images copied (2 gone at legacy);
second `--dry` copies nothing. The 10 draft pages' old paths go to `/1033-lenox` until published.
Found: 29 listed ids are not public: the 8 meeting files and 21 email attachments (19 PDF, 2 Word),
which would answer a bare 403 after M5a. New package **M3i** (Sonnet): attachments open after sign-in;
needed before M5a, not before the switch.

**M3i attachments (Sonnet), `7b0586ee`.** On an asset host, a document id now goes to `/files/<id>` on
the community's domain: signed in, the asset proxy decides; signed out, sign-in and back (the return
accepts only `/files/<uuid>`). An unclaimed file directly in a community's "Email attachments" folder
opens for that community's members. Map rewritten with `documents` (29); the 21 attachments moved out of
Images; second `--dry` moves nothing; 125 redirect tests green. Conductor read the asset-proxy diff.
Needs a deploy before M5a. A real signed-in download is not tried yet (M4c).
