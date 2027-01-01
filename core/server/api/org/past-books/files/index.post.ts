/**
 * POST /api/org/past-books/files — multipart `orgId`, `kind`, `rowIds` (JSON),
 * `ownersSee` ("1" or "0"; absent: the default) and `file`.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { attachFile } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim();
  let rowIds: unknown;
  try {
    rowIds = JSON.parse(field("rowIds") ?? "[]");
  } catch {
    refusePast(400, "rows_required", "Choose the payment this is for.");
  }
  const see = field("ownersSee");
  if (see !== undefined && see !== "1" && see !== "0") refusePast(400, "bad_switch", "Say whether owners can see it.");
  return attachFile(event, await bankOrgId(event, field("orgId")), {
    kind: field("kind"),
    rowIds,
    ownersSee: see === undefined ? undefined : see === "1",
    part: parts.find((p) => p.name === "file"),
  });
});
