/**
 * POST /api/org/ideas/:id/project — `{ orgId|slug, projectId? }`: start a
 * project from an idea, or link one (docs/spec-ideas.md, "Statuses and the
 * loop"; Decided 8).
 *
 *   projectId   link an existing project of THIS community (another
 *               community's id is a 404). Whoever runs ideas, on an approved
 *               or done idea (`canLinkProject`).
 *   (none)      create one through the same code as `POST /api/org/projects`
 *               (project-create.ts), authored as the caller: status
 *               `planning`, title and description from the idea,
 *               `member_visible` true. Whoever runs ideas AND has project
 *               write access (`getProjectAccess().canWriteAll`: admin, the
 *               `projects` grant, a `projects` helper), on an approved idea
 *               (`canStartProject`). A `feedback`-only helper links instead.
 *
 * With a passed board approval of an option and no project, the project is
 * started through the board approval's hand-off instead (board-approval-start.ts:
 * the option's draft, budget and files, the `decision` and `board_approval`
 * links and the claim), as the decision page's Start the project does.
 *
 * Then sets the idea's `project`, and its passed board approval's when that
 * has none (a claim: a project the decision page just started wins, and the
 * one made here is taken back). The idea's status does not change: Done is
 * set by hand. Refused: a hidden idea (409 `hidden`), an idea whose linked
 * project still exists (409 `already_linked`; deleting the project clears the
 * link, SET NULL), an idea not yet approved (409 `not_approved`).
 *
 * One read: the role context, the idea and the project to link.
 */
import { deleteItem, updateItem } from "@directus/sdk";
import type { BatchSpec } from "#core/server/utils/directus-graphql";
import { canLinkProject, canStartProject } from "#core/shared/ideas/access";
import { ideaProjectDraft } from "#core/shared/ideas/loop";
import { refId } from "#core/shared/ideas/records";
import { ideaParam, ideasOrgId, loadIdeaAs, requireRunsIdeas, textField } from "#core/server/utils/idea-reads";
import { oneLinkAtATime } from "#core/server/utils/idea-loop";
import { ideaApprovals, ideaApprovalsSpec, updateApprovalIf } from "#core/server/utils/board-approvals";
import { applyDraftEdits, readApprovalHandoff, startApprovalProject } from "#core/server/utils/board-approval-start";
import { createProject } from "#core/server/utils/project-create";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const projectId = textField(raw?.projectId) || null;
  const extra: Record<string, BatchSpec> = { approvals: ideaApprovalsSpec(orgId, ideaId) };
  if (projectId) {
    extra.link_project = { collection: "hoa_projects", filter: { id: { _eq: projectId }, organization: { _eq: orgId } }, fields: ["id", "title", "status"], limit: 1 };
  }
  const { viewer, idea, rows, userId } = await loadIdeaAs(event, orgId, ideaId, extra);
  requireRunsIdeas(viewer, "Starting or linking a project");

  if (idea.is_hidden === true) {
    throw createError({ statusCode: 409, statusMessage: "This idea is hidden. Show it again before linking a project.", data: { reason: "hidden" } });
  }
  // `project.id` is read expanded: a deleted project reads as no link.
  const linked = idea.project && typeof idea.project === "object" ? refId(idea.project) : null;
  if (linked) {
    throw createError({ statusCode: 409, statusMessage: "This idea already has a project.", data: { reason: "already_linked", projectId: linked } });
  }

  const notApproved = (what: string) =>
    createError({ statusCode: 409, statusMessage: `Approve the idea before ${what} a project.`, data: { reason: "not_approved" } });
  const link = (id: string) =>
    getTypedDirectus().request(updateItem("hoa_ideas" as any, ideaId, { project: id } as any, { fields: ["id"] } as any));

  if (projectId) {
    const project = rows.link_project?.[0];
    if (!project) throw createError({ statusCode: 404, statusMessage: "No such project in this community." });
    if (!canLinkProject(idea, viewer)) throw notApproved("linking");
    return oneLinkAtATime(ideaId, "project", async () => {
      await link(String(project.id));
      // A passed board approval with no project takes the linked one, so the
      // decision page does not offer to start a second.
      const approval = (await ideaApprovals(orgId, idea, rows.approvals)).find((a: any) => a.status === "passed" && !a.project?.id);
      if (approval) {
        await updateApprovalIf(orgId, String(approval.id), { project: { _null: true } }, { project: String(project.id) }).catch((e: any) =>
          console.error("[ideas/project] approval not linked:", e?.message ?? e)
        );
      }
      return { ideaId, projectId: String(project.id), created: false };
    });
  }

  // Answers from the role context's cached standing (access-snapshot.ts).
  const access = await getProjectAccess(event, orgId);
  if (!access.canWriteAll) {
    throw createError({
      statusCode: 403,
      statusMessage: "Starting a project needs project access: an administrator, a manager with the projects grant, or a projects helper. You can link a project they start.",
      data: { reason: "project_write" },
    });
  }
  if (!canStartProject(idea, viewer, true)) throw notApproved("starting");

  const approval = (await ideaApprovals(orgId, idea, rows.approvals)).find((a: any) => a.status === "passed" && !a.project?.id);

  return oneLinkAtATime(ideaId, "project", async () => {
    // A passed approval of an option starts the project the way the decision
    // page does: the option's draft, budget and files, and the links.
    if (approval?.option_id) {
      const handoff = await readApprovalHandoff(orgId, approval);
      const { draft, wanted } = applyDraftEdits(handoff.draft, {});
      const started = await startApprovalProject({ orgId, userId: access.userId || userId, approvalId: String(approval.id), handoff, draft, wanted });
      // The hand-off links the idea it read; this makes sure of it.
      await link(started.projectId).catch((e: any) => console.error("[ideas/project] idea not linked:", e?.message ?? e));
      return { ideaId, projectId: started.projectId, created: true, files: started.files };
    }
    const created: any = await createProject(orgId, ideaProjectDraft(idea), access.userId || userId);
    const id = String(created?.id ?? "");
    if (!id) throw createError({ statusCode: 502, statusMessage: "Couldn't create the project. Try again." });
    try {
      await link(id);
      if (approval) {
        // Claimed only while it has no project: the decision page's Start the
        // project may have just made one, and then this one is taken back.
        if (!(await updateApprovalIf(orgId, String(approval.id), { project: { _null: true } }, { project: id }))) {
          throw createError({ statusCode: 409, statusMessage: "This idea's board approval already has a project. Refresh to see it.", data: { reason: "already_linked" } });
        }
        await getTypedDirectus().request(updateItem("hoa_projects" as any, id, { decision: refId(idea.decision), board_approval: approval.id } as any, { fields: ["id"] } as any));
      }
    } catch (e) {
      // An unlinked project is one nobody asked for: take it back.
      console.error("[ideas/project] link failed; removing the project:", (e as Error)?.message);
      await getTypedDirectus().request(deleteItem("hoa_projects", id)).catch(() => {});
      throw e;
    }
    return { ideaId, projectId: id, created: true };
  });
});
