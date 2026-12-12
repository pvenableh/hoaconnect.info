import { describe, it, expect } from "vitest";
import { coverage, excerpt, plainText, recencyLift, scoreFields, searchTerms, termScore, termVariants } from "#core/shared/search/terms";

const now = new Date("2026-12-12T00:00:00Z");

describe("searchTerms", () => {
  it("keeps the words that name something", () => {
    expect(searchTerms("What do the rules say about pets?")).toEqual(["pets"]);
    expect(searchTerms("when is the next board meeting?")).toEqual(["board", "meeting"]);
    expect(searchTerms("Dana Whitfield")).toEqual(["dana", "whitfield"]);
    expect(searchTerms("4B")).toEqual(["4b"]);
    expect(searchTerms("unit 4")).toEqual(["4"]);
  });

  it("never empties a query", () => {
    expect(searchTerms("rules")).toEqual(["rules"]);
    expect(searchTerms("")).toEqual([]);
  });
});

describe("synonyms", () => {
  it.each([
    ["dues", "assessment"],
    ["pet", "animal"],
    ["pets", "dog"],
    ["rental", "lease"],
    ["rent", "tenant"],
    ["parking", "vehicle"],
    ["car", "parking"],
  ])("%s also finds %s", (typed, other) => {
    expect(termVariants(typed)).toContain(other);
    expect(termScore(`The ${other} policy`, typed)).toBeGreaterThan(0);
  });

  it("a synonym counts only as a whole word", () => {
    expect(termScore("Gift card", "parking")).toBe(0);
  });
});

describe("scoring", () => {
  it("ranks a whole word over a prefix over the middle of a word", () => {
    expect(termScore("Elevator repair", "elevator")).toBe(3);
    expect(termScore("Elevators", "eleva")).toBe(2);
    expect(termScore("Harborview", "bor")).toBe(1);
    expect(termScore("Harborview", "zzz")).toBe(0);
    expect(termScore("Owen Owner", "owe")).toBe(1);
  });

  it("every term must hit some field", () => {
    expect(scoreFields(["Acme", "Elevator service"], ["acme", "elevator"], { now })).not.toBeNull();
    expect(scoreFields(["Acme", "Elevator service"], ["acme", "roof"], { now })).toBeNull();
    expect(scoreFields(["Acme"], [], { now })).toBeNull();
  });

  it("an exact name beats a longer one, and recency only breaks ties", () => {
    const rank = (title: string, date: string) => scoreFields([title], ["roof"], { date, now })!;
    expect(rank("Roof", "2020-01-01")).toBeGreaterThan(rank("Roof replacement plan", "2026-12-01"));
    expect(rank("Roofing", "2026-12-01")).toBeLessThan(rank("Roof work", "2020-01-01"));
    expect(rank("Roof work", "2026-12-01")).toBeGreaterThan(rank("Roof work", "2025-01-01"));
    expect(recencyLift("2026-12-12", now)).toBeLessThan(1);
    expect(recencyLift(null, now)).toBe(0);
  });

  it("coverage is the share of words present", () => {
    expect(coverage("Rental limits", ["rent", "roof"])).toBe(0.5);
    expect(coverage("The lower lobby", ["owe"])).toBe(0);
  });
});

describe("quoting", () => {
  it("strips markup and keeps the words as written", () => {
    expect(plainText("<p>No <strong>dogs</strong> &amp; cats</p>")).toBe("No dogs & cats");
  });

  it("cuts around the match at word edges", () => {
    const text = `${"Lorem ipsum dolor sit amet. ".repeat(20)}Leases must run twelve months. ${"Consectetur adipiscing. ".repeat(20)}`;
    const cut = excerpt(text, ["lease"]);
    expect(cut).toContain("Leases must run twelve months.");
    expect(cut.startsWith("…")).toBe(true);
    expect(text).toContain(cut.replace(/…/g, ""));
  });
});
