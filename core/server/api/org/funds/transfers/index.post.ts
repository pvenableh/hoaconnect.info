/**
 * POST /api/org/funds/transfers — { orgId, transfer: { from_fund, to_fund,
 * amount, reason, kind? } } (docs/spec-funds.md §4, Q8): propose moving money
 * between two funds, or, as `kind: bank_move`, a fund's own money to its bank
 * (no balance changes). `fund_move` when not said. money:enter (an admin, a board seat, a manager with Projects).
 *
 * The funds must be different, both this community's and both open (400 each;
 * a foreign fund answers as a missing one). The transfer starts `proposed`
 * and opens a `transfer` approval under the same rule as spending: whoever
 * proposes cannot decide it. The approvers are told. Nothing reaches the
 * Ledger until it is recorded done (done.post.ts); each decision does
 * (money_decision). The author is set in a second write (create-as.ts).
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { TRANSFER_KINDS } from "#core/shared/funds/bank-move";
import { transferSubject } from "#core/server/utils/money-approvals";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    transfer: z
      .object({
        from_fund: z.string().min(1, "Pick the fund the money leaves."),
        to_fund: z.string().min(1, "Pick the fund the money enters."),
        amount: z
          .number({ message: "Use a number." })
          .finite()
          .positive("A transfer is over zero.")
          .max(100_000_000, "That is more than a transfer can hold.")
          .refine((n) => Math.round(n * 100) / 100 === n, "Use dollars and cents."),
        reason: z.string().trim().min(1, "Say why the money moves.").max(1000, "Keep the reason to 1000 characters."),
        kind: z.enum(TRANSFER_KINDS, { message: "Say what the money is." }).default("fund_move"),
      })
      .strict(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, transfer: t } = parsed.data;
  const viewer = await requireMoneyEnter(event, orgId);
  await requireModule(event, orgId, "funds");

  if (t.from_fund === t.to_fund) throw createError({ statusCode: 400, message: "Pick two different funds." });
  const funds = await ensureFunds(orgId);
  const from = await resolveFund(orgId, t.from_fund, funds);
  const to = await resolveFund(orgId, t.to_fund, funds);

  const row = await createAs(
    "fund_transfers",
    { organization: orgId, from_fund: from.id, to_fund: to.id, amount: t.amount, reason: t.reason, kind: t.kind, status: "proposed", proposed_by: viewer.userId },
    viewer.userId,
    { query: { fields: ["id", "from_fund", "to_fund", "amount", "reason", "status", "kind", "proposed_by", "date_created"] } }
  );

  const seats = await loadCurrentSeats(orgId);
  let opened;
  try {
    opened = await openApproval({ orgId, kind: "transfer", transfer: String(row.id), round: 1, requestedBy: viewer.userId, excluded: [], reason: t.reason, seats });
    await getTypedDirectus().request(updateItem("fund_transfers" as never, row.id as never, { approval: opened.approval.id } as never));
  } catch (e) {
    // A transfer nobody can decide must not sit proposed.
    await getTypedDirectus().request(updateItem("fund_transfers" as never, row.id as never, { status: "void" } as never)).catch(() => null);
    throw e;
  }
  const { approval, view } = opened;
  await notifyApprovers({
    orgId,
    approval,
    view,
    transfer: await transferSubject(orgId, row),
    origin: await safeRequestOrigin(event).catch(() => null),
  });
  return {
    transfer: { id: row.id, from_fund: from.id, to_fund: to.id, amount: t.amount, reason: t.reason, kind: t.kind, status: "proposed", approval: approval.id },
    approval: { id: approval.id, state: view.state, needed: view.needed },
  };
});
