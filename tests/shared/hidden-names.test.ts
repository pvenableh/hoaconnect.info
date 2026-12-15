/** Finding a withheld name in typed text (core/shared/finance/hidden-names.ts). */
import { describe, expect, it } from "vitest";
import { namesOne, namesPattern, peoplePattern } from "#core/shared/finance/hidden-names";

describe("namesPattern", () => {
  const p = namesPattern(["Acme Roofing, LLC", "AB", null as never]);
  it("finds the name in any case, with or without its company suffix, as whole words", () => {
    for (const t of ["ACME ROOFING", "Paid Acme Roofing LLC in May", "acme  roofing: gutters"]) expect(namesOne(t, p), t).toBe(true);
    for (const t of ["Roofing", "Acmes Roofings", "AB testing", ""]) expect(namesOne(t, p), t).toBe(false);
  });
  it("answers the same twice: a global pattern keeps no place between calls", () => {
    expect([namesOne("Acme Roofing", p), namesOne("Acme Roofing", p)]).toEqual([true, true]);
  });
});

describe("peoplePattern", () => {
  it("finds a full name either way round, never one word", () => {
    const p = peoplePattern(["jane doe", "park"]);
    for (const t of ["Keys for Jane Doe", "Doe, Jane"]) expect(namesOne(t, p), t).toBe(true);
    for (const t of ["Park benches", "Jane"]) expect(namesOne(t, p), t).toBe(false);
  });
});
