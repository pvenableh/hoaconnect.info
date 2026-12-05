/**
 * The demo community's bank feed (docs/spec-bank-accounts.md §2, "Seeds"):
 * Harborview Lofts shows the sample bank from the demo adapter
 * (core/server/connections/demo.ts, `demoBankAdapter`), which reads no network
 * and needs no credentials.
 *
 *   connection   category bank_feed, provider demo, `{}` sealed.
 *   accounts     the sample bank's two: Operating checking (online payments
 *                land here, owners see its balance) and Reserve savings
 *                (board only), mapped to the Operating and Reserve funds.
 *   rows         what one demo sync leaves: about 60 days of bills, the
 *                transfer pair (Operating out, Reserve in: one proposal), the
 *                pending row already posted, and one deposit row for the
 *                Phase 3 demo closed deposit (a candidate, never matched here).
 *
 * The rows are the adapter's final state, written by id (UUIDv5 of the
 * Plaid-style transaction id) so a rerun finds them. Their external ids are
 * the adapter's under the community (../bank/demo-ids.ts), as the sync
 * stores them, so a later "Sync now" finds every row. They are copied, not
 * imported: this file runs under tsx (scripts/seed-demo.ts), which does not
 * resolve `#core/…`, and demo.ts uses it. tests/shared/demo-bank.test.ts runs
 * the adapter to the end and keeps the two identical.
 *
 * Two parts, as ./connections.ts:
 *
 *   planDemoBank()   — pure. The rows, with fixed ids and dates laid back from
 *                      `now`.
 *   seedDemoBank()   — makes the community's bank exactly the plan: removes
 *                      the connections, accounts and rows it did not make (what
 *                      a visitor connected), puts back every field a visitor
 *                      changed (a match, a note, a mapping), removes a
 *                      bank-pair transfer a visitor proposed (with its
 *                      approval and votes) and clears a deposit's account. A
 *                      second run on the same day writes nothing.
 *
 * Run by `pnpm seed:demo` and `/api/demo/reset`; skipped where `pnpm
 * create:bank` has not been applied. Without CONNECTIONS_SECRET_KEY nothing is
 * created. Refuses a community that is not a demo.
 */
import { spaceUuid } from "../../server/utils/space-ids";
import { sealCredentials, type ConnectionKeys } from "../../server/utils/connection-secrets";
import { demoBankExternalId } from "../bank/demo-ids";
import type { ScenarioCtx } from "./scenario";

export const DEMO_BANK_LABEL = "Sample bank";
export const DEMO_BANK_DEPOSIT_ID = "demo-txn-deposit-slip";

const MS_DAY = 24 * 60 * 60 * 1000;

export interface DemoBankAccountPlan {
  id: string;
  organization: string;
  connection: string;
  external_id: string;
  name: string;
  mask: string;
  subtype: string;
  fund: string | null;
  owner_visible: boolean;
  receives_payments: boolean;
  status: "active";
  balance_current: number;
  balance_available: number;
  sort: number;
}

export interface DemoBankTransactionPlan {
  id: string;
  organization: string;
  account: string;
  external_id: string;
  pending_external_id: string | null;
  date: string;
  /** Dollars; positive is money in. */
  amount: number;
  name: string;
  merchant: string | null;
  category_hint: string;
  pending: false;
  removed_at: null;
  match_kind: "none";
}

export const demoBankConnectionId = (orgId: string) => spaceUuid(`demo-bank-connection:${orgId}`);
export const demoBankAccountId = (orgId: string, externalId: string) => spaceUuid(`demo-bank-account:${orgId}:${externalId}`);
export const demoBankTransactionId = (orgId: string, externalId: string) => spaceUuid(`demo-bank-transaction:${orgId}:${externalId}`);

/** The sample bank's accounts (the adapter's `DEMO_BANK_ACCOUNTS`). */
export const DEMO_BANK_ACCOUNT_FACTS = Object.freeze([
  { external_id: "demo-acct-1", name: "Demo Operating Checking", mask: "0001", subtype: "checking", balance: 18250.4, fund: "operating" as const },
  { external_id: "demo-acct-2", name: "Demo Reserve Savings", mask: "0002", subtype: "savings", balance: 64000, fund: "reserve" as const },
]);

/** One feed row as the adapter's last sync leaves it (Plaid's sign: money out is positive). */
interface Fact { id: string; account: string; ago: number; out: number; name: string; merchant: string | null; category: string; pendingId?: string }

const isoDay = (now: Date, daysAgo: number) => new Date(now.getTime() - daysAgo * MS_DAY).toISOString().slice(0, 10);

/** The adapter's rows after its last page: the pending row is gone, the posted row (replacing it) is in. */
function demoFacts(): Fact[] {
  const rows: Fact[] = [];
  const add = (id: string, account: string, ago: number, out: number, name: string, merchant: string | null, category: string, pendingId?: string) =>
    rows.push({ id, account, ago, out, name, merchant, category, ...(pendingId ? { pendingId } : {}) });
  for (let week = 0; week < 8; week++) {
    const day = 58 - week * 7;
    add(`demo-txn-landscape-${week}`, "demo-acct-1", day, 410 + week * 5, "GREEN LAWN LANDSCAPING", "Green Lawn Landscaping", "GENERAL_SERVICES");
    if (week % 2 === 0) add(`demo-txn-cleaning-${week}`, "demo-acct-1", day - 1, 275, "SPARKLE CLEAN SVC", "Sparkle Clean", "GENERAL_SERVICES");
  }
  for (let month = 0; month < 2; month++) {
    const day = 55 - month * 30;
    add(`demo-txn-util-${month}`, "demo-acct-1", day, 640.25 + month * 12.5, "CITY WATER AND POWER", "City Water and Power", "RENT_AND_UTILITIES");
    add(`demo-txn-ins-${month}`, "demo-acct-1", day - 3, 1180, "HARBOR INSURANCE PREMIUM", "Harbor Insurance", "GENERAL_SERVICES");
    add(`demo-txn-interest-${month}`, "demo-acct-2", day - 5, -12.34, "INTEREST PAID", null, "INCOME");
  }
  add("demo-txn-deposit-1", "demo-acct-1", 40, -3250, "DEPOSIT HOA DUES BATCH", null, "INCOME");
  add("demo-txn-deposit-2", "demo-acct-1", 12, -2800.5, "DEPOSIT HOA DUES BATCH", null, "INCOME");
  add("demo-txn-xfer-out", "demo-acct-1", 20, 1500, "ONLINE TRANSFER TO SAV 0002", null, "TRANSFER_OUT");
  add("demo-txn-xfer-in", "demo-acct-2", 20, -1500, "ONLINE TRANSFER FROM CHK 0001", null, "TRANSFER_IN");
  add("demo-txn-posted", "demo-acct-1", 1, 96.4, "HARDWARE STORE", "Hardware Store", "HOME_IMPROVEMENT", "demo-txn-pending");
  return rows;
}

const dollars = (n: number) => Math.round(n * 100) / 100;

/** A closed deposit the bank row is planned for (Phase 3's demo closed deposit). */
export interface DemoDepositFact {
  reference: string | null;
  /** YYYY-MM-DD. */
  depositDate: string;
  bankTotal: number;
}

export interface DemoBankPlan {
  connection: Record<string, unknown>;
  accounts: DemoBankAccountPlan[];
  transactions: DemoBankTransactionPlan[];
}

export function planDemoBank(
  orgId: string,
  now: Date,
  funds: { operating: string | null; reserve: string | null },
  deposit: DemoDepositFact | null = null,
): DemoBankPlan {
  const connectionId = demoBankConnectionId(orgId);
  const accounts = DEMO_BANK_ACCOUNT_FACTS.map<DemoBankAccountPlan>((a, i) => ({
    id: demoBankAccountId(orgId, a.external_id),
    organization: orgId,
    connection: connectionId,
    // Stored under the community, as the sync stores a demo connection's ids (../bank/demo-ids.ts).
    external_id: demoBankExternalId(orgId, a.external_id),
    name: a.name,
    mask: a.mask,
    subtype: a.subtype,
    fund: a.fund === "operating" ? funds.operating : funds.reserve,
    owner_visible: a.fund === "operating",
    receives_payments: a.fund === "operating",
    status: "active",
    balance_current: a.balance,
    balance_available: a.balance,
    sort: i,
  }));
  const rowOf = (externalId: string, account: string, date: string, amount: number, name: string, merchant: string | null, category: string, pendingId: string | null): DemoBankTransactionPlan => ({
    id: demoBankTransactionId(orgId, externalId),
    organization: orgId,
    account: demoBankAccountId(orgId, account),
    external_id: demoBankExternalId(orgId, externalId),
    pending_external_id: pendingId ? demoBankExternalId(orgId, pendingId) : null,
    date,
    amount: dollars(amount),
    name,
    merchant,
    category_hint: category,
    pending: false,
    removed_at: null,
    match_kind: "none",
  });
  const transactions = demoFacts().map((f) => rowOf(f.id, f.account, isoDay(now, f.ago), -f.out || 0, f.name, f.merchant, f.category, f.pendingId ?? null));
  if (deposit) {
    // The day after it was closed, never later than today: the bank row the closed deposit is waiting for.
    const next = new Date(Date.parse(`${deposit.depositDate}T00:00:00Z`) + MS_DAY).toISOString().slice(0, 10);
    const date = next > isoDay(now, 0) ? deposit.depositDate : next;
    transactions.push(rowOf(DEMO_BANK_DEPOSIT_ID, "demo-acct-1", date, deposit.bankTotal, deposit.reference ? `DEPOSIT SLIP ${deposit.reference.replace(/^Slip\s*/i, "")}` : "DEPOSIT", null, "INCOME", null));
  }
  return {
    connection: {
      id: connectionId,
      organization: orgId,
      category: "bank_feed",
      provider: "demo",
      label: DEMO_BANK_LABEL,
      status: "active",
      secret_hint: null,
      settings: null,
      last_error: null,
      external_id: null,
      institution: null,
    },
    accounts,
    transactions,
  };
}

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

const CONNECTION_OWNED = ["organization", "category", "provider", "label", "status", "secret_hint", "settings", "last_error", "external_id", "institution"] as const;
const ACCOUNT_OWNED = ["organization", "connection", "external_id", "name", "mask", "subtype", "fund", "owner_visible", "receives_payments", "status", "balance_current", "balance_available"] as const;
const ROW_OWNED = [
  "organization", "account", "external_id", "pending_external_id", "date", "amount", "name", "merchant", "category_hint", "pending", "removed_at",
  "match_kind", "deposit", "transfer", "expense", "pair", "matched_by", "matched_at", "note",
] as const;

const same = (a: unknown, b: unknown) => {
  if (typeof a === "number" || typeof b === "number") return Number(a ?? NaN) === Number(b ?? NaN);
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
};
const changed = (found: Record<string, any>, want: Record<string, any>, keys: readonly string[]) => {
  const patch: Record<string, unknown> = {};
  for (const k of keys) if (!same(found[k], want[k] ?? null)) patch[k] = want[k] ?? null;
  return patch;
};

export async function seedDemoBank(
  c: ScenarioCtx,
  t: { orgId: string; adminUserId: string; keys: ConnectionKeys | null },
): Promise<void> {
  const { dx, dry, log, now } = c;
  const say = (m: string) => log(`  ${dry ? "(dry) " : ""}${m}`);
  let writes = 0;
  const mut = async (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => {
    writes++;
    say(label);
    if (dry) return null;
    return dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  const read = async (collection: string, query: Record<string, any>): Promise<any[]> => (await dx(`/items/${collection}${qs(query)}`))?.data ?? [];

  log("  Bank feed:");
  try {
    await dx(`/fields/bank_accounts/external_id`);
  } catch {
    log("  Bank feed skipped: bank_accounts does not exist here (pnpm create:bank).");
    return;
  }
  const orgRow = (await dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,is_demo" })}`))?.data;
  if (!orgRow || orgRow.is_demo !== true) throw new Error(`Refusing to seed a bank on ${t.orgId}: not a demo org`);

  const fundRows = await read("finance_funds", { filter: { organization: { _eq: t.orgId } }, fields: "id,kind", limit: 50 }).catch(() => []);
  const funds = {
    operating: (fundRows.find((f) => f.kind === "operating")?.id as string | undefined) ?? null,
    reserve: (fundRows.find((f) => f.kind === "reserve")?.id as string | undefined) ?? null,
  };

  // The Phase 3 demo closed deposit, when receivables are on: its bank row is the candidate.
  const closed = await read("payment_deposits", {
    filter: { organization: { _eq: t.orgId }, status: { _eq: "closed" }, bank_total: { _nnull: true } },
    fields: "id,reference,deposit_date,bank_total,bank_account",
    sort: "-deposit_date",
    limit: 1,
  }).catch(() => []);
  const deposit: DemoDepositFact | null = closed[0]?.deposit_date && closed[0]?.bank_total != null
    ? { reference: closed[0].reference ?? null, depositDate: String(closed[0].deposit_date).slice(0, 10), bankTotal: Number(closed[0].bank_total) }
    : null;

  const plan = planDemoBank(t.orgId, now, funds, deposit);
  const connectionId = String(plan.connection.id);

  // ── The connection ──
  const haveConn = await read("hoa_connections", { filter: { organization: { _eq: t.orgId }, category: { _eq: "bank_feed" } }, fields: `id,secret,user_created,${CONNECTION_OWNED.join(",")}`, limit: -1 });
  const strayConn = haveConn.filter((r) => String(r.id) !== connectionId).map((r) => String(r.id));
  if (strayConn.length) await mut(`bank connections: remove ${strayConn.length} the demo did not make`, "DELETE", "/items/hoa_connections", strayConn);
  const foundConn = haveConn.find((r) => String(r.id) === connectionId);
  if (!foundConn) {
    if (!t.keys) {
      log("  – bank connection not created: CONNECTIONS_SECRET_KEY is not set here");
      return;
    }
    const sealed = sealCredentials({}, t.orgId, t.keys);
    await mut(`+ connection "${DEMO_BANK_LABEL}" (bank_feed, demo)`, "POST", "/items/hoa_connections", {
      ...plan.connection,
      secret: sealed.sealed,
      key_version: sealed.keyVersion,
      last_ok_at: now.toISOString(),
      last_synced_at: now.toISOString(),
      sync_cursor: null,
    });
    await mut("  author: demo admin", "PATCH", `/items/hoa_connections/${connectionId}`, { user_created: t.adminUserId });
  } else {
    const patch = changed(foundConn, plan.connection, CONNECTION_OWNED);
    if ((foundConn.user_created ?? null) !== t.adminUserId) patch.user_created = t.adminUserId;
    if (Object.keys(patch).length) await mut(`bank connection: put back ${Object.keys(patch).join(", ")}`, "PATCH", `/items/hoa_connections/${connectionId}`, patch);
  }

  // ── The accounts ──
  const haveAcc = await read("bank_accounts", { filter: { organization: { _eq: t.orgId } }, fields: `id,${ACCOUNT_OWNED.join(",")}`, limit: -1 });
  const planAcc = new Set(plan.accounts.map((a) => a.id));
  const strayAcc = haveAcc.filter((r) => !planAcc.has(String(r.id))).map((r) => String(r.id));
  if (strayAcc.length) await mut(`bank accounts: remove ${strayAcc.length} the demo did not make`, "DELETE", "/items/bank_accounts", strayAcc);
  for (const a of plan.accounts) {
    const found = haveAcc.find((r) => String(r.id) === a.id);
    if (!found) {
      await mut(`+ account "${a.name}" ••${a.mask}`, "POST", "/items/bank_accounts", { ...a, balance_at: now.toISOString() });
      continue;
    }
    const patch = changed(found, a, ACCOUNT_OWNED);
    if (Object.keys(patch).length) await mut(`account "${a.name}": put back ${Object.keys(patch).join(", ")}`, "PATCH", `/items/bank_accounts/${a.id}`, patch);
  }

  // ── The feed rows ──
  const haveRows = await read("bank_transactions", { filter: { organization: { _eq: t.orgId } }, fields: `id,${ROW_OWNED.join(",")}`, limit: -1 });
  const planRows = new Set(plan.transactions.map((r) => r.id));
  const strayRows = haveRows.filter((r) => !planRows.has(String(r.id))).map((r) => String(r.id));
  for (let i = 0; i < strayRows.length; i += 500) {
    const chunk = strayRows.slice(i, i + 500);
    await mut(`bank rows: remove ${chunk.length} the demo did not make`, "DELETE", "/items/bank_transactions", chunk);
  }
  const missing = plan.transactions.filter((r) => !haveRows.some((h) => String(h.id) === r.id));
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    await mut(`+ ${chunk.length} bank rows`, "POST", "/items/bank_transactions", chunk);
  }
  const clean = { deposit: null, transfer: null, expense: null, pair: null, matched_by: null, matched_at: null, note: null };
  for (const r of plan.transactions) {
    const found = haveRows.find((h) => String(h.id) === r.id);
    if (!found) continue;
    const patch = changed(found, { ...r, ...clean }, ROW_OWNED);
    if (Object.keys(patch).length) await mut(`bank row ${r.external_id}: put back ${Object.keys(patch).join(", ")}`, "PATCH", `/items/bank_transactions/${r.id}`, patch);
  }

  // ── A transfer a visitor proposed from a bank pair: it goes, with its approval and votes ──
  // (the rows above are already unpaired; both links are SET NULL, so the order is safe)
  const pairTransfers = await read("fund_transfers", { filter: { organization: { _eq: t.orgId }, source: { _eq: "bank_pair" } }, fields: "id", limit: -1 }).catch(() => []);
  if (pairTransfers.length) {
    const transferIds = pairTransfers.map((x) => String(x.id));
    const approvals = await read("money_approvals", { filter: { organization: { _eq: t.orgId }, transfer: { _in: transferIds } }, fields: "id", limit: -1 }).catch(() => []);
    const approvalIds = approvals.map((x) => String(x.id));
    const votes = approvalIds.length ? await read("money_approval_decisions", { filter: { approval: { _in: approvalIds } }, fields: "id", limit: -1 }).catch(() => []) : [];
    if (votes.length) await mut(`bank-pair transfer votes: remove ${votes.length}`, "DELETE", "/items/money_approval_decisions", votes.map((x) => String(x.id)));
    if (approvalIds.length) await mut(`bank-pair transfer approvals: remove ${approvalIds.length}`, "DELETE", "/items/money_approvals", approvalIds);
    await mut(`bank-pair transfers: remove ${transferIds.length} a visitor proposed`, "DELETE", "/items/fund_transfers", transferIds);
  }

  // ── A deposit a visitor matched: its account goes ──
  const withAccount = await read("payment_deposits", { filter: { organization: { _eq: t.orgId }, bank_account: { _in: plan.accounts.map((a) => a.id) } }, fields: "id", limit: -1 }).catch(() => []);
  for (const d of withAccount) await mut(`deposit ${d.id}: clear its bank account`, "PATCH", `/items/payment_deposits/${d.id}`, { bank_account: null });

  if (!writes) log("  = bank feed already current");
}
