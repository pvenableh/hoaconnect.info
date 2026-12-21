/**
 * The §3.3a guard rails (docs/spec-quickbooks-push.md §7): one company per
 * community, confirm the company before anything is copied, who may connect.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sdkMock } from "./__fixtures__/ideas-db";
import { DEMO, ORG, OTHER, REALM, call, install, intuit, link, reset, signIn, state } from "./__fixtures__/quickbooks-setup-db";

vi.mock("@directus/sdk", async () => sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

beforeAll(async () => {
  await install();
});
beforeEach(async () => {
  vi.stubEnv("QUICKBOOKS_PUSH", "1");
  await reset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.statusCode as number);
const reason = (p: Promise<unknown>) => p.then(() => null, (e) => e.data?.reason as string);

/** A second community whose admin is the same person. */
function addSecond() {
  state.db.hoa_members.push({ id: "m2", user: "uA", organization: OTHER, status: "active", role: "role-admin", manager_permissions: null, board_member_terms: [] });
}

describe("one company, one community", () => {
  it("refuses a company already linked, naming the other community only to someone with access to both", async () => {
    addSecond();
    expect(await signIn(OTHER)).toContain("connected=1");
    expect(link(OTHER)).toMatchObject({ status: "confirming", active_key: `sandbox:${REALM}` });

    const back = await signIn(ORG);
    expect(back).toContain("error=company_linked");
    expect(link(ORG)).toBeUndefined();
    expect((await call("status", undefined, { orgId: ORG, realm: REALM })).push.linkedTo).toBe("Elm HOA");

    state.db.hoa_members = state.db.hoa_members.filter((m: any) => m.id !== "m2");
    expect((await call("status", undefined, { orgId: ORG, realm: REALM })).push.linkedTo).toBeNull();
  });

  it("disconnecting frees the company", async () => {
    addSecond();
    await signIn(OTHER);
    await call("confirm", { orgId: OTHER });
    await call("disconnect", { orgId: OTHER });
    expect(state.db.quickbooks_links[0]).toMatchObject({ status: "frozen", active_key: null, push_state: "off" });
    expect(await signIn(ORG)).toContain("connected=1");
  });
});

describe("confirm first", () => {
  it("copies nothing while confirming", async () => {
    await signIn(ORG);
    const { runSyncPass } = await import("#core/server/quickbooks/sync");
    expect((await runSyncPass(link() as any, { trigger: "manual" })).state).toBe("skipped");
    expect(state.ledger).toEqual([]);
    expect((await call("status", undefined, { orgId: ORG })).link.status).toBe("confirming");
  });

  it("yes starts the copy with the company in the ledger", async () => {
    await signIn(ORG);
    await call("confirm", { orgId: ORG });
    expect(link()).toMatchObject({ status: "backfilling", mode: "quickbooks_leads", offline_recorder: "app" });
    expect(state.ledger.map((e: any) => e.event_type)).toEqual(["quickbooks_connected"]);
    expect(await reason(call("cancel", { orgId: ORG }))).toBe("not_confirming");
  });

  it("no revokes the token and removes the connection and link", async () => {
    await signIn(ORG);
    await call("cancel", { orgId: ORG });
    expect(intuit.calls.some((c) => c.url.includes("/revoke"))).toBe(true);
    expect(state.db.quickbooks_links).toEqual([]);
    expect(state.db.hoa_connections).toEqual([]);
  });

  it("an unanswered sign-in is cancelled after a day, not before", async () => {
    await signIn(ORG);
    const { sweepUnconfirmed } = await import("#core/server/quickbooks/connect");
    expect(await sweepUnconfirmed(new Date())).toBe(0);
    expect(await sweepUnconfirmed(new Date(Date.now() + 25 * 3_600_000))).toBe(1);
    expect(state.db.quickbooks_links).toEqual([]);
  });
});

describe("who may connect", () => {
  it("a manager with the grant connects and cannot disconnect or choose", async () => {
    state.who = "connector";
    expect(await signIn(ORG)).toContain("connected=1");
    await call("confirm", { orgId: ORG });
    expect(await status(call("disconnect", { orgId: ORG }))).toBe(403);
    expect(await status(call("choices", { orgId: ORG, bills: "app" }))).toBe(403);
    expect(await status(call("accountsGet", undefined, { orgId: ORG }))).toBe(403);
  });

  it("that manager cannot swap the company", async () => {
    await signIn(ORG);
    await call("confirm", { orgId: ORG });
    state.who = "connector";
    expect(await signIn(ORG, "999000")).toContain("error=forbidden");
    expect(link().realm_id).toBe(REALM);
  });

  it("billing managers and owners cannot connect", async () => {
    for (const who of ["billing", "owner"]) {
      state.who = who;
      expect([403, 404]).toContain(await status(call("connect", { orgId: ORG, provider: "quickbooks" })));
    }
  });

  it("with writing off the grant does nothing and the new routes answer 503", async () => {
    vi.stubEnv("QUICKBOOKS_PUSH", "");
    state.who = "connector";
    expect(await status(call("connect", { orgId: ORG, provider: "quickbooks" }))).toBe(404);
    state.who = "admin";
    for (const name of ["confirm", "cancel", "choices", "push", "outbox", "holds", "settle", "addCustomers", "accountsGet"]) {
      expect(await status(call(name, { orgId: ORG }, { orgId: ORG })), name).toBe(503);
    }
    await call("connect", { orgId: DEMO, provider: "demo" });
    expect(link(DEMO).status).toBe("backfilling");
    expect("active_key" in link(DEMO)).toBe(false);
  });
});
