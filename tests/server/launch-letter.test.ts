/** The launch letter on the shared letterhead, its address still in the #10 window (branded docs BD.1). */
import { describe, expect, it } from "vitest";
import { letterDocs, type LetterContext } from "#core/server/utils/launch-letter";
import { drawFooter, type DocumentBrand } from "#core/shared/documents/letterhead";
import type { LaunchHousehold } from "#core/shared/money/launch-kit";
import { recordingPdf, type Mark } from "./__fixtures__/pdf-recorder";

/** A 40×20 PNG: drawn 88 × 44. */
const LOGO = new Uint8Array(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAM0lEQVR4nO3OMQ0AAAjAMISgCy24BxVkHDv6N7J6Pgs6YNAgHTBokA4YNEgHDBqkAwavLVuc+Gwlv1HTAAAAAElFTkSuQmCC", "base64")
);

const brand: DocumentBrand = {
  name: "The Lenox Plaza Condominium Owners Association of Upper Manhattan and the Bronx",
  legalName: null,
  addressLines: ["1234 Martin Luther King Junior Boulevard, Building Three, Management Office", "Brooklyn, NY 11201"],
  accent: "#f2d16b",
  logo: LOGO,
  icon: null,
  contactLine: null,
};

const household = { memberId: "m1", names: "Ada Ruiz", greeting: "Ada", address: ["9 Elm St", "Brooklyn, NY 11201"], units: [], homes: [], toPayNowCents: 0 } as unknown as LaunchHousehold;

const ctx: LetterContext = {
  brand, date: "December 20, 2026", intro: "Hello.", signOff: "The Board", feeWords: "no fee",
  checkWords: "Mail a check.", paymentsUrl: "https://example.test/x/payments", questions: null,
};

async function draw(): Promise<Mark[]> {
  const { pdf, marks } = await recordingPdf();
  letterDocs(ctx, [{ household, block: null }])[0]!.draw(pdf);
  return marks;
}

describe("launch letter", () => {
  it("opens with the letterhead: logo, address, accent rule that reads on white, no kind", async () => {
    const marks = await draw();
    expect(marks.find((m) => m[0] === "image")).toEqual(["image", 54, 48, 88, 44]);
    const texts = marks.filter((m) => m[0] === "text");
    expect(texts.some((m) => m[1] === "Brooklyn, NY 11201")).toBe(true);
    expect(texts.filter((m) => m[4] === "right" && (m[3] as number) < 144)).toEqual([]); // no kind up top
    const rule = marks.find((m) => m[0] === "line")!;
    expect(rule[5]).not.toBe("242,209,107");
    expect(rule[6]).toBe(1.75);
  });

  it("keeps the recipient in the window, under the letterhead at its tallest", async () => {
    const marks = await draw();
    const rule = marks.find((m) => m[0] === "line")!;
    expect(rule[2] as number).toBeLessThan(144);
    const name = marks.find((m) => m[0] === "text" && m[1] === "Ada Ruiz")!;
    expect([name[2], name[3]]).toEqual([63, 155]);
  });
});

describe("the platform line", () => {
  const lines = async (page: number, pages: number, platformLine?: boolean) => {
    const { pdf, marks } = await recordingPdf();
    drawFooter(pdf, brand, "Receipt", page, pages, { platformLine });
    return marks.filter((m) => m[1] === "Made with HOA Connect").length;
  };

  it("prints only when asked, and only on the last page", async () => {
    expect(await lines(2, 2, true)).toBe(1);
    expect(await lines(1, 2, true)).toBe(0);
    expect(await lines(2, 2)).toBe(0);
  });
});
