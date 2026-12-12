/**
 * PATCH /api/org/money/collection-rules — { orgId, late_fee_enabled?,
 * late_fee_amount?, late_fee_kind?, late_fee_repeat?, late_fee_cap?,
 * payment_grace_period_days?, returned_payment_fee? }
 * (docs/spec-payments-desk.md §19.6, D-47).
 * Admin only; QuickBooks leads → 409. The only writer of these fields: the 4.1
 * apply takes the HOA Admin policy's update on them away. One audit line lists
 * each change. Package 4.9a adds the interest and apply-order fields.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { buildCollectionRulesChangedEntry } from "#core/shared/ledger/entries";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";

const money = z.number({ message: "Use a number." }).finite().min(0, "Use zero or more.").max(100_000);
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    late_fee_enabled: z.boolean().optional(),
    late_fee_amount: money.optional(),
    late_fee_kind: z.enum(["flat", "percent"], { message: "Pick a fee type." }).optional(),
    late_fee_repeat: z.enum(["once", "monthly"], { message: "Pick how often." }).optional(),
    late_fee_cap: money.nullable().optional(),
    payment_grace_period_days: z.number().int("Use whole days.").min(0).max(90, "Up to 90 days.").optional(),
    returned_payment_fee: money.nullable().optional(),
  })
  .strict();

const FIELDS = ["late_fee_enabled", "late_fee_amount", "late_fee_kind", "late_fee_repeat", "late_fee_cap", "payment_grace_period_days", "returned_payment_fee"] as const;
type Field = (typeof FIELDS)[number];

const LABELS: Record<Field, string> = {
  late_fee_enabled: "late fees",
  late_fee_amount: "late fee",
  late_fee_kind: "fee type",
  late_fee_repeat: "how often",
  late_fee_cap: "most in fees per charge",
  payment_grace_period_days: "grace period",
  returned_payment_fee: "returned payment fee",
};

const NUMERIC: readonly Field[] = ["late_fee_amount", "late_fee_cap", "payment_grace_period_days", "returned_payment_fee"];
const stored = (field: Field, v: unknown) => (v == null ? null : NUMERIC.includes(field) ? Number(v) : v);

function words(field: Field, v: unknown, kind: unknown): string {
  if (v == null) return "none";
  if (field === "late_fee_enabled") return v ? "on" : "off";
  if (field === "payment_grace_period_days") return `${v} days`;
  if (field === "late_fee_cap" || field === "returned_payment_fee" || (field === "late_fee_amount" && kind !== "percent")) return `$${Number(v).toFixed(2)}`;
  if (field === "late_fee_amount") return `${v}%`;
  return String(v);
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, ...sent } = parsed.data;

  await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "payments");
  await requireNoAccountingLead(orgId);

  const directus = getTypedDirectus();
  const [org] = ((await directus.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["name", ...FIELDS] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });

  const before = Object.fromEntries(FIELDS.map((f) => [f, stored(f, org[f])])) as Record<Field, unknown>;
  const patch = Object.fromEntries(FIELDS.filter((f) => sent[f] !== undefined && sent[f] !== before[f]).map((f) => [f, sent[f]])) as Partial<Record<Field, unknown>>;
  const changed = Object.keys(patch) as Field[];
  if (!changed.length) return before;

  await directus.request(updateItem("hoa_organizations" as never, orgId as never, patch as never, { fields: ["id"] } as never));
  const after = { ...before, ...patch };
  try {
    await writeAuditEntry(
      buildCollectionRulesChangedEntry({
        organizationId: orgId,
        organizationName: org.name ?? null,
        changes: changed.map((f) => `${LABELS[f]} ${words(f, before[f], before.late_fee_kind)} → ${words(f, after[f], after.late_fee_kind)}`),
        values: after,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  } catch (e) {
    console.error("[collection-rules] ledger write failed:", e);
  }
  return after;
});
