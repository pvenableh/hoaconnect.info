/**
 * POST /api/org/ideas/:id/decision — `{ orgId|slug, kind?: "poll" | "ballot" }`:
 * put an idea to a vote (docs/spec-ideas.md, "Statuses and the loop").
 *
 * Creates a DRAFT decision through the same code as
 * `POST /api/org/polls/create` (decision-create.ts), with no options (the
 * editor adds them):
 *
 *   title        the idea's title
 *   description  the body's first line, or the title
 *   body         the body escaped into paragraphs, through the decisions body
 *                sanitizer (draftFields)
 *   cover        the idea's first photo, COPIED as a decision record file
 *                (idea-loop.ts copyIdeaPhotoAsCover); best-effort
 *
 * then sets the idea's `decision`. The idea's status does not change: a draft
 * is invisible to members, so the idea moves to `voting` when the decision
 * opens (`POST /api/org/polls/:id/open`).
 *
 * Who: whoever runs ideas AND whoever may run decisions (`requirePollManage`,
 * the create route's guard; the same people today, asked separately so the
 * two can never drift apart). Refused: a hidden idea (409 `hidden`: unhide it
 * first, or the decision would show what the board took down), and an idea
 * whose linked decision still exists (409 `already_linked`; deleting a draft
 * clears the link, SET NULL). Answers the new decision's id so the page can
 * open its editor.
 *
 * One read: the role context, the idea and its photos.
 */
import { updateItem, deleteItem } from "@directus/sdk";
import { refId } from "#core/shared/ideas/records";
import { ideaDecisionDraft } from "#core/shared/ideas/loop";
import { createDraftDecision, decisionKindOf } from "#core/server/utils/decision-create";
import { removeDecisionFiles } from "#core/server/utils/decision-files";
import { ideaImagesSpec, ideaParam, ideasOrgId, loadIdeaAs, requireRunsIdeas } from "#core/server/utils/idea-reads";
import { copyIdeaPhotoAsCover, oneLinkAtATime } from "#core/server/utils/idea-loop";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const kind = decisionKindOf(raw?.kind);
  const { viewer, idea, rows, userId } = await loadIdeaAs(event, orgId, ideaId, { images: ideaImagesSpec(orgId, ideaId) });
  requireRunsIdeas(viewer, "Putting an idea to a vote");
  // Answers from the role context's cached standing (access-snapshot.ts).
  await requirePollManage(event, orgId);

  if (idea.is_hidden === true) {
    throw createError({ statusCode: 409, statusMessage: "This idea is hidden. Show it again before putting it to a vote.", data: { reason: "hidden" } });
  }
  // `decision.id` is read expanded: a deleted decision reads as no link.
  const linked = idea.decision && typeof idea.decision === "object" ? refId(idea.decision) : null;
  if (linked) {
    throw createError({ statusCode: 409, statusMessage: "This idea has already been put to a vote.", data: { reason: "already_linked", decisionId: linked } });
  }

  return oneLinkAtATime(ideaId, "decision", async () => {
    const created = await createDraftDecision(orgId, { kind, ...ideaDecisionDraft(idea) }, { options: "none" });
    const first = [...(rows.images ?? [])].sort((a: any, b: any) => (a?.sort ?? 0) - (b?.sort ?? 0))[0];
    const cover = first ? await copyIdeaPhotoAsCover(orgId, userId, created.id, first) : null;

    const directus = getTypedDirectus();
    try {
      await directus.request(updateItem("hoa_ideas" as any, ideaId, { decision: created.id } as any, { fields: ["id"] } as any));
    } catch (e) {
      // An unlinked draft is a decision nobody asked for: take it back.
      console.error("[ideas/decision] link failed; removing the draft:", (e as Error)?.message);
      await directus.request(deleteItem("hoa_polls", created.id)).catch(() => {});
      if (cover) await removeDecisionFiles(orgId, [cover]);
      throw e;
    }
    return { id: created.id, kind: created.kind, status: created.status, ideaId, cover: !!cover };
  });
});
