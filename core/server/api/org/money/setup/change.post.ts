/**
 * POST /api/org/money/setup/change — apply a change of setup
 * (docs/spec-payment-options.md §6.5), on or after its start day. Differences
 * are written first (a balance-forward charge, or a credit the board approves),
 * then the community, then the ledger. A replay of `changeId` finishes what is
 * missing and adds nothing.
 */
import { createItem, updateItem } from "@directus/sdk";
import { z } from "zod";
import { fundsDedupeKeysOn, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { isCalendarDay } from "#core/shared/receivables/record";
import { methodsAfter, watermarkBefore } from "#core/shared/payments/change-setup";
import { paymentOptionsOf, SETUP_NAMES } from "#core/shared/payments/options";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { buildPaymentSetupChangedEntry } from "#core/shared/ledger/entries";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { loadCurrentSeats, openApproval } from "#core/server/utils/money-approvals";
import { auditSafely, paymentContext, refId } from "#core/server/utils/payment-settings";
import { readChangePlan, SETUPS } from "#core/server/utils/setup-change";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const body = z
  .object({
    orgId: z.string().min(1),
    to: z.string(),
    start: z.string(),
    changeId: z.string().uuid(),
    /** Figures the admin confirmed, in dollars, by unit id. */
    confirmed: z.record(z.string(), z.number().finite().min(-1_000_000).max(1_000_000)).optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  const to = parsed.success ? SETUPS.find((s) => s === parsed.data.to) : undefined;
  if (!parsed.success || !to || !isCalendarDay(parsed.data.start)) throw createError({ statusCode: 400, message: "Check the form." });
  const b = parsed.data;
  const ctx = await paymentContext(event, b.orgId, "admin", { write: true });
  const history = Array.isArray(ctx.org.payment_setup_history) ? ctx.org.payment_setup_history : [];
  if (history.some((h: any) => h.changeId === b.changeId)) return { replayed: true, setup: ctx.org.payment_setup };

  const today = new Date().toISOString().slice(0, 10);
  if (b.start > today) throw createError({ statusCode: 422, message: "Apply this on or after its start date.", data: { reason: "too_early" } });
  const confirmed = b.confirmed ? Object.fromEntries(Object.entries(b.confirmed).map(([k, v]) => [k, Math.round(v * 100)])) : undefined;
  const plan = await readChangePlan(ctx, { to, start: b.start, confirmed, today });
  const blocker = plan.blockers[0];
  if (blocker) throw createError({ statusCode: 409, message: blocker.message, data: { reason: blocker.code } });

  const directus = getTypedDirectus();
  const operating = ctx.funds.find((f) => f.kind === "operating");
  const key = (unit: string | null) => `setup:${b.changeId}:${unit}`;

  if (plan.charges.length) {
    // `dedupe_key` is unique (scripts/create-funds-dedupe-keys.ts): two applies
    // of one change at once both pass this read, and the database keeps one.
    // FUNDS_DEDUPE_KEYS=0 (the field is not there): the charge's own metadata is read instead.
    const unique = fundsDedupeKeysOn();
    const keys = plan.charges.map((row) => key(row.unitId));
    const { made } = await readItemsBatch({
      made: unique
        ? { collection: "payment_requests", filter: { organization: { _eq: b.orgId }, dedupe_key: { _in: keys } }, fields: ["dedupe_key"], limit: -1 }
        : { collection: "payment_requests", filter: { organization: { _eq: b.orgId }, source: { _eq: "opening" }, due_date: { _eq: b.start } }, fields: ["metadata"], limit: -1 },
    });
    const done = new Set(((made ?? []) as any[]).map((c) => (unique ? c.dedupe_key : c.metadata?.setup_key)).filter(Boolean));
    for (const row of plan.charges) {
      if (done.has(key(row.unitId))) continue;
      const amount = row.differenceCents / 100;
      await directus.request(
        createItem("payment_requests" as never, {
          organization: b.orgId,
          member: row.memberId,
          unit: row.unitId,
          status: "active",
          request_type: "balance_forward",
          source: "opening",
          title: "Balance brought forward",
          amount,
          amount_paid: 0,
          amount_remaining: amount,
          due_date: b.start,
          fund: refId(operating?.id),
          metadata: { part: "assessments", setup_key: key(row.unitId) },
          ...(unique ? { dedupe_key: key(row.unitId) } : {}),
        } as never),
      ).catch((e: unknown) => {
        // The other apply wrote this unit's difference.
        if (!isRecordNotUnique(e)) throw e;
      });
    }
  }

  const waiting: Array<{ memberId: string; cents: number }> = [];
  if (plan.credits.length) {
    const seats = await loadCurrentSeats(b.orgId);
    for (const row of plan.credits) {
      const cents = -row.differenceCents;
      await openApproval({
        orgId: b.orgId,
        kind: "credit",
        round: 1,
        requestedBy: ctx.userId,
        excluded: [],
        reason: `Balance at the change of setup on ${b.start}, ${row.label}.`,
        amount: cents / 100,
        member: row.memberId,
        lines: { applyNow: true, clientKey: key(row.unitId) },
        clientKey: key(row.unitId),
        seats,
      });
      waiting.push({ memberId: row.memberId, cents });
    }
  }

  // Leaving the other system: the months in between are never billed.
  if (plan.from === "other_system") {
    const { schedules } = await readItemsBatch({
      schedules: { collection: "payment_schedules", filter: { organization: { _eq: b.orgId }, status: { _eq: "active" } }, fields: ["id", "cadence", "frequency", "start_date", "end_date", "last_generated_period", "status", "generate_days_ahead", "amount", ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)], limit: -1 },
    });
    for (const s of (schedules ?? []) as any[]) {
      const upTo = watermarkBefore(s, b.start);
      if (upTo) await directus.request(updateItem("payment_schedules" as never, s.id as never, { last_generated_period: upTo } as never));
    }
  }

  const options = paymentOptionsOf(ctx.org);
  const entry = { from: plan.from, to, start: b.start, by: ctx.userId, at: new Date().toISOString(), changeId: b.changeId, posted: plan.charges.length, asked: plan.credits.length };
  await directus.request(
    updateItem("hoa_organizations" as never, b.orgId as never, {
      payment_setup: to,
      payment_options: { ...options, methods: methodsAfter(plan.from, to, options.methods) },
      payment_setup_next: null,
      payment_setup_history: [...history, entry],
    } as never, { fields: ["id"] } as never),
  );
  await auditSafely("setup-change", async () =>
    buildPaymentSetupChangedEntry({
      organizationId: b.orgId,
      from: SETUP_NAMES[plan.from],
      to: SETUP_NAMES[to],
      start: b.start,
      actor: await ledgerActorFor(b.orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: entry.at,
    }),
  );
  await postLedgerSafely(b.orgId);
  return { replayed: false, setup: to, posted: plan.charges.length, waiting };
});
