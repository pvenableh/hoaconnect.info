import { describe, it, expect } from "vitest";
import { computeLessons, MAX_LESSONS, type LessonRow } from "#core/shared/ai/lessons";

let n = 0;
/** Rows newest first, one minute apart, so order is unambiguous. */
function row(type: string, status: string, feedback: unknown = null, extra: Partial<LessonRow> = {}): LessonRow {
  n += 1;
  return {
    action_type: type,
    status,
    feedback,
    decided_at: new Date(Date.UTC(2026, 11, 1, 12, 0) - n * 60_000).toISOString(),
    ...extra,
  };
}
const skip = (type: string, reason?: string) => row(type, "rejected", reason ? { reason } : null);
const edited = (type: string, ...fields: string[]) =>
  row(type, "executed", { edits: fields.map((field) => ({ field, from: "a", to: "b" })) });

describe("computeLessons: skips", () => {
  it("says which reason when 3 of the last 4 share one", () => {
    const lessons = computeLessons([
      skip("notify_board", "not_needed"),
      skip("notify_board", "not_needed"),
      row("notify_board", "executed"),
      skip("notify_board", "not_needed"),
    ]);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      id: "skip:notify_board:not_needed",
      kind: "skip",
      text: "You skipped 3 of the last 4 'Notify the board' proposals as not needed.",
      count: 3,
      of: 4,
    });
  });
  it("writes a phrase for each reason", () => {
    const text = (reason: string) =>
      computeLessons([skip("send_email", reason), skip("send_email", reason), skip("send_email", reason)])[0]!.text;
    expect(text("wrong_details")).toMatch(/because the details were wrong\.$/);
    expect(text("wrong_person")).toMatch(/because they named the wrong person\.$/);
    expect(text("not_now")).toMatch(/because it was not the right time\.$/);
  });
  it("still notes repeated skips when the reasons differ or are missing", () => {
    const [l] = computeLessons([skip("send_email", "not_now"), skip("send_email"), skip("send_email", "wrong_person")]);
    expect(l).toMatchObject({ id: "skip:send_email:any", text: "You skipped 3 of the last 3 'Send an email' proposals.", count: 3 });
  });
  it("says nothing for two skips", () => {
    expect(computeLessons([skip("send_email", "not_now"), skip("send_email", "not_now")])).toEqual([]);
  });
  it("only looks at the last four", () => {
    // Two newest approved, so the older three skips fall outside the window.
    const rows = [row("create_task", "executed"), row("create_task", "executed"), skip("create_task", "not_now"), skip("create_task", "not_now"), skip("create_task", "not_now")];
    expect(computeLessons(rows)).toEqual([]);
  });
  it("orders by decided_at, not by input order", () => {
    const old = (i: number): LessonRow => ({ action_type: "create_task", status: "rejected", feedback: { reason: "not_now" }, decided_at: `2026-01-0${i}T00:00:00Z` });
    const fresh = (i: number): LessonRow => ({ action_type: "create_task", status: "executed", decided_at: `2026-02-0${i}T00:00:00Z` });
    expect(computeLessons([old(1), old(2), old(3), fresh(1), fresh(2)])).toEqual([]);
  });
  it("ignores pending rows, rows the sweep expired, and other types", () => {
    const rows = [
      row("send_email", "pending"),
      row("send_email", "rejected", { reason: "not_now" }, { auto_expired: true }),
      skip("send_email", "not_now"),
      skip("send_email", "not_now"),
      skip("create_task", "not_now"),
    ];
    expect(computeLessons(rows)).toEqual([]);
  });
});

describe("computeLessons: edits", () => {
  it("notes the field changed on 3 of the last 5", () => {
    const lessons = computeLessons([
      edited("schedule_meeting", "meeting_date"),
      row("schedule_meeting", "executed"),
      edited("schedule_meeting", "meeting_date", "agenda"),
      edited("schedule_meeting", "meeting_date"),
      row("schedule_meeting", "executed"),
    ]);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      id: "edit:schedule_meeting:meeting_date",
      kind: "edit",
      text: "You usually change the time on a scheduled meeting.",
      count: 3,
      of: 5,
    });
  });
  it("counts a field once per card even when nested paths repeat", () => {
    const rows = [1, 2].map(() => edited("send_email", "items.0.amount", "items.1.amount")).concat([edited("send_email", "items.0.amount")]);
    expect(computeLessons(rows).map((l) => l.id)).toEqual(["edit:send_email:items"]);
  });
  it("falls back to plain words for an unknown field and type", () => {
    const rows = [1, 2, 3].map(() => edited("mystery_thing", "due_by"));
    expect(computeLessons(rows)[0]!.text).toBe("You usually change the due by on a 'mystery thing' proposal.");
  });
  it("says nothing for two edits", () => {
    expect(computeLessons([edited("send_email", "subject"), edited("send_email", "subject")])).toEqual([]);
  });
});

describe("computeLessons: the set", () => {
  it("returns nothing for no rows or rows without feedback", () => {
    expect(computeLessons([])).toEqual([]);
    expect(computeLessons([row("send_email", "executed", "junk"), row("send_email", "executed", { edits: "x" })])).toEqual([]);
  });
  it("keeps at most 8, strongest first, with stable unique ids", () => {
    const types = ["create_task", "add_comment", "create_request", "assign_request", "log_violation", "assign_vendor", "set_due_date", "notify_board", "send_email", "schedule_meeting"];
    const rows = types.flatMap((t, i) => {
      const reps = i < 2 ? 4 : 3;
      return Array.from({ length: reps }, () => skip(t, "not_now"));
    });
    const lessons = computeLessons(rows);
    expect(lessons).toHaveLength(MAX_LESSONS);
    expect(new Set(lessons.map((l) => l.id)).size).toBe(MAX_LESSONS);
    expect(lessons[0]!.count).toBe(4);
    expect(lessons[0]!.of).toBe(4);
    expect(computeLessons(rows).map((l) => l.id)).toEqual(lessons.map((l) => l.id));
  });
  it("gives the same ids however the rows are ordered", () => {
    const rows = [skip("notify_board", "not_needed"), skip("notify_board", "not_needed"), skip("notify_board", "not_needed")];
    expect(computeLessons([...rows].reverse()).map((l) => l.id)).toEqual(computeLessons(rows).map((l) => l.id));
  });
});
