import { directusErrorStatus } from "#core/server/utils/directus-error-status";
// server/api/directus/items.post.ts
/**
 * Generic server API route for Directus items operations
 * Supports both authenticated and public requests
 *
 * Operations: list, get, create, update, delete, aggregate
 */

import { assertMeetingsInCallerCommunities } from "#core/server/utils/caller-library";
import { assertUnchanged } from "#core/server/utils/assert-unchanged";
import { assertFiscalStartFree } from "#core/server/utils/fiscal-start-guard";
import { cleanRichTextWrite } from "#core/server/utils/rich-text-writes";
import { markMeetingFiles } from "#core/server/utils/meeting-files";
import { finishHeldCreate, holdAdminFileFields, setHeldFileFields } from "#core/server/utils/admin-file-writes";
import {
  readItems,
  readItem,
  createItem,
  updateItem,
  deleteItem,
  deleteItems,
  aggregate as directusAggregate,
  type RegularCollections,
} from "@directus/sdk";
import type { Schema } from "#core/types/directus";

/**
 * Execute a Directus operation with automatic token refresh on expiration
 */
async function executeOperation(
  event: any,
  collection: string,
  operation: string,
  id?: string | number | (string | number)[],
  data?: Record<string, any>,
  query?: any,
  retryCount: number = 0
): Promise<any> {
  const session = await getUserSession(event);
  // Single concrete client type: a union of the user/public client shapes breaks
  // the SDK's contextual Schema inference inside request(), collapsing collection
  // names to never. The user client is structurally assignable to the public one.
  let directus: ReturnType<typeof getPublicDirectus>;

  if (session?.user) {
    // User is authenticated, use their token
    directus = await getUserDirectus(event, retryCount > 0);
  } else {
    // No authenticated user, use public client
    directus = getPublicDirectus();
  }

  try {
    switch (operation) {
      case "list":
        return await directus.request(
          readItems(collection as RegularCollections<Schema>, query || {})
        );

      case "get":
        if (!id) throw new Error("ID required for get operation");
        return await directus.request(
          readItem(collection as RegularCollections<Schema>, id as string | number, query || {})
        );

      case "create":
        if (!data) throw new Error("Data required for create operation");
        return await directus.request(
          createItem(collection as RegularCollections<Schema>, data, query)
        );

      case "update":
        if (!id) throw new Error("ID required for update operation");
        if (!data) throw new Error("Data required for update operation");
        return await directus.request(
          updateItem(collection as RegularCollections<Schema>, id as string | number, data, query)
        );

      case "delete":
        if (!id) throw new Error("ID required for delete operation");
        if (Array.isArray(id)) {
          await directus.request(deleteItems(collection as RegularCollections<Schema>, id as string[]));
          return { deleted: id.length };
        } else {
          await directus.request(deleteItem(collection as RegularCollections<Schema>, id as string | number));
          return { deleted: 1 };
        }

      case "aggregate":
        return await directus.request(
          directusAggregate(collection as RegularCollections<Schema>, {
            aggregate: query?.aggregate,
            groupBy: query?.groupBy,
            query: {
              filter: query?.filter,
            },
          })
        );

      default:
        throw new Error(`Unknown operation: ${operation}`);
    }
  } catch (error: any) {
    // Check if this is a token expiration error
    const isTokenExpired =
      error.message?.includes("Token expired") ||
      error.errors?.[0]?.extensions?.code === "TOKEN_EXPIRED" ||
      (error.response?.status === 401 && error.message?.includes("Token"));

    // Retry once with force refresh if token is expired
    if (isTokenExpired && retryCount === 0 && session?.user) {
      return executeOperation(event, collection, operation, id, data, query, retryCount + 1);
    }

    throw error;
  }
}

/** Collections whose rows feed doc/bylaw RAG retrieval. */
const RAG_SOURCE_COLLECTIONS = new Set(["hoa_governance", "hoa_documents", "hoa_financial_reports"]);

/**
 * Re-index a governing-document write into ai_doc_chunks. Awaited by the caller
 * (allSettled, so a failure can never break the save): on Vercel the function
 * is frozen once the response is sent, so a fire-and-forget embed silently
 * never finished and the document never reached the index. No-op unless RAG is
 * configured (VOYAGE_API_KEY present) and the collection is a RAG source.
 */
async function maybeReindexRag(
  collection: string,
  operation: string,
  id: string | number | (string | number)[] | undefined,
  result: any
): Promise<void> {
  if (!isRagConfigured() || !RAG_SOURCE_COLLECTIONS.has(collection)) return;
  const source = collection as "hoa_governance" | "hoa_documents" | "hoa_financial_reports";

  if (operation === "delete") {
    const ids = Array.isArray(id) ? id : id != null ? [id] : [];
    await Promise.allSettled(ids.map((one) => removeItemChunks(source, String(one))));
    return;
  }

  let ids: string[] = [];
  if (operation === "create") ids = result?.id != null ? [String(result.id)] : [];
  else if (operation === "update") ids = Array.isArray(id) ? id.map(String) : id != null ? [String(id)] : [];
  await Promise.allSettled(ids.map((one) => ingestItem(source, one)));
}

/**
 * Directus SDK errors carry the useful detail in `errors[]` — `error.message` is
 * often just the generic "An unexpected error occurred." that Directus returns
 * for a 500. Flatten the upstream messages (plus their extension codes) so a
 * broken permission filter names itself instead of vanishing into a bare 500.
 */
function describeDirectusError(error: any): string | undefined {
  const errors = error?.errors ?? error?.data?.errors ?? error?.response?.errors;
  if (!Array.isArray(errors) || !errors.length) return undefined;
  return errors
    .map((e: any) => {
      const code = e?.extensions?.code;
      const field = e?.extensions?.field;
      const parts = [e?.message ?? "Unknown Directus error"];
      if (code) parts.push(`code=${code}`);
      if (field) parts.push(`field=${field}`);
      return parts.join(" ");
    })
    .join("; ");
}

export default defineEventHandler(async (event) => {
  let collection: string | undefined;
  let operation: string | undefined;

  try {
    const body = await readBody(event);
    collection = body.collection;
    operation = body.operation;
    const { id, query } = body;

    if (!collection || !operation) {
      throw createError({
        statusCode: 400,
        message: "Collection and operation are required",
      });
    }
    const data = cleanRichTextWrite(collection, body.data);

    // The save-time check (docs/plan-inbox-and-presence.md §3.2): an update that
    // sends the `date_updated` it loaded is refused with 409 when the row moved.
    // Without `expect` nothing here runs.
    if (operation === "update" && body.expect && id != null && !Array.isArray(id)) {
      await assertUnchanged(collection, id, body.expect);
    }

    // The fiscal year's first month stays put while past years are shared with owners.
    await assertFiscalStartFree(collection, operation, id, data);

    // Directus cannot check that a new meeting-file link points at the caller's
    // own community's meeting, so the HOA Admin policy no longer allows the
    // create or update at all (scripts/lib/admin-scope-perms.ts); this check
    // stays for when a page writes these links through a rule again.
    if (collection === "hoa_meetings_files" && data && (operation === "create" || operation === "update")) {
      const rows = Array.isArray(data) ? data : [data];
      await assertMeetingsInCallerCommunities(event, rows.filter((r: any) => r && "hoa_meetings_id" in r).map((r: any) => r.hoa_meetings_id));
    }

    // A file field the HOA Admin policy may not write (a new document's file):
    // checked here, left out of the caller's own write, and set with the app's
    // token (core/server/utils/admin-file-writes.ts).
    const held = await holdAdminFileFields(event, collection, operation, id, data);
    let result: any;
    if (!held) {
      result = await executeOperation(event, collection, operation, id, data, query);
    } else if (operation === "create") {
      result = await finishHeldCreate(collection, await executeOperation(event, collection, operation, id, held.data, query), held.files);
    } else {
      if (Object.keys(held.data).length) await executeOperation(event, collection, operation, id, held.data, query);
      result = await setHeldFileFields(collection, id as string | number, held.files);
    }
    // A meeting's notice, recording or attachment follows the meeting's
    // audience, an image too: marked `record-meeting` (meeting-files.ts).
    if (collection === "hoa_meetings" && held) {
      await markMeetingFiles(Object.values(held.files));
    } else if (collection === "hoa_meetings_files" && data && (operation === "create" || operation === "update")) {
      await markMeetingFiles((Array.isArray(data) ? data : [data]).map((r: any) => (typeof r?.directus_files_id === "string" ? r.directus_files_id : r?.directus_files_id?.id)));
    }
    await maybeReindexRag(collection, operation, id, result);
    return result;
  } catch (error: any) {
    // The stale-save answer keeps its who and when for the dialog.
    if (error?.statusCode === 409 && error?.data?.code === "changed") throw error;

    const directusDetail = describeDirectusError(error);

    // Log detailed error info for debugging
    console.error("[/api/directus/items] Error:", {
      message: error.message,
      directusErrors: directusDetail,
      statusCode: error.statusCode,
      statusMessage: error.statusMessage,
      collection,
      operation,
    });

    // Check for auth-related errors
    if (directusErrorStatus(error) === 401 || error.statusMessage?.includes('session')) {
      throw createError({
        statusCode: 401,
        message: error.statusMessage || "Authentication required - please log in again",
      });
    }

    // In dev, hand the upstream Directus message back to the client so a failing
    // widget call is debuggable from the network tab. In prod the response stays
    // generic (the detail is in the server log above).
    const message = error.message || "Failed to perform operation";
    throw createError({
      statusCode: directusErrorStatus(error),
      message:
        import.meta.dev && directusDetail
          ? `${message} [${collection}.${operation}] ${directusDetail}`
          : message,
    });
  }
});
