/**
 * Payee memory (docs/spec-bank-learner.md §3). Made-up ids only.
 */
import { describe, expect, it } from "vitest";
import {
  answerFromLines,
  answerText,
  assistantFact,
  emptyMemory,
  learn,
  leadingAnswer,
  memoryFact,
  parseAnswer,
  strength,
  type Answer,
  type Memory,
} from "#core/shared/bank/payee-memory";

const A: Answer = { kind: "expense", category: "landscaping", vendor: "v1", fund: null };
const B: Answer = { kind: "expense", category: "utilities", vendor: null, fund: null };
const D1 = "2026-11-01T10:00:00Z";
const D2 = "2026-11-02T10:00:00Z";
const D3 = "2026-11-03T10:00:00Z";

const sumCounts = (m: Memory) => m.answers.reduce((s, a) => s + a.count, 0);

describe("answers as text", () => {
  it("round-trips, nulls as empty", () => {
    expect(answerText(A)).toBe("expense|landscaping|v1|");
    expect(parseAnswer(answerText(A))).toEqual(A);
    expect(parseAnswer("not_ours|||")).toEqual({ kind: "not_ours", category: null, vendor: null, fund: null });
    expect(parseAnswer("owner_payment|dues||")).toBeNull();
    expect(parseAnswer("garbage")).toBeNull();
    expect(parseAnswer(null)).toBeNull();
  });
});

describe("learn (§3.2)", () => {
  it("null → A counts the row once", () => {
    const r = learn(null, null, A, D1);
    expect(r).toMatchObject({ learned: answerText(A), changed: true, corrected: false });
    expect(r.memory.answers).toEqual([{ ...A, count: 1, first_at: D1, last_at: D1 }]);
    expect(r.memory.total).toBe(1);
    expect(r.memory.last_tagged_at).toBe(D1);
  });

  it("A → A is a replay: nothing changes", () => {
    const once = learn(null, null, A, D1);
    const again = learn(once.memory, once.learned, A, D2);
    expect(again.changed).toBe(false);
    expect(again.memory).toBe(once.memory);
    expect(again.memory.total).toBe(1);
  });

  it("A → B moves the row; total unchanged; a correction when A led", () => {
    let m = learn(null, null, A, D1).memory;
    m = learn(m, null, A, D1).memory;
    const r = learn(m, answerText(A), B, D2);
    expect(r.memory.total).toBe(2);
    expect(r.memory.answers.map((a) => [a.category, a.count])).toEqual([["landscaping", 1], ["utilities", 1]]);
    expect(r.corrected).toBe(true);
    expect(r.memory.last_corrected_at).toBe(D2);
  });

  it("A → B drops A at zero", () => {
    const one = learn(null, null, A, D1);
    const r = learn(one.memory, one.learned, B, D2);
    expect(r.memory.answers.map((a) => a.category)).toEqual(["utilities"]);
    expect(r.memory.total).toBe(1);
  });

  it("A → B is no correction when A did not lead", () => {
    let m = learn(null, null, B, D1).memory;
    m = learn(m, null, B, D1).memory;
    m = learn(m, null, A, D2).memory; // a correction itself: B led
    const before = m.last_corrected_at;
    const r = learn(m, answerText(A), B, D3);
    expect(r.corrected).toBe(false);
    expect(r.memory.last_corrected_at).toBe(before);
    expect(r.memory.total).toBe(3);
  });

  it("A → none takes the row out; not a correction", () => {
    const one = learn(null, null, A, D1);
    const r = learn(one.memory, one.learned, null, D2);
    expect(r).toMatchObject({ learned: null, changed: true, corrected: false });
    expect(r.memory.answers).toEqual([]);
    expect(r.memory.total).toBe(0);
    expect(r.memory.last_corrected_at).toBeNull();
  });

  it("null → B against a leading A is a correction", () => {
    const m = learn(null, null, A, D1).memory;
    const r = learn(m, null, B, D2);
    expect(r.corrected).toBe(true);
    expect(r.memory.total).toBe(2);
  });

  it("null → none changes nothing", () => {
    expect(learn(null, null, null, D1)).toMatchObject({ learned: null, changed: false });
  });

  it("never changes its inputs", () => {
    const m = learn(null, null, A, D1).memory;
    const snapshot = structuredClone(m);
    learn(m, answerText(A), B, D2);
    expect(m).toEqual(snapshot);
  });

  it("replayed and changed rows keep total equal to rows", () => {
    // Five rows; each step is [row, answer]. Rows remember what they taught.
    const steps: Array<[number, Answer | null]> = [
      [0, A], [1, A], [2, A], [0, A], [1, A], // replays
      [3, B], [2, B], [2, B], [4, A], [3, null], [3, A], [4, A], [0, B], [0, B],
    ];
    const learned: Array<string | null> = [null, null, null, null, null];
    let m: Memory = emptyMemory();
    for (const [row, answer] of steps) {
      const r = learn(m, learned[row], answer, D1);
      m = r.memory;
      learned[row] = r.learned;
      const rows = learned.filter(Boolean).length;
      expect(m.total).toBe(rows);
      expect(sumCounts(m)).toBe(rows);
    }
    // Rows 1, 3, 4 say A; rows 0 and 2 say B.
    expect(m.answers.map((a) => [a.category, a.count]).sort()).toEqual([["landscaping", 3], ["utilities", 2]]);
  });
});

describe("leading answer", () => {
  it("highest count; a tie goes to the latest", () => {
    let m = learn(null, null, A, D1).memory;
    m = learn(m, null, B, D2).memory;
    expect(leadingAnswer(m)?.category).toBe("utilities");
    m = learn(m, null, A, D3).memory;
    expect(leadingAnswer(m)?.category).toBe("landscaping");
    expect(leadingAnswer(null)).toBeNull();
  });
});

describe("strength (§3.3)", () => {
  const NOW = "2026-12-17T12:00:00Z";
  const mem = (lead: number, other: number, corrected: string | null = null): Memory => ({
    answers: [
      { ...A, count: lead, first_at: D1, last_at: D2 },
      ...(other ? [{ ...B, count: other, first_at: D1, last_at: D1 }] : []),
    ],
    total: lead + other,
    last_tagged_at: D2,
    last_corrected_at: corrected,
    assistant: null,
  });

  it("flips at three", () => {
    expect(strength(mem(2, 0), NOW)).toBe("suggest");
    expect(strength(mem(3, 0), NOW)).toBe("strong");
  });

  it("flips at 75% of total", () => {
    expect(strength(mem(3, 1), NOW)).toBe("strong"); // 75%
    expect(strength(mem(3, 2), NOW)).toBe("suggest"); // 60%
    expect(strength(mem(6, 2), NOW)).toBe("strong"); // 75%
    expect(strength(mem(5, 2), NOW)).toBe("suggest"); // 71%
  });

  it("flips 90 days after a correction", () => {
    expect(strength(mem(4, 0, "2026-09-18T12:00:00Z"), NOW)).toBe("suggest"); // 90 days
    expect(strength(mem(4, 0, "2026-09-17T11:00:00Z"), NOW)).toBe("strong"); // just past 90
  });

  it("an assistant answer alone suggests; nothing is none", () => {
    expect(strength({ ...emptyMemory(), assistant: { kind: "expense", category: "utilities", at: D1 } }, NOW)).toBe("suggest");
    expect(strength(emptyMemory(), NOW)).toBe("none");
    expect(strength(null, NOW)).toBe("none");
  });

  it("memoryFact carries the leading answer; assistantFact only with no person answer", () => {
    const m = { ...mem(3, 1, "2026-12-02T09:00:00Z"), assistant: { kind: "expense", category: "insurance", at: D1 } };
    expect(memoryFact(m, "out", NOW)).toEqual({
      direction: "out", kind: "expense", category: "landscaping", vendorId: "v1", fundId: null, count: 3, total: 4, strength: "suggest", correctedOn: "2026-12-02",
    });
    expect(assistantFact(m)).toBeNull();
    expect(assistantFact({ ...emptyMemory(), assistant: { kind: "expense", category: "insurance", at: D1 } })).toEqual({ kind: "expense", category: "insurance" });
    expect(assistantFact({ ...emptyMemory(), assistant: { kind: "owner_payment", category: null, at: D1 } })).toBeNull();
    expect(memoryFact(emptyMemory(), "out", NOW)).toBeNull();
  });
});

describe("what a row's lines teach (§3.1)", () => {
  it("one answer per row; a split teaches nothing; homes never", () => {
    expect(answerFromLines([{ kind: "expense", category: "landscaping", vendorId: "v1", fundId: "f1" }])).toEqual({ ...A, fund: "f1" });
    expect(answerFromLines([{ kind: "expense", category: "landscaping", vendorId: "v1", fundId: "f1" }, { kind: "expense", category: "landscaping", vendorId: "v1", fundId: "f2" }])).toEqual(A);
    expect(answerFromLines([{ kind: "expense", category: "landscaping" }, { kind: "expense", category: "utilities" }])).toBeNull();
    expect(answerFromLines([{ kind: "owner_payment", category: "dues" }])).toBeNull();
    expect(answerFromLines([{ kind: "other_income", category: "other_income" }])).toBeNull();
    expect(answerFromLines([{ kind: "unexplained" }])).toBeNull();
    expect(answerFromLines([{ kind: "not_ours" }])).toEqual({ kind: "not_ours", category: null, vendor: null, fund: null });
    expect(answerFromLines([])).toBeNull();
  });
});
