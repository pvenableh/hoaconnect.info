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
import { textPdf } from "./__fixtures__/text-pdf";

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

let storageFull = false;
const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};

const parts = (form: Record<string, unknown>) =>
  Object.entries(form).filter(([name]) => name !== "filename").map(([name, v]) =>
    name === "file" ? { name, filename: (form.filename as string | undefined) ?? "statement.pdf", data: v as Buffer } : { name, data: Buffer.from(typeof v === "string" ? v : JSON.stringify(v)) });
const call = (handler: string, form: Record<string, unknown>) => h[handler]!({ __parts: parts({ orgId: ORG, accountId: "old", file: PDF, ...form }) } as any);
/** read-pdf takes no account: the community and the file. */
const readOnly = (form: Record<string, unknown> = {}) => h.read!({ __parts: parts({ orgId: ORG, file: PDF, ...form }) } as any);
const readPdf = () => readOnly();
/** Read, then the free check against the account. */
const readAndCheck = async () => {
  const read = await readPdf();
  return { ...(await preview(read.pdf)), pdf: read.pdf };
};
const preview = (pdfStatement: unknown) => call("preview", { pdfStatement });
const importIt = (pdfStatement: unknown) => call("import", { pdfStatement, clientKey: crypto.randomUUID() });
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, data: e.data, message: e.statusMessage }));
const uploaded = () => state.db.bank_transactions!.filter((r) => r.source === "upload");

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: { "records/financial-reports": "folder-reports" } }));
  vi.stubGlobal("enforceStorageLimit", async () => {
    if (storageFull) throw Object.assign(new Error("full"), { statusCode: 413, data: { code: "storage_full" } });
  });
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
  storageFull = false;
  Object.assign(ai, { balance: 5000, calls: [], charged: [], activity: [], reply: twelvePages(), replyFor: null, stopReason: "tool_use", gate: null });
});

const modelCalls = () => ai.calls.filter((c) => c.messages);

// ── Tests ───────────────────────────────────────────────────────────────────

describe("a 12-page PDF statement", () => {
  it("is read once under the assistant gate, proves, and imports 148 rows", async () => {
    const answer = await readPdf();
    expect(Object.keys(answer).sort()).toEqual(["credits", "last4", "pdf"]);
    expect(answer).toMatchObject({ last4: "9012", credits: 42 });
    const read = { ...(await preview(answer.pdf)), pdf: answer.pdf };
    expect(ai.calls[0]).toEqual({ gate: "assistant", spends: true });
    expect(modelCalls()).toHaveLength(1);
    const sent = modelCalls()[0];
    expect(sent.messages[0].content[0]).toMatchObject({ type: "document", source: { type: "base64", media_type: "application/pdf", data: PDF.toString("base64") } });
    expect(sent).toMatchObject({ toolChoice: "any", tools: [{ name: "bank_statement" }] });
    expect(ai.charged).toEqual([expect.objectContaining({ orgId: ORG, feature: "ocr" })]);

    expect(read).toMatchObject({ state: "ready", format: "pdf", rowCount: 148, create: 148, opening: 43210.99, closing: 237868.22, proof: { addsUp: true, gap: 0 }, doubt: [] });
    expect(read.pdf.rows).toHaveLength(148);
    expect(new Set(read.pdf.rows.map((r: any) => r.page)).size).toBe(12);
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
    const read = await readAndCheck();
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

describe("a statement with a table of daily balances and none beside its rows", () => {
  it("names the day a missed row is on; with the row added, it imports", async () => {
    const reply: any = twelvePages();
    const table = new Map(reply.rows.map((r: any) => [r.date, r.balance]));
    reply.daily_balances = [...table].map(([date, balance]) => ({ date, balance }));
    reply.rows = reply.rows.map((r: any) => ({ ...r, balance: null }));
    const missed = reply.rows.splice(100, 1)[0];
    ai.reply = reply;
    const read = await readAndCheck();
    expect(read).toMatchObject({ state: "does_not_add_up", doubt: [] });
    expect(read.doubtDays).toEqual([expect.objectContaining({ date: missed.date, amount: missed.amount })]);

    const fixed = structuredClone(read.pdf);
    fixed.rows.splice(100, 0, { ...missed, description: "ADDED" });
    expect(await preview(fixed)).toMatchObject({ state: "ready", doubtDays: [] });
  });
});

describe("the proof gate: an unproved PDF never imports", () => {
  it("refuses the import of a statement that does not add up, and writes nothing", async () => {
    const reply = twelvePages();
    reply.rows[10]!.amount = 0.01;
    ai.reply = reply;
    const read = await readAndCheck();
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
    const read = await readAndCheck();
    expect(read).toMatchObject({ state: "unreadable", problems: [{ line: 4, reason: "bad_date" }] });
    expect((await refused(importIt(read.pdf))).reason).toBe("unreadable");
  });
});

describe("stripping: no account or reference number survives", () => {
  it("not in the answer, the rows, the import, the report or the AI history", async () => {
    const read = await readAndCheck();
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

  it("answers only the last four digits of the account number", async () => {
    const read = await readPdf();
    expect(read.last4).toBe("9012");
    expect(JSON.stringify(read)).not.toContain("123456789012");
  });
});

describe("the account ending, checked against the PDF's own text", () => {
  /** Two pages, each printing the statement's long zero-padded number, as Chase does. All made up. */
  const chase = textPdf([
    ["000000123455129", "CHECKING SUMMARY", "Transfer to account 000000987655872"],
    ["000000123455129", "DAILY ENDING BALANCE"],
  ]);
  const readAs = async (digits: string | undefined, file: Buffer = chase) => {
    ai.reply = { ...twelvePages(), account_last4: digits };
    return readOnly({ file });
  };

  it("an ending the assistant read one digit off is put right from the text", async () => {
    const answer = await readAs("9129");
    expect(answer.last4).toBe("5129");
    // No full account number is answered or kept.
    expect(JSON.stringify([answer, ai.activity])).not.toContain("123455129");
  });

  it("an ending the assistant did not give is read from the text", async () => {
    expect((await readAs(undefined)).last4).toBe("5129");
  });

  it("two endings too far apart for a misread are no ending: the person is asked", async () => {
    expect((await readAs("8373")).last4).toBeNull();
  });

  it("a PDF with no number in its text keeps what the assistant read", async () => {
    expect((await readAs("9012", PDF)).last4).toBe("9012");
    expect((await readAs("9012", textPdf([["CHECKING SUMMARY"], ["DAILY ENDING BALANCE"]]))).last4).toBe("9012");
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
    expect((await refused(readOnly({ file: Buffer.from("Date,Amount\n") }))).reason).toBe("not_pdf");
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

describe("nothing is paid for that could not be imported", () => {
  const nothingSpent = () => {
    expect(modelCalls()).toHaveLength(0);
    expect(ai.charged).toHaveLength(0);
  };

  it("books kept in QuickBooks: refused before the model is called", async () => {
    state.db.quickbooks_links = [{ id: "q", organization: ORG, mode: "quickbooks_leads", status: "live" }];
    expect(await refused(readPdf())).toMatchObject({ status: 409, reason: "quickbooks_leads" });
    nothingSpent();
  });

  it("no start date: refused before the model is called", async () => {
    state.db.hoa_organizations = state.db.hoa_organizations!.map((o) => ({ ...o, books_start_date: null }));
    expect(await refused(readPdf())).toMatchObject({ status: 409, reason: "no_start" });
    nothingSpent();
  });

  it("full storage: refused before the model is called", async () => {
    storageFull = true;
    expect(await refused(readPdf())).toMatchObject({ status: 413, data: { code: "storage_full" } });
    nothingSpent();
  });
});

const statement = (over: Record<string, unknown>) => ({ period_start: "2025-02-01", period_end: "2025-02-28", opening_balance: 5000, closing_balance: 5000, rows: [], ...over });

describe("a month with no activity", () => {
  it("is ready, writes no rows and is kept", async () => {
    ai.reply = statement({});
    const read = await readAndCheck();
    expect(read).toMatchObject({ state: "ready", rowCount: 0, toWrite: 0 });
    const res = await importIt(read.pdf);
    expect(res).toMatchObject({ written: 0, already: false, import: { state: "imported", rowCount: 0, periodEnd: "2025-02-28" } });
    expect(uploaded()).toHaveLength(0);
  });

  it("is judged against the books' start by its last day", async () => {
    ai.reply = statement({ period_start: "2025-12-31", period_end: "2026-01-30" });
    expect((await readAndCheck()).state).toBe("after_start");
  });

  it("with balances that differ is not ready", async () => {
    ai.reply = statement({ closing_balance: 5001 });
    expect((await readAndCheck()).state).toBe("unreadable");
  });
});

describe("a bank that prints the last statement's date as the first day", () => {
  // Interest is paid on the last day, which the next statement prints as its first.
  const april = statement({ period_start: "2025-03-29", period_end: "2025-04-30", opening_balance: 22756.82, closing_balance: 22768.59, rows: [{ date: "2025-04-30", description: "Interest Credit", amount: 11.77 }] });
  const may = statement({ period_start: "2025-04-30", period_end: "2025-05-31", opening_balance: 22768.59, closing_balance: 22780, rows: [{ date: "2025-05-31", description: "Interest Credit", amount: 11.41 }] });
  const read = async (reply: unknown) => {
    ai.reply = reply;
    return readAndCheck();
  };

  it("the later month adds up: the shared day's rows are the earlier statement's", async () => {
    await importIt((await read(april)).pdf);
    const next = await read(may);
    expect(next).toMatchObject({ state: "ready", toWrite: 1, alreadyHere: 0, proof: { addsUp: true, gap: 0 } });
    expect(await importIt(next.pdf)).toMatchObject({ written: 1, import: { addsUp: true, periodStart: "2025-04-30", periodEnd: "2025-05-31" } });
    expect(uploaded().map((r) => r.date)).toEqual(["2025-04-30", "2025-05-31"]);
  });

  it("in either order", async () => {
    await importIt((await read(may)).pdf);
    expect(await importIt((await read(april)).pdf)).toMatchObject({ written: 1, import: { addsUp: true } });
  });

  it("a row truly missing still does not add up", async () => {
    await importIt((await read(april)).pdf);
    expect((await read({ ...may, rows: [] })).state).not.toBe("ready");
  });
});

describe("a statement crossing New Year", () => {
  const january = statement({
    period_start: "2023-12-30", period_end: "2024-01-31", opening_balance: 110, closing_balance: 140,
    rows: [{ date: "2023-12-30", description: "B", amount: 10, balance: 120 }, { date: "2024-01-05", description: "C", amount: 20, balance: 140 }],
  });

  it("keeps its December rows when told an older statement exists, with nothing stored yet", async () => {
    ai.reply = january;
    const read = await readAndCheck();
    // Alone, the first statement's stray days are left out, and it still adds up.
    expect(read).toMatchObject({ state: "ready", toWrite: 1, stray: 1 });
    const kept = await call("preview", { pdfStatement: read.pdf, keepEarlier: "1" });
    expect(kept).toMatchObject({ state: "ready", toWrite: 2, opening: 110 });
    await call("import", { pdfStatement: read.pdf, keepEarlier: "1", clientKey: crypto.randomUUID() });
    expect(uploaded().map((r) => r.date)).toEqual(["2023-12-30", "2024-01-05"]);
  });
});

describe("closed months", () => {
  it("accounts.get names the months that take no statement", async () => {
    state.db.past_years = [
      { id: "y23", organization: ORG, year: 2023, state: "closed", source: "statements" },
      { id: "y22", organization: ORG, year: 2022, state: "open", source: "reference_ledger" },
      { id: "y24", organization: ORG, year: 2024, state: "open", source: "statements" },
    ];
    const r = (await h.accounts!({ __query: { orgId: ORG } } as any)) as any;
    expect(r.closedMonths).toHaveLength(24);
    expect(r.closedMonths).toContain("2022-01");
    expect(r.closedMonths).toContain("2023-12");
    expect(r.closedMonths).not.toContain("2024-01");
  });
});
