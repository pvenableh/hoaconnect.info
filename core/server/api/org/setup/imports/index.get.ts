/**
 * GET /api/org/setup/imports?orgId= — past imports of homes and owners, newest
 * first (docs/spec-payments-onboarding.md §2.7). Admins.
 */
import { readItems } from "@directus/sdk";
import { requireImporter } from "#core/server/utils/home-import";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireImporter(event, orgId);
  const rows = (await getTypedDirectus().request(
    readItems("setup_imports" as never, {
      filter: { organization: { _eq: orgId } } as never,
      // Never `made`: it holds the owners' details.
      fields: ["id", "status", "file", "file_name", "counts", "date_created", "undone_at", "created_by.first_name", "created_by.last_name"] as never,
      sort: ["-date_created"] as never,
      limit: 50,
    }),
  )) as any[];
  return {
    imports: rows.map((r) => ({
      id: String(r.id),
      fileName: r.file_name ?? "",
      hasFile: !!r.file,
      when: r.date_created ?? null,
      who: [r.created_by?.first_name, r.created_by?.last_name].filter(Boolean).join(" ") || null,
      homes: Number(r.counts?.homes ?? 0),
      owners: Number(r.counts?.owners ?? 0),
      state: r.status === "undone" ? ("undone" as const) : r.counts?.state === "done" ? ("imported" as const) : ("unfinished" as const),
    })),
  };
});
