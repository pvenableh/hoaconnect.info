/**
 * Stripe payouts stored and itemised (docs/spec-payments-desk.md §7.2, D-32;
 * package 4.5a). Used by the webhook (`payout.*` on the Connect endpoint) and
 * by `scripts/sync-stripe-payouts.ts`, so both store a payout the same way.
 * No Nuxt auto-imports: the script imports this file directly.
 *
 * - `bookPayout` upserts one `stripe_payouts` row by `stripe_payout_id`. A
 *   replay writes nothing; a late, older event never steps the status back.
 * - A routed payout (spec-fund-routing §4.7, 6.2b) keeps the `payout_account`,
 *   `route_key` and `route_lines` the daily job stored: an event never writes
 *   them, except to fill them from the payout's metadata and its run's plan
 *   when the event arrived before the job stored the row. When one fails, its
 *   payout account becomes `failing` with Stripe's reason (§4.8): nothing is
 *   routed to it until it is fixed, and its lines no longer count as sent.
 * - Once paid and reconciled, an automatic payout is itemised once
 *   (`itemisePayout`). Stripe can list its balance transactions only after
 *   `reconciliation_status` is `completed`, which can come after `payout.paid`;
 *   a paid payout still `in_progress` waits for `payout.reconciliation_completed`
 *   (or, in test mode, the next `sync-stripe-payouts` run). Its balance transactions are
 *   listed on the connected account; each payment
 *   is named by its PaymentIntent and gets `payout` set (one batched update);
 *   everything else is stored in `items`. Manual payouts (Phase 6) are refused
 *   that listing by Stripe and are left for the ledger (spec-fund-routing).
 */
import type Stripe from "stripe";
import { createItem, readItems, updateItem, updateItems } from "@directus/sdk";
import {
  DESTINATION_PAYMENT,
  destinationIdOf,
  nextPayoutStatus,
  payoutFieldsOf,
  payoutMakeup,
  readyToItemise,
  splitPayoutListing,
  type BalanceTxnLike,
  type PayoutItem,
  type PayoutLike,
  type PayoutPaymentLine,
  type PayoutStatus,
} from "../../shared/billing/payout-items";

type Client = { request: (op: any) => Promise<any> };

const ROW_FIELDS = [
  "id", "organization", "stripe_payout_id", "stripe_account", "amount", "status", "arrival_date", "automatic",
  "destination_last4", "bank_account", "failure_message", "livemode", "items_read_at",
  "payout_account", "route_key", "route_lines",
];

const idOf = (v: unknown): string | null =>
  !v ? null : typeof v === "string" ? v : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : null;

const notUnique = (e: unknown) => {
  const errs = (e as { errors?: Array<{ extensions?: { code?: string } }> })?.errors;
  return Array.isArray(errs) && errs.some((x) => x?.extensions?.code === "RECORD_NOT_UNIQUE");
};

export interface BookPayoutResult {
  /** Why nothing was stored: a platform payout, or an account no community has. */
  skipped?: "platform" | "no_community";
  orgId?: string;
  rowId?: string;
  created?: boolean;
  /** Fields written (empty on a replay). */
  changed?: string[];
  status?: PayoutStatus;
  /** The status moved into `failed` with this event. */
  failedNow?: boolean;
  itemised?: ItemiseResult | null;
}

export interface ItemiseResult {
  payments: number;
  named: number;
  items: PayoutItem[];
  gross: number;
  fees: number;
  refunds: number;
  other: number;
  /** Transactions newly linked to the payout. */
  linked: string[];
}

/**
 * Store one payout event. `write: false` (the script's dry run) reads Stripe
 * and Directus and answers what it would write.
 */
export async function bookPayout(opts: {
  directus: Client;
  stripe: Stripe;
  payout: PayoutLike;
  account: string | null | undefined;
  write?: boolean;
  /** Itemise when it is paid (default true). */
  itemise?: boolean;
}): Promise<BookPayoutResult> {
  const { directus, stripe, payout } = opts;
  const write = opts.write !== false;
  const account = opts.account ?? null;
  // Hue's own payouts (the platform account) are no community's.
  if (!account) return { skipped: "platform" };

  const [org] = (await directus.request(
    readItems("hoa_organizations" as never, { filter: { stripe_connect_account_id: { _eq: account } }, fields: ["id"], limit: 1 } as never),
  )) as Array<{ id: string }>;
  if (!org) return { skipped: "no_community" };
  const orgId = String(org.id);

  const readRow = async () =>
    ((await directus.request(
      readItems("stripe_payouts" as never, { filter: { stripe_payout_id: { _eq: payout.id } }, fields: ROW_FIELDS, limit: 1 } as never),
    )) as Array<Record<string, any>>)[0] ?? null;
  let row = await readRow();
  const statusBefore: unknown = row?.status ?? null;

  const fields = payoutFieldsOf(payout, account);
  fields.status = nextPayoutStatus(row?.status, fields.status);
  // A failure message belongs to a failed payout only, and is kept once seen.
  if (fields.status !== "failed") fields.failure_message = null;
  else if (!fields.failure_message) fields.failure_message = row?.failure_message ?? null;

  const last4 = fields.destination_last4 ?? row?.destination_last4 ?? (await last4Of(stripe, account, payout));
  const next: Record<string, unknown> = { ...fields, destination_last4: last4 ?? null };
  if (!idOf(row?.bank_account) && last4) {
    const bank = await bankAccountFor(directus, orgId, last4);
    if (bank) next.bank_account = bank;
  }

  const changed: string[] = [];
  let created = false;
  if (!row) {
    changed.push(...Object.keys(next));
    if (write) {
      try {
        row = await directus.request(createItem("stripe_payouts" as never, { organization: orgId, ...next } as never));
        created = true;
      } catch (e) {
        // Two deliveries raced: the other wrote it. Fall through to an update.
        if (!notUnique(e)) throw e;
        row = await readRow();
        changed.length = 0;
      }
    } else {
      created = true;
    }
  }
  if (row && !created) {
    const diff: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(next)) {
      const was = k === "bank_account" ? idOf(row[k]) : row[k];
      if (!same(was, v)) diff[k] = v;
    }
    changed.push(...Object.keys(diff));
    if (write && Object.keys(diff).length) await directus.request(updateItem("stripe_payouts" as never, row.id, diff as never));
  }

  const rowId = row?.id ? String(row.id) : undefined;
  const failedNow = fields.status === "failed" && statusBefore !== "failed";

  // A routed payout whose event came first: its route fields from the metadata and its run.
  const route = await routeFieldsFor(directus, orgId, payout, row);
  if (route && write && rowId) {
    await directus.request(updateItem("stripe_payouts" as never, rowId, route as never));
    changed.push(...Object.keys(route));
  }
  const payoutAccount = idOf(row?.payout_account) ?? (route?.payout_account as string | undefined) ?? null;
  if (fields.status === "failed" && payoutAccount && write) {
    await markAccountFailing(directus, orgId, payoutAccount, fields.failure_message ?? null);
  }

  let itemised: ItemiseResult | null = null;
  if (opts.itemise !== false && fields.status === "paid" && fields.automatic && !row?.items_read_at && readyToItemise(payout)) {
    itemised = await itemisePayout({ directus, stripe, orgId, rowId: rowId ?? null, payoutId: payout.id, account, write });
  }
  return { orgId, rowId, created, changed, status: fields.status, failedNow, itemised };
}

/**
 * The route fields a manual payout made by the routed-payouts job should carry
 * and its row lacks: from `metadata.route_key` / `payout_account`, the lines
 * from the run's stored plan (`metadata.run`). Null when there is nothing to fill.
 */
async function routeFieldsFor(directus: Client, orgId: string, payout: PayoutLike, row: Record<string, any> | null): Promise<Record<string, unknown> | null> {
  const md = payout.metadata ?? null;
  const key = md?.route_key ? String(md.route_key) : "";
  if (payout.automatic !== false || !key || !row) return null;
  const hasLines = Array.isArray(row.route_lines) ? row.route_lines.length > 0 : !!row.route_lines;
  if (row.route_key && hasLines && idOf(row.payout_account)) return null;
  const named = md?.payout_account ? String(md.payout_account) : key.split(":").at(-1) || null;
  // Only an account of this community (6.5's security review: metadata is ours, but never trust it across orgs).
  const [own] = named
    ? (((await directus.request(
        readItems("payout_accounts" as never, { filter: { id: { _eq: named }, organization: { _eq: orgId } }, fields: ["id"], limit: 1 } as never),
      )) ?? []) as Array<{ id: string }>)
    : [];
  const accountId = own ? named : null;
  let lines: Array<{ fund: string; cents: number }> | null = null;
  if (md?.run) {
    const [run] = ((await directus.request(
      readItems("route_runs" as never, { filter: { id: { _eq: String(md.run) }, organization: { _eq: orgId } }, fields: ["id", "plan"], limit: 1 } as never),
    )) ?? []) as Array<{ plan?: any }>;
    const plan = typeof run?.plan === "string" ? JSON.parse(run.plan) : run?.plan;
    const r = (Array.isArray(plan?.routes) ? plan.routes : []).find((x: any) => String(x.accountId) === accountId);
    if (r && Math.trunc(Number(r.cents)) === payout.amount) lines = (r.lines ?? []).map((l: any) => ({ fund: String(l.fundId ?? l.fund), cents: Math.trunc(Number(l.cents) || 0) }));
  }
  const out: Record<string, unknown> = {};
  if (!row.route_key) out.route_key = key;
  if (!idOf(row.payout_account) && accountId) out.payout_account = accountId;
  if (!hasLines && lines) out.route_lines = lines;
  return Object.keys(out).length ? out : null;
}

/** A routed payout failed: its account is `failing` with Stripe's reason (spec-fund-routing §4.8). A removed account stays removed. */
async function markAccountFailing(directus: Client, orgId: string, accountId: string, message: string | null): Promise<void> {
  const [acct] = ((await directus.request(
    readItems("payout_accounts" as never, { filter: { id: { _eq: accountId }, organization: { _eq: orgId } }, fields: ["id", "status", "failure_message"], limit: 1 } as never),
  )) ?? []) as Array<{ id: string; status?: string | null; failure_message?: string | null }>;
  if (!acct || acct.status === "removed") return;
  const failure = message ?? acct.failure_message ?? "The bank refused the payout.";
  if (acct.status === "failing" && acct.failure_message === failure) return;
  await directus.request(updateItem("payout_accounts" as never, acct.id as never, { status: "failing", failure_message: failure } as never));
}

const same = (a: unknown, b: unknown) => {
  if (a == null && b == null) return true;
  if (typeof b === "number" && a != null && a !== "") return Math.round(Number(a) * 100) === Math.round(b * 100);
  if (typeof b === "boolean") return Boolean(a) === b;
  return String(a ?? "") === String(b ?? "");
};

/** The receiving account's last 4, read from the connected account when the event did not expand it. */
async function last4Of(stripe: Stripe, account: string, payout: PayoutLike): Promise<string | null> {
  const dest = destinationIdOf(payout);
  if (!dest) return null;
  try {
    const ext = (await stripe.accounts.retrieveExternalAccount(account, dest)) as { last4?: string | null };
    return ext?.last4 ? String(ext.last4).slice(-4) : null;
  } catch (err) {
    console.warn(`[payouts] could not read ${dest} on ${account}:`, (err as Error).message);
    return null;
  }
}

/** The community's bank account ending in `last4`: the one that receives payments first, else the only one. */
async function bankAccountFor(directus: Client, orgId: string, last4: string): Promise<string | null> {
  const rows = (await directus.request(
    readItems("bank_accounts" as never, { filter: { organization: { _eq: orgId }, mask: { _eq: last4 } }, fields: ["id", "receives_payments"], limit: -1 } as never),
  )) as Array<{ id: string; receives_payments?: boolean | null }>;
  const receiving = rows.filter((r) => r.receives_payments);
  if (receiving.length === 1) return String(receiving[0]!.id);
  return rows.length === 1 ? String(rows[0]!.id) : null;
}

/** Every balance transaction in the payout, sources expanded, read on the connected account. */
async function listPayoutTxns(stripe: Stripe, payoutId: string, account: string): Promise<BalanceTxnLike[]> {
  const out: BalanceTxnLike[] = [];
  let after: string | undefined;
  for (let page = 0; page < 100; page++) {
    const res = await stripe.balanceTransactions.list(
      { payout: payoutId, limit: 100, expand: ["data.source"], ...(after ? { starting_after: after } : {}) },
      { stripeAccount: account },
    );
    out.push(...(res.data as unknown as BalanceTxnLike[]));
    if (!res.has_more || !res.data.length) break;
    after = res.data[res.data.length - 1]!.id;
  }
  return out;
}

/**
 * The PaymentIntent behind each payment line: a direct charge names it; a
 * legacy destination charge's `py_` came from the platform's transfer, whose
 * source charge names it (R2 item 3).
 */
async function intentsOf(stripe: Stripe, lines: PayoutPaymentLine[], account: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const l of lines) {
    let pi = l.paymentIntent;
    let transfer = l.transfer;
    try {
      if (!pi && !transfer) {
        const ch = await stripe.charges.retrieve(l.source, {}, { stripeAccount: account });
        pi = idOf(ch.payment_intent);
        transfer = idOf((ch as { source_transfer?: unknown }).source_transfer);
      }
      if (!pi && transfer) {
        const tr = await stripe.transfers.retrieve(transfer, { expand: ["source_transaction"] });
        const src = tr.source_transaction as unknown;
        pi = src && typeof src === "object" ? idOf((src as { payment_intent?: unknown }).payment_intent) : null;
        if (!pi && typeof src === "string") {
          const ch = await stripe.charges.retrieve(src);
          pi = idOf(ch.payment_intent);
        }
      }
    } catch (err) {
      console.warn(`[payouts] could not follow ${l.source}:`, (err as Error).message);
    }
    if (pi) out.set(l.bt, pi);
  }
  return out;
}

/** List, name and store what one automatic payout carried. */
export async function itemisePayout(opts: {
  directus: Client;
  stripe: Stripe;
  orgId: string;
  rowId: string | null;
  payoutId: string;
  account: string;
  write?: boolean;
}): Promise<ItemiseResult> {
  const { directus, stripe, orgId, rowId, payoutId, account } = opts;
  const write = opts.write !== false && !!rowId;
  const { payments, items } = splitPayoutListing(payoutId, await listPayoutTxns(stripe, payoutId, account));
  const intents = await intentsOf(stripe, payments, account);
  const piIds = [...new Set(intents.values())];
  const txs = piIds.length
    ? ((await directus.request(
        readItems("payment_transactions" as never, {
          filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _in: piIds } },
          fields: ["id", "stripe_payment_intent_id", "payout"],
          limit: -1,
        } as never),
      )) as Array<{ id: string; stripe_payment_intent_id: string; payout?: unknown }>)
    : [];
  const txOfPi = new Map(txs.map((t) => [t.stripe_payment_intent_id, t]));

  const named: PayoutPaymentLine[] = [];
  const unnamed: PayoutPaymentLine[] = [];
  const linked: string[] = [];
  const destination: PayoutItem[] = [];
  for (const p of payments) {
    const pi = intents.get(p.bt);
    const t = pi ? txOfPi.get(pi) : undefined;
    const other = t ? idOf(t.payout) : null;
    // A payment already in another payout stays there; this one lists it as an item.
    if (!t || (other && other !== rowId)) {
      if (t) console.warn(`[payouts] ${t.id} is already in payout ${other}; ${payoutId} lists it as an item`);
      unnamed.push(p);
      continue;
    }
    named.push(p);
    if (!other) linked.push(String(t.id));
    // A platform transfer landing: the platform paid Stripe's fee (rule 17).
    if (p.transfer) destination.push({ type: DESTINATION_PAYMENT, amount: 0, cents: 0, ref: String(t.id), bt: "" });
  }
  const makeup = payoutMakeup(named, unnamed, [...items, ...destination]);

  if (write) {
    if (linked.length) await directus.request(updateItems("payment_transactions" as never, linked as never, { payout: rowId } as never));
    await directus.request(
      updateItem("stripe_payouts" as never, rowId as never, {
        gross: makeup.gross,
        fees: makeup.fees,
        refunds: makeup.refunds,
        other: makeup.other,
        items: makeup.items,
        items_read_at: new Date().toISOString(),
      } as never),
    );
  }
  return { payments: payments.length, named: named.length, linked, ...makeup };
}
