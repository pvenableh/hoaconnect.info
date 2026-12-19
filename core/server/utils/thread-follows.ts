/**
 * The bookkeeping a new published comment does (docs/plan-inbox-and-presence.md
 * §2.2), run from the notification pipeline with the people it already worked
 * out:
 *
 *   1. upsert the record's `hoa_threads` row, titled with its current name
 *   2. give each involved reader without one a `hoa_thread_follows` row
 *   3. one update by filter: every reader's row but the author's, unless muted,
 *      goes unread with the activity stamps
 *   4. the author's own row gets the activity time and `unread: false`
 *
 * Reads: the thread, its follow rows, the record's title, and one reader check
 * (`commentReaders`) over everyone involved and everyone already following.
 * Everything runs on the admin token: both collections are the server's alone.
 */
import { createItem, createItems, readItem, readItems, updateItem, updateItems } from "@directus/sdk";
import { followKey, planFollows, threadKey, threadTitle } from "#core/shared/threads/rules";
import { commentReaders, type CommentAccessRow } from "./comment-access";

const idOf = (v: any): string | null => (v == null || v === "" ? null : typeof v === "string" ? v : v.id ? String(v.id) : null);

export async function recordCommentInThread(input: {
  orgId: string;
  comment: CommentAccessRow & { user_created?: unknown };
  /** Author, mentioned, earlier commenters, the record's submitter and assignee. */
  involved: readonly string[];
  now?: Date;
}): Promise<void> {
  const { orgId, comment } = input;
  const collection = String(comment.target_collection ?? "");
  const targetId = idOf(comment.target_id) ?? "";
  if (!collection || !targetId) return;
  const authorId = idOf(comment.user_created);
  const admin = getTypedDirectus();
  const at = (input.now ?? new Date()).toISOString();
  const key = threadKey(orgId, collection, targetId);

  const title = await admin
    .request(readItem(collection as never, targetId, { fields: ["id", "title"] } as never))
    .then((r: any) => threadTitle(r?.title))
    .catch(() => "Untitled");

  // 1. The thread.
  const found = (await admin.request(
    readItems("hoa_threads" as never, { filter: { thread_key: { _eq: key } }, fields: ["id"], limit: 1 } as never)
  )) as Array<{ id: string }>;
  let threadId = found[0]?.id;
  if (threadId) {
    await admin.request(updateItem("hoa_threads" as never, threadId, { title } as never));
  } else {
    const made = (await admin.request(
      createItem(
        "hoa_threads" as never,
        { thread_key: key, organization: orgId, target_collection: collection, target_id: targetId, title } as never,
        { fields: ["id"] } as never
      )
    )) as { id: string };
    threadId = made.id;
  }

  // 2. Who has a row, and who may read this comment among them and the involved.
  const existing = ((await admin.request(
    readItems("hoa_thread_follows" as never, { filter: { thread: { _eq: threadId } }, fields: ["user", "muted"], limit: -1 } as never)
  )) as Array<{ user: unknown; muted?: boolean | null }>).map((r) => ({ user: idOf(r.user) as string, muted: r.muted }));
  const everyone = [...new Set([...existing.map((e) => e.user), ...input.involved, ...(authorId ? [authorId] : [])])];
  const readers = await commentReaders(orgId, comment, everyone);
  const plan = planFollows({ existing, involved: [...input.involved, ...(authorId ? [authorId] : [])], readers, authorId });

  if (plan.create.length) {
    await admin.request(
      createItems(
        "hoa_thread_follows" as never,
        plan.create.map((user) => ({
          follow_key: followKey(threadId!, user),
          thread: threadId,
          user,
          organization: orgId,
          unread: false,
          muted: false,
        })) as never
      )
    );
  }

  // 3. Everyone else who reads it.
  if (plan.unread.length) {
    await admin.request(
      updateItems(
        "hoa_thread_follows" as never,
        { filter: { thread: { _eq: threadId }, user: { _in: plan.unread } } } as never,
        { unread: true, last_activity_at: at, last_actor: authorId } as never
      )
    );
  }

  // 4. The author's own row.
  if (plan.author) {
    await admin.request(
      updateItems(
        "hoa_thread_follows" as never,
        { filter: { thread: { _eq: threadId }, user: { _eq: plan.author } } } as never,
        { unread: false, last_activity_at: at } as never
      )
    );
  }
}

/**
 * My own row in a record's thread, changed by `patch`. One read for the thread's
 * row (by key) and one write by filter on my follow key. Returns whether a row
 * was there; a person who is not in the thread changes nothing.
 */
export async function setMyThreadRow(input: {
  orgId: string;
  userId: string;
  collection: string;
  targetId: string;
  patch: Record<string, unknown>;
}): Promise<boolean> {
  const admin = getTypedDirectus();
  const found = (await admin.request(
    readItems("hoa_threads" as never, {
      filter: { thread_key: { _eq: threadKey(input.orgId, input.collection, input.targetId) } },
      fields: ["id"],
      limit: 1,
    } as never)
  )) as Array<{ id: string }>;
  const threadId = found[0]?.id;
  if (!threadId) return false;
  const updated = (await admin.request(
    updateItems(
      "hoa_thread_follows" as never,
      { filter: { follow_key: { _eq: followKey(threadId, input.userId) } } } as never,
      input.patch as never,
      { fields: ["id"] } as never
    )
  )) as unknown[];
  return Array.isArray(updated) && updated.length > 0;
}
