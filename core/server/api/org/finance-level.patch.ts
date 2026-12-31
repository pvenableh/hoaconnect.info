/**
 * PATCH /api/org/finance-level — { orgId, level } (docs/spec-finance-levels.md
 * §4, Decided 1, 6). Admins only. Sets `modules.finance_level`, the one place
 * the level is written: the map is merged (every other key stays), in one read
 * and one write after the batch.
 *
 * Moving down is allowed, the data stays and the answer lists what hides.
 * Records is refused (409) while open charges or active billing schedules
 * remain (`levelChange`). A real change writes the board-only
 * `finance_level_changed` ledger entry; choosing the level already set writes
 * nothing.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { FINANCE_LEVEL_KEY, featureOn, financeLevelOf, isFinanceLevel, levelChange } from "#core/shared/finance/levels";
import { dayInZone, pausedWatermark } from "#core/shared/billing/dues-plan";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { linePaused, linesToPause } from "#core/shared/billing/schedule-fund";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { buildFinanceLevelChangedEntry } from "#core/shared/ledger/entries";

const OPEN_CHARGE = ["draft", "active", "partially_paid", "overdue"];

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    level: z.string().refine(isFinanceLevel, "Pick Records, Collect or Track."),
  })
  .strict();

/** `last_generated_period` moved past the periods that fell due while a line was paused. */
async function passPausedPeriods(orgId: string, funds: FundRow[]): Promise<void> {
  const directus = getTypedDirectus();
  const rows = ((await directus.request(
    readItems("payment_schedules" as never, {
      filter: { organization: { _eq: orgId } },
      fields: ["id", "status", "fund", "cadence", "frequency", "start_date", "end_date", "generate_days_ahead", "last_generated_period", ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
      limit: -1,
    } as never)
  )) ?? []) as any[];
  const today = dayInZone(BILLING_TIMEZONE());
  for (const s of rows) {
    if (s.status !== "active" || !linePaused(funds, s.fund, false)) continue;
    const upTo = pausedWatermark(s, today);
    if (upTo) await directus.request(updateItem("payment_schedules" as never, s.id as never, { last_generated_period: upTo } as never));
  }
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  const to = parsed.data.level as ReturnType<typeof financeLevelOf>;
  await requireAdminAccess(event, orgId);

  const org = { organization: { _eq: orgId } };
  const read = await readFundRows(orgId, {
    extra: {
      org: { collection: "hoa_organizations", fields: ["id", "name", "modules"], filter: { id: { _eq: orgId } }, limit: 1 },
      open: { collection: "payment_requests", fields: ["id"], filter: { ...org, status: { _in: OPEN_CHARGE } }, limit: 1 },
      schedules: {
        collection: "payment_schedules",
        fields: ["id", "status", "fund"],
        filter: { ...org, _or: [{ status: { _eq: "active" } }, { status: { _null: true } }] },
        limit: -1,
      },
    },
  });
  const row = read.org?.[0];
  if (!row) throw createError({ statusCode: 404, message: "Community not found." });
  const modules = row.modules && typeof row.modules === "object" ? (row.modules as Record<string, unknown>) : {};
  const from = financeLevelOf(modules);

  const operating = operatingFundOf(read.funds as FundRow[]);
  const fundsWithBalance = fundBalances({ funds: read.funds as FundRow[], allocations: read.allocations, expenses: read.expenses, transfers: read.transfers, coveredFees: read.coveredFees, loans: read.loans })
    .filter((b) => b.fundId !== operating)
    .map((b) => ({ name: String(read.funds.find((f) => f.id === b.fundId)?.name ?? "Fund"), cents: Math.round(b.balance * 100) }))
    .filter((f) => f.cents !== 0);

  const change = levelChange(from, to, {
    openCharges: read.open?.length ?? 0,
    activeSchedules: read.schedules?.length ?? 0,
    fundsWithBalance,
    linesToPause: linesToPause(read.funds as FundRow[], read.schedules ?? []),
  });
  if (!change.allowed) throw createError({ statusCode: 409, message: change.reason ?? "That level can't be chosen yet." });
  if (from === to && modules[FINANCE_LEVEL_KEY] === to) return { level: to, changed: false, hides: [], warnings: [], recorded: false };

  const next = { ...modules, [FINANCE_LEVEL_KEY]: to };
  // Funds coming back: move each paused dues line past what fell due meanwhile
  // first, so the worker never back-bills it (plan-payments-easy Decided 13).
  // The daily run does the same while paused; this covers a day it did not.
  if (!featureOn(modules, "funds") && featureOn(next, "funds")) await passPausedPeriods(orgId, read.funds as FundRow[]);
  await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, { modules: next } as never));
  if (from === to) return { level: to, changed: false, hides: [], warnings: [], recorded: false };

  let recorded = false;
  try {
    await writeAuditEntry(
      buildFinanceLevelChangedEntry({
        organizationId: orgId,
        organizationName: row.name ?? null,
        from,
        to,
        fundsWithBalance,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
    recorded = true;
  } catch (e) {
    console.error("[finance-level] ledger write failed:", e);
  }
  return { level: to, changed: true, hides: change.hides, warnings: change.warnings, recorded };
});
