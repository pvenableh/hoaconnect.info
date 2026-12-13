// The pay block on a PDF (docs/spec-pay-link.md §8.2, §8.3; package 3.3).
// The matrix below was decoded back to URL with jsQR when it was written, so a
// change to it is a change to what a phone reads.
import { describe, expect, it } from "vitest";
import { drawPayBlock, payBlockFor, payBlockWidth, payQr, PAY_BLOCK_QR_PT, type PayBlockPdf } from "#core/shared/reporting/pay-block";

const URL = "https://app.hoaconnect.info/pay/AQABAgMEBQYHCAkKCwwNDg9qrsHgAAECAwQFBgcICQoLDA0ODw";
const MATRIX = [
  "#######..#..##.#..#.#......##.#######",
  "#.....#...##.###..#...#..#.##.#.....#",
  "#.###.#.#.#..#......##..#.#...#.###.#",
  "#.###.#.##...#.#...##.#.####..#.###.#",
  "#.###.#.#..###....#.##.#.#..#.#.###.#",
  "#.....#.#...#.#.#...#.#....##.#.....#",
  "#######.#.#.#.#.#.#.#.#.#.#.#.#######",
  "........#......#..#..#..#..#.........",
  "#.#####....#.#.##....###.####.#####..",
  "##.....#.#.##.##..#.##...#..#.##.#.#.",
  "#.###.#.#..#.#.##.#.#.#..###..###.###",
  "...##.....#..#.#...###.#..#..###....#",
  ".##..##....##..##..#..#.####.##.##.##",
  "#.#.#...#..##.###.#.##.#....##.#....#",
  "##....#.#.....##..#.#...######.###.##",
  "#..###....#####....###.#..#.#..##...#",
  "....###.#..#####.###..##..#.#####.#..",
  "#..###.##.#.##.##..##..#.#..#.##.#.#.",
  ".##.#.#...###....##.#.#..####.###..##",
  "....##.####...#.#.#..##.#..#..##....#",
  ".#..#.#..#####..........####.##.###..",
  "..##...#..#...###.##.#.##...##...#..#",
  "##.#..#...####.##.#.#.#.#..#.#####.##",
  "#..###..#.#.##.##.#..##...##..###..##",
  "#.#####..##.#.##...##.#.#.#.#####.#..",
  "####...#..#...##..#.#....#..#..#.##..",
  "#...#######...###.#.#.#..####.###.###",
  "#.#..#.#.###.#..#..#.####..#..#......",
  "#....###....####.#..#.#..##.######..#",
  "........#.##############...##...##.##",
  "#######..#########..#.......#.#.#.###",
  "#.....#.##..#.###....####.#.#...##.##",
  "#.###.#.#####.#.#....##.#.#######.#.#",
  "#.###.#.#.##....#.#.##.....##.#.#####",
  "#.###.#.###.####.#..##....#.#.....###",
  "#.....#..##...###....#....#.###.#...#",
  "#######.##..#.##...#..#.####.#..##.##",
];

const LINK = { url: URL, shortUrl: "https://app.hoaconnect.info/p/K7M2-QX9R-4T", code: "K7M2-QX9R-4T", expiresAt: "2027-02-10T15:00:00.000Z" };
const rows = (m: boolean[][]) => m.map((r) => r.map((v) => (v ? "#" : ".")).join(""));

/** Records what is drawn; text splitting is left as one line. */
function recorder() {
  const rects: Array<[number, number, number, number]> = [];
  const text: string[] = [];
  const pdf: PayBlockPdf = {
    setFillColor: () => {},
    setTextColor: () => {},
    setFont: () => {},
    setFontSize: () => {},
    rect: (x, y, w, h) => void rects.push([x, y, w, h]),
    splitTextToSize: (t) => [t],
    text: (t) => void text.push(...[t].flat()),
  };
  return { pdf, rects, text };
}

describe("payQr", () => {
  it("is the fixed matrix for a known link", () => {
    expect(rows(payQr(URL))).toEqual(MATRIX);
  });
});

describe("payBlockFor", () => {
  it("carries the link, its calendar day and the matrix", () => {
    const block = payBlockFor(LINK);
    expect(block).toMatchObject({ url: URL, shortUrl: LINK.shortUrl, code: LINK.code, expiresOn: "2027-02-10" });
    expect(rows(block.qr)).toEqual(MATRIX);
    expect(block).not.toHaveProperty("testMode");
  });
});

describe("drawPayBlock", () => {
  it.each([PAY_BLOCK_QR_PT, 144])("draws every dark module and nothing else at %i pt", (size) => {
    const { pdf, rects } = recorder();
    drawPayBlock(pdf, payBlockFor(LINK), 10, 20, size);
    const n = MATRIX.length;
    const cell = size / n;
    const drawn = Array.from({ length: n }, () => Array<string>(n).fill("."));
    for (const [x, y, w, h] of rects) {
      expect(h).toBeCloseTo(cell);
      const r = Math.round((y - 20) / cell);
      const c = Math.round((x - 10) / cell);
      for (let i = 0; i < Math.round(w / cell); i += 1) drawn[r]![c + i] = "#";
    }
    expect(drawn.map((r) => r.join(""))).toEqual(MATRIX);
  });

  it("says where to go in plain words, and test mode in the first line", () => {
    const { pdf, text } = recorder();
    drawPayBlock(pdf, payBlockFor(LINK), 0, 0);
    expect(text).toEqual(["Pay online", "Scan with your phone's camera,", "or go to", "app.hoaconnect.info/p/K7M2-QX9R-4T", "Works until Feb 10, 2027"]);
    const test = recorder();
    drawPayBlock(test.pdf, payBlockFor(LINK, { testMode: true }), 0, 0);
    expect(test.text[0]).toBe("Pay online (test)");
  });

  it("has a width that grows with the code", () => {
    expect(payBlockWidth(144)).toBeGreaterThan(payBlockWidth());
  });
});
