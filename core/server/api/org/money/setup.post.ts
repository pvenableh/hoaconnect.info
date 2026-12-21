/**
 * POST /api/org/money/setup — { orgId, answers } — the first choice of setup
 * (docs/spec-payment-options.md §5, §6.2): the setup and its preset written,
 * `payment_setup_changed`. Admin only. Once chosen, the change wizard moves it.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { PAY_METHODS, SETUP_NAMES, paymentOptionsOf, presetFor, setupFromAnswers, setupOf, type PayMethodKey } from "#core/shared/payments/options";
import { buildPaymentSetupChangedEntry } from "#core/shared/ledger/entries";
import { auditSafely, paymentContext } from "#core/server/utils/payment-settings";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    answers: z
      .object({
        books: z.enum(["hoa_connect", "quickbooks", "other"], { message: "Say who keeps the books." }),
        bills: z.enum(["hoa_connect", "bookkeeper", "other"], { message: "Say who sends the bills." }),
        paysToday: z.array(z.enum(PAY_METHODS as [PayMethodKey, ...PayMethodKey[]])).max(PAY_METHODS.length),
      })
      .strict(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, answers } = parsed.data;
  const ctx = await paymentContext(event, orgId, "admin", { write: true });
  if (setupOf(ctx.org).chosen) {
    throw createError({ statusCode: 409, message: "This community already has a setup. Use Change to move to another.", data: { reason: "setup_chosen" } });
  }
  const setup = setupFromAnswers(answers);
  const preset = presetFor(setup, answers.paysToday);
  const options = { ...paymentOptionsOf(ctx.org), ...preset, set_at: new Date().toISOString(), set_by: ctx.userId };
  await getTypedDirectus().request(
    updateItem("hoa_organizations" as never, orgId as never, { payment_setup: setup, payment_options: options } as never, { fields: ["id"] } as never),
  );
  await auditSafely("setup", async () =>
    buildPaymentSetupChangedEntry({
      organizationId: orgId,
      from: null,
      to: SETUP_NAMES[setup],
      start: null,
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: new Date().toISOString(),
    }),
  );
  return { setup, options };
});
