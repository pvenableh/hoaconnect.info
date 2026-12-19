# Spec: one thread per record, and the inbox (as built)

> Written 2026-12-18 in package F.1 of [plan-inbox-and-presence.md](plan-inbox-and-presence.md), from the code
> after IN.1 to IN.3 and a walk on the Payments Test community. Track PR is [spec-presence.md](spec-presence.md).
> Who may comment is [comment-rules.md](comment-rules.md); what channels are still for is
> [channels-schema.md](channels-schema.md).

## 1. What it is

Discussion lives on the record: every record that takes comments has one thread, its comment thread. Messages is
no longer a channel workspace. It is an inbox: the threads you are part of, newest first, each row opening its
record with the thread in view. The board room and direct messages are still channels, and show as rows in the
same list.

## 2. The thread on a record

- A project page and a request show one thread, their comments. The linked channel and "start a discussion" are
  gone (`EntityChannel.vue`, `CreateChannelModal.vue`, the Communications Channels tab and its page were removed).
  `POST /api/hoa/channels/create` was removed in F.1: nothing called it.
- The resident project page (`app/pages/[slug]/projects/[id].vue`) shows the same project thread (added
  2026-12-19): a member reads and posts on a project shown to members. A project's row and its bell link open
  `/projects/:id`; whoever may open the staff page is sent on to `/admin/projects/:id` with the hash kept. The staff page opens on its Discussion tab
  when the link ends in `#comments`.
- The thread header (`app/components/comments/CommentThread.vue`) shows **Following / Stop following** once I have
  a row in that thread, which is after my first comment or once someone involves me.
- The thread marks itself read (`POST /api/org/threads/read`) when it mounts and when a live comment arrives while
  it is open. That route also answers my `muted`, which the header shows.
- `scripts/archive-linked-channels.ts` archives channels with a `request`, `project` or `vendor` link. It was run as
  a dry run only and found none. The three link columns stay in the schema, unused.

## 3. What the server keeps

Two collections, written only by the server on the admin token.

| Collection | Fields | Notes |
|---|---|---|
| `hoa_threads` | `thread_key` (unique), `organization`, `target_collection`, `target_id`, `title`, `date_updated` | One row per record that has had a comment. `title` is the record's name, restamped on each comment |
| `hoa_thread_follows` | `follow_key` (unique), `thread`, `user`, `organization`, `unread`, `muted`, `mentioned`, `last_activity_at`, `last_actor`, `last_read_at` | One row per person in a thread: the inbox row. `mentioned` (added 2026-12-19, `scripts/add-thread-follow-mentioned.ts`): the newest comment this person may read mentioned them |

Directus has no composite unique key, so each table has one string key the code builds on every write
(`threadKey`, `followKey` in `core/shared/threads/rules.ts`).

Permissions: nobody but the server reads `hoa_threads`. A person may read `id`, `unread`, `muted` on their own
`hoa_thread_follows` rows, for the live badge. Neither collection is in the data export
(`PLATFORM_COLLECTIONS` in `core/shared/export/collections.ts`): both are derived from `hoa_comments`, which travel.

### 3.1 On every new published comment

`recordCommentInThread` (`core/server/utils/thread-follows.ts`), called from the comment branch of the
notification pipeline (`core/server/utils/notification-events.ts`) with the people it already worked out as
involved (author, mentioned, earlier commenters, the record's submitter and assignee):

1. Read the record's title, then find or create the `hoa_threads` row and restamp its title.
2. Read the thread's follow rows; ask `commentReaders` which of them and of the involved may read this comment;
   create rows for involved readers who have none (`planFollows`).
3. Every reader's row but the author's, unless muted, goes `unread: true` with `last_activity_at` and
   `last_actor`: one update by filter for the readers the comment mentions (`mentioned: true`), one for the rest
   (`mentioned: false`). An internal note therefore reaches staff rows only. The mentioned are the notification's
   mention recipients, so a mention reaches only someone who may read it.
4. The author's own row gets `unread: false`, `mentioned: false`, `last_activity_at` and `last_actor` (F.1 added
   `last_actor`, so the row reads "You replied").

Reads: the title, the thread, its follow rows, one reader check. A person who loses access keeps their row as a
title (plan §7 call 4) and gets no new activity on it.

### 3.2 Routes

| Route | Does |
|---|---|
| `GET /api/org/inbox?orgId=` | One read of my follow rows with the thread and last actor nested, newest first, limit 100, muted rows last; then the board room (any channel with no record link) and my direct messages from my channel roster rows. Answers `{ rows, unread }` |
| `POST /api/org/threads/read` | `{ orgId, target_collection, target_id }`: my row to `unread: false`, `mentioned: false`, `last_read_at` now. Answers `{ ok, following, muted }` |
| `POST /api/org/threads/follow` | `{ orgId, target_collection, target_id, muted }`: Stop following / Follow again; muting also clears unread. A muted row never turns unread |
| `GET /api/hoa/channels/dm-people` | The people I may start a direct message with, for New message |

A row's `path` comes from `notificationTargetPath`, the map the bell uses, so a row and a notification open the
same place; the page adds `#comments`.

## 4. The inbox page

- `/[slug]/inbox` (`app/pages/[slug]/inbox.vue`), the `messages` rail app for every role
  (`core/shared/nav/registry.ts`). `/[slug]/admin/channels` with no channel redirects to it
  (`core/app/middleware/inbox-redirect.global.ts`); `/admin/channels/[channel]` still opens the board room and a
  direct message.
- A row (`app/components/inbox/InboxRow.vue`): the record type's icon (a lock for the board room, a person for a
  direct message), the title, one line, the time, an unread dot. How it reads is `core/shared/threads/inbox-view.ts`.
- The line is "Dana replied", "Dana mentioned you" when the newest comment mentioned me and I have not read it
  since, or "You replied" when I wrote last. A later comment that does not mention me turns it back to "replied";
  reading the thread, Mark read and Stop following clear it. A muted row adds "· Not following" and is never marked
  mentioned (the bell still tells me of the mention).
- Filters: All and Unread (Unread counts rows that are unread and not muted). Row menu: Mark read, Stop following /
  Follow again.
- New message (`app/components/inbox/NewMessageSheet.vue`) starts a direct message for the people who may send one
  today; a member without that right does not see the button.
- Empty: "Nothing yet. When someone replies on something you're part of, it shows up here."

## 5. The badge

One number on Messages: unread, unmuted follow rows plus channel unread
(`core/app/composables/useMessagesUnread.ts`). The follow half rides the shared realtime feed as a subscription to
my own unread rows, so it costs no request on load. `useShellBadges` and `useAppBadge` read the one total.

## 6. Walked in F.1 (2026-12-18, Payments Test)

- A member's request: the admin replied, the member's inbox showed "Avery Admin replied" with the Messages badge
  at 1; opening the row went to the request at `#comments` with the thread in view; the badge and the Unread
  count cleared; Stop following showed "Not following"; a second admin reply left the muted row read.
- A project: one Discussion thread on the staff page, Following in its header after the first comment, and a row in
  the admin's inbox.
- Found and fixed: the author's own row read "New reply" (§3.1 step 4).

Not walked: the board room and a direct message from the inbox (the test community has no board room channel and
no direct messages), 390 px and light mode, and the treasurer's inbox with rows (the treasurer seat reaches neither
requests nor projects).
