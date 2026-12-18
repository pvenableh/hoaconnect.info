/**
 * The backfill plan (plan 5.1). Made-up payees only.
 */
import { describe, expect, it } from "vitest";
import { answerOfRow, planBackfill, type BackfillLine, type BackfillRow, type MemoryRecord } from "#core/shared/bank/payee-backfill";

const AT = "2026-12-17T10:00:00Z";
const ORG = "org1";
const row = (id: string, name: string, extra: Partial<BackfillRow> = {}): BackfillRow => ({ id, amount: -50, name, ...extra });
const lawn: BackfillLine[] = [{ kind: "expense", category: "landscaping", vendorId: "v1" }];
const plan = (rows: BackfillRow[], lines: Record<string, BackfillLine[]> = {}, stored = new Map<string, MemoryRecord>()) =>
  planBackfill({ orgId: ORG, rows, lines: new Map(Object.entries(lines)), stored, at: AT });

describe("answerOfRow", () => {
  it("lines first, then the feed match", () => {
    expect(answerOfRow(row("a", "X"), lawn)).toMatchObject({ kind: "expense", category: "landscaping", vendor: "v1" });
    expect(answerOfRow(row("a", "X", { match_kind: "ignored" }), undefined)).toMatchObject({ kind: "not_ours" });
    expect(answerOfRow(row("a", "X", { match_kind: "expense", expense: { category: "utilities", vendor: null } }), undefined)).toMatchObject({ category: "utilities" });
    expect(answerOfRow(row("a", "X"), undefined)).toBeNull();
  });
});

describe("planBackfill", () => {
  const rows = [
    row("1", "GREENLEAF LAWN 0412", { match_kind: "expense", expense: { category: "landscaping", vendor: "v1" } }),
    row("2", "GREENLEAF LAWN 0977"),
    row("3", "GREENLEAF LAWN 0123"),
    row("4", "", { merchant: null }),
    row("5", "NEW MERCHANT", { pending: true }),
    row("6", "OLD MERCHANT", { payee_key: "old merchant" }),
  ];
  const lines = { "2": lawn, "3": lawn };

  it("keys rows, counts people's tags once, and says what a suggestion would now cover", () => {
    const p = plan(rows, lines);
    expect(p.counts).toMatchObject({ rows: 6, pending: 1, noKey: 1, keyed: 3, alreadyKeyed: 1, taught: 3, memoryNew: 1, memoryUpdated: 0 });
    expect(p.memoryCreates).toHaveLength(1);
    expect((p.memoryCreates[0] as any).total).toBe(3);
    expect(p.rowWrites.find((w) => w.id === "5")).toBeUndefined();
    expect(p.rowWrites.find((w) => w.id === "6")).toBeUndefined();
  });

  it("covers a waiting row of a learned payee", () => {
    const p = plan([...rows, row("7", "GREENLEAF LAWN 0555")], lines);
    expect(p.counts.coveredRows).toBe(1);
    expect(p.counts.coveredStrong).toBe(1);
  });

  it("a second run changes nothing", () => {
    const first = plan(rows, lines);
    const done = rows.map((r) => ({ ...r, ...first.rowWrites.find((w) => w.id === r.id) }));
    const stored = new Map<string, MemoryRecord>();
    for (const c of first.memoryCreates as any[]) stored.set(c.key, { id: "m1", direction: c.direction, payeeKey: c.payee_key, memory: { answers: c.answers, total: c.total, last_tagged_at: c.last_tagged_at, last_corrected_at: c.last_corrected_at, assistant: null } });
    const second = plan(done, lines, stored);
    expect(second.rowWrites).toEqual([]);
    expect(second.memoryCreates).toEqual([]);
    expect(second.memoryUpdates).toEqual([]);
    expect(second.counts.taught).toBe(0);
  });

  it("a row that taught and is now cleared takes its count back", () => {
    const first = plan(rows, lines);
    const done = rows.map((r) => ({ ...r, ...first.rowWrites.find((w) => w.id === r.id) }));
    const stored = new Map<string, MemoryRecord>();
    for (const c of first.memoryCreates as any[]) stored.set(c.key, { id: "m1", direction: c.direction, payeeKey: c.payee_key, memory: { answers: c.answers, total: c.total, last_tagged_at: c.last_tagged_at, last_corrected_at: c.last_corrected_at, assistant: null } });
    const p = plan(done, { "2": lawn }, stored);
    expect(p.memoryUpdates).toHaveLength(1);
    expect((p.memoryUpdates[0] as any).total).toBe(2);
  });
});
