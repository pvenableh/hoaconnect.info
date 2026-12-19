import { describe, expect, it } from "vitest";
import { badgeCountsFor } from "../../core/app/composables/useAppNav";
import { countUnreadFollows, messagesUnreadTotal } from "../../core/app/composables/useMessagesUnread";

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

  it("badges Messages, not Community, with the one Messages number", () => {
    const counts = badgeCountsFor([{ type: "announcement", isRead: false }], 4, 0, 0);
    expect(counts.messages).toBe(4);
    expect(counts.community).toBe(1);
  });

  it("leaves Messages unbadged with nothing unread", () => {
    expect(badgeCountsFor([], 0, 0, 0).messages).toBeUndefined();
  });

  it("makes Messages one number: unread follow rows plus channel unread", () => {
    const follows = countUnreadFollows([
      { unread: true, muted: false },
      { unread: true, muted: true },
      { unread: false, muted: false },
      { unread: true },
    ]);
    expect(follows).toBe(2);
    const total = messagesUnreadTotal(follows, 3);
    expect(total).toBe(5);
    expect(badgeCountsFor([], total, 0, 0).messages).toBe(5);
    expect(messagesUnreadTotal(-1, Number.NaN)).toBe(0);
  });
});
