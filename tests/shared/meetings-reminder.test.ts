/**
 * The meetings page's next meeting and its reminder (docs/plan-ux-rollout.md
 * W11.1): which meeting leads and the confirm's words.
 */
import { describe, it, expect } from "vitest";
import { canRemind, nextMeeting, reminderConfirm } from "../../core/shared/meetings/reminder";

const NOW = new Date("2026-12-12T15:00:00");

describe("nextMeeting", () => {
  const m = (id: string, date: string | null, status = "scheduled") => ({ id, meeting_date: date, status });

  it("is the soonest scheduled meeting still ahead", () => {
    const list = [m("late", "2027-02-01T18:00:00"), m("soon", "2026-12-20T18:00:00"), m("past", "2026-12-01T18:00:00")];
    expect(nextMeeting(list, NOW)?.id).toBe("soon");
  });

  it("skips completed and canceled meetings and those without a date", () => {
    const list = [m("done", "2026-12-20T18:00:00", "completed"), m("off", "2026-12-21T18:00:00", "canceled"), m("nodate", null)];
    expect(nextMeeting(list, NOW)).toBeNull();
  });

  it("keeps a meeting in progress earlier today", () => {
    const list = [m("now", "2026-12-12T09:00:00", "in_progress"), m("soon", "2026-12-20T18:00:00")];
    expect(nextMeeting(list, NOW)?.id).toBe("now");
  });

  it("does not keep a scheduled meeting whose time has passed", () => {
    expect(nextMeeting([m("earlier", "2026-12-12T09:00:00")], NOW)).toBeNull();
  });
});

describe("canRemind", () => {
  it("needs a published, scheduled (or started) meeting", () => {
    expect(canRemind({ id: "a", is_published: true, status: "scheduled" })).toBe(true);
    expect(canRemind({ id: "a", is_published: true, status: "in_progress" })).toBe(true);
    expect(canRemind({ id: "a", is_published: false, status: "scheduled" })).toBe(false);
    expect(canRemind({ id: "a", is_published: true, status: "canceled" })).toBe(false);
    expect(canRemind(null)).toBe(false);
  });
});

describe("the reminder's words", () => {
  it("the confirm names the count", () => {
    expect(reminderConfirm(1, "Board meeting").title).toBe("Remind 1 member?");
    const c = reminderConfirm(12, " Annual meeting ");
    expect(c.title).toBe("Remind 12 members?");
    expect(c.body).toContain("“Annual meeting”");
    expect(c.confirmLabel).toBe("Send");
  });
});
