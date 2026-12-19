import { describe, expect, it } from "vitest";
import type { InboxRow } from "#core/shared/threads/rules";
import { channelIdOf, filterInbox, followIdOf, inboxIcon, inboxLine, inboxWhen } from "#core/shared/threads/inbox-view";

const row = (over: Partial<InboxRow> = {}): InboxRow => ({
  id: "follow:1",
  kind: "record",
  collection: "hoa_requests",
  targetId: "r1",
  title: "Leaking roof",
  path: "/requests/r1",
  actor: "Dana Reyes",
  at: "2026-12-18T10:00:00.000Z",
  unread: true,
  muted: false,
  ...over,
});

describe("inbox rows", () => {
  it("draws the record type's icon, a lock for the board room, a person for a direct message", () => {
    expect(inboxIcon(row())).toBe("lucide:clipboard-list");
    expect(inboxIcon(row({ collection: "hoa_unknown" }))).toBe("lucide:message-circle");
    expect(inboxIcon(row({ kind: "board", collection: null }))).toBe("lucide:lock");
    expect(inboxIcon(row({ kind: "dm", collection: null }))).toBe("lucide:user-round");
  });

  it("says who replied, in plain words", () => {
    expect(inboxLine(row())).toBe("Dana Reyes replied");
    expect(inboxLine(row({ actor: null }))).toBe("New reply");
    expect(inboxLine(row({ mentioned: true }))).toBe("Dana Reyes mentioned you");
    expect(inboxLine(row({ mentioned: true, actor: null }))).toBe("Mentioned you");
    // My own last comment never reads as a mention.
    expect(inboxLine(row({ mentioned: true, actor: "You" }))).toBe("You replied");
    expect(inboxLine(row({ mentioned: true, kind: "dm", actor: null }))).toBe("Direct message");
    expect(inboxLine(row({ kind: "board", actor: null }))).toBe("Board only");
    expect(inboxLine(row({ kind: "dm", actor: null }))).toBe("Direct message");
  });

  it("Unread keeps what the badge counts: unread and not muted", () => {
    const rows = [row({ id: "follow:a" }), row({ id: "follow:b", unread: false }), row({ id: "follow:c", muted: true })];
    expect(filterInbox(rows, "unread").map((r) => r.id)).toEqual(["follow:a"]);
    expect(filterInbox(rows, "all")).toHaveLength(3);
  });

  it("reads the follow or channel id off a row", () => {
    expect(followIdOf(row())).toBe("1");
    expect(channelIdOf(row())).toBeNull();
    expect(channelIdOf(row({ id: "channel:c9" }))).toBe("c9");
    expect(followIdOf(row({ id: "channel:c9" }))).toBeNull();
  });
});

describe("inboxWhen", () => {
  const now = new Date(2026, 11, 18, 15, 0, 0);
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  it("is short and plain", () => {
    expect(inboxWhen(null, now)).toBe("");
    expect(inboxWhen(ago(20_000), now)).toBe("Just now");
    expect(inboxWhen(ago(5 * 60_000), now)).toBe("5m");
    expect(inboxWhen(ago(3 * 3_600_000), now)).toBe("3h");
    expect(inboxWhen(new Date(2026, 11, 17, 9).toISOString(), now)).toBe("Yesterday");
    expect(inboxWhen(new Date(2026, 11, 14, 9).toISOString(), now)).toBe("Mon");
    expect(inboxWhen(new Date(2026, 11, 3, 9).toISOString(), now)).toBe("Dec 3");
    expect(inboxWhen(new Date(2025, 11, 3, 9).toISOString(), now)).toBe("Dec 3, 2025");
  });
});
