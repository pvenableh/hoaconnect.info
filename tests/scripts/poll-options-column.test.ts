/**
 * scripts/lib/poll-options-column.ts: the JSON `options` column goes only when
 * every poll has its options as rows (docs/spec-decisions.md, step 6).
 */
import { describe, expect, it } from "vitest";
import { planOptionsColumnDrop } from "../../scripts/lib/poll-options-column";

describe("planOptionsColumnDrop", () => {
  it("is clear when every poll has a row, by id or by an expanded relation", () => {
    const plan = planOptionsColumnDrop([{ id: "p1", title: "A" }, { id: "p2", title: "B" }], [{ poll: "p1" }, { poll: "p1" }, { poll: { id: "p2" } }]);
    expect(plan).toEqual({ blocked: [], polls: 2, optionRows: 3 });
  });

  it("names every poll that would lose its options", () => {
    const plan = planOptionsColumnDrop([{ id: "p1", title: "A" }, { id: "p2", title: null }], [{ poll: "p1" }, { poll: null }]);
    expect(plan.blocked).toEqual([{ id: "p2", title: "" }]);
  });

  it("has nothing to block with no polls", () => {
    expect(planOptionsColumnDrop([], []).blocked).toEqual([]);
  });
});
