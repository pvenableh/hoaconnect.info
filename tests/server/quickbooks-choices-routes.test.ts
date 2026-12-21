/**
 * Who does what and starting to write (docs/spec-quickbooks-push.md §7.1),
 * against the sample company.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sdkMock } from "./__fixtures__/ideas-db";
import { DEMO, call, install, link, reset, state } from "./__fixtures__/quickbooks-setup-db";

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
const reason = (p: Promise<unknown>) => p.then(() => null, (e) => e.data?.reason as string);

async function sample() {
  await call("connect", { orgId: DEMO, provider: "demo" });
  await call("confirm", { orgId: DEMO });
  Object.assign(link(DEMO), { status: "live" });
  state.db.finance_funds.push({ id: "f-op", organization: DEMO, name: "Operating", kind: "operating" });
  state.ledger = [];
}

describe("choices", () => {
  it("moves mode, recorder, setup and options together and records each change", async () => {
    vi.stubEnv("PAYMENT_OPTIONS", "1");
    await sample();
    expect(await call("choices", { orgId: DEMO, bills: "app", records: "bookkeeper" })).toEqual({ changed: true });
    expect(link(DEMO)).toMatchObject({ mode: "app_leads", offline_recorder: "bookkeeper" });
    const org = state.db.hoa_organizations.find((o: any) => o.id === DEMO);
    expect(org.payment_setup).toBe("quickbooks_app_bills");
    expect(org.payment_options.offline_recorder).toBe("bookkeeper");
    expect(org.quickbooks_leads).toBe(false);
    expect(state.ledger.map((e: any) => e.event_type)).toEqual(["quickbooks_owner_changed", "quickbooks_owner_changed"]);
    expect(await call("choices", { orgId: DEMO, bills: "app" })).toEqual({ changed: false });
  });

  it("is refused while something is being written", async () => {
    await sample();
    state.db.quickbooks_outbox.push({ id: "o1", link: link(DEMO).id, status: "unknown" });
    expect(await reason(call("choices", { orgId: DEMO, bills: "app" }))).toBe("writing_now");
  });
});

describe("accounts and writing", () => {
  it("asks one question per role, refuses a choice the company does not have, saves the rest", async () => {
    await sample();
    const { questions } = await call("accountsGet", undefined, { orgId: DEMO });
    expect(questions.map((q: any) => q.role)).toEqual(expect.arrayContaining(["clearing", "bank", "fee", "receivable", "undeposited"]));
    expect(questions.find((q: any) => q.role === "clearing")).toMatchObject({ suggestion: "90", value: null });
    expect(await reason(call("accountsPut", { orgId: DEMO, answers: [{ key: "clearing:any", qboId: "nope" }] }))).toBe("bad_answers");
    await call("accountsPut", { orgId: DEMO, answers: [{ key: "clearing:any", qboId: "90" }, { key: "bank:f-op", qboId: "35" }] });
    expect(state.db.quickbooks_account_map.map((r: any) => [r.role, r.qbo_id, r.qbo_name])).toEqual([
      ["clearing", "90", "Stripe Clearing"],
      ["bank", "35", "Operating Checking"],
    ]);
    await call("accountsPut", { orgId: DEMO, answers: [{ key: "clearing:any", qboId: null }] });
    expect(state.db.quickbooks_account_map).toHaveLength(1);
  });

  it("previews without writing, then starts once and keeps the date", async () => {
    await sample();
    const preview = await call("push", { orgId: DEMO, state: "on", from: "2026-12-01", preview: true });
    expect(preview).toMatchObject({ from: "2026-12-01", missing: [] });
    expect(link(DEMO).push_state).not.toBe("on");
    await call("push", { orgId: DEMO, state: "on", from: "2026-12-01" });
    expect(link(DEMO)).toMatchObject({ push_state: "on", push_from: "2026-12-01" });
    await call("push", { orgId: DEMO, state: "paused" });
    await call("push", { orgId: DEMO, state: "on", from: "2026-11-01" });
    expect(link(DEMO).push_from).toBe("2026-12-01");
    expect(state.ledger.map((e: any) => e.event_type)).toEqual(["quickbooks_writing_started"]);
  });

  it("will not start before the books do, or before the copy has finished", async () => {
    await sample();
    state.db.hoa_organizations.find((o: any) => o.id === DEMO).books_start_date = "2026-12-01";
    expect(await reason(call("push", { orgId: DEMO, state: "on", from: "2026-11-01" }))).toBe("before_books");
    Object.assign(link(DEMO), { status: "backfilling" });
    expect(await reason(call("push", { orgId: DEMO, state: "on" }))).toBe("not_live");
  });
});
