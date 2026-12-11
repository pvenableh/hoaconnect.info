import { describe, expect, it } from "vitest";
import { badgeCountsFor } from "../../core/app/composables/useAppNav";

describe("badgeCountsFor", () => {
  it("badges Pay with what is due now, not with payment notices", () => {
    const notices = [
      { type: "payment", isRead: false },
      { type: "payment", isRead: false },
      { type: "payment", isRead: true },
    ];
    const counts = badgeCountsFor(notices, 0, 0, 1);
    expect(counts.pay).toBe(1);
    expect(counts.payments).toBe(2);
  });

  it("leaves Pay unbadged when nothing is due, however many notices are unread", () => {
    const counts = badgeCountsFor([{ type: "payment", isRead: false }], 0, 0, 0);
    expect(counts.pay).toBeUndefined();
  });

  it("badges Messages, not Community, with unread channel messages", () => {
    const counts = badgeCountsFor([{ type: "announcement", isRead: false }], 4, 0, 0);
    expect(counts.messages).toBe(4);
    expect(counts.community).toBe(1);
  });

  it("leaves Messages unbadged with nothing unread", () => {
    expect(badgeCountsFor([], 0, 0, 0).messages).toBeUndefined();
  });
});
