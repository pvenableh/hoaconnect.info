// POST /api/org/go-live  { orgId }
//
// Moves a community from setting up to running (docs/spec-setup-progress.md):
// stamps hoa_organizations.launched_at once every required setup step is done.
// Admins of that community only. Already running answers the existing date and
// writes nothing; a missing required step is a 409 that names what is left.
import { updateItem } from "@directus/sdk";
import { missingRequired, setupProgress } from "#core/shared/home/setup-progress";
import { readSetupProgressAsAdmin } from "#core/server/utils/setup-progress";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = String(body.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const { org, counts, progress } = await readSetupProgressAsAdmin(event, orgId);
  // A read leaves out a field the collection does not have.
  if (!("launched_at" in org)) {
    throw createError({ statusCode: 503, message: "Go live is unavailable: hoa_organizations.launched_at is missing. Run pnpm add:launched-at." });
  }
  if (progress.launched) return progress;

  const missing = missingRequired(progress);
  if (missing.length) {
    throw createError({
      statusCode: 409,
      message: `Finish these first: ${missing.map((s) => s.label).join(", ")}`,
      data: { missing: missing.map((s) => s.key) },
    });
  }

  const launched_at = new Date().toISOString();
  await getTypedDirectus().request(updateItem("hoa_organizations", orgId, { launched_at } as any));
  return setupProgress({ ...org, launched_at }, counts);
});
