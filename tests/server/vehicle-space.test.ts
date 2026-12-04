/**
 * Vehicles on spaces (docs/spec-spaces.md, "Vehicles move to spaces"):
 *
 *   writes   a vehicle may point only at a space currently assigned to its
 *            unit, or at none: the admin's unit records routes (POST, PATCH)
 *            and a resident's change request (when filed, and again when
 *            approved, since the space may have been released between).
 *   reads    the space's label; never a space the vehicle's unit no longer
 *            holds. The old free-text spot is gone: a write naming it is
 *            refused, and a change request drops it.
 *   email    {{parking_spot}} reads the space's label.
 *
 * Bob is linked to 4B (primary) and 5C, Ann to 4B only. 4B holds P-1 and P-2,
 * 5C holds P-5, P-9 is free, X-1 is another community's.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import {
  checkVehicleSpace,
  vehicleSpaceOf,
  vehicleSpotLabel,
  vehiclesBySpace,
  vehiclesToClear,
  withVehicleSpace,
} from "#core/shared/spaces/vehicles";
import { resolveMergeFields } from "#core/server/utils/email-merge";
import { audienceFields } from "#core/server/utils/email-send-enqueue";
import { SPOT_REPLACED } from "#core/shared/units/record-writes";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { u4B: uuid(201), u5C: uuid(202), uOther: uuid(203) };
const S = { p1: uuid(301), p2: uuid(302), p5: uuid(305), p9: uuid(309), x1: uuid(310) };
const V = { bobCar: uuid(401), annCar: uuid(402) };

function db(): Db {
  return {
    ...seed(),
    hoa_units: [
      { id: U.u4B, organization: ORG, unit_number: "4B" },
      { id: U.u5C, organization: ORG, unit_number: "5C" },
      { id: U.uOther, organization: OTHER, unit_number: "1A" },
    ],
    hoa_member_units: [
      { id: uuid(211), member_id: ID.memberBob, unit_id: U.u4B, status: "published", is_primary_unit: true },
      { id: uuid(212), member_id: ID.memberBob, unit_id: U.u5C, status: "published", is_primary_unit: false },
      { id: uuid(214), member_id: ID.memberAnn, unit_id: U.u4B, status: "published" },
    ],
    hoa_spaces: [
      { id: S.p1, organization: ORG, label: "P-1", status: "assigned", current_unit: U.u4B },
      { id: S.p2, organization: ORG, label: "P-2", status: "assigned", current_unit: U.u4B },
      { id: S.p5, organization: ORG, label: "P-5", status: "assigned", current_unit: U.u5C },
      { id: S.p9, organization: ORG, label: "P-9", status: "available", current_unit: null },
      { id: S.x1, organization: OTHER, label: "X-1", status: "assigned", current_unit: U.uOther },
    ],
    hoa_vehicles: [
      { id: V.bobCar, organization: ORG, unit_id: U.u4B, member_id: ID.memberBob, make: "Ford", space: S.p1, status: "published" },
      { id: V.annCar, organization: ORG, unit_id: U.u4B, member_id: ID.memberAnn, make: "Kia", space: null, status: "published" },
    ],
    hoa_member_change_requests: [],
    hoa_pets: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
let applyChangeRequest: typeof import("#core/server/utils/change-requests").applyChangeRequest;

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: state.who.memberId }));
  vi.stubGlobal("notifyReviewersOfChangeRequest", async () => undefined);
  h.post = (await import("#core/server/api/hoa/units/records.post")).default;
  h.patch = (await import("#core/server/api/hoa/units/records.patch")).default;
  h.submit = (await import("#core/server/api/org/change-requests/index.post")).default;
  h.records = (await import("#core/server/api/hoa/units/records.get")).default;
  ({ applyChangeRequest } = await import("#core/server/utils/change-requests"));
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
});

const vehicle = (id: string) => state.db.hoa_vehicles!.find((v) => v.id === id)!;
const addVehicle = (unitId: string, record: Record<string, unknown>) =>
  h.post!(ev({ body: { orgId: ORG, unitId, kind: "vehicle", record: { member_id: ID.memberBob, make: "Mazda", ...record } } }));
const patchVehicle = (id: string, patch: Record<string, unknown>) => h.patch!(ev({ body: { orgId: ORG, id, kind: "vehicle", patch } }));
const fileRequest = (body: Record<string, unknown>) => h.submit!(ev({ body: { orgId: ORG, kind: "vehicle", ...body } }));
const lastRequest = () => state.db.hoa_member_change_requests!.at(-1)!;
const refusal = (p: Promise<unknown>) => p.then(() => null, (e) => ({ statusCode: e.statusCode, message: e.message, reason: e.data?.reason }));

describe("the rule (pure)", () => {
  const p1 = { id: "s1", label: "P-1", current_unit: "u1" };

  it("a space of the vehicle's unit, or none; nothing else", () => {
    expect(checkVehicleSpace(null, null, "u1")).toEqual({ ok: true, space: null });
    expect(checkVehicleSpace("", null, "u1")).toEqual({ ok: true, space: null });
    expect(checkVehicleSpace("s1", p1, "u1")).toEqual({ ok: true, space: { id: "s1", label: "P-1" } });
    expect(checkVehicleSpace("s1", p1, "u2")).toEqual({ ok: false, reason: "not_units" });
    expect(checkVehicleSpace("s1", null, "u1")).toEqual({ ok: false, reason: "not_found" });
    expect(checkVehicleSpace("s1", p1, null)).toEqual({ ok: false, reason: "no_unit" });
    expect(checkVehicleSpace(42, p1, "u1")).toEqual({ ok: false, reason: "bad_space" });
  });

  it("a read shows a space only while the vehicle's unit holds it, and only for the units given", () => {
    expect(vehicleSpaceOf({ unit_id: "u1", space: p1 })).toEqual({ id: "s1", label: "P-1" });
    expect(vehicleSpaceOf({ unit_id: "u2", space: p1 })).toBeNull();
    expect(vehicleSpaceOf({ unit_id: "u1", space: "s1" })).toBeNull();
    expect(vehicleSpaceOf({ unit_id: "u1", space: p1 }, ["u2"])).toBeNull();
    expect(withVehicleSpace({ id: "v", unit_id: "u1", space: p1, make: "Ford" })).toEqual({ id: "v", unit_id: "u1", space: { id: "s1", label: "P-1" }, make: "Ford" });
  });

  it("the label is the space's, else nothing", () => {
    expect(vehicleSpotLabel({ space: { id: "s1", label: "P-1" } })).toBe("P-1");
    expect(vehicleSpotLabel({ space: null })).toBeNull();
    expect(vehicleSpotLabel({ space: "s1" })).toBeNull();
    expect(vehicleSpotLabel(null)).toBeNull();
  });

  it("vehicles on each space: the holder's live ones; which links an assignment clears", () => {
    const spaces = [p1, { id: "s2", current_unit: null }];
    const vehicles = [
      { id: "a", space: "s1", unit_id: "u1", make: "Ford", status: "published" },
      { id: "b", space: "s1", unit_id: "u2", make: "Saab" },
      { id: "c", space: "s1", unit_id: "u1", make: "Old", status: "archived" },
      { id: "d", space: "s2", unit_id: "u1", make: "Kia" },
    ];
    expect([...vehiclesBySpace(vehicles, spaces).entries()].map(([k, v]) => [k, v.map((x) => x.id)])).toEqual([["s1", ["a"]]]);
    expect(vehiclesToClear(vehicles, "s1", null)).toEqual(["a", "b", "c"]);
    expect(vehiclesToClear(vehicles, "s1", "u1")).toEqual(["b"]);
  });
});

describe("the admin's unit records", () => {
  it("adds a vehicle on one of the unit's spaces, or on none", async () => {
    const made = await addVehicle(U.u4B, { space: S.p2 });
    expect(vehicle(made.id)).toMatchObject({ unit_id: U.u4B, space: S.p2 });
    const none = await addVehicle(U.u4B, { space: null });
    expect(vehicle(none.id).space).toBeNull();
  });

  it("refuses another unit's space, a free one and another community's, each with a clear sentence", async () => {
    expect(await refusal(addVehicle(U.u4B, { space: S.p5 }))).toEqual({
      statusCode: 400,
      reason: "not_units",
      message: "That space isn't assigned to this vehicle's unit. Choose one of the unit's spaces, or none.",
    });
    expect(await refusal(addVehicle(U.u4B, { space: S.p9 }))).toMatchObject({ statusCode: 400, reason: "not_units" });
    expect(await refusal(addVehicle(U.u4B, { space: S.x1 }))).toMatchObject({ statusCode: 400, reason: "not_found" });
    expect(await refusal(addVehicle(U.u4B, { space: "P-1" }))).toMatchObject({ statusCode: 400 });
    expect(state.db.hoa_vehicles).toHaveLength(2);
  });

  it("changes a vehicle's space against its own unit; clears it; leaves it alone when not sent", async () => {
    await patchVehicle(V.bobCar, { space: S.p2 });
    expect(vehicle(V.bobCar).space).toBe(S.p2);
    expect(await refusal(patchVehicle(V.bobCar, { space: S.p5 }))).toMatchObject({ statusCode: 400, reason: "not_units" });
    await patchVehicle(V.bobCar, { make: "Ford F" });
    expect(vehicle(V.bobCar)).toMatchObject({ make: "Ford F", space: S.p2 });
    await patchVehicle(V.bobCar, { space: null });
    expect(vehicle(V.bobCar).space).toBeNull();
  });

  it("refuses the old free-text spot, saying spaces replaced it", async () => {
    const said = { statusCode: 400, message: SPOT_REPLACED };
    expect(await refusal(patchVehicle(V.annCar, { parking_spot: "14" }))).toMatchObject(said);
    expect(await refusal(patchVehicle(V.annCar, { parking_spot: null }))).toMatchObject(said);
    expect(await refusal(addVehicle(U.u4B, { parking_spot: "14" }))).toMatchObject(said);
    expect(vehicle(V.annCar)).not.toHaveProperty("parking_spot");
    expect(state.db.hoa_vehicles).toHaveLength(2);
  });

  it("only an admin writes", async () => {
    state.who = PERSONAS.owner;
    await expect(patchVehicle(V.bobCar, { space: S.p2 })).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("the unit records read", () => {
  const read = () => h.records!(ev({ query: { orgId: ORG, unitId: U.u4B } }));
  const spots = (r: any) => r.vehicles.map((v: any) => [v.make, v.space, vehicleSpotLabel(v)]);

  it("shows each vehicle's space label (read on the app token), and nothing once the space moves", async () => {
    expect(spots(await read())).toEqual([
      ["Ford", { id: S.p1, label: "P-1" }, "P-1"],
      ["Kia", null, null],
    ]);
    state.db.hoa_spaces!.find((s) => s.id === S.p1)!.current_unit = U.u5C;
    expect(spots(await read())[0]).toEqual(["Ford", null, null]);
  });

  it("a current occupant sees the label; a past one does not", async () => {
    state.who = PERSONAS.owner;
    expect(spots(await read())[0]).toEqual(["Ford", { id: S.p1, label: "P-1" }, "P-1"]);
    state.db.hoa_member_units!.find((l) => l.id === uuid(211))!.end_date = "2026-01-31";
    expect(spots(await read())[0]).toEqual(["Ford", null, null]);
  });
});

describe("a resident's change request", () => {
  beforeEach(() => {
    state.who = PERSONAS.owner;
  });

  it("files a new vehicle on one of the chosen unit's spaces, keeping the label for the reviewer", async () => {
    await fileRequest({ action: "create", payload: { make: "Mazda", unit_id: U.u5C, space: S.p5 } });
    expect(lastRequest().payload).toMatchObject({ unit_id: U.u5C, space: S.p5, space_label: "P-5" });
  });

  it("drops the old free-text spot from what a resident files", async () => {
    await fileRequest({ action: "create", payload: { make: "Mazda", unit_id: U.u5C, parking_spot: "14" } });
    expect(lastRequest().payload).toMatchObject({ make: "Mazda", unit_id: U.u5C });
    expect(lastRequest().payload).not.toHaveProperty("parking_spot");
  });

  it("refuses a space of the resident's other unit, of a neighbour's, or with no unit chosen", async () => {
    expect(await refusal(fileRequest({ action: "create", payload: { make: "Mazda", unit_id: U.u4B, space: S.p5 } }))).toMatchObject({ statusCode: 400, reason: "not_units" });
    expect(await refusal(fileRequest({ action: "create", payload: { make: "Mazda", unit_id: U.u4B, space: S.x1 } }))).toMatchObject({ statusCode: 400, reason: "not_found" });
    expect(await refusal(fileRequest({ action: "create", payload: { make: "Mazda", space: S.p1 } }))).toMatchObject({ statusCode: 400, reason: "no_unit" });
    expect(state.db.hoa_member_change_requests).toHaveLength(0);
  });

  it("an update checks against the vehicle's own unit; clearing is fine", async () => {
    await fileRequest({ action: "update", targetId: V.bobCar, payload: { make: "Ford", space: S.p2 } });
    expect(lastRequest().payload).toMatchObject({ space: S.p2, space_label: "P-2" });
    await fileRequest({ action: "update", targetId: V.bobCar, payload: { make: "Ford", space: "" } });
    expect(lastRequest().payload).toMatchObject({ space: null, space_label: null });
    expect(await refusal(fileRequest({ action: "update", targetId: V.bobCar, payload: { make: "Ford", space: S.p5 } }))).toMatchObject({ statusCode: 400 });
    // Ann's car is not Bob's to change, space or not.
    expect(await refusal(fileRequest({ action: "update", targetId: V.annCar, payload: { space: S.p1 } }))).toMatchObject({ statusCode: 403 });
  });

  it("approving writes the space; approving after the space was released is refused", async () => {
    await fileRequest({ action: "create", payload: { make: "Mazda", unit_id: U.u5C, space: S.p5 } });
    const cr = { ...lastRequest(), organization: ORG, member: ID.memberBob };
    await applyChangeRequest((globalThis as any).getTypedDirectus(), cr, "2026-12-04T12:00:00Z");
    expect(state.db.hoa_vehicles!.at(-1)).toMatchObject({ make: "Mazda", unit_id: U.u5C, space: S.p5 });
    // The reviewer's note for the label is not a vehicle field.
    expect(state.db.hoa_vehicles!.at(-1)).not.toHaveProperty("space_label");

    await fileRequest({ action: "update", targetId: V.bobCar, payload: { make: "Ford", space: S.p2 } });
    const later = { ...lastRequest(), organization: ORG, member: ID.memberBob };
    state.db.hoa_spaces!.find((s) => s.id === S.p2)!.current_unit = null;
    expect(await refusal(applyChangeRequest((globalThis as any).getTypedDirectus(), later, "2026-12-04T12:00:00Z"))).toMatchObject({ statusCode: 400, reason: "not_units" });
    expect(vehicle(V.bobCar).space).toBe(S.p1);
  });
});

describe("the email merge token", () => {
  const member = (vehicles: any[]) => ({ first_name: "B", vehicles });

  it("{{parking_spot}} reads the space's label while its unit holds it, else nothing", () => {
    expect(resolveMergeFields(member([{ unit_id: "u1", space: { id: "s1", label: "P-1", current_unit: "u1" } }]), {}).parking_spot).toBe("P-1");
    expect(resolveMergeFields(member([{ unit_id: "u1", space: { id: "s1", label: "P-1", current_unit: "u9" } }]), {}).parking_spot).toBe("");
    expect(resolveMergeFields(member([{ unit_id: "u1", space: null }]), {}).parking_spot).toBe("");
    expect(resolveMergeFields(member([]), {}).parking_spot).toBe("");
  });

  it("the audience read asks for the space's label with each vehicle", () => {
    const vehicles = audienceFields(false).find((f: any) => f && typeof f === "object" && "vehicles" in f) as any;
    expect(vehicles.vehicles).toEqual(expect.arrayContaining(["unit_id", { space: ["id", "label", "current_unit"] }]));
    expect(vehicles.vehicles).not.toContain("parking_spot");
  });
});
