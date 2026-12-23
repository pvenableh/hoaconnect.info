/**
 * The year-end pack (docs/spec-month-close.md §9; package Y.2). Pure: rows in, files and checks out.
 *
 * Every file is made from the same stored ledger lines, so each ties to the trial balance (file 02):
 * the checks below say which ties held, and the cover page prints them. Owners appear by name and unit
 * only (spec §7.1). Money is whole cents inside, plain dollars in the files.
 *
 * Calls taken by the run: the cover and the statements are plain text and CSV, not PDF (the app's PDF
 * is drawn in the browser; the statements page still offers it); the books check on the cover is the
 * ledger's own R-L rules (`checkLedgerFor`); bank statements as uploaded (file 08) are listed, not
 * copied in; "has since been paid" in file 13 is not tracked (no stored link), so the column is absent.
 */
import { accountOf, isAccountCode } from "../chart";
import { cellText } from "../statements/view";
import { INTERFUND, NOT_LEGAL_ADVICE, RECORDS_MARK, TOTAL, isExpense, isRevenue, rowOf, type Statement } from "../statements/common";
import { dollars, toCsv } from "./csv";
import { fullJournalCsv, qboJournalCsv, unbalanced, type JournalLine } from "./journal";

export interface PackCharge {
  id: string;
  request_type: string | null;
  due_date: string | null;
  fund: string | null;
}
export interface PackBankCheck {
  period: string;
  bank_account: string;
  ledger_balance_cents: number | null;
  bank_balance_cents: number | null;
  bank_balance_source: string | null;
  on_the_way_cents: number | null;
  agrees: boolean;
}
export interface PackPeriod {
  period: string;
  state: string;
  checked_by?: string | null;
  checked_at?: string | null;
  signed_by?: string | null;
  signed_at?: string | null;
}
export interface PackTransfer {
  id: string;
  date: string | null;
  from_fund: string;
  to_fund: string;
  cents: number;
  kind: string;
  is_loan: boolean;
  reason: string;
  status: string;
  /** Who approved, by office, and when. */
  approvals: { office: string | null; decision: string; at: string | null }[];
  vote: string | null;
}
export interface PackBudgetLine {
  fund: string | null;
  kind: string;
  category: string;
  cents: number;
  adopted_on: string | null;
}
export interface PackSourceDoc {
  kind: "expense" | "deposit" | "report";
  date: string | null;
  who: string | null;
  cents: number | null;
  what: string;
  file: string | null;
}
export interface PackBooksCheck {
  rule: string;
  title: string;
  ok: boolean;
  skipped?: string;
}

export interface PackInput {
  orgName: string;
  yearLabel: string;
  range: { start: string; end: string };
  /** The year's `ledger_years.state`; a year not yet closed makes a DRAFT pack. */
  closed: boolean;
  madeOn: string;
  madeBy: string;
  rulesVersion: number;
  tier: { name: string; citation: string | null; effective_from: string | null } | null;
  revenueCents: number | null;
  /** Every ledger line up to the year's last day, with its entry. */
  lines: readonly JournalLine[];
  fundNames: Readonly<Record<string, string>>;
  labels: Readonly<Record<string, string>>;
  statements: readonly Statement[];
  charges: readonly PackCharge[];
  bankNames: Readonly<Record<string, string>>;
  bankChecks: readonly PackBankCheck[];
  periods: readonly PackPeriod[];
  /** Months of the year with no uploaded bank statement. */
  monthsWithoutStatement: readonly string[];
  transfers: readonly PackTransfer[];
  budget: readonly PackBudgetLine[];
  sourceDocs: readonly PackSourceDoc[];
  unpaidBills: "none" | "entered" | "left_to_accountant" | "not_answered" | null;
  booksCheck: readonly PackBooksCheck[];
  /** Names are kept out of the cover: who signed is by name where the route knows it. */
  people?: Readonly<Record<string, string>>;
}

export interface PackCheck {
  id: string;
  what: string;
  ok: boolean;
  detail: string;
}
export interface PackFile {
  name: string;
  text: string;
  how: string;
}
export interface Pack {
  files: PackFile[];
  checks: PackCheck[];
  accrualsLine: string;
}

const label = (code: string, labels: PackInput["labels"]) => labels[code] ?? (isAccountCode(code) ? accountOf(code).name : code);
const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const entriesWord = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;
const yearOf = (l: Pick<JournalLine, "entry_date">, r: PackInput["range"]) => l.entry_date >= r.start && l.entry_date <= r.end;
const sum = (xs: Iterable<number>) => {
  let t = 0;
  for (const x of xs) t += x;
  return t;
};
const cell = (v: number) => dollars(v);

/** What the cover says about unpaid bills and who looked (spec §9, call 10). */
export function accrualsLine(i: { unpaidBills: PackInput["unpaidBills"]; lines: readonly JournalLine[]; range: PackInput["range"] }): string {
  const adjusting = i.lines.filter((l) => l.kind === "adjusting" && yearOf(l, i.range));
  const byAccountant = new Set(adjusting.filter((l) => l.made_by === "accountant").map((l) => l.entry));
  const board = new Set(adjusting.filter((l) => l.made_by === "board").map((l) => l.entry));
  const boardBills = adjusting.filter((l) => l.made_by === "board" && l.rule === "L37" && l.account === "2000");
  const noOne = "No accountant reviewed these books.";
  const parts: string[] = [];
  if (byAccountant.size) parts.push(`Year-end adjusting entries by an accountant (${byAccountant.size} ${byAccountant.size === 1 ? "entry" : "entries"}, file 13).`);
  if (boardBills.length || board.size) {
    const cents = sum(boardBills.map((l) => -l.amount_cents));
    const n = new Set(boardBills.map((l) => l.entry)).size;
    parts.push(`Unpaid bills at year end: ${n} ${n === 1 ? "bill" : "bills"}, ${usd(cents)}, entered by the board and approved by a second person.`);
    if (!byAccountant.size) parts.push(`${noOne} Not accrued: prepaid expenses, depreciation, an allowance for unpaid dues, or reserve assessments received in advance.`);
  } else if (i.unpaidBills === "none") {
    parts.push(`The board reported no bills unpaid at year end.${byAccountant.size ? "" : ` ${noOne}`} Expenses are recorded when paid${byAccountant.size ? ", except as the accountant's entries show" : "; nothing else was accrued"}.`);
  } else if (i.unpaidBills === "left_to_accountant") {
    parts.push(`Unpaid bills at year end were left for an accountant to enter.${byAccountant.size ? "" : ` ${noOne} Bills received but unpaid at year end are not in these statements.`}`);
  } else if (!byAccountant.size) {
    parts.push(`No one answered the unpaid-bills question. Expenses are recorded when paid, so bills received but unpaid at year end are not in these statements. ${noOne}`);
  }
  return parts.join(" ");
}

export function buildPack(i: PackInput): Pack {
  const checks: PackCheck[] = [];
  const check = (id: string, what: string, ok: boolean, detail: string) => checks.push({ id, what, ok, detail });
  const inYear = i.lines.filter((l) => yearOf(l, i.range));
  const before = i.lines.filter((l) => l.entry_date < i.range.start);
  const regular = inYear.filter((l) => l.kind !== "closing");
  const closing = inYear.filter((l) => l.kind === "closing");
  const funds = [...new Set(i.lines.map((l) => l.fund))].sort((a, b) => (i.fundNames[a] ?? a).localeCompare(i.fundNames[b] ?? b));
  const fname = (f: string) => i.fundNames[f] ?? f;

  // 02 — trial balance by fund and account.
  const tbKey = (l: JournalLine) => `${l.fund}|${l.account}`;
  const acc = new Map<string, { fund: string; account: string; open: number; dr: number; cr: number; close: number }>();
  const touch = (l: JournalLine) => acc.get(tbKey(l)) ?? (acc.set(tbKey(l), { fund: l.fund, account: l.account, open: 0, dr: 0, cr: 0, close: 0 }), acc.get(tbKey(l))!);
  for (const l of before) touch(l).open += l.amount_cents;
  for (const l of regular) {
    const t = touch(l);
    if (l.amount_cents > 0) t.dr += l.amount_cents;
    else t.cr -= l.amount_cents;
  }
  for (const l of closing) touch(l).close += l.amount_cents;
  const tbRows = [...acc.values()].sort((a, b) => (fname(a.fund) + a.account).localeCompare(fname(b.fund) + b.account));
  const tbCsv = toCsv(
    ["Fund", "Account", "Account name", "Opening balance", "Debits", "Credits", "Balance before closing entry", "Closing entry", "Balance after closing entry"],
    tbRows.map((r) => [fname(r.fund), r.account, label(r.account, i.labels), cell(r.open), cell(r.dr), cell(r.cr), cell(r.open + r.dr - r.cr), cell(r.close), cell(r.open + r.dr - r.cr + r.close)]),
  );
  const fundSums = new Map<string, number[]>();
  for (const r of tbRows) {
    const s = fundSums.get(r.fund) ?? [0, 0, 0, 0];
    s[0]! += r.open;
    s[1]! += r.dr - r.cr;
    s[2]! += r.open + r.dr - r.cr;
    s[3]! += r.open + r.dr - r.cr + r.close;
    fundSums.set(r.fund, s);
  }
  const offFunds = [...fundSums].filter(([, s]) => s.some((x) => x !== 0)).map(([f]) => fname(f));
  check("02", "Trial balance sums to zero in every fund (opening, the year, before and after the closing entry)", offFunds.length === 0, offFunds.length ? `Off in: ${offFunds.join(", ")}` : `${funds.length} funds`);

  // 03 — ledger detail.
  const detailLines = [...inYear].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.entry.localeCompare(b.entry));
  const detailCsv = fullJournalCsv({ lines: detailLines, fundNames: i.fundNames, labels: i.labels, numbering: i.lines });
  const detDr = sum(detailLines.filter((l) => l.amount_cents > 0).map((l) => l.amount_cents));
  const detCr = sum(detailLines.filter((l) => l.amount_cents < 0).map((l) => -l.amount_cents));
  const tbDr = sum(tbRows.map((r) => r.dr)) + sum(closing.filter((l) => l.amount_cents > 0).map((l) => l.amount_cents));
  const tbCr = sum(tbRows.map((r) => r.cr)) + sum(closing.filter((l) => l.amount_cents < 0).map((l) => -l.amount_cents));
  check("03", "Ledger detail's debits and credits equal the trial balance's", detDr === detCr && detDr === tbDr && detCr === tbCr, `debits ${usd(detDr)}, credits ${usd(detCr)}`);

  // 04 — assessment roll: every charge that posted in the year, by owner.
  const chargeOf = new Map(i.charges.map((c) => [c.id, c]));
  const roll = new Map<string, { member: string | null; name: string; unit: string; charge: string; charged: number; waived: number; other: number }>();
  for (const l of regular.filter((x) => x.account === "1100" && x.charge)) {
    const r = roll.get(l.charge!) ?? { member: l.member ?? null, name: l.member_name ?? "", unit: l.unit ?? "", charge: l.charge!, charged: 0, waived: 0, other: 0 };
    if (l.amount_cents > 0) r.charged += l.amount_cents;
    else if (l.rule === "L15") r.waived -= l.amount_cents;
    else r.other -= l.amount_cents;
    roll.set(l.charge!, r);
  }
  const rollRows = [...roll.values()].sort((a, b) => a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
  const rollCsv = toCsv(
    ["Owner", "Unit", "Charge", "Type", "Due date", "Fund", "Charged", "Waived or reduced", "Paid or otherwise credited", "Net for the year"],
    rollRows.map((r) => [r.name, r.unit, r.charge, chargeOf.get(r.charge)?.request_type ?? "", chargeOf.get(r.charge)?.due_date ?? "", fname(chargeOf.get(r.charge)?.fund ?? ""), cell(r.charged), cell(r.waived), cell(r.other), cell(r.charged - r.waived - r.other)]),
  );
  const rollCharged = sum(rollRows.map((r) => r.charged));
  const ledgerCharged = sum(regular.filter((l) => l.account === "1100" && l.charge && l.amount_cents > 0).map((l) => l.amount_cents));
  const rollNet = sum(rollRows.map((r) => r.charged - r.waived - r.other));
  // Independent figures: the trial balance's own movement of 1100 (file 02), and the payment requests the roll names.
  const tbRecvMove = sum(tbRows.filter((r) => r.account === "1100").map((r) => r.dr - r.cr));
  const knownCharges = new Set(i.charges.map((c) => c.id));
  const unknownCharges = rollRows.filter((r) => r.charge && !knownCharges.has(r.charge)).length;
  check("04", "Assessment roll's charges equal the receivable debits, its net equals the trial balance's movement of the receivable, and every charge in it is a known payment request", rollCharged === ledgerCharged && rollNet === tbRecvMove && unknownCharges === 0, `charged ${usd(rollCharged)}, net ${usd(rollNet)}, trial balance ${usd(tbRecvMove)}${unknownCharges ? `, ${unknownCharges} charges not found` : ""}`);

  // 05 — owners' aging at the year's last day.
  const open = new Map<string, { name: string; unit: string; fund: string; charge: string; cents: number }>();
  for (const l of i.lines.filter((x) => x.account === "1100")) {
    const k = `${l.charge ?? "none"}|${l.fund}`;
    const r = open.get(k) ?? { name: l.member_name ?? "", unit: l.unit ?? "", fund: l.fund, charge: l.charge ?? "", cents: 0 };
    r.cents += l.amount_cents;
    open.set(k, r);
  }
  const bucket = (due: string | null | undefined) => {
    if (!due) return "No due date";
    const days = Math.floor((Date.parse(i.range.end) - Date.parse(due)) / 86400000);
    return days <= 0 ? "Not yet due" : days <= 30 ? "1 to 30 days" : days <= 60 ? "31 to 60 days" : days <= 90 ? "61 to 90 days" : "Over 90 days";
  };
  const agingRows = [...open.values()].filter((r) => r.cents !== 0).sort((a, b) => a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
  const agingCsv = toCsv(
    ["Owner", "Unit", "Fund", "Charge", "Due date", "How late", "Still owed"],
    agingRows.map((r) => [r.name, r.unit, fname(r.fund), r.charge, chargeOf.get(r.charge)?.due_date ?? "", bucket(chargeOf.get(r.charge)?.due_date), cell(r.cents)]),
  );
  // The trial balance's receivable at the year's last day, before the closing entry (file 02): a second path to the figure.
  const recvEnd = sum(tbRows.filter((r) => r.account === "1100").map((r) => r.open + r.dr - r.cr));
  check("05", "Owners' aging adds up to the receivable on the trial balance at the year's last day", sum(agingRows.map((r) => r.cents)) === recvEnd, `aging ${usd(sum(agingRows.map((r) => r.cents)))}, trial balance ${usd(recvEnd)}`);

  // 06 — paid ahead.
  const ahead = new Map<string, { name: string; unit: string; fund: string; cents: number }>();
  for (const l of i.lines.filter((x) => x.account === "2100")) {
    const k = `${l.member ?? l.member_name ?? "none"}|${l.fund}`;
    const r = ahead.get(k) ?? { name: l.member_name ?? "", unit: l.unit ?? "", fund: l.fund, cents: 0 };
    r.cents -= l.amount_cents;
    ahead.set(k, r);
  }
  const aheadRows = [...ahead.values()].filter((r) => r.cents !== 0).sort((a, b) => a.name.localeCompare(b.name));
  const aheadCsv = toCsv(["Owner", "Unit", "Fund", "Paid ahead"], aheadRows.map((r) => [r.name, r.unit, fname(r.fund), cell(r.cents)]));
  const aheadEnd = -sum(i.lines.filter((l) => l.account === "2100").map((l) => l.amount_cents));
  check("06", "Money paid ahead adds up to the paid-ahead account", sum(aheadRows.map((r) => r.cents)) === aheadEnd, usd(aheadEnd));

  // 07 — each month's bank check.
  const periodOf = new Map(i.periods.map((p) => [p.period, p]));
  const who = (id?: string | null) => (id ? (i.people?.[id] ?? "a board member or accountant") : "");
  const bankCsv = toCsv(
    ["Month", "Bank account", "Ledger balance", "Bank balance", "Where the bank's balance came from", "On the way", "Agrees", "Month's state", "Checked by", "Checked on", "Signed off by", "Signed off on"],
    [...i.bankChecks]
      .sort((a, b) => a.period.localeCompare(b.period) || (i.bankNames[a.bank_account] ?? "").localeCompare(i.bankNames[b.bank_account] ?? ""))
      .map((b) => {
        const p = periodOf.get(b.period);
        return [b.period, i.bankNames[b.bank_account] ?? "Bank account", b.ledger_balance_cents == null ? "" : cell(b.ledger_balance_cents), b.bank_balance_cents == null ? "" : cell(b.bank_balance_cents), b.bank_balance_source ?? "", b.on_the_way_cents ? cell(b.on_the_way_cents) : "", b.agrees ? "yes" : "no", p?.state ?? "open", who(p?.checked_by), p?.checked_at?.slice(0, 10) ?? "", who(p?.signed_by), p?.signed_at?.slice(0, 10) ?? ""];
      }),
  );

  // 09 — transfers with their approvals.
  const doneTransfers = i.transfers.filter((t) => t.status === "done" && t.date && t.date >= i.range.start && t.date <= i.range.end);
  const transfersCsv = toCsv(
    ["Date", "Kind", "From fund", "To fund", "Amount", "Loan", "Why", "Approved by", "Vote"],
    doneTransfers.map((t) => [t.date, t.kind === "bank_move" ? "Between bank accounts" : "Between funds", fname(t.from_fund), fname(t.to_fund), cell(t.cents), t.is_loan ? "yes" : "no", t.reason, t.approvals.filter((a) => a.decision === "approve").map((a) => `${a.office ?? "board member"}${a.at ? ` ${a.at.slice(0, 10)}` : ""}`).join("; "), t.vote ?? ""]),
  );
  const fundMoves = sum(doneTransfers.filter((t) => t.kind !== "bank_move" && !t.is_loan).map((t) => t.cents));
  const to3100 = sum(regular.filter((l) => l.account === "3100" && l.amount_cents < 0).map((l) => -l.amount_cents));
  check("09", "Transfers between funds equal the credits to the transfers account", fundMoves === to3100, `${usd(fundMoves)} listed, ${usd(to3100)} in the books`);

  // 10, 11 — the reserve and special-assessment statements, as spreadsheets.
  const stmtCsv = (s: Statement) => toCsv(["", ...s.columns.map((c) => c.label)], s.rows.map((r) => [r.label, ...s.columns.map((c) => (typeof r.cells[c.id] === "number" && !c.text ? cell(r.cells[c.id] as number) : cellText(r.cells[c.id], c.text))) ]));
  const reserve = i.statements.find((s) => s.id === "reserve_schedule");
  const special = i.statements.find((s) => s.id === "special_assessments");

  // 12 — budget.
  const budgetCsv = toCsv(["Fund", "Money in or out", "Line", "Amount for the year", "Adopted on"], i.budget.map((b) => [b.fund ? fname(b.fund) : "Operating", b.kind === "income" ? "In" : "Out", b.category, cell(b.cents), b.adopted_on ?? ""]));

  // 13 — adjusting entries.
  const adj = inYear.filter((l) => l.kind === "adjusting");
  const adjCsv = toCsv(
    ["Date", "Whose", "Rule", "Entry", "Fund", "Account", "Account name", "Debits", "Credits", "Memo", "Approved by a second person"],
    adj.map((l) => [l.entry_date, l.made_by === "accountant" ? "Accountant" : "Board", l.rule, l.entry, fname(l.fund), l.account, label(l.account, i.labels), l.amount_cents > 0 ? cell(l.amount_cents) : "", l.amount_cents < 0 ? cell(-l.amount_cents) : "", l.memo ?? "", l.approved ? "yes" : "no"]),
  );
  check("13", "Adjusting entries balance", sum(adj.map((l) => l.amount_cents)) === 0, entriesWord(new Set(adj.map((l) => l.entry)).size));

  // 14 — source documents.
  const docsCsv = toCsv(["Kind", "Date", "Who or what", "Amount", "Description", "File"], i.sourceDocs.map((d) => [d.kind === "expense" ? "Paid expense" : d.kind === "deposit" ? "Deposit" : "Uploaded report", d.date ?? "", d.who ?? "", d.cents == null ? "" : cell(d.cents), d.what, d.file ?? "(no file)"]));

  // 15 — the year's journal file.
  const journalLines = inYear.filter((l) => l.kind !== "closing");
  const journalCsv = qboJournalCsv({ lines: journalLines, fundNames: i.fundNames, labels: i.labels, numbering: i.lines });
  check("15", "Every journal number in the year's journal file balances, and each fund inside it", unbalanced(inYear).length === 0, entriesWord(new Set(inYear.map((l) => l.entry)).size));

  // 01 — the statements as one spreadsheet.
  const stmtAll = i.statements.map((s) => `${s.title}\r\n${s.mark}\r\n${stmtCsv(s).replace(/^\uFEFF/, "")}`).join("\r\n");
  const statementsCsv = `\uFEFF${stmtAll}`;
  // Each statement's own totals against the trial balance (file 02), which is built by a separate pass.
  const tbBal = (pick: (account: string) => boolean) => sum(tbRows.filter((r) => pick(r.account)).map((r) => r.open + r.dr - r.cr));
  const tbMove = (pick: (account: string) => boolean) => sum(tbRows.filter((r) => pick(r.account)).map((r) => r.dr - r.cr));
  const totalOf = (id: string, key: string) => {
    const st = i.statements.find((x) => x.id === id);
    const v = st ? rowOf(st, key)?.cells[TOTAL] : undefined;
    return typeof v === "number" ? v : null;
  };
  const ties: { what: string; stated: number | null; trial: number }[] = [
    { what: "total assets", stated: totalOf("balance_sheet", "total_assets"), trial: tbBal((a) => a.startsWith("1") && !INTERFUND.has(a)) },
    { what: "total revenues", stated: totalOf("revenues_expenses", "total_revenues"), trial: -tbMove(isRevenue) },
    { what: "total expenses", stated: totalOf("revenues_expenses", "total_expenses"), trial: tbMove(isExpense) },
    { what: "cash at the end of the year", stated: totalOf("cash_receipts", "cash_end"), trial: tbBal((a) => a === "1000" || a === "1050" || a === "1060") },
  ].filter((t) => t.stated !== null);
  const offTies = ties.filter((t) => t.stated !== t.trial);
  check("01", "The statements' totals equal the trial balance's", ties.length > 0 && offTies.length === 0, ties.length === 0 ? "no statement with a total to compare" : offTies.length ? offTies.map((t) => `${t.what}: statement ${usd(t.stated!)}, trial balance ${usd(t.trial)}`).join("; ") : `${ties.length} totals tie`);

  // 16 — the books check.
  const books = i.booksCheck.length
    ? i.booksCheck.map((r) => `${r.ok ? "PASS" : "FAIL"}  ${r.rule}  ${r.title}${r.skipped ? ` (not checked: ${r.skipped})` : ""}`).join("\r\n")
    : "The books check was not run for this pack.";
  const booksOk = i.booksCheck.length > 0 && i.booksCheck.every((r) => r.ok);

  const accruals = accrualsLine({ unpaidBills: i.unpaidBills, lines: i.lines, range: i.range });
  const draft = !i.closed;

  const files: PackFile[] = [
    { name: "01-statements.csv", text: statementsCsv, how: "The tier's statements, then the other tier's, from the stored ledger lines of the year (closing entry left out)." },
    { name: "02-trial-balance-by-fund.csv", text: tbCsv, how: "Every fund and account: opening balance, the year's debits and credits, closing, before and after the closing entry. Debit balances are positive." },
    { name: "03-ledger-detail.csv", text: detailCsv, how: "Every ledger line of the year with its entry, rule, source, fund, owner and unit where there is one, and who made it." },
    { name: "04-assessment-roll.csv", text: rollCsv, how: "Every charge that posted in the year, by owner and unit, with what was waived and what was paid." },
    { name: "05-owners-aging.csv", text: agingCsv, how: "What each owner still owed on the year's last day, by charge, and how late." },
    { name: "06-paid-ahead.csv", text: aheadCsv, how: "Money each owner had paid ahead on the year's last day." },
    { name: "07-bank-checks.csv", text: bankCsv, how: "Each month's check of the books against the bank, per account, with who checked and who signed it off." },
    { name: "09-transfers.csv", text: transfersCsv, how: "Every transfer between funds or bank accounts done in the year, with who approved it." },
    ...(reserve ? [{ name: "10-reserve-schedule.csv", text: stmtCsv(reserve), how: "For each reserve fund: opening, added, spent, closing." }] : []),
    ...(special ? [{ name: "11-special-assessments.csv", text: stmtCsv(special), how: "For each special assessment: collected and spent." }] : []),
    { name: "12-budget.csv", text: budgetCsv, how: "The adopted budget by fund and line." },
    { name: "13-adjusting-entries.csv", text: adjCsv, how: "Every year-end adjusting entry and whose it is (accountant or board)." },
    { name: "14-source-documents.csv", text: docsCsv, how: "A list of paid expenses with their receipts, deposits, and uploaded reports. A list with names, not the files." },
    { name: `15-journal-${i.yearLabel.replace(/[^0-9A-Za-z]+/g, "-")}.csv`, text: journalCsv, how: "The year's entries as a journal file an accountant can load into QuickBooks Online or any ledger." },
    { name: "16-books-check.txt", text: `${books}\r\n`, how: "Every rule the books check runs on the ledger, with pass or fail at the time the pack was made." },
  ];

  const allOk = checks.every((c) => c.ok);
  const cover = [
    `${draft ? "DRAFT — the year is not closed. " : ""}${i.orgName}`,
    `Year-end pack for ${i.yearLabel} (${i.range.start} to ${i.range.end})`,
    draft ? "DRAFT: this pack was made before the year was closed. Make it again after the year closes." : "",
    "",
    RECORDS_MARK,
    "",
    i.tier ? `Report for this year: ${i.tier.name}${i.tier.citation ? ` (${i.tier.citation}${i.tier.effective_from ? `, in effect from ${i.tier.effective_from}` : ""})` : ""}.` : "No reporting rules cover this community yet; ask your accountant which report the law requires.",
    i.revenueCents != null ? `Total revenue for the year: ${usd(i.revenueCents)}.` : "",
    NOT_LEGAL_ADVICE,
    "",
    `Made by ${i.madeBy} on ${i.madeOn.slice(0, 10)} (books rules version ${i.rulesVersion}).`,
    "",
    "YEAR-END ACCRUALS",
    accruals,
    "",
    "WHAT IS IN THIS PACK, AND HOW EACH FILE WAS MADE",
    ...files.map((f) => `${f.name}: ${f.how}`),
    "08-bank-statements: the statements as uploaded stay in the app; this pack does not copy them in." + (i.monthsWithoutStatement.length ? ` No statement was uploaded for: ${i.monthsWithoutStatement.join(", ")}.` : ""),
    "",
    "CHECKS MADE WHEN THIS PACK WAS MADE",
    `Books check (file 16): ${i.booksCheck.length ? (booksOk ? "every rule passed" : "at least one rule did not pass; see the file") : "not run"}.`,
    ...checks.map((c) => `${c.ok ? "Passed" : "DID NOT PASS"}: ${c.what} (${c.detail}).`),
    "",
    allOk && (booksOk || !i.booksCheck.length) ? "Every file's totals agree with the trial balance." : "Some totals do not agree with the trial balance. Do not hand this pack over until the books check is clean.",
  ].filter((x, k, a) => !(x === "" && a[k - 1] === ""));
  files.unshift({ name: "00-cover.txt", text: `${cover.join("\r\n")}\r\n`, how: "This page." });
  return { files, checks, accrualsLine: accruals };
}
