/**
 * DELETE /api/org/money/autopay?orgId= — turn the caller's own autopay off
 * (docs/spec-payments-owner.md §4.2): the flag cleared on their methods, the
 * authorization record ended, and the owner told by email that nothing will be
 * charged on its own.
 *
 * Guards: membership (own member only), `requireModule('payments')`, the
 * QuickBooks lead lock. One batched read.
 */
import { updateItem } from "@directus/sdk";
import { emailAutopayOff, endAuthorizations } from "#core/server/utils/autopay-authorization";
import { quickbooksPushOn, readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { userId } = await requireAuthenticatedUser(event);
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) throw createError({ statusCode: 403, message: "No member record for this community." });

  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 },
      methods: {
        collection: "payment_methods",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, is_autopay: { _eq: true } },
        fields: ["id"],
        limit: 50,
      },
    },
    orgId,
  );
  // A person may always stop autopay (spec-quickbooks-push.md §6); flag off, the lead lock as before.
  if (lead && !quickbooksPushOn()) refuseWhileQuickbooksLeads();

  const directus = getTypedDirectus();
  const on = (read.methods ?? []) as Array<{ id: string }>;
  for (const m of on) await directus.request(updateItem("payment_methods", m.id, { is_autopay: false }));
  if (!on.length) return { on: false };
  await endAuthorizations(directus, orgId, memberId, new Date().toISOString(), "owner");
  const name = ((read.org ?? [])[0] as { name?: string | null } | undefined)?.name || "Your association";
  if (userId) await emailAutopayOff(orgId, userId, name);
  return { on: false };
});
