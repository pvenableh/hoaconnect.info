/**
 * PATCH /api/org/money/collection-rules — { orgId, late_fee_enabled?,
 * late_fee_amount?, late_fee_kind?, late_fee_percent?, late_fee_repeat?,
 * late_fee_cap?, payment_grace_period_days?, returned_payment_fee?,
 * interest_enabled?, interest_rate?, allocation_order?,
 * preset?: "fl_condo" | "fl_hoa" | null }
 * (docs/spec-payments-desk.md §19.6, D-47).
 * Admin only; QuickBooks leads → 409. The only writer of these fields: the 4.1
 * apply takes the HOA Admin policy's update on them away. `preset` fills its
 * values first and the body's own values win. A change to the interest in
 * force appends `{ from: today, rate }` to `interest_rate_history` (off is
 * rate 0), and a change to the late-fee settings in force appends them from
 * today to `late_fee_history` (4.12). A rate over 18% is 422. One audit line
 * lists each change.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { buildCollectionRulesChangedEntry } from "#core/shared/ledger/entries";
import { requireOurs } from "#core/server/utils/quickbooks";
import { APPLY_ORDERS, asApplyOrder, type ApplyOrder } from "#core/shared/funds/allocate";
import { COLLECTION_RULE_SETTINGS, interestChangeWords, MAX_INTEREST_RATE, nextRateHistory, PRESET_NAMES, withPreset, type CollectionPreset } from "#core/shared/billing/collection-rules";
import { rateHistoryOf } from "#core/shared/billing/interest";
import { dayInZone } from "#core/shared/billing/dues-plan";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { lateFeeRefusal, orderRefusal, paymentRulesOf } from "#core/shared/payments/florida";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { lateFeeHistoryOf, lateFeeSettingsOfRow, nextLateFeeHistory } from "#core/shared/billing/late-fee-history";

const money = z.number({ message: "Use a number." }).finite().min(0, "Use zero or more.").max(100_000);
const percent = z.number({ message: "Use a number." }).finite().min(0, "Use zero or more.").max(100, "Up to 100%.");
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    late_fee_enabled: z.boolean().optional(),
    late_fee_amount: money.optional(),
    late_fee_kind: z.enum(["flat", "percent", "greater_of"], { message: "Pick a fee type." }).optional(),
    late_fee_percent: percent.nullable().optional(),
    late_fee_repeat: z.enum(["once", "monthly"], { message: "Pick how often." }).optional(),
    late_fee_cap: money.nullable().optional(),
    payment_grace_period_days: z.number().int("Use whole days.").min(0).max(90, "Up to 90 days.").optional(),
    returned_payment_fee: money.nullable().optional(),
    interest_enabled: z.boolean().optional(),
    // Over 18 is a 422 below (the statutes' rate), not a form error.
    interest_rate: z.number({ message: "Use a number." }).finite().min(0, "Use zero or more.").nullable().optional(),
    allocation_order: z.enum(APPLY_ORDERS as [ApplyOrder, ...ApplyOrder[]], { message: "Pick an order." }).optional(),
    preset: z.enum(["fl_condo", "fl_hoa"], { message: "Pick a preset." }).nullable().optional(),
  })
  .strict();

const FIELDS = COLLECTION_RULE_SETTINGS;
type Field = (typeof FIELDS)[number];

const LABELS: Record<Field, string> = {
  late_fee_enabled: "late fees",
  late_fee_amount: "late fee",
  late_fee_kind: "fee type",
  late_fee_percent: "late fee percent",
  late_fee_repeat: "how often",
  late_fee_cap: "most in fees per charge",
  payment_grace_period_days: "grace period",
  returned_payment_fee: "returned payment fee",
  interest_enabled: "interest",
  interest_rate: "interest rate",
  allocation_order: "apply payments to",
  collection_rules_preset: "preset",
};

const ORDER_WORDS: Record<ApplyOrder, string> = {
  due_date_then_type: "oldest first",
  due_date_only: "oldest first, fees together",
  fees_last: "fees last",
  interest_first: "interest, then late fees, then collection costs, then assessments",
};
const KIND_WORDS: Record<string, string> = { flat: "flat amount", percent: "percent of what is still owed", greater_of: "the greater of" };

const NUMERIC: readonly Field[] = ["late_fee_amount", "late_fee_percent", "late_fee_cap", "payment_grace_period_days", "returned_payment_fee", "interest_rate"];
const stored = (field: Field, v: unknown) => (v == null ? (field === "interest_enabled" ? false : null) : NUMERIC.includes(field) ? Number(v) : v);

function words(field: Field, v: unknown, kind: unknown): string {
  // An unset order is the default one.
  if (field === "allocation_order") return ORDER_WORDS[asApplyOrder(v)];
  if (v == null) return "none";
  if (field === "late_fee_enabled") return v ? "on" : "off";
  if (field === "payment_grace_period_days") return `${v} days`;
  if (field === "late_fee_percent") return `${v}%`;
  if (field === "late_fee_kind") return KIND_WORDS[String(v)] ?? String(v);
  if (field === "collection_rules_preset") return PRESET_NAMES[v as CollectionPreset] ?? String(v);
  if (field === "late_fee_cap" || field === "returned_payment_fee" || (field === "late_fee_amount" && kind !== "percent")) return `$${Number(v).toFixed(2)}`;
  if (field === "late_fee_amount") return `${v}%`;
  return String(v);
}

/** Fields whose change is said once by `interestChangeWords`, not field by field. */
const INTEREST: readonly Field[] = ["interest_enabled", "interest_rate"];
const LATE_FEE_ONLY = new Set<Field>(["late_fee_enabled", "late_fee_amount", "late_fee_kind", "late_fee_percent", "late_fee_repeat", "late_fee_cap", "payment_grace_period_days", "returned_payment_fee"]);

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, preset, ...own } = parsed.data;

  await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "payments");
  await requireOurs(orgId, "charge");

  const sent: Partial<Record<Field, unknown>> = { ...withPreset(preset ?? null, own) };
  if (preset !== undefined) sent.collection_rules_preset = preset;
  if (typeof sent.interest_rate === "number" && sent.interest_rate > MAX_INTEREST_RATE) {
    throw createError({ statusCode: 422, message: `Interest can be at most ${MAX_INTEREST_RATE}% a year.`, data: { reason: "rate_too_high" } });
  }

  const directus = getTypedDirectus();
  const [org] = ((await directus.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["name", "date_created", ...FIELDS, "interest_rate_history", "late_fee_history", ...liveFieldsOf("hoa_organizations", ["governing_law"])] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });

  const before = Object.fromEntries(FIELDS.map((f) => [f, stored(f, org[f])])) as Record<Field, unknown>;
  const patch = Object.fromEntries(FIELDS.filter((f) => sent[f] !== undefined && sent[f] !== before[f]).map((f) => [f, sent[f]])) as Partial<Record<Field, unknown>>;
  const after = { ...before, ...patch } as Record<Field, unknown>;
  if (after.interest_enabled === true && !(Number(after.interest_rate) > 0)) {
    throw createError({ statusCode: 422, message: "Enter a rate a year to charge interest.", data: { reason: "rate_missing" } });
  }
  const changed = Object.keys(patch) as Field[];
  // Florida fixes the order and caps the late fee: judged on the values the row would end with.
  // Behind PAYMENT_OPTIONS (docs/spec-payment-options.md §2.7): off, today's suggestions stand.
  const law = paymentRulesOf(paymentOptionsOn() ? org : {});
  const orderWords = changed.includes("allocation_order") ? orderRefusal(law, after.allocation_order as string | null) : null;
  if (orderWords) throw createError({ statusCode: 422, message: orderWords, data: { reason: "law_fixes_order" } });
  const feeWords = changed.some((f) => LATE_FEE_ONLY.has(f))
    ? lateFeeRefusal(law, {
        enabled: after.late_fee_enabled === true,
        kind: (after.late_fee_kind as string | null) ?? null,
        amount: after.late_fee_amount == null ? null : Number(after.late_fee_amount),
        percent: after.late_fee_percent == null ? null : Number(after.late_fee_percent),
        repeat: (after.late_fee_repeat as string | null) ?? null,
      })
    : null;
  if (feeWords) throw createError({ statusCode: 422, message: feeWords, data: { reason: "law_caps_late_fee" } });
  if (!changed.length) return { ...before, interest_rate_history: rateHistoryOf(org.interest_rate_history) };

  const state = (v: Record<Field, unknown>) => ({ enabled: v.interest_enabled === true, rate: v.interest_rate == null ? null : Number(v.interest_rate) });
  const today = dayInZone(BILLING_TIMEZONE());
  const history = nextRateHistory(rateHistoryOf(org.interest_rate_history), state(after), today);
  // The late-fee settings in force from today (4.12): books rule 18 reads each fee's day.
  const feeHistory = nextLateFeeHistory(lateFeeHistoryOf(org.late_fee_history), lateFeeSettingsOfRow(before), lateFeeSettingsOfRow(after), today, org.date_created ?? null);
  await directus.request(
    updateItem(
      "hoa_organizations" as never,
      orgId as never,
      { ...patch, ...(history ? { interest_rate_history: history } : {}), ...(feeHistory ? { late_fee_history: feeHistory } : {}) } as never,
      { fields: ["id"] } as never
    )
  );

  const phrases = changed
    .filter((f) => !INTEREST.includes(f))
    .map((f) => `${LABELS[f]} ${words(f, before[f], before.late_fee_kind)} → ${words(f, after[f], after.late_fee_kind)}`);
  const interest = interestChangeWords(state(before), state(after));
  if (interest) phrases.unshift(interest);
  try {
    await writeAuditEntry(
      buildCollectionRulesChangedEntry({
        organizationId: orgId,
        organizationName: org.name ?? null,
        changes: phrases,
        values: after,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
        heading: changed.every((f) => LATE_FEE_ONLY.has(f)) ? "Late fees" : "Collection rules",
      })
    );
  } catch (e) {
    console.error("[collection-rules] ledger write failed:", e);
  }
  return { ...after, interest_rate_history: history ?? rateHistoryOf(org.interest_rate_history) };
});
