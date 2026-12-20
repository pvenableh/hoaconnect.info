// renderMoneyPdf on the community's letterhead (docs/plan-branded-documents.md
// §4, BD.2): page one carries the letterhead, later pages the running head,
// every page the branded footer, numbered per document.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentBrand } from "#core/shared/documents/letterhead";
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";
import { payBlockFor, renderMoneyPdf } from "#core/server/utils/money-pdf";
import { drawMoneyDoc } from "#core/shared/documents/money-doc";
import { recordingPdf } from "./__fixtures__/pdf-recorder";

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

  it("keeps the kind top right when the name still fits beside it, and moves it under the rule beside a pay block", async () => {
    const payBlock = payBlockFor({ url: "https://app.test/pay/x", shortUrl: "https://app.test/p/AB", code: "AB", expiresAt: "2027-02-10T00:00:00Z" });
    await renderMoneyPdf([doc(1, { payBlock }), doc(1, { kind: "Year-End Statement" }), doc(1, { kind: "Financial Report" }), doc(1, { kind: "Statement of Account and Assessments Due" })], brand);
    expect(spy.heads.map((h) => h.kind)).toEqual([null, "YEAR-END STATEMENT", "FINANCIAL REPORT", "STATEMENT OF ACCOUNT AND ASSESSMENTS DUE"]);
  });

  it("moves a kind under the rule when beside it the community's long name would be cut short", async () => {
    // A 150 × 40 logo leaves the name 232 pt; "YEAR-END STATEMENT" would narrow it until the name ends in "...".
    const { crc32, deflateSync } = await import("node:zlib");
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(body) >>> 0);
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(15, 0);
    ihdr.writeUInt32BE(4, 4);
    ihdr.set([8, 0, 0, 0, 0], 8);
    const logo = new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.alloc(16 * 4))), chunk("IEND", Buffer.alloc(0))]));
    const long = { ...brand, logo, name: "The Lenox Plaza Condominium Owners Association of Upper Manhattan" };
    await renderMoneyPdf([doc(1, { kind: "Year-End Statement" }), doc(1, { kind: "Receipt" })], long);
    expect(spy.heads.map((h) => h.kind)).toEqual([null, "RECEIPT"]);
  });

  const drawn = async (over: Partial<MoneyPdfDoc>) => {
    const { pdf, marks } = await recordingPdf();
    const { autoTable } = await import("jspdf-autotable");
    drawMoneyDoc(pdf, autoTable, doc(1, over), brand);
    return marks.filter((m) => m[0] === "text");
  };

  it("leaves the kind out under the rule when the title already says it", async () => {
    const payBlock = payBlockFor({ url: "https://app.test/pay/x", shortUrl: "https://app.test/p/AB", code: "AB", expiresAt: "2027-02-10T00:00:00Z" });
    expect((await drawn({ payBlock, title: "Statement" })).some((m) => m[1] === "STATEMENT" || (m[1] as string[])[0] === "STATEMENT")).toBe(false);
    expect((await drawn({ payBlock, title: "Unit 4B account" })).some((m) => (m[1] as string[])[0] === "STATEMENT")).toBe(true);
  });

  it("leaves no gap where an empty subtitle would be", async () => {
    const rule = async (subtitle: string) => {
      const { pdf, marks } = await recordingPdf();
      const { autoTable } = await import("jspdf-autotable");
      drawMoneyDoc(pdf, autoTable, doc(1, { subtitle, kind: "Receipt" }), brand);
      const title = marks.find((m) => m[0] === "text" && (m[1] as string[])[0] === "Statement")!;
      const line = marks.filter((m) => m[0] === "line")[1]!; // the letterhead's rule, then the one under the heading
      return (line[2] as number) - (title[3] as number);
    };
    expect(await rule("")).toBe(23); // the title's own line and its 2 pt gap
    expect(await rule("Unit 4B")).toBe(23 + 21);
  });

  it("names a community that has no name, and leaves the address off when not asked", async () => {
    await renderMoneyPdf(doc(1, { showAddress: false }), { ...brand, name: "" });
    expect(spy.heads[0]).toMatchObject({ showAddress: false, brand: { name: "Community" } });
  });
});
