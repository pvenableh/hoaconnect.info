/**
 * Past Years: PDF statements read by the assistant (docs/spec-past-books.md
 * §2.4, §14, PB.8). The model is never called: its reply is mocked as the
 * tool call a 12-page statement would give, a year (2025) of one account,
 * 148 rows, opening $43,210.99 and closing $237,868.22 — the rows of
 * tests/fixtures/statements/year-signed.csv, each description carrying an
 * account or reference number the way banks print them.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";
import { readCsvStatement } from "#core/shared/bank/statement-import";
import { balanceGaps, batchItems, markFiled, markTwins, runBatch, type BatchDeps } from "#core/shared/bank/statement-batch";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const ai = vi.hoisted(() => ({
  balance: 5000,
  calls: [] as any[],
  charged: [] as any[],
  activity: [] as any[],
  reply: null as any,
  /** By the PDF sent, when several statements are read in one test. */
  replyFor: null as null | ((pdf: string) => any),
  stopReason: "tool_use",
  gate: null as null | { statusCode: number; why: string },
}));
vi.mock("#core/server/utils/ai-wallet", () => ({
  getWalletSummary: async () => ({ balanceCredits: ai.balance }),
  chargeForCompletion: async (opts: any) => {
    ai.charged.push(opts);
    return { credits: 42, balanceCredits: ai.balance - 42, transactionId: "t1" };
  },
}));
vi.mock("#core/server/utils/llm/provider", () => ({
  getLlmProvider: () => ({
    completeWithTools: async (params: any) => {
      ai.calls.push(params);
      const reply = ai.replyFor ? ai.replyFor(Buffer.from(params.messages[0].content[0].source.data, "base64").toString("latin1")) : ai.reply;
      return {
        text: "",
        toolCalls: reply ? [{ id: "c1", name: "bank_statement", input: reply }] : [],
        stopReason: ai.stopReason,
        usage: { input_tokens: 30000, output_tokens: 9000 },
        rawContent: [],
      };
    },
  }),
}));
vi.mock("#core/server/utils/ai-activity", () => ({ recordAiActivity: async (_e: any, input: any) => void ai.activity.push(input) }));

// ── The statement ───────────────────────────────────────────────────────────

const csv = readFileSync(resolve(__dirname, "../fixtures/statements/year-signed.csv"), "utf8");
const year = readCsvStatement(csv, { date: "Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount", balance: "Balance" });

/** Numbers that must never survive: the account, a card, the routing number, references. */
const SECRETS = ["123456789012", "4111111111111111", "4111 1111 1111 1111", "021000021", "9ABCD12345", "8X2KQ7", "77QX81Z9", "XXXXXX6789", "pat@example.com"];
const DIRTY = [
  (d: string) => `${d} ACCT 123456789012`,
  (d: string) => `${d} CONF# 9ABCD12345`,
  (d: string) => `${d} CARD 4111 1111 1111 1111`,
  (d: string) => `${d} ABA 021000021 REF 8X2KQ7`,
  (d: string) => `${d} XXXXXX6789 77QX81Z9 pat@example.com`,
  (d: string) => d,
];

/** What the model's tool call holds for the 12-page statement. */
function twelvePages() {
  return {
    period_start: "2025-01-01",
    period_end: "2025-12-31",
    opening_balance: 43210.99,
    closing_balance: 237868.22,
    account_last4: "123456789012",
    // Twelve pages, a month a page.
    rows: year.rows.map((r, i) => ({ date: r.date, description: DIRTY[i % DIRTY.length]!(r.name), amount: r.cents / 100, balance: r.balanceCents! / 100, page: Number(r.date.slice(5, 7)) })),
  };
}

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), ...Array.from({ length: 12 }, (_, i) => Buffer.from(`1 0 obj << /Type /Page /N ${i + 1} >> endobj\n`))]);

// ── The community ───────────────────────────────────────────────────────────

const WHO = { admin: PERSONAS.admin, owner: PERSONAS.owner };
function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01" } : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" }],
    bank_accounts: [{ id: "old", organization: ORG, connection: null, external_id: "manual:x", name: "Old savings", mask: "9012", status: "statements" }],
    bank_transactions: [],
    bank_statement_imports: [],
    bank_row_lines: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};

const parts = (form: Record<string, unknown>) =>
  Object.entries(form).filter(([name]) => name !== "filename").map(([name, v]) =>
    name === "file" ? { name, filename: (form.filename as string | undefined) ?? "statement.pdf", data: v as Buffer } : { name, data: Buffer.from(typeof v === "string" ? v : JSON.stringify(v)) });
const call = (handler: string, form: Record<string, unknown>) => h[handler]!({ __parts: parts({ orgId: ORG, accountId: "old", file: PDF, ...form }) } as any);
const readPdf = () => call("read", {});
const preview = (pdfStatement: unknown) => call("preview", { pdfStatement });
const importIt = (pdfStatement: unknown) => call("import", { pdfStatement, clientKey: crypto.randomUUID() });
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, data: e.data, message: e.statusMessage }));
const uploaded = () => state.db.bank_transactions!.filter((r) => r.source === "upload");

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: { "records/financial-reports": "folder-reports" } }));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  vi.stubGlobal("requireAiAccess", async (_e: any, surface: string, _org: string, opts: any) => {
    ai.calls.push({ gate: surface, spends: opts?.spends });
    if (ai.gate) throw Object.assign(new Error("AI not available"), { statusCode: ai.gate.statusCode, data: { ai: surface, why: ai.gate.why } });
  });
  h.read = (await import("#core/server/api/org/past-books/imports/read-pdf.post")).default;
  h.preview = (await import("#core/server/api/org/past-books/imports/preview.post")).default;
  h.import = (await import("#core/server/api/org/past-books/imports/index.post")).default;
  h.accounts = (await import("#core/server/api/org/past-books/accounts.get")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  fake.reset();
  Object.assign(ai, { balance: 5000, calls: [], charged: [], activity: [], reply: twelvePages(), replyFor: null, stopReason: "tool_use", gate: null });
});

const modelCalls = () => ai.calls.filter((c) => c.messages);

// ── Tests ───────────────────────────────────────────────────────────────────

describe("a 12-page PDF statement", () => {
  it("is read once under the assistant gate, proves, and imports 148 rows", async () => {
    const read = await readPdf();
    expect(ai.calls[0]).toEqual({ gate: "assistant", spends: true });
    expect(modelCalls()).toHaveLength(1);
    const sent = modelCalls()[0];
    expect(sent.messages[0].content[0]).toMatchObject({ type: "document", source: { type: "base64", media_type: "application/pdf", data: PDF.toString("base64") } });
    expect(sent).toMatchObject({ toolChoice: "any", tools: [{ name: "bank_statement" }] });
    expect(ai.charged).toEqual([expect.objectContaining({ orgId: ORG, feature: "ocr" })]);

    expect(read).toMatchObject({ state: "ready", format: "pdf", rowCount: 148, create: 148, opening: 43210.99, closing: 237868.22, proof: { addsUp: true, gap: 0 }, doubt: [], credits: 42 });
    expect(read.pdf.rows).toHaveLength(148);
    expect(new Set(read.pdf.rows.map((r: any) => r.page)).size).toBe(12);
    // The statement's last four (…9012) match the account's mask: no warning.
    expect(read.warnings).toEqual([]);
    expect(state.db.bank_transactions).toHaveLength(0);

    // The import sends back what was read; no second model call.
    const res = await importIt(read.pdf);
    expect(modelCalls()).toHaveLength(1);
    expect(res).toMatchObject({ written: 148, already: false, import: { format: "pdf", state: "imported", rowCount: 148, addsUp: true, periodStart: "2025-01-01", periodEnd: "2025-12-31" } });
    expect(uploaded().every((r) => r.external_id.startsWith(`upload:${res.import.id}:`))).toBe(true);
    // The original PDF is filed under Financial reports, like a CSV or OFX.
    expect(state.db.hoa_financial_reports!.find((r) => r.id === res.import.report)).toMatchObject({ report_type: "bank_statement", audience: "board", status: "draft", file: res.import.file });
  });

  it("names the rows in doubt where the running balance jumps; corrected, it imports", async () => {
    const reply = twelvePages();
    reply.rows[60]!.amount += 100; // one amount misread
    reply.rows.splice(100, 1); // one row missed
    ai.reply = reply;
    const read = await readPdf();
    expect(read.state).toBe("does_not_add_up");
    expect(read.doubt.map((d: any) => d.line)).toEqual([61, 101]);
    expect(read.doubt[0]).toMatchObject({ date: reply.rows[60]!.date, amount: -100 });

    // The fix screen: the board corrects the amount and adds the missing row back.
    const fixed = structuredClone(read.pdf);
    fixed.rows[60].amount -= 100;
    const missed = twelvePages().rows[100]!;
    fixed.rows.splice(100, 0, { date: missed.date, description: "TYPED BY THE TREASURER REF 55512345", amount: missed.amount, balance: missed.balance, page: missed.page });
    const again = await preview(fixed);
    expect(again).toMatchObject({ state: "ready", proof: { addsUp: true }, doubt: [] });
    expect((await importIt(fixed)).written).toBe(148);
    expect(uploaded().some((r) => r.name === "TYPED BY THE TREASURER")).toBe(true);
    expect(modelCalls()).toHaveLength(1);
  });
});

describe("the proof gate: an unproved PDF never imports", () => {
  it("refuses the import of a statement that does not add up, and writes nothing", async () => {
    const reply = twelvePages();
    reply.rows[10]!.amount = 0.01;
    ai.reply = reply;
    const read = await readPdf();
    const r = await refused(importIt(read.pdf));
    expect(r).toMatchObject({ status: 422, reason: "does_not_add_up", data: { preview: { doubt: [{ line: 11 }] } } });
    expect(uploaded()).toHaveLength(0);
    expect(state.db.bank_statement_imports).toHaveLength(0);
  });

  it("refuses a PDF sent without its rows: it is never parsed or imported unread", async () => {
    expect((await refused(call("import", { clientKey: crypto.randomUUID() }))).reason).toBe("needs_reading");
    expect((await call("preview", {})).state).toBe("needs_reading");
    expect(uploaded()).toHaveLength(0);
  });

  it("refuses rows that cannot be read", async () => {
    const reply = twelvePages();
    reply.rows[3]!.date = "sometime";
    ai.reply = reply;
    const read = await readPdf();
    expect(read).toMatchObject({ state: "unreadable", problems: [{ line: 4, reason: "bad_date" }] });
    expect((await refused(importIt(read.pdf))).reason).toBe("unreadable");
  });
});

describe("stripping: no account or reference number survives", () => {
  it("not in the answer, the rows, the import, the report or the AI history", async () => {
    const read = await readPdf();
    await importIt(read.pdf);
    const kept = JSON.stringify({
      read,
      rows: state.db.bank_transactions,
      imports: state.db.bank_statement_imports,
      reports: state.db.hoa_financial_reports,
      activity: ai.activity,
    });
    for (const s of SECRETS) expect(kept).not.toContain(s);
    // No run of five digits in any description, answered or stored.
    for (const name of [...read.pdf.rows.map((r: any) => r.description), ...uploaded().map((r) => r.name)]) expect(String(name)).not.toMatch(/\d(?:[ -]?\d){4}/);
  });

  it("a description a person types on the fix screen is stripped too", async () => {
    const read = await readPdf();
    const typed = structuredClone(read.pdf);
    typed.rows[0].description = "OPENING DEPOSIT ACCT 123456789012";
    const p = await preview(typed);
    expect(JSON.stringify(p)).not.toContain("123456789012");
    await importIt(typed);
    expect(JSON.stringify(state.db.bank_transactions)).not.toContain("123456789012");
  });

  it("a last four that differs from the mask is a warning, and is not answered", async () => {
    ai.reply = { ...twelvePages(), account_last4: "5555" };
    const read = await readPdf();
    expect(read.warnings).toEqual(["mask_differs"]);
    expect(JSON.stringify(read)).not.toContain("5555");
  });
});

describe("gates and limits", () => {
  it("the assistant switched off, or the person opted out: refused before the model is called", async () => {
    for (const why of ["feature_off", "not_in_audience", "denied"]) {
      ai.gate = { statusCode: 403, why };
      expect(await refused(readPdf())).toMatchObject({ status: 403, data: { why } });
    }
    expect(modelCalls()).toHaveLength(0);
  });

  it("the monthly cap reached: refused, no call", async () => {
    ai.gate = { statusCode: 402, why: "member_cap" };
    expect((await refused(readPdf())).status).toBe(402);
    expect(modelCalls()).toHaveLength(0);
  });

  it("no AI credits left: 402, no call", async () => {
    ai.balance = 0;
    expect(await refused(readPdf())).toMatchObject({ status: 402, reason: "insufficient_credits" });
    expect(modelCalls()).toHaveLength(0);
  });

  it("an owner cannot upload: refused before the AI gate", async () => {
    state.who = WHO.owner;
    expect((await refused(readPdf())).status).toBe(403);
    expect(ai.calls).toHaveLength(0);
  });

  it("not a PDF: refused, no call", async () => {
    expect((await refused(call("read", { file: Buffer.from("Date,Amount\n") }))).reason).toBe("not_pdf");
    expect(ai.calls).toHaveLength(0);
  });

  it("a reading cut off part way keeps nothing", async () => {
    ai.stopReason = "max_tokens";
    expect((await refused(readPdf())).reason).toBe("pdf_too_long");
    ai.stopReason = "tool_use";
    ai.reply = null;
    expect((await refused(readPdf())).reason).toBe("pdf_unreadable");
  });
});

// ── Many months in one drop (PB.10) ─────────────────────────────────────────

describe("a batch of monthly PDFs", () => {
  /** Month `m` of 2025: a deposit of $100 and a fee of $25, so it opens at 1000 + 75 (m − 1). */
  const monthReply = (m: number) => {
    const open = 1000 + 75 * (m - 1);
    const mm = String(m).padStart(2, "0");
    return {
      period_start: `2025-${mm}-01`,
      period_end: `2025-${mm}-28`,
      opening_balance: open,
      closing_balance: open + 75,
      rows: [
        { date: `2025-${mm}-03`, description: "ZELLE FROM PAT LEE", amount: 100, balance: open + 100, page: 1 },
        { date: `2025-${mm}-20`, description: "SERVICE FEE", amount: -25, balance: open + 75, page: 1 },
      ],
    };
  };
  const pdfOf = (month: number, name = `2025${String(month).padStart(2, "0")}28-statements-9012.pdf`, copy = "") => {
    const bytes = Buffer.from(`%PDF-1.7\nmonth=${month}${copy}\n`);
    return { name, size: bytes.length, bytes };
  };
  type Pdf = ReturnType<typeof pdfOf>;

  let replies: Map<number, any>;
  beforeEach(() => {
    replies = new Map();
    ai.replyFor = (pdf) => {
      const m = Number(/month=(\d+)/.exec(pdf)![1]);
      return replies.get(m) ?? monthReply(m);
    };
  });

  let stop = () => false;
  const deps: BatchDeps<Pdf, any> = {
    read: (i) => call("read", { file: i.file.bytes, filename: i.name }),
    importIt: (i) => call("import", { file: i.file.bytes, filename: i.name, pdfStatement: i.reading.pdf, clientKey: i.clientKey }),
    stopped: () => stop(),
    explain: (e: any) => e.statusMessage,
  };
  beforeEach(() => {
    stop = () => false;
  });
  const items = (...files: Pdf[]) => batchItems<Pdf, any>(files, () => crypto.randomUUID());
  const statuses = (list: ReturnType<typeof items>) => list.map((i) => i.status);
  const imports = () => state.db.bank_statement_imports!.filter((i) => i.state === "imported");
  /** The filed statements, as GET past-books/accounts answers them. */
  const filed = async () => ((await h.accounts!({ __query: { orgId: ORG } } as any)) as any).accounts[0].imports;

  it("three months in one drop are read and imported oldest first, each read charged once", async () => {
    const list = items(pdfOf(3), pdfOf(1), pdfOf(2));
    expect(await runBatch(list, deps)).toBe("");
    expect(statuses(list)).toEqual(["imported", "imported", "imported"]);
    expect(imports().map((i) => i.period_start)).toEqual(["2025-01-01", "2025-02-01", "2025-03-01"]);
    expect(uploaded()).toHaveLength(6);
    expect(modelCalls()).toHaveLength(3);
    expect(ai.charged).toHaveLength(3);
    expect(balanceGaps(list.map((i) => i.span!), await filed())).toEqual([]);
  });

  it("a month given twice adds nothing; the same file twice is not even read", async () => {
    const list = items(pdfOf(1), pdfOf(1, "january-again.pdf", " copy"), pdfOf(1, "jan (1).pdf"));
    await markTwins(list, async (f) => new Uint8Array(f.bytes).buffer as ArrayBuffer);
    await runBatch(list, deps);
    expect(list.filter((i) => i.status === "imported")).toHaveLength(1);
    expect(list.filter((i) => i.status === "already")).toHaveLength(2);
    expect(uploaded()).toHaveLength(2);
    expect(imports()).toHaveLength(1);
    expect(modelCalls()).toHaveLength(2);
  });

  it("a month that does not add up stops only that month", async () => {
    const reply = monthReply(2);
    reply.rows[0]!.amount = 90;
    replies.set(2, reply);
    const list = items(pdfOf(1), pdfOf(2), pdfOf(3));
    await runBatch(list, deps);
    expect(statuses(list)).toEqual(["imported", "fix", "imported"]);
    expect(list[1]).toMatchObject({ note: "It does not add up.", reading: { state: "does_not_add_up", doubt: [{ line: 1 }] } });
    expect(uploaded()).toHaveLength(4);
  });

  it("a missing month is named by the balances", async () => {
    const list = items(pdfOf(1), pdfOf(3));
    await runBatch(list, deps);
    expect(statuses(list)).toEqual(["imported", "imported"]);
    expect(balanceGaps(list.map((i) => i.span!), await filed())).toEqual([
      { periodStart: "2025-03-01", opening: 1150, previousEnd: "2025-01-28", previousClosing: 1075 },
    ]);
    // Dropped later on its own, the missing month closes the chain.
    const after = items(pdfOf(2));
    await runBatch(after, deps);
    expect(balanceGaps(after.map((i) => i.span!), await filed())).toEqual([]);
  });

  it("stopped and resumed, it reads nothing twice", async () => {
    const list = items(pdfOf(1), pdfOf(2), pdfOf(3));
    stop = () => ai.charged.length >= 1;
    await runBatch(list, deps);
    expect(statuses(list)).toEqual(["imported", "not_read", "not_read"]);
    expect(modelCalls()).toHaveLength(1);
    stop = () => false;
    await runBatch(list, deps);
    expect(statuses(list)).toEqual(["imported", "imported", "imported"]);
    expect(modelCalls()).toHaveLength(3);
    expect(ai.charged).toHaveLength(3);
  });

  it("dropped again after the page was closed, a filed statement is not read", async () => {
    await runBatch(items(pdfOf(1), pdfOf(2)), deps);
    ai.calls.length = 0;
    const again = items(pdfOf(1), pdfOf(2), pdfOf(3));
    markFiled(again, await filed());
    await runBatch(again, deps);
    expect(statuses(again)).toEqual(["already", "already", "imported"]);
    expect(modelCalls()).toHaveLength(1);
  });

  it("running out of credits stops the batch and leaves the rest unread", async () => {
    const list = items(pdfOf(1), pdfOf(2), pdfOf(3));
    const spend = deps.read;
    const why = await runBatch(list, {
      ...deps,
      read: async (i) => {
        const r = await spend(i);
        ai.balance = 0;
        return r;
      },
    });
    expect(why).toContain("credits are used up");
    expect(statuses(list)).toEqual(["imported", "not_read", "not_read"]);
    expect(modelCalls()).toHaveLength(1);
  });
});
