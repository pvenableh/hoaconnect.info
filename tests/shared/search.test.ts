import { FINANCE_FEATURES } from "#core/shared/finance/levels";
import { describe, it, expect } from "vitest";
import {
  SEARCH_GROUPS,
  searchGroupsFor,
  normalizeQuery,
  buildSearchFilter,
  MAX_QUERY,
  looksLikeQuestion,
  rankDestinations,
  groupHits,
} from "#core/shared/search";
import { searchViewerFrom } from "#core/shared/search/viewer";
import { buildPassages } from "#core/shared/search/passages";
import { resolveAnswers } from "#core/shared/search/intents";

const viewer = (actors: any[], extra: Partial<Parameters<typeof searchViewerFrom>[0]> = {}) =>
  searchViewerFrom({ userId: "u1", actors, ...extra });
const keys = (actors: any[]) => searchGroupsFor(viewer(actors)).map((g) => g.key);
const MEMBER_GROUPS = ["documents", "meetings", "my-requests", "charges", "rules", "announcements"];
const group = (key: string) => SEARCH_GROUPS.find((g) => g.key === key)!;

describe("Spotlight search — who may search what", () => {
  it("a plain member searches the member-safe groups and never people, homes, vendors or channels", () => {
    expect(keys(["member"])).toEqual(MEMBER_GROUPS);
    expect(keys(["member", "team_lead"])).toEqual(MEMBER_GROUPS);
    for (const k of ["members", "units", "vendors", "channels"]) expect(keys(["member"])).not.toContain(k);
  });

  it("someone with no seat searches nothing", () => {
    expect(keys([])).toEqual([]);
  });

  it("an admin searches every group (their own requests are inside all requests)", () => {
    // The route asks the directory gate, which admits an admin.
    const all = searchGroupsFor(viewer(["admin", "member"], { directory: true })).map((g) => g.key);
    expect(all).toEqual(SEARCH_GROUPS.map((g) => g.key).filter((k) => k !== "my-requests"));
  });

  it("a board member gets records but not admin-only channels, requests or vendors", () => {
    const k = keys(["member", "board_member"]);
    expect(k).toEqual(expect.arrayContaining(["documents", "projects"]));
    expect(k).not.toContain("channels");
    // Request hits open /admin/requests/:id, which only an admin can open.
    expect(k).not.toContain("requests");
    expect(keys(["property_manager"])).not.toContain("requests");
    // Vendor hits open /admin/vendors, an admin page.
    expect(k).not.toContain("vendors");
    expect(keys(["property_manager"])).not.toContain("vendors");
  });

  it("members and units follow the directory page's gate, not the seat", () => {
    for (const actors of [["member", "board_member"], ["member", "board_president"], ["property_manager"], ["member"]]) {
      expect(searchGroupsFor(viewer(actors)).map((g) => g.key)).not.toContain("members");
      const k = searchGroupsFor(viewer(actors, { directory: true })).map((g) => g.key);
      expect(k).toEqual(expect.arrayContaining(["members", "units"]));
      expect(k).not.toContain("vendors");
    }
  });

  it("a property manager does not get admin-only channels", () => {
    expect(keys(["property_manager"])).not.toContain("channels");
  });
});

describe("Spotlight search — query and filter", () => {
  it("drops queries shorter than two characters and bounds long ones", () => {
    expect(normalizeQuery("a")).toBeNull();
    expect(normalizeQuery("  ")).toBeNull();
    expect(normalizeQuery(undefined)).toBeNull();
    expect(normalizeQuery("  dana ")).toBe("dana");
    expect(normalizeQuery("x".repeat(500))!.length).toBe(MAX_QUERY);
  });

  it("every group's filter is scoped to the org — the one guard on the admin-token query", () => {
    for (const g of SEARCH_GROUPS) {
      const f = buildSearchFilter(g, "org-1", "dana", "u1");
      expect(f._and[0]).toEqual({ organization: { _eq: "org-1" } });
      expect(f._and.at(-1)!._or.length).toBe(g.searchFields.length);
    }
  });

  it("a member's own-row groups cannot be queried without the caller", () => {
    expect(() => buildSearchFilter(group("charges"), "org-1", "dues")).toThrow();
    expect(buildSearchFilter(group("charges"), "org-1", "dues", "u1")._and).toContainEqual({ member: { user: { _eq: "u1" } } });
    expect(buildSearchFilter(group("my-requests"), "org-1", "leak", "u1")._and).toContainEqual({ submitted_by: { _eq: "u1" } });
  });

  it("every word must hit, each in any of the group's fields", () => {
    const f = buildSearchFilter(group("vendors"), "org-1", "acme elevator");
    expect(f._and).toHaveLength(3);
  });

  it("member hits deep-link to the members page with the member to open", () => {
    const members = SEARCH_GROUPS.find((g) => g.key === "members")!;
    const hit = members.toHit({ id: 7, first_name: "Dana", last_name: "Whitfield", email: "d@x.org", member_type: "owner" });
    expect(hit).toEqual({ id: "7", name: "Dana Whitfield", description: "d@x.org · owner", to: "/admin/members?member=7" });
  });

  it("for anyone but an admin, member and unit hits open the manager directory searched for them", () => {
    const manager = viewer(["property_manager"], { directory: true });
    const admin = viewer(["admin", "member"], { directory: true });
    const dana = { id: 7, first_name: "Dana", last_name: "Whitfield", email: "d@x.org", member_type: "owner" };
    expect(group("members").toHit(dana, manager).to).toBe("/manage/directory?q=Dana%20Whitfield");
    expect(group("members").toHit({ id: 8, email: "x@y.org" }, manager).to).toBe("/manage/directory?q=x%40y.org");
    expect(group("members").toHit(dana, admin).to).toBe("/admin/members?member=7");
    expect(group("units").toHit({ id: 3, unit_number: "4B" }, manager).to).toBe("/manage/directory?q=4B");
    expect(group("units").toHit({ id: 3, unit_number: "4B" }, admin).to).toBe("/admin/units/3");
  });
});

describe("Guided search — member-safe results", () => {
  const meeting = (audience: string, published = true) => ({
    id: audience,
    title: `${audience} meeting`,
    is_published: published,
    target_audience: audience,
    status: "scheduled",
    meeting_date: "2027-01-15T18:00:00",
    location: "Lounge",
  });
  const now = new Date("2026-12-12T12:00:00Z");
  const tenant = viewer(["member"], { residency: "tenant" });
  const owner = viewer(["member"], { residency: "owner" });

  it("a tenant never sees an owners-only meeting, as a record or as an answer", () => {
    const rows = [meeting("owners"), meeting("all"), meeting("board_members"), meeting("tenants", false)];
    expect(groupHits(group("meetings"), rows, tenant, "meeting", now).map((h) => h.id)).toEqual(["all"]);
    expect(groupHits(group("meetings"), rows, owner, "meeting", now).map((h) => h.id).sort()).toEqual(["all", "owners"]);
    const [answer] = resolveAnswers("when is the next meeting?", { org: {}, meetings: [meeting("owners")] }, tenant, now);
    expect(answer?.text).toBe("No upcoming meeting is posted.");
  });

  it("a member meeting hit opens the member page", () => {
    expect(groupHits(group("meetings"), [meeting("all")], tenant, "meeting", now)[0]?.to).toBe("/meetings");
  });

  it("an owner never sees a board-only ledger entry", () => {
    const entry = (id: string, visibility: string) => ({
      id,
      visibility,
      event_type: "payment_recorded",
      occurred_at: "2026-12-01T00:00:00Z",
      summary: `Delinquency plan agreed (${id})`,
    });
    const ledger = [entry("open", "owners"), entry("secret", "board"), entry("odd", "something-new")];
    const found = (v: typeof owner) => buildPassages("delinquency plan", { ledger }, v, {}, now).map((p) => p.id);
    expect(found(owner)).toEqual(["open"]);
    expect(found(viewer(["member", "board_member"])).length).toBeGreaterThan(1);
  });

  it("an owner finds the vendor paid, and not another owner who was paid", () => {
    const paid = (id: string, vendor: string) => ({ id, visibility: "owners", event_type: "expense_recorded", occurred_at: "2026-12-01T00:00:00Z", summary: `${vendor} was paid $700.00 for Gutters (Repairs and maintenance).`, payload: { title: "Gutters", vendor } });
    const sources = { ledger: [paid("v", "Acme Roofing"), paid("o", "Jane Doe")], memberNames: [{ first_name: "Jane", last_name: "Doe" }] };
    const found = (q: string, v = owner) => buildPassages(q, sources, v, {}, now).map((p) => p.id);
    expect(found("acme")).toEqual(["v"]);
    expect(found("jane doe")).toEqual([]);
    expect(found("jane doe", viewer(["member", "board_member"]))).toEqual(["o"]);
  });

  it("a helper's note and its bank row are found by whoever opens Past Years, never by a manager who cannot", () => {
    const ledger = [{ id: "n", visibility: "board", event_type: "past_helper_noted", occurred_at: "2026-12-01T00:00:00Z", actor_name: "Sam Ray", summary: "Sam Ray (past books helper) noted Mar 3, 2026 ZELLE FROM J SMITH (+$1,280.00).", payload: { row_ids: ["t1"], note: "Paid the elevator loan" } }];
    const found = (q: string, v: typeof owner) => buildPassages(q, { ledger }, v, {}, now);
    const manager = (grants: Record<string, boolean>, modules?: unknown) => viewer(["member"], { grants, modules });
    for (const v of [viewer(["admin"]), viewer(["member", "board_member"]), manager({ bookkeeper: true }), manager({}, { managers_may_grant_past_helpers: true })]) {
      expect(found("zelle smith", v)[0]?.text).toContain("SMITH");
      expect(found("elevator loan", v)).toHaveLength(1);
    }
    expect(found("zelle smith", manager({}))).toEqual([]);
    expect(found("elevator loan", manager({}))).toEqual([]);
    expect(found("sam ray noted", manager({}))[0]?.text).toBe("Sam Ray (past books helper) noted a past bank row.");
  });

  it("with every money surface off, residents get no ledger passage and the board keeps the record", () => {
    const ledger = [{ id: "open", visibility: "owners", event_type: "payment_recorded", occurred_at: "2026-12-01T00:00:00Z", summary: "Delinquency plan agreed" }];
    // Reports are every level's floor and have no switch: only HOA Connect's lock closes them.
    const lock = { reason: "", locked_at: "" };
    const off = {
      modules: Object.fromEntries(FINANCE_FEATURES.map((f) => [f, false])),
      feature_locks: { financial_reports: lock },
    };
    expect(buildPassages("delinquency plan", { ledger }, owner, off, now)).toEqual([]);
    expect(buildPassages("delinquency plan", { ledger }, viewer(["member", "board_member"]), off, now).map((p) => p.id)).toEqual(["open"]);
    expect(buildPassages("delinquency plan", { ledger }, owner, {}, now).map((p) => p.id)).toEqual(["open"]);
  });

  it("unpublished documents, rules and governing text stay out", () => {
    const sources = {
      documents: [{ id: "d1", title: "Parking map", status: "draft" }],
      rules: [{ id: "r1", title: "Parking", status: "draft", content: "Parking rules" }],
      govDocuments: [{ id: "g1", title: "Declaration", status: "draft" }],
      provisions: [{ id: "p1", document: "g1", heading: "Parking", text: "No parking", review_state: "verified" }],
    };
    expect(buildPassages("parking", sources, viewer(["member", "board_member"]), {}, now)).toEqual([]);
    expect(groupHits(group("documents"), sources.documents, owner, "parking", now)).toEqual([]);
  });

  it("an email written to other people is not found", () => {
    const rows = [
      { id: "mine", subject: "Parking notice", visibility: "private" },
      { id: "theirs", subject: "Parking fine", visibility: "private" },
      { id: "public", subject: "Parking news", visibility: "public", recipient_filter: "all" },
    ];
    const v = viewer(["member"], { sentToMe: ["mine"] });
    expect(groupHits(group("announcements"), rows, v, "parking", now).map((h) => h.id).sort()).toEqual(["mine", "public"]);
  });

  it("quotes a passage as stored, with its citation and date", () => {
    const rules = [{ id: "r1", title: "Pets", status: "published", section_number: "4", content: "<p>Two animals per unit are allowed.</p>", effective_date: "2026-03-01" }];
    const [p] = buildPassages("what do the rules say about pets?", { rules }, owner, {}, now);
    expect(p).toMatchObject({ kind: "rule", text: "Two animals per unit are allowed.", citation: "Rules §4 · 1 Mar 2026", to: "/rules" });
  });

  it("a switched-off module contributes nothing", () => {
    const rules = [{ id: "r1", title: "Pets", status: "published", content: "Pets" }];
    expect(buildPassages("pets", { rules }, owner, { modules: { rules: false } }, now)).toEqual([]);
  });
});

describe("Spotlight — a question for the assistant", () => {
  it.each([
    ["How do I record a payment", true],
    ["who handles the elevator?", true],
    ["Can we raise the dues", true],
    ["draft a reminder for unit 4B", true],
    ["late fees?", true],
    ["Harbor", false],
    ["4B", false],
    ["Howard Smith", false],
    ["Whoville Street", false],
    ["?", false],
    ["", false],
  ])("%s → %s", (q, want) => {
    expect(looksLikeQuestion(q as string)).toBe(want);
  });
});

describe("rankDestinations", () => {
  const list = [
    { label: "Overview", description: "Community units at a glance" },
    { label: "Projects", description: "Work for each unit" },
    { label: "Expenses", description: "Spending by unit" },
    { label: "Unit types" },
    { label: "Units" },
  ];
  it("ranks label matches before description matches, shorter labels first", () => {
    expect(rankDestinations(list, "unit").map((d) => d.label)).toEqual(["Units", "Unit types", "Overview", "Projects", "Expenses"]);
  });
  it("an exact label beats a longer one", () => {
    expect(rankDestinations(list, "Units")[0]?.label).toBe("Units");
  });
  it("drops what does not match and returns the list for an empty query", () => {
    expect(rankDestinations(list, "zzz")).toEqual([]);
    expect(rankDestinations(list, " ")).toHaveLength(5);
  });
});
