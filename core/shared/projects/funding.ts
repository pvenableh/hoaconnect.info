/**
 * How a project was paid for (docs/plan-nested-projects.md §4.4): what owners
 * and the bank loan put into the fund linked to it, and what the fund still
 * holds. Pure; cents in and out.
 *
 * - Only money a person labelled to the fund counts as the owners'. What has
 *   no label, and assessments labelled to another fund, are said beside it and
 *   never guessed in.
 * - Dues wired to the fund's account are not for the project, so they are left out.
 * - The loan is the same money twice: owners pay it back. So what it covers is
 *   what is still owed, and all that was borrowed is that plus all repaid.
 * - Interest and fees are the cost of borrowing, never the project's cost.
 */
import { loanMovements, owedOn, type LoanEntry } from "../loans/owed";

const OWNER_KINDS = new Set(["owner_payment", "paid_ahead", "owner_refund"]);

/** A bank row from before the books start, in the fund's accounts or not. */
export interface FundingRow {
  id: string;
  account: string | null;
  date: string;
  cents: number;
}
/** A confirmed label on one of those rows. */
export interface FundingLine {
  row: string;
  kind: string | null;
  category: string | null;
  fund: string | null;
  loan: string | null;
  cents: number;
}
export interface FundingLoan {
  id: string;
  openingOwed: number | null;
  openingOwedOn: string | null;
  entries: readonly LoanEntry[];
}

export interface LoanPart {
  borrowed: number;
  repaid: number;
  /** Still owed; null when it is not known. */
  owed: number | null;
}
export interface ProjectFunding {
  owners: number;
  /** Null with no loan on the fund. */
  loan: LoanPart | null;
  /** Interest and bank fees of the loan. */
  borrowingCost: number;
  /** Money into the fund's accounts that nobody has labelled. */
  unlabelled: { count: number; cents: number };
  /** Assessments owners paid since the fund's first day, labelled to another fund. */
  elsewhere: number;
  left: number | null;
  /** The oldest of the balances in `left`; null when it is from the books. */
  leftOn: string | null;
}

export function projectFunding(input: {
  funds: ReadonlySet<string>;
  /** The bank accounts that hold those funds, with each one's latest balance. */
  accounts: ReadonlyArray<{ id: string; balance: number | null; on: string | null }>;
  rows: readonly FundingRow[];
  lines: readonly FundingLine[];
  loans: readonly FundingLoan[];
  /** What owners paid into the funds once the books started, and the funds' balance there. */
  books: { owners: number; balance: number };
  today: string;
}): ProjectFunding {
  const { funds, today } = input;
  const ours = new Set(input.accounts.map((a) => a.id));
  const rowOf = new Map(input.rows.map((r) => [r.id, r]));
  const lines = input.lines.filter((l) => rowOf.has(l.row));
  const inFund = (l: FundingLine) => !!l.fund && funds.has(l.fund);
  const sum = (list: readonly FundingLine[]) => list.reduce((n, l) => n + l.cents, 0);

  const owners = sum(lines.filter((l) => inFund(l) && OWNER_KINDS.has(l.kind ?? "") && l.category !== "dues"));

  // A row may be labelled in part: what is left of it is unlabelled.
  const labelled = new Map<string, number>();
  for (const l of lines) labelled.set(l.row, (labelled.get(l.row) ?? 0) + l.cents);
  const bare = input.rows.filter((r) => r.account && ours.has(r.account) && r.cents > (labelled.get(r.id) ?? 0) && r.cents > 0);

  const first = [
    ...input.rows.filter((r) => r.account && ours.has(r.account)).map((r) => r.date),
    ...lines.filter(inFund).map((l) => rowOf.get(l.row)!.date),
  ].sort()[0];
  const elsewhere = first ? sum(lines.filter((l) => !inFund(l) && l.category === "assessment" && OWNER_KINDS.has(l.kind ?? "") && rowOf.get(l.row)!.date >= first)) : 0;

  let borrowingCost = 0;
  const parts = input.loans.map((loan): LoanPart => {
    const mine = lines.filter((l) => l.loan === loan.id);
    const moves = loanMovements(mine.map((l) => ({ kind: l.kind ?? "", date: rowOf.get(l.row)!.date, amount: l.cents, confirmed: true })), loan.entries).filter((m) => m.date <= today);
    borrowingCost -= sum(mine.filter((l) => l.kind === "expense"));
    for (const e of loan.entries) if (!e.voided && e.kind !== "statement" && e.date <= today) borrowingCost += (e.interest ?? 0) + (e.fee ?? 0);
    const total = (kind: string) => moves.reduce((n, m) => (m.kind === kind ? n + m.cents : n), 0);
    const repaid = total("principal");
    const { owed } = owedOn({ openingOwed: loan.openingOwed, openingOwedOn: loan.openingOwedOn, creditLimit: null }, moves, today);
    // Draws from before the typed opening may have no statement here; what is owed and repaid must still have been borrowed.
    return { owed, repaid, borrowed: Math.max(total("draw"), owed == null ? 0 : owed + repaid - total("added")) };
  });

  const known = input.accounts.length > 0 && input.accounts.every((a) => a.balance != null);
  return {
    owners: owners + input.books.owners,
    loan: parts.length
      ? {
          borrowed: parts.reduce((n, p) => n + p.borrowed, 0),
          repaid: parts.reduce((n, p) => n + p.repaid, 0),
          owed: parts.some((p) => p.owed == null) ? null : parts.reduce((n, p) => n + p.owed!, 0),
        }
      : null,
    borrowingCost,
    unlabelled: { count: bare.length, cents: bare.reduce((n, r) => n + r.cents - (labelled.get(r.id) ?? 0), 0) },
    elsewhere,
    left: input.accounts.length ? (known ? input.accounts.reduce((n, a) => n + a.balance!, 0) : null) : input.books.balance,
    leftOn: known ? (input.accounts.map((a) => a.on).filter((d): d is string => !!d).sort()[0] ?? null) : null,
  };
}

/** What the project page is sent: the linked funds, what may be linked, and the sums. */
export interface ProjectFundingAnswer {
  canLink: boolean;
  /** `own`: linked to this project itself, not to one of its phases. */
  funds: Array<{ id: string; name: string; closed: boolean; own: boolean }>;
  choices: Array<{ id: string; name: string }>;
  funding: ProjectFunding | null;
}
