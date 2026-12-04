/**
 * Creating a DRAFT decision (docs/spec-decisions.md, "Routes"): the one code
 * path `POST /api/org/polls/create` and `POST /api/org/ideas/:id/decision`
 * share. The caller has already decided who may (`requirePollManage`, or
 * whoever runs decisions from the role context); this checks the fields,
 * writes the `hoa_polls` row as a draft in `orgId` (never a community from
 * the body) and its option rows, and takes the decision back if the options
 * cannot be written.
 *
 * `options: "none"` is for a draft whose options the editor adds (an idea put
 * to a vote): no option rows are written, and the open route's preflight
 * refuses to open it until it has enough.
 */
import { createItem, createItems, deleteItem } from "@directus/sdk";
import { decisionOptionId } from "./decision-ids";
import { draftFields, normalizeOptions } from "#core/shared/decisions/editing";
import type { DecisionKind } from "#core/shared/decisions/records";

/** `kind` from a body: poll by default; 400 for anything else. */
export function decisionKindOf(raw: unknown): DecisionKind {
  if (raw != null && raw !== "poll" && raw !== "ballot") {
    throw createError({ statusCode: 400, statusMessage: "A decision is a poll or a ballot.", data: { reason: "kind" } });
  }
  return raw === "ballot" ? "ballot" : "poll";
}

export async function createDraftDecision(
  orgId: string,
  body: Record<string, unknown>,
  opts: { options?: "required" | "none" } = {}
): Promise<{ id: string; kind: DecisionKind; status: "draft" }> {
  const kind = decisionKindOf(body?.kind);
  const fields = draftFields(body, kind, "create");
  if ("reason" in fields) throw createError({ statusCode: 400, statusMessage: fields.sentence, data: { reason: fields.reason } });
  // Options are normalized here rather than trusted: their keys become what
  // every vote row and every ledger tally is written against.
  let options: ReturnType<typeof normalizeOptions> | null = null;
  if (opts.options !== "none") {
    options = normalizeOptions(body?.options);
    if ("reason" in options) throw createError({ statusCode: 400, statusMessage: options.sentence, data: { reason: options.reason } });
  }

  const directus = getTypedDirectus();
  const created = (await directus.request(
    createItem("hoa_polls", {
      ...fields.value,
      kind,
      status: "draft",
      // From the resolved org, never from the body — the only thing standing
      // between a poll and the wrong community is that this line is not
      // `body.organization`.
      organization: orgId,
    } as any)
  )) as any;
  const id = String(created?.id ?? "");
  if (!id) throw createError({ statusCode: 502, statusMessage: "Couldn't create the decision. Try again." });

  if (options && "value" in options && options.value.length) {
    try {
      await directus.request(
        createItems(
          "hoa_poll_options",
          options.value.map((o) => ({ id: decisionOptionId(id, o.key), poll: id, organization: orgId, ...o })) as any
        )
      );
    } catch (e) {
      // A decision with no option rows would have no options and could
      // never gain files; take it back rather than leave it half made.
      await directus.request(deleteItem("hoa_polls", id)).catch(() => {});
      throw e;
    }
  }
  return { id, kind, status: "draft" };
}
