/** A unit's mailbox: saved by the create and update routes, returned by the unit page's read. */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const UNIT = uuid(111);
const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
const handlers: Record<string, (e: any) => Promise<any>> = {};

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAdminAccess", async () => ({ userId: ID.userAdmin }));
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: ID.userAdmin }));
  for (const name of ["create.post", "update.post", "records.get"]) {
    handlers[name] = (await import(/* @vite-ignore */ `#core/server/api/hoa/units/${name}`)).default;
  }
});

beforeEach(() => {
  state.db = { ...seed(), hoa_units: [{ id: UNIT, organization: ORG, unit_number: "4B", status: "active" }] };
});

const saved = () => state.db.hoa_units!.find((u) => u.id === UNIT)!;

describe("unit mailbox", () => {
  it("is set on a new unit, trimmed", async () => {
    await handlers["create.post"]!(ev({ body: { organizationId: ORG, unit_number: "5A", mailbox: " 12 " } }));
    expect(state.db.hoa_units!.at(-1)).toMatchObject({ unit_number: "5A", mailbox: "12" });
  });

  it("is changed, left alone when not sent, and cleared by an empty value", async () => {
    await handlers["update.post"]!(ev({ body: { unitId: UNIT, mailbox: "7" } }));
    expect(saved().mailbox).toBe("7");
    await handlers["update.post"]!(ev({ body: { unitId: UNIT, status: "inactive" } }));
    expect(saved().mailbox).toBe("7");
    await handlers["update.post"]!(ev({ body: { unitId: UNIT, mailbox: "" } }));
    expect(saved().mailbox).toBeNull();
  });

  it("comes back with the unit's records", async () => {
    saved().mailbox = "7";
    const res = await handlers["records.get"]!(ev({ query: { orgId: ORG, unitId: UNIT } }));
    expect(res.unit).toMatchObject({ unit_number: "4B", mailbox: "7" });
  });
});
