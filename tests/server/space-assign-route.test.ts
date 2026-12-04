/**
 * Assigning and releasing a space (docs/spec-spaces.md, "Assigning"): the
 * history row (deterministic id, unit number frozen), the space's status and
 * unit; refused when taken unless replacing; backdating yes, future no;
 * "today" in the community's time zone; a double click writes one row; the
 * unit's CURRENT occupants are told, never another unit; no ledger row.
 * Against the in-memory community (__fixtures__/spaces-db.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, ev, spacesDb, stubSpaceGlobals, type SpaceState } from "./__fixtures__/spaces-db";
import { spaceAssignmentId } from "#core/server/utils/space-ids";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/spaces-db")).sdkMock());

type Handler = (e: any) => Promise<any>;
const state: SpaceState = { who: WHO.admin, db: spacesDb(), storage: {}, requests: [] };
let assignH: Handler, releaseH: Handler;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  stubSpaceGlobals(state);
  assignH = (await import("#core/server/api/org/spaces/[id]/assign.post")).default as Handler;
  releaseH = (await import("#core/server/api/org/spaces/[id]/release.post")).default as Handler;
});

afterAll(() => vi.useRealTimers());

beforeEach(() => {
  // 03:00 UTC on the 5th is still the 4th in New York, the community's zone.
  vi.setSystemTime(new Date("2026-12-05T03:00:00.000Z"));
  state.db = spacesDb();
  state.who = WHO.admin;
  state.requests = [];
  state.notices = [];
  state.ledger = [];
});

const assign = (id: string, body: Record<string, unknown>) => assignH(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const release = (id: string, body: Record<string, unknown> = {}) => releaseH(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const space = (id: string) => state.db.hoa_spaces!.find((s) => s.id === id);
const rowsOf = (id: string) => state.db.hoa_space_assignments!.filter((r) => r.space === id);
const vehicle = (id: string) => state.db.hoa_vehicles!.find((v) => v.id === id);
const noticed = () => state.notices!.flatMap((n) => n.recipientUserIds);

describe("assign", () => {
  it("writes the history row with its deterministic id and frozen unit number, and marks the space", async () => {
    state.who = WHO.helper;
    const answer = await assign("s-p9", { unitId: "u103", note: "Second car" });
    const id = spaceAssignmentId("s-p9", "2026-12-04", 0);
    expect(rowsOf("s-p9")).toEqual([
      expect.objectContaining({ id, unit: "u103", unit_number: "103", starts_on: "2026-12-04", ends_on: null, note: "Second car", assigned_by: "uS", organization: ORG }),
    ]);
    expect(space("s-p9")).toMatchObject({ status: "assigned", current_unit: "u103" });
    expect(answer.space).toMatchObject({ status: "assigned", unit: { id: "u103", unit_number: "103" }, starts_on: "2026-12-04" });
    expect(answer.assignment).toMatchObject({ id, unit_number: "103" });
    expect(answer.ended).toBeNull();
    // A renamed unit later does not change the row.
    state.db.hoa_units!.find((u) => u.id === "u103")!.unit_number = "103A";
    expect(rowsOf("s-p9")[0]!.unit_number).toBe("103");
  });

  it("tells the unit's current occupants, in the app, and no one else; no ledger row", async () => {
    await assign("s-p9", { unitId: "u102" });
    expect(state.notices).toHaveLength(1);
    expect(state.notices![0]).toMatchObject({ organizationId: ORG, category: "membership", collection: "hoa_spaces", item: "s-p9", path: "/spaces" });
    expect(state.notices![0].subject).toBe("P-9 is now assigned to unit 102");
    expect(new Set(noticed())).toEqual(new Set(["uN", "uT"]));
    expect(noticed()).not.toContain("uPT");
    expect(state.notices![0].email).toBeUndefined();
    expect(state.ledger).toEqual([]);
  });

  it("the runner who is also an occupant is not told of their own act", async () => {
    state.db.hoa_member_units!.push({ id: "l-ad", member_id: "mAd", unit_id: "u103", member_type: "owner", end_date: null, status: "published" });
    await assign("s-p9", { unitId: "u103" });
    expect(new Set(noticed())).toEqual(new Set(["uSd"]));
  });

  it("refused when taken; replace ends the current row the day before and tells both units", async () => {
    await expect(assign("s-p1", { unitId: "u103" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_assigned" } });
    await expect(assign("s-p1", { unitId: "u101", replace: true })).rejects.toMatchObject({ statusCode: 409, data: { reason: "same_unit" } });

    const answer = await assign("s-p1", { unitId: "u103", replace: true, startsOn: "2026-12-01" });
    expect(answer.ended).toEqual({ id: "a-p1", ends_on: "2026-11-30" });
    expect(rowsOf("s-p1").find((r) => r.id === "a-p1")).toMatchObject({ ends_on: "2026-11-30", ended_by: "uAd" });
    expect(rowsOf("s-p1").filter((r) => !r.ends_on)).toEqual([expect.objectContaining({ unit: "u103", starts_on: "2026-12-01" })]);
    expect(space("s-p1")).toMatchObject({ status: "assigned", current_unit: "u103" });

    const subjects = state.notices!.map((n) => [n.subject, n.recipientUserIds]);
    expect(subjects).toEqual([
      ["P-1 is now assigned to unit 103", ["uSd"]],
      ["P-1 is no longer assigned to unit 101", ["uO"]],
    ]);
  });

  it("replace clears the space on the previous unit's vehicles (and any stale link), in one write", async () => {
    // 103's Mini moves onto P-1 before the hand-over: it is the new unit's, so it stays.
    vehicle("v-sd")!.space = "s-p1";
    state.requests = [];
    const answer = await assign("s-p1", { unitId: "u103", replace: true });
    expect(answer.vehiclesCleared).toBe(2);
    expect(vehicle("v-o1")!.space).toBeNull();
    expect(vehicle("v-n2")!.space).toBeNull();
    expect(vehicle("v-sd")!.space).toBe("s-p1");
    expect(vehicle("v-n1")!.space).toBe("s-p2");
  });

  it("a plain assign of a free space with no vehicles on it writes no vehicle", async () => {
    const answer = await assign("s-p9", { unitId: "u103" });
    expect(answer.vehiclesCleared).toBe(0);
  });

  it("a backdated start is fine; a future one, a bad date, a start before the history's end are not", async () => {
    await expect(assign("s-p9", { unitId: "u103", startsOn: "2026-12-05" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "future_date" } });
    await expect(assign("s-p9", { unitId: "u103", startsOn: "2026-02-30" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_date" } });
    await expect(assign("s-bike", { unitId: "u103" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "out_of_service" } });
    state.db.hoa_spaces!.find((s) => s.id === "s-bike")!.status = "available";
    await expect(assign("s-bike", { unitId: "u103", startsOn: "2024-06-01" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "before_history" } });
    await expect(assign("s-bike", { unitId: "u103", startsOn: "2025-01-02" })).resolves.toMatchObject({ assignment: { starts_on: "2025-01-02" } });
  });

  it("the unit must be this community's and active", async () => {
    await expect(assign("s-p9", {})).rejects.toMatchObject({ statusCode: 400, data: { reason: "no_unit" } });
    await expect(assign("s-p9", { unitId: "uF1" })).rejects.toMatchObject({ statusCode: 404, data: { reason: "unit_not_found" } });
    await expect(assign("s-p9", { unitId: "u104" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "unit_inactive" } });
    await expect(assign("s-foreign", { unitId: "u103" })).rejects.toMatchObject({ statusCode: 404 });
    await expect(assign("s-p9", { unitId: "u103", note: "n".repeat(301) })).rejects.toMatchObject({ statusCode: 400 });
    expect(rowsOf("s-p9")).toEqual([]);
  });

  it("a double click writes one row: the second answers 409", async () => {
    const results = await Promise.allSettled([assign("s-p9", { unitId: "u103" }), assign("s-p9", { unitId: "u103" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
    expect(rowsOf("s-p9")).toHaveLength(1);
  });

  it("a same-day correction (assign, release, assign another unit) gets a row of its own", async () => {
    await assign("s-p9", { unitId: "u103" });
    await release("s-p9");
    await assign("s-p9", { unitId: "u101" });
    expect(rowsOf("s-p9").map((r) => r.id)).toEqual([spaceAssignmentId("s-p9", "2026-12-04", 0), spaceAssignmentId("s-p9", "2026-12-04", 1)]);
  });

  it("for whoever runs spaces only", async () => {
    for (const who of [WHO.owner, WHO.neighbour, WHO.plain]) {
      state.who = who;
      await expect(assign("s-p9", { unitId: "u101" })).rejects.toMatchObject({ statusCode: 403 });
      await expect(release("s-p1")).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(rowsOf("s-p9")).toEqual([]);
  });
});

describe("release", () => {
  it("ends the row today (the community's today), frees the space and tells the unit's current occupants", async () => {
    const answer = await release("s-p2", { note: "Moved out" });
    expect(rowsOf("s-p2")[0]).toMatchObject({ ends_on: "2026-12-04", ended_by: "uAd", note: "Moved out" });
    expect(space("s-p2")).toMatchObject({ status: "available", current_unit: null });
    expect(answer).toMatchObject({ space: { status: "available", unit: null }, ended: { id: "a-p2", ends_on: "2026-12-04" } });
    expect(state.notices).toHaveLength(1);
    expect(state.notices![0].subject).toBe("P-2 is no longer assigned to unit 102");
    expect(new Set(noticed())).toEqual(new Set(["uN", "uT"]));
    expect(state.ledger).toEqual([]);
  });

  it("clears the space on every vehicle pointing at it, archived ones too; other spaces' vehicles stay", async () => {
    const p1 = await release("s-p1");
    expect(p1.vehiclesCleared).toBe(2);
    expect(vehicle("v-o1")!.space).toBeNull();
    expect(vehicle("v-n2")!.space).toBeNull();
    const p3 = await release("s-p3");
    expect(p3.vehiclesCleared).toBe(1);
    expect(vehicle("v-n3")!.space).toBeNull();
    expect(vehicle("v-n1")!.space).toBe("s-p2");
  });

  it("backdated, not before the start, not in the future; a note joins the row's own", async () => {
    state.db.hoa_space_assignments!.find((r) => r.id === "a-p1")!.note = "Original";
    await expect(release("s-p1", { endsOn: "2026-01-01" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "before_start" } });
    await expect(release("s-p1", { endsOn: "2026-12-05" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "future_date" } });
    await release("s-p1", { endsOn: "2026-11-15", note: "Sold" });
    expect(rowsOf("s-p1")[0]).toMatchObject({ ends_on: "2026-11-15", note: "Original · Sold" });
  });

  it("a space not assigned is refused; one marked assigned with no open row is still freed", async () => {
    await expect(release("s-p9")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_assigned" } });
    state.db.hoa_space_assignments = state.db.hoa_space_assignments!.filter((r) => r.id !== "a-p20");
    const answer = await release("s-p20");
    expect(answer.ended).toBeNull();
    expect(space("s-p20")).toMatchObject({ status: "available", current_unit: null });
    expect(noticed()).toEqual(["uSd"]);
  });

  it("another community's space is a 404", async () => {
    await expect(release("s-foreign")).rejects.toMatchObject({ statusCode: 404 });
  });
});
