/**
 * The one answer list's rules (docs/spec-past-years-answer-list.md §14, tests
 * 1 to 11) and the writes it shares with the worksheet.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { layoutFor } from "#core/shared/bank/bank-layouts";
import { payeeKey } from "#core/shared/bank/payee-key";
import { groupByPayee } from "#core/shared/bank/past-payees";
import { pastQuestions } from "#core/shared/bank/past-questions";
import { csvHeaders, readCsvStatement } from "#core/shared/bank/statement-import";
import {
  answerList, choicesFor, firstChoice, inOrder, partsOf, sayItems, transfersOf, type AnswerItem,
} from "../../app/components/PastBooks/answer-list";
import type { PastRow, YearAnswer } from "../../app/components/PastBooks/past-years";
import { useAnswerWrites } from "../../app/components/PastBooks/use-answer-writes";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));

const suggest = (amount: number, patch: Record<string, unknown>) =>
  ({
    id: "", amount, kind: "expense", unit: null, member: null, fund: null, category: null, forMonths: null, monthsBy: null,
    vendor: null, otherRow: null, note: null, suggestedFrom: "pack", confirmed: false, ...patch,
  }) as PastRow["suggestion"];
const row = (id: string, date: string, amount: number, name: string, extra: Partial<PastRow> = {}): PastRow => ({
  id, date, amount, name, account: "chk", unit: null, vendor: null, lines: [], payeeKey: payeeKey({ name }), ...extra,
});
const yearOf = (rows: PastRow[], patch: Partial<YearAnswer> = {}): YearAnswer => ({
  year: 2025, state: "working", closedAt: null, closedBy: null, startDate: "2027-01-01", fundsOn: false, canLabel: true, canUpload: true, rows,
  units: [{ id: "u4b", label: "Unit 4B" }, { id: "u5a", label: "Unit 5A" }],
  funds: [], vendors: [{ id: "v1", name: "Green Lawns" }, { id: "v-bank", name: "Big Bank" }],
  accounts: [{ id: "chk", name: "Operating checking", mask: "6789", fund: null }, { id: "sav", name: "Reserve savings", mask: "2222", fund: null }],
  ...patch,
});
/** A home billed the assessment, so its deposits are not asked about as an amount. */
const billed = { u4b: { dues: [], assessments: [{ month: "2025-01", cents: 150000, title: "Roof", lines: [] }] } };
const nothing = new Set<string>();
const items = (year: YearAnswer, away = nothing) => answerList(year, away).items;
const one = (year: YearAnswer, id: string) => items(year).find((i) => i.id === id)!;
const key = (name: string, way: "in" | "out" = "in") => `${way}|${payeeKey({ name })}`;

const JANE = "ZELLE FROM JANE DOE";
const SOFT = "ZELLE FROM SAM LEE";
const ROOFER = "COASTAL ROOFING";
const LAUNDRY = "COINMACH LAUNDRY SERVICES";

const amountRows = () => ["01", "02", "03"].map((m) => row(`a${m}`, `2025-${m}-05`, 1200, `ZELLE FROM PAYER ${m === "01" ? "ANN" : m === "02" ? "BOB" : "CAL"}`));
const assessmentRows = () =>
  ["01", "02", "03"].map((m) => row(`s${m}`, `2025-${m}-05`, 1500, JANE, { suggestion: suggest(1500, { kind: "owner_payment", unit: "u4b", category: "assessment" }) }));

describe("what is in the list", () => {
  it("gives each kind of question its one item (1)", () => {
    const year = yearOf(
      [
        ...amountRows(),
        row("h1", "2025-03-01", 500, SOFT),
        row("p1", "2025-03-02", -2400, ROOFER),
        ...["01", "02", "03"].map((m) => row(`l${m}`, `2025-${m}-09`, 40, LAUNDRY)),
      ],
    );
    const all = items(year);
    expect(all.find((i) => i.id === "amount|120000")).toMatchObject({ kind: "amount", rowIds: ["a01", "a02", "a03"], label: "3 deposits of $1,200.00", asked: true });
    expect(one(year, key(SOFT))).toMatchObject({ kind: "payee", asked: true, question: { kind: "home" } });
    expect(one(year, key(ROOFER, "out"))).toMatchObject({ kind: "payee", asked: true, question: { kind: "payee" } });
    expect(one(year, key(LAUNDRY))).toMatchObject({ kind: "payee", asked: true, question: { kind: "repeat" } });

    const assessed = items(yearOf(assessmentRows(), { charges: billed }));
    expect(assessed.map((i) => i.id)).toEqual(["assessment|150000"]);
    expect(assessed[0]).toMatchObject({ kind: "assessment", rowIds: ["s01", "s02", "s03"], label: "3 deposits of $1,500.00", direction: "in" });
  });

  it("gives each kind of payee its one item (2)", () => {
    const expense = (patch: Record<string, unknown> = {}) => suggest(-100, { category: "utilities", ...patch });
    const year = yearOf(
      [
        row("ready", "2025-03-01", -100, "CITY POWER", { suggestion: expense({ vendor: "v1" }) }),
        row("misfit", "2025-03-01", 333, "ZELLE FROM MIS FIT", { suggestion: suggest(333, { kind: "owner_payment", unit: "u4b", category: "dues", misfit: true }) }),
        row("homeless", "2025-03-01", 300, "ZELLE FROM NO HOME", { suggestion: suggest(300, { kind: "owner_payment", category: "dues" }) }),
        row("named", "2025-03-01", 310, "ZELLE FROM TWO HOMES", { homeChoice: "On Unit 4B and Unit 5A." }),
        row("bare", "2025-03-01", -90, "MYSTERY CO"),
        row("lender", "2025-03-01", -100, "BIG BANK PMT", { suggestion: expense({ vendor: "v-bank" }) }),
        row("interest", "2025-03-01", -100, "NOTE PAYMENT", { suggestion: expense({ category: "loan_interest" }) }),
        row("draw", "2025-03-01", 9000, "LOAN PROCEEDS", { suggestion: suggest(9000, { kind: "loan_draw" }) }),
        row("int", "2025-03-01", 1.25, "INTEREST PAYMENT"),
        row("fee", "2025-03-01", -15, "SERVICE FEE", { suggestion: suggest(-15, { kind: "bank_fee", category: "bank_fees" }) }),
      ],
      { loans: [{ id: "loan-1", name: "Roof loan", fund: null, lender: "v-bank" }] },
    );
    const payees = items(year).filter((i) => i.kind === "payee");
    expect(payees).toHaveLength(10);
    const of = (id: string) => payees.find((i) => i.rowIds.includes(id))!;
    expect(of("ready")).toMatchObject({ ready: true, held: null, loan: false, asked: false });
    expect(of("misfit")).toMatchObject({ ready: false, held: "Held back. $333.00 is not this home's dues or an assessment." });
    expect(of("homeless")).toMatchObject({ ready: false, held: "Held back. Which home paid is not known." });
    expect(of("named")).toMatchObject({ ready: false, suggestion: null, homeChoice: "On Unit 4B and Unit 5A." });
    // One payment under $1,000 is in no question; its question is made up.
    expect(of("bare")).toMatchObject({ ready: false, suggestion: null, asked: false, question: { kind: "payee", rowIds: ["bare"] } });
    for (const id of ["lender", "interest", "draw"]) expect(of(id), id).toMatchObject({ loan: true, ready: false });
    expect(of("int")).toMatchObject({ id: "bank|interest", bank: true, question: null });
    expect(of("fee")).toMatchObject({ id: "bank|fee", bank: true, ready: true });
  });

  it("makes one item of a payee and its question: all rows on the line, the question's to answer (3)", () => {
    const year = yearOf([
      row("h1", "2025-03-01", 500, SOFT),
      row("h2", "2025-04-01", 500, SOFT, { suggestion: suggest(500, { kind: "owner_payment", unit: "u4b", category: "dues" }) }),
    ], { charges: {} });
    const all = items(year);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: key(SOFT), rowIds: ["h1", "h2"], totalCents: 100000, asked: true, whole: true });
    expect(all[0]!.question!.rowIds).toEqual(["h1"]);
  });

  it("keeps an amount beside its payers, and putting one away leaves the other (4)", () => {
    const year = yearOf(amountRows());
    const payer = key("ZELLE FROM PAYER ANN");
    expect(items(year).map((i) => i.kind).sort()).toEqual(["amount", "payee", "payee", "payee"]);
    const noAmount = answerList(year, new Set(["2025|amount|120000"]));
    expect(noAmount.items.map((i) => i.kind)).toEqual(["payee", "payee", "payee"]);
    expect(noAmount.away).toBe(1);
    const noPayer = items(year, new Set([`2025|${payer}`]));
    expect(noPayer.map((i) => i.id)).toContain("amount|120000");
    expect(noPayer.map((i) => i.id)).not.toContain(payer);
    // Another year's put away is not this one's.
    expect(items(year, new Set(["2024|amount|120000"]))).toHaveLength(4);
  });

  it("an open assessment takes its rows from the payees, and gives them back when put away (5)", () => {
    const year = yearOf([...assessmentRows(), row("j4", "2025-04-01", -1, JANE, { payeeKey: "x" }), row("j5", "2025-05-01", 700, JANE)], { charges: billed });
    const open = items(year);
    const jane = open.find((i) => i.id === key(JANE))!;
    expect(jane).toMatchObject({ rowIds: ["j5"], whole: false, totalCents: 70000 });
    const put = answerList(year, new Set(["2025|assessment|150000"]));
    expect(put.away).toBe(1);
    expect(put.items.map((i) => i.kind)).not.toContain("assessment");
    expect(put.items.find((i) => i.id === key(JANE))).toMatchObject({ rowIds: ["s01", "s02", "s03", "j5"], whole: true });
  });

  it("holds every row that is asked about today, each once unless an amount asks too (6)", () => {
    const text = readFileSync(resolve(process.cwd(), "tests/fixtures/statements/Chase1111_Activity.csv"), "utf8");
    const rows = readCsvStatement(text, layoutFor(csvHeaders(text))!.map).rows.map((r) => row(`n${r.n}`, r.date, r.cents / 100, r.name, { uploaded: true }));
    rows.push(
      ...assessmentRows(),
      ...["01", "02", "03"].map((m) => row(`l${m}`, `2025-${m}-09`, 40, LAUNDRY)),
      row("t1", "2025-03-03", -500, "Online Transfer to MMA ...2222 transaction#: 1 03/03", { suggestion: suggest(-500, { kind: "transfer", otherRow: "t2" }) }),
      row("t2", "2025-03-03", 500, "Online Transfer from CHK ...6789 transaction#: 1", { account: "sav", suggestion: suggest(500, { kind: "transfer", otherRow: "t1" }) }),
      row("t3", "2025-03-09", 40, "Online Transfer from CHK ...4444 transaction#: 9"),
      row("t4", "2025-03-10", -40, "Online Transfer to MMA ...2222 transaction#: 11"),
    );
    const year = yearOf(rows, { charges: billed });
    const questions = pastQuestions({ rows, charges: new Map(Object.entries(billed)) });
    const { pairs, unknown } = transfersOf(rows, year.accounts);
    const today = new Set([
      ...questions.flatMap((q) => q.rowIds),
      ...groupByPayee(rows).flatMap((g) => g.rowIds),
      ...pairs.flatMap((p) => [p.id, p.otherRow]),
      ...unknown.flatMap((u) => [...u.into, ...u.out]),
    ]);
    // The fixture asks something of every kind.
    expect(new Set(questions.map((q) => q.kind))).toEqual(new Set(["amount", "assessment", "home", "payee", "repeat"]));
    for (const away of [nothing, new Set(["2025|assessment|150000"])]) {
      const seen = new Map<string, string[]>();
      for (const i of items(year, away)) for (const id of i.rowIds) seen.set(id, [...(seen.get(id) ?? []), i.kind]);
      const gone = away.size ? questions.filter((q) => q.kind === "assessment").flatMap((q) => q.rowIds).filter((id) => !seen.has(id)) : [];
      expect([...today].filter((id) => !seen.has(id))).toEqual(gone);
      expect([...seen.keys()].filter((id) => !today.has(id))).toEqual([]);
      for (const [id, kinds] of seen) if (kinds.length > 1) expect(kinds, id).toEqual(expect.arrayContaining(["amount"]));
      for (const [id, kinds] of seen) expect(kinds.filter((k) => k !== "amount").length, id).toBeLessThanOrEqual(1);
    }
    // A question's rows are always among its payee's.
    for (const i of items(year)) if (i.kind === "payee" && i.question) for (const id of i.question.rowIds) expect(i.rowIds).toContain(id);
  });

  it("counts a pair once, keeps waiting out of the items and unknown accounts by their last 4 (7)", () => {
    const year = yearOf([
      row("t1", "2025-03-03", -500, "Online Transfer to MMA ...2222 transaction#: 1 03/03", { suggestion: suggest(-500, { kind: "transfer", otherRow: "t2" }) }),
      row("t2", "2025-03-03", 500, "Online Transfer from CHK ...6789 transaction#: 1", { account: "sav", suggestion: suggest(500, { kind: "transfer", otherRow: "t1" }) }),
      row("t3", "2025-03-09", 40, "Online Transfer from CHK ...4444 transaction#: 9"),
      row("t4", "2025-03-10", -30, "Online Transfer to CHK ...4444 transaction#: 10"),
      row("t5", "2025-03-11", 25, "Online Transfer from CHK ...5555 transaction#: 12"),
      row("t6", "2025-03-12", -20, "Online Transfer to MMA ...2222 transaction#: 11"),
    ]);
    const list = answerList(year, nothing);
    expect(list.items.map((i) => i.id)).toEqual(["transfers", "unknown|4444", "unknown|5555"]);
    expect(list.items[0]).toMatchObject({ rowIds: ["t1", "t2"], totalCents: 50000, direction: null, pairs: [{ id: "t1", otherRow: "t2", amount: 500 }] });
    expect(list.items[1]).toMatchObject({ rowIds: ["t3", "t4"], direction: null, totalCents: 7000, label: "2 transfers came from or went to an account ending 4444, which is not in HOA Connect." });
    expect(list.items[2]).toMatchObject({ direction: "in" });
    expect(list.waiting).toEqual([{ id: "sav", label: expect.stringContaining("Reserve savings"), count: 1 }]);
  });

  it("orders by money with the ready ones mixed in, keeps places, and puts new ones last (8)", () => {
    const year = yearOf([
      row("big", "2025-03-01", -900, "BIG CO"),
      row("t1", "2025-03-03", -500, "Online Transfer to MMA ...2222 transaction#: 1 03/03", { suggestion: suggest(-500, { kind: "transfer", otherRow: "t2" }) }),
      row("t2", "2025-03-03", 500, "Online Transfer from CHK ...6789 transaction#: 1", { account: "sav", suggestion: suggest(500, { kind: "transfer", otherRow: "t1" }) }),
      row("ready", "2025-03-01", -100, "CITY POWER", { suggestion: suggest(-100, { category: "utilities", vendor: "v1" }) }),
    ]);
    const first = inOrder(items(year), []).map((i) => i.id);
    expect(first).toEqual([key("BIG CO", "out"), "transfers", key("CITY POWER", "out")]);
    year.rows[3]!.amount = -5000;
    year.rows.push(row("n1", "2025-04-01", -40, "NEW ONE"), row("n2", "2025-04-02", -800, "NEW TWO"));
    expect(inOrder(items(year), first).map((i) => i.id)).toEqual([...first, key("NEW TWO", "out"), key("NEW ONE", "out")]);
  });

  it("keeps a loan payment out of Confirm All, though it would save as it stands", () => {
    const paid = row("p", "2025-03-01", -100, "BIG BANK PMT", { suggestion: suggest(-100, { category: "utilities", vendor: "v-bank" }) });
    expect(items(yearOf([paid]))[0]).toMatchObject({ loan: false, ready: true });
    expect(items(yearOf([paid], { loans: [{ id: "loan-1", name: "Roof loan", fund: null, lender: "v-bank" }] }))[0]).toMatchObject({ loan: true, ready: false });
  });

  it("never has a loan ready, and no item holds a row a helper has answered (9)", () => {
    const loan = yearOf([row("d", "2025-03-01", 9000, "LOAN PROCEEDS", { suggestion: suggest(9000, { kind: "loan_draw" }) })]);
    expect(items(loan)[0]).toMatchObject({ loan: true, ready: false });
    expect(items(loan).filter((i) => i.ready)).toEqual([]);
    const helper = yearOf([row("h", "2025-03-01", -100, "CITY POWER", { lines: [{ ...suggest(-100, {})!, suggestedBy: "Robin" }] })]);
    expect(items(helper)).toEqual([]);
  });

  it("counts the rows the bank names no one on", () => {
    expect(answerList(yearOf([row("d", "2025-03-01", 100, "DEPOSIT", { payeeKey: "" })]), nothing).nameless).toBe(1);
  });
});

describe("the parts a suggestion is sent as", () => {
  it("keeps dues and assessment apart and sends a two-line row with its own lines", () => {
    const owner = (id: string, category: string) => row(id, "2025-03-01", 100, SOFT, { suggestion: suggest(100, { kind: "owner_payment", unit: "u4b", category }) });
    const year = yearOf([owner("d", "dues"), owner("s", "assessment")]);
    expect(partsOf({ rowIds: ["d", "s"], suggestion: year.rows[0]!.suggestion }, year)).toMatchObject([
      { rowIds: ["d"], label: { category: "dues" } },
      { rowIds: ["s"], label: { category: "assessment" } },
    ]);
    year.rows[0]!.suggestion!.parts = [suggest(100, { kind: "owner_payment", unit: "u4b" })!];
    const [sent] = partsOf({ rowIds: ["d"], suggestion: year.rows[0]!.suggestion }, year);
    expect(sent).toMatchObject({ rows: [{ rowId: "d" }] });
    expect(JSON.stringify(sent)).not.toContain("confirmed");
  });
});

describe("the short choices (10)", () => {
  const keys = (i: AnswerItem, phone = false) => choicesFor(i, phone).map((c) => c.key);
  const both = (i: AnswerItem) => [firstChoice(i, false), firstChoice(i, true)];
  const payee = (rows: PastRow[], patch: Partial<YearAnswer> = {}) => items(yearOf(rows, patch)).find((i) => i.kind === "payee")!;

  it("offers each item's own, and All Choices only on a wide screen", () => {
    const home = payee([row("h", "2025-03-01", 500, SOFT)]);
    expect(keys(home)).toEqual(["home", "income", "loan", "own", "all"]);
    expect(keys(home, true)).toEqual(["home", "income", "loan", "own"]);
    expect(keys(payee([row("p", "2025-03-01", -2400, ROOFER)]))).toEqual(["vendor", "loan", "own", "all"]);
    expect(keys(payee(["01", "02", "03"].map((m) => row(`l${m}`, `2025-${m}-09`, 40, LAUNDRY))))).toEqual(["income", "home", "loan", "own", "all"]);
    expect(keys(payee([row("f", "2025-03-01", -15, "SERVICE FEE")]))).toEqual([]);
    expect(keys(items(yearOf(amountRows())).find((i) => i.kind === "amount")!)).toEqual([]);
  });

  it("chooses the loan for what looks like one", () => {
    const loans = [{ id: "loan-1", name: "Roof loan", fund: null, lender: "v-bank" }];
    const out = payee([row("p", "2025-03-01", -100, "BIG BANK PMT", { suggestion: suggest(-100, { category: "other", vendor: "v-bank" }) })], { loans });
    for (const c of both(out)) expect(c).toMatchObject({ choice: "loan", vendor: "v-bank" });
    const into = payee([row("d", "2025-03-01", 9000, "LOAN PROCEEDS", { suggestion: suggest(9000, { kind: "loan_draw" }) })]);
    for (const c of both(into)) expect(c.choice).toBe("loan");
  });

  it("starts a question on its first choice, with Laundry and a shared category filled in", () => {
    const home = payee([row("h", "2025-03-01", 500, SOFT)]);
    for (const c of both(home)) expect(c).toMatchObject({ choice: "home", unit: "", note: "" });
    const laundry = payee(["01", "02", "03"].map((m) => row(`l${m}`, `2025-${m}-09`, 40, LAUNDRY)));
    for (const c of both(laundry)) expect(c).toMatchObject({ choice: "income", note: "Laundry" });
    // Suggested a category, and still asked for want of a vendor.
    const repair = (id: string) => row(id, "2025-03-01", -600, ROOFER, { suggestion: suggest(-600, { category: "management" }) });
    const asked = payee([repair("p1"), repair("p2")]);
    expect(asked).toMatchObject({ asked: true, category: "management" });
    for (const c of both(asked)) expect(c).toMatchObject({ choice: "vendor", category: "management" });
  });

  it("opens a suggestion with no question on All Choices, or on a phone the choice that fits, filled in", () => {
    const dues = payee([row("d", "2025-03-01", 100, SOFT, { suggestion: suggest(100, { kind: "owner_payment", unit: "u4b", category: "dues" }) })]);
    expect(dues.asked).toBe(false);
    expect(firstChoice(dues, false).choice).toBe("all");
    expect(firstChoice(dues, true)).toMatchObject({ choice: "home", unit: "u4b" });
    const power = payee([row("p", "2025-03-01", -100, "CITY POWER", { suggestion: suggest(-100, { category: "utilities", vendor: "v1" }) })]);
    expect(firstChoice(power, true)).toMatchObject({ choice: "vendor", category: "utilities", vendor: "v1" });
    const wash = payee([row("w", "2025-03-01", 80, "WASH CO", { suggestion: suggest(80, { kind: "other_income", note: "Laundry" }) })]);
    expect(firstChoice(wash, true)).toMatchObject({ choice: "income", note: "Laundry" });
  });

  it("starts on the first with nothing suggested, and has no choice where there is none", () => {
    const bare = payee([row("b", "2025-03-01", -90, "MYSTERY CO")]);
    for (const c of both(bare)) expect(c.choice).toBe("vendor");
    const fee = payee([row("f", "2025-03-01", -15, "SERVICE FEE")]);
    expect(both(fee).map((c) => c.choice)).toEqual(["all", null]);
    for (const c of both(items(yearOf(assessmentRows(), { charges: billed }))[0]!)) expect(c.choice).toBe("label");
    for (const c of both(items(yearOf(amountRows())).find((i) => i.kind === "amount")!)) expect(c.choice).toBeNull();
  });
});

describe("what the sentence box sends (11)", () => {
  it("sends the open item first, forty at most, and no transfers or bank items", () => {
    const rows = [
      ...Array.from({ length: 45 }, (_, i) => row(`p${i}`, "2025-03-01", -(100 + i), `CO ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}CO`)),
      row("fee", "2025-03-01", -9000, "SERVICE FEE"),
      row("t1", "2025-03-03", -8000, "Online Transfer to MMA ...2222 transaction#: 1 03/03", { suggestion: suggest(-8000, { kind: "transfer", otherRow: "t2" }) }),
      row("t2", "2025-03-03", 8000, "Online Transfer from CHK ...6789 transaction#: 1", { account: "sav", suggestion: suggest(8000, { kind: "transfer", otherRow: "t1" }) }),
    ];
    const all = items(yearOf(rows));
    const last = all.at(-1)!;
    const sent = sayItems(all, last.id);
    expect(sent).toHaveLength(40);
    expect(sent[0]).toEqual({ itemId: last.id, kind: "payee", rowIds: last.question!.rowIds });
    expect(sent.map((s) => s.itemId)).not.toContain("bank|fee");
    expect(sent.map((s) => s.itemId)).not.toContain("transfers");
    expect(sayItems(all, null)[0]!.itemId).toBe(all.find((i) => i.question)!.id);
  });
});

describe("the writes (use-answer-writes)", () => {
  let bodies: Array<{ key: string; url: string; body: any }>;
  /** The request (from 1) that is refused. */
  let refuseAt = 0;
  const writes = (rows: PastRow[] = []) =>
    useAnswerWrites({
      send: async (k, url, _method, body) => {
        bodies.push({ key: k, url, body });
        return bodies.length !== refuseAt;
      },
      rows: () => rows,
      orgId: () => "org-1",
    });
  const many = (n: number, at = "r") => Array.from({ length: n }, (_, i) => `${at}${i}`);
  beforeEach(() => {
    bodies = [];
    refuseAt = 0;
    toast.success.mockClear();
  });

  it("sends one label in requests of 500, with no toast of its own", async () => {
    const ids = many(1100);
    expect(await writes().labelMany("bulk", ids, { kind: "expense" })).toEqual({ ids, all: true });
    expect(bodies.map((b) => b.body.rowIds.length)).toEqual([500, 500, 100]);
    expect(bodies[0]).toMatchObject({ key: "bulk", url: "/api/org/past-books/lines/bulk", body: { orgId: "org-1", label: { kind: "expense" } } });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("stops at a refusal, and answers only the rows that went in", async () => {
    refuseAt = 2;
    const ids = many(1100);
    expect(await writes().labelMany("bulk", ids, {})).toEqual({ ids: ids.slice(0, 500), all: false });
    expect(bodies).toHaveLength(2);
  });

  it("sends a payee's parts, and stops the rest after a refused one", async () => {
    const lines = many(600, "own").map((rowId) => ({ rowId, lines: [] }));
    const all = await writes().labelPayee([{ rows: lines }, { rowIds: ["x"], label: { kind: "expense" } }]);
    expect(all.all).toBe(true);
    expect(all.ids).toHaveLength(601);
    expect(bodies.map((b) => b.body.rows?.length ?? b.body.rowIds.length)).toEqual([500, 100, 1]);
    expect(bodies.every((b) => b.key === "payee")).toBe(true);
    expect(toast.success).toHaveBeenLastCalledWith("601 rows labelled");

    bodies = [];
    refuseAt = 2;
    const part = await writes().labelPayee([{ rows: lines }, { rowIds: ["x"], label: {} }]);
    expect(part).toEqual({ ids: lines.slice(0, 500).map((l) => l.rowId), all: false });
    expect(bodies).toHaveLength(2);
    expect(toast.success).toHaveBeenLastCalledWith("500 rows labelled");
  });

  it("confirms one side of each pair and answers both", async () => {
    const pair = (n: number) => [
      row(`a${n}`, "2025-03-03", -5, "T", { suggestion: suggest(-5, { kind: "transfer", otherRow: `b${n}`, suggestedFrom: "pairing" }) }),
    ];
    const rows = Array.from({ length: 201 }, (_, n) => pair(n)).flat();
    refuseAt = 2;
    const done = await writes(rows).confirmPairs(rows.map((r) => r.id));
    expect(done.all).toBe(false);
    expect(done.ids).toHaveLength(400);
    expect(done.ids.slice(0, 2)).toEqual(["a0", "b0"]);
    expect(bodies[0]!.body.rows).toHaveLength(200);
    expect(bodies[0]!.body.rows[0]).toEqual({ rowId: "a0", lines: [{ amount: -5, kind: "transfer", otherRow: "b0", suggestedFrom: "pairing", suggestedReason: null }] });
    expect(toast.success).toHaveBeenCalledWith("200 transfers labelled");
  });

  it("leaves out each way with its note", async () => {
    const done = await writes().leaveOut([{ rowIds: ["i"], note: "From it" }, { rowIds: ["o"], note: "To it" }]);
    expect(done).toEqual({ ids: ["i", "o"], all: true });
    expect(bodies.map((b) => b.body)).toEqual([
      { orgId: "org-1", rowIds: ["i"], label: { kind: "transfer", note: "From it" } },
      { orgId: "org-1", rowIds: ["o"], label: { kind: "transfer", note: "To it" } },
    ]);
    expect(toast.success).toHaveBeenLastCalledWith("2 transfers labelled");
  });
});
