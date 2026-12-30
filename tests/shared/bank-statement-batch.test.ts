/**
 * The pure rules of the statement upload wizard (docs/plan-bank-pdf-wizard.md):
 * whose statement it is, the two runs, what is missing and what does not meet.
 */
import { describe, expect, it } from "vitest";
import { balanceGaps, filedAs, importRun, missingSpans, monthsMostlyIn, placeAccount, readRun } from "#core/shared/bank/statement-batch";

const err = (statusCode?: number, data: Record<string, unknown> = {}) => Object.assign(new Error(String(statusCode)), { statusCode, data: { data } });
const span = (periodStart: string, periodEnd: string, opening = 0, closing = 0) => ({ periodStart, periodEnd, opening, closing });

describe("whose statement it is", () => {
  const accounts = [{ id: "a", mask: "5129" }, { id: "b", mask: "5872" }, { id: "c", mask: null }];
  const place = (over: Partial<Parameters<typeof placeAccount>[0]>) => placeAccount({ accounts, named: null, tail: null, answers: {}, ...over });

  it("places by name before reading, and asks about digits no account has", () => {
    expect(place({ named: "5129" })).toEqual({ accountId: "a" });
    expect(place({ named: "8373" })).toEqual({ ask: "no_account", last4: "8373" });
    expect(place({})).toEqual({ ask: "later" });
    // A year at the end of a name never invents an account.
    expect(place({ tail: "2024" })).toEqual({ ask: "later" });
    expect(place({ tail: "5872" })).toEqual({ accountId: "b" });
  });

  it("places an unnamed file by the statement's digits", () => {
    expect(place({ printed: "5872" })).toEqual({ accountId: "b" });
    expect(place({ printed: "8373" })).toEqual({ ask: "no_account", last4: "8373" });
    expect(place({ printed: null })).toMatchObject({ ask: "which", start: "" });
  });

  it("asks when the name and the statement disagree, or two accounts fit", () => {
    expect(place({ named: "5129", printed: "5872" })).toEqual({ ask: "which", named: "5129", printed: "5872", start: "b" });
    expect(place({ accounts: [{ id: "a", mask: "5129" }, { id: "d", mask: "5129" }], printed: "5129" })).toMatchObject({ ask: "which", start: "" });
  });

  it("leans to the file's name when no account has the statement's digits, and keeps that answer", () => {
    expect(place({ named: "5129", printed: "9129" })).toEqual({ ask: "which", named: "5129", printed: "9129", start: "a" });
    expect(place({ named: "5129", printed: "9129", answers: { "5129>9129": "a" } })).toEqual({ accountId: "a" });
    // The answer is for that pair only.
    expect(place({ named: "5129", printed: "8129", answers: { "5129>9129": "a" } })).toMatchObject({ ask: "which" });
  });

  it("takes the person's answer, for digits or for one file", () => {
    expect(place({ named: "8373", printed: "8373", answers: { "8373": "c" } })).toEqual({ accountId: "c" });
    expect(place({ named: "5129", printed: "5872", chosen: "a" })).toEqual({ accountId: "a" });
  });
});

describe("the read run", () => {
  const files = () => [1, 2, 3].map((n) => ({ n, status: "new" as string, note: "" }));
  async function run(errors: Record<number, unknown>) {
    const items = files();
    const reads: number[] = [];
    const deps = {
      stopped: () => false,
      explain: () => "why",
      step: async (i: (typeof items)[number]) => {
        reads.push(i.n);
        if (errors[i.n]) throw errors[i.n];
      },
    };
    const why = await readRun(items as any, deps as any);
    await readRun(items as any, deps as any);
    return { why, reads, statuses: items.map((i) => i.status) };
  }

  it("a read that may have been charged is never repeated by a run", async () => {
    for (const status of [422, 500, 502]) {
      expect((await run({ 1: err(status) })).reads).toEqual([1, 2, 3]);
      expect((await run({ 1: err(status) })).statuses).toEqual(["could_not_read", "read", "read"]);
    }
  });

  it("no answer at all stops the run, and that file is not read again by itself", async () => {
    const r = await run({ 1: err() });
    expect(r.why).toBe("why");
    expect(r.statuses).toEqual(["could_not_read", "read", "read"]);
  });

  it("a refusal before the model leaves the file unread; one every file would meet stops the run", async () => {
    for (const status of [401, 402, 403, 409, 429]) expect((await run({ 1: err(status) })).why).toBe("why");
    expect((await run({ 1: err(413, { code: "storage_full" }) })).why).toBe("why");
    for (const status of [400, 413]) {
      const r = await run({ 1: err(status) });
      expect(r.why).toBe("");
      // Unread, so the next run reads it.
      expect(r.reads).toEqual([1, 2, 3, 1]);
    }
  });
});

describe("the import run", () => {
  async function run(error: unknown) {
    const tried: number[] = [];
    const refused: number[] = [];
    const why = await importRun([1, 2, 3], {
      stopped: () => false,
      explain: () => "why",
      step: async (n) => {
        tried.push(n);
        if (n === 1) throw error;
      },
      refused: (n) => refused.push(n),
    });
    return { why, tried, refused };
  }

  it("one closed or shared month does not stop the rest", async () => {
    for (const reason of ["year_refused", "month_shared", "key_used", "import_in_progress"]) {
      expect(await run(err(409, { reason }))).toEqual({ why: "", tried: [1, 2, 3], refused: [1] });
    }
    expect((await run(err(422, { reason: "does_not_add_up" }))).tried).toEqual([1, 2, 3]);
  });

  it("a refusal every month would meet, or no answer, stops", async () => {
    for (const e of [err(409, { reason: "quickbooks_leads" }), err(403), err()]) expect((await run(e)).tried).toEqual([1]);
  });
});

describe("what is missing", () => {
  it("statements ending on the last business day leave no gap; an absent month does", () => {
    expect(missingSpans([span("2023-03-30", "2023-04-28"), span("2023-04-29", "2023-05-31")])).toEqual([]);
    expect(missingSpans([span("2023-03-01", "2023-03-31"), span("2023-05-01", "2023-05-31")])).toEqual([{ from: "2023-04-01", to: "2023-04-30" }]);
    expect(missingSpans([span("2023-01-01", "2023-03-31"), span("2023-04-01", "2023-06-30")])).toEqual([]);
  });

  it("a month is missing when it is mostly inside the gap", () => {
    expect(monthsMostlyIn("2023-03-30", "2023-05-02")).toEqual(["2023-04"]);
  });

  it("balances that do not meet are named with both months' ends", () => {
    expect(balanceGaps([span("2023-04-01", "2023-04-28", 9000, 9512), span("2023-04-29", "2023-05-31", 9100, 9200)], [])).toEqual([
      { periodStart: "2023-04-29", periodEnd: "2023-05-31", opening: 9100, previousEnd: "2023-04-28", previousClosing: 9512 },
    ]);
  });

  it("a filed statement is known by its name and size", () => {
    const filed = [{ state: "imported", fileName: "jan.pdf", fileSize: 10, ...span("2023-01-01", "2023-01-31") }];
    expect(filedAs({ name: "jan.pdf", size: 10 }, filed)).toBe(filed[0]);
    expect(filedAs({ name: "jan.pdf", size: 11 }, filed)).toBeNull();
  });
});
