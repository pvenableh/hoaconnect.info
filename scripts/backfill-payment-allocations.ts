/**
 * One-time backfill of `payment_allocations` for payments booked before
 * allocations existed (review of claude/funds-ar-b51a1f, findings 1-3).
 *
 *   pnpm backfill:allocations --dry            # report only, writes nothing
 *   pnpm backfill:allocations --dry --org <id> # one community
 *   pnpm backfill:allocations                  # write
 *
 * For every `succeeded` or `refunded` payment_transactions row with no
 * `payment`/`credit` allocation rows, it writes them from `payment_request`
 * and `metadata.charge_ids` in the community's apply order (allocate.ts): each
 * charge takes at most what it shows paid that no allocation row carries, the
 * rest is the member's credit in Operating. A refunded payment also gets its
 * `refund` rows (core/shared/funds/backfill.ts). Charges are never moved: the
 * old booking moved them.
 *
 * Idempotent: a transaction that has rows is skipped, and every row carries
 * the dedupe key a live booking would, so a second run (or a live booking
 * racing it) writes nothing twice. QuickBooks-mirrored transactions
 * (`qbo_…`) are skipped: the mirror books its own rows.
 *
 * A community with payments but no Operating fund: the dry run says so; the
 * real run creates Operating (and Reserve, when it has no funds at all) as the
 * app's ensureFunds does.
 *
 * Needs DIRECTUS_URL and DIRECTUS_STATIC_TOKEN (an admin token). Reads only
 * with --dry.
 */
import { createDirectus, createItems, readItems, rest, staticToken } from "@directus/sdk";
// Relative imports: the `#core` alias is Nuxt-only.
import { backfillOne } from "../core/shared/funds/backfill-run";
import { BACKFILL_TX_FIELDS, refundedCentsOf, type BackfillTx } from "../core/shared/funds/backfill";
import { DEFAULT_APPLY_ORDER, type ApplyOrder } from "../core/shared/funds/allocate";
import { operatingFundOf, type FundRow } from "../core/shared/funds/balances";
import { cents } from "../core/shared/money/charge-corrections";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  process.exit(1);
}

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry") || args.includes("--dry-run");
const ONLY_ORG = (() => {
  const i = args.indexOf("--org");
  return i >= 0 ? args[i + 1] : undefined;
})();

const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const ORDERS: readonly ApplyOrder[] = ["due_date_then_type", "due_date_only", "fees_last"];
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

interface OrgCounts {
  name: string;
  transactions: number;
  paymentRows: number;
  creditRows: number;
  refundRows: number;
  onChargesCents: number;
  creditCents: number;
  refundedCents: number;
  noCharges: number;
  outcomes: Record<string, number>;
  fund: "present" | "would create" | "created";
}

async function readAll(collection: string, query: Record<string, unknown>): Promise<any[]> {
  const out: any[] = [];
  const pageSize = 500;
  for (let page = 1; ; page++) {
    const rows = ((await directus.request(readItems(collection as never, { ...query, limit: pageSize, page } as any))) ?? []) as any[];
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}

async function main() {
  console.log(`\nBackfill payment_allocations${DRY_RUN ? " — DRY RUN (reads only)" : ""}${ONLY_ORG ? ` — org ${ONLY_ORG}` : ""}\n`);

  const txFilter: Record<string, unknown> = {
    status: { _in: ["succeeded", "refunded"] },
    organization: ONLY_ORG ? { _eq: ONLY_ORG } : { _nnull: true },
  };
  const [txs, booked] = await Promise.all([
    readAll("payment_transactions", { filter: txFilter, fields: [...BACKFILL_TX_FIELDS], sort: ["date_created", "id"] }),
    readAll("payment_allocations", {
      filter: { kind: { _in: ["payment", "credit"] }, ...(ONLY_ORG ? { organization: { _eq: ONLY_ORG } } : {}) },
      fields: ["transaction"],
    }),
  ]);
  const hasRows = new Set(booked.map((r) => idOf(r.transaction)).filter(Boolean));
  const todo = (txs as BackfillTx[]).filter(
    (t) => !hasRows.has(String(t.id)) && cents(t.amount) > 0 && !String(t.stripe_payment_intent_id ?? "").startsWith("qbo_"),
  );
  const withRows = (txs as BackfillTx[]).filter((t) => hasRows.has(String(t.id))).length;
  console.log(
    `${txs.length} succeeded/refunded transactions: ${withRows} already have rows, ${txs.length - withRows - todo.length} skipped (zero amount or QuickBooks), ${todo.length} to backfill.\n`,
  );

  const byOrg = new Map<string, BackfillTx[]>();
  for (const t of todo) {
    const org = String(idOf(t.organization));
    byOrg.set(org, [...(byOrg.get(org) ?? []), t]);
  }

  const orgRows = byOrg.size
    ? await readAll("hoa_organizations", { filter: { id: { _in: [...byOrg.keys()] } }, fields: ["id", "name", "allocation_order"] })
    : [];
  const orgs = new Map(orgRows.map((o) => [String(o.id), o]));
  const report: OrgCounts[] = [];

  for (const [orgId, list] of byOrg) {
    const org = orgs.get(orgId);
    const counts: OrgCounts = {
      name: `${org?.name ?? "(unknown)"} (${orgId})`,
      transactions: list.length,
      paymentRows: 0,
      creditRows: 0,
      refundRows: 0,
      onChargesCents: 0,
      creditCents: 0,
      refundedCents: 0,
      noCharges: 0,
      outcomes: {},
      fund: "present",
    };
    const funds = (await readAll("finance_funds", {
      filter: { organization: { _eq: orgId } },
      fields: ["id", "kind", "status", "date_created"],
    })) as FundRow[];
    let fundId = operatingFundOf(funds);
    if (!fundId) {
      if (DRY_RUN) {
        counts.fund = "would create";
        fundId = "(new Operating fund)";
      } else {
        // As ensureFunds (core/server/utils/funds.ts) seeds it.
        const rows: Record<string, unknown>[] = [
          { organization: orgId, name: "Operating", kind: "operating", status: "active", owner_visible: true, sort: 0, opening_balance: 0 },
        ];
        if (!funds.length) rows.push({ organization: orgId, name: "Reserve", kind: "reserve", status: "active", owner_visible: true, sort: 1, opening_balance: 0 });
        await directus.request(createItems("finance_funds" as never, rows as never));
        fundId = operatingFundOf(
          (await readAll("finance_funds", { filter: { organization: { _eq: orgId } }, fields: ["id", "kind", "status", "date_created"] })) as FundRow[],
        );
        if (!fundId) throw new Error(`could not create an Operating fund for ${orgId}`);
        counts.fund = "created";
      }
    }
    const order = ORDERS.includes(org?.allocation_order) ? (org!.allocation_order as ApplyOrder) : DEFAULT_APPLY_ORDER;
    const claimed = new Map<string, number>();

    for (const tx of list) {
      const out = await backfillOne(directus, tx, { operatingFundId: fundId, order, claimed, dryRun: DRY_RUN, knownUnbooked: true });
      counts.outcomes[out.outcome] = (counts.outcomes[out.outcome] ?? 0) + 1;
      if (!out.plan) continue;
      for (const l of out.plan.lines) {
        if (l.chargeId) {
          counts.paymentRows++;
          counts.onChargesCents += l.amountCents;
        } else {
          counts.creditRows++;
          counts.creditCents += l.amountCents;
        }
      }
      counts.refundRows += out.plan.refundLines.length;
      counts.refundedCents += refundedCentsOf(tx);
      if (!out.plan.lines.some((l) => l.chargeId)) counts.noCharges++;
    }
    report.push(counts);
  }

  for (const c of report) {
    console.log(`• ${c.name}`);
    console.log(`    transactions ${c.transactions} · rows: payment ${c.paymentRows}, credit ${c.creditRows}, refund ${c.refundRows}`);
    console.log(`    on charges ${money(c.onChargesCents)} · credit ${money(c.creditCents)} · refunded ${money(c.refundedCents)} · no charge matched ${c.noCharges}`);
    console.log(`    operating fund: ${c.fund} · outcomes ${JSON.stringify(c.outcomes)}`);
  }
  const t = report.reduce(
    (a, c) => ({
      tx: a.tx + c.transactions,
      p: a.p + c.paymentRows,
      cr: a.cr + c.creditRows,
      r: a.r + c.refundRows,
      on: a.on + c.onChargesCents,
      cc: a.cc + c.creditCents,
      rc: a.rc + c.refundedCents,
    }),
    { tx: 0, p: 0, cr: 0, r: 0, on: 0, cc: 0, rc: 0 },
  );
  console.log(
    `\nTotal: ${report.length} communities, ${t.tx} transactions · rows: payment ${t.p}, credit ${t.cr}, refund ${t.r} · on charges ${money(t.on)}, credit ${money(t.cc)}, refunded ${money(t.rc)}${DRY_RUN ? " — nothing written" : ""}\n`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
