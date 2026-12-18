import { describe, it, expect } from "vitest";
import { RESIDENT_FEATURES, residentFeatures, residentsCopy, residentsAction, residentsSectionDraws } from "#core/shared/landing/resident-features";
import { ALL_MODULE_KEYS } from "#core/shared/features/module-keys";

const keys = (org: Parameters<typeof residentFeatures>[0]) => residentFeatures(org).map((f) => f.key);

describe("the residents section's features", () => {
  it("names only feature keys that exist", () => {
    for (const f of RESIDENT_FEATURES) expect(ALL_MODULE_KEYS).toContain(f.key);
  });
  it("keeps the plan's order", () => {
    expect(keys({ modules: {} })).toEqual(["payments", "financial_reports", "documents", "meetings", "requests", "rules", "polls", "directory"]);
  });
  it("puts Ask the HOA last, under ai_ask", () => {
    expect(RESIDENT_FEATURES.at(-1)).toMatchObject({ key: "ai_ask", name: "Ask the HOA" });
    expect(keys({ modules: { payments: false, projects: false } }).at(-1)).toBe("ai_ask");
  });
  it("leaves Ask the HOA out when it, or the assistant above it, is off or locked", () => {
    expect(keys({ modules: { payments: false, ai_ask: false } })).not.toContain("ai_ask");
    expect(keys({ modules: { payments: false, ai: false } })).not.toContain("ai_ask");
    expect(keys({ modules: { payments: false }, locked_keys: ["ai"] })).not.toContain("ai_ask");
    expect(keys({ modules: { payments: false }, locked_keys: ["ai_ask"] })).not.toContain("ai_ask");
  });
  it("draws at most eight", () => {
    expect(residentFeatures({ modules: {} }).length).toBeLessThanOrEqual(8);
  });
  it("leaves out a feature that is off", () => {
    expect(keys({ modules: { meetings: false } })).not.toContain("meetings");
  });
  it("leaves out a feature HOA Connect has locked, even when the admin has it on", () => {
    expect(keys({ modules: { documents: true }, locked_keys: ["documents"] })).not.toContain("documents");
  });
  it("leaves payments out when the finance level has no collecting", () => {
    expect(keys({ modules: { finance_level: "records" } })).not.toContain("payments");
  });
  it("shows Finances at every finance level, even with its own toggle off, unless locked", () => {
    expect(keys({ modules: { finance_level: "records", financial_reports: false } })).toContain("financial_reports");
    expect(keys({ modules: {}, locked_keys: ["financial_reports"] })).not.toContain("financial_reports");
  });
  it("draws nothing with fewer than three on", () => {
    const off = Object.fromEntries(RESIDENT_FEATURES.map((f) => [f.key, false]));
    const lockedFinances = ["financial_reports"];
    expect(residentFeatures({ modules: { ...off, documents: true, rules: true }, locked_keys: lockedFinances })).toEqual([]);
    expect(keys({ modules: { ...off, documents: true, rules: true } })).toEqual(["financial_reports", "documents", "rules"]);
  });
});

describe("the residents section's words", () => {
  it("fills in the community's name and its noun", () => {
    const c = residentsCopy({ name: "Harborview", type: "residential" });
    expect(c.label).toBe("For every resident");
    expect(c.line).toContain("Every resident of Harborview");
  });
  it("says member for a commercial community", () => {
    expect(residentsCopy({ name: "Dock 9", type: "commercial" }).label).toBe("For every member");
    expect(residentsAction({ type: "commercial" }, "dock").label).toBe("Member login");
  });
  it("offers a visitor the login and a signed-in non-member a request to join", () => {
    expect(residentsAction({}, "demo")).toEqual({ label: "Resident login", to: "/auth/login" });
    expect(residentsAction({}, "demo", { signedIn: true })).toEqual({ label: "Request access", to: "/demo/request-join" });
    expect(residentsAction({}, "demo", { signedIn: true, member: true })).toEqual({ label: "My portal", to: "/dashboard" });
  });
});

describe("who sees the residents section", () => {
  it("is drawn for a visitor and never for a member", () => {
    expect(residentsSectionDraws({ modules: {} })).toBe(true);
    expect(residentsSectionDraws({ modules: {} }, { member: true })).toBe(false);
  });
});
