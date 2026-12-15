# Spec — meeting agendas and minutes

How it works now, from the code (2026-12-15). Why it was built this way is in
[plan-meeting-papers.md](plan-meeting-papers.md). "Paper" is the code's word for an agenda or a set of
minutes; the app only ever says "Agenda" and "Minutes". The Board Room's "minutes"
(`hoa_director_minutes`) are an AI session's record and have nothing to do with these.

## What it is

A meeting has at most two papers: an agenda and minutes. A paper is one ordered list of blocks of
**plain text**, and the same blocks draw the member's page, the PDF and the email. Nothing is stored
or rendered as HTML. When, where, the video link, attendance and quorum belong to the meeting
(`hoa_meetings`) and are never copied onto a paper.

## Data: `hoa_meeting_papers`

One row per meeting and kind (`paper_key` is unique). No member role may read it: every read goes
through a server route that filters on the community.

| Field | |
|---|---|
| `kind` | `agenda` or `minutes` |
| `status` | `draft`, `posted`, or `approved` (minutes only) |
| `blocks` | The working copy. Members are never sent it, or told it exists |
| `posted_blocks` | What members see; null until posted |
| `posted_at`, `posted_by`, `revised_at` | First post, who posted last, last repost |
| `approved_at`, `approved_at_meeting` | Minutes only |
| `pdf_file` | The stored PDF |
| `sent_at`, `sent_count` | The last notice, and how many emails it sent |

`hoa_meetings.quorum` is `met`, `not_met` or null (not recorded). A person records it; the app never
works it out from who attended, because the number is in each community's bylaws.

**The old text fields are a mirror.** Every post rewrites `hoa_meetings.agenda` or `.minutes` as plain
lines, for the reminder email, the assistant and anything else that reads them. A meeting with old
text and no paper opens the editor with that text as blocks, stored only when someone saves.

## Blocks (`core/shared/meetings/paper/blocks.ts`)

| Block | Holds |
|---|---|
| Section | A title |
| Item | Text, children (three levels in all), and optionally a presenter, minutes allotted, a note, and a link to an earlier meeting's minutes |
| Paragraph | Text, line breaks kept |
| Callout | Decisions, Action items, Key figures or a Note; fixed columns |

`normalizeBlocks` is the only way in: it drops unknown fields and refuses a paper over a limit, naming
it (400 blocks, 20,000 characters a paragraph, 50 rows a callout). Nothing is cut silently. Items number
1, 2, 3 **through the whole paper**, across sections; children are a, b, c; then bullets.

## Who may do what

| | |
|---|---|
| Write, save, post, record the quorum | Anyone who works meetings: an admin, or the `meetings` grant |
| Mark minutes approved | An admin or an active board seat (`mayApproveMinutes`). The grant alone is not enough |
| Read a posted paper and its PDF | Anyone the meeting reaches ([spec-meeting-audience.md](spec-meeting-audience.md)); 404 for everyone else |

A minutes read carries `may_approve: true` for someone who may approve, and the pages show the button
from that. A board member who is not an admin cannot open the admin pages, so **Mark approved** is also
on the member's Meetings page, beside the minutes.

## Writing

- `/admin/meetings/[id]/agenda` and `/minutes`, and the same under `/manage`. Both use `useMeetingPaper`
  (load, save, post, the 409, the leave warning).
- The agenda is written at any width. Minutes are written at a desk; on a phone the page is for reading,
  with the quorum, and approving.
- Start an agenda from the standard board agenda, the last meeting of the type, or blank; minutes from the
  agenda (each top-level item becomes a section) or blank.
- Paste (`paste.ts`) turns Word, Google Docs, email or plain text into blocks and shows a preview first.
  A typed motion (`motion.ts`, pattern matching, no AI) is offered as a Decisions row.
- A save sends the `date_updated` it read. If someone saved since, it is a 409 and the page offers both versions.

## Posting (`papers/[kind]/post.post.ts`)

The meeting must be published and the paper must not be empty. In order: freeze `blocks` as
`posted_blocks`; rewrite the mirror; draw and store the PDF; and, when the box is ticked, tell the audience.
A PDF or a send that fails is logged and does not undo the post.

- The confirm names the count from a dry run, and cannot be pressed until the count is in.
- The box starts ticked for a first post, except an agenda whose meeting has passed. It starts unticked
  for a repost, and is not offered when everyone was already told this version.
- Edits after a post stay in `blocks` until **Post changes**. That stamps "Revised", and puts approved
  minutes back to draft, after a warning.

## Approving (`papers/minutes/approve.post.ts`)

Takes a date and, optionally, the meeting that approved them. It sends the posting the approver had on
screen (`seen`); if changes were posted since, it is a 409 and nothing is approved. Approving redraws the
PDF and tells nobody.

## The PDF

`layout.ts` (pure) decides the rows and `meeting-paper-pdf.ts` draws them: Helvetica, Letter, the
community's logo or name, its accent darkened when too pale. Minutes add attendance, the quorum, decisions
at a glance, "DRAFT — NOT YET APPROVED" until approved, and signature lines.

It is stored as a meeting file, so it opens for whoever the meeting reaches. A repost, an approval, a
quorum change or an edit to the meeting **replaces the bytes and keeps the id**, so an emailed
`/files/<id>` link always opens the current version. `GET …/papers/[kind]/pdf` serves it, or draws it when
none is stored; `?draft=1` draws the working copy, for whoever works meetings.

## The notice (`meeting-paper-send.ts`)

- **Who:** the meeting's audience, as the reminder reads it, less each person's own choices and bounced
  addresses. The confirm's count and the send use the same function (`planPaperSend`).
- **Once:** one claim row per person per version in `hoa_reminder_log`, written before sending. The version
  is the content, so the same blocks posted twice tell nobody twice. Without that log nothing is sent.
- **What:** bell, push and email. The agenda email carries the whole agenda; the minutes email carries the
  quorum, decisions at a glance and action items. The PDF is linked, never attached.
- A demo community gets the bell and push, never email. `OUTBOUND_EMAIL_ONLY_TO` on a development machine
  holds mail to anyone not listed, but **the app still counts it as sent**.

## Tests

`tests/shared/meeting-paper-*`, `tests/server/meeting-paper*`, `tests/components/meeting*`. To look at the
emails: `DUMP_PAPER_EMAIL=/some/dir npx vitest run tests/server/meeting-paper-email.test.ts`.
