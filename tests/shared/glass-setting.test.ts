import { describe, it, expect } from "vitest";
import vm from "node:vm";
import { GLASS_PREPAINT_SCRIPT, resolveGlass } from "#core/shared/a11y/solid-surfaces";
import { mergeAppPrefs, sanitizeAppPrefs } from "#core/shared/nav/app-prefs";
import { DEFAULT_TINT_ON } from "#core/shared/branding/accent";

describe("resolveGlass", () => {
  it("is Full by default, Solid on a weak device", () => {
    expect(resolveGlass({})).toBe("full");
    expect(resolveGlass({ lite: true })).toBe("solid");
  });
  it("the person's choice wins over a weak device", () => {
    expect(resolveGlass({ stored: "full", lite: true })).toBe("full");
    expect(resolveGlass({ stored: "simple", lite: true })).toBe("simple");
  });
  it("reads the old Solid surfaces key as Solid", () => {
    expect(resolveGlass({ legacySolid: "on" })).toBe("solid");
    expect(resolveGlass({ stored: "full", legacySolid: "on" })).toBe("full");
  });
  it("ignores a junk value", () => {
    expect(resolveGlass({ stored: "bogus" })).toBe("full");
  });
});

function prepaint(store: Record<string, string>, nav: Record<string, number> = {}) {
  const attrs: Record<string, string> = {};
  const ctx = {
    document: { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } },
    navigator: nav,
    localStorage: { getItem: (k: string) => store[k] ?? null },
  };
  vm.runInNewContext(GLASS_PREPAINT_SCRIPT, ctx);
  return attrs;
}

describe("glass prepaint stamp", () => {
  it("stamps Full and nothing else by default", () => {
    expect(prepaint({})).toEqual({ "data-glass": "full" });
  });
  it("stamps Simple", () => {
    expect(prepaint({ "app-glass": "simple" })).toEqual({ "data-glass": "simple" });
  });
  it("Solid also sets the solid attribute", () => {
    expect(prepaint({ "app-glass": "solid" })).toEqual({ "data-glass": "solid", "data-a11y-solid": "" });
  });
  it("the old key reads as Solid", () => {
    expect(prepaint({ "app-solid-surfaces": "on" })).toMatchObject({ "data-glass": "solid", "data-a11y-solid": "" });
  });
  it("a weak device starts on Solid; a stored choice wins", () => {
    expect(prepaint({}, { deviceMemory: 2 })).toMatchObject({ "data-glass": "solid" });
    expect(prepaint({ "app-glass": "full" }, { deviceMemory: 2 })).toEqual({ "data-glass": "full" });
  });
  it("stamps data-adapt only when off", () => {
    expect(prepaint({ "app-adapt": "off" })).toMatchObject({ "data-adapt": "off" });
  });
});

describe("tint and adapt prefs", () => {
  it("Tint is off by default", () => {
    expect(DEFAULT_TINT_ON).toBe(false);
    expect(mergeAppPrefs({}, { tint: { on: false } })).toEqual({});
    expect(mergeAppPrefs({}, { tint: { on: true } })).toEqual({ tint: { on: true } });
  });
  it("adapt round-trips; the default is never stored", () => {
    expect(sanitizeAppPrefs({ adapt: false })).toEqual({ adapt: false });
    expect(sanitizeAppPrefs({ adapt: "no" })).toEqual({});
    expect(mergeAppPrefs({}, { adapt: false })).toEqual({ adapt: false });
    expect(mergeAppPrefs({ adapt: false }, { adapt: true })).toEqual({});
    expect(mergeAppPrefs({ adapt: false }, { tint: { on: true } })).toMatchObject({ adapt: false });
  });
});
