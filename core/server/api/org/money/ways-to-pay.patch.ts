/**
 * PATCH /api/org/money/ways-to-pay — { orgId, methods?, external?, feePayer?,
 * instructions? } (docs/spec-payment-options.md §5). An admin or a manager with
 * billing. Writes `payment_methods_changed` when a method changed.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { METHOD_NAMES, PAY_METHODS, paymentOptionsOf, sanitizePaymentOptions } from "#core/shared/payments/options";
import { paymentRulesOf } from "#core/shared/payments/florida";
import { buildPaymentMethodsChangedEntry } from "#core/shared/ledger/entries";
import { auditSafely, paymentContext } from "#core/server/utils/payment-settings";

const flag = z.boolean().optional();
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    methods: z.object({ zelle: flag, check: flag, bill_pay: flag, online: flag, quickbooks_link: flag, external: flag }).strict().optional(),
    external: z.object({ label: z.string().optional(), url: z.string().nullable().optional(), instructions: z.string().nullable().optional() }).strict().nullable().optional(),
    feePayer: z.enum(["owner", "community", "owner_card"], { message: "Pick who pays the fee." }).optional(),
    instructions: z.string().max(2000, "Keep it to 2,000 characters.").nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, methods, external, feePayer, instructions } = parsed.data;

  const ctx = await paymentContext(event, orgId, "methods", {
    write: true,
    more: { autopay: { collection: "payment_methods", filter: { organization: { _eq: orgId }, is_autopay: { _eq: true }, status: { _eq: "active" } }, fields: ["member"], limit: -1 } },
  });
  if (feePayer === "owner_card" && !paymentRulesOf(ctx.org).ownerCardFeeOffered) {
    throw createError({ statusCode: 422, message: "A card-only fee isn't offered to Florida communities.", data: { reason: "fee_not_offered" } });
  }

  const before = paymentOptionsOf(ctx.org);
  const merged = sanitizePaymentOptions({
    ...before,
    methods: { ...before.methods, ...(methods ?? {}) },
    ...(external !== undefined ? { external } : {}),
  });
  if (merged.ok === false) throw createError({ statusCode: 422, message: merged.error });
  const next = merged.value;

  if (before.methods.online && !next.methods.online) {
    const count = new Set((ctx.read.autopay ?? []).map((m: any) => String(m.member?.id ?? m.member))).size;
    if (count > 0) {
      throw createError({
        statusCode: 409,
        message: `${count} ${count === 1 ? "household has" : "households have"} autopay on. Ask them to turn it off before turning off online payments.`,
        data: { reason: "autopay_active", count },
      });
    }
  }

  const changes = PAY_METHODS.filter((k) => before.methods[k] !== next.methods[k]).map((k) => `${METHOD_NAMES[k]} ${next.methods[k] ? "on" : "off"}`);
  const optionsChanged = changes.length > 0 || JSON.stringify(before.external) !== JSON.stringify(next.external);
  const patch: Record<string, unknown> = {
    ...(optionsChanged ? { payment_options: { ...next, set_at: new Date().toISOString(), set_by: ctx.userId } } : {}),
    ...(feePayer && feePayer !== ctx.org.convenience_fee_payer ? { convenience_fee_payer: feePayer } : {}),
    ...(instructions !== undefined && (instructions?.trim() || null) !== (ctx.org.payment_instructions ?? null) ? { payment_instructions: instructions?.trim() || null } : {}),
  };
  if (!Object.keys(patch).length) return { options: before, changes: [] };

  await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, patch as never, { fields: ["id"] } as never));
  if (changes.length) {
    await auditSafely("ways-to-pay", async () =>
      buildPaymentMethodsChangedEntry({
        organizationId: orgId,
        changes,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      }),
    );
  }
  return { options: optionsChanged ? next : before, changes };
});
