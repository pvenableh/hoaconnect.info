// renderMoneyPdf on the community's letterhead (docs/plan-branded-documents.md
// §4, BD.2): page one carries the letterhead, later pages the running head,
// every page the branded footer, numbered per document.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentBrand } from "#core/shared/documents/letterhead";
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";
import { payBlockFor, renderMoneyPdf } from "#core/server/utils/money-pdf";

const spy = vi.hoisted(() => ({ heads: [] as any[], running: [] as any[], feet: [] as any[] }));
vi.mock("#core/shared/documents/letterhead", async (orig) => {
  const real = await orig<any>();
  return {
    ...real,
    drawLetterhead: (pdf: any, brand: any, opts: any) => (spy.heads.push({ brand, ...opts }), real.drawLetterhead(pdf, brand, opts)),
    drawRunningHead: (pdf: any, brand: any, kind: any) => (spy.running.push(kind), real.drawRunningHead(pdf, brand, kind)),
    drawFooter: (pdf: any, brand: any, kind: any, page: number, pages: number, opts: any) => (spy.feet.push({ kind, page, pages, ...opts }), real.drawFooter(pdf, brand, kind, page, pages, opts)),
  };
});

const brand: DocumentBrand = { name: "Oak Court", legalName: null, addressLines: ["1 Oak St"], accent: "#c9a227", logo: null, icon: null, contactLine: null };
const doc = (rows: number, over: Partial<MoneyPdfDoc> = {}): MoneyPdfDoc => ({
  kind: "Statement",
  showAddress: true,
  title: "Statement",
  subtitle: "Unit 4B",
  kpis: [],
  tables: [{ title: "Activity", head: ["Line"], body: Array.from({ length: rows }, (_, i) => [String(i)]), numeric: [], emptyText: "None." }],
  footer: "",
  filename: "s.pdf",
  ...over,
});

beforeEach(() => {
  spy.heads = [];
  spy.running = [];
  spy.feet = [];
});

describe("renderMoneyPdf", () => {
  it("draws a letterhead per document, the running head after it, and numbers each on its own", async () => {
    await renderMoneyPdf([doc(60), doc(1)], brand);
    expect(spy.heads.map((h) => [h.kind, h.showAddress])).toEqual([["STATEMENT", true], ["STATEMENT", true]]);
    expect(spy.running).toEqual(["Statement"]);
    expect(spy.feet.map((f) => [f.page, f.pages, f.platformLine])).toEqual([[1, 2, true], [2, 2, true], [1, 1, true]]);
  });

  it("moves the kind under the rule beside a pay block, and when it is wide", async () => {
    const payBlock = payBlockFor({ url: "https://app.test/pay/x", shortUrl: "https://app.test/p/AB", code: "AB", expiresAt: "2027-02-10T00:00:00Z" });
    await renderMoneyPdf([doc(1, { payBlock }), doc(1, { kind: "Year-End Statement" })], brand);
    expect(spy.heads.map((h) => h.kind)).toEqual([null, null]);
  });

  it("names a community that has no name, and leaves the address off when not asked", async () => {
    await renderMoneyPdf(doc(1, { showAddress: false }), { ...brand, name: "" });
    expect(spy.heads[0]).toMatchObject({ showAddress: false, brand: { name: "Community" } });
  });
});
