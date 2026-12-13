/**
 * POST /api/org/money/pay-links/copy — `{ orgId, memberId }`: one home's pay
 * link for staff to send themselves (docs/spec-pay-link.md §6.3). Admin, a
 * board seat that enters money, or a manager with `billing`. Mints or reuses
 * with source `staff` (`issuePayLinks`, D-103) and writes `pay_link_copied`
 * to the ledger (who, which home; never the link). Answers
 * `{ url, shortUrl, code, expiresAt }`, or 409 `links_unavailable` when this
 * home gets no link (links off, demo, Records level, QuickBooks, not
 * collecting, or the member is not active).
 */
import { z } from "zod";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { buildPayLinkCopiedEntry } from "#core/shared/ledger/entries";
import { issuePayLinks } from "#core/server/utils/pay-links";

const body = z.object({ orgId: z.string().uuid(), memberId: z.string().uuid() }).strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Name one home." });
  const { orgId, memberId } = parsed.data;

  const read = await readItemsBatch({
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name"], limit: 1 },
  });
  const members = read.members ?? [];
  await requireReceivablesRecordFrom(event, members, seatsOfMembers(members, orgId));
  await requireModule(event, orgId, "payments");
  const member = members.find((m) => String(m.id) === memberId);
  if (!member) throw createError({ statusCode: 404, message: "That home isn't in this community." });

  const link = (await issuePayLinks(orgId, [memberId], "staff")).get(memberId) ?? null;
  if (!link) {
    const message = "This home can't be sent a pay link right now.";
    throw createError({ statusCode: 409, statusMessage: message, message, data: { reason: "links_unavailable" } });
  }
  try {
    await writeAuditEntry(
      buildPayLinkCopiedEntry({
        organizationId: orgId,
        organizationName: (read.org ?? [])[0]?.name ?? null,
        memberId,
        householdName: [member.first_name, member.last_name].filter(Boolean).join(" ").trim() || null,
        linkId: link.linkId,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      }),
    );
  } catch (e) {
    console.error("[pay-links/copy] ledger write failed:", e);
  }
  return { url: link.url, shortUrl: link.shortUrl, code: link.code, expiresAt: link.expiresAt };
});
