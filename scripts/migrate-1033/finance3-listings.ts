/**
 * 1033 Lenox finance history: line-by-line transaction listings
 * (docs/spec-1033-final-migration.md §4, M2c; finance plan decision 3), so the
 * 950 legacy rows stay readable after the old system is shut down.
 *
 * Two PDFs, 2025 and 2026 (January to May), with F1's **corrected** figures
 * (rows held twice left out) and its caveats. Created as **draft**, **board**
 * only; an existing report with the same title and period is left alone.
 *
 * --dry writes the PDFs to logs/1033-finance/listings/, reads the target to say
 * what the real run would create, and uploads nothing.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/finance3-listings.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/finance3-listings.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  checkMonths,
  findCopies,
  incomeDoc,
  loadLegacy,
  money,
  monthName,
  renderPdf,
  sum,
  unmatchedTransfers,
  upload,
  type Plan,
  type Tx,
} from "./finance1-reports";
import {
  DRY,
  appendLog,
  getOrg,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  tally,
  tallyLines,
  tgt,
} from "../lib/migrate-1033";

const OUT = "logs/1033-finance/listings";
const TYPE_LABEL: Record<string, string> = {
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  fee: "Fee",
  transfer_in: "Moved in",
  transfer_out: "Moved out",
};
const IN = ["deposit", "transfer_in"];

type Legacy = Awaited<ReturnType<typeof loadLegacy>>;

function listingDoc(orgName: string, year: number, lastMonth: number, legacy: Legacy, txs: Tx[], copies: Tx[], vendors: Map<number, string>): Plan {
  // The income report for the same period supplies title, dates and the totals this listing must match.
  const income = incomeDoc(orgName, year, lastMonth, legacy, txs, "corrected", copies);
  const period = income.title.replace("Income and expenses ", "");
  const rows = txs.filter((t) => t.date.startsWith(`${year}-`)).sort((a, b) => a.date.localeCompare(b.date) || a.account - b.account || a.id - b.id);
  const total = (...types: string[]) => sum(rows.filter((t) => types.includes(t.type)), (t) => t.cents);
  const account = (id: number) => legacy.accounts.find((a) => a.id === id)!.name.replace(" Account", "").replace(" Assessment", "");

  const kpis = [
    { label: "Income", value: money(total("deposit")) },
    { label: "Expenses", value: money(total("withdrawal", "fee")) },
    { label: "Income less expenses", value: money(total("deposit") - total("withdrawal", "fee")) },
  ];
  kpis.forEach((k, i) => {
    if (income.doc.kpis[i]!.value !== k.value) throw new Error(`${year}: listing ${k.label} ${k.value} differs from the income report's ${income.doc.kpis[i]!.value}`);
  });

  const months = [...new Set(rows.map((t) => t.date.slice(0, 7)))];
  const tables = months.map((ym) => {
    const mine = rows.filter((t) => t.date.startsWith(ym));
    const side = (list: Tx[], into: boolean) => money(sum(list.filter((t) => IN.includes(t.type) === into), (t) => t.cents));
    return {
      title: `${monthName(ym)} · ${mine.length} entries`,
      head: ["Date", "Account", "Type", "Category", "Payee", "Bank description", "In", "Out"],
      body: mine.map((t) => [
        t.date.slice(5).replace("-", "/"),
        account(t.account),
        TYPE_LABEL[t.type]!,
        t.category,
        vendors.get(t.id) ?? "",
        t.description,
        IN.includes(t.type) ? money(t.cents) : "",
        IN.includes(t.type) ? "" : money(t.cents),
      ]),
      foot: ["", "", "", "", "", "All entries, transfers included", side(mine, true), side(mine, false)],
      numeric: [6, 7],
      emptyText: "No entries recorded.",
      flow: true,
      columnStyles: {
        0: { cellWidth: 30 },
        1: { cellWidth: 54 },
        2: { cellWidth: 52 },
        3: { cellWidth: 70 },
        4: { cellWidth: 108 },
        6: { cellWidth: 62, halign: "right" },
        7: { cellWidth: 62, halign: "right" },
      },
    };
  });

  // Caveats: the income report's own notes, then the balance check for this year.
  const name = (id: number) => legacy.accounts.find((a) => a.id === id)!.name;
  const checked = checkMonths(legacy.accounts, txs, legacy.statements, "corrected").filter((m) => m.ym.startsWith(`${year}-`) && Number(m.ym.slice(5)) <= lastMonth);
  const mismatched = checked.filter((m) => m.statement && m.computed);
  const missing = checked.filter((m) => !m.statement && m.rows);
  const uncategorized = sum(rows.filter((t) => t.category === "Uncategorized" && (t.type === "withdrawal" || t.type === "fee")), (t) => t.cents);
  const lone = unmatchedTransfers(legacy, txs).filter((l) => l.startsWith(`- ${year}-`));
  const notes = [
    // The income report's notes, reworded where they describe a summary.
    ...income.doc.notes.map((n) =>
      n.startsWith("Money moved between")
        ? "Money moved between the community's own accounts (Moved in, Moved out) is neither income nor expense; each month's last line includes it."
        : n.startsWith("This is a summary")
          ? "This is a list of bank activity, not an audited financial statement."
          : n
    ),
    ...mismatched.map(
      (m) =>
        `${name(m.account)}, ${monthName(m.ym)}: the monthly statement in the earlier records (${money(m.statement!.begin)} to ${money(m.statement!.end)}) does not agree with the entries. Worked out from the entries: ${money(m.begin!)} to ${money(m.end!)}.`
    ),
    ...(missing.length ? [`No monthly statement was recorded for: ${missing.map((m) => `${name(m.account)} ${monthName(m.ym)}`).join("; ")}.`] : []),
    ...(uncategorized ? [`${money(uncategorized)} of expenses have no category.`] : []),
    ...lone.map((l) => `Transfer with no matching other side: ${l.slice(2)}.`),
    "Payee and description are as the earlier records and the bank hold them.",
  ];

  return {
    title: `Transaction listing ${period}`,
    report_type: "other" as Plan["report_type"],
    period_start: income.period_start,
    period_end: income.period_end,
    audience: "board",
    fundKind: null,
    doc: {
      title: `${orgName}: Transaction listing`,
      subtitle: `${period} · ${rows.length} entries, three Chase accounts · board only`,
      kpis,
      tables,
      notes,
      landscape: true,
      footer: income.doc.footer,
      filename: `1033-lenox-transaction-listing-${year}.pdf`,
    },
  };
}

async function main() {
  console.log(`\n🏢 1033 Lenox finance listings${DRY ? "  (DRY RUN — nothing uploaded)" : ""}`);
  const org = await getOrg();
  const orgRow = (await tgt(`/items/hoa_organizations/${org.id}?fields=name,fiscal_year_start_month`))?.data;
  const orgName = String(orgRow?.name ?? "1033 Lenox");

  const legacy = await loadLegacy();
  const vendors = new Map<number, string>(
    (await readSource("transactions", "id,vendor")).map((t) => [t.id, String(t.vendor ?? "").replace(/\s+/g, " ").trim()])
  );
  const copies = findCopies(legacy.accounts, legacy.txs);
  const copied = [...copies.misfiled, ...copies.doubled];
  const copiedIds = new Set(copied.map((t) => t.id));
  const txs = legacy.txs.filter((t) => !copiedIds.has(t.id));
  const lastMonth2026 = Math.max(...txs.filter((t) => t.date.startsWith("2026")).map((t) => Number(t.date.slice(5, 7))));
  const plans = [
    listingDoc(orgName, 2025, 12, legacy, txs, copied, vendors),
    listingDoc(orgName, 2026, lastMonth2026, legacy, txs, copied, vendors),
  ];
  const listed = sum(plans, (p) => sum(p.doc.tables, (t) => t.body.length));
  if (listed !== txs.length) throw new Error(`Listed ${listed} of ${txs.length} entries.`);
  console.log(`   ${legacy.txs.length} legacy rows, ${copied.length} held twice, ${listed} listed`);

  const key = (r: { title: string; period_start: string | null; period_end: string }) =>
    [r.title, r.period_start?.slice(0, 10), r.period_end.slice(0, 10)].join("|");
  const have = new Set(
    (await readTarget("hoa_financial_reports", { organization: { _eq: org.id } }, "id,title,period_start,period_end")).map(key)
  );

  const notes: string[] = [];
  if (DRY) mkdirSync(OUT, { recursive: true });
  let folder: string | null = null;
  for (const plan of plans) {
    if (DRY) writeFileSync(`${OUT}/${plan.doc.filename}`, renderPdf(plan.doc));
    if (have.has(key(plan))) {
      tally("reports", "skipped");
      notes.push(`"${plan.title}" already there`);
    } else if (DRY) {
      tally("reports", "created");
      notes.push(`"${plan.title}" would be created as draft (board)`);
    } else {
      folder ??= await orgFolder(org, "Records", "Financial reports");
      const id = await upload(org.id, folder, Number(orgRow?.fiscal_year_start_month) || 1, null, plan, renderPdf(plan.doc));
      tally("reports", "created");
      notes.push(`"${plan.title}" created as draft (${plan.report_type}, ${plan.audience}): ${id}`);
    }
  }

  printTallies();
  for (const n of notes) console.log(`   - ${n}`);
  if (DRY) return console.log(`\n🔍 Dry run — PDFs in ${OUT}/, nothing uploaded.`);
  const file = appendLog(
    "finance3",
    [`\n## Finance listings run, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", ...notes.map((n) => `- ${n}`), ""].join("\n")
  );
  console.log(`\n   log appended to ${file}\n✅ Listings written (drafts).`);
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
