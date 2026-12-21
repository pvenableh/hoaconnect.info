/**
 * GET /api/org/funds/transfers?orgId= — the community's fund transfers, newest
 * first, with each one's funds named and its approval's state
 * (docs/spec-funds.md §4). money:read, or canMoveFunds (an admin, a board seat, a
 * manager with the billing grant, who records the move at the bank). One Directus
 * request: the transfers and the funds' names ride in one batch.
 */
export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const asked = String(getQuery(event).orgId ?? "");
  const orgId = asked && (await canMoveFunds(event, asked)) ? asked : await requireMoneyRead(event, asked);
  await requireAnyModule(event, orgId, ["payments", "expenses", "funds"]);
  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    transfers: {
      collection: "fund_transfers",
      fields: [
        "id", "from_fund", "to_fund", "amount", "date", "reason", "status", "kind", "reference", "proposed_by", "done_by", "date_created",
        "approval.id", "approval.state", "approval.needed", "approval.round",
      ],
      filter: org,
      sort: ["-date_created"],
      limit: moneyLimit(event, 100),
    },
    funds: { collection: "finance_funds", fields: ["id", "name"], filter: org, limit: -1 },
  } as any)) as { transfers: any[]; funds: any[] };

  const idOf = (v: any) => (v == null ? null : typeof v === "object" ? String(v.id ?? "") || null : String(v));
  const names = new Map(read.funds.map((f) => [String(f.id), String(f.name)]));
  return {
    transfers: read.transfers.map((t) => ({
      id: t.id,
      from_fund: idOf(t.from_fund),
      from_name: names.get(idOf(t.from_fund) ?? "") ?? null,
      to_fund: idOf(t.to_fund),
      to_name: names.get(idOf(t.to_fund) ?? "") ?? null,
      amount: Number(t.amount),
      date: t.date ?? null,
      reason: t.reason,
      status: t.status,
      kind: t.kind === "bank_move" ? "bank_move" : "fund_move",
      reference: t.reference ?? null,
      proposed_by: idOf(t.proposed_by),
      done_by: idOf(t.done_by),
      date_created: t.date_created ?? null,
      approval: idOf(t.approval)
        ? { id: idOf(t.approval), state: t.approval?.state ?? null, needed: t.approval?.needed ?? null, round: t.approval?.round ?? 1 }
        : null,
    })),
  };
});
