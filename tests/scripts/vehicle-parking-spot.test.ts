/**
 * Dropping hoa_vehicles' free-text spot (scripts/drop-vehicle-parking-spot.ts):
 * it is blocked by a vehicle whose spot is set but which is on no space.
 */
import { describe, expect, it } from "vitest";
import { planSpotFieldDrop } from "../../scripts/lib/vehicle-parking-spot";

describe("planSpotFieldDrop", () => {
  it("blocks on a set spot with no space; a space, or a blank spot, loses nothing", () => {
    const plan = planSpotFieldDrop([
      { id: "on", parking_spot: "P-1", space: "s1" },
      { id: "on-expanded", parking_spot: "P-2", space: { id: "s2" } },
      { id: "lost", parking_spot: " P-3 ", space: null },
      { id: "lost-empty-ref", parking_spot: "P-4", space: { id: null } },
      { id: "blank", parking_spot: "  ", space: null },
      { id: "none", parking_spot: null, space: null },
      { id: "missing" },
    ]);
    expect(plan).toMatchObject({ withSpot: 4, onSpace: 2 });
    expect(plan.blocked.map((v) => v.id)).toEqual(["lost", "lost-empty-ref"]);
  });

  it("nothing to lose on no vehicles", () => {
    expect(planSpotFieldDrop([])).toEqual({ withSpot: 0, onSpace: 0, blocked: [] });
  });
});
