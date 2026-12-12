/**
 * GET /api/org/directory for the manager directory's lookup
 * (docs/plan-ux-rollout.md W8.6): one community as before, and "All my
 * communities" in one members read, gated per community exactly as one
 * community is (requireAreaWork on `directory`): a community the caller
 * cannot work is left out, rows and name. Run against the in-memory Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const THIRD = "org-third";
const state: { who: Who; db: Db; can: Record<string, string[]> } = { who: PERSONAS.manager, db: seed(), can: {} };

/** requireAreaWork per community: admin, or `directory` held in that community. */
const gate = vi.fn(async (_e: any, orgId: string, key: string) => {
  if (state.who.admin) return { via: "admin" };
  if ((state.can[orgId] ?? []).includes(key)) return { via: "manager" };
  throw Object.assign(new Error(`Not authorized for this action (${key})`), { statusCode: 403 });
});
const snapshots = vi.fn(async () => null);
let calls: ReturnType<typeof stubGlobals>;

function stubAll() {
  calls = stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAreaWork", gate);
  vi.stubGlobal("accessSnapshot", snapshots);
}

let route: (e: any) => Promise<any>;
beforeAll(async () => {
  stubAll();
  route = (await import("#core/server/api/org/directory/index.get")).default as any;
});

beforeEach(() => {
  stubAll();
  gate.mockClear();
  snapshots.mockClear();
  state.db = seed();
  state.db.hoa_organizations!.push({ id: THIRD, name: "Third Place" });
  state.db.hoa_members!.push(
    { id: uuid(902), organization: ORG, first_name: "Cy", last_name: "Tenant", email: "cy@example.test", phone: null, member_type: "tenant", status: "active" },
    { id: uuid(903), organization: THIRD, first_name: "Tia", last_name: "Third", email: "tia@example.test", phone: "555-0103", member_type: "owner", status: "active" }
  );
  state.who = PERSONAS.manager;
  state.can = { [ORG]: ["directory"], [OTHER]: ["directory"], [THIRD]: ["projects"] };
});

const call = (query: any) => route(ev({ query }));
const ids = (members: any[]) => members.map((m) => m.id);

describe("GET /api/org/directory, one community", () => {
  it("returns this community's members, with no community list", async () => {
    const out = await call({ orgId: ORG });
    expect(ids(out.members)).toContain(uuid(902));
    expect(ids(out.members)).not.toContain(ID.memberOther);
    expect(out.communities).toBeUndefined();
    expect(out.members.find((m: any) => m.id === uuid(902))).toMatchObject({ member_type: "tenant", unit: null });
  });

  it("refuses a caller without the directory area here", async () => {
    state.can[ORG] = [];
    await expect(call({ orgId: ORG })).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("GET /api/org/directory, all my communities", () => {
  it("reads every asked community's members in ONE read and keeps the ones the caller works", async () => {
    const out = await call({ orgId: ORG, orgIds: `${OTHER},${THIRD}` });
    const reads = calls.calls.filter((c: any) => c.collection === "hoa_members");
    expect(reads).toHaveLength(1);
    expect(reads[0].query.filter).toEqual({ organization: { _in: [ORG, OTHER, THIRD] }, status: { _eq: "active" } });
    expect(reads[0].query.fields).toContain("organization");

    expect(ids(out.members)).toEqual(expect.arrayContaining([uuid(902), ID.memberOther]));
    // Third Place: the caller holds projects there, not directory.
    expect(ids(out.members)).not.toContain(uuid(903));
    expect(out.communities).toEqual([
      { id: ORG, name: "1033 Lenox" },
      { id: OTHER, name: "Elsewhere" },
    ]);
    expect(out.members.find((m: any) => m.id === ID.memberOther).organization).toBe(OTHER);
  });

  it("gates each community with the same check as one community, and primes each other community's standing", async () => {
    await call({ orgId: ORG, orgIds: [OTHER, THIRD, ORG] });
    expect(gate.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [ORG, "directory"],
      [OTHER, "directory"],
      [THIRD, "directory"],
    ]);
    expect(snapshots.mock.calls.map((c: any[]) => c[1])).toEqual([OTHER, THIRD]);
  });

  it("an admin of every community reads all three", async () => {
    state.who = PERSONAS.admin;
    const out = await call({ orgId: ORG, orgIds: `${OTHER},${THIRD}` });
    expect(ids(out.members)).toEqual(expect.arrayContaining([uuid(902), ID.memberOther, uuid(903)]));
    expect(out.communities.map((c: any) => c.id)).toEqual([ORG, OTHER, THIRD]);
  });

  it("still refuses when the page's own community is not the caller's, whatever else is asked", async () => {
    state.can[ORG] = [];
    await expect(call({ orgId: ORG, orgIds: OTHER })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("refuses without a session and without an orgId", async () => {
    state.who = PERSONAS.nobody;
    await expect(call({ orgId: ORG, orgIds: OTHER })).rejects.toMatchObject({ statusCode: 401 });
    state.who = PERSONAS.manager;
    await expect(call({ orgIds: OTHER })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("passes a failure other than a refusal through", async () => {
    gate.mockImplementationOnce(async () => ({ via: "manager" })).mockImplementationOnce(async () => {
      throw Object.assign(new Error("boom"), { statusCode: 500 });
    });
    await expect(call({ orgId: ORG, orgIds: OTHER })).rejects.toMatchObject({ statusCode: 500 });
  });
});

describe("directoryMember", () => {
  it("names the current units, primary first, and resolves the residency word", async () => {
    const { directoryMember } = await import("#core/server/api/org/directory/index.get");
    const out = directoryMember(
      {
        id: "m",
        member_type: "owner",
        units: [
          { member_type: "owner", is_primary_unit: false, end_date: null, unit_id: { unit_number: "12" } },
          { member_type: "owner", is_primary_unit: true, end_date: null, unit_id: { unit_number: "4B" } },
          { member_type: "tenant", is_primary_unit: false, end_date: "2020-01-01", unit_id: { unit_number: "9" } },
        ],
      },
      new Date("2026-12-11")
    );
    expect(out).toEqual({ id: "m", member_type: "owner", unit: "4B, 12" });
  });
});
