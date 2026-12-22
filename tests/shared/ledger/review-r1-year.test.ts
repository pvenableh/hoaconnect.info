/** R.1 review fixes: year-close reversal date, rebuild leaves the reversals, unpaired due-to/due-from refused. */
import { describe, expect, it } from "vitest";
import { checkAdjustingInput } from "../../../core/shared/ledger/close/adjusting";
import { planYearClose } from "../../../core/shared/ledger/close/year-close";
import { planRebuild } from "../../../core/shared/ledger/books/derive";
import { postL33Adjusting } from "../../../core/shared/ledger/rules";

const OP = "fund-op";
const RS = "fund-rs";
const year = { id: "y1", fiscal_year: 2026, starts_on: "2026-01-01", ends_on: "2026-12-31" };

describe("R.1 year close", () => {
  it("reverses an entry dated mid-year on the first day of next year, not the day after its own date", () => {
    const adj = postL33Adjusting({ approval: "a1", date: "2026-11-30", author: "u1", made_by: "board", lines: [{ fund: OP, account: "5000", amount_cents: 1000 }, { fund: OP, account: "2000", amount_cents: -1000 }], reverse_next_year: true } as never, { operatingFund: OP });
    const plan = planYearClose({ year, lines: [], reversible: [{ source_key: adj.source_key, rule: "L33", entry_date: "2026-11-30", made_by: "board", approval: "a1", author: "u1", lines: adj.lines }] });
    expect(plan.reversals[0]!.entry_date).toBe("2027-01-01");
  });

  it("rebuild keeps a stored reversal of an adjusting entry", () => {
    const line = { account: "2000" as const, fund: OP, amount_cents: -800 };
    const stored = [
      { id: "adj", source_key: "L37:money_approvals:a2", kind: "adjusting", period: "2026-12", lines: [line] },
      { id: "rev", source_key: "rev:L37:money_approvals:a2:1", kind: "reversal", reverses: "adj", period: "2027-01", lines: [{ ...line, amount_cents: 800 }] },
    ];
    const plan = planRebuild([], stored as never, new Set());
    expect(plan.remove).not.toContain("rev");
  });

  it("refuses an adjusting entry whose due-to/due-from pair is on one fund only", () => {
    const fy = { starts_on: year.starts_on, ends_on: year.ends_on, closed: false };
    const ctx = { fundIds: new Set([OP, RS]), fiscalYear: fy };
    const one = checkAdjustingInput({ date: "2026-12-31", lines: [{ fund: OP, account: "1200", counter_fund: RS, debit_cents: 100 }, { fund: OP, account: "5000", credit_cents: 100 }, { fund: RS, account: "5000", debit_cents: 100 }, { fund: RS, account: "3000", credit_cents: 100 }] }, ctx);
    expect(one.some((p) => /both funds/.test(p.message))).toBe(true);
    const both = checkAdjustingInput({ date: "2026-12-31", lines: [{ fund: OP, account: "1200", counter_fund: RS, debit_cents: 100 }, { fund: OP, account: "5000", credit_cents: 100 }, { fund: RS, account: "2200", counter_fund: OP, credit_cents: 100 }, { fund: RS, account: "5000", debit_cents: 100 }] }, ctx);
    expect(both).toEqual([]);
  });
});
