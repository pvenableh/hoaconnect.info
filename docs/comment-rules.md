# Who may comment, react and moderate: where each rule lives

> Written 2026-12-15 from the code on `main`; corrected 2026-12-18 for one thread per record
> ([spec-inbox.md](spec-inbox.md)). It describes what the scripts set; the live Directus rules were not read for it
> (`pnpm setup:permissions:audit` does that).

Comments (`hoa_comments`) are the one discussion thread on a record: a project and a request no longer have a
linked channel beside them, and Messages is an inbox of these threads ([spec-inbox.md](spec-inbox.md)). Channels are
left for the board room and direct messages ([channels-schema.md](channels-schema.md)).

Comments and reactions (`hoa_reactions`) point at any record by `target_collection` + `target_id`.
Directus cannot follow that pair to the record, so no Directus rule can say "only people who see this document".
That is why the rules sit in three layers.

## The layers

| Layer | File | Decides | Enforces? |
|---|---|---|---|
| What the screen offers | `core/app/config/commentCapabilities.ts`, read by `CommentThread.vue` and `FeedItem.vue` | Who sees a composer, a reaction button, the internal-note switch | **No.** Layout only |
| The thread's own routes | `core/server/api/org/{meetings,polls,ideas}/[id]/comments.{get,post}.ts` | Everything about those three threads | Yes |
| Directus policies | the scripts below | Every other thread, and all reactions and reports | Yes |

Who is *told* about a comment is a separate rule, `mayReadComment` in `core/server/utils/comment-access.ts`: an
@mention or a notification never reaches someone who could not open the thread. The @ list uses the same rule, and
so does the inbox: `commentReaders` picks who gets or keeps a follow row on the thread and whose row turns unread,
so an internal note reaches staff rows only (`core/server/utils/thread-follows.ts`).

## What the screen offers

| Record | Comment | React | Internal notes |
|---|---|---|---|
| Announcement | member | member | board |
| Document | board | member | board |
| Meeting | board | member | board |
| Decision (`hoa_polls`) | member | member | board |
| Idea | member | member | board |
| Request | participants | participants | board |
| Charge (`payment_requests`) | participants | none | board |
| Project | member | member | board |
| Anything else | board | member | board |

"Participants" are the people on the record, plus the board.

A project has one thread, on both pages: the staff page (`app/pages/[slug]/admin/projects/[id].vue`, the Discussion
tab) and, since 2026-12-19, the resident page (`app/pages/[slug]/projects/[id].vue`). A member reads and posts on a
project shown to members (`member_visible`), the only projects the resident page opens for them; internal notes and
other people's hidden comments stay with whoever works projects (`mayReadComment`). The bell and the inbox open a
project at `/projects/:id`; that page sends whoever may open the staff page on to it, so staff land where they were.
A helper or committee member working projects is a plain member to Directus, so their internal notes go through
`GET`/`POST /api/org/projects/:id/notes`, as a request's do.
Directus needed no change: the member comment rules already cover any record in their communities. Every thread shows **Following / Stop following** in its header once I have a
row in it, and marks itself read when it opens (`POST /api/org/threads/read`).

## Meetings, decisions and ideas: the routes decide

These threads are left out of the HOA Member and Property Manager comment read and create
(`ROUTED_THREAD_CLAUSES`, `scripts/lib/meeting-audience-perms.ts`). HOA Admin keeps its Directus rules on them.

| | May read the thread | May comment | May post an internal note | Rule |
|---|---|---|---|---|
| Meeting | whoever the meeting reaches | an active board seat, or whoever works meetings | the same people | `core/server/utils/meeting-audience.ts` |
| Decision | whoever the decision reaches | an active member, or whoever runs decisions | whoever runs decisions | `core/server/utils/decision-comments.ts` |
| Idea | whoever sees the idea | an active member who sees it, or whoever runs ideas | whoever runs ideas | `core/server/utils/idea-comments.ts` |

In all three: staff of the thread read every comment; anyone else gets no internal notes, and a hidden comment only if
they wrote it. Posting is refused while a person's posting is paused (`requireCanPost`), and the text is cleaned
(`sanitizeRichText`). A record the caller may not see answers 404.

## Every other thread: Directus decides

| | HOA Member | HOA Admin | Property Manager |
|---|---|---|---|
| Read comments | Their communities; not internal, not deleted; hidden only their own | Communities they administer, everything | Communities where they hold the inquiries grant, internal included; not deleted |
| Create | Where they may post (`posts_in`); never internal | Communities they administer | Communities they manage |
| Edit | Their own: body, attachments, mentions, status | Any in their communities, every field (this is how hiding works) | Their own, the same fields as a member |
| Delete the row | Their own | Any in their communities | No |
| Reactions | Read all; add where they may post; remove their own | Read, add, remove any | Read, add; remove their own |
| Reports | File one, read their own | Read, resolve, delete | Nothing beyond the member rule |

The app deletes a comment by setting `status: "deleted"`, not by deleting the row.

Where these are set:

1. `scripts/create-comments-collections.ts`: the first HOA Admin and HOA Member rules.
2. `scripts/create-property-management.ts`: the first Property Manager rules.
3. `scripts/setup-directus-permissions.ts` (`pnpm setup:permissions`) then narrows them, using:
   - `scripts/lib/admin-scope-perms.ts`: which communities each role reaches, and `posts_in` for members;
   - `scripts/lib/meeting-audience-perms.ts`: leaves the three routed threads out;
   - `scripts/lib/shared-write-validations.ts`: one combined create rule, because Directus requires a write to pass
     the rules of *every* policy a person holds.

**After re-running 1 or 2, always run 3.** They write wider rules: any membership rather than `posts_in`, and they do not
leave ideas out.

## Where the screen is stricter than the server

The screen offers document comments to the board only, and request or charge comments to participants only. Directus checks
the community and nothing about the record, so a member calling it directly could comment on any of these, or read
their public comments. Leaving direct Directus writes open was decided on 2026-12-15. Closing one of these
for good means giving that thread its own routes, as meetings, decisions and ideas have.

Reactions are the same: they have no routes, so the React column above is a screen rule everywhere, meetings included.

## Adding comments to a new kind of record

1. Add it to `commentCapabilities`.
2. Add it to `TARGET_FIELDS` and `mayReadComment`. Without this nobody is told about its comments, and nobody gets
   an inbox row for it.
3. Give it a path in `COMMENT_TARGET_PATHS` (`core/shared/notifications/events.ts`), which the bell and the inbox both
   open, and an icon in `RECORD_ICONS` (`core/shared/threads/inbox-view.ts`).
4. If some members may not see the record, give it routes: an entry in `COMMENT_ROUTES` (`useComments.ts`), a clause in
   `ROUTED_THREAD_CLAUSES`, then `pnpm setup:permissions` (a permission change, so ask Peter first).
5. If it can be deleted, delete its comments and their reactions with it, as `polls/[id].delete.ts` does.
