/**
 * GET /api/org/inbox?orgId= — the inbox (docs/plan-inbox-and-presence.md §2.2).
 *
 * My follow rows with their thread nested, newest activity first (muted last,
 * limit 100), then the board room and my direct messages from the channel
 * unread data. Answers `{ rows, unread }`; each row is an `InboxRow`.
 * Reads only my own rows, in this community.
 */
import { readItems } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { computeChannelUnread } from "#core/server/utils/channel-unread";
import { notificationTargetPath } from "#core/shared/notifications/events";
import { actorLabel, inboxUnread, sortInbox, type InboxRow } from "#core/shared/threads/rules";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : v.id ? String(v.id) : null);

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const orgId = requireOrgId(getQuery(event).orgId);
  const admin = getTypedDirectus();

  const follows = (await admin.request(
    readItems("hoa_thread_follows", {
      filter: { user: { _eq: userId }, organization: { _eq: orgId } },
      fields: [
        "id",
        "unread",
        "muted",
        "mentioned",
        "last_activity_at",
        { last_actor: ["id", "first_name", "last_name"] },
        { thread: ["target_collection", "target_id", "title"] },
      ],
      sort: ["-last_activity_at"],
      limit: 100,
    })
  )) as any[];

  const rows: InboxRow[] = follows
    .filter((f) => f.thread && typeof f.thread === "object")
    .map((f) => ({
      id: `follow:${f.id}`,
      kind: "record" as const,
      collection: String(f.thread.target_collection),
      targetId: String(f.thread.target_id),
      title: f.thread.title || "Untitled",
      path: notificationTargetPath(String(f.thread.target_collection), String(f.thread.target_id)),
      actor: f.last_actor && typeof f.last_actor === "object" && f.last_actor.id === userId ? "You" : actorLabel(f.last_actor),
      at: f.last_activity_at ?? null,
      unread: f.unread === true,
      muted: f.muted === true,
      mentioned: f.mentioned === true,
    }));

  // The board room (any channel with no record) and my direct messages, from the same unread numbers the roster uses.
  try {
    const mine = (await admin.request(
      readItems("hoa_channel_members", {
        filter: {
          user: { _eq: userId },
          channel: {
            organization: { _eq: orgId },
            status: { _eq: "published" },
            // Channels without a record are the board room and direct messages;
            // a record's own channel is its thread now.
            request: { _null: true },
            project: { _null: true },
            vendor: { _null: true },
          },
        },
        fields: ["notifications_enabled", { channel: ["id", "name", "slug", "is_dm", "date_updated"] }],
        limit: -1,
      })
    )) as any[];
    if (mine.length) {
      const unread = await computeChannelUnread({ userId });
      for (const m of mine) {
        const ch = m.channel;
        const id = idOf(ch);
        if (!id) continue;
        const u = unread.channels[id];
        rows.push({
          id: `channel:${id}`,
          kind: ch.is_dm ? "dm" : "board",
          collection: null,
          targetId: null,
          title: ch.name,
          path: `/admin/channels/${ch.slug}`,
          actor: null,
          at: ch.date_updated ?? null,
          unread: (u?.count ?? 0) > 0,
          muted: m.notifications_enabled === false,
        });
      }
    }
  } catch (e) {
    console.warn("[inbox] channels unavailable; record threads only", (e as Error).message);
  }

  const sorted = sortInbox(rows);
  return { rows: sorted, unread: inboxUnread(sorted) };
});
