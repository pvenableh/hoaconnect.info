import { describe, expect, it } from "vitest";
import { lastSeen } from "../../core/shared/members/last-seen";

const now = new Date(2026, 11, 2, 1, 0); // Dec 2 2026, 1:00 am local

describe("lastSeen", () => {
  it("says loading while the lookup runs", () => {
    expect(lastSeen("loading", "u1", now)).toEqual({ kind: "loading" });
  });

  it("says nothing when the lookup failed, never 'Never'", () => {
    expect(lastSeen(null, "u1", now)).toEqual({ kind: "unknown" });
  });

  it("says nothing for a member with no sign-in or one the map does not list", () => {
    expect(lastSeen({ u1: null }, null, now)).toEqual({ kind: "unknown" });
    expect(lastSeen({ u1: null }, "u2", now)).toEqual({ kind: "unknown" });
  });

  it("says 'Never signed in' for a listed sign-in with no last access", () => {
    expect(lastSeen({ u1: null }, "u1", now)).toEqual({ kind: "never", label: "Never signed in" });
  });

  it.each([
    [new Date(2026, 11, 2, 0, 30), "Last seen today"],
    [new Date(2026, 11, 1, 23, 0), "Last seen yesterday"],
    [new Date(2026, 10, 28, 12, 0), "Last seen 4 days ago"],
    [new Date(2026, 9, 3, 12, 0), "Last seen Oct 3"],
    [new Date(2025, 9, 3, 12, 0), "Last seen Oct 3, 2025"],
  ])("labels %s as %s", (at, label) => {
    const r = lastSeen({ u1: at.toISOString() }, "u1", now);
    expect(r.kind).toBe("seen");
    expect(r.kind === "seen" && r.label).toBe(label);
  });

  it("says nothing for an unreadable date", () => {
    expect(lastSeen({ u1: "not a date" }, "u1", now)).toEqual({ kind: "unknown" });
  });
});
