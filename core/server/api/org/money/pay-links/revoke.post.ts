/**
 * POST /api/org/money/pay-links/revoke — turn off pay links
 * (docs/spec-pay-link.md §2.5, D-104).
 *
 *   { orgId, memberId }   one home's links: admin, a board seat that enters
 *                         money (the Treasurer) or a manager with `billing`
 *   { orgId, all: true }  every link of the community: admin only
 *
 * Every unrevoked row in scope gets `revoked_at` and `revoked_by` in one
 * batched update, so its URL and code answer "This link isn't valid" on the
 * next request (no cache) and offer no new link. Expired rows are included:
 * revoking also stops "Email Me a New Link". One ledger entry
 * (`pay_links_revoked`). Answers `{ revoked }`, the number of rows.
 */
import { updateItems } from "@directus/sdk";
import { z } from "zod";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { buildPayLinksRevokedEntry } from "#core/shared/ledger/entries";
import { schemaMissing } from "#core/server/utils/quickbooks";

const body = z.union([
  z.object({ orgId: z.string().uuid(), memberId: z.string().uuid() }).strict(),
  z.object({ orgId: z.string().uuid(), all: z.literal(true) }).strict(),
]);

const fullName = (m: any): string | null => (m ? [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || null : null);

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Name one home, or all of them." });
  const orgId = parsed.data.orgId;
  const memberId = "memberId" in parsed.data ? parsed.data.memberId : null;

  let read: Record<string, any[]>;
  try {
    read = await readItemsBatch({
      members: orgMembersSpec(orgId),
      org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name"], limit: 1 },
      links: {
        collection: "pay_links",
        filter: { _and: [{ organization: { _eq: orgId } }, { revoked_at: { _null: true } }, ...(memberId ? [{ member: { _eq: memberId } }] : [])] },
        fields: ["id"],
        limit: -1,
      },
    });
  } catch (e) {
    if (schemaMissing(e)) throw createError({ statusCode: 409, message: "Pay links aren't set up yet.", data: { reason: "links_unavailable" } });
    throw e;
  }
  const members = read.members ?? [];
  const access = await requireReceivablesRecordFrom(event, members, seatsOfMembers(members, orgId));
  await requireModule(event, orgId, "payments");
  if (!memberId && !access.isAdmin) throw createError({ statusCode: 403, message: "Only an admin can turn off every link." });
  const member = memberId ? members.find((m) => String(m.id) === memberId) : null;
  if (memberId && !member) throw createError({ statusCode: 404, message: "That home isn't in this community." });

  const ids = (read.links ?? []).map((l) => String(l.id));
  const now = new Date().toISOString();
  if (ids.length) {
    await getTypedDirectus().request(updateItems("pay_links" as never, ids as never, { revoked_at: now, revoked_by: access.userId || null } as never));
  }
  try {
    await writeAuditEntry(
      buildPayLinksRevokedEntry({
        organizationId: orgId,
        organizationName: (read.org ?? [])[0]?.name ?? null,
        memberId,
        householdName: fullName(member),
        count: ids.length,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: now,
      }),
    );
  } catch (e) {
    console.error("[pay-links/revoke] ledger write failed:", e);
  }
  return { revoked: ids.length };
});
