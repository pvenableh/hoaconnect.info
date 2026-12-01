import { describe, expect, it } from "vitest";
import {
  goLiveHint,
  setupProgress,
  workspaceHome,
  type SetupCounts,
  type WorkspaceHome,
} from "#core/shared/home/setup-progress";

type Who = { workspaceUser: boolean; admin: boolean; previewingMember: boolean };
const ADMIN: Who = { workspaceUser: true, admin: true, previewingMember: false };
const PREVIEWING: Who = { workspaceUser: true, admin: true, previewingMember: true };
const MEMBER: Who = { workspaceUser: true, admin: false, previewingMember: false };
const VISITOR: Who = { workspaceUser: false, admin: false, previewingMember: false };

describe("workspaceHome — which home /{slug} renders", () => {
  const cases: [string, Who, "setting_up" | "running" | null, WorkspaceHome][] = [
    ["admin, setting up", ADMIN, "setting_up", "checklist"],
    ["admin, running", ADMIN, "running", "dashboard"],
    ["admin, progress unreadable", ADMIN, null, "dashboard"],
    ["admin previewing the member view, setting up", PREVIEWING, "setting_up", "member"],
    ["admin previewing the member view, running", PREVIEWING, "running", "member"],
    ["member, setting up", MEMBER, "setting_up", "member"],
    ["member, running", MEMBER, "running", "member"],
    ["visitor, setting up", VISITOR, "setting_up", "public"],
    ["visitor, running", VISITOR, "running", "public"],
  ];
  it.each(cases)("%s → %s", (_name, who, state, home) => {
    expect(workspaceHome({ ...who, state })).toBe(home);
  });
});

describe("goLiveHint — why Go live is off", () => {
  const counts: SetupCounts = { units: 40, members: 5, invitations: 0, boardSeats: 0, duesSchedules: 0 };
  const org = { declared_units: 40, modules: { payments: true }, connect_onboarding_status: "pending" };

  it("names the open required steps", () => {
    expect(goLiveHint(setupProgress(org, counts))).toBe("2 steps left: Payouts connected, First dues schedule");
  });

  it("says one step in the singular", () => {
    expect(goLiveHint(setupProgress({ ...org, connect_onboarding_status: "active" }, counts))).toBe(
      "1 step left: First dues schedule",
    );
  });

  it("is null when every required step is done (optional ones do not block)", () => {
    const p = setupProgress({ ...org, connect_onboarding_status: "active" }, { ...counts, duesSchedules: 1 });
    expect(p.canGoLive).toBe(true);
    expect(goLiveHint(p)).toBeNull();
  });

  it("is null once running, even with a step come undone", () => {
    expect(goLiveHint(setupProgress({ ...org, launched_at: "2026-12-01T00:00:00Z" }, counts))).toBeNull();
  });
});
