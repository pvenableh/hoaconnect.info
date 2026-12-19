import { describe, expect, it } from "vitest";
import { appLabelForPath, appPagesFor, type NavContext } from "../../core/shared/nav/registry";
import { capabilitiesFor } from "../../core/shared/permissions";

describe("appLabelForPath with no viewer: the registry's own placing", () => {
  it.each([
    ["/admin/requests", "Work"],
    ["/admin/requests/123", "Work"],
    ["/admin/payments", "Money"],
    ["/payments", "Money"],
    ["/ledger", "Community"],
    ["/admin/ledger", "Community"],
    ["/admin/members", "Homes"],
    ["/admin/documents", "Community"],
    ["/documents", "Community"],
    ["/admin/files", "Community"],
    ["/meetings", "Community"],
    ["/governing", "Community"],
    ["/admin/activity", "Today"],
    ["/admin/users", "Setup"],
    ["/admin/settings/data", "Setup"],
  ])("%s sits in %s", (path, label) => {
    expect(appLabelForPath(path)).toBe(label);
  });

  it.each([["/"], [""], ["/account"], ["/nowhere-in-the-registry"]])("%s names no hub", (path) => {
    expect(appLabelForPath(path)).toBeNull();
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

describe("appLabelForPath: where the viewer's own app lists file a page", () => {
  const resident = appPagesFor("member", person());
  it.each([
    ["/rules", "Community"],
    ["/governing", "Community"],
    ["/requests", "Work"],
    ["/requests/abc", "Work"],
    ["/projects", "Work"],
    ["/meetings", "Community"],
    ["/payments", "Money"],
    ["/ledger", "Community"],
    ["/board", "Community"],
    ["/responsibilities", "Community"],
  ])("a resident's %s reads %s", (path, label) => {
    expect(appLabelForPath(path, resident)).toBe(label);
  });

  it("an admin sees the app for every Community page: no Board heading", () => {
    const admin = person({ admin: true, capabilities: capabilitiesFor(["admin"]), canWork: () => true });
    const lists = appPagesFor("admin", admin);
    expect(appLabelForPath("/rules", lists)).toBe("Community");
    expect(appLabelForPath("/board", lists)).toBe("Community");
    expect(appLabelForPath("/admin/requests", lists)).toBe("Work");
    expect(appLabelForPath("/payments", lists)).toBe("Money");
  });

  it("a manager's inquiries are Work; a page outside their lists falls back to the registry", () => {
    const lists = appPagesFor("manager", person({ residency: "none", canWork: (k) => k === "inquiries" }));
    expect(appLabelForPath("/manage/inquiries", lists)).toBe("Work");
    expect(appLabelForPath("/meetings", lists)).toBe("Community");
  });

  it("the home and an unknown page name nothing", () => {
    expect(appLabelForPath("/", resident)).toBeNull();
    expect(appLabelForPath("/account", resident)).toBeNull();
  });
});
