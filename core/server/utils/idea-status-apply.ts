/**
 * What a status change on an idea writes (docs/spec-ideas.md), shared by the
 * status route and a board approval (docs/spec-decision-track.md, "The idea
 * follows"): the history row, the idea, the ledger row for an outcome and the
 * notices. The caller has checked the move (`decideStatusChange`) and read the
 * rows.
 */
import { createItem, updateItem } from "@directus/sdk";
import { buildIdeaOutcomeEntry } from "#core/shared/ledger/entries";
import { ideaLedgerOutcome } from "#core/shared/ideas/status";
import { refId, type IdeaStatus } from "#core/shared/ideas/records";
import { statusChangeNotices } from "#core/shared/ideas/notices";
import type { IdeaRowIn } from "#core/shared/ideas/view";
import { fullName } from "#core/shared/members/display-name";
import { ideaStatusEventId } from "./idea-ids";
import { sendIdeaNotices } from "./idea-notify";
import { IDEA_FIELDS } from "./idea-reads";
import { isDuplicateRow } from "./idea-support";

export async function applyIdeaStatus(input: {
  readonly orgId: string;
  readonly ideaId: string;
  readonly idea: IdeaRowIn & Record<string, any>;
  readonly from: IdeaStatus;
  readonly to: IdeaStatus;
  readonly note: string | null;
  readonly userId: string;
  readonly sessionUser: any;
  readonly organizationName: string | null;
  /** The actor's membership row, for their name in the ledger. */
  readonly me: any;
  readonly supporters: readonly any[];
}) {
  const { orgId, ideaId, idea, from, to, note, userId } = input;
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
    const u = input.sessionUser;
    const entry = buildIdeaOutcomeEntry({
      organizationId: orgId,
      organizationName: input.organizationName,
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
        name: fullName(input.me) || fullName({ first_name: u?.first_name, last_name: u?.last_name }) || u?.email || "A board member",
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
      supporterUserIds: input.supporters.map((s: any) => refId(s.user)),
    }),
    userId
  );

  return { row, ledger: outcome?.eventType ?? null, recorded, recordError, notified };
}
