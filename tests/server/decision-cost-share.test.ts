/** GET /api/org/polls/:id gives an owner their share of a cost, and nobody else one. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());

const state: DecisionState = { who: WHO.ownerA, db: decisionsDb(), notified: [] };
let get: (e: any) => Promise<any>;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  get = (await import("#core/server/api/org/polls/[id].get")).default as typeof get;
});
beforeEach(() => {
  state.db = decisionsDb();
});

const share = async (who: Who, id = "ballot") => {
  state.who = who;
  return (await get(ev({ params: { id }, query: { orgId: ORG } }))).decision.you.costShare;
};

describe("an owner's share on the decision read", () => {
  it("is one of the four active units, two for an owner of two, on polls and ballots", async () => {
    expect(await share(WHO.ownerA)).toEqual({ fraction: 0.25, units: 1, of: 4, basis: "equal" });
    expect(await share(WHO.ownerTwo, "poll")).toMatchObject({ units: 2, fraction: 0.5 });
  });

  it("is absent for a tenant, an ended owner and a board seat with no unit", async () => {
    expect(await share(WHO.tenant, "poll")).toBeNull();
    expect(await share(WHO.endedOwner, "poll")).toBeNull();
    expect(await share(WHO.board)).toBeNull();
  });
});
