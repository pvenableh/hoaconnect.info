/**
 * The server half of the loop from an idea to a Decision and to a Project
 * (docs/spec-ideas.md, "Statuses and the loop"; core/shared/ideas/loop.ts is
 * the pure half): the From-an-idea read that rides in a decision's or a
 * project's batch, the idea's first photo copied as a draft decision's cover,
 * moving the ideas a decision opens to `voting`, and a guard against a double
 * click linking twice.
 */
import { createItem, readAssetArrayBuffer, updateItem } from "@directus/sdk";
import type { ReadSpec } from "./directus-graphql";
import type { RoleContext } from "#core/shared/roles/role-context";
import { decisionViewerOf } from "#core/shared/decisions/access";
import { decisionView } from "#core/shared/decisions/view";
import { DECISION_FIELDS, ELIGIBLE_FIELDS, OPTION_FIELDS } from "./decision-reads";
import { removeDecisionFiles, storeDecisionFile } from "./decision-files";
import { ideaStatusEventId } from "./idea-ids";
import { sendIdeaNotices } from "./idea-notify";
import { isDuplicateRow } from "./idea-support";
import { refId } from "#core/shared/ideas/records";
import { decideStatusChange } from "#core/shared/ideas/status";
import { statusChangeNotices } from "#core/shared/ideas/notices";

// ── A closed decision's outcome ─────────────────────────────────────────────

/**
 * The outcome sentence of a CLOSED decision an idea was put to, as the
 * decision page gives it to this caller (`decisionView`: the decision's
 * audience must reach them, and its results be visible, which they are once
 * closed). Null when it is not closed, not found, or not theirs to see. One
 * request; a failed read answers null (the idea page still loads).
 */
export async function decisionOutcomeForIdea(orgId: string, pollId: string, context: RoleContext, userId: string | null): Promise<string | null> {
  const ofPoll = { poll: { _eq: pollId }, organization: { _eq: orgId } };
  let rows: Record<string, any[]>;
  try {
    rows = await readItemsBatch({
      out_poll: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: { _eq: orgId }, status: { _eq: "closed" } }, fields: [...DECISION_FIELDS], limit: 1 },
      out_options: { collection: "hoa_poll_options", filter: ofPoll, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 },
      out_votes: { collection: "hoa_poll_votes", filter: ofPoll, fields: ["id", "poll", "option_id", "user", "unit"], limit: -1 },
      out_eligible: { collection: "hoa_poll_eligible_units", filter: ofPoll, fields: [...ELIGIBLE_FIELDS], limit: -1 },
    });
  } catch (e: any) {
    console.warn("[ideas] decision outcome not read:", e?.message ?? String(e));
    return null;
  }
  const decision = rows.out_poll?.[0];
  if (!decision) return null;
  const view = decisionView(
    { decision, options: rows.out_options ?? [], votes: rows.out_votes ?? [], eligible: rows.out_eligible ?? [] },
    { viewer: decisionViewerOf(context), userId, memberId: context.membershipId ?? null, links: [], now: new Date() }
  );
  return view?.results.outcome?.sentence ?? null;
}

// ── One link at a time ──────────────────────────────────────────────────────

const linking = new Set<string>();

/**
 * Run `fn` unless the same idea is already being linked in this process: a
 * double click on "Put to a vote" or "Start a project" would otherwise make
 * two decisions or projects, one of them linked to nothing. 409 `changed`.
 */
export async function oneLinkAtATime<T>(ideaId: string, what: "decision" | "project", fn: () => Promise<T>): Promise<T> {
  const key = `${what}:${ideaId}`;
  if (linking.has(key)) {
    throw createError({ statusCode: 409, statusMessage: "This idea is being linked already. Refresh to see it.", data: { reason: "changed" } });
  }
  linking.add(key);
  try {
    return await fn();
  } finally {
    linking.delete(key);
  }
}

// ── The cover ───────────────────────────────────────────────────────────────

/**
 * Copy an idea's photo as a draft decision's cover: its bytes are read with
 * the app's token and stored again as a DECISION record file (Records ›
 * Decisions, `record-decision`, sent by the runner who put the idea to a
 * vote, never its author), so the asset proxy serves it by the decision's
 * See rule and deleting either record never takes the other's file. The
 * photo itself is not re-marked: it stays the idea's.
 *
 * Best-effort: the draft is made either way, so a failure is logged and
 * answers null; a stored copy no decision names is deleted. Answers the
 * copy (id and bytes) so a caller that takes the decision back can delete it.
 */
export async function copyIdeaPhotoAsCover(
  orgId: string,
  userId: string,
  pollId: string,
  image: unknown
): Promise<{ id: string; filesize: number } | null> {
  const file = image && typeof image === "object" ? (image as any).directus_files_id : null;
  const fileId = refId(file);
  if (!fileId) return null;
  let stored: Awaited<ReturnType<typeof storeDecisionFile>> | null = null;
  try {
    const directus = getTypedDirectus();
    const bytes = Buffer.from((await directus.request((readAssetArrayBuffer as any)(fileId))) as ArrayBuffer);
    const ext = String((file as any)?.type ?? "") === "image/png" ? "png" : "jpg";
    stored = await storeDecisionFile(orgId, userId, { name: "file", filename: `cover.${ext}`, type: (file as any)?.type ?? undefined, data: bytes }, "image");
    await directus.request(updateItem("hoa_polls", pollId, { cover_image: stored.id } as any));
    return { id: stored.id, filesize: stored.bytes };
  } catch (e: any) {
    console.warn("[ideas/decision] cover not copied:", e?.message ?? String(e));
    if (stored) await removeDecisionFiles(orgId, [{ id: stored.id, filesize: stored.bytes }]);
    return null;
  }
}

// ── A decision opening ──────────────────────────────────────────────────────

/** The reads `moveIdeasToVoting` needs, keyed to ride in the open route's batch. */
export function openIdeaSpecs(orgId: string, pollId: string): Record<"open_ideas" | "open_idea_supports", ReadSpec> {
  return {
    open_ideas: {
      collection: "hoa_ideas",
      filter: { organization: { _eq: orgId }, decision: { _eq: pollId } },
      fields: ["id", "title", "status", "status_changed_at", "date_created", "user_created"],
      limit: 100,
    },
    open_idea_supports: {
      collection: "hoa_idea_supports",
      filter: { organization: { _eq: orgId }, idea: { decision: { _eq: pollId } } },
      fields: ["idea", "user"],
      limit: -1,
    },
  };
}

/**
 * A decision has opened: every idea linked to it whose status may go to
 * `voting` (submitted, under review) moves there. For each, in order:
 *
 *   1. the history row, actor null (the decision opening), with the id the
 *      status route uses (`ideaStatusEventId` of the idea, the move and when
 *      its old status was set), so a retried open writes it once: a
 *      duplicate means the move was made, and nothing more is written;
 *   2. the idea: `status` voting, no note, `status_changed_at`;
 *   3. the notices: the author and the supporters, linking the decision.
 *
 * No ledger row: `voting` is not an outcome (the decision writes its own on
 * close). Never throws: the decision is open whatever happens here, so a
 * failure is logged and the next idea is tried.
 */
export async function moveIdeasToVoting(
  orgId: string,
  pollId: string,
  rows: Partial<Record<"open_ideas" | "open_idea_supports", any[]>>,
  actorUserId: string | null,
  now = new Date().toISOString()
): Promise<{ moved: string[]; notified: number }> {
  const moved: string[] = [];
  let notified = 0;
  const directus = getTypedDirectus();
  for (const idea of rows.open_ideas ?? []) {
    const ideaId = String(idea?.id ?? "");
    if (!ideaId) continue;
    try {
      const decision = decideStatusChange({ from: idea.status, to: "voting", hasDecision: true, source: "decision_open" });
      if (decision.ok === false) continue;
      const since = idea.status_changed_at ?? idea.date_created;
      try {
        await directus.request(
          createItem(
            "hoa_idea_events" as any,
            { id: ideaStatusEventId(ideaId, decision.from, "voting", since), idea: ideaId, organization: orgId, from_status: decision.from, to_status: "voting", note: null, actor: null, at: now } as any,
            { fields: ["id"] } as any
          )
        );
      } catch (e) {
        if (isDuplicateRow(e)) continue;
        throw e;
      }
      await directus.request(updateItem("hoa_ideas" as any, ideaId, { status: "voting", status_note: null, status_changed_at: now } as any, { fields: ["id"] } as any));
      moved.push(ideaId);
      notified += await sendIdeaNotices(
        orgId,
        ideaId,
        statusChangeNotices({
          ideaId,
          title: idea.title,
          to: "voting",
          note: null,
          decisionId: pollId,
          actorUserId: null,
          authorUserId: refId(idea.user_created),
          supporterUserIds: (rows.open_idea_supports ?? []).filter((s) => refId(s?.idea) === ideaId).map((s) => refId(s?.user)),
        }),
        actorUserId
      );
    } catch (e: any) {
      console.error(`[ideas/open] idea ${ideaId} not moved to voting:`, e?.message ?? String(e));
    }
  }
  return { moved, notified };
}
