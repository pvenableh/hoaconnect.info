/** The caller of a board approval route, read with their role context in one request. */
import type { H3Event } from "h3";
import type { BatchSpec } from "./directus-graphql";
import { approvalsSpec } from "./board-approvals";
import { approvalViewerOf, canSeeApprovals, type ApprovalViewer } from "#core/shared/track/access";

export async function readApprovalsAs(event: H3Event, orgId: string, extra: Record<string, BatchSpec>) {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { context, rows } = await getRoleContextWith(event, orgId, extra);
  const viewer: ApprovalViewer = approvalViewerOf(context);
  if (!canSeeApprovals(viewer)) {
    throw createError({ statusCode: 403, statusMessage: "Board approvals are for the board and whoever runs decisions, projects or meetings." });
  }
  return { userId, sessionUser: session.user as any, viewer, rows: rows as Record<string, any[]> };
}

/** `orgId`, else the community named by `slug`; 400 with neither. */
export async function approvalOrgId(input: { orgId?: unknown; slug?: unknown }): Promise<string> {
  const orgId = await resolveOrgId(input);
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  return orgId;
}

/** One approval of THIS community for the caller. A foreign id is a 404. */
export async function loadApproval(event: H3Event, orgId: string, extra: Record<string, BatchSpec> = {}) {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const caller = await readApprovalsAs(event, orgId, { ...extra, approval: approvalsSpec(orgId, { id: { _eq: id } }) });
  const approval = caller.rows.approval?.[0];
  if (!approval) throw createError({ statusCode: 404, statusMessage: "No such approval in this community." });
  return { ...caller, id, approval };
}
