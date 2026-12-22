/**
 * POST /api/org/money/fines — { orgId, requestId, clientKey, amount, title,
 * due_date, fund?, noticeGiven: true } (docs/spec-payments-desk.md §6.2, D-27):
 * one `fine` charge from a violation request.
 *
 * The charge is on the request's home, billed to the request's member if they
 * own it today, else to the home's responsible owner. `dedupe_key:
 * fine:<clientKey>` makes a replay a no-op. The request gets an internal
 * activity line (the fine is the owner's business, not whoever reported it),
 * and the owner the new-bill notice. Guards: fine-access.ts → Payments →
 * QuickBooks.
 */
import { z } from "zod";
import { billableLinksOf, dayInZone } from "#core/shared/billing/dues-plan";
import { responsibleLink } from "#core/shared/billing/split";
import { linkedOn } from "#core/shared/money/unit-money";
import { formatMoney } from "#core/shared/ledger/entries";
import { activeMembersOf, BILLING_TIMEZONE, duesSpecs, refuseBeforeBooks } from "#core/server/utils/dues-setup";
import { fineAccessFrom } from "#core/server/utils/fine-access";
import { createAs } from "#core/server/utils/create-as";
import { notifyChargesPosted } from "#core/server/utils/payment-notify";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    requestId: z.string().uuid("That isn't a valid id."),
    clientKey: z.string().min(8).max(100),
    amount: z.number({ message: "Use a number." }).finite().positive("Use an amount over zero.").max(1_000_000),
    title: z.string().trim().min(1, "Give the fine a title.").max(255),
    due_date: z.string().date("Choose a valid due date."),
    fund: z.string().uuid("That isn't a valid id.").nullable().optional(),
    noticeGiven: z.literal(true, { message: "Confirm the owner was given notice and a chance to be heard." }),
  })
  .strict();

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  const { orgId, requestId } = b;

  const { read, owners: recordOwners } = await readBatchWithOwners(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      ...duesSpecs(orgId),
      request: { collection: "hoa_requests", filter: { id: { _eq: requestId }, organization: { _eq: orgId } }, fields: ["id", "type", "title", "unit", "member"], limit: 1 },
      made: { collection: "payment_requests", filter: { organization: { _eq: orgId }, dedupe_key: { _eq: `fine:${b.clientKey}` } }, fields: ["id", "amount", "member"], limit: 1 },
    },
    orgId
  );
  const access = await fineAccessFrom(event, read.members, seatsOfMembers(read.members, orgId));
  if (!access.canAdd) throw createError({ statusCode: 403, message: "Only an admin, the Treasurer or a manager with violations and billing can add a fine." });
  await requireModule(event, orgId, "payments");
  refuseNotOurs(recordOwners.charge, "charge");

  const request = (read.request as any[])?.[0];
  if (!request || request.type !== "violation") throw createError({ statusCode: 404, message: "No such violation in this community." });
  const prior = (read.made as any[])?.[0];
  if (prior) return { replayed: true, charge: { id: String(prior.id) } };
  const unit = typeof request.unit === "object" ? (request.unit?.id ?? null) : (request.unit ?? null);
  if (!unit) throw createError({ statusCode: 422, message: "Link this request to a home first.", data: { reason: "no_home" } });

  const today = dayInZone(BILLING_TIMEZONE());
  const owners = billableLinksOf(
    (read.links as any[]).filter((l) => linkedOn(l, today)),
    activeMembersOf(read.members as any[])
  ).filter((l) => l.unit === unit && (l.member_type ?? "owner") === "owner");
  if (!owners.length) throw createError({ statusCode: 422, message: "This home has no owner to bill.", data: { reason: "no_owner" } });
  const asked = typeof request.member === "object" ? (request.member?.id ?? null) : (request.member ?? null);
  const member = owners.some((o) => o.member === asked) ? asked! : responsibleLink(owners).member;

  refuseBeforeBooks((read.org as any[])?.[0], b.due_date);
  const fund = await resolveFund(orgId, b.fund, read.funds as any[], await fundsOnFor(event, orgId));
  const cents = Math.round(b.amount * 100);
  if (cents <= 0) throw createError({ statusCode: 422, message: "Use an amount over zero." });

  const row = await createAs<any>(
    "payment_requests",
    {
      organization: orgId,
      member,
      unit,
      request_type: "fine",
      title: b.title,
      amount: cents / 100,
      amount_paid: 0,
      amount_remaining: cents / 100,
      due_date: b.due_date,
      status: "active",
      source: "violation",
      source_id: requestId,
      dedupe_key: `fine:${b.clientKey}`,
      metadata: { notice_given_at: new Date().toISOString() },
      fund: fund.id,
    },
    access.userId
  );

  const actor = await ledgerActorFor(orgId, (session.user ?? null) as Record<string, any> | null);
  // The activity line. Best-effort: the fine is already made.
  try {
    await createAs(
      "hoa_comments",
      {
        status: "published",
        target_collection: "hoa_requests",
        target_id: requestId,
        organization: orgId,
        is_internal: true,
        body: `<p><em>Fine of ${formatMoney(cents / 100)} added by ${escapeHtml(actor.name)}</em></p>`,
      },
      access.userId
    );
  } catch (e) {
    console.warn("[fines] activity line failed:", e);
  }
  await notifyChargesPosted(getTypedDirectus() as never, { organizationId: orgId, charges: [row as never] });
  await postLedgerSafely(orgId);
  return { replayed: false, charge: { id: String(row.id) } };
});
