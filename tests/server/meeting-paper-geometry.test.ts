/**
 * The agenda and minutes draw the same marks in the same places as before the
 * shared letterhead (docs/plan-branded-documents.md, BD.0). The golden file was
 * recorded from the drawing as it stood before the move; regenerate it only on
 * purpose, with UPDATE_PAPER_GEOMETRY=1.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { meetingPaperLayout, type PaperLayoutInput } from "#core/shared/meetings/paper/layout";
import { drawMeetingPaper } from "#core/server/utils/meeting-paper-pdf";
import { blocksOf, ATTENDEES, MEETING, nestedAgenda, sampleAgenda, sampleMinutes } from "./__fixtures__/meeting-paper-samples";
import { recordingPdf, type Mark } from "./__fixtures__/pdf-recorder";

const GOLDEN = resolve(__dirname, "__fixtures__/meeting-paper-geometry.json");

/** A 40×20 PNG. */
const LOGO = new Uint8Array(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAM0lEQVR4nO3OMQ0AAAjAMISgCy24BxVkHDv6N7J6Pgs6YNAgHTBokA4YNEgHDBqkAwavLVuc+Gwlv1HTAAAAAElFTkSuQmCC", "base64")
);

const make = (over: Partial<PaperLayoutInput> = {}) =>
  meetingPaperLayout({ kind: "agenda", status: "posted", blocks: sampleAgenda(), meeting: MEETING, attendees: ATTENDEES, community: "Lenox Plaza Association", timeZone: "America/New_York", postedAt: "2027-01-07T15:00:00Z", ...over });

const CASES: Record<string, () => { logo: Uint8Array | null; accent: string | null; layout: ReturnType<typeof make> }> = {
  "agenda, no logo, no accent": () => ({ logo: null, accent: null, layout: make() }),
  "agenda, logo, pale gold accent, nested items": () => ({ logo: LOGO, accent: "#f2d16b", layout: make({ blocks: nestedAgenda() }) }),
  "draft agenda, long name that wraps": () => ({
    logo: LOGO,
    accent: "#14323f",
    layout: make({ status: "draft", community: "The Lenox Plaza Condominium Owners Association of Upper Manhattan and the Bronx" }),
  }),
  "minutes, logo, several pages": () => ({ logo: LOGO, accent: "#1c5678", layout: make({ kind: "minutes", blocks: sampleMinutes() }) }),
  "minutes, a table across pages": () => ({
    logo: null,
    accent: "not-a-colour",
    layout: make({
      kind: "minutes",
      blocks: blocksOf([{ type: "callout", kind: "actions", rows: Array.from({ length: 50 }, (_, i) => ({ action: `Follow up ${i} with the vendor`, owner: "Someone", due: "Feb 1" })) }]),
    }),
  }),
};

async function draw(name: string): Promise<Mark[]> {
  const c = CASES[name]!();
  const { pdf, marks } = await recordingPdf();
  drawMeetingPaper(pdf, { logo: c.logo, accent: c.accent }, c.layout);
  return marks;
}

describe("meeting paper geometry", () => {
  it("draws every case exactly as recorded before the letterhead moved", async () => {
    const now: Record<string, Mark[]> = {};
    for (const name of Object.keys(CASES)) now[name] = await draw(name);
    if (process.env.UPDATE_PAPER_GEOMETRY === "1") {
      writeFileSync(GOLDEN, JSON.stringify(now, null, 0).replace(/\],\[/g, "],\n["));
    }
    const before = JSON.parse(readFileSync(GOLDEN, "utf8")) as Record<string, Mark[]>;
    for (const name of Object.keys(CASES)) {
      expect(now[name]!.length, name).toBeGreaterThan(20);
      expect(now[name], name).toEqual(before[name]);
    }
  });
});
