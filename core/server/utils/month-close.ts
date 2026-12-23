/**
 * Checked, signed off, locked: the server half (docs/spec-month-close.md §3, §7, §8; package C.2).
 *
 * Reads and writes `ledger_periods` and `ledger_bank_checks` with the app's
 * client (only the app's token writes them, spec §8). Who may do what comes
 * from the oversight grants (core/shared/ledger/close/grants.ts); whether they
 * may do it now comes from the month's state (core/shared/ledger/close/period.ts).
 *
 * Keys: `ledger_periods.scope_key` is `<orgId>:<period>`; `ledger_bank_checks.scope_key`
 * is `<bank account id>:<period>`.
 *
 * The Community Ledger (`org_audit_log`) has no event type for a month checked,
 * signed off or reopened (core/shared/ledger/events.ts), and adding one is a
 * schema change, so these are recorded on the month's row only: `checked_by`,
 * `signed_by` and the `reopened` list (who asked, why, who agreed, when).
 */
import * as sdk from "@directus/sdk";
import { ledgerScope } from "../../shared/ledger/books/scope";
import { grantsOf, holdersOf, isOfficerOrBoard, type GrantRows, type OversightPerson } from "../../shared/ledger/close/grants";
import {
  canAgreeReopen,
  canAskReopen,
  canCheck,
  canSignOff,
  monthsToReopen,
  pendingReopen,
  type Answer,
  type CloseActor,
  type PeriodRow,
  type ReopenRecord,
} from "../../shared/ledger/close/period";
import { lastDayOf } from "../../shared/ledger/close/months";
import { isCurrentBoardTerm } from "../../shared/roles/role-context";
import { localIsoDate, orgTimeZone } from "../../shared/org-timezone";
import { fiscalYearOpenOn, lockedPeriodsOf, readMany, type LedgerClient, type YearRow } from "./ledger-writer";
import type { MonthCheckView } from "./month-check";

const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);
const createItem = (...a: unknown[]) => (sdk as any).createItem(...a);
const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

async function readAll(client: LedgerClient, collection: string, query: Record<string, unknown>): Promise<any[]> {
  return ((await client.request(readItems(collection, { limit: -1, ...query }))) ?? []) as any[];
}

/** A refusal the routes turn into a 4xx with the plain message. */
export class CloseRefusal extends Error {
  constructor(
    message: string,
    readonly statusCode = 409,
  ) {
    super(message);
  }
}
const refuseUnless = (a: Answer): Answer => {
  if (a.ok === false) throw new CloseRefusal(a.message, a.forbidden ? 403 : 409);
  return a;
};

export type StoredPeriod = PeriodRow & { id: string };

export interface CloseContext {
  orgId: string;
  today: string;
  periods: StoredPeriod[];
  years: YearRow[];
  /** `YYYY-MM` of the books start; null when nothing says (the month asked about is then the first). */
  booksStart: string | null;
  people: OversightPerson[];
  rows: GrantRows;
  /** The person acting, null when they are not a current member. */
  actor: CloseActor | null;
}

/**
 * Everything a close step needs, in a handful of serial reads. Null when the
 * community keeps no ledger (FUND_LEDGER, finance level, setup; 605 Lincoln never).
 */
export async function loadCloseContext(
  client: LedgerClient,
  orgId: string,
  userId: string,
  opts: { flag?: string; now?: Date; pmRoleId?: string | null } = {},
): Promise<CloseContext | null> {
  const org = { organization: { _eq: orgId } };
  // One request when the client can batch: Directus answers each request in turn, so every independent read goes together.
  const got = await readMany(client, {
    orgs: ["hoa_organizations", ["id", "slug", "modules", "payment_setup", "timezone", "books_start_date"], { id: { _eq: orgId } }],
    periods: ["ledger_periods", ["id", "period", "state", "checked_by", "signed_by", "reopened", "note"], org],
    years: ["ledger_years", ["id", "fiscal_year", "starts_on", "ends_on", "state"], org],
    firstEntry: ["ledger_entries", ["period"], org, { sort: ["period"], limit: 1 }],
    members: [
      "hoa_members",
      ["id", "user", "status", "role", "manager_permissions", "board_member_terms.title", "board_member_terms.status", "board_member_terms.term_start", "board_member_terms.term_end"],
      org,
      { deep: { board_member_terms: { _filter: { status: { _eq: "published" } }, _limit: -1 } } },
    ],
    grants: ["oversight_grants", ["holder_member", "holder_group", "grant", "ended_at"], org],
  });
  const [orgRow] = got.orgs;
  if (!ledgerScope(orgRow, opts.flag ?? process.env.FUND_LEDGER).on) return null;
  const today = localIsoDate(orgTimeZone(orgRow), opts.now ?? new Date());
  const periods = got.periods.map((p) => ({
    ...p,
    checked_by: idOf(p.checked_by),
    signed_by: idOf(p.signed_by),
    reopened: Array.isArray(p.reopened) ? p.reopened : [],
  })) as StoredPeriod[];
  const years = got.years as YearRow[];
  let booksStart: string | null = orgRow?.books_start_date ? String(orgRow.books_start_date).slice(0, 7) : null;
  if (!booksStart) {
    const [first] = got.firstEntry;
    booksStart = first?.period ? String(first.period) : null;
  }
  const { members, grants } = got;
  const viaGroups = grants.some((g) => idOf(g.holder_group))
    ? await readMany(client, { groupMembers: ["oversight_group_members", ["group", "member", "ended_at"], org], groups: ["oversight_groups", ["id", "ended_at"], org] })
    : { groupMembers: [] as any[], groups: [] as any[] };
  const groupMembers = viaGroups.groupMembers;
  const groups = groupMembers.length ? viaGroups.groups : [];
  const rows: GrantRows = { grants, groupMembers, groups };

  const people: OversightPerson[] = members
    .filter((m) => m.status === "active" && idOf(m.user))
    .map((m) => ({
      memberId: String(m.id),
      userId: idOf(m.user),
      boardTitles: ((m.board_member_terms ?? []) as any[]).filter((t) => t && typeof t === "object" && isCurrentBoardTerm(t, today)).map((t) => t.title ?? null),
      managerWithBilling: !!opts.pmRoleId && idOf(m.role) === opts.pmRoleId && (m.manager_permissions as Record<string, unknown> | null)?.billing === true,
    }));
  const mine = people.filter((p) => p.userId === userId);
  const actor: CloseActor | null = mine.length
    ? {
        userId,
        // A person with two memberships here holds what either holds.
        grants: new Set(mine.flatMap((p) => [...grantsOf(p, rows)])),
        officerOrBoard: mine.some((p) => isOfficerOrBoard(p)),
      }
    : null;
  return { orgId, today, periods, years, booksStart, people, rows, actor };
}

/** The months no entry may be dated in (signed off, or in a closed year). */
export const lockedOf = (ctx: { periods: ReadonlyArray<{ period: string; state?: string | null }>; years: readonly YearRow[] }): string[] => [...lockedPeriodsOf(ctx.periods, ctx.years)].sort();

/** Only the locked months, in three reads (for forms that warn before saving). Null when no ledger. */
export async function loadLocked(client: LedgerClient, orgId: string, opts: { flag?: string } = {}): Promise<string[] | null> {
  const org = { organization: { _eq: orgId } };
  const got = await readMany(client, {
    orgs: ["hoa_organizations", ["id", "slug", "modules", "payment_setup"], { id: { _eq: orgId } }],
    periods: ["ledger_periods", ["period", "state"], { ...org, state: { _eq: "signed_off" } }],
    years: ["ledger_years", ["starts_on", "ends_on", "state"], { ...org, state: { _eq: "closed" } }],
  });
  if (!ledgerScope(got.orgs[0], opts.flag ?? process.env.FUND_LEDGER).on) return null;
  const { periods, years } = got;
  return lockedOf({ periods, years });
}

const yearClosedFor = (ctx: CloseContext, period: string) => !fiscalYearOpenOn(`${period}-01`, ctx.years);

function needActor(ctx: CloseContext): CloseActor {
  if (!ctx.actor) throw new CloseRefusal("Only members of this community can do this.", 403);
  return ctx.actor;
}

/** Different people (by login) holding "check a month" or "sign off a month". */
export function checkOrSignOffHolders(ctx: Pick<CloseContext, "people" | "rows">): number {
  return new Set(holdersOf(ctx.people, ctx.rows, ["month_check", "month_signoff"]).map((p) => p.userId ?? p.memberId)).size;
}

async function upsertPeriod(client: LedgerClient, ctx: CloseContext, period: string, patch: Record<string, unknown>): Promise<void> {
  const row = ctx.periods.find((p) => p.period === period);
  if (row) await client.request(updateItem("ledger_periods", row.id, patch));
  else await client.request(createItem("ledger_periods", { organization: ctx.orgId, period, scope_key: `${ctx.orgId}:${period}`, state: "open", reopened: [], ...patch }));
}

async function bankCheckRow(client: LedgerClient, orgId: string, account: string, period: string): Promise<any | null> {
  const [row] = await readAll(client, "ledger_bank_checks", { fields: ["id", "items", "bank_balance_source"], filter: { organization: { _eq: orgId }, scope_key: { _eq: `${account}:${period}` } }, limit: 1 });
  return row ?? null;
}

async function upsertBankCheck(client: LedgerClient, orgId: string, account: string, period: string, patch: Record<string, unknown>): Promise<void> {
  const row = await bankCheckRow(client, orgId, account, period);
  if (row) await client.request(updateItem("ledger_bank_checks", row.id, patch));
  else await client.request(createItem("ledger_bank_checks", { organization: orgId, period, bank_account: account, scope_key: `${account}:${period}`, ...patch }));
}

/**
 * The checker types the statement's closing balance, and/or notes an "on the way"
 * item (by its ref) as explained (spec §2.1 typed, §2.3). Needs "check a month";
 * the month must not be signed off.
 */
export async function typeBalance(
  client: LedgerClient,
  ctx: CloseContext,
  input: { period: string; bankAccount: string; balanceCents?: number | null; noteRef?: string | null; noteText?: string | null; statementFile?: string | null },
): Promise<void> {
  const actor = needActor(ctx);
  if (!actor.grants.has("month_check")) throw new CloseRefusal("You can't type a bank balance. Ask the board to give you \"Check a month\".", 403);
  const state = ctx.periods.find((p) => p.period === input.period)?.state ?? "open";
  if (state === "signed_off") throw new CloseRefusal("This month is signed off, so its bank check can't change.");
  const [acct] = await readAll(client, "bank_accounts", { fields: ["id"], filter: { organization: { _eq: ctx.orgId }, id: { _eq: input.bankAccount } }, limit: 1 });
  if (!acct) throw new CloseRefusal("That bank account isn't this community's.", 404);
  const patch: Record<string, unknown> = {};
  if (input.balanceCents != null) {
    Object.assign(patch, { bank_balance_cents: input.balanceCents, bank_balance_source: "typed", typed_by: actor.userId, typed_at: new Date().toISOString() });
    if (input.statementFile) patch.statement_file = input.statementFile;
  }
  if (input.noteRef) {
    const row = await bankCheckRow(client, ctx.orgId, input.bankAccount, input.period);
    const items = (row?.items && typeof row.items === "object" ? row.items : {}) as Record<string, any>;
    const noted = new Set<string>(Array.isArray(items.noted) ? items.noted : []);
    noted.add(input.noteRef);
    patch.items = { ...items, noted: [...noted], notes: { ...(items.notes ?? {}), [input.noteRef]: { text: input.noteText ?? null, by: actor.userId, at: new Date().toISOString() } } };
  }
  if (!Object.keys(patch).length) throw new CloseRefusal("Type the statement's closing balance, or pick an item to note.", 400);
  await upsertPeriodIfChecked(client, ctx, input.period);
  await upsertBankCheck(client, ctx.orgId, input.bankAccount, input.period, patch);
}

/** A typed balance or a note changes the check: a checked month goes back to open. */
async function upsertPeriodIfChecked(client: LedgerClient, ctx: CloseContext, period: string) {
  const row = ctx.periods.find((p) => p.period === period);
  if (row?.state === "checked") await upsertPeriod(client, ctx, period, { state: "open", note: "The bank check changed after the month was checked, so it needs checking again." });
}

/** Mark a month checked (spec §3.1). */
export async function markChecked(
  client: LedgerClient,
  ctx: CloseContext,
  period: string,
  check: Pick<MonthCheckView, "agrees" | "toLookAtCount">,
  booksCheck: ReadonlyArray<{ rule: string; ok: boolean }>,
): Promise<void> {
  const actor = needActor(ctx);
  refuseUnless(
    canCheck({
      period,
      periods: ctx.periods,
      booksStart: ctx.booksStart ?? period,
      today: ctx.today,
      bankAgrees: check.agrees,
      toLookAtCount: check.toLookAtCount,
      booksCheck,
      actor,
      yearClosed: yearClosedFor(ctx, period),
    }),
  );
  await upsertPeriod(client, ctx, period, { state: "checked", checked_by: actor.userId, checked_at: new Date().toISOString(), note: null });
}

/** Did this person record or pay an expense dated in the month? (spec §3.1: warn, don't block). */
export async function spentThisMonth(client: LedgerClient, orgId: string, userId: string, period: string): Promise<boolean> {
  const rows = await readAll(client, "payment_expenses", {
    fields: ["entered_by", "paid_by"],
    filter: { organization: { _eq: orgId }, status: { _eq: "paid" }, paid_date: { _between: [`${period}-01`, lastDayOf(period)] } },
  });
  return rows.some((r) => idOf(r.entered_by) === userId || idOf(r.paid_by) === userId);
}

/**
 * Sign a checked month off: freezes each account's bank check into
 * `ledger_bank_checks` and locks the month (spec §2.3, §3.1). Returns the warning
 * the signer was shown, if any. `confirmed` must be true when there is a warning.
 */
export async function signOff(
  client: LedgerClient,
  ctx: CloseContext,
  period: string,
  check: MonthCheckView,
  opts: { confirmed?: boolean } = {},
): Promise<{ warning?: string }> {
  const actor = needActor(ctx);
  const answer = refuseUnless(
    canSignOff({
      period,
      periods: ctx.periods,
      booksStart: ctx.booksStart ?? period,
      actor,
      holdersOfCheckOrSignOff: checkOrSignOffHolders(ctx),
      signerSpentThisMonth: await spentThisMonth(client, ctx.orgId, actor.userId, period),
      yearClosed: yearClosedFor(ctx, period),
    }),
  ) as { ok: true; warning?: string };
  // After the rights and state checks, so a person who may not sign off is told that, not that the bank figures moved (walk S13).
  if (!check.agrees) throw new CloseRefusal("This month no longer agrees with the bank. It needs checking again before it is signed off.");
  if (answer.warning && !opts.confirmed) throw Object.assign(new CloseRefusal(answer.warning, 409), { warning: true });
  for (const a of check.accounts) {
    await upsertBankCheck(client, ctx.orgId, a.account, period, {
      ledger_balance_cents: a.ledgerCents,
      bank_balance_cents: a.bankCents,
      bank_balance_source: a.bankSource,
      on_the_way_cents: a.onTheWay.cents,
      items: { onTheWay: a.onTheWay, toLookAt: a.toLookAt, noted: a.noted.map((n) => n.ref ?? n.row).filter(Boolean), notedItems: a.noted, frozen_at: new Date().toISOString() },
      agrees: a.agrees,
    });
  }
  await upsertPeriod(client, ctx, period, { state: "signed_off", signed_by: actor.userId, signed_at: new Date().toISOString() });
  return answer.warning ? { warning: answer.warning } : {};
}

/** Ask to reopen a signed-off month, with a reason (spec §3.3). */
export async function askReopen(client: LedgerClient, ctx: CloseContext, period: string, reason: string): Promise<void> {
  const actor = needActor(ctx);
  refuseUnless(canAskReopen({ period, periods: ctx.periods, actor, reason, yearClosed: yearClosedFor(ctx, period) }));
  const row = ctx.periods.find((p) => p.period === period)!;
  const ask: ReopenRecord = { asked_by: actor.userId, asked_at: new Date().toISOString(), reason: reason.trim() };
  await upsertPeriod(client, ctx, period, { reopened: [...(row.reopened ?? []), ask] });
}

/**
 * A second person agrees: the month and every later signed-off or checked month
 * go back to open; the reopening is logged on the month's row (spec §3.3).
 */
export async function agreeReopen(client: LedgerClient, ctx: CloseContext, period: string): Promise<string[]> {
  const actor = needActor(ctx);
  const row = ctx.periods.find((p) => p.period === period);
  const ask = pendingReopen(row);
  const asker = ctx.people.filter((p) => ask && p.userId === ask.asked_by);
  refuseUnless(canAgreeReopen({ period, periods: ctx.periods, actor, askerOfficerOrBoard: asker.some((p) => isOfficerOrBoard(p)), yearClosed: yearClosedFor(ctx, period) }));
  const months = monthsToReopen(ctx.periods, period);
  const now = new Date().toISOString();
  const log = [...(row!.reopened ?? []).slice(0, -1), { ...ask!, agreed_by: actor.userId, agreed_at: now, periods: months }];
  for (const p of months) {
    const patch: Record<string, unknown> = { state: "open", checked_by: null, checked_at: null, signed_by: null, signed_at: null };
    if (p === period) patch.reopened = log;
    else patch.note = `Reopened with ${period} on ${now.slice(0, 10)}.`;
    await upsertPeriod(client, ctx, p, patch);
  }
  return months;
}
