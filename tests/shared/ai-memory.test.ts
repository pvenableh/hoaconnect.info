import { describe, it, expect } from "vitest";
import {
  ABOUT_TYPES,
  MEMORY_BLOCK_MAX_CHARS,
  aboutResident,
  canForget,
  canRescope,
  looksLikeSecret,
  parseMemoryTag,
  pickForBlock,
  recordMemoryLines,
  renderMemoryBlock,
  visibleTo,
  type MemoryRow,
} from "#core/shared/ai/memory";

const row = (o: Partial<MemoryRow> & { id: string }): MemoryRow => ({ user: null, kind: "fact", fact: `Fact ${o.id}.`, status: "active", date_created: "2026-12-01T00:00:00Z", ...o }) as MemoryRow;
const NOW = Date.parse("2026-12-10T00:00:00Z");

describe("about types", () => {
  it("has no value for a member, a household or a unit", () => {
    expect([...ABOUT_TYPES]).toEqual(["community", "vendor", "project", "meeting", "space", "document"]);
  });
  it("spots a resident by the type or a unit number", () => {
    expect(aboutResident({ about_type: "resident" })).toBe(true);
    expect(aboutResident({ about_type: "household" })).toBe(true);
    expect(aboutResident({ about_type: "vendor", fact: "Unit 12 is late." })).toBe(true);
    expect(aboutResident({ about_type: "vendor", about_label: "Apt 4B" })).toBe(true);
    expect(aboutResident({ about_type: "vendor", fact: "Acme Pools services the pool monthly." })).toBe(false);
    expect(aboutResident({ about_type: null, fact: "The annual meeting is in March." })).toBe(false);
  });
});

describe("looksLikeSecret", () => {
  it.each([
    "The wifi password is blue42",
    "Gate code is 4471",
    "alarm passcode: 9912",
    "Card 4111 1111 1111 1111 expires 12/28",
    "Routing number 021000021",
    "SSN 123-45-6789",
    "key sk-live-abcdef123456",
  ])("refuses %s", (t) => expect(looksLikeSecret(t)).toBe(true));
  it.each(["Call Tom at 555-123-4567 before 9.", "The pool opens May 1.", "Dana signs vendor invoices over $500."])("keeps %s", (t) => expect(looksLikeSecret(t)).toBe(false));
});

describe("canForget", () => {
  const board = row({ id: "1", taught_by: "teacher" });
  it("lets a person forget their own, and only them", () => {
    const own = row({ id: "2", user: "ann" });
    expect(canForget(own, { userId: "ann", admin: false, officer: false }, NOW)).toBe(true);
    expect(canForget(own, { userId: "bob", admin: true, officer: true }, NOW)).toBe(false);
  });
  it("lets an admin or an officer forget the board's", () => {
    expect(canForget(board, { userId: "x", admin: true, officer: false }, NOW)).toBe(true);
    expect(canForget(board, { userId: "x", admin: false, officer: true }, NOW)).toBe(true);
    expect(canForget(board, { userId: "x", admin: false, officer: false }, NOW)).toBe(false);
  });
  it("lets the teacher forget it for 24 hours", () => {
    const fresh = row({ id: "3", taught_by: "teacher", date_created: "2026-12-09T12:00:00Z" });
    expect(canForget(fresh, { userId: "teacher", admin: false, officer: false }, NOW)).toBe(true);
    expect(canForget(board, { userId: "teacher", admin: false, officer: false }, NOW)).toBe(false);
  });
});

describe("canRescope", () => {
  it("keeps to me only for the teacher of a board memory, and shares only the owner's own", () => {
    const actor = { userId: "ann", admin: true, officer: true };
    expect(canRescope(row({ id: "1", taught_by: "ann" }), "me", actor)).toBe(true);
    expect(canRescope(row({ id: "1", taught_by: "bob" }), "me", actor)).toBe(true);
    const plain = { userId: "ann", admin: false, officer: false };
    expect(canRescope(row({ id: "1", taught_by: "ann", date_created: "2026-12-09T12:00:00Z" }), "me", plain, Date.parse("2026-12-09T13:00:00Z"))).toBe(true);
    expect(canRescope(row({ id: "1", taught_by: "ann", date_created: "2026-12-09T12:00:00Z" }), "me", plain, Date.parse("2026-12-11T13:00:00Z"))).toBe(false);
    expect(canRescope(row({ id: "1", taught_by: "bob" }), "me", plain)).toBe(false);
    expect(canRescope(row({ id: "2", user: "ann" }), "board", actor)).toBe(true);
    expect(canRescope(row({ id: "2", user: "bob" }), "board", actor)).toBe(false);
  });
});

describe("money", () => {
  it("shows a money memory only to roles that see money", () => {
    const m = row({ id: "1", money: true });
    expect(visibleTo(m, { userId: "a", money: true })).toBe(true);
    expect(visibleTo(m, { userId: "a", money: false })).toBe(false);
    expect(visibleTo(row({ id: "2", user: "b", money: true }), { userId: "a", money: true })).toBe(false);
  });
});

describe("pickForBlock and the block", () => {
  it("puts instructions, preferences and decisions first, then newest, and leaves recaps out", () => {
    const picked = pickForBlock([
      row({ id: "1", kind: "fact", date_created: "2026-12-05T00:00:00Z" }),
      row({ id: "2", kind: "fact", date_created: "2026-12-06T00:00:00Z" }),
      row({ id: "3", kind: "decision", date_created: "2026-11-01T00:00:00Z" }),
      row({ id: "4", kind: "recap" }),
      row({ id: "5", kind: "instruction", date_created: "2026-12-02T00:00:00Z" }),
      row({ id: "6", status: "forgotten" }),
    ]);
    expect(picked.map((m) => m.id)).toEqual(["5", "3", "2", "1"]);
  });

  it("stays within 3,000 characters and says how many it left out", () => {
    const many = Array.from({ length: 60 }, (_, i) => row({ id: String(i + 1), fact: `${"x".repeat(150)} ${i}` }));
    const out = renderMemoryBlock(many, { userId: "a", money: true })!;
    expect(out.text.length).toBeLessThanOrEqual(MEMORY_BLOCK_MAX_CHARS);
    expect(out.omitted).toBeGreaterThan(0);
    expect(out.text).toContain("not shown");
  });

  it("separates the board's from the person's own and hides what they may not read", () => {
    const out = renderMemoryBlock(
      [row({ id: "1" }), row({ id: "2", user: "a", fact: "Mine." }), row({ id: "3", user: "b", fact: "Theirs." }), row({ id: "4", money: true, fact: "Quote." })],
      { userId: "a", money: false },
    )!;
    expect(out.ids.sort()).toEqual(["1", "2"]);
    expect(out.text).toContain("For the board:");
    expect(out.text).toContain("For you");
    expect(out.text).not.toContain("Theirs.");
    expect(out.text).not.toContain("Quote.");
  });

  it("is null with nothing to say", () => expect(renderMemoryBlock([], { userId: "a", money: true })).toBeNull());
});

describe("recordMemoryLines", () => {
  it("is at most 8 lines about the record, skipping what the block has", () => {
    const list = Array.from({ length: 12 }, (_, i) => row({ id: String(i + 1), about_type: "project", about_id: "p1", date_created: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z` }));
    const text = recordMemoryLines(list, { type: "project", id: "p1" }, { userId: "a", money: true }, ["12"])!;
    expect(text.split("\n").length).toBe(9); // heading + 8
    expect(text).not.toContain("[m12]");
    expect(recordMemoryLines(list, null, { userId: "a", money: true })).toBeNull();
  });
});

describe("parseMemoryTag", () => {
  it("reads m12, [m12] and 12", () => {
    expect(parseMemoryTag("m12")).toBe("12");
    expect(parseMemoryTag("[m12]")).toBe("12");
    expect(parseMemoryTag("12")).toBe("12");
    expect(parseMemoryTag("abc")).toBeNull();
  });

  it("reads the UUIDs ai_memories really uses, bare or tagged", () => {
    const id = "60926505-0c72-489b-b934-3790ebfd989d";
    expect(parseMemoryTag(id)).toBe(id);
    expect(parseMemoryTag(`m${id}`)).toBe(id);
    expect(parseMemoryTag(`[m${id}]`)).toBe(id);
    expect(parseMemoryTag(id.toUpperCase())).toBe(id);
    expect(parseMemoryTag("m60926505-0c72")).toBeNull();
  });
});
