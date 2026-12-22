/**
 * POST /api/org/money/charges/bulk — { orgId, runKey, units: "all" | string[],
 * charge, co_owner_split?, preview? } (docs/spec-payments-desk.md §6.1): one
 * charge to several homes, each billed to its current owner or owners.
 *
 * `preview` answers the drafts, the total and the homes left out, and writes
 * nothing. The write makes the same drafts with `source: "bulk"`, `source_id:
 * runKey` and `dedupe_key: bulk:<runKey>:<unit>:<member>`, so a replay makes
 * nothing, then tells the owners (one notice per bill). Late fees are never
 * bulk-made. Guards: money:bill (admin, Treasurer) → Payments → QuickBooks.
 */
import { z } from "zod";
import { bulkKey, BULK_MAX, planBulkCharges } from "#core/shared/billing/bulk-charges";
import { billableLinksOf, dayInZone, unitFactsOf } from "#core/shared/billing/dues-plan";
import { linkedOn } from "#core/shared/money/unit-money";
import { activeMembersOf, BILLING_TIMEZONE, duesSpecs, refuseBeforeBooks } from "#core/server/utils/dues-setup";
import { createManyAs } from "#core/server/utils/create-as";
import { notifyChargesPosted } from "#core/server/utils/payment-notify";
import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    runKey: z.string().uuid("Open the sheet again."),
    units: z.union([z.literal("all"), z.array(z.string().uuid("That isn't a valid id.")).min(1, "Pick at least one home.").max(BULK_MAX)]),
    charge: z
      .object({
        request_type: z.enum(["monthly_dues", "assessment", "other"], { message: "Pick a type." }),
        title: z.string().trim().min(1, "Give the charge a title.").max(255),
        amount: z.number({ message: "Use a number." }).finite().positive("Use an amount over zero.").max(1_000_000),
        due_date: z.string().date("Choose a valid due date.").nullable().optional(),
        description: z.string().trim().max(2000).nullable().optional(),
        fund: z.string().uuid("That isn't a valid id.").nullable().optional(),
      })
      .strict(),
    co_owner_split: z.enum(["primary", "ownership"]).default("primary"),
    preview: z.boolean().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, runKey, charge, preview } = parsed.data;
  const org = { organization: { _eq: orgId } };

  const { read, owners: recordOwners } = await readBatchWithOwners(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      names: { collection: "hoa_members", filter: org, fields: ["id", "first_name", "last_name"], limit: -1 },
      ...duesSpecs(orgId),
      made: { collection: "payment_requests", filter: { ...org, source: { _eq: "bulk" }, source_id: { _eq: runKey } }, fields: ["id", "dedupe_key", "amount"], limit: -1 },
    },
    orgId
  );
  const who = await requireMoneyBillFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");
  refuseNotOurs(recordOwners.charge, "charge");

  const amountCents = Math.round(charge.amount * 100);
  if (amountCents <= 0) throw createError({ statusCode: 422, message: "Use an amount over zero." });
  if (charge.due_date) refuseBeforeBooks((read.org as any[])?.[0], charge.due_date);
  const unitRows = read.units as any[];
  const mine = new Set(unitRows.map((u) => String(u.id)));
  const chosen = parsed.data.units;
  if (chosen !== "all" && chosen.some((u) => !mine.has(u))) throw createError({ statusCode: 400, message: "One of those homes isn't in this community." });
  const fund = await resolveFund(orgId, charge.fund, read.funds as any[], await fundsOnFor(event, orgId));

  const today = dayInZone(BILLING_TIMEZONE());
  // Today's owners: an ended link or one that hasn't started is not billed.
  const links = billableLinksOf(
    (read.links as any[]).filter((l) => linkedOn(l, today)),
    activeMembersOf(read.members as any[])
  ).filter((l) => (l.member_type ?? "owner") === "owner");
  const plan = planBulkCharges({ units: unitFactsOf(unitRows), links, chosen, amountCents, coOwnerSplit: parsed.data.co_owner_split });
  if (!plan.drafts.length) throw createError({ statusCode: 422, message: "Nobody would be billed: no home picked has an owner.", data: { reason: "no_owner" } });
  if (plan.drafts.length > BULK_MAX) throw createError({ statusCode: 422, message: `At most ${BULK_MAX.toLocaleString("en-US")} charges at once. Pick fewer homes.`, data: { reason: "too_many" } });

  const unitLabels = new Map(unitFactsOf(unitRows).map((u) => [u.unitId, u.label]));
  const names = new Map((read.names as any[]).map((m) => [String(m.id), [m.first_name, m.last_name].filter(Boolean).join(" ")]));
  const summary = {
    count: plan.drafts.length,
    homes: plan.homes,
    totalCents: plan.totalCents,
    fund: { id: String(fund.id), name: String(fund.name ?? "Operating") },
    skipped: plan.skipped.map((u) => unitLabels.get(u) ?? u),
  };
  if (preview) {
    return {
      ...summary,
      drafts: plan.drafts.map((d) => ({ ...d, unit: unitLabels.get(d.unitId) ?? "", member: names.get(d.memberId) || "Owner" })),
    };
  }

  const made = new Set((read.made as any[]).map((r) => String(r.dedupe_key)));
  const rows = plan.drafts
    .filter((d) => !made.has(bulkKey(runKey, d)))
    .map((d) => ({
      organization: orgId,
      member: d.memberId,
      unit: d.unitId,
      request_type: charge.request_type,
      title: charge.title,
      amount: d.cents / 100,
      amount_paid: 0,
      amount_remaining: d.cents / 100,
      due_date: charge.due_date || null,
      description: charge.description || null,
      status: "active",
      source: "bulk",
      source_id: runKey,
      dedupe_key: bulkKey(runKey, d),
      fund: fund.id,
    }));
  const created: any[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    created.push(...(await createManyAs("payment_requests", rows.slice(i, i + 100), who.userId)));
  }
  // One notice per bill (spec-payments-owner §6.3). Never fails the run.
  await notifyChargesPosted(getTypedDirectus() as never, { organizationId: orgId, charges: created as never });
  await postLedgerFor(orgId);
  return { ...summary, created: created.length, replayed: !created.length };
});
