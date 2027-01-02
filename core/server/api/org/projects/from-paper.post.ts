/**
 * POST /api/org/projects/from-paper (multipart: `orgId`, `plan` as JSON, `file`
 * optional) — the paper wizard's Create Project
 * (docs/plan-contract-to-project.md §6.3). The shape of `plan`, who may, and
 * what is written are in core/server/utils/project-from-paper.ts.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { createProjectFromPaper } from "#core/server/utils/project-from-paper";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const textOf = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const orgId = await bankOrgId(event, textOf("orgId"));
  let plan: unknown;
  try {
    plan = JSON.parse(textOf("plan"));
  } catch {
    throw createError({ statusCode: 400, message: "Check what was entered." });
  }
  return createProjectFromPaper(event, orgId, plan, parts.find((p) => p.name === "file" && p.filename));
});
