/**
 * The operator's history of AI turns and settings changes
 * (docs/plan-ai-access.md §2.15–2.21, §4 P8).
 *
 * Real: the recorders, the masking, the ops routes and their role guard, the
 * sweep, and the turn and settings routes that record. Stubbed: Directus (a
 * stateful memory store), the model, and the routes' community reads.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MemoryDirectus } from "./support/memory-directus";
import { memoryBatch } from "./support/memory-batch";
import { maskContact, maskDeep, settingsChangeLines } from "#core/shared/ai/activity";
import { opsCan } from "#core/shared/ops/permissions";
import { EXPORT_MAP, PLATFORM_COLLECTIONS } from "#core/shared/export/collections";

const h = vi.hoisted(() => ({ batch: null as any, answers: [] as any[], person: null as any }));

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);
vi.mock("#core/server/utils/directus-graphql", () => ({ readItemsBatch: (specs: any) => h.batch(specs) }));
vi.mock("#core/server/utils/guided-search", async () => {
  const { searchViewerFrom } = await import("#core/shared/search/viewer");
  return {
    runGuidedSearch: async (_e: any, _org: string, userId: string, q: string) => ({
      q,
      viewer: searchViewerFrom({ userId, actors: ["member"] }),
      actors: ["member"],
      org: null,
      answers: h.answers,
      passages: [],
      groups: [],
      extra: { org_name: [{ name: "Oak Court" }] },
    }),
  };
});
// The gate has its own tests (ai-access-settings-routes); here the caller is let in.
vi.mock("#core/server/utils/ai-access-admin", () => ({
  readAsAiAdmin: async () => ({}),
  aiPeopleSpecs: () => ({}),
  aiPeopleFrom: () => (h.person ? [h.person] : []),
}));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message ?? e.statusMessage), e));

const ORG = "org-1";
const ROLE = { appAdmin: "r-app-admin", support: "r-support", hoaAdmin: "r-hoa-admin" };
const NOW = new Date("2026-12-12T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

let db: MemoryDirectus;
let fail: string | null;
let sessionUser: { id: string; role: string };
let query: Record<string, string>;
let params: Record<string, string>;
let body: any;
const headers: Record<string, string> = {};

const event = () => ({ context: {} }) as any;

function writes() {
  return db.ops.filter((o: any) => !/^read/.test(o.op)).map((o: any) => o.collection as string);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  db = new MemoryDirectus({});
  h.batch = memoryBatch(db, {
    m2o: {
      "ai_activity.organization": "hoa_organizations",
      "ai_activity.user": "directus_users",
      "ai_settings_changes.organization": "hoa_organizations",
      "ai_settings_changes.actor": "directus_users",
      "ai_settings_changes.subject_member": "hoa_members",
    },
  });
  db.seed("hoa_organizations", [{ id: ORG, name: "Oak Court", modules: {}, feature_locks: null, ai_access: null, ai_improve_opt_in: true }]);
  db.seed("directus_users", [{ id: "u-owner", first_name: "Olive", last_name: "Owner", email: "olive@example.com" }]);
  db.seed("hoa_members", [{ id: "m-1", first_name: "Tess", last_name: "Tenant" }]);
  h.answers = [];
  h.person = null;
  fail = null;
  sessionUser = { id: "u-app", role: ROLE.appAdmin };
  query = {};
  params = {};
  body = {};

  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (fail && op.op === "createItem" && op.collection === fail) throw new Error("Directus: write failed");
      if (fail && op.op === "createItems" && op.collection === fail) throw new Error("Directus: write failed");
      return db.request(op);
    },
  }));
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { directusRoleAppAdmin: ROLE.appAdmin, directusRolePlatformSupport: ROLE.support, directusRoleHoaAdmin: ROLE.hoaAdmin },
  }));
  vi.stubGlobal("getUserSession", async () => ({ user: sessionUser }));
  vi.stubGlobal("requireUserSession", async () => ({ user: sessionUser }));
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("getRouterParam", (_e: any, name: string) => params[name]);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("setResponseHeader", (_e: any, k: string, v: string) => (headers[k] = v));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const turn = (over: Record<string, any> = {}) => ({
  orgId: ORG,
  userId: "u-owner",
  surface: "ask" as const,
  question: "When are my dues due?",
  answer: "On the 1st.",
  route: "answer",
  why: "fact",
  model: "records",
  ...over,
});

const recorder = () => import("#core/server/utils/ai-activity");
const route = async (path: string) => (await import(/* @vite-ignore */ `../../core/server/api/${path}`)).default as (e: any) => Promise<any>;

// ── What is stored ───────────────────────────────────────────────────────────

describe("masking", () => {
  it.each([
    ["mail olive@example.com please", "mail [email] please"],
    ["call (305) 555-0134 or 305.555.0134", "call [phone] or [phone]"],
    ["text +44 20 7946 0958 or 555-0134", "text [phone] or [phone]"],
    ["3055550134", "[phone]"],
  ])("%s", (given, stored) => {
    expect(maskContact(given)).toBe(stored);
  });

  it("leaves money, dates, units and ids alone", () => {
    const text = "Unit 1204 owes $1,250.00 since 2026-11-01, entry 5f0c1234-5678-4abc-9def-123456789012, ZIP 33131-1234.";
    expect(maskContact(text)).toBe(text);
  });

  it("masks inside citations", () => {
    expect(maskDeep([{ label: "From ada@hoa.org", date: "2026-12-01" }])).toEqual([{ label: "From [email]", date: "2026-12-01" }]);
  });
});

describe("recordAiActivity", () => {
  it("writes one row with the asker, a subject, masked text and the numbers", async () => {
    const { recordAiActivity } = await recorder();
    await recordAiActivity(event(), turn({ question: "Are my dues paid? Write me at olive@example.com", credits: 3, usage: { input_tokens: 10, output_tokens: 4 } }));
    expect(db.all("ai_activity")).toHaveLength(1);
    expect(db.all("ai_activity")[0]).toMatchObject({
      organization: ORG,
      user: "u-owner",
      surface: "ask",
      subject: "dues",
      question: "Are my dues paid? Write me at [email]",
      answer: "On the 1st.",
      credits: 3,
      input_tokens: 10,
      output_tokens: 4,
    });
  });

  it("keeps the numbers and no text when the community opted out", async () => {
    db.one("hoa_organizations", ORG)!.ai_improve_opt_in = false;
    const { recordAiActivity } = await recorder();
    await recordAiActivity(event(), turn({ citations: [{ id: "c" }], credits: 2 }));
    expect(db.all("ai_activity")[0]).toMatchObject({ question: null, answer: null, citations: null, credits: 2, subject: "dues" });
  });

  it("keeps no text when the opt-out cannot be read", async () => {
    const { recordAiActivity } = await recorder();
    await recordAiActivity(event(), turn({ orgId: "org-missing" }));
    expect(db.all("ai_activity")[0]).toMatchObject({ question: null, answer: null });
  });

  it("never throws when the write fails", async () => {
    fail = "ai_activity";
    const { recordAiActivity } = await recorder();
    await expect(recordAiActivity(event(), turn())).resolves.toBeUndefined();
  });
});

// ── Through a route ──────────────────────────────────────────────────────────

describe("a turn through POST /api/ai/ask", () => {
  const FACT = { intent: "next_due_date", title: "Next due date", text: "1 January.", to: "/money", date: null };

  beforeEach(() => {
    h.answers = [FACT];
    sessionUser = { id: "u-owner", role: "r-member" };
    body = { question: "When are my dues due?", slug: "oak" };
    vi.stubGlobal("resolveOrgId", async () => ORG);
    vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: false }));
    vi.stubGlobal("checkMembership", async () => ({ isMember: true }));
    vi.stubGlobal("getBoardPosition", async () => null);
    vi.stubGlobal("getManagerGrants", async () => null);
    vi.stubGlobal("requireAiAccess", async () => {});
    vi.stubGlobal("recordFreeTurn", async () => "tx-1");
  });

  it("records a free records answer once, and writes no ledger entry", async () => {
    const out = await (await route("ai/ask.post"))(event());
    expect(out).toMatchObject({ route: "answer", credits: 0 });
    expect(db.all("ai_activity")).toEqual([
      expect.objectContaining({ user: "u-owner", route: "answer", why: "fact", credits: 0, transaction: "tx-1", surface: "ask" }),
    ]);
    expect(writes()).toEqual(["ai_activity"]);
  });

  it("answers as usual when the activity write fails", async () => {
    fail = "ai_activity";
    await expect((await route("ai/ask.post"))(event())).resolves.toMatchObject({ route: "answer", grounded: true });
  });
});

// ── Settings changes ────────────────────────────────────────────────────────

describe("the settings trail", () => {
  const patchOrg = async (sent: Record<string, unknown>) => {
    body = { orgId: ORG, ...sent };
    sessionUser = { id: "u-owner", role: ROLE.hoaAdmin };
    return (await route("org/ai-access.patch"))(event());
  };

  it("writes one row with what changed, before and after, and no ledger entry", async () => {
    await patchOrg({ audiences: { ask: ["owners"] } });
    expect(db.all("ai_settings_changes")).toEqual([
      expect.objectContaining({
        organization: ORG,
        actor: "u-owner",
        kind: "audiences",
        before: { audiences: { ask: ["everyone"] } },
        after: { audiences: { ask: ["owners"] } },
      }),
    ]);
    expect(writes()).toEqual(["hoa_organizations", "ai_settings_changes"]);
  });

  it("records the opt-out without rewriting the audiences", async () => {
    await patchOrg({ ai_improve_opt_in: false });
    expect(db.one("hoa_organizations", ORG)).toMatchObject({ ai_improve_opt_in: false, ai_access: null });
    expect(db.all("ai_settings_changes")[0]).toMatchObject({
      kind: "improve_opt_in",
      before: { ai_improve_opt_in: true },
      after: { ai_improve_opt_in: false },
    });
  });

  it("records nothing for a save that changes nothing", async () => {
    await patchOrg({ member_monthly_credits: null });
    expect(db.all("ai_settings_changes")).toEqual([]);
  });

  it("saves even when the trail cannot be written", async () => {
    fail = "ai_settings_changes";
    await expect(patchOrg({ member_monthly_credits: 100 })).resolves.toMatchObject({ policy: { member_monthly_credits: 100 } });
  });

  it("records a member override with the member", async () => {
    db.seed("hoa_members", [{ id: "m-2", ai_access: null }]);
    h.person = { id: "m-2", admin: false, override: {}, who: { context: { active: true, hats: {} }, actors: ["member"] } };
    params = { id: "m-2" };
    body = { orgId: ORG, override: null };
    const handler = await route("org/members/[id]/ai-access.patch");
    await handler(event());
    expect(db.all("ai_settings_changes")).toEqual([]);
    h.person.override = { ask: "deny" };
    await handler(event());
    expect(db.all("ai_settings_changes")[0]).toMatchObject({ kind: "member_override", subject_member: "m-2", before: { ask: "deny" }, after: null });
  });

  it("records an assistant switch, and not another feature's", async () => {
    vi.stubGlobal("requireAdminAccess", async () => {});
    sessionUser = { id: "u-owner", role: ROLE.hoaAdmin };
    const handler = await route("hoa/modules/[key].patch");
    params = { key: "ai_draft" };
    body = { orgId: ORG, enabled: false };
    await handler(event());
    params = { key: "meetings" };
    await handler(event());
    expect(db.all("ai_settings_changes")).toEqual([
      expect.objectContaining({ kind: "feature", before: { ai_draft: true }, after: { ai_draft: false } }),
    ]);
  });

  it("reads in words", () => {
    expect(settingsChangeLines("feature", { ai_ask: true }, { ai_ask: false })).toEqual(["Ask and search: on → off"]);
    expect(settingsChangeLines("member_cap", { member_monthly_credits: null }, { member_monthly_credits: 50 })).toEqual([
      "Monthly limit per person: no limit → 50 credits",
    ]);
  });
});

// ── The operator console ────────────────────────────────────────────────────

describe("the console routes", () => {
  const PATHS = ["ops/ai-activity.get", "ops/ai-activity/[id].get", "ops/ai-activity/unanswered.get", "ops/ai-activity/export.get", "ops/ai-settings-changes.get"];

  beforeEach(() => {
    db.seed("ai_activity", [
      {
        id: "a1", date_created: daysAgo(1), organization: ORG, user: "u-owner", surface: "ask", route: "reason", why: "nothing_found",
        subject: "pets", question: "Can I keep a parrot?", answer: "The records don't say.", credits: 4,
      },
      {
        id: "a2", date_created: daysAgo(2), organization: ORG, user: "u-owner", surface: "assistant", route: "answer", why: "fact",
        subject: "board", question: null, answer: null, credits: 0, conversation: "c1",
      },
    ]);
    params = { id: "a1" };
  });

  it("is App Admin's alone", () => {
    expect(opsCan("app_admin", "ai.content")).toBe(true);
    expect(opsCan("platform_support", "ai.content")).toBe(false);
  });

  it.each([
    ["Platform Support", ROLE.support],
    ["a community admin", ROLE.hoaAdmin],
  ])("refuses %s on every route and hands nothing over", async (_who, role) => {
    sessionUser = { id: "u-x", role };
    for (const path of PATHS) {
      await expect((await route(path))(event()), path).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(db.ops).toEqual([]);
  });

  it("lists turns with totals and no text, recording no view", async () => {
    const out = await (await route("ops/ai-activity.get"))(event());
    expect(out.totals).toEqual({ turns: 2, routed: 2, records: 1, credits: 4, unanswered: 1 });
    expect(out.rows.map((r: any) => r.id)).toEqual(["a1", "a2"]);
    expect(out.rows[0]).toMatchObject({ community: "Oak Court", person: "Olive Owner", subject: "pets" });
    expect(JSON.stringify(out)).not.toContain("parrot");
    expect(out.bySubject.map((g: any) => g.key).sort()).toEqual(["board", "pets"]);
    expect(db.all("ai_activity_views")).toEqual([]);
    expect(db.ops.filter((o: any) => o.collection === "ai_activity")).toHaveLength(1);
  });

  it("filters, and refuses a filter it does not know", async () => {
    const list = await route("ops/ai-activity.get");
    query = { surface: "assistant", subject: "", org: ORG };
    expect((await list(event())).rows.map((r: any) => r.id)).toEqual(["a2"]);
    query = { surface: "nope" };
    await expect(list(event())).rejects.toMatchObject({ statusCode: 400 });
  });

  it("records who opened a turn", async () => {
    const out = await (await route("ops/ai-activity/[id].get"))(event());
    expect(out.turn).toMatchObject({ question: "Can I keep a parrot?", answer: "The records don't say." });
    expect(db.all("ai_activity_views")).toEqual([expect.objectContaining({ viewer: "u-app", activity: "a1" })]);
    expect(writes()).toEqual(["ai_activity_views"]);
  });

  it("hands over no text it could not record", async () => {
    fail = "ai_activity_views";
    await expect((await route("ops/ai-activity/[id].get"))(event())).rejects.toThrow("write failed");
  });

  it("records each question shown in the unanswered list", async () => {
    const out = await (await route("ops/ai-activity/unanswered.get"))(event());
    expect(out.turns.map((t: any) => t.id)).toEqual(["a1"]);
    expect(db.all("ai_activity_views").map((v: any) => v.activity)).toEqual(["a1"]);
  });

  it("exports CSV and records the turns whose text it carries", async () => {
    db.one("ai_activity", "a1")!.question = "=HYPERLINK(1), please";
    const csv = await (await route("ops/ai-activity/export.get"))(event());
    expect(headers["content-type"]).toContain("text/csv");
    expect(csv.split("\n")).toHaveLength(3);
    expect(csv).toContain("\"'=HYPERLINK(1), please\"");
    expect(db.all("ai_activity_views").map((v: any) => v.activity)).toEqual(["a1"]);
  });

  it("lists settings changes with names", async () => {
    db.seed("ai_settings_changes", [
      { id: "s1", date_created: daysAgo(1), organization: ORG, actor: "u-owner", subject_member: "m-1", kind: "member_override", before: null, after: { "*": "deny" } },
    ]);
    query = { org: ORG };
    const out = await (await route("ops/ai-settings-changes.get"))(event());
    expect(out.changes).toEqual([expect.objectContaining({ community: "Oak Court", actor: "Olive Owner", member: "Tess Tenant" })]);
  });
});

// ── The sweep and the export ────────────────────────────────────────────────

describe("after 12 months", () => {
  beforeEach(() => {
    db.seed("ai_activity", [
      { id: "old", date_created: daysAgo(366), question: "q", answer: "a", citations: [{ id: 1 }], credits: 5, subject: "dues" },
      { id: "new", date_created: daysAgo(364), question: "q", answer: "a", citations: null, credits: 1, subject: "dues" },
    ]);
  });

  it("drops the text and keeps the numbers", async () => {
    const { clearOldAiText } = await recorder();
    await expect(clearOldAiText(NOW)).resolves.toMatchObject({ cleared: 1 });
    expect(db.one("ai_activity", "old")).toMatchObject({ question: null, answer: null, citations: null, credits: 5, subject: "dues" });
    expect(db.one("ai_activity", "new")).toMatchObject({ question: "q", answer: "a" });
  });

  it("counts and changes nothing on a dry run", async () => {
    const { clearOldAiText } = await recorder();
    await expect(clearOldAiText(NOW, { dryRun: true })).resolves.toMatchObject({ cleared: 1 });
    expect(db.one("ai_activity", "old")!.question).toBe("q");
  });
});

describe("the community data export", () => {
  it.each(["ai_activity", "ai_activity_views", "ai_settings_changes"])("leaves %s out", (collection) => {
    expect(PLATFORM_COLLECTIONS[collection]).toBeTruthy();
    expect(EXPORT_MAP.map((e) => e.collection)).not.toContain(collection);
  });
});
