/**
 * GET /api/org/money/approvals?orgId=&view=open|awaiting-me|all — the
 * community's money approvals with their subject, the rule's view now and
 * `canDecide` for the caller (money:read: every board seat, admins), and
 * `boardSeat`, whether the caller holds one.
 * docs/spec-money-approvals.md.
 */
/** Year-end adjustments and reopenings are decided on the year-close and month screens, by their own grants. */
const YEAR_END_KINDS = ["adjust", "reopen"];

export default defineEventHandler(async (event) => {
  const view = String(getQuery(event).view || "open");
  if (!["open", "awaiting-me", "all"].includes(view)) {
    await requireMoneyRead(event);
    throw createError({ statusCode: 400, message: "view is open, awaiting-me or all" });
  }
  // The list's four reads (approvals, decisions, memberships with their board
  // terms, owed late fees) need only the org, and the memberships and seats
  // they return answer money:read too, so the check costs no reads of its own
  // (Directus serves concurrent reads nearly in turn: each one adds to the
  // wait). Nothing is described or returned until the check passes.
  const queryOrg = String(getQuery(event).orgId ?? "");
  if (!queryOrg) await requireMoneyRead(event); // 401, then 400
  const session = await requireUserSession(event);
  const userId = session?.user?.id ? String(session.user.id) : null;
  // Waiting also keeps an approved credit or refund that has not been carried
  // out, so one that failed can be retried (D-30).
  const unmade = { _and: [{ state: { _eq: "approved" } }, { kind: { _in: ["credit", "refund"] } }, { executed_at: { _null: true } }] };
  const list = await readApprovalList(queryOrg, view === "all" ? {} : { _or: [{ state: { _in: [...OPEN_STATES] } }, unmade] });
  await requireMoneyReadFrom(event, list.members, list.seats);
  // Each kind under its own modules (approval-modules.ts): a Funds-only community sees its opening adjustments.
  const visible = await visibleApprovalKinds(event, queryOrg);

  const items = await describeApprovals(queryOrg, list.rows.filter((r) => !YEAR_END_KINDS.includes(String(r.kind)) && visible(r.kind)).slice(0, moneyLimit(event, 200)), userId, list.seats, list);
  const failed = (i: (typeof items)[number]) => i.state === "approved" && !!(i.subject as any)?.execution?.error && !(i.subject as any).execution.executedAt;
  const open = items.filter((i) => i.state === "pending" || i.state === "cannot_approve" || failed(i));
  return {
    approvals: view === "all" ? items : view === "awaiting-me" ? open.filter((i) => i.canDecide) : open,
    awaitingMe: open.filter((i) => i.canDecide).length,
    // Holds a current board seat: `Review one by one` is the board's only
    // (owner decision 1). From the seats already read, so no read of its own.
    boardSeat: !!userId && list.seats.some((s) => s.userId === userId),
  };
});
