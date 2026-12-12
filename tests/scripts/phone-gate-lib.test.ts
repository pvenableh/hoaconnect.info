import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTES, deepRoutes, normalizeRoute, exitCode, formatLine, overflowPx, parseArgs, type ProbeResult } from "../../scripts/phone-gate-lib";

const ok: ProbeResult = { pass: true, overflowCount: 0, firstRowTop: 516, scrollWidth: 375, vw: 375 };

describe("parseArgs", () => {
  it("--width and --dark set where routes are measured", () => {
    expect(parseArgs([], {})).toMatchObject({ width: 375, dark: false });
    expect(parseArgs(["--width", "1440", "--dark"], {})).toMatchObject({ width: 1440, dark: true });
    expect(parseArgs(["--width=768"], {})).toMatchObject({ width: 768 });
    expect(() => parseArgs(["--width", "wide"], {})).toThrow();
  });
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

describe("--deep", () => {
  const base = "http://localhost:3000";
  it("is off unless asked for, and does not make a route of itself", () => {
    expect(parseArgs([], {}).deep).toBe(false);
    expect(parseArgs(["--deep", "--role", "board"], {})).toMatchObject({ deep: true, role: "board", discover: true });
    expect(parseArgs(["--deep", "/demo/payments"], {}).routes).toEqual(["/demo/payments"]);
  });
  it("normalizes to a demo path with its query, no hash, no trailing slash", () => {
    expect(normalizeRoute("http://localhost:3000/demo/admin/members/#x", base)).toBe("/demo/admin/members");
    expect(normalizeRoute("/demo/admin/projects?tab=building", base)).toBe("/demo/admin/projects?tab=building");
    expect(normalizeRoute("/demo", base)).toBe("/demo");
  });
  it("drops other hosts, other communities' roots, and non-routes", () => {
    expect(normalizeRoute("https://example.com/demo/x", base)).toBeNull();
    expect(normalizeRoute("/account", base)).toBeNull();
    expect(normalizeRoute("mailto:a@b.c", base)).toBeNull();
  });
  it("follows pills and the first record, once each, skipping what was seen", () => {
    const seen = new Set(["/demo/admin/payments"]);
    const found = {
      pills: [`${base}/demo/admin/payments`, `${base}/demo/admin/payments/ledger`, `${base}/demo/admin/payments/ledger/`],
      record: `${base}/demo/admin/payments/abc`,
    };
    expect(deepRoutes(found, base, seen, false)).toEqual([
      { path: "/demo/admin/payments/ledger", kind: "pill" },
      { path: "/demo/admin/payments/abc", kind: "record" },
    ]);
  });
  it("follows nothing from a record page", () => {
    expect(deepRoutes({ pills: [`${base}/demo/a`], record: `${base}/demo/b` }, base, new Set(), true)).toEqual([]);
  });
});
