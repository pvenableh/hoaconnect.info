/**
 * POST /api/org/funds/sweep/moved — { orgId, fromFundId, toFundId, amountCents }
 * (docs/spec-fund-routing.md §6, "I Moved It"): the board moved the money at
 * its bank. One `fund_transfers` row (`kind: bank_move`, the two feed accounts
 * when the feed has them, `date` the day it was moved), `proposed`, under the
 * same approval rule as any transfer. The bank's pair of rows links to it
 * (bank/matches/transfer.post); with no feed account on a side it is done on
 * approval (money-approvals settleTransfer).
 *
 * The suggestion is recomputed here; `amountCents` is only what the card
 * showed, and may not exceed what is owed. While a move between the two funds
 * is open, asking again answers it (`already`) and writes nothing.
 *
 * Who: canMoveFunds (an admin, a board seat, a manager with the billing grant), then the payments or funds module, not while QuickBooks
 * leads, never in the demo.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { sweepAccountFor, type SweepSuggestion } from "#core/shared/funds/sweep";
import { readSweepState, type SweepState } from "#core/server/utils/fund-sweep";
import { transferSubject } from "#core/server/utils/money-approvals";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    fromFundId: z.string().min(1, "Pick the fund the money left."),
    toFundId: z.string().min(1, "Pick the fund the money entered."),
    amountCents: z.number().int().positive().max(10_000_000_000),
  })
  .strict();

const refuse = (statusCode: 400 | 403 | 409, reason: string, message: string): never => {
  throw createError({ statusCode, statusMessage: message, message, data: { reason } });
};

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function reasonFor(state: SweepState, item: SweepSuggestion, movedOn: string): string {
  const name = String(state.funds.find((f) => f.id === item.fundId)?.name ?? "the fund");
  if (item.reason === "returned_payment") {
    return `A returned payment: ${name} holds money that is Operating's. Check with your attorney before taking money out of a reserve account. Moved at the bank ${day(movedOn)}.`;
  }
  const n = item.payments.length;
  const since = item.since ? ` since ${day(item.since)}` : "";
  return `${name}'s share of ${n === 1 ? "1 payment" : `${n} payments`}${since}. Moved at the bank ${day(movedOn)}.`;
}

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) refuse(400, "bad_move", parsed.error!.issues[0]?.message ?? "Check the form.");
  const { orgId, fromFundId, toFundId, amountCents } = parsed.data!;
  const viewer = await requireFundMove(event, orgId);
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  await requireOurs(orgId, "fund");
  if (await isDemoOrg(orgId)) refuse(403, "demo", "Money can't be moved in the demo.");

  const state = (await fundsOnFor(event, orgId)) ? await readSweepState(orgId) : null;
  const item = state?.items.find((i) => i.fromFundId === fromFundId && i.toFundId === toFundId);
  if (!state || !item) return refuse(409, "nothing_to_move", "There is nothing to move between those funds now.");
  if (item.waiting) return { transfer: { id: item.waiting.transferId }, already: true };
  if (amountCents > item.owedCents) refuse(409, "amount_changed", "The amount has changed. Reload and check it.");

  const funds = await ensureFunds(orgId);
  // A returned payment comes out of a closed fund, which resolveFund refuses: its id is the computed item's own.
  const fromId = item.reason === "returned_payment" ? fromFundId : (await resolveFund(orgId, fromFundId, funds)).id;
  const toId = (await resolveFund(orgId, toFundId, funds)).id;

  const movedOn = localIsoDate(orgTimeZone({ timezone: state.timezone }), new Date());
  const amount = fromCents(amountCents);
  const reason = reasonFor(state, item, movedOn);
  const row = await createAs(
    "fund_transfers",
    {
      organization: orgId, from_fund: fromId, to_fund: toId, amount, reason, status: "proposed", proposed_by: viewer.userId,
      source: "manual", kind: "bank_move", date: movedOn,
      from_account: sweepAccountFor(state.accounts, fromId, state.operatingFundId)?.id ?? null,
      to_account: sweepAccountFor(state.accounts, toId, state.operatingFundId)?.id ?? null,
    },
    viewer.userId,
    { query: { fields: ["id", "from_fund", "to_fund", "amount", "reason", "status", "kind", "proposed_by", "date_created"] } }
  );
  const transferId = String(row.id);
  const d = getTypedDirectus();
  const voidIt = () => d.request(updateItem("fund_transfers" as never, transferId as never, { status: "void" } as never)).catch(() => null);

  // Two clicks at once: the first row stands, the other voids itself before anyone is asked.
  const open = ((await d.request(
    readItems("fund_transfers" as never, {
      filter: {
        organization: { _eq: orgId }, from_fund: { _eq: fromId }, to_fund: { _eq: toId },
        status: { _in: ["proposed", "approved"] }, kind: { _eq: "bank_move" },
      } as never,
      fields: ["id", "date_created", "amount"] as never,
      limit: -1,
    })
  )) ?? []) as any[];
  const first = [...open].sort((a, b) => String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")) || String(a.id).localeCompare(String(b.id)))[0];
  if (first && String(first.id) !== transferId && cents(first.amount) > 0) {
    await voidIt();
    return { transfer: { id: String(first.id) }, already: true };
  }

  const seats = await loadCurrentSeats(orgId);
  let opened;
  try {
    opened = await openApproval({ orgId, kind: "transfer", transfer: transferId, round: 1, requestedBy: viewer.userId, excluded: [], reason, seats });
    await d.request(updateItem("fund_transfers" as never, transferId as never, { approval: opened.approval.id } as never));
  } catch (e) {
    // A transfer nobody can decide must not sit proposed.
    await voidIt();
    throw e;
  }
  await notifyApprovers({
    orgId,
    approval: opened.approval,
    view: opened.view,
    transfer: await transferSubject(orgId, row),
    origin: await safeRequestOrigin(event).catch(() => null),
  });
  await postLedgerFor(orgId);
  return {
    transfer: { id: transferId, approval: opened.approval.id, from_fund: fromId, to_fund: toId, amount, status: "proposed", date: movedOn },
    already: false,
  };
});
