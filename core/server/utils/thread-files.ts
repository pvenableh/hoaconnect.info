/**
 * May the caller open a file attached to a comment or a channel message?
 * Exactly when they may read one that carries it.
 *
 * The attachments list is JSON written from the browser, so it names any file
 * at all: a list alone would let anyone post another record's file id and then
 * open that file. `uploaded_by` is the server's (storeAsCaller), so a comment
 * or message counts only when its AUTHOR uploaded the file: it shares what was
 * theirs to share. A library file somebody else uploaded keeps its own rule.
 * That also bounds the read: a filter cannot look inside the JSON, so the
 * uploader's own comments and messages are read and matched here.
 *
 * Who may read a comment is commentReaders' answer; a message, its channel's
 * (searchableChannelIds). Fails closed: an unreadable answer opens nothing.
 */
import { readFiles, readItems } from "@directus/sdk";
import type { H3Event } from "h3";
import { commentReaders, type CommentAccessRow } from "./comment-access";
import { searchableChannelIds } from "./channel-scope";
import { GOVERNING_FILE_PREFIX } from "#core/shared/governing/files";
import { RECORD_FILE_PREFIX } from "#core/shared/records/files";
import { SUPPORT_FILE_PREFIX } from "#core/shared/support/attachments";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : v.id ? String(v.id) : null);

/** The published rows `author` wrote that list any of the files. */
async function carrying(collection: string, author: string, fileIds: readonly string[], fields: string[]): Promise<any[]> {
  const rows = (await getTypedDirectus().request(
    readItems(collection as never, {
      filter: { user_created: { _eq: author }, status: { _eq: "published" }, attachments: { _nnull: true } },
      fields: ["attachments", ...fields],
      limit: -1,
    } as never)
  )) as any[];
  return (rows ?? []).filter((r) => Array.isArray(r.attachments) && r.attachments.some((id: unknown) => fileIds.includes(id as string)));
}

async function mayReadACommentWith(fileId: string, author: string, userId: string, appAdmin: boolean): Promise<boolean> {
  const comments = await carrying("hoa_comments", author, [fileId], [
    "organization", "target_collection", "target_id", "is_internal", "is_hidden", "user_created",
  ]);
  if (appAdmin) return comments.length > 0;
  for (const comment of comments) {
    const orgId = idOf(comment.organization);
    if (orgId && (await commentReaders(orgId, comment as CommentAccessRow, [userId])).includes(userId)) return true;
  }
  return false;
}

/** Which of `author`'s uploads are on a message of theirs the caller may read. */
async function onReadableMessages(fileIds: readonly string[], author: string, userId: string, appAdmin: boolean): Promise<Set<string>> {
  const messages = await carrying("hoa_channel_messages", author, fileIds, ["channel"]);
  const open = new Set<string>();
  for (const channelId of new Set(messages.map((m) => idOf(m.channel)))) {
    if (!channelId) continue;
    // As channels/search answers who reads a community's channels org-wide.
    const readable = await searchableChannelIds({
      userId,
      channelId,
      hasOrgWideAccess: (orgId, mine) =>
        appAdmin || adminFrom({ userId, orgId, mine }, accessRoles()).isAdmin || activeBoardMemberFrom({ userId, orgId, mine }),
    });
    if (!readable.includes(channelId)) continue;
    for (const m of messages) if (idOf(m.channel) === channelId) for (const id of m.attachments) if (fileIds.includes(id)) open.add(id);
  }
  return open;
}

export async function mayOpenThreadFile(event: H3Event, file: { id: string; uploaded_by?: unknown }): Promise<boolean> {
  const author = idOf(file.uploaded_by);
  if (!author) return false;
  try {
    const session = await requireUserSession(event);
    const userId = idOf(session.user);
    if (!userId) return false;
    const appAdmin = isAppAdminSession(session);
    return (
      (await mayReadACommentWith(file.id, author, userId, appAdmin)) ||
      (await onReadableMessages([file.id], author, userId, appAdmin)).has(file.id)
    );
  } catch (e) {
    console.warn("[thread-files] could not decide who may open an attachment; refused", (e as Error).message);
    return false;
  }
}

export interface AttachmentDetails {
  id: string;
  title: string | null;
  filename_download: string | null;
  type: string | null;
  filesize: number | null;
}

/**
 * What a channel shows of its attachments: name, type and size, in the order
 * asked. Directus lists a member only the files at the top of the library, and
 * these sit in a folder below it. The caller's own uploads (a message still
 * being written) and those on a message they may read are described; of any
 * other id nothing is said but the id, and opening it is the asset route's call.
 */
export async function attachmentDetails(event: H3Event, ids: readonly string[]): Promise<AttachmentDetails[]> {
  const session = await requireUserSession(event);
  const userId = idOf(session.user);
  if (!userId || !ids.length) return [];
  const rows = (await getTypedDirectus().request(
    readFiles({
      filter: { id: { _in: [...ids] } },
      fields: ["id", "title", "filename_download", "type", "filesize", "uploaded_by", "description"],
      limit: -1,
    } as never)
  )) as any[];

  const described = new Set<string>();
  const byAuthor = new Map<string, string[]>();
  for (const f of rows) {
    const author = idOf(f.uploaded_by);
    const marked = [GOVERNING_FILE_PREFIX, SUPPORT_FILE_PREFIX, RECORD_FILE_PREFIX].some((p) => String(f.description ?? "").startsWith(p));
    if (!author || marked) continue;
    if (author === userId) described.add(f.id);
    else byAuthor.set(author, [...(byAuthor.get(author) ?? []), f.id]);
  }
  for (const [author, theirs] of byAuthor) {
    for (const id of await onReadableMessages(theirs, author, userId, isAppAdminSession(session))) described.add(id);
  }

  return ids.flatMap((id) => {
    const f = rows.find((r) => r.id === id);
    if (!f) return [];
    if (!described.has(id)) return [{ id, title: null, filename_download: null, type: null, filesize: null }];
    return [{
      id,
      title: f.title ?? null,
      filename_download: f.filename_download ?? null,
      type: f.type ?? null,
      filesize: f.filesize == null ? null : Number(f.filesize),
    }];
  });
}

/**
 * Members upload these, and they are served from the app's own address, where
 * an HTML page would run as the app. Only a PDF or plain text opens in the
 * browser; anything else downloads.
 */
export const opensInBrowser = (type: string | null | undefined): boolean =>
  ["application/pdf", "text/plain"].includes((type ?? "").split(";")[0]!.trim().toLowerCase());
