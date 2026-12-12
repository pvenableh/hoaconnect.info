/**
 * The meetings page's next meeting and its reminder (docs/plan-ux-rollout.md
 * W11.1): which meeting leads, who a reminder reaches, the confirm's words.
 */
import { describe, it, expect } from "vitest";
import {
  boardIdsOn,
  canRemind,
  nextMeeting,
  reminderConfirm,
  reminderDraft,
  reminderRecipients,
} from "../../core/shared/meetings/reminder";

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

describe("reminderRecipients", () => {
  const members = [
    { id: "o1", email: "o1@x.test", standing: "owner" as const },
    { id: "o2", email: null, standing: "owner" as const },
    { id: "t1", email: "t1@x.test", standing: "tenant" as const },
    { id: "n1", email: "n1@x.test", standing: null },
  ];
  const terms = [
    { hoa_member: { id: "n1" }, term_start: "2026-01-01", term_end: "2027-01-01" },
    { hoa_member: { id: "t1" }, term_start: "2020-01-01", term_end: "2021-01-01" },
  ];
  const board = boardIdsOn(terms, new Date("2026-12-20"));

  it("only reaches members with an email", () => {
    expect(reminderRecipients(members, "all", board)).toEqual(["o1", "t1", "n1"]);
    expect(reminderRecipients(members, null, board)).toEqual(["o1", "t1", "n1"]);
  });

  it("follows the meeting's audience", () => {
    expect(reminderRecipients(members, "owners", board)).toEqual(["o1"]);
    expect(reminderRecipients(members, "tenants", board)).toEqual(["t1"]);
    expect(reminderRecipients(members, "board_members", board)).toEqual(["n1"]);
  });

  it("counts a board seat on the meeting's day, not one that ended", () => {
    expect([...board]).toEqual(["n1"]);
    expect([...boardIdsOn(terms, new Date("2020-06-01"))]).toEqual(["t1"]);
  });

  it("reaches no one for an unknown audience", () => {
    expect(reminderRecipients(members, "guests", board)).toEqual([]);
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

  it("the draft names the meeting, when, where and the agenda", () => {
    const d = reminderDraft(
      { id: "a", title: "Board meeting", meeting_date: "2026-12-20T18:00:00", location: "Clubhouse" },
      { community: "Harborview Lofts", agenda: ["Budget", "Roof"], link: "https://x.test/demo/meetings" },
    );
    expect(d.subject).toMatch(/^Reminder: Board meeting, Sunday, December 20/);
    expect(d.message).toContain("A reminder from Harborview Lofts: Board meeting is Sunday, December 20");
    expect(d.message).toContain(", at Clubhouse.");
    expect(d.message).toContain("On the agenda:\n• Budget\n• Roof");
    expect(d.message).toContain("https://x.test/demo/meetings");
  });
});
