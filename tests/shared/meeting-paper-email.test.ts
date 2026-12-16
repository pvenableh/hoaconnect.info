import { describe, it, expect } from "vitest";
import { meetingPaperEmail, paperEmailBodyHtml, paperFactRows, safeHref, esc, type PaperEmailInput } from "#core/shared/meetings/paper/email";
import { MEETING, sampleAgenda, sampleMinutes } from "../server/__fixtures__/meeting-paper-samples";
import type { PaperBlock } from "#core/shared/meetings/paper/blocks";

const input = (over: Partial<PaperEmailInput> = {}): PaperEmailInput => ({
  kind: "agenda",
  status: "posted",
  blocks: sampleAgenda(),
  meeting: MEETING,
  community: "Lenox Plaza Association",
  timeZone: "America/New_York",
  ...over,
});

describe("subjects (plan §7)", () => {
  it("an agenda: 'Agenda: title, Jan 14'", () => {
    expect(meetingPaperEmail(input()).subject).toBe("Agenda: Board of Directors Meeting, Jan 14");
  });
  it("minutes say Draft until approved", () => {
    expect(meetingPaperEmail(input({ kind: "minutes", blocks: sampleMinutes() })).subject).toBe("Draft minutes: Board of Directors Meeting, Jan 14");
    expect(meetingPaperEmail(input({ kind: "minutes", status: "approved", blocks: sampleMinutes() })).subject).toBe("Minutes: Board of Directors Meeting, Jan 14");
  });
  it("no date, no trailing comma", () => {
    expect(meetingPaperEmail(input({ meeting: { ...MEETING, meeting_date: null } })).subject).toBe("Agenda: Board of Directors Meeting");
  });
});

describe("the body", () => {
  it("an agenda is shown whole, numbered and nested", () => {
    const e = meetingPaperEmail(input());
    const html = paperEmailBodyHtml(e.rows);
    for (const t of ["Call to order", "Election of officers", "Reserves presentation", "Study findings", "Adjournment"]) expect(html).toContain(t);
    expect(e.more).toBeNull();
    expect(e.text).toContain("1. Call to order");
  });

  it("minutes show decisions at a glance and action items, then a way to the rest", () => {
    const e = meetingPaperEmail(input({ kind: "minutes", blocks: sampleMinutes() }));
    const titles = e.rows.flatMap((r) => (r.kind === "table" ? [r.title] : []));
    expect(titles).toEqual(expect.arrayContaining(["Decisions at a glance"]));
    expect(e.rows.every((r) => r.kind === "table")).toBe(true);
    expect(e.more).toBe("Read the full minutes");
    // The meeting is over: no video link.
    expect(paperFactRows(e)).not.toContain("zoom.us");
    expect(e.openLabel).toBe("Read the full minutes");
    // The discussion is not in the email.
    expect(e.rows.some((r) => r.kind === "paragraph" || r.kind === "section")).toBe(false);
  });

  it("says when and where from the meeting, and links the video only when it is a web address", () => {
    const e = meetingPaperEmail(input());
    expect(e.when).toBe("Thursday, January 14, 2027 · 7:00 PM to 8:30 PM");
    expect(e.where).toBe("Clubhouse, 1033 Lenox Ave");
    expect(paperFactRows(e)).toContain('href="https://zoom.us/j/84213005512?pwd=Qm9hcmRSb29t"');
    expect(paperFactRows(e)).toMatch(/Date:.*Thursday, January 14, 2027<[\s\S]*Time:.*7:00 PM to 8:30 PM<[\s\S]*Location:.*Clubhouse[\s\S]*Zoom link:/);
    expect(paperFactRows({ ...e, joinUrl: "https://meet.example.com/zoom.us/j/1" })).toContain("Video link:");
    const odd = meetingPaperEmail(input({ meeting: { ...MEETING, virtual_url: "javascript:alert(1)" } }));
    expect(paperFactRows(odd)).not.toContain("href=");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref(' https://x.test/a"b ')).toBeNull();
  });

  it("the letter's title carries the date once", () => {
    expect(meetingPaperEmail(input()).letterTitle).toBe("Board of Directors Meeting: January 14, 2027");
    expect(meetingPaperEmail(input({ meeting: { ...MEETING, title: "Board Meeting: January 14, 2027" } })).letterTitle).toBe("Board Meeting: January 14, 2027");
    expect(meetingPaperEmail(input({ meeting: { ...MEETING, meeting_date: null } })).letterTitle).toBe("Board of Directors Meeting");
  });

  it("a revised paper says it was updated", () => {
    expect(meetingPaperEmail(input({ revised: true })).intro).toContain("was updated");
    expect(meetingPaperEmail(input()).intro).toBe("Below are the meeting's date, time and agenda.");
  });

  it("two links are named: open it, and the PDF", () => {
    const e = meetingPaperEmail(input());
    expect([e.openLabel, e.pdfLabel]).toEqual(["Open the agenda", "Download the PDF"]);
  });
});

describe("everything from a paper is escaped", () => {
  const evil = '<img src=x onerror=alert(1)> & "q"';
  const blocks: PaperBlock[] = [
    { id: "s", type: "section", title: evil },
    { id: "i", type: "item", text: evil, presenter: evil, note: evil, children: [] },
    { id: "p", type: "paragraph", text: `${evil}\n<b>line two</b>` },
    { id: "c", type: "callout", kind: "decisions", title: evil, rows: [{ id: "r", decision: evil, movedBy: evil, seconded: evil, result: "passed", tally: evil }] },
    { id: "n", type: "callout", kind: "note", title: evil, text: evil },
  ];
  it("agenda html has no live tags from the paper", () => {
    const e = meetingPaperEmail(input({ blocks, meeting: { ...MEETING, title: evil, location: evil } }));
    const html = paperEmailBodyHtml(e.rows) + paperFactRows(e);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;");
    expect(html).toContain("<br />&lt;b&gt;line two&lt;/b&gt;");
  });
  it("esc covers the five", () => expect(esc(`<&>"'`)).toBe("&lt;&amp;&gt;&quot;&#39;"));
});
