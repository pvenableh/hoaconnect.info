/** The shared letterhead (docs/plan-branded-documents.md §2, §3.1): real jsPDF, marks recorded. */
import { describe, it, expect } from "vitest";
import { crc32, deflateSync } from "node:zlib";
import {
  accentOnWhite,
  accentRgb,
  contrastOnWhite,
  drawFooter,
  drawLetterhead,
  drawRunningHead,
  pngSize,
  type DocumentBrand,
} from "#core/shared/documents/letterhead";
import { recordingPdf, type Mark } from "../server/__fixtures__/pdf-recorder";

/** A solid grey PNG of w × h. */
function png(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8-bit greyscale
  const raw = Buffer.alloc((w + 1) * h, 0x80);
  for (let r = 0; r < h; r++) raw[r * (w + 1)] = 0;
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))])
  );
}

const brand = (over: Partial<DocumentBrand> = {}): DocumentBrand => ({
  name: "Lenox Plaza Association",
  legalName: null,
  addressLines: ["123 Main St", "Brooklyn, NY 11201"],
  accent: "#1c5678",
  logo: null,
  icon: null,
  contactLine: null,
  ...over,
});

const draw = async (b: DocumentBrand, opts: Partial<Parameters<typeof drawLetterhead>[2]> = {}) => {
  const { pdf, marks } = await recordingPdf();
  const bottom = drawLetterhead(pdf, b, { kind: "RECEIPT", showAddress: false, top: 54, ...opts });
  return { bottom, marks };
};
const texts = (marks: Mark[]) => marks.filter((m) => m[0] === "text");
const images = (marks: Mark[]) => marks.filter((m) => m[0] === "image");
const rule = (marks: Mark[]) => marks.find((m) => m[0] === "line")!;

describe("drawLetterhead", () => {
  it("draws a wide logo within 150 wide, kept in shape, with the name beside it", async () => {
    const { marks, bottom } = await draw(brand({ logo: png(600, 100), icon: png(16, 16) }));
    expect(images(marks)).toEqual([["image", 54, 54, 150, 25]]);
    const name = texts(marks).find((m) => m[1] === "Lenox Plaza Association")!;
    expect(name[2]).toBe(54 + 150 + 12);
    // A short logo leaves the band at 26: the rule sits under it.
    expect(rule(marks)).toEqual(["line", 54, 54 + 26 + 9, 558, 54 + 26 + 9, "28,86,120", 1.75]);
    expect(bottom).toBe(54 + 26 + 9 + 20);
  });

  it("draws a tall logo 44 high at most", async () => {
    const { marks, bottom } = await draw(brand({ logo: png(40, 80) }));
    expect(images(marks)).toEqual([["image", 54, 54, 22, 44]]);
    expect(bottom).toBe(54 + 44 + 9 + 20);
  });

  it("draws the icon at 32 square when there is no logo", async () => {
    const { marks, bottom } = await draw(brand({ icon: png(64, 64) }));
    expect(images(marks)).toEqual([["image", 54, 54, 32, 32]]);
    expect(texts(marks).find((m) => m[1] === "Lenox Plaza Association")![2]).toBe(54 + 32 + 12);
    expect(bottom).toBe(54 + 32 + 9 + 20);
  });

  it("draws the name alone at the margin with neither, and the kind top right in the accent", async () => {
    const { marks } = await draw(brand());
    expect(images(marks)).toEqual([]);
    expect(texts(marks)).toEqual([
      ["text", "Lenox Plaza Association", 54, 71.5, "left", "helvetica/bold", 16, "28,86,120"],
      ["text", "RECEIPT", 558, 71, "right", "helvetica/bold", 12, "28,86,120"],
    ]);
  });

  it("leaves the kind off a letter", async () => {
    const { marks } = await draw(brand(), { kind: null });
    expect(texts(marks).map((m) => m[1])).toEqual(["Lenox Plaza Association"]);
  });

  it("keeps a long name whole in two lines, stepping down in size, with the lead in step", async () => {
    const long = "The Lenox Plaza Condominium Owners Association of Upper Manhattan";
    const { marks } = await draw(brand({ name: long, logo: png(600, 160) }));
    const name = texts(marks).filter((m) => m[5] === "helvetica/bold" && m[1] !== "RECEIPT");
    expect(name).toHaveLength(2);
    expect(name.map((m) => m[1]).join(" ")).toBe(long);
    const size = name[0]![6] as number;
    expect(size).toBeLessThan(16);
    expect(size).toBeGreaterThanOrEqual(12);
    expect((name[1]![3] as number) - (name[0]![3] as number)).toBeCloseTo((size * 19) / 16);
    expect(name.every((m) => (m[2] as number) === 54 + 150 + 12)).toBe(true);
  });

  it("ends a name too long even at 12 pt with an ellipsis on its second line", async () => {
    const endless = "The Lenox Plaza Condominium Owners Association of Upper Manhattan, the Bronx and Parts of Westchester County, Dutchess County and Beyond";
    const { marks } = await draw(brand({ name: endless, logo: png(100, 100) }));
    const name = texts(marks).filter((m) => m[5] === "helvetica/bold" && m[6] === 12 && m[1] !== "RECEIPT");
    expect(name).toHaveLength(2);
    expect(String(name[1]![1]).endsWith("...")).toBe(true);
  });

  it("puts the kind in capitals, and keeps a wide kind clear of the name and address", async () => {
    const { pdf, marks } = await recordingPdf();
    const b = brand({ name: "Lenox Plaza Condominium Owners", logo: png(600, 160), addressLines: ["1234 Martin Luther King Junior Boulevard, Building Three", "New York, NY 10027"] });
    drawLetterhead(pdf, b, { kind: "Financial Report", showAddress: true, top: 54 });
    const kind = texts(marks).find((m) => m[1] === "FINANCIAL REPORT")!;
    pdf.setFont("helvetica", "bold").setFontSize(12);
    const kindLeft = 558 - pdf.getTextWidth("FINANCIAL REPORT");
    for (const m of texts(marks).filter((t) => t !== kind)) {
      pdf.setFont(...(String(m[5]).split("/") as [string, string])).setFontSize(m[6] as number);
      expect((m[2] as number) + pdf.getTextWidth(String(m[1])), String(m[1])).toBeLessThan(kindLeft);
    }
  });

  it("puts the address under the name, muted, only when asked", async () => {
    const without = await draw(brand());
    const withAddress = await draw(brand(), { showAddress: true });
    expect(texts(without.marks).some((m) => m[1] === "123 Main St")).toBe(false);
    const address = texts(withAddress.marks).filter((m) => m[6] === 9);
    expect(address.map((m) => m[1])).toEqual(["123 Main St", "Brooklyn, NY 11201"]);
    expect(address.every((m) => m[7] === "90,98,112")).toBe(true);
    const name = texts(withAddress.marks).find((m) => m[1] === "Lenox Plaza Association")!;
    expect(address[0]![3] as number).toBeGreaterThan(name[3] as number);
    // The band grows to hold the address, and still ends well above the envelope window (144 pt).
    expect(withAddress.bottom).toBeGreaterThan(without.bottom);
    expect(rule(withAddress.marks)[2] as number).toBeLessThan(144);
  });

  it("darkens a pale accent until it reads on white, everywhere it is drawn", async () => {
    const { marks } = await draw(brand({ accent: "#f2d16b" }));
    const pale = accentRgb("#f2d16b");
    expect(contrastOnWhite(pale)).toBeLessThan(4.5);
    const used = accentOnWhite(pale);
    expect(contrastOnWhite(used)).toBeGreaterThanOrEqual(4.5);
    expect(texts(marks).every((m) => m[7] === used.join(","))).toBe(true);
    expect(rule(marks)[5]).toBe(used.join(","));
  });

  it("draws nothing dry and returns the same bottom", async () => {
    const b = brand({ logo: png(300, 100) });
    const wet = await draw(b, { showAddress: true });
    const dry = await draw(b, { showAddress: true, dry: true });
    expect(dry.marks).toEqual([]);
    expect(dry.bottom).toBe(wet.bottom);
  });

  it("reads a PNG's own size, and refuses what is not one", () => {
    expect(pngSize(png(7, 3))).toEqual({ w: 7, h: 3 });
    expect(pngSize(new Uint8Array(30))).toBeNull();
  });
});

describe("drawRunningHead and drawFooter", () => {
  it("name and kind in the running head, a pale rule under it; content starts at 76", async () => {
    const { pdf, marks } = await recordingPdf();
    expect(drawRunningHead(pdf, brand(), "Receipt")).toBe(76);
    expect(marks[0]).toEqual(["text", "Lenox Plaza Association · Receipt", 54, 42, "left", "helvetica/normal", 8.5, "90,98,112"]);
    expect(marks[1]![0]).toBe("line");
  });

  it("name and kind on the left of the footer, the page count on the right", async () => {
    const { pdf, marks } = await recordingPdf();
    drawFooter(pdf, brand(), "Statement", 2, 3);
    expect(texts(marks).map((m) => [m[1], m[2], m[3], m[4]])).toEqual([
      ["Lenox Plaza Association · Statement", 54, 762, "left"],
      ["Page 2 of 3", 558, 762, "right"],
    ]);
  });
});
