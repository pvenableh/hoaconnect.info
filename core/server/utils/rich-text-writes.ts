/**
 * Rich text the browser saves through /api/directus/items, cleaned on its way
 * in (core/shared/rich-text.ts). Screens clean it again when they show it: rows
 * stored before this, or written past this route, are covered there.
 *
 * Only fields an editor fills. Not a meeting's agenda, a project's description
 * or the like: those are plain text, where a stored "&amp;" would show.
 */
import { sanitizeRichText } from "#core/shared/rich-text";

const RICH_FIELDS: Record<string, string> = {
  hoa_comments: "body",
  hoa_channel_messages: "content",
  hoa_requests: "description",
  hoa_announcements: "content",
  hoa_governance: "content",
};

/** `data` (a row, or several) with its collection's rich text cleaned; other writes come back as they are. */
export function cleanRichTextWrite<T>(collection: string, data: T): T {
  const field = Object.hasOwn(RICH_FIELDS, collection) ? RICH_FIELDS[collection]! : null;
  if (!field || !data || typeof data !== "object") return data;
  if (Array.isArray(data)) return data.map((row) => cleanRichTextWrite(collection, row)) as T;
  const value = (data as Record<string, unknown>)[field];
  return typeof value === "string" ? { ...data, [field]: sanitizeRichText(value) } : data;
}
