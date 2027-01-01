/** Which past meetings are missing an agenda or minutes (core/shared/meetings/missing-papers.ts). */
import { describe, it, expect } from "vitest";
import { fileKindOf, missingPapers, missingPapersLabel, suggestFileKind } from "#core/shared/meetings/missing-papers";

const NOW = new Date("2027-01-01T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const meet = (over: object = {}) => ({ status: "completed", meeting_date: ago(30), agenda: null, minutes: null, ...over });
const file = (filename_download: string, kind: unknown = null) => ({ kind, directus_files_id: { id: "f", filename_download } });

describe("what a file's name says", () => {
  it("reads the names communities use", () => {
    for (const n of ["1033-BOARDMEETING-MInutes-May29,2023pdf.pdf", "06-06-2023 Minutes.pdf", "2023-03-28-Minutes-Amended.pdf", "2023-01-03-Minutes"]) expect(suggestFileKind(n), n).toBe("minutes");
    for (const n of ["06-17-2026-AGENDA.pdf", "2023-12-30-Notice-and-Agenda.pdf"]) expect(suggestFileKind(n), n).toBe("agenda");
    for (const n of ["2022-01-17-Minutes-Attachment.pdf", "2022-02-04-Resolution.pdf", "budget.pdf", "", null, undefined]) expect(suggestFileKind(n), String(n)).toBe("other");
  });
  it("a stored label wins over the name; one it does not know is ignored", () => {
    expect(fileKindOf(file("Minutes.pdf", "other"))).toBe("other");
    expect(fileKindOf(file("Minutes.pdf", "nonsense"))).toBe("minutes");
  });
});

describe("missingPapers", () => {
  it("is both for a bare past meeting, and neither once written or attached", () => {
    expect(missingPapers(meet(), NOW)).toEqual(["agenda", "minutes"]);
    expect(missingPapers(meet({ agenda: "Budget", minutes: "Carried" }), NOW)).toEqual([]);
    expect(missingPapers(meet({ attachments: [file("a-agenda.pdf"), file("scan.pdf", "minutes")] }), NOW)).toEqual([]);
    expect(missingPapers(meet({ agenda: "  ", attachments: [{ kind: "minutes", directus_files_id: null }] }), NOW)).toEqual(["agenda", "minutes"]);
  });
  it("gives the minutes a week", () => {
    expect(missingPapers(meet({ meeting_date: ago(6) }), NOW)).toEqual(["agenda"]);
    expect(missingPapers(meet({ meeting_date: ago(7) }), NOW)).toEqual(["agenda", "minutes"]);
  });
  it("drops what is not available", () => {
    expect(missingPapers(meet({ agenda_unavailable: true }), NOW)).toEqual(["minutes"]);
    expect(missingPapers(meet({ agenda_unavailable: true, minutes_unavailable: true }), NOW)).toEqual([]);
  });
  it("leaves canceled, running, future and undated meetings alone", () => {
    for (const over of [{ status: "canceled" }, { status: "in_progress" }, { meeting_date: ago(-3) }, { meeting_date: null }, { meeting_date: "nope" }]) expect(missingPapers(meet(over), NOW)).toEqual([]);
  });
  it("says it in words", () => {
    expect(missingPapersLabel(["agenda", "minutes"])).toBe("No agenda or minutes");
    expect(missingPapersLabel(["minutes"])).toBe("No minutes");
    expect(missingPapersLabel([])).toBeNull();
  });
});
