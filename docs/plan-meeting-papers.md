# Plan — Meeting papers: agendas and minutes, built from blocks, branded as PDF and email

> Drafted 2026-12-15 against `main` at `8e6bf3ea`.
> Status: **done** (MP.0 to MP.8, 2026-12-15). Delivery to a real inbox is the one thing not proven
> (Progress, MP.7). How it works now: [spec-meeting-papers.md](spec-meeting-papers.md). Peter settled the four calls in §11 on 2026-12-15, each as recommended.
> Run by its own conductor, from `main`, one package per commit.

---

## 0. What it is

Each meeting gets two **papers**: an agenda and a set of minutes. A paper is an ordered list of
blocks (a section heading, a line item that can nest, a paragraph, a callout table), not a rich-text
document. The same blocks draw the page a member reads, a branded PDF, and the email that tells
people it is posted. The date, time, place and video link come from the meeting; nobody retypes them.

The sample agenda this was drawn from:

```
Lenox Plaza Association — Board of Directors Meeting
Date · Time · Location / Zoom link            ← all four come from the meeting
1. Call to order
2. Review and approval of past minutes         ← links to the last meeting's minutes
3. Election of officers
4. Reserves presentation                       ← can carry a presenter, minutes allotted, sub-items
5. Adjournment
```

## 1. What is there today

| Thing | Today | Where |
|---|---|---|
| Agenda | One text field, one item per line, drag to reorder | `hoa_meetings.agenda`, `core/shared/meetings/agenda-order.ts`, `MeetingsAdminPage.vue:886` |
| Minutes | One text field, a three-row textarea | `hoa_meetings.minutes`, `MeetingsAdminPage.vue:918` |
| Member view | Agenda as a numbered list, minutes as pre-line text | `MeetingsPage.vue:222` |
| Meeting files | Notice, recording, attachments; follow the meeting's audience | `core/shared/meetings/files.ts`, `meeting-audience.ts` |
| PDF | jsPDF on the server, Helvetica, lazy import. The launch letter already draws the logo and accent | `money-pdf.ts`, `launch-letter.ts` |
| Email | MJML with the org's header, footer and themed or classic layout | `core/server/emails/`, `email-branding.ts` |
| Meeting reminder | Bell, push and email to the meeting's audience, logged | `remind.post.ts`, `remind-now.ts` |
| Board Room "minutes" | An AI session's decision record. A different thing | `hoa_director_minutes` |

**The name clash.** The Board Room's records are called minutes and sit on the meetings hub. They
stay as they are and are not merged. From MP.4 the strip is titled "Board Room records", so
"minutes" means one thing: the minutes of a meeting.

## 2. The blocks

Four kinds. Every block holds plain text; none holds markup.

| Block | Fields | Used for |
|---|---|---|
| **Section** | title | "Old business", "Financial report". Optional; a short agenda has none |
| **Item** | text, children (items, two levels down at most), and optionally: presenter, minutes allotted, a note | The numbered line. Top-level items number 1, 2, 3; children letter a, b, c; then bullets |
| **Paragraph** | text (line breaks kept) | Prose: a discussion summary, a preamble, a pasted passage |
| **Callout** | kind, optional title, rows | A boxed table that stands out from the text. Kinds below |

Callout kinds, each with fixed columns so it is filled in, not designed:

| Kind | Columns | Notes |
|---|---|---|
| **Decisions** | Decision · Moved by · Seconded · Result | Result is one of Passed, Failed, Tabled, with an optional tally "4 to 1". The main minutes callout |
| **Action items** | Action · Owner · Due | Owner is free text or a member picked from the roster |
| **Key figures** | Label · Value | "Reserve balance · $212,400". Works in an agenda too |
| **Note** | one text cell | A boxed paragraph: "Executive session held; no votes taken" |

A paper's blocks are one JSON array on one row, saved whole. Limits: 400 blocks, 20,000 characters
a paragraph, 50 rows a callout, three levels of nesting.

**Why not Tiptap.** Tiptap is in the app, and the email composer keeps it. A paper needs to become a
PDF and an email that look designed, and that is only dependable when the structure is known. Blocks
of plain text also mean nothing stored is ever rendered as HTML, which settles sanitizing outright.

## 3. Writing an agenda

Desk and phone both. An agenda is short; it is written anywhere.

```
Agenda · Board of Directors Meeting                     Draft   [ Preview PDF ]  [ Post… ]
Thu, Jan 14 · 7:00 PM · Clubhouse · Zoom link                              from the meeting

⠿ 1  Call to order
⠿ 2  Review and approval of past minutes              ↗ Minutes of Dec 10
⠿ 3  Election of officers
⠿ 4  Reserves presentation                            Dana K. · 20 min
⠿      a  Study findings
⠿      b  Funding options
⠿ 5  Adjournment

[ + Item ]  [ + Section ]  [ + Paragraph ]  [ + Callout ]
```

- **Enter** adds the next item. **Tab** and **Shift+Tab** nest and un-nest. **Backspace** on an
  empty item removes it. Drag the grip, or Alt+arrows, to reorder (`AppSortable`, as now).
- An item's presenter, minutes and note sit behind one "Details" control, so a plain agenda stays plain.
- **Start from:** the standard board agenda (the five lines above), the last meeting of this type,
  or blank. A new board meeting opens with the standard agenda already there.
- **Paste** a list and each line becomes an item; indents and "a." or "-" marks become nesting (§4).
- "Review and approval of past minutes" links to the most recent earlier meeting's minutes when
  there is one. The link is offered, never forced.
- Allotted minutes add up; the editor shows "55 min planned" and nothing more.

## 4. Writing minutes

Written at a desk (the existing rule, `AppDeskOnly`); read anywhere.

- **Start from the agenda.** Each top-level agenda item becomes a section with its children under
  it, ready for notes. Or start blank.
- **Paste long content.** Paste into the paper and it is sorted into blocks:

  | Pasted | Becomes |
  |---|---|
  | A heading (HTML `h1`–`h4`, or a short line in capitals or ending in a colon) | Section |
  | A list (`ul`, `ol`, or lines starting with a number, letter or bullet; indent sets depth) | Items, nested |
  | A table | Callout, kind Key figures when two columns; otherwise a Note per row, flagged for a look |
  | Anything else, split on blank lines | Paragraphs |

  It reads `text/html` when the clipboard has it (Word, Google Docs, an email) and plain text
  otherwise. Formatting, fonts, colours and images are dropped. The paste lands as a preview,
  "42 blocks from your paste", with Add and Cancel, so a bad paste costs nothing.
- **Callouts** go in from the add row or by selecting a paragraph and choosing "Make this a
  decision". A motion typed as "Motion to approve the 2027 budget, moved by Lee, seconded by Park,
  passed 4-1" is offered as a filled Decisions row (pattern matching, no AI; the offer can be ignored).
- **Decisions at a glance.** The minutes open with every Decisions row gathered into one table.
  It is drawn from the callouts, never typed twice, and it leads the PDF and the email.
- **Attendance** comes from the meeting's attendees: Present, Absent, and whether a quorum was
  recorded. It is not a block and is not retyped.
- **Status:** Draft → Posted → Approved. Minutes are posted as "Draft minutes, not yet approved".
  **Mark approved** records the date and, optionally, the meeting that approved them. The PDF and
  the page carry the word until then.

## 5. Posting

**Post** does four things, in this order, and says so in one confirm:

1. Freezes the blocks as the posted version.
2. Draws the PDF and stores it as a meeting file, marked `record-meeting`, so it follows the
   meeting's audience like every other meeting file.
3. Shows the paper on the member's meeting page.
4. If the box is ticked, tells the meeting's audience (§7).

The confirm names the count: "Post the agenda and email 48 owners?" Sending is a tick box in that
confirm, on by default for an agenda before the meeting, and for minutes.

Editing a posted paper makes a new draft beside it; members keep seeing the posted one until
**Post changes**. Reposting replaces the PDF, stamps "Revised Jan 12", and leaves the send box
unticked. A meeting that is not published cannot have a paper posted.

## 6. The PDF

Letter, portrait, vector text, drawn on the server with jsPDF like every other PDF here.

```
[logo]  Lenox Plaza Association                                              AGENDA
        ─────────────────────────────────────────────── accent rule ───────────────
        Board of Directors Meeting
        Thursday, January 14, 2027 · 7:00 PM
        Clubhouse, 1033 Lenox Ave · Join by video: zoom.us/j/…

        1.  Call to order
        2.  Review and approval of past minutes
        3.  Election of officers
        4.  Reserves presentation                              Dana K. · 20 min
              a.  Study findings
              b.  Funding options
        5.  Adjournment

        Lenox Plaza Association · Posted Jan 7, 2027                    Page 1 of 1
```

- **Brand:** the community's logo and name at the top left, the kind of paper at the top right,
  a rule and callout headers in its accent colour (`accentRgb`, as the launch letter). No logo: the
  name alone. The accent is darkened when it would fail contrast on white.
- **Callouts** are a tinted box with a header row; a Decisions row's result is a word, in bold,
  never colour alone.
- **Minutes** add the attendance block under the header, the decisions-at-a-glance table, a
  "DRAFT — NOT YET APPROVED" line until approved, and signature lines for the secretary at the end
  (a setting, on by default).
- A callout or an item with its children never splits across pages when it fits on one.
- `GET /api/org/meetings/:id/papers/:kind.pdf` serves the stored file to anyone the meeting is
  open to, and draws a fresh draft for someone who can do meetings work.
- Helvetica has no curly quotes or long dashes; `pdfText` already swaps them. An embedded brand
  font is not in this plan (§11).

One drawing function, `drawMeetingPaper(pdf, ctx, paper)`, fed by a pure
`meetingPaperLayout(paper, meeting, attendees)` that returns the rows to draw. The layout is where
the tests are.

## 7. The email

> **Changed 2026-12-15 (Peter: "The original looks better").** The email is a letter for every community, whatever its
> layout setting (`letter: true` in `transactional-email.ts`): the white classic page that stays white in dark mode, the
> recipient's unit, date/time/place as bullets, the numbered agenda, two buttons (the app, the PDF), and "Sincerely"
> with the board in office by name and icon. Replies go to the community's address. The foot has icon links to the
> member pages the community has on (`core/shared/email/quick-links.ts`) and its phone when set; sign-in comes back to them. Minutes carry no video link. Where the text below differs, this note is right.

One new MJML template, `meeting-paper.mjml`, in the org's layout (themed or classic) with its
header line, footer photo and footer text.

- **Subject:** "Agenda: Board of Directors Meeting, Jan 14" or "Minutes: …" ("Draft minutes: …"
  until approved).
- **Body:** when and where, a join link, then the paper itself. An agenda is shown whole. Minutes
  show the decisions at a glance and the action items, then "Read the full minutes".
- **Two buttons:** open it in the app, and the PDF. The PDF is linked, not attached; the link goes
  through the asset proxy, so a forwarded email does not hand a board-only paper to a stranger.
  It is not attached (§11).
- **Who:** the meeting's audience, read by the server exactly as the reminder reads it. Bell and
  push go with it. One send per posted version; the log stops a double click sending twice.
- A demo community sends no email (the existing rule). **1033 Lenox is never emailed**: every walk
  in this plan runs on a demo community.

## 8. Data

One new collection. The schema apply is a stop for Peter (MP.1); `pnpm snapshot:layout` runs after it.

**`hoa_meeting_papers`**

| Field | Type | |
|---|---|---|
| `meeting` | M2O `hoa_meetings` | cascade delete |
| `organization` | M2O | required; every read filters on it |
| `kind` | `agenda` \| `minutes` | unique with `meeting` |
| `status` | `draft` \| `posted` \| `approved` | `approved` is minutes only |
| `blocks` | JSON | the working copy |
| `posted_blocks` | JSON | what members see; null until posted |
| `posted_at`, `posted_by`, `revised_at` | | |
| `approved_at`, `approved_at_meeting` | date, M2O | minutes only |
| `pdf_file` | M2O `directus_files` | the stored PDF |
| `sent_at`, `sent_count` | | the last notification |

Reads go through server routes only; the collection gets no member role permission. A member's read
returns `posted_blocks` and never `blocks`.

**The old text fields stay, as a mirror.** On post, `hoa_meetings.agenda` and `.minutes` are
rewritten with the paper as plain lines. The reminder email, the AI's grounding and anything else
that reads them keep working untouched. A meeting with text and no paper opens the editor with
that text already turned into blocks (lines to items, paragraphs to paragraphs), saved only when
someone saves. No migration script.

**Shared, pure, tested** (`core/shared/meetings/paper/`): `blocks.ts` (the types, `normalizeBlocks`
which enforces the limits and strips anything that is not a known field), `paste.ts`, `numbering.ts`,
`plain-text.ts` (the mirror), `decisions.ts` (the at-a-glance table), `layout.ts` (PDF rows),
`email.ts` (the body's rows).

**Routes** (`core/server/api/org/meetings/[id]/papers/`): `[kind].get`, `[kind].put` (save the
draft, guarded by `date_updated` so two editors do not overwrite each other), `[kind]/post.post`
(`dryRun` returns the count), `[kind]/approve.post`, `[kind].pdf.get`. All behind
`requireMeetingsWork`, except the member read and the PDF, which use `requireVisibleMeeting`.

## 9. Rules

1. A paper stores text. Nothing in it is rendered with `v-html`, in the app, the email or the PDF.
2. What a member sees, the PDF and the email are drawn from the same posted blocks. No second copy
   that can drift, apart from the plain-text mirror, which is rewritten on every post.
3. The meeting owns when and where. A paper never stores them.
4. A paper is as visible as its meeting: same audience, same publish switch.
5. An email names its count before it goes, goes once per posted version, and never goes to 1033.
6. shadcn stays default: the editor is project components that wrap `app/components/ui`.
7. Minutes record what was decided. No transcript, no recording-to-minutes, no AI drafting in this
   plan (§12).

## 10. Packages

Each is one commit to local `main` with its own route-specific checks; the full suite and typecheck
run once at the end.

| | Package | Done when |
|---|---|---|
| **MP.0** | The shared block model: types, `normalizeBlocks`, numbering, plain text, decisions, the converter from the old text fields | Unit tests pass for nesting limits, numbering, the mirror text and the sample agenda above |
| **MP.1** | `hoa_meeting_papers`: the create script, permissions, types, layout snapshot. **Stops for Peter to apply.** The five routes, without post's PDF and email | A draft agenda saves and reloads on a demo community; a member read returns nothing before posting |
| **MP.2** | The agenda editor: `MeetingPaperEditor` with item, section and paragraph blocks, keyboard nesting, drag, start-from choices. Replaces the agenda textarea in the meeting sheet with "Write the agenda", opening a full page at `/admin/meetings/[id]/agenda` | The sample agenda is built by keyboard alone, on desk and on a phone; `check:phone` and the audits pass |
| **MP.3** | The member view: `MeetingPaperView` on `MeetingsPage`, numbered and nested, callouts boxed. Post and Post changes, without PDF or email | A posted agenda shows to the right audience and to nobody else; an edit does not show until reposted |
| **MP.4** | Minutes: the callout block with its four kinds, start from the agenda, paste into blocks with the preview, decisions at a glance, attendance, Draft / Posted / Approved. The Board Room strip is retitled | A two-page pasted set of minutes from Word lands as sections, items and paragraphs; a typed motion is offered as a Decisions row |
| **MP.5** | The PDF: layout, drawing, logo and accent, draft mark, signature lines, stored as a meeting file on post, the PDF route | The sample agenda and a three-page set of minutes are drawn and looked at, with and without a logo, for a pale and a dark accent |
| **MP.6** | The email: the template in both layouts, bell and push, the count in the confirm, the once-per-version guard | Posting on a demo community reaches the dry-run count; the web view and a real inbox are looked at; a second click sends nothing |
| **MP.7** | Walk it as a board member, an owner, a tenant and a board-only audience on a demo community; docs: `docs/spec-meeting-papers.md` and a line in ROADMAP | The walk is written up; full suite and typecheck pass |

MP.2 and MP.5 are the two large ones. MP.5 depends only on MP.0, so it can be built beside MP.2–MP.4.

### Progress

- MP.0, MP.1: on `main` (`2bdf371b`). `hoa_meeting_papers` applied 2026-12-15.
- Two packages re-cut so they can run side by side: **MP.2** also owns the Post / Post changes
  controls in the editor; **MP.3** is the member view alone.
- MP.4 built (branch `claude/mp-4-minutes-f1f82f`): callouts in the editor, the minutes page, `paste.ts`, `motion.ts`, Draft / Posted / Approved. The attendance block lists who was present, absent, excused and by proxy; there is no quorum field to read, so quorum is not shown.
- Reposting approved minutes withdraws the approval. A save over a limit is refused, never cut.

- MP.2 to MP.6: on `main`. Agenda and minutes share one posting path (`useMeetingPaper`), so both
  offer the send choice. An emailed PDF link keeps working: the file is replaced in place.
- **Quorum (added 2026-12-15 on Peter's word):** one optional field, `hoa_meetings.quorum`
  (`met` / `not_met` / not recorded), set beside attendance and shown with it on the page, in the
  PDF and in the email. Recorded by a person, never worked out from who attended: the number that
  makes a quorum is in each community's bylaws. Built as MP.6a, before MP.7.
  Applied 2026-12-15. Built (branch `claude/mp-6a-quorum-f9b2f0`): `PUT /api/org/meetings/:id/quorum` writes only that
  field; wording from `paper/quorum.ts`; a member reads it only for a visible meeting with posted minutes.
- **MP.7, the walk (branch `claude/mp-7-walk-781a3c`).** Walked on the demo community as admin, helper with
  the grant, board member, owner, tenant and manager without the grant, at 1280 and 375, with an
  open and a board-only meeting. The email was looked at rendered from sample papers, in both layouts.
- **MP.7, the send on a community that is not a demo** (`payments-test`, reseeded 2026-12-15 with Peter's
  yes; four people with a login, all on `payments-test.example.com`). **Proven**, for the agenda and the
  minutes: the confirm's count, the people picked, the claim rows and `sent_count` agree (4, or 3 with
  one person's email switched off, who still gets the bell); the same version posted again tells nobody;
  a changed version can be sent again. **Not proven:** delivery. `OUTBOUND_EMAIL_ONLY_TO` was left on and
  held all 14 messages before SendGrid, and the app counted them as sent. Push reached nobody (0 in every
  run), and the send was not tried with a bounced address.
- **MP.8, signing (branch `claude/mp-8-signing-7722cf`).** Walked on Harborview Lofts at 1280 and 375: approved as the
  demo admin; the board member (a director, not an admin) signed from the member's Meetings page and was printed as
  "Director"; the owner saw the name, role and date and no button; the PDF page was read as an image, signed and then with
  the blank Secretary and Date lines back after the quorum changed (same file id); signed again as admin ("Administrator").
  Everything made was removed afterwards, signature rows included. Not walked: the plan refusal (the demo is a free account)
  and a signature withdrawn by a change made straight to Directus (covered by the tests).
- **Found and fixed:** a board member who is not an admin could not reach Mark approved (it is now also
  on the Meetings page); an approval could land on changes the approver had not read (now a 409);
  Post could be pressed before the count was in, and then told nobody; callout colours used theme
  variables that do not exist; long paragraphs were clipped in the editor; the PDF printed "Attendee"
  as a role and left single lines alone on a page; the minutes on a phone left out the quorum.

### Signing the minutes (MP.8, added 2026-12-15 on Peter's word; **done** 2026-12-15, how it works: spec "Signing the minutes")

Typed-name signing of **approved** minutes, in the way forms are signed (`forms/sign.post.ts`): name, time, IP
and browser. No drawn signature and no outside service. Paper signing still works: unsigned minutes keep the
blank lines. It replaces the setting to turn those lines off (§6), which is not being built.

- **Who:** an admin or an active board seat, the approval rule. Their role is printed with the name.
- **Signing is not approving.** The board approves; the signer attests that this is the true record.
- **One standing signature, for one exact version.** It covers everything the minutes PDF prints: the blocks,
  the meeting's title, time and place, attendance, quorum and approval. If any of that changes, the signature is withdrawn,
  kept as a record with what it covered, and the minutes can be signed again. Nobody is notified.
- **Plan:** gated with Forms to sign (`requireFormsPlan`). Signatures already made always show.
- The app never says a signature meets a community's bylaws or state law.
- Table: `hoa_minutes_signatures` (`scripts/create-minutes-signatures.ts`), applied 2026-12-15; no role may read it.

### What differs from this plan

- Quorum is recorded, on the meeting (§4 expected attendance only; added as MP.6a).
- The PDF route is `…/papers/[kind]/pdf`, not `[kind].pdf` (§6): the router cannot tell the two apart.
- A repost replaces the PDF's bytes and keeps its id, so an emailed link keeps working (§5 says "replaces").
- A save over a limit is refused, never cut. Reposting approved minutes withdraws the approval.
- The send is logged per person per version, so someone already told is left out of the next count.
- A demo community is told by bell and push only, so MP.6's "reaches the dry-run count" was checked there
  for those and not for email.
- The signature lines are always drawn while the minutes are unsigned; the setting to turn them off (§6) was not built. Once signed, the typed signature replaces them.

### How it is run

The conductor session writes no feature code: one nested session per package, each in its own
worktree cut from local `main`, merged back by the conductor once its diff and checks are read.
The rules are plan-payments-easy §7. **Models:** Sonnet builds; Opus conducts, reviews, and takes a
package Sonnet has failed; Haiku for doc and mechanical work. No Fable.

## 11. Calls, settled 2026-12-15

All four go as recommended: the name "papers" in code only; the PDF linked, not attached; Helvetica;
posting drafts with the meetings grant, approving by an admin or a board seat only.

1. **The name.** "Papers" is this plan's word for agenda-and-minutes and appears in code and the
   collection name. In the app the words are only ever "Agenda" and "Minutes". Fine, or another word?
2. **PDF in the email: link or attachment?** Recommended: link. It keeps a board-only paper behind
   sign-in and keeps the email small. Attaching is friendlier for owners who print.
3. **PDF type.** Recommended: Helvetica to start, as every PDF here uses, with the brand carried by
   logo, accent and layout. An embedded font (about 100 KB a PDF) is a later package if it reads as plain.
4. **Who may post minutes.** Recommended: anyone with the meetings grant can write and post draft
   minutes; only an admin or a board seat can mark them approved.

## 12. Left out, on purpose

- **AI drafting** of an agenda from open requests, or of minutes from notes or a recording. The
  blocks are a good target for it and it is a natural paid add-on. Its own plan, after this ships.
- **Saved templates per community** beyond "the last meeting of this type".
- **Live meeting mode** (tick items off, time them, vote in the room).
- **Drawn signatures and outside e-signature services.** Typed-name signing of approved minutes was built as MP.8; paper signing still works.
- **Comments on a draft** between board members before posting.
- **Motions as records** that link to polls or votes elsewhere in the app.

---

**Next session starts with:** "Read `docs/plan-meeting-papers.md` and build MP.0, the shared block
model for meeting papers, with its unit tests; then write the `hoa_meeting_papers` create script for
MP.1 and stop for me to apply it."
