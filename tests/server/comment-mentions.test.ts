/**
 * An @mention in a comment notifies the person mentioned, once, when the
 * comment is posted or an edit adds them; and no one who may not read it.
 * `mentioned_users` is written from the browser, so every case names people the
 * way a crafted request could. Against the in-memory community: the planner,
 * the recipients and the access rules are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, RELATIONS, ROLES, WHO, ideasDb, readSpec, type Db } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", () => {
  const read = (collection: string, query: any) => ({ collection, query });
  return {
    readItems: read,
    readItem: (collection: string, id: string, query: any) => ({ collection, one: true, query: { ...query, filter: { id: { _eq: id } } } }),
    readNotifications: (query: any) => read("directus_notifications", query),
    readRevisions: (query: any) => read("directus_revisions", query),
  };
});
vi.mock("#core/server/utils/member-names", () => ({ memberNamePartsFor: async () => new Map() }));

const sent: any[] = [];
let db: Db;
let muted: Set<string>;
vi.mock("#core/server/utils/notify", () => ({
  notifyUsers: async (opts: any) => {
    const to = opts.recipientUserIds.filter((u: string) => u !== opts.excludeUserId && !muted.has(u));
    sent.push({ ...opts, to });
    for (const recipient of to) db.directus_notifications!.push({ recipient, collection: opts.collection, item: opts.item });
    return { bell: to.length, push: 0, email: 0 };
  },
}));

RELATIONS.hoa_requests = { member: "hoa_members" };
RELATIONS.payment_requests = { member: "hoa_members" };
RELATIONS.hoa_member_restrictions = { member: "hoa_members" };

const { announceEvent } = await import("#core/server/utils/notification-events");

/** Collections whose read fails. */
let broken: Set<string>;
let reads: string[];

beforeEach(() => {
  sent.length = 0;
  muted = new Set();
  broken = new Set();
  reads = [];
  db = ideasDb();
  db.directus_notifications = [];
  db.directus_revisions = [];
  db.hoa_member_restrictions = [];
  const member = (id: string) => db.hoa_members!.find((m) => m.id === id)!;
  member("mA").member_type = "owner";
  member("mB").member_type = "owner";
  member("mT").member_type = "tenant";
  member("mM").manager_permissions = { feedback: true, inquiries: true };
  db.hoa_members!.push(
    { id: "mGone", user: "uGone", organization: ORG, status: "inactive", role: ROLES.hoaAdmin },
    { id: "mX", user: "uX", organization: OTHER, status: "active", role: ROLES.hoaAdmin }
  );
  db.hoa_meetings = [
    { id: "mt-all", organization: ORG, is_published: true, target_audience: "all" },
    { id: "mt-owners", organization: ORG, is_published: true, target_audience: "owners" },
    { id: "mt-draft", organization: ORG, is_published: false, target_audience: "all" },
    { id: "mt-foreign", organization: OTHER, is_published: true, target_audience: "all" },
  ];
  db.hoa_polls!.push({ id: "dec-owners", organization: ORG, status: "open", kind: "poll", target_audience: "owners" });
  db.hoa_requests = [
    { id: "r-1", organization: ORG, type: "maintenance", submitted_by: "uA", assigned_to: null, member: null },
    { id: "r-v", organization: ORG, type: "violation", submitted_by: "uAd", assigned_to: null, member: "mB" },
  ];
  db.payment_requests = [{ id: "pay-1", organization: ORG, member: "mT" }];
  db.hoa_documents = [
    { id: "doc-1", organization: ORG, status: "published" },
    { id: "doc-draft", organization: ORG, status: "draft" },
  ];
  db.hoa_announcements = [{ id: "an-1", organization: ORG, status: "published", target_audience: "owners" }];
  db.hoa_projects!.push({ id: "proj-open", organization: ORG, title: "Repaving", status: "active", member_visible: true });

  const answer = (spec: any) => {
    reads.push(spec.collection);
    if (broken.has(spec.collection)) throw new Error("unreadable");
    return readSpec(db, spec);
  };
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: ROLES.hoaAdmin, directusRolePropertyManager: ROLES.propertyManager } }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (cmd: any) => {
      const rows = answer({ collection: cmd.collection, ...cmd.query });
      return cmd.one ? (rows[0] ?? null) : rows;
    },
  }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, answer(s)])));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const EVERYONE = ["uA", "uB", "uT", "uBd", "uAd", "uM", "uP", "uPe", "uGone", "uX", "u-nobody"];
let nextRevision = 1;
const revise = (delta: Record<string, unknown>) =>
  db.directus_revisions!.push({ id: nextRevision++, collection: "hoa_comments", item: "c-1", data: { ...db.hoa_comments![0] }, delta });

/** Write the comment under test, as Directus would: the row and its revision. */
function write(target: [string, string], mentioned: unknown, extra: Record<string, unknown> = {}) {
  const row = {
    id: "c-1", organization: ORG, status: "published", target_collection: target[0], target_id: target[1],
    body: "<p>Secret plan</p>", mentioned_users: mentioned, is_internal: false, is_hidden: false, user_created: WHO.admin.userId, ...extra,
  };
  db.hoa_comments = [row];
  revise(row);
}
function change(delta: Record<string, unknown>) {
  Object.assign(db.hoa_comments![0], delta);
  revise(delta);
}
const ping = (action: "create" | "update", actorId: string | null = WHO.admin.userId) => {
  sent.length = 0;
  return announceEvent({ collection: "hoa_comments", action, itemId: "c-1", actorId });
};
const told = (subject: RegExp) => sent.filter((s) => subject.test(s.subject)).flatMap((s) => s.to).sort();
const mentionedOnes = () => told(/mentioned you$/);
const others = () => told(/commented$/);

const MEETING: [string, string] = ["hoa_meetings", "mt-all"];
const REQUEST: [string, string] = ["hoa_requests", "r-1"];

describe("posting a comment", () => {
  it("tells the person mentioned that they were mentioned, as a comment, with no email", async () => {
    write(MEETING, ["uT"]);
    await ping("create");
    expect(mentionedOnes()).toEqual(["uT"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ subject: "Al Admin mentioned you", message: 'In a comment: "Secret plan"', category: "comment", collection: "hoa_comments", item: "c-1", path: "/meetings", email: null });
  });

  it("one notification per person: a mentioned participant gets the mention, the rest the comment", async () => {
    write(REQUEST, ["uA", "uA"]);
    db.hoa_comments!.push({ id: "c-0", organization: ORG, status: "published", target_collection: "hoa_requests", target_id: "r-1", is_internal: false, user_created: "uM" });
    await ping("create");
    expect(mentionedOnes()).toEqual(["uA"]);
    expect(others()).toEqual(["uM"]);
  });

  it("never tells the author, whoever announces it", async () => {
    write(MEETING, ["uAd", "uT"]);
    await ping("create", "uB");
    expect(mentionedOnes()).toEqual(["uT"]);
    expect(others()).toEqual([]);
  });

  it("announcing it again tells nobody twice", async () => {
    write(REQUEST, ["uM"]);
    await ping("create");
    expect([mentionedOnes(), others()]).toEqual([["uM"], ["uA"]]);
    await ping("create");
    expect(sent).toEqual([]);
  });

  it("reads nobody's standing when no one is mentioned", async () => {
    write(REQUEST, null);
    await ping("create");
    expect(others()).toEqual(["uA"]);
    expect(reads).not.toContain("hoa_members");
  });

  it.each([["a string", "uT"], ["objects and numbers", [{ id: "uT" }, 7, null, ""]]])("ignores %s in mentioned_users", async (_n, value) => {
    write(MEETING, value);
    await ping("create");
    expect(sent).toEqual([]);
  });

  it("still tells the conversation when who was told cannot be read", async () => {
    write(REQUEST, null);
    broken.add("directus_notifications");
    await ping("create");
    expect(others()).toEqual(["uA"]);
  });
});

describe("editing a comment", () => {
  it("tells only the person the edit adds, and nobody else in the conversation", async () => {
    write(REQUEST, ["uM"]);
    await ping("create");
    db.hoa_requests![0].assigned_to = "uB"; // who may read it now, and has heard nothing
    db.hoa_comments!.push({ id: "c-2", organization: ORG, status: "published", target_collection: "hoa_requests", target_id: "r-1", is_internal: false, user_created: "uBd" });
    change({ body: "<p>New</p>", mentioned_users: ["uM", "uB"], is_edited: true });
    await ping("update");
    expect(mentionedOnes()).toEqual(["uB"]);
    expect(others()).toEqual([]);
    await ping("update");
    expect(sent).toEqual([]);
  });

  it("is silent with no new mention, even for people who have no bell row", async () => {
    muted.add("uT");
    write(MEETING, ["uT", "uB"]);
    await ping("create");
    muted.clear();
    db.directus_notifications = []; // rows deleted, or a comment from before mentions were announced
    change({ body: "<p>Typo fixed</p>", is_edited: true });
    await ping("update");
    expect(sent).toEqual([]);
  });

  it("is silent when the edit leaves no mention", async () => {
    write(MEETING, ["uT"]);
    change({ body: "<p>x</p>", mentioned_users: null });
    expect(await ping("update")).toEqual({ ok: false, reason: "not a notifiable change" });
  });

  it("does not tell someone again whose mention was removed and put back", async () => {
    write(MEETING, ["uT"]);
    await ping("create");
    change({ body: "<p>a</p>", mentioned_users: null });
    change({ body: "<p>b</p>", mentioned_users: ["uT"] });
    await ping("update");
    expect(sent).toEqual([]);
  });

  it("does not tell someone twice who already heard of the comment as a participant", async () => {
    write(REQUEST, null);
    await ping("create");
    expect(others()).toEqual(["uA"]);
    change({ body: "<p>a</p>", mentioned_users: ["uA"] });
    await ping("update");
    expect(sent).toEqual([]);
  });

  it("sees past a write that is not an edit, such as a report", async () => {
    write(MEETING, null);
    change({ body: "<p>a</p>", mentioned_users: ["uT"] });
    change({ report_count: 1 });
    await ping("update");
    expect(mentionedOnes()).toEqual(["uT"]);
  });

  it("never tells the author, nor anyone who may not read it", async () => {
    write(["hoa_meetings", "mt-owners"], null);
    change({ body: "<p>a</p>", mentioned_users: EVERYONE });
    await ping("update");
    expect(mentionedOnes()).toEqual(["uA", "uB", "uBd"]);
  });

  it("an update announced for a comment nobody edited is silent", async () => {
    write(MEETING, ["uT"]);
    await ping("update");
    expect(sent).toEqual([]);
  });

  it.each(["directus_revisions", "directus_notifications"])("is silent when %s cannot be read", async (collection) => {
    write(MEETING, null);
    change({ body: "<p>a</p>", mentioned_users: ["uT"] });
    broken.add(collection);
    await ping("update");
    expect(sent).toEqual([]);
  });
});

/** Everyone mentioned on each target, posted by the admin: who hears. */
describe("who may be told, by target", () => {
  const ACTIVE = ["uA", "uB", "uBd", "uM", "uP", "uT"];
  const cases: [string, [string, string], Record<string, unknown>, string[]][] = [
    ["a meeting for all", ["hoa_meetings", "mt-all"], {}, ACTIVE],
    ["an owners' meeting", ["hoa_meetings", "mt-owners"], {}, ["uA", "uB", "uBd"]],
    ["an unpublished meeting", ["hoa_meetings", "mt-draft"], {}, []],
    ["an internal note on a meeting", ["hoa_meetings", "mt-all"], { is_internal: true }, ["uBd"]],
    ["a hidden comment on a meeting", ["hoa_meetings", "mt-all"], { is_hidden: true }, ["uBd"]],
    ["another community's meeting", ["hoa_meetings", "mt-foreign"], {}, []],
    ["an open decision", ["hoa_polls", "dec-open"], {}, ACTIVE],
    ["an owners' decision", ["hoa_polls", "dec-owners"], {}, ["uA", "uB", "uBd", "uM"]],
    ["a draft decision", ["hoa_polls", "dec-draft"], {}, ["uBd", "uM"]],
    ["an internal note on a decision", ["hoa_polls", "dec-open"], { is_internal: true }, ["uBd", "uM"]],
    ["a hidden comment on a decision", ["hoa_polls", "dec-open"], { is_hidden: true }, ["uBd", "uM"]],
    ["an idea", ["hoa_ideas", "i-named"], {}, ACTIVE],
    ["a hidden idea (its author is uB)", ["hoa_ideas", "i-hidden"], {}, ["uB", "uBd", "uM"]],
    ["an internal note on an idea", ["hoa_ideas", "i-named"], { is_internal: true }, ["uBd", "uM"]],
    ["a hidden comment on an idea", ["hoa_ideas", "i-named"], { is_hidden: true }, ["uBd", "uM"]],
    ["a request (uA's)", ["hoa_requests", "r-1"], {}, ["uA", "uM"]],
    ["a request about a member (uB)", ["hoa_requests", "r-v"], {}, ["uB", "uM"]],
    ["an internal note on a request", ["hoa_requests", "r-1"], { is_internal: true }, ["uM"]],
    ["a hidden comment on a request", ["hoa_requests", "r-1"], { is_hidden: true }, ["uM"]],
    ["a charge (uT's)", ["payment_requests", "pay-1"], {}, ["uBd", "uT"]],
    ["an owners' announcement", ["hoa_announcements", "an-1"], {}, ["uA", "uB"]],
    ["a published document", ["hoa_documents", "doc-1"], {}, ACTIVE],
    ["a draft document", ["hoa_documents", "doc-draft"], {}, []],
    ["an internal note on a document", ["hoa_documents", "doc-1"], { is_internal: true }, []],
    // Projects (docs/comment-rules.md): members read a project shown to them, on its resident page.
    ["a project shown to members", ["hoa_projects", "proj-open"], {}, ACTIVE],
    // Staff alone; nobody here works projects but the admin writing it (a manager with the grant: "an internal note's staff").
    ["a project not shown to members", ["hoa_projects", "proj-hidden"], {}, []],
    ["an internal note on a project shown to members", ["hoa_projects", "proj-open"], { is_internal: true }, []],
    ["a hidden comment on a project shown to members", ["hoa_projects", "proj-open"], { is_hidden: true }, []],
    ["a kind of target it does not know", ["hoa_vendors", "v-1"], {}, []],
    ["a target that is gone", ["hoa_ideas", "i-none"], {}, []],
  ];
  it.each(cases)("%s", async (_name, target, extra, expected) => {
    write(target, EVERYONE, extra);
    await ping("create");
    expect(mentionedOnes()).toEqual(expected);
    // And those left out hear nothing at all: no plain "commented" with the text in it.
    expect(sent.flatMap((s) => s.to).sort()).toEqual(expected);
  });

  it("an admin reads internal notes and hidden comments on every kind of target", async () => {
    for (const target of [MEETING, REQUEST, ["hoa_polls", "dec-draft"], ["hoa_ideas", "i-hidden"], ["hoa_documents", "doc-draft"], ["payment_requests", "pay-1"]] as [string, string][]) {
      db.directus_notifications = [];
      write(target, ["uAd"], { is_internal: true, is_hidden: true, user_created: "uM" });
      await ping("create", "uM");
      expect(mentionedOnes(), target[0]).toEqual(["uAd"]);
    }
  });

  it("a helper holding the area reads its internal notes; not while their posting is paused", async () => {
    db.hoa_area_grants = [{ id: "g-1", organization: ORG, area: "inquiries", member: "mP", team: null, starts_at: "2026-01-01T00:00:00Z", ends_at: null }];
    write(REQUEST, ["uP"], { is_internal: true });
    await ping("create");
    expect(mentionedOnes()).toEqual(["uP"]);

    db.directus_notifications = [];
    db.hoa_member_restrictions = [{ id: "x-1", member: "mP", starts_at: "2026-01-01T00:00:00Z", ends_at: null, lifted_at: null }];
    await ping("create");
    expect(mentionedOnes()).toEqual([]);
  });

  it("a past commenter who may no longer read it, once mentioned, is not told as a participant either", async () => {
    write(["hoa_ideas", "i-hidden"], ["uT"]);
    db.hoa_comments!.push({ id: "c-0", organization: ORG, status: "published", target_collection: "hoa_ideas", target_id: "i-hidden", is_internal: false, user_created: "uT" });
    await ping("create");
    expect(sent.flatMap((s) => s.to)).toEqual([]);
  });

  it("tells no one mentioned when their standing cannot be read", async () => {
    write(MEETING, ["uT"]);
    broken.add("hoa_area_grants");
    await ping("create");
    expect(sent.flatMap((s) => s.to)).toEqual([]);
  });
});

describe("a question on a decision's option", () => {
  const earlier = (id: string, by: string, extra: Record<string, unknown> = {}) =>
    db.hoa_comments!.push({ id, organization: ORG, status: "published", target_collection: "hoa_polls", target_id: "dec-open", is_internal: false, is_hidden: false, user_created: by, ...extra });

  it("reaches no earlier commenter who may not read it while it waits: only whoever runs decisions", async () => {
    write(["hoa_polls", "dec-open"], null, { option_id: "a", user_created: "uA" });
    earlier("c-b", "uB");
    earlier("c-bd", "uBd");
    await ping("create", "uA");
    expect(others()).toEqual(["uBd"]);
  });

  it("its answer reaches the asker and the conversation", async () => {
    write(["hoa_polls", "dec-open"], null, { option_id: "a", parent_comment: "c-q", user_created: "uBd" });
    earlier("c-q", "uA", { option_id: "a" });
    earlier("c-b", "uB");
    await ping("create", "uBd");
    expect(others()).toEqual(["uA", "uB"]);
  });

  it("a draft taken back from its audience tells its earlier commenters nothing more", async () => {
    db.hoa_polls!.find((p) => p.id === "dec-draft")!.shared_at = null;
    write(["hoa_polls", "dec-draft"], null, { user_created: "uBd" });
    db.hoa_comments!.push({ id: "c-b", organization: ORG, status: "published", target_collection: "hoa_polls", target_id: "dec-draft", is_internal: false, user_created: "uB" });
    await ping("create", "uBd");
    expect(others()).toEqual([]);
  });
});

/** The text of an internal note nobody is mentioned in: admins, and the managers who can open it. */
describe("an internal note's staff", () => {
  const cases: [string, [string, string], Record<string, boolean>][] = [
    ["a request", REQUEST, { inquiries: true }],
    ["a violation", ["hoa_requests", "r-v"], { violations: true }],
    ["a decision", ["hoa_polls", "dec-open"], { feedback: true }],
    ["an idea", ["hoa_ideas", "i-named"], { feedback: true }],
    ["a meeting", MEETING, { meetings: true }],
    ["a project", ["hoa_projects", "proj-hidden"], { projects: true }],
  ];
  const everyGrant = { inquiries: true, violations: true, feedback: true, meetings: true, projects: true, documents: true, communications: true, billing: true };
  const grant = (g: Record<string, boolean>) => (db.hoa_members!.find((m) => m.id === "mM")!.manager_permissions = g);
  const note = (target: [string, string]) => write(target, null, { is_internal: true, user_created: "uBd" });

  it.each(cases)("%s: a manager with the grant is told, as every admin is", async (_n, target, held) => {
    grant(held);
    note(target);
    await ping("create", "uBd");
    expect(others()).toEqual(["uAd", "uM"]);
  });

  it.each(cases)("%s: a manager with every other grant hears nothing", async (_n, target, held) => {
    // Working inquiries opens a violation too.
    const without = { ...everyGrant, ...Object.fromEntries(Object.keys(held).map((k) => [k, false])), ...(held.violations ? { inquiries: false } : {}) };
    grant(without);
    note(target);
    await ping("create", "uBd");
    expect(others()).toEqual(["uAd"]);
  });

  it.each([["an announcement", "hoa_announcements", "an-1"], ["a document", "hoa_documents", "doc-1"], ["a charge", "payment_requests", "pay-1"]])(
    "%s: admins alone",
    async (_n, collection, id) => {
      grant(everyGrant);
      note([collection, id]);
      await ping("create", "uBd");
      expect(others()).toEqual(["uAd"]);
    }
  );

  it("tells nobody when who may read it cannot be read", async () => {
    note(REQUEST);
    broken.add("hoa_area_grants");
    await ping("create", "uBd");
    expect(sent.flatMap((x) => x.to)).toEqual([]);
  });
});
