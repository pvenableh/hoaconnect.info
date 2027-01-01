/**
 * Work in flight when the address moves to another community, and lists the
 * whole app shares: nothing of the community that was left may show, or be
 * written, under the next (2027-01-01; community-on-address.test.ts has the
 * rule for which community an address is).
 *
 * Every request here waits until the test answers it, so the order of the
 * answers is the test's to choose.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computed, effectScope, nextTick, reactive, ref, type Ref } from "vue";

interface Ask { url: string; orgId: unknown; body: any; answer: (v: any) => void; fail: (e?: any) => void }
let asks: Ask[] = [];
const asking = (url: string, o: any = {}) =>
  new Promise((answer, fail) => {
    const body = typeof o.body === "string" ? JSON.parse(o.body) : o.body;
    asks.push({ url, orgId: o.query?.orgId ?? body?.orgId, body, answer, fail: (e = new Error("down")) => fail(e) });
  });
const settle = async () => {
  for (let i = 0; i < 4; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
};
/** The newest request to `path` for a community. */
const ask = (path: string, orgId: string) => {
  const found = asks.filter((a) => a.url.startsWith(path) && a.orgId === orgId).at(-1);
  if (!found) throw new Error(`nothing asked ${path} for ${orgId}`);
  return found;
};
/** A page: its own scope, and its own community for as long as it lives. */
function page<T>(setup: () => T) {
  const scope = effectScope();
  return { api: scope.run(setup)!, leave: () => scope.stop() };
}

let screen: Ref<string | null>;

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  asks = [];
  window.localStorage.clear();
  screen = useState<string | null>("selectedOrgId", () => null);
  screen.value = "A";
  vi.stubGlobal("useScreenOrgId", () => screen);
  vi.stubGlobal("$fetch", asking);
  vi.stubGlobal("useRequestFetch", () => asking);
  vi.stubGlobal("useUserSession", () => ({ loggedIn: ref(true), user: ref({ id: "u1" }) }));
  vi.stubGlobal("useAiAccess", () => ({ can: () => true, load: async () => {} }));
  vi.stubGlobal("useAttention", () => ({ sees: () => true, load: async () => {} }));
});

describe("a list (useResource)", () => {
  const setup = async () => {
    vi.stubGlobal("useRoute", () => reactive({ query: {} }));
    vi.stubGlobal("useRouter", () => ({ replace: async () => {} }));
    const { useResource } = await import("#core/app/composables/useResource");
    const side: string[] = [];
    const def = {
      key: "late-list",
      load: async (orgId: string, current: () => boolean) => {
        const rows = (await asking("/rows", { query: { orgId } })) as { id: string }[];
        if (current()) side.push(orgId);
        return rows;
      },
    };
    return { open: (org: string) => page(() => useResource<{ id: string }>(def, { orgId: ref(org), urlSync: false } as any)), side };
  };
  const ids = (r: any) => r.rows.map((x: any) => x.id);

  it("a slow answer for the page that was left neither replaces the next list nor ends its wait", async () => {
    const { open, side } = await setup();
    open("A");
    const b = open("B").api;
    ask("/rows", "A").answer([{ id: "a1" }]);
    await settle();
    expect(ids(b)).toEqual([]);
    expect(b.pending).toBe(true);
    ask("/rows", "B").answer([{ id: "b1" }]);
    await settle();
    expect(ids(b)).toEqual(["b1"]);
    expect(side).toEqual(["B"]);
  });

  it("arriving last changes nothing either, answer or failure", async () => {
    const { open } = await setup();
    open("A");
    const b = open("B").api;
    ask("/rows", "B").answer([{ id: "b1" }]);
    await settle();
    ask("/rows", "A").fail();
    await settle();
    expect(ids(b)).toEqual(["b1"]);
    expect(b.error).toBeNull();
  });

  it("a save that ends after its page was left does not take the list back", async () => {
    const { open } = await setup();
    const a = open("A");
    ask("/rows", "A").answer([{ id: "a1" }]);
    await settle();
    const b = open("B").api;
    ask("/rows", "B").answer([{ id: "b1" }]);
    await settle();
    const before = asks.length;
    void a.api.refresh();
    await settle();
    expect(asks).toHaveLength(before);
    expect(ids(b)).toEqual(["b1"]);
  });
});

describe("what a list keeps beside its rows", () => {
  const stubs = () => {
    vi.stubGlobal("useRoute", () => reactive({ query: {} }));
    vi.stubGlobal("useRouter", () => ({ replace: async () => {} }));
  };

  it("charges: what the viewer may do is this community's", async () => {
    stubs();
    vi.stubGlobal("useMoneyReads", () => ({ listChargesWithViewer: (orgId: string) => asking("/charges", { query: { orgId } }) }));
    const { useChargesResource } = await import("#core/app/composables/useChargesResource");
    page(() => useChargesResource(ref("A")));
    const b = page(() => useChargesResource(ref("B"))).api;
    ask("/charges", "B").answer({ charges: [], canAsk: false, canCorrect: false });
    await settle();
    ask("/charges", "A").answer({ charges: [], canAsk: true, canCorrect: true });
    await settle();
    expect([b.canAsk.value, b.canCorrect.value]).toEqual([false, false]);
  });

  it("responsibilities: so are the viewer's rights and the publishing switches", async () => {
    stubs();
    const { useResponsibilitiesResource } = await import("#core/app/composables/useResponsibilitiesResource");
    page(() => useResponsibilitiesResource(ref("A")));
    page(() => useResponsibilitiesResource(ref("B")));
    const register = (canEdit: boolean) => ({ responsibilities: [], asOf: "2027-01-01", visibility: {}, viewer: { canEdit } });
    ask("/api/org/responsibilities", "B").answer(register(false));
    await settle();
    ask("/api/org/responsibilities", "A").answer(register(true));
    await settle();
    expect(useState<any>("responsibilities:meta").value.viewer.canEdit).toBe(false);
  });
});

describe("the role context", () => {
  const load = async () => (await import("#core/app/composables/useRoleContext")).useRoleContext;
  const answer = (orgId: string) => ({ context: { orgId }, actors: [], capabilities: [`cap-${orgId}`], booksGrant: orgId === "A" });

  it("a late answer for the last community does not replace this one's", async () => {
    const role = (await load())();
    void role.load();
    screen.value = "B";
    void role.load();
    ask("/api/org/role-context", "B").answer(answer("B"));
    await settle();
    ask("/api/org/role-context", "A").answer(answer("A"));
    await settle();
    expect(role.capabilities.value).toEqual(["cap-B"]);
  });

  it("the last community's hats do not show while this one's are read, or when it has none", async () => {
    const role = (await load())();
    void role.load();
    ask("/api/org/role-context", "A").answer(answer("A"));
    await settle();
    expect([role.capabilities.value, role.booksGrant.value]).toEqual([["cap-A"], true]);
    screen.value = "B";
    expect([role.capabilities.value, role.booksGrant.value, role.context.value]).toEqual([[], false, null]);
    screen.value = null;
    expect(role.capabilities.value).toEqual([]);
  });

  it("a re-read after a save, from the page that was left, leaves this community's standing", async () => {
    const use = await load();
    vi.stubGlobal("useScreenOrgId", () => ref("A"));
    const leaving = use();
    void leaving.load();
    ask("/api/org/role-context", "A").answer(answer("A"));
    await settle();
    screen.value = "B";
    vi.stubGlobal("useScreenOrgId", () => screen);
    const role = use();
    void role.load();
    ask("/api/org/role-context", "B").answer(answer("B"));
    await settle();
    void leaving.load(true);
    await settle();
    asks.filter((a) => a.orgId === "A").at(-1)!.answer(answer("A"));
    await settle();
    expect(role.capabilities.value).toEqual(["cap-B"]);
  });
});

it("a guard sees the rights of the community being opened, not of the page being left", async () => {
  const { useRoleContext } = await import("#core/app/composables/useRoleContext");
  // The guard's own read is for its `to`; everything else still has the old screen.
  vi.stubGlobal("useScreenOrgId", (at?: unknown) => (at ? ref("B") : screen));
  vi.stubGlobal("useRoleContext", useRoleContext);
  vi.stubGlobal("useActiveHoa", () => ({ activeHoa: ref({ id: "B" }) }));
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  vi.stubGlobal("useRoute", () => ({ params: { slug: "b" } }));
  vi.stubGlobal("useNuxtData", () => ({ data: ref([]) }));
  const { emptyRoleContext } = await import("#core/shared/roles/role-context");
  const { useCurrentDomainAccess } = await import("#core/app/composables/useCurrentDomainAccess");
  const context = { ...emptyRoleContext("B"), orgId: "B" } as any;
  context.hats = { ...context.hats, admin: true };
  void useRoleContext({ params: { slug: "b" } } as any).load();
  ask("/api/org/role-context", "B").answer({ context, actors: [], capabilities: [] });
  await settle();
  expect(useCurrentDomainAccess().isAdminOfCurrentDomain.value).toBe(true);
});

describe("assistant notices", () => {
  const load = async () => (await import("#core/app/composables/useAINotices")).useAINotices;
  const notices = (id: string) => ({ notices: [{ id, priority: "high", title: id }], total: 1, generatedAt: "x" });
  const ids = (n: any) => n.notices.value.map((x: any) => x.id);

  it("the last community's go as soon as the screen moves, and its late answer is dropped", async () => {
    const n = (await load())(screen);
    void n.refresh();
    await settle();
    ask("/api/ai/notices", "A").answer(notices("a1"));
    await settle();
    expect(ids(n)).toEqual(["a1"]);
    void n.refresh();
    await settle();
    screen.value = "B";
    expect(ids(n)).toEqual([]);
    void n.refresh();
    await settle();
    ask("/api/ai/notices", "B").answer(notices("b1"));
    await settle();
    ask("/api/ai/notices", "A").answer(notices("a2"));
    await settle();
    expect(ids(n)).toEqual(["b1"]);
  });

  it("a page that was left does not read into the shared list", async () => {
    const use = await load();
    const a = page(() => use("A"));
    a.leave();
    const b = page(() => use("B")).api;
    void b.refresh();
    await settle();
    ask("/api/ai/notices", "B").answer(notices("b1"));
    await settle();
    void a.api.refresh();
    await settle();
    expect(asks.filter((x) => x.orgId === "A")).toEqual([]);
    expect(ids(b)).toEqual(["b1"]);
  });
});

describe("the assistant's proposals", () => {
  const load = async () => {
    const m = await import("#core/app/composables/useAiActions");
    vi.stubGlobal("useAiPendingCount", m.useAiPendingCount);
    vi.stubGlobal("useAiPendingBadge", m.useAiPendingBadge);
    return m;
  };

  it("the badge drops the last community's count, and its late answer", async () => {
    const m = await load();
    const a = m.useAiActions(screen);
    const count = m.useAiPendingCount();
    void a.refreshPendingCount();
    await settle();
    ask("/api/ai/actions/pending-count", "A").answer({ count: 7 });
    await settle();
    expect(count.value).toBe(7);
    void a.refreshPendingCount();
    await settle();
    screen.value = "B";
    void a.refreshPendingCount();
    expect(count.value).toBe(0);
    await settle();
    ask("/api/ai/actions/pending-count", "B").answer({ count: 1 });
    await settle();
    ask("/api/ai/actions/pending-count", "A").answer({ count: 9 });
    await settle();
    expect(count.value).toBe(1);
  });

  it("the last community's cards go, and a late list does not bring them back", async () => {
    const a = (await load()).useAiActions(screen);
    void a.fetchActions();
    await settle();
    ask("/api/ai/actions", "A").answer({ actions: [{ id: "a1", status: "pending" }] });
    await settle();
    expect(a.actions.value).toHaveLength(1);
    void a.fetchActions();
    await settle();
    screen.value = "B";
    await nextTick();
    expect(a.actions.value).toEqual([]);
    ask("/api/ai/actions", "A").answer({ actions: [{ id: "a1", status: "pending" }] });
    await settle();
    expect(a.actions.value).toEqual([]);
  });
});

describe("the home's briefing headlines", () => {
  it("are this community's only", async () => {
    vi.stubGlobal("useAiActions", () => ({ pending: ref([]), actions: ref([]), fetchActions: async () => {} }));
    vi.stubGlobal("useAINotices", () => ({ notices: ref([]), hydrateDismissed: () => {}, refresh: async () => {} }));
    vi.stubGlobal("useChannelUnread", () => ({ state: ref({ channels: {} }), refresh: async () => {} }));
    const { useStackItems } = await import("#core/app/composables/useStackItems");
    const home = useStackItems(screen, { caps: undefined } as any);
    const know = () => home.stacks.value.know.map((i) => i.title);
    const briefing = (org: string) => ({ briefing: { points: [`Headline ${org}`], savedAt: null } });
    void home.load();
    await settle();
    ask("/api/ai/director/briefing", "A").answer(briefing("A"));
    await settle();
    expect(know()).toEqual(["Headline A"]);
    void home.load(true);
    await settle();
    screen.value = "B";
    void home.load();
    expect(know()).toEqual([]);
    await settle();
    ask("/api/ai/director/briefing", "B").answer(briefing("B"));
    await settle();
    ask("/api/ai/director/briefing", "A").answer(briefing("A"));
    await settle();
    expect(know()).toEqual(["Headline B"]);
  });
});

it("the Pay badge counts this community's charges only", async () => {
  vi.stubGlobal("useCurrentDomainAccess", () => ({ currentDomainOrgId: screen, currentDomainMembership: computed(() => ({ id: `m-${screen.value}` })) }));
  const { useMyChargesDue } = await import("#core/app/composables/useMyChargesDue");
  const due = useMyChargesDue();
  const rows = useState<any[]>("my-charges-due-rows");
  const charge = (id: string) => ({ charges: [{ id, status: "overdue", amount_remaining: 10, due_date: "2026-01-01" }] });
  void due.refresh();
  ask("/api/org/money/my-charges", "A").answer(charge("a1"));
  await settle();
  void due.refresh();
  screen.value = "B";
  void due.refresh();
  expect(rows.value).toEqual([]);
  ask("/api/org/money/my-charges", "B").answer(charge("b1"));
  await settle();
  ask("/api/org/money/my-charges", "A").answer(charge("a1"));
  await settle();
  expect(rows.value.map((r) => r.id)).toEqual(["b1"]);
});

describe("the assistant's conversation", () => {
  const load = async () => {
    vi.stubGlobal("useAiContext", () => ({ currentContext: computed(() => ({ route: "/", scope: "home", summary: "" })) }));
    vi.stubGlobal("useAiAwareness", () => ({ excludedKeys: ref([]) }));
    return (await import("#core/app/composables/useAiChat")).useAiChat(screen);
  };

  it("is not carried into the next community", async () => {
    const chat = await load();
    void chat.loadConversation("c-a");
    ask("/api/ai/messages", "A").answer({ conversation: { id: "c-a" }, messages: [{ id: "m1", role: "user", content: "hi" }] });
    await settle();
    expect(chat.messages.value).toHaveLength(1);
    void chat.loadConversation("c-a");
    void chat.fetchConversations();
    screen.value = "B";
    await nextTick();
    expect(chat.messages.value).toEqual([]);
    expect(chat.conversationId.value).toBeNull();
    ask("/api/ai/messages", "A").answer({ conversation: { id: "c-a" }, messages: [{ id: "m1", role: "user", content: "hi" }] });
    ask("/api/ai/conversations", "A").answer({ conversations: [{ id: "c-a" }] });
    await settle();
    expect(chat.messages.value).toEqual([]);
    expect(chat.conversations.value).toEqual([]);
  });

  it("a reply still on its way does not name its thread in the next community", async () => {
    let reply!: (r: any) => void;
    vi.stubGlobal("fetch", () => new Promise((r) => (reply = r)));
    const chat = await load();
    const sent = chat.send("Hello");
    await settle();
    screen.value = "B";
    await nextTick();
    const frames = [{ type: "meta", conversationId: "c-a" }, { type: "done", credits: 1, balanceCredits: 1 }];
    reply({ ok: true, body: new Response(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("")).body });
    await sent;
    expect(chat.conversationId.value).toBeNull();
  });
});

it("activity is logged to the community it happened in", async () => {
  vi.stubGlobal("useViewAs", () => ({ isPreviewingMember: ref(false) }));
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  const org = (id: string) => ({ id: `m-${id}`, status: "active", organization: { id, slug: id.toLowerCase() } });
  vi.stubGlobal("useNuxtData", () => ({ data: ref([org("A"), org("B")]) }));
  const route = reactive({ params: { slug: "a" } as Record<string, string> });
  vi.stubGlobal("useRoute", () => route);
  const { useActivityTracker } = await import("#core/app/composables/useActivityTracker");
  const t = useActivityTracker();
  t.trackDownload({ targetId: "doc-a" });
  // The router says where it is going before the page on screen has changed.
  t.trackPageView("/b/home", { params: { slug: "b" } } as any);
  route.params = { slug: "b" };
  void t.flush();
  const sent = Object.fromEntries(asks.map((a) => [a.orgId, a.body.events.map((e: any) => e.type)]));
  expect(sent).toEqual({ A: ["download"], B: ["page_view"] });
});

it("an upload goes to the community the file was picked in", async () => {
  let ready!: (v: any) => void;
  vi.doMock("#core/app/utils/photo-upload", () => ({ fitForUpload: () => new Promise((r) => (ready = r)) }));
  vi.stubGlobal("useDirectusFiles", () => ({ getUrl: () => "" }));
  const { useOrgStorage } = await import("#core/app/composables/useOrgStorage");
  const file = new File(["x"], "roof.pdf");
  void useOrgStorage().upload(file);
  screen.value = "B";
  ready({ file });
  await settle();
  expect((asks[0]!.body as FormData).get("orgId")).toBe("A");
});

describe("useOrgItems and its cache", () => {
  const load = async () => {
    const reads: any[] = [];
    const items = new Proxy({}, { get: (_t, name) => async (q: any) => (reads.push({ name, q }), new Promise((answer) => asks.push({ url: String(name), orgId: q?.filter?.organization?._eq, body: q, answer, fail: () => {} }))) });
    vi.stubGlobal("useDirectusItems", () => items);
    vi.stubGlobal("useSelectedOrg", () => ({ selectedOrgId: screen }));
    const { useOrgCache } = await import("#core/app/composables/useOrgCache");
    vi.stubGlobal("useOrgCache", useOrgCache);
    return { reads, useOrgCache, useOrgItems: (await import("#core/app/composables/useOrgItems")).useOrgItems };
  };

  it("refuses with no community on screen: unfiltered, a read is every community's", async () => {
    const { reads, useOrgItems } = await load();
    screen.value = null;
    const items = useOrgItems("hoa_units", { enableCache: false } as any) as any;
    const refused = (run: () => unknown) => expect(Promise.resolve().then(run)).rejects.toThrow("No organization selected");
    await refused(() => items.list());
    await refused(() => items.count());
    await refused(() => items.aggregate({ aggregate: { count: "*" } }));
    await refused(() => items.create({ name: "x" }));
    expect(reads).toEqual([]);
  });

  it("keeps a late answer under the community it was asked for", async () => {
    const { useOrgCache } = await load();
    const cache = useOrgCache();
    let answer!: (v: string) => void;
    const pending = cache.getOrFetch("units", () => new Promise<string>((r) => (answer = r)), 60_000);
    screen.value = "B";
    answer("A's units");
    await pending;
    expect(cache.get("units", 60_000)).toBeNull();
    screen.value = "A";
    expect(cache.get("units", 60_000)).toBe("A's units");
  });
});
