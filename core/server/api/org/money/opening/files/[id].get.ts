/**
 * GET /api/org/money/opening/files/[id]?orgId= — a bank statement or an
 * adjustment's document (package 4.11, docs/spec-payments-desk.md §21.2),
 * streamed through the server. Only a file the community's opening or one of
 * its adjustments names; whoever reads the opening (admin, board seats, the
 * `bookkeeper` grant).
 */
import { readFile } from "@directus/sdk";
import { openingFileIds, readOpening, requireOpeningRead } from "#core/server/utils/opening";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);
  const ctx = await readOpening(orgId);
  await requireOpeningRead(event, ctx);
  const id = String(getRouterParam(event, "id") || "");
  if (!id || !openingFileIds(ctx).has(id)) throw createError({ statusCode: 404, message: "No such file on this community's opening." });
  let file: { id: string; filename_download?: string | null };
  try {
    file = (await getTypedDirectus().request(readFile(id, { fields: ["id", "type", "filename_download"] }))) as typeof file;
  } catch {
    throw createError({ statusCode: 404, message: "The file is missing." });
  }
  return streamDirectusFile(event, file, { transforms: false });
});
