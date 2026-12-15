/**
 * Ask the HOA over financial reports — the audience boundary.
 *
 * Pins two promises: a published report is cited by title and period, and a
 * board-only report never reaches an owner (in the query, and again on the rows).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("unpdf", () => ({
  getDocumentProxy: async () => ({}),
  extractText: async () => ({ text: "Operating revenue 120,000. Reserve contribution 30,000." }),
}));

let embedCalls: string[][];
vi.mock("#core/server/utils/voyage", async (importOriginal) => {
  const real = await importOriginal<typeof import("#core/server/utils/voyage")>();
  return {
    ...real,
    isRagConfigured: () => true,
    embed: async (texts: string[]) => {
      embedCalls.push(texts);
      return { vectors: texts.map(() => [1, 0]), tokens: 5 };
    },
  };
});

import { ingestItem, reportPeriodLabel, resetRagAudienceFieldMemo } from "#core/server/utils/rag-ingest";
import { retrieveRagContext, resetRagAudienceMemo } from "#core/server/utils/rag-retrieve";

type Call = { url: string; method: string; body: any };
let calls: Call[];
let reportRow: any;
let chunkRows: any[];
/** The reports as they stand now, for the check at answer time. */
let reportsNow: any[];
let reportsRead: "ok" | "refused" | "down";

function json(data: unknown) {
  return new Response(JSON.stringify({ data }), { status: 200 });
}

beforeEach(() => {
  process.env.DIRECTUS_URL = "http://directus.test";
  process.env.DIRECTUS_STATIC_TOKEN = "t";
  embedCalls = [];
  calls = [];
  reportRow = {
    title: "2026 Budget",
    report_type: "budget",
    period_start: "2026-01-01",
    period_end: "2026-12-31",
    status: "published",
    audience: "owners",
    organization: "org-1",
    file: { id: "file-1", type: "application/pdf" },
  };
  chunkRows = [];
  reportsNow = [{ id: "rep-1", status: "published", audience: "owners" }];
  reportsRead = "ok";
  globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url.includes("/items/hoa_financial_reports/")) return json(reportRow);
    if (url.includes("/items/hoa_financial_reports?")) {
      if (reportsRead === "down") throw new Error("socket hang up");
      if (reportsRead === "refused") return new Response("{}", { status: 503 });
      return json(reportsNow);
    }
    if (url.includes("/assets/")) return new Response(new ArrayBuffer(4), { status: 200 });
    if (url.includes("/items/ai_doc_chunks") && method === "GET") {
      // Emulate Directus: honour the audience filter when present.
      const filter = JSON.parse(decodeURIComponent(new URL(url).searchParams.get("filter") ?? "{}"));
      const narrowed = JSON.stringify(filter).includes("audience");
      const rows = chunkRows.filter((r) => !narrowed || r.audience == null || r.audience === "owners");
      return json(rows.map((r) => ({ ...r })));
    }
    if (url.includes("/items/hoa_organizations/")) return json({ is_free_account: false });
    return json([]);
  }) as any;
  (globalThis as any).chargeForEmbedding = async () => {};
  resetRagAudienceMemo();
  resetRagAudienceFieldMemo();
});

describe("ingest of a financial report", () => {
  it("writes the report's audience and a title that names the period", async () => {
    reportRow.audience = "board";
    const r = await ingestItem("hoa_financial_reports", "rep-1");
    expect(r.status).toBe("indexed");
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/items/ai_doc_chunks"))!;
    expect(post.body[0].audience).toBe("board");
    expect(post.body[0].source_collection).toBe("hoa_financial_reports");
    expect(post.body[0].source_title).toBe("2026 Budget (Jan 2026 – Dec 2026)");
    expect(post.body[0].chunk_text).toContain("Reserve contribution");
  });

  it("does not write audience for documents (the column may not exist yet)", async () => {
    reportRow = undefined;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init: any = {}) => {
      const url = String(input);
      if (url.includes("/items/hoa_documents/"))
        return json({ title: "Rules", status: "published", organization: "org-1", file: { id: "f", type: "application/pdf" } });
      return (origFetch as any)(input, init);
    }) as any;
    await ingestItem("hoa_documents", "doc-1");
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/items/ai_doc_chunks"))!;
    expect("audience" in post.body[0]).toBe(false);
  });

  it("indexes no board report while ai_doc_chunks.audience does not exist", async () => {
    reportRow.audience = "board";
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init: any = {}) => {
      if (String(input).includes("/fields/ai_doc_chunks/audience")) return new Response("{}", { status: 404 });
      return (origFetch as any)(input, init);
    }) as any;
    const r = await ingestItem("hoa_financial_reports", "rep-board-early");
    expect(r.status).toBe("skipped");
    expect(calls.some((c) => c.method === "POST" && c.url.includes("/items/ai_doc_chunks"))).toBe(false);
  });

  it("drops the chunks of a withdrawn report", async () => {
    reportRow.status = "withdrawn";
    const r = await ingestItem("hoa_financial_reports", "rep-1");
    expect(r.status).toBe("removed");
    expect(calls.some((c) => c.method === "POST" && c.url.includes("/items/ai_doc_chunks"))).toBe(false);
  });

  it("labels periods", () => {
    expect(reportPeriodLabel("2026-01-01", "2026-12-31")).toBe("Jan 2026 – Dec 2026");
    expect(reportPeriodLabel(null, "2026-06-30")).toBe("as of Jun 30, 2026");
  });
});

describe("retrieval by tier", () => {
  const ownersReport = { source_collection: "hoa_financial_reports", source_id: "rep-1", source_title: "2026 Budget (Jan 2026 – Dec 2026)", section: null, chunk_text: "Dues are $300.", embedding: [1, 0], audience: "owners" };
  const boardReport = { source_collection: "hoa_financial_reports", source_id: "rep-2", source_title: "Draft Reserve Study (as of Jun 30, 2026)", section: null, chunk_text: "Board-only shortfall.", embedding: [1, 0], audience: "board" };
  const oldDoc = { source_collection: "hoa_governance", source_id: "gov-1", source_title: "Bylaws", section: "4.2", chunk_text: "Quorum is 10%.", embedding: [1, 0] };

  it("an owner's answer cites the published report by title and period", async () => {
    chunkRows = [ownersReport];
    const r = await retrieveRagContext("org-1", "what are the dues?", "u1", ["owners"]);
    expect(r.block).toContain("2026 Budget (Jan 2026 – Dec 2026)");
    expect(r.block).toContain("Dues are $300.");
  });

  it("never returns a board chunk to an owner, and asks Directus to narrow", async () => {
    chunkRows = [boardReport, ownersReport, oldDoc];
    const r = await retrieveRagContext("org-1", "reserve shortfall?", "u1", ["owners"]);
    expect(r.block).not.toContain("Board-only");
    expect(r.block).not.toContain("Draft Reserve Study");
    expect(r.block).toContain("Bylaws §4.2"); // rows with no audience read as owners
    expect(calls.find((c) => c.url.includes("ai_doc_chunks"))!.url).toContain("audience");
  });

  it("still withholds a board chunk if the query layer ever returned one", async () => {
    // A server that ignores the filter: the row-level check holds on its own.
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes("ai_doc_chunks")) return json([boardReport]);
      return json({});
    }) as any;
    const r = await retrieveRagContext("org-1", "shortfall", "u1", ["owners"]);
    expect(r.block).toBeNull();
  });

  it("defaults to owners when the caller passes no tiers", async () => {
    chunkRows = [boardReport];
    const r = await retrieveRagContext("org-1", "shortfall", "u1");
    expect(r.block).toBeNull();
  });

  it("staff and board read both tiers", async () => {
    chunkRows = [boardReport, ownersReport];
    const r = await retrieveRagContext("org-1", "reserve shortfall?", "u1", ["owners", "board"]);
    expect(r.block).toContain("Board-only shortfall.");
    expect(r.block).toContain("Dues are $300.");
  });

  it("no tiers, no answer", async () => {
    chunkRows = [ownersReport];
    expect((await retrieveRagContext("org-1", "dues", "u1", [])).block).toBeNull();
  });

  it("before the audience field exists, owners keep documents and lose every report chunk", async () => {
    const seen: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes("ai_doc_chunks")) {
        seen.push(url);
        const filter = decodeURIComponent(new URL(url).searchParams.get("filter") ?? "");
        if (filter.includes("audience")) return new Response(JSON.stringify({ errors: [{ message: "no field" }] }), { status: 403 });
        expect(filter).toContain("hoa_financial_reports");
        return json([oldDoc]);
      }
      return json({});
    }) as any;
    const r = await retrieveRagContext("org-1", "quorum?", "u1", ["owners"]);
    expect(r.block).toContain("Bylaws §4.2");
    expect(seen).toHaveLength(2);
    // Remembered: the next owner question makes one read, straight to the fallback.
    await retrieveRagContext("org-1", "quorum?", "u1", ["owners"]);
    expect(seen).toHaveLength(3);
    expect(decodeURIComponent(seen[2]!)).not.toContain('"audience"');
  });

  // A report closed to owners whose re-index failed: its chunks still say "owners".
  const reportReads = () => calls.filter((c) => c.url.includes("/items/hoa_financial_reports?"));

  it("a failed re-index leaves the owners' chunks, and an owner still gets none of them", async () => {
    chunkRows = [ownersReport, oldDoc];
    reportRow.audience = "board";
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init: any = {}) => {
      if (String(input).includes("/items/hoa_financial_reports/")) throw new Error("socket hang up");
      return (origFetch as any)(input, init);
    }) as any;
    expect((await ingestItem("hoa_financial_reports", "rep-1")).status).toBe("skipped");
    reportsNow = [{ id: "rep-1", status: "published", audience: "board" }];
    const r = await retrieveRagContext("org-1", "what are the dues?", "u1", ["owners"]);
    expect(r.block).not.toContain("Dues are $300.");
    expect(r.block).not.toContain("2026 Budget");
    expect(r.block).toContain("Quorum is 10%.");
  });

  it.each([
    ["withdrawn", [{ id: "rep-1", status: "withdrawn", audience: "owners" }]],
    ["a draft", [{ id: "rep-1", status: "draft", audience: "owners" }]],
    ["deleted", []],
    ["of an audience this code does not know", [{ id: "rep-1", status: "published", audience: "committee" }]],
  ])("an owner gets no passage of a report that is %s now", async (_what, now) => {
    chunkRows = [ownersReport];
    reportsNow = now;
    expect(await retrieveRagContext("org-1", "dues?", "u1", ["owners"])).toEqual({ block: null, topScore: 0 });
  });

  it.each(["refused", "down"] as const)("leaves reports out, and keeps the rest, when that check is %s", async (how) => {
    chunkRows = [ownersReport, oldDoc];
    reportsRead = how;
    const r = await retrieveRagContext("org-1", "dues?", "u1", ["owners"]);
    expect(r.block).not.toContain("Dues are $300.");
    expect(r.block).toContain("Quorum is 10%.");
  });

  it("a closed report does not crowd out what an owner may read", async () => {
    chunkRows = [...Array.from({ length: 12 }, () => ({ ...ownersReport })), oldDoc];
    reportsNow = [{ id: "rep-1", status: "published", audience: "board" }];
    expect((await retrieveRagContext("org-1", "quorum?", "u1", ["owners"])).block).toContain("Quorum is 10%.");
  });

  it("asks once, for this community's reports, and only when a report matched an owner's question", async () => {
    chunkRows = [ownersReport, { ...ownersReport }, oldDoc];
    await retrieveRagContext("org-1", "dues?", "u1", ["owners"]);
    expect(reportReads()).toHaveLength(1);
    const filter = new URL(reportReads()[0]!.url).searchParams.get("filter")!;
    expect(JSON.parse(filter)).toEqual({ _and: [{ organization: { _eq: "org-1" } }, { id: { _in: ["rep-1"] } }] });
    chunkRows = [oldDoc];
    await retrieveRagContext("org-1", "quorum?", "u1", ["owners"]);
    chunkRows = [ownersReport];
    await retrieveRagContext("org-1", "dues?", "u1", ["owners", "board"]);
    expect(reportReads()).toHaveLength(1);
  });
});
