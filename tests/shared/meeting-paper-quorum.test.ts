import { describe, it, expect } from "vitest";
import { quorumBody, quorumOf, quorumText, QUORUM_CHOICES } from "#core/shared/meetings/paper/quorum";
import { meetingPaperLayout, type PaperLayoutInput, type PdfRow } from "#core/shared/meetings/paper/layout";
import { meetingPaperEmail, paperEmailBodyHtml, type PaperEmailInput } from "#core/shared/meetings/paper/email";
import { postedPaperOf } from "#core/shared/meetings/paper/member-view";
import { MEETING, sampleMinutes, sampleAgenda } from "../server/__fixtures__/meeting-paper-samples";

describe("the words", () => {
  it("one wording, nothing for not recorded", () => {
    expect(quorumText("met")).toBe("Quorum present");
    expect(quorumText("not_met")).toBe("No quorum");
    for (const v of [null, undefined, "", "yes", 1]) expect(quorumText(v)).toBeNull();
    expect(quorumOf("met")).toBe("met");
    expect(quorumOf("x")).toBeNull();
  });
  it("the choices read Quorum present, No quorum, Not recorded", () => {
    expect(QUORUM_CHOICES.map((c) => c.label)).toEqual(["Quorum present", "No quorum", "Not recorded"]);
    expect(QUORUM_CHOICES.map((c) => c.value)).toEqual(["met", "not_met", null]);
  });
  it("the body takes only those three and nothing else", () => {
    for (const q of ["met", "not_met", null]) expect(quorumBody.safeParse({ orgId: "o", quorum: q }).success).toBe(true);
    expect(quorumBody.safeParse({ orgId: "o", quorum: "maybe" }).success).toBe(false);
    expect(quorumBody.safeParse({ orgId: "o", quorum: "met", title: "x" }).success).toBe(false);
  });
});

const layoutInput = (over: Partial<PaperLayoutInput> = {}): PaperLayoutInput => ({
  kind: "minutes", status: "posted", blocks: sampleMinutes(), meeting: MEETING,
  attendees: [{ name: "Ann Lee", attendance: "present", role: "President" }, { name: "Bo Park", attendance: "absent" }],
  community: "Lenox Plaza Association", timeZone: "America/New_York", ...over,
});
const attendanceOf = (l: ReturnType<typeof meetingPaperLayout>) => l.groups.flatMap((g) => g.rows).find((r) => r.kind === "attendance") as Extract<PdfRow, { kind: "attendance" }> | undefined;

describe("the PDF layout", () => {
  it.each([["met", "Quorum present"], ["not_met", "No quorum"], [null, null]] as const)("%s", (q, text) => {
    expect(attendanceOf(meetingPaperLayout(layoutInput({ quorum: q })))).toMatchObject({ quorum: text, present: ["Ann Lee, President"], absent: ["Bo Park"] });
  });
  it("shows with no attendees listed, and not at all when nothing is recorded", () => {
    expect(attendanceOf(meetingPaperLayout(layoutInput({ attendees: [], quorum: "not_met" })))).toMatchObject({ quorum: "No quorum", present: [], absent: [] });
    expect(attendanceOf(meetingPaperLayout(layoutInput({ attendees: [], quorum: null })))).toBeUndefined();
  });
  it("is never worked out from who attended", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `Owner ${i}`, attendance: "present" as const }));
    expect(attendanceOf(meetingPaperLayout(layoutInput({ attendees: many, quorum: null })))?.quorum).toBeNull();
    expect(attendanceOf(meetingPaperLayout(layoutInput({ attendees: [], quorum: "met" })))?.quorum).toBe("Quorum present");
  });
  it("an agenda never carries it", () => {
    const l = meetingPaperLayout(layoutInput({ kind: "agenda", blocks: sampleAgenda(), quorum: "met" }));
    expect(attendanceOf(l)).toBeUndefined();
    expect(JSON.stringify(l)).not.toContain("Quorum present");
  });
});

const emailInput = (over: Partial<PaperEmailInput> = {}): PaperEmailInput => ({
  kind: "minutes", status: "posted", blocks: sampleMinutes(), meeting: MEETING, community: "Lenox Plaza Association", timeZone: "America/New_York", ...over,
});

describe("the email", () => {
  it.each([["met", "Quorum present"], ["not_met", "No quorum"]] as const)("%s leads the body, in html and text", (q, text) => {
    const e = meetingPaperEmail(emailInput({ quorum: q }));
    expect(paperEmailBodyHtml(e.rows)).toContain(text);
    expect(e.text).toContain(text);
  });
  it("not recorded says nothing about it", () => {
    const e = meetingPaperEmail(emailInput({ quorum: null }));
    expect(paperEmailBodyHtml(e.rows)).not.toMatch(/quorum/i);
    expect(e.text).not.toMatch(/quorum/i);
  });
  it("an agenda email never has it", () => {
    const e = meetingPaperEmail(emailInput({ kind: "agenda", blocks: sampleAgenda(), quorum: "met" }));
    expect(e.text).not.toMatch(/quorum/i);
  });
});

describe("the member view's reading", () => {
  const posted = sampleMinutes();
  const res = (quorum: any) => ({ kind: "minutes" as const, quorum, paper: { status: "posted" as const, blocks: posted, posted_at: "a", revised_at: null, approved_at: null } });
  it.each([["met", "Quorum present"], ["not_met", "No quorum"], [null, null], [undefined, null]] as const)("%s", (q, text) => {
    expect(postedPaperOf(res(q))?.quorum).toBe(text);
  });
});
