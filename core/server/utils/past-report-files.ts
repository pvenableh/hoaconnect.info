/**
 * The year summary as files (docs/spec-past-books.md §8.3, §13): the PDF's
 * document and the two CSVs. Bank wording is untrusted, so every text cell
 * goes through `csvText`.
 */
import { lacksHome } from "#core/shared/bank/row-lines";
import { csvText } from "#core/shared/money/bookkeeper-pack";
import { longDay } from "#core/shared/money/opening";
import { monthName } from "#core/shared/bank/past-summary";
import { comparisonSentence } from "#core/shared/bank/old-records";
import { throughAccountText, throughOtherFund } from "#core/shared/bank/past-year-figures";
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";
import type { PastReport, PastReportData } from "#core/server/utils/past-report";

const PROOF = { adds_up: "Adds up", not_proved: "Not proved", does_not_add_up: "Does not add up" } as const;

/** The PDF's font has no U+2212. */
const usd = (c: number | null): string => (c == null ? "-" : `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Where each fund's money sits, and the owner payments not split (the Summary tab's words, §7.4). */
export function fundNotes(r: PastReport): string[] {
  const f = r.fundFigures;
  const label = (id: string) => r.accounts.find((a) => a.accountId === id)?.label ?? "Another account";
  const out: string[] = [];
  for (const fund of f.funds) {
    if (fund.fundId === f.operatingFundId) {
      if (fund.heldCents != null) out.push(`${fund.name}: its accounts held ${usd(fund.heldCents)} at the year's end, other funds' money included.`);
    } else if (!fund.elsewhereCents) {
      out.push(`${fund.name}: its own accounts hold it.`);
    } else if (fund.heldBy.length) {
      const by = fund.heldBy.length === 1 ? label(fund.heldBy[0]!) : "Your Operating accounts";
      out.push(`${by} ${fund.heldBy.length === 1 ? "holds" : "hold"} ${usd(fund.elsewhereCents)} that belongs to ${fund.name}.`);
    } else {
      out.push(`${fund.name}: ${usd(fund.elsewhereCents)} of it sits in another fund's account.`);
    }
  }
  if (f.notSplit.rows.length) out.push(`Owner payments not split by fund: ${usd(f.notSplit.cents)}. The fund figures leave them out until they are split.`);
  return out;
}

export function summaryDoc(r: PastReport): MoneyPdfDoc {
  const notLabelled = r.notLabelled.reduce((s, n) => s + n.cents, 0);
  const category = (title: string, list: PastReport["in"], total: number) => ({
    title,
    head: ["Fund", "Category", "Amount"],
    body: list.map((l) => [l.fund ?? "No fund", l.label, usd(l.cents)]),
    foot: list.length ? ["", "Total labelled", usd(total)] : undefined,
    numeric: [2],
    emptyText: "Nothing labelled.",
  });
  const sum = (list: PastReport["in"]) => list.reduce((s, l) => s + l.cents, 0);
  const notes: string[] = [];
  for (const a of r.accounts) {
    const c = a.openingCheck;
    if (!c) continue;
    notes.push(
      c.matches
        ? `${a.label}: the statements' closing matches your opening statement.`
        : `${a.label}: your opening says ${usd(c.openingSaysCents)}; the statements end at ${usd(c.statementsCents)} (${usd(c.statementsCents - c.openingSaysCents)}).`,
    );
  }
  notes.push(...fundNotes(r));
  const through = r.otherFundRows;
  if (through) notes.push(`${through} ${through === 1 ? "payment" : "payments"} moved through another fund's account. The year's CSV lists ${through === 1 ? "it" : "them"}.`);
  // Loan money, less principal repaid: a column only where a fund has any.
  const borrowed = r.fundFigures.funds.some((f) => f.loan);
  const compare = r.compare;
  const differing = compare?.homes.filter((h) => h.reason !== "agrees") ?? [];
  if (compare) {
    notes.push(comparisonSentence(compare));
    if (compare.covers.length > 1) notes.push(`The old records cover ${compare.covers.join(" and ")} together.`);
  }
  return {
    kind: "Year Summary",
    title: `${r.year} year summary`,
    subtitle: ["From bank statements. Not reviewed.", r.startDate ? `Books start ${longDay(r.startDate)}` : ""].filter(Boolean).join(" · "),
    kpis: [
      { label: "Opening", value: usd(r.openingCents) },
      { label: "Money in", value: usd(r.totalIn.cents) },
      { label: "Money out", value: usd(r.totalOut.cents) },
      { label: "Closing", value: usd(r.closingCents) },
    ],
    tables: [
      {
        title: "By account and month",
        head: ["Account", "Month", "Opening", "In", "Out", "Closing", "Statement"],
        body: r.accounts.flatMap((a) => [
          ...a.months.map((m) => [a.label, monthName(m.month), usd(m.openingCents), usd(m.in.cents), usd(m.out.cents), usd(m.closingCents), PROOF[m.proof]]),
          [a.label, "Year", usd(a.openingCents), usd(a.in.cents), usd(a.out.cents), usd(a.closingCents), ""],
        ]),
        numeric: [2, 3, 4, 5],
        emptyText: "No bank rows in this year.",
      },
      category("Money in", r.in, sum(r.in)),
      category("Money out", r.out, sum(r.out)),
      ...(r.loans
        ? [{ title: "Loans (not money in or out)", head: ["Fund", "What", "Amount"], body: r.loans.map((l) => [l.fund ?? "No fund", l.label, usd(l.cents)]), numeric: [2], emptyText: "" }]
        : []),
      {
        title: "Not yet labelled",
        head: ["Account", "Amount"],
        body: r.notLabelled.map((n) => [n.label, usd(n.cents)]),
        foot: r.notLabelled.length > 1 ? ["Total", usd(notLabelled)] : undefined,
        numeric: [1],
        emptyText: "Every row is labelled.",
      },
      ...(r.fundFigures.funds.length
        ? [
            {
              title: "What each fund should hold",
              head: ["Fund", "First day", "Collected", "Other income", "Spent", "Moved", ...(borrowed ? ["Loans"] : []), "Should hold"],
              body: r.fundFigures.funds.map((f) => [
                `${f.name}${f.openingFrom === "typed" ? " (first day typed, not from statements)" : ""}`,
                usd(f.openingCents),
                usd(f.collected.cents),
                usd(f.otherIncome.cents),
                usd(f.spent.cents),
                usd(f.moved.cents),
                ...(borrowed ? [usd(f.loan?.cents ?? 0)] : []),
                usd(f.shouldHoldCents),
              ]),
              numeric: borrowed ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6],
              emptyText: "No funds.",
            },
          ]
        : []),
      ...(compare
        ? [
            {
              title: "Compared with the treasurer's records",
              head: ["Home", "Old records", "Bank rows", "Difference", "Why"],
              body: differing.map((h) => [h.label, usd(h.oldCents), usd(h.bank.cents), usd(h.differenceCents), h.words]),
              numeric: [1, 2, 3],
              emptyText: "Every home agrees.",
            },
          ]
        : []),
    ],
    notes,
    footer: "From bank statements. Not reviewed. Nothing here is in the books.",
    filename: `past-${r.year}-summary.pdf`,
  };
}

const BOM = "\uFEFF";
const money = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));
type Cell = { n: number | null } | string;
const n = (c: number | null): Cell => ({ n: c });
const csv = (head: string[], body: Cell[][]) =>
  `${BOM}${[head.map(csvText), ...body.map((row) => row.map((v) => (typeof v === "string" ? csvText(v) : money(v.n))))].map((row) => row.join(",")).join("\r\n")}\r\n`;

/** Every confirmed line of the year's rows. */
export function linesCsv({ report, bankRows, lines, names, accountFunds }: PastReportData): string {
  const body: Cell[][] = [];
  for (const row of bankRows) {
    if (report.rows[row.id]?.year !== report.year) continue;
    for (const l of lines.get(row.id) ?? []) {
      if (!l.confirmed_by) continue;
      const months = Array.isArray(l.for_months) ? l.for_months.map((m: any) => `${m.month} ${money(m.cents)}`).join("; ") : "";
      const id = (v: unknown) => (v && typeof v === "object" ? String((v as { id: string }).id) : String(v ?? ""));
      const cents = Math.round(Number(l.amount) * 100);
      const account = names.account.get(row.accountId ?? "") ?? "";
      const through = throughOtherFund({ kind: String(l.kind), fundId: id(l.fund) || null, confirmed: true }, accountFunds.get(row.accountId ?? "") ?? null, report.fundFigures.operatingFundId);
      body.push([
        row.date,
        account,
        row.name,
        n(row.cents),
        n(cents),
        String(l.kind),
        names.unit.get(id(l.unit)) ?? (lacksHome({ kind: l.kind, category: l.category, unit: id(l.unit) }) ? "No home yet" : ""),
        String(l.category ?? ""),
        names.fund.get(id(l.fund)) ?? "",
        months,
        names.vendor.get(id(l.vendor)) ?? "",
        String(l.note ?? ""),
        through ? throughAccountText(cents, account) : "",
      ]);
    }
  }
  return csv(["date", "account", "bank wording", "row amount", "line amount", "kind", "home", "category", "fund", "months", "vendor", "note", "another fund's account"], body);
}

export function comparedCsv({ report }: PastReportData): string {
  const c = report.compare!;
  return csv(
    ["home", "old records", "bank rows", "difference", "reason", "old dues", "bank dues", "old assessment", "bank assessment", "for the accountant"],
    c.homes.map((h) => [
      h.label,
      n(h.oldCents),
      n(h.bank.cents),
      n(h.differenceCents),
      h.words,
      n(h.split?.oldDuesCents ?? null),
      n(h.split?.bankDuesCents ?? null),
      n(h.split?.oldAssessmentCents ?? null),
      n(h.split?.bankAssessmentCents ?? null),
      h.split?.forAccountant ? "yes" : "",
    ]),
  );
}
