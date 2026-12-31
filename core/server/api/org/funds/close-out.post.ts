/**
 * POST /api/org/funds/close-out — { orgId, fundId, kind: "return" | "credit",
 * decided_on, meeting? } (docs/plan-payment-options.md §3.7, 718.116(10)):
 * what the board decided for the money left in a finished special assessment.
 * Admins only. Records the decision and the amount on the fund; it moves and
 * credits nothing itself (the board returns it at the bank, or staff give the
 * credits). Open charges first (409), and once only (409). PAYMENT_OPTIONS.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { fundBalances, type FundRow } from "#core/shared/funds/balances";
import { cents } from "#core/shared/money/charge-corrections";
import { localIsoDate } from "#core/shared/org-timezone";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { readFundRules } from "#core/server/utils/fund-rules";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    fundId: z.string().min(1, "Pick the fund."),
    kind: z.enum(["return", "credit"], { message: "Say whether the money is returned or credited." }),
    decided_on: z.string().date("Use a date like 2026-12-01."),
    meeting: z.string().trim().max(200, "Keep it to 200 characters.").nullable().optional(),
  })
  .strict();

const conflict = (message: string) => createError({ statusCode: 409, message });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, fundId, kind, decided_on, meeting } = parsed.data;
  const admin = await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "funds");
  if (!paymentOptionsOn()) {
    throw createError({ statusCode: 503, statusMessage: "payment_options_not_ready", message: "Close-outs are not set up yet." });
  }
  const rules = await readFundRules(orgId);
  const fund = rules.funds.find((f) => f.id === fundId);
  if (!fund) throw createError({ statusCode: 404, message: "Fund not found" });
  if (fund.kind !== "special_assessment") throw createError({ statusCode: 400, message: "Only a special assessment is closed out." });
  if (fund.status === "closed") throw conflict("A closed fund stays closed.");
  if (fund.close_out) throw conflict("This assessment's surplus is already decided.");
  if (decided_on > localIsoDate("America/New_York", new Date())) throw createError({ statusCode: 400, message: "That date has not happened yet." });

  const rows = await readFundRows(orgId, {
    extra: {
      open: { collection: "payment_requests", fields: ["id"], filter: { organization: { _eq: orgId }, fund: { _eq: fundId }, status: { _in: ["draft", "active", "partially_paid", "overdue"] } }, limit: 1 },
    },
  });
  if (rows.open?.length) throw conflict("This fund still has open charges. Collect, waive or withdraw them first.");
  const balance = fundBalances({ funds: rows.funds as FundRow[], allocations: rows.allocations, expenses: rows.expenses, transfers: rows.transfers, coveredFees: rows.coveredFees, loans: rows.loans }).find((b) => b.fundId === fundId)?.balance ?? 0;
  if (cents(balance) <= 0) throw conflict("Nothing is left in this assessment.");

  const close_out = { kind, cents: cents(balance), meeting: meeting || null, decided_on, by: admin.userId, at: new Date().toISOString() };
  await getTypedDirectus().request(updateItem("finance_funds" as never, fundId as never, { close_out } as never));
  await postLedgerSafely(orgId);
  return { close_out };
});
