// GET /api/ai/actions — the assistant's action feed for an org: proposals
// awaiting approval + the executed/rejected history. Org-scoped and gated to
// comms actors. Optional filters: status, and an entity (type+id) to scope to
// one record's actions. (Phase 4 — docs/plan-earnest-parity-upgrade.md.)

import { readItems } from "@directus/sdk";
import { parseActionPreview } from "#core/shared/ai/actions";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { PENDING_LIST_LIMIT, actionFeedSpecs, actionListFilter, actionListLimit, actionListSpec } from "#core/server/utils/ai-action-reads";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  // The feed and the caller's standing as ONE request (ai-action-reads.ts);
  // the gate then answers from the cached standing and refuses before any of
  // these rows is used. A failed batch reads on its own below, as before.
  // With no status asked for, every pending card is listed and the latest of
  // the rest after it: a long history cannot hide a card the count includes.
  const feed = !q.status;
  const specs: Record<string, ReadSpec> = { al_rows: actionListSpec(orgId, q) };
  if (feed) {
    const f = actionFeedSpecs(orgId, q);
    specs.al_rows = f.rows;
    specs.al_pending = f.pending;
  }
  const batched = await batchWithAccessSnapshot(event, orgId, specs).catch(() => null);
  await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "notices", orgId);

  const fields = [
    "id", "action_type", "status", "category", "risk", "outbound",
    "payload", "preview", "result", "error_message", "title",
    "entity_type", "entity_id", "date_created", "date_updated", "conversation",
    { requested_by: ["first_name", "last_name"] },
    { approved_by: ["first_name", "last_name"] },
  ] as any;
  const read = async (filter: Record<string, unknown>, limit: number) =>
    (await getTypedDirectus().request(
      readItems("ai_actions", { filter: filter as any, fields, sort: ["-date_created"], limit })
    )) as any[];

  let rows: any[];
  if (batched) {
    rows = [...(batched.al_pending ?? []), ...(batched.al_rows ?? [])];
  } else if (feed) {
    const pending = await read(actionListFilter(orgId, { ...q, status: "pending" }), PENDING_LIST_LIMIT);
    const rest = await read({ ...actionListFilter(orgId, q), status: { _neq: "pending" } }, actionListLimit(q));
    rows = [...pending, ...rest];
  } else {
    rows = await read(actionListFilter(orgId, q), actionListLimit(q));
  }

  // `preview` is a `text` column, so Directus hands it back as a JSON STRING
  // while `payload` and `result` (real json columns) come back as objects —
  // see parseActionPreview() for what that did to every proposal card. The
  // Board Room's step reader parses through the same function, so the two
  // cannot drift.
  return { actions: rows.map(parseActionPreview) };
});
