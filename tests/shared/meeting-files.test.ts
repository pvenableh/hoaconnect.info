/**
 * Which meeting files get the `record-meeting` mark (core/shared/meetings/files.ts):
 * the selection both the write path (meeting-files.ts) and
 * scripts/mark-meeting-files.ts use.
 */
import { describe, it, expect } from "vitest";
import { planMeetingFileMarks, meetingFileIds, MEETING_FILE_MARK } from "#core/shared/meetings/files";
import { isPublicFile } from "../../scripts/lib/public-files";

describe("planMeetingFileMarks", () => {
  it("marks an unmarked file, image or not, and notes a description it replaces", () => {
    const plan = planMeetingFileMarks([
      { id: "a", description: null },
      { id: "b" },
      { id: "c", description: "Agenda, page 2" },
    ]);
    expect(plan.mark).toEqual(["a", "b", "c"]);
    expect(plan.replacesDescription).toEqual([{ id: "c", description: "Agenda, page 2" }]);
  });

  it("is idempotent: a file already marked is counted, not marked again", () => {
    const plan = planMeetingFileMarks([{ id: "a", description: MEETING_FILE_MARK }]);
    expect(plan.mark).toEqual([]);
    expect(plan.marked).toEqual(["a"]);
  });

  it("leaves a file with another mark alone and lists it", () => {
    const plan = planMeetingFileMarks([
      { id: "g", description: "governing-original" },
      { id: "s", description: "support-attachment" },
      { id: "d", description: "record-decision" },
    ]);
    expect(plan.mark).toEqual([]);
    expect(plan.otherMark.map((f) => f.id)).toEqual(["g", "s", "d"]);
  });

  it("reports a file something else also names, and does not mark it", () => {
    const plan = planMeetingFileMarks(
      [{ id: "a" }, { id: "b" }],
      new Map([["a", ["hoa_documents", "hoa_emails_files", "hoa_documents"]]])
    );
    expect(plan.mark).toEqual(["b"]);
    expect(plan.shared).toEqual([{ id: "a", with: ["hoa_documents", "hoa_emails_files"] }]);
  });

  it("counts a file once however many meetings name it", () => {
    expect(planMeetingFileMarks([{ id: "a" }, { id: "a" }]).mark).toEqual(["a"]);
  });

  it("a marked image is no longer public", () => {
    expect(isPublicFile({ type: "image/png", description: null })).toBe(true);
    expect(isPublicFile({ type: "image/png", description: MEETING_FILE_MARK })).toBe(false);
  });
});

describe("meetingFileIds", () => {
  it("collects notices, recordings and attachment links, once each", () => {
    expect(
      meetingFileIds(
        [
          { notice_file: "n1", recording_file: "r1" },
          { notice_file: { id: "n2" }, recording_file: null },
        ],
        [{ directus_files_id: "a1" }, { directus_files_id: "n1" }, { directus_files_id: null }]
      )
    ).toEqual(["n1", "r1", "n2", "a1"]);
  });
});
