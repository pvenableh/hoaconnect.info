/**
 * GET /api/org/ideas/:id?orgId=…|slug=… — one idea for the caller
 * (docs/spec-ideas.md, "Routes"): its images, its history
 * (`hoa_idea_events`), the linked decision with its status and the linked
 * project with its status (as the caller may see them), and what the caller
 * may do: `canEdit` (with `editableFields`), `canEditImages`, `canDelete`,
 * `canSupport` / `canWithdraw`, `canReport` (and `reported`: the caller has
 * an open report on it), `canComment`, `canRun`, `canStartProject`, and
 * `nextStatuses` for whoever runs ideas.
 *
 * 404 for an idea of another community, or a hidden one for anyone but its
 * author and whoever runs ideas. On an anonymous idea, a member who is
 * neither receives no author and no actor on the author's history rows
 * (core/shared/ideas/view.ts). One request: the role context, the idea, its
 * images, history, the caller's support, its support count and who commented.
 *
 * Once the linked decision is CLOSED, `idea.decision.outcome` is its outcome
 * sentence, as the decision page shows it (`decisionView`, so the same
 * results rule and the same audience: a member the decision does not reach
 * gets null). That is a second request, made only then: which decision to
 * tally is known once the idea is read.
 */
import {
  canDeleteIdea,
  canEditIdeaImages,
  canReportIdea,
  canStartProject,
  decideSupport,
  decideWithdrawSupport,
  editableIdeaFields,
  hadLedgerOutcome,
} from "#core/shared/ideas/access";
import { refId } from "#core/shared/ideas/records";
import { nextStatuses } from "#core/shared/ideas/status";
import { ideaEventsOut, ideaImagesOut, ideaOut } from "#core/shared/ideas/view";
import {
  countOf,
  ideaCommentersSpec,
  ideaEventsSpec,
  ideaImagesSpec,
  ideaParam,
  ideasOrgId,
  loadIdeaAs,
  myOpenReportSpec,
  mySupportsSpec,
  othersCommentCount,
  supportCountSpec,
} from "#core/server/utils/idea-reads";
import { mayCommentOnIdea } from "#core/server/utils/idea-comments";
import { decisionOutcomeForIdea } from "#core/server/utils/idea-loop";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");

  const { viewer, idea, rows, projectWrite, context } = await loadIdeaAs(event, orgId, ideaId, {
    images: ideaImagesSpec(orgId, ideaId),
    events: ideaEventsSpec(orgId, ideaId),
    mine: mySupportsSpec(orgId, userId, ideaId),
    supports: supportCountSpec(orgId, ideaId),
    commenters: ideaCommentersSpec(orgId, ideaId),
    myReport: myOpenReportSpec(orgId, ideaId, userId),
  });

  const supports = (rows.mine ?? []).length > 0;
  const activity = {
    supportCount: countOf(rows.supports),
    othersComments: othersCommentCount(rows.commenters, refId(idea.user_created)),
    hadOutcome: hadLedgerOutcome(rows.events),
  };
  const editableFields = editableIdeaFields(idea, viewer, activity);
  const out = ideaOut(idea, viewer, { supported: supports, images: rows.images });
  const outcome = out.decision?.status === "closed" ? await decisionOutcomeForIdea(orgId, out.decision.id, context, userId) : null;

  return {
    idea: out.decision ? { ...out, decision: { ...out.decision, outcome } } : out,
    images: ideaImagesOut(rows.images, ideaId),
    history: ideaEventsOut(rows.events, idea, viewer),
    can: {
      canEdit: editableFields.length > 0,
      editableFields,
      canEditImages: canEditIdeaImages(idea, viewer, activity),
      canDelete: canDeleteIdea(idea, viewer, activity),
      canSupport: decideSupport(idea, viewer, supports).ok,
      canWithdraw: decideWithdrawSupport(idea, viewer, supports).ok,
      canReport: canReportIdea(idea, viewer),
      reported: (rows.myReport ?? []).length > 0,
      canComment: mayCommentOnIdea(idea, viewer),
      canRun: viewer.runs,
      canStartProject: canStartProject(idea, viewer, projectWrite),
      nextStatuses: viewer.runs ? nextStatuses(idea.status) : [],
    },
  };
});
