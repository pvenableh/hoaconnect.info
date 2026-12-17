import { describe, it, expect } from "vitest";
import {
  diffPayload,
  mergeEdits,
  readFeedback,
  readSkipNote,
  readSkipReason,
  SKIP_REASONS,
  MAX_EDITS,
} from "#core/shared/ai/feedback";

describe("diffPayload", () => {
  it("lists only the fields that changed", () => {
    const edits = diffPayload(
      { title: "Roof visit", meeting_date: "2026-12-20T10:00", agenda: "Bids" },
      { title: "Roof visit", meeting_date: "2026-12-20T14:00", agenda: "Bids" }
    );
    expect(edits).toEqual([{ field: "meeting_date", from: "2026-12-20T10:00", to: "2026-12-20T14:00" }]);
  });
  it("is empty when nothing changed or both sides are empty", () => {
    expect(diffPayload({ a: 1 }, { a: 1 })).toEqual([]);
    expect(diffPayload(null, undefined)).toEqual([]);
  });
  it("reports added and removed fields as null on one side", () => {
    expect(diffPayload({ a: "x" }, { a: "x", b: "y" })).toEqual([{ field: "b", from: null, to: "y" }]);
    expect(diffPayload({ a: "x", b: "y" }, { a: "x" })).toEqual([{ field: "b", from: "y", to: null }]);
  });
  it("treats empty string and null as the same, and trims whitespace", () => {
    expect(diffPayload({ a: "" }, { a: null })).toEqual([]);
    expect(diffPayload({ a: " hi  there " }, { a: "hi there" })).toEqual([]);
  });
  it("walks nested objects and arrays into dotted paths", () => {
    const edits = diffPayload({ items: [{ amount: 5 }] }, { items: [{ amount: 9 }] });
    expect(edits).toEqual([{ field: "items.0.amount", from: "5", to: "9" }]);
  });
  it("leaves ids and plumbing out", () => {
    const edits = diffPayload(
      { request_id: "1", organization: "o", user: "u", assignee_ids: [1], subject: "a" },
      { request_id: "2", organization: "p", user: "v", assignee_ids: [2], subject: "b" }
    );
    expect(edits).toEqual([{ field: "subject", from: "a", to: "b" }]);
  });
  it("clips long values and caps the number of edits", () => {
    const long = "x".repeat(400);
    const [e] = diffPayload({ body: "" }, { body: long });
    expect(e!.to!.length).toBeLessThanOrEqual(161);
    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    for (let i = 0; i < 30; i++) {
      before[`f${i}`] = "a";
      after[`f${i}`] = "b";
    }
    expect(diffPayload(before, after)).toHaveLength(MAX_EDITS);
  });
});

describe("mergeEdits", () => {
  it("keeps the first proposed value and the latest one", () => {
    const first = [{ field: "a", from: "1", to: "2" }];
    const merged = mergeEdits(first, [{ field: "a", from: "2", to: "3" }]);
    expect(merged).toEqual([{ field: "a", from: "1", to: "3" }]);
  });
  it("drops a field edited back to the original", () => {
    expect(mergeEdits([{ field: "a", from: "1", to: "2" }], [{ field: "a", from: "2", to: "1" }])).toEqual([]);
  });
  it("takes new fields and handles no prior", () => {
    expect(mergeEdits(null, [{ field: "b", from: null, to: "x" }])).toEqual([{ field: "b", from: null, to: "x" }]);
  });
});

describe("reading what was stored", () => {
  it("accepts only the four reasons", () => {
    for (const r of SKIP_REASONS) expect(readSkipReason(r)).toBe(r);
    expect(readSkipReason("rude")).toBeNull();
    expect(readSkipReason(undefined)).toBeNull();
  });
  it("tidies and clips the note", () => {
    expect(readSkipNote("  too   soon ")).toBe("too soon");
    expect(readSkipNote("   ")).toBeNull();
    expect(readSkipNote("y".repeat(900))!.length).toBe(300);
  });
  it("reads null, junk, strings and arrays without throwing", () => {
    for (const v of [null, undefined, 5, [], "nope", '{"reason":"x"}']) {
      expect(readFeedback(v).edits).toEqual([]);
    }
    expect(readFeedback('{"reason":"not_now"}').reason).toBe("not_now");
    expect(readFeedback({ edits: [{ field: "a", from: 1, to: 2 }, { nope: 1 }], reason: "bad" })).toEqual({
      edits: [{ field: "a", from: "1", to: "2" }],
      reason: null,
      note: null,
    });
  });
});
