import { execSync } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive, ref, shallowReactive } from "vue";

/**
 * Under `/{slug}/...` every read and write is the address's community's
 * (2027-01-01: `/payments-test/admin/past-years` held 1033 Lenox's books).
 *
 * The harness keeps what Nuxt does and the bug turned on: route middleware and
 * plugins see the app's route, which is still the page being LEFT while guards
 * run and while the new page sets up; a page sees its own route.
 */
const APP_ADMIN = "role-app-admin";
const HOA_ADMIN = "role-hoa-admin";
const LENOX = { id: "org-lenox", slug: "1033-lenox", name: "1033 Lenox" };
const TEST = { id: "org-test", slug: "payments-test", name: "Payments Test" };
const memberOf = (organization: any) => ({ id: `m-${organization.id}`, organization, role: HOA_ADMIN, status: "active" });

const appRoute = shallowReactive<{ params: Record<string, string>; path: string }>({ params: {}, path: "/" });
let injected: any = null;
const session = reactive<{ user: any }>({ user: null });
let rows: any[] = [];
let membersFail = false;
let orgsFail = false;
let asyncData: Record<string, any> = {};
const payload: { data: Record<string, any> } = { data: {} };

vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

const nuxtApp = { payload, runWithContext: (fn: () => unknown) => fn() };
vi.stubGlobal("useNuxtApp", () => nuxtApp);
vi.stubGlobal("useRoute", () => injected ?? appRoute);
vi.stubGlobal("useRequestFetch", () => vi.fn(async () => ({})));
const fetched: Array<{ url: string; orgId: unknown }> = [];
vi.stubGlobal("$fetch", vi.fn(async (url: string, opts: any) => {
  fetched.push({ url, orgId: opts?.query?.orgId ?? opts?.body?.orgId });
  return {};
}));
vi.stubGlobal("useUserSession", () => ({ user: computed(() => session.user), loggedIn: computed(() => !!session.user) }));
vi.stubGlobal("useDirectusAuth", () => ({ user: computed(() => session.user) }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleAppAdmin: APP_ADMIN, directusRoleHoaAdmin: HOA_ADMIN } }));
vi.stubGlobal("entitlementFields", () => []);
vi.stubGlobal("resolveEntitlement", () => ({}));
vi.stubGlobal("useDirectusItems", (collection: string) => ({
  list: async (query: any) => {
    if (collection === "hoa_members") {
      if (membersFail) throw new Error("502");
      return rows;
    }
    if (collection === "hoa_organizations") {
      if (orgsFail) throw new Error("502");
      return [LENOX, TEST].filter((o) => o.slug === query.filter.slug._eq);
    }
    return [];
  },
}));
// One shared entry per key; a later caller runs the handler again, as Nuxt does after hydration.
vi.stubGlobal("useAsyncData", async (key: string, handler: () => Promise<any>) => {
  const entry = (asyncData[key] ??= { data: ref(), pending: ref(false), handler });
  entry.refresh = async () => {
    entry.data.value = await entry.handler();
    payload.data[key] = entry.data.value;
  };
  await entry.refresh();
  return entry;
});
vi.stubGlobal("useNuxtData", (key: string) => ({ data: computed(() => asyncData[key]?.data.value) }));

const { useScreenKey, useScreenOrgId } = await import("#core/app/composables/useScreenOrgId");
vi.stubGlobal("useScreenOrgId", useScreenOrgId);
const { useSelectedOrg } = await import("#core/app/composables/useSelectedOrg");
const { useTasks } = await import("#core/app/composables/useTasks");

const saved = () => useState<string | null>("selectedOrgId").value;
const routeFor = (slug: string | null) => ({ params: slug ? { slug } : {}, path: slug ? `/${slug}/admin/past-years` : "/" });

/** The community a shared composable's read names; null when it refuses to ask. */
async function askedBy(tasks: any) {
  fetched.length = 0;
  await Promise.resolve().then(() => tasks.list()).catch(() => null);
  return fetched.find((f) => f.url === "/api/org/tasks")?.orgId ?? null;
}
/** A page sets up under `slug`: what it reads with, both ways a screen asks. */
async function pageAt(slug: string) {
  injected = routeFor(slug);
  const selected = await useSelectedOrg();
  const tasks = useTasks();
  injected = null;
  return { id: selected.selectedOrgId.value, current: selected.currentOrg.value, isAdmin: selected.isAdmin.value, asked: await askedBy(tasks) };
}
/** First load: the app's route is already the address. */
async function firstLoad(slug: string) {
  Object.assign(appRoute, routeFor(slug));
  await useSelectedOrg(routeFor(slug));
  return pageAt(slug);
}
/** A link from the page on screen: guards, then the new page, then the app's route moves. */
async function moveTo(slug: string) {
  // A guard passes its `to`; its own useRoute() is still the page being left.
  const guard = await useSelectedOrg(routeFor(slug));
  const page = await pageAt(slug);
  expect(guard.selectedOrgId.value).toBe(page.id);
  Object.assign(appRoute, routeFor(slug));
  return page;
}

beforeEach(() => {
  Object.assign(appRoute, routeFor(null));
  injected = null;
  session.user = { id: "u1", role: "role-member" };
  rows = [];
  membersFail = orgsFail = false;
  asyncData = {};
  payload.data = {};
  fetched.length = 0;
  localStorage.clear();
  useState("selectedOrgId", () => null).value = LENOX.id;
});

describe("an account in both communities", () => {
  beforeEach(() => void (rows = [memberOf(LENOX), memberOf(TEST)]));

  it("first load: the address's, whatever was selected", async () => {
    expect(await firstLoad(TEST.slug)).toMatchObject({ id: TEST.id, asked: TEST.id, isAdmin: true });
  });

  it("moving: the new page's first read is already the new community's", async () => {
    expect(await firstLoad(LENOX.slug)).toMatchObject({ id: LENOX.id, asked: LENOX.id });
    expect(await moveTo(TEST.slug)).toMatchObject({ id: TEST.id, asked: TEST.id });
    expect(await moveTo(LENOX.slug)).toMatchObject({ id: LENOX.id, asked: LENOX.id });
  });

  it("a membership read that fails leaves no community, not the last one", async () => {
    membersFail = true;
    expect(await firstLoad(TEST.slug)).toMatchObject({ id: null, current: null, asked: null, isAdmin: false });
  });
});

describe("an account in only the other community", () => {
  beforeEach(() => void (rows = [memberOf(LENOX)]));

  it("first load: no community, and the selection is not changed", async () => {
    expect(await firstLoad(TEST.slug)).toMatchObject({ id: null, current: null, asked: null, isAdmin: false });
    expect(saved()).toBe(LENOX.id);
  });

  it("moving there and back", async () => {
    await firstLoad(LENOX.slug);
    expect(await moveTo(TEST.slug)).toMatchObject({ id: null, asked: null });
    expect(saved()).toBe(LENOX.id);
    expect(await moveTo(LENOX.slug)).toMatchObject({ id: LENOX.id, asked: LENOX.id });
  });
});

describe("a platform admin", () => {
  beforeEach(() => {
    session.user = { id: "u1", role: APP_ADMIN };
    rows = [memberOf(LENOX)];
  });

  it("first load: the address's, on every screen, and the selection is not changed", async () => {
    expect(await firstLoad(TEST.slug)).toMatchObject({ id: TEST.id, asked: TEST.id, isAdmin: true });
    expect(saved()).toBe(LENOX.id);
  });

  it("moving between communities", async () => {
    await firstLoad(LENOX.slug);
    expect(await moveTo(TEST.slug)).toMatchObject({ id: TEST.id, asked: TEST.id });
    expect(await moveTo(LENOX.slug)).toMatchObject({ id: LENOX.id, asked: LENOX.id });
  });

  it("the community cannot be read: none, not the last one", async () => {
    orgsFail = true;
    expect(await firstLoad(TEST.slug)).toMatchObject({ id: null, asked: null });
  });
});

it("off a community's address the selection is used, as before", async () => {
  rows = [memberOf(LENOX), memberOf(TEST)];
  await useSelectedOrg();
  expect(await askedBy(useTasks())).toBe(LENOX.id);
});

it("page data is kept under each community's own key", () => {
  injected = routeFor(LENOX.slug);
  const lenox = useScreenKey("spaces-run-list");
  injected = routeFor(TEST.slug);
  expect(useScreenKey("spaces-run-list")).not.toBe(lenox);
});

it("a page on its way out keeps its own community while the next one opens", async () => {
  rows = [memberOf(LENOX), memberOf(TEST)];
  await firstLoad(LENOX.slug);
  injected = routeFor(LENOX.slug);
  const leaving = useTasks();
  injected = null;
  await moveTo(TEST.slug);
  expect(await askedBy(leaving)).toBe(LENOX.id);
});

describe("the saved selection (org-slug-sync)", () => {
  const start = async () => {
    vi.stubGlobal("defineNuxtPlugin", (f: any) => f);
    vi.stubGlobal("useSelectedOrg", useSelectedOrg);
    vi.stubGlobal("onNuxtReady", (f: any) => f());
    const plugin = (await import("#core/app/plugins/org-slug-sync.client")).default as any;
    await plugin();
  };

  it("follows the address for a member, on first load and on moving", async () => {
    rows = [memberOf(LENOX), memberOf(TEST)];
    await start();
    await moveTo(TEST.slug);
    await nextTick();
    expect(saved()).toBe(TEST.id);
  });

  it.each([["a visitor from another community", "role-member"], ["a platform admin", APP_ADMIN]])("stays for %s", async (_who, role) => {
    session.user = { id: "u1", role };
    rows = [memberOf(LENOX)];
    await start();
    await moveTo(TEST.slug);
    await nextTick();
    expect(saved()).toBe(LENOX.id);
  });
});

describe("nav-gate (Past Years and the other Finances pages)", () => {
  const to = { ...routeFor(TEST.slug), fullPath: `/${TEST.slug}/admin/past-years` } as any;
  async function gate(access: { admin: boolean; member: boolean }) {
    vi.stubGlobal("defineNuxtRouteMiddleware", (f: any) => f);
    vi.stubGlobal("navigateTo", (path: string) => ({ sentTo: path }));
    vi.stubGlobal("roleDeniedRedirect", (path: string) => path);
    vi.stubGlobal("useSelectedOrg", useSelectedOrg);
    vi.stubGlobal("useActiveHoa", () => ({ activeHoa: ref({ id: TEST.id, slug: TEST.slug }) }));
    const roleContextAt = vi.fn(() => ({ load: async () => {} }));
    vi.stubGlobal("useRoleContext", roleContextAt);
    vi.stubGlobal("useNavContext", () => ({ ctx: ref({ admin: access.admin, capabilities: [], canWork: () => false, isEnabled: () => true, orgFlag: () => true }) }));
    vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(access.admin), isMemberOfCurrentDomain: ref(access.member) }));
    const run = (await import("#core/app/middleware/nav-gate")).default as any;
    Object.assign(appRoute, routeFor(LENOX.slug)); // still on the page being left
    const out = await run(to);
    expect(roleContextAt).toHaveBeenCalledWith(to);
    return out;
  }

  it("opens for an admin in both", async () => {
    rows = [memberOf(LENOX), memberOf(TEST)];
    expect(await gate({ admin: true, member: true })).toBeUndefined();
  });
  it("sends an account of only the other community to the public page", async () => {
    rows = [memberOf(LENOX)];
    expect(await gate({ admin: false, member: false })).toEqual({ sentTo: `/${TEST.slug}` });
  });
  it("opens for a platform admin, and not when the community could not be read", async () => {
    session.user = { id: "u1", role: APP_ADMIN };
    rows = [memberOf(LENOX)];
    expect(await gate({ admin: true, member: false })).toBeUndefined();
    useState<any>("platformViewedOrgs").value = {};
    orgsFail = true;
    expect(await gate({ admin: true, member: false })).toEqual({ sentTo: `/${LENOX.slug}/admin/past-years` });
  });
});

it("nothing else reads the saved selection as the community on screen", () => {
  const files = execSync(`grep -rlE "useState(<[^(]*>)?\\(.selectedOrgId" app core/app --include='*.ts' --include='*.vue'`, { encoding: "utf8" }).trim().split("\n").sort();
  expect(files).toEqual(["core/app/composables/useScreenOrgId.ts", "core/app/composables/useSelectedOrg.ts"]);
});
