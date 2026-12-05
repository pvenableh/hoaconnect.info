/**
 * Special assessments, server side (docs/spec-funds.md §4, §5): the bodies both
 * routes take, the one read of what the plan needs, and the plan itself. The
 * preview route returns `buildPlan`'s answer and the publish route writes
 * exactly its charges, so what the admin reviewed is what is billed.
 */
import { z } from "zod";
import { planAssessment } from "#core/shared/funds/assessment";
import type { BillableLink } from "#core/shared/billing/engine";
import { readBatchWithLead } from "#core/server/utils/quickbooks";

const id = z.string().uuid("That isn't a valid id.");

const planFields = {
  orgId: z.string().min(1, "orgId is required"),
  purpose: z.string().trim().min(1, "Say what the assessment is for.").max(200, "Keep the purpose to 200 characters."),
  totalAmount: z.number({ message: "Use a number." }).finite().positive("Use a total over zero.").max(100_000_000),
  method: z.enum(["equal", "per_unit_rate", "ownership_pct"], { message: "Pick a split method." }),
  installments: z
    .array(
      z
        .object({
          dueDate: z.string().date("Choose a valid due date."),
          share: z.number().finite().positive("Each installment needs a share over zero.").max(1_000_000).default(1),
        })
        .strict()
    )
    .min(1, "Add at least one due date.")
    .max(24, "Up to 24 installments."),
};

const wholeCents = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
export const assessmentCents = (v: number) => Math.round(v * 100);
const centsMessage = "Use dollars and cents.";

export const previewAssessmentBody = z
  .object(planFields)
  .strict()
  .refine((b) => wholeCents(b.totalAmount), { message: centsMessage, path: ["totalAmount"] });

/** Publish adds the idempotency key and the fund (an open one, or the name of a new one). */
export const publishAssessmentBody = z
  .object({
    ...planFields,
    key: id,
    fund: z.union([
      z.object({ id }).strict(),
      z.object({ name: z.string().trim().min(1, "Give the fund a name.").max(80, "Keep the name to 80 characters."), project: id.nullable().optional() }).strict(),
    ]),
  })
  .strict()
  .refine((b) => wholeCents(b.totalAmount), { message: centsMessage, path: ["totalAmount"] });

export type PublishAssessmentBody = z.infer<typeof publishAssessmentBody>;
type PlanInput = Pick<PublishAssessmentBody, "totalAmount" | "method" | "installments">;

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as any).id ?? "") || null : String(v));
const today = () => new Date().toISOString().slice(0, 10);

/** The batch's specs: the community's units, their links and active members, plus any `extra` riding along. */
function assessmentSpecs(orgId: string, extra: Record<string, any>) {
  const org = { organization: { _eq: orgId } };
  return {
    units: { collection: "hoa_units", filter: org, fields: ["id", "unit_number", "voting_weight", "status"], limit: -1 },
    links: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: { _eq: orgId } } },
      fields: ["member_id", "unit_id", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "member_type", "status"],
      limit: -1,
    },
    members: { collection: "hoa_members", filter: { ...org, status: { _eq: "active" } }, fields: ["id", "first_name", "last_name"], limit: -1 },
    ...extra,
  } as Record<string, any>;
}

/** The community's units, their links and active members: one batch, plus any `extra` specs riding along. */
export async function readAssessmentRows(orgId: string, extra: Record<string, any> = {}): Promise<Record<string, any[]>> {
  return (await readItemsBatch(assessmentSpecs(orgId, extra) as any)) as Record<string, any[]>;
}

/** readAssessmentRows with the QuickBooks lead read inside the same batch (the publish route's lock). */
export async function readAssessmentRowsWithLead(orgId: string, extra: Record<string, any> = {}): Promise<{ rows: Record<string, any[]>; lead: boolean }> {
  const { read, lead } = await readBatchWithLead(readItemsBatch as any, assessmentSpecs(orgId, extra), orgId);
  return { rows: read, lead };
}

/**
 * The plan, from the rows read. Units that are not active, links that are
 * archived or ended, and members that are not active in the community are left
 * out. Under ownership_pct a unit weighs by its `voting_weight` (the
 * percentage interest the declaration states); per_unit_rate weighs equally,
 * as units carry no rate field yet (the billing worker does the same).
 */
export function buildPlan(rows: Record<string, any[]>, input: PlanInput) {
  const members = new Map(rows.members!.map((m) => [m.id as string, m]));
  const units = rows.units!.filter((u) => (u.status ?? "active") === "active");
  const t = today();
  const links: BillableLink[] = rows
    .links!.filter((l) => l.status !== "archived" && !(l.end_date && String(l.end_date).slice(0, 10) < t))
    .map((l) => ({
      member: idOf(l.member_id)!,
      unit: idOf(l.unit_id)!,
      start_date: l.start_date,
      end_date: l.end_date,
      ownership_percentage: l.ownership_percentage == null ? null : Number(l.ownership_percentage),
      is_primary_unit: l.is_primary_unit,
      member_type: l.member_type,
    }))
    .filter((l) => l.member && l.unit && members.has(l.member));

  const plan = planAssessment({
    totalCents: assessmentCents(input.totalAmount),
    method: input.method,
    units: units.map((u) => ({
      unitId: u.id,
      links: links.filter((l) => l.unit === u.id),
      rate: null,
      percentageInterest: u.voting_weight == null ? null : Number(u.voting_weight),
    })),
    installments: input.installments.map((i) => ({ dueDate: i.dueDate, share: i.share })),
  });

  const unitNumber = new Map(units.map((u) => [u.id as string, String(u.unit_number ?? "")]));
  const memberName = (mid: string) => {
    const m = members.get(mid);
    return [m?.first_name, m?.last_name].filter(Boolean).join(" ") || "Member";
  };
  return {
    totalCents: plan.totalCents,
    requestedCents: assessmentCents(input.totalAmount),
    charges: plan.charges.map((c) => ({ ...c, unitNumber: unitNumber.get(c.unitId) ?? "", memberName: memberName(c.memberId) })),
    perUnit: plan.perUnit.map((p) => ({ ...p, unitNumber: unitNumber.get(p.unitId) ?? "" })),
    unbilledUnits: plan.unbilledUnits.map((unitId) => ({ unitId, unitNumber: unitNumber.get(unitId) ?? "" })),
    installments: input.installments.map((i) => ({ dueDate: i.dueDate, share: i.share })),
  };
}

export type AssessmentPlan = ReturnType<typeof buildPlan>;
