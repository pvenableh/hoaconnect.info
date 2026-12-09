import { describe, it, expect } from "vitest";
import { selectBoardAsOf, formatBoardTitle, boardIconGlyph, boardRows, type BoardTerm } from "#core/shared/email/board";

const t = (o: Partial<BoardTerm> & { name: string }): BoardTerm => ({
  id: o.name,
  status: "published",
  personId: o.name,
  ...o,
});

describe("selectBoardAsOf", () => {
  const terms = [
    t({ name: "Old Pres", title: "president", term_start: "2025-01-01", term_end: "2026-12-31", sort: 1 }),
    t({ name: "New Pres", title: "president", term_start: "2027-01-01", term_end: "2028-12-31", sort: 1 }),
    t({ name: "New Dir", title: "director", term_start: "2027-01-01", term_end: "2028-12-31", sort: 5 }),
  ];

  it("uses the terms covering the as-of date", () => {
    expect(selectBoardAsOf(terms, "2026-06-01").map((m) => m.name)).toEqual(["Old Pres"]);
    expect(selectBoardAsOf(terms, "2027-06-01").map((m) => m.name)).toEqual(["New Pres", "New Dir"]);
  });

  it("newest cohort wins when terms overlap", () => {
    const overlap = [...terms, t({ name: "Outgoing", title: "treasurer", term_start: "2025-01-01", term_end: "2027-12-31" })];
    expect(selectBoardAsOf(overlap, "2027-06-01").map((m) => m.name)).toEqual(["New Pres", "New Dir"]);
  });

  it("a board seated in December replaces the outgoing one still running to Dec 31", () => {
    const december = [
      t({ name: "Outgoing Pres", title: "president", term_start: "2026-01-01", term_end: "2026-12-31" }),
      t({ name: "Outgoing Dir", title: "director", term_start: "2026-01-01", term_end: "2026-12-31" }),
      t({ name: "Seated Dir", title: "director", term_start: "2026-12-08", term_end: "2027-12-31", sort: 1 }),
      t({ name: "Seated Dir 2", title: "director", term_start: "2026-12-08", term_end: "2027-12-31", sort: 2 }),
      t({ name: "Open-ended", title: "director", term_start: "2024-01-01", sort: 3 }),
    ];
    expect(selectBoardAsOf(december, "2026-12-09").map((m) => m.name)).toEqual(["Seated Dir", "Seated Dir 2", "Open-ended"]);
    expect(selectBoardAsOf(december, "2026-12-01").map((m) => m.name)).toEqual(["Outgoing Pres", "Outgoing Dir", "Open-ended"]);
  });

  it("one row per person, newest term kept", () => {
    const dup = [
      t({ name: "Ann", personId: "p1", title: "director", term_start: "2027-01-01", sort: 3 }),
      t({ name: "Ann", personId: "p1", title: "secretary", term_start: "2027-06-01", sort: 3 }),
      t({ name: "Bob", personId: "p2", title: "director", term_start: "2027-01-01", sort: 2 }),
    ];
    const out = selectBoardAsOf(dup, "2027-08-01");
    expect(out.map((m) => m.name)).toEqual(["Ann", "Bob"]);
    expect(out[0]!.title).toBe("Secretary");
  });

  it("officers first in rank order, then by sort; titles formatted", () => {
    const out = selectBoardAsOf(
      [
        t({ name: "D2", title: "director", term_start: "2027-01-01", sort: 2 }),
        t({ name: "Tre", title: "treasurer", term_start: "2027-01-01", sort: 9 }),
        t({ name: "D1", title: "director", term_start: "2027-01-01", sort: 1 }),
        t({ name: "VP", title: "vice_president", term_start: "2027-01-01", sort: 8 }),
        t({ name: "Pres", title: "president", term_start: "2027-01-01", sort: 7 }),
        t({ name: "Sec", title: "secretary", term_start: "2027-01-01", sort: 6 }),
      ],
      "2027-02-01"
    );
    expect(out.map((m) => m.name)).toEqual(["Pres", "VP", "Sec", "Tre", "D1", "D2"]);
    expect(out.map((m) => m.title)).toEqual(["President", "Vice President", "Secretary", "Treasurer", "Director", "Director"]);
  });

  it("falls back to the published board when no term covers the date; ignores drafts", () => {
    const gap = [
      t({ name: "Past", term_start: "2020-01-01", term_end: "2021-12-31", status: "archived" }),
      t({ name: "Current", term_start: "2027-01-01", term_end: "2028-12-31" }),
      t({ name: "Draft", term_start: "2027-01-01", status: "draft" }),
    ];
    expect(selectBoardAsOf(gap, "2022-06-01").map((m) => m.name)).toEqual(["Current"]);
  });
});

describe("board helpers", () => {
  it("formats titles", () => {
    expect(formatBoardTitle("vice_president")).toBe("Vice President");
    expect(formatBoardTitle("director")).toBe("Director");
    expect(formatBoardTitle(null)).toBe("Board Member");
  });
  it("draws emoji only, in rows of two", () => {
    expect(boardIconGlyph("⭐")).toBe("⭐");
    expect(boardIconGlyph("lucide:star")).toBe("");
    expect(boardRows([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });
});
