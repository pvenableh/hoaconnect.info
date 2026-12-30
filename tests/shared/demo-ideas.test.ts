import { describe, expect, it, vi } from "vitest";
// The crop is sharp's (photo-crop.ts); these bytes are not a photo, so it hands them back as they are.
vi.mock("../../core/shared/demo/photo-crop", () => ({ cropPhoto: async (bytes: Uint8Array) => bytes }));
import {
  DEMO_IDEAS,
  demoIdeaId,
  demoIdeaIds,
  planDemoIdeas,
  purgeVisitorIdeas,
  seedDemoIdeas,
  type DemoIdeaWho,
  type DemoPerson,
} from "../../core/shared/demo/ideas";
import { PERSONAS, personaEmail } from "../../core/shared/demo/scenario";
import { IDEA_STATUSES } from "../../core/shared/ideas/records";
import { ideaStatusEventId } from "../../core/server/utils/idea-ids";
import { isModerationEvent } from "../../core/shared/ideas/moderation";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-04T12:00:00Z");
const WHO: DemoIdeaWho[] = ["tenant", "owner", "board", "team", "manager", "admin"];
const PEOPLE = Object.fromEntries(
  WHO.map((w, _i) => [w, { user: `user-${w}`, member: `member-${w}`, name: `Name ${w}`, email: `${w}@example.test` } satisfies DemoPerson])
) as Record<DemoIdeaWho, DemoPerson>;

const plan = () => planDemoIdeas({ orgId: ORG, orgName: "Harborview Lofts", now: NOW, people: PEOPLE });

describe("planDemoIdeas", () => {
  it("covers every status, an anonymous idea, a hidden one and an open report", () => {
    const p = plan();
    expect(new Set(p.map((x) => x.idea.status))).toEqual(new Set(IDEA_STATUSES));
    expect(p.some((x) => x.idea.is_anonymous && !x.idea.is_hidden)).toBe(true);
    const hidden = p.filter((x) => x.idea.is_hidden);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]!.reports.every((r) => r.status === "actioned" && r.resolved_by === PEOPLE.admin.user)).toBe(true);
    expect(hidden[0]!.events.some((e) => isModerationEvent(e) && String(e.note).startsWith("Hidden: "))).toBe(true);
    const open = p.flatMap((x) => x.reports.filter((r) => r.status === "open").map(() => x));
    expect(open).toHaveLength(1);
    expect(open[0]!.idea.is_hidden).toBe(false);
  });

  it("the voting idea links an OPEN poll with two options, opened when the idea moved", () => {
    const voting = plan().find((x) => x.idea.status === "voting")!;
    expect(voting.decision!.row.status).toBe("open");
    expect(voting.decision!.options).toHaveLength(2);
    expect(voting.idea.decision).toBe(voting.decision!.row.id);
    const move = voting.events.find((e) => e.to_status === "voting")!;
    expect(move.actor).toBeNull();
    expect(voting.decision!.row.opened_at).toBe(move.at);
    expect(Date.parse(voting.decision!.row.closes_at)).toBeGreaterThan(NOW.getTime());
    expect(voting.photos).toBeGreaterThan(0);
  });

  it("the approved idea has a started project; the project page reads the idea through idea.project", () => {
    const approved = plan().find((x) => x.idea.status === "approved")!;
    expect(approved.project).toMatchObject({ status: "planning", member_visible: true, title: approved.idea.title });
    expect(approved.idea.project).toBe(approved.project!.id);
  });

  it("history ids chain exactly as the status route makes them, and status_changed_at is the last move", () => {
    for (const x of plan()) {
      let since = x.stamps.date_created;
      for (const e of x.events.filter((e) => !isModerationEvent(e))) {
        expect(e.id).toBe(ideaStatusEventId(x.idea.id, e.from_status, e.to_status, since));
        since = e.at;
      }
      expect(x.idea.status_changed_at).toBe(since);
    }
  });

  it("each outcome has its Ledger row at the same moment as its history row, and none names the author", () => {
    for (const x of plan()) {
      const outcomes = x.events.filter((e) => ["approved", "declined", "done"].includes(e.to_status));
      expect(x.ledger.map((l) => l.occurred_at)).toEqual(outcomes.map((e) => e.at));
      for (const l of x.ledger) {
        expect((l.payload as any).idea_id).toBe(x.idea.id);
        expect(JSON.stringify(l)).not.toContain(x.author.name);
        expect(l.actor_user).not.toBe(x.author.user);
      }
    }
    const types = plan().flatMap((x) => x.ledger.map((l) => l.event_type));
    expect(types.sort()).toEqual(["idea_approved", "idea_approved", "idea_declined", "idea_done"]);
  });

  it("keeps the dates (and so every id) of ideas already written", () => {
    const first = plan();
    const createdAt = Object.fromEntries(first.map((x) => [x.key, x.stamps.date_created]));
    const later = planDemoIdeas({ orgId: ORG, orgName: "Harborview Lofts", now: new Date(NOW.getTime() + 9 * 86_400_000), people: PEOPLE, createdAt });
    expect(later.map((x) => x.events.map((e) => e.id))).toEqual(first.map((x) => x.events.map((e) => e.id)));
    expect(later.map((x) => x.ledger.map((l) => l.occurred_at))).toEqual(first.map((x) => x.ledger.map((l) => l.occurred_at)));
  });

  it("supports are by member, never the author's own, and the count matches", () => {
    for (const x of plan()) {
      expect(x.idea.support_count).toBe(x.supports.length);
      expect(x.supports.map((s) => s.user)).not.toContain(x.author.user);
    }
  });

  it("idea ids are per community", () => {
    expect(demoIdeaId(ORG, "potluck")).not.toBe(demoIdeaId("22222222-2222-4222-8222-222222222222", "potluck"));
    expect(demoIdeaIds(ORG).size).toBe(DEMO_IDEAS.length);
  });
});

// ── The writer, against a small in-memory Directus ──────────────────────────

type Row = Record<string, any>;
function fakeDirectus() {
  const t: Record<string, Row[]> = {
    hoa_organizations: [{ id: ORG, name: "Harborview Lofts", is_demo: true, folder: "root", storage_used_bytes: 10 }],
    users: [...PERSONAS.map((p) => ({ id: `user-${p.key}`, email: personaEmail(p) })), { id: "user-admin", email: "demo@example.test" }],
    hoa_members: [...PERSONAS.map((p) => ({ id: `member-${p.key}`, organization: ORG, user: `user-${p.key}`, email: personaEmail(p), first_name: p.first, last_name: p.last })), { id: "member-admin", organization: ORG, user: "user-admin", email: "demo@example.test", first_name: "Demo", last_name: "Admin" }],
    folders: [{ id: "root", name: "Harborview Lofts", parent: null }],
  };
  const writes: { method: string; path: string; body: any }[] = [];
  let n = 0;
  const tab = (name: string) => (t[name] ??= []);
  const match = (row: Row, f: Row): boolean =>
    Object.entries(f ?? {}).every(([k, c]: [string, any]) => ("_eq" in c ? (row[k] ?? null) === c._eq : "_in" in c ? c._in.includes(row[k]) : "_null" in c ? row[k] == null : true));
  const dx = async (endpoint: string, options: RequestInit = {}): Promise<any> => {
    const url = new URL(`https://x${endpoint}`);
    const method = (options.method || "GET").toUpperCase();
    const seg = url.pathname.split("/").filter(Boolean);
    if (seg[0] === "fields") return { data: {} };
    const name = seg[0] === "items" ? seg[1]! : seg[0]!;
    const id = seg[0] === "items" ? seg[2] : seg[1];
    const rows = tab(name);
    if (method !== "GET") writes.push({ method, path: url.pathname, body: options.body instanceof FormData ? "form" : options.body ? JSON.parse(String(options.body)) : null });
    if (method === "GET") {
      if (id) return { data: rows.find((r) => r.id === id) ?? null };
      const filter = JSON.parse(url.searchParams.get("filter") || "{}");
      const limit = Number(url.searchParams.get("limit") ?? -1);
      const out = rows.filter((r) => match(r, filter));
      return { data: limit > 0 ? out.slice(0, limit) : out };
    }
    if (method === "POST") {
      if (options.body instanceof FormData) {
        const row = { id: `file-${++n}`, folder: options.body.get("folder"), description: options.body.get("description") };
        rows.push(row);
        return { data: row };
      }
      const body = JSON.parse(String(options.body));
      const list = (Array.isArray(body) ? body : [body]).map((r: Row) => ({ id: r.id ?? `id-${++n}`, ...r }));
      rows.push(...list);
      return { data: Array.isArray(body) ? list : list[0] };
    }
    if (method === "PATCH") {
      const row = rows.find((r) => r.id === id);
      Object.assign(row!, JSON.parse(String(options.body)));
      return { data: row };
    }
    if (method === "DELETE") {
      const ids = JSON.parse(String(options.body));
      t[name] = rows.filter((r) => !ids.includes(r.id));
      return null;
    }
    throw new Error(`fake: ${method} ${endpoint}`);
  };
  const findOne = async (collection: string, filter: any) => tab(collection).find((r) => match(r, filter)) ?? null;
  const bytes = async () => new Uint8Array(2048);
  return { t, writes, ctx: (now = NOW, dry = false) => ({ dx, findOne, dry, log: () => {}, now, bytes }) };
}

describe("seedDemoIdeas", () => {
  const target = { orgId: ORG, adminUserId: "user-admin", heroImageId: "hero" };

  it("writes the board, its photos as idea record files in Records › Ideas, and the Ledger", async () => {
    const d = fakeDirectus();
    await seedDemoIdeas(d.ctx(), target);
    expect(d.t.hoa_ideas).toHaveLength(DEMO_IDEAS.length);
    expect(d.t.hoa_idea_categories).toHaveLength(7);
    expect(d.t.hoa_ideas!.every((i) => d.t.hoa_idea_categories!.some((c) => c.id === i.category))).toBe(true);
    const files = d.t.files!;
    expect(files).toHaveLength(2);
    const ideasFolder = d.t.folders!.find((f) => f.name === "Ideas")!;
    expect(d.t.folders!.find((f) => f.id === ideasFolder.parent)?.name).toBe("Records");
    expect(files.every((f) => f.folder === ideasFolder.id && f.description === "record-idea")).toBe(true);
    expect(d.t.hoa_organizations![0]!.storage_used_bytes).toBe(10 + 2 * 2048);
    expect(d.t.org_audit_log).toHaveLength(4);
    expect(d.t.hoa_polls).toHaveLength(1);
    expect(d.t.hoa_projects).toHaveLength(1);
    // Authored by the member, not the token's user.
    const potluck = d.t.hoa_ideas!.find((i) => i.title.startsWith("Monthly potluck"))!;
    expect(potluck.user_created).toBe("user-board");
  });

  it("a second run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoIdeas(d.ctx(), target);
    d.writes.length = 0;
    await seedDemoIdeas(d.ctx(new Date(NOW.getTime() + 86_400_000)), target);
    expect(d.writes).toEqual([]);
  });

  it("puts back what a visitor changed, without a second Ledger row", async () => {
    const d = fakeDirectus();
    await seedDemoIdeas(d.ctx(), target);
    const lighting = d.t.hoa_ideas!.find((i) => i.title.startsWith("Brighter lighting"))!;
    Object.assign(lighting, { status: "declined", status_note: "No." });
    d.t.hoa_idea_events!.push({ id: "visitor-event", idea: lighting.id, to_status: "declined" });
    d.t.hoa_idea_supports = d.t.hoa_idea_supports!.filter((s) => s.idea !== lighting.id);
    d.t.hoa_polls![0]!.status = "closed";
    d.t.hoa_projects = []; // the nightly purge
    await seedDemoIdeas(d.ctx(), target);
    expect(lighting).toMatchObject({ status: "under_review", status_note: "Asked the electrician to price motion-sensor fixtures." });
    expect(d.t.hoa_idea_events!.some((e) => e.id === "visitor-event")).toBe(false);
    expect(d.t.hoa_idea_supports!.filter((s) => s.idea === lighting.id)).toHaveLength(2);
    expect(d.t.hoa_polls![0]!.status).toBe("open");
    expect(d.t.hoa_projects).toHaveLength(1);
    expect(d.t.org_audit_log).toHaveLength(4);
  });

  it("a dry run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoIdeas(d.ctx(NOW, true), target);
    expect(d.writes).toEqual([]);
  });

  it("refuses a community that is not a demo", async () => {
    const d = fakeDirectus();
    d.t.hoa_organizations![0]!.is_demo = false;
    await expect(seedDemoIdeas(d.ctx(), target)).rejects.toThrow(/not a demo/);
  });

  it("the purge removes visitors' ideas and keeps the seeded ones", async () => {
    const d = fakeDirectus();
    await seedDemoIdeas(d.ctx(), target);
    d.t.hoa_ideas!.push({ id: "visitor-idea", organization: ORG, title: "Mine" });
    const { dx } = d.ctx();
    expect(await purgeVisitorIdeas(dx, ORG)).toBe(1);
    expect(d.t.hoa_ideas).toHaveLength(DEMO_IDEAS.length);
  });
});
