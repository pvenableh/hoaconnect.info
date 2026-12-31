/** POST /api/org/loans/:id/files, multipart (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { addLoanFile } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const body = Object.fromEntries(parts.filter((p) => !p.filename && p.name).map((p) => [p.name!, p.data.toString("utf8").trim()]));
  return addLoanFile(event, getRouterParam(event, "id"), body, parts.find((p) => p.name === "file"));
});
