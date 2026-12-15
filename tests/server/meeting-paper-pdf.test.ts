/** Drawing a meeting paper (docs/plan-meeting-papers.md §6): real jsPDF, pages counted from the file. */
import { describe, it, expect } from "vitest";
import { meetingPaperLayout, type PaperLayoutInput } from "#core/shared/meetings/paper/layout";
import { renderMeetingPaperPdf } from "#core/server/utils/meeting-paper-pdf";
import { ATTENDEES, MEETING, blocksOf, nestedAgenda, sampleAgenda, sampleMinutes } from "./__fixtures__/meeting-paper-samples";

/** A 40×20 PNG: enough for the logo to be placed. */
const LOGO = new Uint8Array(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAM0lEQVR4nO3OMQ0AAAjAMISgCy24BxVkHDv6N7J6Pgs6YNAgHTBokA4YNEgHDBqkAwavLVuc+Gwlv1HTAAAAAElFTkSuQmCC", "base64")
);

const make = (over: Partial<PaperLayoutInput> = {}) =>
  meetingPaperLayout({ kind: "agenda", status: "posted", blocks: sampleAgenda(), meeting: MEETING, attendees: ATTENDEES, community: "Lenox Plaza Association", timeZone: "America/New_York", postedAt: "2027-01-07T15:00:00Z", ...over });
const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;

describe("renderMeetingPaperPdf", () => {
  it("draws the sample agenda on one page", async () => {
    const pdf = await renderMeetingPaperPdf({ logo: null, accent: null }, make());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pages(pdf)).toBe(1);
  });

  it("draws with and without a logo, and with a pale accent, a dark accent, none, and one that is not a colour", async () => {
    for (const logo of [null, LOGO]) {
      for (const accent of [null, "#f2d16b", "#14323f", "#ffffff", "not-a-colour"]) {
        const pdf = await renderMeetingPaperPdf({ logo, accent }, make({ blocks: nestedAgenda() }));
        expect(pages(pdf), `${logo ? "logo" : "no logo"} ${accent}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("draws minutes of a few pages with every callout kind", async () => {
    const pdf = await renderMeetingPaperPdf({ logo: LOGO, accent: "#1c5678" }, make({ kind: "minutes", blocks: sampleMinutes() }));
    expect(pages(pdf)).toBeGreaterThanOrEqual(3);
    expect(pages(pdf)).toBeLessThanOrEqual(4);
  });

  it("flows a callout longer than a page across pages instead of failing, and an empty paper still draws its header", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ action: `Follow up number ${i} with the vendor and report back to the board in writing`, owner: "Someone", due: "Feb 1" }));
    const long = await renderMeetingPaperPdf({ logo: null, accent: null }, make({ kind: "minutes", blocks: blocksOf([{ type: "callout", kind: "actions", rows }]) }));
    expect(pages(long)).toBeGreaterThanOrEqual(3);
    expect(pages(await renderMeetingPaperPdf({ logo: null, accent: null }, make({ blocks: [] })))).toBe(1);
  });

  it("keeps a short callout whole by moving it to the next page when it would be cut", async () => {
    const filler = Array.from({ length: 28 }, (_, i) => ({ type: "paragraph", text: `Filler line ${i}` }));
    const table = { type: "callout", kind: "actions", rows: Array.from({ length: 6 }, (_, i) => ({ action: `Action ${i}`, owner: "Me", due: "Soon" })) };
    const layout = make({ kind: "minutes", blocks: blocksOf([...filler, table]) });
    expect(layout.groups.at(-1)).toMatchObject({ keep: true });
    // Page 1 holds the header and the filler only if the table does not fit below; either way it is never split: two pages, not three.
    expect(pages(await renderMeetingPaperPdf({ logo: null, accent: null }, layout))).toBe(2);
  });
});

describe("a paragraph across pages", () => {
  it("never leaves one line of it alone on a page", async () => {
    const { inflateSync } = await import("node:zlib");
    let split = 0;
    for (let n = 9; n < 18; n++) {
      const filler = Array.from({ length: n }, (_, i) => ({ type: "paragraph", text: `Filler ${i}` }));
      const pdf = await renderMeetingPaperPdf({ logo: null, accent: null }, make({ kind: "minutes", blocks: blocksOf([...filler, { type: "paragraph", text: Array(90).fill("zebra").join(" ") }]) }));
      const perPage = [...pdf.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
        .map((m) => {
          try {
            return inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1").split("\n").filter((l) => /\(zebra/.test(l)).length;
          } catch {
            return 0;
          }
        })
        .filter(Boolean);
      expect(perPage, `after ${n} lines of filler`).not.toContain(1);
      if (perPage.length > 1) split++;
    }
    // The sweep did cross a page break, so the rule was tried.
    expect(split).toBeGreaterThan(0);
  });
});

describe("a table's row dividers", () => {
  /** The page's drawing operators, in the order they were written. */
  const operators = async (blocks: ReturnType<typeof blocksOf>) => {
    const { inflateSync } = await import("node:zlib");
    const pdf = await renderMeetingPaperPdf({ logo: null, accent: null }, make({ kind: "minutes", blocks }));
    const raw = pdf.toString("latin1");
    const ops: string[] = [];
    for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      try {
        ops.push(...inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1").split("\n"));
      } catch {
        // Not a content stream.
      }
    }
    return ops;
  };

  it("every row after the first has a line along its top, drawn after its tint so the tint cannot cover it", async () => {
    const rows = [1, 2, 3, 4].map((i) => ({ label: `Label ${i}`, value: `Value ${i}` }));
    const ops = await operators(blocksOf([{ type: "callout", kind: "figures", rows }]));
    // The four tinted data rows are the "re" operators of full table width after the header's.
    const fills = ops.map((o, i) => ({ o, i })).filter(({ o }) => /^54\. [\d.]+ 504\. -[\d.]+ re$/.test(o));
    const dataRows = fills.slice(-4);
    expect(dataRows).toHaveLength(4);
    dataRows.slice(1).forEach(({ o, i }) => {
      const top = o.split(" ")[1]!;
      const line = ops.findIndex((x, k) => k > i && x === `54. ${top} m` && ops[k + 1] === `558. ${top} l`);
      expect(line, `a divider at the top of the row at y=${top}`).toBeGreaterThan(i);
    });
  });
});
