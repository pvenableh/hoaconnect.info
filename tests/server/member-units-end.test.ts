/**
 * End Ownership (docs/spec-payments-desk.md §17.3): an admin sets the owner
 * link's `end_date` and nothing else changes; Remove keeps deleting a link with
 * no money history and refuses one with any.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const UNIT = uuid(971);
const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let end: (e: any) => Promise<any>;
let remove: (e: any) => Promise<any>;

const db = (): Db => ({
  ...seed(),
  hoa_units: [{ id: UNIT, organization: ORG, unit_number: "4B" }],
  hoa_member_units: [
    { id: "own", member_id: ID.memberBob, unit_id: UNIT, member_type: "owner", start_date: "2020-01-01", end_date: null },
    { id: "rent", member_id: ID.memberAnn, unit_id: UNIT, member_type: "tenant", end_date: null },
  ],
  payment_requests: [{ id: "dec", organization: ORG, member: ID.memberBob, unit: UNIT, amount: 406, amount_paid: 0, status: "active" }],
});
const call = (over: Record<string, unknown> = {}) => end(ev({ body: { orgId: ORG, assignmentId: "own", endDate: "2026-12-14", ...over } }));
const link = (id: string) => state.db.hoa_member_units!.find((l) => l.id === id);

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("requireAdminAccess", async (_e: unknown, org: string) => {
    if (!state.who.admin || org !== ORG) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  end = (await import("#core/server/api/hoa/member-units/end.post")).default;
  remove = (await import("#core/server/api/hoa/member-units/remove.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
});

describe("POST /api/hoa/member-units/end", () => {
  it("sets the last day, keeps the link and leaves what was billed", async () => {
    const before = structuredClone(state.db.payment_requests);
    await expect(call()).resolves.toMatchObject({ success: true, endDate: "2026-12-14" });
    expect(link("own")).toMatchObject({ end_date: "2026-12-14", member_type: "owner", start_date: "2020-01-01" });
    expect(state.db.payment_requests).toEqual(before);
    // The same day again answers as before; another day is refused.
    await expect(call()).resolves.toMatchObject({ success: true });
    await expect(call({ endDate: "2026-12-01" })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("is for this community's admins, on an ownership, from after it began", async () => {
    state.who = PERSONAS.owner;
    await expect(call()).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    await expect(call({ orgId: OTHER })).rejects.toMatchObject({ statusCode: 403 });
    await expect(call({ assignmentId: "rent" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ endDate: "2019-12-31" })).rejects.toMatchObject({ statusCode: 422 });
    expect(link("own")!.end_date).toBeNull();
  });
});

describe("POST /api/hoa/member-units/remove", () => {
  const drop = (assignmentId: string) => remove(ev({ body: { assignmentId } }));

  it("refuses a link with charges on the home, and deletes one without", async () => {
    await expect(drop("own")).rejects.toMatchObject({ statusCode: 409, message: "This owner has charges on this home. End the ownership instead." });
    expect(link("own")).toBeDefined();
    await drop("rent");
    expect(link("rent")).toBeUndefined();
  });
});
