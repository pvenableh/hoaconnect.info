import { describe, expect, it } from "vitest";
import { dockLabelForPath, hubLabelForPath, navEntriesFor, type NavContext } from "../../core/shared/nav/registry";
import { capabilitiesFor } from "../../core/shared/permissions";

describe("hubLabelForPath", () => {
  it.each([
    ["/admin/requests", "Work"],
    ["/admin/requests/123", "Work"],
    ["/admin/payments", "Money"],
    ["/payments", "Money"],
    ["/ledger", "Money"],
    ["/admin/ledger", "Board"],
    ["/admin/members", "Homes"],
    ["/admin/documents", "Community"],
    ["/documents", "Community"],
    ["/admin/files", "Community"],
    ["/meetings", "Community"],
    ["/governing", "Board"],
    ["/admin/activity", "Board"],
    ["/admin/users", "Setup"],
    ["/admin/settings/data", "Setup"],
  ])("%s sits in %s", (path, label) => {
    expect(hubLabelForPath(path)).toBe(label);
  });

  it.each([["/"], [""], ["/account"], ["/nowhere-in-the-registry"]])("%s names no hub", (path) => {
    expect(hubLabelForPath(path)).toBeNull();
  });
});

const person = (over: Partial<NavContext> = {}): NavContext => ({
  admin: false,
  capabilities: capabilitiesFor(["member"]),
  canWork: () => false,
  residency: "tenant",
  isEnabled: () => true,
  orgFlag: () => true,
  ...over,
});

describe("dockLabelForPath: the part of the viewer's own dock a page sits in", () => {
  const resident = navEntriesFor("member", person());
  it.each([
    ["/rules", "Community"],
    ["/governing", "Community"],
    ["/requests", "Community"],
    ["/requests/abc", "Community"],
    ["/projects", "Community"],
    ["/meetings", "Community"],
    ["/payments", "Money"],
    ["/ledger", "Money"],
    ["/board", "Board"],
    ["/responsibilities", "Board"],
  ])("a resident's %s reads %s", (path, label) => {
    expect(dockLabelForPath(path, "member", resident)).toBe(label);
  });

  it("an admin's dock is hubs: the hub, as before", () => {
    const admin = person({ admin: true, capabilities: capabilitiesFor(["admin"]), canWork: () => true });
    const entries = navEntriesFor("admin", admin);
    expect(dockLabelForPath("/rules", "admin", entries)).toBe("Board");
    expect(dockLabelForPath("/admin/requests", "admin", entries)).toBe("Work");
    expect(dockLabelForPath("/payments", "admin", entries)).toBe("Money");
  });

  it("a manager's inquiries are Work; a page outside the dock falls back to the registry", () => {
    const mgr = person({ residency: "none", canWork: (k) => k === "inquiries" });
    const entries = navEntriesFor("manager", mgr);
    expect(dockLabelForPath("/manage/inquiries", "manager", entries)).toBe("Work");
    expect(dockLabelForPath("/meetings", "manager", entries)).toBe("Community");
  });

  it("the home and an unknown page name nothing", () => {
    expect(dockLabelForPath("/", "member", resident)).toBeNull();
    expect(dockLabelForPath("/account", "member", resident)).toBeNull();
  });
});
