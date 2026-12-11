/**
 * Records on phones (docs/plan-ux-rollout.md 2.2, W5.4): below 768 px a panel
 * with a route is its page, a verb panel with none (approval, task) is a sheet,
 * and anything pushed from inside a panel stays a panel.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("vue", async (orig) => ({ ...(await orig<typeof import("vue")>()) }));
const { phoneDestination, recordPath, PANELS } = await import("~/components/panels/registry");

describe("phoneDestination", () => {
  it.each([
    ["charge", "c-1", 1, { kind: "page", path: "/admin/payments/charges/c-1" }],
    ["responsibility", "r 2", 1, { kind: "page", path: "/admin/responsibilities/r%202" }],
    ["approval", "a-1", 1, { kind: "sheet" }],
    ["task", "t-1", 1, { kind: "sheet" }],
    ["request", "q-1", 1, { kind: "panel" }],
    ["charge", "c-1", 2, { kind: "panel" }],
    ["task", "t-1", 2, { kind: "sheet" }],
    ["nope", "x", 1, { kind: "panel" }],
  ])("%s:%s at depth %i", (type, id, depth, want) => {
    expect(phoneDestination(type, id, depth)).toEqual(want);
  });

  it("every panel with a page is a record, never a sheet", () => {
    for (const [type, entry] of Object.entries(PANELS)) {
      if (entry.page) expect(entry.sheet, type).toBeFalsy();
      if (entry.page) expect(recordPath(type, "1")).toBe(entry.page.replace(":id", "1"));
    }
  });
});
