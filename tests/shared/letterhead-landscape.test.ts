// @vitest-environment node
/**
 * The letterhead helpers read the page's own size (docs/plan-branded-documents.md §3.1):
 * on a landscape letter page the rule reaches the right margin and the footer
 * sits on the page; a portrait page keeps the portrait values.
 */
import { describe, it, expect } from "vitest";
import { drawFooter, drawLetterhead, MARGIN, pageOf, type DocumentBrand } from "#core/shared/documents/letterhead";

const brand: DocumentBrand = {
  name: "1033 Lenox",
  legalName: null,
  addressLines: [],
  accent: "#1c5678",
  logo: null,
  icon: null,
  contactLine: null,
};

type Call = [string, ...unknown[]];

async function spied(orientation: "portrait" | "landscape") {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "letter", orientation });
  const calls: Call[] = [];
  for (const name of ["line", "text"] as const) {
    const orig = (pdf as any)[name].bind(pdf);
    (pdf as any)[name] = (...a: unknown[]) => {
      calls.push([name, ...a]);
      return orig(...a);
    };
  }
  return { pdf, calls };
}

describe("letterhead on the page's own size", () => {
  it("reads a landscape letter page as 792 × 612", async () => {
    const { pdf } = await spied("landscape");
    expect(pageOf(pdf)).toEqual({ w: 792, h: 612 });
  });

  it("keeps the portrait values on a portrait page", async () => {
    const { pdf } = await spied("portrait");
    expect(pageOf(pdf)).toEqual({ w: 612, h: 792 });
  });

  it("runs the letterhead rule to the landscape right margin", async () => {
    const { pdf, calls } = await spied("landscape");
    drawLetterhead(pdf, brand, { kind: "Register", showAddress: false, top: MARGIN });
    const rule = calls.find((c) => c[0] === "line")!;
    expect(rule[3]).toBe(792 - MARGIN);
    expect(rule[1]).toBe(MARGIN);
  });

  it("puts the footer on a landscape page, inside its height", async () => {
    const { pdf, calls } = await spied("landscape");
    drawFooter(pdf, brand, "Register", 1, 1, { text: "As of December 9, 2026" });
    const rule = calls.find((c) => c[0] === "line")!;
    expect(rule[3]).toBe(792 - MARGIN);
    expect(rule[2]).toBe(612 - 44);
    const texts = calls.filter((c) => c[0] === "text");
    for (const t of texts) expect(Number(t[3])).toBeLessThan(612);
    const page = texts.find((t) => String(t[1]).startsWith("Page 1 of 1"))!;
    expect(page[3]).toBe(612 - 30);
    expect(page[2]).toBe(792 - MARGIN);
  });
});
