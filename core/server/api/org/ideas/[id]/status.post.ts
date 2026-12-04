/**
 * POST /api/org/ideas/:id/status — { orgId|slug, status, note? }: move an idea
 * through review (docs/spec-ideas.md, "Statuses and the loop", "The ledger",
 * "Notifications"; Decided 6 and 9). Whoever runs ideas.
 *
 * The move is checked against the table (`decideStatusChange`): a move to
 * `declined` needs a note, and `voting` by hand needs a linked decision that
 * is open (it is meant to come from the decision opening; the decision's
 * status rides in the idea's read, `decision.status`). Then, in order:
 *
 *   1. the history row (`hoa_idea_events`, actor = the runner). Its id is a
 *      UUIDv5 of the idea, the move and the time the old status was set, so
 *      a second click or a racing tab fails here as a duplicate (409) and
 *      writes nothing more: the ledger row is written once;
 *   2. the idea: `status`, `status_note`, `status_changed_at`;
 *   3. the ledger row when the move is an outcome (`ideaLedgerOutcome`):
 *      idea_approved / idea_declined / idea_done, a reversal carrying the
 *      outcome it replaces, and declined → under_review as
 *      `idea_reconsidered`. Through `writeAuditEntry`, as a decision's close
 *      is; never the author. A failed ledger write does not undo the change;
 *      it is reported (`recorded`, `recordError`);
 *   4. the notices: the author (unless they made the change) and, on voting,
 *      approved, declined and done, the supporters.
 *
 * One read: the role context, the idea, its supporters, the community's name
 * and the caller's name in it (for the ledger's actor).
 */
import { createItem, updateItem } from "@directus/sdk";
import { buildIdeaOutcomeEntry } from "#core/shared/ledger/entries";
import { ideaLedgerOutcome, decideStatusChange, STATUS_REFUSAL_TEXT, type StatusRefusal } from "#core/shared/ideas/status";
import { refId } from "#core/shared/ideas/records";
import { statusChangeNotices } from "#core/shared/ideas/notices";
import { ideaOut } from "#core/shared/ideas/view";
import { fullName } from "#core/shared/members/display-name";
import { ideaStatusEventId } from "#core/server/utils/idea-ids";
import { sendIdeaNotices } from "#core/server/utils/idea-notify";
import { IDEA_FIELDS, ideaParam, ideasOrgId, loadIdeaAs, requireRunsIdeas } from "#core/server/utils/idea-reads";
import { isDuplicateRow } from "#core/server/utils/idea-support";

const REFUSAL_CODE: Record<StatusRefusal, number> = {
  unknown_status: 400,
  unchanged: 409,
  not_allowed: 409,
  note_required: 400,
  note_too_long: 400,
  no_decision: 409,
  decision_not_open: 409,
};

/** The linked decision's status, as the idea's read expands it. */
const decisionStatusOf = (d: unknown): string | null => (d && typeof d === "object" ? ((d as any).status ?? null) : null);

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, {
    supporters: { collection: "hoa_idea_supports", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId } }, fields: ["user"], limit: -1 },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 },
    me: { collection: "hoa_members", filter: { organization: { _eq: orgId }, user: { _eq: userId } }, fields: ["first_name", "last_name"], limit: 1 },
  });
  requireRunsIdeas(viewer, "Moving an idea through review");

  const decision = decideStatusChange({ from: idea.status, to: raw?.status, note: raw?.note, hasDecision: !!refId(idea.decision), decisionStatus: decisionStatusOf(idea.decision), source: "run" });
  if (decision.ok === false) {
    throw createError({ statusCode: REFUSAL_CODE[decision.reason], statusMessage: STATUS_REFUSAL_TEXT[decision.reason], data: { reason: decision.reason } });
  }
  const { from, to, note } = decision;
  const now = new Date().toISOString();
  const directus = getTypedDirectus();

  try {
    await directus.request(
      createItem(
        "hoa_idea_events" as any,
        { id: ideaStatusEventId(ideaId, from, to, idea.status_changed_at ?? idea.date_created), idea: ideaId, organization: orgId, from_status: from, to_status: to, note, actor: userId, at: now } as any,
        { fields: ["id"] } as any
      )
    );
  } catch (e) {
    if (!isDuplicateRow(e)) throw e;
    throw createError({ statusCode: 409, statusMessage: "This idea's status was just changed. Refresh to see where it stands.", data: { reason: "changed" } });
  }

  const patch = { status: to, status_note: note, status_changed_at: now };
  const updated: any = await directus.request(updateItem("hoa_ideas" as any, ideaId, patch as any, { fields: [...IDEA_FIELDS] } as any));
  const row = { ...idea, ...(updated ?? patch) };

  let recorded = false;
  let recordError: string | null = null;
  const outcome = ideaLedgerOutcome(from, to);
  if (outcome) {
    const link = (v: unknown) => (v && typeof v === "object" && (v as any).id ? { id: String((v as any).id), title: String((v as any).title ?? "") } : null);
    const category = idea.category && typeof idea.category === "object" ? ((idea.category as any).label ?? null) : null;
    const u = session.user as any;
    const entry = buildIdeaOutcomeEntry({
      organizationId: orgId,
      organizationName: rows.org?.[0]?.name ?? null,
      idea: {
        ideaId,
        title: String(idea.title ?? ""),
        category,
        supportCount: Number(idea.support_count ?? 0),
        decision: link(idea.decision),
        project: link(idea.project),
      },
      from,
      to,
      note,
      actor: {
        userId,
        name: fullName(rows.me?.[0]) || fullName({ first_name: u?.first_name, last_name: u?.last_name }) || u?.email || "A board member",
        email: u?.email ?? null,
      },
      occurredAt: now,
      previous: { note: idea.status_note, at: idea.status_changed_at },
    });
    if (entry) {
      try {
        await writeAuditEntry(entry);
        recorded = true;
      } catch (e: any) {
        console.error("[ideas/status] ledger write failed:", e);
        recordError = e?.message || "The status changed but could not be recorded in the ledger.";
      }
    }
  }

  const notified = await sendIdeaNotices(
    orgId,
    ideaId,
    statusChangeNotices({
      ideaId,
      title: idea.title,
      to,
      note,
      decisionId: refId(idea.decision),
      actorUserId: userId,
      authorUserId: refId(idea.user_created),
      supporterUserIds: (rows.supporters ?? []).map((s: any) => refId(s.user)),
    }),
    userId
  );

  return { idea: ideaOut(row, viewer), from, to, ledger: outcome?.eventType ?? null, recorded, recordError, notified };
});
