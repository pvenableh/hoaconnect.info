import { describe, it, expect } from "vitest";
import {
  accentOnWhite,
  attendeesFromRows,
  contrastOnWhite,
  displayUrl,
  meetingPaperLayout,
  shortDay,
  whenLine,
  type PaperLayout,
  type PaperLayoutInput,
  type PdfRow,
} from "#core/shared/meetings/paper/layout";
import { ATTENDEES, MEETING, blocksOf, nestedAgenda, sampleAgenda, sampleMinutes } from "../server/__fixtures__/meeting-paper-samples";

const layout = (over: Partial<PaperLayoutInput> = {}): PaperLayout =>
  meetingPaperLayout({
    kind: "agenda",
    status: "posted",
    blocks: sampleAgenda(),
    meeting: MEETING,
    attendees: ATTENDEES,
    community: "Lenox Plaza Association",
    timeZone: "America/New_York",
    postedAt: "2027-01-07T15:00:00Z",
    ...over,
  });
const rowsOf = (l: PaperLayout): PdfRow[] => l.groups.flatMap((g) => g.rows);
const items = (l: PaperLayout) => rowsOf(l).flatMap((r) => (r.kind === "item" ? [r] : []));

describe("the header", () => {
  it("draws the meeting's when and where, never typed in the paper", () => {
    const l = layout();
    expect(l).toMatchObject({
      kindLabel: "AGENDA",
      title: "Board of Directors Meeting",
      when: "Thursday, January 14, 2027 · 7:00 PM to 8:30 PM",
      where: "Clubhouse, 1033 Lenox Ave",
      join: "Join by video: zoom.us/j/84213005512?pwd=Qm9hcmRSb29t",
      joinUrl: "https://zoom.us/j/84213005512?pwd=Qm9hcmRSb29t",
    });
  });

  it("leaves out what the meeting does not have: no place, no link, no end time, no date", () => {
    const l = layout({ meeting: { title: "  ", meeting_date: "2027-01-14T19:00:00-05:00", location: " ", virtual_url: null } });
    expect(l.title).toBe("Meeting");
    expect(l.when).toBe("Thursday, January 14, 2027 · 7:00 PM");
    expect(l.where).toBeNull();
    expect(l.join).toBeNull();
    expect(l.joinUrl).toBeNull();
    expect(layout({ meeting: { title: "x", meeting_date: null } }).when).toBeNull();
  });

  it("reads the time on the community's clock, and drops an end time on another day", () => {
    expect(whenLine("2027-01-15T00:00:00Z", null, "America/New_York")).toBe("Thursday, January 14, 2027 · 7:00 PM");
    expect(whenLine("2027-01-15T00:00:00Z", null, "America/Los_Angeles")).toBe("Thursday, January 14, 2027 · 4:00 PM");
    expect(whenLine("2027-01-15T00:00:00Z", "2027-01-16T01:00:00Z", "America/New_York")).toBe("Thursday, January 14, 2027 · 7:00 PM");
    expect(whenLine("2027-01-15T00:00:00Z", null, "Not/AZone")).toBe("Thursday, January 14, 2027 · 7:00 PM");
  });

  it("prints a link without its scheme, and makes only an http(s) link clickable", () => {
    expect(displayUrl("https://zoom.us/j/1/")).toBe("zoom.us/j/1");
    expect(layout({ meeting: { ...MEETING, virtual_url: "meet.example.org/room" } })).toMatchObject({ join: "Join by video: meet.example.org/room", joinUrl: null });
  });

  it("dates the footer: posted, revised, approved, or a draft preview", () => {
    expect(layout().footer).toBe("Lenox Plaza Association · Posted Jan 7, 2027");
    expect(layout({ revisedAt: "2027-01-12T15:00:00Z" }).footer).toBe("Lenox Plaza Association · Posted Jan 7, 2027 · Revised Jan 12, 2027");
    expect(layout({ kind: "minutes", status: "approved", approvedAt: "2027-02-11" }).footer).toBe("Lenox Plaza Association · Posted Jan 7, 2027 · Approved Feb 11, 2027");
    expect(layout({ preview: true }).footer).toBe("Lenox Plaza Association · Draft preview, not posted");
    expect(layout({ status: "draft", postedAt: null }).footer).toBe("Lenox Plaza Association · Draft preview, not posted");
    expect(shortDay("2027-02-11", "Pacific/Honolulu")).toBe("Feb 11, 2027");
  });
});

describe("numbering and nesting come from the paper's own rows", () => {
  it("numbers the sample agenda 1 to 5 with the Reserves sub-items a and b", () => {
    const l = layout();
    expect(items(l).map((i) => [i.depth, i.label, i.text])).toEqual([
      [0, "1.", "Call to order"],
      [0, "2.", "Review and approval of past minutes"],
      [0, "3.", "Election of officers"],
      [0, "4.", "Reserves presentation"],
      [1, "a.", "Study findings"],
      [1, "b.", "Funding options"],
      [0, "5.", "Adjournment"],
    ]);
    expect(items(l)[3]!.detail).toBe("Dana K. · 20 min");
    expect(items(l)[0]!.detail).toBe("");
  });

  it("runs the numbers on across sections, letters children, bullets the third level", () => {
    const l = layout({ blocks: nestedAgenda() });
    const labels = items(l).map((i) => i.label);
    expect(labels.filter((x) => /^\d+\.$/.test(x))).toEqual(["1.", "2.", "3.", "4.", "5.", "6."]);
    const bids = items(l).findIndex((i) => i.text === "Bid comparison");
    expect(items(l).slice(bids, bids + 4).map((i) => [i.depth, i.label])).toEqual([[1, "a."], [2, "•"], [2, "•"], [2, "•"]]);
    expect(items(l).find((i) => i.text === "Roof replacement, Building C")!.note).toContain("Three bids");
  });

  it("keeps an item with its children in one group, and a heading with what follows it", () => {
    const l = layout({ blocks: nestedAgenda() });
    const roof = l.groups.find((g) => g.rows.some((r) => r.kind === "item" && r.text === "Roof replacement, Building C"))!;
    expect(roof.keep).toBe(true);
    expect(roof.rows.map((r) => (r.kind === "item" ? r.label : r.kind))).toEqual(["section", "3.", "a.", "•", "•", "•", "b.", "•", "•", "c."]);
    expect(roof.rows[0]).toMatchObject({ kind: "section", title: "Old business" });
    // The next top-level item starts its own group.
    expect(l.groups.some((g) => g.rows[0]!.kind === "item" && (g.rows[0] as any).text === "Landscaping contract renewal")).toBe(true);
    // A callout is a group of its own, kept whole.
    const figures = l.groups.find((g) => g.rows.some((r) => r.kind === "table" && r.title === "Where we stand"))!;
    expect(figures).toMatchObject({ keep: true });
    expect(figures.rows).toHaveLength(1);
  });

  it("does not draw or number the editor's blank lines", () => {
    const blocks = blocksOf([
      { type: "item", text: "One", children: [] },
      { type: "item", text: "", children: [] },
      { type: "item", text: "Two", children: [{ type: "item", text: "", children: [] }, { type: "item", text: "child", children: [] }] },
      { type: "section", title: "" },
      { type: "paragraph", text: "" },
      { type: "callout", kind: "decisions", rows: [{ decision: "", movedBy: "", seconded: "", result: null }] },
      { type: "callout", kind: "note", text: "" },
    ]);
    const l = layout({ blocks });
    expect(items(l).map((i) => [i.label, i.text])).toEqual([["1.", "One"], ["2.", "Two"], ["a.", "child"]]);
    expect(rowsOf(l).every((r) => r.kind === "item")).toBe(true);
  });

  it("is an empty page of rows for an empty paper, not an error", () => {
    expect(layout({ blocks: [] }).groups).toEqual([]);
  });
});

describe("minutes", () => {
  const minutes = (over: Partial<PaperLayoutInput> = {}) => layout({ kind: "minutes", blocks: sampleMinutes(), ...over });

  it("opens with attendance, then the decisions at a glance, then the body", () => {
    const rows = rowsOf(minutes());
    expect(rows[0]).toMatchObject({ kind: "attendance" });
    expect(rows[1]).toMatchObject({ kind: "table", title: "Decisions at a glance" });
    expect(rows[2]).toMatchObject({ kind: "section", title: "Call to order" });
  });

  it("gathers every decision, in reading order, with its result as a word and its tally", () => {
    const glance = rowsOf(minutes()).find((r) => r.kind === "table" && r.title === "Decisions at a glance") as Extract<PdfRow, { kind: "table" }>;
    expect(glance.columns.map((c) => c.label)).toEqual(["Decision", "Moved by", "Seconded", "Result"]);
    expect(glance.columns[3]!.bold).toBe(true);
    expect(glance.rows.map((r) => r[3])).toEqual(["Passed · 4 to 0", "Passed · 4 to 1", "Passed · 5 to 0", "Tabled"]);
    expect(glance.rows[1]![0]).toContain("Harlan & Sons");
  });

  it("shows no glance table when nothing was decided", () => {
    const l = minutes({ blocks: blocksOf([{ type: "paragraph", text: "Discussion only." }]) });
    expect(rowsOf(l).map((r) => r.kind)).toEqual(["attendance", "paragraph"]);
  });

  it("lists who was present (roles, proxies) and who was absent (excused marked)", () => {
    const a = rowsOf(minutes())[0] as Extract<PdfRow, { kind: "attendance" }>;
    expect(a.present).toEqual(["Pat Rivera, President", "Lee Park, Treasurer", "Dana Kim, Secretary", "Sam Ortiz, by proxy"]);
    expect(a.absent).toEqual(["Robin Ames, excused", "Chris Vega"]);
  });

  it("leaves attendance out when no one is recorded, and counts an unrecorded attendee as present", () => {
    expect(rowsOf(minutes({ attendees: [] })).some((r) => r.kind === "attendance")).toBe(false);
    const a = rowsOf(minutes({ attendees: [{ name: "Ann Lee", attendance: null }] }))[0] as Extract<PdfRow, { kind: "attendance" }>;
    expect(a).toMatchObject({ present: ["Ann Lee"], absent: [] });
  });

  it("reads attendees from the meeting's rows and skips one with no member", () => {
    expect(
      attendeesFromRows([
        { hoa_member: { first_name: "Ann", last_name: "Lee" }, attendance: "absent", role_at_meeting: "Treasurer" },
        { hoa_member: null, attendance: "present" },
        { hoa_member: { first_name: "Bo", last_name: "" }, attendance: "odd" },
        { hoa_member: { first_name: "Cy", last_name: "Day" }, attendance: "present", role_at_meeting: "Attendee" },
      ])
    ).toEqual([
      { name: "Ann Lee", attendance: "absent", role: "Treasurer" },
      { name: "Bo", attendance: null, role: null },
      // "Attendee" is not a role worth printing: the page leaves it out, and so does the PDF.
      { name: "Cy Day", attendance: "present", role: null },
    ]);
    expect(attendeesFromRows(null)).toEqual([]);
  });

  it("draws the draft line until the minutes are approved, and never on an agenda", () => {
    expect(minutes().draftLine).toBe("DRAFT — NOT YET APPROVED");
    expect(minutes({ status: "draft" }).draftLine).toBe("DRAFT — NOT YET APPROVED");
    expect(minutes({ status: "approved", approvedAt: "2027-02-11" }).draftLine).toBeNull();
    expect(layout().draftLine).toBeNull();
  });

  it("ends with the secretary's signature lines, on for minutes, off for an agenda or when switched off", () => {
    expect(minutes().signatures).toEqual(["Secretary", "Date"]);
    expect(minutes({ signatures: false }).signatures).toEqual([]);
    expect(layout().signatures).toEqual([]);
  });

  it("carries all four callout kinds with their fixed columns, and a note as a box", () => {
    const tables = rowsOf(minutes()).filter((r): r is Extract<PdfRow, { kind: "table" }> => r.kind === "table");
    expect(tables.map((t) => t.columns.map((c) => c.label).join("/"))).toEqual([
      "Decision/Moved by/Seconded/Result",
      "Decision/Moved by/Seconded/Result",
      "Decision/Moved by/Seconded/Result",
      "Item/Value",
      "Action/Owner/Due",
    ]);
    expect(rowsOf(minutes()).find((r) => r.kind === "box")).toMatchObject({ title: "Executive session" });
  });

  it("keeps a missing field a blank cell, not the word undefined", () => {
    const l = minutes({
      blocks: blocksOf([{ type: "callout", kind: "decisions", rows: [{ decision: "Adjourn", movedBy: "", seconded: "", result: null }] }]),
    });
    const t = rowsOf(l).find((r) => r.kind === "table") as Extract<PdfRow, { kind: "table" }>;
    expect(t.rows).toEqual([["Adjourn", "", "", ""]]);
  });
});

describe("the accent", () => {
  it("is left alone when it already reads on white, and darkened until it does when it does not", () => {
    const dark: [number, number, number] = [28, 86, 120];
    expect(accentOnWhite(dark)).toEqual(dark);
    for (const pale of [[242, 209, 107], [159, 214, 232], [255, 255, 255], [250, 240, 120]] as Array<[number, number, number]>) {
      expect(contrastOnWhite(pale)).toBeLessThan(4.5);
      const out = accentOnWhite(pale);
      expect(contrastOnWhite(out)).toBeGreaterThanOrEqual(4.5);
      // Still the same hue family: it is darkened, not replaced.
      expect(out.every((c, i) => c <= pale[i]!)).toBe(true);
    }
  });
});
