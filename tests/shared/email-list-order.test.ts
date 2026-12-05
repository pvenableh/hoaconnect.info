import { describe, it, expect } from "vitest";
import { emailListDate, sortEmailList } from "#core/shared/email/list-order";

const imported = "2026-08-22T21:30:00.000Z";

describe("emailListDate", () => {
  it("is the send time of a sent email, the due time of a scheduled one, the writing of a draft", () => {
    const e = { date_created: imported, sent_at: "2024-11-04T15:56:00.000Z", scheduled_at: "2027-01-01T12:00:00.000Z" };
    expect(emailListDate({ ...e, status: "sent" })).toBe(e.sent_at);
    expect(emailListDate({ ...e, status: "scheduled" })).toBe(e.scheduled_at);
    expect(emailListDate({ ...e, status: "draft" })).toBe(imported);
  });

  it("falls back to the writing when the time is missing", () => {
    expect(emailListDate({ status: "sent", date_created: imported, sent_at: null })).toBe(imported);
    expect(emailListDate({ status: "sent" })).toBeNull();
  });
});

describe("sortEmailList", () => {
  it("orders by that date, newest first, not by when the row was written", () => {
    const rows = [
      { id: "old", status: "sent", date_created: "2026-08-22T21:31:00.000Z", sent_at: "2023-06-18T17:19:00.000Z" },
      { id: "draft", status: "draft", date_created: "2026-05-01T00:00:00.000Z" },
      { id: "undated", status: "sent" },
      { id: "new", status: "sent", date_created: imported, sent_at: "2026-02-11T18:13:00.000Z" },
      { id: "due", status: "scheduled", date_created: "2020-01-01T00:00:00.000Z", scheduled_at: "2027-01-01T12:00:00.000Z" },
    ];
    expect(sortEmailList(rows).map((r) => r.id)).toEqual(["due", "draft", "new", "old", "undated"]);
    expect(rows[0]!.id).toBe("old");
  });
});
