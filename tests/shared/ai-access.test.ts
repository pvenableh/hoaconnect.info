/**
 * Who may use each AI surface (docs/plan-ai-access.md §3).
 */
import { describe, it, expect } from "vitest";
import {
  AI_SURFACES,
  AI_DEFAULT_AUDIENCES,
  aiAccessFor,
  normalizeOverride,
  normalizePolicy,
  type AiCaller,
  type AiSurface,
} from "#core/shared/ai/access";
import type { Actor } from "#core/shared/permissions";

type Residency = AiCaller["context"]["residency"];

function caller(
  actors: Actor[],
  opts: { residency?: Residency; active?: boolean; membershipId?: string | null; manager?: boolean } = {},
): AiCaller {
  return {
    actors,
    context: {
      membershipId: opts.membershipId === undefined ? "m1" : opts.membershipId,
      active: opts.active ?? true,
      residency: opts.residency ?? "none",
      hats: {
        admin: actors.includes("admin"),
        board: actors.some((a) => a.startsWith("board_")),
        manager: opts.manager ?? actors.includes("property_manager"),
      },
    },
  };
}

const PEOPLE = {
  admin: caller(["admin", "member"], { residency: "owner" }),
  president: caller(["board_president", "member"], { residency: "owner" }),
  director: caller(["board_member", "member"], { residency: "owner" }),
  manager: caller(["property_manager", "member"]),
  owner: caller(["member"], { residency: "owner" }),
  tenant: caller(["member"], { residency: "tenant" }),
  teamLead: caller(["team_lead", "member"], { residency: "owner" }),
};

const org = (audiences?: Record<string, unknown>) => ({ ai_access: audiences ? { v: 1, audiences } : null });

/** The surfaces that are on, in table order. */
const allowed = (who: AiCaller, o: Parameters<typeof aiAccessFor>[0] = org(), override?: unknown): AiSurface[] => {
  const access = aiAccessFor(o, who, override);
  return AI_SURFACES.filter((s) => access[s].allowed);
};

const EVERY_GROUP = ["officers", "board", "management", "owners", "tenants", "everyone"];
const WIDE_OPEN = org(Object.fromEntries(AI_SURFACES.map((s) => [s, EVERY_GROUP])));
const NOBODY = org(Object.fromEntries(AI_SURFACES.map((s) => [s, []])));
const ALL_ALLOW = { "*": "allow", ...Object.fromEntries(AI_SURFACES.map((s) => [s, "allow"])) };

/** §3.3: ceiling and default audience per surface. A null policy is today's behaviour. */
const TABLE: Record<keyof typeof PEOPLE, AiSurface[]> = {
  admin: ["ask", "assistant", "draft", "notices", "director"],
  president: ["ask", "assistant", "draft", "notices", "director"],
  director: ["ask", "assistant", "draft", "notices", "director"],
  manager: ["ask", "assistant", "draft", "notices"],
  owner: ["ask"],
  tenant: ["ask"],
  teamLead: ["ask"],
};

describe("the defaults (§3.3)", () => {
  it.each(Object.entries(TABLE))("%s with no policy", (name, surfaces) => {
    expect(allowed(PEOPLE[name as keyof typeof PEOPLE])).toEqual(surfaces);
  });

  it("states the default audiences", () => {
    expect(AI_DEFAULT_AUDIENCES).toEqual({
      ask: ["everyone"],
      assistant: ["board", "management"],
      draft: ["board", "management"],
      notices: ["board", "management"],
      director: ["board"],
    });
  });

  it("lets the platform App Admin in without a membership", () => {
    const appAdmin = caller(["admin"], { membershipId: null, active: false });
    expect(allowed(appAdmin)).toEqual([...AI_SURFACES]);
  });
});

describe("role ceiling", () => {
  it.each(Object.entries(TABLE))("%s gains nothing from a wide-open policy or an allow", (name, surfaces) => {
    const who = PEOPLE[name as keyof typeof PEOPLE];
    expect(allowed(who, WIDE_OPEN, ALL_ALLOW)).toEqual(surfaces);
  });

  it.each(["assistant", "draft", "notices", "director"] as const)("an owner gets why=role on %s", (surface) => {
    expect(aiAccessFor(WIDE_OPEN, PEOPLE.owner, ALL_ALLOW)[surface]).toEqual({ allowed: false, why: "role" });
  });
});

describe("audiences", () => {
  it("narrows inside the ceiling", () => {
    const o = org({ assistant: ["officers"], ask: ["owners"] });
    expect(allowed(PEOPLE.president, o)).toEqual(["ask", "assistant", "draft", "notices", "director"]);
    expect(allowed(PEOPLE.director, o)).toEqual(["ask", "draft", "notices", "director"]);
    expect(allowed(PEOPLE.tenant, o)).toEqual([]);
    expect(aiAccessFor(o, PEOPLE.tenant).ask).toEqual({ allowed: false, why: "not_in_audience" });
  });

  it.each([
    ["officers", "president", "director"],
    ["board", "director", "manager"],
    ["management", "manager", "director"],
    ["owners", "owner", "tenant"],
    ["tenants", "tenant", "owner"],
  ] as const)("%s includes the %s, not the %s", (group, inside, outside) => {
    const o = org({ ask: [group] });
    expect(aiAccessFor(o, PEOPLE[inside]).ask.allowed).toBe(true);
    expect(aiAccessFor(o, PEOPLE[outside]).ask.allowed).toBe(false);
  });

  it("counts a manager hat as management", () => {
    const boardWithHat = caller(["board_member", "member"], { manager: true });
    expect(aiAccessFor(org({ draft: ["management"] }), boardWithHat).draft.allowed).toBe(true);
  });

  it("keeps admins in when an audience is empty", () => {
    expect(allowed(PEOPLE.admin, NOBODY)).toEqual([...AI_SURFACES]);
    expect(allowed(PEOPLE.president, NOBODY)).toEqual([]);
  });
});

describe("member overrides", () => {
  it("deny beats every group, for one surface or all", () => {
    expect(allowed(PEOPLE.president, WIDE_OPEN, { draft: "deny" })).toEqual(["ask", "assistant", "notices", "director"]);
    expect(allowed(PEOPLE.president, WIDE_OPEN, { "*": "deny" })).toEqual([]);
    expect(aiAccessFor(WIDE_OPEN, PEOPLE.owner, { "*": "deny" }).ask).toEqual({ allowed: false, why: "denied" });
  });

  it("deny wins over an allow on the other key", () => {
    expect(allowed(PEOPLE.president, WIDE_OPEN, { "*": "deny", ask: "allow" })).toEqual([]);
    expect(allowed(PEOPLE.president, WIDE_OPEN, { "*": "allow", ask: "deny" })).toEqual(["assistant", "draft", "notices", "director"]);
  });

  it("allow adds someone the groups missed", () => {
    expect(allowed(PEOPLE.tenant, NOBODY, { ask: "allow" })).toEqual(["ask"]);
    expect(allowed(PEOPLE.director, NOBODY, { "*": "allow" })).toEqual(["ask", "assistant", "draft", "notices", "director"]);
  });

  it("never applies to an admin", () => {
    expect(allowed(PEOPLE.admin, org(), { "*": "deny", director: "deny" })).toEqual([...AI_SURFACES]);
  });

  it("stops mattering once a denied member becomes admin", () => {
    const deny = { "*": "deny" };
    expect(allowed(PEOPLE.owner, org(), deny)).toEqual([]);
    const promoted = caller(["admin", "member"], { residency: "owner" });
    expect(allowed(promoted, org(), deny)).toEqual([...AI_SURFACES]);
  });
});

describe("feature state wins", () => {
  const lock = { reason: "Not in your plan", locked_at: "2026-12-06T15:04:05Z" };

  it("a lock beats admin, allow and audience", () => {
    const o = { ...WIDE_OPEN, feature_locks: { ai: lock } };
    for (const surface of AI_SURFACES) {
      expect(aiAccessFor(o, PEOPLE.admin, ALL_ALLOW)[surface]).toEqual({ allowed: false, why: "locked" });
    }
  });

  it("an off switch reads feature_off, ahead of the role", () => {
    const o = { modules: { ai_ask: false } };
    expect(aiAccessFor(o, PEOPLE.owner).ask.why).toBe("feature_off");
    expect(aiAccessFor(o, PEOPLE.owner).assistant.why).toBe("feature_off");
    expect(allowed(PEOPLE.admin, o)).toEqual(["draft", "notices", "director"]);
  });
});

describe("pending membership", () => {
  it.each([
    ["admin", ["admin"]],
    ["owner", []],
  ] as const)("a pending %s gets nothing", (_name, actors) => {
    const pending = caller([...actors], { active: false, residency: "none" });
    expect(allowed(pending, WIDE_OPEN, ALL_ALLOW)).toEqual([]);
  });

  it("someone with no membership gets nothing", () => {
    expect(allowed(caller([], { membershipId: null, active: false }), WIDE_OPEN, ALL_ALLOW)).toEqual([]);
  });
});

describe("normalizePolicy", () => {
  const defaults = normalizePolicy(null);

  it.each([undefined, "", "not json", "[1]", 7, true, [], {}, { audiences: "everyone" }, { audiences: [] }])(
    "%j is the defaults",
    (input) => {
      expect(normalizePolicy(input)).toEqual(defaults);
      for (const who of Object.values(PEOPLE)) {
        expect(allowed(who, { ai_access: input })).toEqual(allowed(who));
      }
    },
  );

  it("drops unknown surfaces and groups", () => {
    const policy = normalizePolicy({ audiences: { ask: ["owners", "vendors", "owners"], chat: ["everyone"] } });
    expect(policy.audiences.ask).toEqual(["owners"]);
    expect(Object.keys(policy.audiences)).toEqual([...AI_SURFACES]);
  });

  it("never widens a surface the policy set badly", () => {
    const policy = normalizePolicy({ audiences: { ask: "everyone", assistant: ["all"] } });
    expect(policy.audiences.ask).toEqual([]);
    expect(policy.audiences.assistant).toEqual([]);
    expect(policy.audiences.draft).toEqual(["board", "management"]);
  });

  it("reads the string form of the column", () => {
    expect(normalizePolicy('{"audiences":{"ask":["tenants"]}}').audiences.ask).toEqual(["tenants"]);
  });

  it("keeps a whole, non-negative credit cap only", () => {
    expect(normalizePolicy({ member_monthly_credits: 50 }).member_monthly_credits).toBe(50);
    for (const bad of [-1, 1.5, "50", Number.NaN]) {
      expect(normalizePolicy({ member_monthly_credits: bad }).member_monthly_credits).toBeNull();
    }
  });

  it("does not hand out the shared default arrays", () => {
    normalizePolicy(null).audiences.ask.push("owners");
    expect(AI_DEFAULT_AUDIENCES.ask).toEqual(["everyone"]);
  });
});

describe("normalizeOverride", () => {
  it("drops unknown keys and values", () => {
    expect(normalizeOverride({ ask: "allow", draft: "yes", chat: "deny" })).toEqual({ ask: "allow" });
    expect(normalizeOverride("nonsense")).toEqual({});
    expect(normalizeOverride(null)).toEqual({});
  });
});
