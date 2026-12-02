import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTES, exitCode, formatLine, overflowPx, parseArgs, type ProbeResult } from "../../scripts/phone-gate-lib";

const ok: ProbeResult = { pass: true, overflowCount: 0, firstRowTop: 516, scrollWidth: 375, vw: 375 };

describe("parseArgs", () => {
  it("defaults to the base and the whole route list", () => {
    expect(parseArgs([], {})).toMatchObject({ base: "http://localhost:3000", routes: DEFAULT_ROUTES });
  });
  it("reads --base, a trailing slash and routes after `--`", () => {
    expect(parseArgs(["--", "--base", "http://localhost:3001/", "/demo/admin/units"], {})).toMatchObject({
      base: "http://localhost:3001",
      routes: ["/demo/admin/units"],
    });
  });
  it("takes BASE_URL and --base=", () => {
    expect(parseArgs([], { BASE_URL: "http://x:1" }).base).toBe("http://x:1");
    expect(parseArgs(["--base=http://y:2"], { BASE_URL: "http://x:1" }).base).toBe("http://y:2");
  });
  it("lists Today and every index route once", () => {
    expect(DEFAULT_ROUTES).toContain("/demo");
    expect(new Set(DEFAULT_ROUTES).size).toBe(DEFAULT_ROUTES.length);
  });
});

describe("results", () => {
  it("prints overflow, first row and verdict", () => {
    expect(formatLine("/demo/admin/requests", ok)).toBe("PASS /demo/admin/requests  overflow=0px  first-row=516px");
    const bad: ProbeResult = { pass: false, overflowCount: 1, overflow: [{ tag: "a", cls: "", text: "", right: 410 }], firstRowTop: 830, vw: 375 };
    expect(formatLine("/x", bad)).toBe("FAIL /x  overflow=35px  first-row=830px");
  });
  it("falls back to the first content when a page has no rows", () => {
    expect(formatLine("/x", { ...ok, firstRowTop: null, firstContentTop: 204 })).toContain("first-content=204px");
    expect(formatLine("/x", { ...ok, pass: false, firstRowTop: null })).toContain("first-none=-");
  });
  it("overflowPx never goes negative and ignores a clipped scrollWidth", () => {
    expect(overflowPx(ok)).toBe(0);
    expect(overflowPx({ ...ok, scrollWidth: 982 })).toBe(0);
  });
  it("exits 1 on any failure or on nothing measured", () => {
    expect(exitCode([ok, ok])).toBe(0);
    expect(exitCode([ok, { ...ok, pass: false }])).toBe(1);
    expect(exitCode([])).toBe(1);
  });
});

describe("--role", () => {
  it("defaults to admin with the default routes", () => {
    const p = parseArgs([], {});
    expect(p.role).toBe("admin");
    expect(p.discover).toBe(false);
    expect(p.routes.length).toBeGreaterThan(5);
  });
  it("walks the role's own dock when no routes are named", () => {
    const p = parseArgs(["--role", "owner"], {});
    expect(p).toMatchObject({ role: "owner", discover: true, routes: [] });
  });
  it("keeps named routes", () => {
    expect(parseArgs(["--role=tenant", "/demo/pay"], {})).toMatchObject({ discover: false, routes: ["/demo/pay"] });
  });
  it("refuses an unknown role", () => {
    expect(() => parseArgs(["--role", "wizard"], {})).toThrow(/--role/);
  });
});
