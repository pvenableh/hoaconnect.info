import { describe, expect, it } from "vitest";
import {
  UNLINKED_FILTER,
  byStatus,
  formatUnits,
  isUnlinked,
  keepsUnlinked,
  memberStatusTone,
  onboardingHint,
  onboardingTone,
  rosterView,
  statusCounts,
  unlinkedActive,
} from "../../core/shared/members/roster-filters";

const unit = (n: string, primary = false) => ({ is_primary_unit: primary, unit_id: { id: `u${n}`, unit_number: n } });
const rows = [
  { id: "1", first_name: "Ava", last_name: "Bennett", status: "active", units: [unit("101")] },
  { id: "2", first_name: "Cal", last_name: "Adams", status: "active", units: [] },
  { id: "3", first_name: "Dee", last_name: "Cole", status: "inactive", units: [unit("102"), unit("103", true)] },
  { id: "4", first_name: "Eli", last_name: "Diaz", status: "pending", units: [unit("104")] },
  { id: "5", first_name: "Fay", last_name: "Evans", status: "archived", units: [unit("105")] },
];
const states: Record<string, "account" | "invited" | "not_invited"> = { "1": "account", "2": "not_invited", "3": "invited", "4": "not_invited", "5": "account" };
const read = { stateOf: (m: { id: string }) => states[m.id], typeOf: () => "" };
const byName = { key: "name" as const, dir: "asc" as const };
const ids = (r: { id: string }[]) => r.map((m) => m.id);

describe("roster filters", () => {
  it("Show: Current is active, inactive and pending; archived only by asking", () => {
    expect(ids(byStatus(rows, "current"))).toEqual(["1", "2", "3", "4"]);
    expect(ids(byStatus(rows, "archived"))).toEqual(["5"]);
    expect(byStatus(rows, "all")).toHaveLength(5);
  });

  it("counts every Show option, so archived records are visibly there", () => {
    expect(statusCounts(rows)).toEqual({ all: 5, current: 4, active: 2, inactive: 1, pending: 1, archived: 1 });
  });

  it("Portal narrows by onboarding and never by status", () => {
    const f = { status: "current" as const, portal: "not_invited" as const, unlinkedOnly: false };
    expect(ids(rosterView(rows, f, byName, read))).toEqual(["2", "4"]);
  });

  it("unlinked: active members with no unit, and the alert's filter shows exactly them", () => {
    expect(isUnlinked(rows[1]!)).toBe(true);
    expect(isUnlinked({ status: "inactive", units: [] })).toBe(false);
    expect(ids(unlinkedActive(rows))).toEqual(["2"]);
    expect(ids(rosterView(rows, UNLINKED_FILTER, byName, read))).toEqual(["2"]);
    expect(keepsUnlinked(UNLINKED_FILTER)).toBe(true);
    expect(keepsUnlinked({ status: "current", portal: "all" })).toBe(false);
    expect(keepsUnlinked({ status: "active", portal: "invited" })).toBe(false);
  });

  it("sorts by last name by default, and descending on request", () => {
    const f = { status: "all" as const, portal: "all" as const, unlinkedOnly: false };
    expect(ids(rosterView(rows, f, byName, read))).toEqual(["2", "1", "3", "4", "5"]);
    expect(ids(rosterView(rows, f, { key: "name", dir: "desc" }, read))).toEqual(["5", "4", "3", "1", "2"]);
  });

  it("names the units: one, the primary with a count, or N/A", () => {
    expect(formatUnits(rows[0]!)).toBe("101");
    expect(formatUnits(rows[2]!)).toBe("103 (+1 more)");
    expect(formatUnits(rows[1]!)).toBe("N/A");
  });

  it("tones and hints", () => {
    expect(memberStatusTone("active")).toBe("good");
    expect(memberStatusTone("archived")).toBe("neutral");
    expect(memberStatusTone("pending")).toBe("warn");
    expect(onboardingTone("invited")).toBe("info");
    expect(onboardingTone(undefined)).toBe("neutral");
    const base = { label: "", invitationId: null, invitedAt: null, lastInvitationStatus: null, expired: false };
    const fmt = (iso: string) => iso.slice(0, 10);
    expect(onboardingHint(null, fmt)).toBe("");
    expect(onboardingHint({ ...base, state: "account" }, fmt)).toBe("Has signed up and can log in.");
    expect(onboardingHint({ ...base, state: "invited", invitedAt: "2026-12-01T00:00:00Z", expired: true }, fmt)).toBe(
      "Invited, and the invitation has expired — resend it from the Pending tab. Sent 2026-12-01.",
    );
    expect(onboardingHint({ ...base, state: "not_invited", lastInvitationStatus: "canceled" }, fmt)).toMatch(/canceled/);
    expect(onboardingHint({ ...base, state: "not_invited" }, fmt)).toBe("No account and no invitation outstanding.");
  });
});
