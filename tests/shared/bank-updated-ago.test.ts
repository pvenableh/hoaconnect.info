import { describe, expect, it } from "vitest";
import { updatedAgo } from "../../app/components/Bank/bank";

const now = Date.parse("2026-12-17T12:00:00Z");
const ago = (minutes: number) => updatedAgo(new Date(now - minutes * 60_000).toISOString(), now);

describe("updatedAgo", () => {
  it("says how long ago the last sync was, in whole units", () => {
    expect(ago(0)).toBe("Updated just now");
    expect(ago(1)).toBe("Updated 1 minute ago");
    expect(ago(125)).toBe("Updated 2 hours ago");
    expect(ago(60 * 24 * 3)).toBe("Updated 3 days ago");
  });
});
