import { describe, expect, it } from "vitest";
import { hubLabelForPath } from "../../core/shared/nav/registry";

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
