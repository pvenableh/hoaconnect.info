import { describe, it, expect } from "vitest";
import {
  audienceSummary,
  bodyIsEmpty,
  noticeProblem,
  noticeRecipients,
  presetCounts,
  scheduleConfirm,
  scheduleTime,
  sendConfirm,
} from "#core/shared/email/notice";

const members = [
  { id: "a", standing: "owner" as const },
  { id: "b", standing: "tenant" as const },
  { id: "c", standing: "owner" as const },
  { id: "d", standing: null },
];

describe("the phone notice's rules", () => {
  it("counts each preset the way standingFor sorts members", () => {
    expect(presetCounts(members)).toEqual({ all: 4, owners: 2, tenants: 1 });
    expect(noticeRecipients(members, "owners", [])).toEqual(["a", "c"]);
  });

  it("keeps only chosen people who are still members", () => {
    expect(noticeRecipients(members, "custom", ["b", "gone"])).toEqual(["b"]);
    expect(audienceSummary("custom", 1)).toBe("1 person");
    expect(audienceSummary("all", 4)).toBe("All members · 4");
  });

  it("treats an empty editor paragraph as no body", () => {
    expect(bodyIsEmpty("<p></p>")).toBe(true);
    expect(bodyIsEmpty("<p>&nbsp;</p>")).toBe(true);
    expect(bodyIsEmpty("<p>Water off</p>")).toBe(false);
  });

  it("needs words for a draft and recipients to send or schedule", () => {
    expect(noticeProblem({ subject: " ", body: "<p>x</p>", recipients: 3 }, "send")).toBe("subject");
    expect(noticeProblem({ subject: "Hi", body: "<p></p>", recipients: 3 }, "send")).toBe("body");
    expect(noticeProblem({ subject: "Hi", body: "<p>x</p>", recipients: 0 }, "schedule")).toBe("recipients");
    expect(noticeProblem({ subject: "Hi", body: "<p>x</p>", recipients: 0 }, "draft")).toBeNull();
  });

  it("refuses a schedule that is not ahead of now", () => {
    const now = new Date("2026-12-12T10:00").getTime();
    expect(scheduleTime("2026-12-12T09:00", now)).toEqual({ ok: false, reason: "Pick a time in the future" });
    expect(scheduleTime("2026-12-12T10:00", now).ok).toBe(false);
    expect(scheduleTime("", now)).toEqual({ ok: false, reason: "Pick a date and time" });
    expect(scheduleTime("2026-12-13T09:00", now).ok).toBe(true);
  });

  it("names the recipient count in every confirm", () => {
    expect(sendConfirm(42, " Water off ").title).toBe("Send to 42 members?");
    expect(sendConfirm(1, "x").title).toBe("Send to 1 member?");
    expect(scheduleConfirm(3, new Date("2026-12-13T09:00")).title).toBe("Schedule for 3 members?");
  });
});
