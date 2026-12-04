/**
 * PATCH /api/org/polls/:id — `{ orgId|slug, …fields }`
 * (docs/spec-decisions.md, "Routes" and "Rich options" › Editing).
 *
 *   draft   every field create takes, but not `kind` (set at create) and not
 *           the options (`PUT /:id/options`)
 *   open    `body`, `description` and a LATER `closes_at`; anything else is
 *           409 `locked`, an earlier or removed deadline 409
 *           `deadline_earlier`. On a ballot a later deadline writes a
 *           `ballot_extended` ledger row (counts never: it is still open).
 *   closed  409: the result is the community's record
 *
 * Who: whoever runs decisions (admin, board, `feedback` grant). The decision
 * and the community's name are read in one request with the role context.
 */
import { updateItem } from "@directus/sdk";
import { decisionViewerOf } from "#core/shared/decisions/access";
import { decisionPatch } from "#core/shared/decisions/editing";
import { kindOf } from "#core/shared/decisions/records";
import { buildBallotExtendedEntry } from "#core/shared/ledger/entries";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { DECISION_FIELDS } from "#core/server/utils/decision-reads";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>;
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: body.orgId, slug: body.slug });
  const now = new Date();

  const { context, rows } = await getRoleContextWith(event, orgId, {
    dec_poll: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: { _eq: orgId } }, fields: [...DECISION_FIELDS], limit: 1 },
    dec_org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 },
  });
  if (!decisionViewerOf(context).runs) {
    throw createError({ statusCode: 403, statusMessage: "Only whoever runs this community's decisions edits one." });
  }
  const poll = rows.dec_poll?.[0];
  if (!poll) throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });

  const checked = decisionPatch(poll, body, now);
  if ("reason" in checked) {
    throw createError({ statusCode: checked.status ?? 400, statusMessage: checked.sentence, data: { reason: checked.reason } });
  }
  const { patch, extended } = checked.value;
  if (Object.keys(patch).length) {
    await getTypedDirectus().request(updateItem("hoa_polls", pollId, patch as any));
  }

  let recorded: boolean | null = null;
  let recordError: string | null = null;
  if (extended && kindOf(poll) === "ballot") {
    const entry = buildBallotExtendedEntry({
      organizationId: orgId,
      organizationName: rows.dec_org?.[0]?.name ?? null,
      ballot: { pollId, title: poll.title ?? "" },
      from: extended.from,
      to: extended.to,
      actor: await ledgerActorFor(orgId, session.user as any),
      occurredAt: now.toISOString(),
    });
    recorded = false;
    if (entry) {
      try {
        await writeAuditEntry(entry);
        recorded = true;
      } catch (e: any) {
        // The deadline moved; the page says the record is missing rather than
        // undoing a change owners may already have been told about.
        console.error("[decisions/patch] ballot_extended not recorded:", e);
        recordError = e?.message || "The deadline moved but could not be recorded in the ledger.";
      }
    }
  }

  return { id: pollId, status: poll.status, updated: Object.keys(patch), extended, recorded, recordError };
});
