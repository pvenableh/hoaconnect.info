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
| Sign approved minutes | The same people as approve, on a plan that includes Forms to sign |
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
at a glance, "DRAFT — NOT YET APPROVED" until approved, and Secretary and Date lines to sign on paper. Once the
minutes are signed, "Signed by Jane Smith, Secretary, January 14, 2027" takes the place of those lines.

It is stored as a meeting file, so it opens for whoever the meeting reaches. A repost, an approval, a
quorum change or an edit to the meeting **replaces the bytes and keeps the id**, so an emailed
`/files/<id>` link always opens the current version. `GET …/papers/[kind]/pdf` serves it, or draws it when
none is stored; `?draft=1` draws the working copy, for whoever works meetings.

## Signing the minutes

Approved minutes can be signed with a typed name, the way a form is signed (`org/forms/sign.post.ts`).
No drawn signature and no outside service. Signing is not approving: the board approves, the signer says the
minutes are the true record. The app never says a signature meets a community's bylaws or state law.

**Data:** `hoa_minutes_signatures` (`scripts/create-minutes-signatures.ts`), no role may read it. One row per
signature, kept for good: `signed_name`, `signed_title`, `signed_at`, `signed_by`, `ip`, `user_agent`,
`signed_record` (what was signed) and `content_hash`. `active_key` is the paper's id while the signature stands,
null once withdrawn, and unique, so one set of minutes has at most one standing signature even when two people
sign at once. Withdrawing sets `withdrawn_at` and clears `active_key`; the row stays with what it covered.

**Route:** `POST …/papers/minutes/sign { orgId, signedName, seen }` (`papers/[kind]/sign.post.ts`).
- Who: whoever `mayApproveMinutes` allows, for a meeting visible to them (403 / 404). 402 when the plan lacks
  Forms to sign (`formsGate`). 409 unless the minutes are approved. The name goes through `cleanSignedName`.
- The server sets the time, IP, browser, community and signer. The role is the current board position as
  labelled elsewhere (`formatBoardTitle`: "Secretary"), "Board member" for a seat with no position,
  "Administrator" for someone with no seat (`signerRole`). It is never read from the request.
- `seen` is `sign_seen` from the minutes read: the hash of everything the signer was shown. If anything
  printed changed since (blocks, title, time, place, attendance, quorum, approval) it is a 409 and nothing is signed.
- A second signer is told "Ada Min signed these minutes on January 14, 2027." (the unique index decides). The
  same person again changes nothing and answers `already`. A signature left over from an earlier version is
  withdrawn first. Afterwards the stored PDF is drawn again in place, keeping its file id.

**What is signed** is the facts the minutes PDF prints from this meeting: blocks, title, time, place, video link,
attendance, quorum, and the posted, revised and approved dates. `signedRecord` keeps the facts, **never the app's wording
or date formats**, so a new label or a Node update cannot withdraw a signature. Editor ids and empty fields are left out,
and attendees are in a fixed order. `hashRecord` (`minutes-signature.ts`) is the one place `facts` is hashed. The
community's name and time zone are stored beside them as `context` and not hashed. When the PDF starts printing a new
fact, add it to `signedRecord`; changing the shape of `facts` withdraws every standing signature.

**Withdrawal.** Every write that changes a printed fact ends in a hash comparison, and a signature whose hash
moved is withdrawn; one whose hash did not, stays (a working copy edit, or a meeting saved with the same values).
Nobody is told. The paths:

| Write | Where it is checked |
|---|---|
| Repost of posted or approved minutes | `post.post.ts` (`reconcileSignature`) |
| Approving again | `approve.post.ts` |
| Quorum | `quorum.put.ts` → `refreshPaperPdfs` |
| Meeting edit (title, time, place, video link) | `[id].patch.ts` → `refreshPaperPdfs` |
| Attendees added, changed, removed | `attendees.post/patch`, `attendees/[attendeeId].delete` → `refreshPaperPdfs` |
| A member's name changed by an approved change request | `change-requests.ts` → `recheckSignedMinutes` |

`refreshPaperPdfs` reads the signature and withdraws a stale one before it redraws. **Readers do not trust
writers:** the minutes read, the PDF route and every redraw ask `reconcileSignature`, which returns only a signature
whose hash equals the hash of what the minutes print now. A read alone never writes; the PDF route also withdraws a
stale one and redraws the stored file, and the next sign clears one first. **Left open:** a change made straight to
Directus (a member renamed there) is caught on the next read, so no page,
PDF route or redraw shows it, but the stored file behind an already emailed `/files/<id>` link keeps its old bytes until
the next redraw.

**Showing it.** The minutes read carries `signature { name, title, at, line }` while it stands, for everyone who may
read the minutes; `may_sign` and `sign_seen` for an approver of approved, unsigned minutes; `sign_plan_message` when
the plan lacks it (shown as a line, no button, as Forms to sign shows its upgrade sentence). `signatureLine` makes
the line, in the community's time zone, for the member's page, the minutes page and the PDF. IP and browser are never
returned or printed. **Sign minutes** is beside **Mark approved** on the minutes page and the member's Meetings page; the
sheet (`SignSheet.vue`) asks for the full name, never filled in, and says "You are signing that these minutes are the
true record of the meeting." The minutes page shows the working copy, so it offers signing only when
nothing is unposted. The post confirm and the quorum box say beforehand that a signature will be withdrawn.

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

`tests/shared/meeting-paper-*`, `tests/server/meeting-paper*`, `tests/server/minutes-signing.test.ts`, `tests/components/meeting*`. To look at the
emails: `DUMP_PAPER_EMAIL=/some/dir npx vitest run tests/server/meeting-paper-email.test.ts`.

## The email to members with no account (2026-12-16)

A community can have members who never made a HOA Connect account. The agenda and minutes email reaches them too.

- **Who.** An active member with an email address and no account, when the meeting's audience reaches them
  (`orgAudienceWithoutAccounts`). Left out: a bounced address, anyone who unsubscribed, and an address an account
  holder already has. They are in the confirm's count, are claimed once per posted version like everyone else, and
  get no bell or push. Their footer carries their own unsubscribe link.
- **The buttons** open the posted PDF without signing in, for everyone: `/files/paper/<token>`
  (`meeting-paper-link.ts`), a signed token naming one paper, good for 180 days. "Open the agenda" takes a signed-in
  member to the meetings page instead. Anyone the email is forwarded to can open it, as with an attachment.
- **Checked on every click:** the paper is posted, the meeting is published and is not board-only. Otherwise, and
  once the link runs out, it goes to the file's own address, which asks for sign-in.
- **A board-only meeting** is emailed to account holders only, and its links always ask for sign-in.
- Needs `PAY_LINK_SECRET`. Without it the buttons ask for sign-in, as before.
