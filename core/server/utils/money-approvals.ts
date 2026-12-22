/**
 * Money approvals on the server (docs/spec-money-approvals.md): the seats the
 * rule reads, an approval's view for a caller, opening and settling a round,
 * and who is told. The routes in core/server/api/org/expenses and
 * core/server/api/org/money call these; nothing else writes the two
 * collections, and no Directus policy does either.
 *
 * Reads and writes use the app's token, always filtered by the community.
 */
import { createItem, readItems, updateItem, updateItems } from "@directus/sdk";
import {
  canDecide,
  evaluateApproval,
  officeOf,
  OFFICE_LABELS,
  type Decision,
  type RuleView,
  type Seat,
} from "#core/shared/money/approval-rule";
import { isCurrentBoardTerm, todayUtc } from "#core/shared/roles/role-context";
import { applyCut, cents as toCents, moveRefusal, openLateFees, openLateFeesTotal, remainingCents, fromCents } from "#core/shared/money/charge-corrections";
import {
  waiverPhrase,
  movePhrase,
  buildChargeMovedEntry,
  formatMoney,
  formatDay,
  buildChargeWaivedEntry,
  buildExpenseApprovedEntry,
  buildPaymentPlanApprovedEntry,
  buildExpenseVoidedEntry,
  transferBetween,
  transferPhrase,
  buildFundTransferDoneEntry,
  type TransferSubject,
  chargePhrase,
  expensePhrase,
  nameWithOffice,
  type ChargeSubject,
  type ExpenseSubject,
} from "#core/shared/ledger/entries";
import type { LedgerActor } from "#core/shared/ledger/entry";
import { roleIdOf } from "#core/shared/ops/permissions";
import { planChargeKey, planLines, settleInstallments } from "#core/shared/billing/payment-plan";
import { dueMoves, planScheduleLines, soldOn } from "#core/shared/billing/payment-plan-run";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { createAs } from "./create-as";
import { accountingLead, ownersFor, quickbooksPushOn } from "./quickbooks";
import type { ReadSpec } from "./directus-graphql";
import { expenseCommunity } from "#core/shared/expenses/expense-writes";
import { ledgerActorFor } from "./member-names";
import { orgName } from "./org-name";
import type { H3Event } from "h3";
import { approvalClientKey, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { ANY_APPROVAL_MODULE, kindVisible, modulesForKind } from "#core/shared/money/approval-modules";
import { withdrawItemNotifications } from "./notify";

export type ApprovalKind = "spend" | "void" | "waive" | "move" | "transfer" | "opening" | "credit" | "refund" | "plan";
export type StoredState = "pending" | "approved" | "rejected" | "cannot_approve" | "superseded";

export interface ApprovalRow {
  id: string;
  organization: string;
  kind: ApprovalKind;
  expense: string | null;
  charge: string | null;
  /** A transfer approval's fund transfer. */
  transfer: string | null;
  round: number;
  state: StoredState;
  mode: string | null;
  needed: number | null;
  requested_by: string | null;
  excluded: string[];
  reason: string | null;
  date_created: string | null;
  decided_at: string | null;
  /** A partial waiver's cut; null for all that remains (docs/spec-charge-corrections.md). */
  amount: number | null;
  /** A move's change: { member, unit, from_member, from_unit }. */
  proposed: Record<string, string | null> | null;
  /** An opening approval's adjustment (4.11, docs/spec-payments-desk.md §21.4); a paid-ahead batch's first line. */
  opening_adjustment: string | null;
  /** Refund lines; a paid-ahead batch (PB.A, core/shared/money/paid-ahead.ts `paidAheadBatchOf`); a credit's ask (4.4a). */
  lines?: unknown;
  /** A credit's household (4.4a). */
  member?: string | null;
  /** A refund's payment (4.4a). */
  transaction?: string | null;
  /** A `plan` approval's payment plan (7.1b). */
  payment_plan?: string | null;
  /** When a credit or refund was carried out (4.4a). */
  executed_at?: string | null;
  /** { stripeRefundId?, transactionId?, error?, attempts } (4.4a). */
  execution?: Record<string, unknown> | null;
}

export interface DecisionRow {
  id: string;
  approval: string;
  decided_by: string | null;
  office: string | null;
  decision: "approve" | "reject";
  note: string | null;
  date_created: string | null;
}

export const APPROVAL_FIELDS = [
  "id", "organization", "kind", "expense", "charge", "transfer", "round", "state", "mode", "needed",
  "requested_by", "excluded", "reason", "date_created", "decided_at", "amount", "proposed", "opening_adjustment", "lines",
  "member", "transaction", "executed_at", "execution", "payment_plan",
] as const;
export const DECISION_FIELDS = ["id", "approval", "decided_by", "office", "decision", "note", "date_created"] as const;
export const EXPENSE_SUBJECT_FIELDS = [
  "id", "organization", "title", "vendor", "amount", "category", "status", "entered_by", "approval",
  "paid_by", "paid_date", "paid_reference", "paid_without_approval", "paid_at_bank", "vendor_ref", "void_reason",
  "notes", "description", "expense_date", "receipt", "project.id", "project.title", "project.organization",
] as const;

/** The states an approval can still be decided in. `cannot_approve` reopens when the board changes. */
export const OPEN_STATES: readonly StoredState[] = ["pending", "cannot_approve"];
export const isOpen = (state: unknown) => OPEN_STATES.includes(state as StoredState);

const idOf = (v: unknown): string | null => roleIdOf(v as never) ?? null;
const asIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);

export function normaliseApproval(row: any): ApprovalRow {
  return {
    id: String(row.id),
    organization: idOf(row.organization) ?? "",
    kind: row.kind,
    expense: idOf(row.expense),
    charge: idOf(row.charge),
    transfer: idOf(row.transfer),
    round: Number(row.round ?? 1),
    state: row.state ?? "pending",
    mode: row.mode ?? null,
    needed: row.needed == null ? null : Number(row.needed),
    requested_by: idOf(row.requested_by),
    excluded: asIds(row.excluded),
    reason: row.reason ?? null,
    date_created: row.date_created ?? null,
    decided_at: row.decided_at ?? null,
    amount: row.amount == null || row.amount === "" ? null : Number(row.amount),
    proposed: row.proposed && typeof row.proposed === "object" ? (row.proposed as Record<string, string | null>) : null,
    opening_adjustment: idOf(row.opening_adjustment),
    lines: row.lines ?? null,
    member: idOf(row.member),
    transaction: idOf(row.transaction),
    payment_plan: idOf(row.payment_plan),
    executed_at: row.executed_at ?? null,
    execution: row.execution && typeof row.execution === "object" ? (row.execution as Record<string, unknown>) : null,
  };
}

function normaliseDecision(row: any): DecisionRow {
  return {
    id: String(row.id),
    approval: idOf(row.approval) ?? "",
    decided_by: idOf(row.decided_by),
    office: row.office ?? null,
    decision: row.decision,
    note: row.note ?? null,
    date_created: row.date_created ?? null,
  };
}

/**
 * The community's board seats today: published, current-term
 * `hoa_board_members` rows (isCurrentBoardTerm) whose membership is active
 * and has a login. One row per term; the rule counts a person once.
 */
export async function loadCurrentSeats(orgId: string, today = todayUtc()): Promise<Seat[]> {
  const rows = ((await getTypedDirectus().request(
    readItems("hoa_board_members", {
      filter: {
        status: { _eq: "published" },
        hoa_member: { organization: { _eq: orgId }, status: { _eq: "active" } },
      } as any,
      fields: ["title", "status", "term_start", "term_end", "hoa_member.user", "hoa_member.organization"] as any,
      limit: -1,
    })
  )) ?? []) as any[];
  return rows
    .filter((r) => isCurrentBoardTerm(r, today) && idOf(r.hoa_member?.organization) === orgId)
    .map((r) => ({ userId: idOf(r.hoa_member?.user) ?? "", office: r.title ?? null }))
    .filter((s) => !!s.userId);
}

/** The board terms to nest in a `hoa_members` read for `seatsOfMembers`. */
export const MEMBER_TERM_FIELDS = [
  "board_member_terms.title", "board_member_terms.status", "board_member_terms.term_start", "board_member_terms.term_end",
] as const;

/**
 * The community's memberships, every status, as one batch read
 * (readItemsBatch): names and households, the board seats (seatsOfMembers)
 * and who may read and enter money (moneyAccessFrom), all from the same rows.
 */
export function orgMembersSpec(orgId: string): ReadSpec {
  return {
    collection: "hoa_members",
    filter: { organization: { _eq: orgId } },
    fields: ["id", "user", "first_name", "last_name", "email", "status", "role", "manager_permissions", ...MEMBER_TERM_FIELDS],
    deep: { board_member_terms: { _filter: { status: { _eq: "published" } }, _limit: -1 } },
    limit: -1,
  };
}

/**
 * loadCurrentSeats' answer from the community's memberships read with
 * MEMBER_TERM_FIELDS nested: an active membership with a login, one seat per
 * current published term.
 */
export function seatsOfMembers(members: readonly any[], orgId: string, today = todayUtc()): Seat[] {
  return members
    .filter((m) => m?.status === "active" && !!idOf(m.user) && (idOf(m.organization) ?? orgId) === orgId)
    .flatMap((m) =>
      ((m.board_member_terms ?? []) as any[])
        .filter((t) => t && typeof t === "object" && isCurrentBoardTerm(t, today))
        .map((t) => ({ userId: idOf(m.user)!, office: t.title ?? null }))
    );
}

/** The HOA Admins among a community's memberships (active or pending, as checkAdminAccess counts them). */
export function hoaAdminIdsOf(members: readonly any[]): string[] {
  const adminRoles = serverRoleIds().adminRoleIds;
  return members
    .filter((m) => ["active", "pending"].includes(m?.status) && adminRoles.includes(idOf(m.role) ?? undefined))
    .map((m) => idOf(m.user))
    .filter((u): u is string => !!u);
}

/**
 * Who may stand in on a credit (approval-rule.ts `standIns`, plan-payments-easy
 * Decided 13): the community's HOA Admins. Read only when some credit here
 * needs them, which is a board of one seat whose seat asked; else none.
 */
export async function loadStandIns(
  orgId: string,
  approvals: readonly Pick<ApprovalRow, "kind" | "excluded">[],
  seats: readonly Seat[]
): Promise<string[]> {
  const holders = new Set(seats.map((s) => s.userId));
  const only = holders.size === 1 ? [...holders][0]! : null;
  if (!only || !approvals.some((a) => a.kind === "credit" && a.excluded.includes(only))) return [];
  const rows = ((await getTypedDirectus().request(
    readItems("hoa_members", {
      filter: { organization: { _eq: orgId }, status: { _in: ["active", "pending"] } } as any,
      fields: ["user", "role", "status", "organization"] as any,
      limit: -1,
    })
  )) ?? []) as any[];
  return hoaAdminIdsOf(rows.filter((r) => idOf(r.organization) === orgId));
}

/** The rule's stand-ins for one approval: a credit's admins, nobody's otherwise. */
const standInsFor = (kind: ApprovalKind | string, standIns: readonly string[]) => (kind === "credit" ? standIns : undefined);

export async function loadApprovals(orgId: string, filter: Record<string, unknown> = {}): Promise<ApprovalRow[]> {
  return (await readApprovalRows(orgId, filter)).map(normaliseApproval).filter((a) => a.organization === orgId);
}

/** The raw rows, with any extra (nested) fields a caller wants read in the same trip. */
export async function readApprovalRows(orgId: string, filter: Record<string, unknown> = {}, extraFields: readonly string[] = []): Promise<any[]> {
  return ((await getTypedDirectus().request(
    readItems("money_approvals" as any, {
      filter: { organization: { _eq: orgId }, ...filter } as any,
      fields: [...APPROVAL_FIELDS, ...extraFields] as any,
      sort: ["-date_created"] as any,
      limit: -1,
    })
  )) ?? []) as any[];
}

/** One approval, 404 unless it is the community's. */
export async function loadApproval(orgId: string, id: string): Promise<ApprovalRow> {
  const [row] = await loadApprovals(orgId, { id: { _eq: id } });
  if (!row) throw createError({ statusCode: 404, message: "No such approval in this community." });
  return row;
}

export async function loadDecisions(approvalIds: readonly string[]): Promise<Map<string, DecisionRow[]>> {
  if (!approvalIds.length) return new Map();
  return readDecisions({ approval: { _in: [...approvalIds] } });
}

/** Every decision on the community's approvals (narrowed by `approvalFilter`), without waiting to know their ids. */
export async function loadOrgDecisions(orgId: string, approvalFilter: Record<string, unknown> = {}): Promise<Map<string, DecisionRow[]>> {
  return readDecisions(orgDecisionsFilter(orgId, approvalFilter));
}

/** loadOrgDecisions' filter, for a caller that reads the rows itself (readItemsBatch). */
export const orgDecisionsFilter = (orgId: string, approvalFilter: Record<string, unknown> = {}) => ({
  approval: { organization: { _eq: orgId }, ...approvalFilter },
});

async function readDecisions(filter: Record<string, unknown>): Promise<Map<string, DecisionRow[]>> {
  const rows = ((await getTypedDirectus().request(
    readItems("money_approval_decisions" as any, {
      filter: filter as any,
      fields: [...DECISION_FIELDS] as any,
      sort: ["date_created"] as any,
      limit: -1,
    })
  )) ?? []) as any[];
  return decisionsByApproval(rows);
}

/** Decision rows (sorted by date_created) grouped by their approval. */
export function decisionsByApproval(rows: readonly any[]): Map<string, DecisionRow[]> {
  const out = new Map<string, DecisionRow[]>();
  for (const d of rows.map(normaliseDecision)) out.set(d.approval, [...(out.get(d.approval) ?? []), d]);
  return out;
}

const asRuleDecisions = (rows: readonly DecisionRow[]): Decision[] =>
  rows.filter((d) => !!d.decided_by).map((d) => ({ userId: d.decided_by!, decision: d.decision, office: d.office }));

/** The rule's view, with a settled approval's stored state. */
export type ApprovalView = Omit<RuleView, "state"> & { state: StoredState };

/**
 * What a read shows: the rule's view, except that an open approval the rule
 * now calls approved or rejected (its board changed and nothing has settled
 * it yet) still reads as stored, waiting on nobody. Reads never write; a
 * board change settles it (resettleCommunity).
 */
export function readViewOf(
  approval: ApprovalRow,
  seats: readonly Seat[],
  decisions: readonly DecisionRow[],
  standIns: readonly string[] = []
): ApprovalView {
  const view = viewOf(approval, seats, decisions, standIns);
  if (isOpen(approval.state) && (view.state === "approved" || view.state === "rejected")) {
    return { ...view, state: approval.state, waitingOn: [] };
  }
  return view;
}

/**
 * The rule's view of an approval. Open: computed from the seats as they stand.
 * Closed: as it was settled, with its approvals counted from its decisions.
 */
export function viewOf(
  approval: ApprovalRow,
  seats: readonly Seat[],
  decisions: readonly DecisionRow[],
  standIns: readonly string[] = []
): ApprovalView {
  const live = evaluateApproval({ seats, excluded: approval.excluded, decisions: asRuleDecisions(decisions), standIns: standInsFor(approval.kind, standIns) });
  if (isOpen(approval.state)) return live;
  const approvals = decisions.filter((d) => d.decision === "approve").length;
  const rejections = decisions.filter((d) => d.decision === "reject").length;
  const needed = approval.needed ?? live.needed;
  return { ...live, state: approval.state, needed, approvals, rejections, remaining: Math.max(0, needed - approvals), waitingOn: [] };
}

export function callerCanDecide(approval: ApprovalRow, view: ApprovalView, userId: string | null): boolean {
  return isOpen(approval.state) && canDecide(view, userId);
}

/** Names from the community's memberships, with a fallback for anyone missing. */
export async function namesFor(orgId: string, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  return memberNamesFor(orgId, ids);
}

/** "Jane Doe (President)" for each approve decision, in order. */
export function approverNames(decisions: readonly DecisionRow[], names: Map<string, string>): string[] {
  return decisions
    .filter((d) => d.decision === "approve" && d.decided_by)
    .map((d) => nameWithOffice(names.get(d.decided_by!) ?? "A board member", OFFICE_LABELS[d.office ?? ""] ?? null));
}

/** The expense as a ledger subject. */
export function expenseSubject(row: any): ExpenseSubject {
  return {
    expenseId: String(row.id),
    title: row.title ?? "",
    vendor: row.vendor ?? null,
    amount: row.amount,
    paidDate: row.paid_date ?? null,
    projectName: row.project && typeof row.project === "object" ? row.project.title ?? null : null,
  };
}

/** One expense of the community, 404 otherwise. */
export async function loadExpense(orgId: string, id: string): Promise<any> {
  const rows = ((await getTypedDirectus().request(
    readItems("payment_expenses", {
      filter: { id: { _eq: id }, organization: { _eq: orgId } } as any,
      fields: [...EXPENSE_SUBJECT_FIELDS] as any,
      limit: 1,
    })
  )) ?? []) as any[];
  const row = rows[0];
  // Its own organization, and its project's when it names one, must agree:
  // a row that straddles two communities is no one's (expenseCommunity).
  if (!row || expenseCommunity(row) !== orgId) throw createError({ statusCode: 404, message: "No such expense in this community." });
  return row;
}

export const CHARGE_SUBJECT_FIELDS = [
  "id", "organization", "title", "status", "amount", "amount_paid", "amount_remaining", "waiver",
  "member.id", "member.first_name", "member.last_name", "member.email", "member.organization",
] as const;

/** A charge that can still be waived: nothing settled it yet. */
export const isWaivableCharge = (status: unknown) => !["paid", "canceled"].includes(String(status ?? ""));

/**
 * One owner charge of the community, 404 otherwise. Its household must be
 * the community's too: a charge that straddles two communities is no one's.
 */
export async function loadCharge(orgId: string, id: string, extraFields: readonly string[] = []): Promise<any> {
  const rows = ((await getTypedDirectus().request(
    readItems("payment_requests", {
      filter: { id: { _eq: id }, organization: { _eq: orgId } } as any,
      fields: [...CHARGE_SUBJECT_FIELDS, ...extraFields] as any,
      limit: 1,
    })
  )) ?? []) as any[];
  const row = rows[0];
  const memberOrg = row?.member && typeof row.member === "object" ? idOf(row.member.organization) : null;
  if (!row || idOf(row.organization) !== orgId || (memberOrg && memberOrg !== orgId)) {
    throw createError({ statusCode: 404, message: "No such charge in this community." });
  }
  return row;
}

/** The household's name on a charge: "Bob Owner", else their email. */
export function chargeHousehold(member: unknown): string | null {
  if (!member || typeof member !== "object") return null;
  const m = member as { first_name?: string | null; last_name?: string | null; email?: string | null };
  return [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || m.email || null;
}

/**
 * The charge as a ledger subject. With its waiver, it carries what the
 * waiver asks to give up: a partial cut, or (pass `lateFeesTotal`) the late
 * fees a full waiver takes with it.
 */
export function chargeSubject(row: any, approval?: Pick<ApprovalRow, "kind" | "amount"> | null, lateFeesTotal?: number | null): ChargeSubject {
  const partial = approval?.kind === "waive" && approval.amount != null ? approval.amount : null;
  return {
    chargeId: String(row.id),
    title: row.title ?? "",
    amount: row.amount,
    amountRemaining: row.amount_remaining ?? null,
    memberId: idOf(row.member),
    memberName: chargeHousehold(row.member),
    ...(partial != null ? { waiveAmount: partial } : {}),
    ...(partial == null && lateFeesTotal ? { lateFeesTotal } : {}),
  };
}

/** A waiver's subject, read now: a full waiver's open late fees are named in it. */
export async function waiverSubject(orgId: string, row: any, approval: Pick<ApprovalRow, "kind" | "amount">): Promise<ChargeSubject> {
  if (approval.kind !== "waive" || approval.amount != null) return chargeSubject(row, approval);
  const fees = (await lateFeesOf(orgId, [String(row.id)])).get(String(row.id)) ?? [];
  return chargeSubject(row, approval, openLateFeesTotal({ lateFees: fees }));
}

/** The open waivers on a charge. */
export async function openWaiversFor(orgId: string, chargeId: string): Promise<ApprovalRow[]> {
  return loadApprovals(orgId, { charge: { _eq: chargeId }, kind: { _eq: "waive" }, state: { _in: [...OPEN_STATES] } });
}

export const TRANSFER_FIELDS = [
  "id", "organization", "from_fund", "to_fund", "amount", "date", "reason", "status", "kind", "approval", "reference", "proposed_by", "done_by", "date_created",
] as const;

/** One fund transfer of the community, 404 otherwise. */
export async function loadTransfer(orgId: string, id: string): Promise<any> {
  const [row] = ((await getTypedDirectus().request(
    readItems("fund_transfers" as any, { filter: { organization: { _eq: orgId }, id: { _eq: id } } as any, fields: [...TRANSFER_FIELDS] as any, limit: 1 })
  )) ?? []) as any[];
  if (!row) throw createError({ statusCode: 404, message: "No such transfer in this community." });
  return row;
}

/** The transfer as a ledger subject: its two funds' names, read in one trip. */
export async function transferSubject(orgId: string, row: any): Promise<TransferSubject & { fromOwnerVisible: boolean; toOwnerVisible: boolean }> {
  const from = idOf(row.from_fund);
  const to = idOf(row.to_fund);
  const funds = ((await getTypedDirectus().request(
    readItems("finance_funds" as any, {
      filter: { organization: { _eq: orgId }, id: { _in: [from, to].filter(Boolean) } } as any,
      fields: ["id", "name", "owner_visible"] as any,
      limit: 2,
    })
  )) ?? []) as any[];
  const f = (id: string | null) => funds.find((x) => String(x.id) === id);
  return {
    transferId: String(row.id),
    fromName: f(from)?.name ?? "a fund",
    toName: f(to)?.name ?? "a fund",
    amount: row.amount,
    reason: String(row.reason ?? ""),
    kind: row.kind ?? null,
    fromOwnerVisible: !!f(from)?.owner_visible,
    toOwnerVisible: !!f(to)?.owner_visible,
  };
}

/** Everyone who may enter money here: admins, every board seat, managers with the projects grant. */
export async function moneyEnterUserIds(orgId: string, seats: readonly Seat[]): Promise<string[]> {
  const ids = new Set(seats.map((s) => s.userId));
  const roles = serverRoleIds();
  const rows = ((await getTypedDirectus().request(
    readItems("hoa_members", {
      filter: { organization: { _eq: orgId }, status: { _eq: "active" } } as any,
      fields: ["user", "role", "manager_permissions", "organization"] as any,
      limit: -1,
    })
  )) ?? []) as any[];
  for (const r of rows) {
    if (idOf(r.organization) !== orgId) continue;
    const role = idOf(r.role);
    const user = idOf(r.user);
    if (!user) continue;
    if (role && roles.adminRoleIds.includes(role)) ids.add(user);
    if (role && role === roles.propertyManager && r.manager_permissions?.projects === true) ids.add(user);
  }
  return [...ids];
}

/** The fields an approval row stores from the rule. */
const ruleFields = (view: Pick<RuleView, "mode" | "needed">) => ({ mode: view.mode, needed: view.needed });

/**
 * Opens a round: a new `money_approvals` row, with the rule's state, mode and
 * needs at the moment it opens. The caller links it to its subject.
 */
export async function openApproval(input: {
  orgId: string;
  kind: ApprovalKind;
  expense?: string | null;
  charge?: string | null;
  transfer?: string | null;
  round: number;
  requestedBy: string;
  excluded: readonly string[];
  reason?: string | null;
  /** A partial waiver's cut. */
  amount?: number | null;
  /** A move's change. */
  proposed?: Record<string, string | null> | null;
  /** An opening approval's adjustment. */
  openingAdjustment?: string | null;
  /** A paid-ahead batch's lines (PB.A); a refund's lines or a credit's ask (4.4a). */
  lines?: unknown;
  /** A credit's household (4.4a). */
  member?: string | null;
  /** A refund's payment (4.4a). */
  transaction?: string | null;
  /** A `plan` approval's payment plan (7.1b). */
  paymentPlan?: string | null;
  /**
   * The ask's replay key (4.12, `approvalClientKey`), stored unique in
   * `client_key`: a second open with it is refused by the database and
   * answers the first approval, `replayed: true`.
   */
  clientKey?: string | null;
  seats: readonly Seat[];
}): Promise<{ approval: ApprovalRow; view: RuleView; replayed?: boolean }> {
  const excluded = [...new Set([input.requestedBy, ...input.excluded].filter(Boolean))];
  const standIns = await loadStandIns(input.orgId, [{ kind: input.kind, excluded }], input.seats);
  const view = evaluateApproval({ seats: input.seats, excluded, decisions: [], standIns: standInsFor(input.kind, standIns) });
  const state: StoredState = view.state === "cannot_approve" ? "cannot_approve" : "pending";
  const clientKey = input.clientKey ? approvalClientKey(input.kind, input.orgId, input.clientKey) : null;
  let row: unknown;
  try {
    row = await getTypedDirectus().request(
    createItem("money_approvals" as any, {
      organization: input.orgId,
      kind: input.kind,
      expense: input.expense ?? null,
      charge: input.charge ?? null,
      transfer: input.transfer ?? null,
      round: input.round,
      state,
      ...ruleFields(view),
      requested_by: input.requestedBy,
      excluded,
      reason: input.reason ?? null,
      amount: input.amount ?? null,
      proposed: input.proposed ?? null,
      ...(input.openingAdjustment ? { opening_adjustment: input.openingAdjustment } : {}),
      ...(input.lines ? { lines: input.lines } : {}),
      ...(input.member ? { member: input.member } : {}),
      ...(input.transaction ? { transaction: input.transaction } : {}),
      ...(input.paymentPlan ? { payment_plan: input.paymentPlan } : {}),
      ...(clientKey ? { client_key: clientKey } : {}),
    } as any)
    );
  } catch (e) {
    // Two submits at once: the other one opened it.
    const prior = clientKey && isRecordNotUnique(e) ? await approvalByClientKey(input.orgId, clientKey) : null;
    if (!prior) throw e;
    return { approval: prior, view, replayed: true };
  }
  return { approval: normaliseApproval(row), view };
}

/** The approval an ask opened, by its replay key (4.12). */
export async function approvalByClientKey(orgId: string, clientKey: string): Promise<ApprovalRow | null> {
  const rows = (await getTypedDirectus().request(
    readItems("money_approvals" as any, { filter: { organization: { _eq: orgId }, client_key: { _eq: clientKey } }, fields: [...APPROVAL_FIELDS] as any, limit: 1 } as any)
  )) as any[];
  return rows?.[0] ? normaliseApproval(rows[0]) : null;
}

/**
 * A submission nobody has decided changed its amount, vendor or title: the
 * open round stays, the editor joins its excluded, and the rule is asked
 * again (excluding someone can change the mode, the need, or leave nobody).
 */
export async function amendRound(orgId: string, approval: ApprovalRow, editor: string): Promise<void> {
  if (!isOpen(approval.state) || approval.excluded.includes(editor)) return;
  const excluded = [...approval.excluded, editor];
  const view = evaluateApproval({ seats: await loadCurrentSeats(orgId), excluded, decisions: [] });
  const state: StoredState = view.state === "cannot_approve" ? "cannot_approve" : "pending";
  await getTypedDirectus().request(updateItem("money_approvals" as any, approval.id, { excluded, state, ...ruleFields(view) } as any));
}

/** Closes an open round without a decision: a new round replaced it, or its subject was voided. */
export async function supersede(approval: ApprovalRow | null, now: string): Promise<void> {
  if (!approval || !isOpen(approval.state)) return;
  await getTypedDirectus().request(updateItem("money_approvals" as any, approval.id, { state: "superseded", decided_at: now } as any));
  await retireApprovalNotices(approval.id, approval.requested_by);
}

/**
 * An approval closed without a decision (withdrawn, replaced, its subject gone): nobody is asked
 * any more, so every unread notice about it is archived but the asker's. Call it as the approval
 * closes, before any notice that answers the close is sent.
 */
export async function retireApprovalNotices(approvalId: string, requestedBy: string | null | undefined): Promise<void> {
  await withdrawItemNotifications("money_approvals", approvalId, requestedBy ? [requestedBy] : []);
}

/** The open approvals of one kind on an expense. */
export async function openApprovalsFor(orgId: string, expenseId: string, kind: ApprovalKind): Promise<ApprovalRow[]> {
  return loadApprovals(orgId, { expense: { _eq: expenseId }, kind: { _eq: kind }, state: { _in: [...OPEN_STATES] } });
}

/** Who the approval is waiting on: told it opened, essential (only the master email switch stops it). */
export async function notifyApprovers(input: {
  orgId: string;
  approval: ApprovalRow;
  view: Pick<RuleView, "waitingOn" | "needed"> & { readonly state: string };
  /** A spend or void's expense. */
  expense?: ExpenseSubject | null;
  /** A waiver's or a move's charge. */
  charge?: ChargeSubject | null;
  /** A transfer's subject. */
  transfer?: TransferSubject | null;
  /** An opening adjustment's phrase (opening.ts `openingPhraseOf`). */
  opening?: { phrase: string } | null;
  /** A credit's or a refund's phrase (approval-execute.ts `askedSubjectOf`). */
  asked?: { phrase: string } | null;
  origin?: string | null;
}): Promise<void> {
  if (input.view.state !== "pending" || !input.view.waitingOn.length) return;
  const kind = input.approval.kind;
  const isAsked = kind === "credit" || kind === "refund" || kind === "plan";
  if (isAsked ? !input.asked : kind === "opening" ? !input.opening : kind === "transfer" ? !input.transfer : kind === "waive" || kind === "move" ? !input.charge : !input.expense) return;
  const what = isAsked
    ? input.asked!.phrase
    : kind === "opening"
      ? input.opening!.phrase
      : kind === "transfer" ? transferPhrase(input.transfer!) : kind === "waive" ? waiverPhrase(input.charge!) : kind === "move" ? movePhrase(input.charge!) : expensePhrase(input.expense!);
  const lead = isAsked
    ? `${what} needs your approval.`
    : kind === "opening"
      ? `${what}: this opening adjustment needs your approval.`
      : kind === "transfer"
      ? `Moving ${what} between ${transferBetween(input.transfer!)} needs your approval.`
      : kind === "waive"
      ? `Waiving ${what} needs your approval.`
      : kind === "move"
        ? `Moving ${what} needs your approval.`
        : kind === "void"
        ? `Voiding ${what} needs your approval.`
        : `${what[0]!.toUpperCase()}${what.slice(1)} needs your approval.`;
  const round = input.approval.round > 1 ? ` It changed, so this is round ${input.approval.round}.` : "";
  await notifyUsers({
    organizationId: input.orgId,
    recipientUserIds: [...input.view.waitingOn],
    category: "payment",
    subject: kind === "plan"
      ? "A payment plan needs your approval"
      : kind === "credit"
      ? "A credit needs your approval"
      : kind === "refund"
      ? "A refund needs your approval"
      : kind === "opening"
        ? "An opening adjustment needs your approval"
        : kind === "transfer"
        ? "A fund transfer needs your approval"
        : kind === "waive"
        ? "Waiving a charge needs your approval"
        : kind === "move"
          ? "Moving a charge needs your approval"
          : kind === "void"
          ? "Voiding an expense needs your approval"
          : "Spending needs your approval",
    message: `${lead}${round}`,
    collection: "money_approvals",
    item: input.approval.id,
    path: "/approvals",
    origin: input.origin ?? null,
    essential: true,
    email: {
      bodyHtml: `<p>${escapeHtml(lead + round)}</p><p>${escapeHtml(`It needs ${input.view.needed} approvals. You can approve or reject it in HOA Connect.`)}</p>`,
      cta: { label: "Review it", path: "/approvals" },
    },
  }).catch((e) => console.error("[money-approvals] approver notice failed:", e));
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export interface SettleResult {
  state: StoredState;
  ledger: string | null;
}

/**
 * Brings a stored approval in line with the rule after a decision (or when a
 * read finds the board changed under it): records the rule's mode and needs,
 * and when it is approved or rejected, applies that to its subject, writes
 * the Ledger entry and tells the people concerned.
 */
export async function settleApproval(input: {
  orgId: string;
  approval: ApprovalRow;
  view: ApprovalView;
  decisions: readonly DecisionRow[];
  seats: readonly Seat[];
  actor: LedgerActor;
  now: string;
  origin?: string | null;
}): Promise<SettleResult> {
  const { orgId, approval, view, now } = input;
  const d = getTypedDirectus();
  if (!isOpen(approval.state)) return { state: approval.state, ledger: null };

  if (view.state === "pending" || view.state === "cannot_approve") {
    if (view.state !== approval.state || view.mode !== approval.mode || view.needed !== approval.needed) {
      await d.request(updateItem("money_approvals" as any, approval.id, { state: view.state, ...ruleFields(view) } as any));
    }
    return { state: view.state, ledger: null };
  }

  // Credits, refunds and opening adjustments are carried out (approval-execute.ts, 4.4a).
  if (approval.kind === "opening" || approval.kind === "credit" || approval.kind === "refund") return (await import("./approval-execute")).settleExecutable(input);
  if (approval.kind === "waive") return settleWaiver(input);
  if (approval.kind === "move") return settleMove(input);
  if (approval.kind === "transfer") return settleTransfer(input);
  if (approval.kind === "plan") return settlePlan(input);
  if (!approval.expense) return { state: approval.state, ledger: null };

  const expense = await loadExpense(orgId, approval.expense);
  // A void of an expense already void (a second request that raced the first)
  // closes with nothing: a second "was voided" would be a false record.
  if (approval.kind === "void" && expense.status === "void") {
    await supersede(approval, now);
    return { state: "superseded", ledger: null };
  }
  await d.request(updateItem("money_approvals" as any, approval.id, { state: view.state, ...ruleFields(view), decided_at: now } as any));

  const subject = expenseSubject(expense);
  const names = await namesFor(orgId, input.decisions.map((x) => x.decided_by));
  const approvedBy = approverNames(input.decisions, names);
  const name = await orgName(orgId);
  let entry = null as ReturnType<typeof buildExpenseApprovedEntry> | null;

  if (approval.kind === "spend") {
    // A paid expense stays paid: its approval ratifies or rejects it, and the flag stays.
    if (expense.status === "submitted") {
      await d.request(updateItem("payment_expenses", expense.id, { status: view.state === "approved" ? "approved" : "rejected" } as any));
    }
    if (view.state === "approved") {
      entry = buildExpenseApprovedEntry({
        organizationId: orgId,
        organizationName: name,
        approvalId: approval.id,
        round: approval.round,
        expense: subject,
        approvedBy,
        ratified: expense.status === "paid",
        actor: input.actor,
        occurredAt: now,
      });
    }
  } else if (approval.kind === "void" && view.state === "approved") {
    await d.request(updateItem("payment_expenses", expense.id, { status: "void", void_reason: approval.reason } as any));
    await releaseBankRow(orgId, String(expense.id));
    // The open spend round, and any other void request, have nothing left to decide.
    for (const other of [...(await openApprovalsFor(orgId, expense.id, "spend")), ...(await openApprovalsFor(orgId, expense.id, "void"))]) {
      if (other.id !== approval.id) await supersede(other, now);
    }
    entry = buildExpenseVoidedEntry({
      organizationId: orgId,
      organizationName: name,
      expense: subject,
      previousStatus: String(expense.status ?? ""),
      reason: approval.reason ?? "",
      approvalId: approval.id,
      approvedBy,
      actor: input.actor,
      occurredAt: now,
    });
  }

  let ledger: string | null = null;
  if (entry) {
    try {
      ledger = await writeAuditEntry(entry);
    } catch (e) {
      console.error("[money-approvals] ledger write failed:", e);
    }
  }

  // Whoever asked; for spend, everyone who can record it paid.
  const recipients = new Set<string>(approval.requested_by ? [approval.requested_by] : []);
  if (approval.kind === "spend") for (const u of await moneyEnterUserIds(orgId, input.seats)) recipients.add(u);
  const what = expensePhrase(subject);
  const outcome = view.state === "approved" ? "approved" : "rejected";
  const message =
    approval.kind === "void"
      ? `Voiding ${what} was ${outcome}.`
      : `${what[0]!.toUpperCase()}${what.slice(1)} was ${outcome}${outcome === "approved" && expense.status !== "paid" ? " and can be recorded paid" : ""}.`;
  await notifyUsers({
    organizationId: orgId,
    recipientUserIds: [...recipients],
    category: "payment",
    subject: approval.kind === "void" ? `Void ${outcome}` : `Spending ${outcome}`,
    message,
    collection: "payment_expenses",
    item: expense.id,
    path: "/admin/expenses",
    origin: input.origin ?? null,
    excludeUserId: input.actor.userId,
  }).catch((e) => console.error("[money-approvals] outcome notice failed:", e));

  return { state: view.state, ledger };
}

/**
 * A voided expense gives its bank row back: the row was linked to it (a
 * match, or Record as Expense), and a void is no longer spending, so the row
 * goes back to the feed to be recorded again or ignored instead of reading as
 * matched to nothing. Best effort: the bank schema may not be applied.
 */
export async function releaseBankRow(orgId: string, expenseId: string): Promise<void> {
  try {
    const rows = ((await getTypedDirectus().request(
      readItems("bank_transactions" as any, { filter: { organization: { _eq: orgId }, expense: { _eq: expenseId } } as any, fields: ["id"] as any, limit: -1 })
    )) ?? []) as Array<{ id: string }>;
    if (rows.length) {
      await getTypedDirectus().request(
        updateItems("bank_transactions" as any, rows.map((r) => r.id) as any, { match_kind: "none", expense: null, matched_by: null, matched_at: null } as any)
      );
    }
  } catch (e) {
    if (!bankSchemaMissing(e)) console.error("[money-approvals] could not release the bank row:", e);
  }
}

/** The bank schema is not applied yet: Directus refuses the collection or field (as core/server/bank/sync.ts reads it). */
const bankSchemaMissing = (e: unknown): boolean => {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
  return err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403;
};

/**
 * Whether the bank has shown a transfer: it came from a confirmed pair of feed
 * rows (docs/spec-bank-accounts.md Decided 4), or it is one recorded by I Moved
 * It or proposed by hand whose pair has since been linked to it. The bank's day is the later of its rows still linked
 * (a row the bank removed since may have lost its link; null when none is
 * left). One request. Null for any other manual transfer, and before the bank
 * schema is applied (the fields do not exist, so nothing can be a bank pair).
 */
export async function bankPairOf(orgId: string, transferId: string): Promise<{ date: string | null; rowIds: string[] } | null> {
  try {
    const read = (await readItemsBatch({
      transfer: { collection: "fund_transfers", fields: ["id", "source"], filter: { organization: { _eq: orgId }, id: { _eq: transferId } }, limit: 1 },
      rows: { collection: "bank_transactions", fields: ["id", "date"], filter: { organization: { _eq: orgId }, transfer: { _eq: transferId } }, limit: -1 },
    } as Record<string, ReadSpec>)) as Record<string, any[]>;
    const t = read.transfer?.[0];
    if (t?.source !== "bank_pair" && !(t && read.rows?.length)) return null;
    const days = (read.rows ?? []).map((r) => String(r.date ?? "").slice(0, 10)).filter(Boolean).sort();
    return { date: days.at(-1) ?? null, rowIds: (read.rows ?? []).map((r) => String(r.id)) };
  } catch (e) {
    if (bankSchemaMissing(e)) return null;
    throw e;
  }
}

/**
 * The day of a move the bank can never show: recorded by I Moved It with no
 * feed account on one of its sides, so approval alone finishes it
 * (docs/spec-fund-routing.md §6). Null for every other transfer. A read only
 * when the open transfer carries a date.
 */
async function unconfirmableMoveDay(orgId: string, transfer: { id: string; date?: string | null }): Promise<string | null> {
  if (!transfer.date) return null;
  try {
    const [t] = ((await getTypedDirectus().request(
      readItems("fund_transfers" as any, {
        filter: { organization: { _eq: orgId }, id: { _eq: transfer.id } } as any,
        fields: ["source", "from_account", "to_account"] as any,
        limit: 1,
      })
    )) ?? []) as any[];
    return t && t.source !== "bank_pair" && (!t.from_account || !t.to_account) ? String(transfer.date).slice(0, 10) : null;
  } catch (e) {
    if (bankSchemaMissing(e)) return null;
    throw e;
  }
}

/**
 * A bank-pair transfer that will not happen (rejected, voided, or the pair
 * undone): its feed rows go back to unmatched, so they can be paired again or
 * matched another way. Returns how many rows were released. A no-op for a
 * manual transfer, and before the bank schema is applied.
 */
export async function releaseBankPair(orgId: string, transferId: string, rowIds?: readonly string[]): Promise<number> {
  try {
    const ids = rowIds
      ? [...rowIds]
      : (((await getTypedDirectus().request(
          readItems("bank_transactions" as any, {
            filter: { organization: { _eq: orgId }, transfer: { _eq: transferId } } as any,
            fields: ["id"] as any,
            limit: -1,
          })
        )) ?? []) as Array<{ id: string }>).map((r) => String(r.id));
    if (!ids.length) return 0;
    await getTypedDirectus().request(
      updateItems("bank_transactions" as any, ids, { match_kind: "none", transfer: null, pair: null, matched_by: null, matched_at: null } as any, { fields: ["id"] } as any)
    );
    return ids.length;
  } catch (e) {
    if (bankSchemaMissing(e)) return 0;
    throw e;
  }
}

/**
 * A fund transfer the rule decided (docs/spec-funds.md §4). Approved: the
 * transfer is `approved`, waiting to be recorded done; rejected: `rejected`.
 * The decisions are already in the Ledger (money_decision); the money moves
 * in the Ledger when it is recorded done. A transfer no longer proposed
 * (voided meanwhile) closes the approval as superseded. Whoever asked is
 * told, and for an approval, everyone who can record it done.
 *
 * A bank-pair transfer (docs/spec-bank-accounts.md Decided 4) has already
 * happened at the bank: approved, it is `done` at once, dated by the later
 * bank row (today when none is left), with no "record done" step, and
 * `fund_transfer_done` says it was seen at the bank. The board ratifies the
 * fund move; only whoever asked is told. Rejected, its feed rows are released
 * (releaseBankPair) so they can be paired or matched again.
 */
async function settleTransfer(input: {
  orgId: string;
  approval: ApprovalRow;
  view: ApprovalView;
  decisions: readonly DecisionRow[];
  seats: readonly Seat[];
  actor: LedgerActor;
  now: string;
  origin?: string | null;
}): Promise<SettleResult> {
  const { orgId, approval, view, now } = input;
  const d = getTypedDirectus();
  const transfer = approval.transfer ? await loadTransfer(orgId, approval.transfer).catch(() => null) : null;
  if (!transfer || transfer.status !== "proposed") {
    await supersede(approval, now);
    return { state: "superseded", ledger: null };
  }
  const approved = view.state === "approved";
  const pair = await bankPairOf(orgId, String(transfer.id));
  await d.request(updateItem("money_approvals" as any, approval.id, { state: view.state, ...ruleFields(view), decided_at: now } as any));
  let doneOn = !approved ? null : pair ? (pair.date ?? now.slice(0, 10)) : await unconfirmableMoveDay(orgId, transfer);
  // Florida's reserve rules and a repayment's cap before it counts (fund-rules.ts): refused, it stays approved, and done.post says why.
  if (doneOn && (await (await import("./fund-rules")).transferDoneRefusal(orgId, transfer))) doneOn = null;
  await d.request(
    updateItem("fund_transfers" as any, transfer.id, (doneOn ? { status: "done", date: doneOn } : { status: approved ? "approved" : "rejected" }) as any)
  );
  // A rejected bank pair: the money moved at the bank but the board did not
  // ratify the fund move, so its rows go back to the feed to be paired or
  // matched again.
  if (!approved && pair?.rowIds.length) {
    await releaseBankPair(orgId, String(transfer.id), pair.rowIds).catch((e) => console.error("[money-approvals] bank pair not released:", (e as Error)?.message ?? e));
  }

  const subject = await transferSubject(orgId, transfer);
  let ledger: string | null = null;
  if (doneOn) {
    const names = await namesFor(orgId, input.decisions.map((x) => x.decided_by));
    try {
      ledger = await writeAuditEntry(
        buildFundTransferDoneEntry({
          organizationId: orgId,
          organizationName: await orgName(orgId),
          transferId: String(transfer.id),
          from: { fundId: String(idOf(transfer.from_fund)), name: subject.fromName, kind: "", ownerVisible: subject.fromOwnerVisible },
          to: { fundId: String(idOf(transfer.to_fund)), name: subject.toName, kind: "", ownerVisible: subject.toOwnerVisible },
          amount: transfer.amount,
          reason: subject.reason,
          transferKind: subject.kind,
          approvedBy: approverNames(input.decisions, names),
          reference: transfer.reference ?? null,
          seenAtBank: pair?.date ?? null,
          actor: input.actor,
          occurredAt: now,
        })
      );
    } catch (e) {
      console.error("[money-approvals] transfer ledger write failed:", e);
    }
  }

  const recipients = new Set<string>(approval.requested_by ? [approval.requested_by] : []);
  if (approved && !doneOn) for (const u of await moneyEnterUserIds(orgId, input.seats)) recipients.add(u);
  const what = transferPhrase(subject);
  await notifyUsers({
    organizationId: orgId,
    recipientUserIds: [...recipients],
    category: "payment",
    subject: approved ? "Fund transfer approved" : "Fund transfer rejected",
    message: doneOn
      ? `Moving ${what} was approved. The bank already shows it, so it is recorded done on ${formatDay(doneOn)}.`
      : `Moving ${what} was ${approved ? "approved and can be recorded done" : "rejected"}.`,
    collection: "fund_transfers",
    item: transfer.id,
    path: "/admin/payments",
    origin: input.origin ?? null,
    excludeUserId: input.actor.userId,
  }).catch((e) => console.error("[money-approvals] transfer outcome notice failed:", e));
  return { state: view.state, ledger };
}

/**
 * A waiver the rule decided. Approved, all of it: the charge is cancelled,
 * if nothing settled it meanwhile, with its unpaid late fees (decision 4,
 * docs/spec-charge-corrections.md). One already paid in part keeps what was
 * paid: what remains is cut as below, and the approval's amount records it, so
 * statements read it as a waiver of that much. Approved, part of it: the amount and what
 * remains drop by the cut, or by what remains if payments since left less
 * (the charge is then paid); its late fees stay. Either way `charge_waived`
 * goes to the Ledger (board) and the household is told. Rejected: the charge
 * stays as it was. Whoever asked is told the outcome. A charge paid or
 * cancelled while the waiver was open closes it as superseded, with no
 * entry: there is nothing left to give up.
 */
async function settleWaiver(input: {
  orgId: string;
  approval: ApprovalRow;
  view: ApprovalView;
  decisions: readonly DecisionRow[];
  actor: LedgerActor;
  now: string;
  origin?: string | null;
}): Promise<SettleResult> {
  const { orgId, approval, view, now } = input;
  const d = getTypedDirectus();
  const charge = approval.charge ? await loadCorrectableCharge(orgId, approval.charge).catch(() => null) : null;
  if (!charge || !isWaivableCharge(charge.status)) {
    await supersede(approval, now);
    return { state: "superseded", ledger: null };
  }
  await d.request(updateItem("money_approvals" as any, approval.id, { state: view.state, ...ruleFields(view), decided_at: now } as any));

  const partial = approval.amount != null;
  const fees = (await lateFeesOf(orgId, [String(charge.id)])).get(String(charge.id)) ?? [];
  const feesOpen = partial ? [] : openLateFees({ lateFees: fees });
  const subject = chargeSubject(charge, approval, partial ? null : openLateFeesTotal({ lateFees: fees }));
  let ledger: string | null = null;
  let owed: number | null = null;
  let waived: number | null = null;
  const paidPart = (c: any) => remainingCents(c) < toCents(c.amount);
  const keepsPaid = !partial && paidPart(charge);
  // Takes `cut` dollars off a charge; with nothing left it reads paid.
  const lower = async (c: any, cut: unknown) => {
    const next = applyCut({ status: c.status, amount: c.amount, amount_paid: c.amount_paid, amount_remaining: c.amount_remaining }, cut);
    await d.request(
      updateItem("payment_requests", c.id, {
        amount: next.amount,
        amount_remaining: next.amount_remaining,
        status: next.status,
        ...(next.status === "paid" ? { paid_at: now } : {}),
      } as any)
    );
    return next;
  };
  const cancel = (id: string) => d.request(updateItem("payment_requests", id, { status: "canceled" } as any));
  if (view.state === "approved") {
    if (partial) {
      const cut = await lower(charge, approval.amount);
      waived = cut.waived;
      owed = cut.amount_remaining;
    } else {
      if (keepsPaid) {
        const cut = await lower(charge, fromCents(remainingCents(charge as any)));
        waived = cut.waived;
        await d.request(updateItem("money_approvals" as any, approval.id, { amount: cut.waived } as any));
      } else {
        await cancel(charge.id);
      }
      for (const fee of feesOpen) {
        if (paidPart(fee)) await lower(fee, fromCents(remainingCents(fee as any)));
        else await cancel(fee.id);
        for (const other of await openChargeApprovals(orgId, fee.id)) await supersede(other, now);
      }
    }
    // A second request that raced this one has nothing left to decide.
    for (const other of await openChargeApprovals(orgId, String(charge.id))) {
      if (other.id !== approval.id) await supersede(other, now);
    }
    const names = await namesFor(orgId, input.decisions.map((x) => x.decided_by));
    try {
      ledger = await writeAuditEntry(
        buildChargeWaivedEntry({
          organizationId: orgId,
          organizationName: await orgName(orgId),
          approvalId: approval.id,
          charge: chargeSubject(charge),
          reason: approval.reason ?? "",
          approvedBy: approverNames(input.decisions, names),
          partial: partial ? waived : null,
          lateFees: feesOpen.map((f) => ({ id: f.id, amount: fromCents(remainingCents(f as any)) })),
          actor: input.actor,
          occurredAt: now,
        })
      );
    } catch (e) {
      console.error("[money-approvals] ledger write failed:", e);
    }
    const title = chargeTitle(charge);
    await notifyHousehold({
      orgId,
      userId: householdUserOf(charge),
      subject: "A charge to you was waived",
      message: partial
        ? `${formatMoney(waived)} of your charge for ${title} was waived. You now owe ${formatMoney(owed)}.`
        : keepsPaid
          ? `The ${formatMoney(waived)} still owed on your charge for ${title} was waived${feesOpen.length ? ", with its late fees" : ""}. What you paid stays paid.`
          : `Your ${formatMoney(charge.amount)} charge for ${title} was waived${feesOpen.length ? ", with its late fees" : ""}.`,
      chargeId: String(charge.id),
      origin: input.origin ?? null,
    });
  }

  const outcome = view.state === "approved" ? "approved" : "rejected";
  if (approval.requested_by) {
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [approval.requested_by],
      category: "payment",
      subject: `Waiver ${outcome}`,
      message: `Waiving ${waiverPhrase(subject)} was ${outcome}${outcome === "approved" ? (partial ? `: ${formatMoney(owed)} is still owed` : ": the charge is canceled") : ""}.`,
      collection: "payment_requests",
      item: String(charge.id),
      path: "/admin/payments",
      origin: input.origin ?? null,
      excludeUserId: input.actor.userId,
    }).catch((e) => console.error("[money-approvals] outcome notice failed:", e));
  }
  return { state: view.state, ledger };
}

// ── Payment plans (docs/spec-payment-plans.md §3.4, §3.5, §5.4) ────────────

const PLAN_CHARGE_FIELDS = [
  "id", "member", "unit", "title", "request_type", "status", "amount", "amount_paid", "amount_remaining",
  "due_date", "source", "source_id", "metadata", "fund", "date_created", "dedupe_key",
] as const;

const jsonOf = (v: unknown): Record<string, unknown> => {
  if (typeof v === "string") {
    try {
      return jsonOf(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
};

/**
 * A payment plan the rule decided. The approval stays open until everything is
 * written, and each step checks first, so a stopped run is finished by the
 * next settle (the daily resettle) and nothing is written twice.
 *
 * The ask, approved: stamp what moves (`moved`, with the schedule settled to
 * what is owed now), close the covered charges, bill the installments, then
 * the plan is active. Rejected: the hold ends. The end ask, approved: what is
 * unpaid and not yet due is due today.
 */
async function settlePlan(input: {
  orgId: string;
  approval: ApprovalRow;
  view: ApprovalView;
  decisions: readonly DecisionRow[];
  actor: LedgerActor;
  now: string;
  origin?: string | null;
}): Promise<SettleResult> {
  const { orgId, approval, view, now } = input;
  const d = getTypedDirectus();
  const P = await import("./payment-plans");
  const close = (state: StoredState, extra: Record<string, unknown> = {}) =>
    d.request(updateItem("money_approvals" as any, approval.id, { state, ...ruleFields(view), decided_at: now, ...extra } as any));

  const [plan] = approval.payment_plan ? await P.loadPlans(orgId, { id: { _eq: approval.payment_plan } }) : [];
  const action = P.planActionOf(approval.lines);
  const patchPlan = (patch: Record<string, unknown>) => d.request(updateItem("payment_plans" as any, plan!.id, patch as any));
  const resumed = action === "ask" ? plan?.status === "active" : plan?.status === "ended";
  if (plan && resumed && view.state === "approved" && (action === "end" || plan.approval === approval.id)) {
    // Written already; only the approval was left open.
    await close("approved", { executed_at: now });
    return { state: "approved", ledger: null };
  }
  if (!plan || plan.status !== (action === "end" ? "active" : "asked")) {
    await supersede(approval, now);
    return { state: "superseded", ledger: null };
  }
  // QuickBooks leads: nothing is written, the approval waits.
  // Flag on (spec-quickbooks-push.md §6): whoever does not own charges (C, D) waits too.
  if (view.state === "approved" && (quickbooksPushOn() ? (await ownersFor(orgId)).owners.charge !== "app" : await accountingLead(orgId))) return { state: approval.state, ledger: null };

  const today = P.planToday();
  const read = (await readItemsBatch({
    member: { collection: "hoa_members", filter: { id: { _eq: plan.member }, organization: { _eq: orgId } }, fields: ["id", "user", "status", "member_type"], limit: 1 },
    unit: { collection: "hoa_units", filter: { id: { _eq: plan.unit }, organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: 1 },
    links: { collection: "hoa_member_units", filter: { member_id: { _eq: plan.member } }, fields: ["member_id", "unit_id", "member_type", "end_date"], limit: 200 },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "allocation_order"], limit: 1 },
    covered: { collection: "payment_requests", filter: { organization: { _eq: orgId }, id: { _in: plan.covered } }, fields: [...PLAN_CHARGE_FIELDS], limit: -1 },
    billed: { collection: "payment_requests", filter: { organization: { _eq: orgId }, source: { _eq: "plan" }, source_id: { _eq: plan.id } }, fields: [...PLAN_CHARGE_FIELDS], limit: -1 },
  } as Record<string, ReadSpec>)) as Record<string, any[]>;
  const member = read.member?.[0] ?? null;
  const ownerUser = member ? idOf(member.user) : null;
  const unit = P.unitLabelOf(read.unit?.[0]?.unit_number);
  const tellOwner = async (subject: string, message: string, lines: readonly string[] = []) => {
    if (!ownerUser) return;
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [ownerUser],
      category: "payment",
      subject,
      message,
      collection: "money_approvals",
      item: approval.id,
      path: "/payments",
      origin: input.origin ?? null,
      essential: true,
      email: {
        bodyHtml: `<p>${escapeHtml(message)}</p>${lines.length ? `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : ""}`,
        cta: { label: "See your payments", path: "/payments" },
      },
    }).catch((e) => console.error("[money-approvals] plan owner notice failed:", e));
  };
  const tellRequester = async (subject: string, message: string) => {
    if (!approval.requested_by || approval.requested_by === ownerUser) return;
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [approval.requested_by],
      category: "payment",
      subject,
      message,
      collection: "money_approvals",
      item: approval.id,
      path: "/approvals",
      origin: input.origin ?? null,
      excludeUserId: input.actor.userId,
    }).catch((e) => console.error("[money-approvals] outcome notice failed:", e));
  };
  const rejectionNote = [...input.decisions].reverse().find((x) => x.decision === "reject" && x.note)?.note ?? null;

  if (action === "end") {
    if (view.state !== "approved") {
      await close(view.state);
      await tellRequester("Plan not ended", `Ending ${unit}'s payment plan was rejected.`);
      return { state: view.state, ledger: null };
    }
    const moving = dueMoves(plan.id, (read.billed ?? []).map((c) => ({ ...c, id: String(c.id), source_id: String(c.source_id) })), today);
    for (const c of moving) await d.request(updateItem("payment_requests", c.id, { due_date: today } as any));
    const rest = (read.billed ?? []).filter((c) => isWaivableCharge(c.status)).reduce((s, c) => s + remainingCents(c as any), 0);
    await patchPlan({ status: "ended", end_reason: "board", ended_at: now, open_key: null, late_since: null, notices: [...plan.notices, { kind: "ended", at: now }] });
    await close("approved", { executed_at: now });
    await tellOwner("Your payment plan was ended", `The board ended your payment plan for ${unit}. The rest, ${formatMoney(fromCents(rest))}, is due now.`);
    await tellRequester("Plan ended", `${unit}'s payment plan was ended: the rest is due ${formatDay(today)}.`);
    return { state: "approved", ledger: null };
  }

  if (view.state !== "approved") {
    await patchPlan({ status: "rejected", open_key: null, ended_at: now });
    await close(view.state);
    await tellOwner(
      "Your payment plan was not approved",
      `The board did not approve the payment plan for ${unit}. ${formatMoney(plan.total_cents / 100)} is due as before.${rejectionNote ? ` The board said: ${rejectionNote}` : ""}`,
    );
    await tellRequester("Payment plan rejected", `The payment plan for ${unit} was rejected.`);
    return { state: view.state, ledger: null };
  }

  const covered = new Map((read.covered ?? []).map((c) => [String(c.id), c]));
  let moved = plan.moved;
  let installments = plan.installments;
  if (!moved.length) {
    // What the covered charges owe now (§3.4), this household's only.
    const open = plan.covered
      .map((id) => covered.get(id))
      .filter((c): c is any => !!c && idOf(c.member) === plan.member && isWaivableCharge(c.status) && remainingCents(c) > 0);
    const owed = open.reduce((s, c) => s + remainingCents(c), 0);
    const sold = soldOn({ member, memberId: plan.member!, unitId: plan.unit!, links: read.links ?? [], today }) !== null;
    const settled = sold
      ? ({ superseded: "paid", message: `${unit} is no longer theirs.` } as const)
      : settleInstallments(plan.installments, owed);
    if ("superseded" in settled) {
      await patchPlan({ status: "withdrawn", open_key: null, ended_at: now });
      await supersede(approval, now);
      await tellOwner("Your payment plan ask is closed", `The payment plan for ${unit} did not start. ${settled.message}`);
      await tellRequester("Payment plan closed", `The payment plan for ${unit} did not start. ${settled.message}`);
      return { state: "superseded", ledger: null };
    }
    installments = settled.installments;
    moved = open.map((c) => ({
      charge: String(c.id),
      fund: idOf(c.fund),
      request_type: c.request_type,
      cents: remainingCents(c),
      amount_before: Number(c.amount),
    }));
    await patchPlan({ moved, installments });
  }

  // Close what moved onto the plan, as a waiver closes a charge.
  for (const m of moved) {
    const c = covered.get(m.charge);
    if (!c) continue;
    const meta = jsonOf(c.metadata);
    if (meta.plan === plan.id) continue;
    const marked = { ...meta, plan: plan.id };
    if (remainingCents(c) < toCents(c.amount)) {
      const next = applyCut({ status: c.status, amount: c.amount, amount_paid: c.amount_paid, amount_remaining: c.amount_remaining }, fromCents(m.cents));
      await d.request(
        updateItem("payment_requests", c.id, {
          amount: next.amount,
          amount_remaining: next.amount_remaining,
          status: next.status,
          metadata: marked,
          ...(next.status === "paid" ? { paid_at: now } : {}),
        } as any)
      );
    } else {
      await d.request(updateItem("payment_requests", c.id, { status: "canceled", metadata: marked } as any));
    }
    for (const other of await openChargeApprovals(orgId, m.charge)) await supersede(other, now);
  }

  // The installments, one charge per line, found by key on a rerun.
  const lines = planLines({
    covered: moved.map((m) => {
      const c = covered.get(m.charge) ?? {};
      return {
        id: m.charge,
        status: "active",
        request_type: m.request_type as any,
        fund: m.fund,
        amount: m.cents / 100,
        amount_remaining: m.cents / 100,
        due_date: c.due_date ?? null,
        date_created: c.date_created ?? null,
        metadata: c.metadata ?? null,
      } as any;
    }),
    installments,
    order: asApplyOrder(read.org?.[0]?.allocation_order),
  });
  const approver = input.actor.userId ?? [...input.decisions].reverse().find((x) => x.decision === "approve")?.decided_by ?? null;
  const have = new Set((read.billed ?? []).map((c) => String(c.dedupe_key)));
  for (const line of lines) {
    const key = planChargeKey(plan.id, line.n, line.k);
    if (have.has(key)) continue;
    const amount = line.cents / 100;
    try {
      await createAs(
        "payment_requests",
        {
          status: "active",
          organization: orgId,
          member: plan.member,
          unit: plan.unit,
          request_type: line.requestType,
          title: `Payment plan ${line.n} of ${installments.length}`,
          amount,
          amount_paid: 0,
          amount_remaining: amount,
          due_date: installments.find((i) => i.n === line.n)!.due,
          source: "plan",
          source_id: plan.id,
          fund: line.fund,
          dedupe_key: key,
          metadata: { plan_line: { n: line.n, of: installments.length, k: line.k, from: line.from, cents: line.cents }, ...(line.part ? { part: line.part } : {}) },
        },
        approver,
      );
    } catch (e) {
      // A second settle raced this one and wrote it.
      if (!isRecordNotUnique(e)) throw e;
    }
  }

  await patchPlan({ status: "active", approved_at: now, approval: approval.id });
  await close("approved", { executed_at: now });
  for (const other of await loadApprovals(orgId, { payment_plan: { _eq: plan.id }, state: { _in: [...OPEN_STATES] } })) await supersede(other, now);

  const total = moved.reduce((s, m) => s + m.cents, 0);
  const names = await namesFor(orgId, input.decisions.map((x) => x.decided_by));
  let ledger: string | null = null;
  try {
    ledger = await writeAuditEntry(
      buildPaymentPlanApprovedEntry({
        organizationId: orgId,
        organizationName: await orgName(orgId),
        approvalId: approval.id,
        planId: plan.id,
        unit,
        memberId: plan.member,
        memberName: plan.member_name,
        amount: total / 100,
        installments,
        approvedBy: approverNames(input.decisions, names),
        actor: input.actor,
        occurredAt: now,
      })
    );
  } catch (e) {
    console.error("[money-approvals] ledger write failed:", e);
  }
  await tellOwner(
    "Your payment plan is approved",
    `Your payment plan for ${unit} is approved: ${formatMoney(total / 100)} in ${installments.length} monthly payments. Your regular dues are billed as usual.`,
    planScheduleLines(installments),
  );
  await tellRequester("Payment plan approved", `The payment plan for ${unit} was approved.`);
  return { state: "approved", ledger };
}

/**
 * A move the rule decided (docs/spec-charge-corrections.md, decision 3).
 * Checked again first: a charge settled, paid on (it or its late fees), or
 * whose new household left the community meanwhile closes the move as
 * superseded, and whoever asked is told why. Approved: the charge's member
 * and unit change, its unpaid late fees are cancelled (they were charged to
 * a household that never owed it), `charge_moved` goes to the Ledger (board),
 * and both households are told. Rejected: nothing changes. Whoever asked is
 * told the outcome.
 */
async function settleMove(input: {
  orgId: string;
  approval: ApprovalRow;
  view: ApprovalView;
  decisions: readonly DecisionRow[];
  actor: LedgerActor;
  now: string;
  origin?: string | null;
}): Promise<SettleResult> {
  const { orgId, approval, view, now } = input;
  const d = getTypedDirectus();
  const charge = approval.charge ? await loadCorrectableCharge(orgId, approval.charge).catch(() => null) : null;
  const to = approval.proposed?.member ? await loadHousehold(orgId, approval.proposed.member).catch(() => null) : null;
  const facts = charge ? await chargeFacts(orgId, charge) : null;
  const refusal = !charge || !facts ? "the charge is gone" : moveRefusal({ ...facts, approvalOpen: false });
  if (refusal || !to) {
    await supersede(approval, now);
    if (approval.requested_by && charge) {
      await notifyUsers({
        organizationId: orgId,
        recipientUserIds: [approval.requested_by],
        category: "payment",
        subject: "Move closed",
        message: `Moving ${movePhrase({ ...chargeSubject(charge), moveToName: to ? chargeHousehold(to) : null })} was closed: ${
          !to ? "that household is no longer an active member." : String(refusal).replace(/ Ask to Waive.*$/, "")
        }`,
        collection: "payment_requests",
        item: String(charge.id),
        path: "/admin/payments",
        origin: input.origin ?? null,
        excludeUserId: input.actor.userId,
      }).catch((e) => console.error("[money-approvals] move-closed notice failed:", e));
    }
    return { state: "superseded", ledger: null };
  }
  await d.request(updateItem("money_approvals" as any, approval.id, { state: view.state, ...ruleFields(view), decided_at: now } as any));

  const subject: ChargeSubject = { ...chargeSubject(charge), moveToName: chargeHousehold(to) };
  let ledger: string | null = null;
  if (view.state === "approved") {
    const feesOpen = openLateFees(facts!);
    await d.request(
      updateItem("payment_requests", charge.id, { member: String(to.id), unit: approval.proposed?.unit ?? null } as any)
    );
    for (const fee of feesOpen) {
      await d.request(updateItem("payment_requests", fee.id, { status: "canceled" } as any));
      for (const other of await openChargeApprovals(orgId, fee.id)) await supersede(other, now);
    }
    for (const other of await openChargeApprovals(orgId, String(charge.id))) {
      if (other.id !== approval.id) await supersede(other, now);
    }
    const names = await namesFor(orgId, input.decisions.map((x) => x.decided_by));
    try {
      ledger = await writeAuditEntry(
        buildChargeMovedEntry({
          organizationId: orgId,
          organizationName: await orgName(orgId),
          approvalId: approval.id,
          charge: subject,
          toMemberId: String(to.id),
          reason: approval.reason ?? "",
          approvedBy: approverNames(input.decisions, names),
          lateFees: feesOpen.map((f) => ({ id: f.id, amount: fromCents(remainingCents(f as any)) })),
          actor: input.actor,
          occurredAt: now,
        })
      );
    } catch (e) {
      console.error("[money-approvals] ledger write failed:", e);
    }
    const title = chargeTitle(charge);
    const money = formatMoney(charge.amount);
    await notifyHousehold({
      orgId,
      userId: householdUserOf(charge),
      subject: "A charge was removed from your account",
      message: `A ${money} charge for ${title} was removed from your account: it was entered for the wrong household.`,
      chargeId: String(charge.id),
      origin: input.origin ?? null,
    });
    await notifyHousehold({
      orgId,
      userId: idOf(to.user),
      subject: "A charge was added to your account",
      message: `A ${money} charge for ${title}${charge.due_date ? `, due ${formatDay(String(charge.due_date))},` : ""} was added to your account.`,
      chargeId: String(charge.id),
      origin: input.origin ?? null,
    });
  }

  const outcome = view.state === "approved" ? "approved" : "rejected";
  if (approval.requested_by) {
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [approval.requested_by],
      category: "payment",
      subject: `Move ${outcome}`,
      message: `Moving ${movePhrase(subject)} was ${outcome}.`,
      collection: "payment_requests",
      item: String(charge.id),
      path: "/admin/payments",
      origin: input.origin ?? null,
      excludeUserId: input.actor.userId,
    }).catch((e) => console.error("[money-approvals] outcome notice failed:", e));
  }
  return { state: view.state, ledger };
}

/**
 * A charge was paid in full (Mark Paid, or a payment through Stripe): any
 * waiver of it still open has nothing left to give up. Each closes as
 * superseded, and whoever asked is told. Never throws: a payment must not
 * fail, or a webhook retry, because of a waiver.
 */
export async function closeWaiversOfPaidCharge(
  orgId: string | null | undefined,
  chargeId: string,
  origin?: string | null
): Promise<number> {
  if (!orgId || !chargeId) return 0;
  try {
    const open = await openChargeApprovals(orgId, chargeId);
    if (!open.length) return 0;
    const now = new Date().toISOString();
    const charge = await loadCharge(orgId, chargeId).catch(() => null);
    const what = charge ? chargePhrase(chargeSubject(charge)) : "a charge";
    for (const approval of open) {
      await supersede(approval, now);
      if (!approval.requested_by) continue;
      await notifyUsers({
        organizationId: orgId,
        recipientUserIds: [approval.requested_by],
        category: "payment",
        subject: approval.kind === "move" ? "Move closed: the charge was paid" : "Waiver closed: the charge was paid",
        message: `${what[0]!.toUpperCase()}${what.slice(1)} was paid, so the ${approval.kind === "move" ? "move" : "waiver"} you asked for is closed.`,
        collection: "payment_requests",
        item: chargeId,
        path: "/admin/payments",
        origin: origin ?? null,
      }).catch((e) => console.error("[money-approvals] waiver-closed notice failed:", e));
    }
    return open.length;
  } catch (e) {
    console.error("[money-approvals] closing waivers of a paid charge failed:", e);
    return 0;
  }
}

/** The office label a person decides as today ("President"), or null for no seat. */
export function officeLabelOf(seats: readonly Seat[], userId: string): { office: string | null; label: string | null } {
  const office = officeOf(seats, userId);
  return { office, label: office ? OFFICE_LABELS[office] ?? null : null };
}

/**
 * The board changed: ask the rule again about every open approval in the
 * community, and settle what the change decided (approved, rejected, or
 * from "cannot be approved" to waiting, which tells the people it now waits
 * on). Called by the board-term routes and by the daily job, for terms that
 * end on their date. Waivers settle here too: approved cancels the charge.
 */
export async function resettleCommunity(
  orgId: string,
  actor: LedgerActor,
  origin?: string | null
): Promise<{ checked: number; settled: number; reopened: number }> {
  const open = await loadApprovals(orgId, { state: { _in: [...OPEN_STATES] } });
  if (!open.length) return { checked: 0, settled: 0, reopened: 0 };
  const seats = await loadCurrentSeats(orgId);
  const decisions = await loadDecisions(open.map((a) => a.id));
  const standIns = await loadStandIns(orgId, open, seats);
  const now = new Date().toISOString();
  let settled = 0;
  let reopened = 0;
  for (const approval of open) {
    const own = decisions.get(approval.id) ?? [];
    const view = viewOf(approval, seats, own, standIns);
    const result = await settleApproval({ orgId, approval, view, decisions: own, seats, actor, now, origin });
    await postLedgerFor(orgId);
    if (result.state === "approved" || result.state === "rejected") settled++;
    if (approval.state === "cannot_approve" && result.state === "pending") {
      if (approval.expense) {
        const expense = await loadExpense(orgId, approval.expense).catch(() => null);
        if (expense) {
          reopened++;
          await notifyApprovers({ orgId, approval, view, expense: expenseSubject(expense), origin });
        }
      } else if (approval.transfer) {
        const transfer = await loadTransfer(orgId, approval.transfer).catch(() => null);
        if (transfer) {
          reopened++;
          await notifyApprovers({ orgId, approval, view, transfer: await transferSubject(orgId, transfer), origin });
        }
      } else if (approval.kind === "credit" || approval.kind === "refund" || approval.kind === "plan") {
        const asked =
          approval.kind === "plan"
            ? await (await import("./payment-plans")).planAskedSubjectOf(orgId, approval).catch(() => null)
            : await (await import("./approval-execute")).askedSubjectOf(orgId, approval).catch(() => null);
        if (asked) {
          reopened++;
          await notifyApprovers({ orgId, approval, view, asked, origin });
        }
      } else if (approval.charge) {
        const charge = await loadCharge(orgId, approval.charge).catch(() => null);
        if (charge) {
          reopened++;
          await notifyApprovers({ orgId, approval, view, charge: await chargeApprovalSubject(orgId, charge, approval), origin });
        }
      }
    }
  }
  return { checked: open.length, settled, reopened };
}

/**
 * After a board-term route has written: resettle the community's open
 * approvals, credited to whoever changed the board. Never fails the route.
 */
export async function settleAfterBoardChange(event: H3Event, orgId: string): Promise<void> {
  try {
    const session = await getUserSession(event);
    const actor = await ledgerActorFor(orgId, (session?.user ?? null) as Record<string, any> | null);
    await resettleCommunity(orgId, actor, await safeRequestOrigin(event).catch(() => null));
  } catch (e) {
    console.error("[money-approvals] resettle after a board change failed:", e);
  }
}

/** A system actor, for a settlement no person's action caused (the board changed). */
export const SYSTEM_ACTOR: LedgerActor = { userId: null, name: "HOA Connect", email: null };

/**
 * 404 `module_off` unless one of this kind's modules is on
 * (approval-modules.ts): an opening adjustment under Payments or Funds, a
 * credit under Payments, a spend under Expenses.
 */
export async function requireApprovalModule(event: H3Event, orgId: string, kind: unknown): Promise<void> {
  await requireAnyModule(event, orgId, modulesForKind(kind));
}

/**
 * For the list routes: 404 unless some approval module is on, then which
 * kinds the community can see. An approval of a kind whose modules are all
 * off is left out of the list.
 */
export async function visibleApprovalKinds(event: H3Event, orgId: string): Promise<(kind: unknown) => boolean> {
  await requireAnyModule(event, orgId, ANY_APPROVAL_MODULE);
  // The gate row is read once per request (addons.ts), so asking per module costs no reads.
  const on = new Set<string>();
  for (const m of ANY_APPROVAL_MODULE) {
    if (await requireAnyModule(event, orgId, [m]).then(() => true, () => false)) on.add(m);
  }
  return (kind: unknown) => kindVisible(kind, (m) => on.has(m));
}
