/**
 * POST /api/org/vendors/merge — { orgId, keep, drop }: Merge Vendors
 * (docs/plan-finance-dashboard.md §4a). Admin only.
 *
 * The kept vendor takes the other's expenses, bank rows and bank names and
 * every other relation to `hoa_vendors` (VENDOR_RELATIONS in
 * core/shared/finance/vendors.ts); the other's name becomes an other name of
 * the kept one; the other is archived, not deleted; one Community Ledger line.
 * Both must be this community's (400 `other_community` or `missing` otherwise).
 *
 * A retry after a partial failure finishes the job: each pass moves only what
 * still points at the other vendor, the Ledger line is written before the
 * archive (so a failed line leaves the vendor open for the retry), and the
 * archive is last. A vendor already archived by an earlier merge answers
 * `merged: false` with nothing left to move.
 */
import { z } from "zod";
import { updateItem } from "@directus/sdk";
import { buildVendorsMergedEntry } from "#core/shared/ledger/entries";
import { mergeRefusal, vendorLabel } from "#core/shared/finance/vendors";
import { ledgerActorFor } from "#core/server/utils/member-names";

const body = z
  .object({ orgId: z.string().min(1, "orgId is required"), keep: z.string().uuid("Choose the vendor to keep."), drop: z.string().uuid("Choose the vendor to merge in.") })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the vendors." });
  const { orgId, keep: keepId, drop: dropId } = parsed.data;

  const admin = await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "expenses");

  const { vendors } = await readDirectory(orgId);
  const keep = vendors.find((v) => v.id === keepId);
  const drop = vendors.find((v) => v.id === dropId);
  const refused = mergeRefusal(keep, drop, orgId);
  if (refused) throw createError({ statusCode: 400, message: refused.message, data: { reason: refused.reason } });
  if (keep!.status === "archived") throw createError({ statusCode: 400, message: "Keep an active vendor. Restore it first.", data: { reason: "archived" } });

  const keepRef = { id: keepId, label: vendorLabel(keep) };
  const dropRef = { id: dropId, label: vendorLabel(drop) };
  const today = new Date().toISOString().slice(0, 10);
  const { moved } = await moveVendorRelations(orgId, keepRef, dropRef, String(admin.userId), today);

  const alreadyDone = drop!.status === "archived" && Object.values(moved).every((n) => n === 0);
  if (alreadyDone) return { merged: false, moved, recorded: false };

  const entry = buildVendorsMergedEntry({
    organizationId: orgId,
    organizationName: await orgName(orgId),
    keepId,
    keepName: keepRef.label,
    dropId,
    dropName: dropRef.label,
    moved,
    actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
    occurredAt: new Date().toISOString(),
  });
  // Before the archive: if this fails the vendor stays open and a retry writes it.
  await writeAuditEntry(entry).catch((e) => {
    console.error("[vendors/merge] ledger write failed:", e);
    throw createError({ statusCode: 500, message: "The vendors moved, but the Ledger line could not be written. Merge again to finish." });
  });
  await getTypedDirectus().request(updateItem("hoa_vendors" as never, dropId as never, { status: "archived" } as never));
  return { merged: true, moved, recorded: true, summary: entry.summary };
});
