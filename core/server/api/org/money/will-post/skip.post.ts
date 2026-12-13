/**
 * POST /api/org/money/will-post/skip — { orgId, parentId, kind: "late_fee" |
 * "interest", period, cents? } (docs/spec-payments-desk.md §19.8, D-46).
 * money:bill (admin or the Treasurer office) → payments module → QuickBooks
 * lock. Stamps `metadata.fee_skips += { kind, period, by, at }` on the parent
 * charge (one update) and writes a ledger line. `lateFeesToApply` and
 * `interestToPost` read it and post nothing for that (kind, period); a skipped
 * interest month is skipped for good. Skipping twice changes nothing.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";
import { buildFeeSkippedEntry } from "#core/shared/ledger/entries";
import { feeSkipsOf } from "#core/shared/billing/engine";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    parentId: z.string().uuid("That isn't a valid id."),
    kind: z.enum(["late_fee", "interest"], { message: "Pick late fee or interest." }),
    period: z.string().regex(/^(once|\d{4}-(0[1-9]|1[0-2]))$/, "That isn't a period."),
    cents: z.number().int().min(0).optional(),
  })
  .strict();

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, parentId, kind, period, cents } = parsed.data;
  if (kind === "interest" && period === "once") throw createError({ statusCode: 400, message: "Interest is skipped by month." });

  const { userId } = await requireMoneyBill(event, orgId);
  await requireModule(event, orgId, "payments");
  await requireNoAccountingLead(orgId);

  const directus = getTypedDirectus();
  const [parent] = ((await directus.request(
    readItems("payment_requests" as never, {
      filter: { id: { _eq: parentId }, organization: { _eq: orgId } } as never,
      fields: ["id", "title", "status", "source", "metadata", "member.first_name", "member.last_name", "organization.name"] as never,
      limit: 1,
    }),
  )) ?? []) as any[];
  if (!parent || parent.status === "canceled") throw createError({ statusCode: 404, message: "That charge isn't in this community." });
  if (parent.source === "quickbooks") throw createError({ statusCode: 409, message: "This charge is kept in QuickBooks.", data: { reason: "quickbooks_mirrored" } });

  const skips = feeSkipsOf(parent);
  if (skips.some((s) => s.kind === kind && s.period === period)) return { skipped: true, replayed: true };
  const metadata = { ...(parent.metadata && typeof parent.metadata === "object" ? parent.metadata : {}), fee_skips: [...skips, { kind, period, by: userId || null, at: new Date().toISOString() }] };
  await directus.request(updateItem("payment_requests" as never, parentId as never, { metadata } as never, { fields: ["id"] } as never));

  try {
    const m = parent.member && typeof parent.member === "object" ? parent.member : null;
    await writeAuditEntry(
      buildFeeSkippedEntry({
        organizationId: orgId,
        organizationName: (parent.organization && typeof parent.organization === "object" ? parent.organization.name : null) ?? null,
        chargeId: String(idOf(parent) ?? parentId),
        chargeTitle: String(parent.title ?? "a charge"),
        kind,
        period,
        amount: cents != null ? cents / 100 : null,
        memberName: m ? [m.first_name, m.last_name].filter(Boolean).join(" ") || null : null,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      }),
    );
  } catch (e) {
    console.error("[will-post/skip] ledger write failed:", e);
  }
  return { skipped: true, replayed: false };
});
