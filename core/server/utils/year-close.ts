/**
 * Year-end adjustments and closing the year, the server half (docs/spec-month-close.md §5, §5.1, §6.1; package C.3).
 *
 * An adjusting entry (typed, loaded, or the board's unpaid bills) waits as a `money_approvals` row of kind
 * `adjust` until a different holder of "approve adjusting entries" approves it; only then does the app write it
 * (rules L33, L37) through `saveDrafts`, so the lock and the closed-year refusal apply. Closing the year writes
 * the closing entry (L34) and the reversals marked "reverse next year", and sets the year closed.
 *
 * `money_approvals.lines` holds the proposal: { type, date, memo, reference, reverse_next_year, made_by, lines | bills }.
 */
import * as sdk from "@directus/sdk";
import { fiscalYearOf, fiscalYearRange } from "../../shared/finance/reports";
import { postL33Adjusting, postL37UnpaidBills, type DraftEntry } from "../../shared/ledger/rules";
import { adjustingApprovalRefusal, checkAdjustingInput, madeByOf, signedLines, type AdjustingInput } from "../../shared/ledger/close/adjusting";
import { checkUnpaidBills, suggestUnpaidBills, unpaidBillsState, type UnpaidBill, type UnpaidBillsAnswer } from "../../shared/ledger/close/unpaid-bills";
import { fiscalYearsCovered, periodsOfYear, planYearClose, readyFingerprint, tierRecordFor, yearCloseReadiness, yearCloseRefusal, type ReversibleAdjustment, type YearLine } from "../../shared/ledger/close/year-close";
import { holdersOf, isOfficerOrBoard } from "../../shared/ledger/close/grants";
import { CloseRefusal, type CloseContext } from "./month-close";
import { lockedPeriodsOf, readStored, saveDrafts, type LedgerClient } from "./ledger-writer";

const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);
const createItem = (...a: unknown[]) => (sdk as any).createItem(...a);
const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const readAll = async (client: LedgerClient, collection: string, query: Record<string, unknown>): Promise<any[]> => ((await client.request(readItems(collection, { limit: -1, ...query }))) ?? []) as any[];

export interface YearFacts {
  org: { fiscal_year_start_month: number | null };
  funds: Array<{ id: string; name: string; kind: string }>;
  operatingFund: string;
}

export async function loadYearFacts(client: LedgerClient, orgId: string): Promise<YearFacts> {
  const [org] = await readAll(client, "hoa_organizations", { fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } } });
  const funds = await readAll(client, "finance_funds", { fields: ["id", "name", "kind"], filter: { organization: { _eq: orgId } } });
  const operatingFund = funds.find((f) => f.kind === "operating")?.id;
  if (!operatingFund) throw new CloseRefusal("This community has no Operating fund.", 409);
  return { org: org ?? { fiscal_year_start_month: null }, funds, operatingFund };
}

/** The fiscal year holding `date`, its `ledger_years` row created when there is none. */
export async function ensureYear(client: LedgerClient, ctx: CloseContext, facts: YearFacts, date: string): Promise<{ id: string; fiscal_year: number; starts_on: string; ends_on: string; state: "open" | "closed"; unpaid_bills: string | null }> {
  const start = facts.org.fiscal_year_start_month ?? 1;
  const fy = fiscalYearOf(date, start);
  const range = fiscalYearRange(fy, start);
  const [row] = await readAll(client, "ledger_years", { fields: ["id", "fiscal_year", "starts_on", "ends_on", "state", "unpaid_bills"], filter: { organization: { _eq: ctx.orgId }, fiscal_year: { _eq: fy } }, limit: 1 });
  if (row) return { ...row, starts_on: String(row.starts_on ?? range.start).slice(0, 10), ends_on: String(row.ends_on ?? range.end).slice(0, 10) };
  const made = (await client.request(createItem("ledger_years", { organization: ctx.orgId, fiscal_year: fy, scope_key: `${ctx.orgId}:${fy}`, starts_on: range.start, ends_on: range.end, state: "open", unpaid_bills: "not_answered" }))) as { id: string };
  return { id: made.id, fiscal_year: fy, starts_on: range.start, ends_on: range.end, state: "open", unpaid_bills: "not_answered" };
}

const needActor = (ctx: CloseContext) => {
  if (!ctx.actor) throw new CloseRefusal("Only a member of this community can do this.", 403);
  return ctx.actor;
};

const STALE_WORDS = "Something changed after this was marked ready. Mark it ready again.";

/** Is this login on the board or an officer now (read from the people loaded for the close)? */
const officerNow = (ctx: CloseContext, userId: string) => ctx.people.some((p) => (p.userId ?? p.memberId) === userId && isOfficerOrBoard(p));

/** Everyone who holds the right to approve adjustments, by login. */
const holderIds = (ctx: CloseContext) => new Set(holdersOf(ctx.people, ctx.rows, ["adjust_approve"]).map((p) => p.userId ?? p.memberId));

export async function proposeAdjusting(client: LedgerClient, ctx: CloseContext, input: AdjustingInput): Promise<{ approval: string }> {
  const actor = needActor(ctx);
  if (!actor.grants.has("adjust_approve")) throw new CloseRefusal("You do not hold the right to enter year-end adjustments.", 403);
  const facts = await loadYearFacts(client, ctx.orgId);
  const year = await ensureYear(client, ctx, facts, input.date);
  const problems = checkAdjustingInput(input, { fundIds: new Set(facts.funds.map((f) => f.id)), fiscalYear: { starts_on: year.starts_on, ends_on: year.ends_on, closed: year.state === "closed" } });
  if (problems.length) throw new CloseRefusal(problems.map((p) => p.message).join(" "), 400);
  const madeBy = madeByOf(!actor.officerOrBoard);
  const row = (await client.request(
    createItem("money_approvals", { organization: ctx.orgId, kind: "adjust", state: "pending", round: 1, requested_by: actor.userId, reason: input.memo ?? null, lines: { type: "adjusting", ...input, made_by: madeBy } }),
  )) as { id: string };
  return { approval: row.id };
}

/** The board's unpaid bills: "none" is recorded at once (no money moves); bills wait for a second person. */
export async function answerUnpaidBills(client: LedgerClient, ctx: CloseContext, date: string, answer: UnpaidBillsAnswer): Promise<{ approval: string | null }> {
  const actor = needActor(ctx);
  if (!actor.grants.has("month_check") && !actor.grants.has("adjust_approve")) throw new CloseRefusal("You do not hold the right to answer this.", 403);
  const facts = await loadYearFacts(client, ctx.orgId);
  const year = await ensureYear(client, ctx, facts, date);
  if (year.state === "closed") throw new CloseRefusal("This fiscal year is closed.", 409);
  const problems = checkUnpaidBills(answer, year.ends_on, new Set(facts.funds.map((f) => f.id)), facts.operatingFund);
  if (problems.length) throw new CloseRefusal(problems.join(" "), 400);
  if (answer.kind === "none") {
    await client.request(updateItem("ledger_years", year.id, { unpaid_bills: "none" }));
    return { approval: null };
  }
  const row = (await client.request(
    createItem("money_approvals", { organization: ctx.orgId, kind: "adjust", state: "pending", round: 1, requested_by: actor.userId, reason: "Unpaid bills at year end", lines: { type: "unpaid_bills", date: year.ends_on, reverse_next_year: true, made_by: "board", bills: answer.bills } }),
  )) as { id: string };
  return { approval: row.id };
}

/** The refusal the approve route would give this actor for this approval, or null when they may decide it (shared with the Year End view so the screen never offers a button the route refuses). */
function approvalRefusalFor(ctx: CloseContext, row: { requested_by?: unknown; lines?: any }): { text: string; status: number } | null {
  const actor = needActor(ctx);
  const author = idOf(row.requested_by) ?? "";
  // The board's unpaid bills may also be approved by a holder of "sign off a month" (spec §5.1).
  const unpaid = row.lines?.type === "unpaid_bills";
  const holds = actor.grants.has("adjust_approve") || (unpaid && actor.grants.has("month_signoff"));
  const holders = holderIds(ctx);
  const text = adjustingApprovalRefusal({ author, approver: actor.userId, approverHoldsGrant: holds, holders: unpaid ? new Set([...holders, ...holdersOf(ctx.people, ctx.rows, ["month_signoff"]).map((p) => p.userId ?? p.memberId)]) : holders, approverIsOfficerOrBoard: actor.officerOrBoard });
  return text ? { text, status: holds ? 409 : 403 } : null;
}

export async function decideAdjusting(client: LedgerClient, ctx: CloseContext, approvalId: string, decision: "approve" | "reject"): Promise<{ state: "approved" | "rejected" }> {
  const actor = needActor(ctx);
  const [row] = await readAll(client, "money_approvals", { fields: ["id", "kind", "state", "requested_by", "lines"], filter: { organization: { _eq: ctx.orgId }, id: { _eq: approvalId }, kind: { _eq: "adjust" } }, limit: 1 });
  if (!row) throw new CloseRefusal("That adjustment was not found.", 404);
  if (row.state !== "pending") throw new CloseRefusal("This adjustment is already settled.", 409);
  const author = idOf(row.requested_by) ?? "";
  const refusal = approvalRefusalFor(ctx, row);
  if (refusal) throw new CloseRefusal(refusal.text, refusal.status);
  const now = new Date().toISOString();
  if (decision === "reject") {
    await client.request(updateItem("money_approvals", approvalId, { state: "rejected", decided_at: now }));
    return { state: "rejected" };
  }
  const facts = await loadYearFacts(client, ctx.orgId);
  const p = row.lines as Record<string, any>;
  const year = await ensureYear(client, ctx, facts, String(p.date));
  const draft: DraftEntry =
    p.type === "unpaid_bills"
      ? postL37UnpaidBills({ approval: approvalId, year_end: year.ends_on, author, bills: (p.bills as UnpaidBill[]).map((b) => ({ category: b.category, fund: b.fund, amount_cents: b.amount_cents })) }, { operatingFund: facts.operatingFund })
      : postL33Adjusting({ approval: approvalId, date: p.date, author, made_by: p.made_by === "accountant" ? "accountant" : "board", lines: signedLines(p as AdjustingInput), memo: p.memo ?? null, reverse_next_year: !!p.reverse_next_year }, { operatingFund: facts.operatingFund });
  const years = await readAll(client, "ledger_years", { fields: ["id", "fiscal_year", "starts_on", "ends_on", "state"], filter: { organization: { _eq: ctx.orgId } } });
  await saveDrafts(client, ctx.orgId, [{ ...draft, memo: draft.memo ?? (p.type === "unpaid_bills" ? "Unpaid bills at year end" : null) }], { locked: lockedPeriodsOf(ctx.periods, years), years });
  await client.request(updateItem("money_approvals", approvalId, { state: "approved", decided_at: now, executed_at: now, execution: { decided_by: actor.userId, source_key: draft.source_key } }));
  if (p.type === "unpaid_bills") await client.request(updateItem("ledger_years", year.id, { unpaid_bills: "entered" }));
  return { state: "approved" };
}

/** What the Year End screen may offer this viewer for a waiting entry: the same rule the approve route applies, with its words. */
function decideAnswer(ctx: CloseContext, row: { requested_by?: unknown; lines?: any }): { ok: boolean; why: string | null } {
  if (!ctx.actor) return { ok: false, why: null };
  const r = approvalRefusalFor(ctx, row);
  return r ? { ok: false, why: r.text } : { ok: true, why: null };
}

export interface YearView {
  year: { id: string; fiscal_year: number; starts_on: string; ends_on: string; state: "open" | "closed" };
  ready: { ok: boolean; problems: string[] };
  unpaidBills: string;
  pending: Array<{ id: string; type: string; date: string; memo: string | null; author: string | null; total_cents: number; mine: boolean; decide: { ok: boolean; why: string | null } }>;
  suggestions: Array<UnpaidBill & { source: string; why: string }>;
  accrued: Array<{ id: string; total_cents: number; made_by: string }>;
  accountantMayDoThis: boolean;
  months: Array<{ period: string; state: string }>;
  /** The community's funds, for the pickers on the year-end screen. */
  funds: Array<{ id: string; name: string; operating: boolean }>;
  /** What the caller's grants let them do here, so the screen offers only that. */
  can: { answer: boolean; adjust: boolean; approveBills: boolean; close: boolean };
  /** Who marked the year ready for review, when someone has; `closeWhy` is what stops this viewer closing it now. */
  closeRequest: { id: string; by: string; mine: boolean; stale: boolean } | null;
  closeWhy: string | null;
  /** Every year the books cover, for the year picker (the earliest month on file up to this one). */
  years: number[];
  /** The month the community's fiscal year starts in (1 = January); a fiscal year is named by the year it ends in. */
  fiscalStartMonth: number;
}

export async function loadYearView(client: LedgerClient, ctx: CloseContext, date: string): Promise<YearView> {
  const facts = await loadYearFacts(client, ctx.orgId);
  const year = await ensureYear(client, ctx, facts, date);
  const org = { organization: { _eq: ctx.orgId } };
  const adjusts = await readAll(client, "money_approvals", { fields: ["id", "state", "requested_by", "lines", "reason"], filter: { ...org, kind: { _eq: "adjust" }, state: { _in: ["pending", "approved"] } } });
  const mineIn = adjusts.filter((a) => a.lines?.date >= year.starts_on && a.lines?.date <= year.ends_on);
  const pending = mineIn.filter((a) => a.state === "pending");
  const total = (a: any) => (a.lines?.type === "unpaid_bills" ? (a.lines.bills as UnpaidBill[]).reduce((s, b) => s + b.amount_cents, 0) : (a.lines?.lines ?? []).reduce((s: number, l: any) => s + (l.debit_cents ?? 0), 0));
  const expenses = await readAll(client, "payment_expenses", { fields: ["id", "status", "category", "fund", "amount", "expense_date", "paid_date", "vendor"], filter: org });
  const suggestions = suggestUnpaidBills({
    yearStart: year.starts_on,
    yearEnd: year.ends_on,
    expenses: expenses.map((e) => ({ id: e.id, status: e.status, category: e.category ?? null, fund: idOf(e.fund), amount_cents: Math.round(Number(e.amount) * 100), date: String(e.expense_date ?? e.paid_date ?? "").slice(0, 10), paid_date: e.paid_date ? String(e.paid_date).slice(0, 10) : null, vendor_id: idOf(e.vendor), vendor: null })),
  });
  const signedOff = new Set(ctx.periods.filter((p) => p.state === "signed_off").map((p) => p.period));
  const accrued = mineIn.filter((a) => a.state === "approved" && a.lines?.type === "unpaid_bills");
  const accountantEntered = mineIn.some((a) => a.state === "approved" && a.lines?.made_by === "accountant");
  const unpaid = unpaidBillsState({ answer: year.unpaid_bills === "none" ? { kind: "none" } : accrued.length ? { kind: "bills", bills: [] } : null, accountantEntered });
  const request = adjusts.find((a) => a.state === "pending" && a.lines?.type === "close_request" && Number(a.lines.fiscal_year) === year.fiscal_year) ?? null;
  const fingerprint = readyFingerprint(mineIn.map((a) => ({ id: a.id as string, state: a.state as string })), year.unpaid_bills ?? "not_answered");
  const closeRequest = request ? { id: request.id as string, by: idOf(request.requested_by) ?? "", mine: idOf(request.requested_by) === ctx.actor?.userId, stale: request.lines?.fingerprint !== fingerprint } : null;
  const closeWhy = closeRequest?.stale ? STALE_WORDS : ctx.actor ? yearCloseRefusal({ ask: closeRequest ? { userId: closeRequest.by, officerOrBoard: officerNow(ctx, closeRequest.by) } : null, closer: { userId: ctx.actor.userId, officerOrBoard: ctx.actor.officerOrBoard } }) : null;
  const years = fiscalYearsCovered(ctx.periods.map((p) => String(p.period)), year.fiscal_year, facts.org.fiscal_year_start_month ?? 1);
  return {
    closeRequest,
    closeWhy,
    years,
    fiscalStartMonth: facts.org.fiscal_year_start_month ?? 1,
    year: { id: year.id, fiscal_year: year.fiscal_year, starts_on: year.starts_on, ends_on: year.ends_on, state: year.state },
    ready: yearCloseReadiness({ year, signedOff, pendingAdjustments: pending.length, unpaidBills: unpaid, alreadyClosed: year.state === "closed" }),
    unpaidBills: unpaid,
    pending: pending.map((a) => ({ id: a.id, type: a.lines?.type ?? "adjusting", date: a.lines?.date, memo: a.reason ?? a.lines?.memo ?? null, author: idOf(a.requested_by), total_cents: total(a), mine: idOf(a.requested_by) === ctx.actor?.userId, decide: decideAnswer(ctx, a) })),
    suggestions,
    accrued: accrued.map((a) => ({ id: a.id, total_cents: total(a), made_by: "board" })),
    accountantMayDoThis: ctx.people.some((p) => p.boardTitles.length === 0 && holderIds(ctx).has(p.userId ?? p.memberId)),
    months: periodsOfYear(year).map((p) => ({ period: p, state: ctx.periods.find((x) => x.period === p)?.state ?? "open" })),
    funds: facts.funds.map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund"), operating: f.kind === "operating" })),
    can: {
      answer: !!ctx.actor && (ctx.actor.grants.has("month_check") || ctx.actor.grants.has("adjust_approve")),
      adjust: !!ctx.actor && ctx.actor.grants.has("adjust_approve"),
      approveBills: !!ctx.actor && (ctx.actor.grants.has("adjust_approve") || ctx.actor.grants.has("month_signoff")),
      close: !!ctx.actor && (ctx.actor.grants.has("month_signoff") || ctx.actor.grants.has("adjust_approve")),
    },
  };
}

/** Mark the year ready for review: the first of the two people it takes to close it. Nothing is written to the books. */
export async function markYearReady(client: LedgerClient, ctx: CloseContext, date: string): Promise<{ approval: string }> {
  const actor = needActor(ctx);
  if (!actor.grants.has("month_signoff") && !actor.grants.has("adjust_approve")) throw new CloseRefusal("You do not hold the right to mark a year ready.", 403);
  const view = await loadYearView(client, ctx, date);
  if (view.year.state === "closed") throw new CloseRefusal("This year is already closed.", 409);
  if (!view.ready.ok) throw new CloseRefusal(view.ready.problems.join(" "), 409);
  if (view.closeRequest && !view.closeRequest.stale) throw new CloseRefusal(view.closeRequest.mine ? "You already marked this year ready. A second person closes it." : "This year is already marked ready. Review it and close it.", 409);
  // A mark that lapsed is replaced by this one.
  if (view.closeRequest) await client.request(updateItem("money_approvals", view.closeRequest.id, { state: "rejected", decided_at: new Date().toISOString(), execution: { withdrawn_by: actor.userId, lapsed: true } }));
  const org = { organization: { _eq: ctx.orgId } };
  const adjusts = await readAll(client, "money_approvals", { fields: ["id", "state", "lines"], filter: { ...org, kind: { _eq: "adjust" }, state: { _in: ["pending", "approved"] } } });
  const inYear = adjusts.filter((a) => a.lines?.date >= view.year.starts_on && a.lines?.date <= view.year.ends_on);
  const [yr] = await readAll(client, "ledger_years", { fields: ["unpaid_bills"], filter: { id: { _eq: view.year.id } }, limit: 1 });
  const fingerprint = readyFingerprint(inYear.map((a) => ({ id: a.id, state: a.state })), yr?.unpaid_bills ?? "not_answered");
  const row = (await client.request(createItem("money_approvals", { organization: ctx.orgId, kind: "adjust", state: "pending", round: 1, requested_by: actor.userId, reason: "Year ready to close", lines: { type: "close_request", fiscal_year: view.year.fiscal_year, fingerprint } }))) as { id: string };
  return { approval: row.id };
}

/** Take the "ready" mark back: whoever marked it, or anyone else who may close. Writes nothing to the books. */
export async function withdrawYearReady(client: LedgerClient, ctx: CloseContext, date: string): Promise<{ withdrawn: true }> {
  const actor = needActor(ctx);
  if (!actor.grants.has("month_signoff") && !actor.grants.has("adjust_approve")) throw new CloseRefusal("You do not hold the right to take that back.", 403);
  const view = await loadYearView(client, ctx, date);
  if (view.year.state === "closed") throw new CloseRefusal("This year is already closed.", 409);
  if (!view.closeRequest) throw new CloseRefusal("This year is not marked ready.", 409);
  await client.request(updateItem("money_approvals", view.closeRequest.id, { state: "rejected", decided_at: new Date().toISOString(), execution: { withdrawn_by: actor.userId } }));
  return { withdrawn: true };
}

/** Close the fiscal year holding `date`: the closing entry, the reversals marked for next year, then the year `closed`. */
export async function closeYear(client: LedgerClient, ctx: CloseContext, date: string): Promise<{ closing: boolean; reversals: number }> {
  const actor = needActor(ctx);
  if (!actor.grants.has("month_signoff") && !actor.grants.has("adjust_approve")) throw new CloseRefusal("You do not hold the right to close a year.", 403);
  const view = await loadYearView(client, ctx, date);
  if (!view.ready.ok) throw new CloseRefusal(view.ready.problems.join(" "), 409);
  // Two people (S16): the one who marked it ready, and a different one; a board member among them.
  if (view.closeWhy) throw new CloseRefusal(view.closeWhy, 409);
  const y = view.year;
  const org = { organization: { _eq: ctx.orgId } };
  const entries = await readAll(client, "ledger_entries", { fields: ["id", "kind", "source_key", "entry_date"], filter: { ...org, entry_date: { _gte: y.starts_on, _lte: y.ends_on } } });
  const ids = new Set(entries.map((e) => e.id));
  const lines = (await readAll(client, "ledger_lines", { fields: ["entry", "fund", "account", "amount_cents", "entry_date", "bank_account", "counter_fund", "charge", "member", "unit"], filter: { ...org, entry_date: { _gte: y.starts_on, _lte: y.ends_on } } })).filter((l) => ids.has(idOf(l.entry)!));
  const kindOf = new Map(entries.map((e) => [e.id, e.kind]));
  const yearLines: YearLine[] = lines.map((l) => ({ fund: idOf(l.fund)!, account: l.account, amount_cents: Number(l.amount_cents), date: String(l.entry_date).slice(0, 10), kind: kindOf.get(idOf(l.entry)!) ?? "event" }));
  const approvals = await readAll(client, "money_approvals", { fields: ["id", "requested_by", "lines"], filter: { ...org, kind: { _eq: "adjust" }, state: { _eq: "approved" } } });
  const stored = await readStored(client, ctx.orgId);
  const reversible: ReversibleAdjustment[] = [];
  for (const a of approvals) {
    if (!a.lines?.reverse_next_year || a.lines.date < y.starts_on || a.lines.date > y.ends_on) continue;
    const rule = a.lines.type === "unpaid_bills" ? "L37" : "L33";
    const key = `${rule}:money_approvals:${a.id}`;
    const e = stored.find((s) => s.source_key === key);
    if (!e || stored.some((s) => s.reverses === e.id)) continue;
    reversible.push({ source_key: key, rule, entry_date: String(e.entry_date ?? a.lines.date).slice(0, 10), made_by: a.lines.made_by === "accountant" ? "accountant" : "board", approval: a.id, author: idOf(a.requested_by), lines: e.lines.map((l) => ({ account: l.account as never, fund: l.fund, amount_cents: l.amount_cents, bank_account: l.bank_account, counter_fund: l.counter_fund, charge: l.charge, member: l.member })) });
  }
  const plan = planYearClose({ year: { id: y.id, fiscal_year: y.fiscal_year, starts_on: y.starts_on, ends_on: y.ends_on }, lines: yearLines, reversible });
  const years = await readAll(client, "ledger_years", { fields: ["id", "fiscal_year", "starts_on", "ends_on", "state"], filter: org });
  const locked = lockedPeriodsOf(ctx.periods, years);
  const storedIds = new Map(stored.map((s) => [s.source_key, s.id]));
  // The closing entry first, in the year being closed; the reversals belong to next year.
  if (plan.closing) await saveDrafts(client, ctx.orgId, [plan.closing], { locked, years, storedIds });
  if (plan.reversals.length) await saveDrafts(client, ctx.orgId, plan.reversals, { locked, years, storedIds });
  // The tier the year closed under, kept so a later change to the rules rows does not change what this year was (spec §8).
  const [orgRow] = await readAll(client, "hoa_organizations", { fields: ["governing_law"], filter: { id: { _eq: ctx.orgId } }, limit: 1 });
  const rules = await readAll(client, "jurisdiction_rules", { fields: ["id", "jurisdiction", "community_kind", "rule", "effective_from", "effective_to", "data"] });
  const parcels = (await readAll(client, "hoa_units", { fields: ["id"], filter: org })).length;
  const tier = tierRecordFor({ rows: rules, governingLaw: orgRow?.governing_law ?? null, yearEnd: y.ends_on, lines: yearLines.filter((l) => l.kind !== "closing" && l.date >= y.starts_on && l.date <= y.ends_on), parcels });
  await client.request(updateItem("ledger_years", y.id, { state: "closed", closed_by: actor.userId, closed_at: new Date().toISOString(), ...(tier.tier ? { tier_rule: tier.tier_rule, tier: tier.tier, revenue_cents: tier.revenue_cents } : {}) }));
  if (view.closeRequest) await client.request(updateItem("money_approvals", view.closeRequest.id, { state: "approved", decided_at: new Date().toISOString(), execution: { decided_by: actor.userId } }));
  return { closing: !!plan.closing, reversals: plan.reversals.length };
}
