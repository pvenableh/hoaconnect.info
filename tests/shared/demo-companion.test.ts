import { describe, expect, it } from "vitest";
import { planDemoCompanion, seedDemoCompanion, type CompanionTarget } from "../../core/shared/demo/companion";
import { DEMO_DEFS } from "../../core/shared/demo/seed";
import { ACTION_CATALOG, actionByKey } from "../../core/shared/ai/actions";
import { computeLessons } from "../../core/shared/ai/lessons";
import { buildProposalDisplay } from "../../core/shared/ai/proposal-display";
import { aboutResident, looksLikeSecret, FACT_MAX_CHARS, ABOUT_TYPES } from "../../core/shared/ai/memory";
import { readFeedback } from "../../core/shared/ai/feedback";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-04T12:00:00Z");
const TARGET: CompanionTarget = {
  orgId: ORG,
  orgName: "Harborview Lofts",
  adminUserId: "user-admin",
  now: NOW,
  project: { id: "project-1", title: "Hallway repaint" },
  meeting: { id: "meeting-1", title: "December board meeting" },
};

type Row = Record<string, any>;

function fakeDirectus(opts: { demo?: boolean; noCollection?: boolean; extra?: Record<string, Row[]> } = {}) {
  const t: Record<string, Row[]> = {
    hoa_organizations: [
      { id: ORG, is_demo: opts.demo ?? true },
      { id: OTHER_ORG, is_demo: false },
    ],
    hoa_projects: [{ id: "project-1", organization: ORG, title: "Hallway repaint" }],
    hoa_meetings: [{ id: "meeting-1", organization: ORG, title: "December board meeting" }],
    ai_memories: [],
    ai_actions: [],
    ai_person_profiles: [],
    ...opts.extra,
  };
  const writes: { method: string; path: string; body?: any }[] = [];
  let n = 0;
  const tab = (name: string) => (t[name] ??= []);
  const match = (row: Row, f: Row): boolean =>
    Object.entries(f ?? {}).every(([k, c]: [string, any]) => ("_eq" in c ? (row[k] ?? null) === c._eq : "_in" in c ? c._in.includes(row[k]) : true));
  const dx = async (endpoint: string, options: RequestInit = {}): Promise<any> => {
    const url = new URL(`https://x${endpoint}`);
    const method = (options.method || "GET").toUpperCase();
    const seg = url.pathname.split("/").filter(Boolean);
    if (seg[0] === "fields") {
      if (opts.noCollection) throw new Error("HTTP 403");
      return { data: {} };
    }
    const name = seg[1]!;
    const id = seg[2];
    const rows = tab(name);
    const body = options.body == null ? undefined : JSON.parse(String(options.body));
    if (method !== "GET") writes.push({ method, path: url.pathname, body });
    if (method === "GET") {
      if (id) return { data: rows.find((r) => r.id === id) ?? null };
      return { data: rows.filter((r) => match(r, JSON.parse(url.searchParams.get("filter") || "{}"))) };
    }
    if (method === "POST") {
      const row = { id: body.id ?? `id-${++n}`, ...body };
      rows.push(row);
      return { data: row };
    }
    if (method === "PATCH") {
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error(`fake: PATCH ${endpoint}: no row`);
      Object.assign(row, body);
      return { data: row };
    }
    if (method === "DELETE") {
      t[name] = rows.filter((r) => !body.includes(r.id));
      return null;
    }
    throw new Error(`fake: ${method} ${endpoint}`);
  };
  const findOne = async (collection: string, filter: any) => tab(collection).find((r) => match(r, filter)) ?? null;
  const logs: string[] = [];
  return { t, writes, logs, ctx: (dry = false, now = NOW) => ({ dx, findOne, dry, log: (m: string) => logs.push(m), now }) };
}

const target = () => ({ orgId: ORG, orgName: "Harborview Lofts", adminUserId: "user-admin" });

describe("planDemoCompanion", () => {
  const plan = planDemoCompanion(TARGET);

  it("four board memories, two of the admin's own and one learned overnight and not yet reviewed", () => {
    const board = plan.memories.filter((m) => m.user === null);
    expect(board.map((m) => m.kind).sort()).toEqual(["decision", "fact", "instruction", "preference"]);
    const own = plan.memories.filter((m) => m.user === "user-admin");
    expect(own).toHaveLength(3);
    const overnight = plan.memories.filter((m) => m.learned_via === "nightly");
    expect(overnight).toHaveLength(1);
    expect(overnight[0]).toMatchObject({ user: "user-admin", written_by: "assistant", reviewed_at: null, status: "active" });
    for (const m of plan.memories.filter((m) => m !== overnight[0])) expect(m).toMatchObject({ learned_via: "chat", written_by: "person" });
    expect(plan.memories.some((m) => m.written_by === "person")).toBe(true);
    expect(new Set(plan.memories.map((m) => m.id)).size).toBe(plan.memories.length);
  });

  it("never about a resident, a household or a unit, never a secret, never money", () => {
    for (const m of plan.memories) {
      expect(aboutResident(m)).toBe(false);
      expect(looksLikeSecret(m.fact)).toBe(false);
      expect(m.money).toBe(false);
      expect(m.fact.length).toBeLessThanOrEqual(FACT_MAX_CHARS);
      expect(ABOUT_TYPES as readonly string[]).toContain(m.about_type);
      expect(m.fact).not.toMatch(/\$|\d{3,}/);
    }
    // The same holds for the other demo community's text.
    for (const def of DEMO_DEFS) {
      for (const m of planDemoCompanion({ ...TARGET, orgName: def.name, project: null, meeting: null }).memories) {
        expect(aboutResident(m)).toBe(false);
        expect(looksLikeSecret(m.fact)).toBe(false);
      }
    }
  });

  it("three or four waiting cards in the shape proposeAction writes, one a letter, one tied to a record", () => {
    const pending = plan.actions.filter((a) => a.status === "pending");
    expect(pending).toHaveLength(4);
    for (const a of pending) {
      const def = actionByKey(a.action_type)!;
      expect(ACTION_CATALOG.map((d) => d.key)).toContain(a.action_type);
      expect(a).toMatchObject({ category: def.category, risk: def.risk, outbound: def.outbound, requested_by: "user-admin", approved_by: null, result: null });
      expect({ preview: a.preview, title: a.title }).toEqual(buildProposalDisplay(a.action_type, a.payload));
    }
    expect(pending.some((a) => a.outbound && ["send_email", "notify_board"].includes(a.action_type))).toBe(true);
    expect(pending.filter((a) => a.entity_type && a.entity_id).map((a) => [a.entity_type, a.entity_id]).sort()).toEqual([
      ["meeting", "meeting-1"],
      ["project", "project-1"],
    ]);
    expect(pending.find((a) => a.action_type === "create_task")!.payload.project_id).toBe("project-1");
  });

  it("without a project or meeting those cards are left out, not pointed at nothing", () => {
    const p = planDemoCompanion({ ...TARGET, project: null, meeting: null });
    const pending = p.actions.filter((a) => a.status === "pending");
    expect(pending).toHaveLength(2);
    expect(pending.every((a) => !a.entity_id)).toBe(true);
    expect(pending.some((a) => a.outbound)).toBe(true);
  });

  it("decided cards carry their final status and the admin's feedback; no outbound card is left unsent as a lie", () => {
    const decided = plan.actions.filter((a) => a.status !== "pending");
    expect(decided).toHaveLength(9);
    for (const a of decided) {
      expect(a.approved_by).toBe("user-admin");
      expect(["rejected", "executed"]).toContain(a.status);
    }
    const notify = decided.filter((a) => a.action_type === "notify_board");
    expect(notify.filter((a) => a.status === "rejected" && readFeedback(a.feedback).reason === "not_needed")).toHaveLength(3);
    expect(notify).toHaveLength(4);
    const meetings = decided.filter((a) => a.action_type === "schedule_meeting");
    expect(meetings).toHaveLength(5);
    expect(meetings.filter((a) => readFeedback(a.feedback).edits?.some((e) => e.field === "meeting_date"))).toHaveLength(3);
  });

  it("the profile's lessons are what computeLessons builds from the decided rows: a skip lesson and an edit lesson", () => {
    expect(plan.profile.lessons).toEqual(computeLessons(plan.lessonRows));
    expect(plan.profile.lessons.map((l: any) => l.id).sort()).toEqual(["edit:schedule_meeting:meeting_date", "skip:notify_board:not_needed"]);
    expect(plan.profile).toMatchObject({ user: "user-admin", organization: ORG, memory_enabled: true });
    // Rebuilt from the cards as the plan lists them, not from a copy kept beside them.
    const rows = plan.actions
      .filter((a) => a.status !== "pending")
      .map((a, i) => ({ action_type: a.action_type, status: a.status, feedback: a.feedback, decided_at: new Date(NOW.getTime() - (9 - i) * 86_400_000).toISOString() }));
    expect(computeLessons(rows)).toEqual(plan.lessons);
  });

  it("the ids are fixed per community, and differ between two", () => {
    const again = planDemoCompanion(TARGET);
    expect(again.actions.map((a) => a.id)).toEqual(plan.actions.map((a) => a.id));
    const other = planDemoCompanion({ ...TARGET, orgId: OTHER_ORG });
    expect(other.actions.some((a) => plan.actions.some((b) => b.id === a.id))).toBe(false);
  });
});

describe("seedDemoCompanion", () => {
  it("writes the plan to a demo community, and only the three AI collections", async () => {
    const d = fakeDirectus();
    await seedDemoCompanion(d.ctx(), target());
    expect(d.t.ai_memories).toHaveLength(7);
    expect(d.t.ai_actions).toHaveLength(13);
    expect(d.t.ai_person_profiles).toHaveLength(1);
    for (const w of d.writes) expect(w.path).toMatch(/^\/items\/ai_(memories|actions|person_profiles)(\/|$)/);
    for (const r of [...d.t.ai_memories!, ...d.t.ai_actions!, ...d.t.ai_person_profiles!]) expect(r.organization).toBe(ORG);
    expect(d.t.ai_person_profiles![0]!.lessons).toEqual(planDemoCompanion({ ...TARGET }).lessons);
  });

  it("is idempotent: a second run on the same day writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoCompanion(d.ctx(), target());
    const before = d.writes.length;
    const snapshot = JSON.stringify(d.t);
    await seedDemoCompanion(d.ctx(), target());
    expect(d.writes.slice(before)).toEqual([]);
    expect(JSON.stringify(d.t)).toBe(snapshot);
  });

  it("a text column handing the preview back as a string is not drift", async () => {
    const d = fakeDirectus();
    await seedDemoCompanion(d.ctx(), target());
    for (const a of d.t.ai_actions!) a.preview = JSON.stringify(a.preview);
    const before = d.writes.length;
    await seedDemoCompanion(d.ctx(), target());
    expect(d.writes.slice(before)).toEqual([]);
  });

  it("does not touch another community's rows, demo or not", async () => {
    const theirs = { organization: OTHER_ORG };
    const d = fakeDirectus({
      extra: {
        ai_memories: [{ id: "m-other", ...theirs, fact: "Theirs" }],
        ai_actions: [{ id: "a-other", ...theirs, status: "pending", action_type: "send_email" }],
        ai_person_profiles: [{ id: "p-other", ...theirs, user: "someone" }],
      },
    });
    await seedDemoCompanion(d.ctx(), target());
    expect(d.t.ai_memories!.find((r) => r.id === "m-other")).toBeTruthy();
    expect(d.t.ai_actions!.find((r) => r.id === "a-other")).toBeTruthy();
    expect(d.t.ai_person_profiles!.find((r) => r.id === "p-other")).toBeTruthy();
    expect(d.writes.filter((w) => w.method === "DELETE" && w.body.some((id: string) => id.endsWith("-other")))).toEqual([]);
  });

  it("refuses a community that is not a demo, with no write", async () => {
    const d = fakeDirectus({ demo: false });
    await expect(seedDemoCompanion(d.ctx(), target())).rejects.toThrow(/not a demo org/);
    expect(d.writes).toEqual([]);
  });

  it("a dry run reads and says what it would do, and writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoCompanion(d.ctx(true), target());
    expect(d.writes).toEqual([]);
    expect(d.logs.some((l) => l.includes("(dry) memories: +"))).toBe(true);
  });

  it("skips quietly until the companion collections are applied", async () => {
    const d = fakeDirectus({ noCollection: true });
    await seedDemoCompanion(d.ctx(), target());
    expect(d.writes).toEqual([]);
    expect(d.logs.join("\n")).toMatch(/skipped/);
  });

  it("the reset's way: a visitor's memory and card go, a decided card put back, tied cards follow the recreated records", async () => {
    const d = fakeDirectus();
    await seedDemoCompanion(d.ctx(), target());
    // A visitor taught a memory, proposed a card and decided one of the seeded ones.
    d.t.ai_memories!.push({ id: "visitor-m", organization: ORG, fact: "Visitor's", status: "active" });
    d.t.ai_actions!.push({ id: "visitor-a", organization: ORG, action_type: "send_email", status: "pending" });
    const skippedCard = d.t.ai_actions!.find((a) => a.status === "rejected")!;
    skippedCard.status = "pending";
    // The purge recreated the project and the meeting under new ids.
    d.t.hoa_projects = [{ id: "project-2", organization: ORG, title: "Hallway repaint" }];
    d.t.hoa_meetings = [{ id: "meeting-2", organization: ORG, title: "December board meeting" }];
    await seedDemoCompanion(d.ctx(), target());
    expect(d.t.ai_memories!.some((m) => m.id === "visitor-m")).toBe(false);
    expect(d.t.ai_actions!.some((a) => a.id === "visitor-a")).toBe(false);
    expect(d.t.ai_actions!.find((a) => a.id === skippedCard.id)!.status).toBe("rejected");
    expect(d.t.ai_actions!.filter((a) => a.entity_id).map((a) => a.entity_id).sort()).toEqual(["meeting-2", "project-2"]);
    expect(d.t.ai_actions!.find((a) => a.action_type === "create_task")!.payload.project_id).toBe("project-2");
    expect(d.t.ai_actions!).toHaveLength(13);
  });

  it("a later day moves the waiting cards' dates and nothing else", async () => {
    const d = fakeDirectus();
    await seedDemoCompanion(d.ctx(), target());
    d.writes.length = 0;
    await seedDemoCompanion(d.ctx(false, new Date("2026-12-05T12:00:00Z")), target());
    expect(d.writes.length).toBeGreaterThan(0);
    for (const w of d.writes) {
      expect(w.method).toBe("PATCH");
      expect(w.path).toMatch(/ai_actions/);
    }
    expect(d.t.ai_actions!.filter((a) => a.status !== "pending").every((a) => a.status === "rejected" || a.status === "executed")).toBe(true);
  });
});
