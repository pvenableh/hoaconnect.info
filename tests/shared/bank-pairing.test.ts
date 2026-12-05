import { describe, expect, it } from "vitest";
import { proposeTransferPairs, type PairRow } from "#core/shared/bank/pairing";

let n = 0;
const row = (account: string, amount: number | string, date: string, over: Partial<PairRow> = {}): PairRow => ({ id: over.id ?? `r${++n}`, account, amount, date, pending: false, removed_at: null, match_kind: "none", ...over });

describe("proposeTransferPairs", () => {
  it("pairs equal and opposite rows in two accounts", () => {
    expect(proposeTransferPairs([row("chk", -500, "2026-12-04", { id: "o" }), row("sav", "500.00", "2026-12-06", { id: "i" })])).toEqual([
      { outId: "o", inId: "i", amountCents: 50000, days: 2 },
    ]);
  });

  it("refuses the same account and unequal amounts", () => {
    expect(proposeTransferPairs([row("chk", -500, "2026-12-04"), row("chk", 500, "2026-12-04")])).toEqual([]);
    expect(proposeTransferPairs([row("chk", -500, "2026-12-04"), row("sav", 500.01, "2026-12-04")])).toEqual([]);
  });

  it("window edge: 4 days pairs, 5 does not; the inflow may come first; the window can be set", () => {
    expect(proposeTransferPairs([row("chk", -5, "2026-12-01"), row("sav", 5, "2026-12-05")])).toHaveLength(1);
    expect(proposeTransferPairs([row("chk", -5, "2026-12-01"), row("sav", 5, "2026-12-06")])).toEqual([]);
    expect(proposeTransferPairs([row("chk", -5, "2026-12-05"), row("sav", 5, "2026-12-01")])).toHaveLength(1);
    expect(proposeTransferPairs([row("chk", -5, "2026-12-01"), row("sav", 5, "2026-12-06")], { windowDays: 5 })).toHaveLength(1);
  });

  it("the nearest date wins; a tie gives no proposal", () => {
    const near = proposeTransferPairs([row("chk", -5, "2026-12-01", { id: "o" }), row("sav", 5, "2026-12-03", { id: "far" }), row("mm", 5, "2026-12-02", { id: "near" })]);
    expect(near).toEqual([{ outId: "o", inId: "near", amountCents: 500, days: 1 }]);
    expect(proposeTransferPairs([row("chk", -5, "2026-12-02"), row("sav", 5, "2026-12-01"), row("mm", 5, "2026-12-03")])).toEqual([]);
  });

  it("pending, removed and matched rows are left out", () => {
    for (const over of [{ pending: true }, { removed_at: "2026-12-05T00:00:00Z" }, { match_kind: "deposit" }]) {
      expect(proposeTransferPairs([row("chk", -5, "2026-12-01"), row("sav", 5, "2026-12-01", over)])).toEqual([]);
    }
  });

  it("one row in one pair only: a taken row frees the next nearest", () => {
    const out = proposeTransferPairs([
      row("chk", -5, "2026-12-01", { id: "o1" }),
      row("chk", -5, "2026-12-03", { id: "o2" }),
      row("sav", 5, "2026-12-01", { id: "i1" }),
      row("sav", 5, "2026-12-05", { id: "i2" }),
    ]);
    expect(out).toEqual([
      { outId: "o1", inId: "i1", amountCents: 500, days: 0 },
      { outId: "o2", inId: "i2", amountCents: 500, days: 2 },
    ]);
    const ids = out.flatMap((p) => [p.outId, p.inId]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
