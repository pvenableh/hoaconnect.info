/**
 * The suggested prompts (docs/plan-ai-access.md §3.5, P6): a prompt needing
 * money:read never reaches an owner, a count the caller cannot see is never
 * read, and every prompt does something with the AI off.
 */
import { describe, it, expect } from "vitest";
import {
  MAX_PROMPTS,
  promptNoun,
  promptReads,
  promptsFor,
  resolvePrompt,
  promptSpends,
  type PromptFacts,
  type PromptRole,
} from "#core/shared/ai/prompts";
import { capabilitiesFor, type Actor } from "#core/shared/permissions";
import { matchIntents } from "#core/shared/search/intents";
import { searchTerms } from "#core/shared/search/terms";
import { emptyRoleContext } from "#core/shared/roles/role-context";
import { roleSpecs } from "#core/server/utils/prompt-reads";

function who(actors: Actor[], patch: Partial<PromptRole> = {}): [PromptRole, ReturnType<typeof capabilitiesFor>] {
  const base = emptyRoleContext("org");
  const admin = actors.includes("admin");
  const board = actors.some((a) => a.startsWith("board_"));
  const areas = admin
    ? (Object.fromEntries(Object.keys(base.areas).map((k) => [k, { canWork: true, isNotified: false }])) as PromptRole["areas"])
    : base.areas;
  return [
    { active: true, residency: "owner", hats: { admin, board, manager: actors.includes("property_manager") }, areas, actors, ...patch },
    capabilitiesFor(actors),
  ];
}
const owner = who(["member"]);
const tenant = who(["member"], { residency: "tenant" });
const treasurer = who(["member", "board_treasurer"]);
const secretary = who(["member", "board_secretary"]);
const admin = who(["admin", "member"]);
const manager = who(["member", "property_manager"], {
  residency: "none",
  areas: { ...emptyRoleContext().areas, violations: { canWork: true, isNotified: false }, directory: { canWork: true, isNotified: false } },
});
const EVERYONE = { owner, tenant, treasurer, secretary, admin, manager };

const FACTS: PromptFacts = {
  // `funds` is a Track-level feature.
  org: { modules: { finance_level: "track" }, feature_locks: null },
  meeting: { title: "December board meeting" },
  announcement: { id: "e1", web_slug: "pool", subject: "Pool closing" },
  rule: { title: "Pet policy" },
  document: { title: "Bylaws" },
  pastDueUnits: 3,
  unminuted: 2,
  openRequests: 4,
  pendingChanges: 1,
  setupPath: "/admin/settings/domains",
};
const ids = ([role, caps]: ReturnType<typeof who>, facts = FACTS, scope?: string) =>
  promptsFor(role, caps, facts, scope).map((p) => p.id);

describe("promptsFor", () => {
  it("never offers a money:read prompt to an owner or tenant, even handed the count", () => {
    for (const person of [owner, tenant, manager]) {
      expect(ids(person)).not.toContain("past_due");
      expect(ids(person)).not.toContain("reserve_fund");
    }
    expect(ids(treasurer)).toEqual(["past_due", "reserve_fund", "my_balance", "next_meeting", "rule", "announcement"]);
  });

  it("offers each role its own counts", () => {
    expect(ids(owner)).toEqual(["my_balance", "next_meeting", "rule", "announcement"]);
    expect(ids(secretary)).toContain("missing_minutes");
    expect(ids(manager)).toEqual(expect.arrayContaining(["open_requests", "review_queue"]));
    expect(ids(admin)).toEqual(expect.arrayContaining(["review_queue", "past_due", "open_requests", "setup_gaps"]));
    for (const person of Object.values(EVERYONE)) expect(ids(person).length).toBeLessThanOrEqual(MAX_PROMPTS);
  });

  it("says nothing about a count of zero or a module that is off", () => {
    expect(ids(treasurer, { ...FACTS, pastDueUnits: 0 })).not.toContain("past_due");
    expect(ids(treasurer, { ...FACTS, org: { modules: { finance_level: "track", payments: false } } })).toEqual(["next_meeting", "rule", "announcement", "document"]);
  });

  it("fills a community with little in it from the fallbacks", () => {
    expect(ids(owner, { org: null })).toEqual(["my_balance", "file_request", "find_documents"]);
  });

  it("narrows to the page's scope", () => {
    expect(ids(treasurer, FACTS, "money")).toEqual(["past_due", "reserve_fund", "my_balance"]);
    expect(ids(owner, FACTS, "dashboard")).toEqual(ids(owner));
  });
});

describe("every prompt resolves with AI off", () => {
  const all = Object.values(EVERYONE).flatMap(([role, caps]) => [
    ...promptsFor(role, caps, FACTS),
    ...promptsFor(role, caps, { org: null }),
    ...["request", "project", "meeting", "member", "vendor", "channel"].flatMap((type) =>
      promptsFor(role, caps, FACTS, null, {
        type,
        label: "Roof leak",
        record: { category: "Roofing", status: "open", agenda: "<p>Budget</p>", when: "Dec 24", description: "<p>Water</p>", openTasks: ["Bids"] },
      }),
    ),
  ]);

  it("to a page, a fact or words that search; never to a model", () => {
    for (const p of all) {
      const action = resolvePrompt(p, null);
      expect("ask" in action, p.text).toBe(false);
      if ("to" in action) expect(action.to, p.text).toMatch(/^\//);
      else if ("fact" in action) expect(action.fact.length, p.text).toBeGreaterThan(0);
      else if ("search" in action) expect(searchTerms(action.search).length, p.text).toBeGreaterThan(0);
    }
  });

  it("an intent prompt's own words match that intent", () => {
    for (const p of all) {
      if ("intent" in p.engine) expect(matchIntents(p.text).map((i) => i.id), p.text).toContain(p.engine.intent);
    }
    const [role, caps] = owner;
    const annual = promptsFor(role, caps, { ...FACTS, meeting: { title: "Annual Assembly" } }).find((p) => p.id === "next_meeting")!;
    expect(annual.text).toBe("When is the next meeting?");
  });

  it("goes to a model only when that surface can answer it", () => {
    const [role, caps] = treasurer;
    const byId = Object.fromEntries(promptsFor(role, caps, FACTS).map((p) => [p.id, p]));
    expect(resolvePrompt(byId.next_meeting!, "assistant")).toEqual({ ask: "When is the December board meeting?" });
    expect(resolvePrompt(byId.next_meeting!, "ask")).toEqual({ search: "When is the December board meeting?" });
    // P7: the assistant's router answers past due from the records, free.
    expect(resolvePrompt(byId.past_due!, "assistant")).toEqual({ ask: "Who is past due? (3 units)" });
    expect(resolvePrompt(byId.past_due!, null)).toEqual({ search: "Who is past due? (3 units)" });
    // The fund balances come from the fund rows too (intent fund_balance), free.
    expect(resolvePrompt(byId.reserve_fund!, "assistant")).toEqual({ ask: "What is in the reserve fund?" });
    expect(resolvePrompt(byId.reserve_fund!, null)).toEqual({ search: "What is in the reserve fund?" });
  });

  it("spends credits exactly when picking it asks the model (the cost mark's rule)", () => {
    const [role, caps] = treasurer;
    const byId = Object.fromEntries(promptsFor(role, caps, FACTS).map((p) => [p.id, p]));
    expect(promptSpends(byId.next_meeting!, "assistant")).toBe(true);
    expect(promptSpends(byId.next_meeting!, "ask")).toBe(false);
    expect(promptSpends(byId.next_meeting!, null)).toBe(false);
    // A quick answer the router gives from the records: never a spend.
    expect(promptSpends(byId.reserve_fund!, "assistant")).toBe(promptSpends(byId.past_due!, "assistant"));
    expect(promptSpends(byId.reserve_fund!, null)).toBe(false);
  });
});

describe("entity prompts", () => {
  const entity = (type: string, record?: object) => promptsFor(...owner, FACTS, null, { type, label: "Roof leak", record });

  it("are filled from the record on the page", () => {
    const request = entity("violation", { assignee: "Priya Nair", status: "in_progress", updated: "Dec 10", category: "Noise" });
    expect(request.map((p) => p.engine)).toEqual([
      { fact: "Assigned to Priya Nair. Status: in progress. Last updated Dec 10." },
      { search: "Noise" },
    ]);
    expect(entity("request", {})[0]!.engine).toEqual({ fact: "Nobody is assigned yet." });
    expect(entity("project", { openTasks: [] })[0]!.engine).toEqual({ fact: "No open tasks." });
  });

  it("say nothing about a record the page has not loaded", () => {
    expect(entity("project").map((p) => p.id)).toEqual(["covering_rule"]);
    expect(entity("meeting")).toEqual([]);
    expect([promptNoun("ticket"), promptNoun("meeting"), promptNoun("vendor")]).toEqual(["request", "meeting", "page"]);
  });
});

describe("the reads behind the counts", () => {
  const specsFor = ([role, caps]: ReturnType<typeof who>) =>
    Object.keys(roleSpecs("org", role, promptReads(role, caps), new Date("2026-12-12"), true)).sort();

  it("reads no count the caller may not see", () => {
    expect(specsFor(owner)).toEqual([]);
    expect(specsFor(tenant)).toEqual([]);
    expect(specsFor(treasurer)).toEqual(["pr_chunks", "pr_lead", "pr_past_due"]);
    expect(specsFor(secretary)).toEqual(["pr_chunks", "pr_lead", "pr_past_due", "pr_unminuted"]);
    expect(specsFor(manager)).toEqual(["pr_changes", "pr_chunks", "pr_requests"]);
  });

  it("counts only published meetings for a secretary outside the meetings area; the admin counts all", () => {
    const unminuted = ([role, caps]: ReturnType<typeof who>) =>
      JSON.stringify(roleSpecs("org", role, promptReads(role, caps), new Date("2026-12-12"), true).pr_unminuted!.filter);
    expect(unminuted(secretary)).toContain('"is_published":{"_eq":true}');
    expect(unminuted(admin)).not.toContain("is_published");
  });

  it("limits a violations-only manager to violation requests, and every read to the community", () => {
    const [role, caps] = manager;
    const specs = roleSpecs("org", role, promptReads(role, caps), new Date(), true);
    expect(specs.pr_requests!.filter).toMatchObject({ type: { _eq: "violation" }, organization: { _eq: "org" } });
    const [a, c] = admin;
    for (const spec of Object.values(roleSpecs("org", a, promptReads(a, c), new Date(), true))) {
      expect(JSON.stringify(spec.filter)).toContain("org");
    }
  });
});
