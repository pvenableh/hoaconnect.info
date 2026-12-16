/**
 * The pure parts of signing minutes (core/shared/meetings/paper/signature.ts): the role beside a name,
 * the line shown everywhere, and the record whose hash decides whether a signature still stands.
 */
import { describe, it, expect } from "vitest";
import { canonicalJson, signatureLine, signatureStands, signatureView, signedDay, signedRecord, signerRole } from "#core/shared/meetings/paper/signature";
import { meetingPaperLayout, type PaperLayoutInput } from "#core/shared/meetings/paper/layout";

const input = (over: Partial<PaperLayoutInput> = {}): PaperLayoutInput => ({
  kind: "minutes",
  status: "approved",
  blocks: [{ type: "paragraph", id: "p1", text: "We met." }],
  meeting: { title: "Board meeting", meeting_date: "2027-01-14T00:30:00Z", location: "Clubhouse" },
  attendees: [
    { name: "Ann Lee", attendance: "present", role: "President" },
    { name: "Bo Diaz", attendance: "absent" },
  ],
  quorum: "met",
  community: "Lenox Plaza",
  timeZone: "America/New_York",
  postedAt: "2027-01-10T15:00:00Z",
  approvedAt: "2027-01-14",
  ...over,
});

describe("signerRole", () => {
  it("is the board position as the app labels it, whoever else they are", () => {
    expect(signerRole({ position: "secretary", board: true, admin: false })).toBe("Secretary");
    expect(signerRole({ position: "vice_president", board: true, admin: true })).toBe("Vice President");
    expect(signerRole({ position: "treasurer", board: true, admin: false })).toBe("Treasurer");
  });
  it("is Board member for a seat with no position, Administrator for no seat, and nothing for neither", () => {
    expect(signerRole({ position: null, board: true, admin: false })).toBe("Board member");
    expect(signerRole({ position: "", board: true, admin: true })).toBe("Board member");
    expect(signerRole({ position: null, board: false, admin: true })).toBe("Administrator");
    expect(signerRole({ position: null, board: false, admin: false })).toBeNull();
  });
});

describe("signatureLine", () => {
  it("reads 'Signed by Jane Smith, Secretary, January 14, 2027' in the community's zone", () => {
    expect(signatureLine({ name: "Jane Smith", title: "Secretary", at: "2027-01-14T15:00:00Z" }, "America/New_York")).toBe("Signed by Jane Smith, Secretary, January 14, 2027");
    // Late on the 14th in New York is already the 15th in UTC: the community's day wins.
    expect(signedDay("2027-01-15T03:00:00Z", "America/New_York")).toBe("January 14, 2027");
    expect(signedDay("2027-01-15T03:00:00Z", "UTC")).toBe("January 15, 2027");
    expect(signedDay("2027-01-15T03:00:00Z", "Not/AZone")).toBe("January 14, 2027");
  });
  it("leaves out a role it does not have", () => {
    expect(signatureLine({ name: "Jane Smith", title: null, at: "2027-01-14T15:00:00Z" }, "UTC")).toBe("Signed by Jane Smith, January 14, 2027");
  });
  it("the view has the name, role, time and line, and nothing else", () => {
    const v = signatureView({ signed_name: "Jane Smith", signed_title: "Secretary", signed_at: "2027-01-14T15:00:00Z", ...{ ip: "1.2.3.4", user_agent: "x" } } as never, "UTC");
    expect(Object.keys(v).sort()).toEqual(["at", "line", "name", "title"]);
  });
});

describe("signedRecord", () => {
  const record = (over: Partial<PaperLayoutInput> = {}) => canonicalJson(signedRecord(input(over)).facts);

  it("is the same for the same minutes, in any key or attendee order", () => {
    expect(record()).toBe(record());
    expect(record({ attendees: [...input().attendees].reverse() })).toBe(record());
  });
  it("changes with anything the PDF prints from the meeting", () => {
    const base = record();
    for (const over of [
      { blocks: [{ type: "paragraph", id: "p1", text: "We met twice." }] },
      { meeting: { ...input().meeting, title: "Annual meeting" } },
      { meeting: { ...input().meeting, meeting_date: "2027-01-15T00:30:00Z" } },
      { meeting: { ...input().meeting, location: "Library" } },
      { meeting: { ...input().meeting, virtual_url: "https://zoom.us/j/1" } },
      { attendees: [{ name: "Ann Lee", attendance: "excused" as const, role: "President" }, input().attendees[1]!] },
      { attendees: [input().attendees[0]!] },
      { attendees: [...input().attendees, { name: "Cy Day", attendance: "present" as const }] },
      { quorum: "not_met" },
      { quorum: null },
      { approvedAt: "2027-02-01" },
      { status: "posted" as const },
      { revisedAt: "2027-01-12T10:00:00Z" },
    ] as Array<Partial<PaperLayoutInput>>) {
      expect(record(over), JSON.stringify(over)).not.toBe(base);
    }
  });
  it("does not change with the signature itself, the draw mode, or blank lines", () => {
    expect(record({ signature: { line: "Signed by A" }, preview: true, signatures: false })).toBe(record());
  });
  it("holds facts, not the app's wording or date formats, so a new label cannot withdraw a signature", () => {
    const { facts } = signedRecord(input());
    expect(facts).toMatchObject({ title: "Board meeting", start: "2027-01-14T00:30:00.000Z", approved: "2027-01-14", quorum: "met" });
    const json = canonicalJson(facts);
    for (const word of ["Minutes", "Quorum present", "Approved", "Attendance", "7:30"]) expect(json).not.toContain(word);
  });
  it("is the same however an instant is spelled, and whatever the editor's ids and empty fields are", () => {
    expect(record({ meeting: { ...input().meeting, meeting_date: "2027-01-14T00:30:00" } })).toBe(record());
    expect(record({ meeting: { ...input().meeting, meeting_date: "2027-01-13T19:30:00.000-05:00" } })).toBe(record());
    expect(record({ blocks: [{ type: "paragraph", id: "other", text: "We met.", later: null } as never] })).toBe(record());
  });
  it("keeps the community's name and zone beside the facts: changing them does not withdraw a signature", () => {
    expect(record({ community: "Lenox Plaza HOA", timeZone: "UTC" })).toBe(record());
    expect(signedRecord(input()).context).toEqual({ community: "Lenox Plaza", timeZone: "America/New_York" });
  });
});

describe("the layout's signature", () => {
  it("keeps the blank lines while unsigned and replaces them once signed", () => {
    expect(meetingPaperLayout(input())).toMatchObject({ signatures: ["Secretary", "Date"], signedLine: null });
    expect(meetingPaperLayout(input({ signature: { line: "Signed by Jane Smith, Secretary, January 14, 2027" } }))).toMatchObject({ signatures: [], signedLine: "Signed by Jane Smith, Secretary, January 14, 2027" });
  });
  it("never signs minutes that are not approved, or an agenda", () => {
    expect(meetingPaperLayout(input({ status: "posted", signature: { line: "x" } })).signedLine).toBeNull();
    expect(meetingPaperLayout(input({ kind: "agenda", signature: { line: "x" } })).signedLine).toBeNull();
  });
});

describe("signatureStands", () => {
  const row = { content_hash: "h1", withdrawn_at: null, active_key: "paper" };
  it("only for a standing row whose hash is the hash now", () => {
    expect(signatureStands(row, "h1")).toBe(true);
    expect(signatureStands(row, "h2")).toBe(false);
    expect(signatureStands({ ...row, withdrawn_at: "2027-01-15T00:00:00Z" }, "h1")).toBe(false);
    expect(signatureStands({ ...row, active_key: null }, "h1")).toBe(false);
    expect(signatureStands(null, "h1")).toBe(false);
  });
});
