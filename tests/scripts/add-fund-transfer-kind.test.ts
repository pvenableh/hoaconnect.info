/** The transfer kind's schema script against a fake Directus (docs/plan-payments-easy.md §15). */
import { describe, expect, it } from "vitest";
import { runFundTransferKind, writtenByIMovedIt, type TransferKindApi } from "../../scripts/lib/fund-transfer-kind";
import { movedAtBankSentence } from "#core/shared/funds/bank-move";

const SHARE = `Reserve's share of 6 payments since Nov 30. ${movedAtBankSentence("Dec 9")}`;

function fake(opts: { kind?: string | null; rules?: any[] } = {}) {
  const fields: any[] = ["id", "reason", "source", "date", "status"].map((field) => ({ field, type: "string" }));
  if (opts.kind) fields.push({ field: "kind", type: opts.kind });
  const rows: any[] = [
    { id: "moved", amount: "106.67", status: "done", date: "2026-12-09", source: "manual", reason: SHARE },
    { id: "waiting", amount: "20", status: "proposed", date: "2026-12-09", source: "manual", reason: SHARE },
    { id: "hand", amount: "5000", status: "done", date: "2026-12-01", source: "manual", reason: "Annual reserve contribution" },
    { id: "pair", amount: "640", status: "done", date: "2026-12-02", source: "bank_pair", reason: SHARE },
  ];
  const writes: string[] = [];
  const api: TransferKindApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    if (method !== "GET") writes.push(`${method} ${path}`);
    if (path === "/fields/fund_transfers") {
      if (method === "GET") return [...fields];
      fields.push({ field: "kind", type: "string" });
      for (const r of rows) r.kind = "fund_move"; // the column's default
      return null;
    }
    if (path.startsWith("/permissions")) return opts.rules ?? [];
    if (path.startsWith("/items/fund_transfers?")) {
      if (path.includes(",kind") && !fields.some((f) => f.field === "kind")) throw new Error("no such field: kind");
      return rows.map((r) => ({ ...r }));
    }
    if (method === "PATCH") Object.assign(rows.find((r) => path.endsWith(`/${r.id}`)), init.body);
    return null;
  };
  return { api, rows, writes };
}
const quiet = { log: () => {} };

describe("add-fund-transfer-kind", () => {
  it("a dry run writes nothing and says what it would do", async () => {
    const f = fake();
    const { changes } = await runFundTransferKind({ api: f.api, apply: false, ...quiet });
    expect(f.writes).toEqual([]);
    expect(changes).toHaveLength(3);
    expect(changes.filter((c) => c.startsWith("set bank_move"))).toHaveLength(2);
  });

  it("an apply marks I Moved It's rows, open or done, and leaves the rest; a second run does nothing", async () => {
    const f = fake();
    await runFundTransferKind({ api: f.api, apply: true, ...quiet });
    expect(Object.fromEntries(f.rows.map((r) => [r.id, r.kind]))).toEqual({ moved: "bank_move", waiting: "bank_move", hand: "fund_move", pair: "fund_move" });
    f.writes.length = 0;
    expect((await runFundTransferKind({ api: f.api, apply: true, ...quiet })).changes).toEqual([]);
    expect(f.writes).toEqual([]);
  });

  it("never turns a bank move back", async () => {
    const f = fake();
    await runFundTransferKind({ api: f.api, apply: true, ...quiet });
    f.rows.find((r) => r.id === "pair").kind = "bank_move";
    expect((await runFundTransferKind({ api: f.api, apply: true, ...quiet })).changes).toEqual([]);
  });

  it("stops before writing on a wrong type or a policy that reaches the collection", async () => {
    const typed = fake({ kind: "integer" });
    await expect(runFundTransferKind({ api: typed.api, apply: true, ...quiet })).rejects.toThrow(/expected "string"/);
    const open = fake({ rules: [{ id: 7, action: "read", policy: { name: "HOA Member", admin_access: false } }] });
    await expect(runFundTransferKind({ api: open.api, apply: true, ...quiet })).rejects.toThrow(/server-only/);
    expect([...typed.writes, ...open.writes]).toEqual([]);
  });

  it("a hand-typed reason without a day, or with more after the sentence, is not I Moved It's", () => {
    expect(writtenByIMovedIt({ source: "manual", date: null, reason: SHARE })).toBe(false);
    expect(writtenByIMovedIt({ source: "manual", date: "2026-12-09", reason: "Moved at the bank Dec 9 after the board vote" })).toBe(false);
  });
});
