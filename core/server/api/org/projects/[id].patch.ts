import { updateItem } from "@directus/sdk";
import { requirePhaseParent } from "#core/server/utils/project-phases";

/**
 * Update a project. Admin / PM-projects may edit any; a team lead may edit
 * their team's projects (checked against the project's CURRENT team).
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const body = await readBody(event);
  const orgId = String(body?.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const meta = await getProjectMeta(id);
  if (meta.organization !== orgId) throw createError({ statusCode: 404, message: "Project not found" });
  const access = await requireProjectsWrite(event, orgId, meta.team);

  const directus = getTypedDirectus();

  // Whitelist updatable fields; assignees handled via the M2M alias.
  const patch: Record<string, any> = {};
  const FIELDS = [
    "status", "title", "description", "team", "parent_project", "parent_event",
    "start_date", "due_date", "completion_date", "color", "icon",
    "member_visible", "budget_amount", "actual_spend", "sort",
  ];
  for (const f of FIELDS) if (f in body) patch[f] = body[f];
  if (Array.isArray(body.assigned_to)) {
    patch.assigned_to = body.assigned_to.map((u: string) => ({ directus_users_id: u }));
  }
  // Vendor set (M2M with a per-assignment role note). Replaces the whole set.
  if (Array.isArray(body.vendors)) {
    patch.vendors = body.vendors
      .filter((v: any) => v && (v.vendor || v.hoa_vendors_id))
      .map((v: any) => ({ hoa_vendors_id: v.vendor || v.hoa_vendors_id, role: v.role ?? null }));
  }
  if (body.status === "completed" && !("completion_date" in body)) {
    patch.completion_date = new Date().toISOString().slice(0, 10);
  }

  // Every link being written is confirmed to belong to THIS community first
  // (see task-links.ts): the GET expands them into another community's titles,
  // vendor, team and people otherwise. A null / empty value is a clear and
  // needs no check.
  if (patch.team) await requireInOrg("hoa_teams", String(patch.team), orgId, "Team not found");
  if (patch.parent_project) await requirePhaseParent(orgId, String(patch.parent_project), id, access);
  if (patch.parent_event) {
    await requireInOrg("hoa_project_events", String(patch.parent_event), orgId, "Milestone not found");
  }
  if (Array.isArray(body.assigned_to)) await requireOrgMembers(orgId, body.assigned_to);
  for (const vendorId of new Set<string>((patch.vendors || []).map((v: any) => String(v.hoa_vendors_id)))) {
    await requireInOrg("hoa_vendors", vendorId, orgId, "Vendor not found");
  }

  const updated = await directus.request(updateItem("hoa_projects", id, patch as any));
  return updated;
});
