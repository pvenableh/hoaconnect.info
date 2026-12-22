/**
 * Shared fixtures for the fund-ledger posting tests: the spec's example
 * community (docs/spec-fund-ledger.md §4.0) — funds OP, RS, SA; bank accounts
 * OPB (fund OP) and RSB (fund RS). Made-up ids only.
 */
import { expect } from "vitest";
import type { BankRef, DraftEntry, LedgerContext } from "#core/shared/ledger/rules";
import { validateEntry } from "#core/shared/ledger/rules";

export const ctx: LedgerContext = { operatingFund: "OP" };
export const OPB: BankRef = { id: "OPB", fund: "OP" };
export const RSB: BankRef = { id: "RSB", fund: "RS" };

/** Dollars → cents, exactly. */
export const c = (dollars: number) => Math.round(dollars * 100);

type Row = [fund: string, account: string, dollars: number];

/** Debits and credits summed by fund, account and side, so a table row can be compared however the lines are split. */
function shape(lines: ReadonlyArray<{ fund: string; account: string; amount_cents: number }>): string[] {
  const m = new Map<string, number>();
  for (const l of lines) {
    if (!l.amount_cents) continue;
    const k = `${l.fund} ${l.account} ${l.amount_cents > 0 ? "Dr" : "Cr"}`;
    m.set(k, (m.get(k) ?? 0) + Math.abs(l.amount_cents));
  }
  return [...m].map(([k, v]) => `${k} ${v}`).sort();
}

/** Assert the entries' lines equal the spec table (Dr positive, Cr negative dollars). */
export function expectTable(entries: DraftEntry | ReadonlyArray<DraftEntry>, rows: Row[]): void {
  const list = Array.isArray(entries) ? entries : [entries as DraftEntry];
  expect(shape(list.flatMap((e) => e.lines))).toEqual(shape(rows.map(([fund, account, d]) => ({ fund, account, amount_cents: c(d) }))));
}

/** Every entry sums to zero in each fund and passes every §2 invariant. */
export function expectBalanced(...entries: Array<DraftEntry | null | undefined>): void {
  for (const e of entries) {
    expect(e).toBeTruthy();
    const sums = new Map<string, number>();
    for (const l of e!.lines) sums.set(l.fund, (sums.get(l.fund) ?? 0) + l.amount_cents);
    for (const [fund, sum] of sums) expect({ fund, sum }).toEqual({ fund, sum: 0 });
    expect(validateEntry(e!)).toEqual([]);
  }
}
